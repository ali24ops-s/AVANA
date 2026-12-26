import { describe, it, expect, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import {
  type Actor,
  type ProductRecord,
  type UUID,
  asPaymentId,
  asProductId,
  asUserId,
} from "@avana/domain";
import { InMemoryCommerceStore } from "../modules/commerce/commerce-store.js";
import {
  CommerceService,
  evaluateReceiptAmountCheck,
} from "../modules/commerce/commerce-service.js";
import {
  InMemoryPromotionService,
  PromotionService,
} from "../modules/commerce/promotion-service.js";
import { InMemoryWalletStore } from "../modules/wallet/wallet-store.js";
import { WalletService } from "../modules/wallet/wallet-service.js";
import { MockPaymentGateway } from "../modules/commerce/gateway/mock-gateway.js";

function makeProduct(overrides: Partial<ProductRecord> & { id: string }): ProductRecord {
  const now = new Date().toISOString();
  return {
    code: `prod_${overrides.id.slice(0, 8)}`,
    type: "subscription",
    title: "اشتراک ویژه تست فاز ۳",
    description: "تست فاز ۳",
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
    ...overrides,
    id: asProductId(overrides.id),
  };
}

describe("Phase 3: 100% Free Order & Receipt Amount Matching Suite", () => {
  let commerceStore: InMemoryCommerceStore;
  let walletStore: InMemoryWalletStore;
  let walletService: WalletService;
  let promotionService: InMemoryPromotionService;
  let commerceService: CommerceService;

  const subProductId = "aaaaaaaa-1111-4111-8111-111111111111";
  const topupProductId = "44444444-4444-4444-8444-444444444444";

  const user1: Actor = { userId: asUserId(randomUUID() as UUID), role: "student" };
  const user2: Actor = { userId: asUserId(randomUUID() as UUID), role: "student" };

  beforeEach(async () => {
    commerceStore = new InMemoryCommerceStore();
    walletStore = new InMemoryWalletStore();
    walletService = new WalletService(walletStore);
    promotionService = new InMemoryPromotionService(undefined, walletService);

    await commerceStore.createProduct(makeProduct({ id: subProductId, price: 200_000 }));
    await commerceStore.createProduct(
      makeProduct({
        id: topupProductId,
        code: "wallet_topup_phase3",
        type: "wallet_topup",
        title: "شارژ کیف پول",
        price: 0,
        targetType: "wallet",
        durationDays: null,
      }),
    );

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
  });

  describe("1. 100% Coupon Free Order Completion", () => {
    it("completes order atomically with active subscription, coupon_free payment, completed redemption, and zero wallet tx", async () => {
      await promotionService.createPromotion({
        name: "تخفیف ۱۰۰ درصد تست",
        benefitType: "percentage_discount",
        benefitValue: 100,
        totalUsageLimit: 1,
        perUserUsageLimit: 1,
        code: "FREE100",
        active: true,
      });

      const res = await commerceService.completeFreeOrder(
        user1,
        { productId: asProductId(subProductId), couponCode: "FREE100" },
        "req-free-1",
      );

      expect(res.success).toBe(true);
      expect(res.status).toBe("paid");
      expect(res.subscriptionStatus).toBe("active");

      const orders = await commerceStore.listOrdersByUser(user1.userId);
      expect(orders).toHaveLength(1);
      expect(orders[0].status).toBe("paid");
      expect(orders[0].amount).toBe(0);
      expect((orders[0].metadata as Record<string, unknown>).originalAmount).toBe(200_000);
      expect((orders[0].metadata as Record<string, unknown>).discountAmount).toBe(200_000);

      const payment = await commerceStore.findPaymentById(asPaymentId(res.paymentId));
      expect(payment?.gateway).toBe("coupon_free");
      expect(payment?.status).toBe("paid");
      expect(payment?.amount).toBe(0);
      expect(payment?.receiptUrl).toBeNull();
      expect(payment?.trackingNumber).toBeNull();

      // Zero wallet transactions must ever be created for a free order
      const { transactions } = await walletStore.listTransactionsByUserId(user1.userId, 10, 0);
      expect(transactions).toHaveLength(0);

      // Redemption is finalized as completed
      const memRedemptions = (
        promotionService as unknown as {
          memoryRedemptions: Array<{ orderId: string | null; status: string }>;
        }
      ).memoryRedemptions;
      expect(memRedemptions[0].orderId).toBe(res.orderId);
      expect(memRedemptions[0].status).toBe("completed");

      // Reusing the 1-use coupon must be rejected
      await expect(
        commerceService.completeFreeOrder(
          user1,
          { productId: asProductId(subProductId), couponCode: "FREE100" },
          "req-free-reuse",
        ),
      ).rejects.toThrow();
    });

    it("rejects free order without coupon, with expired coupon, with partial coupon, and for wallet_topup", async () => {
      await promotionService.createPromotion({
        name: "تخفیف ۵۰ درصد",
        benefitType: "percentage_discount",
        benefitValue: 50,
        code: "HALF50",
        active: true,
      });

      await promotionService.createPromotion({
        name: "منقضی شده",
        benefitType: "percentage_discount",
        benefitValue: 100,
        endsAt: new Date(Date.now() - 60_000).toISOString(),
        code: "EXPIRED100",
        active: true,
      });

      // Empty coupon
      await expect(
        commerceService.completeFreeOrder(
          user1,
          { productId: asProductId(subProductId), couponCode: "" },
          "req-empty",
        ),
      ).rejects.toThrow();

      // Partial coupon (payableAmount = 100,000 != 0)
      await expect(
        commerceService.completeFreeOrder(
          user1,
          { productId: asProductId(subProductId), couponCode: "HALF50" },
          "req-partial",
        ),
      ).rejects.toThrow("تخفیف ۱۰۰ درصدی نیست");

      // Expired 100% coupon
      await expect(
        commerceService.completeFreeOrder(
          user1,
          { productId: asProductId(subProductId), couponCode: "EXPIRED100" },
          "req-expired",
        ),
      ).rejects.toThrow();

      // Wallet top-up forbidden
      await expect(
        commerceService.completeFreeOrder(
          user1,
          { productId: asProductId(topupProductId), couponCode: "HALF50" },
          "req-topup",
        ),
      ).rejects.toThrow();
    });

    it("allows only one winner when two users concurrently claim the last 100% coupon slot", async () => {
      await promotionService.createPromotion({
        name: "رقابت ۱۰۰ درصدی",
        benefitType: "percentage_discount",
        benefitValue: 100,
        totalUsageLimit: 1,
        code: "FREE_RACE",
        active: true,
      });

      const results = await Promise.allSettled([
        commerceService.completeFreeOrder(
          user1,
          { productId: asProductId(subProductId), couponCode: "FREE_RACE" },
          "req-race-1",
        ),
        commerceService.completeFreeOrder(
          user2,
          { productId: asProductId(subProductId), couponCode: "FREE_RACE" },
          "req-race-2",
        ),
      ]);

      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    });

    it("replays same result on repeated/concurrent completeFreeOrder with same idempotencyKey and rejects reuse for different product", async () => {
      const otherProductId = "bbbbbbbb-2222-4222-8222-222222222222";
      await commerceStore.createProduct(makeProduct({ id: otherProductId, price: 300_000 }));

      await promotionService.createPromotion({
        name: "کوپن ۱۰۰ درصدی نامحدود",
        benefitType: "percentage_discount",
        benefitValue: 100,
        code: "FREE_IDEMP",
        active: true,
      });

      const [r1, r2] = await Promise.all([
        commerceService.completeFreeOrder(
          user1,
          {
            productId: asProductId(subProductId),
            couponCode: "FREE_IDEMP",
            idempotencyKey: "checkout-op-100",
          },
          "req-idemp-1",
        ),
        commerceService.completeFreeOrder(
          user1,
          {
            productId: asProductId(subProductId),
            couponCode: "FREE_IDEMP",
            idempotencyKey: "checkout-op-100",
          },
          "req-idemp-2",
        ),
      ]);

      expect(r1.orderId).toBe(r2.orderId);
      expect(r1.paymentId).toBe(r2.paymentId);
      expect(await commerceStore.listOrdersByUser(user1.userId)).toHaveLength(1);
      expect(await commerceStore.listSubscriptionsByUser(user1.userId)).toHaveLength(1);

      // Reusing the same idempotency key for a DIFFERENT product must fail with conflict
      await expect(
        commerceService.completeFreeOrder(
          user1,
          {
            productId: asProductId(otherProductId),
            couponCode: "FREE_IDEMP",
            idempotencyKey: "checkout-op-100",
          },
          "req-idemp-mismatch",
        ),
      ).rejects.toThrow("محصول یا کد تخفیف دیگری");
    });

    it("rolls back order, payment, subscription, and cancels redemption when entitlement grant fails", async () => {
      await promotionService.createPromotion({
        name: "کوپن تست rollback",
        benefitType: "percentage_discount",
        benefitValue: 100,
        totalUsageLimit: 1,
        code: "FREE_ROLLBACK",
        active: true,
      });

      const origGrant = commerceStore.grantEntitlement.bind(commerceStore);
      commerceStore.grantEntitlement = async () => {
        throw new Error("simulated_entitlement_failure");
      };

      try {
        await expect(
          commerceService.completeFreeOrder(
            user1,
            { productId: asProductId(subProductId), couponCode: "FREE_ROLLBACK" },
            "req-rollback",
          ),
        ).rejects.toThrow("simulated_entitlement_failure");
      } finally {
        commerceStore.grantEntitlement = origGrant;
      }

      expect(await commerceStore.listOrdersByUser(user1.userId)).toHaveLength(0);
      expect(await commerceStore.listSubscriptionsByUser(user1.userId)).toHaveLength(0);
      const memRedemptions = (
        promotionService as unknown as {
          memoryRedemptions: Array<{ status: string }>;
        }
      ).memoryRedemptions;
      expect(memRedemptions[0].status).toBe("cancelled");
    });
  });

  describe("2. Real Receipt Amount Matching (Advisory, Never Auto-Rejects)", () => {
    it("classifies matched, mismatch, unknown, and insufficient_info accurately", () => {
      expect(
        evaluateReceiptAmountCheck({
          rawPaymentText: "مبلغ: 150.000 تومان\nشماره پیگیری: 123456",
          expectedAmount: 150_000,
        }),
      ).toMatchObject({
        status: "matched",
        expectedAmount: 150_000,
        extractedAmount: 150_000,
        difference: 0,
        amountMatched: true,
      });

      expect(
        evaluateReceiptAmountCheck({
          rawPaymentText: "مبلغ: ١٤٠٬٠٠٠ تومان\nشماره پیگیری: 123456",
          expectedAmount: 150_000,
        }),
      ).toMatchObject({
        status: "mismatch",
        expectedAmount: 150_000,
        extractedAmount: 140_000,
        difference: -10_000,
        amountMatched: false,
      });

      expect(
        evaluateReceiptAmountCheck({
          rawPaymentText: "تراکنش با شماره پیگیری 99887766 انجام شد",
          expectedAmount: 150_000,
        }),
      ).toMatchObject({
        status: "unknown",
        expectedAmount: 150_000,
        extractedAmount: null,
        difference: null,
        amountMatched: null,
      });

      expect(
        evaluateReceiptAmountCheck({
          rawPaymentText: "",
          expectedAmount: 150_000,
        }),
      ).toMatchObject({
        status: "insufficient_info",
        expectedAmount: 150_000,
        extractedAmount: null,
        difference: null,
        amountMatched: null,
      });

      // Multi-amount ambiguous SMS must return unknown (never matched)
      expect(
        evaluateReceiptAmountCheck({
          rawPaymentText: "۱۰۰٬۰۰۰ تومان\n۱۵۰٬۰۰۰ تومان",
          expectedAmount: 150_000,
        }),
      ).toMatchObject({
        status: "unknown",
        ambiguous: true,
        amountMatched: null,
      });

      // Missing explicit currency unit marks unitInferred: true
      expect(
        evaluateReceiptAmountCheck({
          rawPaymentText: "مبلغ: 150000\nشماره پیگیری: 123456",
          expectedAmount: 150_000,
        }),
      ).toMatchObject({
        status: "matched",
        currency: "toman",
        unitInferred: true,
        amountMatched: true,
      });

      // Fee + balance + transfer amount selects transfer amount accurately
      expect(
        evaluateReceiptAmountCheck({
          rawPaymentText: "کارمزد: ۶۰۰ تومان\nمبلغ: ۱۵۰٬۰۰۰ تومان\nمانده: ۵٬۰۰۰٬۰۰۰ تومان",
          expectedAmount: 150_000,
        }),
      ).toMatchObject({
        status: "matched",
        extractedAmount: 150_000,
        currency: "toman",
        amountMatched: true,
      });
    });

    it("stores mismatch warning and pricing breakdown WITHOUT auto-rejecting partial-discount C2C payment", async () => {
      await promotionService.createPromotion({
        name: "تخفیف ۵۰ هزار تومانی",
        benefitType: "fixed_discount",
        benefitValue: 50_000,
        code: "DISC50K",
        active: true,
      });

      const sub = await commerceService.submitCardToCardPayment(
        user1,
        {
          productId: asProductId(subProductId),
          amount: 150_000,
          couponCode: "DISC50K",
          trackingNumber: "TRK-MATCH-MISMATCH",
          sourceCardLast4: "4321",
          rawPaymentText: "مبلغ: 120.000 تومان\nشماره پیگیری: TRK-MATCH-MISMATCH",
        },
        "req-mismatch",
      );

      // Must NOT auto-reject: stays pending_admin_review with explicit warning
      expect(sub.status).toBe("pending_admin_review");

      const payment = await commerceStore.findPaymentById(asPaymentId(sub.paymentId));
      const validation = payment?.initialValidationResult as {
        amountMatched?: boolean | null;
        amountCheck?: {
          status?: string;
          expectedAmount?: number;
          extractedAmount?: number | null;
          difference?: number | null;
        };
        pricing?: {
          originalAmount?: number;
          discountAmount?: number;
          payableAmount?: number;
          couponCode?: string | null;
        };
      };

      expect(validation.amountMatched).toBe(false);
      expect(validation.amountCheck?.status).toBe("mismatch");
      expect(validation.amountCheck?.expectedAmount).toBe(150_000);
      expect(validation.amountCheck?.extractedAmount).toBe(120_000);
      expect(validation.amountCheck?.difference).toBe(-30_000);
      expect(validation.pricing).toEqual({
        originalAmount: 200_000,
        discountAmount: 50_000,
        payableAmount: 150_000,
        couponCode: "DISC50K",
      });
    });
  });
});
