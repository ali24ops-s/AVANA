import type { CourseId, DocumentId, OrganizationId, UserId } from "@avana/domain";

export type ProtectedPackLicenseStatus = "active" | "suspended" | "revoked";
export type ProtectedPackDeviceStatus = "active" | "revoked";
export type ProtectedPackClaimMode = "assigned" | "first_claim";
export type ProtectedPackEventType =
  | "issued"
  | "challenge_created"
  | "activated"
  | "activation_rejected"
  | "deactivated"
  | "transferred"
  | "revoked"
  | "locked"
  | "unlocked";

export interface ProtectedPackLicenseEntity {
  id: string;
  organizationId: OrganizationId;
  documentId: DocumentId;
  courseId: CourseId | null;
  ownerUserId: UserId | null;
  claimMode: ProtectedPackClaimMode;
  claimedAt: string | null;
  packSchemaVersion: number;
  encryptedClaimVerifier: string | null;
  verifierIv: string | null;
  verifierAuthTag: string | null;
  packId: string;
  status: ProtectedPackLicenseStatus;
  encryptedServerShare: string;
  shareIv: string;
  shareAuthTag: string;
  licenseGeneration: number;
  transferCount: number;
  failedActivationAttempts: number;
  lockedUntil: string | null;
  createdAt: string;
  revokedAt: string | null;
  revokedBy: UserId | null;
  revocationReason: string | null;
}

export interface ProtectedPackDeviceEntity {
  id: string;
  licenseId: string;
  publicKeySign: string;
  publicKeyWrap: string;
  deviceLabel: string | null;
  status: ProtectedPackDeviceStatus;
  activatedAt: string;
  lastVerifiedAt: string;
  revokedAt: string | null;
  revokedBy: UserId | null;
}

export interface ProtectedPackActivationEventEntity {
  id: string;
  licenseId: string;
  deviceId: string | null;
  actorUserId: UserId | null;
  eventType: ProtectedPackEventType;
  ipAddress: string | null;
  userAgent: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface CreateProtectedPackLicenseInput {
  id?: string;
  organizationId: OrganizationId;
  documentId: DocumentId;
  courseId: CourseId | null;
  ownerUserId: UserId | null;
  claimMode?: ProtectedPackClaimMode;
  claimedAt?: Date | string | null;
  packSchemaVersion?: number;
  encryptedClaimVerifier?: string | null;
  verifierIv?: string | null;
  verifierAuthTag?: string | null;
  packId: string;
  encryptedServerShare: string;
  shareIv: string;
  shareAuthTag: string;
  actorUserId: UserId;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

export interface RegisterDeviceAtomicInput {
  licenseId: string;
  organizationId: OrganizationId;
  publicKeySign: string;
  publicKeyWrap: string;
  deviceLabel: string | null;
  expectedLicenseGeneration?: number;
  claimOwnerUserId?: UserId | null;
  actorUserId: UserId | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

export interface RecordFailedActivationInput {
  licenseId: string;
  actorUserId: UserId | null;
  reason: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  lockDurationMs?: number;
  lockThreshold?: number;
}

export interface DeactivateDeviceAtomicInput {
  licenseId: string;
  organizationId: OrganizationId;
  actorUserId: UserId;
  reason: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface TransferLicenseAtomicInput {
  licenseId: string;
  organizationId: OrganizationId;
  actorUserId: UserId;
  reason: string;
  maxSelfServiceTransfers?: number;
  adminOverride?: boolean;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface RevokeLicenseAtomicInput {
  licenseId: string;
  organizationId: OrganizationId;
  actorUserId: UserId;
  reason: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface ProtectedPackLicenseStore {
  createLicenseWithIssuedEvent(
    input: CreateProtectedPackLicenseInput,
  ): Promise<ProtectedPackLicenseEntity>;

  findLicenseById(
    licenseId: string,
    organizationId?: OrganizationId,
  ): Promise<ProtectedPackLicenseEntity | undefined>;

  findActiveDeviceByLicenseId(
    licenseId: string,
  ): Promise<ProtectedPackDeviceEntity | undefined>;

  listDevicesByLicenseId(
    licenseId: string,
  ): Promise<ProtectedPackDeviceEntity[]>;

  registerDeviceAtomic(
    input: RegisterDeviceAtomicInput,
  ): Promise<{
    license: ProtectedPackLicenseEntity;
    device: ProtectedPackDeviceEntity;
  }>;

  recordFailedActivationAttempt(
    input: RecordFailedActivationInput,
  ): Promise<ProtectedPackLicenseEntity | undefined>;

  deactivateDeviceAtomic(
    input: DeactivateDeviceAtomicInput,
  ): Promise<{
    license: ProtectedPackLicenseEntity;
    deactivatedDevice: ProtectedPackDeviceEntity | null;
  }>;

  transferLicenseAtomic(
    input: TransferLicenseAtomicInput,
  ): Promise<{
    license: ProtectedPackLicenseEntity;
    revokedDevice: ProtectedPackDeviceEntity | null;
  }>;

  revokeLicenseAtomic(
    input: RevokeLicenseAtomicInput,
  ): Promise<ProtectedPackLicenseEntity>;

  listEventsByLicenseId(
    licenseId: string,
  ): Promise<ProtectedPackActivationEventEntity[]>;

  listLicensesByOwner(
    ownerUserId: UserId,
  ): Promise<ProtectedPackLicenseEntity[]>;

  listLicensesByOrganization(
    organizationId: OrganizationId,
    filter?: {
      documentId?: DocumentId;
      status?: ProtectedPackLicenseStatus;
      claimMode?: ProtectedPackClaimMode;
    },
  ): Promise<ProtectedPackLicenseEntity[]>;

  recordEvent(input: {
    licenseId: string;
    deviceId?: string | null;
    actorUserId: UserId | null;
    eventType: ProtectedPackEventType;
    ipAddress?: string | null;
    userAgent?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void>;
}
