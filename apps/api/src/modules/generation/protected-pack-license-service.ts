import {
  constants,
  createPublicKey,
  type KeyObject,
  publicEncrypt,
  randomUUID,
  verify,
} from "node:crypto";
import {
  buildActor,
  calculateReferenceBasedUserPrice,
  DEFAULT_REFERENCE_PRICING,
  defaultPolicy,
  DomainError,
  type Actor,
  type AuthAction,
  type AuthorizationPolicy,
  type CourseId,
  type DocumentId,
  type GeneratedContentType,
  type ModuleId,
  type OrganizationId,
  type ReferencePricingBaseline,
  type Role,
  type UserId,
} from "@avana/domain";
import type { OrganizationStore } from "../organizations/organization-store.js";
import type { CommerceStore } from "../commerce/commerce-store.js";
import type { WalletService } from "../wallet/wallet-service.js";
import type { ProtectedPackChallengeStore } from "./protected-pack-challenge-store.js";
import {
  decryptServerShare,
  encryptProtectedPack,
  encryptServerShare,
  PROTECTED_PACK_FORMAT_VERSION,
  PROTECTED_PACK_PROTOCOL_VERSION,
  PROTECTED_PACK_V2_FORMAT_VERSION,
  resolveServerEncryptionKey,
  signLicenseGrant,
  verifyClaimProofConstantTime,
  type ProtectedPackEnvelope,
  type ProtectedPackFormatVersion,
  type ProtectedPackGrantSigningConfig,
  type ProtectedPackSignedGrant,
} from "./protected-pack-crypto.js";
import type {
  ProtectedPackAccessType,
  ProtectedPackActivationEventEntity,
  ProtectedPackClaimMode,
  ProtectedPackDeviceEntity,
  ProtectedPackLicenseEntity,
  ProtectedPackLicenseStatus,
  ProtectedPackLicenseStore,
  ProtectedPackPolicyEntity,
  ProtectedPackSalesStatus,
} from "./protected-pack-license-store.js";

export const PERMANENT_TRANSFER_COOLDOWN_DAYS = 90 as const;
export const PERMANENT_TRANSFER_COOLDOWN_MS =
  PERMANENT_TRANSFER_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
/** @deprecated Replaced by 90-day cooldown for permanent licenses. Kept only for legacy view compatibility. */
export const DEFAULT_MAX_SELF_SERVICE_TRANSFERS = 2 as const;

export type TransferBlockedReason =
  | "subscription_transfer_requires_support"
  | "transfer_cooldown_active"
  | "license_not_active";

export function computeTransferEligibility(
  license: Pick<
    ProtectedPackLicenseEntity,
    "status" | "accessType" | "lastSelfTransferAt"
  >,
  nowMs: number = Date.now(),
): {
  canSelfTransfer: boolean;
  nextTransferAvailableAt: string | null;
  transferBlockedReason: TransferBlockedReason | null;
} {
  if (license.status !== "active") {
    return {
      canSelfTransfer: false,
      nextTransferAvailableAt: null,
      transferBlockedReason: "license_not_active",
    };
  }
  if (license.accessType === "subscription") {
    return {
      canSelfTransfer: false,
      nextTransferAvailableAt: null,
      transferBlockedReason: "subscription_transfer_requires_support",
    };
  }
  if (license.lastSelfTransferAt) {
    const lastMs = Date.parse(license.lastSelfTransferAt);
    const nextMs = lastMs + PERMANENT_TRANSFER_COOLDOWN_MS;
    if (Number.isFinite(lastMs) && nowMs < nextMs) {
      return {
        canSelfTransfer: false,
        nextTransferAvailableAt: new Date(nextMs).toISOString(),
        transferBlockedReason: "transfer_cooldown_active",
      };
    }
  }
  return {
    canSelfTransfer: true,
    nextTransferAvailableAt: null,
    transferBlockedReason: null,
  };
}

export interface IssueProtectedPackLicenseParams {
  actor: Actor;
  organizationId: OrganizationId;
  documentId: DocumentId;
  courseId?: CourseId | null;
  ownerUserId?: UserId | null;
  claimMode?: ProtectedPackClaimMode;
  formatVersion?: ProtectedPackFormatVersion;
  packId: string;
  plaintext: string;
  /** Required for formatVersion 1 / unclaimed first_claim. Omitted for passwordless v2 assigned packs. */
  password?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface IssueProtectedPackLicenseResult {
  license: ProtectedPackLicenseEntity;
  envelope: ProtectedPackEnvelope;
}

export interface RegisterProtectedPackDeviceParams {
  actor?: Actor | null;
  organizationId: OrganizationId;
  licenseId: string;
  publicKeySign: string;
  publicKeyWrap: string;
  deviceLabel?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface RegisterProtectedPackDeviceResult {
  license: ProtectedPackLicenseEntity;
  device: ProtectedPackDeviceEntity;
  serverShare: Buffer;
}

export interface DeactivateProtectedPackDeviceParams {
  actor: Actor;
  organizationId: OrganizationId;
  licenseId: string;
  reason: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface TransferProtectedPackLicenseParams {
  actor: Actor;
  organizationId: OrganizationId;
  licenseId: string;
  reason: string;
  transferCooldownDays?: number;
  /** @deprecated Legacy count cap — ignored in favor of 90-day cooldown. */
  maxSelfServiceTransfers?: number;
  adminOverride?: boolean;
  now?: Date;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface RevokeProtectedPackLicenseParams {
  actor: Actor;
  organizationId: OrganizationId;
  licenseId: string;
  reason: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface ProtectedPackLicenseServiceDeps {
  licenseStore: ProtectedPackLicenseStore;
  challengeStore?: ProtectedPackChallengeStore;
  orgStore?: OrganizationStore;
  commerceStore?: CommerceStore;
  walletService?: WalletService;
  policy?: AuthorizationPolicy;
  serverEncryptionKey?: string | Buffer;
  grantSigningConfig?: ProtectedPackGrantSigningConfig;
  /**
   * Feature gate for Phase 1 independent recipient claim endpoint (fail-closed by default).
   */
  recipientClaimEnabled?: boolean;
}

export type SourcePackInspectionStatus =
  | "source_owner"
  | "already_claimed"
  | "recipient_revoked"
  | "claimable"
  | "derived_source_not_allowed"
  | "unclaimed_first_claim"
  | "source_revoked"
  | "claim_disabled";

export interface InspectSourcePackResult {
  sourceLicenseId?: string;
  packId?: string;
  documentId?: DocumentId;
  courseId?: CourseId | null;
  packSchemaVersion?: number;
  sourceStatus?: ProtectedPackLicenseStatus;
  sourceClaimMode?: ProtectedPackClaimMode;
  status: SourcePackInspectionStatus;
  isSourceOwner?: boolean;
  canClaim: boolean;
  claimDisabledReason: string | null;
  effectiveLicense?: ProtectedPackLicenseEntity | null;
  activeDevice?: ProtectedPackDeviceEntity | null;
  policy?: {
    allowSubscription: boolean;
    allowPermanentPurchase: boolean;
    permanentPrice: number | null;
    basePriceSnapshot: number | null;
    includedSections: string[] | null;
    pricedAt: string | null;
    currency: string;
    salesStatus: ProtectedPackSalesStatus;
  };
  subscriptionEligible?: boolean;
  subscriptionExpiresAt?: string | null;
  canUpgradeToPermanent?: boolean;
}

export interface PurchasePermanentLicenseResult {
  license: ProtectedPackLicenseEntity;
  alreadyPermanent: boolean;
  chargedAmount: number;
  walletTransactionId: string | null;
  signedGrant: ProtectedPackSignedGrant | null;
}

export interface RefundPermanentLicenseParams {
  actor: Actor;
  organizationId: OrganizationId;
  licenseId: string;
  reason: string;
  now?: Date;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface RefundPermanentLicenseResult {
  license: ProtectedPackLicenseEntity;
  revokedDevice: ProtectedPackDeviceEntity | null;
  refundedAmount: number;
  originalWalletTransactionId: string;
  refundTransactionId: string;
}

export interface RefreshLicenseGrantResult {
  license: ProtectedPackLicenseEntity;
  signedGrant: ProtectedPackSignedGrant | null;
  subscriptionExtended: boolean;
}

export interface ClaimRecipientLicenseResult {
  license: ProtectedPackLicenseEntity;
  created: boolean;
  alreadyOwned: boolean;
}

export interface CreateActivationChallengeParams {
  actor: Actor;
  licenseId: string;
  publicKeySign: string;
  publicKeyWrap: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface ActivateWithChallengeParams {
  actor: Actor;
  licenseId: string;
  publicKeySign: string;
  publicKeyWrap: string;
  challenge: string;
  challengeSignature: string;
  claimProof?: string;
  deviceLabel?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface ActivateWithChallengeResult {
  licenseId: string;
  packId: string;
  deviceId: string;
  deviceLabel: string | null;
  wrappedServerShareB64: string;
  accessType?: ProtectedPackAccessType;
  expiresAt?: string | null;
  signedGrant?: ProtectedPackSignedGrant | null;
}

function validateSpkiPublicKeys(
  publicKeySignB64: string,
  publicKeyWrapB64: string,
): { signKey: KeyObject; wrapKey: KeyObject } {
  const signTrimmed = publicKeySignB64.trim();
  const wrapTrimmed = publicKeyWrapB64.trim();
  if (!signTrimmed || !wrapTrimmed) {
    throw new DomainError(
      "bad_request",
      "کلیدهای عمومی دستگاه برای فعالسازی الزامی هستند.",
    );
  }

  let signKey: KeyObject;
  try {
    signKey = createPublicKey({
      key: Buffer.from(signTrimmed, "base64"),
      format: "der",
      type: "spki",
    });
  } catch {
    throw new DomainError(
      "bad_request",
      "فرمت کلید عمومی امضای دستگاه نامعتبر است.",
    );
  }

  if (
    signKey.asymmetricKeyType !== "ec" ||
    signKey.asymmetricKeyDetails?.namedCurve !== "prime256v1"
  ) {
    throw new DomainError(
      "bad_request",
      "کلید امضای دستگاه باید از نوع ECDSA P-256 باشد.",
    );
  }

  let wrapKey: KeyObject;
  try {
    wrapKey = createPublicKey({
      key: Buffer.from(wrapTrimmed, "base64"),
      format: "der",
      type: "spki",
    });
  } catch {
    throw new DomainError(
      "bad_request",
      "فرمت کلید عمومی رمزنگاری دستگاه نامعتبر است.",
    );
  }

  if (
    wrapKey.asymmetricKeyType !== "rsa" ||
    (wrapKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
  ) {
    throw new DomainError(
      "bad_request",
      "کلید رمزنگاری دستگاه باید از نوع RSA با طول حداقل ۲۰۴۸ بیت باشد.",
    );
  }

  return { signKey, wrapKey };
}

export class ProtectedPackLicenseService {
  private readonly policy: AuthorizationPolicy;

  constructor(private readonly deps: ProtectedPackLicenseServiceDeps) {
    this.policy = deps.policy ?? defaultPolicy;
  }

  private async assertUserNotLockedForLicense(
    userId: string,
    licenseId: string,
  ): Promise<void> {
    if (!this.deps.challengeStore) return;
    const isLocked = await this.deps.challengeStore.isUserLicenseLocked({
      userId,
      licenseId,
    });
    if (isLocked) {
      throw new DomainError(
        "too_many_requests",
        "به دلیل تلاش‌های ناموفق متوالی، فعالسازی این بسته برای حساب شما موقتاً متوقف شده است. لطفاً ۱۵ دقیقه دیگر دوباره تلاش کنید.",
      );
    }
  }

  private async recordUserFailureForLicense(
    userId: string,
    licenseId: string,
  ): Promise<{ count: number; locked: boolean }> {
    if (!this.deps.challengeStore) {
      return { count: 0, locked: false };
    }
    return this.deps.challengeStore.recordUserLicenseFailure({
      userId,
      licenseId,
    });
  }

  private async clearUserFailureForLicense(
    userId: string,
    licenseId: string,
  ): Promise<void> {
    if (!this.deps.challengeStore) return;
    await this.deps.challengeStore.clearUserLicenseFailures({
      userId,
      licenseId,
    });
  }

  private async authorizeOrganization(
    actor: Actor,
    organizationId: OrganizationId,
    action: AuthAction,
  ): Promise<Actor> {
    if (this.deps.orgStore && typeof this.deps.orgStore.findById === "function") {
      const org = await this.deps.orgStore.findById(organizationId);
      if (!org) {
        throw new DomainError("not_found", "سازمان مورد نظر یافت نشد.");
      }
    }

    let memberships = actor.memberships;
    if (
      !memberships &&
      this.deps.orgStore &&
      typeof this.deps.orgStore.listMembershipsByUserId === "function"
    ) {
      memberships = await this.deps.orgStore.listMembershipsByUserId(actor.userId);
    } else if (
      !memberships &&
      this.deps.orgStore &&
      typeof this.deps.orgStore.findMembership === "function"
    ) {
      const m = await this.deps.orgStore.findMembership(organizationId, actor.userId);
      if (m) {
        memberships = [{ organizationId, role: m.role as Role }];
      }
    }

    const fullActor = buildActor({
      userId: actor.userId,
      globalRole:
        actor.globalRole ??
        (actor.role === "platform_admin" ? "platform_admin" : undefined),
      role: actor.role,
      memberships,
    });

    if (!this.policy.can(fullActor, action, { organizationId })) {
      throw new DomainError(
        "forbidden",
        "شما مجوز انجام این عملیات در این سازمان را ندارید.",
      );
    }

    return fullActor;
  }

  private async assertCanActOnLicense(
    actor: Actor,
    organizationId: OrganizationId,
  ): Promise<void> {
    const fullActor = await this.authorizeOrganization(
      actor,
      organizationId,
      "content:review",
    );
    const isAdmin =
      fullActor.globalRole === "platform_admin" ||
      fullActor.role === "platform_admin" ||
      fullActor.memberships?.some(
        (m) =>
          m.organizationId === organizationId &&
          m.role === "organization_admin",
      );
    if (!isAdmin) {
      throw new DomainError(
        "forbidden",
        "شما مجاز به دسترسی یا فعال‌سازی این لایسنس نیستید.",
      );
    }
  }

  /**
   * Shared core that encrypts a Protected Pack payload and persists its license + issued event.
   * Password is never persisted or logged; S_server is stored AES-256-GCM encrypted.
   */
  private async persistEncryptedPackLicense(params: {
    actor: Actor;
    organizationId: OrganizationId;
    documentId: DocumentId;
    courseId?: CourseId | null;
    ownerUserId: UserId | null;
    claimMode: ProtectedPackClaimMode;
    claimedAt?: string | null;
    packId: string;
    plaintext: string;
    password?: string;
    formatVersion?: ProtectedPackFormatVersion;
    ipAddress?: string | null;
    userAgent?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<IssueProtectedPackLicenseResult> {
    // Fail-closed validation of ENCRYPTION_KEY before generating any license
    resolveServerEncryptionKey(this.deps.serverEncryptionKey);

    const licenseId = randomUUID();
    const { envelope, serverShare, claimVerifier } = encryptProtectedPack({
      plaintext: params.plaintext,
      password: params.password,
      packId: params.packId,
      licenseId,
      claimMode: params.claimMode,
      formatVersion: params.formatVersion,
      serverEncryptionKey: this.deps.serverEncryptionKey,
    });

    let license: ProtectedPackLicenseEntity;
    try {
      license = await this.deps.licenseStore.createLicenseWithIssuedEvent({
        id: licenseId,
        organizationId: params.organizationId,
        documentId: params.documentId,
        courseId: params.courseId ?? null,
        ownerUserId: params.ownerUserId,
        claimMode: params.claimMode,
        claimedAt: params.claimedAt ?? null,
        packSchemaVersion: params.formatVersion ?? 1,
        encryptedClaimVerifier: claimVerifier?.encryptedClaimVerifier ?? null,
        verifierIv: claimVerifier?.verifierIv ?? null,
        verifierAuthTag: claimVerifier?.verifierAuthTag ?? null,
        packId: params.packId,
        encryptedServerShare: serverShare.encryptedServerShare,
        shareIv: serverShare.shareIv,
        shareAuthTag: serverShare.shareAuthTag,
        actorUserId: params.actor.userId,
        ipAddress: params.ipAddress ?? null,
        userAgent: params.userAgent ?? null,
        metadata: {
          packId: params.packId,
          documentId: params.documentId,
          claimMode: params.claimMode,
          ...(params.metadata ?? {}),
        },
      });
    } catch (err: unknown) {
      const pgCode =
        err && typeof err === "object" && "code" in err
          ? (err as { code?: unknown }).code
          : undefined;
      if (pgCode === "42P01") {
        throw new DomainError(
          "internal_error",
          "جداول لایسنس بسته محافظت‌شده در پایگاه داده ایجاد نشده‌اند. لطفاً مایگریشن‌ها را اجرا کنید.",
        );
      }
      throw err;
    }

    return { license, envelope };
  }

  /**
   * Issues a new Protected Pack license and encrypts the pack payload (Admin flow).
   * Password is never persisted or logged; S_server is stored AES-256-GCM encrypted.
   */
  async issueLicenseAndEncryptPack(
    params: IssueProtectedPackLicenseParams,
  ): Promise<IssueProtectedPackLicenseResult> {
    const fullActor = await this.authorizeOrganization(
      params.actor,
      params.organizationId,
      "content:review",
    );
    const isAdmin =
      fullActor.globalRole === "platform_admin" ||
      fullActor.role === "platform_admin" ||
      fullActor.memberships?.some(
        (m) =>
          m.organizationId === params.organizationId &&
          m.role === "organization_admin",
      );
    if (!isAdmin) {
      throw new DomainError(
        "forbidden",
        "فقط مدیر سازمان مجاز به صدور بسته محافظت‌شده است.",
      );
    }

    const claimMode: ProtectedPackClaimMode = params.claimMode ?? "assigned";
    const resolvedOwnerUserId: UserId | null =
      claimMode === "first_claim"
        ? null
        : (params.ownerUserId ?? params.actor.userId);
    const resolvedFormatVersion: ProtectedPackFormatVersion =
      claimMode === "first_claim"
        ? PROTECTED_PACK_FORMAT_VERSION
        : (params.formatVersion ?? PROTECTED_PACK_V2_FORMAT_VERSION);

    return this.persistEncryptedPackLicense({
      actor: params.actor,
      organizationId: params.organizationId,
      documentId: params.documentId,
      courseId: params.courseId ?? null,
      ownerUserId: resolvedOwnerUserId,
      claimMode,
      claimedAt: null,
      packId: params.packId,
      plaintext: params.plaintext,
      password: params.password,
      formatVersion: resolvedFormatVersion,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
    });
  }

  /**
   * Issues a personal Protected Pack license owned exclusively by the requesting user.
   * Uses passwordless Format v2 with `claimMode = "assigned"` and `ownerUserId = actor.userId`
   * so authentication + device binding protect the pack with zero user-defined password
   * and Migration 0119's ownership invariant holds cleanly.
   */
  async issuePersonalLicenseAndEncryptPack(params: {
    actor: Actor;
    organizationId: OrganizationId;
    documentId: DocumentId;
    courseId?: CourseId | null;
    packId: string;
    plaintext: string;
    password?: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<IssueProtectedPackLicenseResult> {
    await this.authorizeOrganization(
      params.actor,
      params.organizationId,
      "document:read",
    );

    return this.persistEncryptedPackLicense({
      actor: params.actor,
      organizationId: params.organizationId,
      documentId: params.documentId,
      courseId: params.courseId ?? null,
      ownerUserId: params.actor.userId,
      claimMode: "assigned",
      claimedAt: null,
      packId: params.packId,
      plaintext: params.plaintext,
      formatVersion: PROTECTED_PACK_V2_FORMAT_VERSION,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
    });
  }

  /**
   * Issues an official course module Protected Pack license owned exclusively by the entitled student.
   * Must only be invoked after `PackExportService` has verified published official course status,
   * module membership, and real non-preview Entitlement access.
   *
   * Never accepts `ownerUserId` or `claimMode` from callers: binds `ownerUserId = actor.userId`
   * with `claimMode = "assigned"` and passwordless Format v2 so Migration 0119's ownership invariant
   * holds, no password is needed, and no other student can activate the license.
   */
  async issueOfficialModuleLicenseAndEncryptPack(params: {
    actor: Actor;
    organizationId: OrganizationId;
    documentId: DocumentId;
    courseId: CourseId;
    moduleId: ModuleId;
    packId: string;
    plaintext: string;
    password?: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<IssueProtectedPackLicenseResult> {
    if (!params.actor?.userId) {
      throw new DomainError("unauthorized", "احراز هویت الزامی است.");
    }
    if (this.deps.orgStore && typeof this.deps.orgStore.findById === "function") {
      const org = await this.deps.orgStore.findById(params.organizationId);
      if (!org) {
        throw new DomainError("not_found", "سازمان مورد نظر یافت نشد.");
      }
    }

    return this.persistEncryptedPackLicense({
      actor: params.actor,
      organizationId: params.organizationId,
      documentId: params.documentId,
      courseId: params.courseId,
      ownerUserId: params.actor.userId,
      claimMode: "assigned",
      claimedAt: null,
      packId: params.packId,
      plaintext: params.plaintext,
      formatVersion: PROTECTED_PACK_V2_FORMAT_VERSION,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
      metadata: {
        courseId: params.courseId,
        moduleId: params.moduleId,
        source: "official_module_export",
      },
    });
  }

  /**
   * Issues a single-use, 60-second challenge bound to licenseId and device public keys.
   */
  async createActivationChallenge(
    params: CreateActivationChallengeParams,
  ): Promise<{
    licenseId: string;
    challenge: string;
    expiresAt: string;
    claimMode: ProtectedPackClaimMode;
    licenseGeneration: number;
    protocolVersion: number;
    userId: string;
  }> {
    if (!this.deps.challengeStore) {
      throw new DomainError(
        "internal_error",
        "Challenge store is not configured for Protected Pack.",
      );
    }

    const { publicKeySign, publicKeyWrap } = params;
    validateSpkiPublicKeys(publicKeySign, publicKeyWrap);

    const license = await this.deps.licenseStore.findLicenseById(
      params.licenseId,
    );
    if (!license) {
      throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
    }

    const isUnclaimedFirstClaim =
      license.claimMode === "first_claim" && license.ownerUserId === null;

    if (!isUnclaimedFirstClaim && license.ownerUserId !== params.actor.userId) {
      await this.assertCanActOnLicense(params.actor, license.organizationId);
    }

    await this.assertUserNotLockedForLicense(params.actor.userId, license.id);

    if (license.status !== "active") {
      throw new DomainError(
        "forbidden",
        "این لایسنس به‌صورت دائمی توسط مدیر سازمان لغو شده و قابل فعالسازی نیست.",
      );
    }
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

    const activeDevice =
      await this.deps.licenseStore.findActiveDeviceByLicenseId(license.id);
    if (activeDevice) {
      // Allow same-device recovery challenge ONLY for the already-assigned owner
      // presenting the exact same ECDSA/RSA public keys (e.g. after network timeout post-commit).
      const isSameDeviceRecovery =
        !isUnclaimedFirstClaim &&
        license.ownerUserId === params.actor.userId &&
        activeDevice.publicKeySign === publicKeySign.trim() &&
        activeDevice.publicKeyWrap === publicKeyWrap.trim();

      if (!isSameDeviceRecovery) {
        throw new DomainError(
          "conflict",
          "این بسته قبلاً روی یک دستگاه دیگر فعال شده است.",
        );
      }
    }

    const created = await this.deps.challengeStore.createChallenge({
      licenseId: license.id,
      userId: params.actor.userId,
      licenseGeneration: license.licenseGeneration,
      publicKeySign: publicKeySign.trim(),
      publicKeyWrap: publicKeyWrap.trim(),
    });

    await this.deps.licenseStore.recordEvent({
      licenseId: license.id,
      actorUserId: params.actor.userId,
      eventType: "challenge_created",
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
      metadata: {
        expiresAt: created.expiresAt,
        claimMode: license.claimMode,
      },
    });

    return {
      licenseId: created.licenseId,
      challenge: created.challenge,
      expiresAt: created.expiresAt,
      claimMode: license.claimMode,
      licenseGeneration: license.licenseGeneration,
      protocolVersion: PROTECTED_PACK_PROTOCOL_VERSION,
      userId: params.actor.userId,
    };
  }

  /**
   * Atomically consumes challenge, verifies ECDSA P-256/SHA-256 signature over
   * canonical JSON `{ challenge, licenseId, publicKeyWrap }`, binds the single device,
   * and returns S_server wrapped with the device's RSA-OAEP-256 public key.
   */
  async activateWithChallenge(
    params: ActivateWithChallengeParams,
  ): Promise<ActivateWithChallengeResult> {
    if (!this.deps.challengeStore) {
      throw new DomainError(
        "internal_error",
        "Challenge store is not configured for Protected Pack.",
      );
    }

    const trimmedChallenge = params.challenge.trim();
    const trimmedSign = params.publicKeySign.trim();
    const trimmedWrap = params.publicKeyWrap.trim();
    const trimmedSig = params.challengeSignature.trim();

    if (!trimmedChallenge || !trimmedSig) {
      throw new DomainError(
        "bad_request",
        "چالش و امضای دستگاه برای فعالسازی الزامی هستند.",
      );
    }

    const { signKey, wrapKey } = validateSpkiPublicKeys(
      trimmedSign,
      trimmedWrap,
    );

    const existingLicense = await this.deps.licenseStore.findLicenseById(
      params.licenseId,
    );
    if (!existingLicense) {
      throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
    }

    const isUnclaimedFirstClaim =
      existingLicense.claimMode === "first_claim" &&
      existingLicense.ownerUserId === null;

    if (
      !isUnclaimedFirstClaim &&
      existingLicense.ownerUserId !== params.actor.userId
    ) {
      await this.assertCanActOnLicense(
        params.actor,
        existingLicense.organizationId,
      );
    }

    await this.assertUserNotLockedForLicense(params.actor.userId, existingLicense.id);

    if (
      existingLicense.accessType === "subscription" &&
      existingLicense.expiresAt &&
      Date.parse(existingLicense.expiresAt) <= Date.now()
    ) {
      throw new DomainError(
        "forbidden",
        "اعتبار اشتراک این لایسنس به پایان رسیده است. لطفاً اشتراک خود را تمدید یا نسخه دائمی را خریداری کنید.",
      );
    }

    const consumed = await this.deps.challengeStore.consumeChallengeAtomic({
      licenseId: existingLicense.id,
      challenge: trimmedChallenge,
    });

    if (
      !consumed ||
      consumed.userId !== params.actor.userId ||
      consumed.publicKeySign !== trimmedSign ||
      consumed.publicKeyWrap !== trimmedWrap ||
      consumed.licenseGeneration !== existingLicense.licenseGeneration
    ) {
      const fail = await this.recordUserFailureForLicense(
        params.actor.userId,
        existingLicense.id,
      );
      await this.deps.licenseStore.recordEvent({
        licenseId: existingLicense.id,
        actorUserId: params.actor.userId,
        eventType: "activation_rejected",
        ipAddress: params.ipAddress ?? null,
        userAgent: params.userAgent ?? null,
        metadata: {
          reason:
            consumed && consumed.userId !== params.actor.userId
              ? "challenge_user_mismatch"
              : "invalid_or_expired_challenge",
          failedCount: fail.count,
          locked: fail.locked,
        },
      });
      throw new DomainError(
        "bad_request",
        "چالش فعالسازی نامعتبر، منقضی یا قبلاً استفاده شده است.",
      );
    }

    const canonicalPayload = JSON.stringify({
      challenge: trimmedChallenge,
      licenseId: existingLicense.id,
      publicKeyWrap: trimmedWrap,
    });

    let sigBytes: Buffer;
    try {
      sigBytes = Buffer.from(trimmedSig, "base64");
    } catch {
      throw new DomainError("bad_request", "فرمت امضای چالش نامعتبر است.");
    }

    const isSignatureValid = verify(
      "sha256",
      Buffer.from(canonicalPayload, "utf8"),
      { key: signKey, dsaEncoding: "ieee-p1363" },
      sigBytes,
    );

    if (!isSignatureValid) {
      const fail = await this.recordUserFailureForLicense(
        params.actor.userId,
        existingLicense.id,
      );
      await this.deps.licenseStore.recordEvent({
        licenseId: existingLicense.id,
        actorUserId: params.actor.userId,
        eventType: "activation_rejected",
        ipAddress: params.ipAddress ?? null,
        userAgent: params.userAgent ?? null,
        metadata: {
          reason: "invalid_challenge_signature",
          failedCount: fail.count,
          locked: fail.locked,
        },
      });
      throw new DomainError("forbidden", "امضای چالش دستگاه نامعتبر است.");
    }

    // Protocol B: For unclaimed `first_claim` licenses, verify `claimProof` in constant time
    // BEFORE registering device, claiming owner_user_id, or releasing S_server.
    if (isUnclaimedFirstClaim) {
      if (
        !existingLicense.encryptedClaimVerifier ||
        !existingLicense.verifierIv ||
        !existingLicense.verifierAuthTag
      ) {
        throw new DomainError(
          "internal_error",
          "خطا در اعتبارسنجی رمزنگاری مجوز فعالسازی بسته.",
        );
      }

      const providedProof = params.claimProof ?? "";
      const isProofValid = verifyClaimProofConstantTime({
        record: {
          encryptedClaimVerifier: existingLicense.encryptedClaimVerifier,
          verifierIv: existingLicense.verifierIv,
          verifierAuthTag: existingLicense.verifierAuthTag,
        },
        licenseId: existingLicense.id,
        packId: existingLicense.packId,
        params: {
          challenge: trimmedChallenge,
          licenseGeneration: consumed.licenseGeneration,
          licenseId: existingLicense.id,
          protocolVersion: PROTECTED_PACK_PROTOCOL_VERSION,
          publicKeySign: trimmedSign,
          publicKeyWrap: trimmedWrap,
          userId: params.actor.userId,
        },
        providedProofB64: providedProof,
        serverEncryptionKey: this.deps.serverEncryptionKey,
      });

      if (!isProofValid) {
        const fail = await this.recordUserFailureForLicense(
          params.actor.userId,
          existingLicense.id,
        );
        await this.deps.licenseStore.recordEvent({
          licenseId: existingLicense.id,
          actorUserId: params.actor.userId,
          eventType: "activation_rejected",
          ipAddress: params.ipAddress ?? null,
          userAgent: params.userAgent ?? null,
          metadata: {
            reason: "invalid_claim_proof",
            failedCount: fail.count,
            locked: fail.locked,
          },
        });
        throw new DomainError(
          "forbidden",
          "رمز اختصاصی بسته نادرست است. فعالسازی انجام نشد.",
        );
      }
    }

    const { license, device, serverShare } = await this.registerDevice({
      actor: params.actor,
      organizationId: existingLicense.organizationId,
      licenseId: existingLicense.id,
      publicKeySign: trimmedSign,
      publicKeyWrap: trimmedWrap,
      deviceLabel: params.deviceLabel ?? null,
      expectedLicenseGeneration: consumed.licenseGeneration,
      claimOwnerUserId: isUnclaimedFirstClaim ? params.actor.userId : null,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
    });

    await this.clearUserFailureForLicense(params.actor.userId, existingLicense.id);

    try {
      const wrapped = publicEncrypt(
        {
          key: wrapKey,
          padding: constants.RSA_PKCS1_OAEP_PADDING,
          oaepHash: "sha256",
        },
        serverShare,
      );

      const signedGrant = this.trySignGrantForLicense({
        license,
        devicePublicKeySign: device.publicKeySign,
      });

      return {
        licenseId: license.id,
        packId: license.packId,
        deviceId: device.id,
        deviceLabel: device.deviceLabel,
        wrappedServerShareB64: wrapped.toString("base64"),
        accessType: license.accessType,
        expiresAt: license.expiresAt,
        ...(signedGrant ? { signedGrant } : {}),
      };
    } finally {
      serverShare.fill(0);
    }
  }

  /**
   * Registers the single allowed device for a license atomically.
   * Rejects any second device while an active device exists, and records failed attempts.
   */
  async registerDevice(
    params: RegisterProtectedPackDeviceParams & {
      expectedLicenseGeneration?: number;
      claimOwnerUserId?: UserId | null;
    },
  ): Promise<RegisterProtectedPackDeviceResult> {
    if (!params.publicKeySign.trim() || !params.publicKeyWrap.trim()) {
      throw new DomainError(
        "bad_request",
        "کلیدهای عمومی دستگاه برای فعالسازی الزامی هستند.",
      );
    }

    const existingLicense = await this.deps.licenseStore.findLicenseById(
      params.licenseId,
      params.organizationId,
    );
    if (!existingLicense) {
      throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
    }

    if (params.actor && !params.claimOwnerUserId) {
      const isOwner = existingLicense.ownerUserId === params.actor.userId;
      if (!isOwner) {
        await this.assertCanActOnLicense(params.actor, params.organizationId);
      }
    }

    try {
      const { license, device } =
        await this.deps.licenseStore.registerDeviceAtomic({
          licenseId: params.licenseId,
          organizationId: params.organizationId,
          publicKeySign: params.publicKeySign,
          publicKeyWrap: params.publicKeyWrap,
          deviceLabel: params.deviceLabel ?? null,
          expectedLicenseGeneration: params.expectedLicenseGeneration,
          claimOwnerUserId: params.claimOwnerUserId ?? null,
          actorUserId: params.actor?.userId ?? null,
          ipAddress: params.ipAddress ?? null,
          userAgent: params.userAgent ?? null,
          metadata: {
            deviceLabel: params.deviceLabel ?? null,
            ...(params.claimOwnerUserId ? { claimed: true } : {}),
          },
        });

      const serverShare = decryptServerShare(
        {
          encryptedServerShare: license.encryptedServerShare,
          shareIv: license.shareIv,
          shareAuthTag: license.shareAuthTag,
        },
        license.id,
        license.packId,
        this.deps.serverEncryptionKey,
      );

      return { license, device, serverShare };
    } catch (err: unknown) {
      if (
        err instanceof DomainError &&
        (err.code === "conflict" || err.code === "forbidden")
      ) {
        if (params.claimOwnerUserId) {
          // For unclaimed first_claim attempts, never increment or trigger the
          // global license lockout counter — a racing or malicious user must not
          // be able to DoS-lock the real owner out of claiming the pack.
          await this.deps.licenseStore.recordEvent({
            licenseId: params.licenseId,
            actorUserId: params.actor?.userId ?? null,
            eventType: "activation_rejected",
            ipAddress: params.ipAddress ?? null,
            userAgent: params.userAgent ?? null,
            metadata: { reason: err.code, claimMode: "first_claim" },
          });
        } else {
          await this.deps.licenseStore.recordFailedActivationAttempt({
            licenseId: params.licenseId,
            actorUserId: params.actor?.userId ?? null,
            reason: err.code,
            ipAddress: params.ipAddress ?? null,
            userAgent: params.userAgent ?? null,
          });
        }
      }
      throw err;
    }
  }

  async getLicenseStatus(
    actor: Actor,
    organizationId: OrganizationId,
    licenseId: string,
  ): Promise<{
    license: ProtectedPackLicenseEntity;
    activeDevice: ProtectedPackDeviceEntity | null;
  }> {
    const license = await this.deps.licenseStore.findLicenseById(
      licenseId,
      organizationId,
    );
    if (!license) {
      throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
    }

    if (license.ownerUserId !== actor.userId) {
      await this.authorizeOrganization(actor, organizationId, "content:review");
    }

    const activeDevice =
      await this.deps.licenseStore.findActiveDeviceByLicenseId(licenseId);
    return {
      license,
      activeDevice: activeDevice ?? null,
    };
  }

  async deactivateDevice(
    params: DeactivateProtectedPackDeviceParams,
  ): Promise<{
    license: ProtectedPackLicenseEntity;
    deactivatedDevice: ProtectedPackDeviceEntity | null;
  }> {
    const fullActor = await this.authorizeOrganization(
      params.actor,
      params.organizationId,
      "content:review",
    );
    const isAdmin =
      fullActor.globalRole === "platform_admin" ||
      fullActor.role === "platform_admin" ||
      fullActor.memberships?.some(
        (m) =>
          m.organizationId === params.organizationId &&
          m.role === "organization_admin",
      );
    if (!isAdmin) {
      throw new DomainError(
        "forbidden",
        "فقط مدیر سازمان مجاز به غیرفعال‌سازی دستگاه است.",
      );
    }

    const result = await this.deps.licenseStore.deactivateDeviceAtomic({
      licenseId: params.licenseId,
      organizationId: params.organizationId,
      actorUserId: params.actor.userId,
      reason: params.reason,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
    });

    try {
      await this.deps.challengeStore?.invalidateByLicenseId(params.licenseId);
    } catch {
      // Best-effort post-commit invalidation: DB license is already revoked with incremented licenseGeneration,
      // so any pending challenge or reconnect is rejected regardless.
    }
    return result;
  }

  async transferLicense(
    params: TransferProtectedPackLicenseParams,
  ): Promise<{
    license: ProtectedPackLicenseEntity;
    revokedDevice: ProtectedPackDeviceEntity | null;
  }> {
    const existing = await this.deps.licenseStore.findLicenseById(
      params.licenseId,
      params.organizationId,
    );
    if (!existing) {
      throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
    }

    const isOwner = existing.ownerUserId === params.actor.userId;
    if (!isOwner || params.adminOverride) {
      const fullActor = await this.authorizeOrganization(
        params.actor,
        params.organizationId,
        "content:review",
      );
      if (params.adminOverride) {
        const isAdmin =
          fullActor.globalRole === "platform_admin" ||
          fullActor.role === "platform_admin" ||
          fullActor.memberships?.some(
            (m) =>
              m.organizationId === params.organizationId &&
              m.role === "organization_admin",
          );
        if (!isAdmin) {
          throw new DomainError(
            "forbidden",
            "فقط مدیر سازمان مجاز به استفاده از adminOverride است.",
          );
        }
      }
    }

    const cooldownDays =
      params.transferCooldownDays ?? PERMANENT_TRANSFER_COOLDOWN_DAYS;

    const result = await this.deps.licenseStore.transferLicenseAtomic({
      licenseId: params.licenseId,
      organizationId: params.organizationId,
      actorUserId: params.actor.userId,
      reason: params.reason,
      transferCooldownDays: cooldownDays,
      adminOverride: params.adminOverride === true,
      now: params.now,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
    });

    try {
      await this.deps.challengeStore?.invalidateByLicenseId(params.licenseId);
    } catch {
      // Best-effort post-commit invalidation: DB license is already revoked with incremented licenseGeneration,
      // so any pending challenge or reconnect is rejected regardless.
    }
    return result;
  }

  async revokeLicense(
    params: RevokeProtectedPackLicenseParams,
  ): Promise<ProtectedPackLicenseEntity> {
    const fullActor = await this.authorizeOrganization(
      params.actor,
      params.organizationId,
      "content:review",
    );
    const isAdmin =
      fullActor.globalRole === "platform_admin" ||
      fullActor.role === "platform_admin" ||
      fullActor.memberships?.some(
        (m) =>
          m.organizationId === params.organizationId &&
          m.role === "organization_admin",
      );
    if (!isAdmin) {
      throw new DomainError(
        "forbidden",
        "فقط مدیر سازمان مجاز به لغو لایسنس است.",
      );
    }

    const revoked = await this.deps.licenseStore.revokeLicenseAtomic({
      licenseId: params.licenseId,
      organizationId: params.organizationId,
      actorUserId: params.actor.userId,
      reason: params.reason,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
    });

    try {
      await this.deps.challengeStore?.invalidateByLicenseId(params.licenseId);
    } catch {
      // Best-effort post-commit invalidation: DB license is already revoked with incremented licenseGeneration,
      // so any pending challenge or reconnect is rejected regardless.
    }
    return revoked;
  }

  /**
   * Atomically refunds a paid permanent Protected Pack license and revokes both the
   * license and its bound active device. Support/Admin ONLY — regular users are forbidden.
   *
   * Preferred path (PostgreSQL): executes `walletService.refund` + `refundAndRevokeLicenseAtomic`
   * inside a SINGLE shared transaction (`runInTransaction`), so any failure rolls back both.
   */
  async refundPermanentLicense(
    params: RefundPermanentLicenseParams,
  ): Promise<RefundPermanentLicenseResult> {
    const fullActor = await this.authorizeOrganization(
      params.actor,
      params.organizationId,
      "content:review",
    );
    const isAdmin =
      fullActor.globalRole === "platform_admin" ||
      fullActor.role === "platform_admin" ||
      fullActor.memberships?.some(
        (m) =>
          m.organizationId === params.organizationId &&
          m.role === "organization_admin",
      );
    if (!isAdmin) {
      throw new DomainError(
        "forbidden",
        "فقط پشتیبانی یا مدیر مجاز به اجرای بازپرداخت مجوز دائمی است.",
      );
    }

    if (!this.deps.walletService) {
      throw new DomainError(
        "internal_error",
        "سرویس کیف پول برای بازپرداخت پیکربندی نشده است.",
      );
    }
    if (typeof this.deps.licenseStore.refundAndRevokeLicenseAtomic !== "function") {
      throw new DomainError(
        "internal_error",
        "عملیات بازپرداخت اتمیک مجوز پشتیبانی نمی‌شود.",
      );
    }

    const reason = params.reason.trim();
    if (!reason) {
      throw new DomainError("bad_request", "ثبت دلیل بازپرداخت الزامی است.");
    }

    const existing = await this.deps.licenseStore.findLicenseById(
      params.licenseId,
      params.organizationId,
    );
    if (!existing) {
      throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
    }
    if (existing.accessType !== "permanent") {
      throw new DomainError(
        "forbidden",
        "بازپرداخت برای مجوزهای اشتراکی مجاز نیست.",
      );
    }
    if (existing.refundedAt || existing.refundTransactionId) {
      throw new DomainError("conflict", "این مجوز قبلاً بازپرداخت شده است.");
    }
    if (existing.status === "revoked") {
      throw new DomainError(
        "conflict",
        "امکان بازپرداخت مجوز لغوشده وجود ندارد.",
      );
    }
    if (
      !existing.ownerUserId ||
      !existing.walletTransactionId ||
      existing.paidAmount === null ||
      existing.paidAmount <= 0
    ) {
      throw new DomainError(
        "forbidden",
        "این مجوز دارای تراکنش پرداخت معتبر برای بازپرداخت نیست.",
      );
    }

    const originalTxId = existing.walletTransactionId;
    const refundAmount = existing.paidAmount;
    const ownerUserId = existing.ownerUserId;

    // Verify original wallet debit transaction matches owner, pack reference, amount, type, and source.
    const originalTx = await this.deps.walletService.findTransactionById(
      originalTxId as import("@avana/domain").WalletTransactionId,
    );
    if (
      !originalTx ||
      originalTx.userId !== ownerUserId ||
      originalTx.type !== "debit" ||
      originalTx.source !== "protected_pack_purchase" ||
      originalTx.referenceType !== "protected_pack" ||
      (originalTx.referenceId !== existing.id &&
        originalTx.referenceId !== existing.sourceLicenseId) ||
      originalTx.amount !== refundAmount
    ) {
      throw new DomainError(
        "conflict",
        "تراکنش پرداخت اولیه با اطلاعات این مجوز مطابقت ندارد یا یافت نشد.",
      );
    }

    const refundKey = `protected-pack-admin-refund:${existing.id}:${originalTxId}`;
    const now = params.now ?? new Date();

    const executeShared = async (
      tx?: import("@avana/database/client").TransactionClient,
    ) => {
      const walletRefund = await this.deps.walletService!.refund(
        {
          userId: ownerUserId,
          amount: refundAmount,
          source: "protected_pack_refund",
          referenceType: "protected_pack",
          referenceId: existing.id,
          idempotencyKey: refundKey,
          metadata: {
            reason,
            licenseId: existing.id,
            packId: existing.packId,
            originalWalletTransactionId: originalTxId,
            approvedByUserId: params.actor.userId,
          },
        },
        tx ? { tx } : undefined,
      );

      if (walletRefund.isDuplicate) {
        throw new DomainError("conflict", "این مجوز قبلاً بازپرداخت شده است.");
      }

      const revoked = await this.deps.licenseStore.refundAndRevokeLicenseAtomic!({
        licenseId: existing.id,
        organizationId: params.organizationId,
        actorUserId: params.actor.userId,
        reason,
        originalWalletTransactionId: originalTxId,
        refundTransactionId: walletRefund.transaction.id,
        refundedAmount: refundAmount,
        now,
        ipAddress: params.ipAddress ?? null,
        userAgent: params.userAgent ?? null,
        tx,
      });

      return { walletRefund, revoked };
    };

    const { walletRefund, revoked } =
      typeof this.deps.licenseStore.runInTransaction === "function"
        ? await this.deps.licenseStore.runInTransaction(async (tx) =>
            executeShared(tx),
          )
        : await executeShared(undefined);

    try {
      await this.deps.challengeStore?.invalidateByLicenseId(params.licenseId);
    } catch {
      // Best-effort post-commit invalidation: DB license is already revoked with incremented licenseGeneration,
      // so any pending challenge or reconnect is rejected regardless.
    }

    if (
      typeof this.deps.walletService.recordCommittedRefundAudit === "function"
    ) {
      await this.deps.walletService.recordCommittedRefundAudit({
        userId: ownerUserId,
        actorId: params.actor.userId,
        walletId: walletRefund.wallet.id,
        transaction: walletRefund.transaction,
        amount: refundAmount,
        source: "protected_pack_refund",
        referenceType: "protected_pack",
        referenceId: existing.id,
      });
    }

    return {
      license: revoked.license,
      revokedDevice: revoked.revokedDevice,
      refundedAmount: refundAmount,
      originalWalletTransactionId: originalTxId,
      refundTransactionId: walletRefund.transaction.id,
    };
  }

  async listActivationEvents(
    actor: Actor,
    organizationId: OrganizationId,
    licenseId: string,
  ): Promise<ProtectedPackActivationEventEntity[]> {
    const license = await this.deps.licenseStore.findLicenseById(
      licenseId,
      organizationId,
    );
    if (!license) {
      throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
    }

    if (license.ownerUserId !== actor.userId) {
      await this.authorizeOrganization(actor, organizationId, "content:review");
    }

    return this.deps.licenseStore.listEventsByLicenseId(licenseId);
  }

  async listMyLicenses(actor: Actor): Promise<
    Array<{
      license: ProtectedPackLicenseEntity;
      activeDevice: ProtectedPackDeviceEntity | null;
      transfersUsed: number;
      transfersRemaining: number;
      canSelfTransfer: boolean;
      nextTransferAvailableAt: string | null;
      transferBlockedReason: TransferBlockedReason | null;
      transferCooldownDays: number;
    }>
  > {
    const licenses = await this.deps.licenseStore.listLicensesByOwner(
      actor.userId,
    );
    const nowMs = Date.now();
    const results = [];
    for (const license of licenses) {
      const activeDevice =
        await this.deps.licenseStore.findActiveDeviceByLicenseId(license.id);
      const eligibility = computeTransferEligibility(license, nowMs);
      results.push({
        license,
        activeDevice: activeDevice ?? null,
        transfersUsed: license.transferCount,
        transfersRemaining: eligibility.canSelfTransfer ? 1 : 0,
        canSelfTransfer: eligibility.canSelfTransfer,
        nextTransferAvailableAt: eligibility.nextTransferAvailableAt,
        transferBlockedReason: eligibility.transferBlockedReason,
        transferCooldownDays: PERMANENT_TRANSFER_COOLDOWN_DAYS,
      });
    }
    return results;
  }

  async listOrganizationLicenses(
    actor: Actor,
    organizationId: OrganizationId,
    filter?: {
      documentId?: DocumentId;
      status?: ProtectedPackLicenseStatus;
      claimMode?: ProtectedPackClaimMode;
    },
  ): Promise<
    Array<{
      license: ProtectedPackLicenseEntity;
      activeDevice: ProtectedPackDeviceEntity | null;
    }>
  > {
    const fullActor = await this.authorizeOrganization(
      actor,
      organizationId,
      "content:review",
    );
    const isAdmin =
      fullActor.globalRole === "platform_admin" ||
      fullActor.role === "platform_admin" ||
      fullActor.memberships?.some(
        (m) =>
          m.organizationId === organizationId &&
          m.role === "organization_admin",
      );
    if (!isAdmin) {
      throw new DomainError(
        "forbidden",
        "فقط مدیر سازمان مجاز به مشاهده لیست لایسنس‌ها است.",
      );
    }

    const licenses = await this.deps.licenseStore.listLicensesByOrganization(
      organizationId,
      filter,
    );
    const results = [];
    for (const license of licenses) {
      const activeDevice =
        await this.deps.licenseStore.findActiveDeviceByLicenseId(license.id);
      results.push({
        license,
        activeDevice: activeDevice ?? null,
      });
    }
    return results;
  }

  async transferOwnLicense(params: {
    actor: Actor;
    licenseId: string;
    reason: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<{
    license: ProtectedPackLicenseEntity;
    revokedDevice: ProtectedPackDeviceEntity | null;
  }> {
    const existing = await this.deps.licenseStore.findLicenseById(
      params.licenseId,
    );
    if (!existing) {
      throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
    }
    if (existing.ownerUserId !== params.actor.userId) {
      throw new DomainError(
        "forbidden",
        "این بسته متعلق به حساب کاربری دیگری است.",
      );
    }
    return this.transferLicense({
      actor: params.actor,
      organizationId: existing.organizationId,
      licenseId: existing.id,
      reason: params.reason,
      adminOverride: false,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
    });
  }

  private isRecipientClaimEnabled(): boolean {
    if (this.deps.recipientClaimEnabled !== undefined) {
      return this.deps.recipientClaimEnabled;
    }
    return process.env.PROTECTED_PACK_RECIPIENT_CLAIM_ENABLED === "true";
  }

  private hasGrantSigningKey(): boolean {
    return Boolean(
      this.deps.grantSigningConfig?.privateKeyPem?.trim() ||
        process.env.PROTECTED_PACK_GRANT_SIGNING_PRIVATE_KEY?.trim(),
    );
  }

  private trySignGrantForLicense(params: {
    license: ProtectedPackLicenseEntity;
    devicePublicKeySign: string;
    now?: Date;
  }): ProtectedPackSignedGrant | null {
    if (!this.hasGrantSigningKey() || !params.license.ownerUserId) {
      return null;
    }
    return signLicenseGrant({
      licenseId: params.license.id,
      packId: params.license.packId,
      userId: params.license.ownerUserId,
      devicePublicKeySign: params.devicePublicKeySign,
      accessType: params.license.accessType,
      expiresAt: params.license.expiresAt,
      licenseGeneration: params.license.licenseGeneration,
      now: params.now,
      signingConfig: this.deps.grantSigningConfig,
    });
  }

  /**
   * Resolves the single authoritative active subscription for a user.
   * Strictly requires `status === "active"` and `expiresAt > now` (UTC).
   * Explicitly REJECTS `active_pending_payment_review`, `cancelled`, and `expired`.
   */
  private async resolveStrictActiveSubscription(
    userId: UserId,
    now: Date = new Date(),
  ): Promise<{ id: string; expiresAt: string } | null> {
    if (!this.deps.commerceStore) {
      return null;
    }
    const subs = await this.deps.commerceStore.listSubscriptionsByUser(userId);
    const nowMs = now.getTime();
    const eligible = subs
      .filter((s) => s.status === "active" && Date.parse(s.expiresAt) > nowMs)
      .sort((a, b) => Date.parse(b.expiresAt) - Date.parse(a.expiresAt));
    const best = eligible[0];
    if (!best) return null;
    return {
      id: best.id,
      expiresAt: new Date(best.expiresAt).toISOString(),
    };
  }

  private async findPackPolicy(
    packId: string,
  ): Promise<ProtectedPackPolicyEntity | undefined> {
    if (typeof this.deps.licenseStore.findPolicyByPackId !== "function") {
      return undefined;
    }
    return this.deps.licenseStore.findPolicyByPackId(packId);
  }

  async getPackPolicy(
    actor: Actor,
    organizationId: OrganizationId,
    packId: string,
  ): Promise<ProtectedPackPolicyEntity> {
    const fullActor = await this.authorizeOrganization(
      actor,
      organizationId,
      "content:review",
    );
    const isAdmin =
      fullActor.globalRole === "platform_admin" ||
      fullActor.role === "platform_admin" ||
      fullActor.memberships?.some(
        (m) =>
          m.organizationId === organizationId &&
          m.role === "organization_admin",
      );
    if (!isAdmin) {
      throw new DomainError(
        "forbidden",
        "فقط مدیر سازمان مجاز به مشاهده سیاست فروش بسته است.",
      );
    }

    const existing = await this.findPackPolicy(packId);
    if (existing) {
      return existing;
    }
    const now = new Date().toISOString();
    return {
      id: "",
      packId,
      allowSubscription: true,
      allowPermanentPurchase: false,
      permanentPrice: null,
      basePriceSnapshot: null,
      includedSections: null,
      pricingSnapshotJson: null,
      pricedAt: null,
      currency: "toman",
      salesStatus: "active",
      createdBy: null,
      updatedBy: null,
      createdAt: now,
      updatedAt: now,
    };
  }

  /**
   * Computes and permanently freezes a Pack's 1x base price snapshot using
   * the canonical `@avana/domain` `calculateReferenceBasedUserPrice` engine.
   * Only `includedSections` actually packed into the final Pack are priced.
   * Calling this again for an already-snapshotted `packId` returns the frozen snapshot unchanged.
   */
  async snapshotPackPrice(params: {
    actorUserId: UserId;
    packId: string;
    includedSections: GeneratedContentType[];
    targetUsableTokens: number;
    baseline?: Partial<ReferencePricingBaseline>;
    priceMultiplier?: number;
    now?: Date;
  }): Promise<ProtectedPackPolicyEntity> {
    if (!params.packId.trim()) {
      throw new DomainError("bad_request", "شناسه بسته الزامی است.");
    }
    if (typeof this.deps.licenseStore.ensurePriceSnapshotForPack !== "function") {
      throw new DomainError(
        "internal_error",
        "ذخیره‌ساز Snapshot قیمت بسته پیکربندی نشده است.",
      );
    }

    const effectiveBaseline: ReferencePricingBaseline = {
      ...DEFAULT_REFERENCE_PRICING,
      ...params.baseline,
    };
    const uniqueSections = Array.from(new Set(params.includedSections));
    const calc = calculateReferenceBasedUserPrice({
      targetUsableTokens: params.targetUsableTokens,
      types: uniqueSections,
      baseline: effectiveBaseline,
      priceMultiplier: params.priceMultiplier,
    });

    const snapshotPayload: Record<string, unknown> = {
      version: 1,
      formula: "exact_1x_base_price_snapshot",
      targetUsableTokens: calc.targetUsableTokens,
      referenceUsableTokens: calc.referenceUsableTokens,
      volumeRatio: calc.volumeRatio,
      priceMultiplier: calc.priceMultiplier,
      baseline: effectiveBaseline,
      includedSections: uniqueSections,
      stagePrices: calc.stagePrices,
      totalPriceToman: calc.totalPriceToman,
      currency: calc.currency,
    };

    return this.deps.licenseStore.ensurePriceSnapshotForPack({
      packId: params.packId.trim(),
      basePriceSnapshot: calc.totalPriceToman,
      includedSections: uniqueSections,
      pricingSnapshotJson: snapshotPayload,
      currency: calc.currency,
      actorUserId: params.actorUserId,
      now: params.now,
    });
  }

  async upsertPackPolicy(params: {
    actor: Actor;
    organizationId: OrganizationId;
    packId: string;
    allowSubscription: boolean;
    allowPermanentPurchase: boolean;
    permanentPrice: number | null;
    currency?: string;
    salesStatus: ProtectedPackSalesStatus;
  }): Promise<ProtectedPackPolicyEntity> {
    const fullActor = await this.authorizeOrganization(
      params.actor,
      params.organizationId,
      "content:review",
    );
    const isAdmin =
      fullActor.globalRole === "platform_admin" ||
      fullActor.role === "platform_admin" ||
      fullActor.memberships?.some(
        (m) =>
          m.organizationId === params.organizationId &&
          m.role === "organization_admin",
      );
    if (!isAdmin) {
      throw new DomainError(
        "forbidden",
        "فقط مدیر سازمان مجاز به تغییر سیاست فروش بسته است.",
      );
    }
    if (!params.packId.trim()) {
      throw new DomainError("bad_request", "شناسه بسته الزامی است.");
    }
    if (
      params.permanentPrice !== null &&
      (!Number.isInteger(params.permanentPrice) || params.permanentPrice <= 0)
    ) {
      throw new DomainError(
        "bad_request",
        "قیمت خرید دائمی باید عدد صحیح مثبت (به تومان) باشد.",
      );
    }
    if (params.allowPermanentPurchase && params.permanentPrice === null) {
      throw new DomainError(
        "bad_request",
        "برای فعالسازی خرید دائمی، تعیین قیمت معتبر الزامی است.",
      );
    }
    if (typeof this.deps.licenseStore.upsertPolicy !== "function") {
      throw new DomainError(
        "internal_error",
        "ذخیره‌ساز سیاست فروش بسته پیکربندی نشده است.",
      );
    }

    return this.deps.licenseStore.upsertPolicy({
      packId: params.packId.trim(),
      allowSubscription: params.allowSubscription,
      allowPermanentPurchase: params.allowPermanentPurchase,
      permanentPrice: params.permanentPrice,
      currency: params.currency ?? "toman",
      salesStatus: params.salesStatus,
      actorUserId: params.actor.userId,
    });
  }

  /**
   * Inspects a shared Protected Pack's source license for the authenticated viewer
   * without leaking any encrypted key shares or claim verifier material.
   * Determines whether the caller owns the source license, already holds an
   * independent recipient license, or can claim a new independent license.
   */
  async inspectSourcePack(params: {
    actor: Actor;
    sourceLicenseId: string;
  }): Promise<InspectSourcePackResult> {
    if (!params.actor?.userId) {
      throw new DomainError("unauthorized", "احراز هویت الزامی است.");
    }

    const source = await this.deps.licenseStore.findLicenseById(
      params.sourceLicenseId,
    );
    if (!source) {
      throw new DomainError("not_found", "بسته محافظت‌شده یا لایسنس مبدأ یافت نشد.");
    }

    const isSourceOwner = source.ownerUserId === params.actor.userId;
    const isUnclaimedFirstClaim =
      source.claimMode === "first_claim" && source.ownerUserId === null;

    if (isSourceOwner) {
      const activeDevice =
        await this.deps.licenseStore.findActiveDeviceByLicenseId(source.id);
      return {
        sourceLicenseId: source.id,
        packId: source.packId,
        documentId: source.documentId,
        courseId: source.courseId,
        packSchemaVersion: source.packSchemaVersion,
        sourceStatus: source.status,
        sourceClaimMode: source.claimMode,
        status: "source_owner",
        isSourceOwner: true,
        canClaim: false,
        claimDisabledReason: null,
        effectiveLicense: source,
        activeDevice: activeDevice ?? null,
      };
    }

    const existingRecipient =
      await this.deps.licenseStore.findRecipientLicenseByOwnerAndSource(
        params.actor.userId,
        source.id,
      );
    if (existingRecipient) {
      if (existingRecipient.status === "revoked") {
        return {
          status: "recipient_revoked",
          canClaim: false,
          claimDisabledReason:
            "لایسنس مستقل شما برای این بسته قبلاً لغو شده است و امکان دریافت مجدد خودکار آن وجود ندارد.",
        };
      }
      const activeDevice =
        await this.deps.licenseStore.findActiveDeviceByLicenseId(
          existingRecipient.id,
        );
      return {
        sourceLicenseId: source.id,
        packId: source.packId,
        documentId: source.documentId,
        courseId: source.courseId,
        packSchemaVersion: source.packSchemaVersion,
        sourceStatus: source.status,
        sourceClaimMode: source.claimMode,
        status: "already_claimed",
        isSourceOwner: false,
        canClaim: false,
        claimDisabledReason: null,
        effectiveLicense: existingRecipient,
        activeDevice: activeDevice ?? null,
        ...(await this.buildPolicyInspectFields(
          params.actor.userId,
          source.packId,
          existingRecipient,
        )),
      };
    }

    if (!this.isRecipientClaimEnabled()) {
      return {
        status: "claim_disabled",
        canClaim: false,
        claimDisabledReason:
          "صدور لایسنس مستقل دریافت‌کننده در حال حاضر غیرفعال است.",
      };
    }

    // Derived recipient licenses (L_B) are never permitted to act as a source for L_C.
    if (source.sourceLicenseId !== null) {
      return {
        status: "derived_source_not_allowed",
        canClaim: false,
        claimDisabledReason:
          "صدور لایسنس مستقل فقط از روی فایل مبدأ اصلی مجاز است.",
      };
    }

    if (isUnclaimedFirstClaim) {
      return {
        status: "unclaimed_first_claim",
        canClaim: false,
        claimDisabledReason:
          "این بسته هنوز توسط دریافت‌کننده اول فعال نشده است. لطفاً ابتدا از مسیر فعالسازی اولیه استفاده کنید.",
      };
    }

    if (source.status !== "active") {
      return {
        status: "source_revoked",
        canClaim: false,
        claimDisabledReason:
          "این لایسنس مبدأ غیرفعال یا لغو شده و امکان صدور لایسنس مستقل از روی آن وجود ندارد.",
      };
    }

    return {
      sourceLicenseId: source.id,
      packId: source.packId,
      documentId: source.documentId,
      courseId: source.courseId,
      packSchemaVersion: source.packSchemaVersion,
      sourceStatus: source.status,
      sourceClaimMode: source.claimMode,
      status: "claimable",
      isSourceOwner: false,
      canClaim: true,
      claimDisabledReason: null,
      effectiveLicense: null,
      activeDevice: null,
      ...(await this.buildPolicyInspectFields(
        params.actor.userId,
        source.packId,
        null,
      )),
    };
  }

  private async buildPolicyInspectFields(
    userId: UserId,
    packId: string,
    existingRecipient: ProtectedPackLicenseEntity | null,
  ) {
    const policy = await this.findPackPolicy(packId);
    const activeSub = await this.resolveStrictActiveSubscription(userId);
    const salesActive = policy?.salesStatus === "active";
    const effectivePrice =
      policy?.basePriceSnapshot !== null &&
      policy?.basePriceSnapshot !== undefined
        ? policy.basePriceSnapshot
        : (policy?.permanentPrice ?? null);
    const allowPermanent = Boolean(
      salesActive &&
        policy?.allowPermanentPurchase &&
        effectivePrice !== null &&
        effectivePrice >= 0,
    );
    return {
      policy: {
        allowSubscription: Boolean(salesActive && policy?.allowSubscription),
        allowPermanentPurchase: allowPermanent,
        permanentPrice: effectivePrice,
        basePriceSnapshot: policy?.basePriceSnapshot ?? null,
        includedSections: policy?.includedSections ?? null,
        pricedAt: policy?.pricedAt ?? null,
        currency: policy?.currency ?? "toman",
        salesStatus: policy?.salesStatus ?? ("active" as const),
      },
      subscriptionEligible: Boolean(activeSub),
      subscriptionExpiresAt: activeSub?.expiresAt ?? null,
      canUpgradeToPermanent: Boolean(
        allowPermanent &&
          existingRecipient &&
          existingRecipient.status === "active" &&
          existingRecipient.accessType === "subscription",
      ),
    };
  }

  /**
   * Issues an independent recipient license (`L_B`) for the authenticated caller
   * derived from an active owned source license (`L_A`).
   *
   * Cryptographic isolation:
   * - Decrypts `S_server` from `L_A` using `(L_A.id, packId)` AAD.
   * - Immediately re-encrypts `S_server` under a fresh IV/tag and `(L_B.id, packId)` AAD.
   * - Zeroes plaintext `S_server` in `finally`.
   * - Never modifies `L_A` or creates any runtime dependency on `L_A`.
   *
   * Idempotent & race-safe:
   * - Returns existing license for source owner or already-claimed recipient.
   * - Backed by DB transaction + partial unique index `idx_protected_pack_licenses_one_recipient_per_source`.
   */
  async claimRecipientLicense(params: {
    actor: Actor;
    sourceLicenseId: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<ClaimRecipientLicenseResult> {
    if (!params.actor?.userId) {
      throw new DomainError("unauthorized", "احراز هویت الزامی است.");
    }

    if (!this.isRecipientClaimEnabled()) {
      throw new DomainError(
        "forbidden",
        "صدور لایسنس مستقل دریافت‌کننده در حال حاضر غیرفعال است.",
      );
    }

    const source = await this.deps.licenseStore.findLicenseById(
      params.sourceLicenseId,
    );
    if (!source) {
      throw new DomainError("not_found", "لایسنس مبدأ بسته یافت نشد.");
    }

    // Source owner re-claiming their own file simply gets their existing license back.
    if (source.ownerUserId === params.actor.userId) {
      return {
        license: source,
        created: false,
        alreadyOwned: true,
      };
    }

    // Derived recipient licenses (L_B) cannot be used to issue further recipient licenses (L_C).
    if (source.sourceLicenseId !== null) {
      throw new DomainError(
        "forbidden",
        "صدور لایسنس مستقل فقط از روی فایل مبدأ اصلی مجاز است.",
      );
    }

    // Unclaimed first_claim packs must be claimed via Protocol B password proof first.
    if (source.claimMode === "first_claim" && source.ownerUserId === null) {
      throw new DomainError(
        "forbidden",
        "این بسته هنوز توسط دریافت‌کننده اول فعال نشده و امکان دریافت لایسنس مستقل از روی آن وجود ندارد.",
      );
    }

    // Idempotent fast-path: return existing active/suspended recipient license even if
    // source license was subsequently revoked (strict runtime independence).
    // If the recipient's OWN license was revoked, block automatic re-claim permanently.
    const existingRecipient =
      await this.deps.licenseStore.findRecipientLicenseByOwnerAndSource(
        params.actor.userId,
        source.id,
      );
    if (existingRecipient) {
      if (existingRecipient.status === "revoked") {
        throw new DomainError(
          "forbidden",
          "لایسنس مستقل شما برای این بسته قبلاً لغو شده است و امکان دریافت مجدد خودکار آن وجود ندارد.",
        );
      }
      return {
        license: existingRecipient,
        created: false,
        alreadyOwned: true,
      };
    }

    if (source.status !== "active") {
      throw new DomainError(
        "forbidden",
        "این لایسنس مبدأ غیرفعال یا لغو شده و امکان صدور لایسنس مستقل از روی آن وجود ندارد.",
      );
    }

    // Phase 2 subscription policy enforcement:
    // When `commerceStore` is wired (real server) or a pack policy exists, strictly enforce
    // policy.salesStatus === "active" + allowSubscription + active (non-pending-review) subscription.
    const packPolicy = await this.findPackPolicy(source.packId);
    let accessType: ProtectedPackAccessType = "permanent";
    let expiresAt: string | null = null;
    let eventType: "recipient_issued" | "subscription_issued" =
      "recipient_issued";

    if (this.deps.commerceStore || packPolicy) {
      if (!packPolicy || packPolicy.salesStatus !== "active") {
        throw new DomainError(
          "forbidden",
          "فعالسازی دریافت‌کننده برای این بسته در حال حاضر غیرفعال است.",
        );
      }
      if (!packPolicy.allowSubscription) {
        throw new DomainError(
          "forbidden",
          "فعالسازی اشتراکی برای این بسته مجاز نیست.",
        );
      }
      const activeSub = await this.resolveStrictActiveSubscription(
        params.actor.userId,
      );
      if (!activeSub) {
        throw new DomainError(
          "forbidden",
          "برای فعالسازی اشتراکی این بسته، داشتن اشتراک فعال و تأییدشده آوانا الزامی است.",
        );
      }
      accessType = "subscription";
      expiresAt = activeSub.expiresAt;
      eventType = "subscription_issued";
    }

    // Fail-closed validation of ENCRYPTION_KEY before deriving any recipient license.
    resolveServerEncryptionKey(this.deps.serverEncryptionKey);

    const serverShare = decryptServerShare(
      {
        encryptedServerShare: source.encryptedServerShare,
        shareIv: source.shareIv,
        shareAuthTag: source.shareAuthTag,
      },
      source.id,
      source.packId,
      this.deps.serverEncryptionKey,
    );

    const newLicenseId = randomUUID();
    let reEncryptedShare;
    try {
      reEncryptedShare = encryptServerShare(
        serverShare,
        newLicenseId,
        source.packId,
        this.deps.serverEncryptionKey,
      );
    } finally {
      serverShare.fill(0);
    }

    const result = await this.deps.licenseStore.createRecipientLicenseAtomic({
      id: newLicenseId,
      organizationId: source.organizationId,
      documentId: source.documentId,
      courseId: source.courseId,
      sourceLicenseId: source.id,
      ownerUserId: params.actor.userId,
      claimMode: "assigned",
      packSchemaVersion: source.packSchemaVersion,
      packId: source.packId,
      accessType,
      expiresAt,
      eventType,
      encryptedServerShare: reEncryptedShare.encryptedServerShare,
      shareIv: reEncryptedShare.shareIv,
      shareAuthTag: reEncryptedShare.shareAuthTag,
      actorUserId: params.actor.userId,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
      metadata: {
        source:
          accessType === "subscription"
            ? "subscription_claim_phase2"
            : "recipient_claim_phase1",
        sourceLicenseId: source.id,
        packId: source.packId,
        accessType,
        ...(expiresAt ? { expiresAt } : {}),
      },
    });

    return {
      license: result.license,
      created: result.created,
      alreadyOwned: !result.created,
    };
  }

  /**
   * Purchases permanent access to a Protected Pack using the existing WalletService.
   * Supports BOTH:
   * - Upgrading an existing non-revoked `subscription` license (preserving ID & device binding)
   * - Creating a new independent `permanent` recipient license from an active root source license.
   *
   * Price is ALWAYS read from server `protected_pack_policies` (never trusted from client).
   * Atomicity: Uses deterministic idempotent `walletService.debit` + compensating `walletService.refund`
   * on any license creation/upgrade failure (matching existing `special_exam` commerce pattern).
   */
  async purchasePermanentLicense(params: {
    actor: Actor;
    licenseId?: string;
    sourceLicenseId?: string;
    idempotencyKey?: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<PurchasePermanentLicenseResult> {
    if (!params.actor?.userId) {
      throw new DomainError("unauthorized", "احراز هویت الزامی است.");
    }
    if (!this.deps.walletService) {
      throw new DomainError(
        "internal_error",
        "سرویس کیف پول برای خرید دائمی پیکربندی نشده است.",
      );
    }

    let existingLicense: ProtectedPackLicenseEntity | undefined;
    let sourceLicense: ProtectedPackLicenseEntity | undefined;

    if (params.licenseId) {
      existingLicense = await this.deps.licenseStore.findLicenseById(
        params.licenseId,
      );
      if (!existingLicense) {
        throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
      }
      if (existingLicense.ownerUserId !== params.actor.userId) {
        throw new DomainError(
          "forbidden",
          "این لایسنس متعلق به حساب کاربری دیگری است.",
        );
      }
      if (existingLicense.status === "revoked") {
        throw new DomainError(
          "forbidden",
          "امکان خرید یا احیای لایسنس لغوشده وجود ندارد.",
        );
      }
      if (existingLicense.accessType === "permanent") {
        const activeDevice =
          await this.deps.licenseStore.findActiveDeviceByLicenseId(
            existingLicense.id,
          );
        return {
          license: existingLicense,
          alreadyPermanent: true,
          chargedAmount: 0,
          walletTransactionId: existingLicense.walletTransactionId,
          signedGrant: activeDevice
            ? this.trySignGrantForLicense({
                license: existingLicense,
                devicePublicKeySign: activeDevice.publicKeySign,
              })
            : null,
        };
      }
    } else if (params.sourceLicenseId) {
      sourceLicense = await this.deps.licenseStore.findLicenseById(
        params.sourceLicenseId,
      );
      if (!sourceLicense) {
        throw new DomainError("not_found", "لایسنس مبدأ بسته یافت نشد.");
      }
      if (sourceLicense.ownerUserId === params.actor.userId) {
        return {
          license: sourceLicense,
          alreadyPermanent: true,
          chargedAmount: 0,
          walletTransactionId: sourceLicense.walletTransactionId,
          signedGrant: null,
        };
      }
      if (sourceLicense.sourceLicenseId !== null) {
        throw new DomainError(
          "forbidden",
          "خرید دائمی فقط از روی فایل مبدأ اصلی مجاز است.",
        );
      }
      if (sourceLicense.status !== "active") {
        throw new DomainError(
          "forbidden",
          "این لایسنس مبدأ غیرفعال یا لغو شده است.",
        );
      }
      existingLicense =
        await this.deps.licenseStore.findRecipientLicenseByOwnerAndSource(
          params.actor.userId,
          sourceLicense.id,
        );
      if (existingLicense) {
        if (existingLicense.status === "revoked") {
          throw new DomainError(
            "forbidden",
            "امکان خرید یا احیای لایسنس لغوشده وجود ندارد.",
          );
        }
        if (existingLicense.accessType === "permanent") {
          const activeDevice =
            await this.deps.licenseStore.findActiveDeviceByLicenseId(
              existingLicense.id,
            );
          return {
            license: existingLicense,
            alreadyPermanent: true,
            chargedAmount: 0,
            walletTransactionId: existingLicense.walletTransactionId,
            signedGrant: activeDevice
              ? this.trySignGrantForLicense({
                  license: existingLicense,
                  devicePublicKeySign: activeDevice.publicKeySign,
                })
              : null,
          };
        }
      }
    } else {
      throw new DomainError("bad_request", "شناسه لایسنس یا منبع الزامی است.");
    }

    const packId = existingLicense?.packId ?? sourceLicense!.packId;
    const policy = await this.findPackPolicy(packId);
    const effectivePrice =
      policy?.basePriceSnapshot !== null &&
      policy?.basePriceSnapshot !== undefined
        ? policy.basePriceSnapshot
        : (policy?.permanentPrice ?? null);
    if (
      !policy ||
      policy.salesStatus !== "active" ||
      !policy.allowPermanentPurchase ||
      effectivePrice === null ||
      effectivePrice < 0
    ) {
      throw new DomainError(
        "forbidden",
        "خرید دائمی برای این بسته فعال نیست.",
      );
    }

    const price = effectivePrice;
    const targetRef = existingLicense?.id ?? sourceLicense!.id;
    const now = new Date();
    const nowIso = now.toISOString();

    // Explicit free permanent license flow (basePriceSnapshot === 0):
    // Never invokes walletService.debit(0) and stores walletTransactionId/paidAmount as null
    // while keeping full license issuance, single-device binding, and audit trail intact.
    if (price === 0) {
      let finalLicense: ProtectedPackLicenseEntity;
      let fulfilled = false;

      if (existingLicense) {
        if (
          typeof this.deps.licenseStore.upgradeLicenseToPermanentAtomic !==
          "function"
        ) {
          throw new DomainError(
            "internal_error",
            "عملیات ارتقای لایسنس به دائمی پشتیبانی نمی‌شود.",
          );
        }
        const upgraded =
          await this.deps.licenseStore.upgradeLicenseToPermanentAtomic({
            licenseId: existingLicense.id,
            ownerUserId: params.actor.userId,
            orderId: null,
            walletTransactionId: null,
            paidAmount: null,
            lastValidatedAt: nowIso,
            lastGrantIssuedAt: nowIso,
            ipAddress: params.ipAddress ?? null,
            userAgent: params.userAgent ?? null,
            metadata: {
              source: "free_permanent_activation",
              basePriceSnapshot: 0,
            },
          });
        finalLicense = upgraded.license;
        fulfilled = upgraded.upgraded;
      } else {
        resolveServerEncryptionKey(this.deps.serverEncryptionKey);
        const serverShare = decryptServerShare(
          {
            encryptedServerShare: sourceLicense!.encryptedServerShare,
            shareIv: sourceLicense!.shareIv,
            shareAuthTag: sourceLicense!.shareAuthTag,
          },
          sourceLicense!.id,
          sourceLicense!.packId,
          this.deps.serverEncryptionKey,
        );
        const newLicenseId = randomUUID();
        let reEncryptedShare;
        try {
          reEncryptedShare = encryptServerShare(
            serverShare,
            newLicenseId,
            sourceLicense!.packId,
            this.deps.serverEncryptionKey,
          );
        } finally {
          serverShare.fill(0);
        }
        const created =
          await this.deps.licenseStore.createRecipientLicenseAtomic({
            id: newLicenseId,
            organizationId: sourceLicense!.organizationId,
            documentId: sourceLicense!.documentId,
            courseId: sourceLicense!.courseId,
            sourceLicenseId: sourceLicense!.id,
            ownerUserId: params.actor.userId,
            claimMode: "assigned",
            packSchemaVersion: sourceLicense!.packSchemaVersion,
            packId: sourceLicense!.packId,
            accessType: "permanent",
            expiresAt: null,
            orderId: null,
            walletTransactionId: null,
            paidAmount: null,
            eventType: "permanent_purchased",
            encryptedServerShare: reEncryptedShare.encryptedServerShare,
            shareIv: reEncryptedShare.shareIv,
            shareAuthTag: reEncryptedShare.shareAuthTag,
            actorUserId: params.actor.userId,
            ipAddress: params.ipAddress ?? null,
            userAgent: params.userAgent ?? null,
            metadata: {
              source: "free_permanent_activation",
              basePriceSnapshot: 0,
            },
          });
        finalLicense = created.license;
        fulfilled = created.created;
      }

      const activeDevice =
        await this.deps.licenseStore.findActiveDeviceByLicenseId(
          finalLicense.id,
        );
      const signedGrant = activeDevice
        ? this.trySignGrantForLicense({
            license: finalLicense,
            devicePublicKeySign: activeDevice.publicKeySign,
            now,
          })
        : null;

      return {
        license: finalLicense,
        alreadyPermanent: !fulfilled,
        chargedAmount: 0,
        walletTransactionId: null,
        signedGrant,
      };
    }

    const debitKey =
      params.idempotencyKey?.trim() ||
      `protected-pack-debit:${params.actor.userId}:${packId}:${targetRef}`;

    // Preferred path (PostgreSQL): Execute Wallet Debit + License create/upgrade + Event
    // inside a SINGLE shared PostgreSQL transaction so ANY failure atomically rolls back
    // everything — zero crash window, zero compensating refund needed on failure.
    if (typeof this.deps.licenseStore.runInTransaction === "function") {
      const txResult = await this.deps.licenseStore.runInTransaction(
        async (tx) => {
          const debitResult = await this.deps.walletService!.debit(
            {
              userId: params.actor.userId,
              amount: price,
              source: "protected_pack_purchase",
              referenceType: "protected_pack",
              referenceId: targetRef,
              idempotencyKey: debitKey,
              metadata: {
                packId,
                targetLicenseId: existingLicense?.id ?? null,
                sourceLicenseId:
                  sourceLicense?.id ?? existingLicense?.sourceLicenseId ?? null,
                action: existingLicense
                  ? "upgrade_to_permanent"
                  : "new_permanent_purchase",
              },
            },
            { tx },
          );

          let finalLicense: ProtectedPackLicenseEntity;
          let fulfilled = false;

          if (existingLicense) {
            if (
              typeof this.deps.licenseStore.upgradeLicenseToPermanentAtomic !==
              "function"
            ) {
              throw new DomainError(
                "internal_error",
                "عملیات ارتقای لایسنس به دائمی پشتیبانی نمی‌شود.",
              );
            }
            const upgradedResult =
              await this.deps.licenseStore.upgradeLicenseToPermanentAtomic({
                licenseId: existingLicense.id,
                ownerUserId: params.actor.userId,
                orderId: null,
                walletTransactionId: debitResult.transaction.id,
                paidAmount: price,
                lastValidatedAt: nowIso,
                lastGrantIssuedAt: nowIso,
                ipAddress: params.ipAddress ?? null,
                userAgent: params.userAgent ?? null,
                tx,
              });
            finalLicense = upgradedResult.license;
            fulfilled = upgradedResult.upgraded;
            // If another concurrent transaction already upgraded this license under a
            // different idempotency key, roll back this loser debit by throwing a
            // sentinel or returning cleanly after checking duplicate state.
            if (!upgradedResult.upgraded && !debitResult.isDuplicate) {
              throw new DomainError(
                "conflict",
                "این لایسنس همزمان توسط درخواست دیگری به دائمی ارتقا یافته است.",
              );
            }
          } else {
            resolveServerEncryptionKey(this.deps.serverEncryptionKey);
            const serverShare = decryptServerShare(
              {
                encryptedServerShare: sourceLicense!.encryptedServerShare,
                shareIv: sourceLicense!.shareIv,
                shareAuthTag: sourceLicense!.shareAuthTag,
              },
              sourceLicense!.id,
              sourceLicense!.packId,
              this.deps.serverEncryptionKey,
            );
            const newLicenseId = randomUUID();
            let reEncryptedShare;
            try {
              reEncryptedShare = encryptServerShare(
                serverShare,
                newLicenseId,
                sourceLicense!.packId,
                this.deps.serverEncryptionKey,
              );
            } finally {
              serverShare.fill(0);
            }
            const created =
              await this.deps.licenseStore.createRecipientLicenseAtomic({
                id: newLicenseId,
                organizationId: sourceLicense!.organizationId,
                documentId: sourceLicense!.documentId,
                courseId: sourceLicense!.courseId,
                sourceLicenseId: sourceLicense!.id,
                ownerUserId: params.actor.userId,
                claimMode: "assigned",
                packSchemaVersion: sourceLicense!.packSchemaVersion,
                packId: sourceLicense!.packId,
                accessType: "permanent",
                expiresAt: null,
                orderId: null,
                walletTransactionId: debitResult.transaction.id,
                paidAmount: price,
                eventType: "permanent_purchased",
                encryptedServerShare: reEncryptedShare.encryptedServerShare,
                shareIv: reEncryptedShare.shareIv,
                shareAuthTag: reEncryptedShare.shareAuthTag,
                actorUserId: params.actor.userId,
                ipAddress: params.ipAddress ?? null,
                userAgent: params.userAgent ?? null,
                metadata: {
                  source: "permanent_purchase_phase2",
                  paidAmount: price,
                  walletTransactionId: debitResult.transaction.id,
                },
                tx,
              });
            finalLicense = created.license;
            fulfilled = created.created;
            if (!created.created && !debitResult.isDuplicate) {
              throw new DomainError(
                "conflict",
                "این بسته همزمان توسط درخواست دیگری خریداری شده است.",
              );
            }
          }

          return {
            license: finalLicense,
            alreadyPermanent: debitResult.isDuplicate || !fulfilled,
            chargedAmount: debitResult.isDuplicate || !fulfilled ? 0 : price,
            walletTransactionId: debitResult.transaction.id,
            committedDebit:
              !debitResult.isDuplicate && fulfilled
                ? {
                    walletId: debitResult.wallet.id,
                    transaction: debitResult.transaction,
                    amount: price,
                  }
                : null,
          };
        },
      );

      if (
        txResult.committedDebit &&
        typeof this.deps.walletService.recordCommittedDebitAudit === "function"
      ) {
        await this.deps.walletService.recordCommittedDebitAudit({
          userId: params.actor.userId,
          walletId: txResult.committedDebit.walletId,
          transaction: txResult.committedDebit.transaction,
          amount: txResult.committedDebit.amount,
          source: "protected_pack_purchase",
          referenceType: "protected_pack",
          referenceId: targetRef,
        });
      }

      const activeDevice =
        await this.deps.licenseStore.findActiveDeviceByLicenseId(
          txResult.license.id,
        );
      const signedGrant = activeDevice
        ? this.trySignGrantForLicense({
            license: txResult.license,
            devicePublicKeySign: activeDevice.publicKeySign,
            now,
          })
        : null;

      return {
        license: txResult.license,
        alreadyPermanent: txResult.alreadyPermanent,
        chargedAmount: txResult.chargedAmount,
        walletTransactionId: txResult.walletTransactionId,
        signedGrant,
      };
    }

    // Legacy fallback for stores without shared transaction support (unit-test doubles only).
    const debitResult = await this.deps.walletService.debit({
      userId: params.actor.userId,
      amount: price,
      source: "protected_pack_purchase",
      referenceType: "protected_pack",
      referenceId: targetRef,
      idempotencyKey: debitKey,
      metadata: {
        packId,
        targetLicenseId: existingLicense?.id ?? null,
        sourceLicenseId: sourceLicense?.id ?? existingLicense?.sourceLicenseId ?? null,
        action: existingLicense ? "upgrade_to_permanent" : "new_permanent_purchase",
      },
    });

    try {
      let finalLicense: ProtectedPackLicenseEntity;
      let fulfilled = false;

      if (existingLicense) {
        if (
          typeof this.deps.licenseStore.upgradeLicenseToPermanentAtomic !==
          "function"
        ) {
          throw new DomainError(
            "internal_error",
            "عملیات ارتقای لایسنس به دائمی پشتیبانی نمی‌شود.",
          );
        }
        const upgradedResult =
          await this.deps.licenseStore.upgradeLicenseToPermanentAtomic({
            licenseId: existingLicense.id,
            ownerUserId: params.actor.userId,
            orderId: null,
            walletTransactionId: debitResult.transaction.id,
            paidAmount: price,
            lastValidatedAt: nowIso,
            lastGrantIssuedAt: nowIso,
            ipAddress: params.ipAddress ?? null,
            userAgent: params.userAgent ?? null,
          });
        finalLicense = upgradedResult.license;
        fulfilled = upgradedResult.upgraded;
        // If a concurrent request with a different idempotency key already upgraded
        // this license, immediately refund this loser debit using a deterministic key.
        if (!upgradedResult.upgraded && !debitResult.isDuplicate) {
          try {
            await this.deps.walletService.refund({
              userId: params.actor.userId,
              amount: price,
              source: "protected_pack_refund",
              referenceType: "protected_pack",
              referenceId: targetRef,
              idempotencyKey: `protected-pack-refund:${debitResult.transaction.id}`,
              metadata: {
                reason: "concurrent_duplicate_upgrade",
                packId,
                winningLicenseId: finalLicense.id,
              },
            });
          } catch (refundErr: unknown) {
            process.stderr.write(
              `[PROTECTED_PACK] Failed to refund duplicate upgrade debit tx=${debitResult.transaction.id} license=${finalLicense.id}: ${String(refundErr)}\n`,
            );
          }
        }
      } else {
        resolveServerEncryptionKey(this.deps.serverEncryptionKey);
        const serverShare = decryptServerShare(
          {
            encryptedServerShare: sourceLicense!.encryptedServerShare,
            shareIv: sourceLicense!.shareIv,
            shareAuthTag: sourceLicense!.shareAuthTag,
          },
          sourceLicense!.id,
          sourceLicense!.packId,
          this.deps.serverEncryptionKey,
        );
        const newLicenseId = randomUUID();
        let reEncryptedShare;
        try {
          reEncryptedShare = encryptServerShare(
            serverShare,
            newLicenseId,
            sourceLicense!.packId,
            this.deps.serverEncryptionKey,
          );
        } finally {
          serverShare.fill(0);
        }
        const created =
          await this.deps.licenseStore.createRecipientLicenseAtomic({
            id: newLicenseId,
            organizationId: sourceLicense!.organizationId,
            documentId: sourceLicense!.documentId,
            courseId: sourceLicense!.courseId,
            sourceLicenseId: sourceLicense!.id,
            ownerUserId: params.actor.userId,
            claimMode: "assigned",
            packSchemaVersion: sourceLicense!.packSchemaVersion,
            packId: sourceLicense!.packId,
            accessType: "permanent",
            expiresAt: null,
            orderId: null,
            walletTransactionId: debitResult.transaction.id,
            paidAmount: price,
            eventType: "permanent_purchased",
            encryptedServerShare: reEncryptedShare.encryptedServerShare,
            shareIv: reEncryptedShare.shareIv,
            shareAuthTag: reEncryptedShare.shareAuthTag,
            actorUserId: params.actor.userId,
            ipAddress: params.ipAddress ?? null,
            userAgent: params.userAgent ?? null,
            metadata: {
              source: "permanent_purchase_phase2",
              paidAmount: price,
              walletTransactionId: debitResult.transaction.id,
            },
          });
        finalLicense = created.license;
        fulfilled = created.created;
        // If a concurrent request won the DB race and this debit wasn't a duplicate, refund this loser debit.
        if (!created.created && !debitResult.isDuplicate) {
          try {
            await this.deps.walletService.refund({
              userId: params.actor.userId,
              amount: price,
              source: "protected_pack_refund",
              referenceType: "protected_pack",
              referenceId: targetRef,
              idempotencyKey: `protected-pack-refund:${debitResult.transaction.id}`,
              metadata: {
                reason: "concurrent_duplicate_purchase",
                packId,
                winningLicenseId: finalLicense.id,
              },
            });
          } catch (refundErr: unknown) {
            process.stderr.write(
              `[PROTECTED_PACK] Failed to refund duplicate purchase debit tx=${debitResult.transaction.id} license=${finalLicense.id}: ${String(refundErr)}\n`,
            );
          }
        }
      }

      const activeDevice =
        await this.deps.licenseStore.findActiveDeviceByLicenseId(
          finalLicense.id,
        );
      const signedGrant = activeDevice
        ? this.trySignGrantForLicense({
            license: finalLicense,
            devicePublicKeySign: activeDevice.publicKeySign,
            now,
          })
        : null;

      return {
        license: finalLicense,
        alreadyPermanent: debitResult.isDuplicate || !fulfilled,
        chargedAmount: debitResult.isDuplicate || !fulfilled ? 0 : price,
        walletTransactionId: debitResult.transaction.id,
        signedGrant,
      };
    } catch (err: unknown) {
      // Compensating auto-refund on fulfillment failure (skip if debit was already replayed/duplicate).
      if (!debitResult.isDuplicate) {
        try {
          await this.deps.walletService.refund({
            userId: params.actor.userId,
            amount: price,
            source: "protected_pack_refund",
            referenceType: "protected_pack",
            referenceId: targetRef,
            idempotencyKey: `protected-pack-refund:${debitResult.transaction.id}`,
            metadata: {
              reason: "license_fulfillment_failed",
              packId,
              error: err instanceof Error ? err.message : String(err),
            },
          });
        } catch (refundErr: unknown) {
          process.stderr.write(
            `[PROTECTED_PACK] CRITICAL: Failed compensating refund tx=${debitResult.transaction.id} ref=${targetRef} amount=${price}: ${String(refundErr)}\n`,
          );
        }
      }
      throw err;
    }
  }

  /**
   * Online check-in & grant refresh endpoint.
   * Re-validates ownership, revocation, device binding, and (for subscription licenses)
   * active subscription renewal. Issues a fresh signed grant:
   * - Permanent licenses: `offlineValidUntil: null` (unlimited offline usage; no check-in required).
   * - Subscription licenses: `offlineValidUntil: min(now + 30 days, expiresAt)`.
   */
  async refreshLicenseGrant(params: {
    actor: Actor;
    licenseId: string;
    devicePublicKeySign?: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<RefreshLicenseGrantResult> {
    if (!params.actor?.userId) {
      throw new DomainError("unauthorized", "احراز هویت الزامی است.");
    }
    const license = await this.deps.licenseStore.findLicenseById(
      params.licenseId,
    );
    if (!license) {
      throw new DomainError("not_found", "لایسنس بسته یافت نشد.");
    }
    if (license.ownerUserId !== params.actor.userId) {
      throw new DomainError(
        "forbidden",
        "این لایسنس متعلق به حساب کاربری دیگری است.",
      );
    }
    if (license.status !== "active") {
      throw new DomainError(
        "forbidden",
        "این لایسنس غیرفعال یا لغو شده است.",
      );
    }

    const activeDevice =
      await this.deps.licenseStore.findActiveDeviceByLicenseId(license.id);
    if (!activeDevice) {
      throw new DomainError(
        "conflict",
        "هیچ دستگاه فعالی برای این لایسنس ثبت نشده است.",
      );
    }
    if (
      params.devicePublicKeySign &&
      params.devicePublicKeySign.trim() !== activeDevice.publicKeySign.trim()
    ) {
      throw new DomainError(
        "forbidden",
        "این درخواست متعلق به دستگاه فعال ثبت‌شده نیست.",
      );
    }

    const now = new Date();
    const nowIso = now.toISOString();
    let newExpiresAt: string | null = license.expiresAt;
    let subscriptionExtended = false;

    if (license.accessType === "subscription") {
      const activeSub = await this.resolveStrictActiveSubscription(
        params.actor.userId,
        now,
      );
      const currentExpMs = license.expiresAt
        ? Date.parse(license.expiresAt)
        : 0;
      if (activeSub) {
        const subExpMs = Date.parse(activeSub.expiresAt);
        if (subExpMs > currentExpMs) {
          newExpiresAt = activeSub.expiresAt;
          subscriptionExtended = true;
        }
      } else if (currentExpMs <= now.getTime()) {
        throw new DomainError(
          "forbidden",
          "اعتبار اشتراک این مجوز به پایان رسیده است. لطفاً اشتراک خود را تمدید یا نسخه دائمی را خریداری کنید.",
        );
      }
    }

    const updated =
      typeof this.deps.licenseStore.refreshLicenseGrantAtomic === "function"
        ? await this.deps.licenseStore.refreshLicenseGrantAtomic({
            licenseId: license.id,
            newExpiresAt:
              license.accessType === "subscription" ? newExpiresAt : null,
            lastValidatedAt: nowIso,
            lastGrantIssuedAt: nowIso,
            bumpGeneration: subscriptionExtended,
            actorUserId: params.actor.userId,
            ipAddress: params.ipAddress ?? null,
            userAgent: params.userAgent ?? null,
          })
        : license;

    const signedGrant = this.trySignGrantForLicense({
      license: updated,
      devicePublicKeySign: activeDevice.publicKeySign,
      now,
    });

    return {
      license: updated,
      signedGrant,
      subscriptionExtended,
    };
  }
}
