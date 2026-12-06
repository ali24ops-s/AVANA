import { describe, it, expect, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import fastify, { type FastifyInstance } from "fastify";
import { errorHandlerPlugin } from "../../../http/errorHandler.js";
import { InMemoryAssertionConsumptionStore } from "../assertion-consumption-store.js";
import { AssertionConsumptionService } from "../assertion-consumption-service.js";
import { pocketAssertionConsumptionRoutes } from "../assertion-consumption-routes.js";
import type { ScientificAssertionRecord } from "../assertion-review-store.js";
import type { EntityVersionRecord } from "../assertion-publishing-store.js";

describe("AVANA Pocket Phase 2A: Metadata Clinical Gate, Citations & Specialized Tables", () => {
  const drugId = randomUUID();
  const emergencyId = randomUUID();
  const rev1 = randomUUID();
  const rev2 = randomUUID();

  let sharedAssertions: Map<string, ScientificAssertionRecord>;
  let sharedVersionRegistry: Map<string, EntityVersionRecord>;
  let store: InMemoryAssertionConsumptionStore;
  let service: AssertionConsumptionService;
  let app: FastifyInstance;

  function makeAssertion(
    overrides: Partial<ScientificAssertionRecord> & { id: string },
  ): ScientificAssertionRecord {
    const now = new Date("2026-06-01T00:00:00Z");
    return {
      assertionRootId: randomUUID(),
      versionNumber: 1,
      previousVersionId: null,
      drugId,
      diseaseId: null,
      treatmentId: null,
      emergencyId: null,
      assertionType: "mechanism_of_action",
      assertionKey: "drug.moa",
      statementText: "Inhibits HMG-CoA reductase",
      jurisdiction: "IR",
      targetPopulation: "adult",
      clinicalSetting: "outpatient",
      status: "published",
      releaseId: null,
      validUntilDate: null,
      supersededAt: null,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
  }

  function verifyAssertion(assertionId: string): void {
    store.registerVerification({
      id: randomUUID(),
      assertionId,
      reviewerUserId: rev1,
      verificationAction: "clinical_verified",
      verifiedAt: new Date("2026-06-01T10:00:00Z"),
    });
    store.registerVerification({
      id: randomUUID(),
      assertionId,
      reviewerUserId: rev2,
      verificationAction: "clinical_verified",
      verifiedAt: new Date("2026-06-01T11:00:00Z"),
    });
  }

  beforeEach(async () => {
    sharedAssertions = new Map();
    sharedVersionRegistry = new Map();
    store = new InMemoryAssertionConsumptionStore(
      sharedAssertions,
      sharedVersionRegistry,
      [`drug:${drugId}`, `emergency:${emergencyId}`],
      [
        [
          `drug:${drugId}`,
          {
            id: drugId,
            type: "drug",
            slug: "atorvastatin",
            nameEn: "Atorvastatin",
            nameFa: "آتورواستاتین",
            classification: "Statin",
            summary: "مهارکننده آنزیم HMG-CoA ردوکتاز",
            publishedAt: "2026-01-01T00:00:00Z",
            versionNumber: 1,
            brandNames: ["Lipitor"],
          },
        ],
        [
          `emergency:${emergencyId}`,
          {
            id: emergencyId,
            type: "emergency",
            slug: "anaphylaxis",
            nameEn: "Anaphylaxis",
            nameFa: "آنافیلاکسی",
            classification: "allergic_emergency",
            summary: "ارزیابی فوری راه هوایی و تزریق اپی‌نفرین عضلانی",
            publishedAt: "2026-01-01T00:00:00Z",
            versionNumber: 1,
          },
        ],
      ],
    );

    const future = new Date("2030-01-01T00:00:00Z");
    store.registerReviewerCredential({
      userId: rev1,
      isActive: true,
      suspendedAt: null,
      licenseExpiresAt: future,
    });
    store.registerReviewerCredential({
      userId: rev2,
      isActive: true,
      suspendedAt: null,
      licenseExpiresAt: future,
    });

    service = new AssertionConsumptionService({ consumptionStore: store });

    app = fastify();
    await app.register(errorHandlerPlugin);
    await app.register(pocketAssertionConsumptionRoutes, {
      assertionConsumptionService: service,
      sessionService: {
        validateSessionDetails: async (token: string) => {
          if (token === "token-student") {
            return {
              valid: true,
              revoked: false,
              user: { userId: "student-1", role: "student", globalRole: null },
            };
          }
          if (token === "token-reviewer") {
            return {
              valid: true,
              revoked: false,
              user: { userId: rev1, role: "clinical_reviewer", globalRole: null },
            };
          }
          return { valid: false, revoked: false, user: null };
        },
        getConfig: () => ({}),
      } as never,
      userStore: {
        findById: async (id: string) => ({
          id,
          email: `${id}@avana.local`,
          role: id === rev1 ? "clinical_reviewer" : "student",
          globalRole: null,
        }),
      } as never,
    });
    await app.ready();
  });

  it("1. Published & verified assertion is exposed with citations for both normal user and clinical reviewer", async () => {
    const aId = randomUUID();
    sharedAssertions.set(aId, makeAssertion({ id: aId }));
    verifyAssertion(aId);
    store.registerCitation(aId, {
      status: "published",
      auditStatus: "approved",
      sourceValidUntilDate: null,
      sourceTitle: "UpToDate",
      publisher: "Wolters Kluwer",
      sourceType: "clinical_database",
      editionOrVersion: "2026",
      publicationDate: "2026-01-01",
      doi: null,
      canonicalUrl: "https://example.com/uptodate",
      locationReference: "Sec 1",
      evidenceGrade: "A",
      accessedAt: "2026-06-01",
    });

    const studentRes = await app.inject({
      method: "GET",
      url: `/v1/pocket/aggregates/drug/${drugId}/clinical-profile`,
      headers: { authorization: "Bearer token-student" },
    });
    expect(studentRes.statusCode).toBe(200);
    const body = studentRes.json().data;
    expect(body.identity.nameEn).toBe("Atorvastatin");
    expect(body.clinicalSections).toHaveLength(1);
    expect(body.clinicalSections[0].content).toBe("Inhibits HMG-CoA reductase");
    expect(body.clinicalSections[0].citations).toHaveLength(1);
    expect(body.evidence.totalVerifiedAssertions).toBe(1);

    const reviewerRes = await app.inject({
      method: "GET",
      url: `/v1/pocket/aggregates/drug/${drugId}/clinical-profile`,
      headers: { authorization: "Bearer token-reviewer" },
    });
    expect(reviewerRes.statusCode).toBe(200);
    expect(reviewerRes.json().data.evidence.totalVerifiedAssertions).toBe(1);
  });

  it("2. Expired assertion (validUntilDate < currentDate) is excluded and gates clinical metadata", async () => {
    const expiredId = randomUUID();
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    sharedAssertions.set(expiredId, makeAssertion({ id: expiredId, validUntilDate: yesterday }));
    verifyAssertion(expiredId);

    const meta = await service.getAggregateMetadata("drug", drugId);
    expect(meta.summary).toBe("");
    expect(meta.hasVerifiedClinicalContent).toBe(false);

    const profile = await service.getAggregateClinicalProfile("drug", drugId);
    expect(profile.clinicalSections).toHaveLength(0);
    expect(profile.evidence.totalVerifiedAssertions).toBe(0);
  });

  it("3. Unverified assertion is excluded from clinical profile and gates metadata summary", async () => {
    const unverifiedId = randomUUID();
    sharedAssertions.set(unverifiedId, makeAssertion({ id: unverifiedId }));
    // No verifyAssertion call

    const meta = await service.getAggregateMetadata("drug", drugId);
    expect(meta.summary).toBe("");
    expect(meta.hasVerifiedClinicalContent).toBe(false);
  });

  it("4. Superseded assertion is excluded from consumption and clinical profile", async () => {
    const supersededId = randomUUID();
    sharedAssertions.set(
      supersededId,
      makeAssertion({ id: supersededId, supersededAt: new Date("2026-05-01T00:00:00Z") }),
    );
    verifyAssertion(supersededId);

    const profile = await service.getAggregateClinicalProfile("drug", drugId);
    expect(profile.clinicalSections).toHaveLength(0);
    expect(profile.evidence.totalVerifiedAssertions).toBe(0);
  });

  it("5. Active Safety Override blocks metadata and clinical profile completely (404)", async () => {
    const aId = randomUUID();
    sharedAssertions.set(aId, makeAssertion({ id: aId }));
    verifyAssertion(aId);
    store.registerSafetyOverride({
      id: randomUUID(),
      targetEntityType: "drug",
      targetEntityId: drugId,
      actionState: "active",
      isActive: true,
    });

    const res = await app.inject({
      method: "GET",
      url: `/v1/pocket/aggregates/drug/${drugId}/clinical-profile`,
      headers: { authorization: "Bearer token-student" },
    });
    expect(res.statusCode).toBe(404);
  });

  it("6 & 7. Specialized records with draft status or invalid/expired assertionId are strictly filtered out", async () => {
    const validStepAssertion = randomUUID();
    const expiredStepAssertion = randomUUID();
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

    sharedAssertions.set(
      validStepAssertion,
      makeAssertion({
        id: validStepAssertion,
        drugId: null,
        emergencyId,
        assertionType: "emergency_protocol",
        assertionKey: "em.step1",
      }),
    );
    sharedAssertions.set(
      expiredStepAssertion,
      makeAssertion({
        id: expiredStepAssertion,
        drugId: null,
        emergencyId,
        assertionType: "emergency_protocol",
        assertionKey: "em.step2",
        validUntilDate: yesterday,
      }),
    );
    verifyAssertion(validStepAssertion);
    verifyAssertion(expiredStepAssertion);

    // Valid published step
    store.registerEmergencyStep({
      emergencyId,
      assertionId: validStepAssertion,
      stepOrder: 1,
      actionTitle: "Epinephrine IM",
      actionDetails: "Administer immediately",
      targetTimeWindowMinutes: 1,
      isCriticalImmediate: true,
      status: "published",
    });
    // Draft step (must be excluded)
    store.registerEmergencyStep({
      emergencyId,
      assertionId: validStepAssertion,
      stepOrder: 2,
      actionTitle: "Draft step",
      actionDetails: "Should not appear",
      targetTimeWindowMinutes: 5,
      isCriticalImmediate: false,
      status: "draft",
    });
    // Published step linked to expired assertion (must be excluded)
    store.registerEmergencyStep({
      emergencyId,
      assertionId: expiredStepAssertion,
      stepOrder: 3,
      actionTitle: "Expired assertion step",
      actionDetails: "Should not appear",
      targetTimeWindowMinutes: 10,
      isCriticalImmediate: false,
      status: "published",
    });

    const profile = await service.getAggregateClinicalProfile("emergency", emergencyId);
    expect(profile.specializedData.emergencySteps).toHaveLength(1);
    expect(profile.specializedData.emergencySteps[0].actionTitle).toBe("Epinephrine IM");
  });

  it("8. Multiple verified assertions for one section are all attached to supportingAssertionIds", async () => {
    const a1 = randomUUID();
    const a2 = randomUUID();
    sharedAssertions.set(a1, makeAssertion({ id: a1, assertionKey: "drug.moa.1" }));
    sharedAssertions.set(a2, makeAssertion({ id: a2, assertionKey: "drug.moa.2" }));
    verifyAssertion(a1);
    verifyAssertion(a2);

    const profile = await service.getAggregateClinicalProfile("drug", drugId);
    expect(profile.clinicalSections).toHaveLength(1);
    expect(profile.clinicalSections[0].supportingAssertionIds).toEqual([a1, a2]);
  });

  it("9. Published citations are returned while draft/unpublished citations are excluded", async () => {
    const aId = randomUUID();
    sharedAssertions.set(aId, makeAssertion({ id: aId }));
    verifyAssertion(aId);
    store.registerCitation(aId, {
      status: "published",
      auditStatus: "approved",
      sourceValidUntilDate: null,
      sourceTitle: "Valid Source",
      publisher: "Pub A",
      sourceType: "guideline",
      editionOrVersion: "v1",
      publicationDate: null,
      doi: null,
      canonicalUrl: null,
      locationReference: "Page 10",
      evidenceGrade: "A",
      accessedAt: "2026-06-01",
    });
    store.registerCitation(aId, {
      status: "draft",
      sourceTitle: "Draft Source",
      publisher: "Pub B",
      sourceType: "guideline",
      editionOrVersion: "v1",
      publicationDate: null,
      doi: null,
      canonicalUrl: null,
      locationReference: "Page 20",
      evidenceGrade: "C",
      accessedAt: "2026-06-01",
    });

    const res = await service.getPublishedAssertionById(aId);
    expect(res.citations).toHaveLength(1);
    expect(res.citations?.[0].sourceTitle).toBe("Valid Source");
  });

  it("10. Aggregate with zero valid assertions returns identity metadata only and hides clinical summary", async () => {
    const meta = await service.getAggregateMetadata("drug", drugId);
    expect(meta.id).toBe(drugId);
    expect(meta.nameEn).toBe("Atorvastatin");
    expect(meta.nameFa).toBe("آتورواستاتین");
    expect(meta.summary).toBe("");
    expect(meta.hasVerifiedClinicalContent).toBe(false);
  });

  it("11. Clinical Content Integrity: uses assertion statementText, never falls back to base table text, and isolates sections & citations", async () => {
    const moaId = randomUUID();
    const dosingId = randomUUID();
    sharedAssertions.set(
      moaId,
      makeAssertion({
        id: moaId,
        assertionType: "mechanism_of_action",
        statementText: "Verified MOA statementText from assertion",
      }),
    );
    sharedAssertions.set(
      dosingId,
      makeAssertion({
        id: dosingId,
        assertionType: "dosing",
        statementText: "Verified Dosing statementText from assertion",
      }),
    );
    verifyAssertion(moaId);
    verifyAssertion(dosingId);

    store.registerCitation(moaId, {
      status: "published",
      auditStatus: "approved",
      sourceValidUntilDate: null,
      sourceTitle: "MOA Source",
      publisher: "Pub",
      sourceType: "textbook",
      editionOrVersion: "v1",
      publicationDate: null,
      doi: null,
      canonicalUrl: null,
      locationReference: "Ch 1",
      evidenceGrade: "A",
      accessedAt: "2026-06-01",
    });

    const profile = await service.getAggregateClinicalProfile("drug", drugId);
    const moaSec = profile.clinicalSections.find((s) => s.sectionKey === "mechanism_of_action");
    const doseSec = profile.clinicalSections.find((s) => s.sectionKey === "standard_adult_dose");

    expect(moaSec?.content).toBe("Verified MOA statementText from assertion");
    expect(moaSec?.citations).toHaveLength(1);
    expect(moaSec?.citations[0].sourceTitle).toBe("MOA Source");

    expect(doseSec?.content).toBe("Verified Dosing statementText from assertion");
    expect(doseSec?.citations).toHaveLength(0);

    // Unrelated sections must remain absent
    expect(profile.clinicalSections.find((s) => s.sectionKey === "therapeutic_monitoring")).toBeUndefined();
    expect(profile.clinicalSections.find((s) => s.sectionKey === "counseling_points")).toBeUndefined();
    expect(profile.clinicalSections.find((s) => s.sectionKey === "toxicity_and_overdose")).toBeUndefined();
  });

  it("12. brandNames Policy: returns brandNames for published drug with 0 assertions, unaffected by unrelated assertions, blocked by draft/Safety Override", async () => {
    // 0 assertions -> brandNames still returned as identity metadata
    const profileNoAssertions = await service.getAggregateClinicalProfile("drug", drugId);
    expect(profileNoAssertions.identity.brandNames).toEqual(["Lipitor"]);
    expect(profileNoAssertions.clinicalSections).toHaveLength(0);

    // Unrelated assertion -> brandNames still returned
    const warnId = randomUUID();
    sharedAssertions.set(
      warnId,
      makeAssertion({ id: warnId, assertionType: "safety_warning", statementText: "Warning" }),
    );
    verifyAssertion(warnId);
    const profileWithWarn = await service.getAggregateClinicalProfile("drug", drugId);
    expect(profileWithWarn.identity.brandNames).toEqual(["Lipitor"]);

    // Safety Override -> blocked (404)
    store.registerSafetyOverride({
      id: randomUUID(),
      targetEntityType: "drug",
      targetEntityId: drugId,
      actionState: "active",
      isActive: true,
    });
    await expect(service.getAggregateClinicalProfile("drug", drugId)).rejects.toThrow(/not found/i);
  });

  it("13. Source Validation Consistency: enforces auditStatus === 'approved' and inclusive validUntilDate >= CURRENT_DATE", async () => {
    const aId = randomUUID();
    sharedAssertions.set(aId, makeAssertion({ id: aId }));
    verifyAssertion(aId);

    const todayIso = new Date().toISOString().slice(0, 10);
    const yesterdayIso = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

    store.registerCitation(aId, {
      status: "published",
      auditStatus: "approved",
      sourceValidUntilDate: todayIso,
      sourceTitle: "Approved Today Inclusive",
      publisher: "Pub",
      sourceType: "guideline",
      editionOrVersion: "v1",
      publicationDate: null,
      doi: null,
      canonicalUrl: null,
      locationReference: "p.1",
      evidenceGrade: "A",
      accessedAt: todayIso,
    });
    store.registerCitation(aId, {
      status: "published",
      auditStatus: "approved",
      sourceValidUntilDate: null,
      sourceTitle: "Approved No Expiry",
      publisher: "Pub",
      sourceType: "guideline",
      editionOrVersion: "v1",
      publicationDate: null,
      doi: null,
      canonicalUrl: null,
      locationReference: "p.2",
      evidenceGrade: "A",
      accessedAt: todayIso,
    });
    store.registerCitation(aId, {
      status: "published",
      auditStatus: "pending_legal_review",
      sourceValidUntilDate: null,
      sourceTitle: "Unapproved Source",
      publisher: "Pub",
      sourceType: "guideline",
      editionOrVersion: "v1",
      publicationDate: null,
      doi: null,
      canonicalUrl: null,
      locationReference: "p.3",
      evidenceGrade: "B",
      accessedAt: todayIso,
    });
    store.registerCitation(aId, {
      status: "published",
      auditStatus: "approved",
      sourceValidUntilDate: yesterdayIso,
      sourceTitle: "Expired Source",
      publisher: "Pub",
      sourceType: "guideline",
      editionOrVersion: "v1",
      publicationDate: null,
      doi: null,
      canonicalUrl: null,
      locationReference: "p.4",
      evidenceGrade: "B",
      accessedAt: todayIso,
    });

    const assertion = await service.getPublishedAssertionById(aId);
    const titles = (assertion.citations ?? []).map((c) => c.sourceTitle);
    expect(titles).toContain("Approved Today Inclusive");
    expect(titles).toContain("Approved No Expiry");
    expect(titles).not.toContain("Unapproved Source");
    expect(titles).not.toContain("Expired Source");
  });

  it("14. Aggregate Isolation: verified assertion on another drug does NOT validate sections of this drug", async () => {
    const otherDrugId = randomUUID();
    const otherDosingId = randomUUID();
    sharedAssertions.set(
      otherDosingId,
      makeAssertion({
        id: otherDosingId,
        drugId: otherDrugId,
        assertionType: "dosing",
        statementText: "Other drug dosing",
      }),
    );
    verifyAssertion(otherDosingId);

    const profile = await service.getAggregateClinicalProfile("drug", drugId);
    expect(profile.clinicalSections).toHaveLength(0);
    expect(profile.evidence.totalVerifiedAssertions).toBe(0);
  });
});
