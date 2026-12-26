import { describe, it, expect, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {
  type Actor,
  type ProductRecord,
  type UUID,
  asOrderId,
  asPaymentId,
  asProductId,
  asUserId,
} from "@avana/domain";
import { InMemoryCommerceStore } from "../modules/commerce/commerce-store.js";
import { CommerceService } from "../modules/commerce/commerce-service.js";
import {
  InMemoryPromotionService,
  PromotionService,
} from "../modules/commerce/promotion-service.js";
import { InMemoryWalletStore } from "../modules/wallet/wallet-store.js";
import { WalletService } from "../modules/wallet/wallet-service.js";
import { InMemoryAdminStore } from "../modules/admin/in-memory-stores.js";
import { AdminService } from "../modules/admin/admin-service.js";
import { MockPaymentGateway } from "../modules/commerce/gateway/mock-gateway.js";
import type { AuditService } from "../observability/audit-service.js";
import type { NotificationService } from "../modules/notifications/notification-service.js";

function makeSubscriptionProduct(id: string): ProductRecord {
  const now = new Date().toISOString();
  return {
    id: asProductId(id),
    code: `sub_${id.slice(0, 8)}`,
    type: "subscription",
    title: "اشتراک ویژه یک‌ماهه",
    description: "اشتراک تست",
    price: 200_000,
    currency: "toman",
    targetType: "subscription",
    targetId: null,
    durationDays: 30,
    active: true,
    metadata: {},
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
}

describe("Card-to-Card Financial Integrity Fixes (9 Scenarios)", () => {
  let commerceStore: InMemoryCommerceStore;
  let walletStore: InMemoryWalletStore;
  let walletService: WalletService;
  let promotionService: InMemoryPromotionService;
  let commerceService: CommerceService;
  let adminStore: InMemoryAdminStore;
  let adminService: AdminService;
  let emittedAudits: Array<{ action: string; entityId?: string | null }>;
  let mockAuditService: AuditService;
  let mockNotificationService: {
    notifyWalletTopupApproved: ReturnType<typeof vi.fn>;
    notifyWalletTopupRejected: ReturnType<typeof vi.fn>;
    notifyPurchaseCompleted: ReturnType<typeof vi.fn>;
    notifyPaymentFailed: ReturnType<typeof vi.fn>;
  };

  const productId = "99999999-9999-4999-8999-999999999999";
  const walletTopupProductId = "44444444-4444-4444-8444-444444444444";

  const user1: Actor = {
    userId: asUserId(randomUUID() as UUID),
    role: "student",
  };
  const user2: Actor = {
    userId: asUserId(randomUUID() as UUID),
    role: "student",
  };

  beforeEach(async () => {
    commerceStore = new InMemoryCommerceStore();
    walletStore = new InMemoryWalletStore();
    walletService = new WalletService(walletStore);
    promotionService = new InMemoryPromotionService(undefined, walletService);
    promotionService.setPendingAdminReviewOrderCheck((orderId) => {
      const payments = (
        commerceStore as unknown as { payments: Array<{ orderId: string; status: string }> }
      ).payments;
      return payments.some(
        (p) => p.orderId === orderId && p.status === "pending_admin_review",
      );
    });

    await commerceStore.createProduct(makeSubscriptionProduct(productId));

    commerceService = new CommerceService(
      commerceStore,
      new MockPaymentGateway(),
      undefined,
      undefined,
      undefined,
      { enabled: true, destinationCardNumber: "5894631131738239" },
      undefined,
      { onlinePaymentEnabled: false, mockPaymentEnabled: false },
      undefined,
      undefined,
      walletService,
      undefined,
      promotionService as unknown as PromotionService,
    );

    adminStore = new InMemoryAdminStore();
    emittedAudits = [];
    mockAuditService = {
      emit: vi.fn(async (events: Array<{ action: string; entityId?: string | null }>) => {
        emittedAudits.push(...events);
      }),
    } as unknown as AuditService;

    mockNotificationService = {
      notifyWalletTopupApproved: vi.fn(async () => {}),
      notifyWalletTopupRejected: vi.fn(async () => {}),
      notifyPurchaseCompleted: vi.fn(async () => {}),
      notifyPaymentFailed: vi.fn(async () => {}),
    };

    adminService = new AdminService(
      adminStore as unknown as ConstructorParameters<typeof AdminService>[0],
      walletService,
      undefined,
      mockNotificationService as unknown as NotificationService,
      promotionService as unknown as PromotionService,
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
    const storeMem = adminStore as unknown as {
      memoryOrders: Array<Record<string, unknown>>;
      memoryProducts: Array<Record<string, unknown>>;
      memoryPayments: Array<Record<string, unknown>>;
    };
    storeMem.memoryOrders = storeMem.memoryOrders ?? [];
    storeMem.memoryProducts = storeMem.memoryProducts ?? [];
    storeMem.memoryPayments = storeMem.memoryPayments ?? [];

    storeMem.memoryProducts.push({
      id: walletTopupProductId,
      code: "wallet_topup",
      type: "wallet_topup",
      title: "شارژ کیف پول",
      price: 0,
      currency: "toman",
    });
    storeMem.memoryOrders.push({
      id: params.orderId,
      userId: params.userId,
      productId: walletTopupProductId,
      orderNumber: `ORD-${params.orderId.slice(0, 6)}`,
      productType: "wallet_topup",
      productTitle: "شارژ کیف پول",
      amount: params.amount,
      status: "pending",
    });
    storeMem.memoryPayments.push({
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
      transactionId: "TRK-2001",
      status: "pending_admin_review",
      trackingNumber: "TRK-2001",
      sourceCardLast4: "5678",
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

  it("1. keeps coupon reservation active past 30 minutes while payment is pending_admin_review and blocks user 2 from taking the last slot", async () => {
    await promotionService.createPromotion({
      name: "تخفیف تک‌ظرفیتی",
      benefitType: "fixed_discount",
      benefitValue: 50_000,
      totalUsageLimit: 1,
      perUserUsageLimit: 1,
      code: "LASTONE",
      active: true,
    });

    const submission = await commerceService.submitCardToCardPayment(
      user1,
      {
        productId: asProductId(productId),
        amount: 150_000,
        couponCode: "LASTONE",
        trackingNumber: "TRK-PENDING-30M",
        sourceCardLast4: "1234",
      },
      "req-1",
    );

    // Simulate > 30 minutes passing (reservation TTL expired)
    const memRedemptions = (
      promotionService as unknown as {
        memoryRedemptions: Array<{ orderId: string | null; status: string; reservationExpiresAt: string }>;
      }
    ).memoryRedemptions;
    const redemption = memRedemptions.find((r) => r.orderId === submission.orderId);
    expect(redemption).toBeDefined();
    redemption!.reservationExpiresAt = new Date(Date.now() - 45 * 60 * 1000).toISOString();

    // Lazy expiration MUST NOT cancel this reservation
    const expiredCount = await promotionService.lazyExpirePendingRedemptions();
    expect(expiredCount).toBe(0);
    expect(redemption!.status).toBe("pending");

    // User 2 MUST still be blocked from using the last capacity
    const valUser2 = await promotionService.validateCoupon("LASTONE", user2.userId, [
      { productId, productType: "subscription", price: 200_000 },
    ]);
    expect(valUser2.valid).toBe(false);

    await expect(
      commerceService.submitCardToCardPayment(
        user2,
        {
          productId: asProductId(productId),
          amount: 150_000,
          couponCode: "LASTONE",
          trackingNumber: "TRK-USER2-BLOCKED",
          sourceCardLast4: "9876",
        },
        "req-2",
      ),
    ).rejects.toThrow();
  });

  it("1b. PromotionService SQL predicate protects pending_admin_review reservations when counting quota", () => {
    const service = new PromotionService({} as unknown as ConstructorParameters<typeof PromotionService>[0]);
    const predicate = (
      service as unknown as {
        activeRedemptionCondition: () => { queryChunks: Array<{ value?: string[] }> };
      }
    ).activeRedemptionCondition();

    const flattened = predicate.queryChunks
      .map((chunk) => (Array.isArray(chunk.value) ? chunk.value.join("") : ""))
      .join("");

    expect(flattened).toContain("pending_admin_review");
    expect(flattened).toContain("completed");
    expect(flattened).toContain("EXISTS");
  });

  it("2. releases coupon capacity after payment rejection", async () => {
    await promotionService.createPromotion({
      name: "تخفیف تک‌ظرفیتی قابل آزادسازی",
      benefitType: "fixed_discount",
      benefitValue: 50_000,
      totalUsageLimit: 1,
      code: "RELEASEME",
      active: true,
    });

    const submission = await commerceService.submitCardToCardPayment(
      user1,
      {
        productId: asProductId(productId),
        amount: 150_000,
        couponCode: "RELEASEME",
        trackingNumber: "TRK-REJECT-1",
        sourceCardLast4: "1111",
      },
      "req-reject-1",
    );

    // Admin rejects payment -> cancels redemption
    await commerceStore.updatePayment(asPaymentId(submission.paymentId), {
      status: "admin_rejected",
      rejectionReason: "رسید نامعتبر",
    });
    await promotionService.cancelPromotionRedemption(
      asOrderId(submission.orderId),
      "card_to_card_rejected",
    );

    const memRedemptions = (
      promotionService as unknown as {
        memoryRedemptions: Array<{ orderId: string | null; status: string }>;
      }
    ).memoryRedemptions;
    expect(memRedemptions.find((r) => r.orderId === submission.orderId)?.status).toBe("cancelled");

    // Capacity is released for user 2
    const valAfter = await promotionService.validateCoupon("RELEASEME", user2.userId, [
      { productId, productType: "subscription", price: 200_000 },
    ]);
    expect(valAfter.valid).toBe(true);
  });

  it("3. finalizes redemption as completed when payment is approved", async () => {
    await promotionService.createPromotion({
      name: "تخفیف نهایی‌شونده",
      benefitType: "percentage_discount",
      benefitValue: 25,
      code: "FINAL25",
      active: true,
    });

    const submission = await commerceService.submitCardToCardPayment(
      user1,
      {
        productId: asProductId(productId),
        amount: 150_000,
        couponCode: "FINAL25",
        trackingNumber: "TRK-APPROVE-1",
        sourceCardLast4: "2222",
      },
      "req-approve-1",
    );

    const finalizeResult = await promotionService.finalizePromotionForPaidOrder(
      asOrderId(submission.orderId),
      asPaymentId(submission.paymentId),
    );
    expect(finalizeResult.finalized).toBe(true);

    const memRedemptions = (
      promotionService as unknown as {
        memoryRedemptions: Array<{ orderId: string | null; status: string; completedAt: string | null }>;
      }
    ).memoryRedemptions;
    const redemption = memRedemptions.find((r) => r.orderId === submission.orderId);
    expect(redemption?.status).toBe("completed");
    expect(redemption?.completedAt).not.toBeNull();
  });

  it("4. rolls back order, payment, subscription, and entitlement and cancels redemption when linkRedemptionToOrder fails", async () => {
    await promotionService.createPromotion({
      name: "تخفیف اتمیک",
      benefitType: "fixed_discount",
      benefitValue: 50_000,
      totalUsageLimit: 1,
      code: "ATOMIC1",
      active: true,
    });

    vi.spyOn(promotionService, "linkRedemptionToOrder").mockRejectedValueOnce(
      new Error("simulated_link_failure"),
    );

    await expect(
      commerceService.submitCardToCardPayment(
        user1,
        {
          productId: asProductId(productId),
          amount: 150_000,
          couponCode: "ATOMIC1",
          trackingNumber: "TRK-LINK-FAIL",
          sourceCardLast4: "3333",
        },
        "req-link-fail",
      ),
    ).rejects.toThrow("simulated_link_failure");

    // No orphan order, payment, subscription, or entitlement
    expect(await commerceStore.listOrdersByUser(user1.userId)).toHaveLength(0);
    expect(await commerceStore.findPaymentByTrackingNumber("TRK-LINK-FAIL")).toBeNull();
    expect(await commerceStore.listSubscriptionsByUser(user1.userId)).toHaveLength(0);
    expect(await commerceStore.listActiveEntitlements(user1.userId)).toHaveLength(0);

    // Pending redemption was cancelled so quota is freed
    const memRedemptions = (
      promotionService as unknown as {
        memoryRedemptions: Array<{ status: string }>;
      }
    ).memoryRedemptions;
    expect(memRedemptions).toHaveLength(1);
    expect(memRedemptions[0].status).toBe("cancelled");
  });

  it("5. rolls back order and cancels redemption when payment creation fails", async () => {
    await promotionService.createPromotion({
      name: "تخفیف خطای پرداخت",
      benefitType: "fixed_discount",
      benefitValue: 50_000,
      totalUsageLimit: 1,
      code: "PAYFAIL1",
      active: true,
    });

    vi.spyOn(commerceStore, "createPayment").mockRejectedValueOnce(
      new Error("simulated_payment_insert_failure"),
    );

    await expect(
      commerceService.submitCardToCardPayment(
        user1,
        {
          productId: asProductId(productId),
          amount: 150_000,
          couponCode: "PAYFAIL1",
          trackingNumber: "TRK-PAY-FAIL",
          sourceCardLast4: "4444",
        },
        "req-pay-fail",
      ),
    ).rejects.toThrow("simulated_payment_insert_failure");

    expect(await commerceStore.listOrdersByUser(user1.userId)).toHaveLength(0);
    const memRedemptions = (
      promotionService as unknown as {
        memoryRedemptions: Array<{ status: string }>;
      }
    ).memoryRedemptions;
    expect(memRedemptions).toHaveLength(1);
    expect(memRedemptions[0].status).toBe("cancelled");
  });

  it("6. credits wallet successfully on top-up payment approval", async () => {
    const orderId = asOrderId(randomUUID() as UUID);
    const paymentId = asPaymentId(randomUUID() as UUID);
    seedTopupPayment({ userId: user1.userId, orderId, paymentId, amount: 120_000 });

    const res = await adminService.approvePayment("admin-1", paymentId, {
      actorType: "admin/web",
    });

    expect(res.success).toBe(true);
    expect((await walletStore.findWalletByUserId(user1.userId))?.balance).toBe(120_000);
    expect(mockNotificationService.notifyWalletTopupApproved).toHaveBeenCalledTimes(1);
    expect(emittedAudits.filter((e) => e.action === "payment.approved")).toHaveLength(1);
  });

  it("7. does not swallow walletService.credit failure and recovers cleanly on retry without double charging", async () => {
    const orderId = asOrderId(randomUUID() as UUID);
    const paymentId = asPaymentId(randomUUID() as UUID);
    seedTopupPayment({ userId: user1.userId, orderId, paymentId, amount: 150_000 });

    const creditSpy = vi
      .spyOn(walletService, "credit")
      .mockRejectedValueOnce(new Error("db_connection_lost"));

    // First approval MUST throw instead of silently reporting success
    await expect(
      adminService.approvePayment("admin-1", paymentId, { actorType: "admin/web" }),
    ).rejects.toThrow("شارژ کیف پول با خطا مواجه شد");

    // Wallet was NOT credited yet
    expect((await walletStore.findWalletByUserId(user1.userId))?.balance ?? 0).toBe(0);
    expect(mockNotificationService.notifyWalletTopupApproved).not.toHaveBeenCalled();

    // Retry approval: payment is already admin_approved, so retry MUST complete the missing credit
    const retryRes = await adminService.approvePayment("admin-1", paymentId, {
      actorType: "admin/web",
    });
    expect(retryRes.success).toBe(true);
    expect(creditSpy).toHaveBeenCalledTimes(2);
    expect((await walletStore.findWalletByUserId(user1.userId))?.balance).toBe(150_000);
    expect(mockNotificationService.notifyWalletTopupApproved).toHaveBeenCalledTimes(1);

    const { transactions } = await walletStore.listTransactionsByUserId(user1.userId, 10, 0);
    expect(transactions).toHaveLength(1);
    expect(transactions[0].idempotencyKey).toBe(`wallet-topup:payment:${paymentId}`);
  });

  it("8. prevents double wallet credit on repeated admin approvals", async () => {
    const orderId = asOrderId(randomUUID() as UUID);
    const paymentId = asPaymentId(randomUUID() as UUID);
    seedTopupPayment({ userId: user1.userId, orderId, paymentId, amount: 80_000 });

    await adminService.approvePayment("admin-1", paymentId, { actorType: "admin/web" });
    await adminService.approvePayment("admin-1", paymentId, { actorType: "admin/web" });
    await adminService.approvePayment("admin-2", paymentId, { actorType: "admin/web" });

    expect((await walletStore.findWalletByUserId(user1.userId))?.balance).toBe(80_000);
    const { transactions } = await walletStore.listTransactionsByUserId(user1.userId, 10, 0);
    expect(transactions).toHaveLength(1);
    expect(mockNotificationService.notifyWalletTopupApproved).toHaveBeenCalledTimes(1);
    expect(emittedAudits.filter((e) => e.action === "payment.approved")).toHaveLength(1);
  });

  it("9. allows only one winner when two users concurrently attempt to claim the last coupon slot", async () => {
    await promotionService.createPromotion({
      name: "تخفیف رقابت همزمان",
      benefitType: "fixed_discount",
      benefitValue: 50_000,
      totalUsageLimit: 1,
      code: "RACE1",
      active: true,
    });

    const results = await Promise.allSettled([
      commerceService.submitCardToCardPayment(
        user1,
        {
          productId: asProductId(productId),
          amount: 150_000,
          couponCode: "RACE1",
          trackingNumber: "TRK-RACE-1",
          sourceCardLast4: "5555",
        },
        "req-race-1",
      ),
      commerceService.submitCardToCardPayment(
        user2,
        {
          productId: asProductId(productId),
          amount: 150_000,
          couponCode: "RACE1",
          trackingNumber: "TRK-RACE-2",
          sourceCardLast4: "6666",
        },
        "req-race-2",
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });
});
