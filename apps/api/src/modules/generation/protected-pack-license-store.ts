import type { TransactionClient } from "@avana/database/client";
import type { CourseId, DocumentId, OrganizationId, UserId } from "@avana/domain";

export type ProtectedPackLicenseStatus = "active" | "suspended" | "revoked";
export type ProtectedPackDeviceStatus = "active" | "revoked";
export type ProtectedPackClaimMode = "assigned" | "first_claim";
export type ProtectedPackAccessType = "permanent" | "subscription";
export type ProtectedPackSalesStatus = "disabled" | "active" | "paused";
export type ProtectedPackEventType =
  | "issued"
  | "recipient_issued"
  | "subscription_issued"
  | "permanent_purchased"
  | "upgraded_to_permanent"
  | "grant_refreshed"
  | "policy_updated"
  | "challenge_created"
  | "activated"
  | "activation_rejected"
  | "deactivated"
  | "transferred"
  | "revoked"
  | "refunded"
  | "locked"
  | "unlocked";

export interface ProtectedPackPolicyEntity {
  id: string;
  packId: string;
  allowSubscription: boolean;
  allowPermanentPurchase: boolean;
  permanentPrice: number | null;
  basePriceSnapshot: number | null;
  includedSections: string[] | null;
  pricingSnapshotJson: Record<string, unknown> | null;
  pricedAt: string | null;
  currency: string;
  salesStatus: ProtectedPackSalesStatus;
  createdBy: UserId | null;
  updatedBy: UserId | null;
  createdAt: string;
  updatedAt: string;
}

export interface EnsurePackPriceSnapshotInput {
  packId: string;
  basePriceSnapshot: number;
  includedSections: string[];
  pricingSnapshotJson: Record<string, unknown>;
  currency?: string;
  actorUserId: UserId;
  now?: Date;
}

export interface UpsertProtectedPackPolicyInput {
  packId: string;
  allowSubscription: boolean;
  allowPermanentPurchase: boolean;
  permanentPrice: number | null;
  currency?: string;
  salesStatus: ProtectedPackSalesStatus;
  actorUserId: UserId;
}

export interface ProtectedPackLicenseEntity {
  id: string;
  organizationId: OrganizationId;
  documentId: DocumentId;
  courseId: CourseId | null;
  sourceLicenseId: string | null;
  ownerUserId: UserId | null;
  claimMode: ProtectedPackClaimMode;
  claimedAt: string | null;
  packSchemaVersion: number;
  encryptedClaimVerifier: string | null;
  verifierIv: string | null;
  verifierAuthTag: string | null;
  packId: string;
  status: ProtectedPackLicenseStatus;
  accessType: ProtectedPackAccessType;
  expiresAt: string | null;
  orderId: string | null;
  walletTransactionId: string | null;
  paidAmount: number | null;
  lastValidatedAt: string | null;
  lastGrantIssuedAt: string | null;
  encryptedServerShare: string;
  shareIv: string;
  shareAuthTag: string;
  licenseGeneration: number;
  transferCount: number;
  lastSelfTransferAt: string | null;
  failedActivationAttempts: number;
  lockedUntil: string | null;
  createdAt: string;
  revokedAt: string | null;
  revokedBy: UserId | null;
  revocationReason: string | null;
  refundedAt: string | null;
  refundTransactionId: string | null;
  refundedBy: UserId | null;
  refundReason: string | null;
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
  sourceLicenseId?: string | null;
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
  accessType?: ProtectedPackAccessType;
  expiresAt?: Date | string | null;
  orderId?: string | null;
  walletTransactionId?: string | null;
  paidAmount?: number | null;
  eventType?: ProtectedPackEventType;
  actorUserId: UserId;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
  tx?: TransactionClient;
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
  tx?: TransactionClient;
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
  /** Cooldown window in days for self-service permanent license transfers (default: 90). */
  transferCooldownDays?: number;
  /** @deprecated Legacy count cap — kept optional for test/backwards compatibility only; ignored in favor of 90-day cooldown. */
  maxSelfServiceTransfers?: number;
  adminOverride?: boolean;
  /** Injectable server timestamp for deterministic cooldown testing. */
  now?: Date;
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

export interface RefundAndRevokeLicenseAtomicInput {
  licenseId: string;
  organizationId: OrganizationId;
  actorUserId: UserId;
  reason: string;
  originalWalletTransactionId: string;
  refundTransactionId: string;
  refundedAmount: number;
  now?: Date;
  ipAddress?: string | null;
  userAgent?: string | null;
  tx?: TransactionClient;
}

export interface UpgradeLicenseToPermanentInput {
  licenseId: string;
  ownerUserId: UserId;
  orderId: string | null;
  walletTransactionId: string | null;
  paidAmount: number | null;
  lastValidatedAt: Date | string;
  lastGrantIssuedAt: Date | string;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
  tx?: TransactionClient;
}

export interface RefreshLicenseGrantAtomicInput {
  licenseId: string;
  newExpiresAt?: Date | string | null;
  lastValidatedAt: Date | string;
  lastGrantIssuedAt: Date | string;
  bumpGeneration: boolean;
  actorUserId: UserId;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
  tx?: TransactionClient;
}

export interface ProtectedPackLicenseStore {
  /**
   * Executes a multi-store callback inside a single shared PostgreSQL transaction.
   */
  runInTransaction?<T>(fn: (tx: TransactionClient) => Promise<T>): Promise<T>;

  findPolicyByPackId?(
    packId: string,
  ): Promise<ProtectedPackPolicyEntity | undefined>;

  upsertPolicy?(
    input: UpsertProtectedPackPolicyInput,
  ): Promise<ProtectedPackPolicyEntity>;

  ensurePriceSnapshotForPack?(
    input: EnsurePackPriceSnapshotInput,
  ): Promise<ProtectedPackPolicyEntity>;

  upgradeLicenseToPermanentAtomic?(
    input: UpgradeLicenseToPermanentInput,
  ): Promise<{ license: ProtectedPackLicenseEntity; upgraded: boolean }>;

  refreshLicenseGrantAtomic?(
    input: RefreshLicenseGrantAtomicInput,
  ): Promise<ProtectedPackLicenseEntity>;

  createLicenseWithIssuedEvent(
    input: CreateProtectedPackLicenseInput,
  ): Promise<ProtectedPackLicenseEntity>;

  findRecipientLicenseByOwnerAndSource(
    ownerUserId: UserId,
    sourceLicenseId: string,
  ): Promise<ProtectedPackLicenseEntity | undefined>;

  createRecipientLicenseAtomic(
    input: CreateProtectedPackLicenseInput & {
      sourceLicenseId: string;
      ownerUserId: UserId;
    },
  ): Promise<{ license: ProtectedPackLicenseEntity; created: boolean }>;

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

  refundAndRevokeLicenseAtomic?(
    input: RefundAndRevokeLicenseAtomicInput,
  ): Promise<{
    license: ProtectedPackLicenseEntity;
    revokedDevice: ProtectedPackDeviceEntity | null;
  }>;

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
