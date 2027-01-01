/**
 * Shared, framework-independent Slug primitives for AVANA.
 *
 * Zero dependencies on Drizzle, PostgreSQL, Fastify, or React.
 * Supports both ASCII (URL-safe Latin) and Unicode (Persian/Latin) modes.
 */

export type SlugMode = "ascii" | "unicode";

export interface SlugNormalizeOptions {
  mode?: SlugMode;
  maxLength?: number;
}

export interface SlugPolicy {
  mode?: SlugMode;
  minLength?: number;
  maxLength?: number;
  reservedWords?: ReadonlySet<string>;
}

export type SlugValidationReason =
  | "empty"
  | "too_short"
  | "too_long"
  | "invalid_format"
  | "reserved";

export type SlugValidationResult =
  | { valid: true; slug: string }
  | { valid: false; reason: SlugValidationReason };

export interface SlugCandidateOptions {
  /** Maximum numeric suffix value to try after the base slug (e.g. 5 => base, -2, -3, -4, -5). */
  maxNumericAttempts?: number;
  /** Deterministic fallback suffix appended after numeric attempts (e.g. first 6-8 chars of UUID). */
  fallbackSuffix?: string;
  /** Maximum allowed slug length. */
  maxLength?: number;
}

export interface PgUniqueConstraintInfo {
  code: "23505";
  constraint: string | null;
}

const ASCII_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UNICODE_SLUG_PATTERN = /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u;
const INVISIBLE_CHARS_PATTERN = /\u200B|\u200C|\u200D|\u200E|\u200F|\uFEFF/g;

/**
 * Converts Persian (۰-۹) and Arabic-Indic (٠-٩) digits to ASCII Latin digits (0-9).
 */
export function normalizeDigitsToAscii(text: string): string {
  return text
    .replace(/[۰٠]/g, "0")
    .replace(/[۱١]/g, "1")
    .replace(/[۲٢]/g, "2")
    .replace(/[۳٣]/g, "3")
    .replace(/[۴٤]/g, "4")
    .replace(/[۵٥]/g, "5")
    .replace(/[۶٦]/g, "6")
    .replace(/[۷٧]/g, "7")
    .replace(/[۸٨]/g, "8")
    .replace(/[۹٩]/g, "9");
}

/**
 * Truncates a slug to `maxLength` without leaving trailing hyphens.
 */
export function truncateSlug(slug: string, maxLength: number): string {
  if (maxLength <= 0) return "";
  if (slug.length <= maxLength) return slug;
  return slug.slice(0, maxLength).replace(/-+$/g, "");
}

/**
 * Normalizes arbitrary text into a clean, URL-safe slug.
 *
 * Steps:
 * 1. Unicode NFC normalization
 * 2. Persian/Arabic digits -> ASCII digits
 * 3. Lowercase + trim
 * 4. Zero-width & invisible chars -> space
 * 5. Whitespace & underscores -> single hyphen
 * 6. Strip disallowed characters (ASCII or Unicode mode)
 * 7. Collapse repeated hyphens & trim leading/trailing hyphens
 * 8. Optional safe length truncation
 */
export function normalizeSlug(
  text: string,
  options: SlugNormalizeOptions = {},
): string {
  if (!text) return "";

  const mode: SlugMode = options.mode ?? "ascii";
  const normalized = normalizeDigitsToAscii(text.normalize("NFC"))
    .toLowerCase()
    .trim()
    .replace(INVISIBLE_CHARS_PATTERN, " ")
    .replace(/[\s_]+/g, "-");

  const stripped =
    mode === "unicode"
      ? normalized.replace(/[^\p{L}\p{N}-]+/gu, "")
      : normalized.replace(/[^a-z0-9-]+/g, "");

  const collapsed = stripped.replace(/-+/g, "-").replace(/^-+|-+$/g, "");

  if (options.maxLength !== undefined) {
    return truncateSlug(collapsed, options.maxLength);
  }
  return collapsed;
}

/**
 * Validates a slug candidate against the given policy and returns a structured result.
 */
export function validateSlug(
  slug: string,
  policy: SlugPolicy = {},
): SlugValidationResult {
  const mode: SlugMode = policy.mode ?? "ascii";
  const minLength = policy.minLength ?? 2;
  const maxLength = policy.maxLength ?? 100;

  if (!slug || slug.length === 0) {
    return { valid: false, reason: "empty" };
  }
  if (slug.length < minLength) {
    return { valid: false, reason: "too_short" };
  }
  if (slug.length > maxLength) {
    return { valid: false, reason: "too_long" };
  }

  const pattern = mode === "unicode" ? UNICODE_SLUG_PATTERN : ASCII_SLUG_PATTERN;
  if (!pattern.test(slug)) {
    return { valid: false, reason: "invalid_format" };
  }

  if (policy.reservedWords && policy.reservedWords.has(slug)) {
    return { valid: false, reason: "reserved" };
  }

  return { valid: true, slug };
}

/**
 * Convenience boolean wrapper around `validateSlug`.
 */
export function isValidSlug(slug: string, policy: SlugPolicy = {}): boolean {
  return validateSlug(slug, policy).valid;
}

/**
 * Safely appends a suffix (numeric or short ID) to a base slug using a hyphen,
 * guaranteeing the result never exceeds `maxLength` and has no double/trailing hyphens.
 */
export function appendSlugSuffix(
  baseSlug: string,
  suffix: string | number,
  maxLength = 100,
): string {
  const cleanSuffix = String(suffix)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .trim();

  if (!cleanSuffix) {
    return truncateSlug(baseSlug.replace(/^-+|-+$/g, ""), maxLength);
  }

  const suffixPart = `-${cleanSuffix}`;
  const availableBaseLength = Math.max(0, maxLength - suffixPart.length);
  const cleanBase = truncateSlug(
    baseSlug.replace(/^-+|-+$/g, ""),
    availableBaseLength,
  );

  if (!cleanBase) {
    return truncateSlug(cleanSuffix, maxLength);
  }
  return `${cleanBase}${suffixPart}`;
}

/**
 * Builds a bounded, ordered, deduplicated list of unique slug candidates:
 * `[baseSlug, baseSlug-2, baseSlug-3, ..., baseSlug-N, baseSlug-<fallbackSuffix>]`.
 */
export function buildSlugCandidates(
  baseSlug: string,
  options: SlugCandidateOptions = {},
): string[] {
  const maxNumericAttempts = Math.max(2, options.maxNumericAttempts ?? 5);
  const maxLength = options.maxLength ?? 100;
  const cleanBase = truncateSlug(baseSlug.replace(/^-+|-+$/g, ""), maxLength);

  const candidates: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (candidate: string) => {
    if (candidate && !seen.has(candidate)) {
      seen.add(candidate);
      candidates.push(candidate);
    }
  };

  pushUnique(cleanBase);

  for (let i = 2; i <= maxNumericAttempts; i += 1) {
    pushUnique(appendSlugSuffix(cleanBase, i, maxLength));
  }

  if (options.fallbackSuffix) {
    pushUnique(appendSlugSuffix(cleanBase, options.fallbackSuffix, maxLength));
  }

  return candidates;
}

/**
 * Guarantees a non-empty deterministic fallback slug using the prefix and entity UUID.
 */
export function ensureNonEmptySlug(
  candidate: string,
  fallbackPrefix: string,
  entityId: string,
  maxLength = 100,
): string {
  const cleanCandidate = truncateSlug(
    candidate.replace(/^-+|-+$/g, ""),
    maxLength,
  );
  if (cleanCandidate) {
    return cleanCandidate;
  }
  const shortId = entityId.replace(/-/g, "").slice(0, 8).toLowerCase();
  const cleanPrefix = normalizeSlug(fallbackPrefix, { mode: "ascii" }) || "item";
  return appendSlugSuffix(cleanPrefix, shortId, maxLength);
}

function readPgErrorFields(
  value: unknown,
): { code: string | null; constraint: string | null } {
  if (typeof value !== "object" || value === null) {
    return { code: null, constraint: null };
  }
  const record = value as Record<string, unknown>;
  const code = typeof record.code === "string" ? record.code : null;
  const constraint =
    typeof record.constraint === "string" ? record.constraint : null;
  return { code, constraint };
}

/**
 * Safely extracts PostgreSQL unique violation metadata (`code === "23505"` and
 * `constraint` name) from either the top-level error or Drizzle's wrapped `cause`.
 * Returns `null` for any non-23505 error.
 */
export function extractPgUniqueConstraint(
  err: unknown,
): PgUniqueConstraintInfo | null {
  const direct = readPgErrorFields(err);
  const causeValue =
    typeof err === "object" && err !== null
      ? (err as Record<string, unknown>).cause
      : undefined;
  const cause = readPgErrorFields(causeValue);

  const code = direct.code ?? cause.code;
  if (code !== "23505") {
    return null;
  }

  const constraint = direct.constraint ?? cause.constraint ?? null;
  return { code: "23505", constraint };
}

/**
 * Returns `true` only when `err` is a PostgreSQL `23505` unique violation whose
 * constraint name matches one of the allowed `constraints`.
 */
export function isPgUniqueViolationFor(
  err: unknown,
  constraints: readonly string[],
): boolean {
  const info = extractPgUniqueConstraint(err);
  if (!info || !info.constraint) {
    return false;
  }
  return constraints.includes(info.constraint);
}
