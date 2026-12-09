/**
 * ModelGateway abstraction (PR6-4).
 *
 * The sole caller of AI providers. Kept in the API infrastructure layer
 * (not packages/domain) because providers, configuration, token accounting,
 * observability, retries, and network concerns do not belong in the pure
 * domain package.
 *
 * PR6-4 ships only the `mock` provider. Real providers (openai/anthropic/…)
 * are added later behind the same interface without changing callers.
 */

import type { DocumentId, OrganizationId } from "@avana/domain";

/**
 * Model provider identifier.
 *
 * Extensible — future "openai" | "anthropic" | "azure" are added behind the
 * same ModelGateway interface. PR6-4 only provides the "mock" provider.
 */
export type ModelProvider = "mock" | "gemini" | "cloudflare" | "groq" | "gapgpt" | "arvancloud" | "openrouter" | "deepseek";

/**
 * Checks whether a gateway or provider target is DeepSeek.
 */
export function isDeepSeekProvider(gateway?: { provider?: string; model?: string }): boolean {
  if (!gateway) return false;
  const p = gateway.provider?.toLowerCase() ?? "";
  const m = gateway.model?.toLowerCase() ?? "";
  return (
    p === "deepseek" ||
    m.includes("deepseek") ||
    p === "arvancloud" ||
    (p === "openrouter" && (m.includes("deepseek") || !m))
  );
}

/**
 * A single message in a completion request.
 */
export type CompletionMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

/**
 * Request handed to a model gateway.
 */
export type CompletionRequest = {
  /** Prompt/template version for regeneration and cost analysis. */
  promptVersion: string;
  /** Conversation context. */
  messages: CompletionMessage[];
  /** Maximum output tokens (optional). */
  maxTokens?: number;
  /** When true (and maxTokens is omitted), resolves the selected model's official outputTokenLimit or omits maxOutputTokens. */
  useModelMaxOutputTokens?: boolean;
  /** Sampling temperature (optional). */
  temperature?: number;
  /** Structured-output contract the response must conform to. */
  jsonSchema?: unknown;
  /** Correlation id tied to request_id / job_id for observability. */
  correlationId: string;
  /** Optional job id tied to queue / processor. */
  jobId?: string;
  /** Organization scope. */
  organizationId: OrganizationId;
  /** Source document. */
  documentId: DocumentId;
  /** Stage of generation lifecycle (e.g. "planning", "lesson", "flashcard", "quiz", "review_summary"). */
  stage?: string;
  /** Central routing key (e.g. "generation.lesson", "presentation", "studio_exam", "assistant"). */
  routeKey?: string;
  /** Optional explicit model override for this request. */
  model?: string;
  /** Optional fallback model chain if primary model's projects all exhaust RPD. */
  fallbackModels?: string[];
  /** Disable model fallback (e.g., when a multi-step stage pins a model mid-stage). */
  disableModelFallback?: boolean;
  /** Optional cancellation signal to abort downstream HTTP network requests. */
  signal?: AbortSignal;
};

/**
 * Result of a model completion call.
 */
export type CompletionResult = {
  /** Raw text output (schema-valid JSON for structured-output requests). */
  text: string;
  /** Model identifier used by the provider. */
  model: string;
  /** Token accounting for cost analysis. */
  usage: { inputTokens: number; outputTokens: number };
  /** Provider finish reason (e.g. "stop", "length"). */
  finishReason: string;
};

/**
 * Provider-agnostic model gateway.
 *
 * Implementations are responsible for provider selection, structured-output
 * validation, and returning token usage. Retry/circuit-breaker are deferred
 * to PR6-5 workers (a decorator can wrap this interface later).
 */
export interface ModelGateway {
  readonly provider: ModelProvider;
  readonly model?: string;
  complete(req: CompletionRequest): Promise<CompletionResult>;
  destroy?: () => void;
}
