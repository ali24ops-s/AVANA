import { describe, it, expect, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import {
  type Actor,
  type CourseId,
  type ProductId,
  type UserId,
  asCourseId,
  asProductId,
  asUserId,
  DomainError,
} from "@avana/domain";
import { InMemoryCommerceStore } from "../modules/commerce/commerce-store.js";
import { CommerceService } from "../modules/commerce/commerce-service.js";
import { EntitlementService } from "../modules/commerce/entitlement-service.js";
import { MockPaymentGateway } from "../modules/commerce/gateway/mock-gateway.js";
import { InMemoryCourseStore } from "../modules/courses/test/in-memory-stores.js";
import {
  InMemoryModuleStore,
  InMemoryLessonStore,
} from "../modules/learning/test/in-memory-stores.js";
import { InMemoryContentPackStore } from "../modules/library/in-memory-stores.js";
import { InMemoryAdminStore } from "../modules/admin/in-memory-stores.js";
import { AdminService } from "../modules/admin/admin-service.js";
import { InMemoryPromotionService } from "../modules/commerce/promotion-service.js";

describe("Card-to-Card Payment System (کارت‌به‌کارت با فعال‌سازی فوری و تأیید نهایی ادمین)", () => {
  let commerceStore: InMemoryCommerceStore;
  let mockGateway: MockPaymentGateway;
  let commerceService: CommerceService;
  let entitlementService: EntitlementService;
  let courseStore: InMemoryCourseStore;
  let moduleStore: InMemoryModuleStore;
  let lessonStore: InMemoryLessonStore;
  let contentPackStore: InMemoryContentPackStore;
  let adminStore: InMemoryAdminStore;
  let adminService: AdminService;
  let promotionService: InMemoryPromotionService;

  const testUser: Actor = {
    userId: asUserId(randomUUID() as any),
    role: "student",
  };

  const adminUser: Actor = {
    userId: asUserId(randomUUID() as any),
    role: "platform_admin",
  };

  const c2cConfig = {
    enabled: true,
    destinationCardNumber: "5894631131738239",
    cardholderName: "علی محمدلو",
    instructions: "لطفاً مبلغ را به شماره کارت فوق واریز کرده و اطلاعات را ثبت کنید.",
  };

  let monthlyPlanId: ProductId;

  beforeEach(async () => {
    commerceStore = new InMemoryCommerceStore();
    mockGateway = new MockPaymentGateway();
    promotionService = new InMemoryPromotionService();
    commerceService = new CommerceService(
      commerceStore,
      mockGateway,
      undefined,
      undefined,
      undefined,
      c2cConfig,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      promotionService as any,
    );

    courseStore = new InMemoryCourseStore();
    moduleStore = new InMemoryModuleStore();
    lessonStore = new InMemoryLessonStore();
    contentPackStore = new InMemoryContentPackStore();

    entitlementService = new EntitlementService({
      commerceStore,
      courseStore,
      moduleStore,
      lessonStore,
      contentPackStore,
    });

    adminStore = new InMemoryAdminStore();
    adminService = new AdminService(adminStore);

    const products = await commerceService.listActiveProducts();
    const monthly = products.find((p) => p.code === "sub_monthly");
    expect(monthly).toBeDefined();
    monthlyPlanId = monthly!.id;
  });

  describe("1. Configuration & Destination Info", () => {
    it("returns destination card information when enabled", () => {
      const info = commerceService.getCardToCardInfo();
      expect(info.enabled).toBe(true);
      expect(info.destinationCardNumber).toBe("5894631131738239");
      expect(info.cardholderName).toBe("علی محمدلو");
      expect(info.instructions).toBeDefined();
    });

    it("blocks card-to-card submission when disabled", async () => {
      const disabledService = new CommerceService(
        commerceStore,
        mockGateway,
        undefined,
        undefined,
        undefined,
        { enabled: false },
      );

      await expect(
        disabledService.submitCardToCardPayment(
          testUser,
          {
            productId: monthlyPlanId,
            amount: 99000,
            trackingNumber: "TRK-123456",
            sourceCardLast4: "1234",
          },
          "req-1",
        ),
      ).rejects.toThrow(DomainError);
    });
  });

  describe("2. Initial Validation & Anti-Fraud Protection", () => {
    it("rejects submission if amount does not match product price", async () => {
      await expect(
        commerceService.submitCardToCardPayment(
          testUser,
          {
            productId: monthlyPlanId,
            amount: 50000, // Invalid amount (product is 99000)
            trackingNumber: "TRK-123456",
            sourceCardLast4: "1234",
          },
          "req-val-1",
        ),
      ).rejects.toThrow("مبلغ واریزی");
    });

    it("rejects invalid source card last 4 digits (must be exactly 4 digits)", async () => {
      await expect(
        commerceService.submitCardToCardPayment(
          testUser,
          {
            productId: monthlyPlanId,
            amount: 99000,
            trackingNumber: "TRK-123456",
            sourceCardLast4: "123", // 3 digits
          },
          "req-val-2",
        ),
      ).rejects.toThrow("۴ رقم آخر کارت مبدأ");

      await expect(
        commerceService.submitCardToCardPayment(
          testUser,
          {
            productId: monthlyPlanId,
            amount: 99000,
            trackingNumber: "TRK-123456",
            sourceCardLast4: "abcd", // non-numeric
          },
          "req-val-3",
        ),
      ).rejects.toThrow("۴ رقم آخر کارت مبدأ");
    });

    it("rejects missing or invalid tracking number", async () => {
      await expect(
        commerceService.submitCardToCardPayment(
          testUser,
          {
            productId: monthlyPlanId,
            amount: 99000,
            trackingNumber: "",
            sourceCardLast4: "1234",
          },
          "req-val-4",
        ),
      ).rejects.toThrow("شماره پیگیری");
    });

    it("prevents multiple concurrent pending card-to-card payments for the same user (Rule #7)", async () => {
      // 1st submission succeeds
      const sub1 = await commerceService.submitCardToCardPayment(
        testUser,
        {
          productId: monthlyPlanId,
          amount: 99000,
          trackingNumber: "TRK-111111",
          sourceCardLast4: "1234",
        },
        "req-conc-1",
      );
      expect(sub1.success).toBe(true);

      // 2nd submission for same user while 1st is still pending_admin_review must be blocked
      await expect(
        commerceService.submitCardToCardPayment(
          testUser,
          {
            productId: monthlyPlanId,
            amount: 99000,
            trackingNumber: "TRK-222222",
            sourceCardLast4: "5678",
          },
          "req-conc-2",
        ),
      ).rejects.toThrow("یک پرداخت کارت‌به‌کارت در حال بررسی دارید");
    });

    it("prevents duplicate payments with composite duplicate check (Rule #6)", async () => {
      const userA: Actor = { userId: asUserId(randomUUID() as any), role: "student" };
      const userB: Actor = { userId: asUserId(randomUUID() as any), role: "student" };

      await commerceService.submitCardToCardPayment(
        userA,
        {
          productId: monthlyPlanId,
          amount: 99000,
          trackingNumber: "TRK-DUP-999",
          sourceCardLast4: "4321",
        },
        "req-dup-1",
      );

      // userB attempts to submit identical tracking number
      await expect(
        commerceService.submitCardToCardPayment(
          userB,
          {
            productId: monthlyPlanId,
            amount: 99000,
            trackingNumber: "TRK-DUP-999",
            sourceCardLast4: "4321",
          },
          "req-dup-2",
        ),
      ).rejects.toThrow("قبلاً");
    });
  });

  describe("3. Instant Activation Flow & Centralized Access Control", () => {
    it("activates subscription immediately upon successful validation and grants full access", async () => {
      // Pre-check: user has no active subscription and no access
      const preSub = await commerceService.getMySubscription(testUser.userId);
      expect(preSub).toBeNull();

      const courseId = asCourseId(randomUUID() as any);
      const preAccess = await entitlementService.checkAccess(testUser, {
        userId: testUser.userId,
        resourceType: "course",
        resourceId: courseId,
      });
      expect(preAccess.granted).toBe(false);

      // Submit Card-to-Card payment
      const result = await commerceService.submitCardToCardPayment(
        testUser,
        {
          productId: monthlyPlanId,
          amount: 99000,
          trackingNumber: "TRK-INSTANT-001",
          sourceCardLast4: "8888",
          payerName: "علی رضایی",
        },
        "req-instant-1",
      );

      expect(result.success).toBe(true);
      expect(result.status).toBe("pending_admin_review");
      expect(result.subscriptionStatus).toBe("active_pending_payment_review");

      // Verify active subscription retrieval returns the active pending subscription
      const activeSub = await commerceService.getMySubscription(testUser.userId);
      expect(activeSub).not.toBeNull();
      expect(activeSub?.status).toBe("active_pending_payment_review");

      // Centralized Entitlement Check: User now has FULL immediate access!
      const postAccess = await entitlementService.checkAccess(testUser, {
        userId: testUser.userId,
        resourceType: "course",
        resourceId: courseId,
      });
      expect(postAccess.granted).toBe(true);
      expect(postAccess.reason).toBe("subscription");
    });
  });

  describe("4. Admin Approval & Idempotency", () => {
    it("approves payment atomically and transitions subscription to active", async () => {
      // Seed memory admin store with a pending payment
      const paymentId = `pay_${Date.now()}`;
      const orderId = `ord_${Date.now()}`;
      const userId = randomUUID();

      adminStore.memoryOrders.push({
        id: orderId,
        orderNumber: "C2C-2026-0001",
        userId,
        userEmail: "student@test.com",
        userName: "Student",
        productId: "prod_sub_monthly",
        productTitle: "اشتراک ۱ ماهه",
        amount: 99000,
        currency: "toman",
        status: "pending",
        createdAt: new Date().toISOString(),
      });

      adminStore.memoryPayments.push({
        id: paymentId,
        orderId,
        orderNumber: "C2C-2026-0001",
        userId,
        userEmail: "student@test.com",
        userName: "Student",
        productTitle: "اشتراک ۱ ماهه",
        amount: 99000,
        currency: "toman",
        gateway: "card_to_card",
        authority: null,
        transactionId: "TRK-ADMIN-APP",
        status: "pending_admin_review",
        trackingNumber: "TRK-ADMIN-APP",
        sourceCardLast4: "1111",
        payerName: "Student Payer",
        receiptUrl: null,
        initialValidationResult: { valid: true },
        rejectionReason: null,
        reviewedAt: null,
        reviewedBy: null,
        paidAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      });

      adminStore.memorySubscriptions.push({
        id: `sub_${Date.now()}`,
        userId,
        userEmail: "student@test.com",
        productId: "prod_sub_monthly",
        productTitle: "اشتراک ۱ ماهه",
        plan: "sub_monthly",
        status: "active_pending_payment_review" as any,
        startedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
        orderId,
        createdAt: new Date().toISOString(),
      });

      // Admin approves
      const approveResult = await adminService.approvePayment(adminUser.userId, paymentId);
      expect(approveResult.success).toBe(true);
      expect(approveResult.payment.status).toBe("admin_approved");

      const order = adminStore.memoryOrders.find((o) => o.id === orderId);
      expect(order?.status).toBe("paid");

      const sub = adminStore.memorySubscriptions.find((s) => s.orderId === orderId);
      expect(sub?.status).toBe("active");

      // Idempotency: Repeating approve returns success
      const repeatApprove = await adminService.approvePayment(adminUser.userId, paymentId);
      expect(repeatApprove.success).toBe(true);
      expect(repeatApprove.message).toContain("قبلاً تأیید شده");
    });
  });

  describe("5. Admin Rejection & Immediate Revocation (Rules #3, #4, #8)", () => {
    it("mandates rejection reason and instantly revokes user access while preserving audit trail", async () => {
      const paymentId = `pay_rej_${Date.now()}`;
      const orderId = `ord_rej_${Date.now()}`;
      const userId = randomUUID();

      adminStore.memoryOrders.push({
        id: orderId,
        orderNumber: "C2C-2026-REJ",
        userId,
        userEmail: "badpayer@test.com",
        userName: "Bad Payer",
        productId: "prod_sub_monthly",
        productTitle: "اشتراک ۱ ماهه",
        amount: 99000,
        currency: "toman",
        status: "pending",
        createdAt: new Date().toISOString(),
      });

      adminStore.memoryPayments.push({
        id: paymentId,
        orderId,
        orderNumber: "C2C-2026-REJ",
        userId,
        userEmail: "badpayer@test.com",
        userName: "Bad Payer",
        productTitle: "اشتراک ۱ ماهه",
        amount: 99000,
        currency: "toman",
        gateway: "card_to_card",
        authority: null,
        transactionId: "TRK-FAKE-999",
        status: "pending_admin_review",
        trackingNumber: "TRK-FAKE-999",
        sourceCardLast4: "9999",
        payerName: "Fake Payer",
        receiptUrl: null,
        initialValidationResult: { valid: true },
        rejectionReason: null,
        reviewedAt: null,
        reviewedBy: null,
        paidAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      });

      adminStore.memorySubscriptions.push({
        id: `sub_rej_${Date.now()}`,
        userId,
        userEmail: "badpayer@test.com",
        productId: "prod_sub_monthly",
        productTitle: "اشتراک ۱ ماهه",
        plan: "sub_monthly",
        status: "active_pending_payment_review" as any,
        startedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
        orderId,
        createdAt: new Date().toISOString(),
      });

      adminStore.memoryEntitlements.push({
        id: `ent_rej_${Date.now()}`,
        userId,
        userEmail: "badpayer@test.com",
        resourceType: "subscription",
        resourceId: null,
        resourceTitle: "اشتراک سراسری آوانا",
        sourceType: "purchase",
        orderId,
        startsAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
        lifetime: false,
        active: true,
        createdAt: new Date().toISOString(),
      });

      // 1. Mandatory rejection reason check
      await expect(
        adminService.rejectPayment(adminUser.userId, paymentId, ""),
      ).rejects.toThrow(DomainError);

      // 2. Reject with reason
      const rejectResult = await adminService.rejectPayment(
        adminUser.userId,
        paymentId,
        "فیش واریزی جعلی است و تراکنش در حساب بانکی یافت نشد.",
      );

      expect(rejectResult.success).toBe(true);
      expect(rejectResult.payment.status).toBe("admin_rejected");
      expect(rejectResult.payment.rejectionReason).toBe(
        "فیش واریزی جعلی است و تراکنش در حساب بانکی یافت نشد.",
      );

      // 3. Verify Order status is cancelled
      const order = adminStore.memoryOrders.find((o) => o.id === orderId);
      expect(order?.status).toBe("cancelled");

      // 4. Verify Subscription status is cancelled_payment_rejected
      const sub = adminStore.memorySubscriptions.find((s) => s.orderId === orderId);
      expect(sub?.status).toBe("cancelled_payment_rejected");

      // 5. Verify Entitlement is expired / inactive (No Hard Delete)
      const ent = adminStore.memoryEntitlements.find((e) => e.orderId === orderId);
      expect(ent?.active).toBe(false);

      // 6. Conflict prevention: Trying to approve an already rejected payment fails
      await expect(
        adminService.approvePayment(adminUser.userId, paymentId),
      ).rejects.toThrow(DomainError);

      // 7. Idempotency: Repeating reject returns success
      const repeatReject = await adminService.rejectPayment(
        adminUser.userId,
        paymentId,
        "تکرار رد",
      );
      expect(repeatReject.success).toBe(true);
    });
  });

  describe("6. Card-to-Card Payment with Promotion Codes", () => {
    it("successfully applies coupon discount, links redemption to real orderId, and activates entitlement", async () => {
      // 25% discount on monthly plan (199k)
      const monthlyProduct = await commerceStore.findProductById(monthlyPlanId);
      expect(monthlyProduct).toBeDefined();
      const originalPrice = monthlyProduct!.price;

      await promotionService.createPromotion({
        name: "تخفیف ۲۵٪ کارت به کارت",
        benefitType: "percentage_discount",
        benefitValue: 25,
        totalUsageLimit: 5,
        code: "C2C25",
        active: true,
      });

      const discountedPrice = Math.round(originalPrice * 0.75);

      const result = await commerceService.submitCardToCardPayment(
        testUser,
        {
          productId: monthlyPlanId,
          amount: discountedPrice,
          trackingNumber: "TRK-PROMO-SUCCESS-1",
          sourceCardLast4: "1234",
          couponCode: "C2C25",
        },
        "req-promo-1",
      );

      expect(result.success).toBe(true);
      expect(result.orderId).toBeDefined();

      // Check that redemption exists and is linked to the REAL orderId
      const red = promotionService.memoryRedemptions.find(
        (r) => r.orderId === result.orderId,
      );
      expect(red).toBeDefined();
      expect(red?.orderId).toBe(result.orderId);
      expect(red?.orderId).not.toBe("00000000-0000-0000-0000-000000000000");
      expect(red?.status).toBe("pending");

      // Verify entitlement was granted
      const accessCheck = await entitlementService.checkAccess(testUser, {
        userId: testUser.userId,
        resourceType: "course",
        resourceId: asCourseId(randomUUID()),
      });
      expect(accessCheck.granted).toBe(true);
      expect(accessCheck.reason).toBe("subscription");
    });

    it("rejects card-to-card submission when amount does not match discounted price and releases reservation", async () => {
      await promotionService.createPromotion({
        name: "تخفیف کارت به کارت آزمایشی",
        benefitType: "fixed_discount",
        benefitValue: 50_000,
        totalUsageLimit: 1,
        code: "DISC50K",
        active: true,
      });

      // Submit with full price instead of discounted price
      const monthlyProduct = await commerceStore.findProductById(monthlyPlanId);
      const originalPrice = monthlyProduct!.price;

      await expect(
        commerceService.submitCardToCardPayment(
          testUser,
          {
            productId: monthlyPlanId,
            amount: originalPrice, // Wrong! Should be originalPrice - 50k
            trackingNumber: "TRK-WRONG-AMT-1",
            sourceCardLast4: "1234",
            couponCode: "DISC50K",
          },
          "req-wrong-amt",
        ),
      ).rejects.toThrow("مطابقت ندارد");

      // Reservation must have been cancelled
      const red = promotionService.memoryRedemptions.find(
        (r) => r.userId === testUser.userId,
      );
      expect(red?.status).toBe("cancelled");
    });

    it("rejects invalid or expired coupon code with bad_request without throwing 500", async () => {
      await expect(
        commerceService.submitCardToCardPayment(
          testUser,
          {
            productId: monthlyPlanId,
            amount: 199_000,
            trackingNumber: "TRK-INVALID-COUPON",
            sourceCardLast4: "1234",
            couponCode: "DOES_NOT_EXIST",
          },
          "req-invalid-code",
        ),
      ).rejects.toThrow(DomainError);
    });
  });

  describe("7. Defensive Digit Normalization & Persian/Arabic Equivalence", () => {
    it("accepts Persian digits for tracking number and card last 4, normalizing them to ASCII", async () => {
      const monthlyProduct = await commerceStore.findProductById(monthlyPlanId);
      const price = monthlyProduct!.price;

      const newUser: Actor = {
        userId: asUserId(randomUUID() as any),
        role: "student",
      };

      const result = await commerceService.submitCardToCardPayment(
        newUser,
        {
          productId: monthlyPlanId,
          amount: price,
          // Persian digits
          trackingNumber: "۱۲۳۴۵۶۷۸",
          sourceCardLast4: "۹۸۷۶",
        },
        "req-persian-digits",
      );

      expect(result.success).toBe(true);
      expect(result.subscriptionStatus).toBe("active_pending_payment_review");

      // Verify payment was stored with normalized ASCII digits
      const stored = await commerceStore.findPaymentById(result.paymentId);
      expect(stored?.trackingNumber).toBe("12345678");
      expect(stored?.sourceCardLast4).toBe("9876");
    });

    it("accepts Arabic digits for tracking number and card last 4, normalizing them to ASCII", async () => {
      const monthlyProduct = await commerceStore.findProductById(monthlyPlanId);
      const price = monthlyProduct!.price;

      const newUser: Actor = {
        userId: asUserId(randomUUID() as any),
        role: "student",
      };

      const result = await commerceService.submitCardToCardPayment(
        newUser,
        {
          productId: monthlyPlanId,
          amount: price,
          // Arabic digits
          trackingNumber: "٩٨٧٦٥٤٣٢",
          sourceCardLast4: "١٢٣٤",
        },
        "req-arabic-digits",
      );

      expect(result.success).toBe(true);
      const stored = await commerceStore.findPaymentById(result.paymentId);
      expect(stored?.trackingNumber).toBe("98765432");
      expect(stored?.sourceCardLast4).toBe("1234");
    });

    it("prevents duplicate payments across Persian and English digit representations", async () => {
      const monthlyProduct = await commerceStore.findProductById(monthlyPlanId);
      const price = monthlyProduct!.price;

      const user1: Actor = {
        userId: asUserId(randomUUID() as any),
        role: "student",
      };
      const user2: Actor = {
        userId: asUserId(randomUUID() as any),
        role: "student",
      };

      // User 1 submits with Persian digits
      await commerceService.submitCardToCardPayment(
        user1,
        {
          productId: monthlyPlanId,
          amount: price,
          trackingNumber: "۵۵۶۶۷۷۸۸",
          sourceCardLast4: "۴۴۳۳",
        },
        "req-dup-1",
      );

      // User 2 tries to submit with English digits of the same tracking number and card
      await expect(
        commerceService.submitCardToCardPayment(
          user2,
          {
            productId: monthlyPlanId,
            amount: price,
            trackingNumber: "55667788",
            sourceCardLast4: "4433",
          },
          "req-dup-2",
        ),
      ).rejects.toThrow("این پرداخت با این مشخصات و شماره پیگیری قبلاً در سیستم ثبت شده است.");
    });

    it("completes payment without coupon code using full price", async () => {
      const monthlyProduct = await commerceStore.findProductById(monthlyPlanId);
      const price = monthlyProduct!.price;

      const newUser: Actor = {
        userId: asUserId(randomUUID() as any),
        role: "student",
      };

      const result = await commerceService.submitCardToCardPayment(
        newUser,
        {
          productId: monthlyPlanId,
          amount: price,
          trackingNumber: "TRK-NO-COUPON-BACKEND",
          sourceCardLast4: "5566",
          couponCode: undefined,
        },
        "req-no-coupon-test",
      );

      expect(result.success).toBe(true);
      expect(result.subscriptionStatus).toBe("active_pending_payment_review");
    });

    it("accepts pasted SMS text only and extracts tracking/last4 best-effort while saving sanitized text", async () => {
      const monthlyProduct = await commerceStore.findProductById(monthlyPlanId);
      const price = monthlyProduct!.price;

      const newUser: Actor = {
        userId: asUserId(randomUUID() as any),
        role: "student",
      };

      const result = await commerceService.submitCardToCardPayment(
        newUser,
        {
          productId: monthlyPlanId,
          amount: price,
          rawPaymentText:
            "بانک ملت\nبرداشت از: 6037991234564321\nمبلغ: 99,000 تومان\nشماره پیگیری: 987654321",
        },
        "req-paste-only-1",
      );

      expect(result.success).toBe(true);
      const savedPayment = await commerceStore.findPaymentById(result.paymentId);
      expect(savedPayment?.trackingNumber).toBe("987654321");
      expect(savedPayment?.sourceCardLast4).toBe("4321");
      expect(
        (savedPayment?.initialValidationResult as any)?.paymentExtraction?.sanitizedPaymentText,
      ).toContain("**** **** **** 4321");
    });

    it("accepts unstructured pasted text without tracking number or card last 4", async () => {
      const monthlyProduct = await commerceStore.findProductById(monthlyPlanId);
      const price = monthlyProduct!.price;

      const newUser: Actor = {
        userId: asUserId(randomUUID() as any),
        role: "student",
      };

      const result = await commerceService.submitCardToCardPayment(
        newUser,
        {
          productId: monthlyPlanId,
          amount: price,
          rawPaymentText: "سلام مبلغ را همین الان از همراه بانک واریز کردم",
        },
        "req-paste-unstructured-1",
      );

      expect(result.success).toBe(true);
      const savedPayment = await commerceStore.findPaymentById(result.paymentId);
      expect(savedPayment?.trackingNumber).toBeNull();
      expect(savedPayment?.sourceCardLast4).toBeNull();
      expect(
        (savedPayment?.initialValidationResult as any)?.paymentExtraction?.sanitizedPaymentText,
      ).toContain("همراه بانک");
    });

    it("accepts receipt image only without text, tracking number, or card last 4", async () => {
      const monthlyProduct = await commerceStore.findProductById(monthlyPlanId);
      const price = monthlyProduct!.price;
      const userUuid = randomUUID();

      const newUser: Actor = {
        userId: asUserId(userUuid as any),
        role: "student",
      };

      const receiptStorageKey = `receipts/${userUuid}/${randomUUID()}.jpg`;
      const result = await commerceService.submitCardToCardPayment(
        newUser,
        {
          productId: monthlyPlanId,
          amount: price,
          receiptUrl: `/v1/commerce/receipts/${encodeURIComponent(receiptStorageKey)}`,
        },
        "req-receipt-only-1",
      );

      expect(result.success).toBe(true);
      const savedPayment = await commerceStore.findPaymentById(result.paymentId);
      expect(savedPayment?.trackingNumber).toBeNull();
      expect(savedPayment?.sourceCardLast4).toBeNull();
      expect(savedPayment?.receiptUrl).toBe(
        `/v1/commerce/receipts/${encodeURIComponent(receiptStorageKey)}`,
      );
    });
  });
});
