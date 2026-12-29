import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createPrivateKey,
  createPublicKey,
  hkdfSync,
  pbkdf2Sync,
  randomBytes,
  sign as cryptoSign,
  timingSafeEqual,
  verify as cryptoVerify,
} from "node:crypto";
import { DomainError } from "@avana/domain";

export const PROTECTED_PACK_FORMAT_VERSION = 1 as const;
export const PROTECTED_PACK_V2_FORMAT_VERSION = 2 as const;
export const PROTECTED_PACK_PROTOCOL_VERSION = 1 as const;
export const PROTECTED_PACK_PBKDF2_ITERATIONS = 600_000 as const;
export const PROTECTED_PACK_KEY_LENGTH_BYTES = 32 as const;
export const PROTECTED_PACK_SALT_LENGTH_BYTES = 16 as const;
export const PROTECTED_PACK_IV_LENGTH_BYTES = 12 as const;
export const PROTECTED_PACK_HKDF_INFO = "avana-protected-pack-v1-kek" as const;
export const PROTECTED_PACK_V2_HKDF_INFO = "avana-protected-pack-v2-kek" as const;
export const PROTECTED_PACK_CLAIM_VERIFIER_HKDF_INFO =
  "avana-protected-pack-v1-claim-verifier" as const;

export type ProtectedPackFormatVersion =
  | typeof PROTECTED_PACK_FORMAT_VERSION
  | typeof PROTECTED_PACK_V2_FORMAT_VERSION;

export type ProtectedPackClaimMode = "assigned" | "first_claim";

export interface ProtectedPackAlgorithms {
  cipher: "AES-256-GCM";
  kdf: "PBKDF2-SHA256" | "NONE";
  kdfIterations: number;
  keyCombine: "HKDF-SHA256";
}

/**
 * Public/client-safe envelope embedded in the Protected Pack HTML.
 * Never contains plaintext password, K_pw, KEK, CEK, or S_server.
 */
export interface ProtectedPackEnvelope {
  formatVersion: ProtectedPackFormatVersion;
  packId: string;
  licenseId: string;
  algorithms: ProtectedPackAlgorithms;
  salt: string;
  contentIv: string;
  contentAuthTag: string;
  ciphertext: string;
  cekIv: string;
  cekAuthTag: string;
  encryptedCek: string;
}

export interface EncryptedServerShareRecord {
  encryptedServerShare: string;
  shareIv: string;
  shareAuthTag: string;
}

export interface EncryptedClaimVerifierRecord {
  encryptedClaimVerifier: string;
  verifierIv: string;
  verifierAuthTag: string;
}

export interface ClaimProofCanonicalParams {
  challenge: string;
  licenseGeneration: number;
  licenseId: string;
  protocolVersion: number;
  publicKeySign: string;
  publicKeyWrap: string;
  userId: string;
}

export interface EncryptProtectedPackInput {
  plaintext: string;
  /** Required for formatVersion 1 (including unclaimed first_claim). Ignored for formatVersion 2. */
  password?: string;
  packId: string;
  licenseId: string;
  claimMode?: ProtectedPackClaimMode;
  /** Defaults to 1 when omitted for backwards compatibility; use 2 for passwordless assigned packs. */
  formatVersion?: ProtectedPackFormatVersion;
  /**
   * 32-byte server encryption key (raw Buffer, 64-char hex, or 32-byte base64).
   * If omitted, reads `process.env.ENCRYPTION_KEY`. Never falls back to a hardcoded secret.
   */
  serverEncryptionKey?: string | Buffer;
}

export interface EncryptProtectedPackResult {
  envelope: ProtectedPackEnvelope;
  serverShare: EncryptedServerShareRecord;
  claimVerifier?: EncryptedClaimVerifierRecord;
}

/**
 * Resolves and validates the 256-bit server encryption key from explicit input or `ENCRYPTION_KEY`.
 * Fails closed if missing or malformed — no hardcoded fallback is ever permitted.
 */
export function resolveServerEncryptionKey(
  explicitKey?: string | Buffer,
): Buffer {
  const raw =
    explicitKey !== undefined ? explicitKey : process.env.ENCRYPTION_KEY;

  if (raw === undefined || raw === null) {
    throw new DomainError(
      "internal_error",
      "متغیر محیطی ENCRYPTION_KEY برای عملیات بسته محافظت‌شده الزامی است.",
    );
  }

  if (Buffer.isBuffer(raw)) {
    if (raw.length !== PROTECTED_PACK_KEY_LENGTH_BYTES) {
      throw new DomainError(
        "internal_error",
        `کلید ENCRYPTION_KEY باید دقیقاً ${PROTECTED_PACK_KEY_LENGTH_BYTES} بایت باشد.`,
      );
    }
    return Buffer.from(raw);
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    throw new DomainError(
      "internal_error",
      "متغیر محیطی ENCRYPTION_KEY نباید خالی باشد.",
    );
  }

  // Support 64-char hex or base64-encoded 32-byte key
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }

  const fromBase64 = Buffer.from(trimmed, "base64");
  if (fromBase64.length === PROTECTED_PACK_KEY_LENGTH_BYTES) {
    return fromBase64;
  }

  throw new DomainError(
    "internal_error",
    "کلید ENCRYPTION_KEY باید یک رشته هگز ۶۴ کاراکتری یا base64 معادل ۳۲ بایت باشد.",
  );
}

/**
 * Builds deterministic Additional Authenticated Data (AAD) for AES-256-GCM
 * so any tampering with pack metadata invalidates the authentication tag.
 */
export function buildPackAad(params: {
  formatVersion: number;
  packId: string;
  licenseId: string;
  algorithms: ProtectedPackAlgorithms;
}): Buffer {
  const canonical = JSON.stringify({
    formatVersion: params.formatVersion,
    packId: params.packId,
    licenseId: params.licenseId,
    cipher: params.algorithms.cipher,
    kdf: params.algorithms.kdf,
    kdfIterations: params.algorithms.kdfIterations,
    keyCombine: params.algorithms.keyCombine,
  });
  return Buffer.from(canonical, "utf8");
}

function buildServerShareAad(licenseId: string, packId: string): Buffer {
  return Buffer.from(
    JSON.stringify({
      purpose: "protected_pack_server_share_v1",
      licenseId,
      packId,
    }),
    "utf8",
  );
}

function buildClaimVerifierAad(licenseId: string, packId: string): Buffer {
  return Buffer.from(
    JSON.stringify({
      purpose: "protected_pack_claim_verifier_v1",
      licenseId,
      packId,
    }),
    "utf8",
  );
}

/**
 * Derives a domain-separated Claim Verifier Key from K_pw (Protocol B).
 * Strictly independent from KEK/CEK and cannot decrypt content.
 */
export function deriveClaimVerifierKey(kPw: Buffer, packId: string): Buffer {
  const derived = hkdfSync(
    "sha256",
    kPw,
    Buffer.from(packId, "utf8"),
    Buffer.from(PROTECTED_PACK_CLAIM_VERIFIER_HKDF_INFO, "utf8"),
    PROTECTED_PACK_KEY_LENGTH_BYTES,
  );
  return Buffer.from(derived);
}

export function encryptClaimVerifier(
  claimVerifierKey: Buffer,
  licenseId: string,
  packId: string,
  serverEncryptionKey?: string | Buffer,
): EncryptedClaimVerifierRecord {
  if (claimVerifierKey.length !== PROTECTED_PACK_KEY_LENGTH_BYTES) {
    throw new DomainError(
      "bad_request",
      "Claim verifier key must be exactly 32 bytes.",
    );
  }
  const masterKey = resolveServerEncryptionKey(serverEncryptionKey);
  const verifierIv = randomBytes(PROTECTED_PACK_IV_LENGTH_BYTES);
  const aad = buildClaimVerifierAad(licenseId, packId);

  try {
    const cipher = createCipheriv("aes-256-gcm", masterKey, verifierIv);
    cipher.setAAD(aad);
    const encrypted = Buffer.concat([
      cipher.update(claimVerifierKey),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    return {
      encryptedClaimVerifier: encrypted.toString("base64"),
      verifierIv: verifierIv.toString("base64"),
      verifierAuthTag: authTag.toString("base64"),
    };
  } finally {
    masterKey.fill(0);
  }
}

export function decryptClaimVerifier(
  record: EncryptedClaimVerifierRecord,
  licenseId: string,
  packId: string,
  serverEncryptionKey?: string | Buffer,
): Buffer {
  const masterKey = resolveServerEncryptionKey(serverEncryptionKey);
  const verifierIv = Buffer.from(record.verifierIv, "base64");
  const verifierAuthTag = Buffer.from(record.verifierAuthTag, "base64");
  const ciphertext = Buffer.from(record.encryptedClaimVerifier, "base64");
  const aad = buildClaimVerifierAad(licenseId, packId);

  try {
    const decipher = createDecipheriv("aes-256-gcm", masterKey, verifierIv);
    decipher.setAAD(aad);
    decipher.setAuthTag(verifierAuthTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new DomainError(
      "internal_error",
      "خطا در اعتبارسنجی رمزنگاری مجوز فعالسازی بسته.",
    );
  } finally {
    masterKey.fill(0);
  }
}

/**
 * Deterministic canonical JSON payload for Protocol B `claimProof` HMAC-SHA256.
 * Keys are ordered alphabetically and bound to userId, licenseId, licenseGeneration,
 * nonce, protocolVersion, and both device public keys.
 */
export function buildCanonicalClaimProofPayload(
  params: ClaimProofCanonicalParams,
): string {
  return JSON.stringify({
    challenge: params.challenge,
    licenseGeneration: params.licenseGeneration,
    licenseId: params.licenseId,
    protocolVersion: params.protocolVersion,
    publicKeySign: params.publicKeySign,
    publicKeyWrap: params.publicKeyWrap,
    userId: params.userId,
  });
}

export function computeClaimProof(
  claimVerifierKey: Buffer,
  params: ClaimProofCanonicalParams,
): string {
  const canonical = buildCanonicalClaimProofPayload(params);
  return createHmac("sha256", claimVerifierKey)
    .update(Buffer.from(canonical, "utf8"))
    .digest("base64");
}

/**
 * Constant-time verification of a client-submitted Protocol B `claimProof`.
 * Fails closed with `internal_error` if the stored verifier cannot be decrypted.
 * Always zeroes the decrypted verifier key buffer before returning.
 */
export function verifyClaimProofConstantTime(input: {
  record: EncryptedClaimVerifierRecord;
  licenseId: string;
  packId: string;
  params: ClaimProofCanonicalParams;
  providedProofB64: string;
  serverEncryptionKey?: string | Buffer;
}): boolean {
  const providedTrimmed = input.providedProofB64.trim();
  if (!providedTrimmed) return false;

  let providedBytes: Buffer;
  try {
    providedBytes = Buffer.from(providedTrimmed, "base64");
  } catch {
    return false;
  }

  const verifierKey = decryptClaimVerifier(
    input.record,
    input.licenseId,
    input.packId,
    input.serverEncryptionKey,
  );
  try {
    const expectedBytes = Buffer.from(
      computeClaimProof(verifierKey, input.params),
      "base64",
    );
    if (providedBytes.length !== expectedBytes.length) {
      return false;
    }
    return timingSafeEqual(providedBytes, expectedBytes);
  } finally {
    verifierKey.fill(0);
  }
}

export function derivePasswordKey(
  password: string,
  salt: Buffer,
  iterations: number = PROTECTED_PACK_PBKDF2_ITERATIONS,
): Buffer {
  if (!password || password.length < 1) {
    throw new DomainError("bad_request", "رمز عبور بسته نمی‌تواند خالی باشد.");
  }
  return pbkdf2Sync(
    Buffer.from(password, "utf8"),
    salt,
    iterations,
    PROTECTED_PACK_KEY_LENGTH_BYTES,
    "sha256",
  );
}

export function deriveKeyEncryptionKey(
  kPw: Buffer,
  sServer: Buffer,
  packId: string,
): Buffer {
  const ikm = Buffer.concat([kPw, sServer]);
  try {
    const derived = hkdfSync(
      "sha256",
      ikm,
      Buffer.from(packId, "utf8"),
      Buffer.from(PROTECTED_PACK_HKDF_INFO, "utf8"),
      PROTECTED_PACK_KEY_LENGTH_BYTES,
    );
    return Buffer.from(derived);
  } finally {
    ikm.fill(0);
  }
}

/**
 * Derives KEK for passwordless Protected Pack Format v2 (owner-bound / assigned packs).
 * Uses only the 32-byte server share S_server via HKDF-SHA256 with a distinct domain info label.
 */
export function deriveKeyEncryptionKeyV2(
  sServer: Buffer,
  packId: string,
): Buffer {
  if (sServer.length !== PROTECTED_PACK_KEY_LENGTH_BYTES) {
    throw new DomainError("bad_request", "Invalid server share length.");
  }
  const derived = hkdfSync(
    "sha256",
    sServer,
    Buffer.from(packId, "utf8"),
    Buffer.from(PROTECTED_PACK_V2_HKDF_INFO, "utf8"),
    PROTECTED_PACK_KEY_LENGTH_BYTES,
  );
  return Buffer.from(derived);
}

export function encryptServerShare(
  sServer: Buffer,
  licenseId: string,
  packId: string,
  serverEncryptionKey?: string | Buffer,
): EncryptedServerShareRecord {
  if (sServer.length !== PROTECTED_PACK_KEY_LENGTH_BYTES) {
    throw new DomainError(
      "bad_request",
      "Server share must be exactly 32 bytes.",
    );
  }
  const masterKey = resolveServerEncryptionKey(serverEncryptionKey);
  const shareIv = randomBytes(PROTECTED_PACK_IV_LENGTH_BYTES);
  const aad = buildServerShareAad(licenseId, packId);

  try {
    const cipher = createCipheriv("aes-256-gcm", masterKey, shareIv);
    cipher.setAAD(aad);
    const encrypted = Buffer.concat([cipher.update(sServer), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return {
      encryptedServerShare: encrypted.toString("base64"),
      shareIv: shareIv.toString("base64"),
      shareAuthTag: authTag.toString("base64"),
    };
  } finally {
    masterKey.fill(0);
  }
}

export function decryptServerShare(
  record: EncryptedServerShareRecord,
  licenseId: string,
  packId: string,
  serverEncryptionKey?: string | Buffer,
): Buffer {
  const masterKey = resolveServerEncryptionKey(serverEncryptionKey);
  const shareIv = Buffer.from(record.shareIv, "base64");
  const shareAuthTag = Buffer.from(record.shareAuthTag, "base64");
  const ciphertext = Buffer.from(record.encryptedServerShare, "base64");
  const aad = buildServerShareAad(licenseId, packId);

  try {
    const decipher = createDecipheriv("aes-256-gcm", masterKey, shareIv);
    decipher.setAAD(aad);
    decipher.setAuthTag(shareAuthTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } finally {
    masterKey.fill(0);
  }
}

/**
 * Encrypts a Protected Pack payload using split-key envelope encryption:
 *   1. Random 32-byte CEK
 *   2. Random 32-byte S_server
 *   3. Random 16-byte Salt
 *   4. Independent 12-byte IVs for content & CEK
 *   5. K_pw = PBKDF2-HMAC-SHA256(password, salt, 600_000)
 *   6. KEK = HKDF-SHA256(K_pw || S_server)
 *   7. Content encrypted with CEK (AES-256-GCM + AAD)
 *   8. CEK encrypted with KEK (AES-256-GCM + AAD)
 *   9. S_server encrypted with server ENCRYPTION_KEY (AES-256-GCM + AAD)
 */
export function encryptProtectedPack(
  input: EncryptProtectedPackInput,
): EncryptProtectedPackResult {
  if (!input.packId || !input.licenseId) {
    throw new DomainError(
      "bad_request",
      "packId and licenseId are required for Protected Pack encryption.",
    );
  }

  const formatVersion: ProtectedPackFormatVersion =
    input.formatVersion ?? PROTECTED_PACK_FORMAT_VERSION;

  if (
    formatVersion === PROTECTED_PACK_V2_FORMAT_VERSION &&
    input.claimMode === "first_claim"
  ) {
    throw new DomainError(
      "bad_request",
      "حالت first_claim بدون مالک مجاز به استفاده از نسخه بدون رمز (v2) نیست.",
    );
  }

  if (formatVersion === PROTECTED_PACK_FORMAT_VERSION) {
    if (!input.password || input.password.length < 8) {
      throw new DomainError(
        "bad_request",
        "رمز عبور بسته محافظت‌شده باید حداقل ۸ کاراکتر باشد.",
      );
    }
  }

  const algorithms: ProtectedPackAlgorithms =
    formatVersion === PROTECTED_PACK_V2_FORMAT_VERSION
      ? {
          cipher: "AES-256-GCM",
          kdf: "NONE",
          kdfIterations: 0,
          keyCombine: "HKDF-SHA256",
        }
      : {
          cipher: "AES-256-GCM",
          kdf: "PBKDF2-SHA256",
          kdfIterations: PROTECTED_PACK_PBKDF2_ITERATIONS,
          keyCombine: "HKDF-SHA256",
        };

  const cek = randomBytes(PROTECTED_PACK_KEY_LENGTH_BYTES);
  const sServer = randomBytes(PROTECTED_PACK_KEY_LENGTH_BYTES);
  const salt =
    formatVersion === PROTECTED_PACK_V2_FORMAT_VERSION
      ? Buffer.alloc(0)
      : randomBytes(PROTECTED_PACK_SALT_LENGTH_BYTES);
  const contentIv = randomBytes(PROTECTED_PACK_IV_LENGTH_BYTES);
  const cekIv = randomBytes(PROTECTED_PACK_IV_LENGTH_BYTES);

  let kPw: Buffer | undefined;
  let kek: Buffer | undefined;
  let claimVerifierKey: Buffer | undefined;

  try {
    let claimVerifier: EncryptedClaimVerifierRecord | undefined;
    if (formatVersion === PROTECTED_PACK_V2_FORMAT_VERSION) {
      kek = deriveKeyEncryptionKeyV2(sServer, input.packId);
    } else {
      kPw = derivePasswordKey(input.password!, salt, algorithms.kdfIterations);
      kek = deriveKeyEncryptionKey(kPw, sServer, input.packId);

      if (input.claimMode === "first_claim") {
        claimVerifierKey = deriveClaimVerifierKey(kPw, input.packId);
        claimVerifier = encryptClaimVerifier(
          claimVerifierKey,
          input.licenseId,
          input.packId,
          input.serverEncryptionKey,
        );
      }
    }

    const aad = buildPackAad({
      formatVersion,
      packId: input.packId,
      licenseId: input.licenseId,
      algorithms,
    });

    // Encrypt content with CEK
    const contentCipher = createCipheriv("aes-256-gcm", cek, contentIv);
    contentCipher.setAAD(aad);
    const encryptedContent = Buffer.concat([
      contentCipher.update(Buffer.from(input.plaintext, "utf8")),
      contentCipher.final(),
    ]);
    const contentAuthTag = contentCipher.getAuthTag();

    // Encrypt CEK with KEK
    const cekCipher = createCipheriv("aes-256-gcm", kek, cekIv);
    cekCipher.setAAD(aad);
    const encryptedCek = Buffer.concat([cekCipher.update(cek), cekCipher.final()]);
    const cekAuthTag = cekCipher.getAuthTag();

    // Encrypt S_server with managed server ENCRYPTION_KEY
    const serverShare = encryptServerShare(
      sServer,
      input.licenseId,
      input.packId,
      input.serverEncryptionKey,
    );

    const envelope: ProtectedPackEnvelope = {
      formatVersion,
      packId: input.packId,
      licenseId: input.licenseId,
      algorithms,
      salt: salt.toString("base64"),
      contentIv: contentIv.toString("base64"),
      contentAuthTag: contentAuthTag.toString("base64"),
      ciphertext: encryptedContent.toString("base64"),
      cekIv: cekIv.toString("base64"),
      cekAuthTag: cekAuthTag.toString("base64"),
      encryptedCek: encryptedCek.toString("base64"),
    };

    return {
      envelope,
      serverShare,
      ...(claimVerifier ? { claimVerifier } : {}),
    };
  } finally {
    cek.fill(0);
    sServer.fill(0);
    kPw?.fill(0);
    kek?.fill(0);
    claimVerifierKey?.fill(0);
  }
}

/**
 * Decrypts a Protected Pack envelope given the unwrapped S_server (and password for formatVersion 1).
 * Mirrors the exact cryptographic verification the client will perform.
 */
export function decryptProtectedPackEnvelope(
  envelope: ProtectedPackEnvelope,
  password: string | undefined,
  sServer: Buffer,
): string {
  if (
    envelope.formatVersion !== PROTECTED_PACK_FORMAT_VERSION &&
    envelope.formatVersion !== PROTECTED_PACK_V2_FORMAT_VERSION
  ) {
    throw new DomainError(
      "bad_request",
      `Unsupported Protected Pack format version: ${String((envelope as { formatVersion?: unknown }).formatVersion)}`,
    );
  }
  if (sServer.length !== PROTECTED_PACK_KEY_LENGTH_BYTES) {
    throw new DomainError("bad_request", "Invalid server share length.");
  }

  const salt = Buffer.from(envelope.salt, "base64");
  const contentIv = Buffer.from(envelope.contentIv, "base64");
  const contentAuthTag = Buffer.from(envelope.contentAuthTag, "base64");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64");
  const cekIv = Buffer.from(envelope.cekIv, "base64");
  const cekAuthTag = Buffer.from(envelope.cekAuthTag, "base64");
  const encryptedCek = Buffer.from(envelope.encryptedCek, "base64");

  const aad = buildPackAad({
    formatVersion: envelope.formatVersion,
    packId: envelope.packId,
    licenseId: envelope.licenseId,
    algorithms: envelope.algorithms,
  });

  let kPw: Buffer | undefined;
  let kek: Buffer | undefined;
  let cek: Buffer | undefined;

  try {
    if (envelope.formatVersion === PROTECTED_PACK_V2_FORMAT_VERSION) {
      if (envelope.algorithms.kdf !== "NONE") {
        throw new DomainError("bad_request", "Invalid KDF for Protected Pack v2.");
      }
      kek = deriveKeyEncryptionKeyV2(sServer, envelope.packId);
    } else {
      if (envelope.algorithms.kdf !== "PBKDF2-SHA256") {
        throw new DomainError("bad_request", "Invalid KDF for Protected Pack v1.");
      }
      if (!password || password.length < 1) {
        throw new DomainError("bad_request", "رمز عبور بسته نمی‌تواند خالی باشد.");
      }
      kPw = derivePasswordKey(
        password,
        salt,
        envelope.algorithms.kdfIterations,
      );
      kek = deriveKeyEncryptionKey(kPw, sServer, envelope.packId);
    }

    const cekDecipher = createDecipheriv("aes-256-gcm", kek, cekIv);
    cekDecipher.setAAD(aad);
    cekDecipher.setAuthTag(cekAuthTag);
    cek = Buffer.concat([cekDecipher.update(encryptedCek), cekDecipher.final()]);

    const contentDecipher = createDecipheriv("aes-256-gcm", cek, contentIv);
    contentDecipher.setAAD(aad);
    contentDecipher.setAuthTag(contentAuthTag);
    const plaintext = Buffer.concat([
      contentDecipher.update(ciphertext),
      contentDecipher.final(),
    ]);
    return plaintext.toString("utf8");
  } finally {
    kPw?.fill(0);
    kek?.fill(0);
    cek?.fill(0);
  }
}

// ---------------------------------------------------------------------------
// Phase 2: ECDSA P-256 Signed License Grant (Offline Verification & Key Rotation)
// ---------------------------------------------------------------------------

export const PROTECTED_PACK_OFFLINE_CHECKIN_MAX_DAYS = 30 as const;
export const PROTECTED_PACK_OFFLINE_CHECKIN_MAX_MS =
  PROTECTED_PACK_OFFLINE_CHECKIN_MAX_DAYS * 24 * 60 * 60 * 1000;

export type ProtectedPackAccessType = "permanent" | "subscription";

export interface ProtectedPackSignedGrantPayload {
  keyId: string;
  licenseId: string;
  packId: string;
  userId: string;
  devicePublicKeySign: string;
  accessType: ProtectedPackAccessType;
  expiresAt: string | null;
  licenseGeneration: number;
  issuedAt: string;
  lastValidatedAt: string;
  /**
   * `null` for truly permanent licenses (no periodic online check-in required).
   * For subscription licenses: `min(lastValidatedAt + 30 days, expiresAt)` UTC ISO-8601.
   */
  offlineValidUntil: string | null;
}

export interface ProtectedPackSignedGrant {
  keyId: string;
  payload: ProtectedPackSignedGrantPayload;
  signature: string;
}

export interface ProtectedPackGrantSigningConfig {
  privateKeyPem?: string;
  keyId?: string;
}

/**
 * Deterministic canonical JSON payload for ECDSA P-256 signed license grants.
 * Keys are strictly ordered alphabetically so server and browser produce identical bytes.
 */
export function buildCanonicalSignedGrantPayload(
  payload: ProtectedPackSignedGrantPayload,
): string {
  return JSON.stringify({
    accessType: payload.accessType,
    devicePublicKeySign: payload.devicePublicKeySign,
    expiresAt: payload.expiresAt,
    issuedAt: payload.issuedAt,
    keyId: payload.keyId,
    lastValidatedAt: payload.lastValidatedAt,
    licenseGeneration: payload.licenseGeneration,
    licenseId: payload.licenseId,
    offlineValidUntil: payload.offlineValidUntil,
    packId: payload.packId,
    userId: payload.userId,
  });
}

/**
 * Computes `offlineValidUntil`:
 * - For `permanent` licenses: returns `null` (unlimited offline usage; no periodic check-in required).
 * - For `subscription` licenses: returns `min(lastValidatedAt + 30 days, expiresAt)` in UTC ISO-8601.
 */
export function computeOfflineValidUntil(
  lastValidatedAtIso: string,
  expiresAtIso: string | null,
  accessType?: ProtectedPackAccessType,
): string | null {
  const validatedMs = Date.parse(lastValidatedAtIso);
  if (!Number.isFinite(validatedMs)) {
    throw new DomainError("bad_request", "زمان اعتبارسنجی مجوز نامعتبر است.");
  }
  if (accessType === "permanent" || (accessType === undefined && !expiresAtIso)) {
    return null;
  }
  const checkinCapMs = validatedMs + PROTECTED_PACK_OFFLINE_CHECKIN_MAX_MS;
  if (!expiresAtIso) {
    return new Date(checkinCapMs).toISOString();
  }
  const expiresMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expiresMs)) {
    throw new DomainError("bad_request", "تاریخ انقضای مجوز نامعتبر است.");
  }
  return new Date(Math.min(checkinCapMs, expiresMs)).toISOString();
}

/**
 * Resolves the dedicated ECDSA P-256 grant signing private key.
 * Strictly separate from ENCRYPTION_KEY. Fails closed when missing or invalid.
 */
export function resolveGrantSigningPrivateKey(
  config?: ProtectedPackGrantSigningConfig,
): { privateKeyPem: string; keyId: string } {
  const rawKey =
    config?.privateKeyPem ??
    process.env.PROTECTED_PACK_GRANT_SIGNING_PRIVATE_KEY;
  if (!rawKey || !rawKey.trim()) {
    throw new DomainError(
      "internal_error",
      "کلید امضای مجوز (PROTECTED_PACK_GRANT_SIGNING_PRIVATE_KEY) پیکربندی نشده است.",
    );
  }
  const normalizedPem = rawKey.trim().replace(/\\n/g, "\n");
  const keyObj = createPrivateKey(normalizedPem);
  if (
    keyObj.asymmetricKeyType !== "ec" ||
    keyObj.asymmetricKeyDetails?.namedCurve !== "prime256v1"
  ) {
    throw new DomainError(
      "internal_error",
      "کلید امضای مجوز باید از نوع ECDSA P-256 باشد.",
    );
  }
  const keyId =
    (config?.keyId ?? process.env.PROTECTED_PACK_GRANT_SIGNING_KEY_ID ?? "v1")
      .trim() || "v1";
  return { privateKeyPem: normalizedPem, keyId };
}

export function deriveGrantPublicKeySpkiPem(privateKeyPem: string): string {
  const keyObj = createPublicKey(createPrivateKey(privateKeyPem));
  return keyObj.export({ type: "spki", format: "pem" }).toString();
}

/**
 * Signs a license grant payload using the server's dedicated ECDSA P-256 private key.
 * Output signature is base64-encoded IEEE P1363 (compatible directly with WebCrypto).
 */
export function signLicenseGrant(input: {
  licenseId: string;
  packId: string;
  userId: string;
  devicePublicKeySign: string;
  accessType: ProtectedPackAccessType;
  expiresAt: string | null;
  licenseGeneration: number;
  now?: Date;
  signingConfig?: ProtectedPackGrantSigningConfig;
}): ProtectedPackSignedGrant {
  const { privateKeyPem, keyId } = resolveGrantSigningPrivateKey(
    input.signingConfig,
  );
  const nowIso = (input.now ?? new Date()).toISOString();
  const offlineValidUntil = computeOfflineValidUntil(
    nowIso,
    input.expiresAt,
    input.accessType,
  );

  const payload: ProtectedPackSignedGrantPayload = {
    keyId,
    licenseId: input.licenseId,
    packId: input.packId,
    userId: input.userId,
    devicePublicKeySign: input.devicePublicKeySign.trim(),
    accessType: input.accessType,
    expiresAt: input.expiresAt,
    licenseGeneration: input.licenseGeneration,
    issuedAt: nowIso,
    lastValidatedAt: nowIso,
    offlineValidUntil,
  };

  const canonical = buildCanonicalSignedGrantPayload(payload);
  const signatureBytes = cryptoSign(
    "sha256",
    Buffer.from(canonical, "utf8"),
    { key: privateKeyPem, dsaEncoding: "ieee-p1363" },
  );

  return {
    keyId,
    payload,
    signature: signatureBytes.toString("base64"),
  };
}

/**
 * Verifies a signed license grant against a keyring (`keyId -> SPKI PEM`).
 * Supports smooth key rotation by allowing multiple trusted public keys simultaneously.
 */
export function verifyLicenseGrantServer(
  grant: ProtectedPackSignedGrant,
  publicKeyRing: Record<string, string>,
): boolean {
  const pubPem = publicKeyRing[grant.keyId];
  if (!pubPem || grant.payload.keyId !== grant.keyId) {
    return false;
  }
  try {
    const pubKey = createPublicKey(pubPem);
    const canonical = buildCanonicalSignedGrantPayload(grant.payload);
    const sigBytes = Buffer.from(grant.signature, "base64");
    return cryptoVerify(
      "sha256",
      Buffer.from(canonical, "utf8"),
      { key: pubKey, dsaEncoding: "ieee-p1363" },
      sigBytes,
    );
  } catch {
    return false;
  }
}
