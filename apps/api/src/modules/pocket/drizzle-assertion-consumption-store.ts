/**
 * Drizzle-backed PostgreSQL implementation of AssertionConsumptionStore.
 *
 * Implements Phase 2C-4A persistence queries for published clinical assertions:
 * 1. Consistent snapshot isolation: queries run in REPEATABLE READ READ ONLY transaction.
 * 2. Explicit aggregate existence validation: 404 if entity does not exist in pillar table.
 * 3. Safe clinical SQL projection: projects only consumer-safe columns, strictly omitting
 *    release_id, audit logs, reviewer identities, and internal review critiques at SQL level.
 * 4. Deterministic stable ordering: `assertion_key ASC, version_number DESC, id ASC`.
 */

import { and, eq, gte, inArray, isNull, or, asc, desc, sql } from "drizzle-orm";
import type { DbClient, DbRunner } from "@avana/database/client";
import {
  pocketDrugs,
  pocketDiseases,
  pocketTreatments,
  pocketEmergencies,
  pocketScientificAssertions,
  pocketEntityVersionRegistry,
  pocketAssertionCitations,
  pocketSources,
  pocketDrugDosingRules,
  pocketDrugRenalAdjustments,
  pocketDrugHepaticAdjustments,
  pocketDrugSafetyProfiles,
  pocketEmergencySteps,
  pocketEmergencyMedications,
} from "@avana/database/schema";
import {
  hasActiveAggregateSafetyOverride,
  resolveAssertionVerificationSummariesFromDb,
  type AssertionResolutionContext,
} from "./assertion-verification-resolver.js";
import {
  hasSummaryAssertionBacking,
  SUMMARY_BACKING_ASSERTION_TYPES,
  type AssertionConsumptionStore,
  type AggregateAssertionsQueryResult,
  type ClinicalAggregateIdentity,
  type ClinicalAggregateMetadata,
  type ClinicalAggregateType,
  type ConsumerCitationItem,
  type ConsumerClinicalProfile,
  type ConsumerClinicalSection,
  type PublishedAssertionItem,
} from "./assertion-consumption-store.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface ConsumerSafeAssertionRow {
  id: string;
  assertionRootId: string;
  versionNumber: number;
  previousVersionId: string | null;
  assertionType: string;
  assertionKey: string;
  statementText: string;
  jurisdiction: string;
  targetPopulation: string;
  clinicalSetting: string;
  validUntilDate: string | null;
  updatedAt: Date;
}

function toDate(val: unknown): Date {
  if (val instanceof Date) {
    return val;
  }
  if (typeof val === "string" || typeof val === "number") {
    const d = new Date(val);
    if (!isNaN(d.getTime())) {
      return d;
    }
  }
  return new Date();
}

export interface AssertionVerificationStatus {
  isClinicallyVerified: boolean;
  verifiedAt: Date | null;
}

function mapRowToPublishedItem(
  row: ConsumerSafeAssertionRow,
  aggregateType: ClinicalAggregateType,
  aggregateId: string,
  verificationStatus?: AssertionVerificationStatus,
  citations?: ConsumerCitationItem[],
): PublishedAssertionItem {
  return {
    id: row.id,
    assertionRootId: row.assertionRootId,
    versionNumber: row.versionNumber,
    previousVersionId: row.previousVersionId ?? null,
    aggregateType,
    aggregateId,
    assertionType: row.assertionType,
    assertionKey: row.assertionKey,
    statementText: row.statementText,
    jurisdiction: row.jurisdiction,
    targetPopulation: row.targetPopulation,
    clinicalSetting: row.clinicalSetting,
    validUntilDate: row.validUntilDate ? String(row.validUntilDate) : null,
    publishedAt: toDate(row.updatedAt),
    isClinicallyVerified: verificationStatus?.isClinicallyVerified ?? false,
    verifiedAt: verificationStatus?.verifiedAt ?? null,
    citations: citations ?? [],
  };
}

export class DrizzleAssertionConsumptionStore implements AssertionConsumptionStore {
  constructor(private readonly db: DbClient) {}

  /**
   * Resolves an aggregate identifier (UUID or canonical slug) to its canonical UUID and slug.
   * Query-level guarantee: status = 'published'.
   * Returns null if not found or not published.
   */
  async resolveAggregateIdentity(
    aggregateType: ClinicalAggregateType,
    identifier: string,
    runner: DbRunner = this.db,
  ): Promise<ClinicalAggregateIdentity | null> {
    const isUuid = UUID_REGEX.test(identifier);

    switch (aggregateType) {
      case "drug": {
        const condition = isUuid
          ? eq(pocketDrugs.id, identifier)
          : eq(pocketDrugs.slug, identifier);
        const rows = await runner
          .select({ id: pocketDrugs.id, slug: pocketDrugs.slug })
          .from(pocketDrugs)
          .where(and(condition, eq(pocketDrugs.status, "published")))
          .limit(1);
        if (rows.length === 0) return null;
        return { canonicalId: rows[0].id, slug: rows[0].slug };
      }
      case "disease": {
        const condition = isUuid
          ? eq(pocketDiseases.id, identifier)
          : eq(pocketDiseases.slug, identifier);
        const rows = await runner
          .select({ id: pocketDiseases.id, slug: pocketDiseases.slug })
          .from(pocketDiseases)
          .where(and(condition, eq(pocketDiseases.status, "published")))
          .limit(1);
        if (rows.length === 0) return null;
        return { canonicalId: rows[0].id, slug: rows[0].slug };
      }
      case "treatment": {
        const condition = isUuid
          ? eq(pocketTreatments.id, identifier)
          : eq(pocketTreatments.slug, identifier);
        const rows = await runner
          .select({ id: pocketTreatments.id, slug: pocketTreatments.slug })
          .from(pocketTreatments)
          .where(and(condition, eq(pocketTreatments.status, "published")))
          .limit(1);
        if (rows.length === 0) return null;
        return { canonicalId: rows[0].id, slug: rows[0].slug };
      }
      case "emergency": {
        const condition = isUuid
          ? eq(pocketEmergencies.id, identifier)
          : eq(pocketEmergencies.slug, identifier);
        const rows = await runner
          .select({ id: pocketEmergencies.id, slug: pocketEmergencies.slug })
          .from(pocketEmergencies)
          .where(and(condition, eq(pocketEmergencies.status, "published")))
          .limit(1);
        if (rows.length === 0) return null;
        return { canonicalId: rows[0].id, slug: rows[0].slug };
      }
    }
  }

  /**
   * Validates whether the aggregate entity actually exists in its corresponding pillar table.
   * Supports both UUID and canonical slug.
   */
  async aggregateExists(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
    runner: DbRunner = this.db,
  ): Promise<boolean> {
    const identity = await this.resolveAggregateIdentity(aggregateType, aggregateId, runner);
    return identity !== null;
  }

  /**
   * Internal helper to fetch version within the current snapshot runner.
   */
  private async readCurrentVersion(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
    runner: DbRunner,
  ): Promise<number> {
    const rows = await runner
      .select({ currentVersion: pocketEntityVersionRegistry.currentVersion })
      .from(pocketEntityVersionRegistry)
      .where(
        and(
          eq(pocketEntityVersionRegistry.aggregateType, aggregateType),
          eq(pocketEntityVersionRegistry.aggregateId, aggregateId),
        ),
      )
      .limit(1);

    if (rows.length === 0 || rows[0].currentVersion === null) {
      return 0;
    }

    return Number(rows[0].currentVersion);
  }

  /**
   * Resolves authoritative clinical verification status and latest verification timestamp
   * for a set of physical assertion contexts by delegating strictly to the shared
   * Phase A Unified Verification Resolver (`resolveAssertionVerificationSummariesFromDb`).
   */
  async resolveVerificationStatuses(
    contexts: AssertionResolutionContext[],
    runner: DbRunner = this.db,
  ): Promise<Map<string, AssertionVerificationStatus>> {
    const result = new Map<string, AssertionVerificationStatus>();
    if (
      contexts.length === 0 ||
      !runner ||
      typeof (runner as unknown as { execute?: unknown }).execute !== "function"
    ) {
      return result;
    }

    const summaries = await resolveAssertionVerificationSummariesFromDb(contexts, runner);
    for (const [assertionId, summary] of summaries.entries()) {
      result.set(assertionId, {
        isClinicallyVerified: summary.isClinicallyVerified,
        verifiedAt: summary.isClinicallyVerified ? summary.lastValidApprovalTimestamp : null,
      });
    }

    return result;
  }

  /**
   * Fetch published assertions and authoritative entity version within a single
   * consistent snapshot (REPEATABLE READ READ ONLY).
   * Supports both UUID and canonical slug.
   */
  async findPublishedByAggregate(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
  ): Promise<AggregateAssertionsQueryResult | null> {
    const execute = async (runner: DbRunner): Promise<AggregateAssertionsQueryResult | null> => {
      // 1. Resolve aggregate identity (supports UUID or canonical slug)
      const identity = await this.resolveAggregateIdentity(aggregateType, aggregateId, runner);
      if (!identity) {
        return null;
      }
      const { canonicalId } = identity;

      // 2. Fetch current monotonic version from version registry using canonical UUID
      const currentVersion = await this.readCurrentVersion(aggregateType, canonicalId, runner);

      // 3. Select appropriate foreign key condition for aggregate pillar
      const aggregateColumn = this.resolveAggregateColumn(aggregateType);

      // 4. Execute query with strict query-level filter and explicit column projection
      // Explicit projection ensures release_id, created_at, foreign keys, and internal fields
      // are never retrieved from the database over the network.
      const rows = await runner
        .select({
          id: pocketScientificAssertions.id,
          assertionRootId: pocketScientificAssertions.assertionRootId,
          versionNumber: pocketScientificAssertions.versionNumber,
          previousVersionId: pocketScientificAssertions.previousVersionId,
          assertionType: pocketScientificAssertions.assertionType,
          assertionKey: pocketScientificAssertions.assertionKey,
          statementText: pocketScientificAssertions.statementText,
          jurisdiction: pocketScientificAssertions.jurisdiction,
          targetPopulation: pocketScientificAssertions.targetPopulation,
          clinicalSetting: pocketScientificAssertions.clinicalSetting,
          validUntilDate: pocketScientificAssertions.validUntilDate,
          updatedAt: pocketScientificAssertions.updatedAt,
        })
        .from(pocketScientificAssertions)
        .where(
          and(
            eq(aggregateColumn, canonicalId),
            eq(pocketScientificAssertions.status, "published"),
            isNull(pocketScientificAssertions.supersededAt),
            or(
              isNull(pocketScientificAssertions.validUntilDate),
              gte(pocketScientificAssertions.validUntilDate, sql`CURRENT_DATE`),
            ),
          ),
        )
        .orderBy(
          asc(pocketScientificAssertions.assertionKey),
          desc(pocketScientificAssertions.versionNumber),
          asc(pocketScientificAssertions.id),
        );

      const verificationContexts: AssertionResolutionContext[] = rows.map((r) => ({
        assertionId: r.id,
        aggregateType,
        aggregateId: canonicalId,
        assertionType: r.assertionType,
      }));
      const verificationStatuses = await this.resolveVerificationStatuses(verificationContexts, runner);

      const verifiedRows = rows.filter(
        (row) => verificationStatuses.get(row.id)?.isClinicallyVerified === true,
      );
      const citationsMap = await this.loadPublishedCitations(
        verifiedRows.map((r) => r.id),
        runner,
      );

      const assertions = verifiedRows.map((row) =>
        mapRowToPublishedItem(
          row,
          aggregateType,
          canonicalId,
          verificationStatuses.get(row.id),
          citationsMap.get(row.id) ?? [],
        ),
      );

      return {
        aggregateType,
        aggregateId: canonicalId,
        currentVersion,
        assertions,
      };
    };

    if (this.db && typeof this.db.transaction === "function") {
      return await this.db.transaction(execute, {
        isolationLevel: "repeatable read",
        accessMode: "read only",
      });
    }

    return await execute(this.db);
  }

  async getCurrentVersion(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
  ): Promise<number | null> {
    const execute = async (runner: DbRunner): Promise<number | null> => {
      const identity = await this.resolveAggregateIdentity(aggregateType, aggregateId, runner);
      if (!identity) {
        return null;
      }
      return await this.readCurrentVersion(aggregateType, identity.canonicalId, runner);
    };

    if (this.db && typeof this.db.transaction === "function") {
      return await this.db.transaction(execute, {
        isolationLevel: "repeatable read",
        accessMode: "read only",
      });
    }

    return await execute(this.db);
  }

  async findPublishedAssertionById(id: string): Promise<PublishedAssertionItem | null> {
    const execute = async (runner: DbRunner): Promise<PublishedAssertionItem | null> => {
      const rows = await runner
        .select({
          id: pocketScientificAssertions.id,
          assertionRootId: pocketScientificAssertions.assertionRootId,
          versionNumber: pocketScientificAssertions.versionNumber,
          previousVersionId: pocketScientificAssertions.previousVersionId,
          drugId: pocketScientificAssertions.drugId,
          diseaseId: pocketScientificAssertions.diseaseId,
          treatmentId: pocketScientificAssertions.treatmentId,
          emergencyId: pocketScientificAssertions.emergencyId,
          assertionType: pocketScientificAssertions.assertionType,
          assertionKey: pocketScientificAssertions.assertionKey,
          statementText: pocketScientificAssertions.statementText,
          jurisdiction: pocketScientificAssertions.jurisdiction,
          targetPopulation: pocketScientificAssertions.targetPopulation,
          clinicalSetting: pocketScientificAssertions.clinicalSetting,
          validUntilDate: pocketScientificAssertions.validUntilDate,
          updatedAt: pocketScientificAssertions.updatedAt,
        })
        .from(pocketScientificAssertions)
        .where(
          and(
            eq(pocketScientificAssertions.id, id),
            eq(pocketScientificAssertions.status, "published"),
            isNull(pocketScientificAssertions.supersededAt),
            or(
              isNull(pocketScientificAssertions.validUntilDate),
              gte(pocketScientificAssertions.validUntilDate, sql`CURRENT_DATE`),
            ),
          ),
        )
        .limit(1);

      if (rows.length === 0) {
        return null;
      }

      const row = rows[0];
      let aggregateType: ClinicalAggregateType = "drug";
      let aggregateId = "";
      if (row.drugId) {
        aggregateType = "drug";
        aggregateId = row.drugId;
      } else if (row.diseaseId) {
        aggregateType = "disease";
        aggregateId = row.diseaseId;
      } else if (row.treatmentId) {
        aggregateType = "treatment";
        aggregateId = row.treatmentId;
      } else if (row.emergencyId) {
        aggregateType = "emergency";
        aggregateId = row.emergencyId;
      }

      // Direct access protection: parent aggregate must also be published!
      const parentPublished = await this.aggregateExists(aggregateType, aggregateId, runner);
      if (!parentPublished) {
        return null;
      }

      const verificationStatuses = await this.resolveVerificationStatuses(
        [
          {
            assertionId: row.id,
            aggregateType,
            aggregateId,
            assertionType: row.assertionType,
          },
        ],
        runner,
      );

      const status = verificationStatuses.get(row.id);
      if (!status?.isClinicallyVerified) {
        return null;
      }

      const citationsMap = await this.loadPublishedCitations([row.id], runner);

      return mapRowToPublishedItem(
        row,
        aggregateType,
        aggregateId,
        status,
        citationsMap.get(row.id) ?? [],
      );
    };

    if (this.db && typeof this.db.transaction === "function") {
      return await this.db.transaction(execute, {
        isolationLevel: "repeatable read",
        accessMode: "read only",
      });
    }

    return await execute(this.db);
  }

  /**
   * Load consumer-safe published citations for a list of verified assertion IDs.
   * Strictly filters pocket_assertion_citations.status = 'published' and omits internal IDs/audit fields.
   */
  private async loadPublishedCitations(
    assertionIds: readonly string[],
    runner: DbRunner,
  ): Promise<Map<string, ConsumerCitationItem[]>> {
    const result = new Map<string, ConsumerCitationItem[]>();
    if (assertionIds.length === 0) {
      return result;
    }

    const rows = await runner
      .select({
        assertionId: pocketAssertionCitations.assertionId,
        sourceTitle: pocketSources.title,
        publisher: pocketSources.publisher,
        sourceType: pocketSources.sourceType,
        editionOrVersion: pocketSources.editionOrVersion,
        publicationDate: pocketSources.publicationDate,
        doi: pocketSources.doi,
        canonicalUrl: pocketSources.canonicalUrl,
        locationReference: pocketAssertionCitations.locationReference,
        evidenceGrade: pocketAssertionCitations.evidenceGrade,
        accessedAt: pocketAssertionCitations.accessedAt,
      })
      .from(pocketAssertionCitations)
      .innerJoin(pocketSources, eq(pocketAssertionCitations.sourceId, pocketSources.id))
      .where(
        and(
          inArray(pocketAssertionCitations.assertionId, [...assertionIds]),
          eq(pocketAssertionCitations.status, "published"),
          eq(pocketSources.auditStatus, "approved"),
          or(
            isNull(pocketSources.validUntilDate),
            gte(pocketSources.validUntilDate, sql`CURRENT_DATE`),
          ),
        ),
      )
      .orderBy(asc(pocketAssertionCitations.createdAt));

    for (const r of rows) {
      const item: ConsumerCitationItem = {
        sourceTitle: r.sourceTitle,
        publisher: r.publisher,
        sourceType: r.sourceType,
        editionOrVersion: r.editionOrVersion,
        publicationDate: r.publicationDate ? String(r.publicationDate) : null,
        doi: r.doi ?? null,
        canonicalUrl: r.canonicalUrl ?? null,
        locationReference: r.locationReference,
        evidenceGrade: r.evidenceGrade ?? null,
        accessedAt: String(r.accessedAt),
      };
      const existing = result.get(r.assertionId) ?? [];
      existing.push(item);
      result.set(r.assertionId, existing);
    }

    return result;
  }

  /**
   * Shared transaction-scoped loader for verified, published, non-superseded, non-expired assertions.
   */
  private async loadVerifiedAssertionsInTx(
    aggregateType: ClinicalAggregateType,
    canonicalId: string,
    runner: DbRunner,
  ): Promise<PublishedAssertionItem[]> {
    const aggregateColumn = this.resolveAggregateColumn(aggregateType);
    const rows = await runner
      .select({
        id: pocketScientificAssertions.id,
        assertionRootId: pocketScientificAssertions.assertionRootId,
        versionNumber: pocketScientificAssertions.versionNumber,
        previousVersionId: pocketScientificAssertions.previousVersionId,
        assertionType: pocketScientificAssertions.assertionType,
        assertionKey: pocketScientificAssertions.assertionKey,
        statementText: pocketScientificAssertions.statementText,
        jurisdiction: pocketScientificAssertions.jurisdiction,
        targetPopulation: pocketScientificAssertions.targetPopulation,
        clinicalSetting: pocketScientificAssertions.clinicalSetting,
        validUntilDate: pocketScientificAssertions.validUntilDate,
        updatedAt: pocketScientificAssertions.updatedAt,
      })
      .from(pocketScientificAssertions)
      .where(
        and(
          eq(aggregateColumn, canonicalId),
          eq(pocketScientificAssertions.status, "published"),
          isNull(pocketScientificAssertions.supersededAt),
          or(
            isNull(pocketScientificAssertions.validUntilDate),
            gte(pocketScientificAssertions.validUntilDate, sql`CURRENT_DATE`),
          ),
        ),
      )
      .orderBy(
        asc(pocketScientificAssertions.assertionKey),
        desc(pocketScientificAssertions.versionNumber),
        asc(pocketScientificAssertions.id),
      );

    const verificationContexts: AssertionResolutionContext[] = rows.map((r) => ({
      assertionId: r.id,
      aggregateType,
      aggregateId: canonicalId,
      assertionType: r.assertionType,
    }));
    const verificationStatuses = await this.resolveVerificationStatuses(verificationContexts, runner);

    const verifiedRows = rows.filter(
      (row) => verificationStatuses.get(row.id)?.isClinicallyVerified === true,
    );
    const citationsMap = await this.loadPublishedCitations(
      verifiedRows.map((r) => r.id),
      runner,
    );

    return verifiedRows.map((row) =>
      mapRowToPublishedItem(
        row,
        aggregateType,
        canonicalId,
        verificationStatuses.get(row.id),
        citationsMap.get(row.id) ?? [],
      ),
    );
  }

  async getAggregateMetadata(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
  ): Promise<ClinicalAggregateMetadata | null> {
    const execute = async (runner: DbRunner): Promise<ClinicalAggregateMetadata | null> => {
      const identity = await this.resolveAggregateIdentity(aggregateType, aggregateId, runner);
      if (!identity) {
        return null;
      }
      const { canonicalId } = identity;

      // Enforce active aggregate-level safety override gate consistently with Consumption & Search
      if (await hasActiveAggregateSafetyOverride(aggregateType, canonicalId, runner)) {
        return null;
      }

      // Clinical Gate: verify whether the aggregate has valid, verified assertion backing for its summary
      const validAssertions = await this.loadVerifiedAssertionsInTx(
        aggregateType,
        canonicalId,
        runner,
      );
      const hasVerifiedContent = hasSummaryAssertionBacking(aggregateType, validAssertions);

      switch (aggregateType) {
        case "drug": {
          const rows = await runner
            .select({
              id: pocketDrugs.id,
              slug: pocketDrugs.slug,
              nameEn: pocketDrugs.genericNameEn,
              nameFa: pocketDrugs.genericNameFa,
              classification: pocketDrugs.drugClass,
              summary: pocketDrugs.mechanismOfAction,
              versionNumber: pocketDrugs.versionNumber,
              publishedAt: pocketDrugs.publishedAt,
            })
            .from(pocketDrugs)
            .where(and(eq(pocketDrugs.id, canonicalId), eq(pocketDrugs.status, "published")))
            .limit(1);
          if (rows.length === 0) return null;
          const r = rows[0];
          return {
            id: r.id,
            type: "drug",
            slug: r.slug,
            nameEn: r.nameEn,
            nameFa: r.nameFa,
            classification: r.classification,
            summary: hasVerifiedContent ? r.summary : "",
            versionNumber: r.versionNumber,
            publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
            hasVerifiedClinicalContent: hasVerifiedContent,
          };
        }
        case "disease": {
          const rows = await runner
            .select({
              id: pocketDiseases.id,
              slug: pocketDiseases.slug,
              nameEn: pocketDiseases.titleEn,
              nameFa: pocketDiseases.titleFa,
              classification: pocketDiseases.icd10Code,
              summary: pocketDiseases.definition,
              versionNumber: pocketDiseases.versionNumber,
              publishedAt: pocketDiseases.publishedAt,
            })
            .from(pocketDiseases)
            .where(and(eq(pocketDiseases.id, canonicalId), eq(pocketDiseases.status, "published")))
            .limit(1);
          if (rows.length === 0) return null;
          const r = rows[0];
          return {
            id: r.id,
            type: "disease",
            slug: r.slug,
            nameEn: r.nameEn,
            nameFa: r.nameFa,
            classification: r.classification || "Unclassified",
            summary: hasVerifiedContent ? r.summary : "",
            versionNumber: r.versionNumber,
            publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
            hasVerifiedClinicalContent: hasVerifiedContent,
          };
        }
        case "treatment": {
          const rows = await runner
            .select({
              id: pocketTreatments.id,
              slug: pocketTreatments.slug,
              nameEn: pocketTreatments.titleEn,
              nameFa: pocketTreatments.titleFa,
              classification: pocketTreatments.treatmentType,
              summary: pocketTreatments.pharmacologicalStrategy,
              versionNumber: pocketTreatments.versionNumber,
              publishedAt: pocketTreatments.publishedAt,
            })
            .from(pocketTreatments)
            .where(and(eq(pocketTreatments.id, canonicalId), eq(pocketTreatments.status, "published")))
            .limit(1);
          if (rows.length === 0) return null;
          const r = rows[0];
          return {
            id: r.id,
            type: "treatment",
            slug: r.slug,
            nameEn: r.nameEn,
            nameFa: r.nameFa,
            classification: r.classification,
            summary: hasVerifiedContent ? r.summary : "",
            versionNumber: r.versionNumber,
            publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
            hasVerifiedClinicalContent: hasVerifiedContent,
          };
        }
        case "emergency": {
          const rows = await runner
            .select({
              id: pocketEmergencies.id,
              slug: pocketEmergencies.slug,
              nameEn: pocketEmergencies.titleEn,
              nameFa: pocketEmergencies.titleFa,
              classification: pocketEmergencies.conditionType,
              summary: pocketEmergencies.immediateTriageGuidance,
              versionNumber: pocketEmergencies.versionNumber,
              publishedAt: pocketEmergencies.publishedAt,
            })
            .from(pocketEmergencies)
            .where(and(eq(pocketEmergencies.id, canonicalId), eq(pocketEmergencies.status, "published")))
            .limit(1);
          if (rows.length === 0) return null;
          const r = rows[0];
          return {
            id: r.id,
            type: "emergency",
            slug: r.slug,
            nameEn: r.nameEn,
            nameFa: r.nameFa,
            classification: r.classification,
            summary: hasVerifiedContent ? r.summary : "",
            versionNumber: r.versionNumber,
            publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
            hasVerifiedClinicalContent: hasVerifiedContent,
          };
        }
      }
    };

    if (this.db && typeof this.db.transaction === "function") {
      return await this.db.transaction(execute, {
        isolationLevel: "repeatable read",
        accessMode: "read only",
      });
    }

    return await execute(this.db);
  }

  private buildAssertionBackedSection(
    sectionKey: string,
    titleFa: string,
    allowedAssertionTypes: readonly string[],
    validAssertions: readonly PublishedAssertionItem[],
  ): ConsumerClinicalSection | null {
    const supporting = validAssertions.filter((a) =>
      allowedAssertionTypes.includes((a.assertionType ?? "").trim().toLowerCase()),
    );
    if (supporting.length === 0) {
      return null;
    }

    const seenCitations = new Map<string, ConsumerCitationItem>();
    for (const a of supporting) {
      for (const c of a.citations ?? []) {
        seenCitations.set(`${c.sourceTitle}:${c.locationReference}`, c);
      }
    }

    return {
      sectionKey,
      titleFa,
      content: supporting.map((a) => a.statementText).join("\n\n"),
      supportingAssertionIds: supporting.map((a) => a.id),
      isValid: true,
      isClinicallyVerified: true,
      citations: Array.from(seenCitations.values()),
    };
  }

  private buildClinicalSection(
    sectionKey: string,
    titleFa: string,
    rawContent: string | null | undefined,
    allowedAssertionTypes: readonly string[],
    validAssertions: readonly PublishedAssertionItem[],
  ): ConsumerClinicalSection | null {
    const clean = rawContent ? rawContent.trim() : "";
    if (!clean) return null;

    const supporting = validAssertions.filter((a) =>
      allowedAssertionTypes.includes((a.assertionType ?? "").trim().toLowerCase()),
    );
    if (supporting.length === 0) {
      return null;
    }

    const seenCitations = new Map<string, ConsumerCitationItem>();
    for (const a of supporting) {
      for (const c of a.citations ?? []) {
        seenCitations.set(`${c.sourceTitle}:${c.locationReference}`, c);
      }
    }

    return {
      sectionKey,
      titleFa,
      content: clean,
      supportingAssertionIds: supporting.map((a) => a.id),
      isValid: true,
      isClinicallyVerified: true,
      citations: Array.from(seenCitations.values()),
    };
  }

  async getAggregateClinicalProfile(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
  ): Promise<ConsumerClinicalProfile | null> {
    const execute = async (runner: DbRunner): Promise<ConsumerClinicalProfile | null> => {
      const identity = await this.resolveAggregateIdentity(aggregateType, aggregateId, runner);
      if (!identity) {
        return null;
      }
      const { canonicalId } = identity;

      if (await hasActiveAggregateSafetyOverride(aggregateType, canonicalId, runner)) {
        return null;
      }

      const validAssertions = await this.loadVerifiedAssertionsInTx(
        aggregateType,
        canonicalId,
        runner,
      );
      const validAssertionIds = validAssertions.map((a) => a.id);

      const sections: ConsumerClinicalSection[] = [];
      let identityObj: ConsumerClinicalProfile["identity"] | null = null;
      const specializedData: ConsumerClinicalProfile["specializedData"] = {
        dosingRules: [],
        renalAdjustments: [],
        hepaticAdjustments: [],
        safetyProfiles: [],
        emergencySteps: [],
        emergencyMedications: [],
      };

      switch (aggregateType) {
        case "drug": {
          const rows = await runner
            .select({
              id: pocketDrugs.id,
              slug: pocketDrugs.slug,
              nameEn: pocketDrugs.genericNameEn,
              nameFa: pocketDrugs.genericNameFa,
              brandNames: pocketDrugs.brandNames,
              classification: pocketDrugs.drugClass,
              versionNumber: pocketDrugs.versionNumber,
              publishedAt: pocketDrugs.publishedAt,
            })
            .from(pocketDrugs)
            .where(and(eq(pocketDrugs.id, canonicalId), eq(pocketDrugs.status, "published")))
            .limit(1);
          if (rows.length === 0) return null;
          const r = rows[0];
          identityObj = {
            id: r.id,
            type: "drug",
            slug: r.slug,
            nameEn: r.nameEn,
            nameFa: r.nameFa,
            classification: r.classification,
            publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
            versionNumber: r.versionNumber,
            brandNames:
              Array.isArray(r.brandNames) && r.brandNames.length > 0
                ? (r.brandNames as string[])
                : undefined,
          };

          const candidateSections = [
            this.buildAssertionBackedSection(
              "mechanism_of_action",
              "مکانیسم اثر",
              ["mechanism_of_action", "pharmacology_mechanism"],
              validAssertions,
            ),
            this.buildAssertionBackedSection(
              "standard_adult_dose",
              "دوز استاندارد بزرگسالان",
              ["dosing", "dosing_rule"],
              validAssertions,
            ),
            this.buildAssertionBackedSection(
              "therapeutic_monitoring",
              "پایش درمان",
              ["therapeutic_monitoring"],
              validAssertions,
            ),
            this.buildAssertionBackedSection(
              "counseling_points",
              "نکات مشاوره‌ای بیمار",
              ["counseling", "counseling_points"],
              validAssertions,
            ),
            this.buildAssertionBackedSection(
              "toxicity_and_overdose",
              "مسمومیت و مصرف بیش‌ازحد",
              ["toxicity_overdose"],
              validAssertions,
            ),
          ];
          for (const s of candidateSections) {
            if (s) sections.push(s);
          }

          if (validAssertionIds.length > 0) {
            const [dosingRows, renalRows, hepaticRows, safetyRows] = await Promise.all([
              runner
                .select({
                  assertionId: pocketDrugDosingRules.assertionId,
                  regimenStage: pocketDrugDosingRules.regimenStage,
                  administrationModality: pocketDrugDosingRules.administrationModality,
                  dosingBasis: pocketDrugDosingRules.dosingBasis,
                  doseAmountMin: pocketDrugDosingRules.doseAmountMin,
                  doseAmountMax: pocketDrugDosingRules.doseAmountMax,
                  doseUnit: pocketDrugDosingRules.doseUnit,
                  perWeightUnit: pocketDrugDosingRules.perWeightUnit,
                  perBsaUnit: pocketDrugDosingRules.perBsaUnit,
                  infusionRateValueMin: pocketDrugDosingRules.infusionRateValueMin,
                  infusionRateValueMax: pocketDrugDosingRules.infusionRateValueMax,
                  infusionRateUnit: pocketDrugDosingRules.infusionRateUnit,
                  compatibleDiluents: pocketDrugDosingRules.compatibleDiluents,
                  route: pocketDrugDosingRules.route,
                  frequency: pocketDrugDosingRules.frequency,
                  scheduleType: pocketDrugDosingRules.scheduleType,
                  maxSingleDoseAmount: pocketDrugDosingRules.maxSingleDoseAmount,
                  maxDailyDoseAmount: pocketDrugDosingRules.maxDailyDoseAmount,
                  populationTier: pocketDrugDosingRules.populationTier,
                  pregnancyTrimester: pocketDrugDosingRules.pregnancyTrimester,
                  lactationCompatibility: pocketDrugDosingRules.lactationCompatibility,
                  instructionsPersian: pocketDrugDosingRules.instructionsPersian,
                })
                .from(pocketDrugDosingRules)
                .where(
                  and(
                    eq(pocketDrugDosingRules.drugId, canonicalId),
                    eq(pocketDrugDosingRules.status, "published"),
                    inArray(pocketDrugDosingRules.assertionId, validAssertionIds),
                  ),
                ),
              runner
                .select({
                  assertionId: pocketDrugRenalAdjustments.assertionId,
                  metricType: pocketDrugRenalAdjustments.metricType,
                  tierMinMlMin: pocketDrugRenalAdjustments.tierMinMlMin,
                  tierMaxMlMin: pocketDrugRenalAdjustments.tierMaxMlMin,
                  dialysisSetting: pocketDrugRenalAdjustments.dialysisSetting,
                  adjustmentType: pocketDrugRenalAdjustments.adjustmentType,
                  adjustedDoseAmount: pocketDrugRenalAdjustments.adjustedDoseAmount,
                  adjustedDoseUnit: pocketDrugRenalAdjustments.adjustedDoseUnit,
                  adjustedFrequency: pocketDrugRenalAdjustments.adjustedFrequency,
                  percentageOfNormalDose: pocketDrugRenalAdjustments.percentageOfNormalDose,
                  dialysisSupplementNotes: pocketDrugRenalAdjustments.dialysisSupplementNotes,
                  clinicalGuidancePersian: pocketDrugRenalAdjustments.clinicalGuidancePersian,
                })
                .from(pocketDrugRenalAdjustments)
                .where(
                  and(
                    eq(pocketDrugRenalAdjustments.drugId, canonicalId),
                    eq(pocketDrugRenalAdjustments.status, "published"),
                    inArray(pocketDrugRenalAdjustments.assertionId, validAssertionIds),
                  ),
                ),
              runner
                .select({
                  assertionId: pocketDrugHepaticAdjustments.assertionId,
                  childPughClass: pocketDrugHepaticAdjustments.childPughClass,
                  adjustmentAction: pocketDrugHepaticAdjustments.adjustmentAction,
                  percentageDoseReduction: pocketDrugHepaticAdjustments.percentageDoseReduction,
                  clinicalGuidancePersian: pocketDrugHepaticAdjustments.clinicalGuidancePersian,
                })
                .from(pocketDrugHepaticAdjustments)
                .where(
                  and(
                    eq(pocketDrugHepaticAdjustments.drugId, canonicalId),
                    eq(pocketDrugHepaticAdjustments.status, "published"),
                    inArray(pocketDrugHepaticAdjustments.assertionId, validAssertionIds),
                  ),
                ),
              runner
                .select({
                  assertionId: pocketDrugSafetyProfiles.assertionId,
                  profileType: pocketDrugSafetyProfiles.profileType,
                  clinicalTerm: pocketDrugSafetyProfiles.clinicalTerm,
                  severity: pocketDrugSafetyProfiles.severity,
                  incidencePercentageMin: pocketDrugSafetyProfiles.incidencePercentageMin,
                  incidencePercentageMax: pocketDrugSafetyProfiles.incidencePercentageMax,
                  clinicalManagementNotes: pocketDrugSafetyProfiles.clinicalManagementNotes,
                })
                .from(pocketDrugSafetyProfiles)
                .where(
                  and(
                    eq(pocketDrugSafetyProfiles.drugId, canonicalId),
                    eq(pocketDrugSafetyProfiles.status, "published"),
                    inArray(pocketDrugSafetyProfiles.assertionId, validAssertionIds),
                  ),
                ),
            ]);
            specializedData.dosingRules = dosingRows.map((d) => ({
              ...d,
              compatibleDiluents: Array.isArray(d.compatibleDiluents)
                ? (d.compatibleDiluents as string[])
                : null,
            }));
            specializedData.renalAdjustments = renalRows;
            specializedData.hepaticAdjustments = hepaticRows;
            specializedData.safetyProfiles = safetyRows;
          }
          break;
        }
        case "disease": {
          const rows = await runner
            .select({
              id: pocketDiseases.id,
              slug: pocketDiseases.slug,
              nameEn: pocketDiseases.titleEn,
              nameFa: pocketDiseases.titleFa,
              classification: pocketDiseases.icd10Code,
              definition: pocketDiseases.definition,
              etiology: pocketDiseases.etiology,
              pathophysiology: pocketDiseases.pathophysiology,
              prognosis: pocketDiseases.prognosis,
              clinicalPearls: pocketDiseases.clinicalPearls,
              versionNumber: pocketDiseases.versionNumber,
              publishedAt: pocketDiseases.publishedAt,
            })
            .from(pocketDiseases)
            .where(and(eq(pocketDiseases.id, canonicalId), eq(pocketDiseases.status, "published")))
            .limit(1);
          if (rows.length === 0) return null;
          const r = rows[0];
          identityObj = {
            id: r.id,
            type: "disease",
            slug: r.slug,
            nameEn: r.nameEn,
            nameFa: r.nameFa,
            classification: r.classification || "Unclassified",
            publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
            versionNumber: r.versionNumber,
          };
          const candidateSections = [
            this.buildClinicalSection(
              "definition",
              "تعریف بیماری",
              r.definition,
              SUMMARY_BACKING_ASSERTION_TYPES.disease,
              validAssertions,
            ),
            this.buildClinicalSection(
              "etiology",
              "اتیولوژی",
              r.etiology,
              ["general_info", "general_information", "pathophysiology"],
              validAssertions,
            ),
            this.buildClinicalSection(
              "pathophysiology",
              "پاتوفیزیولوژی",
              r.pathophysiology,
              ["general_info", "general_information", "pathophysiology"],
              validAssertions,
            ),
            this.buildClinicalSection(
              "prognosis",
              "پیش‌آگهی",
              r.prognosis,
              ["general_info", "general_information"],
              validAssertions,
            ),
            this.buildClinicalSection(
              "clinical_pearls",
              "نکات کلیدی بالینی",
              r.clinicalPearls,
              ["general_info", "general_information", "safety_warning"],
              validAssertions,
            ),
          ];
          for (const s of candidateSections) {
            if (s) sections.push(s);
          }
          break;
        }
        case "treatment": {
          const rows = await runner
            .select({
              id: pocketTreatments.id,
              slug: pocketTreatments.slug,
              nameEn: pocketTreatments.titleEn,
              nameFa: pocketTreatments.titleFa,
              classification: pocketTreatments.treatmentType,
              pharmacologicalStrategy: pocketTreatments.pharmacologicalStrategy,
              nonPharmacologicalApproach: pocketTreatments.nonPharmacologicalApproach,
              efficacyMonitoring: pocketTreatments.efficacyMonitoring,
              safetyMonitoring: pocketTreatments.safetyMonitoring,
              guidelineSummary: pocketTreatments.guidelineSummary,
              versionNumber: pocketTreatments.versionNumber,
              publishedAt: pocketTreatments.publishedAt,
            })
            .from(pocketTreatments)
            .where(and(eq(pocketTreatments.id, canonicalId), eq(pocketTreatments.status, "published")))
            .limit(1);
          if (rows.length === 0) return null;
          const r = rows[0];
          identityObj = {
            id: r.id,
            type: "treatment",
            slug: r.slug,
            nameEn: r.nameEn,
            nameFa: r.nameFa,
            classification: r.classification,
            publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
            versionNumber: r.versionNumber,
          };
          const candidateSections = [
            this.buildClinicalSection(
              "pharmacological_strategy",
              "استراتژی دارویی",
              r.pharmacologicalStrategy,
              SUMMARY_BACKING_ASSERTION_TYPES.treatment,
              validAssertions,
            ),
            this.buildClinicalSection(
              "non_pharmacological_approach",
              "رویکرد غیردارویی",
              r.nonPharmacologicalApproach,
              ["general_info", "general_information"],
              validAssertions,
            ),
            this.buildClinicalSection(
              "efficacy_monitoring",
              "پایش اثربخشی",
              r.efficacyMonitoring,
              ["dosing", "dosing_rule", "general_info", "general_information"],
              validAssertions,
            ),
            this.buildClinicalSection(
              "safety_monitoring",
              "پایش ایمنی",
              r.safetyMonitoring,
              ["safety_warning", "dosing", "dosing_rule"],
              validAssertions,
            ),
            this.buildClinicalSection(
              "guideline_summary",
              "خلاصه گایدلاین",
              r.guidelineSummary,
              ["general_info", "general_information"],
              validAssertions,
            ),
          ];
          for (const s of candidateSections) {
            if (s) sections.push(s);
          }
          break;
        }
        case "emergency": {
          const rows = await runner
            .select({
              id: pocketEmergencies.id,
              slug: pocketEmergencies.slug,
              nameEn: pocketEmergencies.titleEn,
              nameFa: pocketEmergencies.titleFa,
              classification: pocketEmergencies.conditionType,
              immediateTriageGuidance: pocketEmergencies.immediateTriageGuidance,
              referralAndEscalationCriteria: pocketEmergencies.referralAndEscalationCriteria,
              versionNumber: pocketEmergencies.versionNumber,
              publishedAt: pocketEmergencies.publishedAt,
            })
            .from(pocketEmergencies)
            .where(and(eq(pocketEmergencies.id, canonicalId), eq(pocketEmergencies.status, "published")))
            .limit(1);
          if (rows.length === 0) return null;
          const r = rows[0];
          identityObj = {
            id: r.id,
            type: "emergency",
            slug: r.slug,
            nameEn: r.nameEn,
            nameFa: r.nameFa,
            classification: r.classification,
            publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
            versionNumber: r.versionNumber,
          };
          const candidateSections = [
            this.buildClinicalSection(
              "immediate_triage_guidance",
              "راهنمای فوری تریاژ",
              r.immediateTriageGuidance,
              SUMMARY_BACKING_ASSERTION_TYPES.emergency,
              validAssertions,
            ),
            this.buildClinicalSection(
              "referral_and_escalation_criteria",
              "معیارهای ارجاع و Escalation",
              r.referralAndEscalationCriteria,
              ["emergency", "emergency_protocol", "emergency_triage"],
              validAssertions,
            ),
          ];
          for (const s of candidateSections) {
            if (s) sections.push(s);
          }

          if (validAssertionIds.length > 0) {
            const [stepRows, medRows] = await Promise.all([
              runner
                .select({
                  assertionId: pocketEmergencySteps.assertionId,
                  stepOrder: pocketEmergencySteps.stepOrder,
                  actionTitle: pocketEmergencySteps.actionTitle,
                  actionDetails: pocketEmergencySteps.actionDetails,
                  targetTimeWindowMinutes: pocketEmergencySteps.targetTimeWindowMinutes,
                  isCriticalImmediate: pocketEmergencySteps.isCriticalImmediate,
                })
                .from(pocketEmergencySteps)
                .where(
                  and(
                    eq(pocketEmergencySteps.emergencyId, canonicalId),
                    eq(pocketEmergencySteps.status, "published"),
                    inArray(pocketEmergencySteps.assertionId, validAssertionIds),
                  ),
                )
                .orderBy(asc(pocketEmergencySteps.stepOrder)),
              runner
                .select({
                  assertionId: pocketEmergencyMedications.assertionId,
                  drugId: pocketEmergencyMedications.drugId,
                  drugNameFa: pocketDrugs.genericNameFa,
                  drugNameEn: pocketDrugs.genericNameEn,
                  stepOrder: pocketEmergencyMedications.stepOrder,
                  doseAmount: pocketEmergencyMedications.doseAmount,
                  doseUnit: pocketEmergencyMedications.doseUnit,
                  route: pocketEmergencyMedications.route,
                  administrationRate: pocketEmergencyMedications.administrationRate,
                  dilutionInstructions: pocketEmergencyMedications.dilutionInstructions,
                  maxEmergencyDose: pocketEmergencyMedications.maxEmergencyDose,
                  criticalPrecautions: pocketEmergencyMedications.criticalPrecautions,
                })
                .from(pocketEmergencyMedications)
                .innerJoin(
                  pocketDrugs,
                  and(
                    eq(pocketEmergencyMedications.drugId, pocketDrugs.id),
                    eq(pocketDrugs.status, "published"),
                  ),
                )
                .where(
                  and(
                    eq(pocketEmergencyMedications.emergencyId, canonicalId),
                    eq(pocketEmergencyMedications.status, "published"),
                    inArray(pocketEmergencyMedications.assertionId, validAssertionIds),
                  ),
                )
                .orderBy(asc(pocketEmergencyMedications.stepOrder)),
            ]);
            specializedData.emergencySteps = stepRows;
            specializedData.emergencyMedications = medRows;
          }
          break;
        }
      }

      if (!identityObj) {
        return null;
      }

      return {
        identity: identityObj,
        clinicalSections: sections,
        specializedData,
        evidence: {
          totalVerifiedAssertions: validAssertions.length,
          assertions: validAssertions,
        },
      };
    };

    if (this.db && typeof this.db.transaction === "function") {
      return await this.db.transaction(execute, {
        isolationLevel: "repeatable read",
        accessMode: "read only",
      });
    }

    return await execute(this.db);
  }

  private resolveAggregateColumn(aggregateType: ClinicalAggregateType) {
    switch (aggregateType) {
      case "drug":
        return pocketScientificAssertions.drugId;
      case "disease":
        return pocketScientificAssertions.diseaseId;
      case "treatment":
        return pocketScientificAssertions.treatmentId;
      case "emergency":
        return pocketScientificAssertions.emergencyId;
    }
  }
}

