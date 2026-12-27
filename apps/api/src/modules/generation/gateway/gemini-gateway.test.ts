/**
 * GeminiModelGateway unit tests.
 *
 * Verifies:
 * - Request formatting (systemInstruction, contents, responseMimeType: "application/json")
 * - Response parsing (text, token usage, modelVersion, finishReason)
 * - Safe error handling (non-200 status, network error, timeout)
 * - Strict security: API key is passed via headers and NEVER printed in errors or URLs
 * - Factory instantiation via createModelGateway
 * - Multi-key failover (401, 403, 429, daily quota) & concurrency
 */

import { describe, expect, it, vi } from "vitest";
import { GeminiModelGateway } from "./gemini.js";
import { createModelGateway } from "./index.js";
import type { CompletionRequest } from "./types.js";
import { DomainError, validateReviewSummaryPayload } from "@avana/domain";
import type { OrganizationId, DocumentId } from "@avana/domain";

const mockOrgId = "00000000-0000-0000-0000-000000000010" as OrganizationId;
const mockDocId = "00000000-0000-0000-0000-000000000020" as DocumentId;
const FAKE_API_KEY = "test-secret-gemini-key-12345";
const FAKE_API_KEY_2 = "test-secret-gemini-key-67890";

function makeRequest(
  overrides: Partial<CompletionRequest> = {},
): NoInfer<CompletionRequest> {
  return {
    promptVersion: "v1",
    messages: [
      { role: "system", content: "You produce structured JSON study content." },
      {
        role: "user",
        content: "Generate a lesson JSON payload.",
      },
    ],
    jsonSchema: { type: "lesson" },
    correlationId: "corr-1",
    organizationId: mockOrgId,
    documentId: mockDocId,
    ...overrides,
  } as CompletionRequest;
}

function makeSuccessResponse() {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [{ text: JSON.stringify({ kind: "lesson", title: "Test Lesson" }) }],
            role: "model",
          },
          finishReason: "STOP",
        },
      ],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 },
      modelVersion: "gemini-2.5-flash",
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

describe("GeminiModelGateway Unit Tests", () => {
  it("throws unprocessable if API key is missing or empty", () => {
    expect(() => new GeminiModelGateway({ apiKey: "" })).toThrow(DomainError);
    expect(() => new GeminiModelGateway({ apiKey: "   " })).toThrow(DomainError);
  });

  it("exposes the 'gemini' provider identifier", () => {
    const gateway = new GeminiModelGateway({ apiKey: FAKE_API_KEY });
    expect(gateway.provider).toBe("gemini");
  });

  it("formats request correctly and parses successful response", async () => {
    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const mockFetch = vi.fn(async (url: unknown, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedHeaders = (init?.headers as Record<string, string>) || {};
      capturedBody = JSON.parse(String(init?.body || "{}"));
      return makeSuccessResponse();
    });

    const gateway = new GeminiModelGateway({
      apiKey: FAKE_API_KEY,
      modelName: "gemini-2.5-flash",
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    const result = await gateway.complete(makeRequest());

    expect(capturedUrl).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    );
    expect(capturedHeaders["x-goog-api-key"]).toBe(FAKE_API_KEY);
    expect(capturedHeaders["Content-Type"]).toBe("application/json");

    expect(capturedBody.systemInstruction).toEqual({
      parts: [{ text: "You produce structured JSON study content." }],
    });
    expect(result.model).toBe("gemini-2.5-flash");
    expect(result.usage.inputTokens).toBe(100);
  });

  it("handles HTTP error responses safely without leaking API keys", async () => {
    const mockFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 400,
            message: `Invalid request with key ${FAKE_API_KEY}`,
            status: "INVALID_ARGUMENT",
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    });

    const gateway = new GeminiModelGateway({
      apiKey: FAKE_API_KEY,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    await expect(gateway.complete(makeRequest())).rejects.toThrowError(
      /درخواست ارسالی به سرویس هوش مصنوعی معتبر نیست/,
    );

    try {
      await gateway.complete(makeRequest());
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(DomainError);
      const msg = (err as Error).message;
      expect(msg).not.toContain(FAKE_API_KEY);
      expect(msg).not.toContain("AIza");
    }
  });

  it("fails over to Key 2 when Key 1 receives 429 Rate Limit", async () => {
    const usedKeys: string[] = [];

    const mockFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const headers = (init?.headers as Record<string, string>) || {};
      const key = headers["x-goog-api-key"];
      usedKeys.push(key);

      if (key === FAKE_API_KEY) {
        return new Response(
          JSON.stringify({ error: { message: "Resource exhausted: retry in 10s" } }),
          { status: 429, headers: { "Content-Type": "application/json" } },
        );
      }
      return makeSuccessResponse();
    });

    const gateway = new GeminiModelGateway({
      apiKeys: [FAKE_API_KEY, FAKE_API_KEY_2],
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    const result = await gateway.complete(makeRequest());
    expect(result.model).toBe("gemini-3.5-flash-lite");
    expect(usedKeys).toContain(FAKE_API_KEY);
    expect(usedKeys).toContain(FAKE_API_KEY_2);
  });

  it("fails over to Key 2 when Key 1 is 401 Unauthorized", async () => {
    const usedKeys: string[] = [];

    const mockFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const headers = (init?.headers as Record<string, string>) || {};
      const key = headers["x-goog-api-key"];
      usedKeys.push(key);

      if (key === FAKE_API_KEY) {
        return new Response(
          JSON.stringify({ error: { message: "API key not valid. Please pass a valid API key." } }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        );
      }
      return makeSuccessResponse();
    });

    const gateway = new GeminiModelGateway({
      apiKeys: [FAKE_API_KEY, FAKE_API_KEY_2],
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    const result = await gateway.complete(makeRequest());
    expect(result.model).toBe("gemini-3.5-flash-lite");
    expect(usedKeys).toEqual([FAKE_API_KEY, FAKE_API_KEY_2]);
  });

  it("handles 403 quota vs permission correctly", async () => {
    const usedKeys: string[] = [];

    const mockFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const headers = (init?.headers as Record<string, string>) || {};
      const key = headers["x-goog-api-key"];
      usedKeys.push(key);

      if (key === FAKE_API_KEY) {
        return new Response(
          JSON.stringify({ error: { message: "GenerateRequestsPerDay quota exceeded" } }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        );
      }
      return makeSuccessResponse();
    });

    const gateway = new GeminiModelGateway({
      apiKeys: [FAKE_API_KEY, FAKE_API_KEY_2],
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    const result = await gateway.complete(makeRequest());
    expect(result.model).toBe("gemini-3.5-flash-lite");
    expect(usedKeys).toEqual([FAKE_API_KEY, FAKE_API_KEY_2]);
  });

  it("does not switch key on 400 Bad Request", async () => {
    let callCount = 0;
    const mockFetch = vi.fn(async () => {
      callCount++;
      return new Response(
        JSON.stringify({ error: { message: "Invalid JSON schema field" } }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    });

    const gateway = new GeminiModelGateway({
      apiKeys: [FAKE_API_KEY, FAKE_API_KEY_2],
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    await expect(gateway.complete(makeRequest())).rejects.toThrowError(/درخواست ارسالی به سرویس هوش مصنوعی معتبر نیست/);
    expect(callCount).toBe(1); // Exactly 1 call, no failover to key 2
  });

  it("retries transient 503 and succeeds on subsequent attempt without switching key", async () => {
    let attempts = 0;
    const mockFetch = vi.fn(async () => {
      attempts++;
      if (attempts === 1) {
        return new Response(
          JSON.stringify({
            error: {
              code: 503,
              message: "The model is overloaded. Please try again later.",
              status: "UNAVAILABLE",
            },
          }),
          { status: 503, headers: { "Content-Type": "application/json" } },
        );
      }
      return makeSuccessResponse();
    });

    const gateway = new GeminiModelGateway({
      apiKey: FAKE_API_KEY,
      fetchFn: mockFetch as unknown as typeof fetch,
      sleepFn: () => Promise.resolve(),
    });

    const result = await gateway.complete(makeRequest());
    expect(result.model).toBe("gemini-3.5-flash-lite");
    expect(attempts).toBe(2);
  });

  it("throws service_unavailable when all 503 retries fail on single key", async () => {
    const mockFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 503,
            message: "The model is overloaded. Please try again later.",
            status: "UNAVAILABLE",
          },
        }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      );
    });

    const gateway = new GeminiModelGateway({
      apiKey: FAKE_API_KEY,
      fetchFn: mockFetch as unknown as typeof fetch,
      sleepFn: () => Promise.resolve(),
    });

    await expect(gateway.complete(makeRequest())).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(DomainError);
      const domErr = err as DomainError;
      expect(domErr.code).toBe("AI_SERVICE_TEMPORARILY_UNAVAILABLE");
      expect(domErr.message).not.toContain("HTTP 503");
      return true;
    });
  });

  it("falls back from Hydrogen to lower model on sustained 503 without marking key-1 as rate_limited", async () => {
    const calledModels: string[] = [];

    const mockFetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      const match = urlStr.match(/\/models\/([^:]+):generateContent/);
      const model = match?.[1] ?? "unknown";
      calledModels.push(model);

      if (model === "gemini-4-hydrogen") {
        return new Response(
          JSON.stringify({
            error: {
              code: 503,
              message: "The model is overloaded. Please try again later.",
              status: "UNAVAILABLE",
            },
          }),
          { status: 503, headers: { "Content-Type": "application/json" } },
        );
      }
      return makeSuccessResponse();
    });

    const gateway = new GeminiModelGateway({
      apiKeys: [FAKE_API_KEY, FAKE_API_KEY_2],
      fetchFn: mockFetch as unknown as typeof fetch,
      sleepFn: () => Promise.resolve(),
    });

    const result = await gateway.complete({
      ...makeRequest(),
      routeKey: "generation.lesson",
    });
    expect(result.model).toBe("gemini-3.8-flash");
    // 3 bounded attempts on Hydrogen (initial + 2 retries), then 1 successful call on Flash 3.8
    expect(calledModels.filter((m) => m === "gemini-4-hydrogen")).toHaveLength(3);
    expect(calledModels.filter((m) => m === "gemini-3.8-flash")).toHaveLength(1);

    // Verify key-1 is NOT sidelined as rate_limited or quota_exhausted due to model capacity 503
    const keyPool = (gateway as unknown as { keyPool: import("./gemini-key-pool.js").GeminiKeyPool }).keyPool;
    const summary = keyPool.getSlotsSummary();
    const key1Summary = summary.find((s) => s.id === "key-1");
    expect(key1Summary?.state).toBe("healthy");
    expect(key1Summary?.cooldownUntil).toBeNull();
  });

  it("throws AI_SERVICE_TEMPORARILY_UNAVAILABLE with bounded attempts when all fallback models return 503", async () => {
    const calledModels: string[] = [];

    const mockFetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      const match = urlStr.match(/\/models\/([^:]+):generateContent/);
      calledModels.push(match?.[1] ?? "unknown");
      return new Response(
        JSON.stringify({
          error: {
            code: 503,
            message: "The model is overloaded. Please try again later.",
            status: "UNAVAILABLE",
          },
        }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      );
    });

    const gateway = new GeminiModelGateway({
      apiKeys: [FAKE_API_KEY, FAKE_API_KEY_2],
      fetchFn: mockFetch as unknown as typeof fetch,
      sleepFn: () => Promise.resolve(),
    });

    await expect(
      gateway.complete({
        ...makeRequest(),
        routeKey: "generation.lesson",
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(DomainError);
      expect((err as DomainError).code).toBe("AI_SERVICE_TEMPORARILY_UNAVAILABLE");
      return true;
    });

    // Bounded retries: 3 attempts each on hydrogen, 3.8-flash, and 3.5-flash-lite = 9 total
    expect(calledModels.filter((m) => m === "gemini-4-hydrogen")).toHaveLength(3);
    expect(calledModels.filter((m) => m === "gemini-3.8-flash")).toHaveLength(3);
    expect(calledModels.filter((m) => m === "gemini-3.5-flash-lite")).toHaveLength(3);
  });

  it("falls back from Hydrogen to lower model on sustained 503 in audio transcription (voice)", async () => {
    const calledModels: string[] = [];

    const mockFetch = vi.fn(async (url: unknown) => {
      const urlStr = String(url);
      if (urlStr.includes("/upload/v1beta/files")) {
        return new Response(
          JSON.stringify({
            file: {
              name: "files/audio-test-1",
              uri: "https://generativelanguage.googleapis.com/v1beta/files/audio-test-1",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.includes("/v1beta/files/audio-test-1")) {
        return new Response("", { status: 200 });
      }
      const match = urlStr.match(/\/models\/([^:]+):generateContent/);
      const model = match?.[1] ?? "unknown";
      calledModels.push(model);

      if (model === "gemini-4-hydrogen") {
        return new Response(
          JSON.stringify({
            error: {
              code: 503,
              message: "The model is overloaded. Please try again later.",
              status: "UNAVAILABLE",
            },
          }),
          { status: 503, headers: { "Content-Type": "application/json" } },
        );
      }
      return makeSuccessResponse();
    });

    const gateway = new GeminiModelGateway({
      apiKeys: [FAKE_API_KEY, FAKE_API_KEY_2],
      fetchFn: mockFetch as unknown as typeof fetch,
      sleepFn: () => Promise.resolve(),
    });

    const result = await gateway.transcribeAudio({
      audioData: Buffer.from("fake-audio"),
      mimeType: "audio/mpeg",
      prompt: "Transcribe this audio",
      correlationId: "voice-503-test",
    });

    expect(result.model).toBe("gemini-3.8-flash");
    expect(calledModels.filter((m) => m === "gemini-4-hydrogen")).toHaveLength(3);
    expect(calledModels.filter((m) => m === "gemini-3.8-flash")).toHaveLength(1);
  });

  it("throws service_unavailable (NOT rate_limit_exceeded) when all keys encounter 503", async () => {
    const mockFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 503,
            message: "The model is overloaded. Please try again later.",
            status: "UNAVAILABLE",
          },
        }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      );
    });

    const gateway = new GeminiModelGateway({
      apiKeys: [FAKE_API_KEY, FAKE_API_KEY_2],
      fetchFn: mockFetch as unknown as typeof fetch,
      sleepFn: () => Promise.resolve(),
    });

    await expect(gateway.complete(makeRequest())).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(DomainError);
      const domErr = err as DomainError;
      expect(domErr.code).toBe("AI_SERVICE_TEMPORARILY_UNAVAILABLE");
      expect(domErr.code).not.toBe("rate_limit_exceeded");
      expect(domErr.message).not.toContain("HTTP 503");
      return true;
    });
  });

  it("throws rate_limit_exceeded when keys fail with 429 rate limit", async () => {
    const mockFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 429,
            message: "Resource exhausted: rate limit exceeded. Please retry in 20s.",
            status: "RESOURCE_EXHAUSTED",
          },
        }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      );
    });

    const gateway = new GeminiModelGateway({
      apiKeys: [FAKE_API_KEY, FAKE_API_KEY_2],
      fetchFn: mockFetch as unknown as typeof fetch,
      sleepFn: () => Promise.resolve(),
    });

    await expect(gateway.complete(makeRequest())).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(DomainError);
      const domErr = err as DomainError;
      expect(domErr.code).toBe("rate_limit_exceeded");
      return true;
    });
  });

  it("throws rate_limit_exceeded when keys fail with RESOURCE_EXHAUSTED / quota exhausted", async () => {
    const mockFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: "Quota exceeded: GenerateRequestsPerDay limit reached.",
            status: "RESOURCE_EXHAUSTED",
          },
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    });

    const gateway = new GeminiModelGateway({
      apiKeys: [FAKE_API_KEY, FAKE_API_KEY_2],
      fetchFn: mockFetch as unknown as typeof fetch,
      sleepFn: () => Promise.resolve(),
    });

    await expect(gateway.complete(makeRequest())).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(DomainError);
      const domErr = err as DomainError;
      expect(domErr.code).toBe("rate_limit_exceeded");
      return true;
    });
  });

  it("does not fallback to Groq when Gemini fails and fallback is disabled", async () => {
    const gateway = createModelGateway({
      provider: "gemini",
      geminiApiKey: FAKE_API_KEY,
      groqApiKey: "fake-groq-key",
      enableFallback: false,
    });

    // Verify it is a direct GeminiModelGateway and NOT FallbackModelGateway
    expect(gateway).toBeInstanceOf(GeminiModelGateway);
    expect(gateway.provider).toBe("gemini");
  });

  it("handles concurrent completions across multi-key pool cleanly", async () => {
    const mockFetch = vi.fn(async () => makeSuccessResponse());

    const gateway = new GeminiModelGateway({
      apiKeys: [FAKE_API_KEY, FAKE_API_KEY_2],
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    const promises = [
      gateway.complete(makeRequest()),
      gateway.complete(makeRequest()),
      gateway.complete(makeRequest()),
    ];

    const results = await Promise.all(promises);
    expect(results).toHaveLength(3);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });
});

describe("createModelGateway with Gemini Multi-Key", () => {
  it("instantiates GeminiModelGateway with single or multiple keys", () => {
    const g1 = createModelGateway({
      provider: "gemini",
      geminiApiKey: FAKE_API_KEY,
    });
    expect(g1).toBeInstanceOf(GeminiModelGateway);

    const g2 = createModelGateway({
      provider: "gemini",
      geminiApiKeys: [FAKE_API_KEY, FAKE_API_KEY_2],
    });
    expect(g2).toBeInstanceOf(GeminiModelGateway);
  });

  it("instantiates GeminiModelGateway by default when createModelGateway is called with no arguments", () => {
    process.env.GEMINI_API_KEY = FAKE_API_KEY;

    const gateway = createModelGateway();
    expect(gateway).toBeInstanceOf(GeminiModelGateway);
    expect(gateway.provider).toBe("gemini");
    expect(gateway.model).toBe("gemini-3.5-flash-lite");
  });
});

describe("Gemini Structured Output (adaptToGeminiJsonSchema)", () => {
  it("adapts flashcards schema correctly and includes responseSchema in generationConfig", async () => {
    let capturedBody: Record<string, unknown> = {};

    const mockFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || "{}"));
      return makeSuccessResponse();
    });

    const gateway = new GeminiModelGateway({
      apiKey: FAKE_API_KEY,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    await gateway.complete(
      makeRequest({
        stage: "flashcard",
        jsonSchema: { type: "flashcards" },
      }),
    );

    const genConfig = capturedBody.generationConfig as {
      responseMimeType: string;
      responseSchema: {
        type: string;
        properties: {
          kind: { type: string };
          cards: {
            type: string;
            items: {
              type: string;
              properties: {
                question: { type: string };
                answer: { type: string };
                cardType: { type: string; enum: string[] };
                difficulty: { type: string; enum: string[] };
              };
              required: string[];
            };
          };
        };
        required: string[];
      };
    };

    expect(genConfig.responseMimeType).toBe("application/json");
    expect(genConfig.responseSchema).toBeDefined();
    expect(genConfig.responseSchema.type).toBe("object");
    expect(genConfig.responseSchema.properties.cards.type).toBe("array");
    expect(genConfig.responseSchema.properties.cards.items.required).toEqual([
      "question",
      "answer",
      "cardType",
      "difficulty",
    ]);
  });

  it("adapts session, content_plan, quizzes, and review_summary schemas", async () => {
    let capturedBody: Record<string, unknown> = {};

    const mockFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || "{}"));
      return makeSuccessResponse();
    });

    const gateway = new GeminiModelGateway({
      apiKey: FAKE_API_KEY,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    // 1. Session schema
    await gateway.complete(makeRequest({ jsonSchema: { type: "session" } }));
    let genConfig = capturedBody.generationConfig as { responseSchema: { required: string[] } };
    expect(genConfig.responseSchema.required).toEqual(["kind", "title", "contentMarkdown"]);

    // 2. Content plan schema
    await gateway.complete(makeRequest({ jsonSchema: { type: "content_plan" } }));
    genConfig = capturedBody.generationConfig as { responseSchema: { required: string[] } };
    expect(genConfig.responseSchema.required).toContain("moduleTitle");
    expect(genConfig.responseSchema.required).toContain("sessions");

    // 3. Quizzes schema
    await gateway.complete(makeRequest({ jsonSchema: { type: "quizzes" } }));
    genConfig = capturedBody.generationConfig as { responseSchema: { required: string[] } };
    expect(genConfig.responseSchema.required).toEqual(["kind", "questions"]);

    // 4. Review summary schema
    await gateway.complete(makeRequest({ jsonSchema: { type: "review_summary" } }));
    const summaryGenConfig = capturedBody.generationConfig as {
      responseSchema: {
        required: string[];
        properties: Record<string, Record<string, unknown>>;
      };
    };
    const schemaProps = summaryGenConfig.responseSchema.properties;
    const requiredFields = summaryGenConfig.responseSchema.required;

    // 1 & 2: overview and sections in responseSchema.properties
    expect(schemaProps.overview).toBeDefined();
    expect(schemaProps.overview.type).toBe("string");
    expect(schemaProps.sections).toBeDefined();
    expect(schemaProps.sections.type).toBe("array");

    // 3 & 4: overview and sections in required
    expect(requiredFields).toContain("kind");
    expect(requiredFields).toContain("title");
    expect(requiredFields).toContain("overview");
    expect(requiredFields).toContain("sections");

    // sections.items.required must include citationChunkIds for Domain Citation Grounding invariant
    const sectionsItemSchema = schemaProps.sections.items as {
      required: string[];
      properties: Record<string, unknown>;
    };
    expect(sectionsItemSchema.required).toContain("title");
    expect(sectionsItemSchema.required).toContain("keyPoints");
    expect(sectionsItemSchema.required).toContain("citationChunkIds");

    // 5: None of the obsolete fields exist in properties or required
    expect(schemaProps.summaryMarkdown).toBeUndefined();
    expect(schemaProps.keyTakeaways).toBeUndefined();
    expect(schemaProps.clinicalPearls).toBeUndefined();
    expect(schemaProps.examTips).toBeUndefined();
    expect(requiredFields).not.toContain("summaryMarkdown");
    expect(requiredFields).not.toContain("keyTakeaways");
    expect(requiredFields).not.toContain("clinicalPearls");
    expect(requiredFields).not.toContain("examTips");
  });

  it("generates review_summary schema that is strictly accepted by validateReviewSummaryPayload", async () => {
    let capturedBody: Record<string, unknown> = {};

    const mockFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || "{}"));
      return makeSuccessResponse();
    });

    const gateway = new GeminiModelGateway({
      apiKey: FAKE_API_KEY,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    await gateway.complete(makeRequest({ jsonSchema: { type: "review_summary" } }));
    const genConfig = capturedBody.generationConfig as {
      responseSchema: {
        required: string[];
        properties: Record<string, unknown>;
      };
    };

    expect(genConfig.responseSchema).toBeDefined();

    // Construct a canonical payload conforming to the exact schema properties emitted by Gemini gateway
    const samplePayloadFromSchema = {
      kind: "review_summary",
      title: "خلاصه مروری جامع فارماکولوژی بالینی",
      estimatedReadingMinutes: 12,
      overview: "مرور سریع، متمرکز و فشرده از اصول کلیدی و مکانیسم‌های اثر داروها.",
      sections: [
        {
          title: "بخش ۱: مهارکننده‌های آنزیم مبدل آنژیوتانسین",
          keyPoints: [
            "مهار تبدیل آنژیوتانسین I به آنژیوتانسین II و کاهش مقاومت عروقی",
            "کاهش ترشح آلدوسترون و احتباس پتاسیم",
          ],
          mechanisms: ["مهار رقابتی ACE و جلوگیری از تجزیه برادی‌کینین"],
          classifications: ["داروهای قلبی عروقی خط اول در نارسایی قلبی"],
          comparisons: [
            {
              conceptA: "ACE Inhibitors",
              conceptB: "ARBs",
              keyDifferences: "سرفه خشک و آنژیوادم ناشی از برادی‌کینین فقط در ACEI دیده می‌شود.",
            },
          ],
          memorizationPoints: ["کنترااندیکاسیون قطعی در بارداری (تراتوژن)"],
          examPoints: ["خطر هیپرکالمی در مصرف همزمان با اسپیرونولاکتون"],
          citationChunkIds: ["chunk-1"],
          relatedSessionIds: ["session-1"],
          relatedConceptIds: ["concept-1"],
        },
      ],
      finalTakeaways: [
        "پایش کراتینین و پتاسیم سرم یک تا دو هفته پس از شروع درمان الزامی است.",
      ],
      citationChunkIds: ["chunk-1"],
    };

    const validated = validateReviewSummaryPayload(samplePayloadFromSchema);
    expect(validated.kind).toBe("review_summary");
    expect(validated.overview).toBe(samplePayloadFromSchema.overview);
    expect(validated.sections).toHaveLength(1);
    expect(validated.sections[0].title).toBe(samplePayloadFromSchema.sections[0].title);
    expect(validated.sections[0].keyPoints).toEqual(samplePayloadFromSchema.sections[0].keyPoints);
  });

  describe("MAX_TOKENS finishReason handling", () => {
    it("throws clear diagnostic DomainError when Gemini response is truncated due to MAX_TOKENS", async () => {
      const mockFetch = vi.fn(async () => {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: '{"kind": "session", "title": "مقدمه بر شیمی دارویی", "contentMarkdown": "# بخش اول' }],
                  role: "model",
                },
                finishReason: "MAX_TOKENS",
              },
            ],
            usageMetadata: {
              promptTokenCount: 500,
              candidatesTokenCount: 4096,
              totalTokenCount: 4596,
            },
            modelVersion: "gemini-3.5-flash-lite",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      });

      const gateway = new GeminiModelGateway({
        apiKey: FAKE_API_KEY,
        fetchFn: mockFetch as unknown as typeof fetch,
      });

      await expect(
        gateway.complete(makeRequest({ stage: "planning" })),
      ).rejects.toThrow(/GEMINI_RESPONSE_TRUNCATED: Model response truncated due to MAX_TOKENS limit \(stage: planning/);
    });

    it("throws diagnostic DomainError when Gemini response is truncated due to finishReason: LENGTH or empty parts", async () => {
      const mockFetch = vi.fn(async () => {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [],
                },
                finishReason: "length",
              },
            ],
            usageMetadata: {
              promptTokenCount: 500,
              candidatesTokenCount: 8192,
              totalTokenCount: 8692,
            },
            modelVersion: "gemini-3.5-flash-lite",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      });

      const gateway = new GeminiModelGateway({
        apiKey: FAKE_API_KEY,
        fetchFn: mockFetch as unknown as typeof fetch,
      });

      await expect(
        gateway.complete(makeRequest({ stage: "flashcard" })),
      ).rejects.toThrow(/GEMINI_RESPONSE_TRUNCATED: Model response truncated due to MAX_TOKENS limit \(stage: flashcard/);
    });

    it("throws diagnostic DomainError when Gemini response is blocked by safety policy", async () => {
      const mockFetch = vi.fn(async () => {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                finishReason: "SAFETY",
              },
            ],
            modelVersion: "gemini-3.5-flash-lite",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      });

      const gateway = new GeminiModelGateway({
        apiKey: FAKE_API_KEY,
        fetchFn: mockFetch as unknown as typeof fetch,
      });

      await expect(
        gateway.complete(makeRequest({ stage: "quiz" })),
      ).rejects.toThrow(/GEMINI_RESPONSE_BLOCKED: Model response blocked by provider policy/);
    });

    it("successfully returns complete text when finishReason is STOP", async () => {
      const mockFetch = vi.fn(async () => {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: '{"status": "complete"}' }],
                  role: "model",
                },
                finishReason: "STOP",
              },
            ],
            usageMetadata: {
              promptTokenCount: 100,
              candidatesTokenCount: 50,
              totalTokenCount: 150,
            },
            modelVersion: "gemini-3.5-flash-lite",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      });

      const gateway = new GeminiModelGateway({
        apiKey: FAKE_API_KEY,
        fetchFn: mockFetch as unknown as typeof fetch,
      });

      const res = await gateway.complete(makeRequest({ stage: "lesson" }));
      expect(res.text).toBe('{"status": "complete"}');
      expect(res.finishReason).toBe("STOP");
    });

    it("omits maxOutputTokens from generationConfig when req.maxTokens is undefined", async () => {
      let capturedBody: Record<string, unknown> = {};
      const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
        capturedBody = JSON.parse(init?.body as string);
        return makeSuccessResponse();
      });

      const gateway = new GeminiModelGateway({
        apiKey: FAKE_API_KEY,
        fetchFn: mockFetch as unknown as typeof fetch,
      });

      // When maxTokens is undefined (e.g. in stage: planning)
      await gateway.complete(makeRequest({ maxTokens: undefined, stage: "planning" }));

      const genConfig = capturedBody.generationConfig as Record<string, unknown>;
      expect(genConfig).toBeDefined();
      expect(genConfig.maxOutputTokens).toBeUndefined();
    });

    it("includes maxOutputTokens in generationConfig only when req.maxTokens is explicitly provided", async () => {
      let capturedBody: Record<string, unknown> = {};
      const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
        capturedBody = JSON.parse(init?.body as string);
        return makeSuccessResponse();
      });

      const gateway = new GeminiModelGateway({
        apiKey: FAKE_API_KEY,
        fetchFn: mockFetch as unknown as typeof fetch,
      });

      await gateway.complete(makeRequest({ maxTokens: 2048, stage: "lesson" }));

      const genConfig = capturedBody.generationConfig as Record<string, unknown>;
      expect(genConfig.maxOutputTokens).toBe(2048);
    });
  });

  describe("AbortSignal & Request Cancellation (Phase 3.1 Hardening)", () => {
    it("aborts immediately before network call if signal is already aborted", async () => {
      const mockFetch = vi.fn();
      const gateway = new GeminiModelGateway({
        apiKey: FAKE_API_KEY,
        fetchFn: mockFetch as unknown as typeof fetch,
      });

      const controller = new AbortController();
      const customAbortReason = new Error("operation_cancelled_by_user");
      controller.abort(customAbortReason);

      await expect(
        gateway.complete(makeRequest({ signal: controller.signal })),
      ).rejects.toThrow("operation_cancelled_by_user");

      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("aborts HTTP fetch mid-request when signal is triggered and never retries", async () => {
      const controller = new AbortController();
      let fetchCalledCount = 0;

      const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
        fetchCalledCount++;
        // Simulate in-flight HTTP request waiting on socket
        return new Promise<Response>((_, reject) => {
          if (init?.signal) {
            init.signal.addEventListener("abort", () => {
              const abortErr = new Error("This operation was aborted");
              abortErr.name = "AbortError";
              reject(abortErr);
            });
          }
        });
      });

      const gateway = new GeminiModelGateway({
        apiKey: FAKE_API_KEY,
        fetchFn: mockFetch as unknown as typeof fetch,
      });

      const completionPromise = gateway.complete(
        makeRequest({ signal: controller.signal }),
      );

      // Trigger user abort while HTTP fetch is pending
      setTimeout(() => {
        controller.abort(new Error("heartbeat_lease_expired"));
      }, 20);

      await expect(completionPromise).rejects.toThrow("heartbeat_lease_expired");

      // Verify no retry loops occurred on abort!
      expect(fetchCalledCount).toBe(1);
    });

    it("distinguishes internal timeout from user abort signal", async () => {
      const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
        return new Promise<Response>((_, reject) => {
          if (init?.signal) {
            init.signal.addEventListener("abort", () => {
              const abortErr = new Error("Timeout occurred");
              abortErr.name = "AbortError";
              reject(abortErr);
            });
          }
        });
      });

      const gateway = new GeminiModelGateway({
        apiKey: FAKE_API_KEY,
        fetchFn: mockFetch as unknown as typeof fetch,
        timeoutMs: 30, // short timeout for testing
      });

      const controller = new AbortController(); // NOT aborted!

      await expect(
        gateway.complete(makeRequest({ signal: controller.signal })),
      ).rejects.toThrow(/timed out after 30ms/);

      expect(controller.signal.aborted).toBe(false);
    });

    it("removes abort event listener upon completion to prevent memory leaks", async () => {
      const controller = new AbortController();
      const addSpy = vi.spyOn(controller.signal, "addEventListener");
      const removeSpy = vi.spyOn(controller.signal, "removeEventListener");

      const mockFetch = vi.fn(async () => makeSuccessResponse());

      const gateway = new GeminiModelGateway({
        apiKey: FAKE_API_KEY,
        fetchFn: mockFetch as unknown as typeof fetch,
      });

      await gateway.complete(makeRequest({ signal: controller.signal }));

      expect(addSpy).toHaveBeenCalledWith("abort", expect.any(Function), { once: true });
      expect(removeSpy).toHaveBeenCalledWith("abort", expect.any(Function));
    });

    it("works completely backwards-compatible when signal is omitted", async () => {
      const mockFetch = vi.fn(async () => makeSuccessResponse());

      const gateway = new GeminiModelGateway({
        apiKey: FAKE_API_KEY,
        fetchFn: mockFetch as unknown as typeof fetch,
      });

      const res = await gateway.complete(makeRequest({ signal: undefined }));
      expect(res.text).toBeDefined();
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  describe("Active Model Structured Logging", () => {
    it("logs activeModel (not default modelName) on timeout retry and error events for non-lesson routes", async () => {
      const logs: string[] = [];
      const stdoutSpy = vi
        .spyOn(process.stdout, "write")
        .mockImplementation((chunk: string | Uint8Array) => {
          logs.push(String(chunk));
          return true;
        });

      try {
        const mockFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const abortErr = new Error("Timeout occurred");
              abortErr.name = "AbortError";
              reject(abortErr);
            });
          });
        });

        const gateway = new GeminiModelGateway({
          apiKey: FAKE_API_KEY,
          modelName: "gemini-3.5-flash-lite",
          timeoutMs: 20,
          fetchFn: mockFetch as unknown as typeof fetch,
          sleepFn: async () => {},
        });

        await expect(
          gateway.complete(
            makeRequest({
              routeKey: "generation.flashcard",
              stage: "flashcard",
              disableModelFallback: true,
            }),
          ),
        ).rejects.toMatchObject({ code: "service_unavailable" });

        const gatewayLogs = logs.filter((line) => line.includes("[gemini-gateway]"));
        expect(gatewayLogs).toHaveLength(3);
        expect(gatewayLogs[0]).toContain("model: gemini-3.8-flash");
        expect(gatewayLogs[0]).toContain("RETRY");
        expect(gatewayLogs[1]).toContain("model: gemini-3.8-flash");
        expect(gatewayLogs[1]).toContain("RETRY");
        expect(gatewayLogs[2]).toContain("model: gemini-3.8-flash");
        expect(gatewayLogs[2]).toContain("ERROR");
        expect(gatewayLogs.every((line) => !line.includes("model: gemini-3.5-flash-lite"))).toBe(
          true,
        );
      } finally {
        stdoutSpy.mockRestore();
      }
    });

    it("logs activeModel on HTTP 503 retry events", async () => {
      const logs: string[] = [];
      const stdoutSpy = vi
        .spyOn(process.stdout, "write")
        .mockImplementation((chunk: string | Uint8Array) => {
          logs.push(String(chunk));
          return true;
        });

      try {
        let calls = 0;
        const mockFetch = vi.fn(async () => {
          calls += 1;
          if (calls === 1) {
            return new Response(
              JSON.stringify({
                error: { code: 503, message: "Overloaded", status: "UNAVAILABLE" },
              }),
              { status: 503, headers: { "Content-Type": "application/json" } },
            );
          }
          return makeSuccessResponse();
        });

        const gateway = new GeminiModelGateway({
          apiKey: FAKE_API_KEY,
          modelName: "gemini-3.5-flash-lite",
          fetchFn: mockFetch as unknown as typeof fetch,
          sleepFn: async () => {},
        });

        await gateway.complete(
          makeRequest({
            routeKey: "generation.lesson",
            stage: "lesson",
          }),
        );

        const retryLog = logs.find(
          (line) => line.includes("[gemini-gateway]") && line.includes("RETRY"),
        );
        expect(retryLog).toBeDefined();
        expect(retryLog).toContain("model: gemini-4-hydrogen");
        expect(retryLog).not.toContain("model: gemini-3.5-flash-lite");
      } finally {
        stdoutSpy.mockRestore();
      }
    });

    it("logs activeModel and redacted message on transcribeAudio timeout retry and error events", async () => {
      const logs: string[] = [];
      const stdoutSpy = vi
        .spyOn(process.stdout, "write")
        .mockImplementation((chunk: string | Uint8Array) => {
          logs.push(String(chunk));
          return true;
        });

      try {
        const mockFetch = vi.fn(async () => {
          throw new Error(`Socket hang up with key ${FAKE_API_KEY}`);
        });

        const gateway = new GeminiModelGateway({
          apiKey: FAKE_API_KEY,
          modelName: "gemini-3.5-flash-lite",
          fetchFn: mockFetch as unknown as typeof fetch,
          sleepFn: async () => {},
        });

        await expect(
          gateway.transcribeAudio({
            audioData: Buffer.from("fake-audio"),
            mimeType: "audio/mpeg",
            prompt: "Transcribe audio",
            correlationId: "audio-log-test",
            organizationId: "org-1" as OrganizationId,
            documentId: "doc-1" as DocumentId,
          }),
        ).rejects.toThrow();

        const gatewayLogs = logs.filter((line) => line.includes("[gemini-gateway]"));
        expect(gatewayLogs).toHaveLength(3);
        expect(gatewayLogs[0]).toContain("model: gemini-4-hydrogen");
        expect(gatewayLogs[0]).toContain("RETRY");
        expect(gatewayLogs[1]).toContain("model: gemini-4-hydrogen");
        expect(gatewayLogs[1]).toContain("RETRY");
        expect(gatewayLogs[2]).toContain("model: gemini-4-hydrogen");
        expect(gatewayLogs[2]).toContain("ERROR");
        expect(gatewayLogs[2]).toContain("All network/timeout retries exhausted");
        expect(gatewayLogs.every((line) => !line.includes(FAKE_API_KEY))).toBe(true);
        expect(gatewayLogs.every((line) => line.includes("[REDACTED]"))).toBe(true);
      } finally {
        stdoutSpy.mockRestore();
      }
    });
  });

  describe("Phase 2: Bounded Lesson Timeout/Network Recovery", () => {
    const extractModelFromUrl = (url: unknown): string =>
      String(url).match(/\/models\/([^:]+):generateContent/)?.[1] ?? "unknown";

    const hangUntilAbort = (init?: RequestInit): Promise<Response> =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const abortErr = new Error("Timeout occurred");
          abortErr.name = "AbortError";
          reject(abortErr);
        });
      });

    const captureStdout = () => {
      const logs: string[] = [];
      const spy = vi
        .spyOn(process.stdout, "write")
        .mockImplementation((chunk: string | Uint8Array) => {
          logs.push(String(chunk));
          return true;
        });
      return { logs, restore: () => spy.mockRestore() };
    };

    it("1. Hydrogen timeout falls back immediately to gemini-3.8-flash and succeeds", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-27T20:00:00.000Z"));
      const { logs, restore } = captureStdout();
      try {
        const calledModels: string[] = [];
        const mockFetch = vi.fn(async (url: unknown, init?: RequestInit) => {
          const model = extractModelFromUrl(url);
          calledModels.push(model);
          if (model === "gemini-4-hydrogen") {
            return hangUntilAbort(init);
          }
          return makeSuccessResponse();
        });

        const gateway = new GeminiModelGateway({
          apiKeys: [FAKE_API_KEY, FAKE_API_KEY_2],
          modelName: "gemini-3.5-flash-lite",
          fetchFn: mockFetch as unknown as typeof fetch,
          sleepFn: async () => {},
        });

        const promise = gateway.complete(
          makeRequest({ routeKey: "generation.lesson", stage: "lesson" }),
        );
        await vi.advanceTimersByTimeAsync(180_000);
        const result = await promise;

        expect(result.model).toBe("gemini-3.8-flash");
        expect(calledModels).toEqual(["gemini-4-hydrogen", "gemini-3.8-flash"]);
        const gwLogs = logs.filter((l) => l.includes("[gemini-gateway]"));
        expect(gwLogs.some((l) => l.includes("model: gemini-4-hydrogen") && l.includes("FAILOVER") && l.includes("remainingBudgetMs="))).toBe(true);
        expect(gwLogs.some((l) => l.includes("model: gemini-3.8-flash") && l.includes("SUCCESS"))).toBe(true);
        expect(gwLogs.every((l) => !l.includes(FAKE_API_KEY))).toBe(true);
      } finally {
        restore();
        vi.useRealTimers();
      }
    });

    it("2. Hydrogen and 3.8 timeouts fall back to gemini-3.5-flash-lite and succeed within 480s", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-27T20:00:00.000Z"));
      try {
        const calledModels: string[] = [];
        const startTimes: number[] = [];
        const mockFetch = vi.fn(async (url: unknown, init?: RequestInit) => {
          const model = extractModelFromUrl(url);
          calledModels.push(model);
          startTimes.push(Date.now());
          if (model !== "gemini-3.5-flash-lite") {
            return hangUntilAbort(init);
          }
          return makeSuccessResponse();
        });

        const gateway = new GeminiModelGateway({
          apiKey: FAKE_API_KEY,
          fetchFn: mockFetch as unknown as typeof fetch,
          sleepFn: async () => {},
        });

        const promise = gateway.complete(
          makeRequest({ routeKey: "generation.lesson", stage: "lesson" }),
        );
        await vi.advanceTimersByTimeAsync(180_000);
        await vi.advanceTimersByTimeAsync(135_000);
        const result = await promise;

        expect(result.model).toBe("gemini-3.5-flash-lite");
        expect(calledModels).toEqual([
          "gemini-4-hydrogen",
          "gemini-3.8-flash",
          "gemini-3.5-flash-lite",
        ]);
        expect(startTimes[1] - startTimes[0]).toBe(180_000);
        expect(startTimes[2] - startTimes[1]).toBe(135_000);
      } finally {
        vi.useRealTimers();
      }
    });

    it("3. All models timing out fails bounded at 450s (<= 480s) with accurate error metadata", async () => {
      vi.useFakeTimers();
      const t0 = new Date("2026-12-27T20:00:00.000Z").getTime();
      vi.setSystemTime(t0);
      try {
        const calledModels: string[] = [];
        const mockFetch = vi.fn(async (url: unknown, init?: RequestInit) => {
          calledModels.push(extractModelFromUrl(url));
          return hangUntilAbort(init);
        });

        const gateway = new GeminiModelGateway({
          apiKeys: [FAKE_API_KEY, FAKE_API_KEY_2, "AIzaSyFakeKeyThree_0000000000000000000"],
          fetchFn: mockFetch as unknown as typeof fetch,
          sleepFn: async () => {},
        });

        const promise = gateway.complete(
          makeRequest({ routeKey: "generation.lesson", stage: "lesson" }),
        );
        const assertion = expect(promise).rejects.toSatisfy((err: unknown) => {
          expect(err).toBeInstanceOf(DomainError);
          const d = err as DomainError;
          expect(d.code).toBe("service_unavailable");
          expect(d.message).toContain("timed out");
          expect(d.details).toEqual({
            provider: "gemini",
            reason: "timeout",
            model: "gemini-3.5-flash-lite",
            attempts: 3,
          });
          return true;
        });

        await vi.advanceTimersByTimeAsync(180_000);
        await vi.advanceTimersByTimeAsync(135_000);
        await vi.advanceTimersByTimeAsync(135_000);
        await assertion;

        expect(Date.now() - t0).toBe(450_000);
        expect(calledModels).toEqual([
          "gemini-4-hydrogen",
          "gemini-3.8-flash",
          "gemini-3.5-flash-lite",
        ]);
        // Timeout must never mark any key slot unhealthy
        const slots = gateway.getKeyPool().getSlotsSummary();
        expect(slots.every((s) => s.state === "healthy" && s.cooldownUntil === null)).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });

    it("4. Fast network error retries once on Hydrogen with backoff, then falls back to 3.8", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-27T20:00:00.000Z"));
      const { logs, restore } = captureStdout();
      try {
        const calledModels: string[] = [];
        const sleeps: number[] = [];
        const mockFetch = vi.fn(async (url: unknown) => {
          const model = extractModelFromUrl(url);
          calledModels.push(model);
          if (model === "gemini-4-hydrogen") {
            throw new Error("ECONNRESET");
          }
          return makeSuccessResponse();
        });

        const gateway = new GeminiModelGateway({
          apiKey: FAKE_API_KEY,
          fetchFn: mockFetch as unknown as typeof fetch,
          sleepFn: async (ms) => {
            sleeps.push(ms);
          },
        });

        const result = await gateway.complete(
          makeRequest({ routeKey: "generation.lesson", stage: "lesson" }),
        );

        expect(result.model).toBe("gemini-3.8-flash");
        expect(calledModels).toEqual([
          "gemini-4-hydrogen",
          "gemini-4-hydrogen",
          "gemini-3.8-flash",
        ]);
        expect(sleeps).toHaveLength(1);
        expect(sleeps[0]).toBeGreaterThanOrEqual(1000);
        expect(sleeps[0]).toBeLessThanOrEqual(1500);

        const gwLogs = logs.filter((l) => l.includes("[gemini-gateway]"));
        expect(gwLogs.some((l) => l.includes("model: gemini-4-hydrogen") && l.includes("RETRY"))).toBe(true);
        expect(gwLogs.some((l) => l.includes("model: gemini-4-hydrogen") && l.includes("FAILOVER"))).toBe(true);
        expect(gwLogs.some((l) => l.includes("model: gemini-3.8-flash") && l.includes("SUCCESS"))).toBe(true);
      } finally {
        restore();
        vi.useRealTimers();
      }
    });

    it("5. Does not start a new request when remaining budget is below minViableAttemptMs (15s)", async () => {
      vi.useFakeTimers();
      const t0 = new Date("2026-12-27T20:00:00.000Z").getTime();
      vi.setSystemTime(t0);
      try {
        const calledModels: string[] = [];
        const mockFetch = vi.fn(async (url: unknown) => {
          calledModels.push(extractModelFromUrl(url));
          // Simulate a slow network failure that burns 470s of the 480s total budget
          vi.setSystemTime(t0 + 470_000);
          throw new Error("Socket hang up");
        });

        const gateway = new GeminiModelGateway({
          apiKey: FAKE_API_KEY,
          fetchFn: mockFetch as unknown as typeof fetch,
          sleepFn: async () => {},
        });

        await expect(
          gateway.complete(makeRequest({ routeKey: "generation.lesson", stage: "lesson" })),
        ).rejects.toSatisfy((err: unknown) => {
          const d = err as DomainError;
          expect(d.code).toBe("service_unavailable");
          expect(d.details).toEqual({
            provider: "gemini",
            reason: "network_error",
            model: "gemini-4-hydrogen",
            attempts: 1,
          });
          return true;
        });

        expect(calledModels).toEqual(["gemini-4-hydrogen"]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("6. Total timeout/network attempts never exceed 4 across all models", async () => {
      const calledModels: string[] = [];
      const mockFetch = vi.fn(async (url: unknown) => {
        calledModels.push(extractModelFromUrl(url));
        throw new Error("ECONNRESET");
      });

      const gateway = new GeminiModelGateway({
        apiKey: FAKE_API_KEY,
        fetchFn: mockFetch as unknown as typeof fetch,
        sleepFn: async () => {},
      });

      await expect(
        gateway.complete(makeRequest({ routeKey: "generation.lesson", stage: "lesson" })),
      ).rejects.toSatisfy((err: unknown) => {
        const d = err as DomainError;
        expect(d.code).toBe("service_unavailable");
        expect((d.details as { attempts?: number })?.attempts).toBe(4);
        return true;
      });

      expect(calledModels).toEqual([
        "gemini-4-hydrogen",
        "gemini-4-hydrogen",
        "gemini-3.8-flash",
        "gemini-3.8-flash",
      ]);
      expect(calledModels).toHaveLength(4);
    });

    it("7. Never revisits a model already marked failed within the same request", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-27T20:00:00.000Z"));
      try {
        const calledModels: string[] = [];
        const mockFetch = vi.fn(async (url: unknown, init?: RequestInit) => {
          calledModels.push(extractModelFromUrl(url));
          return hangUntilAbort(init);
        });

        const gateway = new GeminiModelGateway({
          apiKey: FAKE_API_KEY,
          fetchFn: mockFetch as unknown as typeof fetch,
          sleepFn: async () => {},
        });

        const promise = gateway.complete(
          makeRequest({
            routeKey: "generation.lesson",
            stage: "lesson",
            fallbackModels: [
              "gemini-4-hydrogen",
              "gemini-3.8-flash",
              "gemini-3.8-flash",
              "gemini-3.5-flash-lite",
            ],
          }),
        );
        const caught = promise.catch((e) => e);
        await vi.advanceTimersByTimeAsync(480_000);
        const err = await caught;
        expect(err).toBeInstanceOf(DomainError);
        expect(calledModels).toEqual([
          "gemini-4-hydrogen",
          "gemini-3.8-flash",
          "gemini-3.5-flash-lite",
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("8. HTTP 429 RPD quota exhaustion on generation.lesson retains project rotation and model fallback", async () => {
      const calls: Array<{ model: string; key: string }> = [];
      const mockFetch = vi.fn(async (url: unknown, init?: RequestInit) => {
        const model = extractModelFromUrl(url);
        const key = (init?.headers as Record<string, string>)["x-goog-api-key"];
        calls.push({ model, key });
        if (model === "gemini-4-hydrogen") {
          return new Response(
            JSON.stringify({
              error: {
                code: 429,
                message: "Quota exceeded for GenerateRequestsPerDayPerProjectPerModel",
                status: "RESOURCE_EXHAUSTED",
              },
            }),
            { status: 429, headers: { "Content-Type": "application/json" } },
          );
        }
        return makeSuccessResponse();
      });

      const gateway = new GeminiModelGateway({
        keyConfigs: [
          { id: "key-1", projectId: "proj-1", apiKey: FAKE_API_KEY, priority: 1 },
          { id: "key-2", projectId: "proj-2", apiKey: FAKE_API_KEY_2, priority: 2 },
        ],
        fetchFn: mockFetch as unknown as typeof fetch,
        sleepFn: async () => {},
      });

      const result = await gateway.complete(
        makeRequest({ routeKey: "generation.lesson", stage: "lesson" }),
      );

      expect(result.model).toBe("gemini-3.8-flash");
      expect(calls).toEqual([
        { model: "gemini-4-hydrogen", key: FAKE_API_KEY },
        { model: "gemini-4-hydrogen", key: FAKE_API_KEY_2 },
        { model: "gemini-3.8-flash", key: FAKE_API_KEY },
      ]);
      const limiter = gateway.getKeyPool().getRateLimiter();
      expect(await limiter.isModelExhaustedOrUnavailable("proj-1", "gemini-4-hydrogen")).toBe(true);
      expect(await limiter.isModelExhaustedOrUnavailable("proj-2", "gemini-4-hydrogen")).toBe(true);
      expect(await limiter.isModelExhaustedOrUnavailable("proj-1", "gemini-3.8-flash")).toBe(false);
    });

    it("9. Invalid API key (401) behavior remains unchanged on generation.lesson", async () => {
      const usedKeys: string[] = [];
      const mockFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
        const key = (init?.headers as Record<string, string>)["x-goog-api-key"];
        usedKeys.push(key);
        if (key === FAKE_API_KEY) {
          return new Response(
            JSON.stringify({
              error: { code: 401, message: "API key not valid", status: "UNAUTHENTICATED" },
            }),
            { status: 401, headers: { "Content-Type": "application/json" } },
          );
        }
        return makeSuccessResponse();
      });

      const gateway = new GeminiModelGateway({
        keyConfigs: [
          { id: "key-1", projectId: "proj-1", apiKey: FAKE_API_KEY, priority: 1 },
          { id: "key-2", projectId: "proj-2", apiKey: FAKE_API_KEY_2, priority: 2 },
        ],
        fetchFn: mockFetch as unknown as typeof fetch,
        sleepFn: async () => {},
      });

      const result = await gateway.complete(
        makeRequest({ routeKey: "generation.lesson", stage: "lesson" }),
      );

      expect(result.model).toBe("gemini-4-hydrogen");
      expect(usedKeys).toEqual([FAKE_API_KEY, FAKE_API_KEY_2]);
      const summary = gateway.getKeyPool().getSlotsSummary();
      expect(summary.find((s) => s.id === "key-1")?.state).toBe("invalid");
      expect(summary.find((s) => s.id === "key-2")?.state).toBe("healthy");
    });

    it("10. Unrelated routes perform 3 single-model timeout attempts with zero fallback", async () => {
      const unrelatedRoutes: Array<{ routeKey: string; expectedModel: string }> = [
        { routeKey: "generation.flashcard", expectedModel: "gemini-3.8-flash" },
        { routeKey: "generation.quiz", expectedModel: "gemini-3.8-flash" },
        { routeKey: "generation.planning", expectedModel: "gemini-3.5-flash-lite" },
        { routeKey: "generation.review_summary", expectedModel: "gemini-3.5-flash-lite" },
        { routeKey: "mind_map", expectedModel: "gemini-3.5-flash-lite" },
      ];

      vi.useFakeTimers();
      try {
        for (const { routeKey, expectedModel } of unrelatedRoutes) {
          const calledModels: string[] = [];
          const mockFetch = vi.fn(async (url: unknown, init?: RequestInit) => {
            calledModels.push(extractModelFromUrl(url));
            return hangUntilAbort(init);
          });

          const gateway = new GeminiModelGateway({
            apiKey: FAKE_API_KEY,
            fetchFn: mockFetch as unknown as typeof fetch,
            sleepFn: async () => {},
          });

          const promise = gateway.complete(makeRequest({ routeKey }));
          const caught = promise.catch((e) => e);
          await vi.advanceTimersByTimeAsync(180_000 * 3);
          const err = await caught;
          expect(err).toBeInstanceOf(DomainError);
          expect((err as DomainError).code).toBe("service_unavailable");
          expect(calledModels).toEqual([expectedModel, expectedModel, expectedModel]);
        }
      } finally {
        vi.useRealTimers();
      }
    });

    it("11. Study Assistant route remains unchanged with zero fallback", async () => {
      vi.useFakeTimers();
      try {
        const calledModels: string[] = [];
        const mockFetch = vi.fn(async (url: unknown, init?: RequestInit) => {
          calledModels.push(extractModelFromUrl(url));
          return hangUntilAbort(init);
        });

        const gateway = new GeminiModelGateway({
          apiKey: FAKE_API_KEY,
          fetchFn: mockFetch as unknown as typeof fetch,
          sleepFn: async () => {},
        });

        const promise = gateway.complete(
          makeRequest({ routeKey: "assistant", stage: "interactive" }),
        );
        const caught = promise.catch((e) => e);
        await vi.advanceTimersByTimeAsync(180_000 * 3);
        const err = await caught;
        expect(err).toBeInstanceOf(DomainError);
        expect((err as DomainError).code).toBe("service_unavailable");
        expect(calledModels).toEqual([
          "gemini-3.5-flash-lite",
          "gemini-3.5-flash-lite",
          "gemini-3.5-flash-lite",
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("12. disableModelFallback: true prevents fallback on generation.lesson timeout", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-27T20:00:00.000Z"));
      try {
        const calledModels: string[] = [];
        const mockFetch = vi.fn(async (url: unknown, init?: RequestInit) => {
          calledModels.push(extractModelFromUrl(url));
          return hangUntilAbort(init);
        });

        const gateway = new GeminiModelGateway({
          apiKey: FAKE_API_KEY,
          fetchFn: mockFetch as unknown as typeof fetch,
          sleepFn: async () => {},
        });

        const promise = gateway.complete(
          makeRequest({
            routeKey: "generation.lesson",
            stage: "lesson",
            disableModelFallback: true,
          }),
        );
        const caught = promise.catch((e) => e);
        await vi.advanceTimersByTimeAsync(180_000);
        const err = await caught;
        expect(err).toBeInstanceOf(DomainError);
        expect((err as DomainError).code).toBe("service_unavailable");
        expect(calledModels).toEqual(["gemini-4-hydrogen"]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("13. Pinned gemini-3.8-flash falls back only downward to gemini-3.5-flash-lite, never Hydrogen", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-27T20:00:00.000Z"));
      try {
        const calledModels: string[] = [];
        const mockFetch = vi.fn(async (url: unknown, init?: RequestInit) => {
          const model = extractModelFromUrl(url);
          calledModels.push(model);
          if (model === "gemini-3.8-flash") {
            return hangUntilAbort(init);
          }
          return makeSuccessResponse();
        });

        const gateway = new GeminiModelGateway({
          apiKey: FAKE_API_KEY,
          fetchFn: mockFetch as unknown as typeof fetch,
          sleepFn: async () => {},
        });

        const promise = gateway.complete(
          makeRequest({
            routeKey: "generation.lesson",
            stage: "lesson",
            model: "gemini-3.8-flash",
            disableModelFallback: false,
          }),
        );
        await vi.advanceTimersByTimeAsync(180_000);
        const result = await promise;

        expect(result.model).toBe("gemini-3.5-flash-lite");
        expect(calledModels).toEqual(["gemini-3.8-flash", "gemini-3.5-flash-lite"]);
        expect(calledModels).not.toContain("gemini-4-hydrogen");
      } finally {
        vi.useRealTimers();
      }
    });

    it("14. Logs exact activeModel on all RETRY, FAILOVER, ERROR, and SUCCESS lines", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-27T20:00:00.000Z"));
      const { logs, restore } = captureStdout();
      try {
        let hCalls = 0;
        const mockFetch = vi.fn(async (url: unknown, init?: RequestInit) => {
          const model = extractModelFromUrl(url);
          if (model === "gemini-4-hydrogen") {
            hCalls += 1;
            if (hCalls === 1) throw new Error("ECONNRESET");
            return hangUntilAbort(init);
          }
          if (model === "gemini-3.8-flash") {
            return hangUntilAbort(init);
          }
          return makeSuccessResponse();
        });

        const gateway = new GeminiModelGateway({
          apiKey: FAKE_API_KEY,
          modelName: "gemini-3.5-flash-lite",
          fetchFn: mockFetch as unknown as typeof fetch,
          sleepFn: async () => {},
        });

        const promise = gateway.complete(
          makeRequest({ routeKey: "generation.lesson", stage: "lesson" }),
        );
        await vi.advanceTimersByTimeAsync(180_000);
        await vi.advanceTimersByTimeAsync(135_000);
        const result = await promise;

        expect(result.model).toBe("gemini-3.5-flash-lite");
        const gwLogs = logs.filter((l) => l.includes("[gemini-gateway]"));
        expect(gwLogs).toHaveLength(4);
        expect(gwLogs[0]).toContain("model: gemini-4-hydrogen");
        expect(gwLogs[0]).toContain("RETRY");
        expect(gwLogs[1]).toContain("model: gemini-4-hydrogen");
        expect(gwLogs[1]).toContain("FAILOVER");
        expect(gwLogs[2]).toContain("model: gemini-3.8-flash");
        expect(gwLogs[2]).toContain("FAILOVER");
        expect(gwLogs[3]).toContain("model: gemini-3.5-flash-lite");
        expect(gwLogs[3]).toContain("SUCCESS");
      } finally {
        restore();
        vi.useRealTimers();
      }
    });

    it("15. Timeout retains prompt-only reservation via reportSuccessAsync with activeModel", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-27T20:00:00.000Z"));
      try {
        const mockFetch = vi.fn(async (_url: unknown, init?: RequestInit) =>
          hangUntilAbort(init),
        );

        const gateway = new GeminiModelGateway({
          apiKey: FAKE_API_KEY,
          fetchFn: mockFetch as unknown as typeof fetch,
          sleepFn: async () => {},
        });

        const reportSuccessSpy = vi.spyOn(gateway.getKeyPool(), "reportSuccessAsync");
        const releaseSpy = vi.spyOn(gateway.getKeyPool(), "releaseReservationAsync");

        const promise = gateway.complete(
          makeRequest({
            routeKey: "generation.lesson",
            stage: "lesson",
            disableModelFallback: true,
          }),
        );
        const caught = promise.catch((e) => e);
        await vi.advanceTimersByTimeAsync(180_000);
        await caught;

        expect(reportSuccessSpy).toHaveBeenCalledTimes(1);
        expect(reportSuccessSpy).toHaveBeenCalledWith(
          "key-1",
          expect.objectContaining({
            model: "gemini-4-hydrogen",
            reservationId: expect.any(String),
            actualTokens: expect.any(Number),
          }),
        );
        expect(releaseSpy).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("16. Non-timeout network error releases reservation via releaseReservationAsync", async () => {
      const mockFetch = vi.fn(async () => {
        throw new Error("ECONNRESET");
      });

      const gateway = new GeminiModelGateway({
        apiKey: FAKE_API_KEY,
        fetchFn: mockFetch as unknown as typeof fetch,
        sleepFn: async () => {},
      });

      const reportSuccessSpy = vi.spyOn(gateway.getKeyPool(), "reportSuccessAsync");
      const releaseSpy = vi.spyOn(gateway.getKeyPool(), "releaseReservationAsync");

      await expect(
        gateway.complete(
          makeRequest({
            routeKey: "generation.lesson",
            stage: "lesson",
            disableModelFallback: true,
          }),
        ),
      ).rejects.toMatchObject({ code: "service_unavailable" });

      expect(releaseSpy).toHaveBeenCalledTimes(2);
      expect(reportSuccessSpy).not.toHaveBeenCalled();
    });

    it("17. Existing HTTP 503 fallback behavior remains intact on generation.lesson", async () => {
      const calledModels: string[] = [];
      const mockFetch = vi.fn(async (url: unknown) => {
        const model = extractModelFromUrl(url);
        calledModels.push(model);
        if (model === "gemini-4-hydrogen") {
          return new Response(
            JSON.stringify({
              error: { code: 503, message: "Model overloaded", status: "UNAVAILABLE" },
            }),
            { status: 503, headers: { "Content-Type": "application/json" } },
          );
        }
        return makeSuccessResponse();
      });

      const gateway = new GeminiModelGateway({
        apiKeys: [FAKE_API_KEY, FAKE_API_KEY_2],
        fetchFn: mockFetch as unknown as typeof fetch,
        sleepFn: async () => {},
      });

      const result = await gateway.complete(
        makeRequest({ routeKey: "generation.lesson", stage: "lesson" }),
      );

      expect(result.model).toBe("gemini-3.8-flash");
      expect(calledModels).toEqual([
        "gemini-4-hydrogen",
        "gemini-4-hydrogen",
        "gemini-4-hydrogen",
        "gemini-3.8-flash",
      ]);
      expect(gateway.getKeyPool().getSlotsSummary().every((s) => s.state === "healthy")).toBe(true);
    });

    it("18. External AbortError (Worker SIGTERM without req.signal) retries same model only with no model fallback and releases reservation", async () => {
      const calledModels: string[] = [];
      const mockFetch = vi.fn(async (url: unknown) => {
        calledModels.push(extractModelFromUrl(url));
        const abortErr = new Error("Worker SIGTERM");
        abortErr.name = "AbortError";
        throw abortErr;
      });

      const gateway = new GeminiModelGateway({
        apiKey: FAKE_API_KEY,
        fetchFn: mockFetch as unknown as typeof fetch,
        sleepFn: async () => {},
      });

      const reportSuccessSpy = vi.spyOn(gateway.getKeyPool(), "reportSuccessAsync");
      const releaseSpy = vi.spyOn(gateway.getKeyPool(), "releaseReservationAsync");

      await expect(
        gateway.complete(
          makeRequest({
            routeKey: "generation.lesson",
            stage: "lesson",
            model: "gemini-3.8-flash",
            disableModelFallback: false,
          }),
        ),
      ).rejects.toMatchObject({ code: "service_unavailable" });

      expect(calledModels).toEqual([
        "gemini-3.8-flash",
        "gemini-3.8-flash",
        "gemini-3.8-flash",
      ]);
      expect(releaseSpy).toHaveBeenCalledTimes(3);
      expect(reportSuccessSpy).not.toHaveBeenCalled();
    });

    it("19. Client req.signal abort fails immediately with no retry and no model fallback", async () => {
      const calledModels: string[] = [];
      const controller = new AbortController();
      const mockFetch = vi.fn(async (url: unknown) => {
        calledModels.push(extractModelFromUrl(url));
        controller.abort(new Error("Client cancelled"));
        const abortErr = new Error("Client cancelled");
        abortErr.name = "AbortError";
        throw abortErr;
      });

      const gateway = new GeminiModelGateway({
        apiKey: FAKE_API_KEY,
        fetchFn: mockFetch as unknown as typeof fetch,
        sleepFn: async () => {},
      });

      await expect(
        gateway.complete(
          makeRequest({
            routeKey: "generation.lesson",
            stage: "lesson",
            signal: controller.signal,
          }),
        ),
      ).rejects.toThrow("Client cancelled");

      expect(calledModels).toEqual(["gemini-4-hydrogen"]);
    });
  });
});

