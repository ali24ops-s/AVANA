/**
 * Phase 3 Real PostgreSQL Integration Test Suite.
 *
 * Uses two independent PostgreSQL connections (`clientA` and `clientB`) guarded by
 * `./pg-test-guard.ts` (strictly fail-closed to `TEST_DATABASE_URL` on localhost
 * targeting `avana_exam_test` as `avana_exam_test_user`).
 *
 * Never falls back to `DATABASE_URL` or `STAGING_DATABASE_URL`.
 * If `TEST_DATABASE_URL` is not configured or PostgreSQL is unreachable, tests are
 * cleanly skipped (`UNRUN`) rather than faked with in-memory stores.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { createDbClient } from "@avana/database/client";
import * as schema from "@avana/database/schema";
import {
  type Actor,
  type OrderId,
  type QuizAttemptId,
  type QuizAttemptRecord,
  type UUID,
  DomainError,
  asPaymentId,
  asProductId,
  asUserEntitlementId,
  asUserId,
  calculateSpecialExamPrice,
} from "@avana/domain";
import { DrizzleCommerceStore } from "../modules/commerce/commerce-store.js";
import { CommerceService } from "../modules/commerce/commerce-service.js";
import { PromotionService } from "../modules/commerce/promotion-service.js";
import { DrizzleWalletStore } from "../modules/wallet/wallet-store.js";
import { WalletService } from "../modules/wallet/wallet-service.js";
import { DrizzleQuizAttemptStore } from "../modules/study/drizzle-stores.js";
import { DrizzleAdminStore } from "../modules/admin/drizzle-stores.js";
import { MockPaymentGateway } from "../modules/commerce/gateway/mock-gateway.js";
import {
  assertSafeDestructiveTestOperation,
  resolveSafePostgresTestUrl,
} from "./pg-test-guard.js";

/* eslint-disable no-secrets/no-secrets */
describe("Phase 3 Real PostgreSQL Integration: Free Orders, Atomic Attempt & Stats", () => {
  let dbUrl = "";
  let clientA: ReturnType<typeof createDbClient> | null = null;
  let clientB: ReturnType<typeof createDbClient> | null = null;
  let isConnected = false;

  let commerceStoreA: DrizzleCommerceStore;
  let commerceStoreB: DrizzleCommerceStore;
  let promoServiceA: PromotionService;
  let promoServiceB: PromotionService;
  let commerceServiceA: CommerceService;
  let commerceServiceB: CommerceService;
  let quizAttemptStoreA: DrizzleQuizAttemptStore;
  let adminStoreA: DrizzleAdminStore;

  const createdUserIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdPromoIds: string[] = [];
  const createdAttemptIds: string[] = [];

  beforeAll(async () => {
    const rawUrl = process.env.TEST_DATABASE_URL?.trim();
    if (!rawUrl) {
      return;
    }

    // Strict fail-closed validation: rejects DATABASE_URL, STAGING_DATABASE_URL,
    // non-localhost hosts, wrong DB names, and privileged users.
    dbUrl = resolveSafePostgresTestUrl();
    clientA = createDbClient(dbUrl);
    clientB = createDbClient(dbUrl);

    try {
      await clientA.db.execute(sql`SELECT 1;`);
      await clientB.db.execute(sql`SELECT 1;`);
      isConnected = true;
    } catch {
      await clientA.close().catch(() => {});
      await clientB.close().catch(() => {});
      clientA = null;
      clientB = null;
      return;
    }

    commerceStoreA = new DrizzleCommerceStore(clientA.db);
    commerceStoreB = new DrizzleCommerceStore(clientB.db);

    const walletServiceA = new WalletService(new DrizzleWalletStore(clientA.db));
    const walletServiceB = new WalletService(new DrizzleWalletStore(clientB.db));

    promoServiceA = new PromotionService(clientA.db, walletServiceA);
    promoServiceB = new PromotionService(clientB.db, walletServiceB);

    commerceServiceA = new CommerceService(
      commerceStoreA,
      new MockPaymentGateway(),
      undefined,
      undefined,
      undefined,
      { enabled: true, destinationCardNumber: "5894631131738239" },
      undefined,
      { onlinePaymentEnabled: false, mockPaymentEnabled: false },
      undefined,
      undefined,
      walletServiceA,
      undefined,
      promoServiceA,
    );

    commerceServiceB = new CommerceService(
      commerceStoreB,
      new MockPaymentGateway(),
      undefined,
      undefined,
      undefined,
      { enabled: true, destinationCardNumber: "5894631131738239" },
      undefined,
      { onlinePaymentEnabled: false, mockPaymentEnabled: false },
      undefined,
      undefined,
      walletServiceB,
      undefined,
      promoServiceB,
    );

    quizAttemptStoreA = new DrizzleQuizAttemptStore(clientA.db);
    adminStoreA = new DrizzleAdminStore(clientA.db);
  });

  afterAll(async () => {
    if (!isConnected || !clientA || !clientB) {
      return;
    }
    assertSafeDestructiveTestOperation("c2c_phase3_pg_cleanup", dbUrl);
    try {
      for (const attemptId of createdAttemptIds) {
        await clientA.db
          .delete(schema.quizAttempts)
          .where(eq(schema.quizAttempts.id, attemptId))
          .catch(() => {});
      }
      for (const promoId of createdPromoIds) {
        await clientA.db
          .delete(schema.promotionRedemptions)
          .where(eq(schema.promotionRedemptions.promotionId, promoId))
          .catch(() => {});
        await clientA.db
          .delete(schema.promotionCodes)
          .where(eq(schema.promotionCodes.promotionId, promoId))
          .catch(() => {});
        await clientA.db
          .delete(schema.promotions)
          .where(eq(schema.promotions.id, promoId))
          .catch(() => {});
      }
      for (const userId of createdUserIds) {
        await clientA.db
          .delete(schema.users)
          .where(eq(schema.users.id, userId))
          .catch(() => {});
      }
      for (const productId of createdProductIds) {
        await clientA.db
          .delete(schema.products)
          .where(eq(schema.products.id, productId))
          .catch(() => {});
      }
    } finally {
      await clientA.close().catch(() => {});
      await clientB.close().catch(() => {});
    }
  });

  async function seedUser(): Promise<Actor> {
    const id = randomUUID();
    createdUserIds.push(id);
    await clientA!.db.insert(schema.users).values({
      id,
      email: `pg_phase3_${id.slice(0, 8)}@avana.test`,
      name: "Phase3 PG Test User",
      passwordHash: "hash_test",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return { userId: asUserId(id as UUID), role: "student" };
  }

  async function seedProduct(params: {
    type: "subscription" | "course" | "special_exam";
    price: number;
    targetType?: string | null;
    targetId?: string | null;
    durationDays?: number | null;
    metadata?: Record<string, unknown>;
  }): Promise<string> {
    const id = randomUUID();
    createdProductIds.push(id);
    await clientA!.db.insert(schema.products).values({
      id,
      code: `pg_p3_${id.slice(0, 10)}`,
      type: params.type,
      title: `PG Test ${params.type}`,
      price: params.price,
      currency: "toman",
      targetType: params.targetType ?? params.type,
      targetId: params.targetId ?? null,
      durationDays: params.durationDays ?? (params.type === "subscription" ? 30 : null),
      active: true,
      metadata: params.metadata ?? {},
    });
    return id;
  }

  async function seedPercentCoupon(params: {
    code: string;
    benefitValue: number;
    totalUsageLimit?: number | null;
    perUserUsageLimit?: number | null;
  }): Promise<{ promotionId: string; code: string }> {
    const promotionId = randomUUID();
    const codeId = randomUUID();
    createdPromoIds.push(promotionId);
    const now = new Date();

    await clientA!.db.insert(schema.promotions).values({
      id: promotionId,
      name: `PG Coupon ${params.code}`,
      benefitType: "percentage_discount",
      benefitValue: params.benefitValue,
      totalUsageLimit: params.totalUsageLimit ?? null,
      perUserUsageLimit: params.perUserUsageLimit ?? null,
      active: true,
      createdAt: now,
      updatedAt: now,
    });

    await clientA!.db.insert(schema.promotionCodes).values({
      id: codeId,
      promotionId,
      code: params.code,
      active: true,
      createdAt: now,
    });

    return { promotionId, code: params.code };
  }

  it("1. handles two concurrent completeFreeOrder calls with same Idempotency Key across two connections", async (ctx) => {
    if (!isConnected) {
      ctx.skip();
      return;
    }

    const user = await seedUser();
    const productId = await seedProduct({ type: "subscription", price: 200_000 });
    const { promotionId, code } = await seedPercentCoupon({
      code: `PG_IDEMP_${randomUUID().slice(0, 6).toUpperCase()}`,
      benefitValue: 100,
      perUserUsageLimit: 1,
    });

    const idempotencyKey = `op-${randomUUID()}`;

    const [resA, resB] = await Promise.all([
      commerceServiceA.completeFreeOrder(
        user,
        { productId: asProductId(productId), couponCode: code, idempotencyKey },
        "req-pg-idemp-a",
      ),
      commerceServiceB.completeFreeOrder(
        user,
        { productId: asProductId(productId), couponCode: code, idempotencyKey },
        "req-pg-idemp-b",
      ),
    ]);

    expect(resA.orderId).toBe(resB.orderId);
    expect(resA.paymentId).toBe(resB.paymentId);

    const userOrders = await clientA!.db
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.userId, user.userId));
    const userPayments = await clientA!.db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.userId, user.userId));
    const userEntitlementsRows = await clientA!.db
      .select()
      .from(schema.userEntitlements)
      .where(eq(schema.userEntitlements.userId, user.userId));
    const promoRedemptions = await clientA!.db
      .select()
      .from(schema.promotionRedemptions)
      .where(
        and(
          eq(schema.promotionRedemptions.promotionId, promotionId),
          eq(schema.promotionRedemptions.status, "completed"),
        ),
      );

    expect(userOrders).toHaveLength(1);
    expect(userPayments).toHaveLength(1);
    expect(userEntitlementsRows).toHaveLength(1);
    expect(promoRedemptions).toHaveLength(1);
  });

  it("2. enforces totalUsageLimit=1 under concurrent completeFreeOrder calls with distinct Idempotency Keys across two connections", async (ctx) => {
    if (!isConnected) {
      ctx.skip();
      return;
    }

    const userA = await seedUser();
    const userB = await seedUser();
    const productId = await seedProduct({ type: "subscription", price: 200_000 });
    const { promotionId, code } = await seedPercentCoupon({
      code: `PG_RACE_${randomUUID().slice(0, 6).toUpperCase()}`,
      benefitValue: 100,
      totalUsageLimit: 1,
      perUserUsageLimit: 1,
    });

    const settled = await Promise.allSettled([
      commerceServiceA.completeFreeOrder(
        userA,
        {
          productId: asProductId(productId),
          couponCode: code,
          idempotencyKey: `race-a-${randomUUID()}`,
        },
        "req-pg-race-a",
      ),
      commerceServiceB.completeFreeOrder(
        userB,
        {
          productId: asProductId(productId),
          couponCode: code,
          idempotencyKey: `race-b-${randomUUID()}`,
        },
        "req-pg-race-b",
      ),
    ]);

    expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(settled.filter((r) => r.status === "rejected")).toHaveLength(1);

    const activeRedemptions = await clientA!.db
      .select()
      .from(schema.promotionRedemptions)
      .where(
        and(
          eq(schema.promotionRedemptions.promotionId, promotionId),
          eq(schema.promotionRedemptions.status, "completed"),
        ),
      );
    expect(activeRedemptions).toHaveLength(1);
  });

  it("3. rolls back Order, Payment, and cancels Redemption when PostgreSQL rejects Entitlement insert", async (ctx) => {
    if (!isConnected) {
      ctx.skip();
      return;
    }

    const user = await seedUser();
    // course product with targetId=null triggers real PostgreSQL CHECK constraint violation
    // (`chk_user_entitlements_resource_id`) on user_entitlements insert inside the tx.
    const invalidCourseProductId = await seedProduct({
      type: "course",
      price: 150_000,
      targetType: "course",
      targetId: null,
    });
    const { promotionId, code } = await seedPercentCoupon({
      code: `PG_ENTFAIL_${randomUUID().slice(0, 6).toUpperCase()}`,
      benefitValue: 100,
      totalUsageLimit: 1,
    });

    await expect(
      commerceServiceA.completeFreeOrder(
        user,
        { productId: asProductId(invalidCourseProductId), couponCode: code },
        "req-pg-ent-fail",
      ),
    ).rejects.toThrow();

    const ordersRows = await clientA!.db
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.userId, user.userId));
    const paymentsRows = await clientA!.db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.userId, user.userId));
    const entitlementsRows = await clientA!.db
      .select()
      .from(schema.userEntitlements)
      .where(eq(schema.userEntitlements.userId, user.userId));
    const redemptionsRows = await clientA!.db
      .select()
      .from(schema.promotionRedemptions)
      .where(eq(schema.promotionRedemptions.promotionId, promotionId));

    expect(ordersRows).toHaveLength(0);
    expect(paymentsRows).toHaveLength(0);
    expect(entitlementsRows).toHaveLength(0);
    // Atomic single-tx reservation: failed Entitlement insert rolls back before any redemption row is committed
    expect(redemptionsRows).toHaveLength(0);
  });

  it("4. rolls back Order, Payment, Subscription, and Entitlement when finalizePromotionForPaidOrder fails", async (ctx) => {
    if (!isConnected) {
      ctx.skip();
      return;
    }

    const user = await seedUser();
    const productId = await seedProduct({ type: "subscription", price: 200_000 });
    const { promotionId, code } = await seedPercentCoupon({
      code: `PG_FINFAIL_${randomUUID().slice(0, 6).toUpperCase()}`,
      benefitValue: 100,
      totalUsageLimit: 1,
    });

    const finalizeSpy = vi
      .spyOn(promoServiceA, "finalizePromotionForPaidOrder")
      .mockRejectedValueOnce(new Error("simulated_finalize_failure"));

    try {
      await expect(
        commerceServiceA.completeFreeOrder(
          user,
          { productId: asProductId(productId), couponCode: code },
          "req-pg-fin-fail",
        ),
      ).rejects.toThrow("simulated_finalize_failure");
    } finally {
      finalizeSpy.mockRestore();
    }

    const ordersRows = await clientA!.db
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.userId, user.userId));
    const paymentsRows = await clientA!.db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.userId, user.userId));
    const subsRows = await clientA!.db
      .select()
      .from(schema.userSubscriptions)
      .where(eq(schema.userSubscriptions.userId, user.userId));
    const redemptionsRows = await clientA!.db
      .select()
      .from(schema.promotionRedemptions)
      .where(eq(schema.promotionRedemptions.promotionId, promotionId));

    expect(ordersRows).toHaveLength(0);
    expect(paymentsRows).toHaveLength(0);
    expect(subsRows).toHaveLength(0);
    // Atomic single-tx reservation: failed finalize rolls back the redemption insert inside the same tx
    expect(redemptionsRows).toHaveLength(0);
  });

  it("5. rolls back quiz_attempts row atomically when transaction fails after special_exam Attempt creation on tx", async (ctx) => {
    if (!isConnected) {
      ctx.skip();
      return;
    }

    const user = await seedUser();
    const specialExamProductId = await seedProduct({
      type: "special_exam",
      price: calculateSpecialExamPrice(10),
      targetType: "special_exam",
      metadata: { questionCount: 10, difficulty: "medium" },
    });
    const orderId = randomUUID();
    const paymentId = randomUUID();
    const attemptId = randomUUID();
    createdAttemptIds.push(attemptId);
    const nowIso = new Date().toISOString();

    await expect(
      commerceStoreA.submitCardToCardTransaction({
        order: {
          id: orderId as OrderId,
          userId: user.userId,
          productId: asProductId(specialExamProductId),
          orderNumber: `FREE-ATT-${orderId.slice(0, 8)}`,
          amount: 0,
          currency: "toman",
          status: "paid",
          metadata: { method: "coupon_free" },
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        payment: {
          id: asPaymentId(paymentId as UUID),
          orderId: orderId as OrderId,
          userId: user.userId,
          amount: 0,
          currency: "toman",
          gateway: "coupon_free",
          authority: null,
          transactionId: `free_${orderId}`,
          status: "paid",
          idempotencyKey: `pay_free_${orderId}`,
          rawCallbackMetadata: null,
          paidAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        beforeEntitlement: async (createdOrderId, tx) => {
          const attempt: QuizAttemptRecord = {
            id: attemptId as QuizAttemptId,
            quizId: null,
            userId: user.userId,
            score: 0,
            answers: {},
            questionIds: [],
            questionSnapshot: [],
            topic: "PG Rollback Special Exam",
            difficulty: "medium",
            status: "in_progress",
            metrics: { isSpecialExam: true, orderId: createdOrderId },
            startedAt: nowIso,
            completedAt: null,
          };
          await quizAttemptStoreA.create(attempt, tx);
          return attemptId;
        },
        entitlement: {
          id: asUserEntitlementId(randomUUID()),
          userId: user.userId,
          resourceType: "special_exam",
          resourceId: null,
          sourceType: "purchase",
          orderId: orderId as OrderId,
          startsAt: nowIso,
          expiresAt: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        linkRedemption: async () => {
          throw new Error("simulated_failure_after_attempt");
        },
      }),
    ).rejects.toThrow("simulated_failure_after_attempt");

    // Verify directly in PostgreSQL: ZERO orphan quiz_attempts, orders, payments, or entitlements
    const attemptsRows = await clientA!.db
      .select()
      .from(schema.quizAttempts)
      .where(eq(schema.quizAttempts.id, attemptId));
    const ordersRows = await clientA!.db
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.id, orderId));
    const paymentsRows = await clientA!.db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.id, paymentId));
    const entitlementsRows = await clientA!.db
      .select()
      .from(schema.userEntitlements)
      .where(eq(schema.userEntitlements.orderId, orderId));

    expect(attemptsRows).toHaveLength(0);
    expect(ordersRows).toHaveLength(0);
    expect(paymentsRows).toHaveLength(0);
    expect(entitlementsRows).toHaveLength(0);
  });

  it("6. rejects reusing the same Idempotency Key for a different product or coupon with conflict (409)", async (ctx) => {
    if (!isConnected) {
      ctx.skip();
      return;
    }

    const user = await seedUser();
    const productA = await seedProduct({ type: "subscription", price: 100_000 });
    const productB = await seedProduct({ type: "subscription", price: 200_000 });
    const { code: code1 } = await seedPercentCoupon({
      code: `PG_KEY1_${randomUUID().slice(0, 6).toUpperCase()}`,
      benefitValue: 100,
    });
    const { code: code2 } = await seedPercentCoupon({
      code: `PG_KEY2_${randomUUID().slice(0, 6).toUpperCase()}`,
      benefitValue: 100,
    });

    const sharedKey = `reuse-key-${randomUUID()}`;
    await commerceServiceA.completeFreeOrder(
      user,
      { productId: asProductId(productA), couponCode: code1, idempotencyKey: sharedKey },
      "req-pg-key-ok",
    );

    // Different product -> conflict
    let productErr: unknown;
    try {
      await commerceServiceB.completeFreeOrder(
        user,
        { productId: asProductId(productB), couponCode: code1, idempotencyKey: sharedKey },
        "req-pg-key-diff-prod",
      );
    } catch (err) {
      productErr = err;
    }
    expect(productErr).toBeInstanceOf(DomainError);
    expect((productErr as DomainError).code).toBe("conflict");

    // Different coupon -> conflict
    let couponErr: unknown;
    try {
      await commerceServiceB.completeFreeOrder(
        user,
        { productId: asProductId(productA), couponCode: code2, idempotencyKey: sharedKey },
        "req-pg-key-diff-coupon",
      );
    } catch (err) {
      couponErr = err;
    }
    expect(couponErr).toBeInstanceOf(DomainError);
    expect((couponErr as DomainError).code).toBe("conflict");
  });

  it("7. separates free coupon orders from paid revenue and paid successfulOrders count in DrizzleAdminStore.getCommerceStats", async (ctx) => {
    if (!isConnected) {
      ctx.skip();
      return;
    }

    const statsBefore = await adminStoreA.getCommerceStats();

    const paidUser = await seedUser();
    const freeUser = await seedUser();
    const productId = await seedProduct({ type: "subscription", price: 100_000 });
    const { code } = await seedPercentCoupon({
      code: `PG_STAT_${randomUUID().slice(0, 6).toUpperCase()}`,
      benefitValue: 100,
    });

    // 1. Insert one real paid order (100,000 Toman)
    const paidOrderId = randomUUID();
    await clientA!.db.insert(schema.orders).values({
      id: paidOrderId,
      userId: paidUser.userId,
      productId,
      orderNumber: `ORD-PAID-${paidOrderId.slice(0, 8)}`,
      amount: 100_000,
      currency: "toman",
      status: "paid",
      metadata: { method: "card_to_card" },
    });
    await clientA!.db.insert(schema.payments).values({
      id: randomUUID(),
      orderId: paidOrderId,
      userId: paidUser.userId,
      amount: 100_000,
      currency: "toman",
      gateway: "card_to_card",
      status: "paid",
      idempotencyKey: `pay_stat_${paidOrderId}`,
      paidAt: new Date(),
    });

    // 2. Complete one free order (0 Toman, coupon_free)
    await commerceServiceA.completeFreeOrder(
      freeUser,
      { productId: asProductId(productId), couponCode: code },
      "req-pg-stat-free",
    );

    const statsAfter = await adminStoreA.getCommerceStats();

    expect(statsAfter.totalRevenue - statsBefore.totalRevenue).toBe(100_000);
    // Paid successfulOrders must increment by ONLY 1 (not 2)
    expect(statsAfter.successfulOrders - statsBefore.successfulOrders).toBe(1);

    // Direct SQL check for free orders count
    const freeOrders = await clientA!.db
      .select()
      .from(schema.orders)
      .where(
        and(
          eq(schema.orders.userId, freeUser.userId),
          eq(schema.orders.status, "paid"),
          sql`${schema.orders.metadata}->>'method' = 'coupon_free'`,
        ),
      );
    expect(freeOrders).toHaveLength(1);
    expect(freeOrders[0].amount).toBe(0);
  });
});
