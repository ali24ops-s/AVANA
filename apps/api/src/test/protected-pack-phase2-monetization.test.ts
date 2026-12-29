/* eslint-disable no-secrets/no-secrets */
import { generateKeyPairSync, randomBytes, randomUUID, webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  asDocumentId,
  asOrganizationId,
  asProductId,
  asUserSubscriptionId,
  buildActor,
  verifySignedLicenseGrantOffline,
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
import { InMemoryCommerceStore } from "../modules/commerce/commerce-store.js";
import { InMemoryWalletStore } from "../modules/wallet/wallet-store.js";
import { WalletService } from "../modules/wallet/wallet-service.js";
import { InMemoryProtectedPackChallengeStore } from "../modules/generation/protected-pack-challenge-store.js";
import { InMemoryProtectedPackLicenseStore } from "../modules/generation/in-memory-protected-pack-license-store.js";
import { ProtectedPackLicenseService } from "../modules/generation/protected-pack-license-service.js";
import { protectedPackRoutes } from "../modules/generation/protected-pack-routes.js";
import {
  deriveGrantPublicKeySpkiPem,
  signLicenseGrant,
  verifyLicenseGrantServer,
} from "../modules/generation/protected-pack-crypto.js";
import {
  generateDeviceKeyPairs,
  signActivationChallenge,
} from "../modules/generation/protected-pack-client.js";

const TEST_MASTER_KEY = randomBytes(32).toString("hex");
const { privateKey: SIGN_PRIV_V1 } = generateKeyPairSync("ec", {
  namedCurve: "prime256v1",
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const SIGN_PUB_V1 = deriveGrantPublicKeySpkiPem(SIGN_PRIV_V1);

const { privateKey: SIGN_PRIV_V2 } = generateKeyPairSync("ec", {
  namedCurve: "prime256v1",
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const SIGN_PUB_V2 = deriveGrantPublicKeySpkiPem(SIGN_PRIV_V2);

describe("AVANA Protected Pack — Phase 2 Subscription Activation & Permanent Purchase", () => {
  let orgId: OrganizationId;
  let userAId: UserId;
  let userBId: UserId;
  let adminUserId: UserId;
  let authB: string;
  let authAdmin: string;

  let sessionStore: InMemorySessionStore;
  let userStore: InMemoryUserStore;
  let orgStore: InMemoryOrganizationStore;
  let commerceStore: InMemoryCommerceStore;
  let walletStore: InMemoryWalletStore;
  let walletService: WalletService;
  let licenseStore: InMemoryProtectedPackLicenseStore;
  let challengeStore: InMemoryProtectedPackChallengeStore;
  let licenseService: ProtectedPackLicenseService;

  let sourceLicenseId: string;
  const packId = "pack-phase2-001";
  const subProductId = asProductId(randomUUID());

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
      commerceStore,
      walletService,
      licenseStore,
      challengeStore,
      serverEncryptionKey: TEST_MASTER_KEY,
      grantSigningConfig: { privateKeyPem: SIGN_PRIV_V1, keyId: "v1" },
      recipientClaimEnabled: true,
    });
    return app;
  }

  async function activateDeviceViaApi(
    app: Awaited<ReturnType<typeof buildTestApp>>,
    licenseId: string,
    auth: string,
  ) {
    const keys = await generateDeviceKeyPairs();
    const chalRes = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${licenseId}/challenge`,
      headers: { authorization: auth },
      payload: {
        publicKeySign: keys.publicKeySignSpkiB64,
        publicKeyWrap: keys.publicKeyWrapSpkiB64,
      },
    });
    expect(chalRes.statusCode).toBe(200);
    const { challenge } = chalRes.json() as { challenge: string };
    const sig = await signActivationChallenge(
      {
        challenge,
        licenseId,
        publicKeyWrapSpkiB64: keys.publicKeyWrapSpkiB64,
      },
      keys.signKeyPair.privateKey,
    );
    const actRes = await app.inject({
      method: "POST",
      url: `/v1/protected-packs/licenses/${licenseId}/activate`,
      headers: { authorization: auth },
      payload: {
        publicKeySign: keys.publicKeySignSpkiB64,
        publicKeyWrap: keys.publicKeyWrapSpkiB64,
        challenge,
        challengeSignature: sig,
        deviceLabel: "Device B",
      },
    });
    expect(actRes.statusCode).toBe(200);
    return { keys, body: actRes.json() };
  }

  beforeEach(async () => {
    orgId = asOrganizationId(randomUUID());
    sessionStore = new InMemorySessionStore();
    userStore = new InMemoryUserStore();
    orgStore = new InMemoryOrganizationStore();
    commerceStore = new InMemoryCommerceStore();
    walletStore = new InMemoryWalletStore();
    walletService = new WalletService(walletStore);
    licenseStore = new InMemoryProtectedPackLicenseStore();
    challengeStore = new InMemoryProtectedPackChallengeStore();

    const userA = await userStore.createUserWithPassword({
      email: "p2-a@example.com",
      name: "User A",
      passwordHash: "hash",
    });
    userAId = userA.id;
    const userB = await userStore.createUserWithPassword({
      email: "p2-b@example.com",
      name: "User B",
      passwordHash: "hash",
    });
    userBId = userB.id;
    const admin = await userStore.createUserWithPassword({
      email: "p2-admin@example.com",
      name: "Admin",
      passwordHash: "hash",
    });
    adminUserId = admin.id;

    const now = new Date().toISOString();
    await orgStore.createWithAdminMembership({
      organization: {
        id: orgId,
        name: "Org P2",
        slug: `org-p2-${orgId.slice(0, 8)}`,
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
    const sB = await sessionService.createSession(userBId);
    const sAdmin = await sessionService.createSession(adminUserId);
    authB = `Bearer ${sB.sessionToken}`;
    authAdmin = `Bearer ${sAdmin.sessionToken}`;

    licenseService = new ProtectedPackLicenseService({
      licenseStore,
      challengeStore,
      orgStore,
      commerceStore,
      walletService,
      serverEncryptionKey: TEST_MASTER_KEY,
      grantSigningConfig: { privateKeyPem: SIGN_PRIV_V1, keyId: "v1" },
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
      packId,
      plaintext: JSON.stringify({ title: "P2 Pack", content: "Secure" }),
    });
    sourceLicenseId = issued.license.id;
  });

  it("enforces policy defaults (fail-closed) and admin-only policy management", async () => {
    const app = await buildTestApp();
    try {
      // Non-admin cannot update policy
      const forbiddenPut = await app.inject({
        method: "PUT",
        url: `/v1/organizations/${orgId}/protected-packs/${packId}/policy`,
        headers: { authorization: authB },
        payload: {
          allowSubscription: true,
          allowPermanentPurchase: true,
          permanentPrice: 50000,
          salesStatus: "active",
        },
      });
      expect(forbiddenPut.statusCode).toBe(403);

      // Without policy, claim is blocked even with active subscription
      const subExp = new Date(Date.now() + 30 * 86400_000).toISOString();
      await commerceStore.createSubscription({
        id: asUserSubscriptionId(randomUUID()),
        userId: userBId,
        productId: subProductId,
        orderId: null,
        status: "active",
        startedAt: new Date().toISOString(),
        expiresAt: subExp,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const blockedClaim = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
        headers: { authorization: authB },
      });
      expect(blockedClaim.statusCode).toBe(403);

      // Admin invalid price rejected
      const badPrice = await app.inject({
        method: "PUT",
        url: `/v1/organizations/${orgId}/protected-packs/${packId}/policy`,
        headers: { authorization: authAdmin },
        payload: {
          allowSubscription: false,
          allowPermanentPurchase: true,
          permanentPrice: -100,
          salesStatus: "active",
        },
      });
      expect(badPrice.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("rejects active_pending_payment_review & expired subscriptions; accepts active & extends on refresh", async () => {
    const app = await buildTestApp();
    try {
      await app.inject({
        method: "PUT",
        url: `/v1/organizations/${orgId}/protected-packs/${packId}/policy`,
        headers: { authorization: authAdmin },
        payload: {
          allowSubscription: true,
          allowPermanentPurchase: true,
          permanentPrice: 50000,
          salesStatus: "active",
        },
      });

      // 1. active_pending_payment_review MUST be rejected
      const nowIso = new Date().toISOString();
      await commerceStore.createSubscription({
        id: asUserSubscriptionId(randomUUID()),
        userId: userBId,
        productId: subProductId,
        orderId: null,
        status: "active_pending_payment_review",
        startedAt: nowIso,
        expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const pendingClaim = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
        headers: { authorization: authB },
      });
      expect(pendingClaim.statusCode).toBe(403);

      // 2. Expired subscription MUST be rejected
      await commerceStore.createSubscription({
        id: asUserSubscriptionId(randomUUID()),
        userId: userBId,
        productId: subProductId,
        orderId: null,
        status: "active",
        startedAt: new Date(Date.now() - 40 * 86400_000).toISOString(),
        expiresAt: new Date(Date.now() - 1000).toISOString(),
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      const expiredClaim = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
        headers: { authorization: authB },
      });
      expect(expiredClaim.statusCode).toBe(403);

      // 3. Real active subscription -> creates subscription license with exact expiresAt
      const subExpiry1 = new Date(Date.now() + 15 * 86400_000).toISOString();
      await commerceStore.createSubscription({
        id: asUserSubscriptionId(randomUUID()),
        userId: userBId,
        productId: subProductId,
        orderId: null,
        status: "active",
        startedAt: nowIso,
        expiresAt: subExpiry1,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const claimRes = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
        headers: { authorization: authB },
      });
      expect(claimRes.statusCode).toBe(200);
      const licB = claimRes.json().license;
      expect(licB.accessType).toBe("subscription");
      expect(licB.expiresAt).toBe(subExpiry1);

      // Activate device -> receives valid ECDSA P-256 signedGrant
      const activated = await activateDeviceViaApi(app, licB.id, authB);
      expect(activated.body.signedGrant).toBeDefined();
      expect(
        verifyLicenseGrantServer(activated.body.signedGrant, { v1: SIGN_PUB_V1 }),
      ).toBe(true);

      // 4. Renew subscription -> refresh extends expiresAt, bumps licenseGeneration, issues new grant
      const subExpiry2 = new Date(Date.now() + 60 * 86400_000).toISOString();
      await commerceStore.createSubscription({
        id: asUserSubscriptionId(randomUUID()),
        userId: userBId,
        productId: subProductId,
        orderId: null,
        status: "active",
        startedAt: nowIso,
        expiresAt: subExpiry2,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const refreshRes = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${licB.id}/refresh`,
        headers: { authorization: authB },
        payload: { devicePublicKeySign: activated.keys.publicKeySignSpkiB64 },
      });
      expect(refreshRes.statusCode).toBe(200);
      const refreshBody = refreshRes.json();
      expect(refreshBody.subscriptionExtended).toBe(true);
      expect(refreshBody.license.expiresAt).toBe(subExpiry2);
      expect(refreshBody.license.licenseGeneration).toBe(licB.licenseGeneration + 1);
      expect(refreshBody.signedGrant.payload.expiresAt).toBe(subExpiry2);
      // 30-day offline check-in cap enforced even when sub expires in 60 days
      const offlineUntilMs = Date.parse(
        refreshBody.signedGrant.payload.offlineValidUntil,
      );
      expect(offlineUntilMs).toBeLessThanOrEqual(Date.now() + 31 * 86400_000);
    } finally {
      await app.close();
    }
  });

  it("handles wallet permanent purchase, insufficient funds, tampered price, idempotency, upgrade from subscription, and revoked block", async () => {
    const app = await buildTestApp();
    try {
      await app.inject({
        method: "PUT",
        url: `/v1/organizations/${orgId}/protected-packs/${packId}/policy`,
        headers: { authorization: authAdmin },
        payload: {
          allowSubscription: true,
          allowPermanentPurchase: true,
          permanentPrice: 50000,
          salesStatus: "active",
        },
      });

      // Give User B an active subscription & issue subscription license first
      const nowIso = new Date().toISOString();
      await commerceStore.createSubscription({
        id: asUserSubscriptionId(randomUUID()),
        userId: userBId,
        productId: subProductId,
        orderId: null,
        status: "active",
        startedAt: nowIso,
        expiresAt: new Date(Date.now() + 10 * 86400_000).toISOString(),
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const subClaim = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
        headers: { authorization: authB },
      });
      const licBId = subClaim.json().license.id as string;
      const initialGen = subClaim.json().license.licenseGeneration as number;
      const activated = await activateDeviceViaApi(app, licBId, authB);

      // 1. Insufficient funds -> rejected without converting license
      const poorBuy = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${licBId}/purchase`,
        headers: { authorization: authB },
        payload: { idempotencyKey: "buy-key-1" },
      });
      expect(poorBuy.statusCode).toBeGreaterThanOrEqual(400);

      // Credit wallet with 70,000 Toman
      await walletService.credit({
        userId: userBId,
        amount: 70000,
        source: "wallet_topup",
        referenceType: "order",
        referenceId: "topup-1",
        idempotencyKey: "topup-1",
      });

      // 2. Tampered client price ignored -> server charges authoritative 50,000
      const buy1 = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${licBId}/purchase`,
        headers: { authorization: authB },
        payload: { price: 1, permanentPrice: 1, idempotencyKey: "buy-key-2" },
      });
      expect(buy1.statusCode).toBe(200);
      const buy1Body = buy1.json();
      expect(buy1Body.chargedAmount).toBe(50000);
      expect(buy1Body.alreadyPermanent).toBe(false);
      // Preserves license ID & upgrades in place!
      expect(buy1Body.license.id).toBe(licBId);
      expect(buy1Body.license.accessType).toBe("permanent");
      expect(buy1Body.license.expiresAt).toBeNull();
      expect(buy1Body.license.paidAmount).toBe(50000);
      expect(buy1Body.license.licenseGeneration).toBe(initialGen + 1);
      expect(buy1Body.signedGrant.payload.accessType).toBe("permanent");
      // Device binding preserved!
      const devAfter = await licenseStore.findActiveDeviceByLicenseId(licBId);
      expect(devAfter?.publicKeySign).toBe(activated.keys.publicKeySignSpkiB64);

      const walletAfter1 = await walletStore.findWalletByUserId(userBId);
      expect(walletAfter1?.balance).toBe(20000);

      // 3. Double purchase / retry -> zero additional charge
      const buy2 = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${licBId}/purchase`,
        headers: { authorization: authB },
        payload: { idempotencyKey: "buy-key-different" },
      });
      expect(buy2.statusCode).toBe(200);
      expect(buy2.json().alreadyPermanent).toBe(true);
      expect(buy2.json().chargedAmount).toBe(0);
      const walletAfter2 = await walletStore.findWalletByUserId(userBId);
      expect(walletAfter2?.balance).toBe(20000);

      // 4. Revoked license cannot be revived via purchase
      await app.inject({
        method: "POST",
        url: `/v1/organizations/${orgId}/protected-packs/licenses/${licBId}/revoke`,
        headers: { authorization: authAdmin },
        payload: { reason: "abuse" },
      });
      const revokedBuy = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${licBId}/purchase`,
        headers: { authorization: authB },
        payload: { idempotencyKey: "buy-revoked" },
      });
      expect(revokedBuy.statusCode).toBe(403);
      const walletAfter3 = await walletStore.findWalletByUserId(userBId);
      expect(walletAfter3?.balance).toBe(20000);
    } finally {
      await app.close();
    }
  });

  it("auto-refunds wallet debit when license creation fails after debit", async () => {
    await licenseStore.upsertPolicy({
      packId,
      allowSubscription: false,
      allowPermanentPurchase: true,
      permanentPrice: 40000,
      salesStatus: "active",
      actorUserId: adminUserId,
    });
    await walletService.credit({
      userId: userBId,
      amount: 50000,
      source: "wallet_topup",
      referenceType: "order",
      referenceId: "topup-refund-test",
      idempotencyKey: "topup-refund-test",
    });

    const spy = vi
      .spyOn(licenseStore, "createRecipientLicenseAtomic")
      .mockRejectedValueOnce(new Error("simulated_db_failure"));

    await expect(
      licenseService.purchasePermanentLicense({
        actor: buildActor({ userId: userBId }),
        sourceLicenseId,
        idempotencyKey: "buy-fail-1",
      }),
    ).rejects.toThrow("simulated_db_failure");

    spy.mockRestore();

    const wallet = await walletStore.findWalletByUserId(userBId);
    expect(wallet?.balance).toBe(50000);
  });

  it("verifies signed grant offline via WebCrypto: tampering, expiry, wrong device, clock rollback, and key rotation", async () => {
    const now = new Date();
    const grantV1 = signLicenseGrant({
      licenseId: "lic-1",
      packId,
      userId: userBId,
      devicePublicKeySign: "device-key-A",
      accessType: "subscription",
      expiresAt: new Date(now.getTime() + 10 * 86400_000).toISOString(),
      licenseGeneration: 2,
      now,
      signingConfig: { privateKeyPem: SIGN_PRIV_V1, keyId: "v1" },
    });

    const grantV2 = signLicenseGrant({
      licenseId: "lic-1",
      packId,
      userId: userBId,
      devicePublicKeySign: "device-key-A",
      accessType: "permanent",
      expiresAt: null,
      licenseGeneration: 3,
      now,
      signingConfig: { privateKeyPem: SIGN_PRIV_V2, keyId: "v2" },
    });

    const keyRing = { v1: SIGN_PUB_V1, v2: SIGN_PUB_V2 };
    const subtle = webcrypto.subtle as unknown as Parameters<
      typeof verifySignedLicenseGrantOffline
    >[0]["subtle"];

    // Valid V1 & V2 (key rotation)
    expect(
      (
        await verifySignedLicenseGrantOffline({
          grant: grantV1,
          publicKeyRing: keyRing,
          expectedLicenseId: "lic-1",
          expectedPackId: packId,
          expectedUserId: userBId,
          expectedDevicePublicKeySign: "device-key-A",
          nowMs: now.getTime() + 1000,
          subtle,
        })
      ).valid,
    ).toBe(true);

    expect(
      (
        await verifySignedLicenseGrantOffline({
          grant: grantV2,
          publicKeyRing: keyRing,
          expectedLicenseId: "lic-1",
          expectedPackId: packId,
          expectedUserId: userBId,
          expectedDevicePublicKeySign: "device-key-A",
          nowMs: now.getTime() + 1000,
          subtle,
        })
      ).valid,
    ).toBe(true);

    // Tampered payload rejected
    const tampered = {
      ...grantV1,
      payload: { ...grantV1.payload, accessType: "permanent" as const, expiresAt: null },
    };
    expect(
      (
        await verifySignedLicenseGrantOffline({
          grant: tampered,
          publicKeyRing: keyRing,
          expectedLicenseId: "lic-1",
          expectedPackId: packId,
          expectedUserId: userBId,
          expectedDevicePublicKeySign: "device-key-A",
          nowMs: now.getTime() + 1000,
          subtle,
        })
      ).reason,
    ).toBe("invalid_signature");

    // Wrong device rejected
    expect(
      (
        await verifySignedLicenseGrantOffline({
          grant: grantV1,
          publicKeyRing: keyRing,
          expectedLicenseId: "lic-1",
          expectedPackId: packId,
          expectedUserId: userBId,
          expectedDevicePublicKeySign: "device-key-OTHER",
          nowMs: now.getTime() + 1000,
          subtle,
        })
      ).reason,
    ).toBe("device_mismatch");

    // Stale generation rejected
    expect(
      (
        await verifySignedLicenseGrantOffline({
          grant: grantV1,
          publicKeyRing: keyRing,
          expectedLicenseId: "lic-1",
          expectedPackId: packId,
          expectedUserId: userBId,
          expectedDevicePublicKeySign: "device-key-A",
          minLicenseGeneration: 3,
          nowMs: now.getTime() + 1000,
          subtle,
        })
      ).reason,
    ).toBe("license_mismatch");

    // Subscription expired rejected
    expect(
      (
        await verifySignedLicenseGrantOffline({
          grant: grantV1,
          publicKeyRing: keyRing,
          expectedLicenseId: "lic-1",
          expectedPackId: packId,
          expectedUserId: userBId,
          expectedDevicePublicKeySign: "device-key-A",
          nowMs: now.getTime() + 11 * 86400_000,
          subtle,
        })
      ).reason,
    ).toBe("subscription_expired");

    // Permanent license stays valid offline indefinitely (even after 1 year without check-in)
    expect(grantV2.payload.offlineValidUntil).toBeNull();
    expect(
      (
        await verifySignedLicenseGrantOffline({
          grant: grantV2,
          publicKeyRing: keyRing,
          expectedLicenseId: "lic-1",
          expectedPackId: packId,
          expectedUserId: userBId,
          expectedDevicePublicKeySign: "device-key-A",
          nowMs: now.getTime() + 365 * 86400_000,
          subtle,
        })
      ).valid,
    ).toBe(true);

    // Clock rollback detected
    expect(
      (
        await verifySignedLicenseGrantOffline({
          grant: grantV2,
          publicKeyRing: keyRing,
          expectedLicenseId: "lic-1",
          expectedPackId: packId,
          expectedUserId: userBId,
          expectedDevicePublicKeySign: "device-key-A",
          lastObservedTimestampMs: now.getTime() + 10 * 86400_000,
          nowMs: now.getTime() + 1 * 86400_000,
          subtle,
        })
      ).reason,
    ).toBe("clock_rollback");

    // Grant from another pack rejected
    expect(
      (
        await verifySignedLicenseGrantOffline({
          grant: grantV2,
          publicKeyRing: keyRing,
          expectedLicenseId: "lic-1",
          expectedPackId: "pack-OTHER",
          expectedUserId: userBId,
          expectedDevicePublicKeySign: "device-key-A",
          nowMs: now.getTime() + 1000,
          subtle,
        })
      ).reason,
    ).toBe("pack_mismatch");
  });

  it("refunds loser debit on concurrent upgrade with DIFFERENT idempotency keys and handles concurrent refresh+upgrade safely", async () => {
    const app = await buildTestApp();
    try {
      await app.inject({
        method: "PUT",
        url: `/v1/organizations/${orgId}/protected-packs/${packId}/policy`,
        headers: { authorization: authAdmin },
        payload: {
          allowSubscription: true,
          allowPermanentPurchase: true,
          permanentPrice: 40000,
          salesStatus: "active",
        },
      });
      const nowIso = new Date().toISOString();
      await commerceStore.createSubscription({
        id: asUserSubscriptionId(randomUUID()),
        userId: userBId,
        productId: subProductId,
        orderId: null,
        status: "active",
        startedAt: nowIso,
        expiresAt: new Date(Date.now() + 10 * 86400_000).toISOString(),
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const subClaim = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
        headers: { authorization: authB },
      });
      const licBId = subClaim.json().license.id as string;
      const activated = await activateDeviceViaApi(app, licBId, authB);

      // Enough balance for TWO debits so both can pass the balance check concurrently
      await walletService.credit({
        userId: userBId,
        amount: 100000,
        source: "wallet_topup",
        referenceType: "order",
        referenceId: "topup-concurrent-upgrade",
        idempotencyKey: "topup-concurrent-upgrade",
      });

      const [res1, res2, refreshRes] = await Promise.all([
        app.inject({
          method: "POST",
          url: `/v1/protected-packs/licenses/${licBId}/purchase`,
          headers: { authorization: authB },
          payload: { idempotencyKey: "concurrent-key-A" },
        }),
        app.inject({
          method: "POST",
          url: `/v1/protected-packs/licenses/${licBId}/purchase`,
          headers: { authorization: authB },
          payload: { idempotencyKey: "concurrent-key-B" },
        }),
        app.inject({
          method: "POST",
          url: `/v1/protected-packs/licenses/${licBId}/refresh`,
          headers: { authorization: authB },
          payload: { devicePublicKeySign: activated.keys.publicKeySignSpkiB64 },
        }),
      ]);

      expect(res1.statusCode).toBe(200);
      expect(res2.statusCode).toBe(200);
      expect(refreshRes.statusCode).toBe(200);

      // Net wallet balance MUST be 100,000 - 40,000 = 60,000 (EXACTLY 1x charge!)
      const walletFinal = await walletStore.findWalletByUserId(userBId);
      expect(walletFinal?.balance).toBe(60000);

      // Final license MUST be permanent with expiresAt = null
      const finalLic = await licenseStore.findLicenseById(licBId);
      expect(finalLic?.accessType).toBe("permanent");
      expect(finalLic?.expiresAt).toBeNull();
    } finally {
      await app.close();
    }
  });

  it("logs compensating refund failure loudly to stderr and blocks refresh on expired subscription without renewal", async () => {
    await licenseStore.upsertPolicy({
      packId,
      allowSubscription: true,
      allowPermanentPurchase: true,
      permanentPrice: 30000,
      salesStatus: "active",
      actorUserId: adminUserId,
    });
    await walletService.credit({
      userId: userBId,
      amount: 50000,
      source: "wallet_topup",
      referenceType: "order",
      referenceId: "topup-refund-err",
      idempotencyKey: "topup-refund-err",
    });

    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const createSpy = vi
      .spyOn(licenseStore, "createRecipientLicenseAtomic")
      .mockRejectedValueOnce(new Error("insert_event_failed"));
    const refundSpy = vi
      .spyOn(walletService, "refund")
      .mockRejectedValueOnce(new Error("refund_db_down"));

    await expect(
      licenseService.purchasePermanentLicense({
        actor: buildActor({ userId: userBId }),
        sourceLicenseId,
        idempotencyKey: "buy-refund-fail",
      }),
    ).rejects.toThrow("insert_event_failed");

    expect(stderrSpy).toHaveBeenCalledWith(
      expect.stringContaining("CRITICAL: Failed compensating refund"),
    );

    createSpy.mockRestore();
    refundSpy.mockRestore();
    stderrSpy.mockRestore();

    // Expired subscription license cannot be refreshed without active subscription
    const expiredSubLic = await licenseStore.createRecipientLicenseAtomic({
      organizationId: orgId,
      documentId: asDocumentId(randomUUID()),
      courseId: null,
      sourceLicenseId,
      ownerUserId: userBId,
      packId,
      accessType: "subscription",
      expiresAt: new Date(Date.now() - 10_000).toISOString(),
      encryptedServerShare: "enc",
      shareIv: "iv",
      shareAuthTag: "tag",
      actorUserId: userBId,
    });
    const keys = await generateDeviceKeyPairs();
    await licenseStore.registerDeviceAtomic({
      licenseId: expiredSubLic.license.id,
      organizationId: orgId,
      publicKeySign: keys.publicKeySignSpkiB64,
      publicKeyWrap: keys.publicKeyWrapSpkiB64,
      deviceLabel: "Expired Dev",
      actorUserId: userBId,
    });

    await expect(
      licenseService.refreshLicenseGrant({
        actor: buildActor({ userId: userBId }),
        licenseId: expiredSubLic.license.id,
        devicePublicKeySign: keys.publicKeySignSpkiB64,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});
