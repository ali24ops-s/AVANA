import { describe, it, expect, vi } from "vitest";
import type { DocumentId, OrganizationId } from "@avana/domain";
import { GeminiModelGateway } from "./gemini.js";
import {
  GEMINI_MODEL_FLASH_3_8,
  GEMINI_MODEL_FLASH_LITE_3_5,
  GEMINI_MODEL_HYDROGEN_4,
  isAllowedPresentationModel,
  resolveGeminiModelRoute,
  resolveGeminiTimeoutFallbackPolicy,
} from "./model-routing.js";
import type { CompletionRequest } from "./types.js";

const FAKE_API_KEY = "test-api-key-placeholder";

function makeRequest(overrides?: Partial<CompletionRequest>): CompletionRequest {
  return {
    promptVersion: "test-v1",
    messages: [{ role: "user", content: "Generate content" }],
    correlationId: "single-model-corr-1",
    organizationId: "00000000-0000-0000-0000-000000000010" as OrganizationId,
    documentId: "00000000-0000-0000-0000-000000000020" as DocumentId,
    ...overrides,
  };
}

function makeOkResponse(model = GEMINI_MODEL_FLASH_LITE_3_5): Response {
  return new Response(
    JSON.stringify({
      candidates: [
        { content: { parts: [{ text: '{"ok":true}' }], role: "model" }, finishReason: "STOP" },
      ],
      usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10 },
      modelVersion: model,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

describe("Single-Model Gemini Architecture (gemini-3.5-flash-lite)", () => {
  const contentGenerationRoutes = [
    "generation.planning",
    "generation.lesson",
    "generation.flashcard",
    "generation.quiz",
    "generation.review_summary",
    "mind_map",
    "user_file_quiz",
    "presentation",
    "studio_exam",
    "personal_summary",
    "chemical_classifier",
    "payment_extraction",
    "assistant",
    "default",
    "planning",
    "lesson",
    "flashcard",
    "quiz",
    "review_summary",
    "studio_exam_batch",
    "studio_ai",
    "interactive",
  ];

  it("routes every content generation route exclusively to gemini-3.5-flash-lite with no fallback", () => {
    for (const routeKey of contentGenerationRoutes) {
      expect(resolveGeminiModelRoute(routeKey)).toEqual({
        primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
        fallbackModels: [],
      });
    }
  });

  it("ignores stale Hydrogen / 3.8 overrideModel and overrideFallbackModels on content routes", () => {
    for (const routeKey of ["generation.planning", "generation.lesson", "generation.flashcard", "generation.quiz", "studio_exam", "presentation"]) {
      expect(
        resolveGeminiModelRoute(routeKey, {
          overrideModel: GEMINI_MODEL_HYDROGEN_4,
          overrideFallbackModels: [GEMINI_MODEL_FLASH_3_8],
        }),
      ).toEqual({
        primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
        fallbackModels: [],
      });

      expect(
        resolveGeminiModelRoute(routeKey, {
          overrideModel: GEMINI_MODEL_FLASH_3_8,
          overrideFallbackModels: [GEMINI_MODEL_HYDROGEN_4],
        }),
      ).toEqual({
        primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
        fallbackModels: [],
      });
    }
  });

  it("restricts Presentation Assistant allowed model to gemini-3.5-flash-lite only", () => {
    expect(isAllowedPresentationModel(GEMINI_MODEL_FLASH_LITE_3_5)).toBe(true);
    expect(isAllowedPresentationModel(GEMINI_MODEL_HYDROGEN_4)).toBe(false);
    expect(isAllowedPresentationModel(GEMINI_MODEL_FLASH_3_8)).toBe(false);
  });

  it("routes audio_transcription exclusively to gemini-3.5-flash-lite with no fallback", () => {
    expect(resolveGeminiModelRoute("audio_transcription")).toEqual({
      primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
      fallbackModels: [],
    });
    expect(
      resolveGeminiModelRoute("audio_transcription", {
        overrideModel: GEMINI_MODEL_HYDROGEN_4,
        overrideFallbackModels: [GEMINI_MODEL_FLASH_3_8],
      }),
    ).toEqual({
      primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
      fallbackModels: [],
    });
  });

  it("attaches bounded single-model timeout policy to content generation routes", () => {
    for (const routeKey of [
      "generation.planning",
      "generation.lesson",
      "generation.flashcard",
      "generation.quiz",
      "generation.review_summary",
      "mind_map",
      "presentation",
      "studio_exam",
    ]) {
      const policy = resolveGeminiTimeoutFallbackPolicy(routeKey);
      expect(policy).toBeDefined();
      expect(policy?.maxTotalDurationMs).toBeLessThanOrEqual(240_000);
      expect(policy?.primaryAttemptTimeoutMs).toBeLessThanOrEqual(180_000);
    }
  });

  it("never calls Hydrogen or 3.8 across all content generation stages", async () => {
    const calledModels: string[] = [];
    const mockFetch = vi.fn(async (url: unknown) => {
      const match = String(url).match(/\/models\/([^:]+):generateContent/);
      if (match) calledModels.push(match[1]);
      return makeOkResponse();
    });

    const gateway = new GeminiModelGateway({
      apiKey: FAKE_API_KEY,
      fetchFn: mockFetch as unknown as typeof fetch,
      sleepFn: async () => {},
    });

    for (const routeKey of [
      "generation.planning",
      "generation.lesson",
      "generation.flashcard",
      "generation.quiz",
      "generation.review_summary",
      "mind_map",
      "presentation",
      "studio_exam",
    ]) {
      const result = await gateway.complete(makeRequest({ routeKey }));
      expect(result.model).toBe(GEMINI_MODEL_FLASH_LITE_3_5);
    }

    expect(calledModels).toHaveLength(8);
    expect(calledModels.every((m) => m === GEMINI_MODEL_FLASH_LITE_3_5)).toBe(true);
    expect(calledModels.includes(GEMINI_MODEL_HYDROGEN_4)).toBe(false);
    expect(calledModels.includes(GEMINI_MODEL_FLASH_3_8)).toBe(false);
  });

  it("bounds HTTP 503 retries to 3 attempts on gemini-3.5-flash-lite with zero failover", async () => {
    const calledModels: string[] = [];
    const mockFetch = vi.fn(async (url: unknown) => {
      const match = String(url).match(/\/models\/([^:]+):generateContent/);
      if (match) calledModels.push(match[1]);
      return new Response(
        JSON.stringify({ error: { code: 503, message: "Overloaded", status: "UNAVAILABLE" } }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      );
    });

    const gateway = new GeminiModelGateway({
      apiKey: FAKE_API_KEY,
      fetchFn: mockFetch as unknown as typeof fetch,
      sleepFn: async () => {},
    });

    await expect(
      gateway.complete(makeRequest({ routeKey: "generation.planning" })),
    ).rejects.toMatchObject({ code: "AI_SERVICE_TEMPORARILY_UNAVAILABLE" });

    expect(calledModels).toEqual([
      GEMINI_MODEL_FLASH_LITE_3_5,
      GEMINI_MODEL_FLASH_LITE_3_5,
      GEMINI_MODEL_FLASH_LITE_3_5,
    ]);
  });

  it("fails fast after 1 timeout attempt on content routes with zero failover", async () => {
    const calledModels: string[] = [];
    const mockFetch = vi.fn(async (url: unknown, init?: RequestInit) => {
      const match = String(url).match(/\/models\/([^:]+):generateContent/);
      if (match) calledModels.push(match[1]);
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    });

    const gateway = new GeminiModelGateway({
      apiKey: FAKE_API_KEY,
      timeoutMs: 25,
      fetchFn: mockFetch as unknown as typeof fetch,
      sleepFn: async () => {},
    });

    await expect(
      gateway.complete(makeRequest({ routeKey: "generation.planning" })),
    ).rejects.toMatchObject({ code: "service_unavailable" });

    expect(calledModels).toEqual([GEMINI_MODEL_FLASH_LITE_3_5]);
  });
});
