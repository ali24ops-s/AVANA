/* eslint-disable no-secrets/no-secrets */

/**
 * Browser-safe & Node-safe Web Crypto + IndexedDB core for AVANA Protected Pack.
 * Single source of truth shared between @avana/web (Pack Viewer) and @avana/api.
 */

export const PROTECTED_PACK_FORMAT_VERSION = 1 as const;
export const PROTECTED_PACK_V2_FORMAT_VERSION = 2 as const;
export const PROTECTED_PACK_PROTOCOL_VERSION = 1 as const;
export const PROTECTED_PACK_PBKDF2_ITERATIONS = 600_000 as const;
export const PROTECTED_PACK_IDB_NAME = "avana_protected_packs_v1" as const;
export const PROTECTED_PACK_IDB_VERSION = 1 as const;
export const PROTECTED_PACK_IDB_STORE = "device_licenses" as const;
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

export interface WebCryptoKey {
  readonly type: string;
  readonly extractable: boolean;
  readonly usages: readonly string[];
}

export interface WebCryptoKeyPair {
  readonly publicKey: WebCryptoKey;
  readonly privateKey: WebCryptoKey;
}

export type WebCryptoBufferSource = ArrayBuffer | ArrayBufferView;

export interface WebSubtleCrypto {
  generateKey(
    algorithm: Record<string, unknown>,
    extractable: boolean,
    keyUsages: string[],
  ): Promise<WebCryptoKeyPair>;
  exportKey(format: "spki", key: WebCryptoKey): Promise<ArrayBuffer>;
  importKey(
    format: "raw",
    keyData: WebCryptoBufferSource,
    algorithm: string | Record<string, unknown>,
    extractable: boolean,
    keyUsages: string[],
  ): Promise<WebCryptoKey>;
  deriveBits(
    algorithm: Record<string, unknown>,
    baseKey: WebCryptoKey,
    length: number,
  ): Promise<ArrayBuffer>;
  deriveKey(
    algorithm: Record<string, unknown>,
    baseKey: WebCryptoKey,
    derivedKeyType: Record<string, unknown>,
    extractable: boolean,
    keyUsages: string[],
  ): Promise<WebCryptoKey>;
  sign(
    algorithm: Record<string, unknown>,
    key: WebCryptoKey,
    data: WebCryptoBufferSource,
  ): Promise<ArrayBuffer>;
  decrypt(
    algorithm: Record<string, unknown>,
    key: WebCryptoKey,
    data: WebCryptoBufferSource,
  ): Promise<ArrayBuffer>;
  wrapKey(
    format: "raw",
    key: WebCryptoKey,
    wrappingKey: WebCryptoKey,
    wrapAlgorithm: Record<string, unknown>,
  ): Promise<ArrayBuffer>;
  unwrapKey(
    format: "raw",
    wrappedKey: WebCryptoBufferSource,
    unwrappingKey: WebCryptoKey,
    unwrapAlgorithm: Record<string, unknown>,
    unwrappedKeyAlgorithm: Record<string, unknown>,
    extractable: boolean,
    keyUsages: string[],
  ): Promise<WebCryptoKey>;
}

export interface IdbRequestLike<T = unknown> {
  result: T;
  error: unknown;
  onsuccess: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export interface IdbObjectStoreLike {
  get(key: string): IdbRequestLike;
  put(value: unknown): IdbRequestLike;
  delete(key: string): IdbRequestLike;
  getAll?: () => IdbRequestLike<unknown[]>;
}

export interface IdbDatabaseLike {
  objectStoreNames: { contains(name: string): boolean };
  createObjectStore(name: string, options: { keyPath: string }): unknown;
  transaction(storeName: string, mode: "readonly" | "readwrite"): {
    objectStore(name: string): IdbObjectStoreLike;
  };
  close(): void;
}

export interface IdbOpenRequestLike extends IdbRequestLike<IdbDatabaseLike> {
  onupgradeneeded: ((ev: unknown) => void) | null;
}

export interface IdbFactoryLike {
  open(name: string, version?: number): IdbOpenRequestLike;
}

export type ProtectedPackClientActivationState =
  | "pending"
  | "challenge_received"
  | "activation_submitted"
  | "active"
  | "failed"
  | "revoked";

export interface ProtectedPackDeviceKeys {
  signKeyPair: WebCryptoKeyPair;
  wrapKeyPair: WebCryptoKeyPair;
  publicKeySignSpkiB64: string;
  publicKeyWrapSpkiB64: string;
}

export interface ProtectedPackStoredLicenseRecord {
  licenseId: string;
  packId: string;
  ownerUserId?: string | null;
  packTitle?: string | null;
  courseTitle?: string | null;
  deviceId: string | null;
  deviceLabel: string | null;
  status: ProtectedPackClientActivationState;
  createdAt: string;
  activatedAt: string | null;
  deviceSignPrivateKey: WebCryptoKey;
  deviceSignPublicKey?: WebCryptoKey;
  deviceWrapPrivateKey: WebCryptoKey;
  deviceWrapPublicKey: WebCryptoKey;
  publicKeySignSpkiB64?: string;
  publicKeyWrapSpkiB64?: string;
  wrappedCek: ArrayBuffer | null;
  wrappedServerShareB64?: string | null;
  encryptedEnvelope?: ProtectedPackEnvelope | null;
  pendingChallenge?: string | null;
  challengeExpiresAt?: string | null;
  challengeSignature?: string | null;
  pendingClaimMode?: ProtectedPackClaimMode | null;
  pendingLicenseGeneration?: number | null;
  pendingProtocolVersion?: number | null;
  pendingUserId?: string | null;
  lastError?: string | null;
  signedGrant?: SignedLicenseGrant | null;
  lastObservedTimestampMs?: number | null;
}

export type ProtectedPackAccessType = "permanent" | "subscription";

export interface SignedLicenseGrantPayload {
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
  /** `null` for permanent licenses (no periodic check-in required). */
  offlineValidUntil: string | null;
}

export interface SignedLicenseGrant {
  keyId: string;
  payload: SignedLicenseGrantPayload;
  signature: string;
}

export const PROTECTED_PACK_CLOCK_ROLLBACK_TOLERANCE_MS = 5 * 60 * 1000;

export function buildCanonicalSignedGrantPayload(
  payload: SignedLicenseGrantPayload,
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

export interface OfflineGrantValidationResult {
  valid: boolean;
  reason?:
    | "missing_grant"
    | "unknown_key_id"
    | "invalid_signature"
    | "license_mismatch"
    | "pack_mismatch"
    | "user_mismatch"
    | "device_mismatch"
    | "subscription_expired"
    | "offline_checkin_expired"
    | "clock_rollback";
}

function pemSpkiToDerBytes(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/-----BEGIN PUBLIC KEY-----/g, "")
    .replace(/-----END PUBLIC KEY-----/g, "")
    .replace(/\s+/g, "");
  return toArrayBuffer(base64ToUint8Array(clean));
}

/**
 * Verifies an ECDSA P-256 signed license grant offline using WebCrypto and a
 * multi-key rotation ring (`keyId -> SPKI PEM`).
 */
export async function verifySignedLicenseGrantOffline(params: {
  grant: SignedLicenseGrant | null | undefined;
  publicKeyRing: Record<string, string>;
  expectedLicenseId: string;
  expectedPackId: string;
  expectedUserId: string;
  expectedDevicePublicKeySign: string;
  minLicenseGeneration?: number;
  lastObservedTimestampMs?: number | null;
  nowMs?: number;
  subtle?: WebSubtleCrypto & {
    importKey(
      format: "spki" | "raw",
      keyData: WebCryptoBufferSource,
      algorithm: string | Record<string, unknown>,
      extractable: boolean,
      keyUsages: string[],
    ): Promise<WebCryptoKey>;
    verify(
      algorithm: Record<string, unknown>,
      key: WebCryptoKey,
      signature: WebCryptoBufferSource,
      data: WebCryptoBufferSource,
    ): Promise<boolean>;
  };
}): Promise<OfflineGrantValidationResult> {
  const { grant } = params;
  if (!grant || !grant.payload || !grant.signature || !grant.keyId) {
    return { valid: false, reason: "missing_grant" };
  }
  const pem = params.publicKeyRing[grant.keyId];
  if (!pem || grant.payload.keyId !== grant.keyId) {
    return { valid: false, reason: "unknown_key_id" };
  }
  if (grant.payload.licenseId !== params.expectedLicenseId) {
    return { valid: false, reason: "license_mismatch" };
  }
  if (grant.payload.packId !== params.expectedPackId) {
    return { valid: false, reason: "pack_mismatch" };
  }
  if (grant.payload.userId !== params.expectedUserId) {
    return { valid: false, reason: "user_mismatch" };
  }
  if (
    grant.payload.devicePublicKeySign.trim() !==
    params.expectedDevicePublicKeySign.trim()
  ) {
    return { valid: false, reason: "device_mismatch" };
  }
  if (
    params.minLicenseGeneration !== undefined &&
    grant.payload.licenseGeneration < params.minLicenseGeneration
  ) {
    return { valid: false, reason: "license_mismatch" };
  }

  const subtle =
    params.subtle ??
    (getDefaultSubtle() as unknown as NonNullable<typeof params.subtle>);
  try {
    const key = await subtle.importKey(
      "spki",
      pemSpkiToDerBytes(pem),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const canonical = buildCanonicalSignedGrantPayload(grant.payload);
    const ok = await subtle.verify(
      { name: "ECDSA", hash: { name: "SHA-256" } },
      key,
      toArrayBuffer(base64ToUint8Array(grant.signature)),
      toArrayBuffer(new TextEncoder().encode(canonical)),
    );
    if (!ok) {
      return { valid: false, reason: "invalid_signature" };
    }
  } catch {
    return { valid: false, reason: "invalid_signature" };
  }

  const nowMs = params.nowMs ?? Date.now();
  const lastObserved = params.lastObservedTimestampMs ?? null;
  if (
    typeof lastObserved === "number" &&
    Number.isFinite(lastObserved) &&
    nowMs < lastObserved - PROTECTED_PACK_CLOCK_ROLLBACK_TOLERANCE_MS
  ) {
    return { valid: false, reason: "clock_rollback" };
  }

  if (grant.payload.accessType === "subscription") {
    const expMs = grant.payload.expiresAt
      ? Date.parse(grant.payload.expiresAt)
      : NaN;
    if (!Number.isFinite(expMs) || nowMs > expMs) {
      return { valid: false, reason: "subscription_expired" };
    }
    const offlineUntilMs = grant.payload.offlineValidUntil
      ? Date.parse(grant.payload.offlineValidUntil)
      : NaN;
    if (!Number.isFinite(offlineUntilMs) || nowMs > offlineUntilMs) {
      return { valid: false, reason: "offline_checkin_expired" };
    }
  } else if (grant.payload.offlineValidUntil !== null) {
    const offlineUntilMs = Date.parse(grant.payload.offlineValidUntil);
    if (!Number.isFinite(offlineUntilMs) || nowMs > offlineUntilMs) {
      return { valid: false, reason: "offline_checkin_expired" };
    }
  }

  return { valid: true };
}

export interface ActivationChallengeResponse {
  licenseId: string;
  challenge: string;
  expiresAt: string;
  claimMode?: ProtectedPackClaimMode;
  licenseGeneration?: number;
  protocolVersion?: number;
  userId?: string;
}

export interface ActivationGrantPayload {
  licenseId: string;
  packId: string;
  deviceId: string;
  deviceLabel?: string | null;
  wrappedServerShareB64: string;
}

export interface ActivationTransport {
  requestChallenge(input: {
    licenseId: string;
    publicKeySign: string;
    publicKeyWrap: string;
  }): Promise<ActivationChallengeResponse>;

  submitActivation(input: {
    licenseId: string;
    publicKeySign: string;
    publicKeyWrap: string;
    challenge: string;
    challengeSignature: string;
    claimProof?: string;
  }): Promise<ActivationGrantPayload>;
}

export interface ClientClaimProofParams {
  challenge: string;
  licenseGeneration: number;
  licenseId: string;
  protocolVersion: number;
  publicKeySign: string;
  publicKeyWrap: string;
  userId: string;
}

export function buildClientClaimProofPayload(
  params: ClientClaimProofParams,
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

/**
 * Computes Protocol B `claimProof` locally via WebCrypto without ever sending
 * the pack password or K_pw to the server:
 *   K_pw = PBKDF2-SHA256(password, envelope.salt, envelope.algorithms.kdfIterations)
 *   V_key = HKDF-SHA256(K_pw, envelope.packId, "avana-protected-pack-v1-claim-verifier")
 *   claimProof = HMAC-SHA256(V_key, canonicalPayload)
 */
export async function computeClientClaimProof(
  envelope: ProtectedPackEnvelope,
  password: string,
  params: ClientClaimProofParams,
  subtle: WebSubtleCrypto = getDefaultSubtle(),
): Promise<string> {
  const encoder = new TextEncoder();
  const saltBytes = toArrayBuffer(base64ToUint8Array(envelope.salt));
  const passwordKey = await subtle.importKey(
    "raw",
    toArrayBuffer(encoder.encode(password)),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const kPwBits = await subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations: envelope.algorithms.kdfIterations,
      hash: "SHA-256",
    },
    passwordKey,
    256,
  );
  const kPwBytes = new Uint8Array(kPwBits);
  try {
    const hkdfKey = await subtle.importKey(
      "raw",
      toArrayBuffer(kPwBytes),
      "HKDF",
      false,
      ["deriveKey"],
    );
    const verifierKey = await subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: toArrayBuffer(encoder.encode(envelope.packId)),
        info: toArrayBuffer(
          encoder.encode(PROTECTED_PACK_CLAIM_VERIFIER_HKDF_INFO),
        ),
      },
      hkdfKey,
      { name: "HMAC", hash: "SHA-256", length: 256 },
      false,
      ["sign"],
    );
    const canonical = buildClientClaimProofPayload(params);
    const macBuf = await subtle.sign(
      { name: "HMAC" },
      verifierKey,
      toArrayBuffer(encoder.encode(canonical)),
    );
    return arrayBufferToBase64(macBuf);
  } finally {
    kPwBytes.fill(0);
  }
}

export function arrayBufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.byteLength + b.byteLength);
  out.set(a, 0);
  out.set(b, a.byteLength);
  return out;
}

function getDefaultSubtle(): WebSubtleCrypto {
  return globalThis.crypto.subtle as unknown as WebSubtleCrypto;
}

export function buildClientPackAad(envelope: ProtectedPackEnvelope): Uint8Array {
  const canonical = JSON.stringify({
    formatVersion: envelope.formatVersion,
    packId: envelope.packId,
    licenseId: envelope.licenseId,
    cipher: envelope.algorithms.cipher,
    kdf: envelope.algorithms.kdf,
    kdfIterations: envelope.algorithms.kdfIterations,
    keyCombine: envelope.algorithms.keyCombine,
  });
  return new TextEncoder().encode(canonical);
}

export async function generateDeviceKeyPairs(
  subtle: WebSubtleCrypto = getDefaultSubtle(),
): Promise<ProtectedPackDeviceKeys> {
  const signKeyPair = await subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"],
  );

  const wrapKeyPair = await subtle.generateKey(
    {
      name: "RSA-OAEP",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    false,
    ["wrapKey", "unwrapKey", "decrypt"],
  );

  const signSpki = await subtle.exportKey("spki", signKeyPair.publicKey);
  const wrapSpki = await subtle.exportKey("spki", wrapKeyPair.publicKey);

  return {
    signKeyPair,
    wrapKeyPair,
    publicKeySignSpkiB64: arrayBufferToBase64(signSpki),
    publicKeyWrapSpkiB64: arrayBufferToBase64(wrapSpki),
  };
}

export function serializeChallengePayload(params: {
  challenge: string;
  licenseId: string;
  publicKeyWrapSpkiB64: string;
}): string {
  const challenge = params.challenge.trim();
  const licenseId = params.licenseId.trim();
  const publicKeyWrap = params.publicKeyWrapSpkiB64.trim();

  if (!challenge || !licenseId || !publicKeyWrap) {
    throw new Error("اطلاعات چالش فعالسازی ناقص است.");
  }

  return JSON.stringify({
    challenge,
    licenseId,
    publicKeyWrap,
  });
}

export function isChallengeExpired(
  expiresAt: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!expiresAt) return true;
  const parsed = Date.parse(expiresAt);
  if (Number.isNaN(parsed)) return true;
  return parsed <= nowMs;
}

export async function signActivationChallenge(
  input: {
    challenge: string;
    licenseId: string;
    publicKeyWrapSpkiB64: string;
    expiresAt?: string;
  },
  deviceSignPrivateKey: WebCryptoKey,
  subtle: WebSubtleCrypto = getDefaultSubtle(),
): Promise<string> {
  if (input.expiresAt !== undefined && isChallengeExpired(input.expiresAt)) {
    throw new Error("چالش فعالسازی منقضی شده است.");
  }
  if (deviceSignPrivateKey.extractable) {
    throw new Error("کلید خصوصی دستگاه نباید قابل استخراج باشد.");
  }
  const serialized = serializeChallengePayload(input);
  const data = new TextEncoder().encode(serialized);
  const sig = await subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    deviceSignPrivateKey,
    toArrayBuffer(data),
  );
  return arrayBufferToBase64(sig);
}

export async function decryptContentWithCek(params: {
  envelope: ProtectedPackEnvelope;
  cekKey: WebCryptoKey;
  subtle?: WebSubtleCrypto;
}): Promise<string> {
  const subtle = params.subtle ?? getDefaultSubtle();
  const { envelope, cekKey } = params;

  const contentIv = base64ToUint8Array(envelope.contentIv);
  const contentCipherAndTag = concatBytes(
    base64ToUint8Array(envelope.ciphertext),
    base64ToUint8Array(envelope.contentAuthTag),
  );
  const aad = buildClientPackAad(envelope);

  const plainBuf = await subtle.decrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(contentIv),
      additionalData: toArrayBuffer(aad),
      tagLength: 128,
    },
    cekKey,
    toArrayBuffer(contentCipherAndTag),
  );

  return new TextDecoder().decode(plainBuf);
}

export async function activateAndWrapCekForDevice(params: {
  envelope: ProtectedPackEnvelope;
  password?: string;
  serverShareBytes: Uint8Array;
  deviceWrapPublicKey: WebCryptoKey;
  subtle?: WebSubtleCrypto;
}): Promise<{ wrappedCek: ArrayBuffer; plaintextJson: string }> {
  const subtle = params.subtle ?? getDefaultSubtle();
  const { envelope, password, serverShareBytes, deviceWrapPublicKey } = params;

  if (serverShareBytes.byteLength !== 32) {
    throw new Error("کلید اشتراک سرور نامعتبر است.");
  }

  const cekIv = base64ToUint8Array(envelope.cekIv);
  const cekCipherAndTag = concatBytes(
    base64ToUint8Array(envelope.encryptedCek),
    base64ToUint8Array(envelope.cekAuthTag),
  );
  const aad = buildClientPackAad(envelope);

  let kek: WebCryptoKey;
  if (envelope.formatVersion === PROTECTED_PACK_V2_FORMAT_VERSION) {
    if (envelope.algorithms.kdf !== "NONE") {
      throw new Error("ساختار رمزنگاری بسته محافظت‌شده نامعتبر است.");
    }
    const hkdfKey = await subtle.importKey(
      "raw",
      toArrayBuffer(serverShareBytes),
      "HKDF",
      false,
      ["deriveKey"],
    );
    kek = await subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: toArrayBuffer(new TextEncoder().encode(envelope.packId)),
        info: toArrayBuffer(new TextEncoder().encode(PROTECTED_PACK_V2_HKDF_INFO)),
      },
      hkdfKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"],
    );
  } else {
    if (envelope.algorithms.kdf !== "PBKDF2-SHA256") {
      throw new Error("ساختار رمزنگاری بسته محافظت‌شده نامعتبر است.");
    }
    if (!password || password.length < 1) {
      throw new Error("رمز عبور بسته نمی‌تواند خالی باشد.");
    }

    const salt = base64ToUint8Array(envelope.salt);
    const pwBytes = new TextEncoder().encode(password);
    const basePwKey = await subtle.importKey("raw", toArrayBuffer(pwBytes), "PBKDF2", false, [
      "deriveBits",
    ]);
    pwBytes.fill(0);

    const kPwBits = await subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: toArrayBuffer(salt),
        iterations: envelope.algorithms.kdfIterations,
        hash: "SHA-256",
      },
      basePwKey,
      256,
    );

    const kPwBytes = new Uint8Array(kPwBits);
    const ikm = concatBytes(kPwBytes, serverShareBytes);
    kPwBytes.fill(0);

    const hkdfKey = await subtle.importKey("raw", toArrayBuffer(ikm), "HKDF", false, [
      "deriveKey",
    ]);
    ikm.fill(0);

    kek = await subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: toArrayBuffer(new TextEncoder().encode(envelope.packId)),
        info: toArrayBuffer(new TextEncoder().encode(PROTECTED_PACK_HKDF_INFO)),
      },
      hkdfKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"],
    );
  }

  const cekRawBuf = await subtle.decrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(cekIv),
      additionalData: toArrayBuffer(aad),
      tagLength: 128,
    },
    kek,
    toArrayBuffer(cekCipherAndTag),
  );

  const cekRawBytes = new Uint8Array(cekRawBuf);
  try {
    const transientCek = await subtle.importKey(
      "raw",
      toArrayBuffer(cekRawBytes),
      { name: "AES-GCM", length: 256 },
      true,
      ["decrypt"],
    );

    const wrappedCek = await subtle.wrapKey(
      "raw",
      transientCek,
      deviceWrapPublicKey,
      { name: "RSA-OAEP" },
    );

    const nonExtractableCek = await subtle.importKey(
      "raw",
      toArrayBuffer(cekRawBytes),
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"],
    );

    const plaintextJson = await decryptContentWithCek({
      envelope,
      cekKey: nonExtractableCek,
      subtle,
    });

    return { wrappedCek, plaintextJson };
  } finally {
    cekRawBytes.fill(0);
  }
}

export async function unlockOfflineWithDeviceKey(params: {
  envelope: ProtectedPackEnvelope;
  wrappedCek: ArrayBuffer;
  deviceWrapPrivateKey: WebCryptoKey;
  subtle?: WebSubtleCrypto;
}): Promise<string> {
  const subtle = params.subtle ?? getDefaultSubtle();

  if (params.deviceWrapPrivateKey.extractable) {
    throw new Error("کلید خصوصی دستگاه نباید قابل استخراج باشد.");
  }

  const cekKey = await subtle.unwrapKey(
    "raw",
    params.wrappedCek,
    params.deviceWrapPrivateKey,
    { name: "RSA-OAEP" },
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );

  return decryptContentWithCek({
    envelope: params.envelope,
    cekKey,
    subtle,
  });
}

export async function unwrapServerShareWithDeviceKey(params: {
  wrappedServerShareB64: string;
  deviceWrapPrivateKey: WebCryptoKey;
  subtle?: WebSubtleCrypto;
}): Promise<Uint8Array> {
  const subtle = params.subtle ?? getDefaultSubtle();
  const wrappedBytes = base64ToUint8Array(params.wrappedServerShareB64);
  const decrypted = await subtle.decrypt(
    { name: "RSA-OAEP" },
    params.deviceWrapPrivateKey,
    toArrayBuffer(wrappedBytes),
  );
  return new Uint8Array(decrypted);
}

export class ProtectedPackIndexedDbStore {
  constructor(private readonly idbFactory: IdbFactoryLike) {}

  private openDb(): Promise<IdbDatabaseLike> {
    return new Promise((resolve, reject) => {
      const req = this.idbFactory.open(
        PROTECTED_PACK_IDB_NAME,
        PROTECTED_PACK_IDB_VERSION,
      );
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PROTECTED_PACK_IDB_STORE)) {
          db.createObjectStore(PROTECTED_PACK_IDB_STORE, {
            keyPath: "licenseId",
          });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () =>
        reject(req.error ?? new Error("خطا در بازکردن حافظه امن مرورگر (IndexedDB)."));
    });
  }

  async getLicenseRecord(
    licenseId: string,
  ): Promise<ProtectedPackStoredLicenseRecord | null> {
    const db = await this.openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(PROTECTED_PACK_IDB_STORE, "readonly");
        const store = tx.objectStore(PROTECTED_PACK_IDB_STORE);
        const req = store.get(licenseId);
        req.onsuccess = () =>
          resolve((req.result as ProtectedPackStoredLicenseRecord | undefined) ?? null);
        req.onerror = () =>
          reject(req.error ?? new Error("خطا در خواندن اطلاعات دستگاه."));
      });
    } finally {
      db.close();
    }
  }

  async saveLicenseRecord(
    record: ProtectedPackStoredLicenseRecord,
  ): Promise<void> {
    const db = await this.openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(PROTECTED_PACK_IDB_STORE, "readwrite");
        const store = tx.objectStore(PROTECTED_PACK_IDB_STORE);
        const req = store.put(record);
        req.onsuccess = () => resolve();
        req.onerror = () =>
          reject(req.error ?? new Error("خطا در ذخیره اطلاعات دستگاه."));
      });
    } finally {
      db.close();
    }
  }

  async deleteLicenseRecord(licenseId: string): Promise<void> {
    const db = await this.openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(PROTECTED_PACK_IDB_STORE, "readwrite");
        const store = tx.objectStore(PROTECTED_PACK_IDB_STORE);
        const req = store.delete(licenseId);
        req.onsuccess = () => resolve();
        req.onerror = () =>
          reject(req.error ?? new Error("خطا در حذف اطلاعات دستگاه."));
      });
    } finally {
      db.close();
    }
  }

  async listLicenseRecords(): Promise<ProtectedPackStoredLicenseRecord[]> {
    const db = await this.openDb();
    try {
      return await new Promise<ProtectedPackStoredLicenseRecord[]>((resolve, reject) => {
        const tx = db.transaction(PROTECTED_PACK_IDB_STORE, "readonly");
        const store = tx.objectStore(PROTECTED_PACK_IDB_STORE);
        if (typeof store.getAll !== "function") {
          resolve([]);
          return;
        }
        const req = store.getAll();
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? req.result : [];
          resolve(rows as ProtectedPackStoredLicenseRecord[]);
        };
        req.onerror = () =>
          reject(req.error ?? new Error("خطا در خواندن فهرست بسته‌های دستگاه."));
      });
    } finally {
      db.close();
    }
  }
}

const RESUMABLE_ACTIVATION_STATES = new Set<ProtectedPackClientActivationState>([
  "pending",
  "challenge_received",
  "activation_submitted",
  "failed",
]);

export async function getOrCreatePendingDeviceRecord(params: {
  idbStore: ProtectedPackIndexedDbStore;
  licenseId: string;
  packId: string;
  ownerUserId?: string | null;
  encryptedEnvelope?: ProtectedPackEnvelope | null;
  subtle?: WebSubtleCrypto;
}): Promise<ProtectedPackStoredLicenseRecord> {
  const subtle = params.subtle ?? getDefaultSubtle();
  const existing = await params.idbStore.getLicenseRecord(params.licenseId);

  if (existing) {
    if (existing.licenseId !== params.licenseId) {
      throw new Error("عدم تطابق شناسه لایسنس در حافظه دستگاه.");
    }
    if (
      params.ownerUserId &&
      existing.ownerUserId &&
      existing.ownerUserId !== params.ownerUserId
    ) {
      throw new Error("این بسته متعلق به حساب کاربری دیگری است.");
    }
    if (
      !existing.deviceSignPrivateKey ||
      !existing.deviceWrapPrivateKey ||
      existing.deviceSignPrivateKey.extractable ||
      existing.deviceWrapPrivateKey.extractable
    ) {
      throw new Error("کلیدهای خصوصی دستگاه نامعتبر یا آسیب‌دیده هستند.");
    }
    if (
      existing.status === "active" ||
      RESUMABLE_ACTIVATION_STATES.has(existing.status)
    ) {
      if (!existing.publicKeySignSpkiB64 && existing.deviceSignPublicKey) {
        const signSpki = await subtle.exportKey(
          "spki",
          existing.deviceSignPublicKey,
        );
        existing.publicKeySignSpkiB64 = arrayBufferToBase64(signSpki);
      }
      if (!existing.publicKeyWrapSpkiB64) {
        const wrapSpki = await subtle.exportKey(
          "spki",
          existing.deviceWrapPublicKey,
        );
        existing.publicKeyWrapSpkiB64 = arrayBufferToBase64(wrapSpki);
      }
      let dirty = false;
      if (params.encryptedEnvelope && !existing.encryptedEnvelope) {
        existing.encryptedEnvelope = params.encryptedEnvelope;
        dirty = true;
      }
      if (params.ownerUserId && !existing.ownerUserId) {
        existing.ownerUserId = params.ownerUserId;
        dirty = true;
      }
      if (dirty) {
        await params.idbStore.saveLicenseRecord(existing);
      }
      return existing;
    }
  }

  const keys = await generateDeviceKeyPairs(subtle);
  const pendingRecord: ProtectedPackStoredLicenseRecord = {
    licenseId: params.licenseId,
    packId: params.packId,
    ownerUserId: params.ownerUserId ?? null,
    deviceId: null,
    deviceLabel: null,
    status: "pending",
    createdAt: new Date().toISOString(),
    activatedAt: null,
    deviceSignPrivateKey: keys.signKeyPair.privateKey,
    deviceSignPublicKey: keys.signKeyPair.publicKey,
    deviceWrapPrivateKey: keys.wrapKeyPair.privateKey,
    deviceWrapPublicKey: keys.wrapKeyPair.publicKey,
    publicKeySignSpkiB64: keys.publicKeySignSpkiB64,
    publicKeyWrapSpkiB64: keys.publicKeyWrapSpkiB64,
    wrappedCek: null,
    encryptedEnvelope: params.encryptedEnvelope ?? null,
    pendingChallenge: null,
    challengeExpiresAt: null,
    challengeSignature: null,
    lastError: null,
  };

  await params.idbStore.saveLicenseRecord(pendingRecord);
  return pendingRecord;
}

const inFlightActivations = new Map<
  string,
  Promise<{ record: ProtectedPackStoredLicenseRecord; plaintextJson: string }>
>();

function isRevokedLicenseError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { message?: unknown };
  if (typeof e.message !== "string") return false;
  const lower = e.message.toLowerCase();
  return lower.includes("revoked") || lower.includes("لغو");
}

function validateChallengeResponse(
  res: unknown,
  expectedLicenseId: string,
): ActivationChallengeResponse {
  if (!res || typeof res !== "object") {
    throw new Error("پاسخ چالش دریافت‌شده از سرور نامعتبر است.");
  }
  const obj = res as Partial<ActivationChallengeResponse>;
  if (typeof obj.licenseId !== "string" || obj.licenseId !== expectedLicenseId) {
    throw new Error("شناسه لایسنس چالش با بسته مطابقت ندارد.");
  }
  if (typeof obj.challenge !== "string" || !obj.challenge.trim()) {
    throw new Error("پاسخ چالش دریافت‌شده از سرور ناقص است.");
  }
  if (typeof obj.expiresAt !== "string" || isChallengeExpired(obj.expiresAt)) {
    throw new Error("چالش دریافت‌شده از سرور منقضی است.");
  }
  return {
    licenseId: obj.licenseId,
    challenge: obj.challenge,
    expiresAt: obj.expiresAt,
  };
}

function validateActivationGrant(
  grant: unknown,
  expectedLicenseId: string,
  expectedPackId: string,
): ActivationGrantPayload {
  if (!grant || typeof grant !== "object") {
    throw new Error("پاسخ فعالسازی دریافت‌شده از سرور نامعتبر است.");
  }
  const obj = grant as Partial<ActivationGrantPayload>;
  if (
    obj.licenseId !== expectedLicenseId ||
    obj.packId !== expectedPackId ||
    typeof obj.deviceId !== "string" ||
    !obj.deviceId.trim() ||
    typeof obj.wrappedServerShareB64 !== "string" ||
    !obj.wrappedServerShareB64.trim()
  ) {
    throw new Error("اطلاعات لایسنس در مجوز دریافتی نامعتبر است.");
  }
  return {
    licenseId: obj.licenseId,
    packId: obj.packId,
    deviceId: obj.deviceId,
    deviceLabel: obj.deviceLabel ?? null,
    wrappedServerShareB64: obj.wrappedServerShareB64,
  };
}

export function runClientActivationFlow(params: {
  envelope: ProtectedPackEnvelope;
  /**
   * Optional independent recipient license ID (`L_B`) when activating a shared
   * Protected Pack HTML whose embedded envelope retains the source `licenseId` (`L_A`)
   * for AES-256-GCM AAD verification.
   */
  licenseIdOverride?: string;
  password?: string;
  ownerUserId?: string | null;
  idbStore: ProtectedPackIndexedDbStore;
  transport: ActivationTransport;
  subtle?: WebSubtleCrypto;
}): Promise<{
  record: ProtectedPackStoredLicenseRecord;
  plaintextJson: string;
}> {
  const activeLicenseId = params.licenseIdOverride ?? params.envelope.licenseId;
  const existing = inFlightActivations.get(activeLicenseId);
  if (existing) {
    return existing;
  }
  const promise = executeClientActivationFlow(params).finally(() => {
    inFlightActivations.delete(activeLicenseId);
  });
  inFlightActivations.set(activeLicenseId, promise);
  return promise;
}

async function executeClientActivationFlow(params: {
  envelope: ProtectedPackEnvelope;
  licenseIdOverride?: string;
  password?: string;
  ownerUserId?: string | null;
  idbStore: ProtectedPackIndexedDbStore;
  transport: ActivationTransport;
  subtle?: WebSubtleCrypto;
}): Promise<{
  record: ProtectedPackStoredLicenseRecord;
  plaintextJson: string;
}> {
  const subtle = params.subtle ?? getDefaultSubtle();
  const { envelope, password, idbStore, transport } = params;
  const activeLicenseId = params.licenseIdOverride ?? envelope.licenseId;

  let record = await getOrCreatePendingDeviceRecord({
    idbStore,
    licenseId: activeLicenseId,
    packId: envelope.packId,
    ownerUserId: params.ownerUserId ?? null,
    encryptedEnvelope: envelope,
    subtle,
  });

  if (record.status === "revoked") {
    throw new Error("این لایسنس یا دستگاه غیرفعال شده است.");
  }

  if (record.status === "active" && record.wrappedCek) {
    const plaintextJson = await unlockOfflineWithDeviceKey({
      envelope,
      wrappedCek: record.wrappedCek,
      deviceWrapPrivateKey: record.deviceWrapPrivateKey,
      subtle,
    });
    return { record, plaintextJson };
  }

  const publicKeySign = record.publicKeySignSpkiB64 ?? "";
  const publicKeyWrap = record.publicKeyWrapSpkiB64 ?? "";
  if (!publicKeySign || !publicKeyWrap) {
    throw new Error("کلیدهای عمومی دستگاه در دسترس نیستند.");
  }

  if (!record.wrappedServerShareB64) {
    let challenge = record.pendingChallenge ?? null;
    let expiresAt = record.challengeExpiresAt ?? null;
    if (!challenge || isChallengeExpired(expiresAt)) {
      try {
        const rawChallengeRes = await transport.requestChallenge({
          licenseId: activeLicenseId,
          publicKeySign,
          publicKeyWrap,
        });
        const challengeRes = validateChallengeResponse(
          rawChallengeRes,
          activeLicenseId,
        );
        challenge = challengeRes.challenge;
        expiresAt = challengeRes.expiresAt;
        const challengeUserId =
          typeof rawChallengeRes.userId === "string"
            ? rawChallengeRes.userId
            : null;
        if (
          record.ownerUserId &&
          challengeUserId &&
          record.ownerUserId !== challengeUserId
        ) {
          throw new Error("این بسته متعلق به حساب کاربری دیگری است.");
        }
        record = {
          ...record,
          ownerUserId:
            record.ownerUserId ?? params.ownerUserId ?? challengeUserId ?? null,
          status: "challenge_received",
          pendingChallenge: challenge,
          challengeExpiresAt: expiresAt,
          challengeSignature: null,
          pendingClaimMode: rawChallengeRes.claimMode ?? null,
          pendingLicenseGeneration:
            typeof rawChallengeRes.licenseGeneration === "number"
              ? rawChallengeRes.licenseGeneration
              : null,
          pendingProtocolVersion:
            typeof rawChallengeRes.protocolVersion === "number"
              ? rawChallengeRes.protocolVersion
              : null,
          pendingUserId: challengeUserId,
          lastError: null,
        };
        await idbStore.saveLicenseRecord(record);
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : "خطا در دریافت چالش فعالسازی.";
        record = {
          ...record,
          status: isRevokedLicenseError(err) ? "revoked" : "failed",
          lastError: msg,
        };
        await idbStore.saveLicenseRecord(record);
        throw err;
      }
    }

    let grant: ActivationGrantPayload;
    try {
      const signature = await signActivationChallenge(
        {
          challenge,
          licenseId: activeLicenseId,
          publicKeyWrapSpkiB64: publicKeyWrap,
          expiresAt: expiresAt ?? undefined,
        },
        record.deviceSignPrivateKey,
        subtle,
      );

      let claimProof: string | undefined;
      if (
        envelope.formatVersion === PROTECTED_PACK_FORMAT_VERSION &&
        record.pendingClaimMode === "first_claim" &&
        record.pendingLicenseGeneration !== null &&
        record.pendingLicenseGeneration !== undefined &&
        record.pendingUserId
      ) {
        if (!password || password.length < 1) {
          throw new Error("رمز عبور بسته نمی‌تواند خالی باشد.");
        }
        claimProof = await computeClientClaimProof(
          envelope,
          password,
          {
            challenge,
            licenseGeneration: record.pendingLicenseGeneration,
            licenseId: activeLicenseId,
            protocolVersion:
              record.pendingProtocolVersion ?? PROTECTED_PACK_PROTOCOL_VERSION,
            publicKeySign,
            publicKeyWrap,
            userId: record.pendingUserId,
          },
          subtle,
        );
      }

      record = {
        ...record,
        status: "activation_submitted",
        challengeSignature: signature,
        lastError: null,
      };
      await idbStore.saveLicenseRecord(record);

      const rawGrant = await transport.submitActivation({
        licenseId: activeLicenseId,
        publicKeySign,
        publicKeyWrap,
        challenge,
        challengeSignature: signature,
        ...(claimProof ? { claimProof } : {}),
      });
      grant = validateActivationGrant(
        rawGrant,
        activeLicenseId,
        envelope.packId,
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "خطا در ارسال درخواست فعالسازی.";
      // Always clear the submitted single-use challenge on failure (including timeout/transport errors)
      // so the next retry immediately fetches a fresh challenge and triggers idempotent same-device
      // recovery if the server committed the binding before the response was lost.
      record = {
        ...record,
        status: isRevokedLicenseError(err) ? "revoked" : "failed",
        pendingChallenge: null,
        challengeExpiresAt: null,
        challengeSignature: null,
        lastError: msg,
      };
      await idbStore.saveLicenseRecord(record);
      throw err;
    }

    // Persist server grant immediately so a wrong-password retry or mid-flow refresh
    // does not re-hit /challenge or /activate on an already-bound device.
    record = {
      ...record,
      deviceId: grant.deviceId,
      deviceLabel: grant.deviceLabel ?? null,
      status: "activation_submitted",
      wrappedServerShareB64: grant.wrappedServerShareB64,
      pendingChallenge: null,
      challengeExpiresAt: null,
      challengeSignature: null,
      lastError: null,
    };
    await idbStore.saveLicenseRecord(record);
  }

  let sServer: Uint8Array;
  try {
    sServer = await unwrapServerShareWithDeviceKey({
      wrappedServerShareB64: record.wrappedServerShareB64!,
      deviceWrapPrivateKey: record.deviceWrapPrivateKey,
      subtle,
    });
  } catch (err: unknown) {
    const msg =
      err instanceof Error ? err.message : "خطا در بازگشایی کلید سرور.";
    record = { ...record, status: "failed", lastError: msg };
    await idbStore.saveLicenseRecord(record);
    throw err;
  }

  try {
    const { wrappedCek, plaintextJson } = await activateAndWrapCekForDevice({
      envelope,
      password,
      serverShareBytes: sServer,
      deviceWrapPublicKey: record.deviceWrapPublicKey,
      subtle,
    });

    const activeRecord: ProtectedPackStoredLicenseRecord = {
      ...record,
      status: "active",
      activatedAt: new Date().toISOString(),
      wrappedCek,
      wrappedServerShareB64: null,
      encryptedEnvelope: envelope,
      pendingChallenge: null,
      challengeExpiresAt: null,
      challengeSignature: null,
      lastError: null,
    };
    await idbStore.saveLicenseRecord(activeRecord);

    return { record: activeRecord, plaintextJson };
  } catch (err: unknown) {
    const msg =
      err instanceof Error ? err.message : "خطا در رمزگشایی بسته با رمز عبور.";
    record = { ...record, status: "failed", lastError: msg };
    await idbStore.saveLicenseRecord(record);
    throw err;
  } finally {
    sServer.fill(0);
  }
}

/**
 * Extracts and validates the encrypted ProtectedPackEnvelope JSON from a downloaded
 * Protected Pack HTML string without executing any scripts.
 */
export function extractProtectedPackEnvelopeFromHtml(
  html: string,
): ProtectedPackEnvelope {
  const match = html.match(
    /<script[^>]*id=["']avana-pack-encrypted-data["'][^>]*>([\s\S]*?)<\/script>/i,
  );
  if (!match || !match[1]) {
    throw new Error("فایل انتخاب‌شده یک بسته محافظت‌شده معتبر آوانا نیست.");
  }
  const parsed = JSON.parse(match[1].trim()) as Partial<ProtectedPackEnvelope>;
  const isV1 =
    parsed.formatVersion === PROTECTED_PACK_FORMAT_VERSION &&
    parsed.algorithms?.kdf === "PBKDF2-SHA256" &&
    typeof parsed.algorithms.kdfIterations === "number" &&
    parsed.algorithms.kdfIterations > 0 &&
    typeof parsed.salt === "string" &&
    parsed.salt.length > 0;
  const isV2 =
    parsed.formatVersion === PROTECTED_PACK_V2_FORMAT_VERSION &&
    parsed.algorithms?.kdf === "NONE" &&
    parsed.algorithms.kdfIterations === 0 &&
    typeof parsed.salt === "string";

  if (
    (!isV1 && !isV2) ||
    typeof parsed.licenseId !== "string" ||
    typeof parsed.packId !== "string" ||
    typeof parsed.contentIv !== "string" ||
    typeof parsed.contentAuthTag !== "string" ||
    typeof parsed.ciphertext !== "string" ||
    typeof parsed.cekIv !== "string" ||
    typeof parsed.cekAuthTag !== "string" ||
    typeof parsed.encryptedCek !== "string" ||
    !parsed.algorithms ||
    parsed.algorithms.cipher !== "AES-256-GCM" ||
    parsed.algorithms.keyCombine !== "HKDF-SHA256"
  ) {
    throw new Error("ساختار رمزنگاری بسته محافظت‌شده نامعتبر است.");
  }
  return parsed as ProtectedPackEnvelope;
}
