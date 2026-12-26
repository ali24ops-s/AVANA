/**
 * Commerce Store Interface and Implementations (Drizzle & In-Memory).
 *
 * Handles persistence for:
 * - products
 * - orders
 * - payments
 * - user_subscriptions
 * - user_entitlements
 */

import { randomUUID } from "node:crypto";
import { eq, and, desc, isNull, or, gt, lt, ne, inArray, isNotNull, sql } from "drizzle-orm";
import type { DbClient } from "@avana/database/client";
import {
  products,
  orders,
  payments,
  userSubscriptions,
  userEntitlements,
} from "@avana/database/schema";
import {
  type OrderId,
  type OrderRecord,
  type PaymentId,
  type PaymentRecord,
  type ProductId,
  type ProductRecord,
  type UserId,
  type UserSubscriptionId,
  type UserSubscriptionRecord,
  type UserEntitlementRecord,
  type EntitlementResourceType,
  DomainError,
  asOrderId,
  asPaymentId,
  asProductId,
  asUserId,
  asUserSubscriptionId,
  asUserEntitlementId,
} from "@avana/domain";
import { buildReceiptUrl } from "./receipt-security.js";

const INACTIVE_PAYMENT_STATUSES = [
  "admin_rejected",
  "failed",
  "cancelled",
] as const;

function buildExactReceiptUrlCandidates(receiptUrlOrKey: string): string[] {
  const candidates = new Set<string>();
  const trimmed = receiptUrlOrKey.trim();
  if (!trimmed) return [];
  candidates.add(trimmed);
  if (trimmed.startsWith("receipts/")) {
    candidates.add(buildReceiptUrl(trimmed));
    candidates.add(`/v1/commerce/receipts/${trimmed}`);
  } else if (trimmed.startsWith("/v1/commerce/receipts/")) {
    const encoded = trimmed.slice("/v1/commerce/receipts/".length);
    try {
      const decoded = decodeURIComponent(encoded);
      if (decoded.startsWith("receipts/")) {
        candidates.add(decoded);
        candidates.add(buildReceiptUrl(decoded));
        candidates.add(`/v1/commerce/receipts/${decoded}`);
      }
    } catch {
      // Ignore malformed encoding and keep exact string candidate only
    }
  }
  return Array.from(candidates);
}

// ---------------------------------------------------------------------------
// Store Interface
// ---------------------------------------------------------------------------

export interface CommerceStore {
  // Products
  findProductById(id: ProductId): Promise<ProductRecord | null>;
  findProductByCode(code: string): Promise<ProductRecord | null>;
  findActiveProductByTarget(
    targetType: string,
    targetId: string,
  ): Promise<ProductRecord | null>;
  findProductByTarget(
    targetType: string,
    targetId: string,
  ): Promise<ProductRecord | null>;
  listActiveProducts(): Promise<ProductRecord[]>;
  createProduct(product: ProductRecord): Promise<ProductRecord>;
  updateProduct(
    id: ProductId,
    patch: Partial<ProductRecord>,
  ): Promise<ProductRecord | null>;

  // Orders
  findOrderById(id: OrderId): Promise<OrderRecord | null>;
  findOrderByNumber(orderNumber: string): Promise<OrderRecord | null>;
  listOrdersByUser(userId: UserId): Promise<OrderRecord[]>;
  createOrder(order: OrderRecord): Promise<OrderRecord>;
  updateOrderStatus(
    id: OrderId,
    status: OrderRecord["status"],
  ): Promise<OrderRecord | null>;
  claimOrderForAnalyticsPurchase(orderId: OrderId): Promise<OrderRecord | null>;
  recordOrderAnalyticsPurchaseResult(
    orderId: OrderId,
    status: "sent" | "failed" | "skipped_no_client_id" | "skipped_no_consent",
    claimId?: string,
    error?: string,
  ): Promise<void>;
  revokeOrderAnalyticsConsent(orderId: OrderId): Promise<void>;
  revokeUserAnalyticsConsent(userId: UserId): Promise<number>;


  // Payments
  findPaymentById(id: PaymentId): Promise<PaymentRecord | null>;
  findPaymentByAuthority(authority: string): Promise<PaymentRecord | null>;
  findPaymentByIdempotencyKey(key: string): Promise<PaymentRecord | null>;
  findPaymentByTrackingNumber(trackingNumber: string): Promise<PaymentRecord | null>;
  findActivePaymentByTrackingNumber(trackingNumber: string): Promise<PaymentRecord | null>;
  countPaymentsByTrackingNumber(trackingNumber: string): Promise<number>;
  findPaymentByReceiptUrl(receiptUrl: string): Promise<PaymentRecord | null>;
  findPendingCardToCardPaymentByUser(userId: UserId): Promise<PaymentRecord | null>;
  findDuplicateCardToCardPayment(params: {
    trackingNumber: string;
    amount: number;
    sourceCardLast4: string;
  }): Promise<PaymentRecord | null>;
  createPayment(payment: PaymentRecord): Promise<PaymentRecord>;
  updatePayment(
    id: PaymentId,
    updates: Partial<PaymentRecord>,
  ): Promise<PaymentRecord | null>;

  // Subscriptions
  findActiveSubscription(
    userId: UserId,
    referenceDate?: Date,
  ): Promise<UserSubscriptionRecord | null>;
  listSubscriptionsByUser(userId: UserId): Promise<UserSubscriptionRecord[]>;
  createSubscription(
    subscription: UserSubscriptionRecord,
  ): Promise<UserSubscriptionRecord>;
  hasPreviousSuccessfulSubscriptionPurchase(
    userId: UserId,
    excludeOrderId?: OrderId,
    excludeSubscriptionId?: UserSubscriptionId,
  ): Promise<boolean>;

  // Entitlements
  findActiveEntitlement(
    userId: UserId,
    resourceType: EntitlementResourceType,
    resourceId?: string | null,
    referenceDate?: Date,
  ): Promise<UserEntitlementRecord | null>;
  listActiveEntitlements(
    userId: UserId,
    referenceDate?: Date,
  ): Promise<UserEntitlementRecord[]>;
  grantEntitlement(
    entitlement: UserEntitlementRecord,
  ): Promise<UserEntitlementRecord>;

  // Atomic completion transaction
  completePaymentTransaction(params: {
    paymentId: PaymentId;
    orderId: OrderId;
    transactionId: string;
    paidAt: string;
    rawMetadata?: Record<string, unknown>;
    subscriptionToCreate?: UserSubscriptionRecord;
    entitlementToCreate: UserEntitlementRecord;
  }): Promise<{
    payment: PaymentRecord;
    order: OrderRecord;
    subscription?: UserSubscriptionRecord;
    entitlement: UserEntitlementRecord;
  }>;

  // Atomic Card-to-Card submission transaction
  submitCardToCardTransaction(params: {
    order: OrderRecord;
    payment: PaymentRecord;
    subscription?: UserSubscriptionRecord;
    entitlement?: UserEntitlementRecord;
    beforeEntitlement?: (orderId: OrderId, tx?: DbClient) => Promise<string | null>;
    linkRedemption?: (orderId: OrderId, tx?: DbClient) => Promise<void>;
  }): Promise<{
    order: OrderRecord;
    payment: PaymentRecord;
    subscription?: UserSubscriptionRecord;
    entitlement?: UserEntitlementRecord;
  }>;

  listWalletTopupRequestsByUser(userId: UserId): Promise<PaymentRecord[]>;
}

// ---------------------------------------------------------------------------
// Drizzle Implementation
// ---------------------------------------------------------------------------

export class DrizzleCommerceStore implements CommerceStore {
  constructor(private readonly db: DbClient) {}

  // --- Products ---

  async findProductById(id: ProductId): Promise<ProductRecord | null> {
    const rows = await this.db
      .select()
      .from(products)
      .where(and(eq(products.id, id), isNull(products.deletedAt)))
      .limit(1);
    return rows[0] ? this.mapProduct(rows[0]) : null;
  }

  async findProductByCode(code: string): Promise<ProductRecord | null> {
    const rows = await this.db
      .select()
      .from(products)
      .where(and(eq(products.code, code), isNull(products.deletedAt)))
      .limit(1);
    return rows[0] ? this.mapProduct(rows[0]) : null;
  }

  async findActiveProductByTarget(
    targetType: string,
    targetId: string,
  ): Promise<ProductRecord | null> {
    const targetFilter =
      targetType === "course"
        ? or(
            and(
              eq(products.targetType, "course"),
              eq(products.targetId, targetId),
            ),
            and(
              eq(products.targetType, "course_publication"),
              sql`(${products.metadata}->>'courseId' = ${targetId})`,
            ),
          )
        : and(
            eq(products.targetType, targetType),
            eq(products.targetId, targetId),
          );

    const rows = await this.db
      .select()
      .from(products)
      .where(
        and(
          targetFilter,
          eq(products.active, true),
          isNull(products.deletedAt),
        ),
      )
      .limit(1);
    return rows[0] ? this.mapProduct(rows[0]) : null;
  }

  async findProductByTarget(
    targetType: string,
    targetId: string,
  ): Promise<ProductRecord | null> {
    const targetFilter =
      targetType === "course"
        ? or(
            and(
              eq(products.targetType, "course"),
              eq(products.targetId, targetId),
            ),
            and(
              eq(products.targetType, "course_publication"),
              sql`(${products.metadata}->>'courseId' = ${targetId})`,
            ),
          )
        : and(
            eq(products.targetType, targetType),
            eq(products.targetId, targetId),
          );

    const rows = await this.db
      .select()
      .from(products)
      .where(
        and(
          targetFilter,
          isNull(products.deletedAt),
        ),
      )
      .limit(1);
    return rows[0] ? this.mapProduct(rows[0]) : null;
  }

  async listActiveProducts(): Promise<ProductRecord[]> {
    const rows = await this.db
      .select()
      .from(products)
      .where(and(eq(products.active, true), isNull(products.deletedAt)))
      .orderBy(products.price);
    return rows.map((r) => this.mapProduct(r));
  }

  async createProduct(product: ProductRecord): Promise<ProductRecord> {
    const rows = await this.db
      .insert(products)
      .values({
        id: product.id,
        code: product.code,
        type: product.type,
        title: product.title,
        description: product.description,
        price: product.price,
        currency: product.currency,
        targetType: product.targetType,
        targetId: product.targetId,
        durationDays: product.durationDays,
        active: product.active,
        metadata: product.metadata,
        createdAt: new Date(product.createdAt),
        updatedAt: new Date(product.updatedAt),
      })
      .returning();
    return this.mapProduct(rows[0]);
  }

  async updateProduct(
    id: ProductId,
    patch: Partial<ProductRecord>,
  ): Promise<ProductRecord | null> {
    const setFields: Record<string, unknown> = {
      updatedAt: new Date(),
    };
    if (patch.price !== undefined) setFields.price = patch.price;
    if (patch.currency !== undefined) setFields.currency = patch.currency;
    if (patch.title !== undefined) setFields.title = patch.title;
    if (patch.description !== undefined) setFields.description = patch.description;
    if (patch.active !== undefined) setFields.active = patch.active;
    if (patch.metadata !== undefined) setFields.metadata = patch.metadata;

    const rows = await this.db
      .update(products)
      .set(setFields)
      .where(and(eq(products.id, id), isNull(products.deletedAt)))
      .returning();

    return rows[0] ? this.mapProduct(rows[0]) : null;
  }

  // --- Orders ---

  async findOrderById(id: OrderId): Promise<OrderRecord | null> {
    const rows = await this.db
      .select()
      .from(orders)
      .where(eq(orders.id, id))
      .limit(1);
    return rows[0] ? this.mapOrder(rows[0]) : null;
  }

  async findOrderByNumber(orderNumber: string): Promise<OrderRecord | null> {
    const rows = await this.db
      .select()
      .from(orders)
      .where(eq(orders.orderNumber, orderNumber))
      .limit(1);
    return rows[0] ? this.mapOrder(rows[0]) : null;
  }

  async listOrdersByUser(userId: UserId): Promise<OrderRecord[]> {
    const rows = await this.db
      .select()
      .from(orders)
      .where(eq(orders.userId, userId))
      .orderBy(desc(orders.createdAt));
    return rows.map((r) => this.mapOrder(r));
  }

  async createOrder(order: OrderRecord): Promise<OrderRecord> {
    const rows = await this.db
      .insert(orders)
      .values({
        id: order.id,
        userId: order.userId,
        productId: order.productId,
        orderNumber: order.orderNumber,
        amount: order.amount,
        currency: order.currency,
        status: order.status,
        metadata: order.metadata,
        createdAt: new Date(order.createdAt),
        updatedAt: new Date(order.updatedAt),
      })
      .returning();
    return this.mapOrder(rows[0]);
  }

  async updateOrderStatus(
    id: OrderId,
    status: OrderRecord["status"],
  ): Promise<OrderRecord | null> {
    const rows = await this.db
      .update(orders)
      .set({
        status,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, id))
      .returning();
    return rows[0] ? this.mapOrder(rows[0]) : null;
  }

  async claimOrderForAnalyticsPurchase(orderId: OrderId): Promise<OrderRecord | null> {
    const nowEpoch = Date.now();
    const nowIso = new Date(nowEpoch).toISOString();
    const claimId = randomUUID();
    const cutoffEpoch = nowEpoch - 15 * 60 * 1000;

    const rows = await this.db
      .update(orders)
      .set({
        metadata: sql`COALESCE(${orders.metadata}, '{}'::jsonb) || jsonb_build_object(
          'analytics',
          COALESCE(${orders.metadata}->'analytics', '{}'::jsonb) || jsonb_build_object(
            'purchase_status', 'processing'::text,
            'claim_id', ${claimId}::text,
            'claimed_at', ${nowIso}::text,
            'claimed_at_epoch', ${nowEpoch}::bigint
          )
        )`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(orders.id, orderId),
          // Never claim if already sent
          or(
            isNull(sql`${orders.metadata}->'analytics'->>'purchase_status'`),
            sql`${orders.metadata}->'analytics'->>'purchase_status' != 'sent'`,
          ),
          // Can claim if not claimed yet, or failed, or processing with expired lease (> 15 mins)
          or(
            isNull(sql`${orders.metadata}->'analytics'->>'purchase_status'`),
            sql`${orders.metadata}->'analytics'->>'purchase_status' = 'failed'`,
            and(
              sql`${orders.metadata}->'analytics'->>'purchase_status' = 'processing'`,
              sql`CASE
                WHEN ${orders.metadata}->'analytics'->>'claimed_at_epoch' ~ '^[0-9]+$'
                THEN (${orders.metadata}->'analytics'->>'claimed_at_epoch')::bigint < ${cutoffEpoch}
                ELSE false
              END`
            ),
          )
        )
      )
      .returning();

    return rows[0] ? this.mapOrder(rows[0]) : null;
  }

  async recordOrderAnalyticsPurchaseResult(
    orderId: OrderId,
    status: "sent" | "failed" | "skipped_no_client_id" | "skipped_no_consent",
    claimId?: string,
    error?: string,
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const sanitizedErr = error ? error.slice(0, 200) : null;

    const conditions = [
      eq(orders.id, orderId),
      // Never overwrite if already 'sent'
      or(
        isNull(sql`${orders.metadata}->'analytics'->>'purchase_status'`),
        sql`${orders.metadata}->'analytics'->>'purchase_status' != 'sent'`,
      ),
    ];

    // Never overwrite skipped_no_consent unless recording skipped_no_consent
    if (status !== "skipped_no_consent") {
      conditions.push(
        or(
          isNull(sql`${orders.metadata}->'analytics'->>'purchase_status'`),
          sql`${orders.metadata}->'analytics'->>'purchase_status' != 'skipped_no_consent'`,
        ),
      );
    }

    if (claimId) {
      conditions.push(
        eq(sql`${orders.metadata}->'analytics'->>'claim_id'`, claimId),
      );
    }

    const analyticsPatch = sanitizedErr
      ? sql`jsonb_build_object('purchase_status', ${status}::text, 'purchase_reported_at', ${nowIso}::text, 'last_error', ${sanitizedErr}::text)`
      : sql`jsonb_build_object('purchase_status', ${status}::text, 'purchase_reported_at', ${nowIso}::text)`;

    await this.db
      .update(orders)
      .set({
        metadata: sql`COALESCE(${orders.metadata}, '{}'::jsonb) || jsonb_build_object(
          'analytics',
          COALESCE(${orders.metadata}->'analytics', '{}'::jsonb) || ${analyticsPatch}
        )`,
        updatedAt: new Date(),
      })
      .where(and(...conditions));
  }

  async revokeOrderAnalyticsConsent(orderId: OrderId): Promise<void> {
    const nowIso = new Date().toISOString();
    await this.db
      .update(orders)
      .set({
        metadata: sql`COALESCE(${orders.metadata}, '{}'::jsonb) || jsonb_build_object(
          'analytics',
          COALESCE(${orders.metadata}->'analytics', '{}'::jsonb) || jsonb_build_object(
            'consent', 'denied'::text,
            'revoked_at', ${nowIso}::text,
            'purchase_status', 'skipped_no_consent'::text,
            'claim_id', null::text
          )
        )`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(orders.id, orderId),
          // Never overwrite if already sent
          or(
            isNull(sql`${orders.metadata}->'analytics'->>'purchase_status'`),
            sql`${orders.metadata}->'analytics'->>'purchase_status' != 'sent'`,
          ),
        ),
      );
  }

  async revokeUserAnalyticsConsent(userId: UserId): Promise<number> {
    const nowIso = new Date().toISOString();
    const rows = await this.db
      .update(orders)
      .set({
        metadata: sql`COALESCE(${orders.metadata}, '{}'::jsonb) || jsonb_build_object(
          'analytics',
          COALESCE(${orders.metadata}->'analytics', '{}'::jsonb) || jsonb_build_object(
            'consent', 'denied'::text,
            'revoked_at', ${nowIso}::text,
            'purchase_status', 'skipped_no_consent'::text,
            'claim_id', null::text
          )
        )`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(orders.userId, userId),
          // Only update unsent orders
          or(
            isNull(sql`${orders.metadata}->'analytics'->>'purchase_status'`),
            sql`${orders.metadata}->'analytics'->>'purchase_status' != 'sent'`,
          ),
        ),
      )
      .returning({ id: orders.id });

    return rows.length;
  }


  // --- Payments ---

  async findPaymentById(id: PaymentId): Promise<PaymentRecord | null> {
    const rows = await this.db
      .select()
      .from(payments)
      .where(eq(payments.id, id))
      .limit(1);
    return rows[0] ? this.mapPayment(rows[0]) : null;
  }

  async findPaymentByAuthority(authority: string): Promise<PaymentRecord | null> {
    const rows = await this.db
      .select()
      .from(payments)
      .where(eq(payments.authority, authority))
      .limit(1);
    return rows[0] ? this.mapPayment(rows[0]) : null;
  }

  async findPaymentByIdempotencyKey(
    key: string,
  ): Promise<PaymentRecord | null> {
    const rows = await this.db
      .select()
      .from(payments)
      .where(eq(payments.idempotencyKey, key))
      .limit(1);
    return rows[0] ? this.mapPayment(rows[0]) : null;
  }

  async findPaymentByTrackingNumber(
    trackingNumber: string,
  ): Promise<PaymentRecord | null> {
    const rows = await this.db
      .select()
      .from(payments)
      .where(eq(payments.trackingNumber, trackingNumber))
      .orderBy(desc(payments.createdAt))
      .limit(1);
    return rows[0] ? this.mapPayment(rows[0]) : null;
  }

  async findActivePaymentByTrackingNumber(
    trackingNumber: string,
  ): Promise<PaymentRecord | null> {
    const rows = await this.db
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.trackingNumber, trackingNumber),
          ne(payments.status, "admin_rejected"),
          ne(payments.status, "failed"),
          ne(payments.status, "cancelled"),
        ),
      )
      .limit(1);
    return rows[0] ? this.mapPayment(rows[0]) : null;
  }

  async countPaymentsByTrackingNumber(trackingNumber: string): Promise<number> {
    const rows = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(payments)
      .where(eq(payments.trackingNumber, trackingNumber));
    return rows[0]?.count ?? 0;
  }

  async findPaymentByReceiptUrl(
    receiptUrl: string,
  ): Promise<PaymentRecord | null> {
    const candidates = buildExactReceiptUrlCandidates(receiptUrl);
    if (candidates.length === 0) return null;
    const rows = await this.db
      .select()
      .from(payments)
      .where(inArray(payments.receiptUrl, candidates))
      .limit(1);
    return rows[0] ? this.mapPayment(rows[0]) : null;
  }

  async findPendingCardToCardPaymentByUser(
    userId: UserId,
  ): Promise<PaymentRecord | null> {
    const rows = await this.db
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.userId, userId),
          eq(payments.gateway, "card_to_card"),
          eq(payments.status, "pending_admin_review"),
        ),
      )
      .limit(1);
    return rows[0] ? this.mapPayment(rows[0]) : null;
  }

  async findDuplicateCardToCardPayment(params: {
    trackingNumber: string;
    amount: number;
    sourceCardLast4: string;
  }): Promise<PaymentRecord | null> {
    const rows = await this.db
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.trackingNumber, params.trackingNumber),
          eq(payments.amount, params.amount),
          eq(payments.sourceCardLast4, params.sourceCardLast4),
          ne(payments.status, "admin_rejected"),
          ne(payments.status, "failed"),
          ne(payments.status, "cancelled"),
        ),
      )
      .limit(1);
    return rows[0] ? this.mapPayment(rows[0]) : null;
  }

  async createPayment(payment: PaymentRecord): Promise<PaymentRecord> {
    const rows = await this.db
      .insert(payments)
      .values({
        id: payment.id,
        orderId: payment.orderId,
        userId: payment.userId,
        amount: payment.amount,
        currency: payment.currency,
        gateway: payment.gateway,
        authority: payment.authority,
        transactionId: payment.transactionId,
        status: payment.status,
        idempotencyKey: payment.idempotencyKey,
        rawCallbackMetadata: payment.rawCallbackMetadata,
        paidAt: payment.paidAt ? new Date(payment.paidAt) : null,
        trackingNumber: payment.trackingNumber,
        sourceCardLast4: payment.sourceCardLast4,
        payerName: payment.payerName,
        receiptUrl: payment.receiptUrl,
        initialValidationResult: payment.initialValidationResult,
        rejectionReason: payment.rejectionReason,
        reviewedAt: payment.reviewedAt ? new Date(payment.reviewedAt) : null,
        reviewedBy: payment.reviewedBy,
        createdAt: new Date(payment.createdAt),
        updatedAt: new Date(payment.updatedAt),
      })
      .returning();
    return this.mapPayment(rows[0]);
  }

  async updatePayment(
    id: PaymentId,
    updates: Partial<PaymentRecord>,
  ): Promise<PaymentRecord | null> {
    const values: Record<string, unknown> = {
      updatedAt: new Date(),
    };
    if (updates.status !== undefined) values.status = updates.status;
    if (updates.authority !== undefined) values.authority = updates.authority;
    if (updates.transactionId !== undefined)
      values.transactionId = updates.transactionId;
    if (updates.rawCallbackMetadata !== undefined)
      values.rawCallbackMetadata = updates.rawCallbackMetadata;
    if (updates.paidAt !== undefined)
      values.paidAt = updates.paidAt ? new Date(updates.paidAt) : null;
    if (updates.trackingNumber !== undefined)
      values.trackingNumber = updates.trackingNumber;
    if (updates.sourceCardLast4 !== undefined)
      values.sourceCardLast4 = updates.sourceCardLast4;
    if (updates.payerName !== undefined) values.payerName = updates.payerName;
    if (updates.receiptUrl !== undefined) values.receiptUrl = updates.receiptUrl;
    if (updates.initialValidationResult !== undefined)
      values.initialValidationResult = updates.initialValidationResult;
    if (updates.rejectionReason !== undefined)
      values.rejectionReason = updates.rejectionReason;
    if (updates.reviewedAt !== undefined)
      values.reviewedAt = updates.reviewedAt
        ? new Date(updates.reviewedAt)
        : null;
    if (updates.reviewedBy !== undefined)
      values.reviewedBy = updates.reviewedBy;

    const rows = await this.db
      .update(payments)
      .set(values)
      .where(eq(payments.id, id))
      .returning();
    return rows[0] ? this.mapPayment(rows[0]) : null;
  }

  // --- Subscriptions ---

  async findActiveSubscription(
    userId: UserId,
    referenceDate: Date = new Date(),
  ): Promise<UserSubscriptionRecord | null> {
    const rows = await this.db
      .select()
      .from(userSubscriptions)
      .where(
        and(
          eq(userSubscriptions.userId, userId),
          or(
            eq(userSubscriptions.status, "active"),
            eq(userSubscriptions.status, "active_pending_payment_review"),
          ),
          gt(userSubscriptions.expiresAt, referenceDate),
        ),
      )
      .orderBy(desc(userSubscriptions.expiresAt))
      .limit(1);
    return rows[0] ? this.mapSubscription(rows[0]) : null;
  }

  async listSubscriptionsByUser(
    userId: UserId,
  ): Promise<UserSubscriptionRecord[]> {
    const rows = await this.db
      .select()
      .from(userSubscriptions)
      .where(eq(userSubscriptions.userId, userId))
      .orderBy(desc(userSubscriptions.createdAt));
    return rows.map((r) => this.mapSubscription(r));
  }

  async createSubscription(
    sub: UserSubscriptionRecord,
  ): Promise<UserSubscriptionRecord> {
    const rows = await this.db
      .insert(userSubscriptions)
      .values({
        id: sub.id,
        userId: sub.userId,
        productId: sub.productId,
        orderId: sub.orderId,
        status: sub.status,
        startedAt: new Date(sub.startedAt),
        expiresAt: new Date(sub.expiresAt),
        createdAt: new Date(sub.createdAt),
        updatedAt: new Date(sub.updatedAt),
      })
      .returning();
    return this.mapSubscription(rows[0]);
  }

  async hasPreviousSuccessfulSubscriptionPurchase(
    userId: UserId,
    excludeOrderId?: OrderId,
    excludeSubscriptionId?: UserSubscriptionId,
  ): Promise<boolean> {
    let currentCreatedAt: Date | null = null;
    if (excludeOrderId) {
      const currentOrderRows = await this.db
        .select({ createdAt: orders.createdAt })
        .from(orders)
        .where(eq(orders.id, excludeOrderId))
        .limit(1);
      if (currentOrderRows[0]) {
        currentCreatedAt = currentOrderRows[0].createdAt;
      }
    } else if (excludeSubscriptionId) {
      const currentSubRows = await this.db
        .select({ createdAt: userSubscriptions.createdAt })
        .from(userSubscriptions)
        .where(eq(userSubscriptions.id, excludeSubscriptionId))
        .limit(1);
      if (currentSubRows[0]) {
        currentCreatedAt = currentSubRows[0].createdAt;
      }
    }

    // 1. Primary criterion: Paid order for a subscription product
    const orderConditions = [
      eq(orders.userId, userId),
      eq(orders.status, "paid"),
      eq(products.type, "subscription"),
    ];
    if (excludeOrderId) {
      orderConditions.push(ne(orders.id, excludeOrderId));
    }
    if (currentCreatedAt) {
      orderConditions.push(
        or(
          lt(orders.createdAt, currentCreatedAt),
          and(eq(orders.createdAt, currentCreatedAt), lt(orders.id, excludeOrderId!)),
        )!,
      );
    }

    const paidOrderRows = await this.db
      .select({ id: orders.id })
      .from(orders)
      .innerJoin(products, eq(orders.productId, products.id))
      .where(and(...orderConditions))
      .limit(1);

    if (paidOrderRows.length > 0) {
      return true;
    }

    // 2. Consistency / fallback criterion: Activated subscription record tied to an order
    const subConditions = [
      eq(userSubscriptions.userId, userId),
      inArray(userSubscriptions.status, ["active", "expired", "cancelled"]),
      isNotNull(userSubscriptions.orderId),
    ];
    if (excludeSubscriptionId) {
      subConditions.push(ne(userSubscriptions.id, excludeSubscriptionId));
    }
    if (excludeOrderId) {
      subConditions.push(ne(userSubscriptions.orderId, excludeOrderId));
    }
    if (currentCreatedAt) {
      subConditions.push(
        or(
          lt(userSubscriptions.createdAt, currentCreatedAt),
          and(
            eq(userSubscriptions.createdAt, currentCreatedAt),
            excludeSubscriptionId ? lt(userSubscriptions.id, excludeSubscriptionId) : undefined,
          ),
        )!,
      );
    }

    const subRows = await this.db
      .select({ id: userSubscriptions.id })
      .from(userSubscriptions)
      .innerJoin(products, eq(userSubscriptions.productId, products.id))
      .where(and(...subConditions, eq(products.type, "subscription")))
      .limit(1);

    return subRows.length > 0;
  }

  // --- Entitlements ---

  async findActiveEntitlement(
    userId: UserId,
    resourceType: EntitlementResourceType,
    resourceId?: string | null,
    referenceDate: Date = new Date(),
  ): Promise<UserEntitlementRecord | null> {
    const whereConditions = [
      eq(userEntitlements.userId, userId),
      eq(userEntitlements.resourceType, resourceType),
      or(
        isNull(userEntitlements.expiresAt),
        gt(userEntitlements.expiresAt, referenceDate),
      ),
    ];

    if (resourceId) {
      whereConditions.push(eq(userEntitlements.resourceId, resourceId));
    } else if (resourceType === "subscription") {
      whereConditions.push(isNull(userEntitlements.resourceId));
    }

    const rows = await this.db
      .select()
      .from(userEntitlements)
      .where(and(...whereConditions))
      .orderBy(desc(userEntitlements.createdAt))
      .limit(1);

    return rows[0] ? this.mapEntitlement(rows[0]) : null;
  }

  async listActiveEntitlements(
    userId: UserId,
    referenceDate: Date = new Date(),
  ): Promise<UserEntitlementRecord[]> {
    const rows = await this.db
      .select()
      .from(userEntitlements)
      .where(
        and(
          eq(userEntitlements.userId, userId),
          or(
            isNull(userEntitlements.expiresAt),
            gt(userEntitlements.expiresAt, referenceDate),
          ),
        ),
      )
      .orderBy(desc(userEntitlements.createdAt));
    return rows.map((r) => this.mapEntitlement(r));
  }

  async grantEntitlement(
    ent: UserEntitlementRecord,
  ): Promise<UserEntitlementRecord> {
    // Idempotent grant using ON CONFLICT DO NOTHING / UPDATE
    const rows = await this.db
      .insert(userEntitlements)
      .values({
        id: ent.id,
        userId: ent.userId,
        resourceType: ent.resourceType,
        resourceId: ent.resourceId,
        sourceType: ent.sourceType,
        orderId: ent.orderId,
        startsAt: new Date(ent.startsAt),
        expiresAt: ent.expiresAt ? new Date(ent.expiresAt) : null,
        createdAt: new Date(ent.createdAt),
        updatedAt: new Date(ent.updatedAt),
      })
      .onConflictDoNothing()
      .returning();

    if (rows[0]) {
      return this.mapEntitlement(rows[0]);
    }

    // If duplicate lifetime entitlement existed, return existing record
    const existing = await this.findActiveEntitlement(
      ent.userId,
      ent.resourceType,
      ent.resourceId,
    );
    if (!existing) {
      throw new Error("Failed to grant entitlement");
    }
    return existing;
  }

  // --- Complete Payment Transaction (Atomic) ---

  async completePaymentTransaction(params: {
    paymentId: PaymentId;
    orderId: OrderId;
    transactionId: string;
    paidAt: string;
    rawMetadata?: Record<string, unknown>;
    subscriptionToCreate?: UserSubscriptionRecord;
    entitlementToCreate: UserEntitlementRecord;
  }): Promise<{
    payment: PaymentRecord;
    order: OrderRecord;
    subscription?: UserSubscriptionRecord;
    entitlement: UserEntitlementRecord;
  }> {
    return this.db.transaction(async (tx) => {
      // 1. Update payment to paid
      const updatedPaymentRows = await tx
        .update(payments)
        .set({
          status: "paid",
          transactionId: params.transactionId,
          paidAt: new Date(params.paidAt),
          rawCallbackMetadata: params.rawMetadata ?? {},
          updatedAt: new Date(),
        })
        .where(eq(payments.id, params.paymentId))
        .returning();

      // 2. Update order to paid
      const updatedOrderRows = await tx
        .update(orders)
        .set({
          status: "paid",
          updatedAt: new Date(),
        })
        .where(eq(orders.id, params.orderId))
        .returning();

      // 3. Create user subscription business record if applicable
      let createdSub: UserSubscriptionRecord | undefined;
      if (params.subscriptionToCreate) {
        const subRows = await tx
          .insert(userSubscriptions)
          .values({
            id: params.subscriptionToCreate.id,
            userId: params.subscriptionToCreate.userId,
            productId: params.subscriptionToCreate.productId,
            orderId: params.subscriptionToCreate.orderId,
            status: params.subscriptionToCreate.status,
            startedAt: new Date(params.subscriptionToCreate.startedAt),
            expiresAt: new Date(params.subscriptionToCreate.expiresAt),
            createdAt: new Date(params.subscriptionToCreate.createdAt),
            updatedAt: new Date(params.subscriptionToCreate.updatedAt),
          })
          .returning();
        createdSub = this.mapSubscription(subRows[0]);
      }

      // 4. Grant runtime entitlement
      const ent = params.entitlementToCreate;
      const entRows = await tx
        .insert(userEntitlements)
        .values({
          id: ent.id,
          userId: ent.userId,
          resourceType: ent.resourceType,
          resourceId: ent.resourceId,
          sourceType: ent.sourceType,
          orderId: ent.orderId,
          startsAt: new Date(ent.startsAt),
          expiresAt: ent.expiresAt ? new Date(ent.expiresAt) : null,
          createdAt: new Date(ent.createdAt),
          updatedAt: new Date(ent.updatedAt),
        })
        .onConflictDoNothing()
        .returning();

      let createdEnt: UserEntitlementRecord;
      if (entRows[0]) {
        createdEnt = this.mapEntitlement(entRows[0]);
      } else {
        const existingRows = await tx
          .select()
          .from(userEntitlements)
          .where(
            and(
              eq(userEntitlements.userId, ent.userId),
              eq(userEntitlements.resourceType, ent.resourceType),
              ent.resourceId
                ? eq(userEntitlements.resourceId, ent.resourceId)
                : isNull(userEntitlements.resourceId),
            ),
          )
          .limit(1);
        createdEnt = this.mapEntitlement(existingRows[0]);
      }

      return {
        payment: this.mapPayment(updatedPaymentRows[0]),
        order: this.mapOrder(updatedOrderRows[0]),
        subscription: createdSub,
        entitlement: createdEnt,
      };
    });
  }

  // --- Submit Card-to-Card Transaction (Atomic) ---

  async submitCardToCardTransaction(params: {
    order: OrderRecord;
    payment: PaymentRecord;
    subscription?: UserSubscriptionRecord;
    entitlement?: UserEntitlementRecord;
    beforeEntitlement?: (orderId: OrderId, tx?: DbClient) => Promise<string | null>;
    linkRedemption?: (orderId: OrderId, tx?: DbClient) => Promise<void>;
  }): Promise<{
    order: OrderRecord;
    payment: PaymentRecord;
    subscription?: UserSubscriptionRecord;
    entitlement?: UserEntitlementRecord;
  }> {
    return this.db.transaction(async (tx) => {
      // 1. Insert Order
      const [createdOrder] = await tx
        .insert(orders)
        .values({
          id: params.order.id,
          userId: params.order.userId,
          productId: params.order.productId,
          orderNumber: params.order.orderNumber,
          amount: params.order.amount,
          currency: params.order.currency,
          status: params.order.status,
          metadata: params.order.metadata,
          createdAt: new Date(params.order.createdAt),
          updatedAt: new Date(params.order.updatedAt),
        })
        .returning();

      // 2. Insert Payment (map unique violation on idempotency_key to conflict)
      let createdPayment: typeof payments.$inferSelect;
      try {
        const [insertedPayment] = await tx
          .insert(payments)
          .values({
            id: params.payment.id,
            orderId: params.payment.orderId,
            userId: params.payment.userId,
            amount: params.payment.amount,
            currency: params.payment.currency,
            gateway: params.payment.gateway,
            authority: params.payment.authority,
            transactionId: params.payment.transactionId,
            status: params.payment.status,
            idempotencyKey: params.payment.idempotencyKey,
            rawCallbackMetadata: params.payment.rawCallbackMetadata,
            paidAt: params.payment.paidAt ? new Date(params.payment.paidAt) : null,
            trackingNumber: params.payment.trackingNumber,
            sourceCardLast4: params.payment.sourceCardLast4,
            payerName: params.payment.payerName,
            receiptUrl: params.payment.receiptUrl,
            initialValidationResult: params.payment.initialValidationResult,
            rejectionReason: params.payment.rejectionReason,
            reviewedAt: params.payment.reviewedAt
              ? new Date(params.payment.reviewedAt)
              : null,
            reviewedBy: params.payment.reviewedBy,
            createdAt: new Date(params.payment.createdAt),
            updatedAt: new Date(params.payment.updatedAt),
          })
          .returning();
        createdPayment = insertedPayment;
      } catch (err: unknown) {
        const pgErr = err as { code?: string; cause?: { code?: string } };
        if (pgErr?.code === "23505" || pgErr?.cause?.code === "23505") {
          throw new DomainError(
            "conflict",
            "این شماره پیگیری همزمان برای پرداخت دیگری ثبت شده است.",
          );
        }
        throw err;
      }

      // 3. Insert Subscription if applicable (status: active_pending_payment_review)
      let mappedSub: UserSubscriptionRecord | undefined;
      if (params.subscription) {
        const [createdSub] = await tx
          .insert(userSubscriptions)
          .values({
            id: params.subscription.id,
            userId: params.subscription.userId,
            productId: params.subscription.productId,
            orderId: params.subscription.orderId,
            status: params.subscription.status,
            startedAt: new Date(params.subscription.startedAt),
            expiresAt: new Date(params.subscription.expiresAt),
            createdAt: new Date(params.subscription.createdAt),
            updatedAt: new Date(params.subscription.updatedAt),
          })
          .returning();
        if (createdSub) {
          mappedSub = this.mapSubscription(createdSub);
        }
      }

      // 3.5 Optional hook inside the exact same DB transaction (e.g. create special_exam attempt on tx)
      const resolvedResourceId = params.beforeEntitlement
        ? await params.beforeEntitlement(createdOrder.id as OrderId, tx)
        : null;

      // 4. Grant Entitlement if provided
      let finalEnt: UserEntitlementRecord | undefined;
      if (params.entitlement) {
        const ent: UserEntitlementRecord =
          resolvedResourceId !== null
            ? { ...params.entitlement, resourceId: resolvedResourceId }
            : params.entitlement;

        if (!(ent.resourceType === "special_exam" && !ent.resourceId)) {
          const [createdEnt] = await tx
            .insert(userEntitlements)
            .values({
              id: ent.id,
              userId: ent.userId,
              resourceType: ent.resourceType,
              resourceId: ent.resourceId,
              sourceType: ent.sourceType,
              orderId: ent.orderId,
              startsAt: new Date(ent.startsAt),
              expiresAt: ent.expiresAt ? new Date(ent.expiresAt) : null,
              createdAt: new Date(ent.createdAt),
              updatedAt: new Date(ent.updatedAt),
            })
            .onConflictDoNothing()
            .returning();

          if (createdEnt) {
            finalEnt = this.mapEntitlement(createdEnt);
          } else {
            const existingRows = await tx
              .select()
              .from(userEntitlements)
              .where(
                and(
                  eq(userEntitlements.userId, ent.userId),
                  eq(userEntitlements.resourceType, ent.resourceType),
                  ent.resourceId
                    ? eq(userEntitlements.resourceId, ent.resourceId)
                    : isNull(userEntitlements.resourceId),
                ),
              )
              .limit(1);
            if (existingRows[0]) {
              finalEnt = this.mapEntitlement(existingRows[0]);
            }
          }
        }
      }

      // 5. Link promotion redemption inside the exact same DB transaction
      //    so any failure rolls back order, payment, subscription, and entitlement.
      if (params.linkRedemption) {
        await params.linkRedemption(createdOrder.id as OrderId, tx);
      }

      return {
        order: this.mapOrder(createdOrder),
        payment: this.mapPayment(createdPayment),
        subscription: mappedSub,
        entitlement: finalEnt,
      };
    });
  }

  async listWalletTopupRequestsByUser(userId: UserId): Promise<PaymentRecord[]> {
    const rows = await this.db
      .select({
        payment: payments,
      })
      .from(payments)
      .innerJoin(orders, eq(payments.orderId, orders.id))
      .innerJoin(products, eq(orders.productId, products.id))
      .where(
        and(
          eq(payments.userId, userId),
          eq(products.type, "wallet_topup"),
        ),
      )
      .orderBy(desc(payments.createdAt));

    return rows.map((r) => this.mapPayment(r.payment));
  }

  // --- Mappers ---

  private mapProduct(row: typeof products.$inferSelect): ProductRecord {
    return {
      id: asProductId(row.id as any),
      code: row.code,
      type: row.type as any,
      title: row.title,
      description: row.description,
      price: row.price,
      currency: row.currency,
      targetType: row.targetType as any,
      targetId: row.targetId,
      durationDays: row.durationDays,
      active: row.active,
      metadata: (row.metadata as Record<string, unknown>) ?? {},
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    };
  }

  private mapOrder(row: typeof orders.$inferSelect): OrderRecord {
    return {
      id: asOrderId(row.id as any),
      userId: asUserId(row.userId as any),
      productId: asProductId(row.productId as any),
      orderNumber: row.orderNumber,
      amount: row.amount,
      currency: row.currency,
      status: row.status as any,
      metadata: (row.metadata as Record<string, unknown>) ?? {},
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private mapPayment(row: typeof payments.$inferSelect): PaymentRecord {
    return {
      id: asPaymentId(row.id as any),
      orderId: asOrderId(row.orderId as any),
      userId: asUserId(row.userId as any),
      amount: row.amount,
      currency: row.currency,
      gateway: row.gateway,
      authority: row.authority,
      transactionId: row.transactionId,
      status: row.status as any,
      idempotencyKey: row.idempotencyKey,
      rawCallbackMetadata:
        (row.rawCallbackMetadata as Record<string, unknown>) ?? null,
      paidAt:
        row.paidAt && !isNaN(row.paidAt.getTime())
          ? row.paidAt.toISOString()
          : null,
      trackingNumber: row.trackingNumber ?? null,
      sourceCardLast4: row.sourceCardLast4 ?? null,
      payerName: row.payerName ?? null,
      receiptUrl: row.receiptUrl ?? null,
      initialValidationResult:
        (row.initialValidationResult as Record<string, unknown>) ?? null,
      rejectionReason: row.rejectionReason ?? null,
      reviewedAt:
        row.reviewedAt && !isNaN(row.reviewedAt.getTime())
          ? row.reviewedAt.toISOString()
          : null,
      reviewedBy: row.reviewedBy ?? null,
      createdAt:
        row.createdAt && !isNaN(row.createdAt.getTime())
          ? row.createdAt.toISOString()
          : new Date().toISOString(),
      updatedAt:
        row.updatedAt && !isNaN(row.updatedAt.getTime())
          ? row.updatedAt.toISOString()
          : new Date().toISOString(),
    };
  }

  private mapSubscription(
    row: typeof userSubscriptions.$inferSelect,
  ): UserSubscriptionRecord {
    return {
      id: asUserSubscriptionId(row.id as any),
      userId: asUserId(row.userId as any),
      productId: asProductId(row.productId as any),
      orderId: row.orderId ? asOrderId(row.orderId as any) : null,
      status: row.status as any,
      startedAt: row.startedAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private mapEntitlement(
    row: typeof userEntitlements.$inferSelect,
  ): UserEntitlementRecord {
    return {
      id: asUserEntitlementId(row.id as any),
      userId: asUserId(row.userId as any),
      resourceType: row.resourceType as any,
      resourceId: row.resourceId,
      sourceType: row.sourceType as any,
      orderId: row.orderId ? asOrderId(row.orderId as any) : null,
      startsAt: row.startsAt.toISOString(),
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

// ---------------------------------------------------------------------------
// In-Memory Implementation for Fast Unit & Integration Testing
// ---------------------------------------------------------------------------

export class InMemoryCommerceStore implements CommerceStore {
  public products: ProductRecord[] = [];
  public orders: OrderRecord[] = [];
  public payments: PaymentRecord[] = [];
  public subscriptions: UserSubscriptionRecord[] = [];
  public entitlements: UserEntitlementRecord[] = [];

  constructor() {
    // Seed default subscription plans
    this.products = [
      {
        id: asProductId("11111111-1111-4111-8111-111111111111" as any),
        code: "sub_monthly",
        type: "subscription",
        title: "اشتراک ماهانه آوانا",
        description: "دسترسی کامل یک‌ماهه به تمام محتوای ویژه",
        price: 99000,
        currency: "toman",
        targetType: "plan",
        targetId: null,
        durationDays: 30,
        active: true,
        metadata: {},
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      },
      {
        id: asProductId("22222222-2222-4222-8222-222222222222" as any),
        code: "sub_quarterly",
        type: "subscription",
        title: "اشتراک سه‌ماهه آوانا",
        description: "دسترسی کامل سه‌ماهه به تمام محتوای ویژه",
        price: 199000,
        currency: "toman",
        targetType: "plan",
        targetId: null,
        durationDays: 90,
        active: true,
        metadata: {},
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      },
      {
        id: asProductId("33333333-3333-4333-8333-333333333333" as any),
        code: "sub_yearly",
        type: "subscription",
        title: "اشتراک سالانه آوانا",
        description: "دسترسی کامل دوازده‌ماهه به تمام محتوای ویژه",
        price: 599000,
        currency: "toman",
        targetType: "plan",
        targetId: null,
        durationDays: 365,
        active: true,
        metadata: {},
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      },
      {
        id: asProductId("44444444-4444-4444-8444-444444444444" as any),
        code: "wallet_topup",
        type: "wallet_topup",
        title: "شارژ کیف پول",
        description: "افزایش موجودی و اعتبار کیف پول جهت استفاده از خدمات و تولید محتوای هوشمند",
        price: 0,
        currency: "toman",
        targetType: "wallet",
        targetId: null,
        durationDays: null,
        active: true,
        metadata: { isDynamicPrice: true },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      },
    ];
  }

  // --- Products ---

  async findProductById(id: ProductId): Promise<ProductRecord | null> {
    const p = this.products.find((x) => x.id === id && x.deletedAt === null);
    return p ? { ...p } : null;
  }

  async findProductByCode(code: string): Promise<ProductRecord | null> {
    const p = this.products.find(
      (x) => x.code === code && x.deletedAt === null,
    );
    return p ? { ...p } : null;
  }

  async findActiveProductByTarget(
    targetType: string,
    targetId: string,
  ): Promise<ProductRecord | null> {
    const p = this.products.find(
      (x) =>
        ((x.targetType === targetType && x.targetId === targetId) ||
          (targetType === "course" &&
            x.targetType === "course_publication" &&
            (x.metadata as any)?.courseId === targetId)) &&
        ((x as any).active ?? (x as any).isActive ?? true) &&
        x.deletedAt === null,
    );
    return p ? { ...p } : null;
  }

  async findProductByTarget(
    targetType: string,
    targetId: string,
  ): Promise<ProductRecord | null> {
    const p = this.products.find(
      (x) =>
        ((x.targetType === targetType && x.targetId === targetId) ||
          (targetType === "course" &&
            x.targetType === "course_publication" &&
            (x.metadata as any)?.courseId === targetId)) &&
        x.deletedAt === null,
    );
    return p ? { ...p } : null;
  }

  async listActiveProducts(): Promise<ProductRecord[]> {
    return this.products
      .filter((x) => ((x as any).active ?? (x as any).isActive ?? true) && x.deletedAt === null)
      .map((p) => ({ ...p }));
  }

  async createProduct(product: ProductRecord): Promise<ProductRecord> {
    const record: ProductRecord = {
      ...product,
      active: (product as any).active ?? (product as any).isActive ?? true,
    };
    this.products.push(record);
    return { ...record };
  }

  async updateProduct(
    id: ProductId,
    patch: Partial<ProductRecord>,
  ): Promise<ProductRecord | null> {
    const idx = this.products.findIndex(
      (x) => x.id === id && x.deletedAt === null,
    );
    if (idx === -1) return null;
    const now = new Date().toISOString();
    this.products[idx] = {
      ...this.products[idx],
      ...patch,
      updatedAt: now,
    };
    return { ...this.products[idx] };
  }

  // --- Orders ---

  async findOrderById(id: OrderId): Promise<OrderRecord | null> {
    const o = this.orders.find((x) => x.id === id);
    return o ? { ...o } : null;
  }

  async findOrderByNumber(orderNumber: string): Promise<OrderRecord | null> {
    const o = this.orders.find((x) => x.orderNumber === orderNumber);
    return o ? { ...o } : null;
  }

  async listOrdersByUser(userId: UserId): Promise<OrderRecord[]> {
    return this.orders.filter((x) => x.userId === userId).map((o) => ({ ...o }));
  }

  async createOrder(order: OrderRecord): Promise<OrderRecord> {
    this.orders.push({ ...order });
    return { ...order };
  }

  async updateOrderStatus(
    id: OrderId,
    status: OrderRecord["status"],
  ): Promise<OrderRecord | null> {
    const o = this.orders.find((x) => x.id === id);
    if (!o) return null;
    o.status = status;
    o.updatedAt = new Date().toISOString();
    return { ...o };
  }

  async claimOrderForAnalyticsPurchase(orderId: OrderId): Promise<OrderRecord | null> {
    const o = this.orders.find((x) => x.id === orderId);
    if (!o) return null;
    const metadata = (o.metadata ?? {}) as Record<string, unknown>;
    const analytics = (metadata.analytics ?? {}) as Record<string, unknown>;
    if (
      analytics.purchase_status === "sent" ||
      analytics.purchase_status === "skipped_no_consent" ||
      analytics.purchase_status === "skipped_no_client_id"
    ) {
      return null;
    }

    const nowEpoch = Date.now();
    const leaseDurationMs = 15 * 60 * 1000;

    if (analytics.purchase_status === "processing") {
      const claimedEpoch = typeof analytics.claimed_at_epoch === "number"
        ? analytics.claimed_at_epoch
        : typeof analytics.claimed_at === "string"
        ? Date.parse(analytics.claimed_at)
        : NaN;
      if (!Number.isNaN(claimedEpoch) && nowEpoch - claimedEpoch < leaseDurationMs) {
        return null;
      }
    }

    const claimId = randomUUID();
    const nowIso = new Date(nowEpoch).toISOString();

    o.metadata = {
      ...metadata,
      analytics: {
        ...analytics,
        purchase_status: "processing",
        claim_id: claimId,
        claimed_at: nowIso,
        claimed_at_epoch: nowEpoch,
      },
    };
    return { ...o };
  }

  async recordOrderAnalyticsPurchaseResult(
    orderId: OrderId,
    status: "sent" | "failed" | "skipped_no_client_id" | "skipped_no_consent",
    claimId?: string,
    error?: string,
  ): Promise<void> {
    const o = this.orders.find((x) => x.id === orderId);
    if (!o) return;
    const metadata = (o.metadata ?? {}) as Record<string, unknown>;
    const analytics = (metadata.analytics ?? {}) as Record<string, unknown>;

    // Never overwrite if already sent
    if (analytics.purchase_status === "sent") {
      return;
    }

    // Never overwrite skipped_no_consent unless recording skipped_no_consent
    if (status !== "skipped_no_consent" && analytics.purchase_status === "skipped_no_consent") {
      return;
    }

    // If claimId provided, strictly match claim_id
    if (claimId && analytics.claim_id !== claimId) {
      return;
    }

    o.metadata = {
      ...metadata,
      analytics: {
        ...analytics,
        purchase_status: status,
        purchase_reported_at: new Date().toISOString(),
        ...(error ? { last_error: error.slice(0, 200) } : {}),
      },
    };
  }

  async revokeOrderAnalyticsConsent(orderId: OrderId): Promise<void> {
    const o = this.orders.find((x) => x.id === orderId);
    if (!o) return;
    const metadata = (o.metadata ?? {}) as Record<string, unknown>;
    const analytics = (metadata.analytics ?? {}) as Record<string, unknown>;
    if (analytics.purchase_status === "sent") {
      return;
    }
    o.metadata = {
      ...metadata,
      analytics: {
        ...analytics,
        consent: "denied",
        revoked_at: new Date().toISOString(),
        purchase_status: "skipped_no_consent",
        claim_id: null,
      },
    };
  }

  async revokeUserAnalyticsConsent(userId: UserId): Promise<number> {
    let count = 0;
    const nowIso = new Date().toISOString();
    for (const o of this.orders) {
      if (o.userId === userId) {
        const metadata = (o.metadata ?? {}) as Record<string, unknown>;
        const analytics = (metadata.analytics ?? {}) as Record<string, unknown>;
        if (analytics.purchase_status !== "sent") {
          o.metadata = {
            ...metadata,
            analytics: {
              ...analytics,
              consent: "denied",
              revoked_at: nowIso,
              purchase_status: "skipped_no_consent",
              claim_id: null,
            },
          };
          count++;
        }
      }
    }
    return count;
  }


  // --- Payments ---

  async findPaymentById(id: PaymentId): Promise<PaymentRecord | null> {
    const p = this.payments.find((x) => x.id === id);
    return p ? { ...p } : null;
  }

  async findPaymentByAuthority(authority: string): Promise<PaymentRecord | null> {
    const p = this.payments.find((x) => x.authority === authority);
    return p ? { ...p } : null;
  }

  async findPaymentByIdempotencyKey(
    key: string,
  ): Promise<PaymentRecord | null> {
    const p = this.payments.find((x) => x.idempotencyKey === key);
    return p ? { ...p } : null;
  }

  async findPaymentByTrackingNumber(
    trackingNumber: string,
  ): Promise<PaymentRecord | null> {
    const matches = this.payments
      .filter((x) => x.trackingNumber === trackingNumber)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return matches[0] ? { ...matches[0] } : null;
  }

  async findActivePaymentByTrackingNumber(
    trackingNumber: string,
  ): Promise<PaymentRecord | null> {
    const p = this.payments.find(
      (x) =>
        x.trackingNumber === trackingNumber &&
        !(INACTIVE_PAYMENT_STATUSES as readonly string[]).includes(x.status),
    );
    return p ? { ...p } : null;
  }

  async countPaymentsByTrackingNumber(trackingNumber: string): Promise<number> {
    return this.payments.filter((x) => x.trackingNumber === trackingNumber).length;
  }

  async findPaymentByReceiptUrl(
    receiptUrl: string,
  ): Promise<PaymentRecord | null> {
    const candidates = new Set(buildExactReceiptUrlCandidates(receiptUrl));
    if (candidates.size === 0) return null;
    const p = this.payments.find(
      (x) => x.receiptUrl !== null && x.receiptUrl !== undefined && candidates.has(x.receiptUrl),
    );
    return p ? { ...p } : null;
  }

  async findPendingCardToCardPaymentByUser(
    userId: UserId,
  ): Promise<PaymentRecord | null> {
    const p = this.payments.find(
      (x) =>
        x.userId === userId &&
        x.gateway === "card_to_card" &&
        x.status === "pending_admin_review",
    );
    return p ? { ...p } : null;
  }

  async findDuplicateCardToCardPayment(params: {
    trackingNumber: string;
    amount: number;
    sourceCardLast4: string;
  }): Promise<PaymentRecord | null> {
    const p = this.payments.find(
      (x) =>
        x.trackingNumber === params.trackingNumber &&
        x.amount === params.amount &&
        x.sourceCardLast4 === params.sourceCardLast4 &&
        !(INACTIVE_PAYMENT_STATUSES as readonly string[]).includes(x.status),
    );
    return p ? { ...p } : null;
  }

  async createPayment(payment: PaymentRecord): Promise<PaymentRecord> {
    if (
      payment.idempotencyKey &&
      this.payments.some((x) => x.idempotencyKey === payment.idempotencyKey)
    ) {
      throw new DomainError(
        "conflict",
        "این شماره پیگیری قبلاً برای پرداخت دیگری ثبت شده است.",
      );
    }
    this.payments.push({ ...payment });
    return { ...payment };
  }

  async updatePayment(
    id: PaymentId,
    updates: Partial<PaymentRecord>,
  ): Promise<PaymentRecord | null> {
    const p = this.payments.find((x) => x.id === id);
    if (!p) return null;
    Object.assign(p, updates, { updatedAt: new Date().toISOString() });
    return { ...p };
  }

  // --- Subscriptions ---

  async findActiveSubscription(
    userId: UserId,
    referenceDate: Date = new Date(),
  ): Promise<UserSubscriptionRecord | null> {
    const active = this.subscriptions.filter(
      (s) =>
        s.userId === userId &&
        (s.status === "active" ||
          s.status === "active_pending_payment_review") &&
        new Date(s.expiresAt).getTime() > referenceDate.getTime(),
    );
    active.sort(
      (a, b) =>
        new Date(b.expiresAt).getTime() - new Date(a.expiresAt).getTime(),
    );
    return active[0] ? { ...active[0] } : null;
  }

  async listSubscriptionsByUser(
    userId: UserId,
  ): Promise<UserSubscriptionRecord[]> {
    return this.subscriptions
      .filter((s) => s.userId === userId)
      .map((s) => ({ ...s }));
  }

  async createSubscription(
    subscription: UserSubscriptionRecord,
  ): Promise<UserSubscriptionRecord> {
    this.subscriptions.push({ ...subscription });
    return { ...subscription };
  }

  async hasPreviousSuccessfulSubscriptionPurchase(
    userId: UserId,
    excludeOrderId?: OrderId,
    excludeSubscriptionId?: UserSubscriptionId,
  ): Promise<boolean> {
    let currentCreatedAt: number | null = null;
    if (excludeOrderId) {
      const curOrder = this.orders.find((o) => o.id === excludeOrderId);
      if (curOrder) {
        currentCreatedAt = new Date(curOrder.createdAt).getTime();
      }
    } else if (excludeSubscriptionId) {
      const curSub = this.subscriptions.find((s) => s.id === excludeSubscriptionId);
      if (curSub) {
        currentCreatedAt = new Date(curSub.createdAt).getTime();
      }
    }

    const isSubscriptionProduct = (productId: ProductId): boolean => {
      const prod = this.products.find((p) => p.id === productId);
      return prod?.type === "subscription";
    };

    // 1. Primary criterion: Paid order for a subscription product created before this one
    const hasPaidOrder = this.orders.some((o) => {
      if (o.userId !== userId) return false;
      if (excludeOrderId && o.id === excludeOrderId) return false;
      if (o.status !== "paid") return false;
      if (!isSubscriptionProduct(o.productId)) return false;

      if (currentCreatedAt !== null) {
        const orderTime = new Date(o.createdAt).getTime();
        if (orderTime < currentCreatedAt) return true;
        if (orderTime === currentCreatedAt && excludeOrderId && o.id < excludeOrderId) return true;
        return false;
      }
      return true;
    });

    if (hasPaidOrder) {
      return true;
    }

    // 2. Consistency / fallback criterion: Activated subscription record tied to an order created before this one
    const hasSuccessfulSub = this.subscriptions.some((s) => {
      if (s.userId !== userId) return false;
      if (excludeSubscriptionId && s.id === excludeSubscriptionId) return false;
      if (excludeOrderId && s.orderId === excludeOrderId) return false;
      if (!s.orderId) return false;
      if (
        s.status === "active_pending_payment_review" ||
        s.status === "cancelled_payment_rejected"
      ) {
        return false;
      }
      if (s.status !== "active" && s.status !== "expired" && s.status !== "cancelled") {
        return false;
      }
      if (!isSubscriptionProduct(s.productId)) return false;

      if (currentCreatedAt !== null) {
        const orderOfSub = s.orderId ? this.orders.find((o) => o.id === s.orderId) : null;
        const subTime = orderOfSub
          ? new Date(orderOfSub.createdAt).getTime()
          : new Date(s.createdAt).getTime();
        const subTieId = orderOfSub ? orderOfSub.id : s.id;
        const curTieId = excludeOrderId ?? excludeSubscriptionId;

        if (subTime < currentCreatedAt) return true;
        if (subTime === currentCreatedAt && curTieId && subTieId < curTieId) return true;
        return false;
      }
      return true;
    });

    return hasSuccessfulSub;
  }

  // --- Entitlements ---

  async findActiveEntitlement(
    userId: UserId,
    resourceType: EntitlementResourceType,
    resourceId?: string | null,
    referenceDate: Date = new Date(),
  ): Promise<UserEntitlementRecord | null> {
    const active = this.entitlements.filter((e) => {
      if (e.userId !== userId || e.resourceType !== resourceType) return false;
      if (resourceId && e.resourceId !== resourceId) return false;
      if (resourceType === "subscription" && e.resourceId !== null) return false;
      if (
        e.expiresAt !== null &&
        new Date(e.expiresAt).getTime() <= referenceDate.getTime()
      ) {
        return false;
      }
      return true;
    });
    return active[0] ? { ...active[0] } : null;
  }

  async listActiveEntitlements(
    userId: UserId,
    referenceDate: Date = new Date(),
  ): Promise<UserEntitlementRecord[]> {
    return this.entitlements
      .filter((e) => {
        if (e.userId !== userId) return false;
        if (
          e.expiresAt !== null &&
          new Date(e.expiresAt).getTime() <= referenceDate.getTime()
        ) {
          return false;
        }
        return true;
      })
      .map((e) => ({ ...e }));
  }

  async grantEntitlement(
    entitlement: UserEntitlementRecord,
  ): Promise<UserEntitlementRecord> {
    const existing = await this.findActiveEntitlement(
      entitlement.userId,
      entitlement.resourceType,
      entitlement.resourceId,
    );
    if (existing && existing.expiresAt === null && entitlement.expiresAt === null) {
      return { ...existing };
    }
    this.entitlements.push({ ...entitlement });
    return { ...entitlement };
  }

  async completePaymentTransaction(params: {
    paymentId: PaymentId;
    orderId: OrderId;
    transactionId: string;
    paidAt: string;
    rawMetadata?: Record<string, unknown>;
    subscriptionToCreate?: UserSubscriptionRecord;
    entitlementToCreate: UserEntitlementRecord;
  }): Promise<{
    payment: PaymentRecord;
    order: OrderRecord;
    subscription?: UserSubscriptionRecord;
    entitlement: UserEntitlementRecord;
  }> {
    const payment = await this.updatePayment(params.paymentId, {
      status: "paid",
      transactionId: params.transactionId,
      paidAt: params.paidAt,
      rawCallbackMetadata: params.rawMetadata ?? null,
    });
    const order = await this.updateOrderStatus(params.orderId, "paid");

    let sub: UserSubscriptionRecord | undefined;
    if (params.subscriptionToCreate) {
      sub = await this.createSubscription(params.subscriptionToCreate);
    }

    const ent = await this.grantEntitlement(params.entitlementToCreate);

    return {
      payment: payment!,
      order: order!,
      subscription: sub,
      entitlement: ent,
    };
  }

  async submitCardToCardTransaction(params: {
    order: OrderRecord;
    payment: PaymentRecord;
    subscription?: UserSubscriptionRecord;
    entitlement?: UserEntitlementRecord;
    beforeEntitlement?: (orderId: OrderId, tx?: DbClient) => Promise<string | null>;
    linkRedemption?: (orderId: OrderId, tx?: DbClient) => Promise<void>;
  }): Promise<{
    order: OrderRecord;
    payment: PaymentRecord;
    subscription?: UserSubscriptionRecord;
    entitlement?: UserEntitlementRecord;
  }> {
    const ordersLen = this.orders.length;
    const paymentsLen = this.payments.length;
    const subsLen = this.subscriptions.length;
    const entsLen = this.entitlements.length;

    try {
      const order = await this.createOrder(params.order);
      const payment = await this.createPayment(params.payment);
      const subscription = params.subscription
        ? await this.createSubscription(params.subscription)
        : undefined;
      const resolvedResourceId = params.beforeEntitlement
        ? await params.beforeEntitlement(order.id)
        : null;
      const effectiveEntitlement: UserEntitlementRecord | undefined = params.entitlement
        ? resolvedResourceId !== null
          ? { ...params.entitlement, resourceId: resolvedResourceId }
          : params.entitlement
        : undefined;
      const entitlement =
        effectiveEntitlement &&
        !(effectiveEntitlement.resourceType === "special_exam" && !effectiveEntitlement.resourceId)
          ? await this.grantEntitlement(effectiveEntitlement)
          : undefined;

      if (params.linkRedemption) {
        await params.linkRedemption(order.id);
      }

      return {
        order,
        payment,
        subscription,
        entitlement,
      };
    } catch (err) {
      this.orders.length = ordersLen;
      this.payments.length = paymentsLen;
      this.subscriptions.length = subsLen;
      this.entitlements.length = entsLen;
      throw err;
    }
  }

  async listWalletTopupRequestsByUser(userId: UserId): Promise<PaymentRecord[]> {
    const topupOrderIds = new Set(
      this.orders
        .filter((o) => {
          if (o.userId !== userId) return false;
          const prod = this.products.find((p) => p.id === o.productId);
          return (
            prod?.type === "wallet_topup" ||
            (o.metadata as Record<string, unknown> | null)?.type === "wallet_topup"
          );
        })
        .map((o) => o.id),
    );

    return this.payments
      .filter((p) => p.userId === userId && topupOrderIds.has(p.orderId))
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
  }
}
