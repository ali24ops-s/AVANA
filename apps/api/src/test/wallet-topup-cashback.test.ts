import { describe, it, expect, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { asUserId, asOrderId, asPaymentId } from "@avana/domain";
import { InMemoryWalletStore } from "../modules/wallet/wallet-store.js";
import { WalletService } from "../modules/wallet/wallet-service.js";
import { InMemoryPromotionService } from "../modules/commerce/promotion-service.js";

describe("Wallet Top-up Cashback Integration Flow (Phase 2)", () => {
  let walletStore: InMemoryWalletStore;
  let walletService: WalletService;
  let promotionService: InMemoryPromotionService;
  const userId = asUserId(randomUUID());
  const walletTopupProductId = "44444444-4444-4444-8444-444444444444";

  beforeEach(() => {
    walletStore = new InMemoryWalletStore();
    walletService = new WalletService(walletStore);
    promotionService = new InMemoryPromotionService(undefined, walletService);
  });

  it("credits principal top-up and cashback as two independent idempotent ledger transactions", async () => {
    await promotionService.createPromotion("admin-1", {
      name: "کش‌بک ۲۰٪ شارژ کیف پول",
      description: "۲۰ درصد اعتبار هدیه روی شارژ کیف پول",
      benefitType: "percentage_cashback",
      benefitValue: 20,
      maxDiscountAmount: 100_000,
      minOrderAmount: 50_000,
      maxEligibleAmount: 500_000,
      perUserCashbackLimit: 200_000,
      triggerType: "auto",
      priority: 10,
      active: true,
      productRestrictions: [{ productType: "wallet_topup" }],
    });

    // 1. Server-authoritative preview
    const preview = await promotionService.previewWalletTopupCashback(userId, 100_000);
    expect(preview.eligible).toBe(true);
    expect(preview.cashbackAmount).toBe(20_000);
    expect(preview.totalCreditAmount).toBe(120_000);

    // 2. Reserve during card-to-card submission
    const reservation = await promotionService.evaluateAndReserveAutoWalletTopupCashback({
      userId,
      orderAmount: 100_000,
      productId: walletTopupProductId,
      productType: "wallet_topup",
    });
    expect(reservation).not.toBeNull();
    expect(reservation!.cashbackAmount).toBe(20_000);

    const orderId = asOrderId(randomUUID());
    const paymentId = asPaymentId(randomUUID());
    await promotionService.linkRedemptionToOrder(reservation!.redemptionId, orderId);

    // 3. Admin approves card-to-card payment: principal credit + finalize cashback
    await walletService.credit({
      userId,
      amount: 100_000,
      source: "wallet_topup",
      referenceType: "order",
      referenceId: orderId,
      idempotencyKey: `wallet-topup:payment:${paymentId}`,
    });
    const fin1 = await promotionService.finalizePromotionForPaidOrder(orderId, paymentId);
    expect(fin1.finalized).toBe(true);
    expect(fin1.cashbackGranted).toBe(20_000);

    // 4. Duplicate approval / finalization MUST be idempotent
    await walletService.credit({
      userId,
      amount: 100_000,
      source: "wallet_topup",
      referenceType: "order",
      referenceId: orderId,
      idempotencyKey: `wallet-topup:payment:${paymentId}`,
    });
    const fin2 = await promotionService.finalizePromotionForPaidOrder(orderId, paymentId);
    expect(fin2.finalized).toBe(true);
    expect(fin2.cashbackGranted).toBe(20_000);

    // 5. Verify ledger entries & final balance
    const wallet = await walletStore.findWalletByUserId(userId);
    expect(wallet?.balance).toBe(120_000);

    const { transactions } = await walletStore.listTransactionsByUserId(userId, 10, 0);
    expect(transactions).toHaveLength(2);

    const sources = transactions.map((t) => t.source).sort();
    expect(sources).toEqual(["promotion_cashback", "wallet_topup"]);
  });

  it("never credits cashback when payment is rejected", async () => {
    await promotionService.createPromotion("admin-1", {
      name: "کش‌بک تست رد پرداخت",
      benefitType: "percentage_cashback",
      benefitValue: 20,
      triggerType: "auto",
      active: true,
      productRestrictions: [{ productType: "wallet_topup" }],
    });

    const reservation = await promotionService.evaluateAndReserveAutoWalletTopupCashback({
      userId,
      orderAmount: 100_000,
      productId: walletTopupProductId,
      productType: "wallet_topup",
    });
    expect(reservation).not.toBeNull();

    const orderId = asOrderId(randomUUID());
    await promotionService.linkRedemptionToOrder(reservation!.redemptionId, orderId);
    await promotionService.cancelPromotionRedemption(orderId, "card_to_card_rejected");

    const fin = await promotionService.finalizePromotionForPaidOrder(orderId, asPaymentId(randomUUID()));
    expect(fin.finalized).toBe(false);
    expect(fin.cashbackGranted).toBe(0);

    const wallet = await walletStore.findWalletByUserId(userId);
    expect(wallet).toBeNull();
  });

  it("enforces deterministic priority when two auto campaigns are active", async () => {
    const lowPrio = await promotionService.createPromotion("admin-1", {
      name: "کمپین اولویت پایین",
      benefitType: "percentage_cashback",
      benefitValue: 50,
      triggerType: "auto",
      priority: 1,
      active: true,
      productRestrictions: [{ productType: "wallet_topup" }],
    });
    const highPrio = await promotionService.createPromotion("admin-1", {
      name: "کمپین اولویت بالا",
      benefitType: "percentage_cashback",
      benefitValue: 20,
      triggerType: "auto",
      priority: 10,
      active: true,
      productRestrictions: [{ productType: "wallet_topup" }],
    });

    const preview = await promotionService.previewWalletTopupCashback(userId, 100_000);
    expect(preview.eligible).toBe(true);
    expect(preview.campaign?.id).toBe(highPrio.promotion.id);
    expect(preview.campaign?.id).not.toBe(lowPrio.promotion.id);
    expect(preview.cashbackAmount).toBe(20_000);
  });

  it("enforces cumulative perUserCashbackLimit across sequential top-ups", async () => {
    await promotionService.createPromotion("admin-1", {
      name: "کمپین سقف کاربر",
      benefitType: "percentage_cashback",
      benefitValue: 20,
      perUserCashbackLimit: 30_000,
      triggerType: "auto",
      active: true,
      productRestrictions: [{ productType: "wallet_topup" }],
    });

    // First top-up: 100k -> 20k cashback (remaining user cap = 10k)
    const r1 = await promotionService.evaluateAndReserveAutoWalletTopupCashback({
      userId,
      orderAmount: 100_000,
      productId: walletTopupProductId,
      productType: "wallet_topup",
    });
    const order1 = asOrderId(randomUUID());
    await promotionService.linkRedemptionToOrder(r1!.redemptionId, order1);
    await promotionService.finalizePromotionForPaidOrder(order1, asPaymentId(randomUUID()));
    expect(r1!.cashbackAmount).toBe(20_000);

    // Second top-up: 100k -> capped at remaining 10k
    const r2 = await promotionService.evaluateAndReserveAutoWalletTopupCashback({
      userId,
      orderAmount: 100_000,
      productId: walletTopupProductId,
      productType: "wallet_topup",
    });
    expect(r2!.cashbackAmount).toBe(10_000);
    const order2 = asOrderId(randomUUID());
    await promotionService.linkRedemptionToOrder(r2!.redemptionId, order2);
    await promotionService.finalizePromotionForPaidOrder(order2, asPaymentId(randomUUID()));

    // Third top-up: user cap exhausted -> null
    const r3 = await promotionService.evaluateAndReserveAutoWalletTopupCashback({
      userId,
      orderAmount: 100_000,
      productId: walletTopupProductId,
      productType: "wallet_topup",
    });
    expect(r3).toBeNull();
  });

  it("sets 72-hour reservation TTL for auto wallet top-up cashback", async () => {
    await promotionService.createPromotion("admin-1", {
      name: "کش‌بک ۷۲ ساعته",
      benefitType: "percentage_cashback",
      benefitValue: 20,
      triggerType: "auto",
      active: true,
      productRestrictions: [{ productType: "wallet_topup" }],
    });

    const before = Date.now();
    const reservation = await promotionService.evaluateAndReserveAutoWalletTopupCashback({
      userId,
      orderAmount: 100_000,
      productId: walletTopupProductId,
      productType: "wallet_topup",
    });
    expect(reservation).not.toBeNull();

    const { items } = await promotionService.listRedemptions({
      promotionId: reservation!.promotionId,
    });
    expect(items).toHaveLength(1);
    const expiresAtMs = new Date(items[0].reservationExpiresAt).getTime();
    const expectedMinMs = before + 71 * 60 * 60 * 1000;
    const expectedMaxMs = before + 73 * 60 * 60 * 1000;
    expect(expiresAtMs).toBeGreaterThanOrEqual(expectedMinMs);
    expect(expiresAtMs).toBeLessThanOrEqual(expectedMaxMs);
  });
});
