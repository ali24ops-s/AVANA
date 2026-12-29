/**
 * WalletService — Business Logic, Transaction Auditability, and Balance Mutations.
 *
 * Implements:
 * 1. User wallet queries (Guarded against unauthorized access and metadata leakage)
 * 2. Atomic credit operations (Subscription bonuses, top-ups, admin grants)
 * 3. Atomic debit operations (Content generation debits with balance checks)
 * 4. Atomic refund operations (Generation failure refunds with idempotency)
 * 5. Comprehensive Audit Logging for all financial state changes
 */

import {
  type Actor,
  type UserId,
  type WalletRecord,
  type WalletTransactionRecord,
  type CreditWalletInput,
  type DebitWalletInput,
  type RefundWalletInput,
  formatTomanPrice,
  DomainError,
} from "@avana/domain";
import type { TransactionClient } from "@avana/database/client";
import type { WalletStore } from "./wallet-store.js";
import type { AuditService } from "../../observability/audit-service.js";

export interface UserTransactionDto {
  id: string;
  type: string;
  amount: number;
  balance_before: number;
  balance_after: number;
  source: string;
  reference_type: string;
  reference_id: string;
  created_at: string;
}

export interface UserWalletDto {
  balance: number;
  currency: "toman";
  formatted_balance: string;
}

export interface UserTopupRequestDto {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
  tracking_number: string | null;
  source_card_last4: string | null;
  payer_name: string | null;
  receipt_url: string | null;
  rejection_reason: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export class WalletService {
  constructor(
    private readonly store: WalletStore,
    private readonly auditService?: AuditService,
    private readonly commerceStore?: import("../commerce/commerce-store.js").CommerceStore,
  ) {}

  /**
   * Returns current authenticated user's wallet balance.
   * Lazily initializes wallet on first read if not yet created.
   */
  async getMyWallet(actor: Actor): Promise<UserWalletDto> {
    if (!actor.userId) {
      throw new DomainError("unauthorized", "Not signed in");
    }

    const wallet = await this.store.getOrCreateWallet(actor.userId);
    return {
      balance: wallet.balance,
      currency: "toman",
      formatted_balance: formatTomanPrice(wallet.balance),
    };
  }

  /**
   * Returns list of wallet top-up requests for the authenticated user.
   */
  async listMyTopupRequests(actor: Actor): Promise<{ topups: UserTopupRequestDto[] }> {
    if (!actor.userId) {
      throw new DomainError("unauthorized", "Not signed in");
    }
    if (!this.commerceStore) {
      return { topups: [] };
    }

    const payments = await this.commerceStore.listWalletTopupRequestsByUser(actor.userId);
    const dtos: UserTopupRequestDto[] = payments.map((p) => ({
      id: p.id,
      order_id: p.orderId,
      amount: p.amount,
      currency: p.currency,
      status: p.status,
      tracking_number: p.trackingNumber ?? null,
      source_card_last4: p.sourceCardLast4 ?? null,
      payer_name: p.payerName ?? null,
      receipt_url: p.receiptUrl ?? null,
      rejection_reason: p.rejectionReason ?? null,
      created_at: p.createdAt,
      reviewed_at: p.reviewedAt ?? null,
    }));

    return { topups: dtos };
  }

  /**
   * Returns transaction history for the authenticated user only.
   * Strictly sanitizes transactions to ensure internal metadata or provider details
   * are never leaked to the client.
   */
  async listMyTransactions(
    actor: Actor,
    pagination: { limit?: number; offset?: number } = {},
  ): Promise<{ transactions: UserTransactionDto[]; total: number }> {
    if (!actor.userId) {
      throw new DomainError("unauthorized", "Not signed in");
    }

    const limit = Math.min(100, Math.max(1, pagination.limit ?? 20));
    const offset = Math.max(0, pagination.offset ?? 0);

    const { transactions, total } = await this.store.listTransactionsByUserId(
      actor.userId,
      limit,
      offset,
    );

    const sanitized: UserTransactionDto[] = transactions.map((t) => ({
      id: t.id,
      type: t.type,
      amount: t.amount,
      balance_before: t.balanceBefore,
      balance_after: t.balanceAfter,
      source: t.source,
      reference_type: t.referenceType,
      reference_id: t.referenceId,
      created_at: t.createdAt,
    }));

    return {
      transactions: sanitized,
      total,
    };
  }

  /**
   * Internal service method to retrieve or lazily create a user's wallet.
   */
  async getOrCreateWallet(userId: UserId): Promise<WalletRecord> {
    return this.store.getOrCreateWallet(userId);
  }

  /**
   * Admin/Internal method to get any user's wallet balance.
   */
  async getUserWallet(userId: UserId): Promise<UserWalletDto> {
    const wallet = await this.store.getOrCreateWallet(userId);
    return {
      balance: wallet.balance,
      currency: "toman",
      formatted_balance: formatTomanPrice(wallet.balance),
    };
  }

  /**
   * Internal service method to credit a user's wallet atomically.
   */
  async credit(
    input: CreditWalletInput,
  ): Promise<{ wallet: WalletRecord; transaction: WalletTransactionRecord; isDuplicate: boolean }> {
    const mutationType = input.mutationType ?? "credit";
    const result = await this.store.executeAtomicWalletMutation({
      userId: input.userId,
      mutationType,
      amount: input.amount,
      source: input.source,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      idempotencyKey: input.idempotencyKey,
      metadata: input.metadata,
    });

    if (!result.isDuplicate && this.auditService) {
      try {
        await this.auditService.emit([
          {
            actorId: input.actorId ?? input.userId,
            organizationId: null,
            action: "wallet.credited",
            entityType: "wallet",
            entityId: result.wallet.id,
            createdAt: result.transaction.createdAt,
            details: {
              transactionId: result.transaction.id,
              amount: input.amount,
              source: input.source,
              balanceBefore: result.transaction.balanceBefore,
              balanceAfter: result.transaction.balanceAfter,
              referenceType: input.referenceType,
              referenceId: input.referenceId,
              ...(input.actorId ? { adminId: input.actorId, targetUserId: input.userId } : {}),
              ...(input.metadata?.reason ? { reason: String(input.metadata.reason) } : {}),
            },
          },
        ]);
      } catch {
        // Suppress audit log failure so financial operation remains consistent
      }
    }

    return result;
  }

  /**
   * Internal service method to find an existing transaction by idempotency key.
   */
  async findTransactionByIdempotencyKey(key: string): Promise<WalletTransactionRecord | null> {
    return this.store.findTransactionByIdempotencyKey(key);
  }

  /**
   * Internal service method to find an existing transaction by ID.
   */
  async findTransactionById(id: import("@avana/domain").WalletTransactionId): Promise<WalletTransactionRecord | null> {
    return this.store.findTransactionById(id);
  }

  /**
   * Internal service method to debit a user's wallet atomically.
   * Throws DomainError('INSUFFICIENT_FUNDS') if user has insufficient credits.
   * Accepts an optional shared `options.tx` to participate in a caller-owned DB transaction.
   */
  async debit(
    input: DebitWalletInput,
    options?: { tx?: TransactionClient },
  ): Promise<{ wallet: WalletRecord; transaction: WalletTransactionRecord; isDuplicate: boolean }> {
    const result = await this.store.executeAtomicWalletMutation({
      userId: input.userId,
      mutationType: "debit",
      amount: input.amount,
      source: input.source,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      idempotencyKey: input.idempotencyKey,
      metadata: input.metadata,
      ...(options?.tx ? { tx: options.tx } : {}),
    });

    if (!result.isDuplicate && this.auditService && !options?.tx) {
      await this.auditService.emit([
        {
          actorId: input.userId,
          organizationId: null,
          action: "wallet.debited",
          entityType: "wallet",
          entityId: result.wallet.id,
          createdAt: result.transaction.createdAt,
          details: {
            transactionId: result.transaction.id,
            amount: input.amount,
            source: input.source,
            balanceBefore: result.transaction.balanceBefore,
            balanceAfter: result.transaction.balanceAfter,
            referenceType: input.referenceType,
            referenceId: input.referenceId,
          },
        },
      ]);
    }

    return result;
  }

  /**
   * Emits the `wallet.debited` audit log after a caller-owned shared DB transaction commits.
   * Best-effort: never throws because the financial mutation is already committed.
   */
  async recordCommittedDebitAudit(input: {
    userId: UserId;
    walletId: WalletRecord["id"];
    transaction: WalletTransactionRecord;
    amount: number;
    source: DebitWalletInput["source"];
    referenceType: DebitWalletInput["referenceType"];
    referenceId: string;
  }): Promise<void> {
    if (!this.auditService) return;
    try {
      await this.auditService.emit([
        {
          actorId: input.userId,
          organizationId: null,
          action: "wallet.debited",
          entityType: "wallet",
          entityId: input.walletId,
          createdAt: input.transaction.createdAt,
          details: {
            transactionId: input.transaction.id,
            amount: input.amount,
            source: input.source,
            balanceBefore: input.transaction.balanceBefore,
            balanceAfter: input.transaction.balanceAfter,
            referenceType: input.referenceType,
            referenceId: input.referenceId,
          },
        },
      ]);
    } catch (auditErr: unknown) {
      // Suppress audit log failure so the already-committed purchase remains successful,
      // but emit a reconciliation alert so ops can backfill audit_logs from wallet_transactions.
      process.stderr.write(
        `[WALLET_AUDIT_WARN] Failed to emit wallet.debited audit after commit tx=${input.transaction.id} ref=${input.referenceType}:${input.referenceId}: ${auditErr instanceof Error ? auditErr.message : String(auditErr)}\n`,
      );
    }
  }

  /**
   * Internal service method to refund a user's wallet atomically.
   */
  async refund(
    input: RefundWalletInput,
    options?: { tx?: TransactionClient },
  ): Promise<{ wallet: WalletRecord; transaction: WalletTransactionRecord; isDuplicate: boolean }> {
    const result = await this.store.executeAtomicWalletMutation({
      userId: input.userId,
      mutationType: "refund",
      amount: input.amount,
      source: input.source ?? "generation_refund",
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      idempotencyKey: input.idempotencyKey,
      metadata: input.metadata,
      ...(options?.tx ? { tx: options.tx } : {}),
    });

    if (!result.isDuplicate && this.auditService && !options?.tx) {
      try {
        await this.auditService.emit([
          {
            actorId: input.userId,
            organizationId: null,
            action: "wallet.refunded",
            entityType: "wallet",
            entityId: result.wallet.id,
            createdAt: result.transaction.createdAt,
            details: {
              transactionId: result.transaction.id,
              amount: input.amount,
              source: input.source ?? "generation_refund",
              balanceBefore: result.transaction.balanceBefore,
              balanceAfter: result.transaction.balanceAfter,
              referenceType: input.referenceType,
              referenceId: input.referenceId,
            },
          },
        ]);
      } catch {
        // Best-effort audit emission: never fail a committed wallet refund
      }
    }

    return result;
  }

  /**
   * Emits the `wallet.refunded` audit log after a caller-owned shared DB transaction commits.
   * Best-effort: never throws because the financial mutation is already committed.
   */
  async recordCommittedRefundAudit(input: {
    userId: UserId;
    actorId?: UserId;
    walletId: WalletRecord["id"];
    transaction: WalletTransactionRecord;
    amount: number;
    source: NonNullable<RefundWalletInput["source"]>;
    referenceType: RefundWalletInput["referenceType"];
    referenceId: string;
  }): Promise<void> {
    if (!this.auditService) return;
    try {
      await this.auditService.emit([
        {
          actorId: input.actorId ?? input.userId,
          organizationId: null,
          action: "wallet.refunded",
          entityType: "wallet",
          entityId: input.walletId,
          createdAt: input.transaction.createdAt,
          details: {
            userId: input.userId,
            transactionId: input.transaction.id,
            amount: input.amount,
            source: input.source,
            balanceBefore: input.transaction.balanceBefore,
            balanceAfter: input.transaction.balanceAfter,
            referenceType: input.referenceType,
            referenceId: input.referenceId,
          },
        },
      ]);
    } catch {
      // Best-effort audit emission after commit
    }
  }
}
