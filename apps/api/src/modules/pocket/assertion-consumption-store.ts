/**
 * AVANA Pocket — Assertion Consumption Store Interface & In-Memory Implementation.
 *
 * Implements Phase 2C-4A persistence contracts for reading published clinical assertions
 * and their authoritative entity version:
 * - Strictly filters `status = 'published' AND superseded_at IS NULL` at the query level.
 * - Resolves the current authoritative version from `pocket_entity_version_registry`.
 * - Projects only clinical consumer-safe fields, strictly omitting internal review/verification/audit data.
 */

import type { ScientificAssertionRecord } from "./assertion-review-store.js";
import type { EntityVersionRecord } from "./assertion-publishing-store.js";
import {
  evaluateAssertionVerificationSummary,
  type RawAssertionVerificationRow,
  type RawClinicalConflictRow,
  type RawReviewerCredentialRow,
  type RawSafetyOverrideRow,
} from "./assertion-verification-resolver.js";

export type ClinicalAggregateType = "drug" | "disease" | "treatment" | "emergency";

export const VALID_CLINICAL_AGGREGATE_TYPES: readonly ClinicalAggregateType[] = [
  "drug",
  "disease",
  "treatment",
  "emergency",
] as const;

export interface ConsumerCitationItem {
  sourceTitle: string;
  publisher: string;
  sourceType: string;
  editionOrVersion: string;
  publicationDate: string | null;
  doi: string | null;
  canonicalUrl: string | null;
  locationReference: string;
  evidenceGrade: string | null;
  accessedAt: string;
}

/**
 * Public, consumer-safe representation of a published scientific assertion.
 * Strictly excludes reviewer identities, clinical review critiques, and internal audit logs.
 */
export interface PublishedAssertionItem {
  id: string;
  assertionRootId: string;
  versionNumber: number;
  previousVersionId: string | null;
  aggregateType: ClinicalAggregateType;
  aggregateId: string;
  assertionType: string;
  assertionKey: string;
  statementText: string;
  jurisdiction: string;
  targetPopulation: string;
  clinicalSetting: string;
  validUntilDate: string | null;
  publishedAt: Date;
  isClinicallyVerified: boolean;
  verifiedAt: Date | null;
  citations?: ConsumerCitationItem[];
}

export interface AggregateAssertionsQueryResult {
  aggregateType: ClinicalAggregateType;
  aggregateId: string;
  currentVersion: number;
  assertions: PublishedAssertionItem[];
}

export interface ClinicalAggregateMetadata {
  id: string;
  type: ClinicalAggregateType;
  slug: string;
  nameEn: string;
  nameFa: string;
  classification: string;
  summary: string;
  publishedAt: string | null;
  versionNumber: number;
  hasVerifiedClinicalContent?: boolean;
  brandNames?: string[];
}

export interface ConsumerClinicalSection {
  sectionKey: string;
  titleFa: string;
  content: string | null;
  supportingAssertionIds: string[];
  isValid: boolean;
  isClinicallyVerified: boolean;
  citations: ConsumerCitationItem[];
}

export interface ConsumerDrugDosingRule {
  assertionId: string;
  regimenStage: string;
  administrationModality: string;
  dosingBasis: string;
  doseAmountMin: string;
  doseAmountMax: string | null;
  doseUnit: string;
  perWeightUnit: string | null;
  perBsaUnit: string | null;
  infusionRateValueMin: string | null;
  infusionRateValueMax: string | null;
  infusionRateUnit: string | null;
  compatibleDiluents: string[] | null;
  route: string;
  frequency: string;
  scheduleType: string;
  maxSingleDoseAmount: string | null;
  maxDailyDoseAmount: string | null;
  populationTier: string;
  pregnancyTrimester: string;
  lactationCompatibility: string;
  instructionsPersian: string;
}

export interface ConsumerDrugRenalAdjustment {
  assertionId: string;
  metricType: string;
  tierMinMlMin: string;
  tierMaxMlMin: string;
  dialysisSetting: string;
  adjustmentType: string;
  adjustedDoseAmount: string | null;
  adjustedDoseUnit: string | null;
  adjustedFrequency: string | null;
  percentageOfNormalDose: string | null;
  dialysisSupplementNotes: string | null;
  clinicalGuidancePersian: string;
}

export interface ConsumerDrugHepaticAdjustment {
  assertionId: string;
  childPughClass: string;
  adjustmentAction: string;
  percentageDoseReduction: string | null;
  clinicalGuidancePersian: string;
}

export interface ConsumerDrugSafetyProfile {
  assertionId: string;
  profileType: string;
  clinicalTerm: string;
  severity: string | null;
  incidencePercentageMin: string | null;
  incidencePercentageMax: string | null;
  clinicalManagementNotes: string | null;
}

export interface ConsumerEmergencyStep {
  assertionId: string;
  stepOrder: number;
  actionTitle: string;
  actionDetails: string;
  targetTimeWindowMinutes: number | null;
  isCriticalImmediate: boolean;
}

export interface ConsumerEmergencyMedication {
  assertionId: string;
  drugId: string;
  drugNameFa: string;
  drugNameEn: string;
  stepOrder: number;
  doseAmount: string;
  doseUnit: string;
  route: string;
  administrationRate: string | null;
  dilutionInstructions: string | null;
  maxEmergencyDose: string | null;
  criticalPrecautions: string | null;
}

export interface ConsumerClinicalProfile {
  identity: {
    id: string;
    type: ClinicalAggregateType;
    slug: string;
    nameEn: string;
    nameFa: string;
    classification: string;
    publishedAt: string | null;
    versionNumber: number;
    brandNames?: string[];
  };
  clinicalSections: ConsumerClinicalSection[];
  specializedData: {
    dosingRules: ConsumerDrugDosingRule[];
    renalAdjustments: ConsumerDrugRenalAdjustment[];
    hepaticAdjustments: ConsumerDrugHepaticAdjustment[];
    safetyProfiles: ConsumerDrugSafetyProfile[];
    emergencySteps: ConsumerEmergencyStep[];
    emergencyMedications: ConsumerEmergencyMedication[];
  };
  evidence: {
    totalVerifiedAssertions: number;
    assertions: PublishedAssertionItem[];
  };
}

export const SUMMARY_BACKING_ASSERTION_TYPES: Readonly<
  Record<ClinicalAggregateType, readonly string[]>
> = {
  drug: ["mechanism_of_action", "pharmacology_mechanism", "general_info", "general_information"],
  disease: ["general_info", "general_information", "definition", "pathophysiology"],
  treatment: ["general_info", "general_information", "dosing", "dosing_rule", "treatment_strategy"],
  emergency: [
    "emergency",
    "emergency_protocol",
    "emergency_triage",
    "general_info",
    "general_information",
  ],
};

export function hasSummaryAssertionBacking(
  aggregateType: ClinicalAggregateType,
  assertions: readonly Pick<PublishedAssertionItem, "assertionType">[],
): boolean {
  if (assertions.length === 0) return false;
  const allowed = SUMMARY_BACKING_ASSERTION_TYPES[aggregateType] ?? [];
  return assertions.some((a) => allowed.includes((a.assertionType ?? "").trim().toLowerCase()));
}

export interface ClinicalAggregateIdentity {
  canonicalId: string;
  slug: string;
}

export interface AssertionConsumptionStore {
  /**
   * Resolve an aggregate identifier (UUID or canonical slug) to its canonical UUID and slug.
   * Guarantees status = 'published' at the database query level.
   * Returns null if not found or not published.
   */
  resolveAggregateIdentity(
    aggregateType: ClinicalAggregateType,
    identifier: string,
  ): Promise<ClinicalAggregateIdentity | null>;

  /**
   * Fetch all active, published assertions for a specific clinical aggregate.
   * Query-level guarantee: status = 'published' AND superseded_at IS NULL.
   * Returns current entity version and ordered assertions list.
   * Returns null if the clinical aggregate does not exist.
   */
  findPublishedByAggregate(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
  ): Promise<AggregateAssertionsQueryResult | null>;

  /**
   * Fetch a single published assertion by ID.
   * Query-level guarantee: status = 'published' AND superseded_at IS NULL.
   * Returns null if not found or not published.
   */
  findPublishedAssertionById(
    id: string,
  ): Promise<PublishedAssertionItem | null>;

  /**
   * Fetch aggregate metadata (name, classification, summary, version).
   * Returns null if aggregate does not exist.
   */
  getAggregateMetadata(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
  ): Promise<ClinicalAggregateMetadata | null>;

  /**
   * Fetch structured clinical profile for a clinical aggregate (Phase 2A).
   * Enforces per-section assertion backing, clinical validity, and safety overrides.
   */
  getAggregateClinicalProfile(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
  ): Promise<ConsumerClinicalProfile | null>;

  /**
   * Fetch only the current monotonic version number for a clinical aggregate.
   * Returns null if the clinical aggregate does not exist.
   */
  getCurrentVersion(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
  ): Promise<number | null>;

  /**
   * Check whether the clinical aggregate entity actually exists.
   */
  aggregateExists(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
  ): Promise<boolean>;
}

export interface InMemoryVerificationRecord {
  id: string;
  assertionId: string;
  reviewerUserId: string;
  verificationAction: "clinical_verified" | "clinical_rejected";
  clinicalReviewNotes?: string;
  parentVerificationId?: string | null;
  verifiedAt: Date;
}

export interface InMemoryReviewerCredential {
  id?: string;
  userId: string;
  isActive: boolean;
  suspendedAt: Date | null;
  revokedAt?: Date | null;
  licenseExpiresAt: Date;
  grantedAt?: Date;
  createdAt?: Date;
}

export interface InMemoryClinicalConflict {
  id: string;
  assertionAId: string;
  assertionBId: string;
  status: "active_discrepancy" | "resolved" | "dismissed";
  resolvedAt?: Date | null;
  resolutionSeq?: number | null;
}

export interface InMemorySafetyOverride {
  id: string;
  targetEntityType: string;
  targetEntityId: string;
  actionState: string;
  isActive: boolean;
}

/**
 * In-memory implementation for unit testing and local development.
 */
function isAssertionValidAtCurrentDate(validUntilDate: string | null): boolean {
  if (!validUntilDate) {
    return true;
  }
  const todayIso = new Date().toISOString().slice(0, 10);
  return validUntilDate.slice(0, 10) >= todayIso;
}

export class InMemoryAssertionConsumptionStore implements AssertionConsumptionStore {
  private readonly assertions: Map<string, ScientificAssertionRecord>;
  private readonly versionRegistry: Map<string, EntityVersionRecord>;
  private readonly registeredAggregates: Set<string>;
  private readonly draftAggregates: Set<string>;
  private readonly metadataRegistry: Map<string, ClinicalAggregateMetadata>;
  private readonly verifications: InMemoryVerificationRecord[] = [];
  private readonly reviewerCredentials: InMemoryReviewerCredential[] = [];
  private readonly conflicts: InMemoryClinicalConflict[] = [];
  private readonly safetyOverrides: InMemorySafetyOverride[] = [];
  private readonly citationsByAssertion = new Map<
    string,
    Array<
      ConsumerCitationItem & {
        status: string;
        auditStatus: string;
        sourceValidUntilDate: string | null;
      }
    >
  >();
  private readonly drugDosingRules: Array<ConsumerDrugDosingRule & { drugId: string; status: string }> = [];
  private readonly drugRenalAdjustments: Array<ConsumerDrugRenalAdjustment & { drugId: string; status: string }> = [];
  private readonly drugHepaticAdjustments: Array<ConsumerDrugHepaticAdjustment & { drugId: string; status: string }> = [];
  private readonly drugSafetyProfiles: Array<ConsumerDrugSafetyProfile & { drugId: string; status: string }> = [];
  private readonly emergencySteps: Array<ConsumerEmergencyStep & { emergencyId: string; status: string }> = [];
  private readonly emergencyMedications: Array<ConsumerEmergencyMedication & { emergencyId: string; status: string }> = [];

  constructor(
    sharedAssertions?: Map<string, ScientificAssertionRecord>,
    sharedVersionRegistry?: Map<string, EntityVersionRecord>,
    initialAggregates?: Iterable<string>,
    initialMetadata?: Iterable<[string, ClinicalAggregateMetadata]>,
  ) {
    this.assertions = sharedAssertions ?? new Map<string, ScientificAssertionRecord>();
    this.versionRegistry = sharedVersionRegistry ?? new Map<string, EntityVersionRecord>();
    this.registeredAggregates = new Set<string>(initialAggregates ?? []);
    this.draftAggregates = new Set<string>();
    this.metadataRegistry = new Map<string, ClinicalAggregateMetadata>(initialMetadata ?? []);
  }

  registerVerification(verification: InMemoryVerificationRecord): void {
    this.verifications.push(verification);
  }

  registerReviewerCredential(credential: InMemoryReviewerCredential): void {
    this.reviewerCredentials.push(credential);
  }

  registerConflict(conflict: InMemoryClinicalConflict): void {
    this.conflicts.push(conflict);
  }

  registerSafetyOverride(override: InMemorySafetyOverride): void {
    this.safetyOverrides.push(override);
  }

  registerCitation(
    assertionId: string,
    citation: ConsumerCitationItem & {
      status: string;
      auditStatus?: string;
      sourceValidUntilDate?: string | null;
    },
  ): void {
    const existing = this.citationsByAssertion.get(assertionId) ?? [];
    existing.push({
      ...citation,
      auditStatus: citation.auditStatus ?? "pending_legal_review",
      sourceValidUntilDate: citation.sourceValidUntilDate ?? null,
    });
    this.citationsByAssertion.set(assertionId, existing);
  }

  registerDrugDosingRule(rule: ConsumerDrugDosingRule & { drugId: string; status: string }): void {
    this.drugDosingRules.push(rule);
  }

  registerDrugRenalAdjustment(
    adj: ConsumerDrugRenalAdjustment & { drugId: string; status: string },
  ): void {
    this.drugRenalAdjustments.push(adj);
  }

  registerDrugHepaticAdjustment(
    adj: ConsumerDrugHepaticAdjustment & { drugId: string; status: string },
  ): void {
    this.drugHepaticAdjustments.push(adj);
  }

  registerDrugSafetyProfile(
    profile: ConsumerDrugSafetyProfile & { drugId: string; status: string },
  ): void {
    this.drugSafetyProfiles.push(profile);
  }

  registerEmergencyStep(
    step: ConsumerEmergencyStep & { emergencyId: string; status: string },
  ): void {
    this.emergencySteps.push(step);
  }

  registerEmergencyMedication(
    med: ConsumerEmergencyMedication & { emergencyId: string; status: string },
  ): void {
    this.emergencyMedications.push(med);
  }

  private getPublishedCitationsForAssertion(assertionId: string): ConsumerCitationItem[] {
    const rows = this.citationsByAssertion.get(assertionId) ?? [];
    return rows
      .filter(
        (c) =>
          c.status === "published" &&
          c.auditStatus === "approved" &&
          isAssertionValidAtCurrentDate(c.sourceValidUntilDate),
      )
      .map(({ status: _status, auditStatus: _audit, sourceValidUntilDate: _svd, ...rest }) => rest);
  }

  clearSafetyOverride(overrideId: string): void {
    const target = this.safetyOverrides.find((o) => o.id === overrideId);
    if (target) {
      target.actionState = "cleared";
      target.isActive = false;
    }
  }

  resolveVerificationStatus(
    assertionId: string,
    now: Date = new Date(),
    contextOverrides?: {
      aggregateType?: ClinicalAggregateType;
      aggregateId?: string;
      assertionType?: string;
    },
  ): { isClinicallyVerified: boolean; verifiedAt: Date | null } {
    const assertionRecord = this.assertions.get(assertionId);
    const resolvedAggregateType =
      contextOverrides?.aggregateType ??
      (assertionRecord?.drugId
        ? "drug"
        : assertionRecord?.diseaseId
          ? "disease"
          : assertionRecord?.treatmentId
            ? "treatment"
            : assertionRecord?.emergencyId
              ? "emergency"
              : undefined);
    const resolvedAggregateId =
      contextOverrides?.aggregateId ??
      (assertionRecord?.drugId ||
        assertionRecord?.diseaseId ||
        assertionRecord?.treatmentId ||
        assertionRecord?.emergencyId ||
        undefined);
    const resolvedAssertionType =
      contextOverrides?.assertionType ?? assertionRecord?.assertionType;

    const rawVerifications: RawAssertionVerificationRow[] = this.verifications.map((v) => ({
      id: v.id,
      assertionId: v.assertionId,
      reviewerUserId: v.reviewerUserId,
      verificationAction: v.verificationAction,
      parentVerificationId: v.parentVerificationId ?? null,
      verifiedAt: v.verifiedAt,
    }));

    const rawCredentials: RawReviewerCredentialRow[] = this.reviewerCredentials.map((c, idx) => ({
      id: c.id ?? `inmem-cred-${c.userId}-${idx}`,
      userId: c.userId,
      isActive: c.isActive,
      suspendedAt: c.suspendedAt,
      revokedAt: c.revokedAt ?? null,
      licenseExpiresAt: c.licenseExpiresAt,
      grantedAt: c.grantedAt,
      createdAt: c.createdAt,
    }));

    const rawConflicts: RawClinicalConflictRow[] = this.conflicts.map((c) => ({
      id: c.id,
      assertionAId: c.assertionAId,
      assertionBId: c.assertionBId,
      status: c.status,
      resolvedAt: c.resolvedAt ?? null,
      resolutionSeq: c.resolutionSeq ?? null,
    }));

    const rawSafetyOverrides: RawSafetyOverrideRow[] = this.safetyOverrides.map((o) => ({
      id: o.id,
      targetEntityType: o.targetEntityType,
      targetEntityId: o.targetEntityId,
      actionState: o.actionState,
      isActive: o.isActive,
    }));

    const summary = evaluateAssertionVerificationSummary({
      context: {
        assertionId,
        aggregateType: resolvedAggregateType,
        aggregateId: resolvedAggregateId,
        assertionType: resolvedAssertionType,
      },
      verifications: rawVerifications,
      credentials: rawCredentials,
      conflicts: rawConflicts,
      safetyOverrides: rawSafetyOverrides,
      now,
    });

    return {
      isClinicallyVerified: summary.isClinicallyVerified,
      verifiedAt: summary.isClinicallyVerified ? summary.lastValidApprovalTimestamp : null,
    };
  }

  registerMetadata(metadata: ClinicalAggregateMetadata): void {
    this.metadataRegistry.set(`${metadata.type}:${metadata.id}`, metadata);
    this.registerAggregate(metadata.type, metadata.id);
  }

  registerDraftAggregate(aggregateType: ClinicalAggregateType, aggregateId: string, metadata?: ClinicalAggregateMetadata): void {
    const key = `${aggregateType}:${aggregateId}`;
    this.draftAggregates.add(key);
    this.registeredAggregates.delete(key);
    if (metadata) {
      this.metadataRegistry.set(key, metadata);
    }
  }

  registerAggregate(aggregateType: ClinicalAggregateType, aggregateId: string): void {
    const key = `${aggregateType}:${aggregateId}`;
    this.draftAggregates.delete(key);
    this.registeredAggregates.add(key);
  }

  async resolveAggregateIdentity(
    aggregateType: ClinicalAggregateType,
    identifier: string,
  ): Promise<ClinicalAggregateIdentity | null> {
    // 1. Direct match by UUID / ID key
    const directKey = `${aggregateType}:${identifier}`;
    if (!this.draftAggregates.has(directKey)) {
      if (this.registeredAggregates.has(directKey) || this.versionRegistry.has(directKey)) {
        const meta = this.metadataRegistry.get(directKey);
        return {
          canonicalId: identifier,
          slug: meta ? meta.slug : identifier,
        };
      }
      for (const record of this.assertions.values()) {
        if (
          (aggregateType === "drug" && record.drugId === identifier) ||
          (aggregateType === "disease" && record.diseaseId === identifier) ||
          (aggregateType === "treatment" && record.treatmentId === identifier) ||
          (aggregateType === "emergency" && record.emergencyId === identifier)
        ) {
          const meta = this.metadataRegistry.get(directKey);
          return {
            canonicalId: identifier,
            slug: meta ? meta.slug : identifier,
          };
        }
      }
    }

    // 2. Slug match in metadata registry
    for (const [key, meta] of this.metadataRegistry.entries()) {
      if (meta.type === aggregateType && meta.slug === identifier) {
        if (this.draftAggregates.has(key)) {
          return null;
        }
        return {
          canonicalId: meta.id,
          slug: meta.slug,
        };
      }
    }

    return null;
  }

  async aggregateExists(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
  ): Promise<boolean> {
    const identity = await this.resolveAggregateIdentity(aggregateType, aggregateId);
    return identity !== null;
  }

  async findPublishedByAggregate(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
  ): Promise<AggregateAssertionsQueryResult | null> {
    const identity = await this.resolveAggregateIdentity(aggregateType, aggregateId);
    if (!identity) {
      return null;
    }
    const { canonicalId } = identity;

    const currentVersion = await this.getCurrentVersion(aggregateType, canonicalId);

    const matches: PublishedAssertionItem[] = [];

    for (const record of this.assertions.values()) {
      // 1. Mandatory status, supersede, and clinical validity date guard
      if (
        record.status !== "published" ||
        record.supersededAt !== null ||
        !isAssertionValidAtCurrentDate(record.validUntilDate)
      ) {
        continue;
      }

      // 2. Aggregate pillar match against canonical UUID
      let matchesAggregate = false;
      if (aggregateType === "drug" && record.drugId === canonicalId) matchesAggregate = true;
      if (aggregateType === "disease" && record.diseaseId === canonicalId) matchesAggregate = true;
      if (aggregateType === "treatment" && record.treatmentId === canonicalId) matchesAggregate = true;
      if (aggregateType === "emergency" && record.emergencyId === canonicalId) matchesAggregate = true;

      if (!matchesAggregate) {
        continue;
      }

      // 3. Safe consumer projection (Phase D.4: withhold clinically invalid assertions)
      const verificationStatus = this.resolveVerificationStatus(record.id, undefined, {
        aggregateType,
        aggregateId: canonicalId,
        assertionType: record.assertionType,
      });

      if (!verificationStatus.isClinicallyVerified) {
        continue;
      }

      matches.push({
        id: record.id,
        assertionRootId: record.assertionRootId,
        versionNumber: record.versionNumber,
        previousVersionId: record.previousVersionId,
        aggregateType,
        aggregateId: canonicalId,
        assertionType: record.assertionType,
        assertionKey: record.assertionKey,
        statementText: record.statementText,
        jurisdiction: record.jurisdiction,
        targetPopulation: record.targetPopulation,
        clinicalSetting: record.clinicalSetting,
        validUntilDate: record.validUntilDate,
        publishedAt: record.updatedAt,
        isClinicallyVerified: verificationStatus.isClinicallyVerified,
        verifiedAt: verificationStatus.verifiedAt,
        citations: this.getPublishedCitationsForAssertion(record.id),
      });
    }

    // 4. Deterministic stable ordering: assertionKey ASC, versionNumber DESC, id ASC
    matches.sort((a, b) => {
      const keyCmp = a.assertionKey.localeCompare(b.assertionKey);
      if (keyCmp !== 0) return keyCmp;
      if (b.versionNumber !== a.versionNumber) return b.versionNumber - a.versionNumber;
      return a.id.localeCompare(b.id);
    });

    return {
      aggregateType,
      aggregateId: canonicalId,
      currentVersion: currentVersion ?? 0,
      assertions: matches,
    };
  }

  async getCurrentVersion(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
  ): Promise<number | null> {
    const identity = await this.resolveAggregateIdentity(aggregateType, aggregateId);
    if (!identity) {
      return null;
    }

    const key = `${aggregateType}:${identity.canonicalId}`;
    const entry = this.versionRegistry.get(key);
    return entry ? entry.currentVersion : 0;
  }

  async findPublishedAssertionById(id: string): Promise<PublishedAssertionItem | null> {
    const record = this.assertions.get(id);
    if (
      !record ||
      record.status !== "published" ||
      record.supersededAt !== null ||
      !isAssertionValidAtCurrentDate(record.validUntilDate)
    ) {
      return null;
    }

    let aggregateType: ClinicalAggregateType = "drug";
    let aggregateId = "";
    if (record.drugId) {
      aggregateType = "drug";
      aggregateId = record.drugId;
    } else if (record.diseaseId) {
      aggregateType = "disease";
      aggregateId = record.diseaseId;
    } else if (record.treatmentId) {
      aggregateType = "treatment";
      aggregateId = record.treatmentId;
    } else if (record.emergencyId) {
      aggregateType = "emergency";
      aggregateId = record.emergencyId;
    }

    // Direct access protection: parent aggregate must be published!
    const parentPublished = await this.aggregateExists(aggregateType, aggregateId);
    if (!parentPublished) {
      return null;
    }

    const verificationStatus = this.resolveVerificationStatus(record.id, undefined, {
      aggregateType,
      aggregateId,
      assertionType: record.assertionType,
    });

    if (!verificationStatus.isClinicallyVerified) {
      return null;
    }

    return {
      id: record.id,
      assertionRootId: record.assertionRootId,
      versionNumber: record.versionNumber,
      previousVersionId: record.previousVersionId,
      aggregateType,
      aggregateId,
      assertionType: record.assertionType,
      assertionKey: record.assertionKey,
      statementText: record.statementText,
      jurisdiction: record.jurisdiction,
      targetPopulation: record.targetPopulation,
      clinicalSetting: record.clinicalSetting,
      validUntilDate: record.validUntilDate,
      publishedAt: record.updatedAt,
      isClinicallyVerified: verificationStatus.isClinicallyVerified,
      verifiedAt: verificationStatus.verifiedAt,
      citations: this.getPublishedCitationsForAssertion(record.id),
    };
  }

  async getAggregateMetadata(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
  ): Promise<ClinicalAggregateMetadata | null> {
    const identity = await this.resolveAggregateIdentity(aggregateType, aggregateId);
    if (!identity) {
      return null;
    }
    const key = `${aggregateType}:${identity.canonicalId}`;
    if (this.draftAggregates.has(key)) {
      return null;
    }
    const hasActiveAggregateOverride = this.safetyOverrides.some(
      (o) =>
        o.isActive &&
        o.actionState !== "cleared" &&
        o.targetEntityType === aggregateType &&
        o.targetEntityId === identity.canonicalId,
    );
    if (hasActiveAggregateOverride) {
      return null;
    }
    const meta = this.metadataRegistry.get(key);
    if (!meta) {
      return null;
    }

    const publishedAssertions = await this.findPublishedByAggregate(
      aggregateType,
      identity.canonicalId,
    );
    const hasVerifiedContent = hasSummaryAssertionBacking(
      aggregateType,
      publishedAssertions?.assertions ?? [],
    );

    return {
      ...meta,
      summary: hasVerifiedContent ? meta.summary : "",
      hasVerifiedClinicalContent: hasVerifiedContent,
    };
  }

  async getAggregateClinicalProfile(
    aggregateType: ClinicalAggregateType,
    aggregateId: string,
  ): Promise<ConsumerClinicalProfile | null> {
    const meta = await this.getAggregateMetadata(aggregateType, aggregateId);
    if (!meta) {
      return null;
    }

    const assertionsResult = await this.findPublishedByAggregate(aggregateType, meta.id);
    const validAssertions = assertionsResult?.assertions ?? [];
    const validAssertionIds = new Set(validAssertions.map((a) => a.id));

    const buildAssertionSection = (
      sectionKey: string,
      titleFa: string,
      allowedTypes: readonly string[],
    ): ConsumerClinicalSection | null => {
      const supporting = validAssertions.filter((a) =>
        allowedTypes.includes((a.assertionType ?? "").trim().toLowerCase()),
      );
      if (supporting.length === 0) return null;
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
    };

    const clinicalSections: ConsumerClinicalSection[] = [];
    if (aggregateType === "drug") {
      const drugSections = [
        buildAssertionSection("mechanism_of_action", "مکانیسم اثر", [
          "mechanism_of_action",
          "pharmacology_mechanism",
        ]),
        buildAssertionSection("standard_adult_dose", "دوز استاندارد بزرگسالان", [
          "dosing",
          "dosing_rule",
        ]),
        buildAssertionSection("therapeutic_monitoring", "پایش درمان", [
          "therapeutic_monitoring",
        ]),
        buildAssertionSection("counseling_points", "نکات مشاوره‌ای بیمار", [
          "counseling",
          "counseling_points",
        ]),
        buildAssertionSection("toxicity_and_overdose", "مسمومیت و مصرف بیش‌ازحد", [
          "toxicity_overdose",
        ]),
      ];
      for (const s of drugSections) {
        if (s) clinicalSections.push(s);
      }
    } else {
      const summarySection = buildAssertionSection(
        "summary",
        aggregateType === "disease"
          ? "تعریف بالینی"
          : aggregateType === "treatment"
          ? "استراتژی درمانی"
          : "راهنمای فوری تریاژ",
        SUMMARY_BACKING_ASSERTION_TYPES[aggregateType] ?? [],
      );
      if (summarySection) {
        clinicalSections.push(summarySection);
      }
    }

    return {
      identity: {
        id: meta.id,
        type: meta.type,
        slug: meta.slug,
        nameEn: meta.nameEn,
        nameFa: meta.nameFa,
        classification: meta.classification,
        publishedAt: meta.publishedAt,
        versionNumber: meta.versionNumber,
        brandNames:
          aggregateType === "drug" && Array.isArray(meta.brandNames) && meta.brandNames.length > 0
            ? meta.brandNames
            : undefined,
      },
      clinicalSections,
      specializedData: {
        dosingRules:
          aggregateType === "drug"
            ? this.drugDosingRules
                .filter(
                  (r) =>
                    r.drugId === meta.id &&
                    r.status === "published" &&
                    validAssertionIds.has(r.assertionId),
                )
                .map(({ drugId: _d, status: _s, ...rest }) => rest)
            : [],
        renalAdjustments:
          aggregateType === "drug"
            ? this.drugRenalAdjustments
                .filter(
                  (r) =>
                    r.drugId === meta.id &&
                    r.status === "published" &&
                    validAssertionIds.has(r.assertionId),
                )
                .map(({ drugId: _d, status: _s, ...rest }) => rest)
            : [],
        hepaticAdjustments:
          aggregateType === "drug"
            ? this.drugHepaticAdjustments
                .filter(
                  (r) =>
                    r.drugId === meta.id &&
                    r.status === "published" &&
                    validAssertionIds.has(r.assertionId),
                )
                .map(({ drugId: _d, status: _s, ...rest }) => rest)
            : [],
        safetyProfiles:
          aggregateType === "drug"
            ? this.drugSafetyProfiles
                .filter(
                  (r) =>
                    r.drugId === meta.id &&
                    r.status === "published" &&
                    validAssertionIds.has(r.assertionId),
                )
                .map(({ drugId: _d, status: _s, ...rest }) => rest)
            : [],
        emergencySteps:
          aggregateType === "emergency"
            ? this.emergencySteps
                .filter(
                  (s) =>
                    s.emergencyId === meta.id &&
                    s.status === "published" &&
                    validAssertionIds.has(s.assertionId),
                )
                .sort((a, b) => a.stepOrder - b.stepOrder)
                .map(({ emergencyId: _e, status: _s, ...rest }) => rest)
            : [],
        emergencyMedications:
          aggregateType === "emergency"
            ? this.emergencyMedications
                .filter(
                  (m) =>
                    m.emergencyId === meta.id &&
                    m.status === "published" &&
                    validAssertionIds.has(m.assertionId),
                )
                .sort((a, b) => a.stepOrder - b.stepOrder)
                .map(({ emergencyId: _e, status: _s, ...rest }) => rest)
            : [],
      },
      evidence: {
        totalVerifiedAssertions: validAssertions.length,
        assertions: validAssertions,
      },
    };
  }
}
