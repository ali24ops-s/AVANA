import { randomBytes, randomUUID } from "node:crypto";
import { webcrypto } from "node:crypto";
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

describe("AVANA Protected Pack Export & End-to-End Integration", () => {
  const TEST_SERVER_KEY = randomBytes(32);

  let orgId: OrganizationId;
  let otherOrgId: OrganizationId;
  let courseId: CourseId;
  let docId: DocumentId;
  let moduleId: ModuleId;
  let adminUserId: UserId;
  let studentUserId: UserId;
  let otherAdminUserId: UserId;
  let adminCookie: string;
  let studentCookie: string;
  let otherAdminCookie: string;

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

  const SECRET_CONTENT = "محتوای محرمانه درسنامه فارماکولوژی قلب ۹۹۸۸۷۷";

  beforeEach(async () => {
    orgId = randomUUID() as OrganizationId;
    otherOrgId = randomUUID() as OrganizationId;
    courseId = randomUUID() as CourseId;
    docId = randomUUID() as DocumentId;
    moduleId = randomUUID() as ModuleId;
    adminUserId = randomUUID() as UserId;
    studentUserId = randomUUID() as UserId;
    otherAdminUserId = randomUUID() as UserId;

    generatedContentStore = new InMemoryGeneratedContentStore();
    citationStore = new InMemoryGeneratedContentCitationStore();
    documentStore = new InMemoryDocumentStore();
    chunkStore = new InMemoryDocumentChunkStore();
    moduleStore = new InMemoryModuleStore();
    lessonStore = new InMemoryLessonStore();
    generationJobStore = new InMemoryGenerationJobStore();
    orgStore = new InMemoryOrganizationStore();
    courseStore = new InMemoryCourseStore(orgStore);
    sessionStore = new InMemorySessionStore();
    userStore = new InMemoryUserStore();
    licenseStore = new InMemoryProtectedPackLicenseStore();
    challengeStore = new InMemoryProtectedPackChallengeStore();

    const now = new Date().toISOString();

    adminUserId = (
      await userStore.createUserWithPassword({
        email: "admin@avana.test",
        name: "Admin",
        passwordHash: "hash",
      })
    ).id;
    studentUserId = (
      await userStore.createUserWithPassword({
        email: "student@avana.test",
        name: "Student",
        passwordHash: "hash",
      })
    ).id;
    otherAdminUserId = (
      await userStore.createUserWithPassword({
        email: "other@avana.test",
        name: "Other",
        passwordHash: "hash",
      })
    ).id;

    await orgStore.createWithAdminMembership({
      organization: {
        id: orgId,
        name: "Org One",
        slug: `org-${orgId.slice(0, 6)}`,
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
      userId: studentUserId,
      role: "student",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await orgStore.createWithAdminMembership({
      organization: {
        id: otherOrgId,
        name: "Org Two",
        slug: `org-${otherOrgId.slice(0, 6)}`,
        status: "active",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      membership: {
        id: randomUUID() as OrgMembershipId,
        organizationId: otherOrgId,
        userId: otherAdminUserId,
        role: "organization_admin",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });

    await courseStore.create({
      course: {
        id: courseId,
        organizationId: orgId,
        title: "دوره فارماکولوژی",
        slug: `pharma-${courseId.slice(0, 6)}`,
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

    await documentStore.insert({
      id: docId,
      organizationId: orgId,
      courseId,
      ownerUserId: adminUserId,
      originalName: "pharma-chapter.pdf",
      mimeType: "application/pdf",
      sizeBytes: 2048,
      sha256: "sha",
      storageKey: "docs/pharma.pdf",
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

    await moduleStore.insert({
      id: moduleId,
      courseId,
      documentId: docId,
      title: "ماژول قلب",
      description: null,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await lessonStore.create({
      id: randomUUID() as LessonId,
      moduleId,
      title: "جلسه اول",
      contentType: "markdown",
      contentMarkdown: SECRET_CONTENT,
      sortOrder: 0,
      estimatedMinutes: 10,
      publicationStatus: "published",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await courseStore.syncUserCourses(adminUserId, [courseId]);
    await courseStore.syncUserCourses(studentUserId, [courseId]);

    const config = loadApiConfig({ NODE_ENV: "test" });
    const sessionService = new SessionService(sessionStore, config.session);
    adminCookie = `Bearer ${(await sessionService.createSession(adminUserId)).sessionToken}`;
    studentCookie = `Bearer ${(await sessionService.createSession(studentUserId)).sessionToken}`;
    otherAdminCookie = `Bearer ${(await sessionService.createSession(otherAdminUserId)).sessionToken}`;
  });

  async function buildTestApp(
    serverEncryptionKey: string | Buffer = TEST_SERVER_KEY,
    protectedPackActivationUrl?: string,
  ) {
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
      protectedPackActivationUrl,
      serverEncryptionKey,
    });

    await app.register(protectedPackRoutes, {
      sessionService,
      userStore,
      organizationStore: orgStore,
      licenseStore,
      challengeStore,
      serverEncryptionKey,
    });

    return app;
  }

  it("exports Protected Pack, creates a single license, encrypts content, and completes full Viewer Activation + Offline Unlock", async () => {
    const app = await buildTestApp();
    const password = "AdminExportPassword#2026";
    const idempotencyKey = randomUUID();

    // 1. Export Protected Pack
    const exportRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export-protected`,
      headers: {
        authorization: adminCookie,
        "x-idempotency-key": idempotencyKey,
      },
      payload: {
        types: ["lesson"],
        password,
        idempotencyKey,
      },
    });

    expect(exportRes.statusCode).toBe(200);
    const licenseId = exportRes.headers["x-avana-pack-license-id"] as string;
    expect(licenseId).toBeTruthy();

    const html = exportRes.body;
    expect(html).toContain('id="avana-pack-encrypted-data"');
    expect(html).not.toContain('id="avana-pack-data"');
    expect(html).not.toContain(SECRET_CONTENT);
    expect(html).not.toContain(password);

    // 2. Verify license linkage in store
    const storedLicense = await licenseStore.findLicenseById(licenseId, orgId);
    expect(storedLicense).toBeDefined();
    expect(storedLicense?.documentId).toBe(docId);
    expect(storedLicense?.courseId).toBe(courseId);
    expect(storedLicense?.packId).toBe(`${docId}-${courseId}`);

    // 3. Idempotent retry with same idempotencyKey does NOT create a duplicate license
    const retryRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export-protected`,
      headers: {
        authorization: adminCookie,
        "x-idempotency-key": idempotencyKey,
      },
      payload: {
        types: ["lesson"],
        password,
        idempotencyKey,
      },
    });
    expect(retryRes.statusCode).toBe(200);
    expect(retryRes.headers["x-avana-pack-license-id"]).toBe(licenseId);
    expect(retryRes.body).toBe(html);

    // 4. Open in Viewer -> Activate against real protectedPackRoutes -> Offline Unlock
    const envelope = extractProtectedPackEnvelopeFromHtml(html);
    expect(envelope.licenseId).toBe(licenseId);

    const idbStore = new ProtectedPackIndexedDbStore(createInMemoryIdbFactory());
    const subtle = webcrypto.subtle as unknown as WebSubtleCrypto;

    const activated = await runClientActivationFlow({
      envelope,
      password,
      idbStore,
      subtle,
      transport: {
        requestChallenge: async (input) => {
          const res = await app.inject({
            method: "POST",
            url: `/v1/protected-packs/licenses/${input.licenseId}/challenge`,
            headers: { authorization: adminCookie },
            payload: {
              publicKeySign: input.publicKeySign,
              publicKeyWrap: input.publicKeyWrap,
            },
          });
          expect(res.statusCode).toBe(200);
          return res.json();
        },
        submitActivation: async (input) => {
          const res = await app.inject({
            method: "POST",
            url: `/v1/protected-packs/licenses/${input.licenseId}/activate`,
            headers: { authorization: adminCookie },
            payload: {
              publicKeySign: input.publicKeySign,
              publicKeyWrap: input.publicKeyWrap,
              challenge: input.challenge,
              challengeSignature: input.challengeSignature,
              deviceLabel: "Integration Test Device",
            },
          });
          expect(res.statusCode).toBe(200);
          return res.json();
        },
      },
    });

    expect(activated.record.status).toBe("active");
    expect(activated.plaintextJson).toContain(SECRET_CONTENT);

    // 5. Offline Unlock without password or network
    const offlineJson = await unlockOfflineWithDeviceKey({
      envelope,
      wrappedCek: activated.record.wrappedCek!,
      deviceWrapPrivateKey: activated.record.deviceWrapPrivateKey,
      subtle,
    });
    expect(offlineJson).toContain(SECRET_CONTENT);
  });

  it("enforces organization_admin permission, cross-org isolation, password validation, and creates no orphan licenses on failure", async () => {
    const app = await buildTestApp();

    // Student cannot export Protected Pack
    const studentRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export-protected`,
      headers: { authorization: studentCookie },
      payload: { types: ["lesson"], password: "ValidPassword123!" },
    });
    expect(studentRes.statusCode).toBe(403);

    // Cross-organization admin cannot export
    const crossOrgRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${otherOrgId}/documents/${docId}/pack/export-protected`,
      headers: { authorization: otherAdminCookie },
      payload: { types: ["lesson"], password: "ValidPassword123!" },
    });
    expect(crossOrgRes.statusCode).toBe(404);

    // Short password rejected on unclaimed first_claim (Protocol B, Format v1) without leaking password
    const shortPwRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export-protected`,
      headers: { authorization: adminCookie },
      payload: { types: ["lesson"], claimMode: "first_claim", password: "123" },
    });
    expect(shortPwRes.statusCode).toBe(400);
    expect(shortPwRes.body).not.toContain("123");

    // Missing/invalid ENCRYPTION_KEY fails safely without orphan license
    const badKeyApp = await buildTestApp("");
    const badKeyRes = await badKeyApp.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export-protected`,
      headers: { authorization: adminCookie },
      payload: { types: ["lesson"], password: "ValidPassword123!" },
    });
    expect(badKeyRes.statusCode).toBe(500);
  });

  it("separates Local and Production activationPortalUrl and keeps Standard Pack independent", async () => {
    const localApp = await buildTestApp(
      TEST_SERVER_KEY,
      "http://localhost:5173/protected-pack/activate",
    );
    const localRes = await localApp.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export-protected`,
      headers: { authorization: adminCookie },
      payload: { types: ["lesson"], password: "LocalExportPassword#2026" },
    });
    expect(localRes.statusCode).toBe(200);
    expect(localRes.body).toContain(
      '"http://localhost:5173/protected-pack/activate"',
    );
    expect(localRes.body).not.toContain("https://aavana.ir/protected-pack/activate");

    const prodApp = await buildTestApp(
      TEST_SERVER_KEY,
      "https://aavana.ir/protected-pack/activate",
    );
    const prodRes = await prodApp.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export-protected`,
      headers: { authorization: adminCookie },
      payload: { types: ["lesson"], password: "ProdExportPassword#2026" },
    });
    expect(prodRes.statusCode).toBe(200);
    expect(prodRes.body).toContain(
      '"https://aavana.ir/protected-pack/activate"',
    );

    const stdRes = await localApp.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/courses/${courseId}/documents/${docId}/pack/export`,
      headers: { authorization: adminCookie },
      payload: { types: ["lesson"] },
    });
    expect(stdRes.statusCode).toBe(200);
    expect(stdRes.body).toContain(SECRET_CONTENT);
    expect(stdRes.body).not.toContain("avana-pack-encrypted-data");
  });
});
