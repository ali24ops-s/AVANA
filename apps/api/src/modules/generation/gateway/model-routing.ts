/**
 * Central Gemini Model Routing Table & Parameter Compatibility Layer.
 *
 * Single-Model Architecture for ALL Gemini-powered AVANA capabilities:
 * - Exclusive model: gemini-3.5-flash-lite (no failover to Hydrogen or 3.8)
 */

export const GEMINI_MODEL_HYDROGEN_4 = "gemini-4-hydrogen" as const;
export const GEMINI_MODEL_FLASH_3_8 = "gemini-3.8-flash" as const;
export const GEMINI_MODEL_FLASH_LITE_3_5 = "gemini-3.5-flash-lite" as const;

export const SUPPORTED_GEMINI_MODELS = [
  GEMINI_MODEL_HYDROGEN_4,
  GEMINI_MODEL_FLASH_3_8,
  GEMINI_MODEL_FLASH_LITE_3_5,
] as const;

export type SupportedGeminiModel = (typeof SUPPORTED_GEMINI_MODELS)[number];

export type GeminiRouteKey =
  | "generation.lesson"
  | "generation.flashcard"
  | "generation.quiz"
  | "generation.planning"
  | "generation.review_summary"
  | "user_file_quiz"
  | "presentation"
  | "studio_exam"
  | "assistant"
  | "audio_transcription"
  | "mind_map"
  | "personal_summary"
  | "chemical_classifier"
  | "payment_extraction"
  | "default";

export interface GeminiTimeoutFallbackPolicy {
  maxTotalDurationMs: number;
  primaryAttemptTimeoutMs: number;
  fallbackAttemptTimeoutMs: number;
  maxFastRetriesPerModel: number;
  fastNetworkErrorThresholdMs: number;
  maxTotalAttempts: number;
}

/**
 * Bounded timeout/network policy for single-model content generation routes.
 * Prevents long multi-attempt hangs on request timeout while keeping a single
 * fast retry for transient network errors (<30s).
 */
export const SINGLE_MODEL_TIMEOUT_POLICY: Readonly<GeminiTimeoutFallbackPolicy> = {
  maxTotalDurationMs: 240_000,
  primaryAttemptTimeoutMs: 180_000,
  fallbackAttemptTimeoutMs: 0,
  maxFastRetriesPerModel: 1,
  fastNetworkErrorThresholdMs: 30_000,
  maxTotalAttempts: 2,
};

/** @deprecated Kept as alias to SINGLE_MODEL_TIMEOUT_POLICY for backwards compatibility. */
export const LESSON_TIMEOUT_FALLBACK_POLICY: Readonly<GeminiTimeoutFallbackPolicy> =
  SINGLE_MODEL_TIMEOUT_POLICY;

export interface GeminiModelRoute {
  primaryModel: SupportedGeminiModel;
  fallbackModels: readonly SupportedGeminiModel[];
  timeoutFallbackPolicy?: Readonly<GeminiTimeoutFallbackPolicy>;
}

export const GEMINI_MODEL_ROUTING_TABLE: Record<GeminiRouteKey, GeminiModelRoute> = {
  "generation.lesson": {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
    timeoutFallbackPolicy: SINGLE_MODEL_TIMEOUT_POLICY,
  },
  presentation: {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
    timeoutFallbackPolicy: SINGLE_MODEL_TIMEOUT_POLICY,
  },
  audio_transcription: {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
  },
  "generation.flashcard": {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
    timeoutFallbackPolicy: SINGLE_MODEL_TIMEOUT_POLICY,
  },
  "generation.quiz": {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
    timeoutFallbackPolicy: SINGLE_MODEL_TIMEOUT_POLICY,
  },
  user_file_quiz: {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
    timeoutFallbackPolicy: SINGLE_MODEL_TIMEOUT_POLICY,
  },
  studio_exam: {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
    timeoutFallbackPolicy: SINGLE_MODEL_TIMEOUT_POLICY,
  },
  assistant: {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
  },
  "generation.planning": {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
    timeoutFallbackPolicy: SINGLE_MODEL_TIMEOUT_POLICY,
  },
  "generation.review_summary": {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
    timeoutFallbackPolicy: SINGLE_MODEL_TIMEOUT_POLICY,
  },
  mind_map: {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
    timeoutFallbackPolicy: SINGLE_MODEL_TIMEOUT_POLICY,
  },
  personal_summary: {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
    timeoutFallbackPolicy: SINGLE_MODEL_TIMEOUT_POLICY,
  },
  chemical_classifier: {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
  },
  payment_extraction: {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
  },
  default: {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
  },
};

function resolveRouteDefinition(routeKeyOrStage?: string): GeminiModelRoute {
  const normalized = (routeKeyOrStage ?? "default").trim();
  const direct = GEMINI_MODEL_ROUTING_TABLE[normalized as GeminiRouteKey];
  if (direct) {
    return direct;
  }

  // Map legacy stage names to canonical route keys
  if (normalized === "lesson") return GEMINI_MODEL_ROUTING_TABLE["generation.lesson"];
  if (normalized === "flashcard") return GEMINI_MODEL_ROUTING_TABLE["generation.flashcard"];
  if (normalized === "quiz") return GEMINI_MODEL_ROUTING_TABLE["generation.quiz"];
  if (normalized === "planning") return GEMINI_MODEL_ROUTING_TABLE["generation.planning"];
  if (normalized === "review_summary")
    return GEMINI_MODEL_ROUTING_TABLE["generation.review_summary"];
  if (normalized === "interactive" || normalized === "assistant")
    return GEMINI_MODEL_ROUTING_TABLE.assistant;
  if (normalized === "studio_exam_batch" || normalized === "studio_ai")
    return GEMINI_MODEL_ROUTING_TABLE.studio_exam;
  if (normalized === "presentation" || normalized.startsWith("presentation"))
    return GEMINI_MODEL_ROUTING_TABLE.presentation;
  if (normalized === "audio_transcription" || normalized === "audio")
    return GEMINI_MODEL_ROUTING_TABLE.audio_transcription;
  return GEMINI_MODEL_ROUTING_TABLE.default;
}

/**
 * Resolve optional route-scoped bounded timeout/network fallback policy.
 * Returns undefined for routes without opt-in timeout fallback (preserving existing behavior).
 */
export function resolveGeminiTimeoutFallbackPolicy(
  routeKeyOrStage?: string,
): Readonly<GeminiTimeoutFallbackPolicy> | undefined {
  return resolveRouteDefinition(routeKeyOrStage).timeoutFallbackPolicy;
}

/**
 * Resolve a routeKey or stage name into Primary + Fallback models.
 */
export function resolveGeminiModelRoute(
  _routeKeyOrStage?: string,
  _options?: {
    overrideModel?: string;
    overrideFallbackModels?: string[];
    disableFallback?: boolean;
  },
): { primaryModel: string; fallbackModels: string[] } {
  // Enforce single-model policy globally across all Gemini routes:
  // ignore any stale pinned/override model or fallback list.
  return {
    primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
    fallbackModels: [],
  };
}

/**
 * Checks if a model ID is supported for Presentation Assistant.
 */
export function isAllowedPresentationModel(model: string): boolean {
  return model === GEMINI_MODEL_FLASH_LITE_3_5;
}

/**
 * Normalize generationConfig parameters per Gemini model family.
 * Ensures compatibility across Gemini 4 Hydrogen, Gemini 3.8 Flash, and Gemini 3.5 Flash-Lite
 * without breaking responseMimeType / responseSchema structured outputs.
 */
export function normalizeGeminiGenerationConfig(
  modelName: string,
  config: Record<string, unknown>,
): Record<string, unknown> {
  const normalized: Record<string, unknown> = { ...config };

  // Gemini 4 Hydrogen uses a unified 1M token window; clamp maxOutputTokens conservatively
  // if callers pass invalid/non-positive values, and preserve responseMimeType & responseSchema.
  if (typeof normalized.maxOutputTokens === "number") {
    if (!Number.isFinite(normalized.maxOutputTokens) || normalized.maxOutputTokens <= 0) {
      delete normalized.maxOutputTokens;
    } else {
      normalized.maxOutputTokens = Math.floor(normalized.maxOutputTokens);
    }
  }

  // Strip thinkingConfig if accidentally injected for older 3.5-flash-lite
  if (modelName === GEMINI_MODEL_FLASH_LITE_3_5 && "thinkingConfig" in normalized) {
    delete normalized.thinkingConfig;
  }

  return normalized;
}
