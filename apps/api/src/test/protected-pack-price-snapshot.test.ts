import { randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  asDocumentId,
  asOrganizationId,
  asUserId,
  buildActor,
  calculateReferenceBasedUserPrice,
  DEFAULT_REFERENCE_PRICING,
  type OrganizationId,
  type UserId,
} from "@avana/domain";
import { InMemoryCommerceStore } from "../modules/commerce/commerce-store.js";
import { InMemoryWalletStore } from "../modules/wallet/wallet-store.js";
import { WalletService } from "../modules/wallet/wallet-service.js";
import { InMemoryProtectedPackChallengeStore } from "../modules/generation/protected-pack-challenge-store.js";
import { InMemoryProtectedPackLicenseStore } from "../modules/generation/in-memory-protected-pack-license-store.js";
import { ProtectedPackLicenseService } from "../modules/generation/protected-pack-license-service.js";

const TEST_MASTER_KEY = randomBytes(32).toString("hex");

describe("AVANA Pack — Stage 1 Price Snapshot & Default Active Sales Policy", () => {
  let orgId: OrganizationId;
  let adminActor: ReturnType<typeof buildActor>;
  let creatorId: UserId;
  let creatorActor: ReturnType<typeof buildActor>;
  let buyerId: UserId;
  let buyerActor: ReturnType<typeof buildActor>;
  let licenseStore: InMemoryProtectedPackLicenseStore;
  let challengeStore: InMemoryProtectedPackChallengeStore;
  let commerceStore: InMemoryCommerceStore;
  let walletService: WalletService;
  let service: ProtectedPackLicenseService;

  beforeEach(() => {
    orgId = asOrganizationId(randomUUID());
    const adminId = asUserId(randomUUID());
    creatorId = asUserId(randomUUID());
    buyerId = asUserId(randomUUID());
    adminActor = buildActor({
      userId: adminId,
      globalRole: "platform_admin",
      role: "platform_admin",
      memberships: [{ organizationId: orgId, role: "organization_admin" }],
    });
    creatorActor = buildActor({
      userId: creatorId,
      role: "student",
      memberships: [{ organizationId: orgId, role: "student" }],
    });
    buyerActor = buildActor({
      userId: buyerId,
      role: "student",
      memberships: [{ organizationId: orgId, role: "student" }],
    });
    licenseStore = new InMemoryProtectedPackLicenseStore();
    challengeStore = new InMemoryProtectedPackChallengeStore();
    commerceStore = new InMemoryCommerceStore();
    const walletStore = new InMemoryWalletStore();
    walletService = new WalletService(walletStore);
    service = new ProtectedPackLicenseService({
      licenseStore,
      challengeStore,
      commerceStore,
      walletService,
      serverEncryptionKey: TEST_MASTER_KEY,
      recipientClaimEnabled: true,
    });
  });

  it("calculates exact 1x price ONLY from includedSections actually inside the Pack", async () => {
    const customBaseline = {
      referenceUsableTokens: 1000,
      lessonBaselinePriceToman: 5000,
      flashcardBaselinePriceToman: 5000,
      examBaselinePriceToman: 5000,
      summaryFixedPriceToman: 5000,
      mindMapBaselinePriceToman: 2500,
    };

    // Sanity check: 4 outputs cost 20,000 Toman total
    const all4 = calculateReferenceBasedUserPrice({
      targetUsableTokens: 1000,
      types: ["lesson", "flashcard", "quiz", "review_summary"],
      baseline: customBaseline,
    });
    expect(all4.totalPriceToman).toBe(20_000);

    // Only 3 outputs are actually included in the Pack -> must be EXACTLY 15,000 Toman (1x)
    const snap = await service.snapshotPackPrice({
      actorUserId: creatorId,
      packId: "pack-3-of-4",
      includedSections: ["lesson", "flashcard", "quiz"],
      targetUsableTokens: 1000,
      baseline: customBaseline,
    });

    expect(snap.basePriceSnapshot).toBe(15_000);
    expect(snap.permanentPrice).toBe(15_000);
    expect(snap.includedSections).toEqual(["lesson", "flashcard", "quiz"]);
    expect(snap.salesStatus).toBe("active");
    expect(snap.allowSubscription).toBe(true);
    expect(snap.allowPermanentPurchase).toBe(true);
    expect(snap.pricedAt).toBeTruthy();
    expect(snap.pricingSnapshotJson?.formula).toBe("exact_1x_base_price_snapshot");
  });

  it("keeps price snapshot permanently frozen even after future tariff increases", async () => {
    const originalTokens = DEFAULT_REFERENCE_PRICING.referenceUsableTokens;

    const first = await service.snapshotPackPrice({
      actorUserId: creatorId,
      packId: "pack-frozen-tariff",
      includedSections: ["lesson"],
      targetUsableTokens: originalTokens,
    });
    expect(first.basePriceSnapshot).toBe(
      DEFAULT_REFERENCE_PRICING.lessonBaselinePriceToman,
    );

    // Simulate future 3x tariff increase and re-snapshot attempt
    const second = await service.snapshotPackPrice({
      actorUserId: creatorId,
      packId: "pack-frozen-tariff",
      includedSections: ["lesson", "flashcard", "quiz", "review_summary"],
      targetUsableTokens: originalTokens * 2,
      baseline: {
        lessonBaselinePriceToman: 99_000,
        flashcardBaselinePriceToman: 50_000,
        examBaselinePriceToman: 60_000,
        summaryFixedPriceToman: 25_000,
      },
    });

    // Must remain completely unchanged
    expect(second.basePriceSnapshot).toBe(first.basePriceSnapshot);
    expect(second.permanentPrice).toBe(first.permanentPrice);
    expect(second.includedSections).toEqual(["lesson"]);
    expect(second.pricedAt).toBe(first.pricedAt);
  });

  it("blocks creators from disabling sales, while platform admins can pause and still cannot mutate frozen price", async () => {
    const packId = "pack-policy-guard";
    const snap = await service.snapshotPackPrice({
      actorUserId: creatorId,
      packId,
      includedSections: ["review_summary"],
      targetUsableTokens: 500,
    });
    expect(snap.basePriceSnapshot).toBe(4_000);
    expect(snap.salesStatus).toBe("active");

    // Creator cannot disable sales
    await expect(
      service.upsertPackPolicy({
        actor: creatorActor,
        organizationId: orgId,
        packId,
        allowSubscription: false,
        allowPermanentPurchase: false,
        permanentPrice: 4_000,
        salesStatus: "disabled",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });

    // Platform admin can pause sales in emergencies, but frozen price stays intact
    const paused = await service.upsertPackPolicy({
      actor: adminActor,
      organizationId: orgId,
      packId,
      allowSubscription: true,
      allowPermanentPurchase: true,
      permanentPrice: 999_000,
      salesStatus: "paused",
    });
    expect(paused.salesStatus).toBe("paused");
    expect(paused.basePriceSnapshot).toBe(4_000);
    expect(paused.permanentPrice).toBe(4_000);
  });

  it("charges the exact same frozen snapshot price across export, inspect, and purchase", async () => {
    const packId = "pack-export-inspect-buy";
    const issued = await service.issueLicenseAndEncryptPack({
      actor: adminActor,
      organizationId: orgId,
      documentId: asDocumentId(randomUUID()),
      ownerUserId: creatorId,
      packId,
      plaintext: JSON.stringify({ content: "ok" }),
    });

    const snap = await service.snapshotPackPrice({
      actorUserId: creatorId,
      packId,
      includedSections: ["lesson", "review_summary"],
      targetUsableTokens: 1000,
      baseline: {
        referenceUsableTokens: 1000,
        lessonBaselinePriceToman: 11_000,
        summaryFixedPriceToman: 4_000,
      },
    });
    expect(snap.permanentPrice).toBe(15_000);

    // Inspect returns exact same frozen amount to buyer
    const inspected = await service.inspectSourcePack({
      actor: buyerActor,
      sourceLicenseId: issued.license.id,
    });
    expect(inspected.policy?.salesStatus).toBe("active");
    expect(inspected.policy?.allowPermanentPurchase).toBe(true);
    expect(inspected.policy?.allowSubscription).toBe(true);
    expect(inspected.policy?.basePriceSnapshot).toBe(15_000);
    expect(inspected.policy?.permanentPrice).toBe(15_000);

    // Fund buyer wallet and purchase
    await walletService.credit({
      userId: buyerId,
      amount: 20_000,
      source: "manual_topup",
      idempotencyKey: `topup-${buyerId}`,
    });

    const purchase = await service.purchasePermanentLicense({
      actor: buyerActor,
      sourceLicenseId: issued.license.id,
      idempotencyKey: `buy-${packId}`,
    });
    expect(purchase.chargedAmount).toBe(15_000);
    expect(purchase.license.paidAmount).toBe(15_000);
    expect(purchase.license.accessType).toBe("permanent");
    expect(purchase.license.expiresAt).toBeNull();
  });

  it("handles zero-price packs (basePriceSnapshot = 0) explicitly without wallet debit and rejects negative prices", async () => {
    const packId = "pack-free-zero";
    const issued = await service.issueLicenseAndEncryptPack({
      actor: adminActor,
      organizationId: orgId,
      documentId: asDocumentId(randomUUID()),
      ownerUserId: creatorId,
      packId,
      plaintext: JSON.stringify({ free: true }),
    });

    const snap = await service.snapshotPackPrice({
      actorUserId: creatorId,
      packId,
      includedSections: ["lesson"],
      targetUsableTokens: 0,
    });
    expect(snap.basePriceSnapshot).toBe(0);
    expect(snap.permanentPrice).toBeNull();
    expect(snap.allowPermanentPurchase).toBe(true);
    expect(snap.salesStatus).toBe("active");

    const inspected = await service.inspectSourcePack({
      actor: buyerActor,
      sourceLicenseId: issued.license.id,
    });
    expect(inspected.policy?.allowPermanentPurchase).toBe(true);
    expect(inspected.policy?.basePriceSnapshot).toBe(0);
    expect(inspected.policy?.permanentPrice).toBe(0);

    // Free permanent license succeeds without any wallet balance or 0-Toman debit
    const purchase = await service.purchasePermanentLicense({
      actor: buyerActor,
      sourceLicenseId: issued.license.id,
    });
    expect(purchase.chargedAmount).toBe(0);
    expect(purchase.walletTransactionId).toBeNull();
    expect(purchase.license.paidAmount).toBeNull();
    expect(purchase.license.accessType).toBe("permanent");
    expect(purchase.license.expiresAt).toBeNull();

    // Negative snapshot price is strictly rejected
    await expect(
      licenseStore.ensurePriceSnapshotForPack!({
        packId: "pack-negative",
        basePriceSnapshot: -500,
        includedSections: ["lesson"],
        pricingSnapshotJson: {},
        actorUserId: creatorId,
      }),
    ).rejects.toMatchObject({ code: "bad_request" });
  });

  it("blocks purchase for legacy packs without snapshot (never recalculates with current tariffs)", async () => {
    const packId = "pack-legacy-no-snapshot";
    const issued = await service.issueLicenseAndEncryptPack({
      actor: adminActor,
      organizationId: orgId,
      documentId: asDocumentId(randomUUID()),
      ownerUserId: creatorId,
      packId,
      plaintext: JSON.stringify({ legacy: true }),
    });

    const inspected = await service.inspectSourcePack({
      actor: buyerActor,
      sourceLicenseId: issued.license.id,
    });
    expect(inspected.policy?.allowPermanentPurchase).toBe(false);
    expect(inspected.policy?.basePriceSnapshot).toBeNull();
    expect(inspected.policy?.permanentPrice).toBeNull();

    await expect(
      service.purchasePermanentLicense({
        actor: buyerActor,
        sourceLicenseId: issued.license.id,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("keeps first snapshot immutable under concurrent snapshotPackPrice requests", async () => {
    const packId = "pack-concurrent-snapshot";
    const [a, b] = await Promise.all([
      service.snapshotPackPrice({
        actorUserId: creatorId,
        packId,
        includedSections: ["lesson"],
        targetUsableTokens: 1000,
        baseline: {
          referenceUsableTokens: 1000,
          lessonBaselinePriceToman: 12_000,
        },
      }),
      service.snapshotPackPrice({
        actorUserId: creatorId,
        packId,
        includedSections: ["lesson"],
        targetUsableTokens: 1000,
        baseline: {
          referenceUsableTokens: 1000,
          lessonBaselinePriceToman: 12_000,
        },
      }),
    ]);

    expect(a.basePriceSnapshot).toBe(12_000);
    expect(b.basePriceSnapshot).toBe(12_000);
    expect(a.pricedAt).toBe(b.pricedAt);
  });

  it("blocks both permanent purchase and subscription activation when admin pauses sales, without altering frozen price", async () => {
    const packId = "pack-admin-paused";
    const issued = await service.issueLicenseAndEncryptPack({
      actor: adminActor,
      organizationId: orgId,
      documentId: asDocumentId(randomUUID()),
      ownerUserId: creatorId,
      packId,
      plaintext: JSON.stringify({ data: "secret" }),
    });

    await service.snapshotPackPrice({
      actorUserId: creatorId,
      packId,
      includedSections: ["review_summary"],
      targetUsableTokens: 500,
    });

    const paused = await service.upsertPackPolicy({
      actor: adminActor,
      organizationId: orgId,
      packId,
      allowSubscription: true,
      allowPermanentPurchase: true,
      permanentPrice: 4_000,
      salesStatus: "paused",
    });
    expect(paused.salesStatus).toBe("paused");
    expect(paused.basePriceSnapshot).toBe(4_000);
    expect(paused.permanentPrice).toBe(4_000);

    await expect(
      service.purchasePermanentLicense({
        actor: buyerActor,
        sourceLicenseId: issued.license.id,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });

    await expect(
      service.claimRecipientLicense({
        actor: buyerActor,
        sourceLicenseId: issued.license.id,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});
