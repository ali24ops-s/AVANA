/**
 * CommerceService — Order Lifecycle, Payment Processing, and Entitlement Grants.
 *
 * Implements:
 * 1. Product catalog reads
 * 2. Idempotent checkout initialization
 * 3. Robust transaction verification with payment gateways (ZarinPal & Mock)
 * 4. Atomic entitlement and subscription provisioning
 * 5. Complete idempotency under concurrent verifies, network retries, and page refreshes.
 */

import { randomUUID } from "node:crypto";
import {
  type Actor,
  type EntitlementResourceType,
  type OrderId,
  type OrderRecord,
  type PaymentId,
  type PaymentRecord,
  type ProductId,
  type ProductRecord,
  type UserId,
  type UserSubscriptionId,
  type UserEntitlementRecord,
  type UserSubscriptionRecord,
  type CardToCardPaymentInput,
  type CardToCardInfoResponse,
  type CardToCardSubmissionResult,
  DomainError,
  asOrderId,
  asPaymentId,
  asUserEntitlementId,
  asUserSubscriptionId,
  calculateSubscriptionExpiry,
  generateOrderNumber,
  sanitizePaymentText,
  extractPaymentInfoFromRules,
  calculateSpecialExamPrice,
  type SubscriptionCreditBonusesConfig,
  normalizePersianDigits,
  toPersianDigits,
} from "@avana/domain";
import type { CommerceStore } from "./commerce-store.js";
import type { PaymentGateway } from "./gateway/types.js";
import type { NotificationService } from "../notifications/notification-service.js";
import type { UserStore } from "../identity/user-store.js";
import type { AuditService } from "../../observability/audit-service.js";
import type { ContentPackStore } from "../library/library-store.js";
import type { LessonStore } from "../learning/learning-store.js";
import type { StudyService } from "../study/study-service.js";
import type { WalletService } from "../wallet/wallet-service.js";
import type { PromotionService } from "./promotion-service.js";
import { grantSubscriptionActivationGiftIfEligible } from "./subscription-gift-helper.js";
import {
  type Ga4MeasurementProtocolService,
  dispatchOrderGa4Purchase,
} from "../observability/ga4-measurement-protocol.js";
import {
  MAX_PAYMENT_TEXT_LENGTH,
  buildReceiptUrl,
  parseReceiptUrl,
} from "./receipt-security.js";

export interface CheckoutInput {
  productId: ProductId;
  callbackUrl: string;
  gateway?: string;
  couponCode?: string;
  metadata?: Record<string, unknown>;
  analytics?: Record<string, unknown>;
}


export interface CheckoutResponse {
  order_id: OrderId;
  payment_id: PaymentId;
  payment_url: string;
  authority: string;
  attempt_id?: string;
  attempt?: unknown;
  questions?: unknown[];
}

export interface VerifyPaymentInput {
  authority: string;
  status?: string; // e.g. 'OK' or 'NOK' from gateway redirect query
}

export interface VerifyPaymentResponse {
  success: boolean;
  order_id?: OrderId;
  payment_id?: PaymentId;
  transaction_id?: string;
  error_message?: string;
  entitlement?: {
    resource_type: string;
    resource_id: string | null;
    expires_at: string | null;
  };
  subscription?: {
    id: string;
    expires_at: string;
  };
  attempt_id?: string;
}

export interface CommercePaymentOptions {
  onlinePaymentEnabled?: boolean;
  mockPaymentEnabled?: boolean;
}

export type ReceiptAmountMatchStatus =
  | "matched"
  | "mismatch"
  | "unknown"
  | "insufficient_info";

export interface ReceiptAmountCheckResult {
  status: ReceiptAmountMatchStatus;
  expectedAmount: number;
  extractedAmount: number | null;
  difference: number | null;
  currency: "toman" | "rial" | null;
  amountMatched: boolean | null;
  unitInferred?: boolean;
  ambiguous?: boolean;
}

/**
 * Evaluates extracted receipt amount against server-authoritative expected payable amount.
 * Strictly advisory (never auto-rejects a payment).
 */
export function evaluateReceiptAmountCheck(params: {
  rawPaymentText?: string;
  expectedAmount: number;
  destinationCardNumber?: string;
}): ReceiptAmountCheckResult {
  const { rawPaymentText, expectedAmount, destinationCardNumber } = params;
  const trimmed = rawPaymentText?.trim() ?? "";

  if (!trimmed) {
    return {
      status: "insufficient_info",
      expectedAmount,
      extractedAmount: null,
      difference: null,
      currency: null,
      amountMatched: null,
    };
  }

  const extracted = extractPaymentInfoFromRules(trimmed, {
    expectedAmount,
    destinationCardNumber,
  });

  if (extracted.data.ambiguousAmount) {
    return {
      status: "unknown",
      expectedAmount,
      extractedAmount: null,
      difference: null,
      currency: null,
      amountMatched: null,
      ambiguous: true,
    };
  }

  if (extracted.data.amount === null) {
    return {
      status: "unknown",
      expectedAmount,
      extractedAmount: null,
      difference: null,
      currency: extracted.data.currency,
      amountMatched: null,
    };
  }

  const difference = extracted.data.amount - expectedAmount;
  const unitInferred = extracted.data.unitInferred === true;

  if (difference === 0) {
    return {
      status: "matched",
      expectedAmount,
      extractedAmount: extracted.data.amount,
      difference: 0,
      currency: extracted.data.currency,
      amountMatched: true,
      ...(unitInferred ? { unitInferred: true } : {}),
    };
  }

  return {
    status: "mismatch",
    expectedAmount,
    extractedAmount: extracted.data.amount,
    difference,
    currency: extracted.data.currency,
    amountMatched: false,
    ...(unitInferred ? { unitInferred: true } : {}),
  };
}

export class CommerceService {
  private readonly inFlightFreeOrders = new Map<
    string,
    Promise<CardToCardSubmissionResult>
  >();

  constructor(
    private readonly store: CommerceStore,
    private readonly gateway: PaymentGateway,
    private readonly userStore?: UserStore,
    private readonly auditService?: AuditService,
    private readonly contentPackStore?: ContentPackStore,
    private readonly cardToCardConfig?: CardToCardInfoResponse,
    private readonly lessonStore?: LessonStore,
    private readonly paymentOptions?: CommercePaymentOptions,
    private readonly studyService?: StudyService,
    private readonly notificationService?: NotificationService,
    private readonly walletService?: WalletService,
    private readonly subscriptionCreditBonusesProvider?: () => Promise<SubscriptionCreditBonusesConfig>,
    private readonly promotionService?: PromotionService,
    _referralService?: import("../referral/referral-service.js").ReferralService,
    private readonly ga4Service?: Ga4MeasurementProtocolService,
  ) {}


  /**
   * List all sellable active products.
   */
  async listActiveProducts(): Promise<ProductRecord[]> {
    return this.store.listActiveProducts();
  }

  /**
   * Get product by ID.
   */
  async getProduct(productId: ProductId): Promise<ProductRecord> {
    const product = await this.store.findProductById(productId);
    if (!product || !product.active || product.deletedAt !== null) {
      throw new DomainError("not_found", "محصول یافت نشد یا غیرفعال است.");
    }
    return product;
  }

  /**
   * Initiate a checkout order and payment request.
   */
  async checkout(
    actor: Actor,
    input: CheckoutInput,
    requestId: string,
  ): Promise<CheckoutResponse> {
    // 0. Enforce Payment Method Availability & Globally Disable Mock Gateway
    const requestedGateway = input.gateway ?? this.gateway.gatewayName;
    if (requestedGateway === "mock" && !this.paymentOptions?.mockPaymentEnabled) {
      throw new DomainError(
        "bad_request",
        "درگاه پرداخت آزمایشی (Mock) غیرفعال است.",
      );
    }
    if (requestedGateway !== "wallet") {
      if (
        !this.paymentOptions?.onlinePaymentEnabled ||
        this.gateway.enabled === false
      ) {
        throw new DomainError(
          "bad_request",
          "درگاه پرداخت آنلاین در حال حاضر در دسترس نیست (به‌زودی). لطفاً از روش کارت‌به‌کارت استفاده کنید.",
        );
      }
    }

    // 1. Fetch & validate product
    const product = await this.getProduct(input.productId);
    if (!product.active || product.price <= 0) {
      throw new DomainError(
        "bad_request",
        "این محصول در حال حاضر فعال یا قابل خرید نیست.",
      );
    }

    // 1.2 Validate special exam pricing (questionCount * 500)
    if (product.type === "special_exam") {
      const qCount = Number((product.metadata as any)?.questionCount) || 20;
      const expectedPrice = calculateSpecialExamPrice(qCount);
      if (product.price !== expectedPrice) {
        throw new DomainError(
          "bad_request",
          `قیمت آزمون ویژه (${product.price} تومان) با فرمول قیمت‌گذاری (${expectedPrice} تومان برای ${qCount} سؤال) مطابقت ندارد.`,
        );
      }
    }

    // 1.5 Validate target Content Pack if product targets a content pack
    if (product.targetType === "content_pack" && product.targetId) {
      if (this.contentPackStore) {
        const pack = await this.contentPackStore.findById(product.targetId as any);
        if (
          !pack ||
          pack.status !== "published" ||
          pack.deletedAt !== null ||
          pack.metadata.accessType !== "paid"
        ) {
          throw new DomainError(
            "bad_request",
            "این بسته آموزشی در حال حاضر منتشر نشده یا قابل خرید نیست.",
          );
        }
      }
    }

    // 1.6 Validate target Content/Lesson if product targets a lesson
    if (product.targetType === "content" && product.targetId) {
      if (this.lessonStore) {
        const lesson = await this.lessonStore.findById(product.targetId as any);
        if (
          !lesson ||
          lesson.publicationStatus !== "published" ||
          lesson.deletedAt !== null
        ) {
          throw new DomainError(
            "bad_request",
            "این محتوای آموزشی در حال حاضر منتشر نشده یا قابل خرید نیست.",
          );
        }
      }
    }

    // 2. Resolve user info
    let userEmail = "student@avana.ir";
    if (this.userStore) {
      const user = await this.userStore.findById(actor.userId);
      if (user) {
        userEmail = user.email;
      }
    }

    let payableAmount = product.price;
    let promoEvalResult: any = null;

    if (input.couponCode) {
      if (product.type === "wallet_topup") {
        throw new DomainError(
          "bad_request",
          "امکان استفاده از کد تخفیف برای شارژ کیف پول وجود ندارد.",
        );
      }
      if (this.promotionService) {
        promoEvalResult = await this.promotionService.evaluateAndReservePromotion({
          userId: actor.userId,
          code: input.couponCode,
          orderAmount: product.price,
          productId: product.id,
          productType: product.type,
        });
        payableAmount = promoEvalResult.payableAmount;
      }
    }

    try {
    const now = new Date().toISOString();
    const orderId = asOrderId(randomUUID());
    const paymentId = asPaymentId(randomUUID());
    const orderNumber = generateOrderNumber();

    const orderMetadata: Record<string, unknown> = {
      ...(input.metadata ?? {}),
      ...(input.analytics ? { analytics: input.analytics } : {}),
    };

    if (promoEvalResult) {
      orderMetadata.couponCode = input.couponCode;
      orderMetadata.promotionId = promoEvalResult.promotionId;
      orderMetadata.redemptionId = promoEvalResult.redemptionId;
      orderMetadata.discountAmount = promoEvalResult.discountAmount;
      orderMetadata.cashbackAmount = promoEvalResult.cashbackAmount;
      orderMetadata.benefitType = promoEvalResult.benefitType;
      orderMetadata.benefitValue = promoEvalResult.benefitValue;
      orderMetadata.originalAmount = product.price;
    }

    // -------------------------------------------------------------------------
    // Wallet Payment Flow (Direct Atomic Debit + Fulfillment)
    // -------------------------------------------------------------------------
    if (requestedGateway === "wallet") {
      if (!this.walletService) {
        throw new DomainError(
          "bad_request",
          "سرویس کیف پول پیکربندی نشده است.",
        );
      }

      // 1. Create Pending Order Record
      const orderRecord: OrderRecord = {
        id: orderId,
        userId: actor.userId,
        productId: product.id,
        orderNumber,
        amount: payableAmount,
        currency: product.currency,
        status: "pending",
        metadata: orderMetadata,
        createdAt: now,
        updatedAt: now,
      };
      await this.store.createOrder(orderRecord);

      if (promoEvalResult && this.promotionService) {
        await this.promotionService.linkRedemptionToOrder(promoEvalResult.redemptionId, orderId);
      }

      // 2. Create Pending Payment Record
      const paymentRecord: PaymentRecord = {
        id: paymentId,
        orderId,
        userId: actor.userId,
        amount: payableAmount,
        currency: product.currency,
        gateway: "wallet",
        authority: `wallet_${orderId}`,
        transactionId: null,
        status: "pending",
        idempotencyKey: `pay_${orderId}`,
        rawCallbackMetadata: null,
        paidAt: null,
        createdAt: now,
        updatedAt: now,
      };
      await this.store.createPayment(paymentRecord);

      // 3. Atomically debit user's wallet
      const debitResult = await this.walletService.debit({
        userId: actor.userId,
        amount: payableAmount,
        source: product.type === "special_exam" ? "special_exam_purchase" : "content_generation",
        referenceType: "order",
        referenceId: orderId,
        idempotencyKey: `special-exam-debit:${orderId}`,
        metadata: {
          orderId,
          productId: product.id,
          productType: product.type,
          productTitle: product.title,
        },
      });

      // 4. Fulfill product (Special Exam Attempt & Entitlement creation)
      let attemptResult: { attempt: any; questions: any[] } | undefined;

      if (product.type === "special_exam") {
        if (this.studyService) {
          try {
            attemptResult = await this.studyService.createSpecialExamAttempt(
              actor,
              (product.metadata?.organizationId as string) || "00000000-0000-0000-0000-000000000001",
              product,
              orderId,
            );
          } catch (attemptErr) {
            // Auto-refund with idempotency key on failure
            try {
              await this.walletService.refund({
                userId: actor.userId,
                amount: payableAmount,
                source: "special_exam_refund",
                referenceType: "order",
                referenceId: orderId,
                idempotencyKey: `special-exam-refund:${orderId}`,
                metadata: {
                  orderId,
                  productId: product.id,
                  reason: "attempt_creation_failed",
                  error: String(attemptErr),
                },
              });
            } catch (refundErr) {
              process.stderr.write(
                `[COMMERCE] Failed to refund wallet debit for order ${orderId}: ${String(refundErr)}\n`,
              );
            }
            await this.store.updateOrderStatus(orderId, "failed");
            await this.store.updatePayment(paymentId, { status: "failed" });
            throw attemptErr;
          }
        }
      }

      let entitlementResourceType: EntitlementResourceType = "course";
      let entitlementResourceId: string | null = product.targetId ?? null;
      let entitlementExpiresAt: string | null = product.durationDays
        ? new Date(Date.now() + product.durationDays * 86400000).toISOString()
        : null;

      if (product.type === "special_exam") {
        entitlementResourceType = "special_exam";
        entitlementResourceId = attemptResult?.attempt?.id ?? null;
        entitlementExpiresAt = null;
      }

      const entitlementToCreate: UserEntitlementRecord = {
        id: asUserEntitlementId(randomUUID()),
        userId: actor.userId,
        resourceType: entitlementResourceType,
        resourceId: entitlementResourceId,
        sourceType: "purchase",
        orderId,
        startsAt: now,
        expiresAt: entitlementExpiresAt,
        createdAt: now,
        updatedAt: now,
      };

      // 5. Complete payment transaction atomically in store
      await this.store.completePaymentTransaction({
        paymentId,
        orderId,
        transactionId: debitResult.transaction.id,
        paidAt: now,
        rawMetadata: { walletTransactionId: debitResult.transaction.id },
        entitlementToCreate,
      });

      if (this.notificationService) {
        void this.notificationService.notifyPurchaseCompleted(actor.userId, {
          paymentId,
          orderId,
          productTitle: product.title,
          productType: product.type,
          targetId: product.targetId,
        });
      }

      if (this.auditService) {
        await this.auditService.emit([
          {
            actorId: actor.userId,
            organizationId: null,
            action: "payment.completed",
            entityType: "order",
            entityId: orderId,
            createdAt: now,
            details: {
              paymentId,
              orderId,
              productId: product.id,
              productTitle: product.title,
              productType: product.type,
              amount: payableAmount,
              gateway: "wallet",
              transactionId: debitResult.transaction.id,
              attemptId: attemptResult?.attempt?.id,
              userId: actor.userId,
            },
          },
        ]);
      }

      return {
        order_id: orderId,
        payment_id: paymentId,
        payment_url: "",
        authority: `wallet_${orderId}`,
        attempt_id: attemptResult?.attempt?.id,
        attempt: attemptResult?.attempt,
        questions: attemptResult?.questions,
      };
    }

    // 3. Create Pending Order Record (Gateway / IPG flow)
    const orderRecord: OrderRecord = {
      id: orderId,
      userId: actor.userId,
      productId: product.id,
      orderNumber,
      amount: payableAmount,
      currency: product.currency,
      status: "pending",
      metadata: orderMetadata,
      createdAt: now,
      updatedAt: now,
    };

    const createdOrder = await this.store.createOrder(orderRecord);

    if (promoEvalResult && this.promotionService) {
      await this.promotionService.linkRedemptionToOrder(promoEvalResult.redemptionId, orderId);
    }

    // 4. Create Pending Payment Record
    const paymentRecord: PaymentRecord = {
      id: paymentId,
      orderId: createdOrder.id,
      userId: actor.userId,
      amount: payableAmount,
      currency: product.currency,
      gateway: input.gateway ?? this.gateway.gatewayName,
      authority: null,
      transactionId: null,
      status: "pending",
      idempotencyKey: `pay_${orderId}`,
      rawCallbackMetadata: null,
      paidAt: null,
      createdAt: now,
      updatedAt: now,
    };

    await this.store.createPayment(paymentRecord);

    // 5. Request payment initiation from gateway
    const gatewayResult = await this.gateway.requestPayment({
      order: createdOrder,
      user: {
        userId: actor.userId,
        email: userEmail,
      },
      callbackUrl: input.callbackUrl,
    });

    // 6. Update payment with authority
    await this.store.updatePayment(paymentId, {
      authority: gatewayResult.authority,
    });

    if (this.auditService) {
      await this.auditService.emit([
        {
          actorId: actor.userId,
          organizationId: null,
          action: "payment.initiated",
          entityType: "order",
          entityId: orderId,
          createdAt: now,
          details: {
            productId: product.id,
            amount: payableAmount,
            originalAmount: product.price,
            couponCode: input.couponCode,
            currency: product.currency,
            authority: gatewayResult.authority,
            requestId,
          },
        },
      ]);
    }

      return {
        order_id: orderId,
        payment_id: paymentId,
        payment_url: gatewayResult.redirectUrl,
        authority: gatewayResult.authority,
      };
    } catch (err) {
      if (promoEvalResult && this.promotionService) {
        await this.promotionService.cancelPromotionRedemptionById?.(
          promoEvalResult.redemptionId,
          "initiate_payment_failed",
        ).catch(() => {});
      }
      throw err;
    }
  }

  /**
   * Idempotently verifies a payment callback and provisions entitlements.
   */
  async verifyPayment(
    input: VerifyPaymentInput,
    requestId: string,
  ): Promise<VerifyPaymentResponse> {
    if (!input.authority) {
      throw new DomainError("bad_request", "شناسه تراکنش (Authority) الزامی است.");
    }

    // 1. Lookup payment by authority
    const payment = await this.store.findPaymentByAuthority(input.authority);
    if (!payment) {
      throw new DomainError("not_found", "تراکنش پرداخت یافت نشد.");
    }

    const order = await this.store.findOrderById(payment.orderId);
    if (!order) {
      throw new DomainError("not_found", "سفارش مرتبط یافت نشد.");
    }

    // 1.5 Enforce Mock Gateway & Online Payment Disablement
    const isMockAuthority = input.authority.startsWith("mock_");
    const isMockGateway =
      payment.gateway === "mock" || this.gateway.gatewayName === "mock";
    if (
      (isMockAuthority || isMockGateway) &&
      !this.paymentOptions?.mockPaymentEnabled
    ) {
      await this.store.updatePayment(payment.id, {
        status: "failed",
        rawCallbackMetadata: { reason: "mock_gateway_disabled" },
      });
      await this.store.updateOrderStatus(order.id, "failed");
      return {
        success: false,
        order_id: order.id,
        payment_id: payment.id,
        error_message: "درگاه پرداخت آزمایشی (Mock) غیرفعال است.",
      };
    }

    if (
      !this.paymentOptions?.onlinePaymentEnabled ||
      this.gateway.enabled === false
    ) {
      await this.store.updatePayment(payment.id, {
        status: "failed",
        rawCallbackMetadata: { reason: "online_gateway_disabled" },
      });
      await this.store.updateOrderStatus(order.id, "failed");
      if (this.notificationService) {
        void this.notificationService.notifyPaymentFailed(payment.userId, {
          paymentId: payment.id,
          orderId: order.id,
          reason: "درگاه پرداخت آنلاین در حال حاضر در دسترس نیست.",
        });
      }
      return {
        success: false,
        order_id: order.id,
        payment_id: payment.id,
        error_message:
          "درگاه پرداخت آنلاین در حال حاضر در دسترس نیست (به‌زودی).",
      };
    }

    // 2. Check Idempotency: If already paid, return existing state immediately
    if (payment.status === "paid" && order.status === "paid") {
      const activeEntitlements = await this.store.listActiveEntitlements(
        payment.userId,
      );
      const activeSub = await this.store.findActiveSubscription(payment.userId);

      const orderEntitlement =
        activeEntitlements.find((e) => e.orderId === order.id) ??
        activeEntitlements[0];

      const attemptId =
        orderEntitlement?.resourceType === "special_exam"
          ? (orderEntitlement.resourceId ?? undefined)
          : undefined;

      return {
        success: true,
        order_id: order.id,
        payment_id: payment.id,
        transaction_id: payment.transactionId ?? undefined,
        entitlement: orderEntitlement
          ? {
              resource_type: orderEntitlement.resourceType,
              resource_id: orderEntitlement.resourceId,
              expires_at: orderEntitlement.expiresAt,
            }
          : undefined,
        subscription: activeSub
          ? {
              id: activeSub.id,
              expires_at: activeSub.expiresAt,
            }
          : undefined,
        attempt_id: attemptId,
      };
    }

    // 3. Check if user or gateway canceled
    if (input.status === "NOK") {
      await this.store.updatePayment(payment.id, { status: "cancelled" });
      await this.store.updateOrderStatus(order.id, "cancelled");
      if (this.promotionService) {
        try {
          await this.promotionService.cancelPromotionRedemption(order.id, "payment_failed");
        } catch {}
      }
      if (this.notificationService) {
        void this.notificationService.notifyPaymentFailed(payment.userId, {
          paymentId: payment.id,
          orderId: order.id,
          reason: "پرداخت توسط کاربر یا درگاه لغو شد.",
        });
      }
      return {
        success: false,
        order_id: order.id,
        payment_id: payment.id,
        error_message: "پرداخت توسط کاربر یا درگاه لغو شد.",
      };
    }

    // 4. Call Gateway Verification
    const verifyResult = await this.gateway.verifyPayment({
      authority: input.authority,
      amount: payment.amount,
    });

    if (!verifyResult.success || !verifyResult.transactionId) {
      await this.store.updatePayment(payment.id, {
        status: "failed",
        rawCallbackMetadata: verifyResult.rawResponse,
      });
      await this.store.updateOrderStatus(order.id, "failed");
      if (this.promotionService) {
        try {
          await this.promotionService.cancelPromotionRedemption(order.id, "payment_failed");
        } catch {}
      }

      if (this.notificationService) {
        void this.notificationService.notifyPaymentFailed(payment.userId, {
          paymentId: payment.id,
          orderId: order.id,
          reason: verifyResult.errorMessage || "تایید تراکنش با خطا مواجه شد.",
        });
      }

      return {
        success: false,
        order_id: order.id,
        payment_id: payment.id,
        error_message: verifyResult.errorMessage || "تایید تراکنش با خطا مواجه شد.",
      };
    }

    // 5. Fetch Product to determine entitlement grant specifications
    const product = await this.store.findProductById(order.productId);
    if (!product) {
      throw new DomainError("not_found", "محصول سفارش یافت نشد.");
    }

    const now = new Date();
    const paidAt = now.toISOString();

    let subscriptionToCreate: UserSubscriptionRecord | undefined;
    let entitlementExpiresAt: string | null = null;
    let entitlementResourceType: EntitlementResourceType = "subscription";
    let entitlementResourceId: string | null = null;

    if (product.type === "subscription") {
      const durationDays = product.durationDays ?? 30;
      // If user already has an active subscription, extend from existing expiresAt
      const existingSub = await this.store.findActiveSubscription(
        order.userId,
        now,
      );
      const baseDate =
        existingSub && new Date(existingSub.expiresAt).getTime() > now.getTime()
          ? new Date(existingSub.expiresAt)
          : now;

      const expiryDate = calculateSubscriptionExpiry(baseDate, durationDays);
      entitlementExpiresAt = expiryDate.toISOString();
      entitlementResourceType = "subscription";
      entitlementResourceId = null;

      subscriptionToCreate = {
        id: asUserSubscriptionId(randomUUID()),
        userId: order.userId,
        productId: product.id,
        orderId: order.id,
        status: "active",
        startedAt: paidAt,
        expiresAt: entitlementExpiresAt,
        createdAt: paidAt,
        updatedAt: paidAt,
      };
    } else if (product.type === "content_pack") {
      entitlementResourceType = "content_pack";
      entitlementResourceId = product.targetId;
      entitlementExpiresAt = null; // Lifetime Ownership
    } else if (product.type === "course") {
      entitlementResourceType = "course";
      const actualCourseId = (product.metadata as any)?.courseId ?? product.targetId;
      entitlementResourceId = actualCourseId;
      entitlementExpiresAt = null; // Lifetime Ownership
    } else if (product.type === "content") {
      entitlementResourceType = "content";
      entitlementResourceId = product.targetId;
      entitlementExpiresAt = null; // Lifetime Ownership
    } else if (product.type === "special_exam") {
      entitlementResourceType = "special_exam";
      if (this.studyService) {
        const attemptResult = await this.studyService.createSpecialExamAttempt(
          { userId: order.userId, role: "student" } as Actor,
          (product.metadata?.organizationId as string) || "00000000-0000-0000-0000-000000000001",
          product,
          order.id,
        );
        entitlementResourceId = attemptResult.attempt.id;
      }
      entitlementExpiresAt = null; // Lifetime Ownership
    }

    const entitlementToCreate: UserEntitlementRecord = {
      id: asUserEntitlementId(randomUUID()),
      userId: order.userId,
      resourceType: entitlementResourceType,
      resourceId: entitlementResourceId,
      sourceType: "purchase",
      orderId: order.id,
      startsAt: paidAt,
      expiresAt: entitlementExpiresAt,
      createdAt: paidAt,
      updatedAt: paidAt,
    };

    // 6. Complete transaction atomically
    const completed = await this.store.completePaymentTransaction({
      paymentId: payment.id,
      orderId: order.id,
      transactionId: verifyResult.transactionId,
      paidAt,
      rawMetadata: verifyResult.rawResponse,
      subscriptionToCreate,
      entitlementToCreate,
    });

    if (this.notificationService) {
      void this.notificationService.notifyPurchaseCompleted(order.userId, {
        paymentId: payment.id,
        orderId: order.id,
        productTitle: product.title,
        productType: product.type,
        targetId: product.targetId,
      });
    }

    if (this.ga4Service) {
      void dispatchOrderGa4Purchase({
        orderId: order.id,
        store: this.store,
        ga4Service: this.ga4Service,
      });
    }


    if (this.auditService) {
      await this.auditService.emit([
        {
          actorId: order.userId,
          organizationId: null,
          action: "payment.completed",
          entityType: "payment",
          entityId: payment.id,
          createdAt: paidAt,
          details: {
            paymentId: payment.id,
            orderId: order.id,
            productId: product.id,
            productTitle: product.title,
            productType: product.type,
            amount: payment.amount,
            gateway: payment.gateway,
            transactionId: verifyResult.transactionId,
            resourceType: entitlementResourceType,
            resourceId: entitlementResourceId,
            expiresAt: entitlementExpiresAt,
            requestId,
            userId: order.userId,
          },
        },
      ]);
    }

    // 7. Grant Subscription Gift Credit if applicable (First successful subscription purchase only)
    if (
      completed.subscription &&
      product.type === "subscription" &&
      this.walletService
    ) {
      try {
        await grantSubscriptionActivationGiftIfEligible({
          userId: order.userId,
          orderId: order.id,
          subscriptionId: completed.subscription.id,
          product,
          paymentId: payment.id,
          commerceStore: this.store,
          walletService: this.walletService,
          getBonusesConfig: this.subscriptionCreditBonusesProvider,
          grantedAt: paidAt,
        });
      } catch {
        // Handled silently to prevent failing payment fulfillment response if already paid
      }
    }

    // 8. Finalize Promotion Redemption if applicable
    if (this.promotionService) {
      try {
        await this.promotionService.finalizePromotionForPaidOrder(order.id, payment.id);
      } catch (promoErr) {
        process.stderr.write(
          `[COMMERCE] Failed to finalize promotion for order ${order.id}, payment ${payment.id}: ${String(promoErr)}\n`,
        );
      }
    }

    return {
      success: true,
      order_id: completed.order.id,
      payment_id: completed.payment.id,
      transaction_id: completed.payment.transactionId ?? undefined,
      entitlement: {
        resource_type: completed.entitlement.resourceType,
        resource_id: completed.entitlement.resourceId,
        expires_at: completed.entitlement.expiresAt,
      },
      subscription: completed.subscription
        ? {
            id: completed.subscription.id,
            expires_at: completed.subscription.expiresAt,
          }
        : undefined,
      attempt_id:
        completed.entitlement.resourceType === "special_exam"
          ? (completed.entitlement.resourceId ?? undefined)
          : undefined,
    };
  }

  /**
   * Get Card-to-Card destination info and availability.
   */
  getCardToCardInfo(): CardToCardInfoResponse {
    return {
      enabled: this.cardToCardConfig?.enabled ?? true,
      destinationCardNumber:
        this.cardToCardConfig?.destinationCardNumber ?? "5894631131738239",
      cardholderName: this.cardToCardConfig?.cardholderName ?? "",
      instructions:
        this.cardToCardConfig?.instructions ??
        "لطفاً مبلغ دقیق را به شماره کارت فوق واریز کرده و سپس اطلاعات پرداخت را ثبت نمایید. سفارش شما پس از بررسی و تأیید نهایی فعال خواهد شد.",
    };
  }

  /**
   * Submit Card-to-Card payment with initial validation and instant subscription activation.
   */
  async submitCardToCardPayment(
    actor: Actor,
    input: CardToCardPaymentInput,
    requestId: string,
  ): Promise<CardToCardSubmissionResult> {
    // 1. Check if card-to-card is enabled
    const c2cInfo = this.getCardToCardInfo();
    if (!c2cInfo.enabled) {
      throw new DomainError(
        "bad_request",
        "روش پرداخت کارت‌به‌کارت در حال حاضر فعال نیست.",
      );
    }

    // 2. Fetch & validate product
    const product = await this.getProduct(input.productId);

    // 2.1 Validate target Content Pack if product targets a content pack
    if (product.targetType === "content_pack" && product.targetId && this.contentPackStore) {
      const pack = await this.contentPackStore.findById(product.targetId as any);
      if (
        !pack ||
        pack.status !== "published" ||
        pack.deletedAt !== null ||
        pack.metadata.accessType !== "paid"
      ) {
        throw new DomainError(
          "bad_request",
          "این بسته آموزشی در حال حاضر منتشر نشده یا قابل خرید نیست.",
        );
      }
    }

    // 2.2 Validate target Content/Lesson if product targets a lesson
    if (product.targetType === "content" && product.targetId && this.lessonStore) {
      const lesson = await this.lessonStore.findById(product.targetId as any);
      if (
        !lesson ||
        lesson.publicationStatus !== "published" ||
        lesson.deletedAt !== null
      ) {
        throw new DomainError(
          "bad_request",
          "این محتوای آموزشی در حال حاضر منتشر نشده یا قابل خرید نیست.",
        );
      }
    }

    // 2.3 Validate special exam pricing (questionCount * 500)
    if (product.type === "special_exam") {
      const qCount = Number((product.metadata as any)?.questionCount) || 20;
      const expectedPrice = calculateSpecialExamPrice(qCount);
      if (product.price !== expectedPrice) {
        throw new DomainError(
          "bad_request",
          `قیمت آزمون ویژه (${product.price} تومان) با فرمول قیمت‌گذاری (${expectedPrice} تومان برای ${qCount} سؤال) مطابقت ندارد.`,
        );
      }
    }

    // 3. Validate Amount & Coupon
    let payableAmount = product.price;
    let promoEvalResult: any = null;

    if (input.couponCode) {
      if (product.type === "wallet_topup") {
        throw new DomainError(
          "bad_request",
          "امکان استفاده از کد تخفیف برای شارژ کیف پول وجود ندارد.",
        );
      }
      if (this.promotionService) {
        promoEvalResult = await this.promotionService.evaluateAndReservePromotion({
          userId: actor.userId,
          code: input.couponCode,
          orderAmount: product.price,
          productId: product.id,
          productType: product.type,
        });
        payableAmount = promoEvalResult.payableAmount;
      }
    }

    try {
    if (product.type === "wallet_topup") {
      payableAmount = input.amount;
      if (!input.amount || !Number.isInteger(input.amount) || input.amount <= 0) {
        throw new DomainError(
          "bad_request",
          "مبلغ شارژ کیف پول باید یک عدد صحیح مثبت به تومان باشد.",
        );
      }
      if (input.amount < 10_000) {
        throw new DomainError(
          "bad_request",
          "حداقل مبلغ شارژ کیف پول ۱۰,۰۰۰ تومان است.",
        );
      }

      // Auto-evaluate and reserve the single best active wallet top-up cashback campaign
      if (this.promotionService?.evaluateAndReserveAutoWalletTopupCashback) {
        promoEvalResult =
          await this.promotionService.evaluateAndReserveAutoWalletTopupCashback({
            userId: actor.userId,
            orderAmount: payableAmount,
            productId: product.id,
            productType: product.type,
          });
      }
    } else {
      if (
        !input.amount ||
        !Number.isInteger(input.amount) ||
        input.amount !== payableAmount
      ) {
        throw new DomainError(
          "bad_request",
          `مبلغ واریزی (${input.amount?.toLocaleString("fa-IR") ?? 0} تومان) با مبلغ پلن انتخابی پس از تخفیف (${payableAmount.toLocaleString("fa-IR")} تومان) مطابقت ندارد.`,
        );
      }
    }

    // 4. Validate raw payment text length consistently with extraction endpoint
    let trimmedRawPaymentText: string | undefined;
    if (input.rawPaymentText !== undefined && input.rawPaymentText !== null) {
      if (typeof input.rawPaymentText !== "string") {
        throw new DomainError("bad_request", "متن فیش بانکی نامعتبر است.");
      }
      const trimmed = input.rawPaymentText.trim();
      if (trimmed.length > MAX_PAYMENT_TEXT_LENGTH) {
        throw new DomainError(
          "bad_request",
          `متن فیش بانکی بیش از حد مجاز (حداکثر ${MAX_PAYMENT_TEXT_LENGTH} کاراکتر) طولانی است.`,
        );
      }
      if (trimmed.length > 0) {
        trimmedRawPaymentText = trimmed;
      }
    }

    const hasReceiptUrlInput =
      typeof input.receiptUrl === "string" && input.receiptUrl.trim().length > 0;
    const hasEvidence = Boolean(trimmedRawPaymentText || hasReceiptUrlInput);

    // 4.5 Best-effort rule extraction from pasted text when structured fields are omitted
    const ruleExtracted = trimmedRawPaymentText
      ? extractPaymentInfoFromRules(trimmedRawPaymentText, {
          expectedAmount: payableAmount,
          destinationCardNumber: c2cInfo.destinationCardNumber,
        })
      : null;

    // 5. Validate Tracking Number & Source Card Last 4 Digits
    // - Required when neither pasted text nor receipt image is supplied (legacy direct input).
    // - Optional when pasted text and/or receipt image is supplied; strictly validated if explicitly passed.
    const rawTrackInput =
      input.trackingNumber !== undefined && input.trackingNumber !== null
        ? String(input.trackingNumber)
        : "";
    const explicitTracking = rawTrackInput
      ? normalizePersianDigits(rawTrackInput).trim()
      : "";
    const extractedTrackingCandidate = ruleExtracted?.data.trackingNumber
      ? normalizePersianDigits(String(ruleExtracted.data.trackingNumber)).trim()
      : "";
    const trackingNumber: string | null = explicitTracking
      ? explicitTracking
      : extractedTrackingCandidate.length >= 3
        ? extractedTrackingCandidate
        : null;

    if (!hasEvidence) {
      if (!trackingNumber || trackingNumber.length < 3) {
        throw new DomainError(
          "bad_request",
          "شماره پیگیری / شماره ارجاع بانکی الزامی و نامعتبر است.",
        );
      }
    } else if (explicitTracking && explicitTracking.length < 3) {
      throw new DomainError(
        "bad_request",
        "شماره پیگیری / شماره ارجاع بانکی الزامی و نامعتبر است.",
      );
    }

    const rawLast4Input =
      input.sourceCardLast4 !== undefined && input.sourceCardLast4 !== null
        ? String(input.sourceCardLast4)
        : "";
    const explicitLast4 = rawLast4Input
      ? normalizePersianDigits(rawLast4Input).replace(/\D/g, "").slice(0, 4)
      : "";
    const extractedLast4Candidate = ruleExtracted?.data.sourceCardLast4
      ? normalizePersianDigits(String(ruleExtracted.data.sourceCardLast4))
          .replace(/\D/g, "")
          .slice(0, 4)
      : "";
    const sourceCardLast4: string | null = explicitLast4
      ? explicitLast4
      : /^\d{4}$/.test(extractedLast4Candidate)
        ? extractedLast4Candidate
        : null;

    if (!hasEvidence) {
      if (!sourceCardLast4 || !/^\d{4}$/.test(sourceCardLast4)) {
        throw new DomainError(
          "bad_request",
          "۴ رقم آخر کارت مبدأ باید دقیقاً ۴ رقم عددی باشد.",
        );
      }
    } else if (explicitLast4 && !/^\d{4}$/.test(explicitLast4)) {
      throw new DomainError(
        "bad_request",
        "۴ رقم آخر کارت مبدأ باید دقیقاً ۴ رقم عددی باشد.",
      );
    }

    const resolvedPayerName =
      input.payerName?.trim() || ruleExtracted?.data.payerName?.trim() || null;
    const resolvedPaymentDate =
      input.paymentDate?.trim() || ruleExtracted?.data.paymentDate?.trim() || undefined;

    // 5.6 Validate receipt URL ownership, storage origin, and non-reuse
    let canonicalReceiptUrl: string | null = null;
    if (input.receiptUrl !== undefined && input.receiptUrl !== null) {
      const trimmedReceiptUrl = String(input.receiptUrl).trim();
      if (trimmedReceiptUrl.length > 0) {
        const parsedReceipt = parseReceiptUrl(trimmedReceiptUrl);
        if (!parsedReceipt) {
          throw new DomainError(
            "bad_request",
            "آدرس تصویر فیش واریزی نامعتبر است.",
          );
        }
        if (
          actor.role !== "platform_admin" &&
          (!parsedReceipt.ownerUserId ||
            parsedReceipt.ownerUserId !== actor.userId.toLowerCase())
        ) {
          throw new DomainError(
            "forbidden",
            "شما اجازه استفاده از این تصویر فیش پرداخت را ندارید.",
          );
        }
        const existingReceiptPayment =
          await this.store.findPaymentByReceiptUrl(parsedReceipt.storageKey);
        if (existingReceiptPayment) {
          throw new DomainError(
            "conflict",
            "این تصویر فیش قبلاً برای پرداخت دیگری استفاده شده است.",
          );
        }
        canonicalReceiptUrl = buildReceiptUrl(parsedReceipt.storageKey);
      }
    }

    // 6. Anti-Fraud Rule #7: Prevent multiple concurrent pending payments for the same user
    const pendingC2C = await this.store.findPendingCardToCardPaymentByUser(
      actor.userId,
    );
    if (pendingC2C) {
      throw new DomainError(
        "conflict",
        "شما یک پرداخت کارت‌به‌کارت در حال بررسی دارید. لطفاً تا مشخص شدن وضعیت آن صبور باشید.",
      );
    }

    // 7. Anti-Fraud Rule #6: Composite Duplicate Detection (when tracking number is available)
    const paymentId = asPaymentId(randomUUID());
    let paymentIdempotencyKey = `pay_c2c_payment:${paymentId}`;

    if (trackingNumber) {
      const trackingNumberPersian = toPersianDigits(trackingNumber);

      if (sourceCardLast4) {
        const sourceCardLast4Persian = toPersianDigits(sourceCardLast4);
        let duplicatePayment = await this.store.findDuplicateCardToCardPayment({
          trackingNumber,
          amount: input.amount,
          sourceCardLast4,
        });
        if (
          !duplicatePayment &&
          (trackingNumber !== trackingNumberPersian ||
            sourceCardLast4 !== sourceCardLast4Persian)
        ) {
          duplicatePayment = await this.store.findDuplicateCardToCardPayment({
            trackingNumber: trackingNumberPersian,
            amount: input.amount,
            sourceCardLast4: sourceCardLast4Persian,
          });
        }
        if (duplicatePayment) {
          throw new DomainError(
            "conflict",
            "این پرداخت با این مشخصات و شماره پیگیری قبلاً در سیستم ثبت شده است.",
          );
        }
      }

      // Global tracking number check for active (non-rejected/non-failed/non-cancelled) payments
      // (check both ASCII and Persian equivalents)
      let existingByTracking =
        await this.store.findActivePaymentByTrackingNumber(trackingNumber);
      if (!existingByTracking && trackingNumber !== trackingNumberPersian) {
        existingByTracking =
          await this.store.findActivePaymentByTrackingNumber(trackingNumberPersian);
      }
      if (existingByTracking) {
        throw new DomainError(
          "conflict",
          "این شماره پیگیری قبلاً برای پرداخت دیگری استفاده شده است.",
        );
      }

      // Compute deterministic idempotency key:
      // - First attempt uses legacy format `pay_c2c_${trackingNumber}`
      // - Resubmissions after admin_rejected/failed/cancelled use `pay_c2c_${trackingNumber}:retry:${count + 1}`
      //   so two concurrent resubmissions still collide on the UNIQUE constraint!
      const priorAttemptsAscii =
        await this.store.countPaymentsByTrackingNumber(trackingNumber);
      const priorAttemptsPersian =
        trackingNumber !== trackingNumberPersian
          ? await this.store.countPaymentsByTrackingNumber(trackingNumberPersian)
          : 0;
      const totalPriorAttempts = priorAttemptsAscii + priorAttemptsPersian;
      paymentIdempotencyKey =
        totalPriorAttempts === 0
          ? `pay_c2c_${trackingNumber}`
          : `pay_c2c_${trackingNumber}:retry:${totalPriorAttempts + 1}`;
    }

    // 8. Prepare IDs and Expiration
    const now = new Date();
    const nowIso = now.toISOString();
    const orderId = asOrderId(randomUUID());
    const entitlementId = asUserEntitlementId(randomUUID());
    const orderNumber = generateOrderNumber("C2C");

    let subscriptionRecord: UserSubscriptionRecord | undefined;
    let entitlementResourceType: EntitlementResourceType = "subscription";
    let entitlementResourceId: string | null = null;
    let entitlementExpiresAt: string | null = null;
    let subscriptionId: UserSubscriptionId | undefined;

    if (product.type === "subscription") {
      subscriptionId = asUserSubscriptionId(randomUUID());
      const durationDays = product.durationDays ?? 30;
      const existingSub = await this.store.findActiveSubscription(
        actor.userId,
        now,
      );
      const baseDate =
        existingSub && new Date(existingSub.expiresAt).getTime() > now.getTime()
          ? new Date(existingSub.expiresAt)
          : now;
      entitlementExpiresAt = calculateSubscriptionExpiry(
        baseDate,
        durationDays,
      ).toISOString();

      subscriptionRecord = {
        id: subscriptionId,
        userId: actor.userId,
        productId: product.id,
        orderId,
        status: "active_pending_payment_review",
        startedAt: nowIso,
        expiresAt: entitlementExpiresAt,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      entitlementResourceType = "subscription";
      entitlementResourceId = null;
    } else if (product.type === "content_pack") {
      entitlementResourceType = "content_pack";
      entitlementResourceId = product.targetId;
      entitlementExpiresAt = null;
    } else if (product.type === "course") {
      entitlementResourceType = "course";
      entitlementResourceId = product.targetId;
      entitlementExpiresAt = null;
    } else if (product.type === "content") {
      entitlementResourceType = "content";
      entitlementResourceId = product.targetId;
    } else if (product.type === "special_exam") {
      entitlementResourceType = "special_exam";
      entitlementResourceId = null;
      entitlementExpiresAt = null;
    }

    const orderRecord: OrderRecord = {
      id: orderId,
      userId: actor.userId,
      productId: product.id,
      orderNumber,
      amount: payableAmount,
      currency: product.currency,
      status: "pending",
      metadata: {
        method: "card_to_card",
        trackingNumber,
        sourceCardLast4,
        payerName: resolvedPayerName,
        type: product.type,
        ...(input.analytics ? { analytics: input.analytics } : {}),
        ...(promoEvalResult ? {
          couponCode: input.couponCode ?? null,
          triggerType: input.couponCode ? "coupon" : "auto",
          promotionId: promoEvalResult.promotionId,
          redemptionId: promoEvalResult.redemptionId,
          discountAmount: promoEvalResult.discountAmount,
          cashbackAmount: promoEvalResult.cashbackAmount,
          benefitType: promoEvalResult.benefitType,
          benefitValue: promoEvalResult.benefitValue,
          originalAmount: product.type === "wallet_topup" ? payableAmount : product.price,
        } : {}),
      },
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const paymentRecord: PaymentRecord = {
      id: paymentId,
      orderId,
      userId: actor.userId,
      amount: payableAmount,
      currency: product.currency,
      gateway: "card_to_card",
      authority: null,
      transactionId: trackingNumber,
      status: "pending_admin_review",
      idempotencyKey: paymentIdempotencyKey,
      rawCallbackMetadata: null,
      paidAt: (() => {
        if (!resolvedPaymentDate) return nowIso;
        const parsed = new Date(resolvedPaymentDate);
        if (isNaN(parsed.getTime()) || parsed.getFullYear() < 2000) {
          return nowIso;
        }
        return parsed.toISOString();
      })(),
      trackingNumber,
      sourceCardLast4,
      payerName: resolvedPayerName,
      receiptUrl: canonicalReceiptUrl,
      initialValidationResult: (() => {
        const amountCheck = evaluateReceiptAmountCheck({
          rawPaymentText: trimmedRawPaymentText,
          expectedAmount: payableAmount,
          destinationCardNumber: c2cInfo.destinationCardNumber,
        });
        const detectedExtractionMethod =
          input.extractionMethod ??
          (ruleExtracted &&
          (ruleExtracted.data.trackingNumber ||
            ruleExtracted.data.sourceCardLast4 ||
            ruleExtracted.data.amount !== null)
            ? "rule"
            : "manual");
        return {
          amountMatched: amountCheck.amountMatched,
          formatValid: true,
          checkedAt: nowIso,
          planTitle: product.title,
          amountCheck,
          pricing: {
            originalAmount: product.type === "wallet_topup" ? payableAmount : product.price,
            discountAmount: promoEvalResult?.discountAmount ?? 0,
            payableAmount,
            couponCode: input.couponCode ?? null,
          },
          paymentExtraction: trimmedRawPaymentText
            ? {
                sanitizedPaymentText: sanitizePaymentText(trimmedRawPaymentText),
                extractionMethod: detectedExtractionMethod,
                extractedAt: nowIso,
              }
            : undefined,
        };
      })(),
      rejectionReason: null,
      reviewedAt: null,
      reviewedBy: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    let entitlementRecord: UserEntitlementRecord | undefined;
    if (product.type !== "wallet_topup" && product.type !== "special_exam") {
      entitlementRecord = {
        id: entitlementId,
        userId: actor.userId,
        resourceType: entitlementResourceType,
        resourceId: entitlementResourceId,
        sourceType: "purchase",
        orderId,
        startsAt: nowIso,
        expiresAt: entitlementExpiresAt,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    }

    // 9. Execute Atomic Transaction (Order + Payment + Sub? + Entitlement? + Redemption link?)
    const result = await this.store.submitCardToCardTransaction({
      order: orderRecord,
      payment: paymentRecord,
      subscription: subscriptionRecord,
      entitlement: entitlementRecord,
      linkRedemption:
        promoEvalResult && this.promotionService
          ? async (createdOrderId, tx) => {
              await this.promotionService!.linkRedemptionToOrder(
                promoEvalResult.redemptionId,
                createdOrderId,
                tx,
              );
            }
          : undefined,
    });

    // 10. Emit Audit Log
    if (this.auditService) {
      await this.auditService.emit([
        {
          actorId: actor.userId,
          organizationId: null,
          action: "payment.c2c_submitted",
          entityType: "payment",
          entityId: paymentId,
          createdAt: nowIso,
          details: {
            orderId,
            productId: product.id,
            productTitle: product.title,
            productType: product.type,
            amount: input.amount,
            trackingNumber: trackingNumber || undefined,
            sourceCardLast4: sourceCardLast4 || undefined,
            payerName: resolvedPayerName || undefined,
            paymentDate: paymentRecord.paidAt || undefined,
            expiresAt: entitlementExpiresAt,
            requestId,
            userId: actor.userId,
          },
        },
      ]);
    }

    const isTopup = product.type === "wallet_topup";

    return {
      success: true,
      orderId: result.order.id,
      paymentId: result.payment.id,
      subscriptionId: result.subscription?.id,
      status: result.payment.status,
      subscriptionStatus: result.subscription?.status,
      expiresAt: result.subscription?.expiresAt ?? entitlementExpiresAt ?? undefined,
      entitlementId: result.entitlement?.id,
      attemptId:
        entitlementResourceType === "special_exam"
          ? (entitlementResourceId ?? undefined)
          : undefined,
      message: isTopup
        ? "درخواست شارژ کیف پول با موفقیت ثبت شد و پس از بررسی و تأیید ادمین، کیف پول شما شارژ خواهد شد."
        : product.type === "special_exam"
          ? "اطلاعات پرداخت ثبت شد و پس از بررسی و تأیید، آزمون ویژه فعال خواهد شد."
          : product.type === "subscription"
            ? "پرداخت شما ثبت شد و اشتراک شما فعال شده است. اطلاعات پرداخت برای بررسی نهایی ارسال شد."
            : "پرداخت شما ثبت شد و دسترسی فعال گردید. اطلاعات پرداخت برای بررسی نهایی ارسال شد.",
    };
    } catch (err) {
      if (promoEvalResult && this.promotionService) {
        await this.promotionService.cancelPromotionRedemptionById?.(
          promoEvalResult.redemptionId,
          "card_to_card_submission_failed",
        ).catch(() => {});
      }
      throw err;
    }
  }

  /**
   * Atomically completes a 100%-discounted (free) order backed by a server-verified coupon.
   *
   * Security guarantees:
   * - Zero amount alone never authorizes completion; a valid coupon reducing payableAmount to 0 is mandatory.
   * - Rejects wallet_topup.
   * - Creates Order (paid, amount=0), Payment record (gateway="coupon_free", status="paid", amount=0),
   *   Subscription/Entitlement, links & finalizes the Promotion Redemption inside a single DB transaction.
   * - Never creates a zero-amount wallet transaction or card-to-card receipt record.
   */
  async completeFreeOrder(
    actor: Actor,
    input: {
      productId: ProductId;
      couponCode: string;
      idempotencyKey?: string;
      analytics?: Record<string, unknown>;
    },
    requestId: string,
  ): Promise<CardToCardSubmissionResult> {
    const trimmedCoupon = input.couponCode?.trim() ?? "";
    const normalizedCoupon = trimmedCoupon.toUpperCase();
    if (!trimmedCoupon) {
      throw new DomainError(
        "bad_request",
        "برای تکمیل سفارش رایگان، وارد کردن کد تخفیف ۱۰۰ درصدی معتبر الزامی است.",
      );
    }

    const rawIdempotencyKey = input.idempotencyKey?.trim() ?? "";
    if (rawIdempotencyKey.length > 0) {
      if (
        rawIdempotencyKey.length > 120 ||
        !/^[A-Za-z0-9_.:-]+$/.test(rawIdempotencyKey)
      ) {
        throw new DomainError(
          "bad_request",
          "کلید Idempotency نامعتبر است.",
        );
      }
    }
    const scopedIdempotencyKey = rawIdempotencyKey
      ? `pay_free_${actor.userId}:${rawIdempotencyKey}`
      : null;

    const resolveExistingFreeOrder = async (
      existingPayment: PaymentRecord,
      productType: string,
    ): Promise<CardToCardSubmissionResult> => {
      if (existingPayment.userId !== actor.userId) {
        throw new DomainError(
          "forbidden",
          "شما اجازه استفاده از این کلید عملیات را ندارید.",
        );
      }
      const existingOrder = await this.store.findOrderById(existingPayment.orderId);
      if (!existingOrder) {
        throw new DomainError("conflict", "سفارش مرتبط با این کلید یافت نشد.");
      }
      const existingMeta = (existingOrder.metadata ?? {}) as Record<string, unknown>;
      const existingCoupon =
        typeof existingMeta.couponCode === "string"
          ? existingMeta.couponCode.toUpperCase()
          : "";
      if (
        existingOrder.productId !== input.productId ||
        existingCoupon !== normalizedCoupon
      ) {
        throw new DomainError(
          "conflict",
          "این کلید Idempotency قبلاً برای محصول یا کد تخفیف دیگری استفاده شده است.",
        );
      }

      const subs = await this.store.listSubscriptionsByUser(actor.userId);
      const existingSub = subs.find((s) => s.orderId === existingOrder.id);
      const ents = await this.store.listActiveEntitlements(actor.userId);
      const existingEnt = ents.find((e) => e.orderId === existingOrder.id);

      return {
        success: true,
        orderId: existingOrder.id,
        paymentId: existingPayment.id,
        subscriptionId: existingSub?.id,
        status: existingPayment.status,
        subscriptionStatus: existingSub?.status,
        expiresAt: existingSub?.expiresAt ?? existingEnt?.expiresAt ?? undefined,
        entitlementId: existingEnt?.id,
        attemptId:
          existingEnt?.resourceType === "special_exam"
            ? (existingEnt.resourceId ?? undefined)
            : undefined,
        message:
          productType === "special_exam"
            ? "سفارش رایگان با کد تخفیف ۱۰۰ درصدی تکمیل شد و آزمون ویژه آماده است."
            : "سفارش رایگان با کد تخفیف ۱۰۰ درصدی با موفقیت تکمیل و دسترسی شما فعال شد.",
      };
    };

    const promotionService = this.promotionService;
    if (!promotionService) {
      throw new DomainError(
        "bad_request",
        "سیستم کد تخفیف در حال حاضر در دسترس نیست.",
      );
    }

    const product = await this.getProduct(input.productId);
    if (product.type === "wallet_topup") {
      throw new DomainError(
        "bad_request",
        "امکان تکمیل رایگان برای شارژ کیف پول وجود ندارد.",
      );
    }

    if (scopedIdempotencyKey) {
      const existingPayment =
        await this.store.findPaymentByIdempotencyKey(scopedIdempotencyKey);
      if (existingPayment) {
        return resolveExistingFreeOrder(existingPayment, product.type);
      }
      const inFlight = this.inFlightFreeOrders.get(scopedIdempotencyKey);
      if (inFlight) {
        const winnerResult = await inFlight;
        // Re-validate ownership, productId, and couponCode against the committed winner
        const winnerPayment =
          await this.store.findPaymentByIdempotencyKey(scopedIdempotencyKey);
        if (winnerPayment) {
          return resolveExistingFreeOrder(winnerPayment, product.type);
        }
        return winnerResult;
      }
    }

    const executeFreeOrder = async (): Promise<CardToCardSubmissionResult> => {

    if (product.targetType === "content_pack" && product.targetId && this.contentPackStore) {
      const pack = await this.contentPackStore.findById(product.targetId as import("@avana/domain").ContentPackId);
      if (
        !pack ||
        pack.status !== "published" ||
        pack.deletedAt !== null ||
        pack.metadata.accessType !== "paid"
      ) {
        throw new DomainError(
          "bad_request",
          "این بسته آموزشی در حال حاضر منتشر نشده یا قابل خرید نیست.",
        );
      }
    }

    if (product.targetType === "content" && product.targetId && this.lessonStore) {
      const lesson = await this.lessonStore.findById(product.targetId as import("@avana/domain").LessonId);
      if (
        !lesson ||
        lesson.publicationStatus !== "published" ||
        lesson.deletedAt !== null
      ) {
        throw new DomainError(
          "bad_request",
          "این محتوای آموزشی در حال حاضر منتشر نشده یا قابل خرید نیست.",
        );
      }
    }

    if (product.type === "special_exam") {
      const qCount = Number((product.metadata as Record<string, unknown>)?.questionCount) || 20;
      const expectedPrice = calculateSpecialExamPrice(qCount);
      if (product.price !== expectedPrice) {
        throw new DomainError(
          "bad_request",
          `قیمت آزمون ویژه (${product.price} تومان) با فرمول قیمت‌گذاری (${expectedPrice} تومان برای ${qCount} سؤال) مطابقت ندارد.`,
        );
      }
    }

    const useAtomicTxReservation =
      typeof promotionService.reservePromotionRedemption === "function";

    let promoEvalResult: Awaited<
      ReturnType<PromotionService["evaluateAndReservePromotion"]>
    > | null = null;
    let promoValidationPreview: {
      promotionId: string;
      discountAmount: number;
      cashbackAmount: number;
      payableAmount: number;
      benefitType: string;
      benefitValue: number;
    } | null = null;

    if (useAtomicTxReservation) {
      // Read-only pre-check before starting the atomic transaction.
      // Authoritative row-locked validation, reservation, and finalization all run
      // inside `submitCardToCardTransaction` on the exact same DB transaction `tx`,
      // eliminating cross-connection cancellation races on duplicate idempotency keys.
      const precheck = await promotionService.validateCoupon(
        trimmedCoupon,
        actor.userId,
        [
          {
            productId: product.id,
            productType: product.type,
            price: product.price,
          },
        ],
      );
      if (!precheck.valid || !precheck.benefit || !precheck.promotion) {
        if (scopedIdempotencyKey) {
          const winnerPayment =
            await this.store.findPaymentByIdempotencyKey(scopedIdempotencyKey);
          if (winnerPayment) {
            return resolveExistingFreeOrder(winnerPayment, product.type);
          }
        }
        throw new DomainError("bad_request", precheck.reason || "کد تخفیف معتبر نیست.");
      }
      if (precheck.benefit.payableAmount !== 0) {
        throw new DomainError(
          "bad_request",
          "این کد تخفیف شامل تخفیف ۱۰۰ درصدی نیست و امکان تکمیل رایگان وجود ندارد.",
        );
      }
      promoValidationPreview = {
        promotionId: String(precheck.promotion.id),
        discountAmount: precheck.benefit.discountAmount,
        cashbackAmount: precheck.benefit.cashbackAmount,
        payableAmount: precheck.benefit.payableAmount,
        benefitType: precheck.promotion.benefitType,
        benefitValue: precheck.promotion.benefitValue,
      };
    } else {
      try {
        promoEvalResult = await promotionService.evaluateAndReservePromotion({
          userId: actor.userId,
          code: trimmedCoupon,
          orderAmount: product.price,
          productId: product.id,
          productType: product.type,
        });
      } catch (reserveErr) {
        // Cross-connection idempotent replay: if a concurrent call with the same
        // idempotencyKey already consumed the last coupon slot and committed, replay it.
        if (scopedIdempotencyKey) {
          const winnerPayment =
            await this.store.findPaymentByIdempotencyKey(scopedIdempotencyKey);
          if (winnerPayment) {
            return resolveExistingFreeOrder(winnerPayment, product.type);
          }
        }
        throw reserveErr;
      }
    }

    const effectivePromo = promoEvalResult ?? promoValidationPreview!;
    let createdSpecialExamAttemptId: string | null = null;
    let specialExamAttemptInTx = false;
    const freeOrderId = asOrderId(randomUUID());
    const freePaymentId = asPaymentId(randomUUID());
    const effectivePaymentIdempotencyKey =
      scopedIdempotencyKey ?? `pay_free_${freeOrderId}`;

    try {
      if (effectivePromo.payableAmount !== 0) {
        throw new DomainError(
          "bad_request",
          "این کد تخفیف شامل تخفیف ۱۰۰ درصدی نیست و امکان تکمیل رایگان وجود ندارد.",
        );
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const orderId = freeOrderId;
      const paymentId = freePaymentId;
      const entitlementId = asUserEntitlementId(randomUUID());
      const orderNumber = generateOrderNumber("FREE");

      let subscriptionRecord: UserSubscriptionRecord | undefined;
      let entitlementResourceType: EntitlementResourceType = "subscription";
      let entitlementResourceId: string | null = null;
      let entitlementExpiresAt: string | null = null;

      if (product.type === "subscription") {
        const subscriptionId = asUserSubscriptionId(randomUUID());
        const durationDays = product.durationDays ?? 30;
        const existingSub = await this.store.findActiveSubscription(actor.userId, now);
        const baseDate =
          existingSub && new Date(existingSub.expiresAt).getTime() > now.getTime()
            ? new Date(existingSub.expiresAt)
            : now;
        entitlementExpiresAt = calculateSubscriptionExpiry(baseDate, durationDays).toISOString();

        subscriptionRecord = {
          id: subscriptionId,
          userId: actor.userId,
          productId: product.id,
          orderId,
          status: "active",
          startedAt: nowIso,
          expiresAt: entitlementExpiresAt,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        entitlementResourceType = "subscription";
        entitlementResourceId = null;
      } else if (product.type === "content_pack") {
        entitlementResourceType = "content_pack";
        entitlementResourceId = product.targetId;
        entitlementExpiresAt = null;
      } else if (product.type === "course") {
        entitlementResourceType = "course";
        entitlementResourceId =
          ((product.metadata as Record<string, unknown>)?.courseId as string | undefined) ??
          product.targetId;
        entitlementExpiresAt = null;
      } else if (product.type === "content") {
        entitlementResourceType = "content";
        entitlementResourceId = product.targetId;
        entitlementExpiresAt = null;
      } else if (product.type === "special_exam") {
        entitlementResourceType = "special_exam";
        entitlementResourceId = null;
        entitlementExpiresAt = null;
      }

      const orderRecord: OrderRecord = {
        id: orderId,
        userId: actor.userId,
        productId: product.id,
        orderNumber,
        amount: 0,
        currency: product.currency,
        status: "paid",
        metadata: {
          method: "coupon_free",
          type: product.type,
          couponCode: normalizedCoupon,
          promotionId: effectivePromo.promotionId,
          ...(promoEvalResult?.redemptionId ? { redemptionId: promoEvalResult.redemptionId } : {}),
          discountAmount: effectivePromo.discountAmount,
          cashbackAmount: effectivePromo.cashbackAmount,
          benefitType: effectivePromo.benefitType,
          benefitValue: effectivePromo.benefitValue,
          originalAmount: product.price,
          ...(input.analytics ? { analytics: input.analytics } : {}),
        },
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const paymentRecord: PaymentRecord = {
        id: paymentId,
        orderId,
        userId: actor.userId,
        amount: 0,
        currency: product.currency,
        gateway: "coupon_free",
        authority: null,
        transactionId: `free_${orderId}`,
        status: "paid",
        idempotencyKey: effectivePaymentIdempotencyKey,
        rawCallbackMetadata: null,
        paidAt: nowIso,
        trackingNumber: null,
        sourceCardLast4: null,
        payerName: null,
        receiptUrl: null,
        initialValidationResult: {
          amountMatched: true,
          formatValid: true,
          checkedAt: nowIso,
          planTitle: product.title,
          pricing: {
            originalAmount: product.price,
            discountAmount: effectivePromo.discountAmount,
            payableAmount: 0,
            couponCode: normalizedCoupon,
          },
        },
        rejectionReason: null,
        reviewedAt: nowIso,
        reviewedBy: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const entitlementRecord: UserEntitlementRecord | undefined =
        product.type === "special_exam" && !this.studyService
          ? undefined
          : {
              id: entitlementId,
              userId: actor.userId,
              resourceType: entitlementResourceType,
              resourceId: entitlementResourceId,
              sourceType: "purchase",
              orderId,
              startsAt: nowIso,
              expiresAt: entitlementExpiresAt,
              createdAt: nowIso,
              updatedAt: nowIso,
            };

      const result = await this.store.submitCardToCardTransaction({
        order: orderRecord,
        payment: paymentRecord,
        subscription: subscriptionRecord,
        entitlement: entitlementRecord,
        beforeEntitlement:
          product.type === "special_exam" && this.studyService
            ? async (createdOrderId, tx) => {
                const attemptResult =
                  await this.studyService!.createSpecialExamAttempt(
                    actor,
                    ((product.metadata as Record<string, unknown>)?.organizationId as string | undefined) ||
                      "00000000-0000-0000-0000-000000000001",
                    product,
                    createdOrderId,
                    { tx },
                  );
                createdSpecialExamAttemptId = attemptResult.attempt.id;
                specialExamAttemptInTx = Boolean(tx);
                return attemptResult.attempt.id;
              }
            : undefined,
        linkRedemption: async (createdOrderId, tx) => {
          if (tx && useAtomicTxReservation) {
            const reserved = await promotionService.reservePromotionRedemption(tx, {
              rawCode: trimmedCoupon,
              userId: actor.userId,
              orderId: createdOrderId,
              items: [
                {
                  productId: product.id,
                  productType: product.type,
                  price: product.price,
                },
              ],
              orderOriginalAmount: product.price,
            });
            if (reserved.benefit.payableAmount !== 0) {
              throw new DomainError(
                "bad_request",
                "این کد تخفیف شامل تخفیف ۱۰۰ درصدی نیست و امکان تکمیل رایگان وجود ندارد.",
              );
            }
          } else {
            await promotionService.linkRedemptionToOrder(
              promoEvalResult!.redemptionId,
              createdOrderId,
              tx,
            );
          }
          const finalizeRes = tx
            ? await promotionService.finalizePromotionForPaidOrder(
                tx,
                createdOrderId,
                paymentId,
                nowIso,
              )
            : await promotionService.finalizePromotionForPaidOrder(
                createdOrderId,
                paymentId,
                nowIso,
              );
          if (!finalizeRes.finalized) {
            throw new DomainError(
              "conflict",
              "رزرو کد تخفیف معتبر نیست یا توسط درخواست دیگری لغو شده است.",
            );
          }
        },
      });

      if (this.auditService) {
        await this.auditService.emit([
          {
            actorId: actor.userId,
            organizationId: null,
            action: "payment.completed",
            entityType: "payment",
            entityId: paymentId,
            createdAt: nowIso,
            details: {
              method: "coupon_free",
              orderId,
              productId: product.id,
              productTitle: product.title,
              productType: product.type,
              originalAmount: product.price,
              discountAmount: effectivePromo.discountAmount,
              amount: 0,
              couponCode: trimmedCoupon.toUpperCase(),
              requestId,
              userId: actor.userId,
            },
          },
        ]);
      }

      if (this.notificationService) {
        void this.notificationService.notifyPurchaseCompleted(actor.userId, {
          paymentId,
          orderId,
          productTitle: product.title,
          productType: product.type,
          targetId: product.targetId,
        });
      }

      return {
        success: true,
        orderId: result.order.id,
        paymentId: result.payment.id,
        subscriptionId: result.subscription?.id,
        status: result.payment.status,
        subscriptionStatus: result.subscription?.status,
        expiresAt: result.subscription?.expiresAt ?? entitlementExpiresAt ?? undefined,
        entitlementId: result.entitlement?.id,
        attemptId:
          entitlementResourceType === "special_exam"
            ? (result.entitlement?.resourceId ?? createdSpecialExamAttemptId ?? undefined)
            : undefined,
        message:
          product.type === "special_exam"
            ? "سفارش رایگان با کد تخفیف ۱۰۰ درصدی تکمیل شد و آزمون ویژه آماده است."
            : "سفارش رایگان با کد تخفیف ۱۰۰ درصدی با موفقیت تکمیل و دسترسی شما فعال شد.",
      };
    } catch (err) {
      if (promoEvalResult?.redemptionId) {
        await promotionService
          .cancelPromotionRedemptionById?.(
            promoEvalResult.redemptionId,
            "free_order_completion_failed",
          )
          .catch(() => {});
      }

      // Compensation logging only when attempt was NOT created inside a DB transaction
      if (createdSpecialExamAttemptId && !specialExamAttemptInTx) {
        process.stderr.write(
          `[COMMERCE] Orphan special_exam attempt requires cleanup: attemptId=${createdSpecialExamAttemptId}, orderId=${freeOrderId}, userId=${actor.userId}, error=${String(err)}\n`,
        );
      }

      // Handle concurrent duplicate race with the same client idempotency key:
      // - Winner hit UNIQUE(idempotency_key) -> conflict
      // - OR winner's evaluateAndReservePromotion cancelled loser's unlinked pending reservation
      if (scopedIdempotencyKey) {
        const winnerPayment =
          await this.store.findPaymentByIdempotencyKey(scopedIdempotencyKey);
        if (winnerPayment) {
          return resolveExistingFreeOrder(winnerPayment, product.type);
        }
      }

      throw err;
    }
    };

    if (!scopedIdempotencyKey) {
      return executeFreeOrder();
    }

    const runPromise = executeFreeOrder();
    this.inFlightFreeOrders.set(scopedIdempotencyKey, runPromise);
    try {
      return await runPromise;
    } finally {
      this.inFlightFreeOrders.delete(scopedIdempotencyKey);
    }
  }

  /**
   * Get current user's wallet top-up requests.
   */
  async getMyWalletTopups(userId: UserId): Promise<PaymentRecord[]> {
    return this.store.listWalletTopupRequestsByUser(userId);
  }

  /**
   * Get single payment by ID with authorization checks.
   */
  async getPayment(actor: Actor, paymentId: PaymentId): Promise<PaymentRecord> {
    const payment = await this.store.findPaymentById(paymentId);
    if (!payment) {
      throw new DomainError("not_found", "تراکنش پرداخت یافت نشد.");
    }
    if (actor.role !== "platform_admin" && payment.userId !== actor.userId) {
      throw new DomainError(
        "forbidden",
        "شما اجازه دسترسی به این تراکنش پرداخت را ندارید.",
      );
    }
    return payment;
  }

  /**
   * Get current user's active subscription status.
   */
  async getMySubscription(
    userId: UserId,
  ): Promise<UserSubscriptionRecord | null> {
    return this.store.findActiveSubscription(userId);
  }

  /**
   * Get current user's active entitlements.
   */
  async getMyEntitlements(userId: UserId): Promise<UserEntitlementRecord[]> {
    return this.store.listActiveEntitlements(userId);
  }

  /**
   * Get current user's orders history.
   */
  async getMyOrders(userId: UserId): Promise<OrderRecord[]> {
    return this.store.listOrdersByUser(userId);
  }
}
