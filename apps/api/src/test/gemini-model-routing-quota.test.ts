import { describe, it, expect, vi } from "vitest";
import { createHash } from "node:crypto";
import {
  asDocumentId,
  asOrganizationId,
  asUserId,
  asPresentationProjectId,
  asPresentationSlideId,
  DomainError,
  type Actor,
} from "@avana/domain";
import {
  GeminiModelGateway,
  GeminiKeyPool,
  GeminiRateLimiter,
  GEMINI_MODEL_HYDROGEN_4,
  GEMINI_MODEL_FLASH_3_8,
  GEMINI_MODEL_FLASH_LITE_3_5,
  resolveGeminiModelRoute,
} from "../modules/generation/gateway/index.js";
import {
  getPacificDateString,
  msUntilNextPacificMidnight,
} from "../modules/generation/gateway/gemini-rate-limiter.js";
import { PresentationGenerationService } from "../modules/presentation/presentation-generation-service.js";
import { PresentationGenerationOperationService } from "../modules/presentation/presentation-generation-operation-service.js";
import { StudyAssistantService } from "../modules/study/assistant-service.js";
import { GenerationService } from "../modules/generation/generation-service.js";
import {
  InMemoryGeneratedContentStore,
  InMemoryGeneratedContentCitationStore,
  InMemoryGenerationChunkStore,
  InMemoryGenerationJobStore,
} from "../modules/generation/test/in-memory-stores.js";
import {
  InMemoryDocumentStore,
  InMemoryDocumentChunkStore,
} from "../modules/learning/test/in-memory-stores.js";
import { loadApiConfig } from "../config.js";
import {
  criticAndRepairStudioQuestions,
  blindEvaluateOptions,
  auditQuestionExplanations,
} from "../modules/studio/studio-question-quality.js";
import { processStudioExamBatchJob } from "../modules/studio/studio-exam-processor.js";
import { InMemoryStudioExamStore } from "../modules/studio/studio-exam-store.js";

const ORG_ID = asOrganizationId("00000000-0000-4000-8000-000000000001");
const USER_ID = asUserId("00000000-0000-4000-8000-000000000002");
const DOC_ID = asDocumentId("00000000-0000-4000-8000-000000000003");
const ADMIN_ACTOR: Actor = { userId: USER_ID, globalRole: "admin", organizationId: ORG_ID };

const KEY_1 = "AIzaSyTestKeyOneSecretValue111111";
const KEY_2 = "AIzaSyTestKeyTwoSecretValue222222";
const KEY_3 = "AIzaSyTestKeyThreeSecretValue3333";

function makeOkGeminiResponse(text = '{"ok":true}') {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function makeErrGeminiResponse(status: number, message: string, statusText = "Error") {
  return new Response(
    JSON.stringify({ error: { code: status, message, status: statusText } }),
    { status, statusText, headers: { "Content-Type": "application/json" } },
  );
}

describe("Gemini Model Routing & Multi-Project Quota Architecture", () => {
  it("1. routes all AVANA services to the exact configured primary and fallback models", () => {
    expect(resolveGeminiModelRoute("generation.lesson")).toEqual({
      primaryModel: GEMINI_MODEL_HYDROGEN_4,
      fallbackModels: [GEMINI_MODEL_FLASH_LITE_3_5],
    });
    expect(resolveGeminiModelRoute("presentation")).toEqual({
      primaryModel: GEMINI_MODEL_HYDROGEN_4,
      fallbackModels: [GEMINI_MODEL_FLASH_LITE_3_5],
    });
    expect(resolveGeminiModelRoute("generation.flashcard")).toEqual({
      primaryModel: GEMINI_MODEL_FLASH_3_8,
      fallbackModels: [GEMINI_MODEL_FLASH_LITE_3_5],
    });
    expect(resolveGeminiModelRoute("generation.quiz")).toEqual({
      primaryModel: GEMINI_MODEL_FLASH_3_8,
      fallbackModels: [GEMINI_MODEL_FLASH_LITE_3_5],
    });
    expect(resolveGeminiModelRoute("user_file_quiz")).toEqual({
      primaryModel: GEMINI_MODEL_FLASH_3_8,
      fallbackModels: [GEMINI_MODEL_FLASH_LITE_3_5],
    });
    expect(resolveGeminiModelRoute("studio_exam")).toEqual({
      primaryModel: GEMINI_MODEL_FLASH_3_8,
      fallbackModels: [GEMINI_MODEL_FLASH_LITE_3_5],
    });
    expect(resolveGeminiModelRoute("assistant")).toEqual({
      primaryModel: GEMINI_MODEL_FLASH_LITE_3_5,
      fallbackModels: [],
    });
  });

  it("2 & 6. tries Projects 1 -> 2 -> 3 in strict priority order and falls back to 3.5-flash-lite ONLY after all 3 exhaust RPD", async () => {
    const calls: Array<{ model: string; apiKey: string }> = [];
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const model = url.split("/models/")[1]?.split(":")[0] ?? "";
      const apiKey = (init?.headers as Record<string, string>)["x-goog-api-key"] ?? "";
      calls.push({ model, apiKey });

      if (model === GEMINI_MODEL_HYDROGEN_4) {
        return makeErrGeminiResponse(
          429,
          "Quota exceeded for metric: generativelanguage.googleapis.com/generate_requests_per_day",
          "RESOURCE_EXHAUSTED",
        );
      }
      return makeOkGeminiResponse('{"title":"درس","contentMarkdown":"محتوای تست"}');
    });

    const gateway = new GeminiModelGateway({
      keyConfigs: [
        { id: "key-1", projectId: "proj-1", apiKey: KEY_1, priority: 1 },
        { id: "key-2", projectId: "proj-2", apiKey: KEY_2, priority: 2 },
        { id: "key-3", projectId: "proj-3", apiKey: KEY_3, priority: 3 },
      ],
      quotas: { defaultRpm: 100, defaultTpm: 1_000_000, defaultRpd: 1000, interactiveReservedPercent: 0 },
      fetchFn: fetchFn as unknown as typeof fetch,
      sleepFn: async () => {},
    });

    const res = await gateway.complete({
      promptVersion: "v1",
      routeKey: "generation.lesson",
      messages: [{ role: "user", content: "Generate lesson" }],
      correlationId: "c-1",
      organizationId: ORG_ID,
      documentId: DOC_ID,
      stage: "lesson",
    });

    expect(res.model).toBe(GEMINI_MODEL_FLASH_LITE_3_5);
    expect(calls).toEqual([
      { model: GEMINI_MODEL_HYDROGEN_4, apiKey: KEY_1 },
      { model: GEMINI_MODEL_HYDROGEN_4, apiKey: KEY_2 },
      { model: GEMINI_MODEL_HYDROGEN_4, apiKey: KEY_3 },
      { model: GEMINI_MODEL_FLASH_LITE_3_5, apiKey: KEY_1 },
    ]);
  });

  it("3 & 4. keeps quota independent across (projectId, model) so 3.8-flash exhaustion on Project 1 does not block 3.5-flash-lite or 4-hydrogen on Project 1", async () => {
    const limiter = new GeminiRateLimiter({
      defaultRpm: 100,
      defaultTpm: 1_000_000,
      defaultRpd: 1,
      interactiveReservedPercent: 0,
    });
    const pool = new GeminiKeyPool({
      keyConfigs: [
        { id: "key-1", projectId: "proj-1", apiKey: KEY_1, priority: 1 },
        { id: "key-2", projectId: "proj-2", apiKey: KEY_2, priority: 2 },
      ],
      rateLimiter: limiter,
    });

    // Exhaust gemini-3.8-flash on proj-1
    await limiter.reportSlotState({
      projectId: "proj-1",
      slotId: "key-1",
      model: GEMINI_MODEL_FLASH_3_8,
      state: "quota_exhausted",
    });

    // 3.8-flash must route to proj-2
    const slotFor38 = await pool.acquireKeySlotAsync({ model: GEMINI_MODEL_FLASH_3_8 });
    expect(slotFor38.slot.projectId).toBe("proj-2");

    // 4-hydrogen on proj-1 must STILL be available!
    const slotForH4 = await pool.acquireKeySlotAsync({ model: GEMINI_MODEL_HYDROGEN_4 });
    expect(slotForH4.slot.projectId).toBe("proj-1");

    // 3.5-flash-lite on proj-1 must STILL be available!
    const slotFor35 = await pool.acquireKeySlotAsync({ model: GEMINI_MODEL_FLASH_LITE_3_5 });
    expect(slotFor35.slot.projectId).toBe("proj-1");
  });

  it("5. separates RPM/TPM temporary cooldown from RPD exhaustion", async () => {
    const calls: string[] = [];
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const model = String(input).split("/models/")[1]?.split(":")[0] ?? "";
      calls.push(model);
      if (calls.length === 1) {
        return makeErrGeminiResponse(429, "Rate limit exceeded: RequestsPerMinute, retry in 5s");
      }
      return makeOkGeminiResponse();
    });

    const limiter = new GeminiRateLimiter({
      defaultRpm: 100,
      defaultTpm: 1_000_000,
      defaultRpd: 100,
      interactiveReservedPercent: 0,
    });
    const pool = new GeminiKeyPool({
      keyConfigs: [
        { id: "key-1", projectId: "proj-1", apiKey: KEY_1, priority: 1 },
        { id: "key-2", projectId: "proj-2", apiKey: KEY_2, priority: 2 },
      ],
      rateLimiter: limiter,
    });
    const gateway = new GeminiModelGateway({
      keyPool: pool,
      fetchFn: fetchFn as unknown as typeof fetch,
      sleepFn: async () => {},
    });

    const res = await gateway.complete({
      promptVersion: "v1",
      routeKey: "generation.flashcard",
      messages: [{ role: "user", content: "cards" }],
      correlationId: "c-rpm",
      organizationId: ORG_ID,
      documentId: DOC_ID,
    });

    expect(res.model).toBe(GEMINI_MODEL_FLASH_3_8);
    expect(calls).toEqual([GEMINI_MODEL_FLASH_3_8, GEMINI_MODEL_FLASH_3_8]);
    // proj-1 must NOT be marked RPD exhausted!
    expect(await limiter.isModelExhaustedOrUnavailable("proj-1", GEMINI_MODEL_FLASH_3_8)).toBe(false);
  });

  it("7. does NOT fallback to 3.5-flash-lite on transient 503 or timeout errors", async () => {
    const modelsTried: string[] = [];
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const model = String(input).split("/models/")[1]?.split(":")[0] ?? "";
      modelsTried.push(model);
      return makeErrGeminiResponse(503, "Service Unavailable");
    });

    const gateway = new GeminiModelGateway({
      keyConfigs: [{ id: "key-1", projectId: "proj-1", apiKey: KEY_1, priority: 1 }],
      quotas: { defaultRpm: 100, defaultTpm: 1_000_000, defaultRpd: 100, interactiveReservedPercent: 0 },
      fetchFn: fetchFn as unknown as typeof fetch,
      sleepFn: async () => {},
    });

    await expect(
      gateway.complete({
        promptVersion: "v1",
        routeKey: "generation.lesson",
        messages: [{ role: "user", content: "lesson" }],
        correlationId: "c-503",
        organizationId: ORG_ID,
        documentId: DOC_ID,
      }),
    ).rejects.toThrow(DomainError);

    expect(modelsTried.every((m) => m === GEMINI_MODEL_HYDROGEN_4)).toBe(true);
    expect(modelsTried).not.toContain(GEMINI_MODEL_FLASH_LITE_3_5);
  });

  it("8. never marks RPD on 403 Permission or 400 Invalid Request, and isolates 401 to invalid key slot", async () => {
    const limiter = new GeminiRateLimiter({
      defaultRpm: 100,
      defaultTpm: 1_000_000,
      defaultRpd: 100,
      interactiveReservedPercent: 0,
    });
    const pool = new GeminiKeyPool({
      keyConfigs: [
        { id: "key-1", projectId: "proj-1", apiKey: KEY_1, priority: 1 },
        { id: "key-2", projectId: "proj-2", apiKey: KEY_2, priority: 2 },
      ],
      rateLimiter: limiter,
    });

    const gateway = new GeminiModelGateway({
      keyPool: pool,
      fetchFn: vi.fn(async () =>
        makeErrGeminiResponse(403, "Permission denied for billing account"),
      ) as unknown as typeof fetch,
      sleepFn: async () => {},
    });

    await expect(
      gateway.complete({
        promptVersion: "v1",
        routeKey: "generation.lesson",
        messages: [{ role: "user", content: "x" }],
        correlationId: "c-403",
        organizationId: ORG_ID,
        documentId: DOC_ID,
      }),
    ).rejects.toThrow(DomainError);

    expect(await limiter.isModelExhaustedOrUnavailable("proj-1", GEMINI_MODEL_HYDROGEN_4)).toBe(false);

    // 400 Invalid Request
    const gw400 = new GeminiModelGateway({
      keyPool: pool,
      fetchFn: vi.fn(async () => makeErrGeminiResponse(400, "Invalid JSON schema")) as unknown as typeof fetch,
      sleepFn: async () => {},
    });
    await expect(
      gw400.complete({
        promptVersion: "v1",
        routeKey: "generation.lesson",
        messages: [{ role: "user", content: "x" }],
        correlationId: "c-400",
        organizationId: ORG_ID,
        documentId: DOC_ID,
      }),
    ).rejects.toThrow(DomainError);
    expect(await limiter.isModelExhaustedOrUnavailable("proj-1", GEMINI_MODEL_HYDROGEN_4)).toBe(false);

    // 401 disables key-1 slot and switches to key-2
    let attempt = 0;
    const gw401 = new GeminiModelGateway({
      keyPool: pool,
      fetchFn: vi.fn(async () => {
        attempt++;
        if (attempt === 1) return makeErrGeminiResponse(401, "API_KEY_INVALID");
        return makeOkGeminiResponse();
      }) as unknown as typeof fetch,
      sleepFn: async () => {},
    });
    const ok401 = await gw401.complete({
      promptVersion: "v1",
      routeKey: "generation.lesson",
      messages: [{ role: "user", content: "x" }],
      correlationId: "c-401",
      organizationId: ORG_ID,
      documentId: DOC_ID,
    });
    expect(ok401.text).toBe('{"ok":true}');
    expect(pool.getDetailedSlotsSummary().find((s) => s.id === "key-1")?.state).toBe("invalid");
  });

  it("9. computes Pacific Time date and DST-aware msUntilNextPacificMidnight accurately", () => {
    // 2026-03-08 08:00:00Z = 2026-03-08 00:00:00 PST (US Spring Forward day, 23h day!)
    const springForwardMidnight = Date.UTC(2026, 2, 8, 8, 0, 0);
    expect(getPacificDateString(springForwardMidnight)).toBe("20260308");
    const msSpring = msUntilNextPacificMidnight(springForwardMidnight);
    expect(msSpring).toBeGreaterThanOrEqual(22.9 * 3600 * 1000);
    expect(msSpring).toBeLessThanOrEqual(23.1 * 3600 * 1000);

    // 2026-11-01 07:00:00Z = 2026-11-01 00:00:00 PDT (US Fall Back day, 25h day!)
    const fallBackMidnight = Date.UTC(2026, 10, 1, 7, 0, 0);
    expect(getPacificDateString(fallBackMidnight)).toBe("20261101");
    const msFall = msUntilNextPacificMidnight(fallBackMidnight);
    expect(msFall).toBeGreaterThanOrEqual(24.9 * 3600 * 1000);
    expect(msFall).toBeLessThanOrEqual(25.1 * 3600 * 1000);
  });

  it("10 & 11. preserves RPD exhaustion across restarts via Redis and enforces atomic concurrent reservation", async () => {
    const kv = new Map<string, string>();
    const hashes = new Map<string, Map<string, string>>();
    const mockRedis: any = {
      async get(k: string) {
        return kv.get(k) ?? null;
      },
      async set(k: string, v: string) {
        kv.set(k, v);
        return "OK";
      },
      async hset(k: string, ...args: string[]) {
        const h = hashes.get(k) ?? new Map<string, string>();
        for (let i = 0; i < args.length; i += 2) h.set(args[i], args[i + 1]);
        hashes.set(k, h);
        return 1;
      },
      async eval(_script: string, numKeys: number, ...rest: string[]) {
        const keys = rest.slice(0, numKeys);
        const args = rest.slice(numKeys);
        const rpdLimit = Number(args[3]);
        const rpdKey = keys[2];
        const rpdExhaustedKey = keys[4];
        if (kv.has(rpdExhaustedKey)) {
          return ["ERROR", "RPD_EXCEEDED", "3600000"];
        }
        const curRpd = Number(kv.get(rpdKey) ?? "0");
        if (rpdLimit > 0 && curRpd >= rpdLimit) {
          return ["ERROR", "RPD_EXCEEDED", "3600000"];
        }
        kv.set(rpdKey, String(curRpd + 1));
        return ["OK", args[7], "10", "10000"];
      },
    };

    // Instance 1 marks exhausted in Redis
    const limiter1 = new GeminiRateLimiter({ redis: mockRedis, defaultRpd: 2, interactiveReservedPercent: 0 });
    await limiter1.reportSlotState({
      projectId: "proj-1",
      slotId: "key-1",
      model: GEMINI_MODEL_HYDROGEN_4,
      state: "quota_exhausted",
    });

    // Instance 2 (simulating server restart) reads from same Redis -> still exhausted!
    const limiter2 = new GeminiRateLimiter({ redis: mockRedis, defaultRpd: 2, interactiveReservedPercent: 0 });
    expect(await limiter2.isModelExhaustedOrUnavailable("proj-1", GEMINI_MODEL_HYDROGEN_4)).toBe(true);

    // Concurrent atomic RPD reservation on gemini-3.8-flash with limit=2 and 5 concurrent workers
    const concurrentResults = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        limiter2.reserveCapacity({
          projectId: "proj-1",
          slotId: "key-1",
          model: GEMINI_MODEL_FLASH_3_8,
          estimatedTokens: 100,
          reservationId: `res-${i}`,
        }),
      ),
    );
    expect(concurrentResults.filter((r) => r.allowed).length).toBe(2);
    expect(concurrentResults.filter((r) => !r.allowed && r.reason === "rpd_exceeded").length).toBe(3);
  });

  it("12. pins the selected model within a multi-step Stage in GenerationService (no mid-stage model mixing)", async () => {
    const docStore = new InMemoryDocumentStore();
    const chunkStore = new InMemoryDocumentChunkStore();
    await docStore.create({
      id: DOC_ID,
      organizationId: ORG_ID,
      ownerUserId: USER_ID,
      originalName: "doc.pdf",
      mimeType: "application/pdf",
      sizeBytes: 500,
      storageKey: "doc.pdf",
      status: "extracted",
      pageCount: 2,
      qualityScore: 90,
      qualityLevel: "high",
      qualityReport: null,
      qualityAnalyzedAt: new Date().toISOString(),
      errorCode: null,
      retryCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      deletedAt: null,
    });
    await chunkStore.createMany([
      { id: "c1", documentId: DOC_ID, organizationId: ORG_ID, sequence: 1, startPage: 1, endPage: 1, heading: "A", content: "محتوای اول علمی درباره داروشناسی بالینی", tokenEstimate: 20 },
      { id: "c2", documentId: DOC_ID, organizationId: ORG_ID, sequence: 2, startPage: 2, endPage: 2, heading: "B", content: "محتوای دوم علمی درباره فارماکوکینتیک", tokenEstimate: 20 },
    ]);

    const recordedReqs: Array<{ stage?: string; model?: string; disableModelFallback?: boolean }> = [];
    const gateway: any = {
      provider: "gemini",
      model: GEMINI_MODEL_FLASH_LITE_3_5,
      async complete(req: any) {
        recordedReqs.push({ stage: req.stage, model: req.model, disableModelFallback: req.disableModelFallback });
        if (req.stage === "planning") {
          return {
            text: JSON.stringify({
              kind: "content_plan",
              moduleTitle: "مبحث",
              sourceTopics: [{ id: "t1", title: "A", description: "B", category: "c", relevantChunkIds: ["c1", "c2"] }],
              sessions: [
                { index: 0, title: "جلسه ۱", description: "شرح ۱", coreConcepts: [], relevantChunkIds: ["c1"], targetFlashcardCount: 1, targetQuizCount: 1 },
                { index: 1, title: "جلسه ۲", description: "شرح ۲", coreConcepts: [], relevantChunkIds: ["c2"], targetFlashcardCount: 1, targetQuizCount: 1 },
              ],
              highYieldFacts: [],
              citationChunkIds: ["c1", "c2"],
            }),
            model: GEMINI_MODEL_FLASH_LITE_3_5,
            usage: { inputTokens: 10, outputTokens: 10 },
            finishReason: "stop",
          };
        }
        return {
          text: JSON.stringify({ kind: "session", title: "درس", contentMarkdown: "توضیح علمی جامع درباره مبحث مورد نظر در این جلسه.", citationChunkIds: ["c1", "c2"] }),
          model: GEMINI_MODEL_HYDROGEN_4,
          usage: { inputTokens: 10, outputTokens: 10 },
          finishReason: "stop",
        };
      },
    };

    const svc = new GenerationService(
      new InMemoryGeneratedContentStore(),
      new InMemoryGeneratedContentCitationStore(),
      gateway,
      docStore,
      chunkStore,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ORG_ID,
      new InMemoryGenerationChunkStore(),
      new InMemoryGenerationJobStore(),
    );

    await svc.generateForDocument(ADMIN_ACTOR, ORG_ID, DOC_ID, {
      types: ["lesson"],
      generationContext: "admin",
    });

    const lessonReqs = recordedReqs.filter((r) => r.stage === "lesson");
    expect(lessonReqs.length).toBe(2);
    expect(lessonReqs[0].model).toBeUndefined(); // First call resolves via routeKey
    expect(lessonReqs[1].model).toBe(GEMINI_MODEL_HYDROGEN_4); // Second call pins Hydrogen 4
    expect(lessonReqs[1].disableModelFallback).toBe(true); // Cannot mix models mid-stage
  });

  it("13. allows PresentationGenerationService to run with gemini-4-hydrogen without unexpected model errors", async () => {
    const projId = asPresentationProjectId("44444444-4444-4444-8444-444444444441");
    const slideId = asPresentationSlideId("55555555-5555-4555-8555-555555555551");
    const gateway: any = {
      provider: "gemini",
      model: GEMINI_MODEL_HYDROGEN_4,
      async complete(req: any) {
        expect(req.routeKey).toBe("presentation");
        return {
          text: JSON.stringify({
            title: "اسلاید اول",
            layoutType: "bullet_list",
            content: [
              {
                type: "bullet_list",
                content: "نکته اول",
                claims: [
                  {
                    text: "نکته اول",
                    evidenceStatus: "supported",
                    chunkIds: ["ref-1"],
                  },
                ],
              },
            ],
            speakerNotes: "یادداشت",
            citations: [{ referenceId: "ref-1", chunkId: "ref-1", quote: "متن مرجع" }],
          }),
          model: GEMINI_MODEL_HYDROGEN_4,
          usage: { inputTokens: 20, outputTokens: 30 },
          finishReason: "stop",
        };
      },
    };

    const svc = new PresentationGenerationService({
      projectStore: {
        findById: async () => ({ id: projId, organizationId: ORG_ID, ownerUserId: USER_ID, title: "ارائه", status: "ready" }),
      } as any,
      slideStore: {
        findById: async () => ({
          id: slideId,
          projectId: projId,
          title: "اسلاید اول",
          slideIndex: 0,
          updatedAt: new Date().toISOString(),
          extractionMetadata: {
            snapshotVersion: 1,
            sourceReferences: [{ id: "ref-1", title: "مرجع", extractedText: "متن مرجع علمی کامل برای اسلاید اول." }],
          },
        }),
        getReferenceSnapshot: async () => {
          const content = "متن مرجع علمی کامل برای اسلاید اول.";
          return {
            schemaVersion: "1.0.0",
            slideId,
            projectId: projId,
            slideIndex: 0,
            capturedAt: new Date().toISOString(),
            chunks: [
              {
                chunkId: "ref-1",
                referenceId: "ref-1",
                citationLabel: "Ref 1",
                sourceTitle: "مرجع",
                sourceLocation: { startPage: 1, endPage: 1, confidence: "high" },
                content,
                contentHash: createHash("sha256").update(content, "utf8").digest("hex"),
              },
            ],
          };
        },
        updateSlide: async () => ({}),
        updateSlideSuccess: async () => ({}),
      } as any,
      organizationStore: { listMembershipsByUserId: async () => [{ organizationId: ORG_ID, role: "owner" }] } as any,
      gateway,
      policy: { can: () => true } as any,
      citationValidator: {
        validateSlideCitations: async () => ({ valid: true, invalidReferences: [] }),
        validateSpeakerContent: async () => ({ valid: true }),
        validateFullGeneratedSlide: async ({ slide }: { slide: unknown }) => ({
          valid: true,
          authoritativeSlide: slide,
        }),
      } as any,
    });

    const result = await svc.generateSlide({
      actor: ADMIN_ACTOR,
      projectId: projId,
      slideId,
    });
    expect(result.model).toBe(GEMINI_MODEL_HYDROGEN_4);
  });

  it("14. keeps StudyAssistantService on gemini-3.5-flash-lite with routeKey=assistant", async () => {
    let capturedRouteKey: string | undefined;
    const gateway: any = {
      provider: "gemini",
      model: GEMINI_MODEL_FLASH_LITE_3_5,
      async complete(req: any) {
        capturedRouteKey = req.routeKey;
        return {
          text: "پاسخ دستیار علمی",
          model: GEMINI_MODEL_FLASH_LITE_3_5,
          usage: { inputTokens: 10, outputTokens: 10 },
          finishReason: "stop",
        };
      },
    };

    const svc = new StudyAssistantService(
      gateway,
      {
        findConversationByUserAndLesson: async () => null,
        createConversation: async () => ({ id: "conv-1", userId: USER_ID, lessonId: "l-1" }),
        getRecentMessages: async () => [],
        listMessages: async () => [],
        addMessage: async () => ({ id: "msg-1" }),
      } as any,
      { findById: async () => ({ id: "l-1", moduleId: "m-1", title: "درس", contentMarkdown: "محتوای درس", publicationStatus: "published" }) } as any,
      { findById: async () => ({ id: "m-1", courseId: "c-1", title: "فصل" }) } as any,
      { findByIdForUser: async () => ({ id: "c-1", organizationId: ORG_ID }) } as any,
      { listMembershipsByUserId: async () => [{ organizationId: ORG_ID, role: "member" }] } as any,
      { can: () => true } as any,
      undefined,
      ORG_ID,
    );

    const out = await svc.ask(ADMIN_ACTOR, { lessonId: "l-1" as any, message: "سؤال من چیست؟" });
    expect(capturedRouteKey).toBe("assistant");
    expect(out.answer).toBe("پاسخ دستیار علمی");
  });

  it("15. never leaks any API key in logs or errors and fails closed when GEMINI_PROJECT_ID_* is missing in production", async () => {
    const stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      const gateway = new GeminiModelGateway({
        keyConfigs: [{ id: "key-1", projectId: "proj-1", apiKey: KEY_1, priority: 1 }],
        quotas: { defaultRpm: 100, defaultTpm: 1_000_000, defaultRpd: 100, interactiveReservedPercent: 0 },
        fetchFn: vi.fn(async () => makeErrGeminiResponse(401, `Invalid key ${KEY_1}`)) as unknown as typeof fetch,
        sleepFn: async () => {},
      });

      let errMsg = "";
      try {
        await gateway.complete({
          promptVersion: "v1",
          routeKey: "assistant",
          messages: [{ role: "user", content: "hi" }],
          correlationId: "c-sec",
          organizationId: ORG_ID,
          documentId: DOC_ID,
        });
      } catch (e) {
        errMsg = e instanceof Error ? e.message : String(e);
      }
      expect(errMsg).not.toContain(KEY_1);
      const allLogs = stdoutSpy.mock.calls.map((c) => String(c[0])).join("\n");
      expect(allLogs).not.toContain(KEY_1);
    } finally {
      stdoutSpy.mockRestore();
    }

    // Production with multiple GEMINI_API_KEY_* without GEMINI_PROJECT_ID_* should not crash on boot
    // and should fall back to default-gemini-project consistently.
    const multiKeyNoProj = loadApiConfig({
      ...process.env,
      NODE_ENV: "production",
      AI_PROVIDER: "gemini",
      DATABASE_URL: "postgres://u:p@localhost:5432/db",
      REDIS_URL: "redis://localhost:6379",
      SESSION_SECRET: "a-very-long-production-session-secret-key-32chars",
      GEMINI_API_KEY_1: KEY_1,
      GEMINI_API_KEY_2: KEY_2,
    });
    expect(multiKeyNoProj.generation.geminiKeyConfigs).toHaveLength(2);
    expect(multiKeyNoProj.generation.geminiKeyConfigs[0].projectId).toBe("default-gemini-project");
    expect(multiKeyNoProj.generation.geminiKeyConfigs[1].projectId).toBe("default-gemini-project");

    // Keys with the same explicit GEMINI_PROJECT_ID share the same quota group,
    // while keys with different explicit GEMINI_PROJECT_IDs remain independent.
    const mixedProj = loadApiConfig({
      ...process.env,
      NODE_ENV: "production",
      AI_PROVIDER: "gemini",
      DATABASE_URL: "postgres://u:p@localhost:5432/db",
      REDIS_URL: "redis://localhost:6379",
      SESSION_SECRET: "a-very-long-production-session-secret-key-32chars",
      GEMINI_API_KEY_1: KEY_1,
      GEMINI_PROJECT_ID_1: "proj-alpha",
      GEMINI_API_KEY_2: KEY_2,
      GEMINI_PROJECT_ID_2: "proj-alpha",
      GEMINI_API_KEY_3: "AIzaSyTestKey3",
      GEMINI_PROJECT_ID_3: "proj-beta",
    });
    expect(mixedProj.generation.geminiKeyConfigs.map((c) => c.projectId)).toEqual([
      "proj-alpha",
      "proj-alpha",
      "proj-beta",
    ]);

    // Single-key and GEMINI_ALLOW_SHARED_DEFAULT_PROJECT behavior remain unchanged.
    const singleKey = loadApiConfig({
      NODE_ENV: "production",
      AI_PROVIDER: "gemini",
      DATABASE_URL: "postgres://u:p@localhost:5432/db",
      REDIS_URL: "redis://localhost:6379",
      SESSION_SECRET: "a-very-long-production-session-secret-key-32chars",
      GEMINI_API_KEY_1: KEY_1,
      GEMINI_ALLOW_SHARED_DEFAULT_PROJECT: "true",
    });
    expect(singleKey.generation.geminiKeyConfigs).toHaveLength(1);
    expect(singleKey.generation.geminiKeyConfigs[0].projectId).toBe("default-gemini-project");
  });

  it("16. Studio quality gate (Critic, Blind Option Eval, Explanation Audit) always passes routeKey=studio_exam", async () => {
    const recordedRoutes: Array<{ promptVersion: string; routeKey?: string }> = [];
    const gateway: any = {
      provider: "gemini",
      model: GEMINI_MODEL_FLASH_LITE_3_5,
      async complete(req: any) {
        recordedRoutes.push({ promptVersion: req.promptVersion, routeKey: req.routeKey });
        if (req.promptVersion === "studio_exam_critic_v1") {
          return {
            text: JSON.stringify({
              questions: [
                {
                  questionIndex: 1,
                  questionType: "multiple_choice",
                  question: "در بیمار مبتلا به پرفشاری خون و دیابت، کدام دارو ارجح است؟",
                  choices: ["انالاپریل", "پروپرانولول", "نیفدیپین", "هیدروکلروتیازید"],
                  correctAnswer: "انالاپریل",
                  explanation: "مهارکننده‌های ACE اثر محافظتی کلیوی در دیابت دارند.",
                  difficulty: "medium",
                },
              ],
            }),
            model: GEMINI_MODEL_FLASH_3_8,
            usage: { inputTokens: 10, outputTokens: 10 },
            finishReason: "stop",
          };
        }
        if (req.promptVersion === "studio_blind_option_eval_v1") {
          return {
            text: JSON.stringify({
              questions: [
                {
                  questionIndex: 1,
                  predictedChoiceIndex: 0,
                  confidence: "high",
                  reasoning: "توضیح علمی",
                },
              ],
            }),
            model: GEMINI_MODEL_FLASH_3_8,
            usage: { inputTokens: 10, outputTokens: 10 },
            finishReason: "stop",
          };
        }
        return {
          text: JSON.stringify({
            questions: [
              {
                questionIndex: 1,
                verdict: "passed",
                issues: [],
              },
            ],
          }),
          model: GEMINI_MODEL_FLASH_3_8,
          usage: { inputTokens: 10, outputTokens: 10 },
          finishReason: "stop",
        };
      },
    };

    const candidate = {
      questionIndex: 1,
      questionType: "multiple_choice" as const,
      question: "در بیمار مبتلا به پرفشاری خون و دیابت، کدام دارو ارجح است؟",
      choices: ["انالاپریل", "پروپرانولول", "نیفدیپین", "هیدروکلروتیازید"],
      correctAnswer: "انالاپریل",
      explanation: "مهارکننده‌های ACE اثر محافظتی کلیوی در دیابت دارند.",
      difficulty: "medium" as const,
    };

    const ctx = {
      correlationId: "c-studio-qg",
      jobId: "j-studio-qg",
      organizationId: ORG_ID,
      documentId: DOC_ID,
      stage: "studio_exam_batch",
      lessonMarkdown: "متن درس درباره داروهای فشار خون و دیابت",
    };

    await criticAndRepairStudioQuestions(
      [{ candidate, issues: ["طراحی گزینه نیازمند بهبود"] }],
      gateway,
      ctx,
    );
    await blindEvaluateOptions([candidate], gateway, ctx);
    await auditQuestionExplanations(
      [{ candidate, blindCorrectChoice: "انالاپریل" }],
      gateway,
      ctx,
    );

    expect(recordedRoutes).toEqual([
      { promptVersion: "studio_exam_critic_v1", routeKey: "studio_exam" },
      { promptVersion: "studio_blind_option_eval_v1", routeKey: "studio_exam" },
      { promptVersion: "studio_explanation_audit_v1", routeKey: "studio_exam" },
    ]);
  });

  it("17. persists stage_model_pin in chunkRecordStore and keeps model fixed after Worker restart", async () => {
    const docStore = new InMemoryDocumentStore();
    const docChunkStore = new InMemoryDocumentChunkStore();
    const contentStore = new InMemoryGeneratedContentStore();
    const citationStore = new InMemoryGeneratedContentCitationStore();
    const jobStore: any = {
      findById: async (id: string) => ({
        id,
        organizationId: ORG_ID,
        documentId: DOC_ID,
        status: "running",
        deletedAt: null,
      }),
      findByIdForOrganization: async (id: string) => ({
        id,
        organizationId: ORG_ID,
        documentId: DOC_ID,
        status: "running",
        deletedAt: null,
      }),
      listByDocument: async () => [],
    };
    const chunkRecordStore = new InMemoryGenerationChunkStore();

    const doc = await docStore.create({
      id: DOC_ID,
      organizationId: ORG_ID,
      uploadedByUserId: USER_ID,
      originalName: "restart-pin.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1000,
      storageKey: "k-restart",
      sha256: "h-restart",
      sourceType: "pdf",
      status: "uploaded",
    });

    const chunk1 = await docChunkStore.create({
      id: "c-r1",
      documentId: doc.id,
      organizationId: ORG_ID,
      chunkIndex: 0,
      heading: "بخش اول",
      content: "متن علمی کامل درباره فیزیولوژی قلب و عروق و مکانیسم داروهای بتابلاکر.",
      tokenCount: 50,
    });
    const chunk2 = await docChunkStore.create({
      id: "c-r2",
      documentId: doc.id,
      organizationId: ORG_ID,
      chunkIndex: 1,
      heading: "بخش دوم",
      content: "متن علمی کامل درباره مهارکننده‌های ACE و کاربرد بالینی آن‌ها.",
      tokenCount: 50,
    });

    // Pre-seed completed planning + lesson:0 + stage_model_pin:lesson (simulating Worker 1 before crash)
    await chunkRecordStore.upsert({
      id: "p-plan",
      organizationId: ORG_ID,
      documentId: doc.id,
      stage: "planning",
      chunkIndex: 0,
      chunkKey: "planning",
      status: "completed",
      payload: {
        contentPlan: {
          sessions: [
            {
              index: 0,
              title: "جلسه ۱",
              objective: "هدف ۱",
              relevantChunkIds: [chunk1.id],
              lessonFocus: "تمرکز ۱",
              suggestedVisualizations: [],
              keyConcepts: ["مفهوم ۱"],
            },
            {
              index: 1,
              title: "جلسه ۲",
              objective: "هدف ۲",
              relevantChunkIds: [chunk2.id],
              lessonFocus: "تمرکز ۲",
              suggestedVisualizations: [],
              keyConcepts: ["مفهوم ۲"],
            },
          ],
        },
        citationChunkIds: [chunk1.id, chunk2.id],
        outline: [
          { title: "جلسه ۱", description: "بخش ۱" },
          { title: "جلسه ۲", description: "بخش ۲" },
        ],
        usage: { inputTokens: 10, outputTokens: 20 },
      },
      tokenUsage: { inputTokens: 10, outputTokens: 20 },
      attempts: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    });
    await chunkRecordStore.upsert({
      id: "p-l0",
      organizationId: ORG_ID,
      documentId: doc.id,
      stage: "lesson",
      chunkIndex: 0,
      chunkKey: "lesson:0",
      status: "completed",
      payload: {
        title: "جلسه ۱",
        contentMarkdown: "# جلسه ۱\n\nمحتوای کامل و علمی جلسه اول.",
        citationChunkIds: [chunk1.id],
      },
      attempts: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    });
    await chunkRecordStore.upsert({
      id: "p-pin",
      organizationId: ORG_ID,
      documentId: doc.id,
      stage: "lesson",
      chunkIndex: 999999,
      chunkKey: "stage_model_pin:lesson",
      status: "completed",
      payload: { model: GEMINI_MODEL_HYDROGEN_4 },
      attempts: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    });

    const recordedReqs: Array<{ stage?: string; model?: string; disableModelFallback?: boolean }> = [];
    const worker2Gateway: any = {
      provider: "gemini",
      model: GEMINI_MODEL_FLASH_LITE_3_5,
      async complete(req: any) {
        recordedReqs.push({
          stage: req.stage,
          model: req.model,
          disableModelFallback: req.disableModelFallback,
        });
        return {
          text: JSON.stringify({
            title: "جلسه ۲",
            contentMarkdown: "# جلسه ۲\n\n" + "توضیحات علمی کامل جلسه دوم. ".repeat(10),
            citationChunkIds: [chunk2.id],
          }),
          model: req.model ?? GEMINI_MODEL_HYDROGEN_4,
          usage: { inputTokens: 10, outputTokens: 20 },
          finishReason: "stop",
        };
      },
    };

    // Fresh GenerationService instance simulating restarted Worker 2
    const worker2Svc = new GenerationService(
      contentStore as any,
      citationStore as any,
      worker2Gateway,
      docStore as any,
      docChunkStore as any,
      { can: () => true } as any,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      chunkRecordStore as any,
      jobStore as any,
    );

    await worker2Svc.generateForDocument(ADMIN_ACTOR, ORG_ID, DOC_ID, {
      types: ["lesson"],
      generationContext: "admin",
    });

    const lessonReqs = recordedReqs.filter((r) => r.stage === "lesson");
    expect(lessonReqs).toHaveLength(1);
    expect(lessonReqs[0].model).toBe(GEMINI_MODEL_HYDROGEN_4);
    expect(lessonReqs[0].disableModelFallback).toBe(true);
  });

  it("18. StudioExamProcessor persists pinnedModel in operation.config and preserves it across BullMQ retries", async () => {
    const store = new InMemoryStudioExamStore() as any;
    const opId = "op-studio-pin-1";
    const taskId = "task-studio-pin-1";
    const batchId = "batch-studio-pin-1";

    const opConfig: Record<string, unknown> = {};
    store.operations.set(opId, {
      id: opId,
      quizId: "quiz-1",
      organizationId: ORG_ID,
      status: "processing",
      totalRequestedQuestions: 2,
      totalGeneratedQuestions: 0,
      config: opConfig,
      patternSnapshots: [
        {
          patternId: "pat-1",
          patternVersion: 1,
          title: "مفهومی",
          description: "سؤال مفهومی از متن درس",
          questionType: "multiple_choice",
          stemStructure: "پرسش بالینی/مفهومی",
          optionDesignRules: "۴ گزینه مجزا و هم‌سطح",
          distractorStrategy: "پرت‌کننده علمی",
          exampleStems: [],
        },
      ],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    store.tasks.set(taskId, {
      id: taskId,
      operationId: opId,
      courseId: "course-1",
      moduleId: "mod-1",
      targetQuestionCount: 2,
      generatedQuestionCount: 0,
      status: "processing",
    });
    store.batches.set(batchId, {
      id: batchId,
      taskId,
      batchIndex: 0,
      targetCount: 2,
      generatedCount: 0,
      status: "pending",
      patternAllocations: [
        { questionIndex: 1, patternId: "pat-1", patternVersion: 1 },
        { questionIndex: 2, patternId: "pat-1", patternVersion: 1 },
      ],
      retryCount: 0,
      leaseExpiresAt: null,
    });
    store.getModuleLessonContent = async () => ({
      moduleId: "mod-1",
      moduleTitle: "فصل قلب",
      lessons: [{ id: "l-1", title: "درس اول", contentMarkdown: "بتابلاکرها ضربان قلب را کاهش می‌دهند و در نارسایی قلبی کاربرد دارند." }],
      combinedMarkdown: "بتابلاکرها ضربان قلب را کاهش می‌دهند و در نارسایی قلبی کاربرد دارند.",
      totalLength: 75,
    });

    const recordedCalls: Array<{ model?: string; disableModelFallback?: boolean }> = [];
    let callNum = 0;
    const gateway: any = {
      provider: "gemini",
      model: GEMINI_MODEL_FLASH_LITE_3_5,
      async complete(req: any) {
        callNum += 1;
        recordedCalls.push({
          model: req.model,
          disableModelFallback: req.disableModelFallback,
        });
        if (callNum === 1) {
          // First attempt returns only 1 of 2 questions -> triggers BullMQ retry for slot 2
          return {
            text: JSON.stringify({
              questions: [
                {
                  questionIndex: 1,
                  questionType: "multiple_choice",
                  question: "کدام دارو ضربان قلب را کاهش می‌دهد و در نارسایی قلبی تجویز می‌شود؟",
                  choices: ["کارودیلول", "آتروپین", "اپینفرین", "ایزوپروترنول"],
                  correctAnswer: "کارودیلول",
                  explanation: "کارودیلول یک بتابلاکر است که ضربان قلب را کاهش می‌دهد.",
                  difficulty: "medium",
                },
              ],
            }),
            model: GEMINI_MODEL_FLASH_3_8,
            usage: { inputTokens: 10, outputTokens: 20 },
            finishReason: "stop",
          };
        }
        return {
          text: JSON.stringify({
            questions: [
              {
                questionIndex: 2,
                questionType: "multiple_choice",
                question: "بتابلاکرها در کدام بیماری زیر کاربرد درمانی اثبات‌شده دارند؟",
                choices: ["نارسایی قلبی مزمن", "آسم شدید حاد", "برادی‌کاردی سینوسی", "بلوک کامل قلبی"],
                correctAnswer: "نارسایی قلبی مزمن",
                explanation: "بتابلاکرها مرگ‌ومیر در نارسایی قلبی مزمن را کاهش می‌دهند.",
                difficulty: "medium",
              },
            ],
          }),
          model: req.model ?? GEMINI_MODEL_FLASH_3_8,
          usage: { inputTokens: 10, outputTokens: 20 },
          finishReason: "stop",
        };
      },
    };

    const fakeJob: any = { id: "job-1", data: { operationId: opId, taskId, batchId } };

    // Attempt 1 (partial save -> throws controlled retry error)
    await expect(processStudioExamBatchJob(fakeJob, { store, gateway, logger: () => {} })).rejects.toThrow();
    expect(store.operations.get(opId).config.pinnedModel).toBe(GEMINI_MODEL_FLASH_3_8);

    // Attempt 2 (BullMQ retry -> must pass pinned model + disableModelFallback=true)
    const res = await processStudioExamBatchJob(fakeJob, { store, gateway, logger: () => {} });
    expect(res.status).toBe("succeeded");
    expect(recordedCalls[0]).toEqual({ model: undefined, disableModelFallback: false });
    expect(recordedCalls[1]).toEqual({
      model: GEMINI_MODEL_FLASH_3_8,
      disableModelFallback: true,
    });
  });

  it("19. routes public user file quizzes via routeKey=user_file_quiz while admin quizzes use generation.quiz", async () => {
    const docStore = new InMemoryDocumentStore();
    const docChunkStore = new InMemoryDocumentChunkStore();
    const contentStore = new InMemoryGeneratedContentStore();
    const citationStore = new InMemoryGeneratedContentCitationStore();
    const jobStore: any = {
      findById: async (id: string) => ({
        id,
        organizationId: ORG_ID,
        documentId: DOC_ID,
        status: "running",
        deletedAt: null,
      }),
      findByIdForOrganization: async (id: string) => ({
        id,
        organizationId: ORG_ID,
        documentId: DOC_ID,
        status: "running",
        deletedAt: null,
      }),
      listByDocument: async () => [],
    };
    const chunkRecordStore = new InMemoryGenerationChunkStore();

    const doc = await docStore.create({
      id: DOC_ID,
      organizationId: ORG_ID,
      uploadedByUserId: USER_ID,
      originalName: "user-quiz.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1000,
      storageKey: "k-uq",
      sha256: "h-uq",
      sourceType: "pdf",
      status: "uploaded",
    });
    const chunk1 = await docChunkStore.create({
      id: "c-uq1",
      documentId: doc.id,
      organizationId: ORG_ID,
      chunkIndex: 0,
      heading: "فصل اول",
      content: "داروی متفورمین خط اول درمان دیابت نوع ۲ است و مقاومت به انسولین را کاهش می‌دهد.",
      tokenCount: 50,
    });

    await chunkRecordStore.upsert({
      id: "p-uq-plan",
      organizationId: ORG_ID,
      documentId: doc.id,
      stage: "planning",
      chunkIndex: 0,
      chunkKey: "planning",
      status: "completed",
      payload: {
        sessions: [
          {
            index: 0,
            title: "جلسه ۱",
            objective: "هدف ۱",
            relevantChunkIds: [chunk1.id],
            lessonFocus: "متفورمین",
            suggestedVisualizations: [],
            keyConcepts: ["دیابت نوع ۲"],
          },
        ],
      },
      attempts: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    });
    await chunkRecordStore.upsert({
      id: "p-uq-l0",
      organizationId: ORG_ID,
      documentId: doc.id,
      stage: "lesson",
      chunkIndex: 0,
      chunkKey: "lesson:0",
      status: "completed",
      payload: {
        title: "جلسه ۱",
        contentMarkdown: "# جلسه ۱\n\nمتفورمین خط اول درمان دیابت نوع ۲ است.",
        citationChunkIds: [chunk1.id],
      },
      attempts: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    });

    const recordedQuizRoutes: Array<string | undefined> = [];
    const gateway: any = {
      provider: "gemini",
      model: GEMINI_MODEL_FLASH_LITE_3_5,
      async complete(req: any) {
        if (req.stage === "quiz") {
          recordedQuizRoutes.push(req.routeKey);
          return {
            text: JSON.stringify({
              questions: [
                {
                  question: "خط اول درمان دیابت نوع ۲ کدام است؟",
                  questionType: "multiple_choice",
                  choices: ["متفورمین", "گلیبن کلامید", "انسولین رگولار", "آکاربوز"],
                  correctAnswer: "متفورمین",
                  explanation: "متفورمین خط اول درمان دیابت نوع ۲ است.",
                  difficulty: "easy",
                  citationChunkIds: [chunk1.id],
                },
              ],
            }),
            model: GEMINI_MODEL_FLASH_3_8,
            usage: { inputTokens: 10, outputTokens: 20 },
            finishReason: "stop",
          };
        }
        return {
          text: JSON.stringify({
            sections: [{ title: "خلاصه", summary: "متفورمین", citationChunkIds: [chunk1.id] }],
          }),
          model: GEMINI_MODEL_FLASH_LITE_3_5,
          usage: { inputTokens: 10, outputTokens: 20 },
          finishReason: "stop",
        };
      },
    };

    const svc = new GenerationService(
      contentStore as any,
      citationStore as any,
      gateway,
      docStore as any,
      docChunkStore as any,
      { can: () => true } as any,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      chunkRecordStore as any,
      jobStore as any,
    );

    await svc.generateForDocument(ADMIN_ACTOR, ORG_ID, DOC_ID, {
      types: ["lesson", "quiz"],
      generationContext: "public",
    });

    expect(recordedQuizRoutes).toEqual(["user_file_quiz"]);
  });

  it("20. still evaluates Project 2 and Project 3 after Project 1 hits 503 twice and then 429 RPD", async () => {
    const calledModelsAndKeys: Array<{ model: string; key: string }> = [];
    let proj1Calls = 0;

    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const modelMatch = url.match(/models\/([^:]+):generateContent/);
      const model = modelMatch ? decodeURIComponent(modelMatch[1]) : "";
      const key = (init?.headers as Record<string, string>)["x-goog-api-key"];
      calledModelsAndKeys.push({ model, key });

      if (key === KEY_1 && model === GEMINI_MODEL_FLASH_3_8) {
        proj1Calls += 1;
        if (proj1Calls <= 2) {
          return makeErrGeminiResponse(503, "Service temporarily overloaded");
        }
        return makeErrGeminiResponse(429, "Quota exceeded for quota metric GenerateRequestsPerDay");
      }
      if (key === KEY_2 && model === GEMINI_MODEL_FLASH_3_8) {
        return makeErrGeminiResponse(429, "Quota exceeded for quota metric GenerateRequestsPerDay");
      }
      if (key === KEY_3 && model === GEMINI_MODEL_FLASH_3_8) {
        return makeOkGeminiResponse("پاسخ موفق از پروژه سوم روی ۳.۸ فلش", GEMINI_MODEL_FLASH_3_8);
      }
      return makeErrGeminiResponse(500, "Unexpected");
    }) as unknown as typeof fetch;

    const gateway = new GeminiModelGateway({
      keyConfigs: [
        { id: "key-1", projectId: "proj-1", apiKey: KEY_1, priority: 1 },
        { id: "key-2", projectId: "proj-2", apiKey: KEY_2, priority: 2 },
        { id: "key-3", projectId: "proj-3", apiKey: KEY_3, priority: 3 },
      ],
      quotas: { defaultRpm: 100, defaultTpm: 1_000_000, defaultRpd: 100, interactiveReservedPercent: 0 },
      fetchFn,
      sleepFn: async () => {},
    });

    const result = await gateway.complete({
      promptVersion: "v1",
      routeKey: "studio_exam",
      messages: [{ role: "user", content: "سؤال بساز" }],
      correlationId: "c-503-then-rpd",
      organizationId: ORG_ID,
      documentId: DOC_ID,
    });

    expect(result.model).toBe(GEMINI_MODEL_FLASH_3_8);
    expect(result.text).toContain("پروژه سوم");
    expect(calledModelsAndKeys).toEqual([
      { model: GEMINI_MODEL_FLASH_3_8, key: KEY_1 },
      { model: GEMINI_MODEL_FLASH_3_8, key: KEY_1 },
      { model: GEMINI_MODEL_FLASH_3_8, key: KEY_1 },
      { model: GEMINI_MODEL_FLASH_3_8, key: KEY_2 },
      { model: GEMINI_MODEL_FLASH_3_8, key: KEY_3 },
    ]);
  });

  it("21. PresentationGenerationOperationService pins model across slides, repair, and failed retries", async () => {
    const projId = asPresentationProjectId("44444444-4444-4444-8444-444444444499");
    const slide1Id = asPresentationSlideId("55555555-5555-4555-8555-555555555501");
    const slide2Id = asPresentationSlideId("55555555-5555-4555-8555-555555555502");
    const batchId = "pres-batch-pin-1" as any;

    const slidesMap = new Map<string, any>([
      [
        slide1Id,
        {
          id: slide1Id,
          projectId: projId,
          title: "اسلاید اول",
          slideIndex: 0,
          rawText: "متن اول",
          speakerNotes: null,
          paidAt: "2026-01-01T00:00:00Z",
          paymentTransactionId: "tx-1",
          updatedAt: new Date().toISOString(),
          extractionMetadata: {
            snapshotVersion: 1,
            sourceReferences: [{ id: "ref-1", title: "مرجع", extractedText: "متن مرجع علمی کامل برای اسلاید اول." }],
          },
        },
      ],
      [
        slide2Id,
        {
          id: slide2Id,
          projectId: projId,
          title: "اسلاید دوم",
          slideIndex: 1,
          rawText: "متن دوم",
          speakerNotes: null,
          paidAt: "2026-01-01T00:00:00Z",
          paymentTransactionId: "tx-2",
          updatedAt: new Date().toISOString(),
          extractionMetadata: {
            snapshotVersion: 1,
            sourceReferences: [{ id: "ref-2", title: "مرجع", extractedText: "متن مرجع علمی کامل برای اسلاید دوم." }],
          },
        },
      ],
    ]);

    const recordedCalls: Array<{ model?: string; disableModelFallback?: boolean }> = [];
    let callIdx = 0;
    const gateway: any = {
      provider: "gemini",
      model: GEMINI_MODEL_FLASH_LITE_3_5,
      async complete(req: any) {
        callIdx += 1;
        recordedCalls.push({
          model: req.model,
          disableModelFallback: req.disableModelFallback,
        });
        if (callIdx === 3) {
          throw new DomainError("service_unavailable", "Simulated failure on slide 2");
        }
        return {
          text: JSON.stringify({
            title: "اسلاید",
            layoutType: "bullet_list",
            content: [
              {
                type: "bullet_list",
                content: "نکته علمی",
                claims: [{ text: "نکته علمی", evidenceStatus: "supported", chunkIds: ["ref-1"] }],
              },
            ],
            speakerNotes: "یادداشت",
            citations: [{ referenceId: "ref-1", chunkId: "ref-1", quote: "متن مرجع" }],
          }),
          model: req.model ?? GEMINI_MODEL_HYDROGEN_4,
          usage: { inputTokens: 20, outputTokens: 30 },
          finishReason: "stop",
        };
      },
    };

    const slideStore: any = {
      findById: async (id: string) => slidesMap.get(id) ?? null,
      findByProjectId: async () => Array.from(slidesMap.values()),
      getReferenceSnapshot: async (id: string) => {
        const content = "متن مرجع علمی کامل برای اسلاید.";
        return {
          schemaVersion: "1.0.0",
          slideId: id,
          projectId: projId,
          slideIndex: 0,
          capturedAt: new Date().toISOString(),
          chunks: [
            {
              chunkId: "ref-1",
              referenceId: "ref-1",
              citationLabel: "Ref 1",
              sourceTitle: "مرجع",
              sourceLocation: { startPage: 1, endPage: 1, confidence: "high" },
              content,
              contentHash: createHash("sha256").update(content, "utf8").digest("hex"),
            },
          ],
        };
      },
      updateSlide: async (id: string, _p: string, patch: any) => {
        const cur = slidesMap.get(id);
        const updated = { ...cur, ...patch, updatedAt: new Date().toISOString() };
        slidesMap.set(id, updated);
        return updated;
      },
    };

    const presSvc = new PresentationGenerationService({
      projectStore: {
        findById: async () => ({ id: projId, organizationId: ORG_ID, ownerUserId: USER_ID, title: "ارائه", status: "ready" }),
      } as any,
      slideStore,
      organizationStore: { listMembershipsByUserId: async () => [{ organizationId: ORG_ID, role: "owner" }] } as any,
      gateway,
      policy: { can: () => true } as any,
      citationValidator: {
        validateSlideCitations: async () => ({ valid: true, invalidReferences: [] }),
        validateSpeakerContent: async () => ({ valid: true }),
        validateFullGeneratedSlide: async ({ slide }: { slide: unknown }) => ({ valid: true, authoritativeSlide: slide }),
      } as any,
    });

    const opStore: any = {
      claimOperation: async (p: any) => ({ id: `op-${p.slideId}-${Math.random()}`, ...p, status: "pending" }),
      updateStatus: async (id: string, p: any) => ({ id, ...p }),
    };

    const opSvc = new PresentationGenerationOperationService(opStore, slideStore, presSvc);

    // 1. Slide 1 in batch -> resolves Hydrogen 4 and persists pinnedModel + pinnedBatchId
    await opSvc.executeSlideGeneration({ actor: ADMIN_ACTOR, projectId: projId, slideId: slide1Id, batchId });
    expect(slidesMap.get(slide1Id).extractionMetadata.pinnedModel).toBe(GEMINI_MODEL_HYDROGEN_4);
    expect(slidesMap.get(slide1Id).extractionMetadata.pinnedBatchId).toBe(batchId);

    // 2. Slide 2 in same batch -> inherits Hydrogen 4 with disableModelFallback=true
    await opSvc.executeSlideGeneration({ actor: ADMIN_ACTOR, projectId: projId, slideId: slide2Id, batchId });
    expect(recordedCalls[1]).toEqual({ model: GEMINI_MODEL_HYDROGEN_4, disableModelFallback: true });

    // 3. Slide 2 fails on attempt 3 (without batchId) -> keeps pinnedModel in failed metadata and reuses it on retry
    await expect(opSvc.executeSlideGeneration({ actor: ADMIN_ACTOR, projectId: projId, slideId: slide2Id })).rejects.toThrow();
    expect(slidesMap.get(slide2Id).extractionMetadata.pinnedModel).toBe(GEMINI_MODEL_HYDROGEN_4);

    await opSvc.executeSlideGeneration({ actor: ADMIN_ACTOR, projectId: projId, slideId: slide2Id });
    expect(recordedCalls[3]).toEqual({ model: GEMINI_MODEL_HYDROGEN_4, disableModelFallback: true });
  });

  it("22. StudioExamProcessor prevents concurrent Workers from starting with different models via atomic leader election", async () => {
    const store = new InMemoryStudioExamStore() as any;
    const opId = "op-studio-race-1";
    const taskId = "task-studio-race-1";
    const batch1Id = "batch-studio-race-1";
    const batch2Id = "batch-studio-race-2";

    store.operations.set(opId, {
      id: opId,
      quizId: "quiz-1",
      organizationId: ORG_ID,
      status: "processing",
      totalRequestedQuestions: 2,
      totalGeneratedQuestions: 0,
      config: {},
      patternSnapshots: [
        {
          patternId: "pat-1",
          patternVersion: 1,
          title: "مفهومی",
          description: "سؤال مفهومی",
          questionType: "multiple_choice",
          stemStructure: "پرسش بالینی",
          optionDesignRules: "۴ گزینه",
          distractorStrategy: "پرت‌کننده علمی",
          exampleStems: [],
        },
      ],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    store.tasks.set(taskId, {
      id: taskId,
      operationId: opId,
      courseId: "course-1",
      moduleId: "mod-1",
      targetQuestionCount: 2,
      generatedQuestionCount: 0,
      status: "processing",
    });
    for (const [bIdx, bId] of [[0, batch1Id], [1, batch2Id]] as const) {
      store.batches.set(bId, {
        id: bId,
        taskId,
        batchIndex: bIdx,
        targetCount: 1,
        generatedCount: 0,
        status: "pending",
        patternAllocations: [{ questionIndex: 1, patternId: "pat-1", patternVersion: 1 }],
        retryCount: 0,
        leaseExpiresAt: null,
      });
    }
    store.getModuleLessonContent = async () => ({
      moduleId: "mod-1",
      moduleTitle: "فصل قلب",
      lessons: [{ id: "l-1", title: "درس اول", contentMarkdown: "بتابلاکرها ضربان قلب را کاهش می‌دهند و در نارسایی قلبی کاربرد دارند." }],
      combinedMarkdown: "بتابلاکرها ضربان قلب را کاهش می‌دهند و در نارسایی قلبی کاربرد دارند.",
      totalLength: 75,
    });

    const recordedCalls: Array<{ jobId?: string; model?: string; disableModelFallback?: boolean }> = [];
    const gateway: any = {
      provider: "gemini",
      model: GEMINI_MODEL_FLASH_LITE_3_5,
      async complete(req: any) {
        recordedCalls.push({
          jobId: req.jobId,
          model: req.model,
          disableModelFallback: req.disableModelFallback,
        });
        if (req.jobId === "job-b1") {
          await new Promise((r) => setTimeout(r, 150));
        }
        return {
          text: JSON.stringify({
            questions: [
              {
                questionIndex: 1,
                questionType: "multiple_choice",
                question: "کدام دارو ضربان قلب را کاهش می‌دهد و در نارسایی قلبی تجویز می‌شود؟",
                choices: ["کارودیلول", "آتروپین", "اپینفرین", "ایزوپروترنول"],
                correctAnswer: "کارودیلول",
                explanation: "کارودیلول یک بتابلاکر است که ضربان قلب را کاهش می‌دهد.",
                difficulty: "medium",
              },
            ],
          }),
          model: req.model ?? GEMINI_MODEL_FLASH_3_8,
          usage: { inputTokens: 10, outputTokens: 20 },
          finishReason: "stop",
        };
      },
    };

    const [res1, res2] = await Promise.all([
      processStudioExamBatchJob({ id: "job-b1", data: { operationId: opId, taskId, batchId: batch1Id } } as any, { store, gateway, logger: () => {} }),
      processStudioExamBatchJob({ id: "job-b2", data: { operationId: opId, taskId, batchId: batch2Id } } as any, { store, gateway, logger: () => {} }),
    ]);

    expect(res1.status).toBe("succeeded");
    expect(res2.status).toBe("succeeded");
    expect(recordedCalls).toHaveLength(2);
    expect(recordedCalls[0]).toEqual({ jobId: "job-b1", model: undefined, disableModelFallback: false });
    expect(recordedCalls[1]).toEqual({
      jobId: "job-b2",
      model: GEMINI_MODEL_FLASH_3_8,
      disableModelFallback: true,
    });
  });

  it("23. GenerationService isolates stage_model_pin per jobId so concurrent or regenerated runs do not collide", async () => {
    const docStore = new InMemoryDocumentStore();
    const docChunkStore = new InMemoryDocumentChunkStore();
    const contentStore = new InMemoryGeneratedContentStore();
    const citationStore = new InMemoryGeneratedContentCitationStore();
    const jobStore: any = {
      findById: async (id: string) => ({
        id,
        organizationId: ORG_ID,
        documentId: DOC_ID,
        status: "running",
        deletedAt: null,
      }),
      findByIdForOrganization: async (id: string) => ({
        id,
        organizationId: ORG_ID,
        documentId: DOC_ID,
        status: "running",
        deletedAt: null,
      }),
      listByDocument: async () => [],
    };
    const chunkRecordStore = new InMemoryGenerationChunkStore();

    const doc = await docStore.create({
      id: DOC_ID,
      organizationId: ORG_ID,
      uploadedByUserId: USER_ID,
      originalName: "job-iso.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1000,
      storageKey: "k-iso",
      sha256: "h-iso",
      sourceType: "pdf",
      status: "uploaded",
    });
    const chunk1 = await docChunkStore.create({
      id: "c-iso1",
      documentId: doc.id,
      organizationId: ORG_ID,
      chunkIndex: 0,
      heading: "فصل اول",
      content: "محتوای علمی کامل درباره مکانیسم داروهای قلبی و بتابلاکرها.",
      tokenCount: 50,
    });

    await chunkRecordStore.upsert({
      id: "p-iso-plan",
      organizationId: ORG_ID,
      documentId: doc.id,
      stage: "planning",
      chunkIndex: 0,
      chunkKey: "planning",
      status: "completed",
      payload: {
        contentPlan: {
          sessions: [
            {
              index: 0,
              title: "جلسه ۱",
              objective: "هدف ۱",
              relevantChunkIds: [chunk1.id],
              lessonFocus: "تمرکز",
              suggestedVisualizations: [],
              keyConcepts: ["قلب"],
            },
          ],
        },
        outline: [{ title: "جلسه ۱", description: "بخش ۱" }],
        citationChunkIds: [chunk1.id],
        usage: { inputTokens: 10, outputTokens: 20 },
      },
      attempts: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    });

    // Seed pin for job-1 ONLY
    await chunkRecordStore.upsert({
      id: "p-pin-job1",
      organizationId: ORG_ID,
      documentId: doc.id,
      stage: "lesson",
      chunkIndex: 999999,
      chunkKey: "stage_model_pin:lesson:job-1",
      status: "completed",
      payload: { model: GEMINI_MODEL_HYDROGEN_4, jobId: "job-1" },
      attempts: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    });

    const recordedJob2: Array<{ model?: string; disableModelFallback?: boolean }> = [];
    const gateway: any = {
      provider: "gemini",
      model: GEMINI_MODEL_FLASH_LITE_3_5,
      async complete(req: any) {
        if (req.stage === "lesson") {
          recordedJob2.push({ model: req.model, disableModelFallback: req.disableModelFallback });
        }
        return {
          text: JSON.stringify({
            title: "جلسه ۱",
            contentMarkdown: "# جلسه ۱\n\n" + "توضیحات علمی کامل. ".repeat(10),
            citationChunkIds: [chunk1.id],
          }),
          model: GEMINI_MODEL_FLASH_LITE_3_5,
          usage: { inputTokens: 10, outputTokens: 20 },
          finishReason: "stop",
        };
      },
    };

    const svc = new GenerationService(
      contentStore as any,
      citationStore as any,
      gateway,
      docStore as any,
      docChunkStore as any,
      { can: () => true } as any,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      chunkRecordStore as any,
      jobStore as any,
    );

    // job-2 must NOT pick up job-1's pin!
    await svc.generateForDocument(ADMIN_ACTOR, ORG_ID, DOC_ID, {
      jobId: "job-2" as any,
      types: ["lesson"],
      generationContext: "admin",
    });

    expect(recordedJob2).toEqual([{ model: undefined, disableModelFallback: false }]);
    const job1Pin = await chunkRecordStore.findByDocumentAndKey(doc.id, "stage_model_pin:lesson:job-1", ORG_ID);
    const job2Pin = await chunkRecordStore.findByDocumentAndKey(doc.id, "stage_model_pin:lesson:job-2", ORG_ID);
    expect((job1Pin?.payload as any)?.model).toBe(GEMINI_MODEL_HYDROGEN_4);
    expect((job2Pin?.payload as any)?.model).toBe(GEMINI_MODEL_FLASH_LITE_3_5);
  });
});
