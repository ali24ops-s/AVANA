import { describe, expect, it, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import type { Job } from "bullmq";
import {
  defaultPolicy,
  type Actor,
  type CourseId,
  type DocumentId,
  type OrganizationId,
  type UserId,
} from "@avana/domain";
import {
  InMemoryDocumentStore,
  InMemoryDocumentChunkStore,
  InMemoryModuleStore,
  InMemoryLessonStore,
} from "../modules/learning/test/in-memory-stores.js";
import { InMemoryOrganizationStore } from "../modules/organizations/test/in-memory-stores.js";
import { InMemoryCourseStore } from "../modules/courses/test/in-memory-stores.js";
import {
  InMemoryGeneratedContentStore,
  InMemoryGeneratedContentCitationStore,
  InMemoryGenerationJobStore,
  InMemoryGenerationChunkStore,
} from "../modules/generation/test/in-memory-stores.js";
import { InMemoryAuditStore } from "../observability/test/in-memory-stores.js";
import { AuditService } from "../observability/audit-service.js";
import { LocalStorageProvider } from "../modules/storage/index.js";
import {
  DocumentService,
  MAX_AUDIO_SIZE_BYTES,
  MAX_DOCUMENT_SIZE_BYTES,
  validateUploadMetadata,
} from "../modules/documents/document-service.js";
import { DocumentProcessingService } from "../modules/documents/document-processing-service.js";
import type { AudioTranscriber } from "../modules/documents/extraction/audio-extractor.js";
import { InMemoryGenerationQueue } from "../modules/generation/generation-queue.js";
import { processGenerationJob } from "../modules/generation/generation-processor.js";
import { GenerationService } from "../modules/generation/generation-service.js";
import { MockModelGateway } from "../modules/generation/gateway/mock.js";
import {
  InMemoryFlashcardStore,
  InMemoryQuizStore,
  InMemoryQuizQuestionStore,
} from "../modules/study/test/in-memory-stores.js";
import { createApp } from "../server/createApp.js";
import { loadApiConfig } from "../config.js";
import { v1Routes } from "../routes/v1.js";
import {
  InMemorySessionStore,
  InMemoryUserStore,
} from "../modules/identity/test/in-memory-stores.js";

function buildMultipartBody(options: {
  filename: string;
  contentType: string;
  data: Buffer;
  courseId?: string;
}): { body: Buffer; contentType: string } {
  const boundary = "----avana-audio-test-boundary";
  const chunks: Buffer[] = [];
  if (options.courseId) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="course_id"\r\n\r\n${options.courseId}\r\n`,
      ),
    );
  }
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${options.filename}"\r\nContent-Type: ${options.contentType}\r\n\r\n`,
    ),
  );
  chunks.push(options.data);
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

describe("Audio Background Processing Pipeline", () => {
  let orgId: OrganizationId;
  let userId: UserId;
  let courseId: CourseId;
  let actor: Actor;
  let storageDir: string;
  let storageProvider: LocalStorageProvider;
  let documentStore: InMemoryDocumentStore;
  let documentChunkStore: InMemoryDocumentChunkStore;
  let organizationStore: InMemoryOrganizationStore;
  let courseStore: InMemoryCourseStore;
  let generationJobStore: InMemoryGenerationJobStore;
  let generationChunkStore: InMemoryGenerationChunkStore;
  let generatedContentStore: InMemoryGeneratedContentStore;
  let citationStore: InMemoryGeneratedContentCitationStore;
  let auditService: AuditService;

  beforeEach(async () => {
    orgId = randomUUID() as OrganizationId;
    userId = randomUUID() as UserId;
    courseId = randomUUID() as CourseId;
    actor = {
      userId,
      role: "organization_admin",
      globalRole: "platform_admin",
    };

    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), "avana-audio-test-"));
    storageProvider = new LocalStorageProvider(storageDir);
    documentStore = new InMemoryDocumentStore();
    documentChunkStore = new InMemoryDocumentChunkStore();
    organizationStore = new InMemoryOrganizationStore();
    courseStore = new InMemoryCourseStore();
    generationJobStore = new InMemoryGenerationJobStore();
    generationChunkStore = new InMemoryGenerationChunkStore();
    generatedContentStore = new InMemoryGeneratedContentStore();
    citationStore = new InMemoryGeneratedContentCitationStore();
    auditService = new AuditService(new InMemoryAuditStore());

    organizationStore.addOrganization({
      id: orgId,
      name: "تست قابلیت Voice",
      slug: `voice-org-${orgId.slice(0, 6)}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as any);
    organizationStore.addMembership({
      id: randomUUID() as any,
      organizationId: orgId,
      userId,
      role: "organization_admin",
      createdAt: new Date().toISOString(),
    } as any);
    await courseStore.create({
      course: {
        id: courseId,
        organizationId: orgId,
        name: "تست قابلیت Voice",
        slug: `voice-course-${courseId.slice(0, 6)}`,
        subject: "Voice",
        createdBy: userId,
        status: "published",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      } as any,
      auditEvents: [],
    });
  });

  it("1. Enqueues audio extraction asynchronously via HTTP /extract (202) and processes in worker", async () => {
    process.env.NODE_ENV = "test";
    process.env.AVANA_API_PORT = "0";
    const config = loadApiConfig();
    const sessionStore = new InMemorySessionStore();
    const userStore = new InMemoryUserStore();
    const queue = new InMemoryGenerationQueue(generationJobStore);

    const mockTranscriber: AudioTranscriber = {
      transcribeAudio: vi.fn().mockResolvedValue({
        text: JSON.stringify({
          language: "fa",
          segments: [
            { start_time: "00:00", end_time: "00:15", text: "در این جلسه به بررسی فارماکوکینتیک می‌پردازیم." },
            { start_time: "00:15", end_time: "00:35", text: "جذب دارو از مسیر خوراکی وابسته به pH محیط است." },
          ],
        }),
        model: "gemini-2.5-flash",
        provider: "gemini",
      }),
    };

    const processingService = new DocumentProcessingService(
      documentStore,
      documentChunkStore,
      storageProvider,
      defaultPolicy,
      auditService,
      organizationStore,
      undefined,
      generationChunkStore,
      generatedContentStore,
      undefined,
      mockTranscriber,
    );

    const app = await createApp({ config });
    await app.register(v1Routes, {
      config,
      sessionStore,
      userStore,
      organizationStore,
      courseStore,
      documentStore,
      documentChunkStore,
      storageProvider,
      generationJobStore,
      generationChunkStore,
      generatedContentStore,
      generatedContentCitationStore: citationStore,
      queue,
      auditService,
    });

    const loginRes = await app.inject({
      method: "POST",
      url: "/v1/auth/sign-in",
      payload: { email: "voice@example.com", name: "Voice Tester" },
    });
    expect(loginRes.statusCode).toBe(200);
    const sessionCookie = loginRes.cookies.find((c) => c.name === "avana_session")?.value;
    const regUserId = loginRes.json().user.id as UserId;
    organizationStore.addMembership({
      id: randomUUID() as any,
      organizationId: orgId,
      userId: regUserId,
      role: "organization_admin",
      createdAt: new Date().toISOString(),
    } as any);

    const { body, contentType } = buildMultipartBody({
      filename: "short-lecture.mp3",
      contentType: "audio/mpeg",
      data: Buffer.from("fake-mp3-audio-bytes"),
      courseId,
    });

    const uploadRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/documents`,
      headers: {
        cookie: `avana_session=${sessionCookie}`,
        "content-type": contentType,
      },
      payload: body,
    });
    expect(uploadRes.statusCode).toBe(201);
    const uploadedDoc = uploadRes.json().document;
    expect(uploadedDoc.status).toBe("uploaded");

    // HTTP /extract returns immediately (202) with pending_extraction without blocking on Gemini
    const extractRes = await app.inject({
      method: "POST",
      url: `/v1/organizations/${orgId}/documents/${uploadedDoc.id}/extract`,
      headers: { cookie: `avana_session=${sessionCookie}` },
    });
    expect(extractRes.statusCode).toBe(202);
    expect(extractRes.json().status.status).toBe("pending_extraction");
    expect(queue.audioJobs).toHaveLength(1);

    // Worker executes the queued extract_audio job
    const workerResult = await processGenerationJob(
      {
        id: queue.audioJobs[0].id,
        name: "extract_audio",
        data: queue.audioJobs[0].payload,
        attemptsMade: 0,
        opts: { attempts: 2 },
      } as unknown as Job,
      {
        generationJobStore,
        documentProcessingService: processingService,
      },
    );

    expect(workerResult.status).toBe("extracted");
    const finalDoc = await documentStore.findByIdForOrganization(uploadedDoc.id, orgId);
    expect(finalDoc?.status).toBe("extracted");
    expect(finalDoc?.pageCount).toBe(2);
    const chunks = await documentChunkStore.listByDocument(uploadedDoc.id);
    expect(chunks).toHaveLength(2);
    expect(chunks[0].content).toContain("فارماکوکینتیک");

    await app.close();
  });

  it("2. Supports long audio files (multi-segment + up to 200MB limit) while keeping 50MB cap for PDFs", async () => {
    // 120MB audio (~1-hour voice) passes metadata validation
    expect(() =>
      validateUploadMetadata({
        originalName: "one-hour-lecture.m4a",
        mimeType: "audio/mp4",
        sizeBytes: 120 * 1024 * 1024,
      }),
    ).not.toThrow();

    // >200MB audio is rejected
    expect(() =>
      validateUploadMetadata({
        originalName: "huge.m4a",
        mimeType: "audio/mp4",
        sizeBytes: MAX_AUDIO_SIZE_BYTES + 1,
      }),
    ).toThrow(/200 MB/);

    // >50MB PDF is still rejected
    expect(() =>
      validateUploadMetadata({
        originalName: "huge.pdf",
        mimeType: "application/pdf",
        sizeBytes: MAX_DOCUMENT_SIZE_BYTES + 1,
      }),
    ).toThrow(/50 MB/);

    const docService = new DocumentService(
      documentStore,
      storageProvider,
      organizationStore,
      defaultPolicy,
      auditService,
    );
    const { document } = await docService.confirmUpload(actor, orgId, {
      originalName: "long-lecture-60min.mp3",
      mimeType: "audio/mpeg",
      sizeBytes: 1024,
      data: Buffer.from("long-audio-bytes"),
      courseId,
    });

    const segments = Array.from({ length: 40 }, (_, i) => ({
      start_time: `${String(i).padStart(2, "0")}:00`,
      end_time: `${String(i + 1).padStart(2, "0")}:00`,
      text: `بخش شماره ${i + 1} از تدریس کامل یک‌ساعته مبحث فارماکولوژی بالینی و مکانیسم اثر داروها.`,
    }));

    const processingService = new DocumentProcessingService(
      documentStore,
      documentChunkStore,
      storageProvider,
      defaultPolicy,
      auditService,
      organizationStore,
      undefined,
      generationChunkStore,
      generatedContentStore,
      undefined,
      {
        transcribeAudio: vi.fn().mockResolvedValue({
          text: JSON.stringify({ language: "fa", segments }),
          model: "gemini-2.5-flash",
          provider: "gemini",
        }),
      },
    );

    const status = await processingService.processDocument(actor, orgId, document.id);
    expect(status.status).toBe("extracted");
    expect(status.page_count).toBe(40);
    expect(status.chunk_count).toBe(40);
  });

  it("3. Handles Gemini timeout cleanly without leaving document stuck in extracting", async () => {
    const docService = new DocumentService(
      documentStore,
      storageProvider,
      organizationStore,
      defaultPolicy,
      auditService,
    );
    const { document } = await docService.confirmUpload(actor, orgId, {
      originalName: "timeout-voice.mp3",
      mimeType: "audio/mpeg",
      sizeBytes: 512,
      data: Buffer.from("audio-data"),
      courseId,
    });

    const processingService = new DocumentProcessingService(
      documentStore,
      documentChunkStore,
      storageProvider,
      defaultPolicy,
      auditService,
      organizationStore,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        transcribeAudio: vi.fn().mockRejectedValue(
          new Error("Gemini audio request timed out after 300000ms"),
        ),
      },
    );

    const result = await processingService.processDocument(actor, orgId, document.id);
    expect(result.status).toBe("failed");
    expect(result.error_code).toBe("audio_transcription_failed");
    const persisted = await documentStore.findByIdForOrganization(document.id, orgId);
    expect(persisted?.status).toBe("failed");
  });

  it("4. Retries transient network errors in worker without creating duplicate chunks", async () => {
    const docService = new DocumentService(
      documentStore,
      storageProvider,
      organizationStore,
      defaultPolicy,
      auditService,
    );
    const { document } = await docService.confirmUpload(actor, orgId, {
      originalName: "retry-voice.wav",
      mimeType: "audio/wav",
      sizeBytes: 512,
      data: Buffer.from("wav-audio-data"),
      courseId,
    });

    let callCount = 0;
    const flakyTranscriber: AudioTranscriber = {
      transcribeAudio: vi.fn().mockImplementation(async () => {
        callCount++;
        if (callCount === 1) {
          throw new Error("ECONNRESET transient network failure");
        }
        return {
          text: JSON.stringify({
            language: "fa",
            segments: [
              { start_time: "00:00", end_time: "00:20", text: "محتوای بازیابی‌شده پس از خطای موقت شبکه." },
            ],
          }),
          model: "gemini-2.5-flash",
          provider: "gemini",
        };
      }),
    };

    const processingService = new DocumentProcessingService(
      documentStore,
      documentChunkStore,
      storageProvider,
      defaultPolicy,
      auditService,
      organizationStore,
      undefined,
      generationChunkStore,
      generatedContentStore,
      undefined,
      flakyTranscriber,
    );

    // Attempt 1 fails and throws so BullMQ schedules retry, while doc is safely marked failed (not extracting)
    await expect(
      processGenerationJob(
        {
          id: `extract-audio:${document.id}`,
          name: "extract_audio",
          data: {
            actorUserId: actor.userId,
            actorRole: actor.role,
            actorGlobalRole: actor.globalRole,
            organizationId: orgId,
            documentId: document.id,
          },
          attemptsMade: 0,
          opts: { attempts: 2 },
        } as unknown as Job,
        { generationJobStore, documentProcessingService: processingService },
      ),
    ).rejects.toThrow(/scheduling retry/);

    const afterAttempt1 = await documentStore.findByIdForOrganization(document.id, orgId);
    expect(afterAttempt1?.status).toBe("failed");

    // Attempt 2 succeeds cleanly
    const attempt2Res = await processGenerationJob(
      {
        id: `extract-audio:${document.id}`,
        name: "extract_audio",
        data: {
          actorUserId: actor.userId,
          actorRole: actor.role,
          actorGlobalRole: actor.globalRole,
          organizationId: orgId,
          documentId: document.id,
        },
        attemptsMade: 1,
        opts: { attempts: 2 },
      } as unknown as Job,
      { generationJobStore, documentProcessingService: processingService },
    );

    expect(attempt2Res.status).toBe("extracted");
    const chunks = await documentChunkStore.listByDocument(document.id);
    expect(chunks).toHaveLength(1);
  });

  it("5 & 6. Prevents duplicate enqueueing and concurrent extraction runs for the same document", async () => {
    const docService = new DocumentService(
      documentStore,
      storageProvider,
      organizationStore,
      defaultPolicy,
      auditService,
    );
    const { document } = await docService.confirmUpload(actor, orgId, {
      originalName: "concurrent-voice.mp3",
      mimeType: "audio/mpeg",
      sizeBytes: 512,
      data: Buffer.from("audio-data"),
      courseId,
    });

    const queue = new InMemoryGenerationQueue(generationJobStore);
    const processingService = new DocumentProcessingService(
      documentStore,
      documentChunkStore,
      storageProvider,
      defaultPolicy,
      auditService,
      organizationStore,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        transcribeAudio: vi.fn().mockResolvedValue({
          text: JSON.stringify({
            language: "fa",
            segments: [{ start_time: "00:00", end_time: "00:10", text: "تست همزمانی." }],
          }),
          model: "gemini-2.5-flash",
          provider: "gemini",
        }),
      },
    );

    // Scenario 5: Repeated /extract calls while pending_extraction only enqueue once
    const firstEnqueue = await processingService.enqueueAudioExtraction(actor, orgId, document.id, queue);
    const secondEnqueue = await processingService.enqueueAudioExtraction(actor, orgId, document.id, queue);
    expect(firstEnqueue.status).toBe("pending_extraction");
    expect(secondEnqueue.status).toBe("pending_extraction");
    expect(queue.audioJobs).toHaveLength(1);

    // Scenario 6: Concurrent processDocument while already extracting returns early without calling transcriber again
    const current = await documentStore.findByIdForOrganization(document.id, orgId);
    await documentStore.update({ ...current!, status: "extracting", updatedAt: new Date().toISOString() });
    const concurrentResult = await processingService.processDocument(actor, orgId, document.id);
    expect(concurrentResult.status).toBe("extracting");
  });

  it("7 & 9. Allows retry after failure and generates lesson, flashcards, and quiz from extracted audio", async () => {
    const docService = new DocumentService(
      documentStore,
      storageProvider,
      organizationStore,
      defaultPolicy,
      auditService,
    );
    const { document } = await docService.confirmUpload(actor, orgId, {
      originalName: "full-pipeline.mp3",
      mimeType: "audio/mpeg",
      sizeBytes: 1024,
      data: Buffer.from("audio-data"),
      courseId,
    });

    let shouldFail = true;
    const processingService = new DocumentProcessingService(
      documentStore,
      documentChunkStore,
      storageProvider,
      defaultPolicy,
      auditService,
      organizationStore,
      undefined,
      generationChunkStore,
      generatedContentStore,
      undefined,
      {
        transcribeAudio: vi.fn().mockImplementation(async () => {
          if (shouldFail) {
            throw new Error("Temporary transcription failure");
          }
          return {
            text: JSON.stringify({
              language: "fa",
              segments: [
                {
                  start_time: "00:00",
                  end_time: "01:00",
                  text: "آنتی‌بیوتیک‌های بتالاکتام با مهار سنتز دیواره سلولی باکتری‌ها عمل می‌کنند و پنی‌سیلین‌ها و سفالوسپورین‌ها از این خانواده‌اند.",
                },
              ],
            }),
            model: "gemini-2.5-flash",
            provider: "gemini",
          };
        }),
      },
    );

    // Scenario 7: Fail first, then retry via queue
    const failedStatus = await processingService.processDocument(actor, orgId, document.id);
    expect(failedStatus.status).toBe("failed");

    shouldFail = false;
    const queue = new InMemoryGenerationQueue(generationJobStore);
    const retryEnqueue = await processingService.enqueueAudioExtraction(actor, orgId, document.id, queue);
    expect(retryEnqueue.status).toBe("pending_extraction");
    expect(queue.audioJobs).toHaveLength(1);

    const retryWorkerRes = await processGenerationJob(
      {
        id: queue.audioJobs[0].id,
        name: "extract_audio",
        data: queue.audioJobs[0].payload,
        attemptsMade: 0,
        opts: { attempts: 2 },
      } as unknown as Job,
      { generationJobStore, documentProcessingService: processingService },
    );
    expect(retryWorkerRes.status).toBe("extracted");

    // Scenario 9: Generate lesson, flashcards, and quiz from the extracted audio document
    const generationService = new GenerationService(
      generatedContentStore,
      citationStore,
      new MockModelGateway(),
      documentStore,
      documentChunkStore,
      defaultPolicy,
      auditService,
      organizationStore,
      new InMemoryModuleStore(),
      new InMemoryLessonStore(),
      new InMemoryFlashcardStore(),
      new InMemoryQuizStore(),
      new InMemoryQuizQuestionStore(),
      courseStore,
      undefined,
      generationChunkStore,
      generationJobStore,
    );

    const genResult = await generationService.generateForDocument(actor, orgId, document.id, {
      types: ["lesson", "flashcard", "quiz"],
      courseId,
    });

    expect(genResult.contents.length).toBeGreaterThanOrEqual(3);
    const typesGenerated = new Set(genResult.contents.map((c) => c.type));
    expect(typesGenerated.has("lesson")).toBe(true);
    expect(typesGenerated.has("flashcard")).toBe(true);
    expect(typesGenerated.has("quiz")).toBe(true);
  });
});
