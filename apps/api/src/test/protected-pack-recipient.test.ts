/* eslint-disable no-secrets/no-secrets */
import { randomBytes, randomUUID, webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  asDocumentId,
  asOrganizationId,
  buildActor,
  type OrganizationId,
  type OrgMembershipId,
  type UserId,
} from "@avana/domain";
import {
  ProtectedPackIndexedDbStore,
  runClientActivationFlow,
  unlockOfflineWithDeviceKey,
  type ActivationTransport,
  type IdbDatabaseLike,
  type IdbFactoryLike,
  type IdbObjectStoreLike,
  type IdbRequestLike,
  type WebSubtleCrypto,
} from "@avana/domain";
import { loadApiConfig } from "../config.js";
import { createApp } from "../server/createApp.js";
import { SessionService } from "../modules/identity/session-service.js";
import {
  InMemorySessionStore,
  InMemoryUserStore,
} from "../modules/identity/test/in-memory-stores.js";
import { InMemoryOrganizationStore } from "../modules/organizations/test/in-memory-stores.js";
import { InMemoryProtectedPackChallengeStore } from "../modules/generation/protected-pack-challenge-store.js";
import { InMemoryProtectedPackLicenseStore } from "../modules/generation/in-memory-protected-pack-license-store.js";
import { DrizzleProtectedPackLicenseStore } from "../modules/generation/drizzle-protected-pack-license-store.js";
import { ProtectedPackLicenseService } from "../modules/generation/protected-pack-license-service.js";
import { protectedPackRoutes } from "../modules/generation/protected-pack-routes.js";
import type { ProtectedPackEnvelope } from "../modules/generation/protected-pack-crypto.js";

const TEST_MASTER_KEY = randomBytes(32).toString("hex");
const nodeSubtle = webcrypto.subtle as unknown as WebSubtleCrypto;

function createInMemoryIdbFactory(): IdbFactoryLike {
  const stores = new Map<string, Map<string, unknown>>();
  const ensureStore = (name: string) => {
    let map = stores.get(name);
    if (!map) {
      map = new Map<string, unknown>();
      stores.set(name, map);
    }
    return map;
  };
  const makeRequest = <T>(fn: () => T): IdbRequestLike<T> => {
    const req: IdbRequestLike<T> = {
      result: undefined as T,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      try {
        req.result = fn();
        req.onsuccess?.({});
      } catch (err) {
        req.error = err;
        req.onerror?.({});
      }
    });
    return req;
  };
  return {
    open(_name: string) {
      const db: IdbDatabaseLike = {
        objectStoreNames: { contains: (s) => stores.has(s) },
        createObjectStore: (s) => ensureStore(s),
        transaction(storeName) {
          const map = ensureStore(storeName);
          const objStore: IdbObjectStoreLike = {
            get: (k) => makeRequest(() => map.get(k)),
            put: (v) =>
              makeRequest(() => {
                const rec = v as { licenseId: string };
                map.set(rec.licenseId, v);
                return rec.licenseId;
              }),
            delete: (k) =>
              makeRequest(() => {
                map.delete(k);
                return undefined;
              }),
            getAll: () => makeRequest(() => Array.from(map.values())),
          };
          return { objectStore: () => objStore };
        },
        close() {},
      };
      const openReq = {
        result: db,
        error: null,
        onsuccess: null as ((ev: unknown) => void) | null,
        onerror: null as ((ev: unknown) => void) | null,
        onupgradeneeded: null as ((ev: unknown) => void) | null,
      };
      queueMicrotask(() => {
        openReq.onupgradeneeded?.({});
        openReq.onsuccess?.({});
      });
      return openReq;
    },
  };
}

describe("AVANA Protected Pack — Phase 1 Independent Recipient Licensing", () => {
  let orgId: OrganizationId;
  let userAId: UserId;
  let userBId: UserId;
  let adminUserId: UserId;
  let authA: string;
  let authB: string;
  let authAdmin: string;

  let sessionStore: InMemorySessionStore;
  let userStore: InMemoryUserStore;
  let orgStore: InMemoryOrganizationStore;
  let licenseStore: InMemoryProtectedPackLicenseStore;
  let challengeStore: InMemoryProtectedPackChallengeStore;
  let licenseService: ProtectedPackLicenseService;

  let sourceLicenseId: string;
  let sourceEnvelope: ProtectedPackEnvelope;
  const plaintext = JSON.stringify({
    title: "بسته آموزشی مشترک",
    content: "محتوای آموزشی مستقل برای دو کاربر",
  });

  async function buildTestApp(recipientClaimEnabled = true) {
    const config = loadApiConfig({
      NODE_ENV: "test",
      PORT: "0",
      DATABASE_URL: "postgres://unused:unused@localhost:5432/unused",
      SESSION_SECRET: "test-session-secret-that-is-at-least-32-chars",
      CORS_ORIGIN: "http://localhost:5173",
    });
    const app = await createApp({ config, logger: false });
    const sessionService = new SessionService(sessionStore, config.session);
    await app.register(protectedPackRoutes, {
      sessionService,
      userStore,
      organizationStore: orgStore,
      licenseStore,
      challengeStore,
      serverEncryptionKey: TEST_MASTER_KEY,
      recipientClaimEnabled,
    });
    return app;
  }

  function makeTransport(app: Awaited<ReturnType<typeof buildTestApp>>, authorization: string): ActivationTransport {
    return {
      async requestChallenge(input) {
        const res = await app.inject({
          method: "POST",
          url: `/v1/protected-packs/licenses/${input.licenseId}/challenge`,
          headers: { authorization },
          payload: {
            publicKeySign: input.publicKeySign,
            publicKeyWrap: input.publicKeyWrap,
          },
        });
        expect(res.statusCode).toBe(200);
        return res.json();
      },
      async submitActivation(input) {
        const res = await app.inject({
          method: "POST",
          url: `/v1/protected-packs/licenses/${input.licenseId}/activate`,
          headers: { authorization },
          payload: {
            publicKeySign: input.publicKeySign,
            publicKeyWrap: input.publicKeyWrap,
            challenge: input.challenge,
            challengeSignature: input.challengeSignature,
            ...(input.claimProof ? { claimProof: input.claimProof } : {}),
            deviceLabel: "Test Device",
          },
        });
        expect(res.statusCode).toBe(200);
        return res.json();
      },
    };
  }

  beforeEach(async () => {
    orgId = asOrganizationId(randomUUID());
    sessionStore = new InMemorySessionStore();
    userStore = new InMemoryUserStore();
    orgStore = new InMemoryOrganizationStore();
    licenseStore = new InMemoryProtectedPackLicenseStore();
    challengeStore = new InMemoryProtectedPackChallengeStore();

    const userA = await userStore.createUserWithPassword({
      email: "user-a@example.com",
      name: "User A",
      passwordHash: "hash",
    });
    userAId = userA.id;

    const userB = await userStore.createUserWithPassword({
      email: "user-b@example.com",
      name: "User B",
      passwordHash: "hash",
    });
    userBId = userB.id;

    const admin = await userStore.createUserWithPassword({
      email: "admin-rec@example.com",
      name: "Admin",
      passwordHash: "hash",
    });
    adminUserId = admin.id;

    const now = new Date().toISOString();
    await orgStore.createWithAdminMembership({
      organization: {
        id: orgId,
        name: "AVANA Test Org",
        slug: `org-${orgId.slice(0, 8)}`,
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
      userId: userAId,
      role: "student",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
    await orgStore.addMembership({
      id: randomUUID() as OrgMembershipId,
      organizationId: orgId,
      userId: userBId,
      role: "student",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    const config = loadApiConfig({
      NODE_ENV: "test",
      PORT: "0",
      DATABASE_URL: "postgres://unused:unused@localhost:5432/unused",
      SESSION_SECRET: "test-session-secret-that-is-at-least-32-chars",
      CORS_ORIGIN: "http://localhost:5173",
    });
    const sessionService = new SessionService(sessionStore, config.session);
    const sA = await sessionService.createSession(userAId);
    const sB = await sessionService.createSession(userBId);
    const sAdmin = await sessionService.createSession(adminUserId);
    authA = `Bearer ${sA.sessionToken}`;
    authB = `Bearer ${sB.sessionToken}`;
    authAdmin = `Bearer ${sAdmin.sessionToken}`;

    licenseService = new ProtectedPackLicenseService({
      licenseStore,
      challengeStore,
      orgStore,
      serverEncryptionKey: TEST_MASTER_KEY,
      recipientClaimEnabled: true,
    });

    const issued = await licenseService.issueLicenseAndEncryptPack({
      actor: buildActor({
        userId: adminUserId,
        memberships: [{ organizationId: orgId, role: "organization_admin" }],
      }),
      organizationId: orgId,
      documentId: asDocumentId(randomUUID()),
      ownerUserId: userAId,
      claimMode: "assigned",
      formatVersion: 2,
      packId: "pack-shared-001",
      plaintext,
    });
    sourceLicenseId = issued.license.id;
    sourceEnvelope = issued.envelope;
  });

  it("allows User A and User B to independently activate and unlock offline using the exact same untouched HTML envelope", async () => {
    const app = await buildTestApp(true);
    try {
      const idbA = new ProtectedPackIndexedDbStore(createInMemoryIdbFactory());
      const idbB = new ProtectedPackIndexedDbStore(createInMemoryIdbFactory());

      // 1. User A activates on Device A with original license L_A
      const resA = await runClientActivationFlow({
        envelope: sourceEnvelope,
        ownerUserId: userAId,
        idbStore: idbA,
        transport: makeTransport(app, authA),
        subtle: nodeSubtle,
      });
      expect(JSON.parse(resA.plaintextJson)).toEqual(JSON.parse(plaintext));
      expect(resA.record.licenseId).toBe(sourceLicenseId);

      // Snapshot User A's license state before User B inspects/claims
      const sourceBefore = await licenseStore.findLicenseById(sourceLicenseId);
      const sourceEventsBefore = await licenseStore.listEventsByLicenseId(sourceLicenseId);

      // 2. User B inspects source pack — no secrets leaked
      const inspectRes = await app.inject({
        method: "GET",
        url: `/v1/protected-packs/source/${sourceLicenseId}/inspect`,
        headers: { authorization: authB },
      });
      expect(inspectRes.statusCode).toBe(200);
      const inspectBody = inspectRes.json();
      expect(inspectBody.status).toBe("claimable");
      expect(inspectBody.canClaim).toBe(true);
      expect(inspectBody.isSourceOwner).toBe(false);
      expect(inspectBody.effectiveLicense).toBeNull();
      expect(JSON.stringify(inspectBody)).not.toContain("encryptedServerShare");
      expect(JSON.stringify(inspectBody)).not.toContain("shareIv");
      expect(JSON.stringify(inspectBody)).not.toContain("shareAuthTag");
      expect(JSON.stringify(inspectBody)).not.toContain("encryptedClaimVerifier");

      // 3. User B claims independent recipient license L_B
      const claimRes = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
        headers: { authorization: authB },
      });
      expect(claimRes.statusCode).toBe(200);
      const claimBody = claimRes.json();
      expect(claimBody.created).toBe(true);
      expect(claimBody.alreadyOwned).toBe(false);
      expect(claimBody.license.id).not.toBe(sourceLicenseId);
      expect(claimBody.license.ownerUserId).toBe(userBId);
      expect(claimBody.license.sourceLicenseId).toBe(sourceLicenseId);
      expect(claimBody.license.packId).toBe(sourceEnvelope.packId);
      expect(JSON.stringify(claimBody)).not.toContain("encryptedServerShare");

      const licenseBId = claimBody.license.id as string;

      // 4. Verify L_A was completely untouched and L_B has independently encrypted S_server
      const sourceAfter = await licenseStore.findLicenseById(sourceLicenseId);
      const sourceEventsAfter = await licenseStore.listEventsByLicenseId(sourceLicenseId);
      const licenseB = await licenseStore.findLicenseById(licenseBId);

      expect(sourceAfter).toEqual(sourceBefore);
      expect(sourceEventsAfter).toEqual(sourceEventsBefore);
      expect(licenseB?.encryptedServerShare).not.toBe(sourceAfter?.encryptedServerShare);
      expect(licenseB?.shareIv).not.toBe(sourceAfter?.shareIv);
      expect(licenseB?.shareAuthTag).not.toBe(sourceAfter?.shareAuthTag);

      // 5. User B activates Device B using the EXACT SAME untouched envelope with licenseIdOverride
      const resB = await runClientActivationFlow({
        envelope: sourceEnvelope,
        licenseIdOverride: licenseBId,
        ownerUserId: userBId,
        idbStore: idbB,
        transport: makeTransport(app, authB),
        subtle: nodeSubtle,
      });
      expect(JSON.parse(resB.plaintextJson)).toEqual(JSON.parse(plaintext));
      expect(resB.record.licenseId).toBe(licenseBId);

      // 6. Verify both Device A and Device B work completely offline independently
      const offlineA = await unlockOfflineWithDeviceKey({
        envelope: sourceEnvelope,
        wrappedCek: resA.record.wrappedCek!,
        deviceWrapPrivateKey: resA.record.deviceWrapPrivateKey,
        subtle: nodeSubtle,
      });
      const offlineB = await unlockOfflineWithDeviceKey({
        envelope: sourceEnvelope,
        wrappedCek: resB.record.wrappedCek!,
        deviceWrapPrivateKey: resB.record.deviceWrapPrivateKey,
        subtle: nodeSubtle,
      });
      expect(JSON.parse(offlineA)).toEqual(JSON.parse(plaintext));
      expect(JSON.parse(offlineB)).toEqual(JSON.parse(plaintext));

      // 7. Same-device recovery works independently on Device B
      const recoveredB = await runClientActivationFlow({
        envelope: sourceEnvelope,
        licenseIdOverride: licenseBId,
        ownerUserId: userBId,
        idbStore: idbB,
        transport: makeTransport(app, authB),
        subtle: nodeSubtle,
      });
      expect(JSON.parse(recoveredB.plaintextJson)).toEqual(JSON.parse(plaintext));

      // 8. Revoking User A's source license L_A does NOT affect User B's independent license L_B
      const revokeRes = await app.inject({
        method: "POST",
        url: `/v1/organizations/${orgId}/protected-packs/licenses/${sourceLicenseId}/revoke`,
        headers: { authorization: authAdmin },
        payload: { reason: "source_revoked_test" },
      });
      expect(revokeRes.statusCode).toBe(200);

      const reClaimB = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
        headers: { authorization: authB },
      });
      expect(reClaimB.statusCode).toBe(200);
      expect(reClaimB.json().license.id).toBe(licenseBId);
      expect(reClaimB.json().license.status).toBe("active");
      expect(reClaimB.json().created).toBe(false);
      expect(reClaimB.json().alreadyOwned).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("is idempotent and race-safe under concurrent claim requests", async () => {
    const app = await buildTestApp(true);
    try {
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          app.inject({
            method: "POST",
            url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
            headers: { authorization: authB },
          }),
        ),
      );

      for (const r of results) {
        expect(r.statusCode).toBe(200);
      }
      const uniqueIds = new Set(results.map((r) => r.json().license.id));
      expect(uniqueIds.size).toBe(1);
      const createdCount = results.filter((r) => r.json().created === true).length;
      expect(createdCount).toBe(1);

      const userBLicenses = await licenseStore.listLicensesByOwner(userBId);
      expect(userBLicenses).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it("returns existing license without duplicating when source owner calls claim", async () => {
    const app = await buildTestApp(true);
    try {
      const res = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
        headers: { authorization: authA },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().license.id).toBe(sourceLicenseId);
      expect(res.json().created).toBe(false);
      expect(res.json().alreadyOwned).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("enforces authentication, feature gate, revoked source, and unclaimed first_claim guards", async () => {
    const disabledApp = await buildTestApp(false);
    try {
      // Unauthenticated -> 401
      const unauthInspect = await disabledApp.inject({
        method: "GET",
        url: `/v1/protected-packs/source/${sourceLicenseId}/inspect`,
      });
      expect(unauthInspect.statusCode).toBe(401);

      const unauthClaim = await disabledApp.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
      });
      expect(unauthClaim.statusCode).toBe(401);

      // Feature flag disabled -> inspect returns minimal payload, claim returns 403
      const disabledInspect = await disabledApp.inject({
        method: "GET",
        url: `/v1/protected-packs/source/${sourceLicenseId}/inspect`,
        headers: { authorization: authB },
      });
      expect(disabledInspect.statusCode).toBe(200);
      const disabledBody = disabledInspect.json();
      expect(disabledBody.status).toBe("claim_disabled");
      expect(disabledBody.canClaim).toBe(false);
      expect(disabledBody.claimDisabledReason).toBeTruthy();
      expect(disabledBody.documentId).toBeUndefined();
      expect(disabledBody.courseId).toBeUndefined();
      expect(disabledBody.packId).toBeUndefined();
      expect(disabledBody.sourceStatus).toBeUndefined();
      expect(disabledBody.sourceClaimMode).toBeUndefined();
      expect(disabledBody.effectiveLicense).toBeUndefined();

      const disabledClaim = await disabledApp.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
        headers: { authorization: authB },
      });
      expect(disabledClaim.statusCode).toBe(403);
    } finally {
      await disabledApp.close();
    }

    const enabledApp = await buildTestApp(true);
    try {
      // Unclaimed first_claim source cannot be cloned by recipients
      const firstClaimIssued = await licenseService.issueLicenseAndEncryptPack({
        actor: buildActor({
          userId: adminUserId,
          memberships: [{ organizationId: orgId, role: "organization_admin" }],
        }),
        organizationId: orgId,
        documentId: asDocumentId(randomUUID()),
        claimMode: "first_claim",
        formatVersion: 1,
        password: "FirstClaimPassword!1",
        packId: "pack-first-claim-001",
        plaintext,
      });

      const fcInspect = await enabledApp.inject({
        method: "GET",
        url: `/v1/protected-packs/source/${firstClaimIssued.license.id}/inspect`,
        headers: { authorization: authB },
      });
      expect(fcInspect.statusCode).toBe(200);
      expect(fcInspect.json().status).toBe("unclaimed_first_claim");
      expect(fcInspect.json().canClaim).toBe(false);

      const fcClaim = await enabledApp.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${firstClaimIssued.license.id}/claim`,
        headers: { authorization: authB },
      });
      expect(fcClaim.statusCode).toBe(403);

      // Revoked source cannot issue NEW recipient licenses
      await licenseService.revokeLicense({
        actor: buildActor({
          userId: adminUserId,
          memberships: [{ organizationId: orgId, role: "organization_admin" }],
        }),
        organizationId: orgId,
        licenseId: sourceLicenseId,
        reason: "revoked_for_test",
      });

      const revInspect = await enabledApp.inject({
        method: "GET",
        url: `/v1/protected-packs/source/${sourceLicenseId}/inspect`,
        headers: { authorization: authB },
      });
      expect(revInspect.statusCode).toBe(200);
      expect(revInspect.json().status).toBe("source_revoked");
      expect(revInspect.json().canClaim).toBe(false);
      expect(revInspect.json().documentId).toBeUndefined();
      expect(revInspect.json().packId).toBeUndefined();

      const revClaim = await enabledApp.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
        headers: { authorization: authB },
      });
      expect(revClaim.statusCode).toBe(403);
    } finally {
      await enabledApp.close();
    }
  });

  it("blocks revocation bypass for B, allows C independently, and blocks A -> B -> C chaining", async () => {
    const config = loadApiConfig({
      NODE_ENV: "test",
      PORT: "0",
      DATABASE_URL: "postgres://unused:unused@localhost:5432/unused",
      SESSION_SECRET: "test-session-secret-that-is-at-least-32-chars",
      CORS_ORIGIN: "http://localhost:5173",
    });
    const sessionService = new SessionService(sessionStore, config.session);
    const userC = await userStore.createUserWithPassword({
      email: "user-c@example.com",
      name: "User C",
      passwordHash: "hash",
    });
    const sC = await sessionService.createSession(userC.id);
    const authC = `Bearer ${sC.sessionToken}`;

    const app = await buildTestApp(true);
    try {
      // 1. User B claims L_B from L_A
      const claimB1 = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
        headers: { authorization: authB },
      });
      expect(claimB1.statusCode).toBe(200);
      const licenseBId = claimB1.json().license.id as string;

      // 2. Sequential repeat claim before revoke returns same L_B
      const claimB2 = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
        headers: { authorization: authB },
      });
      expect(claimB2.statusCode).toBe(200);
      expect(claimB2.json().license.id).toBe(licenseBId);
      expect(claimB2.json().created).toBe(false);
      expect(claimB2.json().alreadyOwned).toBe(true);

      // 3. A -> B -> C chaining is blocked server-side on both inspect and claim
      const chainInspect = await app.inject({
        method: "GET",
        url: `/v1/protected-packs/source/${licenseBId}/inspect`,
        headers: { authorization: authC },
      });
      expect(chainInspect.statusCode).toBe(200);
      expect(chainInspect.json().status).toBe("derived_source_not_allowed");
      expect(chainInspect.json().canClaim).toBe(false);
      expect(chainInspect.json().documentId).toBeUndefined();
      expect(chainInspect.json().packId).toBeUndefined();

      const chainClaim = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${licenseBId}/claim`,
        headers: { authorization: authC },
      });
      expect(chainClaim.statusCode).toBe(403);

      // 4. Admin revokes L_B -> B cannot re-claim L_B2 (not even concurrently)
      const revokeB = await app.inject({
        method: "POST",
        url: `/v1/organizations/${orgId}/protected-packs/licenses/${licenseBId}/revoke`,
        headers: { authorization: authAdmin },
        payload: { reason: "violation" },
      });
      expect(revokeB.statusCode).toBe(200);

      const inspectRevokedB = await app.inject({
        method: "GET",
        url: `/v1/protected-packs/source/${sourceLicenseId}/inspect`,
        headers: { authorization: authB },
      });
      expect(inspectRevokedB.statusCode).toBe(200);
      expect(inspectRevokedB.json().status).toBe("recipient_revoked");
      expect(inspectRevokedB.json().canClaim).toBe(false);
      expect(inspectRevokedB.json().documentId).toBeUndefined();

      const concurrentAfterRevoke = await Promise.all(
        Array.from({ length: 4 }, () =>
          app.inject({
            method: "POST",
            url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
            headers: { authorization: authB },
          }),
        ),
      );
      for (const r of concurrentAfterRevoke) {
        expect(r.statusCode).toBe(403);
      }

      const userBLicenses = await licenseStore.listLicensesByOwner(userBId);
      expect(userBLicenses).toHaveLength(1);
      expect(userBLicenses[0]?.status).toBe("revoked");

      // 5. User C claiming from L_A still succeeds independently of B's revocation
      const claimC = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
        headers: { authorization: authC },
      });
      expect(claimC.statusCode).toBe(200);
      expect(claimC.json().created).toBe(true);
      expect(claimC.json().license.ownerUserId).toBe(userC.id);
      expect(claimC.json().license.sourceLicenseId).toBe(sourceLicenseId);
      expect(claimC.json().license.id).not.toBe(licenseBId);
    } finally {
      await app.close();
    }
  });

  it("maps PostgreSQL 23505 unique violation with missing winner to DomainError conflict", async () => {
    const mockDb = {
      transaction: async () => {
        const err = new Error("duplicate key value violates unique constraint") as Error & { code: string };
        err.code = "23505";
        throw err;
      },
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
    };
    const drizzleStore = new DrizzleProtectedPackLicenseStore(
      mockDb as unknown as ConstructorParameters<typeof DrizzleProtectedPackLicenseStore>[0],
    );

    await expect(
      drizzleStore.createRecipientLicenseAtomic({
        organizationId: orgId,
        documentId: asDocumentId(randomUUID()),
        courseId: null,
        sourceLicenseId,
        ownerUserId: userBId,
        packId: "pack-shared-001",
        encryptedServerShare: "enc",
        shareIv: "iv",
        shareAuthTag: "tag",
        actorUserId: userBId,
      }),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});
