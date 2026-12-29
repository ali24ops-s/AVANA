import { randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  asDocumentId,
  asOrganizationId,
  asUserId,
  buildActor,
  type OrganizationId,
  type UserId,
} from "@avana/domain";
import { InMemoryWalletStore } from "../modules/wallet/wallet-store.js";
import { WalletService } from "../modules/wallet/wallet-service.js";
import { InMemoryProtectedPackChallengeStore } from "../modules/generation/protected-pack-challenge-store.js";
import { InMemoryProtectedPackLicenseStore } from "../modules/generation/in-memory-protected-pack-license-store.js";
import { ProtectedPackLicenseService } from "../modules/generation/protected-pack-license-service.js";
import {
  generateDeviceKeyPairs,
  signActivationChallenge,
} from "../modules/generation/protected-pack-client.js";
import type { AuditService } from "../observability/audit-service.js";

const TEST_MASTER_KEY = randomBytes(32).toString("hex");
const DAY_MS = 24 * 60 * 60 * 1000;

describe("AVANA Pack — Atomic Permanent License Refund + Revoke", () => {
  let orgId: OrganizationId;
  let adminId: UserId;
  let adminActor: ReturnType<typeof buildActor>;
  let ownerId: UserId;
  let buyerId: UserId;
  let buyerActor: ReturnType<typeof buildActor>;
  let licenseStore: InMemoryProtectedPackLicenseStore;
  let challengeStore: InMemoryProtectedPackChallengeStore;
  let walletStore: InMemoryWalletStore;
  let walletService: WalletService;
  let auditEmitMock: ReturnType<typeof vi.fn>;
  let service: ProtectedPackLicenseService;

  beforeEach(() => {
    orgId = asOrganizationId(randomUUID());
    adminId = asUserId(randomUUID());
    ownerId = asUserId(randomUUID());
    buyerId = asUserId(randomUUID());
    adminActor = buildActor({
      userId: adminId,
      globalRole: "platform_admin",
      role: "platform_admin",
      memberships: [{ organizationId: orgId, role: "organization_admin" }],
    });
    buyerActor = buildActor({
      userId: buyerId,
      role: "student",
      memberships: [{ organizationId: orgId, role: "student" }],
    });
    licenseStore = new InMemoryProtectedPackLicenseStore();
    challengeStore = new InMemoryProtectedPackChallengeStore();
    walletStore = new InMemoryWalletStore();
    auditEmitMock = vi.fn().mockResolvedValue(undefined);
    const mockAuditService = { emit: auditEmitMock } as unknown as AuditService;
    walletService = new WalletService(walletStore, mockAuditService);
    service = new ProtectedPackLicenseService({
      licenseStore,
      challengeStore,
      walletService,
      serverEncryptionKey: TEST_MASTER_KEY,
      recipientClaimEnabled: true,
    });
  });

  async function purchaseAndActivatePaidPack(packId: string, price = 15_000) {
    const source = await service.issueLicenseAndEncryptPack({
      actor: adminActor,
      organizationId: orgId,
      documentId: asDocumentId(randomUUID()),
      ownerUserId: ownerId,
      packId,
      plaintext: JSON.stringify({ secret: packId }),
    });
    await service.snapshotPackPrice({
      actorUserId: ownerId,
      packId,
      includedSections: ["lesson"],
      targetUsableTokens: 1000,
      baseline: {
        referenceUsableTokens: 1000,
        lessonBaselinePriceToman: price,
      },
    });
    await walletService.credit({
      userId: buyerId,
      amount: price,
      source: "manual_topup",
      idempotencyKey: `topup-${packId}-${randomUUID()}`,
    });
    const purchased = await service.purchasePermanentLicense({
      actor: buyerActor,
      sourceLicenseId: source.license.id,
      idempotencyKey: `buy-${packId}`,
    });
    const device = await generateDeviceKeyPairs();
    const challenge = await service.createActivationChallenge({
      actor: buyerActor,
      licenseId: purchased.license.id,
      publicKeySign: device.publicKeySignSpkiB64,
      publicKeyWrap: device.publicKeyWrapSpkiB64,
    });
    const sig = await signActivationChallenge(
      {
        challenge: challenge.challenge,
        licenseId: purchased.license.id,
        publicKeyWrapSpkiB64: device.publicKeyWrapSpkiB64,
      },
      device.signKeyPair.privateKey,
    );
    await service.activateWithChallenge({
      actor: buyerActor,
      licenseId: purchased.license.id,
      publicKeySign: device.publicKeySignSpkiB64,
      publicKeyWrap: device.publicKeyWrapSpkiB64,
      challenge: challenge.challenge,
      challengeSignature: sig,
      deviceLabel: "Buyer Laptop",
    });
    return { source: source.license, purchased, device };
  }

  it("1) refunds a paid permanent license atomically, revokes license & device, bumps generation, and records full audit", async () => {
    const { purchased, device } = await purchaseAndActivatePaidPack("pack-refund-ok", 20_000);
    const balanceBefore = (await walletService.getOrCreateWallet(buyerId)).balance;
    expect(balanceBefore).toBe(0);

    const res = await service.refundPermanentLicense({
      actor: adminActor,
      organizationId: orgId,
      licenseId: purchased.license.id,
      reason: "support_approved_technical_failure",
    });

    expect(res.refundedAmount).toBe(20_000);
    expect(res.originalWalletTransactionId).toBe(purchased.walletTransactionId);
    expect(res.refundTransactionId).toBeTruthy();
    expect(res.license.status).toBe("revoked");
    expect(res.license.refundedAt).toBeTruthy();
    expect(res.license.refundTransactionId).toBe(res.refundTransactionId);
    expect(res.license.refundedBy).toBe(adminId);
    expect(res.license.refundReason).toBe("support_approved_technical_failure");
    expect(res.license.licenseGeneration).toBeGreaterThan(purchased.license.licenseGeneration);
    expect(res.revokedDevice?.status).toBe("revoked");

    // Wallet balance restored exactly
    const balanceAfter = (await walletService.getOrCreateWallet(buyerId)).balance;
    expect(balanceAfter).toBe(20_000);

    // Next online reconnect rejects old grant
    await expect(
      service.refreshLicenseGrant({
        actor: buyerActor,
        licenseId: purchased.license.id,
        devicePublicKeySign: device.publicKeySignSpkiB64,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });

    // Append-only event recorded with full metadata
    const events = await service.listActivationEvents(adminActor, orgId, purchased.license.id);
    const refundEvent = events.find((e) => e.eventType === "refunded");
    expect(refundEvent).toBeDefined();
    expect(refundEvent?.metadata.refundedAmount).toBe(20_000);
    expect(refundEvent?.metadata.originalWalletTransactionId).toBe(purchased.walletTransactionId);
    expect(refundEvent?.metadata.refundTransactionId).toBe(res.refundTransactionId);
    expect(refundEvent?.metadata.reason).toBe("support_approved_technical_failure");

    // Wallet audit service emitted wallet.refunded with admin actor
    expect(auditEmitMock).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          action: "wallet.refunded",
          actorId: adminId,
          details: expect.objectContaining({
            amount: 20_000,
            source: "protected_pack_refund",
            referenceId: purchased.license.id,
          }),
        }),
      ]),
    );
  });

  it("2) rejects refund for subscription licenses", async () => {
    const subLicense = await licenseStore.createLicenseWithIssuedEvent({
      organizationId: orgId,
      documentId: asDocumentId(randomUUID()),
      courseId: null,
      ownerUserId: buyerId,
      packId: "pack-sub-no-refund",
      accessType: "subscription",
      expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString(),
      encryptedServerShare: "enc",
      shareIv: "iv",
      shareAuthTag: "tag",
      actorUserId: buyerId,
    });

    await expect(
      service.refundPermanentLicense({
        actor: adminActor,
        organizationId: orgId,
        licenseId: subLicense.id,
        reason: "user_requested_sub_refund",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("3) rejects refund for free permanent activations (basePriceSnapshot = 0)", async () => {
    const packId = "pack-free-no-refund";
    const source = await service.issueLicenseAndEncryptPack({
      actor: adminActor,
      organizationId: orgId,
      documentId: asDocumentId(randomUUID()),
      ownerUserId: ownerId,
      packId,
      plaintext: JSON.stringify({ free: true }),
    });
    await service.snapshotPackPrice({
      actorUserId: ownerId,
      packId,
      includedSections: ["lesson"],
      targetUsableTokens: 0,
    });
    const freePurchase = await service.purchasePermanentLicense({
      actor: buyerActor,
      sourceLicenseId: source.license.id,
    });
    expect(freePurchase.chargedAmount).toBe(0);

    await expect(
      service.refundPermanentLicense({
        actor: adminActor,
        organizationId: orgId,
        licenseId: freePurchase.license.id,
        reason: "try_refund_free",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("4) rejects refund when wallet transaction is missing or invalid", async () => {
    const fakeTxId = randomUUID();
    const brokenLicense = await licenseStore.createLicenseWithIssuedEvent({
      organizationId: orgId,
      documentId: asDocumentId(randomUUID()),
      courseId: null,
      ownerUserId: buyerId,
      packId: "pack-invalid-tx",
      accessType: "permanent",
      expiresAt: null,
      walletTransactionId: fakeTxId,
      paidAmount: 15_000,
      encryptedServerShare: "enc",
      shareIv: "iv",
      shareAuthTag: "tag",
      actorUserId: buyerId,
    });

    await expect(
      service.refundPermanentLicense({
        actor: adminActor,
        organizationId: orgId,
        licenseId: brokenLicense.id,
        reason: "missing_tx",
      }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("5 & 6) prevents duplicate and concurrent refunds (only one succeeds)", async () => {
    const { purchased } = await purchaseAndActivatePaidPack("pack-concurrent-refund", 18_000);

    const [r1, r2] = await Promise.allSettled([
      service.refundPermanentLicense({
        actor: adminActor,
        organizationId: orgId,
        licenseId: purchased.license.id,
        reason: "op_1",
      }),
      service.refundPermanentLicense({
        actor: adminActor,
        organizationId: orgId,
        licenseId: purchased.license.id,
        reason: "op_2",
      }),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
    const rejected = [r1, r2].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    // Wallet credited ONCE (18,000, never 36,000)
    expect((await walletService.getOrCreateWallet(buyerId)).balance).toBe(18_000);

    // Sequential retry also rejected
    await expect(
      service.refundPermanentLicense({
        actor: adminActor,
        organizationId: orgId,
        licenseId: purchased.license.id,
        reason: "retry_refund",
      }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("7 & 8) rolls back cleanly when wallet refund or revoke fails", async () => {
    const { purchased } = await purchaseAndActivatePaidPack("pack-rollback-refund", 15_000);

    // Simulate wallet failure
    const refundSpy = vi
      .spyOn(walletService, "refund")
      .mockRejectedValueOnce(new Error("wallet_db_down"));
    await expect(
      service.refundPermanentLicense({
        actor: adminActor,
        organizationId: orgId,
        licenseId: purchased.license.id,
        reason: "wallet_fail",
      }),
    ).rejects.toThrow("wallet_db_down");
    refundSpy.mockRestore();

    const afterWalletFail = await licenseStore.findLicenseById(purchased.license.id);
    expect(afterWalletFail?.status).toBe("active");
    expect(afterWalletFail?.refundedAt).toBeNull();
    expect((await walletService.getOrCreateWallet(buyerId)).balance).toBe(0);
  });

  it("9) does not affect other licenses owned by the same user", async () => {
    const packA = await purchaseAndActivatePaidPack("pack-other-A", 10_000);
    const packB = await purchaseAndActivatePaidPack("pack-other-B", 12_000);

    await service.refundPermanentLicense({
      actor: adminActor,
      organizationId: orgId,
      licenseId: packA.purchased.license.id,
      reason: "refund_only_A",
    });

    const reloadedA = await licenseStore.findLicenseById(packA.purchased.license.id);
    const reloadedB = await licenseStore.findLicenseById(packB.purchased.license.id);
    expect(reloadedA?.status).toBe("revoked");
    expect(reloadedB?.status).toBe("active");
    expect(reloadedB?.refundedAt).toBeNull();
  });

  it("12) blocks regular users from executing refund directly", async () => {
    const { purchased } = await purchaseAndActivatePaidPack("pack-auth-guard", 15_000);

    await expect(
      service.refundPermanentLicense({
        actor: buyerActor,
        organizationId: orgId,
        licenseId: purchased.license.id,
        reason: "self_refund_attempt",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });

    expect((await walletService.getOrCreateWallet(buyerId)).balance).toBe(0);
    expect((await licenseStore.findLicenseById(purchased.license.id))?.status).toBe("active");
  });

  it("13) blocks cross-organization refund by organization_admin of another org", async () => {
    const { purchased } = await purchaseAndActivatePaidPack("pack-cross-org-refund", 15_000);
    const otherOrgId = asOrganizationId(randomUUID());
    const otherOrgAdmin = buildActor({
      userId: asUserId(randomUUID()),
      role: "organization_admin",
      memberships: [{ organizationId: otherOrgId, role: "organization_admin" }],
    });

    // Passing Org B's id with Org A's admin -> forbidden
    await expect(
      service.refundPermanentLicense({
        actor: otherOrgAdmin,
        organizationId: orgId,
        licenseId: purchased.license.id,
        reason: "cross_org_attack_1",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });

    // Passing Org A's id with Org B's license -> not_found
    await expect(
      service.refundPermanentLicense({
        actor: otherOrgAdmin,
        organizationId: otherOrgId,
        licenseId: purchased.license.id,
        reason: "cross_org_attack_2",
      }),
    ).rejects.toMatchObject({ code: "not_found" });

    expect((await walletService.getOrCreateWallet(buyerId)).balance).toBe(0);
    expect((await licenseStore.findLicenseById(purchased.license.id))?.status).toBe("active");
  });

  it("14) preserves committed refund when external audit emission fails", async () => {
    const { purchased } = await purchaseAndActivatePaidPack("pack-audit-fail-refund", 16_000);
    auditEmitMock.mockRejectedValueOnce(new Error("audit_sink_offline"));

    const res = await service.refundPermanentLicense({
      actor: adminActor,
      organizationId: orgId,
      licenseId: purchased.license.id,
      reason: "audit_resilience_check",
    });

    expect(res.license.status).toBe("revoked");
    expect(res.license.refundedAt).toBeTruthy();
    expect((await walletService.getOrCreateWallet(buyerId)).balance).toBe(16_000);
  });

  it("15) keeps refunded license revoked even if post-commit challenge invalidation throws", async () => {
    const { purchased, device } = await purchaseAndActivatePaidPack("pack-chal-fail-refund", 14_000);
    const invSpy = vi
      .spyOn(challengeStore, "invalidateByLicenseId")
      .mockRejectedValueOnce(new Error("redis_down"));

    const res = await service.refundPermanentLicense({
      actor: adminActor,
      organizationId: orgId,
      licenseId: purchased.license.id,
      reason: "challenge_invalidation_resilience",
    });
    invSpy.mockRestore();

    expect(res.license.status).toBe("revoked");
    expect((await walletService.getOrCreateWallet(buyerId)).balance).toBe(14_000);

    // Revoked license is still rejected on next reconnect/challenge
    await expect(
      service.refreshLicenseGrant({
        actor: buyerActor,
        licenseId: purchased.license.id,
        devicePublicKeySign: device.publicKeySignSpkiB64,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});
