import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  asDocumentId,
  asOrganizationId,
  asProductId,
  asUserSubscriptionId,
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
import { InMemoryCommerceStore } from "../modules/commerce/commerce-store.js";
import { InMemoryWalletStore } from "../modules/wallet/wallet-store.js";
import { WalletService } from "../modules/wallet/wallet-service.js";
import { InMemoryProtectedPackChallengeStore } from "../modules/generation/protected-pack-challenge-store.js";
import { InMemoryProtectedPackLicenseStore } from "../modules/generation/in-memory-protected-pack-license-store.js";
import { ProtectedPackLicenseService } from "../modules/generation/protected-pack-license-service.js";
import { protectedPackRoutes } from "../modules/generation/protected-pack-routes.js";
import {
  generateDeviceKeyPairs,
  signActivationChallenge,
} from "../modules/generation/protected-pack-client.js";
import type { AuditService } from "../observability/audit-service.js";

const TEST_MASTER_KEY = randomBytes(32).toString("hex");
const { privateKey: SIGN_PRIV_V1 } = generateKeyPairSync("ec", {
  namedCurve: "prime256v1",
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

describe("Phase 2.5 — Security, Authorization, Audit Logging & Device Binding Validation", () => {
  let orgId: OrganizationId;
  let userAId: UserId;
  let userBId: UserId;
  let userCId: UserId;
  let adminUserId: UserId;
  let authB: string;
  let authC: string;
  let authAdmin: string;

  let sessionStore: InMemorySessionStore;
  let userStore: InMemoryUserStore;
  let orgStore: InMemoryOrganizationStore;
  let commerceStore: InMemoryCommerceStore;
  let walletStore: InMemoryWalletStore;
  let auditEmitMock: ReturnType<typeof vi.fn>;
  let walletService: WalletService;
  let licenseStore: InMemoryProtectedPackLicenseStore;
  let challengeStore: InMemoryProtectedPackChallengeStore;
  let licenseService: ProtectedPackLicenseService;
  let sourceLicenseId: string;
  const packId = "pack-phase25-sec";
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

  beforeEach(async () => {
    orgId = asOrganizationId(randomUUID());
    sessionStore = new InMemorySessionStore();
    userStore = new InMemoryUserStore();
    orgStore = new InMemoryOrganizationStore();
    commerceStore = new InMemoryCommerceStore();
    walletStore = new InMemoryWalletStore();
    auditEmitMock = vi.fn().mockResolvedValue(undefined);
    walletService = new WalletService(walletStore, {
      emit: auditEmitMock,
    } as unknown as AuditService);
    licenseStore = new InMemoryProtectedPackLicenseStore();
    challengeStore = new InMemoryProtectedPackChallengeStore();

    const userA = await userStore.createUserWithPassword({
      email: "p25-a@example.com",
      name: "User A",
      passwordHash: "hash",
    });
    const userB = await userStore.createUserWithPassword({
      email: "p25-b@example.com",
      name: "User B",
      passwordHash: "hash",
    });
    const userC = await userStore.createUserWithPassword({
      email: "p25-c@example.com",
      name: "User C",
      passwordHash: "hash",
    });
    const admin = await userStore.createUserWithPassword({
      email: "p25-admin@example.com",
      name: "Admin",
      passwordHash: "hash",
    });
    userAId = userA.id;
    userBId = userB.id;
    userCId = userC.id;
    adminUserId = admin.id;

    const now = new Date().toISOString();
    await orgStore.createWithAdminMembership({
      organization: {
        id: orgId,
        name: "Org P25",
        slug: `org-p25-${orgId.slice(0, 8)}`,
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

    const config = loadApiConfig({
      NODE_ENV: "test",
      PORT: "0",
      DATABASE_URL: "postgres://unused:unused@localhost:5432/unused",
      SESSION_SECRET: "test-session-secret-that-is-at-least-32-chars",
      CORS_ORIGIN: "http://localhost:5173",
    });
    const sessionService = new SessionService(sessionStore, config.session);
    authB = `Bearer ${(await sessionService.createSession(userBId)).sessionToken}`;
    authC = `Bearer ${(await sessionService.createSession(userCId)).sessionToken}`;
    authAdmin = `Bearer ${(await sessionService.createSession(adminUserId)).sessionToken}`;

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
      plaintext: JSON.stringify({ title: "P25 Pack" }),
    });
    sourceLicenseId = issued.license.id;
  });

  it("rejects tampered accessType=permanent on claim body and mid-flow sales disabled", async () => {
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

      const subExp = new Date(Date.now() + 20 * 86400_000).toISOString();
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

      // Attempt to forge accessType: "permanent" in claim body
      const claimRes = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/claim`,
        headers: { authorization: authB },
        payload: { accessType: "permanent", expiresAt: null },
      });
      expect(claimRes.statusCode).toBe(200);
      expect(claimRes.json().license.accessType).toBe("subscription");
      expect(claimRes.json().license.expiresAt).toBe(subExp);

      // Admin pauses/disables sales mid-flow before purchase
      await app.inject({
        method: "PUT",
        url: `/v1/organizations/${orgId}/protected-packs/${packId}/policy`,
        headers: { authorization: authAdmin },
        payload: {
          allowSubscription: true,
          allowPermanentPurchase: true,
          permanentPrice: 50000,
          salesStatus: "disabled",
        },
      });

      await walletService.credit({
        userId: userBId,
        amount: 100000,
        source: "wallet_topup",
        referenceType: "order",
        referenceId: "topup-p25",
        idempotencyKey: "topup-p25",
      });

      const disabledBuy = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${claimRes.json().license.id}/purchase`,
        headers: { authorization: authB },
        payload: { idempotencyKey: "buy-after-disable" },
      });
      expect(disabledBuy.statusCode).toBe(403);
      expect((await walletStore.findWalletByUserId(userBId))?.balance).toBe(100000);
    } finally {
      await app.close();
    }
  });

  it("blocks cross-user license inspection/purchase and blocks Device C when Device B is bound", async () => {
    const app = await buildTestApp();
    try {
      await app.inject({
        method: "PUT",
        url: `/v1/organizations/${orgId}/protected-packs/${packId}/policy`,
        headers: { authorization: authAdmin },
        payload: {
          allowSubscription: false,
          allowPermanentPurchase: true,
          permanentPrice: 40000,
          salesStatus: "active",
        },
      });

      await walletService.credit({
        userId: userBId,
        amount: 100000,
        source: "wallet_topup",
        referenceType: "order",
        referenceId: "topup-b-dev",
        idempotencyKey: "topup-b-dev",
      });

      const buyB = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/source/${sourceLicenseId}/purchase`,
        headers: { authorization: authB },
        payload: { idempotencyKey: "buy-b-dev" },
      });
      expect(buyB.statusCode).toBe(200);
      const licBId = buyB.json().license.id as string;

      // User C cannot purchase or refresh User B's license
      const stealPurchase = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${licBId}/purchase`,
        headers: { authorization: authC },
        payload: { idempotencyKey: "steal-c" },
      });
      expect(stealPurchase.statusCode).toBe(403);

      const stealRefresh = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${licBId}/refresh`,
        headers: { authorization: authC },
      });
      expect(stealRefresh.statusCode).toBe(403);

      // Activate Device B
      const devB = await generateDeviceKeyPairs();
      const chalB = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${licBId}/challenge`,
        headers: { authorization: authB },
        payload: {
          publicKeySign: devB.publicKeySignSpkiB64,
          publicKeyWrap: devB.publicKeyWrapSpkiB64,
        },
      });
      const sigB = await signActivationChallenge(
        {
          challenge: chalB.json().challenge,
          licenseId: licBId,
          publicKeyWrapSpkiB64: devB.publicKeyWrapSpkiB64,
        },
        devB.signKeyPair.privateKey,
      );
      const actB = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${licBId}/activate`,
        headers: { authorization: authB },
        payload: {
          publicKeySign: devB.publicKeySignSpkiB64,
          publicKeyWrap: devB.publicKeyWrapSpkiB64,
          challenge: chalB.json().challenge,
          challengeSignature: sigB,
          deviceLabel: "Device B",
        },
      });
      expect(actB.statusCode).toBe(200);

      // Attempt Device C activation on same license B -> MUST be blocked (409)
      const devC = await generateDeviceKeyPairs();
      const chalC = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${licBId}/challenge`,
        headers: { authorization: authB },
        payload: {
          publicKeySign: devC.publicKeySignSpkiB64,
          publicKeyWrap: devC.publicKeyWrapSpkiB64,
        },
      });
      expect(chalC.statusCode).toBe(409);

      // Refresh with wrong device key -> forbidden (403)
      const wrongDevRefresh = await app.inject({
        method: "POST",
        url: `/v1/protected-packs/licenses/${licBId}/refresh`,
        headers: { authorization: authB },
        payload: { devicePublicKeySign: devC.publicKeySignSpkiB64 },
      });
      expect(wrongDevRefresh.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it("emits WALLET_AUDIT_WARN when post-commit audit logging fails without failing purchase", async () => {
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const wallet = await walletService.credit({
      userId: userCId,
      amount: 50000,
      source: "wallet_topup",
      referenceType: "order",
      referenceId: "topup-audit-warn",
      idempotencyKey: "topup-audit-warn",
    });

    auditEmitMock.mockRejectedValueOnce(new Error("audit_table_down"));

    await walletService.recordCommittedDebitAudit({
      userId: userCId,
      walletId: wallet.wallet.id,
      transaction: wallet.transaction,
      amount: 50000,
      source: "protected_pack_purchase",
      referenceType: "protected_pack",
      referenceId: sourceLicenseId,
    });

    expect(stderrSpy).toHaveBeenCalledWith(
      expect.stringContaining("[WALLET_AUDIT_WARN]"),
    );
    stderrSpy.mockRestore();
  });
});
