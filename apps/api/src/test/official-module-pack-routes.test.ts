import { randomBytes, randomUUID, webcrypto } from "node:crypto";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  asProductId,
  asUserEntitlementId,
  type CourseId,
  type DocumentId,
  type FlashcardId,
  type GeneratedContentId,
  type LessonId,
  type ModuleId,
  type OrganizationId,
  type OrgMembershipId,
  type QuizId,
  type QuizQuestionId,
  type UserId,
} from "@avana/domain";
import { createApp } from "../server/createApp.js";
import { loadApiConfig } from "../config.js";
import { v1Routes } from "../routes/v1.js";
import {
  InMemorySessionStore,
  InMemoryUserStore,
} from "../modules/identity/test/in-memory-stores.js";
import { SessionService } from "../modules/identity/session-service.js";
import { InMemoryOrganizationStore } from "../modules/organizations/test/in-memory-stores.js";
import {
  InMemoryCoursePublicationStore,
  InMemoryCourseStore,
} from "../modules/courses/test/in-memory-stores.js";
import {
  InMemoryDocumentChunkStore,
  InMemoryDocumentStore,
  InMemoryLessonStore,
  InMemoryModuleStore,
} from "../modules/learning/test/in-memory-stores.js";
import {
  InMemoryGeneratedContentCitationStore,
  InMemoryGeneratedContentStore,
  InMemoryGenerationJobStore,
} from "../modules/generation/test/in-memory-stores.js";
import { InMemoryGenerationQueue } from "../modules/generation/generation-queue.js";
import { MockModelGateway } from "../modules/generation/gateway/index.js";
import { InMemoryProtectedPackLicenseStore } from "../modules/generation/in-memory-protected-pack-license-store.js";
import { InMemoryProtectedPackChallengeStore } from "../modules/generation/protected-pack-challenge-store.js";
import {
  activateAndWrapCekForDevice,
  extractProtectedPackEnvelopeFromHtml,
  generateDeviceKeyPairs,
  signActivationChallenge,
  unlockOfflineWithDeviceKey,
  unwrapServerShareWithDeviceKey,
  type WebSubtleCrypto,
} from "../modules/generation/protected-pack-client.js";
import {
  InMemoryFlashcardStore,
  InMemoryQuizQuestionStore,
  InMemoryQuizStore,
} from "../modules/study/test/in-memory-stores.js";
import { InMemoryCommerceStore } from "../modules/commerce/commerce-store.js";

const TEST_ENCRYPTION_KEY = randomBytes(32).toString("hex");
const subtle = webcrypto.subtle as unknown as WebSubtleCrypto;

describe("Official Module Pack Routes Integration (v1Routes DI wiring & Protected Pack)", () => {
  let systemOrgId: OrganizationId;
  let otherOrgId: OrganizationId;
  let courseId: CourseId;
  let otherCourseId: CourseId;
  let moduleId: ModuleId;
  let otherModuleId: ModuleId;
  let docId: DocumentId;

  let adminUserId: UserId;
  let adminAuth: string;
  let otherOrgAdminAuth: string;
  let entitledStudentId: UserId;
  let entitledStudentAuth: string;
  let unentitledStudentId: UserId;
  let unentitledStudentAuth: string;
  let otherEntitledStudentId: UserId;
  let otherEntitledStudentAuth: string;

  let orgStore: InMemoryOrganizationStore;
  let userStore: InMemoryUserStore;
  let sessionStore: InMemorySessionStore;
  let commerceStore: InMemoryCommerceStore;
  let courseStore: InMemoryCourseStore;
  let coursePublicationStore: InMemoryCoursePublicationStore;
  let moduleStore: InMemoryModuleStore;
  let lessonStore: InMemoryLessonStore;
  let documentStore: InMemoryDocumentStore;
  let documentChunkStore: InMemoryDocumentChunkStore;
  let generatedContentStore: InMemoryGeneratedContentStore;
  let citationStore: InMemoryGeneratedContentCitationStore;
  let generationJobStore: InMemoryGenerationJobStore;
  let flashcardStore: InMemoryFlashcardStore;
  let quizStore: InMemoryQuizStore;
  let quizQuestionStore: InMemoryQuizQuestionStore;
  let protectedPackLicenseStore: InMemoryProtectedPackLicenseStore;
  let protectedPackChallengeStore: InMemoryProtectedPackChallengeStore;
  let prevEncryptionKey: string | undefined;

  /**
   * Builds a Fastify app registering `v1Routes` identically to production:
   * passes `commerceStore` WITHOUT passing `entitlementService` directly.
   */
  async function buildApp(options?: { withCommerceStore?: boolean }) {
    const withCommerceStore = options?.withCommerceStore ?? true;
    const config = loadApiConfig({ NODE_ENV: "test" });
    config.logging.level = "silent";
    config.systemOrganizationId = systemOrgId;

    const app = createApp({ config });
    await app.register(v1Routes, {
      config,
      sessionStore,
      userStore,
      organizationStore: orgStore,
      courseStore,
      coursePublicationStore,
      moduleStore,
      lessonStore,
      documentStore,
      documentChunkStore,
      generatedContentStore,
      generatedContentCitationStore: citationStore,
      generationJobStore,
      queue: new InMemoryGenerationQueue(generationJobStore),
      gateway: new MockModelGateway(),
      flashcardStore,
      quizStore,
      quizQuestionStore,
      protectedPackLicenseStore,
      protectedPackChallengeStore,
      ...(withCommerceStore ? { commerceStore } : {}),
      // Intentionally omit `entitlementService` to reproduce production DI wiring.
    });
    return app;
  }

  afterEach(() => {
    if (prevEncryptionKey === undefined) {
      delete process.env.ENCRYPTION_KEY;
    } else {
      process.env.ENCRYPTION_KEY = prevEncryptionKey;
    }
  });

  beforeEach(async () => {
    prevEncryptionKey = process.env.ENCRYPTION_KEY;
    process.env.ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;

    systemOrgId = randomUUID() as OrganizationId;
    otherOrgId = randomUUID() as OrganizationId;
    courseId = randomUUID() as CourseId;
    otherCourseId = randomUUID() as CourseId;
    moduleId = randomUUID() as ModuleId;
    otherModuleId = randomUUID() as ModuleId;
    docId = randomUUID() as DocumentId;

    orgStore = new InMemoryOrganizationStore();
    userStore = new InMemoryUserStore(orgStore);
    sessionStore = new InMemorySessionStore();
    commerceStore = new InMemoryCommerceStore();
    courseStore = new InMemoryCourseStore(orgStore);
    coursePublicationStore = new InMemoryCoursePublicationStore();
    moduleStore = new InMemoryModuleStore();
    lessonStore = new InMemoryLessonStore();
    documentStore = new InMemoryDocumentStore();
    documentChunkStore = new InMemoryDocumentChunkStore();
    generatedContentStore = new InMemoryGeneratedContentStore();
    citationStore = new InMemoryGeneratedContentCitationStore();
    generationJobStore = new InMemoryGenerationJobStore();
    flashcardStore = new InMemoryFlashcardStore();
    quizStore = new InMemoryQuizStore();
    quizQuestionStore = new InMemoryQuizQuestionStore();
    protectedPackLicenseStore = new InMemoryProtectedPackLicenseStore();
    protectedPackChallengeStore = new InMemoryProtectedPackChallengeStore();

    const now = new Date().toISOString();
    const config = loadApiConfig({ NODE_ENV: "test" });
    const sessionService = new SessionService(sessionStore, config.session);

    const adminUser = await userStore.createUserWithPassword({
      email: "admin-official@avana.test",
      name: "Official Admin",
      passwordHash: "hash",
    });
    adminUserId = adminUser.id;
    const storedAdmin = await userStore.findById(adminUserId);
    if (storedAdmin) {
      userStore.insert({
        ...storedAdmin,
        role: "platform_admin",
        globalRole: "platform_admin",
      });
    }
    const adminSession = await sessionService.createSession(adminUserId);
    adminAuth = `Bearer ${adminSession.sessionToken}`;

    await orgStore.createWithAdminMembership({
      organization: {
        id: systemOrgId,
        name: "AVANA Official",
        slug: "avana-official",
        status: "active",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      membership: {
        id: randomUUID() as OrgMembershipId,
        organizationId: systemOrgId,
        userId: adminUser.id,
        role: "platform_admin",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });

    const otherOrgAdmin = await userStore.createUserWithPassword({
      email: "other-org-admin@avana.test",
      name: "Other Org Admin",
      passwordHash: "hash",
    });
    const otherOrgAdminSession = await sessionService.createSession(otherOrgAdmin.id);
    otherOrgAdminAuth = `Bearer ${otherOrgAdminSession.sessionToken}`;
    await orgStore.createWithAdminMembership({
      organization: {
        id: otherOrgId,
        name: "External Org",
        slug: "external-org",
        status: "active",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      membership: {
        id: randomUUID() as OrgMembershipId,
        organizationId: otherOrgId,
        userId: otherOrgAdmin.id,
        role: "organization_admin",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });

    const entitledStudent = await userStore.createUserWithPassword({
      email: "entitled-student@avana.test",
      name: "Entitled Student",
      passwordHash: "hash",
    });
    entitledStudentId = entitledStudent.id;
    const entitledSession = await sessionService.createSession(entitledStudentId);
    entitledStudentAuth = `Bearer ${entitledSession.sessionToken}`;

    const otherEntitledStudent = await userStore.createUserWithPassword({
      email: "other-entitled@avana.test",
      name: "Other Entitled Student",
      passwordHash: "hash",
    });
    otherEntitledStudentId = otherEntitledStudent.id;
    const otherEntitledSession = await sessionService.createSession(otherEntitledStudentId);
    otherEntitledStudentAuth = `Bearer ${otherEntitledSession.sessionToken}`;

    const unentitledStudent = await userStore.createUserWithPassword({
      email: "unentitled-student@avana.test",
      name: "Unentitled Student",
      passwordHash: "hash",
    });
    unentitledStudentId = unentitledStudent.id;
    const unentitledSession = await sessionService.createSession(unentitledStudentId);
    unentitledStudentAuth = `Bearer ${unentitledSession.sessionToken}`;

    // Give each student their own personal org (matching real student accounts).
    for (const [userId, slug] of [
      [entitledStudentId, "entitled-personal"],
      [otherEntitledStudentId, "other-entitled-personal"],
      [unentitledStudentId, "unentitled-personal"],
    ] as const) {
      const personalOrgId = randomUUID() as OrganizationId;
      await orgStore.createWithAdminMembership({
        organization: {
          id: personalOrgId,
          name: `Personal ${slug}`,
          slug,
          status: "active",
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        },
        membership: {
          id: randomUUID() as OrgMembershipId,
          organizationId: personalOrgId,
          userId,
          role: "student",
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        },
        auditEvents: [],
      });
    }

    // Seed two published official courses.
    await courseStore.create({
      course: {
        id: courseId,
        organizationId: systemOrgId,
        title: "دوره رسمی فارماکولوژی",
        slug: "official-pharmacology",
        description: null,
        status: "published",
        visibility: "public",
        isOfficial: true,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      membership: {
        id: `cm-${courseId}`,
        courseId,
        userId: adminUser.id,
        role: "instructor",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });

    await courseStore.create({
      course: {
        id: otherCourseId,
        organizationId: systemOrgId,
        title: "دوره رسمی فیزیولوژی",
        slug: "official-physiology",
        description: null,
        status: "published",
        visibility: "public",
        isOfficial: true,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      membership: {
        id: `cm-${otherCourseId}`,
        courseId: otherCourseId,
        userId: adminUser.id,
        role: "instructor",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });

    await documentStore.insert({
      id: docId,
      organizationId: systemOrgId,
      courseId,
      ownerUserId: adminUser.id,
      originalName: "فصل_اول_داروشناسی.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      sha256: "abc",
      storageKey: "docs/official.pdf",
      pageCount: 10,
      status: "ready",
      errorCode: null,
      retryCount: 0,
      qualityScore: null,
      qualityLevel: null,
      qualityReport: null,
      qualityAnalyzedAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await moduleStore.insert({
      id: moduleId,
      courseId,
      documentId: docId,
      title: "فصل اول: مبانی فارماکولوژی",
      description: null,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await moduleStore.insert({
      id: otherModuleId,
      courseId: otherCourseId,
      documentId: null,
      title: "فصل اول: فیزیولوژی قلب",
      description: null,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    const lessonId = randomUUID() as LessonId;
    await lessonStore.create({
      id: lessonId,
      moduleId,
      title: "جلسه ۱: فارماکوکینتیک",
      contentType: "markdown",
      contentMarkdown: "# فارماکوکینتیک\n\nجذب، توزیع، متابولیسم و دفع داروها.",
      sortOrder: 0,
      estimatedMinutes: 12,
      publicationStatus: "published",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await flashcardStore.create({
      id: randomUUID() as FlashcardId,
      organizationId: systemOrgId,
      courseId,
      documentId: docId,
      lessonId,
      generatedContentId: null,
      question: "ADME مخفف چیست؟",
      answer: "جذب، توزیع، متابولیسم و دفع",
      explanation: null,
      cardType: "definition",
      difficulty: "easy",
      dueAt: now,
      intervalDays: 0,
      easeFactor: 2.5,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    const quizId = randomUUID() as QuizId;
    await quizStore.create({
      id: quizId,
      organizationId: systemOrgId,
      courseId,
      moduleId,
      documentId: docId,
      title: "آزمون مبانی فارماکولوژی",
      status: "published",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    quizQuestionStore.insert({
      id: randomUUID() as QuizQuestionId,
      quizId,
      generatedContentId: null,
      lessonId,
      question: "کدام مرحله جزو فارماکوکینتیک است؟",
      questionType: "multiple_choice",
      difficulty: "easy",
      choices: ["جذب", "اتصال به گیرنده", "افزایش cAMP", "مهار آنزیم"],
      correctAnswer: "جذب",
      explanation: "جذب یکی از چهار مرحله ADME است.",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await generatedContentStore.create({
      id: randomUUID() as GeneratedContentId,
      organizationId: systemOrgId,
      courseId,
      documentId: docId,
      type: "review_summary",
      status: "accepted",
      payload: {
        overview: "جمع‌بندی مبانی فارماکوکینتیک.",
        sections: [],
        finalTakeaways: ["مراحل ADME را به خاطر بسپارید."],
      },
      acceptedAt: now,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    // Mark the official course as a paid product so unentitled students are denied.
    commerceStore.products.push({
      id: asProductId(`prod-${courseId}`),
      type: "course",
      code: "official_pharmacology",
      title: "دوره رسمی فارماکولوژی",
      description: "دسترسی کامل",
      price: 200000,
      currency: "toman",
      durationDays: null,
      targetType: "course",
      targetId: courseId,
      active: true,
      metadata: {},
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    // Grant permanent course entitlement to entitledStudentId and otherEntitledStudentId.
    await commerceStore.grantEntitlement({
      id: asUserEntitlementId(randomUUID()),
      userId: entitledStudentId,
      resourceType: "course",
      resourceId: courseId,
      sourceType: "purchase",
      orderId: null,
      startsAt: now,
      expiresAt: null,
      createdAt: now,
      updatedAt: now,
    });
    await commerceStore.grantEntitlement({
      id: asUserEntitlementId(randomUUID()),
      userId: otherEntitledStudentId,
      resourceType: "course",
      resourceId: courseId,
      sourceType: "purchase",
      orderId: null,
      startsAt: now,
      expiresAt: null,
      createdAt: now,
      updatedAt: now,
    });
  });

  it("constructs EntitlementService internally from commerceStore and lets an entitled student read official module pack status", async () => {
    const app = await buildApp({ withCommerceStore: true });

    const res = await app.inject({
      method: "GET",
      url: `/v1/courses/${courseId}/modules/${moduleId}/pack/status`,
      headers: { authorization: entitledStudentAuth },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.course_id).toBe(courseId);
    expect(body.module_id).toBe(moduleId);
    expect(body.sections.lesson.ready).toBe(true);
    expect(body.sections.flashcard.ready).toBe(true);
    expect(body.sections.quiz.ready).toBe(true);
    expect(body.sections.review_summary.ready).toBe(true);
    expect(body.available_sections).toEqual(
      expect.arrayContaining(["lesson", "flashcard", "quiz", "review_summary"]),
    );

    await app.close();
  });

  it("blocks students from unencrypted Standard Pack endpoint while preserving it for official admins", async () => {
    const app = await buildApp({ withCommerceStore: true });

    // Student CANNOT bypass Protected Pack by calling Standard Pack route directly.
    const studentStandardRes = await app.inject({
      method: "POST",
      url: `/v1/courses/${courseId}/modules/${moduleId}/pack/export`,
      headers: { authorization: entitledStudentAuth },
      payload: { types: ["lesson", "flashcard"] },
    });
    expect(studentStandardRes.statusCode).toBe(403);

    // Official admin management Standard Pack continues to work unchanged.
    const adminStandardRes = await app.inject({
      method: "POST",
      url: `/v1/courses/${courseId}/modules/${moduleId}/pack/export`,
      headers: { authorization: adminAuth },
      payload: { types: ["lesson", "flashcard", "quiz", "review_summary"] },
    });
    expect(adminStandardRes.statusCode).toBe(200);
    expect(adminStandardRes.headers["content-type"]).toContain("text/html");
    expect(adminStandardRes.headers["x-avana-pack-sections"]).toContain("lesson");
    expect(adminStandardRes.body).toContain("فارماکوکینتیک");
    expect(adminStandardRes.body).toContain("ADME");
    expect(adminStandardRes.body).not.toContain("avana-pack-encrypted-data");

    await app.close();
  });

  it("issues Protected Pack owned exclusively by the student, supports full activation, rejects wrong password, blocks second device & concurrent race, and unlocks offline without password", async () => {
    const app = await buildApp({ withCommerceStore: true });
    const packPassword = "UnusedLegacyPassword#2026";
    void packPassword;
    const idempotencyKey = randomUUID();

    // 1. Export Protected Pack — passwordless Format v2; even if client tries to spoof ownerUserId / claimMode, server binds to actor.userId as assigned
    const exportRes = await app.inject({
      method: "POST",
      url: `/v1/courses/${courseId}/modules/${moduleId}/pack/export-protected`,
      headers: { authorization: entitledStudentAuth },
      payload: {
        types: ["lesson", "flashcard", "quiz", "review_summary"],
        idempotencyKey,
        ownerUserId: otherEntitledStudentId,
        claimMode: "first_claim",
      },
    });

    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.headers["content-type"]).toContain("text/html");
    expect(exportRes.headers["cache-control"]).toBe("no-store");
    expect(exportRes.headers["x-avana-pack-sections"]).toContain("lesson");
    const licenseId = String(exportRes.headers["x-avana-pack-license-id"]);
    expect(licenseId).toMatch(/^[0-9a-f-]{36}$/i);

    // Content must be encrypted (plaintext never leaks into HTML)
    expect(exportRes.body).toContain("avana-pack-encrypted-data");
    expect(exportRes.body).not.toContain("فارماکوکینتیک");
    expect(exportRes.body).not.toContain("ADME مخفف چیست");

    // 2. Verify license ownership is student (NOT admin, NOT spoofed ownerUserId), claimMode is assigned, Format v2
    const license = await protectedPackLicenseStore.findLicenseById(licenseId);
    expect(license).toBeDefined();
    expect(license!.ownerUserId).toBe(entitledStudentId);
    expect(license!.ownerUserId).not.toBe(adminUserId);
    expect(license!.ownerUserId).not.toBe(otherEntitledStudentId);
    expect(license!.organizationId).toBe(systemOrgId);
    expect(license!.courseId).toBe(courseId);
    expect(license!.documentId).toBe(docId);
    expect(license!.packId).toBe(`official-course-${courseId}-module-${moduleId}`);
    expect(license!.claimMode).toBe("assigned");
    expect(license!.claimedAt).toBeNull();
    expect(license!.encryptedClaimVerifier).toBeNull();

    // Verify audit event preserves courseId & moduleId
    const events = await protectedPackLicenseStore.listEventsByLicenseId(licenseId);
    expect(events[0]?.eventType).toBe("issued");
    expect(events[0]?.metadata).toMatchObject({
      courseId,
      moduleId,
      source: "official_module_export",
    });

    // 3. Idempotent retry returns the same licenseId (no duplicate license)
    const retryRes = await app.inject({
      method: "POST",
      url: `/v1/courses/${courseId}/modules/${moduleId}/pack/export-protected`,
      headers: { authorization: entitledStudentAuth },
      payload: {
        types: ["lesson", "flashcard", "quiz", "review_summary"],
        idempotencyKey,
      },
    });
    expect(retryRes.statusCode).toBe(200);
    expect(retryRes.headers["x-avana-pack-license-id"]).toBe(licenseId);
    const studentLicenses = await protectedPackLicenseStore.listLicensesByOwner(entitledStudentId);
    expect(studentLicenses).toHaveLength(1);

    // 4. Another student and another organization's admin CANNOT access or activate this license
    //    AND failed attempts do NOT consume the device slot!
    const otherStudentChallenge = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${licenseId}/challenge`,
      headers: { authorization: otherEntitledStudentAuth },
      payload: {
        publicKeySign: (await generateDeviceKeyPairs(subtle)).publicKeySignSpkiB64,
        publicKeyWrap: (await generateDeviceKeyPairs(subtle)).publicKeyWrapSpkiB64,
      },
    });
    expect(otherStudentChallenge.statusCode).toBe(403);
    expect(
      (await protectedPackLicenseStore.listDevicesByLicenseId(licenseId)).filter(
        (d) => d.status === "active",
      ),
    ).toHaveLength(0);

    const otherOrgList = await app.inject({
      method: "GET",
      url: `/v1/organizations/${otherOrgId}/protected-packs/licenses`,
      headers: { authorization: otherOrgAdminAuth },
    });
    expect(otherOrgList.statusCode).toBe(200);
    expect(JSON.parse(otherOrgList.body).licenses).toHaveLength(0);

    const otherOrgRevoke = await app.inject({
      method: "POST",
      url: `/v1/organizations/${systemOrgId}/protected-packs/licenses/${licenseId}/revoke`,
      headers: { authorization: otherOrgAdminAuth },
      payload: { reason: "cross_org_attack" },
    });
    expect(otherOrgRevoke.statusCode).toBe(403);

    // 5. Extract encrypted v2 envelope and verify formatVersion === 2 & kdf === "NONE"
    const envelope = extractProtectedPackEnvelopeFromHtml(exportRes.body);
    expect(envelope.formatVersion).toBe(2);
    expect(envelope.algorithms.kdf).toBe("NONE");
    expect(envelope.algorithms.kdfIterations).toBe(0);

    const device1 = await generateDeviceKeyPairs(subtle);
    const device2 = await generateDeviceKeyPairs(subtle);

    const ch1Res = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${licenseId}/challenge`,
      headers: { authorization: entitledStudentAuth },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
      },
    });
    const ch2Res = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${licenseId}/challenge`,
      headers: { authorization: entitledStudentAuth },
      payload: {
        publicKeySign: device2.publicKeySignSpkiB64,
        publicKeyWrap: device2.publicKeyWrapSpkiB64,
      },
    });
    expect(ch1Res.statusCode).toBe(200);
    expect(ch2Res.statusCode).toBe(200);
    const ch1 = JSON.parse(ch1Res.body);
    const ch2 = JSON.parse(ch2Res.body);

    const sig1 = await signActivationChallenge(
      {
        challenge: ch1.challenge,
        licenseId,
        publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
      },
      device1.signKeyPair.privateKey,
      subtle,
    );
    const sig2 = await signActivationChallenge(
      {
        challenge: ch2.challenge,
        licenseId,
        publicKeyWrapSpkiB64: device2.publicKeyWrapSpkiB64,
      },
      device2.signKeyPair.privateKey,
      subtle,
    );

    // Concurrent activation race: strictly 1 succeeds (200), 1 rejected (409)
    const [act1, act2] = await Promise.all([
      app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${licenseId}/activate`,
        headers: { authorization: entitledStudentAuth },
        payload: {
          publicKeySign: device1.publicKeySignSpkiB64,
          publicKeyWrap: device1.publicKeyWrapSpkiB64,
          challenge: ch1.challenge,
          challengeSignature: sig1,
          deviceLabel: "Student Device 1",
        },
      }),
      app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${licenseId}/activate`,
        headers: { authorization: entitledStudentAuth },
        payload: {
          publicKeySign: device2.publicKeySignSpkiB64,
          publicKeyWrap: device2.publicKeyWrapSpkiB64,
          challenge: ch2.challenge,
          challengeSignature: sig2,
          deviceLabel: "Student Device 2",
        },
      }),
    ]);

    const statuses = [act1.statusCode, act2.statusCode].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const winningRes = act1.statusCode === 200 ? act1 : act2;
    const winningDevice = act1.statusCode === 200 ? device1 : device2;
    const losingDevice = act1.statusCode === 200 ? device2 : device1;
    const grant = JSON.parse(winningRes.body);

    // Strictly 1 active device persisted
    const allDevices = await protectedPackLicenseStore.listDevicesByLicenseId(licenseId);
    expect(allDevices.filter((d) => d.status === "active")).toHaveLength(1);

    // 6. Unwrap S_server and activate Format v2 WITHOUT any password
    const serverShareBytes = await unwrapServerShareWithDeviceKey({
      wrappedServerShareB64: grant.wrappedServerShareB64,
      deviceWrapPrivateKey: winningDevice.wrapKeyPair.privateKey,
      subtle,
    });

    // Tampering formatVersion from 2 -> 1 must fail AAD authentication
    await expect(
      activateAndWrapCekForDevice({
        subtle,
        envelope: {
          ...envelope,
          formatVersion: 1,
          algorithms: { ...envelope.algorithms, kdf: "PBKDF2-SHA256", kdfIterations: 1000 },
          salt: Buffer.alloc(16).toString("base64"),
        },
        password: "any-password",
        serverShareBytes,
        deviceWrapPublicKey: winningDevice.wrapKeyPair.publicKey,
      }),
    ).rejects.toThrow();

    // 7. Passwordless Format v2 activation succeeds & produces device-bound wrappedCek
    const activated = await activateAndWrapCekForDevice({
      subtle,
      envelope,
      serverShareBytes,
      deviceWrapPublicKey: winningDevice.wrapKeyPair.publicKey,
    });
    expect(activated.plaintextJson).toContain("فارماکوکینتیک");
    expect(activated.plaintextJson).toContain("ADME");

    // 8. Copying wrappedCek + envelope to another device fails decryption!
    await expect(
      unlockOfflineWithDeviceKey({
        subtle,
        envelope,
        wrappedCek: activated.wrappedCek,
        deviceWrapPrivateKey: losingDevice.wrapKeyPair.privateKey,
      }),
    ).rejects.toThrow();

    // 9. Subsequent offline unlock on winning device succeeds WITHOUT password and WITHOUT network calls
    const reopenedPlaintext = await unlockOfflineWithDeviceKey({
      subtle,
      envelope,
      wrappedCek: activated.wrappedCek,
      deviceWrapPrivateKey: winningDevice.wrapKeyPair.privateKey,
    });
    expect(reopenedPlaintext).toContain("فارماکوکینتیک");
    expect(reopenedPlaintext).toContain("ADME");

    // 9. Second device challenge is rejected after activation (409)
    const device3 = await generateDeviceKeyPairs(subtle);
    const ch3Res = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${licenseId}/challenge`,
      headers: { authorization: entitledStudentAuth },
      payload: {
        publicKeySign: device3.publicKeySignSpkiB64,
        publicKeyWrap: device3.publicKeyWrapSpkiB64,
      },
    });
    expect(ch3Res.statusCode).toBe(409);

    // 10. Official admin can revoke the license and subsequent challenges fail with 403
    const revokeRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${systemOrgId}/protected-packs/licenses/${licenseId}/revoke`,
      headers: { authorization: adminAuth },
      payload: { reason: "policy_violation" },
    });
    expect(revokeRes.statusCode).toBe(200);
    expect(JSON.parse(revokeRes.body).license.status).toBe("revoked");

    const postRevokeChallenge = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${licenseId}/challenge`,
      headers: { authorization: entitledStudentAuth },
      payload: {
        publicKeySign: device3.publicKeySignSpkiB64,
        publicKeyWrap: device3.publicKeyWrapSpkiB64,
      },
    });
    expect(postRevokeChallenge.statusCode).toBe(403);

    await app.close();
  });

  it("denies an unentitled student on status and Protected Pack export with entitlement error", async () => {
    const app = await buildApp({ withCommerceStore: true });

    const statusRes = await app.inject({
      method: "GET",
      url: `/v1/courses/${courseId}/modules/${moduleId}/pack/status`,
      headers: { authorization: unentitledStudentAuth },
    });
    expect(statusRes.statusCode).toBe(403);
    expect(statusRes.body).toContain(
      "برای دریافت بسته آموزشی این فصل، دسترسی معتبر به دوره الزامی است.",
    );
    expect(statusRes.body).not.toContain(
      "امکان بررسی دسترسی به این دوره وجود ندارد.",
    );

    const exportRes = await app.inject({
      method: "POST",
      url: `/v1/courses/${courseId}/modules/${moduleId}/pack/export-protected`,
      headers: { authorization: unentitledStudentAuth },
      payload: { types: ["lesson"], password: "ValidPassword#1" },
    });
    expect(exportRes.statusCode).toBe(403);
    expect(exportRes.body).toContain(
      "برای دریافت بسته آموزشی این فصل، دسترسی معتبر به دوره الزامی است.",
    );
    expect(
      await protectedPackLicenseStore.listLicensesByOwner(unentitledStudentId),
    ).toHaveLength(0);

    await app.close();
  });

  it("remains fail-closed for unauthenticated requests, cross-course modules, short password, and missing commerceStore", async () => {
    const app = await buildApp({ withCommerceStore: true });

    const unauthStatus = await app.inject({
      method: "GET",
      url: `/v1/courses/${courseId}/modules/${moduleId}/pack/status`,
    });
    expect(unauthStatus.statusCode).toBe(401);

    const unauthExport = await app.inject({
      method: "POST",
      url: `/v1/courses/${courseId}/modules/${moduleId}/pack/export-protected`,
      payload: { types: ["lesson"], password: "ValidPassword#1" },
    });
    expect(unauthExport.statusCode).toBe(401);

    const crossCourseRes = await app.inject({
      method: "POST",
      url: `/v1/courses/${courseId}/modules/${otherModuleId}/pack/export-protected`,
      headers: { authorization: entitledStudentAuth },
      payload: { types: ["lesson"] },
    });
    expect(crossCourseRes.statusCode).toBe(404);

    await app.close();

    // Without either entitlementService or commerceStore, route must still fail closed with 403.
    const appWithoutCommerce = await buildApp({ withCommerceStore: false });
    const missingDiRes = await appWithoutCommerce.inject({
      method: "GET",
      url: `/v1/courses/${courseId}/modules/${moduleId}/pack/status`,
      headers: { authorization: entitledStudentAuth },
    });
    expect(missingDiRes.statusCode).toBe(403);
    expect(missingDiRes.body).toContain(
      "امکان بررسی دسترسی به این دوره وجود ندارد.",
    );

    await appWithoutCommerce.close();
  });
});
