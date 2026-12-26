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
  defaultPolicy,
  DomainError,
  type Actor,
  type AuthAction,
  type AuthorizationPolicy,
  type CourseId,
  type DocumentId,
  type ModuleId,
  type OrganizationId,
  type Role,
  type UserId,
} from "@avana/domain";
import type { OrganizationStore } from "../organizations/organization-store.js";
import type { ProtectedPackChallengeStore } from "./protected-pack-challenge-store.js";
import {
  decryptServerShare,
  encryptProtectedPack,
  PROTECTED_PACK_FORMAT_VERSION,
  PROTECTED_PACK_PROTOCOL_VERSION,
  PROTECTED_PACK_V2_FORMAT_VERSION,
  resolveServerEncryptionKey,
  verifyClaimProofConstantTime,
  type ProtectedPackEnvelope,
  type ProtectedPackFormatVersion,
} from "./protected-pack-crypto.js";
import type {
  ProtectedPackActivationEventEntity,
  ProtectedPackClaimMode,
  ProtectedPackDeviceEntity,
  ProtectedPackLicenseEntity,
  ProtectedPackLicenseStatus,
  ProtectedPackLicenseStore,
} from "./protected-pack-license-store.js";

export const DEFAULT_MAX_SELF_SERVICE_TRANSFERS = 2 as const;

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
  maxSelfServiceTransfers?: number;
  adminOverride?: boolean;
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
  policy?: AuthorizationPolicy;
  serverEncryptionKey?: string | Buffer;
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

      return {
        licenseId: license.id,
        packId: license.packId,
        deviceId: device.id,
        deviceLabel: device.deviceLabel,
        wrappedServerShareB64: wrapped.toString("base64"),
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

    await this.deps.challengeStore?.invalidateByLicenseId(params.licenseId);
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

    const maxTransfers =
      params.maxSelfServiceTransfers ?? DEFAULT_MAX_SELF_SERVICE_TRANSFERS;

    const result = await this.deps.licenseStore.transferLicenseAtomic({
      licenseId: params.licenseId,
      organizationId: params.organizationId,
      actorUserId: params.actor.userId,
      reason: params.reason,
      maxSelfServiceTransfers: maxTransfers,
      adminOverride: params.adminOverride === true,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
    });

    await this.deps.challengeStore?.invalidateByLicenseId(params.licenseId);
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

    await this.deps.challengeStore?.invalidateByLicenseId(params.licenseId);
    return revoked;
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
    }>
  > {
    const licenses = await this.deps.licenseStore.listLicensesByOwner(
      actor.userId,
    );
    const results = [];
    for (const license of licenses) {
      const activeDevice =
        await this.deps.licenseStore.findActiveDeviceByLicenseId(license.id);
      results.push({
        license,
        activeDevice: activeDevice ?? null,
        transfersUsed: license.transferCount,
        transfersRemaining: Math.max(
          0,
          DEFAULT_MAX_SELF_SERVICE_TRANSFERS - license.transferCount,
        ),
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
}
