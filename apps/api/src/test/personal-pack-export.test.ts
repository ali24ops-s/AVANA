import { randomBytes, randomUUID, webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  extractProtectedPackEnvelopeFromHtml,
  type IdbDatabaseLike,
  type IdbFactoryLike,
  type IdbObjectStoreLike,
  type IdbOpenRequestLike,
  type IdbRequestLike,
  ProtectedPackIndexedDbStore,
  runClientActivationFlow,
  unlockOfflineWithDeviceKey,
  type WebSubtleCrypto,
  type CourseId,
  type DocumentId,
  type GeneratedContentId,
  type LessonId,
  type ModuleId,
  type OrganizationId,
  type OrgMembershipId,
  type UserId,
} from "@avana/domain";
import { createApp } from "../server/createApp.js";
import { loadApiConfig } from "../config.js";
import { generationRoutes } from "../modules/generation/generation-routes.js";
import { protectedPackRoutes } from "../modules/generation/protected-pack-routes.js";
import { InMemoryProtectedPackLicenseStore } from "../modules/generation/in-memory-protected-pack-license-store.js";
import { InMemoryProtectedPackChallengeStore } from "../modules/generation/protected-pack-challenge-store.js";
import {
  InMemoryGeneratedContentCitationStore,
  InMemoryGeneratedContentStore,
  InMemoryGenerationJobStore,
} from "../modules/generation/test/in-memory-stores.js";
import { MockModelGateway } from "../modules/generation/gateway/index.js";
import { InMemoryGenerationQueue } from "../modules/generation/generation-queue.js";
import {
  InMemoryDocumentChunkStore,
  InMemoryDocumentStore,
  InMemoryLessonStore,
  InMemoryModuleStore,
} from "../modules/learning/test/in-memory-stores.js";
import {
  InMemorySessionStore,
  InMemoryUserStore,
} from "../modules/identity/test/in-memory-stores.js";
import { SessionService } from "../modules/identity/session-service.js";
import { InMemoryOrganizationStore } from "../modules/organizations/test/in-memory-stores.js";
import { InMemoryCourseStore } from "../modules/courses/test/in-memory-stores.js";

function createInMemoryIdbFactory(): IdbFactoryLike {
  const stores = new Map<string, Map<string, unknown>>();

  const makeReq = <T>(exec: () => T): IdbRequestLike<T> => {
    const req: IdbRequestLike<T> = {
      result: undefined as unknown as T,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      try {
        req.result = exec();
        req.onsuccess?.({});
      } catch (err) {
        req.error = err;
        req.onerror?.({});
      }
    });
    return req;
  };

  return {
    open(): IdbOpenRequestLike {
      const openReq: IdbOpenRequestLike = {
        result: undefined as unknown as IdbDatabaseLike,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      const db: IdbDatabaseLike = {
        objectStoreNames: {
          contains: (name) => stores.has(name),
        },
        createObjectStore: (name) => {
          if (!stores.has(name)) stores.set(name, new Map());
          return {};
        },
        transaction: (storeName) => ({
          objectStore: (): IdbObjectStoreLike => {
            if (!stores.has(storeName)) stores.set(storeName, new Map());
            const map = stores.get(storeName)!;
            return {
              get: (key) => makeReq(() => map.get(key)),
              put: (value) =>
                makeReq(() => {
                  const rec = value as { licenseId: string };
                  map.set(rec.licenseId, value);
                  return rec.licenseId;
                }),
              delete: (key) =>
                makeReq(() => {
                  map.delete(key);
                  return undefined;
                }),
              getAll: () => makeReq(() => Array.from(map.values())),
            };
          },
        }),
        close: () => {},
      };

      queueMicrotask(() => {
        openReq.result = db;
        openReq.onupgradeneeded?.({});
        openReq.onsuccess?.({});
      });

      return openReq;
    },
  };
}

describe("Personal AVANA Pack Export", () => {
  const TEST_SERVER_KEY = randomBytes(32);

  let orgId: OrganizationId;
  let courseId: CourseId;
  let ownerDocId: DocumentId;
  let otherUserSameOrgDocId: DocumentId;
  let deletedDocId: DocumentId;
  let generatingDocId: DocumentId;
  let versionedDocId: DocumentId;
  let courseDocId: DocumentId;
  let moduleId: ModuleId;

  let ownerUserId: UserId;
  let otherStudentUserId: UserId;
  let adminUserId: UserId;

  let ownerAuth: string;
  let otherStudentAuth: string;
  let adminAuth: string;

  let generatedContentStore: InMemoryGeneratedContentStore;
  let citationStore: InMemoryGeneratedContentCitationStore;
  let documentStore: InMemoryDocumentStore;
  let chunkStore: InMemoryDocumentChunkStore;
  let moduleStore: InMemoryModuleStore;
  let lessonStore: InMemoryLessonStore;
  let generationJobStore: InMemoryGenerationJobStore;
  let orgStore: InMemoryOrganizationStore;
  let courseStore: InMemoryCourseStore;
  let sessionStore: InMemorySessionStore;
  let userStore: InMemoryUserStore;
  let licenseStore: InMemoryProtectedPackLicenseStore;
  let challengeStore: InMemoryProtectedPackChallengeStore;

  const PERSONAL_CONTENT = "محتوای شخصی کاربر اول ۱۱۱۲۲۲";
  const OTHER_USER_CONTENT = "محتوای محرمانه کاربر دوم ۳۳۳۴۴۴";
  const OLD_VERSION_CONTENT = "نسخه قدیمی که نباید ترکیب شود";
  const NEW_VERSION_CONTENT = "نسخه جدید و نهایی درسنامه";

  beforeEach(async () => {
    orgId = randomUUID() as OrganizationId;
    courseId = randomUUID() as CourseId;
    ownerDocId = randomUUID() as DocumentId;
    otherUserSameOrgDocId = randomUUID() as DocumentId;
    deletedDocId = randomUUID() as DocumentId;
    generatingDocId = randomUUID() as DocumentId;
    versionedDocId = randomUUID() as DocumentId;
    courseDocId = randomUUID() as DocumentId;
    moduleId = randomUUID() as ModuleId;

    generatedContentStore = new InMemoryGeneratedContentStore();
    citationStore = new InMemoryGeneratedContentCitationStore();
    documentStore = new InMemoryDocumentStore();
    chunkStore = new InMemoryDocumentChunkStore();
    moduleStore = new InMemoryModuleStore();
    lessonStore = new InMemoryLessonStore();
    generationJobStore = new InMemoryGenerationJobStore();
    orgStore = new InMemoryOrganizationStore();
    courseStore = new InMemoryCourseStore();
    sessionStore = new InMemorySessionStore();
    userStore = new InMemoryUserStore();
    licenseStore = new InMemoryProtectedPackLicenseStore();
    challengeStore = new InMemoryProtectedPackChallengeStore();

    const now = new Date().toISOString();

    ownerUserId = (
      await userStore.createUserWithPassword({
        email: "owner@avana.test",
        name: "Owner Student",
        passwordHash: "hash",
      })
    ).id;
    otherStudentUserId = (
      await userStore.createUserWithPassword({
        email: "other-student@avana.test",
        name: "Other Student",
        passwordHash: "hash",
      })
    ).id;
    adminUserId = (
      await userStore.createUserWithPassword({
        email: "admin@avana.test",
        name: "Org Admin",
        passwordHash: "hash",
      })
    ).id;

    await orgStore.createWithAdminMembership({
      organization: {
        id: orgId,
        name: "Shared Workspace",
        slug: `shared-${orgId.slice(0, 8)}`,
        status: "active",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      membership: {
        id: randomUUID() as OrgMembershipId,
        organizationId: orgId,
        userId: adminUserId,
        role: "organization_admin",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });

    await orgStore.addMembership({
      id: randomUUID() as OrgMembershipId,
      organizationId: orgId,
      userId: ownerUserId,
      role: "student",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
    await orgStore.addMembership({
      id: randomUUID() as OrgMembershipId,
      organizationId: orgId,
      userId: otherStudentUserId,
      role: "student",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await courseStore.create({
      course: {
        id: courseId,
        organizationId: orgId,
        title: "دوره نمونه",
        slug: `course-${courseId.slice(0, 6)}`,
        description: null,
        status: "published",
        visibility: "org",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      membership: {
        id: `cm-${courseId}`,
        courseId,
        userId: adminUserId,
        role: "instructor",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });

    // Personal document owned by ownerUserId (no courseId)
    documentStore.insert({
      id: ownerDocId,
      organizationId: orgId,
      courseId: null,
      ownerUserId,
      originalName: "my-personal-notes.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      sha256: "a".repeat(64),
      storageKey: "docs/my-personal-notes.pdf",
      pageCount: 5,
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

    generatedContentStore.insert({
      id: randomUUID() as GeneratedContentId,
      organizationId: orgId,
      courseId: null,
      documentId: ownerDocId,
      type: "lesson",
      status: "draft",
      payload: {
        title: "جزوه شخصی",
        sessions: [
          {
            title: "فصل اول",
            contentMarkdown: PERSONAL_CONTENT,
          },
        ],
      },
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    // Another user's document in the SAME organization
    documentStore.insert({
      id: otherUserSameOrgDocId,
      organizationId: orgId,
      courseId: null,
      ownerUserId: otherStudentUserId,
      originalName: "other-user-notes.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      sha256: "b".repeat(64),
      storageKey: "docs/other-user-notes.pdf",
      pageCount: 3,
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

    generatedContentStore.insert({
      id: randomUUID() as GeneratedContentId,
      organizationId: orgId,
      courseId: null,
      documentId: otherUserSameOrgDocId,
      type: "lesson",
      status: "draft",
      payload: {
        title: "جزوه کاربر دوم",
        sessions: [
          {
            title: "بخش محرمانه",
            contentMarkdown: OTHER_USER_CONTENT,
          },
        ],
      },
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    // Soft-deleted document owned by ownerUserId
    documentStore.insert({
      id: deletedDocId,
      organizationId: orgId,
      courseId: null,
      ownerUserId,
      originalName: "deleted-notes.pdf",
      mimeType: "application/pdf",
      sizeBytes: 512,
      sha256: "c".repeat(64),
      storageKey: "docs/deleted-notes.pdf",
      pageCount: 1,
      status: "ready",
      errorCode: null,
      retryCount: 0,
      qualityScore: null,
      qualityLevel: null,
      qualityReport: null,
      qualityAnalyzedAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: now,
    });

    // Document currently generating
    documentStore.insert({
      id: generatingDocId,
      organizationId: orgId,
      courseId: null,
      ownerUserId,
      originalName: "generating-notes.pdf",
      mimeType: "application/pdf",
      sizeBytes: 512,
      sha256: "d".repeat(64),
      storageKey: "docs/generating-notes.pdf",
      pageCount: 2,
      status: "generating",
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

    generatedContentStore.insert({
      id: randomUUID() as GeneratedContentId,
      organizationId: orgId,
      courseId: null,
      documentId: generatingDocId,
      type: "lesson",
      status: "draft",
      payload: {
        title: "محتوای ناقص",
        sessions: [{ title: "در حال تولید", contentMarkdown: "محتوای ناقص در حال تولید" }],
      },
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    // Versioned document with old + new drafts
    documentStore.insert({
      id: versionedDocId,
      organizationId: orgId,
      courseId: null,
      ownerUserId,
      originalName: "versioned-notes.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      sha256: "e".repeat(64),
      storageKey: "docs/versioned-notes.pdf",
      pageCount: 4,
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

    generatedContentStore.insert({
      id: randomUUID() as GeneratedContentId,
      organizationId: orgId,
      courseId: null,
      documentId: versionedDocId,
      type: "lesson",
      status: "draft",
      payload: {
        title: "نسخه قدیمی",
        sessions: [{ title: "فصل قدیمی", contentMarkdown: OLD_VERSION_CONTENT }],
      },
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
      deletedAt: null,
    });

    generatedContentStore.insert({
      id: randomUUID() as GeneratedContentId,
      organizationId: orgId,
      courseId: null,
      documentId: versionedDocId,
      type: "lesson",
      status: "edited",
      payload: {
        title: "نسخه جدید",
        sessions: [{ title: "فصل جدید", contentMarkdown: NEW_VERSION_CONTENT }],
      },
      createdAt: "2026-12-10T10:00:00.000Z",
      updatedAt: "2026-12-10T12:00:00.000Z",
      deletedAt: null,
    });

    // Course-based document for regression test
    documentStore.insert({
      id: courseDocId,
      organizationId: orgId,
      courseId,
      ownerUserId: adminUserId,
      originalName: "course-chapter.pdf",
      mimeType: "application/pdf",
      sizeBytes: 2048,
      sha256: "f".repeat(64),
      storageKey: "docs/course-chapter.pdf",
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
      documentId: courseDocId,
      title: "ماژول دوره",
      description: null,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await lessonStore.create({
      id: randomUUID() as LessonId,
      moduleId,
      title: "درس اول دوره",
      contentType: "markdown",
      contentMarkdown: "محتوای رسمی دوره",
      sortOrder: 0,
      estimatedMinutes: 10,
      publicationStatus: "published",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await courseStore.syncUserCourses(adminUserId, [courseId]);

    const config = loadApiConfig({ NODE_ENV: "test" });
    const sessionService = new SessionService(sessionStore, config.session);
    ownerAuth = `Bearer ${(await sessionService.createSession(ownerUserId)).sessionToken}`;
    otherStudentAuth = `Bearer ${(await sessionService.createSession(otherStudentUserId)).sessionToken}`;
    adminAuth = `Bearer ${(await sessionService.createSession(adminUserId)).sessionToken}`;
  });

  async function buildTestApp() {
    const config = loadApiConfig({ NODE_ENV: "test" });
    const app = await createApp({ config, logger: false });
    const sessionService = new SessionService(sessionStore, config.session);

    await app.register(generationRoutes, {
      sessionService,
      userStore,
      documentStore,
      documentChunkStore: chunkStore,
      generatedContentStore,
      generatedContentCitationStore: citationStore,
      generationJobStore,
      queue: new InMemoryGenerationQueue(),
      gateway: new MockModelGateway(),
      organizationStore: orgStore,
      courseStore,
      moduleStore,
      lessonStore,
      protectedPackLicenseStore: licenseStore,
      serverEncryptionKey: TEST_SERVER_KEY,
      protectedPackActivationUrl: "https://app.avana.test/protected-pack/activate",
    });

    await app.register(protectedPackRoutes, {
      sessionService,
      userStore,
      organizationStore: orgStore,
      licenseStore,
      challengeStore,
      serverEncryptionKey: TEST_SERVER_KEY,
    });

    await app.ready();
    return app;
  }

  it("1. allows owner to export Standard Pack from personal document", async () => {
    const app = await buildTestApp();
    try {
      const res = await app.inject({
        method: "POST",
        url: `/v1/organizations/${orgId}/documents/${ownerDocId}/pack/export-personal`,
        headers: { authorization: ownerAuth },
        payload: { types: ["lesson"] },
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.headers["x-avana-pack-sections"]).toBe("lesson");
      expect(res.body).toContain(PERSONAL_CONTENT);
      expect(res.body).not.toContain(OTHER_USER_CONTENT);
    } finally {
      await app.close();
    }
  });

  it("2, 5 & 6. allows owner to export Protected Pack bound strictly to ownerUserId, documentId and first_claim", async () => {
    const app = await buildTestApp();
    try {
      const res = await app.inject({
        method: "POST",
        url: `/v1/organizations/${orgId}/documents/${ownerDocId}/pack/export-personal-protected`,
        headers: { authorization: ownerAuth },
        payload: {
          types: ["lesson"],
          password: "MyStrongPassword!123",
          // Attempt to spoof ownership from client — MUST be ignored
          ownerUserId: otherStudentUserId,
          claimMode: "assigned",
        },
      });

      expect(res.statusCode).toBe(200);
      expect(res.body).not.toContain(PERSONAL_CONTENT);

      const licenseId = String(res.headers["x-avana-pack-license-id"]);
      expect(licenseId).toBeTruthy();

      const license = await licenseStore.findLicenseById(licenseId);
      expect(license).toBeDefined();
      expect(license!.ownerUserId).toBe(ownerUserId);
      expect(license!.ownerUserId).not.toBe(otherStudentUserId);
      expect(license!.documentId).toBe(ownerDocId);
      expect(license!.claimMode).toBe("assigned");
      // Satisfies Migration 0119 chk_protected_pack_ownership_invariant for assigned v2 packs
      expect(license!.claimedAt).toBeNull();
      expect(license!.encryptedClaimVerifier).toBeNull();
      const envelope = extractProtectedPackEnvelopeFromHtml(res.body);
      expect(envelope.formatVersion).toBe(2);
      expect(envelope.algorithms.kdf).toBe("NONE");
    } finally {
      await app.close();
    }
  });

  it("3 & 4. blocks another user in the same org from exporting someone else's document (IDOR protection)", async () => {
    const app = await buildTestApp();
    try {
      const stdRes = await app.inject({
        method: "POST",
        url: `/v1/organizations/${orgId}/documents/${otherUserSameOrgDocId}/pack/export-personal`,
        headers: { authorization: ownerAuth },
        payload: { types: ["lesson"] },
      });
      expect(stdRes.statusCode).toBe(403);

      const protRes = await app.inject({
        method: "POST",
        url: `/v1/organizations/${orgId}/documents/${otherUserSameOrgDocId}/pack/export-personal-protected`,
        headers: { authorization: ownerAuth },
        payload: { types: ["lesson"], password: "StrongPassword123!" },
      });
      expect(protRes.statusCode).toBe(403);
      expect(await licenseStore.listLicensesByOrganization(orgId)).toHaveLength(0);
    } finally {
      await app.close();
    }
  });

  it("7. prevents duplicate unwanted licenses via idempotencyKey and concurrent in-flight dedup", async () => {
    const app = await buildTestApp();
    try {
      const idemKey = `idem-${randomUUID()}`;
      const [r1, r2] = await Promise.all([
        app.inject({
          method: "POST",
          url: `/v1/organizations/${orgId}/documents/${ownerDocId}/pack/export-personal-protected`,
          headers: { authorization: ownerAuth, "x-idempotency-key": idemKey },
          payload: { types: ["lesson"], password: "StrongPassword123!" },
        }),
        app.inject({
          method: "POST",
          url: `/v1/organizations/${orgId}/documents/${ownerDocId}/pack/export-personal-protected`,
          headers: { authorization: ownerAuth, "x-idempotency-key": idemKey },
          payload: { types: ["lesson"], password: "StrongPassword123!" },
        }),
      ]);

      expect(r1.statusCode).toBe(200);
      expect(r2.statusCode).toBe(200);
      expect(r1.headers["x-avana-pack-license-id"]).toBe(
        r2.headers["x-avana-pack-license-id"],
      );
      expect(await licenseStore.listLicensesByOrganization(orgId)).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it("8 & 9. enforces single-device binding, blocks other users from activating, and unlocks offline", async () => {
    const app = await buildTestApp();
    const password = "MyOfflinePassword#42";
    try {
      const exportRes = await app.inject({
        method: "POST",
        url: `/v1/organizations/${orgId}/documents/${ownerDocId}/pack/export-personal-protected`,
        headers: { authorization: ownerAuth },
        payload: { types: ["lesson"], password },
      });
      expect(exportRes.statusCode).toBe(200);
      const envelope = extractProtectedPackEnvelopeFromHtml(exportRes.body)!;
      expect(envelope).toBeTruthy();

      const idbStore = new ProtectedPackIndexedDbStore(createInMemoryIdbFactory());
      const subtle = webcrypto.subtle as unknown as WebSubtleCrypto;

      const makeTransport = (auth: string) => ({
        requestChallenge: async (input: {
          licenseId: string;
          publicKeySign: string;
          publicKeyWrap: string;
        }) => {
          const r = await app.inject({
            method: "POST",
            url: `/v1/protected-packs/licenses/${input.licenseId}/challenge`,
            headers: { authorization: auth },
            payload: {
              publicKeySign: input.publicKeySign,
              publicKeyWrap: input.publicKeyWrap,
            },
          });
          if (r.statusCode !== 200) throw new Error(`HTTP ${r.statusCode}: ${r.body}`);
          return r.json();
        },
        submitActivation: async (input: {
          licenseId: string;
          publicKeySign: string;
          publicKeyWrap: string;
          challenge: string;
          challengeSignature: string;
        }) => {
          const r = await app.inject({
            method: "POST",
            url: `/v1/protected-packs/licenses/${input.licenseId}/activate`,
            headers: { authorization: auth },
            payload: {
              publicKeySign: input.publicKeySign,
              publicKeyWrap: input.publicKeyWrap,
              challenge: input.challenge,
              challengeSignature: input.challengeSignature,
              deviceLabel: "Test Device",
            },
          });
          if (r.statusCode !== 200) throw new Error(`HTTP ${r.statusCode}: ${r.body}`);
          return r.json();
        },
      });

      // Another user MUST NOT be able to activate owner's license
      await expect(
        runClientActivationFlow({
          envelope,
          password,
          idbStore: new ProtectedPackIndexedDbStore(createInMemoryIdbFactory()),
          subtle,
          transport: makeTransport(otherStudentAuth),
        }),
      ).rejects.toThrow(/403/);

      // Owner activates on device 1
      const activated = await runClientActivationFlow({
        envelope,
        password,
        idbStore,
        subtle,
        transport: makeTransport(ownerAuth),
      });
      expect(activated.record.status).toBe("active");
      expect(activated.plaintextJson).toContain(PERSONAL_CONTENT);

      // Owner tries to activate on device 2 -> MUST fail with 409 Conflict
      await expect(
        runClientActivationFlow({
          envelope,
          password,
          idbStore: new ProtectedPackIndexedDbStore(createInMemoryIdbFactory()),
          subtle,
          transport: makeTransport(ownerAuth),
        }),
      ).rejects.toThrow(/409/);

      // Offline unlock on device 1 works without network or password
      const offlineJson = await unlockOfflineWithDeviceKey({
        envelope,
        wrappedCek: activated.record.wrappedCek!,
        deviceWrapPrivateKey: activated.record.deviceWrapPrivateKey,
        subtle,
      });
      expect(offlineJson).toContain(PERSONAL_CONTENT);
    } finally {
      await app.close();
    }
  });

  it("10 & 11. keeps Admin and Course-based Export working unchanged", async () => {
    const app = await buildTestApp();
    try {
      const stdCourseRes = await app.inject({
        method: "POST",
        url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${courseDocId}/pack/export`,
        headers: { authorization: adminAuth },
        payload: { types: ["lesson"] },
      });
      expect(stdCourseRes.statusCode).toBe(200);
      expect(stdCourseRes.body).toContain("محتوای رسمی دوره");

      const protCourseRes = await app.inject({
        method: "POST",
        url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${courseDocId}/pack/export-protected`,
        headers: { authorization: adminAuth },
        payload: {
          types: ["lesson"],
          password: "AdminCoursePassword1!",
          claimMode: "first_claim",
        },
      });
      expect(protCourseRes.statusCode).toBe(200);
      expect(protCourseRes.headers["x-avana-pack-license-id"]).toBeTruthy();
    } finally {
      await app.close();
    }
  });

  it("12. rejects export for soft-deleted documents", async () => {
    const app = await buildTestApp();
    try {
      const res = await app.inject({
        method: "POST",
        url: `/v1/organizations/${orgId}/documents/${deletedDocId}/pack/export-personal`,
        headers: { authorization: ownerAuth },
        payload: { types: ["lesson"] },
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("13. rejects export while document content is actively generating", async () => {
    const app = await buildTestApp();
    try {
      const res = await app.inject({
        method: "POST",
        url: `/v1/organizations/${orgId}/documents/${generatingDocId}/pack/export-personal`,
        headers: { authorization: ownerAuth },
        payload: { types: ["lesson"] },
      });
      expect(res.statusCode).toBe(409);
    } finally {
      await app.close();
    }
  });

  it("14. exports only the latest version of generated content without mixing old and new drafts", async () => {
    const app = await buildTestApp();
    try {
      const res = await app.inject({
        method: "POST",
        url: `/v1/organizations/${orgId}/documents/${versionedDocId}/pack/export-personal`,
        headers: { authorization: ownerAuth },
        payload: { types: ["lesson"] },
      });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain(NEW_VERSION_CONTENT);
      expect(res.body).not.toContain(OLD_VERSION_CONTENT);
    } finally {
      await app.close();
    }
  });
});
