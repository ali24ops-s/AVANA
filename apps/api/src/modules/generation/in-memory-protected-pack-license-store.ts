import { randomUUID } from "node:crypto";
import { DomainError, type DocumentId, type OrganizationId, type UserId } from "@avana/domain";
import type {
  CreateProtectedPackLicenseInput,
  DeactivateDeviceAtomicInput,
  ProtectedPackActivationEventEntity,
  ProtectedPackClaimMode,
  ProtectedPackDeviceEntity,
  ProtectedPackLicenseEntity,
  ProtectedPackLicenseStatus,
  ProtectedPackLicenseStore,
  RecordFailedActivationInput,
  RegisterDeviceAtomicInput,
  RevokeLicenseAtomicInput,
  TransferLicenseAtomicInput,
} from "./protected-pack-license-store.js";

/**
 * In-memory test store mirroring DrizzleProtectedPackLicenseStore semantics:
 * - Per-license async mutex serializing atomic operations (simulating `FOR UPDATE`)
 * - Unique active device invariant per license
 * - Append-only immutable event log
 */
export class InMemoryProtectedPackLicenseStore
  implements ProtectedPackLicenseStore
{
  private readonly licenses = new Map<string, ProtectedPackLicenseEntity>();
  private readonly devices = new Map<string, ProtectedPackDeviceEntity>();
  private readonly events: ProtectedPackActivationEventEntity[] = [];
  private readonly licenseLocks = new Map<string, Promise<void>>();

  private async withLicenseLock<T>(
    licenseId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const prev = this.licenseLocks.get(licenseId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    this.licenseLocks.set(licenseId, chained);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.licenseLocks.get(licenseId) === chained) {
        this.licenseLocks.delete(licenseId);
      }
    }
  }

  private appendEvent(event: ProtectedPackActivationEventEntity): void {
    this.events.push(Object.freeze({ ...event, metadata: { ...event.metadata } }));
  }

  async createLicenseWithIssuedEvent(
    input: CreateProtectedPackLicenseInput,
  ): Promise<ProtectedPackLicenseEntity> {
    const id = input.id ?? randomUUID();
    const now = new Date().toISOString();
    const license: ProtectedPackLicenseEntity = {
      id,
      organizationId: input.organizationId,
      documentId: input.documentId,
      courseId: input.courseId,
      ownerUserId: input.ownerUserId,
      claimMode: input.claimMode ?? "assigned",
      claimedAt: input.claimedAt ? new Date(input.claimedAt).toISOString() : null,
      packSchemaVersion: input.packSchemaVersion ?? 1,
      encryptedClaimVerifier: input.encryptedClaimVerifier ?? null,
      verifierIv: input.verifierIv ?? null,
      verifierAuthTag: input.verifierAuthTag ?? null,
      packId: input.packId,
      status: "active",
      encryptedServerShare: input.encryptedServerShare,
      shareIv: input.shareIv,
      shareAuthTag: input.shareAuthTag,
      licenseGeneration: 1,
      transferCount: 0,
      failedActivationAttempts: 0,
      lockedUntil: null,
      createdAt: now,
      revokedAt: null,
      revokedBy: null,
      revocationReason: null,
    };
    this.licenses.set(id, license);

    this.appendEvent({
      id: randomUUID(),
      licenseId: id,
      deviceId: null,
      actorUserId: input.actorUserId,
      eventType: "issued",
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      metadata: input.metadata ?? {},
      createdAt: now,
    });

    return { ...license };
  }

  async findLicenseById(
    licenseId: string,
    organizationId?: OrganizationId,
  ): Promise<ProtectedPackLicenseEntity | undefined> {
    const found = this.licenses.get(licenseId);
    if (!found) return undefined;
    if (organizationId && found.organizationId !== organizationId) {
      return undefined;
    }
    return { ...found };
  }

  async findActiveDeviceByLicenseId(
    licenseId: string,
  ): Promise<ProtectedPackDeviceEntity | undefined> {
    for (const d of this.devices.values()) {
      if (d.licenseId === licenseId && d.status === "active") {
        return { ...d };
      }
    }
    return undefined;
  }

  async listDevicesByLicenseId(
    licenseId: string,
  ): Promise<ProtectedPackDeviceEntity[]> {
    return Array.from(this.devices.values())
      .filter((d) => d.licenseId === licenseId)
      .sort((a, b) => a.activatedAt.localeCompare(b.activatedAt))
      .map((d) => ({ ...d }));
  }

  async registerDeviceAtomic(
    input: RegisterDeviceAtomicInput,
  ): Promise<{
    license: ProtectedPackLicenseEntity;
    device: ProtectedPackDeviceEntity;
  }> {
    return this.withLicenseLock(input.licenseId, async () => {
      const license = this.licenses.get(input.licenseId);
      if (!license || license.organizationId !== input.organizationId) {
        throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
      }
      if (license.status !== "active") {
        throw new DomainError(
          "forbidden",
          "این لایسنس غیرفعال یا لغو شده است.",
        );
      }
      if (
        input.expectedLicenseGeneration !== undefined &&
        license.licenseGeneration !== input.expectedLicenseGeneration
      ) {
        throw new DomainError(
          "bad_request",
          "چالش فعالسازی به نسل قبلی لایسنس تعلق دارد و دیگر معتبر نیست.",
        );
      }
      const isUnclaimedFirstClaim =
        license.claimMode === "first_claim" && license.ownerUserId === null;

      if (
        !isUnclaimedFirstClaim &&
        license.lockedUntil &&
        new Date(license.lockedUntil).getTime() > Date.now()
      ) {
        throw new DomainError(
          "too_many_requests",
          "فعالسازی این لایسنس به دلیل تلاش‌های ناموفق موقتاً قفل شده است.",
        );
      }

      const existingActive = await this.findActiveDeviceByLicenseId(
        input.licenseId,
      );
      if (existingActive) {
        // Idempotent same-device recovery after network timeout/dropped /activate response:
        // ONLY permitted for the license owner presenting the exact same bound public keys.
        // Does NOT insert a new device, does NOT alter licenseGeneration or transferCount.
        const isExactSameDevice =
          !input.claimOwnerUserId &&
          license.ownerUserId !== null &&
          input.actorUserId === license.ownerUserId &&
          existingActive.publicKeySign === input.publicKeySign &&
          existingActive.publicKeyWrap === input.publicKeyWrap;

        if (!isExactSameDevice) {
          throw new DomainError(
            "conflict",
            "این بسته قبلاً روی یک دستگاه دیگر فعال شده است.",
          );
        }

        const now = new Date().toISOString();
        const refreshedDevice: ProtectedPackDeviceEntity = {
          ...existingActive,
          lastVerifiedAt: now,
        };
        this.devices.set(existingActive.id, refreshedDevice);

        this.appendEvent({
          id: randomUUID(),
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
          createdAt: now,
        });

        return { license: { ...license }, device: { ...refreshedDevice } };
      }

      const shouldClaimOwner = Boolean(input.claimOwnerUserId);
      if (shouldClaimOwner) {
        if (license.claimMode !== "first_claim" || license.ownerUserId !== null) {
          throw new DomainError(
            "forbidden",
            "این بسته قبلاً توسط کاربر دیگری ثبت شده است.",
          );
        }
      }

      const now = new Date().toISOString();
      const device: ProtectedPackDeviceEntity = {
        id: randomUUID(),
        licenseId: input.licenseId,
        publicKeySign: input.publicKeySign,
        publicKeyWrap: input.publicKeyWrap,
        deviceLabel: input.deviceLabel,
        status: "active",
        activatedAt: now,
        lastVerifiedAt: now,
        revokedAt: null,
        revokedBy: null,
      };
      this.devices.set(device.id, device);

      const updatedLicense: ProtectedPackLicenseEntity = {
        ...license,
        ...(shouldClaimOwner
          ? { ownerUserId: input.claimOwnerUserId!, claimedAt: now }
          : {}),
        failedActivationAttempts: 0,
        lockedUntil: null,
      };
      this.licenses.set(license.id, updatedLicense);

      this.appendEvent({
        id: randomUUID(),
        licenseId: input.licenseId,
        deviceId: device.id,
        actorUserId: input.actorUserId,
        eventType: "activated",
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: input.metadata ?? {},
        createdAt: now,
      });

      return { license: { ...updatedLicense }, device: { ...device } };
    });
  }

  async recordFailedActivationAttempt(
    input: RecordFailedActivationInput,
  ): Promise<ProtectedPackLicenseEntity | undefined> {
    return this.withLicenseLock(input.licenseId, async () => {
      const license = this.licenses.get(input.licenseId);
      if (!license) return undefined;

      const nextAttempts = license.failedActivationAttempts + 1;
      const threshold = input.lockThreshold ?? 5;
      const lockMs = input.lockDurationMs ?? 15 * 60 * 1000;
      const lockedUntil =
        nextAttempts >= threshold
          ? new Date(Date.now() + lockMs).toISOString()
          : license.lockedUntil;

      const updated: ProtectedPackLicenseEntity = {
        ...license,
        failedActivationAttempts: nextAttempts,
        lockedUntil,
      };
      this.licenses.set(license.id, updated);

      const now = new Date().toISOString();
      this.appendEvent({
        id: randomUUID(),
        licenseId: input.licenseId,
        deviceId: null,
        actorUserId: input.actorUserId,
        eventType: "activation_rejected",
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: { reason: input.reason, attempt: nextAttempts },
        createdAt: now,
      });

      if (nextAttempts >= threshold && lockedUntil) {
        this.appendEvent({
          id: randomUUID(),
          licenseId: input.licenseId,
          deviceId: null,
          actorUserId: input.actorUserId,
          eventType: "locked",
          ipAddress: input.ipAddress ?? null,
          userAgent: input.userAgent ?? null,
          metadata: { lockedUntil, attempts: nextAttempts },
          createdAt: now,
        });
      }

      return { ...updated };
    });
  }

  async deactivateDeviceAtomic(
    input: DeactivateDeviceAtomicInput,
  ): Promise<{
    license: ProtectedPackLicenseEntity;
    deactivatedDevice: ProtectedPackDeviceEntity | null;
  }> {
    return this.withLicenseLock(input.licenseId, async () => {
      const license = this.licenses.get(input.licenseId);
      if (!license || license.organizationId !== input.organizationId) {
        throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
      }

      const now = new Date().toISOString();
      let deactivatedDevice: ProtectedPackDeviceEntity | null = null;
      for (const [id, d] of this.devices.entries()) {
        if (d.licenseId === input.licenseId && d.status === "active") {
          deactivatedDevice = {
            ...d,
            status: "revoked",
            revokedAt: now,
            revokedBy: input.actorUserId,
          };
          this.devices.set(id, deactivatedDevice);
          break;
        }
      }

      const updated: ProtectedPackLicenseEntity = {
        ...license,
        licenseGeneration: license.licenseGeneration + 1,
      };
      this.licenses.set(license.id, updated);

      this.appendEvent({
        id: randomUUID(),
        licenseId: input.licenseId,
        deviceId: deactivatedDevice?.id ?? null,
        actorUserId: input.actorUserId,
        eventType: "deactivated",
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: {
          reason: input.reason,
          licenseGeneration: updated.licenseGeneration,
        },
        createdAt: now,
      });

      return {
        license: { ...updated },
        deactivatedDevice: deactivatedDevice ? { ...deactivatedDevice } : null,
      };
    });
  }

  async transferLicenseAtomic(
    input: TransferLicenseAtomicInput,
  ): Promise<{
    license: ProtectedPackLicenseEntity;
    revokedDevice: ProtectedPackDeviceEntity | null;
  }> {
    return this.withLicenseLock(input.licenseId, async () => {
      const license = this.licenses.get(input.licenseId);
      if (!license || license.organizationId !== input.organizationId) {
        throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
      }
      if (license.status !== "active") {
        throw new DomainError(
          "forbidden",
          "امکان انتقال لایسنس غیرفعال یا لغوشده وجود ندارد.",
        );
      }

      const maxTransfers = input.maxSelfServiceTransfers ?? 2;
      if (!input.adminOverride && license.transferCount >= maxTransfers) {
        throw new DomainError(
          "forbidden",
          "سقف انتقال خودکار لایسنس به پایان رسیده است. لطفاً با مدیر سازمان تماس بگیرید.",
        );
      }

      const now = new Date().toISOString();
      let revokedDevice: ProtectedPackDeviceEntity | null = null;
      for (const [id, d] of this.devices.entries()) {
        if (d.licenseId === input.licenseId && d.status === "active") {
          revokedDevice = {
            ...d,
            status: "revoked",
            revokedAt: now,
            revokedBy: input.actorUserId,
          };
          this.devices.set(id, revokedDevice);
          break;
        }
      }

      const updated: ProtectedPackLicenseEntity = {
        ...license,
        ...(!input.adminOverride
          ? { transferCount: license.transferCount + 1 }
          : {}),
        licenseGeneration: license.licenseGeneration + 1,
        failedActivationAttempts: 0,
        lockedUntil: null,
      };
      this.licenses.set(license.id, updated);

      this.appendEvent({
        id: randomUUID(),
        licenseId: input.licenseId,
        deviceId: revokedDevice?.id ?? null,
        actorUserId: input.actorUserId,
        eventType: "transferred",
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: {
          reason: input.reason,
          mode: input.adminOverride ? "admin_override" : "self_service",
          transferCount: updated.transferCount,
          licenseGeneration: updated.licenseGeneration,
        },
        createdAt: now,
      });

      return {
        license: { ...updated },
        revokedDevice: revokedDevice ? { ...revokedDevice } : null,
      };
    });
  }

  async revokeLicenseAtomic(
    input: RevokeLicenseAtomicInput,
  ): Promise<ProtectedPackLicenseEntity> {
    return this.withLicenseLock(input.licenseId, async () => {
      const license = this.licenses.get(input.licenseId);
      if (!license || license.organizationId !== input.organizationId) {
        throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
      }

      const now = new Date().toISOString();
      for (const [id, d] of this.devices.entries()) {
        if (d.licenseId === input.licenseId && d.status === "active") {
          this.devices.set(id, {
            ...d,
            status: "revoked",
            revokedAt: now,
            revokedBy: input.actorUserId,
          });
        }
      }

      const updated: ProtectedPackLicenseEntity = {
        ...license,
        status: "revoked",
        licenseGeneration: license.licenseGeneration + 1,
        revokedAt: now,
        revokedBy: input.actorUserId,
        revocationReason: input.reason,
      };
      this.licenses.set(license.id, updated);

      this.appendEvent({
        id: randomUUID(),
        licenseId: input.licenseId,
        deviceId: null,
        actorUserId: input.actorUserId,
        eventType: "revoked",
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: {
          reason: input.reason,
          licenseGeneration: updated.licenseGeneration,
        },
        createdAt: now,
      });

      return { ...updated };
    });
  }

  async listEventsByLicenseId(
    licenseId: string,
  ): Promise<ProtectedPackActivationEventEntity[]> {
    return this.events
      .filter((e) => e.licenseId === licenseId)
      .map((e) => ({ ...e, metadata: { ...e.metadata } }));
  }

  async listLicensesByOwner(
    ownerUserId: UserId,
  ): Promise<ProtectedPackLicenseEntity[]> {
    return Array.from(this.licenses.values())
      .filter((l) => l.ownerUserId === ownerUserId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((l) => ({ ...l }));
  }

  async listLicensesByOrganization(
    organizationId: OrganizationId,
    filter?: {
      documentId?: DocumentId;
      status?: ProtectedPackLicenseStatus;
      claimMode?: ProtectedPackClaimMode;
    },
  ): Promise<ProtectedPackLicenseEntity[]> {
    return Array.from(this.licenses.values())
      .filter((l) => {
        if (l.organizationId !== organizationId) return false;
        if (filter?.documentId && l.documentId !== filter.documentId) return false;
        if (filter?.status && l.status !== filter.status) return false;
        if (filter?.claimMode && l.claimMode !== filter.claimMode) return false;
        return true;
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((l) => ({ ...l }));
  }

  async recordEvent(input: {
    licenseId: string;
    deviceId?: string | null;
    actorUserId: import("@avana/domain").UserId | null;
    eventType: import("./protected-pack-license-store.js").ProtectedPackEventType;
    ipAddress?: string | null;
    userAgent?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    this.appendEvent({
      id: randomUUID(),
      licenseId: input.licenseId,
      deviceId: input.deviceId ?? null,
      actorUserId: input.actorUserId,
      eventType: input.eventType,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      metadata: input.metadata ?? {},
      createdAt: new Date().toISOString(),
    });
  }
}
