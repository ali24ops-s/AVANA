import { describe, it, expect, vi } from "vitest";
import { DomainError, type DocumentId, type OrganizationId } from "@avana/domain";
import {
  GeminiModelGateway,
  GeminiKeyPool,
  createModelGateway,
  resolveGeminiModelRoute,
  GEMINI_MODEL_HYDROGEN_4,
  GEMINI_MODEL_FLASH_3_8,
  GEMINI_MODEL_FLASH_LITE_3_5,
} from "./index.js";
import type { CompletionRequest } from "./types.js";

const ORG_ID = "00000000-0000-0000-0000-000000000010" as OrganizationId;
const DOC_ID = "00000000-0000-0000-0000-000000000020" as DocumentId;

function makeMultiProjectPool() {
  return new GeminiKeyPool({
    keyConfigs: [
      { id: "key-1", projectId: "proj-1", apiKey: "AIza-test-key-1", priority: 1 },
      { id: "key-2", projectId: "proj-2", apiKey: "AIza-test-key-2", priority: 2 },
    ],
    quotas: {
      defaultRpm: 100,
      defaultTpm: 1_000_000,
      defaultRpd: 1000,
    },
  });
}

function makeCompletionReq(overrides?: Partial<CompletionRequest>): CompletionRequest {
  return {
    promptVersion: "v1",
    routeKey: "generation.lesson",
    messages: [{ role: "user", content: "Explain pharmacokinetics." }],
    correlationId: "corr-test-1",
    organizationId: ORG_ID,
    documentId: DOC_ID,
    ...overrides,
  };
}

function makeOkGeminiResponse(text = '{"ok":true}', modelVersion?: string) {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 },
      ...(modelVersion ? { modelVersion } : {}),
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function makeRpd429Response() {
  return new Response(
    JSON.stringify({
      error: {
        code: 429,
        status: "RESOURCE_EXHAUSTED",
        message: "Quota exceeded for quota metric 'GenerateRequestsPerDayPerProjectPerModel'",
      },
    }),
    { status: 429, statusText: "Too Many Requests" },
  );
}

function makeRpm429Response() {
  return new Response(
    JSON.stringify({
      error: {
        code: 429,
        status: "RESOURCE_EXHAUSTED",
        message: "Rate limit exceeded: retry in 5s",
      },
    }),
    { status: 429, statusText: "Too Many Requests" },
  );
}

function makeAudioReq() {
  return {
    audioData: Buffer.from("fake-audio-bytes"),
    mimeType: "audio/mpeg",
    displayName: "lecture.mp3",
    prompt: "Transcribe this lecture.",
    correlationId: "audio-corr-1",
    organizationId: ORG_ID,
    documentId: DOC_ID,
  };
}

describe("Unified Gemini Model Fallback", () => {
  it("1. switches from gemini-4-hydrogen to gemini-3.8-flash when all Hydrogen projects exhaust RPD", async () => {
    const pool = makeMultiProjectPool();
    const calledUrls: string[] = [];

    const gateway = new GeminiModelGateway({
      keyPool: pool,
      sleepFn: async () => {},
      fetchFn: async (input) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes(GEMINI_MODEL_HYDROGEN_4)) {
          return makeRpd429Response();
        }
        return makeOkGeminiResponse('{"lesson":"ok"}', GEMINI_MODEL_FLASH_3_8);
      },
    });

    const result = await gateway.complete(makeCompletionReq({ routeKey: "generation.lesson" }));
    expect(result.model).toBe(GEMINI_MODEL_FLASH_3_8);
    expect(calledUrls.filter((u) => u.includes(GEMINI_MODEL_HYDROGEN_4))).toHaveLength(2);
    expect(calledUrls.filter((u) => u.includes(GEMINI_MODEL_FLASH_3_8))).toHaveLength(1);
  });

  it("2. switches from gemini-3.8-flash to gemini-3.5-flash-lite when all 3.8 projects exhaust RPD", async () => {
    const pool = makeMultiProjectPool();
    const calledUrls: string[] = [];

    const gateway = new GeminiModelGateway({
      keyPool: pool,
      sleepFn: async () => {},
      fetchFn: async (input) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes(GEMINI_MODEL_HYDROGEN_4) || url.includes(GEMINI_MODEL_FLASH_3_8)) {
          return makeRpd429Response();
        }
        return makeOkGeminiResponse('{"lesson":"fallback"}', GEMINI_MODEL_FLASH_LITE_3_5);
      },
    });

    const result = await gateway.complete(makeCompletionReq({ routeKey: "generation.lesson" }));
    expect(result.model).toBe(GEMINI_MODEL_FLASH_LITE_3_5);
    expect(calledUrls.filter((u) => u.includes(GEMINI_MODEL_HYDROGEN_4))).toHaveLength(2);
    expect(calledUrls.filter((u) => u.includes(GEMINI_MODEL_FLASH_3_8))).toHaveLength(2);
    expect(calledUrls.filter((u) => u.includes(GEMINI_MODEL_FLASH_LITE_3_5))).toHaveLength(1);
  });

  it("3. Voice (transcribeAudio) succeeds with fallback model when Hydrogen RPD is exhausted across all projects", async () => {
    const pool = makeMultiProjectPool();
    const generateModels: string[] = [];

    const gateway = new GeminiModelGateway({
      keyPool: pool,
      sleepFn: async () => {},
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes("/upload/v1beta/files")) {
          return new Response(
            JSON.stringify({
              file: { name: "files/audio-1", uri: "https://example.com/files/audio-1", state: "ACTIVE" },
            }),
            { status: 200 },
          );
        }
        if (url.includes(":generateContent")) {
          const match = url.match(/models\/([^:]+):generateContent/);
          const model = match ? decodeURIComponent(match[1]) : "unknown";
          generateModels.push(model);
          if (model === GEMINI_MODEL_HYDROGEN_4) {
            return makeRpd429Response();
          }
          return makeOkGeminiResponse(
            JSON.stringify({ segments: [{ start_time: "00:00", end_time: "00:10", text: "سلام" }] }),
            model,
          );
        }
        return new Response(null, { status: 200 });
      },
    });

    const result = await gateway.transcribeAudio(makeAudioReq());
    expect(result.model).toBe(GEMINI_MODEL_FLASH_3_8);
    expect(generateModels).toEqual([
      GEMINI_MODEL_HYDROGEN_4,
      GEMINI_MODEL_HYDROGEN_4,
      GEMINI_MODEL_FLASH_3_8,
    ]);
  });

  it("4. rotates project when Gemini Files API upload returns 429 and succeeds on next project", async () => {
    const pool = makeMultiProjectPool();
    const uploadKeys: string[] = [];

    const gateway = new GeminiModelGateway({
      keyPool: pool,
      sleepFn: async () => {},
      fetchFn: async (input, init) => {
        const url = String(input);
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const apiKey = headers["x-goog-api-key"] || "";

        if (url.includes("/upload/v1beta/files")) {
          uploadKeys.push(apiKey);
          if (apiKey === "AIza-test-key-1") {
            return makeRpm429Response();
          }
          return new Response(
            JSON.stringify({
              file: { name: "files/audio-2", uri: "https://example.com/files/audio-2", state: "ACTIVE" },
            }),
            { status: 200 },
          );
        }
        if (url.includes(":generateContent")) {
          return makeOkGeminiResponse(
            JSON.stringify({ segments: [{ start_time: "00:00", end_time: "00:05", text: "ok" }] }),
            GEMINI_MODEL_HYDROGEN_4,
          );
        }
        return new Response(null, { status: 200 });
      },
    });

    const result = await gateway.transcribeAudio(makeAudioReq());
    expect(result.model).toBe(GEMINI_MODEL_HYDROGEN_4);
    expect(uploadKeys).toEqual(["AIza-test-key-1", "AIza-test-key-2"]);
  });

  it("5. releases reservation on all failure paths in transcribeAudio", async () => {
    const pool = makeMultiProjectPool();
    const releaseSpy = vi.spyOn(pool, "releaseReservationAsync");

    const gateway = new GeminiModelGateway({
      keyPool: pool,
      sleepFn: async () => {},
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes("/upload/v1beta/files")) {
          return new Response(
            JSON.stringify({ error: { code: 400, message: "Invalid audio format" } }),
            { status: 400, statusText: "Bad Request" },
          );
        }
        return new Response(null, { status: 200 });
      },
    });

    await expect(gateway.transcribeAudio(makeAudioReq())).rejects.toThrow(DomainError);
    expect(releaseSpy).toHaveBeenCalledTimes(1);
  });

  it("6. records exact activeModel in reportFailureAsync and reportSuccessAsync for transcribeAudio", async () => {
    const pool = makeMultiProjectPool();
    const failureSpy = vi.spyOn(pool, "reportFailureAsync");
    const successSpy = vi.spyOn(pool, "reportSuccessAsync");

    const gateway = new GeminiModelGateway({
      keyPool: pool,
      sleepFn: async () => {},
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes("/upload/v1beta/files")) {
          return new Response(
            JSON.stringify({
              file: { name: "files/audio-3", uri: "https://example.com/files/audio-3", state: "ACTIVE" },
            }),
            { status: 200 },
          );
        }
        if (url.includes(GEMINI_MODEL_HYDROGEN_4)) {
          return makeRpd429Response();
        }
        if (url.includes(GEMINI_MODEL_FLASH_3_8)) {
          return makeOkGeminiResponse(
            JSON.stringify({ segments: [{ start_time: "00:00", end_time: "00:05", text: "ok" }] }),
            GEMINI_MODEL_FLASH_3_8,
          );
        }
        return new Response(null, { status: 200 });
      },
    });

    await gateway.transcribeAudio(makeAudioReq());

    expect(failureSpy).toHaveBeenCalledWith(
      "key-1",
      "quota_exhausted",
      expect.any(Number),
      expect.objectContaining({ model: GEMINI_MODEL_HYDROGEN_4 }),
    );
    expect(failureSpy).toHaveBeenCalledWith(
      "key-2",
      "quota_exhausted",
      expect.any(Number),
      expect.objectContaining({ model: GEMINI_MODEL_HYDROGEN_4 }),
    );
    expect(successSpy).toHaveBeenCalledWith(
      "key-1",
      expect.objectContaining({ model: GEMINI_MODEL_FLASH_3_8 }),
    );
  });

  it("7. does NOT downgrade model solely due to RPM/TPM 429 rate limits", async () => {
    const pool = makeMultiProjectPool();
    const calledUrls: string[] = [];

    const gateway = new GeminiModelGateway({
      keyPool: pool,
      sleepFn: async () => {},
      fetchFn: async (input) => {
        const url = String(input);
        calledUrls.push(url);
        return makeRpm429Response();
      },
    });

    await expect(
      gateway.complete(makeCompletionReq({ routeKey: "generation.lesson" })),
    ).rejects.toThrow(DomainError);

    expect(calledUrls.every((u) => u.includes(GEMINI_MODEL_HYDROGEN_4))).toBe(true);
    expect(calledUrls.some((u) => u.includes(GEMINI_MODEL_FLASH_3_8))).toBe(false);
  });

  it("8. stops immediately on non-retryable 400 error without trying other models", async () => {
    const pool = makeMultiProjectPool();
    let callCount = 0;

    const gateway = new GeminiModelGateway({
      keyPool: pool,
      sleepFn: async () => {},
      fetchFn: async () => {
        callCount += 1;
        return new Response(
          JSON.stringify({ error: { code: 400, message: "Invalid JSON schema" } }),
          { status: 400, statusText: "Bad Request" },
        );
      },
    });

    await expect(
      gateway.complete(makeCompletionReq({ routeKey: "generation.lesson" })),
    ).rejects.toThrow(DomainError);
    expect(callCount).toBe(1);
  });

  it("9. preserves model priority order across sequential chunks when pinned model is passed", () => {
    const fromHydrogen = resolveGeminiModelRoute("generation.lesson", {
      overrideModel: GEMINI_MODEL_HYDROGEN_4,
      disableFallback: false,
    });
    expect(fromHydrogen).toEqual({
      primaryModel: GEMINI_MODEL_HYDROGEN_4,
      fallbackModels: [GEMINI_MODEL_FLASH_3_8, GEMINI_MODEL_FLASH_LITE_3_5],
    });

    const fromFlash38 = resolveGeminiModelRoute("generation.lesson", {
      overrideModel: GEMINI_MODEL_FLASH_3_8,
      disableFallback: false,
    });
    expect(fromFlash38).toEqual({
      primaryModel: GEMINI_MODEL_FLASH_3_8,
      fallbackModels: [GEMINI_MODEL_FLASH_LITE_3_5],
    });
  });

  it("10. isolates RPD exhaustion per (projectId, model) without blocking other models on same project", async () => {
    const pool = makeMultiProjectPool();
    const limiter = pool.getRateLimiter();

    await pool.reportFailureAsync("key-1", "quota_exhausted", 60_000, {
      model: GEMINI_MODEL_HYDROGEN_4,
    });

    const hydrogenExhausted = await limiter.isModelExhaustedOrUnavailable(
      "proj-1",
      GEMINI_MODEL_HYDROGEN_4,
    );
    const flash38Exhausted = await limiter.isModelExhaustedOrUnavailable(
      "proj-1",
      GEMINI_MODEL_FLASH_3_8,
    );
    const flashLiteExhausted = await limiter.isModelExhaustedOrUnavailable(
      "proj-1",
      GEMINI_MODEL_FLASH_LITE_3_5,
    );

    expect(hydrogenExhausted).toBe(true);
    expect(flash38Exhausted).toBe(false);
    expect(flashLiteExhausted).toBe(false);
  });

  it("11. createModelGateway supports gemini-4-hydrogen and rejects unsupported models", () => {
    const gw = createModelGateway({
      provider: "gemini",
      geminiApiKey: "AIza-test-key-1",
      geminiModel: GEMINI_MODEL_HYDROGEN_4,
      enableFallback: false,
    });
    expect(gw.model).toBe(GEMINI_MODEL_HYDROGEN_4);

    expect(() =>
      createModelGateway({
        provider: "gemini",
        geminiApiKey: "AIza-test-key-1",
        geminiModel: "invalid-gemini-model",
        enableFallback: false,
      }),
    ).toThrow(DomainError);
  });

  it("12. bounds retries under persistent 503 errors without infinite loops", async () => {
    const pool = makeMultiProjectPool();
    let callCount = 0;

    const gateway = new GeminiModelGateway({
      keyPool: pool,
      sleepFn: async () => {},
      fetchFn: async () => {
        callCount += 1;
        return new Response(
          JSON.stringify({ error: { code: 503, message: "Service Unavailable" } }),
          { status: 503, statusText: "Service Unavailable" },
        );
      },
    });

    await expect(gateway.transcribeAudio(makeAudioReq())).rejects.toThrow(DomainError);
    // 3 bounded attempts per model across Hydrogen -> 3.8-flash -> 3.5-flash-lite = 9 total
    expect(callCount).toBe(9);
  });
});
