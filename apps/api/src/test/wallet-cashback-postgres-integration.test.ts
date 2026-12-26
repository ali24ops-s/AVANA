/**
 * Cashback, Wallet & Migration 0120 Real PostgreSQL Integration Test Suite.
 *
 * Uses two independent PostgreSQL connections (`clientA` and `clientB`) guarded by
 * `./pg-test-guard.ts` (strictly fail-closed to `TEST_DATABASE_URL` on localhost
 * targeting `avana_exam_test` as `avana_exam_test_user`).
 *
 * Never falls back to `DATABASE_URL` or `STAGING_DATABASE_URL`.
 * If `TEST_DATABASE_URL` is not configured or PostgreSQL is unreachable, tests are
 * cleanly skipped (`UNRUN`) rather than faked with in-memory stores.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { createDbClient } from "@avana/database/client";
import * as schema from "@avana/database/schema";
import {
  type UUID,
  DomainError,
  asOrderId,
  asPaymentId,
  asProductId,
  asUserId,
} from "@avana/domain";
import { DrizzleWalletStore } from "../modules/wallet/wallet-store.js";
import { WalletService } from "../modules/wallet/wallet-service.js";
import { PromotionService } from "../modules/commerce/promotion-service.js";
import {
  assertSafeDestructiveTestOperation,
  resolveSafePostgresTestUrl,
} from "./pg-test-guard.js";

/* eslint-disable no-secrets/no-secrets */
describe("Wallet, Cashback & Migration 0120 Real PostgreSQL Integration", () => {
  let dbUrl = "";
  let clientA: ReturnType<typeof createDbClient> | null = null;
  let clientB: ReturnType<typeof createDbClient> | null = null;
  let isConnected = false;

  let walletStoreA: DrizzleWalletStore;
  let walletStoreB: DrizzleWalletStore;
  let walletServiceA: WalletService;
  let walletServiceB: WalletService;
  let promoServiceA: PromotionService;
  let promoServiceB: PromotionService;

  const createdUserIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdPromoIds: string[] = [];

  beforeAll(async () => {
    const rawUrl = process.env.TEST_DATABASE_URL?.trim();
    if (!rawUrl) {
      return;
    }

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

    walletStoreA = new DrizzleWalletStore(clientA.db);
    walletStoreB = new DrizzleWalletStore(clientB.db);
    walletServiceA = new WalletService(walletStoreA);
    walletServiceB = new WalletService(walletStoreB);
    promoServiceA = new PromotionService(clientA.db, walletServiceA);
    promoServiceB = new PromotionService(clientB.db, walletServiceB);
  });

  afterAll(async () => {
    if (!isConnected || !clientA || !clientB) {
      return;
    }
    assertSafeDestructiveTestOperation("wallet_cashback_pg_cleanup", dbUrl);
    try {
      for (const promoId of createdPromoIds) {
        await clientA.db
          .delete(schema.promotionRedemptions)
          .where(eq(schema.promotionRedemptions.promotionId, promoId))
          .catch(() => {});
        await clientA.db
          .delete(schema.promotionProducts)
          .where(eq(schema.promotionProducts.promotionId, promoId))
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

  async function seedUser() {
    const id = randomUUID();
    createdUserIds.push(id);
    await clientA!.db.insert(schema.users).values({
      id,
      email: `pg_wc_${id.slice(0, 8)}@avana.test`,
      name: "Wallet Cashback PG Test",
      passwordHash: "hash_test",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return asUserId(id as UUID);
  }

  async function seedWalletTopupProduct(): Promise<string> {
    const existing = await clientA!.db
      .select({ id: schema.products.id })
      .from(schema.products)
      .where(eq(schema.products.code, "wallet_topup"))
      .limit(1);
    if (existing[0]) {
      return existing[0].id;
    }
    const id = "44444444-4444-4444-8444-444444444444";
    createdProductIds.push(id);
    await clientA!.db.insert(schema.products).values({
      id,
      code: "wallet_topup",
      type: "wallet_topup",
      title: "شارژ کیف پول",
      price: 0,
      currency: "toman",
      targetType: "wallet",
      active: true,
      metadata: {},
    });
    return id;
  }

  async function verifyLedgerInvariant(userId: UUID) {
    const [wallet] = await clientA!.db
      .select()
      .from(schema.wallets)
      .where(eq(schema.wallets.userId, userId));
    const txs = await clientA!.db
      .select()
      .from(schema.walletTransactions)
      .where(eq(schema.walletTransactions.userId, userId))
      .orderBy(asc(schema.walletTransactions.createdAt), asc(schema.walletTransactions.balanceBefore));

    let running = 0;
    for (const tx of txs) {
      const signed =
        tx.type === "debit" ? -tx.amount : tx.amount;
      expect(tx.balanceAfter).toBe(tx.balanceBefore + signed);
      running += signed;
    }
    expect(wallet.balance).toBe(running);
    expect(wallet.balance).toBeGreaterThanOrEqual(0);
  }

  it("1. verifies Migration 0120 schema, partial index, nullable code_id, and check constraints", async (ctx) => {
    if (!isConnected) {
      ctx.skip();
      return;
    }

    const colRes = await clientA!.db.execute(sql`
      SELECT column_name, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_name = 'promotions'
        AND column_name IN (
          'trigger_type',
          'max_eligible_amount',
          'per_user_cashback_limit',
          'total_cashback_budget',
          'priority'
        )
      ORDER BY column_name;
    `);
    const colRows = colRes.rows as Array<{ column_name: string }>;
    expect(colRows.map((r) => r.column_name)).toEqual([
      "max_eligible_amount",
      "per_user_cashback_limit",
      "priority",
      "total_cashback_budget",
      "trigger_type",
    ]);

    const codeIdRes = await clientA!.db.execute(sql`
      SELECT is_nullable
      FROM information_schema.columns
      WHERE table_name = 'promotion_redemptions' AND column_name = 'code_id';
    `);
    expect((codeIdRes.rows as Array<{ is_nullable: string }>)[0]?.is_nullable).toBe("YES");

    const idxRes = await clientA!.db.execute(sql`
      SELECT indexname FROM pg_indexes
      WHERE tablename = 'promotions' AND indexname = 'idx_promotions_auto_active';
    `);
    expect(idxRes.rows).toHaveLength(1);

    const chkRes = await clientA!.db.execute(sql`
      SELECT conname FROM pg_constraint
      WHERE conname IN ('chk_promotions_trigger_type', 'chk_promotions_caps_non_negative')
      ORDER BY conname;
    `);
    expect((chkRes.rows as Array<{ conname: string }>).map((r) => r.conname)).toEqual([
      "chk_promotions_caps_non_negative",
      "chk_promotions_trigger_type",
    ]);

    // Check constraint rejects invalid trigger_type
    await expect(
      clientA!.db.insert(schema.promotions).values({
        id: randomUUID(),
        name: "Invalid Trigger",
        benefitType: "fixed_cashback",
        benefitValue: 1000,
        triggerType: "invalid_mode",
        active: false,
      }),
    ).rejects.toThrow();

    // Check constraint rejects negative cap
    await expect(
      clientA!.db.insert(schema.promotions).values({
        id: randomUUID(),
        name: "Negative Cap",
        benefitType: "fixed_cashback",
        benefitValue: 1000,
        totalCashbackBudget: -500,
        active: false,
      }),
    ).rejects.toThrow();
  });

  it("2. safely serializes concurrent first-time wallet creation and credits on two connections", async (ctx) => {
    if (!isConnected) {
      ctx.skip();
      return;
    }

    const userId = await seedUser();
    const orderRef = randomUUID();

    const [resA, resB] = await Promise.all([
      walletServiceA.credit({
        userId,
        amount: 50_000,
        source: "wallet_topup",
        referenceType: "order",
        referenceId: orderRef,
        idempotencyKey: `first-init-a-${orderRef}`,
      }),
      walletServiceB.credit({
        userId,
        amount: 25_000,
        source: "promotion_cashback",
        referenceType: "order",
        referenceId: orderRef,
        idempotencyKey: `first-init-b-${orderRef}`,
      }),
    ]);

    expect(resA.isDuplicate).toBe(false);
    expect(resB.isDuplicate).toBe(false);
    await verifyLedgerInvariant(userId);

    const wallet = await walletStoreA.findWalletByUserId(userId);
    expect(wallet?.balance).toBe(75_000);
    const { transactions } = await walletStoreA.listTransactionsByUserId(userId, 10, 0);
    expect(transactions).toHaveLength(2);
  });

  it("3. allows only one of two concurrent debits for the full wallet balance", async (ctx) => {
    if (!isConnected) {
      ctx.skip();
      return;
    }

    const userId = await seedUser();
    await walletServiceA.credit({
      userId,
      amount: 100_000,
      source: "wallet_topup",
      referenceType: "order",
      referenceId: randomUUID(),
      idempotencyKey: `seed-bal-${randomUUID()}`,
    });

    const settled = await Promise.allSettled([
      walletServiceA.debit({
        userId,
        amount: 100_000,
        source: "special_exam_purchase",
        referenceType: "order",
        referenceId: randomUUID(),
        idempotencyKey: `debit-race-a-${randomUUID()}`,
      }),
      walletServiceB.debit({
        userId,
        amount: 100_000,
        source: "special_exam_purchase",
        referenceType: "order",
        referenceId: randomUUID(),
        idempotencyKey: `debit-race-b-${randomUUID()}`,
      }),
    ]);

    const fulfilled = settled.filter((r) => r.status === "fulfilled");
    const rejected = settled.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const err = (rejected[0] as PromiseRejectedResult).reason;
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe("INSUFFICIENT_FUNDS");

    await verifyLedgerInvariant(userId);
    expect((await walletStoreA.findWalletByUserId(userId))?.balance).toBe(0);
  });

  it("4. enforces totalCashbackBudget strictly under concurrent auto cashback reservations across two connections", async (ctx) => {
    if (!isConnected) {
      ctx.skip();
      return;
    }

    const topupProductId = await seedWalletTopupProduct();
    const userA = await seedUser();
    const userB = await seedUser();
    const promoId = randomUUID();
    createdPromoIds.push(promoId);
    const now = new Date();

    await clientA!.db.insert(schema.promotions).values({
      id: promoId,
      name: "بودجه محدود کش‌بک تست PG",
      benefitType: "fixed_cashback",
      benefitValue: 20_000,
      totalCashbackBudget: 20_000,
      perUserCashbackLimit: 20_000,
      triggerType: "auto",
      priority: 1000, // Outranks any existing active auto campaigns
      active: true,
      createdAt: now,
      updatedAt: now,
    });
    await clientA!.db.insert(schema.promotionProducts).values({
      id: randomUUID(),
      promotionId: promoId,
      productType: "wallet_topup",
      createdAt: now,
    });

    const [resA, resB] = await Promise.all([
      promoServiceA.evaluateAndReserveAutoWalletTopupCashback({
        userId: userA,
        orderAmount: 100_000,
        productId: topupProductId,
        productType: "wallet_topup",
      }),
      promoServiceB.evaluateAndReserveAutoWalletTopupCashback({
        userId: userB,
        orderAmount: 100_000,
        productId: topupProductId,
        productType: "wallet_topup",
      }),
    ]);

    const redsForPromo = await clientA!.db
      .select()
      .from(schema.promotionRedemptions)
      .where(
        and(
          eq(schema.promotionRedemptions.promotionId, promoId),
          eq(schema.promotionRedemptions.status, "pending"),
        ),
      );
    const totalReserved = redsForPromo.reduce((sum, r) => sum + r.cashbackAmount, 0);
    expect(totalReserved).toBeLessThanOrEqual(20_000);
    // Exactly one of the two users gets THIS promo (the other gets null or a lower-priority campaign)
    const winnersOnPromo = [resA, resB].filter((r) => r?.promotionId === promoId);
    expect(winnersOnPromo).toHaveLength(1);
    expect(redsForPromo).toHaveLength(1);
  });

  it("5. protects pending_admin_review cashback reservation from lazy expiry and cancels truly expired unlinked ones", async (ctx) => {
    if (!isConnected) {
      ctx.skip();
      return;
    }

    const topupProductId = await seedWalletTopupProduct();
    const userProtected = await seedUser();
    const userExpired = await seedUser();
    const promoId = randomUUID();
    createdPromoIds.push(promoId);
    const now = new Date();
    const pastExpiry = new Date(now.getTime() - 2 * 60 * 60 * 1000);

    await clientA!.db.insert(schema.promotions).values({
      id: promoId,
      name: "تست محافظت رزرو در انتظار ادمین",
      benefitType: "fixed_cashback",
      benefitValue: 15_000,
      triggerType: "auto",
      priority: 1,
      active: false, // Keep inactive so it doesn't interfere with other auto queries
      createdAt: now,
      updatedAt: now,
    });

    // Order + pending_admin_review payment for userProtected
    const protectedOrderId = randomUUID();
    const protectedPaymentId = randomUUID();
    await clientA!.db.insert(schema.orders).values({
      id: protectedOrderId,
      userId: userProtected,
      productId: topupProductId,
      orderNumber: `ORD-PROT-${protectedOrderId.slice(0, 8)}`,
      amount: 100_000,
      currency: "toman",
      status: "pending",
      metadata: { type: "wallet_topup" },
    });
    await clientA!.db.insert(schema.payments).values({
      id: protectedPaymentId,
      orderId: protectedOrderId,
      userId: userProtected,
      amount: 100_000,
      currency: "toman",
      gateway: "card_to_card",
      status: "pending_admin_review",
      idempotencyKey: `pay_prot_${protectedPaymentId}`,
    });

    const protectedRedId = randomUUID();
    const expiredRedId = randomUUID();
    await clientA!.db.insert(schema.promotionRedemptions).values([
      {
        id: protectedRedId,
        promotionId: promoId,
        codeId: null,
        userId: userProtected,
        orderId: protectedOrderId,
        paymentId: null,
        benefitType: "fixed_cashback",
        benefitValue: 15_000,
        discountAmount: 0,
        cashbackAmount: 15_000,
        orderOriginalAmount: 100_000,
        orderFinalAmount: 100_000,
        status: "pending",
        reservationExpiresAt: pastExpiry,
        promotionSnapshot: {},
      },
      {
        id: expiredRedId,
        promotionId: promoId,
        codeId: null,
        userId: userExpired,
        orderId: null,
        paymentId: null,
        benefitType: "fixed_cashback",
        benefitValue: 15_000,
        discountAmount: 0,
        cashbackAmount: 15_000,
        orderOriginalAmount: 100_000,
        orderFinalAmount: 100_000,
        status: "pending",
        reservationExpiresAt: pastExpiry,
        promotionSnapshot: {},
      },
    ]);

    // Concurrently run lazyExpirePendingRedemptions on B and finalizePromotionForPaidOrder on A
    await Promise.all([
      promoServiceB.lazyExpirePendingRedemptions(),
      promoServiceA.finalizePromotionForPaidOrder(
        asOrderId(protectedOrderId as UUID),
        asPaymentId(protectedPaymentId as UUID),
      ),
    ]);

    const [protRow] = await clientA!.db
      .select()
      .from(schema.promotionRedemptions)
      .where(eq(schema.promotionRedemptions.id, protectedRedId));
    const [expRow] = await clientA!.db
      .select()
      .from(schema.promotionRedemptions)
      .where(eq(schema.promotionRedemptions.id, expiredRedId));

    expect(protRow.status).toBe("completed");
    expect(expRow.status).toBe("cancelled");
    expect((await walletStoreA.findWalletByUserId(userProtected))?.balance).toBe(15_000);
    expect(await walletStoreA.findWalletByUserId(userExpired)).toBeNull();
    await verifyLedgerInvariant(userProtected);
  });

  it("6. guarantees timeout-retry idempotency and rejects mismatched amount or mutationType", async (ctx) => {
    if (!isConnected) {
      ctx.skip();
      return;
    }

    const userId = await seedUser();
    const key = `timeout-retry-${randomUUID()}`;
    const orderRef = randomUUID();

    const [r1, r2] = await Promise.all([
      walletServiceA.credit({
        userId,
        amount: 60_000,
        source: "wallet_topup",
        referenceType: "order",
        referenceId: orderRef,
        idempotencyKey: key,
      }),
      walletServiceB.credit({
        userId,
        amount: 60_000,
        source: "wallet_topup",
        referenceType: "order",
        referenceId: orderRef,
        idempotencyKey: key,
      }),
    ]);

    expect([r1.isDuplicate, r2.isDuplicate].sort()).toEqual([false, true]);
    expect((await walletStoreA.findWalletByUserId(userId))?.balance).toBe(60_000);
    await verifyLedgerInvariant(userId);

    // Same key, different amount -> conflict
    await expect(
      walletServiceB.credit({
        userId,
        amount: 70_000,
        source: "wallet_topup",
        referenceType: "order",
        referenceId: orderRef,
        idempotencyKey: key,
      }),
    ).rejects.toMatchObject({ code: "conflict" });

    // Same key, same amount, different mutationType (debit vs credit) -> conflict
    await expect(
      walletServiceB.debit({
        userId,
        amount: 60_000,
        source: "special_exam_purchase",
        referenceType: "order",
        referenceId: orderRef,
        idempotencyKey: key,
      }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("7. enforces coupon-based cashback caps (maxEligibleAmount, perUserCashbackLimit, totalCashbackBudget) in validateCoupon and reservePromotionRedemption", async (ctx) => {
    if (!isConnected) {
      ctx.skip();
      return;
    }

    const userId = await seedUser();
    const prodId = randomUUID();
    createdProductIds.push(prodId);
    await clientA!.db.insert(schema.products).values({
      id: prodId,
      code: `pg_cb_${prodId.slice(0, 8)}`,
      type: "subscription",
      title: "Subscription Cashback Cap Test",
      price: 500_000,
      currency: "toman",
      targetType: "subscription",
      durationDays: 30,
      active: true,
      metadata: {},
    });

    const promoId = randomUUID();
    const codeStr = `CBCAP_${randomUUID().slice(0, 6).toUpperCase()}`;
    createdPromoIds.push(promoId);
    const now = new Date();

    await clientA!.db.insert(schema.promotions).values({
      id: promoId,
      name: "کوپن کش‌بک سقف‌دار",
      benefitType: "percentage_cashback",
      benefitValue: 20, // 20%
      maxEligibleAmount: 200_000, // 20% of 200k = 40k (NOT 20% of 500k = 100k!)
      perUserCashbackLimit: 50_000,
      totalCashbackBudget: 50_000,
      triggerType: "coupon",
      active: true,
      createdAt: now,
      updatedAt: now,
    });
    await clientA!.db.insert(schema.promotionCodes).values({
      id: randomUUID(),
      promotionId: promoId,
      code: codeStr,
      active: true,
      createdAt: now,
    });

    const preview = await promoServiceA.validateCoupon(codeStr, userId, [
      { productId: asProductId(prodId), productType: "subscription", price: 500_000 },
    ]);
    expect(preview.valid).toBe(true);
    expect(preview.benefit?.cashbackAmount).toBe(40_000);

    // Reserve first redemption (40k used, 10k remaining budget)
    const first = await promoServiceA.evaluateAndReservePromotion({
      userId,
      code: codeStr,
      orderAmount: 500_000,
      productId: prodId,
      productType: "subscription",
    });
    expect(first.cashbackAmount).toBe(40_000);

    // Link & finalize first redemption so it occupies cumulative budget
    const order1 = randomUUID();
    const payment1 = randomUUID();
    await clientA!.db.insert(schema.orders).values({
      id: order1,
      userId,
      productId: prodId,
      orderNumber: `ORD-CB-${order1.slice(0, 8)}`,
      amount: 500_000,
      currency: "toman",
      status: "paid",
      metadata: {},
    });
    await clientA!.db.insert(schema.payments).values({
      id: payment1,
      orderId: order1,
      userId,
      amount: 500_000,
      currency: "toman",
      gateway: "mock",
      status: "paid",
      idempotencyKey: `pay_cb_${payment1}`,
      paidAt: now,
    });
    await promoServiceA.linkRedemptionToOrder(first.redemptionId, asOrderId(order1 as UUID));
    await promoServiceA.finalizePromotionForPaidOrder(
      asOrderId(order1 as UUID),
      asPaymentId(payment1 as UUID),
    );

    // Second preview MUST cap remaining cashback at 10k (50k - 40k)
    const preview2 = await promoServiceB.validateCoupon(codeStr, userId, [
      { productId: asProductId(prodId), productType: "subscription", price: 500_000 },
    ]);
    expect(preview2.valid).toBe(true);
    expect(preview2.benefit?.cashbackAmount).toBe(10_000);
    expect((await walletStoreA.findWalletByUserId(userId))?.balance).toBe(40_000);
    await verifyLedgerInvariant(userId);
  });
});
