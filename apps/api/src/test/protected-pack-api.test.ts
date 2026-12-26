/* eslint-disable no-secrets/no-secrets */
import { randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  asDocumentId,
  asOrganizationId,
  asUserId,
  buildActor,
  type OrganizationId,
  type OrgMembershipId,
  type UserId,
} from "@avana/domain";
import { loadApiConfig } from "../config.js";
import { createApp } from "../server/createApp.js";
import { SessionService } from "../modules/identity/session-service.js";
import {
  InMemorySessionStore,
  InMemoryUserStore,
} from "../modules/identity/test/in-memory-stores.js";
import { InMemoryOrganizationStore } from "../modules/organizations/test/in-memory-stores.js";
import {
  createProtectedPackRedisClientOptions,
  InMemoryProtectedPackChallengeStore,
  RedisProtectedPackChallengeStore,
  resolveProtectedPackChallengeStore,
} from "../modules/generation/protected-pack-challenge-store.js";
import type { Redis } from "ioredis";
import { InMemoryProtectedPackLicenseStore } from "../modules/generation/in-memory-protected-pack-license-store.js";
import { ProtectedPackLicenseService } from "../modules/generation/protected-pack-license-service.js";
import { protectedPackRoutes } from "../modules/generation/protected-pack-routes.js";
import {
  activateAndWrapCekForDevice,
  generateDeviceKeyPairs,
  signActivationChallenge,
  unwrapServerShareWithDeviceKey,
} from "../modules/generation/protected-pack-client.js";
import type { ProtectedPackEnvelope } from "../modules/generation/protected-pack-crypto.js";

const TEST_MASTER_KEY = randomBytes(32).toString("hex");

describe("AVANA Protected Pack — Phase 2.3B Backend API & Challenge Store", () => {
  let orgId: OrganizationId;
  let otherOrgId: OrganizationId;
  let ownerUserId: UserId;
  let adminUserId: UserId;
  let otherOrgUserId: UserId;

  let ownerCookie: string;
  let adminCookie: string;
  let otherOrgCookie: string;

  let sessionStore: InMemorySessionStore;
  let userStore: InMemoryUserStore;
  let orgStore: InMemoryOrganizationStore;
  let licenseStore: InMemoryProtectedPackLicenseStore;
  let challengeStore: InMemoryProtectedPackChallengeStore;
  let licenseService: ProtectedPackLicenseService;

  let issuedLicenseId: string;
  let issuedEnvelope: ProtectedPackEnvelope;
  const packPassword = "UserPackSecret!2026";
  const packPlaintext = JSON.stringify({ title: "بسته محافظت‌شده", content: "محتوای آموزشی" });

  async function buildTestApp() {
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
    });
    return app;
  }

  beforeEach(async () => {
    orgId = asOrganizationId(randomUUID());
    otherOrgId = asOrganizationId(randomUUID());
    ownerUserId = asUserId(randomUUID());
    adminUserId = asUserId(randomUUID());
    otherOrgUserId = asUserId(randomUUID());

    sessionStore = new InMemorySessionStore();
    userStore = new InMemoryUserStore();
    orgStore = new InMemoryOrganizationStore();
    licenseStore = new InMemoryProtectedPackLicenseStore();
    challengeStore = new InMemoryProtectedPackChallengeStore();
    licenseService = new ProtectedPackLicenseService({
      licenseStore,
      challengeStore,
      orgStore,
      serverEncryptionKey: TEST_MASTER_KEY,
    });

    const now = new Date().toISOString();
    const ownerUser = await userStore.createUserWithPassword({
      email: "student@example.com",
      name: "Student A",
      passwordHash: "hash",
    });
    ownerUserId = ownerUser.id;

    const adminUser = await userStore.createUserWithPassword({
      email: "admin@example.com",
      name: "Admin A",
      passwordHash: "hash",
    });
    adminUserId = adminUser.id;

    const otherUser = await userStore.createUserWithPassword({
      email: "other@example.com",
      name: "Admin B",
      passwordHash: "hash",
    });
    otherOrgUserId = otherUser.id;

    await orgStore.createWithAdminMembership({
      organization: {
        id: orgId,
        name: "Org A",
        slug: `org-a-${orgId}`,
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

    await orgStore.createWithAdminMembership({
      organization: {
        id: otherOrgId,
        name: "Org B",
        slug: `org-b-${otherOrgId}`,
        status: "active",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      membership: {
        id: randomUUID() as OrgMembershipId,
        organizationId: otherOrgId,
        userId: otherOrgUserId,
        role: "organization_admin",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });

    const config = loadApiConfig({
      NODE_ENV: "test",
      PORT: "0",
      DATABASE_URL: "postgres://unused:unused@localhost:5432/unused",
      SESSION_SECRET: "test-session-secret-that-is-at-least-32-chars",
      CORS_ORIGIN: "http://localhost:5173",
    });
    const sessionService = new SessionService(sessionStore, config.session);

    const s1 = await sessionService.createSession(ownerUserId);
    ownerCookie = `Bearer ${s1.sessionToken}`;
    const s2 = await sessionService.createSession(adminUserId);
    adminCookie = `Bearer ${s2.sessionToken}`;
    const s3 = await sessionService.createSession(otherOrgUserId);
    otherOrgCookie = `Bearer ${s3.sessionToken}`;

    const adminActor = buildActor({
      userId: adminUserId,
      role: "organization_admin",
      memberships: [{ organizationId: orgId, role: "organization_admin" }],
    });

    const issued = await licenseService.issueLicenseAndEncryptPack({
      actor: adminActor,
      organizationId: orgId,
      documentId: asDocumentId(randomUUID()),
      ownerUserId,
      packId: "pack-api-1",
      plaintext: packPlaintext,
      password: packPassword,
    });
    issuedLicenseId = issued.license.id;
    issuedEnvelope = issued.envelope;
  });

  it("completes valid challenge -> ECDSA P-256 signature -> first device activation -> client decryption", async () => {
    const logSpy = vi.spyOn(console, "log");
    const errorSpy = vi.spyOn(console, "error");
    try {
      const app = await buildTestApp();
      const device1 = await generateDeviceKeyPairs();

      const chRes = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
        headers: { authorization: ownerCookie },
        payload: {
          publicKeySign: device1.publicKeySignSpkiB64,
          publicKeyWrap: device1.publicKeyWrapSpkiB64,
        },
      });
      expect(chRes.statusCode).toBe(200);
      const chBody = chRes.json() as {
        licenseId: string;
        challenge: string;
        expiresAt: string;
      };
      expect(chBody.licenseId).toBe(issuedLicenseId);
      expect(chBody.challenge.length).toBeGreaterThan(20);

      const sig = await signActivationChallenge(
        {
          challenge: chBody.challenge,
          licenseId: issuedLicenseId,
          publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
          expiresAt: chBody.expiresAt,
        },
        device1.signKeyPair.privateKey,
      );

      const actRes = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
        headers: { authorization: ownerCookie },
        payload: {
          publicKeySign: device1.publicKeySignSpkiB64,
          publicKeyWrap: device1.publicKeyWrapSpkiB64,
          challenge: chBody.challenge,
          challengeSignature: sig,
          deviceLabel: "MacBook Safari",
        },
      });
      expect(actRes.statusCode).toBe(200);
      const actBody = actRes.json() as {
        licenseId: string;
        packId: string;
        deviceId: string;
        wrappedServerShareB64: string;
      };
      expect(actBody.licenseId).toBe(issuedLicenseId);
      expect(actBody.wrappedServerShareB64.length).toBeGreaterThan(20);

      // Verify no server share / sensitive fields leak in status response
      const statusRes = await app.inject({
        method: "GET",
        url: `/v1/organizations/${orgId}/protected-packs/licenses/${issuedLicenseId}`,
        headers: { authorization: ownerCookie },
      });
      expect(statusRes.statusCode).toBe(200);
      const statusText = statusRes.body;
      expect(statusText).not.toContain("encryptedServerShare");
      expect(statusText).not.toContain("shareIv");
      expect(statusText).not.toContain("shareAuthTag");
      expect(statusText).not.toContain(packPassword);

      // Client unwraps S_server & decrypts pack
      const sServer = await unwrapServerShareWithDeviceKey({
        wrappedServerShareB64: actBody.wrappedServerShareB64,
        deviceWrapPrivateKey: device1.wrapKeyPair.privateKey,
      });
      const { plaintextJson } = await activateAndWrapCekForDevice({
        envelope: issuedEnvelope,
        password: packPassword,
        serverShareBytes: sServer,
        deviceWrapPublicKey: device1.wrapKeyPair.publicKey,
      });
      expect(plaintextJson).toBe(packPlaintext);

      const logs = [...logSpy.mock.calls, ...errorSpy.mock.calls].flat().join(" ");
      expect(logs).not.toContain(packPassword);
      expect(logs).not.toContain(TEST_MASTER_KEY);
    } finally {
      logSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it("rejects expired challenge and duplicate/replayed challenge", async () => {
    const app = await buildTestApp();
    const device1 = await generateDeviceKeyPairs();

    // 1. Expired challenge in store
    const expired = await challengeStore.createChallenge({
      licenseId: issuedLicenseId,
      userId: ownerUserId,
      licenseGeneration: 1,
      publicKeySign: device1.publicKeySignSpkiB64,
      publicKeyWrap: device1.publicKeyWrapSpkiB64,
      ttlSeconds: 1,
    });
    // Force expiration in past by manipulating internal record via Date.now spy
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 120_000);
    const sigExpired = await signActivationChallenge(
      {
        challenge: expired.challenge,
        licenseId: issuedLicenseId,
        publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
      },
      device1.signKeyPair.privateKey,
    );
    const expRes = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
        challenge: expired.challenge,
        challengeSignature: sigExpired,
      },
    });
    nowSpy.mockRestore();
    expect(expRes.statusCode).toBe(400);

    // 2. Valid challenge cannot be replayed
    const chRes = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
      },
    });
    const ch = chRes.json() as { challenge: string; expiresAt: string };
    const sig = await signActivationChallenge(
      {
        challenge: ch.challenge,
        licenseId: issuedLicenseId,
        publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
        expiresAt: ch.expiresAt,
      },
      device1.signKeyPair.privateKey,
    );

    const first = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
        challenge: ch.challenge,
        challengeSignature: sig,
      },
    });
    expect(first.statusCode).toBe(200);

    const replay = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
        challenge: ch.challenge,
        challengeSignature: sig,
      },
    });
    expect(replay.statusCode).toBe(400);
  });

  it("prevents concurrent consumption of the same challenge", async () => {
    const app = await buildTestApp();
    const device1 = await generateDeviceKeyPairs();

    const chRes = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
      },
    });
    const ch = chRes.json() as { challenge: string; expiresAt: string };
    const sig = await signActivationChallenge(
      {
        challenge: ch.challenge,
        licenseId: issuedLicenseId,
        publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
        expiresAt: ch.expiresAt,
      },
      device1.signKeyPair.privateKey,
    );

    const [r1, r2] = await Promise.all([
      app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
        headers: { authorization: ownerCookie },
        payload: {
          publicKeySign: device1.publicKeySignSpkiB64,
          publicKeyWrap: device1.publicKeyWrapSpkiB64,
          challenge: ch.challenge,
          challengeSignature: sig,
        },
      }),
      app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
        headers: { authorization: ownerCookie },
        payload: {
          publicKeySign: device1.publicKeySignSpkiB64,
          publicKeyWrap: device1.publicKeyWrapSpkiB64,
          challenge: ch.challenge,
          challengeSignature: sig,
        },
      }),
    ]);

    const codes = [r1.statusCode, r2.statusCode].sort();
    expect(codes).toEqual([200, 400]);
  });

  it("rejects invalid signature, invalid public keys, and invalid licenseId", async () => {
    const app = await buildTestApp();
    const device1 = await generateDeviceKeyPairs();
    const device2 = await generateDeviceKeyPairs();

    // Invalid public key
    const badKeyRes = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: "not-a-valid-spki-key",
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
      },
    });
    expect(badKeyRes.statusCode).toBe(400);

    // Invalid license
    const badLicRes = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${randomUUID()}/challenge`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
      },
    });
    expect(badLicRes.statusCode).toBe(404);

    // Valid challenge, wrong signature (signed by device2 instead of device1)
    const chRes = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
      },
    });
    const ch = chRes.json() as { challenge: string; expiresAt: string };
    const wrongSig = await signActivationChallenge(
      {
        challenge: ch.challenge,
        licenseId: issuedLicenseId,
        publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
        expiresAt: ch.expiresAt,
      },
      device2.signKeyPair.privateKey,
    );

    const badSigRes = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
        challenge: ch.challenge,
        challengeSignature: wrongSig,
      },
    });
    expect(badSigRes.statusCode).toBe(403);
  });

  it("blocks second device activation, supports authorized transfer, invalidates pending challenges on transfer, and rejects unauthorized transfer", async () => {
    const app = await buildTestApp();
    const device1 = await generateDeviceKeyPairs();
    const device2 = await generateDeviceKeyPairs();

    // Activate Device 1
    const ch1 = (
      await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
        headers: { authorization: ownerCookie },
        payload: {
          publicKeySign: device1.publicKeySignSpkiB64,
          publicKeyWrap: device1.publicKeyWrapSpkiB64,
        },
      })
    ).json() as { challenge: string; expiresAt: string };
    const sig1 = await signActivationChallenge(
      {
        challenge: ch1.challenge,
        licenseId: issuedLicenseId,
        publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
        expiresAt: ch1.expiresAt,
      },
      device1.signKeyPair.privateKey,
    );
    const act1 = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
        challenge: ch1.challenge,
        challengeSignature: sig1,
      },
    });
    expect(act1.statusCode).toBe(200);

    // Reject Device 2 challenge while Device 1 is active
    const ch2Blocked = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device2.publicKeySignSpkiB64,
        publicKeyWrap: device2.publicKeyWrapSpkiB64,
      },
    });
    expect(ch2Blocked.statusCode).toBe(409);

    // Unauthorized transfer by user from Org B must fail
    const unauthTransfer = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/protected-packs/licenses/${issuedLicenseId}/transfer`,
      headers: { authorization: otherOrgCookie },
      payload: { reason: "hijack" },
    });
    expect(unauthTransfer.statusCode).toBe(403);

    // Create a pending challenge directly and verify transfer invalidates it
    const pendingCh = await challengeStore.createChallenge({
      licenseId: issuedLicenseId,
      userId: ownerUserId,
      licenseGeneration: 1,
      publicKeySign: device2.publicKeySignSpkiB64,
      publicKeyWrap: device2.publicKeyWrapSpkiB64,
    });

    // Authorized transfer by Admin
    const transferRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/protected-packs/licenses/${issuedLicenseId}/transfer`,
      headers: { authorization: adminCookie },
      payload: { reason: "Lost phone", adminOverride: true },
    });
    expect(transferRes.statusCode).toBe(200);
    const transferBody = transferRes.json() as {
      license: { transferCount: number };
      revokedDevice: { status: string } | null;
    };
    expect(transferBody.license.transferCount).toBe(0);
    expect(transferBody.revokedDevice?.status).toBe("revoked");

    // Pre-transfer challenge must have been invalidated
    const consumedAfterTransfer = await challengeStore.consumeChallengeAtomic({
      licenseId: issuedLicenseId,
      challenge: pendingCh.challenge,
    });
    expect(consumedAfterTransfer).toBeNull();

    // Now Device 2 can activate cleanly
    const ch2 = (
      await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
        headers: { authorization: ownerCookie },
        payload: {
          publicKeySign: device2.publicKeySignSpkiB64,
          publicKeyWrap: device2.publicKeyWrapSpkiB64,
        },
      })
    ).json() as { challenge: string; expiresAt: string };
    const sig2 = await signActivationChallenge(
      {
        challenge: ch2.challenge,
        licenseId: issuedLicenseId,
        publicKeyWrapSpkiB64: device2.publicKeyWrapSpkiB64,
        expiresAt: ch2.expiresAt,
      },
      device2.signKeyPair.privateKey,
    );
    const act2 = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device2.publicKeySignSpkiB64,
        publicKeyWrap: device2.publicKeyWrapSpkiB64,
        challenge: ch2.challenge,
        challengeSignature: sig2,
      },
    });
    expect(act2.statusCode).toBe(200);

    // Events endpoint records full history
    const eventsRes = await app.inject({
      method: "GET",
      url: `/v1/organizations/${orgId}/protected-packs/licenses/${issuedLicenseId}/events`,
      headers: { authorization: adminCookie },
    });
    expect(eventsRes.statusCode).toBe(200);
    const events = (eventsRes.json() as { events: Array<{ eventType: string }> }).events;
    expect(events.map((e) => e.eventType)).toEqual([
      "issued",
      "challenge_created",
      "activated",
      "transferred",
      "challenge_created",
      "activated",
    ]);
  });

  it("blocks unauthenticated requests and cross-organization requests", async () => {
    const app = await buildTestApp();
    const device1 = await generateDeviceKeyPairs();

    const noAuth = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
      },
    });
    expect(noAuth.statusCode).toBe(401);

    const crossOrgChallenge = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
      headers: { authorization: otherOrgCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
      },
    });
    expect(crossOrgChallenge.statusCode).toBe(403);

    const crossOrgDeactivate = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/protected-packs/licenses/${issuedLicenseId}/deactivate`,
      headers: { authorization: otherOrgCookie },
      payload: { reason: "cross-org" },
    });
    expect(crossOrgDeactivate.statusCode).toBe(403);
  });

  it("enforces fail-closed Redis in production, bounded timeouts, and rejects Redis disconnect/timeout", async () => {
    expect(() =>
      resolveProtectedPackChallengeStore({ nodeEnv: "production" }),
    ).toThrow(/Redis is required/);

    const devStore = resolveProtectedPackChallengeStore({
      nodeEnv: "development",
    });
    expect(devStore).toBeInstanceOf(InMemoryProtectedPackChallengeStore);

    const redisCfg = createProtectedPackRedisClientOptions(
      "redis://localhost:6379",
    );
    expect(redisCfg.options.maxRetriesPerRequest).toBe(1);
    expect(redisCfg.options.commandTimeout).toBe(2000);
    expect(redisCfg.options.connectTimeout).toBe(2000);

    const failingRedis = {
      multi: () => ({
        set: () => failingRedis.multi(),
        sadd: () => failingRedis.multi(),
        expire: () => failingRedis.multi(),
        exec: async () => {
          throw new Error("ETIMEDOUT: Redis command timed out");
        },
      }),
      eval: async () => {
        throw new Error("ECONNREFUSED: Redis unavailable");
      },
    } as unknown as Redis;

    const redisStore = new RedisProtectedPackChallengeStore(failingRedis);
    await expect(
      redisStore.createChallenge({
        licenseId: issuedLicenseId,
        licenseGeneration: 0,
        publicKeySign: "k1",
        publicKeyWrap: "k2",
      }),
    ).rejects.toThrow(/ETIMEDOUT/);

    await expect(
      redisStore.consumeChallengeAtomic({
        licenseId: issuedLicenseId,
        challenge: "abc",
      }),
    ).rejects.toThrow(/ECONNREFUSED/);
  });

  it("prevents concurrent transfers from exceeding self-service cap and blocks unauthorized adminOverride", async () => {
    const app = await buildTestApp();

    // First transfer brings transferCount to 1 (cap is 2)
    const first = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/protected-packs/licenses/${issuedLicenseId}/transfer`,
      headers: { authorization: ownerCookie },
      payload: { reason: "Transfer 1" },
    });
    expect(first.statusCode).toBe(200);

    // Two concurrent self-service transfers when transferCount is 1 -> only ONE can succeed
    const [tA, tB] = await Promise.all([
      app.inject({
        method: "POST",
        url: `/v1/organizations/${orgId}/protected-packs/licenses/${issuedLicenseId}/transfer`,
        headers: { authorization: ownerCookie },
        payload: { reason: "Concurrent A" },
      }),
      app.inject({
        method: "POST",
        url: `/v1/organizations/${orgId}/protected-packs/licenses/${issuedLicenseId}/transfer`,
        headers: { authorization: ownerCookie },
        payload: { reason: "Concurrent B" },
      }),
    ]);

    expect([tA.statusCode, tB.statusCode].sort()).toEqual([200, 403]);
    const finalStatus = await app.inject({
      method: "GET",
      url: `/v1/organizations/${orgId}/protected-packs/licenses/${issuedLicenseId}`,
      headers: { authorization: ownerCookie },
    });
    expect(
      (finalStatus.json() as { license: { transferCount: number } }).license
        .transferCount,
    ).toBe(2);

    // Unauthorized student attempting adminOverride must be rejected
    const studentOverride = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/protected-packs/licenses/${issuedLicenseId}/transfer`,
      headers: { authorization: ownerCookie },
      payload: { reason: "Bypass cap", adminOverride: true },
    });
    expect(studentOverride.statusCode).toBe(403);

    // Authorized org admin can override cap
    const adminOverrideRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/protected-packs/licenses/${issuedLicenseId}/transfer`,
      headers: { authorization: adminCookie },
      payload: { reason: "Admin approved", adminOverride: true },
    });
    expect(adminOverrideRes.statusCode).toBe(200);
    expect(
      (adminOverrideRes.json() as { license: { transferCount: number } }).license
        .transferCount,
    ).toBe(2);
  });

  it("rejects activation with a pre-transfer challenge even if created concurrently with transfer", async () => {
    const app = await buildTestApp();
    const device1 = await generateDeviceKeyPairs();

    // Simulate race: Challenge A created with generation 1, while Transfer B increments generation to 2
    const staleChallenge = await challengeStore.createChallenge({
      licenseId: issuedLicenseId,
      userId: ownerUserId,
      licenseGeneration: 1,
      publicKeySign: device1.publicKeySignSpkiB64,
      publicKeyWrap: device1.publicKeyWrapSpkiB64,
    });

    const sig = await signActivationChallenge(
      {
        challenge: staleChallenge.challenge,
        licenseId: issuedLicenseId,
        publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
        expiresAt: staleChallenge.expiresAt,
      },
      device1.signKeyPair.privateKey,
    );

    // Transfer runs and increments transferCount to 1 and licenseGeneration to 2
    const transferRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/protected-packs/licenses/${issuedLicenseId}/transfer`,
      headers: { authorization: adminCookie },
      payload: { reason: "Concurrent transfer", adminOverride: true },
    });
    expect(transferRes.statusCode).toBe(200);

    // Re-insert a stale challenge with generation 1 to simulate post-invalidate race across instances
    const staleRace = await challengeStore.createChallenge({
      licenseId: issuedLicenseId,
      userId: ownerUserId,
      licenseGeneration: 1,
      publicKeySign: device1.publicKeySignSpkiB64,
      publicKeyWrap: device1.publicKeyWrapSpkiB64,
    });
    const sigRace = await signActivationChallenge(
      {
        challenge: staleRace.challenge,
        licenseId: issuedLicenseId,
        publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
        expiresAt: staleRace.expiresAt,
      },
      device1.signKeyPair.privateKey,
    );

    const activateWithStale = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
        challenge: staleRace.challenge,
        challengeSignature: sigRace,
      },
    });
    expect(activateWithStale.statusCode).toBe(400);

    // And the original staleChallenge was invalidated and also rejected
    const activateOriginalStale = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
        challenge: staleChallenge.challenge,
        challengeSignature: sig,
      },
    });
    expect(activateOriginalStale.statusCode).toBe(400);
  });

  it("invalidates prior challenges on deactivate and revoke without incrementing transferCount, and supports safe reactivation", async () => {
    const app = await buildTestApp();
    const device1 = await generateDeviceKeyPairs();
    const device2 = await generateDeviceKeyPairs();

    // Issue challenge at generation 1
    const preDeactCh = (
      await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
        headers: { authorization: ownerCookie },
        payload: {
          publicKeySign: device1.publicKeySignSpkiB64,
          publicKeyWrap: device1.publicKeyWrapSpkiB64,
        },
      })
    ).json() as { challenge: string; expiresAt: string };

    const preDeactSig = await signActivationChallenge(
      {
        challenge: preDeactCh.challenge,
        licenseId: issuedLicenseId,
        publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
        expiresAt: preDeactCh.expiresAt,
      },
      device1.signKeyPair.privateKey,
    );

    // Deactivate increments licenseGeneration to 2, keeps transferCount at 0
    const deactRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/protected-packs/licenses/${issuedLicenseId}/deactivate`,
      headers: { authorization: adminCookie },
      payload: { reason: "Security reset" },
    });
    expect(deactRes.statusCode).toBe(200);
    const deactBody = deactRes.json() as {
      license: { licenseGeneration: number; transferCount: number };
    };
    expect(deactBody.license.licenseGeneration).toBe(2);
    expect(deactBody.license.transferCount).toBe(0);

    // Pre-deactivate challenge is rejected
    const staleActivate = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
        challenge: preDeactCh.challenge,
        challengeSignature: preDeactSig,
      },
    });
    expect(staleActivate.statusCode).toBe(400);

    // Simulate concurrent race: another instance writes a generation-1 challenge AFTER deactivate
    const raceGen1Ch = await challengeStore.createChallenge({
      licenseId: issuedLicenseId,
      userId: ownerUserId,
      licenseGeneration: 1,
      publicKeySign: device1.publicKeySignSpkiB64,
      publicKeyWrap: device1.publicKeyWrapSpkiB64,
    });
    const raceGen1Sig = await signActivationChallenge(
      {
        challenge: raceGen1Ch.challenge,
        licenseId: issuedLicenseId,
        publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
        expiresAt: raceGen1Ch.expiresAt,
      },
      device1.signKeyPair.privateKey,
    );
    const raceActivate = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
        challenge: raceGen1Ch.challenge,
        challengeSignature: raceGen1Sig,
      },
    });
    expect(raceActivate.statusCode).toBe(400);

    // Reactivation with a fresh generation-2 challenge succeeds
    const freshCh = (
      await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
        headers: { authorization: ownerCookie },
        payload: {
          publicKeySign: device2.publicKeySignSpkiB64,
          publicKeyWrap: device2.publicKeyWrapSpkiB64,
        },
      })
    ).json() as { challenge: string; expiresAt: string };
    const freshSig = await signActivationChallenge(
      {
        challenge: freshCh.challenge,
        licenseId: issuedLicenseId,
        publicKeyWrapSpkiB64: device2.publicKeyWrapSpkiB64,
        expiresAt: freshCh.expiresAt,
      },
      device2.signKeyPair.privateKey,
    );
    const reactivateRes = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device2.publicKeySignSpkiB64,
        publicKeyWrap: device2.publicKeyWrapSpkiB64,
        challenge: freshCh.challenge,
        challengeSignature: freshSig,
      },
    });
    expect(reactivateRes.statusCode).toBe(200);

    // Revoke license -> prior/new challenges cannot activate
    const adminActor = buildActor({
      userId: adminUserId,
      role: "organization_admin",
      memberships: [{ organizationId: orgId, role: "organization_admin" }],
    });
    const postRevokeCh = await challengeStore.createChallenge({
      licenseId: issuedLicenseId,
      userId: ownerUserId,
      licenseGeneration: 2,
      publicKeySign: device1.publicKeySignSpkiB64,
      publicKeyWrap: device1.publicKeyWrapSpkiB64,
    });
    const postRevokeSig = await signActivationChallenge(
      {
        challenge: postRevokeCh.challenge,
        licenseId: issuedLicenseId,
        publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
        expiresAt: postRevokeCh.expiresAt,
      },
      device1.signKeyPair.privateKey,
    );
    const revoked = await licenseService.revokeLicense({
      actor: adminActor,
      organizationId: orgId,
      licenseId: issuedLicenseId,
      reason: "Policy violation",
    });
    expect(revoked.licenseGeneration).toBe(3);

    const afterRevoke = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
        challenge: postRevokeCh.challenge,
        challengeSignature: postRevokeSig,
      },
    });
    expect(afterRevoke.statusCode).toBe(400);
  });

  it("supports idempotent same-device recovery after timeout without consuming transfer quota or creating duplicate devices", async () => {
    const app = await buildTestApp();
    const device1 = await generateDeviceKeyPairs();
    const device2 = await generateDeviceKeyPairs();

    // 1. Initial activation of Device 1 (simulating server commit where HTTP response was lost)
    const ch1 = (
      await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
        headers: { authorization: ownerCookie },
        payload: {
          publicKeySign: device1.publicKeySignSpkiB64,
          publicKeyWrap: device1.publicKeyWrapSpkiB64,
        },
      })
    ).json() as { challenge: string; expiresAt: string };
    const sig1 = await signActivationChallenge(
      {
        challenge: ch1.challenge,
        licenseId: issuedLicenseId,
        publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
        expiresAt: ch1.expiresAt,
      },
      device1.signKeyPair.privateKey,
    );
    const act1 = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
        challenge: ch1.challenge,
        challengeSignature: sig1,
      },
    });
    expect(act1.statusCode).toBe(200);
    const grant1 = act1.json() as {
      deviceId: string;
      wrappedServerShareB64: string;
    };

    // 2. Same device retries with exact same keys + fresh challenge (response was dropped)
    const chRec = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
      },
    });
    expect(chRec.statusCode).toBe(200);
    const chRecBody = chRec.json() as { challenge: string; expiresAt: string };
    const sigRec = await signActivationChallenge(
      {
        challenge: chRecBody.challenge,
        licenseId: issuedLicenseId,
        publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
        expiresAt: chRecBody.expiresAt,
      },
      device1.signKeyPair.privateKey,
    );
    const actRec = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
        challenge: chRecBody.challenge,
        challengeSignature: sigRec,
      },
    });
    expect(actRec.statusCode).toBe(200);
    const grantRec = actRec.json() as {
      deviceId: string;
      wrappedServerShareB64: string;
    };
    expect(grantRec.deviceId).toBe(grant1.deviceId);
    expect(typeof grantRec.wrappedServerShareB64).toBe("string");
    expect(grantRec.wrappedServerShareB64.length).toBeGreaterThan(20);

    // 3. Concurrent same-device recoveries remain safe (1 active device row, unchanged transferCount/generation)
    const [rcA, rcB] = await Promise.all([
      app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
        headers: { authorization: ownerCookie },
        payload: {
          publicKeySign: device1.publicKeySignSpkiB64,
          publicKeyWrap: device1.publicKeyWrapSpkiB64,
        },
      }),
      app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
        headers: { authorization: ownerCookie },
        payload: {
          publicKeySign: device1.publicKeySignSpkiB64,
          publicKeyWrap: device1.publicKeyWrapSpkiB64,
        },
      }),
    ]);
    expect(rcA.statusCode).toBe(200);
    expect(rcB.statusCode).toBe(200);
    const rcABody = rcA.json() as { challenge: string; expiresAt: string };
    const rcBBody = rcB.json() as { challenge: string; expiresAt: string };
    const [raSigA, raSigB] = await Promise.all([
      signActivationChallenge(
        {
          challenge: rcABody.challenge,
          licenseId: issuedLicenseId,
          publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
          expiresAt: rcABody.expiresAt,
        },
        device1.signKeyPair.privateKey,
      ),
      signActivationChallenge(
        {
          challenge: rcBBody.challenge,
          licenseId: issuedLicenseId,
          publicKeyWrapSpkiB64: device1.publicKeyWrapSpkiB64,
          expiresAt: rcBBody.expiresAt,
        },
        device1.signKeyPair.privateKey,
      ),
    ]);
    const [raResA, raResB] = await Promise.all([
      app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
        headers: { authorization: ownerCookie },
        payload: {
          publicKeySign: device1.publicKeySignSpkiB64,
          publicKeyWrap: device1.publicKeyWrapSpkiB64,
          challenge: rcABody.challenge,
          challengeSignature: raSigA,
        },
      }),
      app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${issuedLicenseId}/activate`,
        headers: { authorization: ownerCookie },
        payload: {
          publicKeySign: device1.publicKeySignSpkiB64,
          publicKeyWrap: device1.publicKeyWrapSpkiB64,
          challenge: rcBBody.challenge,
          challengeSignature: raSigB,
        },
      }),
    ]);
    expect(raResA.statusCode).toBe(200);
    expect(raResB.statusCode).toBe(200);
    expect((raResA.json() as { deviceId: string }).deviceId).toBe(grant1.deviceId);
    expect((raResB.json() as { deviceId: string }).deviceId).toBe(grant1.deviceId);

    // 4. Verify transferCount === 0, licenseGeneration === 1, and recovered audit metadata
    const statusRes = await app.inject({
      method: "GET",
      url: `/v1/organizations/${orgId}/protected-packs/licenses/${issuedLicenseId}`,
      headers: { authorization: ownerCookie },
    });
    expect(statusRes.statusCode).toBe(200);
    const statusBody = statusRes.json() as {
      license: { transferCount: number; licenseGeneration: number };
      activeDevice: { id: string } | null;
    };
    expect(statusBody.license.transferCount).toBe(0);
    expect(statusBody.license.licenseGeneration).toBe(1);
    expect(statusBody.activeDevice?.id).toBe(grant1.deviceId);

    const eventsRes = await app.inject({
      method: "GET",
      url: `/v1/organizations/${orgId}/protected-packs/licenses/${issuedLicenseId}/events`,
      headers: { authorization: adminCookie },
    });
    const events = (
      eventsRes.json() as {
        events: Array<{ eventType: string; metadata?: Record<string, unknown> }>;
      }
    ).events;
    expect(
      events.some(
        (e) => e.eventType === "activated" && e.metadata?.recovered === true,
      ),
    ).toBe(true);

    // 5. Different device keys are STILL rejected with 409
    const device2Ch = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
      headers: { authorization: ownerCookie },
      payload: {
        publicKeySign: device2.publicKeySignSpkiB64,
        publicKeyWrap: device2.publicKeyWrapSpkiB64,
      },
    });
    expect(device2Ch.statusCode).toBe(409);

    // 6. Another user presenting Device 1's keys is STILL rejected with 403
    const wrongUserCh = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${issuedLicenseId}/challenge`,
      headers: { authorization: otherOrgCookie },
      payload: {
        publicKeySign: device1.publicKeySignSpkiB64,
        publicKeyWrap: device1.publicKeyWrapSpkiB64,
      },
    });
    expect(wrongUserCh.statusCode).toBe(403);
  });

  it("enforces Cache-Control/Pragma on success and error responses, validates UUID params with 400, and handles CORS preflight for X-Idempotency-Key", async () => {
    const app = await buildTestApp();

    // Success response headers
    const okRes = await app.inject({
      method: "GET",
      url: "/v1/protected-packs/my-licenses",
      headers: { authorization: ownerCookie },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.headers["cache-control"]).toBe(
      "private, no-cache, no-store, must-revalidate",
    );
    expect(okRes.headers["pragma"]).toBe("no-cache");

    // Error response (invalid UUID -> 400, NOT 500) + cache headers
    const badLicenseRes = await app.inject({
      method: "POST",
      url: "/v1/protected-packs/licenses/not-a-valid-uuid/challenge",
      headers: { authorization: ownerCookie },
      payload: { publicKeySign: "k1", publicKeyWrap: "k2" },
    });
    expect(badLicenseRes.statusCode).toBe(400);
    expect(badLicenseRes.headers["cache-control"]).toBe(
      "private, no-cache, no-store, must-revalidate",
    );
    expect(badLicenseRes.headers["pragma"]).toBe("no-cache");

    const badOrgRes = await app.inject({
      method: "GET",
      url: `/v1/organizations/bad-org-id/protected-packs/licenses/${issuedLicenseId}`,
      headers: { authorization: adminCookie },
    });
    expect(badOrgRes.statusCode).toBe(400);
    expect(badOrgRes.headers["cache-control"]).toBe(
      "private, no-cache, no-store, must-revalidate",
    );

    const badOrgLicenseRes = await app.inject({
      method: "GET",
      url: `/v1/organizations/${orgId}/protected-packs/licenses/bad-license-id`,
      headers: { authorization: adminCookie },
    });
    expect(badOrgLicenseRes.statusCode).toBe(400);

    // Unauthorized error still carries no-store headers
    const unauthRes = await app.inject({
      method: "GET",
      url: "/v1/protected-packs/my-licenses",
    });
    expect(unauthRes.statusCode).toBe(401);
    expect(unauthRes.headers["cache-control"]).toBe(
      "private, no-cache, no-store, must-revalidate",
    );
    expect(unauthRes.headers["pragma"]).toBe("no-cache");

    // CORS preflight allows X-Idempotency-Key
    const preflightRes = await app.inject({
      method: "OPTIONS",
      url: "/v1/protected-packs/my-licenses",
      headers: {
        origin: "https://avana.example",
        "access-control-request-method": "POST",
        "access-control-request-headers": "x-idempotency-key, content-type",
      },
    });
    expect([200, 204]).toContain(preflightRes.statusCode);
    const allowedHeaders = String(
      preflightRes.headers["access-control-allow-headers"] ?? "",
    ).toLowerCase();
    expect(allowedHeaders).toContain("x-idempotency-key");
  });

  it("validates query.documentId UUID on organization license list and persists real packSchemaVersion for v1 and v2", async () => {
    const app = await buildTestApp();

    // 1. Invalid documentId query param returns 400 (not 500) with no-store headers
    const badDocQueryRes = await app.inject({
      method: "GET",
      url: `/v1/organizations/${orgId}/protected-packs/licenses?documentId=not-a-uuid`,
      headers: { authorization: adminCookie },
    });
    expect(badDocQueryRes.statusCode).toBe(400);
    expect(badDocQueryRes.headers["cache-control"]).toBe(
      "private, no-cache, no-store, must-revalidate",
    );
    expect(badDocQueryRes.headers["pragma"]).toBe("no-cache");

    // 2. Issue a Format V2 assigned license -> packSchemaVersion must be 2
    const v2DocId = asDocumentId(randomUUID());
    const v2Issued = await licenseService.issueLicenseAndEncryptPack({
      actor: buildActor({
        userId: adminUserId,
        role: "organization_admin",
        memberships: [{ organizationId: orgId, role: "organization_admin" }],
      }),
      organizationId: orgId,
      documentId: v2DocId,
      ownerUserId: ownerUserId,
      claimMode: "assigned",
      formatVersion: 2,
      packId: `pack-v2-schema-${randomUUID()}`,
      plaintext: packPlaintext,
    });
    expect(v2Issued.license.packSchemaVersion).toBe(2);

    // 3. Issue a Format V1 first_claim license -> packSchemaVersion must remain 1
    const v1Issued = await licenseService.issueLicenseAndEncryptPack({
      actor: buildActor({
        userId: adminUserId,
        role: "organization_admin",
        memberships: [{ organizationId: orgId, role: "organization_admin" }],
      }),
      organizationId: orgId,
      documentId: asDocumentId(randomUUID()),
      claimMode: "first_claim",
      formatVersion: 1,
      password: packPassword,
      packId: `pack-v1-schema-${randomUUID()}`,
      plaintext: packPlaintext,
    });
    expect(v1Issued.license.packSchemaVersion).toBe(1);

    // 4. Valid documentId query param returns 200 and filters accurately
    const validDocQueryRes = await app.inject({
      method: "GET",
      url: `/v1/organizations/${orgId}/protected-packs/licenses?documentId=${v2DocId}`,
      headers: { authorization: adminCookie },
    });
    expect(validDocQueryRes.statusCode).toBe(200);
    const listBody = validDocQueryRes.json() as {
      licenses: Array<{ id: string; packSchemaVersion: number }>;
    };
    expect(listBody.licenses).toHaveLength(1);
    expect(listBody.licenses[0]?.id).toBe(v2Issued.license.id);
    expect(listBody.licenses[0]?.packSchemaVersion).toBe(2);
  });
});
