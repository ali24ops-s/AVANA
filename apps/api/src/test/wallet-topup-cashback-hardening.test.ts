import { describe, it, expect, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { asUserId, asOrderId, asPaymentId } from "@avana/domain";
import { InMemoryWalletStore } from "../modules/wallet/wallet-store.js";
import { WalletService } from "../modules/wallet/wallet-service.js";
import { InMemoryPromotionService } from "../modules/commerce/promotion-service.js";
import { InMemoryAdminStore } from "../modules/admin/in-memory-stores.js";
import { AdminService } from "../modules/admin/admin-service.js";
import type { AuditService } from "../observability/audit-service.js";

describe("Wallet Top-up Cashback Hardening (Concurrent Approval & Retry)", () => {
  let walletStore: InMemoryWalletStore;
  let walletService: WalletService;
  let promotionService: InMemoryPromotionService;
  let adminStore: InMemoryAdminStore;
  let adminService: AdminService;
  let emittedAudits: Array<{ action: string; entityId?: string | null }>;
  let mockAuditService: AuditService;

  const walletTopupProductId = "44444444-4444-4444-8444-444444444444";

  beforeEach(() => {
    walletStore = new InMemoryWalletStore();
    walletService = new WalletService(walletStore);
    promotionService = new InMemoryPromotionService(undefined, walletService);
    adminStore = new InMemoryAdminStore();
    emittedAudits = [];
    mockAuditService = {
      emit: vi.fn(async (events: Array<{ action: string; entityId?: string | null }>) => {
        emittedAudits.push(...events);
      }),
    } as unknown as AuditService;

    adminService = new AdminService(
      adminStore as any,
      walletService,
      undefined,
      undefined,
      promotionService as any,
      undefined,
      undefined,
      undefined,
      mockAuditService,
    );
  });

  function seedTopupPayment(params: {
    userId: string;
    orderId: string;
    paymentId: string;
    amount: number;
  }) {
    (adminStore as any).memoryOrders = (adminStore as any).memoryOrders ?? [];
    (adminStore as any).memoryProducts = (adminStore as any).memoryProducts ?? [];
    (adminStore as any).memoryPayments = (adminStore as any).memoryPayments ?? [];

    (adminStore as any).memoryProducts.push({
      id: walletTopupProductId,
      code: "wallet_topup",
      type: "wallet_topup",
      title: "شارژ کیف پول",
      price: 0,
      currency: "toman",
    });
    (adminStore as any).memoryOrders.push({
      id: params.orderId,
      userId: params.userId,
      productId: walletTopupProductId,
      orderNumber: `ORD-${params.orderId.slice(0, 6)}`,
      productType: "wallet_topup",
      productTitle: "شارژ کیف پول",
      amount: params.amount,
      status: "pending",
    });
    (adminStore as any).memoryPayments.push({
      id: params.paymentId,
      orderId: params.orderId,
      orderNumber: `ORD-${params.orderId.slice(0, 6)}`,
      userId: params.userId,
      userEmail: "student@avana.ir",
      productId: walletTopupProductId,
      productTitle: "شارژ کیف پول",
      productType: "wallet_topup",
      amount: params.amount,
      currency: "toman",
      gateway: "card_to_card",
      authority: null,
      transactionId: "TRK-1001",
      status: "pending_admin_review",
      trackingNumber: "TRK-1001",
      sourceCardLast4: "1234",
      payerName: "Test User",
      receiptUrl: null,
      initialValidationResult: null,
      rejectionReason: null,
      reviewedAt: null,
      reviewedBy: null,
      paidAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    });
  }

  it("1. concurrent double approval results in exactly one transition, one audit, one topup credit, and one cashback credit", async () => {
    const userId = asUserId(randomUUID());
    const orderId = asOrderId(randomUUID());
    const paymentId = asPaymentId(randomUUID());

    await promotionService.createPromotion("admin-1", {
      name: "کش‌بک ۲۰٪",
      benefitType: "percentage_cashback",
      benefitValue: 20,
      triggerType: "auto",
      active: true,
      productRestrictions: [{ productType: "wallet_topup" }],
    });

    const res = await promotionService.evaluateAndReserveAutoWalletTopupCashback({
      userId,
      orderAmount: 100_000,
      productId: walletTopupProductId,
      productType: "wallet_topup",
    });
    await promotionService.linkRedemptionToOrder(res!.redemptionId, orderId);

    seedTopupPayment({ userId, orderId, paymentId, amount: 100_000 });

    const [r1, r2] = await Promise.all([
      adminService.approvePayment("admin-1", paymentId, { actorType: "admin/web" }),
      adminService.approvePayment("admin-2", paymentId, { actorType: "admin/web" }),
    ]);

    expect(r1.success).toBe(true);
    expect(r2.success).toBe(true);

    // Exactly one approval response must be the initial transition; the other must be idempotent already-approved
    const alreadyApprovedResponses = [r1, r2].filter(
      (r) => r.message === "پرداخت قبلاً تأیید شده است.",
    );
    expect(alreadyApprovedResponses).toHaveLength(1);

    // Exactly one approval audit event
    const approvalAudits = emittedAudits.filter((e) => e.action === "payment.approved");
    expect(approvalAudits).toHaveLength(1);

    // Wallet has exactly 100k principal + 20k cashback = 120k
    const wallet = await walletStore.findWalletByUserId(userId);
    expect(wallet?.balance).toBe(120_000);

    const { transactions } = await walletStore.listTransactionsByUserId(userId, 10, 0);
    expect(transactions).toHaveLength(2);
    expect(transactions.map((t) => t.source).sort()).toEqual([
      "promotion_cashback",
      "wallet_topup",
    ]);
  });

  it("2. retries and finalizes cashback if prior approval committed principal credit but failed before cashback", async () => {
    const userId = asUserId(randomUUID());
    const orderId = asOrderId(randomUUID());
    const paymentId = asPaymentId(randomUUID());

    await promotionService.createPromotion("admin-1", {
      name: "کش‌بک بازیابی‌پذیر",
      benefitType: "percentage_cashback",
      benefitValue: 20,
      triggerType: "auto",
      active: true,
      productRestrictions: [{ productType: "wallet_topup" }],
    });

    const res = await promotionService.evaluateAndReserveAutoWalletTopupCashback({
      userId,
      orderAmount: 100_000,
      productId: walletTopupProductId,
      productType: "wallet_topup",
    });
    await promotionService.linkRedemptionToOrder(res!.redemptionId, orderId);

    seedTopupPayment({ userId, orderId, paymentId, amount: 100_000 });

    // Simulate crash during finalizePromotionForPaidOrder on the first approval attempt
    const spy = vi
      .spyOn(promotionService, "finalizePromotionForPaidOrder")
      .mockRejectedValueOnce(new Error("simulated_crash_before_cashback"));

    const firstAttempt = await adminService.approvePayment("admin-1", paymentId, {
      actorType: "admin/web",
    });
    expect(firstAttempt.success).toBe(true);

    // Principal was credited, cashback is still pending
    expect((await walletStore.findWalletByUserId(userId))?.balance).toBe(100_000);
    expect((await walletStore.listTransactionsByUserId(userId, 10, 0)).transactions).toHaveLength(1);

    // Retry approval: must finalize cashback WITHOUT re-crediting principal or emitting duplicate audit
    const retryAttempt = await adminService.approvePayment("admin-1", paymentId, {
      actorType: "admin/web",
    });
    expect(retryAttempt.success).toBe(true);
    expect(retryAttempt.message).toBe("پرداخت قبلاً تأیید شده است.");
    expect(spy).toHaveBeenCalledTimes(2);

    // Now balance is 120k with exactly 2 transactions
    expect((await walletStore.findWalletByUserId(userId))?.balance).toBe(120_000);
    const { transactions } = await walletStore.listTransactionsByUserId(userId, 10, 0);
    expect(transactions).toHaveLength(2);
    expect(transactions.map((t) => t.source).sort()).toEqual([
      "promotion_cashback",
      "wallet_topup",
    ]);

    // Still zero duplicate approval audits
    expect(emittedAudits.filter((e) => e.action === "payment.approved")).toHaveLength(0);
  });

  it("3. retry after full completion creates zero new transactions and zero duplicate audits", async () => {
    const userId = asUserId(randomUUID());
    const orderId = asOrderId(randomUUID());
    const paymentId = asPaymentId(randomUUID());

    await promotionService.createPromotion("admin-1", {
      name: "کش‌بک تکمیل‌شده",
      benefitType: "percentage_cashback",
      benefitValue: 20,
      triggerType: "auto",
      active: true,
      productRestrictions: [{ productType: "wallet_topup" }],
    });

    const res = await promotionService.evaluateAndReserveAutoWalletTopupCashback({
      userId,
      orderAmount: 100_000,
      productId: walletTopupProductId,
      productType: "wallet_topup",
    });
    await promotionService.linkRedemptionToOrder(res!.redemptionId, orderId);

    seedTopupPayment({ userId, orderId, paymentId, amount: 100_000 });

    await adminService.approvePayment("admin-1", paymentId, { actorType: "admin/web" });
    await adminService.approvePayment("admin-1", paymentId, { actorType: "admin/web" });
    await adminService.approvePayment("admin-2", paymentId, { actorType: "admin/web" });

    expect((await walletStore.findWalletByUserId(userId))?.balance).toBe(120_000);
    const { transactions } = await walletStore.listTransactionsByUserId(userId, 10, 0);
    expect(transactions).toHaveLength(2);
    expect(emittedAudits.filter((e) => e.action === "payment.approved")).toHaveLength(1);
  });

  it("4. re-approving a payment without any promotion preserves existing contract with zero side effects", async () => {
    const userId = asUserId(randomUUID());
    const orderId = asOrderId(randomUUID());
    const paymentId = asPaymentId(randomUUID());

    seedTopupPayment({ userId, orderId, paymentId, amount: 50_000 });

    const first = await adminService.approvePayment("admin-1", paymentId, { actorType: "admin/web" });
    const second = await adminService.approvePayment("admin-1", paymentId, { actorType: "admin/web" });

    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
    expect(second.message).toBe("پرداخت قبلاً تأیید شده است.");

    expect((await walletStore.findWalletByUserId(userId))?.balance).toBe(50_000);
    const { transactions } = await walletStore.listTransactionsByUserId(userId, 10, 0);
    expect(transactions).toHaveLength(1);
    expect(transactions[0].source).toBe("wallet_topup");
    expect(emittedAudits.filter((e) => e.action === "payment.approved")).toHaveLength(1);
  });
});
