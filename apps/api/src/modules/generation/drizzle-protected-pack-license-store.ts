import { and, asc, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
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
  type ProtectedPackActivationEventRecord,
  type ProtectedPackDeviceRecord,
  type ProtectedPackLicenseRecord,
} from "@avana/database/schema";
import type {
  CreateProtectedPackLicenseInput,
  DeactivateDeviceAtomicInput,
  ProtectedPackActivationEventEntity,
  ProtectedPackClaimMode,
  ProtectedPackDeviceEntity,
  ProtectedPackDeviceStatus,
  ProtectedPackEventType,
  ProtectedPackLicenseEntity,
  ProtectedPackLicenseStatus,
  ProtectedPackLicenseStore,
  RecordFailedActivationInput,
  RegisterDeviceAtomicInput,
  RevokeLicenseAtomicInput,
  TransferLicenseAtomicInput,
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
    ownerUserId: row.ownerUserId ? asUserId(row.ownerUserId) : null,
    claimMode: (row.claimMode as ProtectedPackClaimMode) ?? "assigned",
    claimedAt: toIsoOrNull(row.claimedAt),
    packSchemaVersion: row.packSchemaVersion ?? 1,
    encryptedClaimVerifier: row.encryptedClaimVerifier ?? null,
    verifierIv: row.verifierIv ?? null,
    verifierAuthTag: row.verifierAuthTag ?? null,
    packId: row.packId,
    status: row.status as ProtectedPackLicenseStatus,
    encryptedServerShare: row.encryptedServerShare,
    shareIv: row.shareIv,
    shareAuthTag: row.shareAuthTag,
    licenseGeneration: row.licenseGeneration,
    transferCount: row.transferCount,
    failedActivationAttempts: row.failedActivationAttempts,
    lockedUntil: toIsoOrNull(row.lockedUntil),
    createdAt: toIso(row.createdAt),
    revokedAt: toIsoOrNull(row.revokedAt),
    revokedBy: row.revokedBy ? asUserId(row.revokedBy) : null,
    revocationReason: row.revocationReason ?? null,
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

export class DrizzleProtectedPackLicenseStore
  implements ProtectedPackLicenseStore
{
  constructor(private readonly db: NodePgDatabase<Record<string, unknown>>) {}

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

      const maxTransfers = input.maxSelfServiceTransfers ?? 2;
      if (!input.adminOverride && licenseRow.transferCount >= maxTransfers) {
        throw new DomainError(
          "forbidden",
          "سقف انتقال خودکار لایسنس به پایان رسیده است. لطفاً با مدیر سازمان تماس بگیرید.",
        );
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
          ...(!input.adminOverride
            ? { transferCount: licenseRow.transferCount + 1 }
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
