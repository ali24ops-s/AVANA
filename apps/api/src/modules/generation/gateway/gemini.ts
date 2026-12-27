/**
 * GeminiModelGateway — Real Google Gemini API provider with Multi-Key rotation & failover.
 *
 * Implements the provider-agnostic ModelGateway interface using Google's
 * Gemini REST API with Structured JSON output mode (responseMimeType: "application/json").
 *
 * Key architectural guarantees:
 * - Sole Owner of Provider Retry for transient 50x server errors & network timeouts.
 * - Exponential Backoff with Jitter for transient errors (503, 500, 502, 504, timeout).
 * - Strictly bounded request count (max 3 total attempts per completion call).
 * - Multi-Key KeyPool with Least-Recently-Used rotation and automatic health tracking.
 * - Multi-Key Failover for 401 (invalid), 403 (quota/invalid), 429 (rate/quota).
 * - Safe structured logging: provider, model, http status, error code/message, attempt, latency, correlation ID, stage.
 * - Strict security: API keys are NEVER printed in logs, URLs, error messages, or client payloads.
 * - Prompts, source chunks, and user data are never logged.
 * - Zero fallback to Groq or other secondary providers.
 */

import { DomainError } from "@avana/domain";
import type {
  ModelGateway,
  CompletionRequest,
  CompletionResult,
} from "./types.js";
import {
  GeminiKeyPool,
  type GeminiKeySlot,
  type KeySlotConfig,
} from "./gemini-key-pool.js";
import {
  msUntilNextPacificMidnight,
  type GeminiRateLimiterOptions,
} from "./gemini-rate-limiter.js";
import {
  resolveGeminiModelRoute,
  resolveGeminiTimeoutFallbackPolicy,
  normalizeGeminiGenerationConfig,
} from "./model-routing.js";
import type { Redis } from "ioredis";
import { SocksProxyAgent } from "socks-proxy-agent";
import { createSocksProxyFetch, type SocksProxyFetchOptions } from "./socks-fetch.js";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_REQUEST_TIMEOUT_MS = 180_000;
export const DEFAULT_AUDIO_TIMEOUT_MS = 300_000;
export const GEMINI_API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";
export const GEMINI_FILES_API_BASE_URL = "https://generativelanguage.googleapis.com";

export interface AudioTranscriptionRequest {
  audioData: Buffer;
  mimeType: string;
  displayName?: string;
  prompt: string;
  jsonSchema?: unknown;
  temperature?: number;
  maxTokens?: number;
  correlationId: string;
  organizationId: CompletionRequest["organizationId"];
  documentId: CompletionRequest["documentId"];
  routeKey?: string;
  model?: string;
  fallbackModels?: string[];
  disableModelFallback?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface GeminiModelGatewayOptions {
  /** Optional single API key (legacy backward compatibility). */
  apiKey?: string;
  /** Optional array of API keys. */
  apiKeys?: string[];
  /** Optional structured key slot configurations with project IDs. */
  keyConfigs?: KeySlotConfig[];
  /** Optional pre-configured GeminiKeyPool. */
  keyPool?: GeminiKeyPool;
  /** Optional Redis instance for distributed state and rate limiting. */
  redis?: Redis;
  /** Optional quota configuration for RPM, TPM, RPD. */
  quotas?: GeminiRateLimiterOptions;
  /** Configured Gemini model. */
  modelName?: string;
  /** Request timeout in milliseconds. */
  timeoutMs?: number;
  /** Custom fetch implementation (used in unit tests). */
  fetchFn?: typeof fetch;
  /** Custom sleep implementation (used in unit tests for zero delay). */
  sleepFn?: (ms: number) => Promise<void>;
  /** Optional SOCKS5 proxy URL for restricted environments (e.g. socks5://127.0.0.1:1080). */
  socksProxyUrl?: string;
  /** Optional custom transport for proxy fetch (used in unit tests). */
  customTransport?: SocksProxyFetchOptions["customTransport"];
}

export class GeminiHttpError extends Error {
  public readonly geminiMessage?: string;
  public readonly geminiStatus?: string;
  public readonly geminiCode?: number;

  constructor(
    public readonly status: number,
    public readonly statusText: string,
    public readonly body: string,
  ) {
    let geminiMsg: string | undefined;
    let geminiStat: string | undefined;
    let geminiCd: number | undefined;

    try {
      const parsed = JSON.parse(body) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (parsed?.error) {
        geminiMsg = parsed.error.message;
        geminiStat = parsed.error.status;
        geminiCd = parsed.error.code;
      }
    } catch {
      // Non-JSON response body
    }

    const details = geminiMsg || (body.trim().length > 0 ? body.slice(0, 300) : statusText);
    super(`HTTP ${status} ${statusText}: ${details}`);
    this.name = "GeminiHttpError";
    this.geminiMessage = geminiMsg;
    this.geminiStatus = geminiStat;
    this.geminiCode = geminiCd;
  }
}

/**
 * Adapt AVANA jsonSchema request into Gemini's responseSchema OpenAPI/JSON Schema format.
 */
export function adaptToGeminiJsonSchema(jsonSchema: unknown): Record<string, unknown> | null {
  if (!jsonSchema || typeof jsonSchema !== "object") {
    return null;
  }

  const schemaObj = jsonSchema as Record<string, unknown>;
  const typeKey = typeof schemaObj.type === "string" ? schemaObj.type.toLowerCase() : "";

  if (typeKey === "content_plan") {
    return {
      type: "object",
      properties: {
        kind: { type: "string" },
        moduleTitle: { type: "string" },
        sourceTopics: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              title: { type: "string" },
              description: { type: "string" },
              category: { type: "string" },
              relevantChunkIds: { type: "array", items: { type: "string" } },
            },
            required: ["id", "title", "description", "category", "relevantChunkIds"],
          },
        },
        sessions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              index: { type: "integer" },
              title: { type: "string" },
              description: { type: "string" },
              coreConcepts: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: { type: "string" },
                    name: { type: "string" },
                    category: { type: "string" },
                    description: { type: "string" },
                    sourceChunkIds: { type: "array", items: { type: "string" } },
                  },
                  required: ["id", "name", "category", "description", "sourceChunkIds"],
                },
              },
              relevantChunkIds: { type: "array", items: { type: "string" } },
              targetFlashcardCount: { type: "integer" },
              targetQuizCount: { type: "integer" },
            },
            required: [
              "index",
              "title",
              "description",
              "coreConcepts",
              "relevantChunkIds",
              "targetFlashcardCount",
              "targetQuizCount",
            ],
          },
        },
        highYieldFacts: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              fact: { type: "string" },
              category: { type: "string" },
              sessionIndex: { type: "integer" },
            },
            required: ["id", "fact", "category", "sessionIndex"],
          },
        },
        citationChunkIds: { type: "array", items: { type: "string" } },
      },
      required: [
        "kind",
        "moduleTitle",
        "sourceTopics",
        "sessions",
        "highYieldFacts",
        "citationChunkIds",
      ],
    };
  }

  if (typeKey === "sessions_batch") {
    return {
      type: "object",
      properties: {
        kind: { type: "string" },
        sessions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              index: { type: "integer" },
              title: { type: "string" },
              contentMarkdown: { type: "string" },
              citationChunkIds: { type: "array", items: { type: "string" } },
            },
            required: ["index", "title", "contentMarkdown", "citationChunkIds"],
          },
        },
      },
      required: ["kind", "sessions"],
    };
  }

  if (typeKey === "session" || typeKey === "lesson") {
    return {
      type: "object",
      properties: {
        kind: { type: "string" },
        title: { type: "string" },
        contentMarkdown: { type: "string" },
        citationChunkIds: { type: "array", items: { type: "string" } },
      },
      required: ["kind", "title", "contentMarkdown"],
    };
  }

  if (
    typeKey === "flashcards_batch" ||
    typeKey === "flashcard" ||
    typeKey === "flashcards"
  ) {
    return {
      type: "object",
      properties: {
        kind: { type: "string" },
        cards: {
          type: "array",
          items: {
            type: "object",
            properties: {
              sessionIndex: { type: "integer" },
              question: { type: "string" },
              answer: { type: "string" },
              explanation: { type: "string" },
              cardType: {
                type: "string",
                enum: [
                  "definition",
                  "mechanism",
                  "comparison",
                  "key_fact",
                  "application",
                  "clinical_reasoning",
                  "cloze",
                ],
              },
              difficulty: {
                type: "string",
                enum: ["easy", "medium", "hard"],
              },
              citationChunkIds: {
                type: "array",
                items: { type: "string" },
              },
            },
            required: ["question", "answer", "cardType", "difficulty"],
          },
        },
        citationChunkIds: {
          type: "array",
          items: { type: "string" },
        },
      },
      required: ["kind", "cards"],
    };
  }

  if (
    typeKey === "quizzes_batch" ||
    typeKey === "quiz" ||
    typeKey === "quizzes"
  ) {
    return {
      type: "object",
      properties: {
        kind: { type: "string" },
        questions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              sessionIndex: { type: "integer" },
              question: { type: "string" },
              questionType: { type: "string", enum: ["multiple_choice"] },
              choices: { type: "array", items: { type: "string" } },
              correctAnswer: { type: "string" },
              explanation: { type: "string" },
              difficulty: {
                type: "string",
                enum: ["easy", "medium", "hard"],
              },
              category: { type: "string" },
              citationChunkIds: { type: "array", items: { type: "string" } },
            },
            required: [
              "question",
              "questionType",
              "choices",
              "correctAnswer",
              "explanation",
            ],
          },
        },
        citationChunkIds: {
          type: "array",
          items: { type: "string" },
        },
      },
      required: ["kind", "questions"],
    };
  }

  if (typeKey === "studio_exam_questions") {
    return {
      type: "object",
      properties: {
        questions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              questionIndex: { type: "integer" },
              question: { type: "string" },
              questionType: { type: "string", enum: ["multiple_choice"] },
              choices: { type: "array", items: { type: "string" } },
              correctAnswer: { type: "string" },
              explanation: { type: "string" },
              difficulty: {
                type: "string",
                enum: ["easy", "medium", "hard"],
              },
              category: { type: "string" },
              topic: { type: "string" },
            },
            required: [
              "questionIndex",
              "question",
              "questionType",
              "choices",
              "correctAnswer",
              "explanation",
            ],
          },
        },
      },
      required: ["questions"],
    };
  }

  if (typeKey === "review_summary") {
    return {
      type: "object",
      properties: {
        kind: { type: "string" },
        title: { type: "string" },
        estimatedReadingMinutes: { type: "integer" },
        overview: { type: "string" },
        sections: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              keyPoints: {
                type: "array",
                items: { type: "string" },
              },
              mechanisms: {
                type: "array",
                items: { type: "string" },
              },
              classifications: {
                type: "array",
                items: { type: "string" },
              },
              comparisons: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    conceptA: { type: "string" },
                    conceptB: { type: "string" },
                    keyDifferences: { type: "string" },
                    axes: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          criterion: { type: "string" },
                          valueA: { type: "string" },
                          valueB: { type: "string" },
                        },
                        required: ["criterion", "valueA", "valueB"],
                      },
                    },
                  },
                  required: ["conceptA", "conceptB", "keyDifferences"],
                },
              },
              memorizationPoints: {
                type: "array",
                items: { type: "string" },
              },
              examPoints: {
                type: "array",
                items: { type: "string" },
              },
              citationChunkIds: {
                type: "array",
                items: { type: "string" },
              },
              relatedSessionIds: {
                type: "array",
                items: { type: "string" },
              },
              relatedConceptIds: {
                type: "array",
                items: { type: "string" },
              },
            },
            required: ["title", "keyPoints", "citationChunkIds"],
          },
        },
        finalTakeaways: {
          type: "array",
          items: { type: "string" },
        },
        citationChunkIds: {
          type: "array",
          items: { type: "string" },
        },
      },
      required: ["kind", "title", "overview", "sections"],
    };
  }

  if (
    typeKey === "generated_presentation_slide" ||
    typeKey === "presentation_slide"
  ) {
    return {
      type: "object",
      properties: {
        title: { type: "string" },
        subtitle: { type: "string" },
        content: {
          type: "array",
          items: {
            type: "object",
            properties: {
              type: {
                type: "string",
                enum: ["text", "bullet_list", "table"],
              },
              content: { type: "string" },
              claims: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    text: { type: "string" },
                    chunkIds: {
                      type: "array",
                      items: { type: "string" },
                    },
                    evidenceStatus: {
                      type: "string",
                      enum: ["supported", "insufficient_evidence"],
                    },
                  },
                  required: ["text", "chunkIds", "evidenceStatus"],
                },
              },
            },
            required: ["type", "content", "claims"],
          },
        },
        speakerNotes: { type: "string" },
        citations: {
          type: "array",
          items: {
            type: "object",
            properties: {
              chunkId: { type: "string" },
              referenceId: { type: "string" },
            },
            required: ["chunkId"],
          },
        },
      },
      required: ["title", "content", "speakerNotes", "citations"],
    };
  }

  if (typeKey === "mind_map_skeleton") {
    const buildSkeletonLevel = (remainingDepth: number): Record<string, unknown> => {
      const baseProps: Record<string, unknown> = {
        id: { type: "string" },
        title: { type: "string" },
        nodeRole: { type: "string", enum: ["category", "concept"] },
        category: {
          type: "string",
          enum: ["drug", "disease", "cellular_mechanism", "biochemistry", "general"],
        },
      };
      const required = ["id", "title", "nodeRole", "category"];
      if (remainingDepth > 0) {
        baseProps.children = {
          type: "array",
          items: buildSkeletonLevel(remainingDepth - 1),
        };
        required.push("children");
      }
      return {
        type: "object",
        properties: baseProps,
        required,
      };
    };

    return {
      type: "object",
      properties: {
        root: buildSkeletonLevel(5),
      },
      required: ["root"],
    };
  }

  if (typeKey === "mind_map_hydration") {
    return {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              shortDescription: { type: "string" },
              keyPoints: { type: "array", items: { type: "string" } },
              examTips: { type: "array", items: { type: "string" } },
              category: {
                type: "string",
                enum: ["drug", "disease", "cellular_mechanism", "biochemistry", "general"],
              },
              structuredDetails: {
                type: "object",
                properties: {
                  mechanismOfAction: { type: "string" },
                  indications: { type: "array", items: { type: "string" } },
                  drugClass: { type: "string" },
                  pharmacology: { type: "string" },
                  adverseEffects: { type: "array", items: { type: "string" } },
                  contraindications: { type: "array", items: { type: "string" } },
                  interactions: { type: "array", items: { type: "string" } },
                  clinicalPearls: { type: "array", items: { type: "string" } },
                  commonPitfalls: { type: "array", items: { type: "string" } },
                  relatedConcepts: { type: "array", items: { type: "string" } },
                },
              },
            },
            required: ["id", "shortDescription", "keyPoints"],
          },
        },
      },
      required: ["items"],
    };
  }

  if (typeKey === "mind_map_coverage") {
    return {
      type: "object",
      properties: {
        overallCoverageScore: { type: "number" },
        missingConcepts: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              suggestedParentId: { type: "string" },
              nodeRole: { type: "string", enum: ["category", "concept"] },
              category: {
                type: "string",
                enum: ["drug", "disease", "cellular_mechanism", "biochemistry", "general"],
              },
              shortDescription: { type: "string" },
              keyPoints: { type: "array", items: { type: "string" } },
              examTips: { type: "array", items: { type: "string" } },
            },
            required: ["title", "suggestedParentId", "nodeRole", "shortDescription"],
          },
        },
        ungroundedNodeIds: { type: "array", items: { type: "string" } },
      },
      required: ["overallCoverageScore", "missingConcepts"],
    };
  }

  // If already a full schema object with properties:
  if (schemaObj.properties && typeof schemaObj.properties === "object") {
    const rawProps = schemaObj.properties as Record<string, unknown>;
    const propKeys = Object.keys(rawProps);
    const existingReq = Array.isArray(schemaObj.required)
      ? (schemaObj.required as string[])
      : [];
    const requiredKeys = Array.from(new Set([...existingReq, ...propKeys]));

    return {
      type: "object",
      required: requiredKeys,
      properties: schemaObj.properties,
    };
  }

  return null;
}

export class GeminiModelGateway implements ModelGateway {
  readonly provider = "gemini" as const;
  private readonly keyPool: GeminiKeyPool;
  private readonly modelName: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly socksProxyUrl?: string;
  private readonly proxyAgent?: SocksProxyAgent;
  private readonly modelOutputTokenLimitCache = new Map<
    string,
    { limit: number | null; expiresAt: number }
  >();

  get model(): string {
    return this.modelName;
  }

  constructor(options: GeminiModelGatewayOptions) {
    if (options.keyPool) {
      this.keyPool = options.keyPool;
    } else if (options.keyConfigs && options.keyConfigs.length > 0) {
      this.keyPool = new GeminiKeyPool(options.keyConfigs, {
        redis: options.redis,
        quotas: options.quotas,
      });
    } else if (options.apiKeys && options.apiKeys.length > 0) {
      this.keyPool = new GeminiKeyPool(options.apiKeys, {
        redis: options.redis,
        quotas: options.quotas,
      });
    } else if (options.apiKey && options.apiKey.trim().length > 0) {
      this.keyPool = new GeminiKeyPool([options.apiKey], {
        redis: options.redis,
        quotas: options.quotas,
      });
    } else {
      const envKeys = [
        ...(process.env.GEMINI_API_KEYS ? process.env.GEMINI_API_KEYS.split(",") : []),
        process.env.GEMINI_API_KEY_1,
        process.env.GEMINI_API_KEY_2,
        process.env.GEMINI_API_KEY_3,
        process.env.GEMINI_API_KEY,
      ].filter((k): k is string => Boolean(k && k.trim().length > 0));

      if (envKeys.length > 0) {
        this.keyPool = new GeminiKeyPool(envKeys, {
          redis: options.redis,
          quotas: options.quotas,
        });
      } else {
        throw new DomainError(
          "unprocessable",
          "GEMINI_API_KEY is required when AI_PROVIDER is 'gemini'",
        );
      }
    }

    this.modelName = options.modelName?.trim() || DEFAULT_GEMINI_MODEL;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.sleepFn = options.sleepFn ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    this.socksProxyUrl = options.socksProxyUrl?.trim() || undefined;

    if (options.fetchFn) {
      this.fetchFn = options.fetchFn;
    } else if (this.socksProxyUrl) {
      this.proxyAgent = new SocksProxyAgent(this.socksProxyUrl);
      this.fetchFn = createSocksProxyFetch(this.proxyAgent, {
        customTransport: options.customTransport,
      });
    } else {
      this.fetchFn = globalThis.fetch;
    }
  }

  /**
   * Check if SOCKS5 proxy is configured for this gateway.
   */
  isProxyConfigured(): boolean {
    return Boolean(this.socksProxyUrl);
  }

  /**
   * Clean up proxy agent sockets and resources.
   */
  destroy(): void {
    if (this.proxyAgent) {
      this.proxyAgent.destroy();
    }
  }

  /**
   * Return the underlying GeminiKeyPool instance.
   */
  getKeyPool(): GeminiKeyPool {
    return this.keyPool;
  }

  /**
   * Resolve the official outputTokenLimit for a Gemini model via GET /v1beta/models/{model}.
   * - Success (outputTokenLimit > 0): cached for 1 hour (3_600_000ms).
   * - 404 or missing/invalid outputTokenLimit: negative-cached for 5 minutes (300_000ms).
   * - 429, 5xx, timeout, or transient network errors: negative-cached for 1 minute (60_000ms).
   * - Caller-aborted requests: never cached.
   * Returns undefined if unavailable (never guesses a fallback cap).
   */
  private async resolveModelOutputTokenLimit(
    modelName: string,
    apiKey: string,
    signal?: AbortSignal,
  ): Promise<number | undefined> {
    const cached = this.modelOutputTokenLimitCache.get(modelName);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.limit ?? undefined;
    }

    const url = `${GEMINI_API_BASE_URL}/${encodeURIComponent(modelName)}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), Math.min(this.timeoutMs, 5000));
    const abortListener = () => controller.abort(signal?.reason);
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timeoutId);
        return undefined;
      }
      signal.addEventListener("abort", abortListener, { once: true });
    }

    try {
      const res = await this.fetchFn(url, {
        method: "GET",
        headers: {
          "x-goog-api-key": apiKey,
        },
        signal: controller.signal,
      });
      if (!res.ok) {
        if (!signal?.aborted) {
          const ttlMs = res.status === 404 ? 300_000 : 60_000;
          this.modelOutputTokenLimitCache.set(modelName, {
            limit: null,
            expiresAt: Date.now() + ttlMs,
          });
        }
        return undefined;
      }
      const data = (await res.json()) as { outputTokenLimit?: unknown };
      if (
        typeof data?.outputTokenLimit === "number" &&
        Number.isFinite(data.outputTokenLimit) &&
        data.outputTokenLimit > 0
      ) {
        const limit = Math.floor(data.outputTokenLimit);
        this.modelOutputTokenLimitCache.set(modelName, {
          limit,
          expiresAt: Date.now() + 3_600_000,
        });
        return limit;
      }
      if (!signal?.aborted) {
        this.modelOutputTokenLimitCache.set(modelName, {
          limit: null,
          expiresAt: Date.now() + 300_000,
        });
      }
      return undefined;
    } catch {
      if (!signal?.aborted) {
        this.modelOutputTokenLimitCache.set(modelName, {
          limit: null,
          expiresAt: Date.now() + 60_000,
        });
      }
      return undefined;
    } finally {
      clearTimeout(timeoutId);
      if (signal) {
        signal.removeEventListener("abort", abortListener);
      }
    }
  }

  /**
   * Helper to sanitize text by redacting all API keys managed by the pool and proxy credentials.
   */
  private sanitize(str: string): string {
    let sanitized = this.keyPool.sanitize(str);
    if (this.socksProxyUrl) {
      try {
        const parsed = new URL(this.socksProxyUrl);
        if (parsed.password) {
          sanitized = sanitized.replaceAll(parsed.password, "[REDACTED_PROXY_PASSWORD]");
        }
        if (parsed.username) {
          sanitized = sanitized.replaceAll(parsed.username, "[REDACTED_PROXY_USER]");
        }
      } catch {
        // ignore
      }
    }
    sanitized = sanitized.replace(
      /:\/\/[^:@\s]+:[^@\s]+@/g,
      "://[REDACTED_PROXY_USER]:[REDACTED_PROXY_PASSWORD]@",
    );
    return sanitized;
  }

  /**
   * Calculate exponential backoff with jitter for transient retries.
   * delay = min(maxMs, baseMs * 2^attempt + jitter)
   */
  private calculateBackoffMs(attempt: number, baseMs = 1000, maxMs = 10000): number {
    const exponential = baseMs * Math.pow(2, attempt);
    const jitter = Math.floor(Math.random() * 500);
    return Math.min(maxMs, exponential + jitter);
  }

  /**
   * Structured safe logging helper.
   * Outputs request metadata without leaking secrets, prompt contents, or user data.
   */
  private logRequestEvent(params: {
    event: "attempt" | "retry" | "success" | "failover" | "error";
    slotId: string;
    model: string;
    attempt: number;
    maxAttempts: number;
    status?: number;
    geminiCode?: number;
    geminiStatus?: string;
    geminiMessage?: string;
    durationMs: number;
    delayMs?: number;
    decision?: string;
    req: CompletionRequest;
  }): void {
    const sanitizedMsg = params.geminiMessage ? this.sanitize(params.geminiMessage) : undefined;
    const docId = params.req.documentId || "unknown";
    const corrId = params.req.correlationId || "unknown";
    const jobId = params.req.jobId || corrId;
    const stage = params.req.stage || "generation";
    const loggedModel = params.model || this.modelName;

    const statusStr = params.status !== undefined ? `HTTP ${params.status}` : "Network/Timeout";
    const errSnippet = sanitizedMsg
      ? ` (${params.geminiStatus ? `[${params.geminiStatus}] ` : ""}${sanitizedMsg.slice(0, 150)})`
      : "";
    const delayStr = params.delayMs !== undefined ? ` in ${(params.delayMs / 1000).toFixed(1)}s` : "";

    process.stdout.write(
      `[gemini-gateway] [provider: ${this.provider}, model: ${loggedModel}, slot: ${params.slotId}] [stage: ${stage}, job: ${jobId}, doc: ${docId}] ${params.event.toUpperCase()} (${statusStr}${errSnippet}, attempt ${params.attempt}/${params.maxAttempts}, ${params.durationMs}ms). Decision: ${params.decision || "none"}${delayStr}\n`,
    );
  }

  /**
   * Classify an error to decide if key failover/switch or transient retry should be executed.
   */
  private classifyError(err: unknown): {
    type: "switch" | "rethrow";
    reason?: "invalid" | "quota_exhausted" | "rate_limited" | "server_error" | "model_unavailable";
    cooldownMs?: number;
  } {
    if (!(err instanceof GeminiHttpError)) {
      return { type: "rethrow" };
    }

    const { status, body, geminiStatus, geminiMessage } = err;
    const lower = `${body} ${geminiStatus || ""} ${geminiMessage || ""}`.toLowerCase();

    // 400 Bad Request (schema, prompt, invalid request) -> non-retryable, never marks RPD
    if (status === 400) {
      return { type: "rethrow" };
    }

    // 404 Not Found -> Model Access / Unknown Model for this project
    if (status === 404) {
      return {
        type: "switch",
        reason: "model_unavailable",
        cooldownMs: 60 * 60 * 1000,
      };
    }

    // 401 Unauthorized -> Invalid Key
    if (status === 401) {
      return { type: "switch", reason: "invalid" };
    }

    // 403 Forbidden -> Inspect body carefully: API Key Invalid vs RPD Quota vs Model Access vs Permission
    if (status === 403) {
      if (
        lower.includes("api_key_invalid") ||
        lower.includes("api key not valid") ||
        lower.includes("api key expired") ||
        lower.includes("invalid api key") ||
        lower.includes("api_key_not_found")
      ) {
        return { type: "switch", reason: "invalid" };
      }
      if (
        lower.includes("generaterequestsperday") ||
        lower.includes("generate_requests_per_day") ||
        lower.includes("requestsperday") ||
        lower.includes("requests_per_day") ||
        lower.includes("daily quota")
      ) {
        return {
          type: "switch",
          reason: "quota_exhausted",
          cooldownMs: msUntilNextPacificMidnight(),
        };
      }
      if (
        lower.includes("model") &&
        (lower.includes("not found") ||
          lower.includes("not supported") ||
          lower.includes("not enabled") ||
          lower.includes("not available") ||
          lower.includes("unavailable") ||
          lower.includes("does not have access"))
      ) {
        return {
          type: "switch",
          reason: "model_unavailable",
          cooldownMs: 60 * 60 * 1000,
        };
      }
      // General Permission / Billing 403 -> non-retryable, never marks RPD
      return { type: "rethrow" };
    }

    // 429 Too Many Requests -> Strictly separate RPD exceeded vs RPM/TPM rate limit
    if (status === 429) {
      if (
        lower.includes("generaterequestsperday") ||
        lower.includes("generate_requests_per_day") ||
        lower.includes("requestsperday") ||
        lower.includes("requests_per_day") ||
        lower.includes("daily quota") ||
        lower.includes("perday") ||
        lower.includes("per_day")
      ) {
        return {
          type: "switch",
          reason: "quota_exhausted",
          cooldownMs: msUntilNextPacificMidnight(),
        };
      }
      const match = body.match(/retry in ([0-9.]+)\s*s/i);
      if (match && match[1]) {
        const cooldownSec = Math.ceil(parseFloat(match[1])) + 2;
        return {
          type: "switch",
          reason: "rate_limited",
          cooldownMs: cooldownSec * 1000,
        };
      }
      // RPM / TPM temporary cooldown (does NOT mark RPD exhausted)
      return {
        type: "switch",
        reason: "rate_limited",
        cooldownMs: 30 * 1000,
      };
    }

    // 500 / 502 / 503 / 504 Server Errors (transient provider overload / outage)
    if (status === 500 || status === 502 || status === 503 || status === 504) {
      return {
        type: "switch",
        reason: "server_error",
        // Transient server errors do NOT apply client key cooldown
      };
    }

    return { type: "rethrow" };
  }

  /**
   * Throw appropriate DomainError corresponding to a GeminiHttpError.
   */
  private throwClassifiedError(httpErr: GeminiHttpError): never {
    const errorDetails = this.sanitize(
      httpErr.geminiMessage ||
      (httpErr.body.trim().length > 0 ? httpErr.body.slice(0, 300) : httpErr.statusText),
    );
    const lower = `${httpErr.body} ${httpErr.geminiStatus || ""} ${httpErr.geminiMessage || ""}`.toLowerCase();

    // Preserve technical details in server logs; never expose raw upstream text to UI.
    process.stderr.write(
      `[gemini-gateway] classified error status=${httpErr.status} geminiStatus=${httpErr.geminiStatus ?? "unknown"} details=${errorDetails}\n`,
    );

    if (httpErr.status === 503) {
      throw new DomainError(
        "AI_SERVICE_TEMPORARILY_UNAVAILABLE",
        "سرویس هوش مصنوعی موقتاً در دسترس نیست.",
        { provider: "gemini", httpStatus: 503, reason: "high_demand" },
      );
    }
    if (httpErr.status === 504) {
      throw new DomainError(
        "timeout",
        "مهلت زمانی پاسخ‌دهی سرویس هوش مصنوعی به پایان رسید.",
        { provider: "gemini", httpStatus: 504, reason: "gateway_timeout" },
      );
    }
    if (httpErr.status === 502) {
      throw new DomainError(
        "service_unavailable",
        "ارتباط با سرویس هوش مصنوعی موقتاً برقرار نشد.",
        { provider: "gemini", httpStatus: 502, reason: "bad_gateway" },
      );
    }
    if (httpErr.status === 500) {
      throw new DomainError(
        "service_unavailable",
        "سرویس هوش مصنوعی موقتاً با خطای داخلی مواجه شد.",
        { provider: "gemini", httpStatus: 500, reason: "upstream_internal_error" },
      );
    }
    if (httpErr.status === 429) {
      const isDailyQuota = lower.includes("generaterequestsperday") || lower.includes("daily quota");
      throw new DomainError(
        "rate_limit_exceeded",
        isDailyQuota
          ? "سهمیه روزانه سرویس هوش مصنوعی تکمیل شده است."
          : "تعداد درخواست‌ها به سرویس هوش مصنوعی موقتاً به سقف مجاز رسیده است.",
        { provider: "gemini", httpStatus: 429, reason: isDailyQuota ? "quota_exhausted" : "rate_limited" },
      );
    }
    if (httpErr.status === 401) {
      throw new DomainError(
        "unauthorized",
        "خطا در احراز هویت سرویس هوش مصنوعی.",
        { provider: "gemini", httpStatus: 401, reason: "api_key_invalid" },
      );
    }
    if (httpErr.status === 403) {
      if (
        lower.includes("model") &&
        (lower.includes("not found") ||
          lower.includes("not supported") ||
          lower.includes("not enabled") ||
          lower.includes("not available") ||
          lower.includes("unavailable") ||
          lower.includes("does not have access"))
      ) {
        throw new DomainError(
          "service_unavailable",
          "مدل هوش مصنوعی در حال حاضر در دسترس نیست.",
          { provider: "gemini", httpStatus: 403, reason: "model_unavailable" },
        );
      }
      const isQuota =
        lower.includes("generaterequestsperday") ||
        lower.includes("quota") ||
        lower.includes("ratelimitexceeded") ||
        lower.includes("resource_exhausted");
      throw new DomainError(
        isQuota ? "rate_limit_exceeded" : "forbidden",
        isQuota
          ? "سهمیه سرویس هوش مصنوعی تکمیل شده است."
          : "دسترسی به سرویس هوش مصنوعی مجاز نیست.",
        { provider: "gemini", httpStatus: 403, reason: isQuota ? "quota_exhausted" : "forbidden" },
      );
    }
    if (httpErr.status === 404) {
      throw new DomainError(
        "not_found",
        "مدل یا مسیر سرویس هوش مصنوعی یافت نشد.",
        { provider: "gemini", httpStatus: 404, reason: "not_found" },
      );
    }

    throw new DomainError(
      "unprocessable",
      "درخواست ارسالی به سرویس هوش مصنوعی معتبر نیست.",
      { provider: "gemini", httpStatus: httpErr.status, reason: "unprocessable" },
    );
  }

  /**
   * Parse structured Gemini completion response.
   */
  private parseResponse(
    responseText: string,
    req?: CompletionRequest,
    modelOverride?: string,
  ): CompletionResult {
    let data: {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
          role?: string;
        };
        finishReason?: string;
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
      modelVersion?: string;
    };

    try {
      data = JSON.parse(responseText);
    } catch (err) {
      throw new DomainError(
        "unprocessable",
        `Failed to parse Gemini response JSON: ${this.sanitize(String(err))}`,
      );
    }

    const candidate = data.candidates?.[0];
    const part = candidate?.content?.parts?.[0];
    const rawText = part?.text;

    const inputTokens = data.usageMetadata?.promptTokenCount ?? 0;
    const outputTokens = data.usageMetadata?.candidatesTokenCount ?? 0;
    const finishReason = candidate?.finishReason ?? "STOP";
    const normalizedFinishReason = finishReason.toUpperCase();
    const model = data.modelVersion ?? this.modelName;
    const responseLength = rawText ? rawText.length : 0;

    if (normalizedFinishReason === "MAX_TOKENS" || normalizedFinishReason === "LENGTH") {
      process.stderr.write(
        `[GENERATION] gemini_truncated_response: stage=${req?.stage ?? "unknown"} model=${model} finishReason=${finishReason} inputTokens=${inputTokens} outputTokens=${outputTokens} responseLength=${responseLength}\n`,
      );
      throw new DomainError(
        "unprocessable",
        `GEMINI_RESPONSE_TRUNCATED: Model response truncated due to MAX_TOKENS limit (stage: ${req?.stage ?? "unknown"}, model: ${model}, outputTokens: ${outputTokens}, responseLength: ${responseLength}).`,
      );
    }

    if (
      normalizedFinishReason === "SAFETY" ||
      normalizedFinishReason === "RECITATION" ||
      normalizedFinishReason === "LANGUAGE"
    ) {
      process.stderr.write(
        `[GENERATION] gemini_blocked_response: stage=${req?.stage ?? "unknown"} model=${model} finishReason=${finishReason}\n`,
      );
      throw new DomainError(
        "unprocessable",
        `GEMINI_RESPONSE_BLOCKED: Model response blocked by provider policy (stage: ${req?.stage ?? "unknown"}, model: ${model}, reason: ${finishReason}).`,
      );
    }

    if (!rawText || rawText.trim().length === 0) {
      throw new DomainError(
        "unprocessable",
        "Gemini API returned an empty completion response",
      );
    }

    const resolvedModel = modelOverride || model;
    process.stdout.write(
      `[GENERATION] gemini_response_metrics: stage=${req?.stage ?? "unknown"} model=${resolvedModel} finishReason=${finishReason} inputTokens=${inputTokens} outputTokens=${outputTokens} responseLength=${responseLength}\n`,
    );

    return {
      text: rawText.trim(),
      model: resolvedModel,
      usage: {
        inputTokens,
        outputTokens,
      },
      finishReason,
    };
  }

  /**
   * Execute a completion request against Gemini with Multi-Key Failover & Bounded Retries.
   *
   * Architectural rules:
   * - Total requests sent to Google across all attempts and keys is strictly bounded by maxTotalAttempts (3).
   * - Exponential backoff with jitter is applied before retrying transient errors.
   * - Server errors (503) are retried with backoff without needlessly churning the keypool.
   * - Key rotation happens for 429/401/403 (quota/auth) when healthy keys exist.
   * - Zero fallback to Groq or secondary providers.
   */
  async complete(req: CompletionRequest): Promise<CompletionResult> {
    // 0. Pre-flight check: Abort immediately if signal is already aborted
    if (req.signal?.aborted) {
      const reason = req.signal.reason;
      if (reason instanceof Error) {
        throw reason;
      }
      const abortErr = new Error(
        typeof reason === "string" ? reason : "Gemini API request was aborted prior to execution",
      );
      abortErr.name = "AbortError";
      throw abortErr;
    }

    // 1. Separate system instructions from conversation contents
    const systemParts: Array<{ text: string }> = [];
    const contents: Array<{
      role: "user" | "model";
      parts: Array<{ text: string }>;
    }> = [];

    for (const msg of req.messages) {
      if (msg.role === "system") {
        systemParts.push({ text: msg.content });
      } else {
        contents.push({
          role: msg.role === "assistant" ? "model" : "user",
          parts: [{ text: msg.content }],
        });
      }
    }

    if (contents.length === 0) {
      contents.push({
        role: "user",
        parts: [{ text: "Generate structured study content." }],
      });
    }

    // 2. Build Gemini REST API request body
    const adaptedSchema = req.jsonSchema
      ? adaptToGeminiJsonSchema(req.jsonSchema)
      : null;

    const isExplicitJson =
      Boolean(req.jsonSchema) ||
      (req as { responseFormat?: unknown }).responseFormat === "json" ||
      (req as { responseFormat?: { type?: string } }).responseFormat?.type === "json_object";

    const generationConfig: Record<string, unknown> = {
      temperature: req.temperature ?? 0.2,
      ...(req.maxTokens ? { maxOutputTokens: req.maxTokens } : {}),
      ...(adaptedSchema ? { responseSchema: adaptedSchema } : {}),
    };

    if (isExplicitJson) {
      generationConfig.responseMimeType = "application/json";
    }

    const promptChars = req.messages.reduce(
      (acc, m) => acc + (m.content ? m.content.length : 0),
      0,
    );
    const estimatedTokens = Math.ceil(promptChars / 3.5) + (req.maxTokens ?? 2048);
    const isInteractive =
      req.stage === "interactive" ||
      req.stage === "assistant" ||
      req.routeKey === "assistant" ||
      (req as { priority?: string }).priority === "high";

    const route =
      req.model || req.routeKey || req.stage
        ? resolveGeminiModelRoute(req.routeKey ?? req.stage, {
            overrideModel: req.model,
            overrideFallbackModels: req.fallbackModels,
            disableFallback: req.disableModelFallback,
          })
        : { primaryModel: this.modelName, fallbackModels: [] };

    const candidateModels = Array.from(
      new Set([route.primaryModel, ...route.fallbackModels]),
    );
    const timeoutPolicy =
      req.routeKey || req.stage
        ? resolveGeminiTimeoutFallbackPolicy(req.routeKey ?? req.stage)
        : undefined;
    const minViableAttemptMs = timeoutPolicy
      ? Math.min(15_000, this.timeoutMs)
      : 0;
    const deadlineAt = timeoutPolicy
      ? Date.now() + timeoutPolicy.maxTotalDurationMs
      : undefined;
    const failedModelsForRequest = new Set<string>();
    let totalTimeoutNetworkAttempts = 0;
    let lastTimeoutNetworkReason: "timeout" | "network_error" = "timeout";
    let lastTimeoutNetworkMessage = "";
    const maxTransientRetriesPerModel = 2;
    const maxProjectSwitchesPerModel = Math.max(3, this.keyPool.getAllKeys().length + 1);
    const maxTotalAttempts = maxTransientRetriesPerModel + maxProjectSwitchesPerModel + 1;
    let lastError: Error | null = null;

    for (let modelIdx = 0; modelIdx < candidateModels.length; modelIdx++) {
      const activeModel = candidateModels[modelIdx];
      if (failedModelsForRequest.has(activeModel)) {
        continue;
      }
      const hasNextModel = timeoutPolicy
        ? candidateModels
            .slice(modelIdx + 1)
            .some((m) => !failedModelsForRequest.has(m))
        : modelIdx < candidateModels.length - 1;
      const normalizedGenConfig = normalizeGeminiGenerationConfig(
        activeModel,
        generationConfig,
      );
      const requestBody: Record<string, unknown> = {
        contents,
        generationConfig: normalizedGenConfig,
      };
      if (systemParts.length > 0) {
        requestBody.systemInstruction = {
          parts: systemParts,
        };
      }

      const url = `${GEMINI_API_BASE_URL}/${encodeURIComponent(activeModel)}:generateContent`;
      let shouldTryNextModel = false;
      let transientRetriesUsed = 0;
      let projectSwitchesUsed = 0;

      for (let attempt = 0; attempt < maxTotalAttempts; attempt++) {
        let attemptTimeoutMs = this.timeoutMs;
        if (timeoutPolicy && deadlineAt !== undefined) {
          const remainingBeforeAttempt = deadlineAt - Date.now();
          if (remainingBeforeAttempt < minViableAttemptMs) {
            const budgetErrMsg =
              lastTimeoutNetworkMessage ||
              `Gemini API request budget exhausted before starting ${activeModel} (${Math.max(0, remainingBeforeAttempt)}ms remaining < ${minViableAttemptMs}ms minimum)`;
            this.logRequestEvent({
              event: "error",
              slotId: "none",
              model: activeModel,
              attempt: totalTimeoutNetworkAttempts,
              maxAttempts: timeoutPolicy.maxTotalAttempts,
              geminiMessage: budgetErrMsg,
              durationMs: 0,
              decision: `Remaining budget (${Math.max(0, remainingBeforeAttempt)}ms) below minViableAttemptMs (${minViableAttemptMs}ms). Stopping without new request`,
              req,
            });
            throw new DomainError("service_unavailable", budgetErrMsg, {
              provider: "gemini",
              reason: lastTimeoutNetworkReason,
              model: activeModel,
              attempts: totalTimeoutNetworkAttempts,
            });
          }
          const modelTimeoutCap =
            modelIdx === 0
              ? timeoutPolicy.primaryAttemptTimeoutMs
              : timeoutPolicy.fallbackAttemptTimeoutMs;
          attemptTimeoutMs = Math.min(this.timeoutMs, modelTimeoutCap, remainingBeforeAttempt);
        }

        let slot: GeminiKeySlot;
        let reservationId: string | undefined;
        try {
          const acquired = await this.keyPool.acquireKeySlotAsync({
            model: activeModel,
            isInteractive,
            estimatedTokens,
            correlationId: req.correlationId || req.jobId,
          });
          slot = acquired.slot;
          reservationId = acquired.reservationId;
        } catch (poolErr) {
          if (poolErr instanceof DomainError && poolErr.code === "rate_limit_exceeded") {
            const detailReason =
              typeof poolErr.details === "object" && poolErr.details !== null
                ? (poolErr.details as { reason?: string }).reason
                : undefined;
            if (
              hasNextModel &&
              (detailReason === "rpd_exceeded" || detailReason === "model_unavailable")
            ) {
              lastError = poolErr;
              shouldTryNextModel = true;
              break;
            }
            if (lastError) {
              if (lastError instanceof GeminiHttpError) {
                this.throwClassifiedError(lastError);
              }
              throw lastError;
            }
          }
          throw poolErr;
        }

      const startTime = Date.now();
      const attemptController = new AbortController();
      let isInternalTimeout = false;
      const attemptTimer = setTimeout(() => {
        isInternalTimeout = true;
        attemptController.abort();
      }, attemptTimeoutMs);

      const abortListener = () => {
        attemptController.abort(req.signal?.reason);
      };
      if (req.signal) {
        req.signal.addEventListener("abort", abortListener, { once: true });
      }

      let attemptRequestBody = requestBody;
      if (req.useModelMaxOutputTokens && !req.maxTokens) {
        const officialLimit = await this.resolveModelOutputTokenLimit(
          activeModel,
          slot.apiKey,
          attemptController.signal,
        );
        const attemptGenConfig: Record<string, unknown> = {
          ...normalizedGenConfig,
        };
        if (officialLimit !== undefined) {
          attemptGenConfig.maxOutputTokens = officialLimit;
        } else {
          delete attemptGenConfig.maxOutputTokens;
        }
        attemptRequestBody = {
          ...requestBody,
          generationConfig: attemptGenConfig,
        };
        process.stdout.write(
          `[gemini-gateway] model_output_limit_policy: stage=${req.stage ?? "unknown"} model=${activeModel} maxOutputTokens=${attemptGenConfig.maxOutputTokens ?? "omitted(model_default_max)"} correlationId=${req.correlationId}\n`,
        );
      }

      let response: Response;
      let responseText = "";
      let durationMs = 0;

      try {
        response = await this.fetchFn(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Connection": "close",
            "x-goog-api-key": slot.apiKey,
          },
          body: JSON.stringify(attemptRequestBody),
          signal: attemptController.signal,
        });
        durationMs = Date.now() - startTime;
        clearTimeout(attemptTimer);
        responseText = await response.text();
      } catch (fetchErr) {
        clearTimeout(attemptTimer);
        durationMs = Date.now() - startTime;
        const isUserAbort = Boolean(req.signal?.aborted);
        const isTimeout = !isUserAbort && isInternalTimeout;
        const isExternalAbortError =
          !isUserAbort &&
          !isTimeout &&
          typeof fetchErr === "object" &&
          fetchErr !== null &&
          "name" in fetchErr &&
          (fetchErr as { name?: unknown }).name === "AbortError";

        if (reservationId) {
          if (isTimeout) {
            // Under timeout uncertainty, retain prompt token consumption in rate limiter
            // to prevent burst rate limit violations on provider's side.
            const promptOnlyTokens = Math.ceil(promptChars / 3.5);
            await this.keyPool.reportSuccessAsync(slot.id, {
              reservationId,
              actualTokens: promptOnlyTokens > 0 ? promptOnlyTokens : estimatedTokens,
              model: activeModel,
            });
          } else {
            await this.keyPool.releaseReservationAsync(slot.id, reservationId);
          }
        }

        if (isUserAbort) {
          this.logRequestEvent({
            event: "error",
            slotId: slot.id,
            model: activeModel,
            attempt: attempt + 1,
            maxAttempts: maxTotalAttempts,
            geminiMessage: "Gemini API request was aborted by client signal",
            durationMs,
            req,
          });
          const reason = req.signal?.reason;
          if (reason instanceof Error) {
            throw reason;
          }
          const abortErr = new Error(
            typeof reason === "string" ? reason : "Gemini API request was aborted",
          );
          abortErr.name = "AbortError";
          throw abortErr;
        }

        const rawErr = isTimeout
          ? `Gemini API request timed out after ${attemptTimeoutMs}ms`
          : (fetchErr instanceof Error ? fetchErr.message : String(fetchErr));
        const sanitizedErr = this.sanitize(rawErr);

        if (timeoutPolicy && deadlineAt !== undefined && !isExternalAbortError) {
          totalTimeoutNetworkAttempts += 1;
          lastTimeoutNetworkReason = isTimeout ? "timeout" : "network_error";
          lastTimeoutNetworkMessage = isTimeout
            ? `Gemini API request timed out after ${attemptTimeoutMs}ms`
            : `Gemini API network error: ${sanitizedErr}`;
          const remainingAfterFailure = Math.max(0, deadlineAt - Date.now());
          const isFastNetworkError =
            !isTimeout && durationMs < timeoutPolicy.fastNetworkErrorThresholdMs;
          const canRetrySameModel =
            isFastNetworkError &&
            transientRetriesUsed < timeoutPolicy.maxFastRetriesPerModel &&
            totalTimeoutNetworkAttempts < timeoutPolicy.maxTotalAttempts &&
            remainingAfterFailure >= minViableAttemptMs;

          if (canRetrySameModel) {
            const delayMs = this.calculateBackoffMs(transientRetriesUsed, 1000, 5000);
            if (deadlineAt - Date.now() - delayMs >= minViableAttemptMs) {
              transientRetriesUsed += 1;
              this.logRequestEvent({
                event: "retry",
                slotId: slot.id,
                model: activeModel,
                attempt: totalTimeoutNetworkAttempts,
                maxAttempts: timeoutPolicy.maxTotalAttempts,
                geminiMessage: sanitizedErr,
                durationMs,
                delayMs,
                decision: `Fast network error retry on ${activeModel} (remainingBudgetMs=${Math.max(0, deadlineAt - Date.now())}ms)`,
                req,
              });
              await this.sleepFn(delayMs);
              continue;
            }
          }

          failedModelsForRequest.add(activeModel);
          const remainingForFallback = Math.max(0, deadlineAt - Date.now());
          const canFallbackToNextModel =
            hasNextModel &&
            !req.disableModelFallback &&
            totalTimeoutNetworkAttempts < timeoutPolicy.maxTotalAttempts &&
            remainingForFallback >= minViableAttemptMs;

          if (canFallbackToNextModel) {
            this.logRequestEvent({
              event: "failover",
              slotId: slot.id,
              model: activeModel,
              attempt: totalTimeoutNetworkAttempts,
              maxAttempts: timeoutPolicy.maxTotalAttempts,
              geminiMessage: sanitizedErr,
              durationMs,
              decision: `Model ${activeModel} failed (${lastTimeoutNetworkReason}). Falling back to next model (remainingBudgetMs=${remainingForFallback}ms)`,
              req,
            });
            shouldTryNextModel = true;
            break;
          }

          this.logRequestEvent({
            event: "error",
            slotId: slot.id,
            model: activeModel,
            attempt: totalTimeoutNetworkAttempts,
            maxAttempts: timeoutPolicy.maxTotalAttempts,
            geminiMessage: sanitizedErr,
            durationMs,
            decision: `All timeout/network recovery budget exhausted (remainingBudgetMs=${remainingForFallback}ms)`,
            req,
          });
          throw new DomainError("service_unavailable", lastTimeoutNetworkMessage, {
            provider: "gemini",
            reason: lastTimeoutNetworkReason,
            model: activeModel,
            attempts: totalTimeoutNetworkAttempts,
          });
        }

        if (transientRetriesUsed < maxTransientRetriesPerModel) {
          const delayMs = this.calculateBackoffMs(transientRetriesUsed);
          transientRetriesUsed += 1;
          this.logRequestEvent({
            event: "retry",
            slotId: slot.id,
            model: activeModel,
            attempt: attempt + 1,
            maxAttempts: maxTotalAttempts,
            geminiMessage: sanitizedErr,
            durationMs,
            delayMs,
            decision: isExternalAbortError
              ? `Retry after external abort on ${activeModel} (no model fallback) in ${(delayMs / 1000).toFixed(1)}s`
              : `Retry after network/timeout transient error in ${(delayMs / 1000).toFixed(1)}s`,
            req,
          });
          await this.sleepFn(delayMs);
          continue;
        }

        this.logRequestEvent({
          event: "error",
          slotId: slot.id,
          model: activeModel,
          attempt: attempt + 1,
          maxAttempts: maxTotalAttempts,
          geminiMessage: sanitizedErr,
          durationMs,
          decision: isExternalAbortError
            ? `All transient retries exhausted after external abort on ${activeModel} (no model fallback)`
            : "All network/timeout retries exhausted",
          req,
        });

        throw new DomainError(
          "service_unavailable",
          isTimeout
            ? `Gemini API request timed out after ${attemptTimeoutMs}ms`
            : `Gemini API network error: ${sanitizedErr}`,
        );
      } finally {
        clearTimeout(attemptTimer);
        if (req.signal) {
          req.signal.removeEventListener("abort", abortListener);
        }
      }

          // 3. Handle successful HTTP response (200-299)
      if (response.status >= 200 && response.status < 300) {
        let parsed: CompletionResult;
        try {
          parsed = this.parseResponse(responseText, req, activeModel);
        } catch (parseErr) {
          if (reservationId) {
            try {
              const data = JSON.parse(responseText);
              const inTok = data.usageMetadata?.promptTokenCount ?? 0;
              const outTok = data.usageMetadata?.candidatesTokenCount ?? 0;
              const actual = inTok + outTok;
              await this.keyPool.reportSuccessAsync(slot.id, {
                reservationId,
                actualTokens: actual > 0 ? actual : undefined,
                model: activeModel,
              });
            } catch {
              await this.keyPool.releaseReservationAsync(slot.id, reservationId);
            }
          }
          throw parseErr;
        }

        const actualTokens = (parsed.usage?.inputTokens ?? 0) + (parsed.usage?.outputTokens ?? 0);
        await this.keyPool.reportSuccessAsync(slot.id, {
          reservationId,
          actualTokens: actualTokens > 0 ? actualTokens : undefined,
          model: activeModel,
        });
        this.logRequestEvent({
          event: "success",
          slotId: slot.id,
          model: activeModel,
          attempt: attempt + 1,
          maxAttempts: maxTotalAttempts,
          status: response.status,
          durationMs,
          decision: "Request completed successfully",
          req,
        });

        return parsed;
      }

      // 4. Handle non-200 HTTP response
      const httpErr = new GeminiHttpError(response.status, response.statusText, responseText);
      lastError = httpErr;
      const classification = this.classifyError(httpErr);

      // Case A: Transient server error (500, 502, 503, 504)
      if (classification.reason === "server_error") {
        await this.keyPool.reportFailureAsync(slot.id, "server_error", undefined, {
          reservationId,
          model: activeModel,
        });

        if (transientRetriesUsed < maxTransientRetriesPerModel) {
          const delayMs = this.calculateBackoffMs(transientRetriesUsed);
          transientRetriesUsed += 1;
          this.logRequestEvent({
            event: "retry",
            slotId: slot.id,
            model: activeModel,
            attempt: attempt + 1,
            maxAttempts: maxTotalAttempts,
            status: httpErr.status,
            geminiCode: httpErr.geminiCode,
            geminiStatus: httpErr.geminiStatus,
            geminiMessage: httpErr.geminiMessage || httpErr.statusText,
            durationMs,
            delayMs,
            decision: `Transient server error. Retrying with exponential backoff & jitter in ${(delayMs / 1000).toFixed(1)}s`,
            req,
          });
          await this.sleepFn(delayMs);
          continue;
        }

        // If model capacity is exhausted (HTTP 503) after bounded retries and a fallback model exists,
        // move down the routing chain before surfacing AI_SERVICE_TEMPORARILY_UNAVAILABLE.
        if (hasNextModel && httpErr.status === 503) {
          this.logRequestEvent({
            event: "failover",
            slotId: slot.id,
            model: activeModel,
            attempt: attempt + 1,
            maxAttempts: maxTotalAttempts,
            status: httpErr.status,
            geminiCode: httpErr.geminiCode,
            geminiStatus: httpErr.geminiStatus,
            geminiMessage: httpErr.geminiMessage || httpErr.statusText,
            durationMs,
            decision: `Model ${activeModel} capacity exhausted (HTTP 503) after retries. Falling back to next model`,
            req,
          });
          shouldTryNextModel = true;
          break;
        }

        // All retries exhausted
        this.logRequestEvent({
          event: "error",
          slotId: slot.id,
          model: activeModel,
          attempt: attempt + 1,
          maxAttempts: maxTotalAttempts,
          status: httpErr.status,
          geminiCode: httpErr.geminiCode,
          geminiStatus: httpErr.geminiStatus,
          geminiMessage: httpErr.geminiMessage || httpErr.statusText,
          durationMs,
          decision: "All transient retries exhausted",
          req,
        });
        this.throwClassifiedError(httpErr);
      }

      // Case B: Key rotation switch (401, 403 quota/invalid, 429 rate/quota, 404/403 model_unavailable)
      if (classification.type === "switch" && classification.reason) {
        await this.keyPool.reportFailureAsync(
          slot.id,
          classification.reason,
          classification.cooldownMs,
          { reservationId, model: activeModel },
        );
        this.logRequestEvent({
          event: "failover",
          slotId: slot.id,
          model: activeModel,
          attempt: attempt + 1,
          maxAttempts: maxTotalAttempts,
          status: httpErr.status,
          geminiCode: httpErr.geminiCode,
          geminiStatus: httpErr.geminiStatus,
          geminiMessage: httpErr.geminiMessage || httpErr.statusText,
          durationMs,
          decision: `Failover: slot marked ${classification.reason} for model ${activeModel}. Switching to next project/key`,
          req,
        });

        const hasOtherHealthyProjects = await this.keyPool.hasOtherHealthyProjectsForModelAsync(
          slot.id,
          activeModel,
        );

        if (hasOtherHealthyProjects && projectSwitchesUsed < maxProjectSwitchesPerModel) {
          projectSwitchesUsed += 1;
          continue;
        }

        if (
          hasNextModel &&
          (classification.reason === "quota_exhausted" ||
            classification.reason === "model_unavailable")
        ) {
          shouldTryNextModel = true;
          break;
        }

        // No other project/model available or attempts exhausted
        this.throwClassifiedError(httpErr);
      }

      // Case C: Non-retryable error (400, 403 permission)
      if (reservationId) {
        await this.keyPool.releaseReservationAsync(slot.id, reservationId);
      }
      this.logRequestEvent({
        event: "error",
        slotId: slot.id,
        model: activeModel,
        attempt: attempt + 1,
        maxAttempts: maxTotalAttempts,
        status: httpErr.status,
        geminiCode: httpErr.geminiCode,
        geminiStatus: httpErr.geminiStatus,
        geminiMessage: httpErr.geminiMessage || httpErr.statusText,
        durationMs,
        decision: "Non-retryable request/client error. Rethrowing immediately",
        req,
      });
      this.throwClassifiedError(httpErr);
    }

      if (!shouldTryNextModel) {
        break;
      }
    }

    if (lastError instanceof GeminiHttpError) {
      this.throwClassifiedError(lastError);
    }

    if (lastError instanceof DomainError) {
      throw lastError;
    }

    throw new DomainError(
      "service_unavailable",
      "All Gemini API attempts failed.",
    );
  }

  async checkHealth(): Promise<{
    status: "healthy" | "unhealthy" | "degraded";
    provider: "gemini";
    model: string;
    latencyMs: number | null;
    reason?: string;
  }> {
    let slot: GeminiKeySlot | undefined;
    try {
      slot = this.keyPool.acquireKey();
    } catch {
      return {
        status: "unhealthy",
        provider: "gemini",
        model: this.modelName,
        latencyMs: null,
        reason: "All Gemini API key slots are currently exhausted or unavailable",
      };
    }
    const key = slot?.apiKey;
    const startTime = Date.now();
    const url = `${GEMINI_API_BASE_URL}/${this.modelName}`;

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), Math.min(this.timeoutMs, 5000));
      const res = await this.fetchFn(url, {
        method: "GET",
        headers: {
          "x-goog-api-key": key || "",
        },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const latencyMs = Date.now() - startTime;
      if (res.ok) {
        return {
          status: "healthy",
          provider: "gemini",
          model: this.modelName,
          latencyMs,
        };
      }

      const text = await res.text();
      let errorMsg = text;
      try {
        const json = JSON.parse(text) as { error?: { message?: string } };
        if (json?.error?.message) errorMsg = json.error.message;
      } catch {
        // ignore
      }

      if (res.status === 401) {
        return {
          status: "unhealthy",
          provider: "gemini",
          model: this.modelName,
          latencyMs: null,
          reason: `Gemini authentication failed: ${this.sanitize(errorMsg)}`,
        };
      }

      if (res.status === 429) {
        return {
          status: "degraded",
          provider: "gemini",
          model: this.modelName,
          latencyMs: null,
          reason: `Gemini rate limit exceeded: ${this.sanitize(errorMsg)}`,
        };
      }

      if (res.status === 403) {
        return {
          status: "degraded",
          provider: "gemini",
          model: this.modelName,
          latencyMs: null,
          reason: `Gemini quota exhausted: ${this.sanitize(errorMsg)}`,
        };
      }

      return {
        status: "unhealthy",
        provider: "gemini",
        model: this.modelName,
        latencyMs: null,
        reason: `Gemini health check returned status ${res.status}: ${this.sanitize(errorMsg)}`,
      };
    } catch (err: unknown) {
      const isTimeout = err instanceof Error && err.name === "AbortError";
      return {
        status: "unhealthy",
        provider: "gemini",
        model: this.modelName,
        latencyMs: null,
        reason: isTimeout ? "Gemini request timed out" : `Gemini connection failed: ${this.sanitize(err instanceof Error ? err.message : String(err))}`,
      };
    }
  }

  /**
   * Upload an audio buffer to Gemini Files API, poll until ACTIVE, and return { name, uri }.
   */
  private async uploadAudioFile(
    apiKey: string,
    audioData: Buffer,
    mimeType: string,
    signal: AbortSignal,
  ): Promise<{ name: string; uri: string }> {
    const uploadUrl = `${GEMINI_FILES_API_BASE_URL}/upload/v1beta/files`;
    const uploadRes = await this.fetchFn(uploadUrl, {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "Content-Type": mimeType,
        "X-Goog-Upload-Protocol": "raw",
      },
      body: new Uint8Array(audioData),
      signal,
    });

    const uploadText = await uploadRes.text();
    if (!uploadRes.ok) {
      throw new GeminiHttpError(uploadRes.status, uploadRes.statusText, uploadText);
    }

    const uploaded = JSON.parse(uploadText) as {
      file?: { name?: string; uri?: string; state?: string };
    };
    const fileName = uploaded.file?.name;
    const fileUri = uploaded.file?.uri;
    if (!fileName || !fileUri) {
      throw new Error("Gemini Files API response missing file name or uri");
    }

    let state = uploaded.file?.state;
    let polls = 0;
    while (state === "PROCESSING" && polls < 30) {
      await this.sleepFn(2_000);
      const pollRes = await this.fetchFn(`${GEMINI_FILES_API_BASE_URL}/v1beta/${fileName}`, {
        method: "GET",
        headers: { "x-goog-api-key": apiKey },
        signal,
      });
      if (pollRes.ok) {
        const pollData = (await pollRes.json()) as { state?: string };
        state = pollData.state;
      }
      polls++;
    }

    if (state && state !== "ACTIVE") {
      await this.deleteGeminiFile(apiKey, fileName);
      throw new DomainError(
        "unprocessable",
        `Gemini uploaded audio file processing failed (state: ${state})`,
        { provider: "gemini", reason: "audio_file_failed", fileState: state },
      );
    }

    return { name: fileName, uri: fileUri };
  }

  /**
   * Best-effort deletion of a temporary file from Gemini Files API.
   */
  private async deleteGeminiFile(apiKey: string, fileName: string): Promise<void> {
    try {
      await this.fetchFn(`${GEMINI_FILES_API_BASE_URL}/v1beta/${fileName}`, {
        method: "DELETE",
        headers: { "x-goog-api-key": apiKey },
      });
    } catch {
      // Best-effort cleanup; never mask primary result or error.
    }
  }

  /**
   * Transcribe an audio file using Gemini Files API + generateContent,
   * reusing central model routing, KeyPool rotation, RateLimiter, Retry, and Usage tracking.
   */
  async transcribeAudio(req: AudioTranscriptionRequest): Promise<CompletionResult> {
    if (req.signal?.aborted) {
      const reason = req.signal.reason;
      if (reason instanceof Error) throw reason;
      const abortErr = new Error(
        typeof reason === "string" ? reason : "Gemini audio request was aborted prior to execution",
      );
      abortErr.name = "AbortError";
      throw abortErr;
    }

    const adaptedSchema = req.jsonSchema ? adaptToGeminiJsonSchema(req.jsonSchema) : null;
    const generationConfig: Record<string, unknown> = {
      temperature: req.temperature ?? 0.1,
      responseMimeType: "application/json",
      ...(req.maxTokens ? { maxOutputTokens: req.maxTokens } : {}),
      ...(adaptedSchema ? { responseSchema: adaptedSchema } : {}),
    };

    const estimatedTokens = Math.ceil(req.prompt.length / 3.5) + (req.maxTokens ?? 4096);
    const timeoutMs = req.timeoutMs ?? Math.max(this.timeoutMs, DEFAULT_AUDIO_TIMEOUT_MS);

    const routeKey = req.routeKey ?? "audio_transcription";
    const route = resolveGeminiModelRoute(routeKey, {
      overrideModel: req.model,
      overrideFallbackModels: req.fallbackModels,
      disableFallback: req.disableModelFallback,
    });
    const candidateModels = Array.from(
      new Set([route.primaryModel, ...route.fallbackModels]),
    );

    const maxTransientRetriesPerModel = 2;
    const maxProjectSwitchesPerModel = Math.max(3, this.keyPool.getAllKeys().length + 1);
    const maxTotalAttempts = maxTransientRetriesPerModel + maxProjectSwitchesPerModel + 1;
    let lastError: Error | null = null;

    const syntheticReq: CompletionRequest = {
      promptVersion: "audio-transcript-v1",
      messages: [{ role: "user", content: req.prompt }],
      correlationId: req.correlationId,
      organizationId: req.organizationId,
      documentId: req.documentId,
      stage: "audio_transcription",
      routeKey,
    };

    for (let modelIdx = 0; modelIdx < candidateModels.length; modelIdx++) {
      const activeModel = candidateModels[modelIdx];
      const hasNextModel = modelIdx < candidateModels.length - 1;
      const normalizedGenConfig = normalizeGeminiGenerationConfig(
        activeModel,
        generationConfig,
      );
      const url = `${GEMINI_API_BASE_URL}/${encodeURIComponent(activeModel)}:generateContent`;
      let shouldTryNextModel = false;
      let transientRetriesUsed = 0;
      let projectSwitchesUsed = 0;

      for (let attempt = 0; attempt < maxTotalAttempts; attempt++) {
        let slot: GeminiKeySlot;
        let reservationId: string | undefined;
        try {
          const acquired = await this.keyPool.acquireKeySlotAsync({
            model: activeModel,
            isInteractive: false,
            estimatedTokens,
            correlationId: req.correlationId,
          });
          slot = acquired.slot;
          reservationId = acquired.reservationId;
        } catch (poolErr) {
          if (poolErr instanceof DomainError && poolErr.code === "rate_limit_exceeded") {
            const detailReason =
              typeof poolErr.details === "object" && poolErr.details !== null
                ? (poolErr.details as { reason?: string }).reason
                : undefined;
            if (
              hasNextModel &&
              (detailReason === "rpd_exceeded" || detailReason === "model_unavailable")
            ) {
              lastError = poolErr;
              shouldTryNextModel = true;
              break;
            }
            if (lastError) {
              if (lastError instanceof GeminiHttpError) {
                this.throwClassifiedError(lastError);
              }
              throw lastError;
            }
          }
          throw poolErr;
        }

        const startTime = Date.now();
        const attemptController = new AbortController();
        const attemptTimer = setTimeout(() => attemptController.abort(), timeoutMs);
        const abortListener = () => attemptController.abort(req.signal?.reason);
        if (req.signal) {
          req.signal.addEventListener("abort", abortListener, { once: true });
        }

        let uploadedFileName: string | undefined;
        let reservationHandled = false;
        try {
          const uploaded = await this.uploadAudioFile(
            slot.apiKey,
            req.audioData,
            req.mimeType,
            attemptController.signal,
          );
          uploadedFileName = uploaded.name;

          const requestBody = {
            contents: [
              {
                role: "user",
                parts: [
                  { fileData: { mimeType: req.mimeType, fileUri: uploaded.uri } },
                  { text: req.prompt },
                ],
              },
            ],
            generationConfig: normalizedGenConfig,
          };

          const response = await this.fetchFn(url, {
            method: "POST",
            headers: {
              "x-goog-api-key": slot.apiKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(requestBody),
            signal: attemptController.signal,
          });
          const responseText = await response.text();
          const durationMs = Date.now() - startTime;

          if (response.status >= 200 && response.status < 300) {
            let parsed: CompletionResult;
            try {
              parsed = this.parseResponse(responseText, syntheticReq, activeModel);
            } catch (parseErr) {
              if (reservationId) {
                await this.keyPool.releaseReservationAsync(slot.id, reservationId);
                reservationHandled = true;
              }
              throw parseErr;
            }

            const actualTokens =
              (parsed.usage?.inputTokens ?? 0) + (parsed.usage?.outputTokens ?? 0);
            await this.keyPool.reportSuccessAsync(slot.id, {
              reservationId,
              actualTokens: actualTokens > 0 ? actualTokens : undefined,
              model: activeModel,
            });
            reservationHandled = true;
            this.logRequestEvent({
              event: "success",
              slotId: slot.id,
              model: activeModel,
              attempt: attempt + 1,
              maxAttempts: maxTotalAttempts,
              status: response.status,
              durationMs,
              decision: "Audio transcription completed successfully",
              req: syntheticReq,
            });
            return parsed;
          }

          throw new GeminiHttpError(response.status, response.statusText, responseText);
        } catch (err: unknown) {
          const durationMs = Date.now() - startTime;

          if (err instanceof GeminiHttpError) {
            lastError = err;
            const classification = this.classifyError(err);

            if (classification.reason === "server_error") {
              await this.keyPool.reportFailureAsync(slot.id, "server_error", undefined, {
                reservationId,
                model: activeModel,
              });
              reservationHandled = true;

              if (transientRetriesUsed < maxTransientRetriesPerModel) {
                const delayMs = this.calculateBackoffMs(transientRetriesUsed);
                transientRetriesUsed += 1;
                this.logRequestEvent({
                  event: "retry",
                  slotId: slot.id,
                  model: activeModel,
                  attempt: attempt + 1,
                  maxAttempts: maxTotalAttempts,
                  status: err.status,
                  geminiCode: err.geminiCode,
                  geminiStatus: err.geminiStatus,
                  geminiMessage: err.geminiMessage || err.statusText,
                  durationMs,
                  delayMs,
                  decision: `Transient audio server error. Retrying in ${(delayMs / 1000).toFixed(1)}s`,
                  req: syntheticReq,
                });
                await this.sleepFn(delayMs);
                continue;
              }

              if (hasNextModel && err.status === 503) {
                this.logRequestEvent({
                  event: "failover",
                  slotId: slot.id,
                  model: activeModel,
                  attempt: attempt + 1,
                  maxAttempts: maxTotalAttempts,
                  status: err.status,
                  geminiCode: err.geminiCode,
                  geminiStatus: err.geminiStatus,
                  geminiMessage: err.geminiMessage || err.statusText,
                  durationMs,
                  decision: `Audio model ${activeModel} capacity exhausted (HTTP 503) after retries. Falling back to next model`,
                  req: syntheticReq,
                });
                shouldTryNextModel = true;
                break;
              }

              this.logRequestEvent({
                event: "error",
                slotId: slot.id,
                model: activeModel,
                attempt: attempt + 1,
                maxAttempts: maxTotalAttempts,
                status: err.status,
                geminiCode: err.geminiCode,
                geminiStatus: err.geminiStatus,
                geminiMessage: err.geminiMessage || err.statusText,
                durationMs,
                decision: "All transient retries exhausted",
                req: syntheticReq,
              });
              this.throwClassifiedError(err);
            }

            if (classification.type === "switch" && classification.reason) {
              await this.keyPool.reportFailureAsync(
                slot.id,
                classification.reason,
                classification.cooldownMs,
                { reservationId, model: activeModel },
              );
              reservationHandled = true;

              this.logRequestEvent({
                event: "failover",
                slotId: slot.id,
                model: activeModel,
                attempt: attempt + 1,
                maxAttempts: maxTotalAttempts,
                status: err.status,
                geminiCode: err.geminiCode,
                geminiStatus: err.geminiStatus,
                geminiMessage: err.geminiMessage || err.statusText,
                durationMs,
                decision: `Audio failover: slot marked ${classification.reason} for model ${activeModel}. Switching to next project/key`,
                req: syntheticReq,
              });

              const hasOtherHealthyProjects =
                await this.keyPool.hasOtherHealthyProjectsForModelAsync(slot.id, activeModel);
              if (hasOtherHealthyProjects && projectSwitchesUsed < maxProjectSwitchesPerModel) {
                projectSwitchesUsed += 1;
                continue;
              }

              if (
                hasNextModel &&
                (classification.reason === "quota_exhausted" ||
                  classification.reason === "model_unavailable")
              ) {
                shouldTryNextModel = true;
                break;
              }

              this.logRequestEvent({
                event: "error",
                slotId: slot.id,
                model: activeModel,
                attempt: attempt + 1,
                maxAttempts: maxTotalAttempts,
                status: err.status,
                geminiCode: err.geminiCode,
                geminiStatus: err.geminiStatus,
                geminiMessage: err.geminiMessage || err.statusText,
                durationMs,
                decision: "No other healthy project or fallback model available for audio failover",
                req: syntheticReq,
              });
              this.throwClassifiedError(err);
            }

            // Non-retryable HTTP error (e.g. 400 Bad Request, 403 Permission)
            if (!reservationHandled && reservationId) {
              await this.keyPool.releaseReservationAsync(slot.id, reservationId);
              reservationHandled = true;
            }
            this.logRequestEvent({
              event: "error",
              slotId: slot.id,
              model: activeModel,
              attempt: attempt + 1,
              maxAttempts: maxTotalAttempts,
              status: err.status,
              geminiCode: err.geminiCode,
              geminiStatus: err.geminiStatus,
              geminiMessage: err.geminiMessage || err.statusText,
              durationMs,
              decision: "Non-retryable audio request/client error. Rethrowing immediately",
              req: syntheticReq,
            });
            this.throwClassifiedError(err);
          }

          if (!reservationHandled && reservationId) {
            await this.keyPool.releaseReservationAsync(slot.id, reservationId);
            reservationHandled = true;
          }

          if (err instanceof DomainError) {
            throw err;
          }

          const isUserAbort = Boolean(req.signal?.aborted);
          const isAbort = err instanceof Error && err.name === "AbortError";
          const isTimeout = isAbort && !isUserAbort;

          if (isUserAbort) {
            this.logRequestEvent({
              event: "error",
              slotId: slot.id,
              model: activeModel,
              attempt: attempt + 1,
              maxAttempts: maxTotalAttempts,
              geminiMessage: "Gemini audio request was aborted by client signal",
              durationMs,
              req: syntheticReq,
            });
            const reason = req.signal?.reason;
            if (reason instanceof Error) throw reason;
            const abortErr = new Error(
              typeof reason === "string" ? reason : "Gemini audio request was aborted",
            );
            abortErr.name = "AbortError";
            throw abortErr;
          }

          const wrapped = isTimeout
            ? new Error(`Gemini audio request timed out after ${timeoutMs}ms`)
            : err instanceof Error
              ? err
              : new Error(String(err));
          lastError = wrapped;
          const sanitizedAudioErr = this.sanitize(wrapped.message);

          if (transientRetriesUsed < maxTransientRetriesPerModel) {
            const delayMs = this.calculateBackoffMs(transientRetriesUsed);
            transientRetriesUsed += 1;
            this.logRequestEvent({
              event: "retry",
              slotId: slot.id,
              model: activeModel,
              attempt: attempt + 1,
              maxAttempts: maxTotalAttempts,
              geminiMessage: sanitizedAudioErr,
              durationMs,
              delayMs,
              decision: `Retry after network/timeout transient error in ${(delayMs / 1000).toFixed(1)}s`,
              req: syntheticReq,
            });
            await this.sleepFn(delayMs);
            continue;
          }

          this.logRequestEvent({
            event: "error",
            slotId: slot.id,
            model: activeModel,
            attempt: attempt + 1,
            maxAttempts: maxTotalAttempts,
            geminiMessage: sanitizedAudioErr,
            durationMs,
            decision: "All network/timeout retries exhausted",
            req: syntheticReq,
          });
          throw wrapped;
        } finally {
          clearTimeout(attemptTimer);
          if (req.signal) {
            req.signal.removeEventListener("abort", abortListener);
          }
          if (uploadedFileName) {
            await this.deleteGeminiFile(slot.apiKey, uploadedFileName);
          }
        }
      }

      if (!shouldTryNextModel) {
        break;
      }
    }

    if (lastError instanceof GeminiHttpError) {
      this.throwClassifiedError(lastError);
    }

    if (lastError instanceof DomainError) {
      throw lastError;
    }

    throw lastError ?? new Error("Gemini audio transcription failed");
  }
}

