/**
 * Receipt Upload Security, Ownership & Validation Helpers.
 *
 * Centralizes:
 * - Magic-byte image signature verification (JPEG, PNG, WebP)
 * - Strict storage key & internal receipt URL parsing / allowlisting
 * - User ownership encoding/extraction (`receipts/<userId>/<uuid>.<ext>`)
 *   with backward compatibility for legacy keys (`receipts/<uuid>.<ext>`)
 * - Shared payment text length limit (3000 characters)
 */

export const MAX_PAYMENT_TEXT_LENGTH = 3000;
export const MAX_RECEIPT_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

export type SupportedReceiptExt = "jpg" | "png" | "webp";
export type SupportedReceiptMime = "image/jpeg" | "image/png" | "image/webp";

const ALLOWED_MIME_TO_EXT: Record<string, SupportedReceiptExt> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const EXT_TO_CANONICAL_MIME: Record<SupportedReceiptExt, SupportedReceiptMime> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

const OWNER_SCOPED_KEY_RE =
  /^receipts\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(jpg|png|webp)$/i;

const LEGACY_KEY_RE =
  /^receipts\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(jpg|png|webp)$/i;

const RECEIPT_URL_PREFIX = "/v1/commerce/receipts/";

export function getAllowedReceiptExtension(rawMime: string): SupportedReceiptExt | null {
  return ALLOWED_MIME_TO_EXT[(rawMime || "").trim().toLowerCase()] ?? null;
}

export function getCanonicalReceiptMime(ext: SupportedReceiptExt): SupportedReceiptMime {
  return EXT_TO_CANONICAL_MIME[ext];
}

/**
 * Detects real image format from magic bytes rather than trusting browser MIME headers.
 */
export function detectReceiptFormatFromMagicBytes(data: Buffer): SupportedReceiptExt | null {
  if (!Buffer.isBuffer(data) || data.length < 3) {
    return null;
  }

  // JPEG: FF D8 FF
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return "jpg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    data.length >= 8 &&
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47 &&
    data[4] === 0x0d &&
    data[5] === 0x0a &&
    data[6] === 0x1a &&
    data[7] === 0x0a
  ) {
    return "png";
  }

  // WebP: "RIFF" <4-byte size> "WEBP"
  if (
    data.length >= 12 &&
    data.subarray(0, 4).toString("ascii") === "RIFF" &&
    data.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }

  return null;
}

export interface ParsedReceiptKey {
  storageKey: string;
  ownerUserId: string | null;
  ext: SupportedReceiptExt;
  isLegacy: boolean;
}

/**
 * Validates and parses a raw receipt storage key.
 * Strictly rejects path traversal, arbitrary directories, query strings, or unexpected extensions.
 */
export function parseReceiptStorageKey(rawKey: string): ParsedReceiptKey | null {
  if (!rawKey || typeof rawKey !== "string") {
    return null;
  }
  if (
    rawKey.includes("..") ||
    rawKey.includes("\\") ||
    rawKey.includes("\0") ||
    rawKey.includes("?") ||
    rawKey.includes("#")
  ) {
    return null;
  }

  const ownerMatch = OWNER_SCOPED_KEY_RE.exec(rawKey);
  if (ownerMatch) {
    return {
      storageKey: rawKey,
      ownerUserId: ownerMatch[1].toLowerCase(),
      ext: ownerMatch[3].toLowerCase() as SupportedReceiptExt,
      isLegacy: false,
    };
  }

  const legacyMatch = LEGACY_KEY_RE.exec(rawKey);
  if (legacyMatch) {
    return {
      storageKey: rawKey,
      ownerUserId: null,
      ext: legacyMatch[2].toLowerCase() as SupportedReceiptExt,
      isLegacy: true,
    };
  }

  return null;
}

/**
 * Builds canonical internal receipt URL for a validated storage key.
 */
export function buildReceiptUrl(storageKey: string): string {
  return `${RECEIPT_URL_PREFIX}${encodeURIComponent(storageKey)}`;
}

/**
 * Strictly validates a client-supplied `receipt_url` and extracts its canonical storage key metadata.
 * Rejects external URLs, protocol-relative URLs, data URIs, traversal attempts, and non-receipt paths.
 */
export function parseReceiptUrl(rawUrl: string): ParsedReceiptKey | null {
  if (!rawUrl || typeof rawUrl !== "string") {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith(RECEIPT_URL_PREFIX)) {
    return null;
  }
  if (trimmed.includes("?") || trimmed.includes("#")) {
    return null;
  }

  const encodedKey = trimmed.slice(RECEIPT_URL_PREFIX.length);
  if (!encodedKey) {
    return null;
  }

  let decodedKey: string;
  try {
    decodedKey = decodeURIComponent(encodedKey);
  } catch {
    return null;
  }

  // Reject double-encoding tricks where decoding again changes the string
  if (decodedKey.includes("%")) {
    return null;
  }

  return parseReceiptStorageKey(decodedKey);
}
