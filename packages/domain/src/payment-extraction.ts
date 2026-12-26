/**
 * Payment Information Extraction & Sanitization Primitives.
 *
 * Provides:
 * 1. Rule-based parsing of Persian/English bank SMS and transaction receipts.
 * 2. Persian/Arabic digits and date/time normalization.
 * 3. Currency-aware amount parsing (Toman vs Rial).
 * 4. Strict PII sanitization / redaction (Masking full card numbers, CVV2, OTPs).
 */

export type ExtractionMethod = "rule" | "ai" | "hybrid" | "manual";

export type ConfidenceLevel = "high" | "medium" | "low";

export interface FieldConfidence {
  amount: ConfidenceLevel;
  trackingNumber: ConfidenceLevel;
  sourceCardLast4: ConfidenceLevel;
  paymentDate: ConfidenceLevel;
  paymentTime: ConfidenceLevel;
  payerName: ConfidenceLevel;
}

export interface ExtractedPaymentData {
  amount: number | null; // Canonical amount in Tomans (integer)
  rawAmount: number | null; // Raw numeric value found in text
  currency: "toman" | "rial" | null;
  unitInferred?: boolean; // True when currency unit was inferred from expectedAmount rather than explicit text
  ambiguousAmount?: boolean; // True when multiple distinct transfer amount candidates were found
  trackingNumber: string | null;
  sourceCardLast4: string | null;
  paymentDate: string | null; // e.g. "1405/06/11" or "2026-09-02"
  paymentTime: string | null; // e.g. "14:32"
  payerName: string | null;
}

export interface PaymentExtractionResult {
  data: ExtractedPaymentData;
  confidence: FieldConfidence;
  extractionMethod: ExtractionMethod;
  missingFields: Array<"amount" | "trackingNumber" | "sourceCardLast4" | "paymentDate" | "paymentTime">;
  sanitizedText: string;
}

export interface RuleExtractionOptions {
  expectedAmount?: number; // Expected plan price in Tomans
  destinationCardNumber?: string; // Destination card to avoid false positives on sourceCardLast4
}

/**
 * Converts Persian (۰-۹) and Arabic (٠-٩) digits to ASCII standard digits (0-9).
 */
export function normalizePersianDigits(text: string): string {
  if (!text) return "";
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
 * Normalizes Persian characters (e.g. Arabic Yeh/Kaf to Persian Yeh/Keheh, zero-width spaces).
 */
export function normalizePersianText(text: string): string {
  if (!text) return "";
  return text
    .replace(/[\u200B-\u200D\uFEFF]/g, " ") // Zero-width spaces to space
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[\r\t]+/g, " ");
}

/**
 * Sanitizes / Redacts payment text before storage.
 * - Masks 16-digit card numbers keeping only the last 4 digits (e.g. `**** **** **** 1234`).
 * - Redacts CVV2 / CVV numbers (`CVV2: ***`).
 * - Redacts OTP / dynamic passwords / passwords (`رمز: [REDACTED]`).
 */
export function sanitizePaymentText(rawText: string): string {
  if (!rawText) return "";
  // First normalize digits so regexes catch Persian and English digits uniformly
  let sanitized = normalizePersianDigits(rawText);

  // 1. Redact CVV2 / CVV (Persian and English)
  sanitized = sanitized.replace(
    /(cvv2?|سی\s*وی\s*وی\s*[12]?|cvv)\s*[:：\-]?\s*([0-9]{3,4})/gi,
    "$1: ***",
  );

  // 2. Redact OTP / Dynamic Passwords (رمز پویا / رمز دوم / یکبار مصرف / OTP / PIN)
  sanitized = sanitized.replace(
    /(رمز\s*(?:پویا|دوم|یکبار\s*مصرف|اینترنتی)?|otp|password|pin)\s*[:：\-]?\s*([0-9]{4,10})/gi,
    "$1: [REDACTED]",
  );

  // 3. Mask 16-digit Card Numbers (with optional spaces, dashes)
  // Formats: 1234-5678-9012-3456 or 1234 5678 9012 3456 or 1234567890123456
  sanitized = sanitized.replace(
    /(?:^|[^\d])([0-9]{4})[- ]?([0-9]{4})[- ]?([0-9]{4})[- ]?([0-9]{4})(?:[^\d]|$)/g,
    (_match, _p1, _p2, _p3, p4) => {
      return ` **** **** **** ${p4} `;
    },
  );

  // Formats with partial masking already in text: 603799******1234 or 6037-99**-****-1234
  sanitized = sanitized.replace(
    /(?:^|[^\d])([0-9]{4,6})[- ]?[*xX.-]{4,8}[- ]?([0-9]{4})(?:[^\d]|$)/g,
    (_match, _p1, p2) => {
      return ` **** **** **** ${p2} `;
    },
  );

  return sanitized.replace(/[ \t]{2,}/g, " ").trim();
}

/**
 * Safely parses a raw currency amount string supporting:
 * - Persian (۰-۹), Arabic (٠-٩), and ASCII (0-9) digits
 * - Comma / Arabic thousands separators (`,`, `٬`, `،`) and spaces
 * - Dot thousands separators (e.g. `299.000` -> `299000`, `1.250.000` -> `1250000`)
 * - Standard decimals (e.g. `299000.00` -> `299000`, `299000.5` -> `299001`)
 * - Returns `null` for ambiguous or malformed inputs (e.g. `12.34.56`, `299.1234`, `0`, negatives)
 */
export function parseNormalizedAmount(rawInput: string): number | null {
  if (!rawInput || typeof rawInput !== "string") return null;

  const ascii = normalizePersianDigits(rawInput)
    .replace(/[,٬،\s\u00A0\u200C]+/g, "")
    .trim();

  if (!ascii) return null;

  let value: number;

  if (!ascii.includes(".")) {
    if (!/^\d+$/.test(ascii)) return null;
    value = Number(ascii);
  } else if (/^\d{1,3}(?:\.\d{3})+$/.test(ascii)) {
    // Dot used strictly as thousands separator (e.g. 299.000 or 1.250.000)
    value = Number(ascii.replace(/\./g, ""));
  } else if (/^\d+\.\d{1,2}$/.test(ascii)) {
    // Standard decimal representation (e.g. 299000.00 or 299000.5)
    const parsedFloat = Number(ascii);
    if (!Number.isFinite(parsedFloat)) return null;
    value = Math.round(parsedFloat);
  } else {
    // Ambiguous or invalid dotted format (e.g. 12.34.56 or 299.1234)
    return null;
  }

  if (!Number.isSafeInteger(value) || value <= 0) {
    return null;
  }

  return value;
}

/**
 * Extracts structured payment information from raw SMS / receipt text using rules & regexes.
 */
export function extractPaymentInfoFromRules(
  rawText: string,
  options: RuleExtractionOptions = {},
): PaymentExtractionResult {
  const sanitizedText = sanitizePaymentText(rawText);
  const normalizedText = normalizePersianText(rawText);
  const asciiText = normalizePersianDigits(normalizedText);

  let amount: number | null = null;
  let rawAmount: number | null = null;
  let currency: "toman" | "rial" | null = null;
  let unitInferred = false;
  let ambiguousAmount = false;
  let trackingNumber: string | null = null;
  let sourceCardLast4: string | null = null;
  let paymentDate: string | null = null;
  let paymentTime: string | null = null;
  let payerName: string | null = null;

  const confidence: FieldConfidence = {
    amount: "low",
    trackingNumber: "low",
    sourceCardLast4: "low",
    paymentDate: "low",
    paymentTime: "low",
    payerName: "low",
  };

  const destinationLast4 = options.destinationCardNumber
    ? normalizePersianDigits(options.destinationCardNumber).slice(-4)
    : undefined;

  // ---------------------------------------------------------------------------
  // 1. Amount Extraction (Currency-aware, Multi-amount Safe)
  // ---------------------------------------------------------------------------
  // Collect ALL amount candidates, exclude balance/fee/commission lines,
  // prioritize explicit transaction labels, and mark ambiguous if multiple distinct
  // candidates remain. Rial -> Toman conversion happens exclusively here.
  const EXCLUDED_AMOUNT_LABEL_RE =
    /(?:مانده|موجودی|کارمزد|هزینه\s*تراکنش|هزینه|balance|available|remain(?:ing)?|fee|commission|vat|tax)/i;

  const EXPLICIT_TRANSFER_LABEL_RE =
    /(?:مبلغ|واریز(?:\s*شد)?|پرداخت(?:\s*شد)?|کسر(?:\s*شد)?|برداشت(?:\s*شد)?|بهای|انتقال(?:\s*موفق|\s*وجه)?|amount|paid|transfer(?:red)?)/i;

  interface AmountCandidate {
    tomanAmount: number;
    rawAmount: number;
    currency: "toman" | "rial" | null;
    unitInferred: boolean;
    hasExplicitLabel: boolean;
    confidence: ConfidenceLevel;
  }

  const normalizeCandidate = (
    parsedNum: number,
    unit: string,
    hasExplicitLabel: boolean,
  ): AmountCandidate => {
    if (unit === "ریال" || unit === "rial" || unit === "rials" || unit === "irr") {
      return {
        tomanAmount: Math.round(parsedNum / 10),
        rawAmount: parsedNum,
        currency: "rial",
        unitInferred: false,
        hasExplicitLabel,
        confidence: "high",
      };
    }
    if (
      unit === "تومان" ||
      unit === "ت" ||
      unit === "toman" ||
      unit === "tomans" ||
      unit === "irt"
    ) {
      return {
        tomanAmount: parsedNum,
        rawAmount: parsedNum,
        currency: "toman",
        unitInferred: false,
        hasExplicitLabel,
        confidence: "high",
      };
    }
    // No explicit currency unit in text
    if (options.expectedAmount) {
      const matchesToman = parsedNum === options.expectedAmount;
      const matchesRial = parsedNum === options.expectedAmount * 10;
      if (matchesToman && !matchesRial) {
        return {
          tomanAmount: parsedNum,
          rawAmount: parsedNum,
          currency: "toman",
          unitInferred: true,
          hasExplicitLabel,
          confidence: "medium",
        };
      }
      if (matchesRial && !matchesToman) {
        return {
          tomanAmount: options.expectedAmount,
          rawAmount: parsedNum,
          currency: "rial",
          unitInferred: true,
          hasExplicitLabel,
          confidence: "medium",
        };
      }
    }
    return {
      tomanAmount: parsedNum,
      rawAmount: parsedNum,
      currency: null,
      unitInferred: false,
      hasExplicitLabel,
      confidence: "low",
    };
  };

  const labeledCandidates: AmountCandidate[] = [];
  const unlabeledCandidates: AmountCandidate[] = [];

  // Process line-by-line so balance/fee labels on one line never bleed into another
  const lines = asciiText.split(/\r?\n/);
  const labeledAmountRegex =
    /(?:^|[^\p{L}])(مبلغ|واریز(?:\s*شد)?|پرداخت(?:\s*شد)?|کسر(?:\s*شد)?|برداشت(?:\s*شد)?|بهای|انتقال(?:\s*موفق|\s*وجه)?|amount|paid|transfer(?:red)?)\s*[:：\-]?\s*([0-9][0-9,٬،.\s\u00A0\u200C]*[0-9]|[0-9]+)\s*(تومان|ت|ریال|tomans?|rials?|irt|irr)?(?=\s|$|[-–,،؛;:])/giu;
  const unlabeledAmountRegex =
    /([0-9][0-9,٬،.\s\u00A0\u200C]{2,}[0-9])\s*(تومان|ت|ریال|tomans?|rials?|irt|irr)(?=\s|$|[-–,،؛;:])/gi;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Track character spans already matched by explicit transfer labels
    let foundLabeledOnLine = false;
    labeledAmountRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = labeledAmountRegex.exec(line)) !== null) {
      const label = match[1] || "";
      const prefixBeforeMatch = line.slice(Math.max(0, match.index - 20), match.index);
      if (EXCLUDED_AMOUNT_LABEL_RE.test(label) || EXCLUDED_AMOUNT_LABEL_RE.test(prefixBeforeMatch)) {
        continue;
      }
      const parsedNum = parseNormalizedAmount(match[2]);
      if (parsedNum === null || parsedNum <= 0) continue;

      const unit = (match[3] || "").trim().toLowerCase();
      // Skip bare numbers without currency that look like dates or card prefixes on label lines
      if (!unit && (match[2].includes("/") || match[2].includes("-"))) continue;
      // Avoid picking up 4-digit card last4 after "برداشت از:" when there is no unit
      if (!unit && !EXPLICIT_TRANSFER_LABEL_RE.test(label)) continue;

      labeledCandidates.push(normalizeCandidate(parsedNum, unit, true));
      foundLabeledOnLine = true;
    }

    if (foundLabeledOnLine) continue;

    // If line is explicitly a balance / fee line, never treat it as transfer amount
    if (EXCLUDED_AMOUNT_LABEL_RE.test(line)) {
      continue;
    }

    unlabeledAmountRegex.lastIndex = 0;
    while ((match = unlabeledAmountRegex.exec(line)) !== null) {
      const prefixBeforeMatch = line.slice(Math.max(0, match.index - 25), match.index);
      if (EXCLUDED_AMOUNT_LABEL_RE.test(prefixBeforeMatch)) {
        continue;
      }
      const parsedNum = parseNormalizedAmount(match[1]);
      if (parsedNum === null || parsedNum <= 0) continue;
      const unit = (match[2] || "").trim().toLowerCase();
      unlabeledCandidates.push(normalizeCandidate(parsedNum, unit, false));
    }
  }

  const chosenPool =
    labeledCandidates.length > 0 ? labeledCandidates : unlabeledCandidates;

  // Deduplicate by canonical Toman amount
  const distinctByToman = new Map<number, AmountCandidate>();
  for (const cand of chosenPool) {
    const existing = distinctByToman.get(cand.tomanAmount);
    if (!existing || (!existing.currency && cand.currency)) {
      distinctByToman.set(cand.tomanAmount, cand);
    }
  }

  if (distinctByToman.size === 1) {
    const [winner] = distinctByToman.values();
    amount = winner.tomanAmount;
    rawAmount = winner.rawAmount;
    currency = winner.currency;
    unitInferred = winner.unitInferred;
    confidence.amount = winner.confidence;
  } else if (distinctByToman.size > 1) {
    // Multiple distinct valid candidates -> ambiguous, NEVER pick blindly
    ambiguousAmount = true;
    amount = null;
    rawAmount = null;
    currency = null;
    unitInferred = false;
    confidence.amount = "low";
  }

  // ---------------------------------------------------------------------------
  // 2. Tracking / Reference Number Extraction
  // ---------------------------------------------------------------------------
  // Common Persian bank tracking labels:
  // شماره پیگیری, کد پیگیری, ش پیگیری, شماره ارجاع, کد ارجاع, شناسه ارجاع, شماره تراکنش, شناسه تراکنش, پیگیری, ارجاع, تراکنش, Ref, Tracking, Trx, RRN, Trace
  const trackingPatterns = [
    /(?:شماره\s*پیگیری|کد\s*پیگیری|ش\s*پیگیری|شناسه\s*پیگیری|شماره\s*ارجاع|کد\s*ارجاع|شناسه\s*ارجاع|شماره\s*تراکنش|شناسه\s*تراکنش|کد\s*تراکنش|شماره\s*سند|کد\s*سند|شماره\s*مرجع|ref(?:erence)?\s*(?:no|num|code)?|tracking\s*(?:no|code|id)?|trx\s*(?:id|no)?|rrn|trace\s*(?:no|code)?|seq\s*(?:no)?)\s*[:：=\-#]?\s*([A-Za-z0-9]{4,30})/gi,
    // Shorter fallback for "پیگیری: 123456" or "ارجاع: 123456"
    /(?:پیگیری|ارجاع|تراکنش)\s*[:：=\-#]\s*([0-9]{4,30})/gi,
  ];

  for (const regex of trackingPatterns) {
    const match = regex.exec(asciiText);
    if (match && match[1]) {
      const candidate = match[1].trim();
      // Ensure it's not a common date or time
      if (!/^\d{4}[/.-]\d{2}[/.-]\d{2}$/.test(candidate) && candidate.length >= 4) {
        trackingNumber = candidate;
        confidence.trackingNumber = "high";
        break;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Source Card Last 4 Digits Extraction
  // ---------------------------------------------------------------------------
  // Patterns for source / origin card:
  // برداشت از: 6037...4321, از کارت: 6037...1234, کارت مبدا: ...1234
  // کارت: ****1234, کارت: 1234
  const sourceCardPatterns = [
    // Explicit source/withdrawal patterns: برداشت از: ...4321 or از کارت: ...4321 or کارت مبدا: ...4321
    /(?:برداشت\s*از|از\s*کارت|کارت\s*مبد[اأ]|کارت\s*واریز\s*کننده|از\s*حساب|حساب\s*مبد[اأ]|from\s*card)\s*[:：\-]?\s*(?:[0-9]{4,6})?[- ]?[*xX.-]*\s*([0-9]{4})\b/gi,
    // Masked card with stars: 603799******1234 or ****1234 or کارت: ****1234
    /(?:کارت|card)?\s*[:：\-]?\s*(?:[0-9]{4,6})?[- ]?[*xX.-]{2,10}\s*([0-9]{4})\b/gi,
    // Full 16-digit card: 6037-9912-3456-7890 -> last 4
    /(?:^|[^\d])(?:[0-9]{4})[- ]?(?:[0-9]{4})[- ]?(?:[0-9]{4})[- ]?([0-9]{4})(?:[^\d]|$)/gi,
  ];

  for (const regex of sourceCardPatterns) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(asciiText)) !== null) {
      const candidateLast4 = match[1]?.trim();
      if (!candidateLast4 || !/^\d{4}$/.test(candidateLast4)) continue;
      // If matches destination card, skip unless it was an explicit "از" or "مبدا"
      if (destinationLast4 && candidateLast4 === destinationLast4 && !match[0].includes("از") && !match[0].includes("مبد")) {
        continue;
      }
      sourceCardLast4 = candidateLast4;
      confidence.sourceCardLast4 = match[0].includes("مبد") || match[0].includes("از") || match[0].includes("برداشت") ? "high" : "medium";
      break;
    }
    if (sourceCardLast4) break;
  }

  // ---------------------------------------------------------------------------
  // 4. Payment Date Extraction
  // ---------------------------------------------------------------------------
  // Order 2-digit branches first (1[0-2]|0?[1-9]) and ([12][0-9]|3[01]|0?[1-9])
  const datePatterns = [
    /(?:تاریخ|date)\s*[:：\-]?\s*(140[0-9][/.-](?:1[0-2]|0?[1-9])[/.-](?:[12][0-9]|3[01]|0?[1-9]))/gi,
    /(?:تاریخ|date)\s*[:：\-]?\s*(202[4-9][/.-](?:1[0-2]|0?[1-9])[/.-](?:[12][0-9]|3[01]|0?[1-9]))/gi,
    // Standalone Solar Hijri date
    /\b(140[0-9][/.-](?:1[0-2]|0?[1-9])[/.-](?:[12][0-9]|3[01]|0?[1-9]))\b/g,
    // Standalone Gregorian date
    /\b(202[4-9][/.-](?:1[0-2]|0?[1-9])[/.-](?:[12][0-9]|3[01]|0?[1-9]))\b/g,
  ];

  for (const regex of datePatterns) {
    const match = regex.exec(asciiText);
    if (match && match[1]) {
      paymentDate = match[1].replace(/[.-]/g, "/").trim();
      confidence.paymentDate = match[0].includes("تاریخ") ? "high" : "medium";
      break;
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Payment Time Extraction
  // ---------------------------------------------------------------------------
  // Time formats: 14:32 or 14:32:15 or ساعت 14:32
  const timePatterns = [
    /(?:ساعت|زمان|time)\s*[:：\-]?\s*([0-2]?[0-9]:[0-5][0-9](?::[0-5][0-9])?)/gi,
    /\b([0-2][0-9]:[0-5][0-9](?::[0-5][0-9])?)\b/g,
  ];

  for (const regex of timePatterns) {
    const match = regex.exec(asciiText);
    if (match && match[1]) {
      const rawTime = match[1].trim();
      // Ensure hour is 0-23
      const parts = rawTime.split(":");
      const hour = parseInt(parts[0], 10);
      if (hour >= 0 && hour <= 23) {
        // Format to HH:MM
        paymentTime = `${String(hour).padStart(2, "0")}:${parts[1]}`;
        confidence.paymentTime = match[0].includes("ساعت") || match[0].includes("زمان") ? "high" : "medium";
        break;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Payer Name Extraction
  // ---------------------------------------------------------------------------
  // Patterns: به نام: علی رضایی, بنام علی رضایی, واریز کننده: ..., صاحب حساب: ...
  const namePatterns = [
    /(?:به\s*نام|بنام|صاحب\s*حساب|واریز\s*کننده|پرداخت\s*کننده|نام\s*واریز\s*کننده)\s*[:：\-]?\s*([آ-ی\s]{3,35})(?:\s*[-–,\n]|$)/gi,
  ];

  for (const regex of namePatterns) {
    const match = regex.exec(normalizedText);
    if (match && match[1]) {
      const candidate = match[1].trim();
      // Filter out non-names like "بانک", "کارت", etc.
      if (
        candidate.length >= 3 &&
        !candidate.includes("بانک") &&
        !candidate.includes("کارت") &&
        !candidate.includes("حساب") &&
        !candidate.includes("تومان")
      ) {
        payerName = candidate;
        confidence.payerName = "medium";
        break;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Missing Essential Fields Check
  // ---------------------------------------------------------------------------
  const missingFields: Array<"amount" | "trackingNumber" | "sourceCardLast4" | "paymentDate" | "paymentTime"> = [];
  if (amount === null) missingFields.push("amount");
  if (!trackingNumber) missingFields.push("trackingNumber");
  if (!sourceCardLast4) missingFields.push("sourceCardLast4");
  if (!paymentDate) missingFields.push("paymentDate");
  if (!paymentTime) missingFields.push("paymentTime");

  return {
    data: {
      amount,
      rawAmount,
      currency,
      ...(unitInferred ? { unitInferred: true } : {}),
      ...(ambiguousAmount ? { ambiguousAmount: true } : {}),
      trackingNumber,
      sourceCardLast4,
      paymentDate,
      paymentTime,
      payerName,
    },
    confidence,
    extractionMethod: "rule",
    missingFields,
    sanitizedText,
  };
}
