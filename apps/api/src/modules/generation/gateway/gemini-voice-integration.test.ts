import { describe, it, expect, vi } from "vitest";
import {
  DomainError,
  defaultPolicy,
  type Actor,
  type CourseId,
  type DocumentId,
  type OrganizationId,
  type UserId,
} from "@avana/domain";
import type { Job } from "bullmq";
import {
  GeminiModelGateway,
  GeminiKeyPool,
  GEMINI_MODEL_HYDROGEN_4,
  GEMINI_MODEL_FLASH_3_8,
} from "./index.js";
import { GenerationService } from "../generation-service.js";
import { processGenerationJob } from "../generation-processor.js";
import { DocumentProcessingService } from "../../documents/document-processing-service.js";
import type { StorageProvider } from "../../documents/storage.js";
import {
  InMemoryDocumentStore,
  InMemoryDocumentChunkStore,
} from "../../learning/test/in-memory-stores.js";
import {
  InMemoryGeneratedContentStore,
  InMemoryGeneratedContentCitationStore,
  InMemoryGenerationJobStore,
  InMemoryGenerationChunkStore,
} from "../test/in-memory-stores.js";

const ORG_ID = "00000000-0000-0000-0000-000000000010" as OrganizationId;
const DOC_ID = "00000000-0000-0000-0000-000000000020" as DocumentId;
const COURSE_ID = "00000000-0000-0000-0000-000000000030" as CourseId;
const USER_ID = "00000000-0000-0000-0000-000000000040" as UserId;

function makeMultiProjectPool() {
  return new GeminiKeyPool({
    keyConfigs: [
      { id: "key-1", projectId: "proj-1", apiKey: "AIza-voice-key-1", priority: 1 },
      { id: "key-2", projectId: "proj-2", apiKey: "AIza-voice-key-2", priority: 2 },
    ],
    quotas: {
      defaultRpm: 100,
      defaultTpm: 1_000_000,
      defaultRpd: 1000,
    },
  });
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

function makeOkGeminiResponse(text: string, modelVersion?: string) {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 60 },
      ...(modelVersion ? { modelVersion } : {}),
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

describe("Gemini Fallback Persistence & Voice Integration", () => {
  it("1-3. updates pinned model on fallback, preserves it across Worker restart, and never regenerates completed chunks", async () => {
    const docStore = new InMemoryDocumentStore();
    const docChunkStore = new InMemoryDocumentChunkStore();
    const contentStore = new InMemoryGeneratedContentStore();
    const citationStore = new InMemoryGeneratedContentCitationStore();
    const chunkRecordStore = new InMemoryGenerationChunkStore();
    const now = new Date().toISOString();

    await docStore.create({
      id: DOC_ID,
      organizationId: ORG_ID,
      courseId: COURSE_ID,
      uploadedBy: USER_ID,
      originalName: "pharmacology.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      storageKey: "docs/pharmacology.pdf",
      status: "extracted",
      pageCount: 4,
      errorCode: null,
      retryCount: 0,
      qualityScore: 90,
      qualityLevel: "high",
      qualityReport: null,
      qualityAnalyzedAt: now,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    await docChunkStore.createMany([
      {
        id: "c-1" as never,
        documentId: DOC_ID,
        organizationId: ORG_ID,
        chunkIndex: 0,
        pageNumber: 1,
        heading: "Intro",
        content: "Pharmacokinetics absorption and distribution.",
        tokenCount: 10,
        createdAt: now,
      },
    ]);
    const realChunks = await docChunkStore.listByDocument(DOC_ID);
    const realChunkId = realChunks[0].id;

    // Do not pre-seed planning/lessons; let service1 run Planning + S0..S2 on Hydrogen,
    // fall back to 3.8 Flash on S3, and simulate a worker crash on S4.
    const jobId = "job-persist-1";
    const calledLessonModelsWorker1: string[] = [];
    let lessonSuccessCount = 0;

    const gateway1 = new GeminiModelGateway({
      keyPool: makeMultiProjectPool(),
      sleepFn: async () => {},
      fetchFn: async (input, init) => {
        const url = String(input);
        const match = url.match(/models\/([^:]+):generateContent/);
        const model = match ? decodeURIComponent(match[1]) : "unknown";
        const bodyStr = typeof init?.body === "string" ? init.body : "";
        const isLessonCall = bodyStr.includes("contentMarkdown");

        if (isLessonCall) {
          calledLessonModelsWorker1.push(model);
          // S0, S1, S2 succeed on Hydrogen
          if (lessonSuccessCount < 3) {
            const idx = lessonSuccessCount;
            lessonSuccessCount += 1;
            return makeOkGeminiResponse(
              JSON.stringify({
                kind: "lesson",
                title: `S${idx}`,
                contentMarkdown: `Lesson ${idx} generated with Hydrogen.`,
                citationChunkIds: [realChunkId],
              }),
              GEMINI_MODEL_HYDROGEN_4,
            );
          }
          // S3: Hydrogen exhausts RPD across all projects -> falls back to 3.8 Flash
          if (lessonSuccessCount === 3) {
            if (model === GEMINI_MODEL_HYDROGEN_4) {
              return makeRpd429Response();
            }
            lessonSuccessCount += 1;
            return makeOkGeminiResponse(
              JSON.stringify({
                kind: "lesson",
                title: "S3",
                contentMarkdown: "Lesson 3 generated with 3.8 Flash.",
                citationChunkIds: [realChunkId],
              }),
              GEMINI_MODEL_FLASH_3_8,
            );
          }
          // S4: simulate worker crash/abort before completion
          const abortErr = new Error("Worker SIGTERM");
          abortErr.name = "AbortError";
          throw abortErr;
        }

        // Planning call: 5 sessions
        return makeOkGeminiResponse(
          JSON.stringify({
            kind: "content_plan",
            moduleTitle: "Pharmacology",
            sourceTopics: [],
            sessions: [
              { index: 0, title: "S0", description: "D0", coreConcepts: [], relevantChunkIds: [realChunkId], targetFlashcardCount: 1, targetQuizCount: 1 },
              { index: 1, title: "S1", description: "D1", coreConcepts: [], relevantChunkIds: [realChunkId], targetFlashcardCount: 1, targetQuizCount: 1 },
              { index: 2, title: "S2", description: "D2", coreConcepts: [], relevantChunkIds: [realChunkId], targetFlashcardCount: 1, targetQuizCount: 1 },
              { index: 3, title: "S3", description: "D3", coreConcepts: [], relevantChunkIds: [realChunkId], targetFlashcardCount: 1, targetQuizCount: 1 },
              { index: 4, title: "S4", description: "D4", coreConcepts: [], relevantChunkIds: [realChunkId], targetFlashcardCount: 1, targetQuizCount: 1 },
            ],
            highYieldFacts: [],
            citationChunkIds: [realChunkId],
          }),
          model,
        );
      },
    });

    const service1 = new GenerationService(
      contentStore,
      citationStore,
      gateway1,
      docStore,
      docChunkStore,
      defaultPolicy,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      chunkRecordStore,
    );

    const actor: Actor = { userId: USER_ID, role: "platform_admin" };
    await expect(
      service1.generateForDocument(actor, ORG_ID, DOC_ID, {
        types: ["lesson"],
        jobId: jobId as never,
      }),
    ).rejects.toThrow();

    expect(calledLessonModelsWorker1).toEqual([
      GEMINI_MODEL_HYDROGEN_4, // S0
      GEMINI_MODEL_HYDROGEN_4, // S1
      GEMINI_MODEL_HYDROGEN_4, // S2
      GEMINI_MODEL_HYDROGEN_4, // S3 proj-1 429
      GEMINI_MODEL_HYDROGEN_4, // S3 proj-2 429
      GEMINI_MODEL_FLASH_3_8,  // S3 fallback
      GEMINI_MODEL_FLASH_3_8,  // S4 attempt 1
      GEMINI_MODEL_FLASH_3_8,  // S4 attempt 2 (transient retry)
      GEMINI_MODEL_FLASH_3_8,  // S4 attempt 3 (transient retry)
    ]);

    // Verify pinned model in DB was updated from Hydrogen to gemini-3.8-flash
    const updatedPin = await chunkRecordStore.findByDocumentAndKey(
      DOC_ID,
      `stage_model_pin:lesson:${jobId}`,
      ORG_ID,
    );
    expect((updatedPin?.payload as { model?: string; previousModel?: string })?.model).toBe(
      GEMINI_MODEL_FLASH_3_8,
    );
    expect((updatedPin?.payload as { previousModel?: string })?.previousModel).toBe(
      GEMINI_MODEL_HYDROGEN_4,
    );

    // Simulate Worker Restart: new GenerationService & fresh Gateway with Hydrogen capacity restored
    const calledModelsWorker2: string[] = [];
    const gateway2 = new GeminiModelGateway({
      keyPool: makeMultiProjectPool(),
      sleepFn: async () => {},
      fetchFn: async (input) => {
        const url = String(input);
        const match = url.match(/models\/([^:]+):generateContent/);
        const model = match ? decodeURIComponent(match[1]) : "unknown";
        calledModelsWorker2.push(model);
        return makeOkGeminiResponse(
          JSON.stringify({
            kind: "lesson",
            title: "S4",
            contentMarkdown: "Lesson 4 after restart.",
            citationChunkIds: [realChunkId],
          }),
          model,
        );
      },
    });

    const service2 = new GenerationService(
      contentStore,
      citationStore,
      gateway2,
      docStore,
      docChunkStore,
      defaultPolicy,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      chunkRecordStore,
    );

    await service2.generateForDocument(actor, ORG_ID, DOC_ID, {
      types: ["lesson"],
      jobId: jobId as never,
    });

    // Must load planning + S0..S3 from cache and generate ONLY S4 directly on gemini-3.8-flash
    expect(calledModelsWorker2).toEqual([GEMINI_MODEL_FLASH_3_8]);
  });

  it("4-6. Full Voice Integration: processAudioExtractionJob -> DocumentProcessingService -> AudioTranscriptExtractor -> transcribeAudio falls back to 3.8 Flash and saves extracted chunks", async () => {
    const docStore = new InMemoryDocumentStore();
    const docChunkStore = new InMemoryDocumentChunkStore();
    const jobStore = new InMemoryGenerationJobStore();
    const now = new Date().toISOString();

    await docStore.create({
      id: DOC_ID,
      organizationId: ORG_ID,
      courseId: COURSE_ID,
      uploadedBy: USER_ID,
      originalName: "lecture-01.mp3",
      mimeType: "audio/mpeg",
      sizeBytes: 2048,
      storageKey: "audio/lecture-01.mp3",
      status: "uploaded",
      pageCount: null,
      errorCode: null,
      retryCount: 0,
      qualityScore: null,
      qualityLevel: null,
      qualityReport: null,
      qualityAnalyzedAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    const storageProvider: StorageProvider = {
      save: async () => ({ storageKey: "audio/lecture-01.mp3", sizeBytes: 2048 }),
      read: async () => Buffer.from("ID3-fake-mp3-audio-payload"),
      delete: async () => {},
      exists: async () => true,
    };

    const usedModels: string[] = [];
    const gateway = new GeminiModelGateway({
      keyPool: makeMultiProjectPool(),
      sleepFn: async () => {},
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes("/upload/v1beta/files")) {
          return new Response(
            JSON.stringify({
              file: { name: "files/voice-int-1", uri: "https://example.com/files/voice-int-1", state: "ACTIVE" },
            }),
            { status: 200 },
          );
        }
        if (url.includes(":generateContent")) {
          const match = url.match(/models\/([^:]+):generateContent/);
          const model = match ? decodeURIComponent(match[1]) : "unknown";
          usedModels.push(model);

          if (model === GEMINI_MODEL_HYDROGEN_4) {
            return makeRpd429Response();
          }
          return makeOkGeminiResponse(
            JSON.stringify({
              language: "fa",
              segments: [
                {
                  start_time: "00:00",
                  end_time: "00:45",
                  text: "در این جلسه مکانیسم اثر بتابلوکرها را بررسی می‌کنیم.",
                },
              ],
            }),
            model,
          );
        }
        return new Response(null, { status: 200 });
      },
    });

    const documentProcessingService = new DocumentProcessingService(
      docStore,
      docChunkStore,
      storageProvider,
      defaultPolicy,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      gateway,
    );

    const fakeJob = {
      id: "extract-audio-1",
      name: "extract_audio",
      attemptsMade: 0,
      opts: { attempts: 2 },
      data: {
        jobId: "extract-audio-1",
        organizationId: ORG_ID,
        documentId: DOC_ID,
        actorUserId: USER_ID,
        actorRole: "platform_admin",
      },
    } as unknown as Job;

    const jobResult = await processGenerationJob(fakeJob, {
      generationJobStore: jobStore,
      documentProcessingService,
    });

    expect(jobResult).toEqual({ document_id: DOC_ID, status: "extracted" });
    expect(usedModels).toEqual([
      GEMINI_MODEL_HYDROGEN_4,
      GEMINI_MODEL_HYDROGEN_4,
      GEMINI_MODEL_FLASH_3_8,
    ]);

    const updatedDoc = await docStore.findByIdForOrganization(DOC_ID, ORG_ID);
    expect(updatedDoc?.status).toBe("extracted");
    expect(updatedDoc?.errorCode).toBeNull();
    expect(updatedDoc?.pageCount).toBe(1);

    const savedChunks = await docChunkStore.listByDocument(DOC_ID);
    expect(savedChunks).toHaveLength(1);
    expect(savedChunks[0]?.content).toContain("بتابلوکرها");
  });

  it("7 & 9. stops immediately without retry/re-upload when Gemini Files API returns state FAILED and releases reservation", async () => {
    const pool = makeMultiProjectPool();
    const releaseSpy = vi.spyOn(pool, "releaseReservationAsync");
    let uploadCalls = 0;

    const gateway = new GeminiModelGateway({
      keyPool: pool,
      sleepFn: async () => {},
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes("/upload/v1beta/files")) {
          uploadCalls += 1;
          return new Response(
            JSON.stringify({
              file: { name: "files/failed-1", uri: "https://example.com/files/failed-1", state: "FAILED" },
            }),
            { status: 200 },
          );
        }
        return new Response(null, { status: 200 });
      },
    });

    await expect(
      gateway.transcribeAudio({
        audioData: Buffer.from("corrupt-audio"),
        mimeType: "audio/mpeg",
        prompt: "Transcribe",
        correlationId: "corr-failed-file",
        organizationId: ORG_ID,
        documentId: DOC_ID,
      }),
    ).rejects.toMatchObject({
      code: "unprocessable",
    });

    expect(uploadCalls).toBe(1);
    expect(releaseSpy).toHaveBeenCalledTimes(1);
  });

  it("8 & 9. distinguishes 403 Model Unavailable (failover) from 403 Permission Denied (immediate failure) and releases reservation", async () => {
    // Part A: 403 Model Unavailable -> fails over to 3.8 Flash
    const poolA = makeMultiProjectPool();
    const calledModelsA: string[] = [];
    const gatewayA = new GeminiModelGateway({
      keyPool: poolA,
      sleepFn: async () => {},
      fetchFn: async (input) => {
        const url = String(input);
        const match = url.match(/models\/([^:]+):generateContent/);
        const model = match ? decodeURIComponent(match[1]) : "unknown";
        calledModelsA.push(model);

        if (model === GEMINI_MODEL_HYDROGEN_4) {
          return new Response(
            JSON.stringify({
              error: {
                code: 403,
                status: "PERMISSION_DENIED",
                message: "Project does not have access to model gemini-4-hydrogen",
              },
            }),
            { status: 403, statusText: "Forbidden" },
          );
        }
        return makeOkGeminiResponse('{"ok":true}', model);
      },
    });

    const resA = await gatewayA.complete({
      promptVersion: "v1",
      routeKey: "generation.lesson",
      messages: [{ role: "user", content: "Hi" }],
      correlationId: "corr-403-model",
      organizationId: ORG_ID,
      documentId: DOC_ID,
    });
    expect(resA.model).toBe(GEMINI_MODEL_FLASH_3_8);
    expect(calledModelsA).toEqual([
      GEMINI_MODEL_HYDROGEN_4,
      GEMINI_MODEL_HYDROGEN_4,
      GEMINI_MODEL_FLASH_3_8,
    ]);

    // Part B: 403 Real Permission Denied -> immediate DomainError("forbidden"), 1 call, reservation released
    const poolB = makeMultiProjectPool();
    const releaseSpyB = vi.spyOn(poolB, "releaseReservationAsync");
    let callsB = 0;
    const gatewayB = new GeminiModelGateway({
      keyPool: poolB,
      sleepFn: async () => {},
      fetchFn: async () => {
        callsB += 1;
        return new Response(
          JSON.stringify({
            error: {
              code: 403,
              status: "PERMISSION_DENIED",
              message: "User location is not supported for the API use.",
            },
          }),
          { status: 403, statusText: "Forbidden" },
        );
      },
    });

    await expect(
      gatewayB.complete({
        promptVersion: "v1",
        routeKey: "generation.lesson",
        messages: [{ role: "user", content: "Hi" }],
        correlationId: "corr-403-perm",
        organizationId: ORG_ID,
        documentId: DOC_ID,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return err instanceof DomainError && err.code === "forbidden";
    });
    expect(callsB).toBe(1);
    expect(releaseSpyB).toHaveBeenCalledTimes(1);
  });
});
