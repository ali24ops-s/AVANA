import { and, asc, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { TransactionClient } from "@avana/database/client";
import {
  asCourseId,
  asDocumentId,
  asOrganizationId,
  asUserId,
  DomainError,
  type DocumentId,
  type OrganizationId,
  type UserId,
} from "@avana/domain";
import {
  protectedPackActivationEvents,
  protectedPackDevices,
  protectedPackLicenses,
  protectedPackPolicies,
  type ProtectedPackActivationEventRecord,
  type ProtectedPackDeviceRecord,
  type ProtectedPackLicenseRecord,
  type ProtectedPackPolicyRecord,
} from "@avana/database/schema";
import type {
  CreateProtectedPackLicenseInput,
  DeactivateDeviceAtomicInput,
  EnsurePackPriceSnapshotInput,
  ProtectedPackAccessType,
  ProtectedPackActivationEventEntity,
  ProtectedPackClaimMode,
  ProtectedPackDeviceEntity,
  ProtectedPackDeviceStatus,
  ProtectedPackEventType,
  ProtectedPackLicenseEntity,
  ProtectedPackLicenseStatus,
  ProtectedPackLicenseStore,
  ProtectedPackPolicyEntity,
  ProtectedPackSalesStatus,
  RecordFailedActivationInput,
  RefreshLicenseGrantAtomicInput,
  RefundAndRevokeLicenseAtomicInput,
  RegisterDeviceAtomicInput,
  RevokeLicenseAtomicInput,
  TransferLicenseAtomicInput,
  UpgradeLicenseToPermanentInput,
  UpsertProtectedPackPolicyInput,
} from "./protected-pack-license-store.js";

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return toIso(value);
}

function mapLicense(row: ProtectedPackLicenseRecord): ProtectedPackLicenseEntity {
  return {
    id: row.id,
    organizationId: asOrganizationId(row.organizationId),
    documentId: asDocumentId(row.documentId),
    courseId: row.courseId ? asCourseId(row.courseId) : null,
    sourceLicenseId: row.sourceLicenseId ?? null,
    ownerUserId: row.ownerUserId ? asUserId(row.ownerUserId) : null,
    claimMode: (row.claimMode as ProtectedPackClaimMode) ?? "assigned",
    claimedAt: toIsoOrNull(row.claimedAt),
    packSchemaVersion: row.packSchemaVersion ?? 1,
    encryptedClaimVerifier: row.encryptedClaimVerifier ?? null,
    verifierIv: row.verifierIv ?? null,
    verifierAuthTag: row.verifierAuthTag ?? null,
    packId: row.packId,
    status: row.status as ProtectedPackLicenseStatus,
    accessType: (row.accessType as ProtectedPackAccessType) ?? "permanent",
    expiresAt: toIsoOrNull(row.expiresAt),
    orderId: row.orderId ?? null,
    walletTransactionId: row.walletTransactionId ?? null,
    paidAmount: row.paidAmount ?? null,
    lastValidatedAt: toIsoOrNull(row.lastValidatedAt),
    lastGrantIssuedAt: toIsoOrNull(row.lastGrantIssuedAt),
    encryptedServerShare: row.encryptedServerShare,
    shareIv: row.shareIv,
    shareAuthTag: row.shareAuthTag,
    licenseGeneration: row.licenseGeneration,
    transferCount: row.transferCount,
    lastSelfTransferAt: toIsoOrNull(row.lastSelfTransferAt),
    failedActivationAttempts: row.failedActivationAttempts,
    lockedUntil: toIsoOrNull(row.lockedUntil),
    createdAt: toIso(row.createdAt),
    revokedAt: toIsoOrNull(row.revokedAt),
    revokedBy: row.revokedBy ? asUserId(row.revokedBy) : null,
    revocationReason: row.revocationReason ?? null,
    refundedAt: toIsoOrNull(row.refundedAt),
    refundTransactionId: row.refundTransactionId ?? null,
    refundedBy: row.refundedBy ? asUserId(row.refundedBy) : null,
    refundReason: row.refundReason ?? null,
  };
}

function mapDevice(row: ProtectedPackDeviceRecord): ProtectedPackDeviceEntity {
  return {
    id: row.id,
    licenseId: row.licenseId,
    publicKeySign: row.publicKeySign,
    publicKeyWrap: row.publicKeyWrap,
    deviceLabel: row.deviceLabel ?? null,
    status: row.status as ProtectedPackDeviceStatus,
    activatedAt: toIso(row.activatedAt),
    lastVerifiedAt: toIso(row.lastVerifiedAt),
    revokedAt: toIsoOrNull(row.revokedAt),
    revokedBy: row.revokedBy ? asUserId(row.revokedBy) : null,
  };
}

function mapEvent(
  row: ProtectedPackActivationEventRecord,
): ProtectedPackActivationEventEntity {
  return {
    id: row.id,
    licenseId: row.licenseId,
    deviceId: row.deviceId ?? null,
    actorUserId: row.actorUserId ? asUserId(row.actorUserId) : null,
    eventType: row.eventType as ProtectedPackEventType,
    ipAddress: row.ipAddress ?? null,
    userAgent: row.userAgent ?? null,
    metadata: row.metadata ?? {},
    createdAt: toIso(row.createdAt),
  };
}

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const record = err as { code?: unknown; cause?: { code?: unknown } };
  return record.code === "23505" || record.cause?.code === "23505";
}

function mapPolicy(row: ProtectedPackPolicyRecord): ProtectedPackPolicyEntity {
  return {
    id: row.id,
    packId: row.packId,
    allowSubscription: row.allowSubscription,
    allowPermanentPurchase: row.allowPermanentPurchase,
    permanentPrice: row.permanentPrice ?? null,
    basePriceSnapshot: row.basePriceSnapshot ?? null,
    includedSections: Array.isArray(row.includedSections)
      ? row.includedSections
      : null,
    pricingSnapshotJson:
      row.pricingSnapshotJson && typeof row.pricingSnapshotJson === "object"
        ? (row.pricingSnapshotJson as Record<string, unknown>)
        : null,
    pricedAt: toIsoOrNull(row.pricedAt),
    currency: row.currency,
    salesStatus: row.salesStatus as ProtectedPackSalesStatus,
    createdBy: row.createdBy ? asUserId(row.createdBy) : null,
    updatedBy: row.updatedBy ? asUserId(row.updatedBy) : null,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export class DrizzleProtectedPackLicenseStore
  implements ProtectedPackLicenseStore
{
  constructor(private readonly db: NodePgDatabase<Record<string, unknown>>) {}

  async runInTransaction<T>(
    fn: (tx: TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (tx) =>
      fn(tx as unknown as TransactionClient),
    );
  }

  async findPolicyByPackId(
    packId: string,
  ): Promise<ProtectedPackPolicyEntity | undefined> {
    const [row] = await this.db
      .select()
      .from(protectedPackPolicies)
      .where(eq(protectedPackPolicies.packId, packId))
      .limit(1);
    return row ? mapPolicy(row) : undefined;
  }

  async upsertPolicy(
    input: UpsertProtectedPackPolicyInput,
  ): Promise<ProtectedPackPolicyEntity> {
    const now = new Date();
    const [existing] = await this.db
      .select()
      .from(protectedPackPolicies)
      .where(eq(protectedPackPolicies.packId, input.packId))
      .limit(1);

    if (existing) {
      // Preserve immutable price snapshot fields on admin policy updates.
      const frozenPrice = existing.basePriceSnapshot ?? input.permanentPrice;
      const [updated] = await this.db
        .update(protectedPackPolicies)
        .set({
          allowSubscription: input.allowSubscription,
          allowPermanentPurchase: input.allowPermanentPurchase,
          permanentPrice: frozenPrice,
          currency: input.currency ?? existing.currency,
          salesStatus: input.salesStatus,
          updatedBy: input.actorUserId,
          updatedAt: now,
        })
        .where(eq(protectedPackPolicies.packId, input.packId))
        .returning();
      return mapPolicy(updated ?? existing);
    }

    const [inserted] = await this.db
      .insert(protectedPackPolicies)
      .values({
        packId: input.packId,
        allowSubscription: input.allowSubscription,
        allowPermanentPurchase: input.allowPermanentPurchase,
        permanentPrice: input.permanentPrice,
        basePriceSnapshot: null,
        includedSections: null,
        pricingSnapshotJson: null,
        pricedAt: null,
        currency: input.currency ?? "toman",
        salesStatus: input.salesStatus,
        createdBy: input.actorUserId,
        updatedBy: input.actorUserId,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (!inserted) {
      throw new DomainError(
        "internal_error",
        "Failed to create Protected Pack policy.",
      );
    }
    return mapPolicy(inserted);
  }

  async ensurePriceSnapshotForPack(
    input: EnsurePackPriceSnapshotInput,
  ): Promise<ProtectedPackPolicyEntity> {
    if (!Number.isInteger(input.basePriceSnapshot) || input.basePriceSnapshot < 0) {
      throw new DomainError(
        "bad_request",
        "قیمت مبنای Snapshot بسته باید عدد صحیح نامنفی باشد.",
      );
    }
    const now = input.now ?? new Date();
    const frozenPrice = input.basePriceSnapshot;
    const positivePrice = frozenPrice > 0 ? frozenPrice : null;

    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(protectedPackPolicies)
        .where(eq(protectedPackPolicies.packId, input.packId))
        .limit(1);

      if (existing) {
        if (existing.basePriceSnapshot !== null) {
          // Price snapshot is permanently frozen once recorded.
          return mapPolicy(existing);
        }
        const [updated] = await tx
          .update(protectedPackPolicies)
          .set({
            basePriceSnapshot: frozenPrice,
            permanentPrice: positivePrice,
            includedSections: [...input.includedSections],
            pricingSnapshotJson: input.pricingSnapshotJson,
            pricedAt: now,
            updatedBy: input.actorUserId,
            updatedAt: now,
          })
          .where(eq(protectedPackPolicies.packId, input.packId))
          .returning();
        return mapPolicy(updated ?? existing);
      }

      const [inserted] = await tx
        .insert(protectedPackPolicies)
        .values({
          packId: input.packId,
          allowSubscription: true,
          allowPermanentPurchase: true,
          permanentPrice: positivePrice,
          basePriceSnapshot: frozenPrice,
          includedSections: [...input.includedSections],
          pricingSnapshotJson: input.pricingSnapshotJson,
          pricedAt: now,
          currency: input.currency ?? "toman",
          salesStatus: "active",
          createdBy: input.actorUserId,
          updatedBy: input.actorUserId,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: protectedPackPolicies.packId })
        .returning();

      if (inserted) {
        return mapPolicy(inserted);
      }

      const [winner] = await tx
        .select()
        .from(protectedPackPolicies)
        .where(eq(protectedPackPolicies.packId, input.packId))
        .limit(1);
      if (!winner) {
        throw new DomainError(
          "internal_error",
          "Failed to persist Protected Pack price snapshot.",
        );
      }
      return mapPolicy(winner);
    });
  }

  async upgradeLicenseToPermanentAtomic(
    input: UpgradeLicenseToPermanentInput,
  ): Promise<{ license: ProtectedPackLicenseEntity; upgraded: boolean }> {
    const runWithTx = async (
      tx: Parameters<
        Parameters<NodePgDatabase<Record<string, unknown>>["transaction"]>[0]
      >[0],
    ) => {
      await tx.execute(
        sql`SELECT id FROM protected_pack_licenses WHERE id = ${input.licenseId} FOR UPDATE`,
      );
      const [row] = await tx
        .select()
        .from(protectedPackLicenses)
        .where(eq(protectedPackLicenses.id, input.licenseId))
        .limit(1);

      if (!row) {
        throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
      }
      if (row.ownerUserId !== input.ownerUserId) {
        throw new DomainError(
          "forbidden",
          "این لایسنس متعلق به حساب کاربری دیگری است.",
        );
      }
      if (row.status === "revoked") {
        throw new DomainError(
          "forbidden",
          "امکان ارتقای لایسنس لغوشده به دائمی وجود ندارد.",
        );
      }
      if (row.accessType === "permanent") {
        return { license: mapLicense(row), upgraded: false };
      }

      const [updated] = await tx
        .update(protectedPackLicenses)
        .set({
          accessType: "permanent",
          expiresAt: null,
          orderId: input.orderId,
          walletTransactionId: input.walletTransactionId,
          paidAmount: input.paidAmount,
          licenseGeneration: row.licenseGeneration + 1,
          lastValidatedAt: new Date(input.lastValidatedAt),
          lastGrantIssuedAt: new Date(input.lastGrantIssuedAt),
        })
        .where(eq(protectedPackLicenses.id, input.licenseId))
        .returning();

      await tx.insert(protectedPackActivationEvents).values({
        licenseId: input.licenseId,
        deviceId: null,
        actorUserId: input.ownerUserId,
        eventType: "upgraded_to_permanent",
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: {
          orderId: input.orderId,
          walletTransactionId: input.walletTransactionId,
          paidAmount: input.paidAmount,
          licenseGeneration: (updated ?? row).licenseGeneration,
          ...(input.metadata ?? {}),
        },
      });

      return { license: mapLicense(updated ?? row), upgraded: true };
    };

    if (input.tx) {
      return runWithTx(
        input.tx as unknown as Parameters<
          Parameters<NodePgDatabase<Record<string, unknown>>["transaction"]>[0]
        >[0],
      );
    }
    return this.db.transaction(runWithTx);
  }

  async refreshLicenseGrantAtomic(
    input: RefreshLicenseGrantAtomicInput,
  ): Promise<ProtectedPackLicenseEntity> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM protected_pack_licenses WHERE id = ${input.licenseId} FOR UPDATE`,
      );
      const [row] = await tx
        .select()
        .from(protectedPackLicenses)
        .where(eq(protectedPackLicenses.id, input.licenseId))
        .limit(1);

      if (!row) {
        throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
      }
      if (row.status !== "active") {
        throw new DomainError(
          "forbidden",
          "این لایسنس غیرفعال یا لغو شده است.",
        );
      }

      const nextGeneration = input.bumpGeneration
        ? row.licenseGeneration + 1
        : row.licenseGeneration;
      const [updated] = await tx
        .update(protectedPackLicenses)
        .set({
          ...(row.accessType === "subscription" && input.newExpiresAt
            ? { expiresAt: new Date(input.newExpiresAt) }
            : {}),
          licenseGeneration: nextGeneration,
          lastValidatedAt: new Date(input.lastValidatedAt),
          lastGrantIssuedAt: new Date(input.lastGrantIssuedAt),
        })
        .where(eq(protectedPackLicenses.id, input.licenseId))
        .returning();

      await tx.insert(protectedPackActivationEvents).values({
        licenseId: input.licenseId,
        deviceId: null,
        actorUserId: input.actorUserId,
        eventType: "grant_refreshed",
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: {
          accessType: row.accessType,
          licenseGeneration: nextGeneration,
          ...(input.newExpiresAt
            ? { expiresAt: new Date(input.newExpiresAt).toISOString() }
            : {}),
          ...(input.metadata ?? {}),
        },
      });

      return mapLicense(updated ?? row);
    });
  }

  async createLicenseWithIssuedEvent(
    input: CreateProtectedPackLicenseInput,
  ): Promise<ProtectedPackLicenseEntity> {
    return this.db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(protectedPackLicenses)
        .values({
          ...(input.id ? { id: input.id } : {}),
          organizationId: input.organizationId,
          documentId: input.documentId,
          courseId: input.courseId,
          sourceLicenseId: input.sourceLicenseId ?? null,
          ownerUserId: input.ownerUserId,
          claimMode: input.claimMode ?? "assigned",
          claimedAt: input.claimedAt ? new Date(input.claimedAt) : null,
          packSchemaVersion: input.packSchemaVersion ?? 1,
          encryptedClaimVerifier: input.encryptedClaimVerifier ?? null,
          verifierIv: input.verifierIv ?? null,
          verifierAuthTag: input.verifierAuthTag ?? null,
          packId: input.packId,
          status: "active",
          encryptedServerShare: input.encryptedServerShare,
          shareIv: input.shareIv,
          shareAuthTag: input.shareAuthTag,
        })
        .returning();

      if (!inserted) {
        throw new DomainError(
          "internal_error",
          "Failed to create Protected Pack license.",
        );
      }

      await tx.insert(protectedPackActivationEvents).values({
        licenseId: inserted.id,
        deviceId: null,
        actorUserId: input.actorUserId,
        eventType: "issued",
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: input.metadata ?? {},
      });

      return mapLicense(inserted);
    });
  }

  async findRecipientLicenseByOwnerAndSource(
    ownerUserId: UserId,
    sourceLicenseId: string,
  ): Promise<ProtectedPackLicenseEntity | undefined> {
    const [row] = await this.db
      .select()
      .from(protectedPackLicenses)
      .where(
        and(
          eq(protectedPackLicenses.ownerUserId, ownerUserId),
          eq(protectedPackLicenses.sourceLicenseId, sourceLicenseId),
        ),
      )
      .limit(1);

    return row ? mapLicense(row) : undefined;
  }

  async createRecipientLicenseAtomic(
    input: CreateProtectedPackLicenseInput & {
      sourceLicenseId: string;
      ownerUserId: UserId;
    },
  ): Promise<{ license: ProtectedPackLicenseEntity; created: boolean }> {
    const runWithTx = async (
      tx: Parameters<
        Parameters<NodePgDatabase<Record<string, unknown>>["transaction"]>[0]
      >[0],
    ) => {
      const [existing] = await tx
        .select()
        .from(protectedPackLicenses)
        .where(
          and(
            eq(protectedPackLicenses.ownerUserId, input.ownerUserId),
            eq(protectedPackLicenses.sourceLicenseId, input.sourceLicenseId),
          ),
        )
        .limit(1);

      if (existing) {
        if (existing.status === "revoked") {
          throw new DomainError(
            "forbidden",
            "لایسنس مستقل شما برای این بسته قبلاً لغو شده است و امکان دریافت مجدد خودکار آن وجود ندارد.",
          );
        }
        return { license: mapLicense(existing), created: false };
      }

      const [inserted] = await tx
        .insert(protectedPackLicenses)
        .values({
          ...(input.id ? { id: input.id } : {}),
          organizationId: input.organizationId,
          documentId: input.documentId,
          courseId: input.courseId,
          sourceLicenseId: input.sourceLicenseId,
          ownerUserId: input.ownerUserId,
          claimMode: "assigned",
          claimedAt: null,
          packSchemaVersion: input.packSchemaVersion ?? 1,
          encryptedClaimVerifier: null,
          verifierIv: null,
          verifierAuthTag: null,
          packId: input.packId,
          status: "active",
          accessType: input.accessType ?? "permanent",
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
          orderId: input.orderId ?? null,
          walletTransactionId: input.walletTransactionId ?? null,
          paidAmount: input.paidAmount ?? null,
          encryptedServerShare: input.encryptedServerShare,
          shareIv: input.shareIv,
          shareAuthTag: input.shareAuthTag,
        })
        .returning();

      if (!inserted) {
        throw new DomainError(
          "internal_error",
          "Failed to create recipient Protected Pack license.",
        );
      }

      await tx.insert(protectedPackActivationEvents).values({
        licenseId: inserted.id,
        deviceId: null,
        actorUserId: input.actorUserId,
        eventType: input.eventType ?? "recipient_issued",
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: {
          sourceLicenseId: input.sourceLicenseId,
          packId: input.packId,
          ...(input.metadata ?? {}),
        },
      });

      return { license: mapLicense(inserted), created: true };
    };

    // When participating in a caller-owned shared transaction, execute directly on `input.tx`
    // and let errors propagate so PostgreSQL rolls back the entire shared transaction atomically.
    if (input.tx) {
      return runWithTx(
        input.tx as unknown as Parameters<
          Parameters<NodePgDatabase<Record<string, unknown>>["transaction"]>[0]
        >[0],
      );
    }

    try {
      return await this.db.transaction(runWithTx);
    } catch (err: unknown) {
      if (isPgUniqueViolation(err)) {
        const winner = await this.findRecipientLicenseByOwnerAndSource(
          input.ownerUserId,
          input.sourceLicenseId,
        );
        if (winner) {
          if (winner.status === "revoked") {
            throw new DomainError(
              "forbidden",
              "لایسنس مستقل شما برای این بسته قبلاً لغو شده است و امکان دریافت مجدد خودکار آن وجود ندارد.",
            );
          }
          return { license: winner, created: false };
        }
        throw new DomainError(
          "conflict",
          "تداخل همزمان در صدور لایسنس مستقل رخ داد. لطفاً مجدداً تلاش کنید.",
        );
      }
      throw err;
    }
  }

  async findLicenseById(
    licenseId: string,
    organizationId?: OrganizationId,
  ): Promise<ProtectedPackLicenseEntity | undefined> {
    const condition = organizationId
      ? and(
          eq(protectedPackLicenses.id, licenseId),
          eq(protectedPackLicenses.organizationId, organizationId),
        )
      : eq(protectedPackLicenses.id, licenseId);

    const [row] = await this.db
      .select()
      .from(protectedPackLicenses)
      .where(condition)
      .limit(1);

    return row ? mapLicense(row) : undefined;
  }

  async findActiveDeviceByLicenseId(
    licenseId: string,
  ): Promise<ProtectedPackDeviceEntity | undefined> {
    const [row] = await this.db
      .select()
      .from(protectedPackDevices)
      .where(
        and(
          eq(protectedPackDevices.licenseId, licenseId),
          eq(protectedPackDevices.status, "active"),
        ),
      )
      .limit(1);

    return row ? mapDevice(row) : undefined;
  }

  async listDevicesByLicenseId(
    licenseId: string,
  ): Promise<ProtectedPackDeviceEntity[]> {
    const rows = await this.db
      .select()
      .from(protectedPackDevices)
      .where(eq(protectedPackDevices.licenseId, licenseId))
      .orderBy(asc(protectedPackDevices.activatedAt));

    return rows.map(mapDevice);
  }

  async registerDeviceAtomic(
    input: RegisterDeviceAtomicInput,
  ): Promise<{
    license: ProtectedPackLicenseEntity;
    device: ProtectedPackDeviceEntity;
  }> {
    try {
      return await this.db.transaction(async (tx) => {
        // Row-level lock on license prevents concurrent activation races
        await tx.execute(
          sql`SELECT id FROM protected_pack_licenses WHERE id = ${input.licenseId} FOR UPDATE`,
        );

        const [licenseRow] = await tx
          .select()
          .from(protectedPackLicenses)
          .where(
            and(
              eq(protectedPackLicenses.id, input.licenseId),
              eq(protectedPackLicenses.organizationId, input.organizationId),
            ),
          )
          .limit(1);

        if (!licenseRow) {
          throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
        }

        if (licenseRow.status !== "active") {
          throw new DomainError(
            "forbidden",
            "این لایسنس غیرفعال یا لغو شده است.",
          );
        }

        if (
          input.expectedLicenseGeneration !== undefined &&
          licenseRow.licenseGeneration !== input.expectedLicenseGeneration
        ) {
          throw new DomainError(
            "bad_request",
            "چالش فعالسازی به نسل قبلی لایسنس تعلق دارد و دیگر معتبر نیست.",
          );
        }

        const isUnclaimedFirstClaim =
          licenseRow.claimMode === "first_claim" &&
          licenseRow.ownerUserId === null;

        if (
          !isUnclaimedFirstClaim &&
          licenseRow.lockedUntil &&
          new Date(licenseRow.lockedUntil).getTime() > Date.now()
        ) {
          throw new DomainError(
            "too_many_requests",
            "فعالسازی این لایسنس به دلیل تلاش‌های ناموفق موقتاً قفل شده است.",
          );
        }

        const [existingActive] = await tx
          .select()
          .from(protectedPackDevices)
          .where(
            and(
              eq(protectedPackDevices.licenseId, input.licenseId),
              eq(protectedPackDevices.status, "active"),
            ),
          )
          .limit(1);

        if (existingActive) {
          // Idempotent same-device recovery after network timeout/dropped /activate response:
          // ONLY permitted for the license owner presenting the exact same bound public keys.
          // Does NOT insert a new device, does NOT alter license_generation or transfer_count.
          const isExactSameDevice =
            !input.claimOwnerUserId &&
            licenseRow.ownerUserId !== null &&
            input.actorUserId === licenseRow.ownerUserId &&
            existingActive.publicKeySign === input.publicKeySign &&
            existingActive.publicKeyWrap === input.publicKeyWrap;

          if (!isExactSameDevice) {
            throw new DomainError(
              "conflict",
              "این بسته قبلاً روی یک دستگاه دیگر فعال شده است.",
            );
          }

          const [refreshedDevice] = await tx
            .update(protectedPackDevices)
            .set({ lastVerifiedAt: new Date() })
            .where(eq(protectedPackDevices.id, existingActive.id))
            .returning();

          await tx.insert(protectedPackActivationEvents).values({
            licenseId: input.licenseId,
            deviceId: existingActive.id,
            actorUserId: input.actorUserId,
            eventType: "activated",
            ipAddress: input.ipAddress ?? null,
            userAgent: input.userAgent ?? null,
            metadata: {
              ...(input.metadata ?? {}),
              recovered: true,
            },
          });

          return {
            license: mapLicense(licenseRow),
            device: mapDevice(refreshedDevice ?? existingActive),
          };
        }

        const shouldClaimOwner = Boolean(input.claimOwnerUserId);
        if (shouldClaimOwner) {
          if (licenseRow.claimMode !== "first_claim" || licenseRow.ownerUserId !== null) {
            throw new DomainError(
              "forbidden",
              "این بسته قبلاً توسط کاربر دیگری ثبت شده است.",
            );
          }
        }

        const [deviceRow] = await tx
          .insert(protectedPackDevices)
          .values({
            licenseId: input.licenseId,
            publicKeySign: input.publicKeySign,
            publicKeyWrap: input.publicKeyWrap,
            deviceLabel: input.deviceLabel,
            status: "active",
          })
          .returning();

        if (!deviceRow) {
          throw new DomainError(
            "internal_error",
            "Failed to register device for Protected Pack.",
          );
        }

        const [updatedLicense] = await tx
          .update(protectedPackLicenses)
          .set({
            ...(shouldClaimOwner
              ? {
                  ownerUserId: input.claimOwnerUserId,
                  claimedAt: new Date(),
                }
              : {}),
            failedActivationAttempts: 0,
            lockedUntil: null,
          })
          .where(eq(protectedPackLicenses.id, input.licenseId))
          .returning();

        await tx.insert(protectedPackActivationEvents).values({
          licenseId: input.licenseId,
          deviceId: deviceRow.id,
          actorUserId: input.actorUserId,
          eventType: "activated",
          ipAddress: input.ipAddress ?? null,
          userAgent: input.userAgent ?? null,
          metadata: input.metadata ?? {},
        });

        return {
          license: mapLicense(updatedLicense ?? licenseRow),
          device: mapDevice(deviceRow),
        };
      });
    } catch (err: unknown) {
      // Unique partial index `idx_protected_pack_devices_one_active` final safety net
      if (isPgUniqueViolation(err)) {
        throw new DomainError(
          "conflict",
          "این بسته قبلاً روی یک دستگاه دیگر فعال شده است.",
        );
      }
      throw err;
    }
  }

  async recordFailedActivationAttempt(
    input: RecordFailedActivationInput,
  ): Promise<ProtectedPackLicenseEntity | undefined> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM protected_pack_licenses WHERE id = ${input.licenseId} FOR UPDATE`,
      );

      const [licenseRow] = await tx
        .select()
        .from(protectedPackLicenses)
        .where(eq(protectedPackLicenses.id, input.licenseId))
        .limit(1);

      if (!licenseRow) return undefined;

      const nextAttempts = licenseRow.failedActivationAttempts + 1;
      const threshold = input.lockThreshold ?? 5;
      const lockMs = input.lockDurationMs ?? 15 * 60 * 1000;
      const lockedUntil =
        nextAttempts >= threshold ? new Date(Date.now() + lockMs) : null;

      const [updated] = await tx
        .update(protectedPackLicenses)
        .set({
          failedActivationAttempts: nextAttempts,
          ...(lockedUntil ? { lockedUntil } : {}),
        })
        .where(eq(protectedPackLicenses.id, input.licenseId))
        .returning();

      await tx.insert(protectedPackActivationEvents).values({
        licenseId: input.licenseId,
        deviceId: null,
        actorUserId: input.actorUserId,
        eventType: "activation_rejected",
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: { reason: input.reason, attempt: nextAttempts },
      });

      if (lockedUntil) {
        await tx.insert(protectedPackActivationEvents).values({
          licenseId: input.licenseId,
          deviceId: null,
          actorUserId: input.actorUserId,
          eventType: "locked",
          ipAddress: input.ipAddress ?? null,
          userAgent: input.userAgent ?? null,
          metadata: {
            lockedUntil: lockedUntil.toISOString(),
            attempts: nextAttempts,
          },
        });
      }

      return updated ? mapLicense(updated) : mapLicense(licenseRow);
    });
  }

  async deactivateDeviceAtomic(
    input: DeactivateDeviceAtomicInput,
  ): Promise<{
    license: ProtectedPackLicenseEntity;
    deactivatedDevice: ProtectedPackDeviceEntity | null;
  }> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM protected_pack_licenses WHERE id = ${input.licenseId} FOR UPDATE`,
      );

      const [licenseRow] = await tx
        .select()
        .from(protectedPackLicenses)
        .where(
          and(
            eq(protectedPackLicenses.id, input.licenseId),
            eq(protectedPackLicenses.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!licenseRow) {
        throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
      }

      const now = new Date();
      const [revokedDeviceRow] = await tx
        .update(protectedPackDevices)
        .set({
          status: "revoked",
          revokedAt: now,
          revokedBy: input.actorUserId,
        })
        .where(
          and(
            eq(protectedPackDevices.licenseId, input.licenseId),
            eq(protectedPackDevices.status, "active"),
          ),
        )
        .returning();

      const [updatedLicense] = await tx
        .update(protectedPackLicenses)
        .set({
          licenseGeneration: licenseRow.licenseGeneration + 1,
        })
        .where(eq(protectedPackLicenses.id, input.licenseId))
        .returning();

      await tx.insert(protectedPackActivationEvents).values({
        licenseId: input.licenseId,
        deviceId: revokedDeviceRow?.id ?? null,
        actorUserId: input.actorUserId,
        eventType: "deactivated",
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: {
          reason: input.reason,
          licenseGeneration: (updatedLicense ?? licenseRow).licenseGeneration,
        },
      });

      return {
        license: mapLicense(updatedLicense ?? licenseRow),
        deactivatedDevice: revokedDeviceRow
          ? mapDevice(revokedDeviceRow)
          : null,
      };
    });
  }

  async transferLicenseAtomic(
    input: TransferLicenseAtomicInput,
  ): Promise<{
    license: ProtectedPackLicenseEntity;
    revokedDevice: ProtectedPackDeviceEntity | null;
  }> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM protected_pack_licenses WHERE id = ${input.licenseId} FOR UPDATE`,
      );

      const [licenseRow] = await tx
        .select()
        .from(protectedPackLicenses)
        .where(
          and(
            eq(protectedPackLicenses.id, input.licenseId),
            eq(protectedPackLicenses.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!licenseRow) {
        throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
      }
      if (licenseRow.status !== "active") {
        throw new DomainError(
          "forbidden",
          "امکان انتقال لایسنس غیرفعال یا لغوشده وجود ندارد.",
        );
      }

      const now = input.now ?? new Date();
      if (!input.adminOverride) {
        if (licenseRow.accessType === "subscription") {
          throw new DomainError(
            "forbidden",
            "انتقال خودکار مجوز اشتراکی مجاز نیست. برای انتقال این مجوز به دستگاه دیگر، لطفاً درخواست خود را از طریق پشتیبانی ثبت کنید.",
          );
        }
        const cooldownDays = input.transferCooldownDays ?? 90;
        const cooldownMs = cooldownDays * 24 * 60 * 60 * 1000;
        if (licenseRow.lastSelfTransferAt) {
          const lastMs = new Date(licenseRow.lastSelfTransferAt).getTime();
          if (Number.isFinite(lastMs) && now.getTime() < lastMs + cooldownMs) {
            throw new DomainError(
              "forbidden",
              "انتقال خودکار مجوز دائمی تنها هر ۹۰ روز یک‌بار مجاز است. برای انتقال خارج از این بازه با پشتیبانی تماس بگیرید.",
            );
          }
        }
      }

      const [revokedDeviceRow] = await tx
        .update(protectedPackDevices)
        .set({
          status: "revoked",
          revokedAt: now,
          revokedBy: input.actorUserId,
        })
        .where(
          and(
            eq(protectedPackDevices.licenseId, input.licenseId),
            eq(protectedPackDevices.status, "active"),
          ),
        )
        .returning();

      const [updatedLicense] = await tx
        .update(protectedPackLicenses)
        .set({
          ...(!input.adminOverride
            ? {
                transferCount: licenseRow.transferCount + 1,
                lastSelfTransferAt: now,
              }
            : {}),
          licenseGeneration: licenseRow.licenseGeneration + 1,
          failedActivationAttempts: 0,
          lockedUntil: null,
        })
        .where(eq(protectedPackLicenses.id, input.licenseId))
        .returning();

      await tx.insert(protectedPackActivationEvents).values({
        licenseId: input.licenseId,
        deviceId: revokedDeviceRow?.id ?? null,
        actorUserId: input.actorUserId,
        eventType: "transferred",
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: {
          reason: input.reason,
          mode: input.adminOverride ? "admin_override" : "self_service",
          transferCount: (updatedLicense ?? licenseRow).transferCount,
          lastSelfTransferAt: (updatedLicense ?? licenseRow).lastSelfTransferAt
            ? new Date((updatedLicense ?? licenseRow).lastSelfTransferAt!).toISOString()
            : null,
          licenseGeneration: (updatedLicense ?? licenseRow).licenseGeneration,
        },
      });

      return {
        license: mapLicense(updatedLicense ?? licenseRow),
        revokedDevice: revokedDeviceRow
          ? mapDevice(revokedDeviceRow)
          : null,
      };
    });
  }

  async revokeLicenseAtomic(
    input: RevokeLicenseAtomicInput,
  ): Promise<ProtectedPackLicenseEntity> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM protected_pack_licenses WHERE id = ${input.licenseId} FOR UPDATE`,
      );

      const [licenseRow] = await tx
        .select()
        .from(protectedPackLicenses)
        .where(
          and(
            eq(protectedPackLicenses.id, input.licenseId),
            eq(protectedPackLicenses.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!licenseRow) {
        throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
      }

      const now = new Date();
      await tx
        .update(protectedPackDevices)
        .set({
          status: "revoked",
          revokedAt: now,
          revokedBy: input.actorUserId,
        })
        .where(
          and(
            eq(protectedPackDevices.licenseId, input.licenseId),
            eq(protectedPackDevices.status, "active"),
          ),
        );

      const [updatedLicense] = await tx
        .update(protectedPackLicenses)
        .set({
          status: "revoked",
          licenseGeneration: licenseRow.licenseGeneration + 1,
          revokedAt: now,
          revokedBy: input.actorUserId,
          revocationReason: input.reason,
        })
        .where(eq(protectedPackLicenses.id, input.licenseId))
        .returning();

      await tx.insert(protectedPackActivationEvents).values({
        licenseId: input.licenseId,
        deviceId: null,
        actorUserId: input.actorUserId,
        eventType: "revoked",
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: {
          reason: input.reason,
          licenseGeneration: (updatedLicense ?? licenseRow).licenseGeneration,
        },
      });

      return mapLicense(updatedLicense ?? licenseRow);
    });
  }

  async refundAndRevokeLicenseAtomic(
    input: RefundAndRevokeLicenseAtomicInput,
  ): Promise<{
    license: ProtectedPackLicenseEntity;
    revokedDevice: ProtectedPackDeviceEntity | null;
  }> {
    const runWithTx = async (
      tx: Parameters<
        Parameters<NodePgDatabase<Record<string, unknown>>["transaction"]>[0]
      >[0],
    ) => {
      await tx.execute(
        sql`SELECT id FROM protected_pack_licenses WHERE id = ${input.licenseId} FOR UPDATE`,
      );

      const [licenseRow] = await tx
        .select()
        .from(protectedPackLicenses)
        .where(
          and(
            eq(protectedPackLicenses.id, input.licenseId),
            eq(protectedPackLicenses.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!licenseRow) {
        throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
      }
      if (licenseRow.accessType !== "permanent") {
        throw new DomainError(
          "forbidden",
          "بازپرداخت برای مجوزهای اشتراکی مجاز نیست.",
        );
      }
      if (licenseRow.refundedAt || licenseRow.refundTransactionId) {
        throw new DomainError(
          "conflict",
          "این مجوز قبلاً بازپرداخت شده است.",
        );
      }
      if (licenseRow.status === "revoked") {
        throw new DomainError(
          "conflict",
          "امکان بازپرداخت مجوز لغوشده وجود ندارد.",
        );
      }
      if (
        !licenseRow.walletTransactionId ||
        licenseRow.paidAmount === null ||
        licenseRow.paidAmount <= 0
      ) {
        throw new DomainError(
          "forbidden",
          "این مجوز دارای تراکنش پرداخت معتبر برای بازپرداخت نیست.",
        );
      }
      if (
        licenseRow.walletTransactionId !== input.originalWalletTransactionId ||
        licenseRow.paidAmount !== input.refundedAmount
      ) {
        throw new DomainError(
          "conflict",
          "اطلاعات مبلغ یا تراکنش اولیه با رکورد مجوز مطابقت ندارد.",
        );
      }

      const now = input.now ?? new Date();
      const [revokedDeviceRow] = await tx
        .update(protectedPackDevices)
        .set({
          status: "revoked",
          revokedAt: now,
          revokedBy: input.actorUserId,
        })
        .where(
          and(
            eq(protectedPackDevices.licenseId, input.licenseId),
            eq(protectedPackDevices.status, "active"),
          ),
        )
        .returning();

      const nextGeneration = licenseRow.licenseGeneration + 1;
      const [updatedLicense] = await tx
        .update(protectedPackLicenses)
        .set({
          status: "revoked",
          licenseGeneration: nextGeneration,
          revokedAt: now,
          revokedBy: input.actorUserId,
          revocationReason: input.reason,
          refundedAt: now,
          refundTransactionId: input.refundTransactionId,
          refundedBy: input.actorUserId,
          refundReason: input.reason,
        })
        .where(eq(protectedPackLicenses.id, input.licenseId))
        .returning();

      await tx.insert(protectedPackActivationEvents).values({
        licenseId: input.licenseId,
        deviceId: revokedDeviceRow?.id ?? null,
        actorUserId: input.actorUserId,
        eventType: "refunded",
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: {
          reason: input.reason,
          refundedAmount: input.refundedAmount,
          originalWalletTransactionId: input.originalWalletTransactionId,
          refundTransactionId: input.refundTransactionId,
          licenseGeneration: nextGeneration,
          revokedDeviceId: revokedDeviceRow?.id ?? null,
          refundedAt: now.toISOString(),
        },
      });

      return {
        license: mapLicense(updatedLicense ?? licenseRow),
        revokedDevice: revokedDeviceRow ? mapDevice(revokedDeviceRow) : null,
      };
    };

    if (input.tx) {
      return runWithTx(
        input.tx as unknown as Parameters<
          Parameters<NodePgDatabase<Record<string, unknown>>["transaction"]>[0]
        >[0],
      );
    }
    return this.db.transaction(runWithTx);
  }

  async listEventsByLicenseId(
    licenseId: string,
  ): Promise<ProtectedPackActivationEventEntity[]> {
    const rows = await this.db
      .select()
      .from(protectedPackActivationEvents)
      .where(eq(protectedPackActivationEvents.licenseId, licenseId))
      .orderBy(
        asc(protectedPackActivationEvents.createdAt),
        asc(protectedPackActivationEvents.id),
      );

    return rows.map(mapEvent);
  }

  async listLicensesByOwner(
    ownerUserId: UserId,
  ): Promise<ProtectedPackLicenseEntity[]> {
    const rows = await this.db
      .select()
      .from(protectedPackLicenses)
      .where(eq(protectedPackLicenses.ownerUserId, ownerUserId))
      .orderBy(asc(protectedPackLicenses.createdAt));

    return rows.map(mapLicense);
  }

  async listLicensesByOrganization(
    organizationId: OrganizationId,
    filter?: {
      documentId?: DocumentId;
      status?: ProtectedPackLicenseStatus;
      claimMode?: ProtectedPackClaimMode;
    },
  ): Promise<ProtectedPackLicenseEntity[]> {
    const conditions = [eq(protectedPackLicenses.organizationId, organizationId)];
    if (filter?.documentId) {
      conditions.push(eq(protectedPackLicenses.documentId, filter.documentId));
    }
    if (filter?.status) {
      conditions.push(eq(protectedPackLicenses.status, filter.status));
    }
    if (filter?.claimMode) {
      conditions.push(eq(protectedPackLicenses.claimMode, filter.claimMode));
    }

    const rows = await this.db
      .select()
      .from(protectedPackLicenses)
      .where(and(...conditions))
      .orderBy(asc(protectedPackLicenses.createdAt));

    return rows.map(mapLicense);
  }

  async recordEvent(input: {
    licenseId: string;
    deviceId?: string | null;
    actorUserId: import("@avana/domain").UserId | null;
    eventType: ProtectedPackEventType;
    ipAddress?: string | null;
    userAgent?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    await this.db.insert(protectedPackActivationEvents).values({
      licenseId: input.licenseId,
      deviceId: input.deviceId ?? null,
      actorUserId: input.actorUserId,
      eventType: input.eventType,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      metadata: input.metadata ?? {},
    });
  }
}
