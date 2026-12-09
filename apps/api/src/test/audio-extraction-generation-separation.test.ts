import { describe, expect, it, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import {
  defaultPolicy,
  DomainError,
  type Actor,
  type CourseId,
  type DocumentId,
  type OrganizationId,
  type UserId,
} from "@avana/domain";
import {
  InMemoryDocumentStore,
  InMemoryDocumentChunkStore,
} from "../modules/learning/test/in-memory-stores.js";
import { InMemoryOrganizationStore } from "../modules/organizations/test/in-memory-stores.js";
import {
  InMemoryGeneratedContentStore,
  InMemoryGeneratedContentCitationStore,
  InMemoryGenerationJobStore,
  InMemoryGenerationChunkStore,
} from "../modules/generation/test/in-memory-stores.js";
import { InMemoryGenerationProgressStore } from "../modules/generation/generation-progress-store.js";
import { InMemoryAuditStore } from "../observability/test/in-memory-stores.js";
import { AuditService } from "../observability/audit-service.js";
import { LocalStorageProvider } from "../modules/storage/index.js";
import { DocumentProcessingService } from "../modules/documents/document-processing-service.js";
import type { AudioTranscriber } from "../modules/documents/extraction/audio-extractor.js";
import { InMemoryGenerationQueue } from "../modules/generation/generation-queue.js";
import { GenerationService } from "../modules/generation/generation-service.js";
import { MockModelGateway } from "../modules/generation/gateway/mock.js";
import { GenerationRecoveryService } from "../modules/generation/generation-recovery-service.js";
import { GenerationProgressService } from "../modules/generation/generation-progress-service.js";

describe("Audio Extraction & Lesson Generation Lifecycle Separation", () => {
  let orgId: OrganizationId;
  let userId: UserId;
  let courseId: CourseId;
  let actor: Actor;
  let storageDir: string;
  let storageProvider: LocalStorageProvider;
  let documentStore: InMemoryDocumentStore;
  let chunkStore: InMemoryDocumentChunkStore;
  let organizationStore: InMemoryOrganizationStore;
  let generationJobStore: InMemoryGenerationJobStore;
  let generationChunkStore: InMemoryGenerationChunkStore;
  let contentStore: InMemoryGeneratedContentStore;
  let citationStore: InMemoryGeneratedContentCitationStore;
  let progressStore: InMemoryGenerationProgressStore;
  let progressService: GenerationProgressService;
  let auditService: AuditService;

  beforeEach(async () => {
    orgId = randomUUID() as OrganizationId;
    userId = randomUUID() as UserId;
    courseId = randomUUID() as CourseId;
    actor = { userId, role: "organization_admin" };
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), "avana-sep-test-"));
    storageProvider = new LocalStorageProvider(storageDir);
    documentStore = new InMemoryDocumentStore();
    chunkStore = new InMemoryDocumentChunkStore();
    organizationStore = new InMemoryOrganizationStore();
    generationJobStore = new InMemoryGenerationJobStore();
    generationChunkStore = new InMemoryGenerationChunkStore();
    contentStore = new InMemoryGeneratedContentStore();
    citationStore = new InMemoryGeneratedContentCitationStore();
    progressStore = new InMemoryGenerationProgressStore();
    progressService = new GenerationProgressService(progressStore);
    auditService = new AuditService(new InMemoryAuditStore());

    organizationStore.addOrganization({
      id: orgId,
      name: "Test Org",
      slug: `org-${orgId.slice(0, 8)}`,
      status: "active",
      plan: "pro",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    organizationStore.addMembership({
      id: randomUUID(),
      organizationId: orgId,
      userId,
      role: "organization_admin",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  });

  async function createAudioDocument(docId: DocumentId) {
    const storageKey = `org/${orgId}/${docId}/lecture.m4a`;
    await storageProvider.save({ storageKey, data: Buffer.from("fake-m4a-audio-bytes") });
    const now = new Date().toISOString();
    await documentStore.create({
      id: docId,
      organizationId: orgId,
      courseId,
      ownerUserId: userId,
      originalName: "lecture.m4a",
      mimeType: "audio/x-m4a",
      sizeBytes: 2048,
      sha256: "a".repeat(64),
      storageKey,
      pageCount: null,
      status: "uploaded",
      errorCode: null,
      retryCount: 0,
      qualityScore: null,
      qualityLevel: null,
      qualityReport: null,
      qualityAnalyzedAt: null,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  function createMockTranscriber(spy?: ReturnType<typeof vi.fn>): AudioTranscriber {
    return {
      transcribeAudio: async (req) => {
        spy?.(req);
        return {
          text: JSON.stringify({
            language: "fa",
            segments: [
              { start_time: "00:00", end_time: "00:10", text: "بخش اول تدریس فارماکولوژی بالینی" },
              { start_time: "00:10", end_time: "00:25", text: "بخش دوم درباره مکانیسم اثر داروها" },
            ],
          }),
          model: "gemini-2.5-flash",
          inputTokens: 100,
          outputTokens: 50,
          latencyMs: 10,
        };
      },
    };
  }

  it("1-3, 5-6: audio extraction persists chunks, generation start/fail preserves extracted status, and retry uses existing chunks without re-transcribing", async () => {
    const docId = randomUUID() as DocumentId;
    await createAudioDocument(docId);

    const transcribeSpy = vi.fn();
    const processingService = new DocumentProcessingService(
      documentStore,
      chunkStore,
      storageProvider,
      defaultPolicy,
      auditService,
      organizationStore,
      progressService,
      generationChunkStore,
      contentStore,
      undefined,
      createMockTranscriber(transcribeSpy),
    );

    // 1. Extract audio -> transcript stored in document_chunks
    const extractResult = await processingService.processDocument(actor, orgId, docId);
    expect(extractResult.status).toBe("extracted");
    expect(extractResult.chunk_count).toBe(2);
    expect(transcribeSpy).toHaveBeenCalledTimes(1);

    const savedChunks = await chunkStore.listByDocument(docId);
    expect(savedChunks).toHaveLength(2);

    // 2 & 3. Start generation and fail mid-way -> document status stays "extracted", chunks preserved
    const statusAtStart: string[] = [];
    const failingGateway = {
      provider: "mock" as const,
      complete: async () => {
        const current = await documentStore.findByIdForOrganization(docId, orgId);
        if (current) statusAtStart.push(current.status);
        throw new DomainError("service_unavailable", "Upstream 503");
      },
    };

    const failingGenService = new GenerationService(
      contentStore,
      citationStore,
      failingGateway,
      documentStore,
      chunkStore,
      defaultPolicy,
      auditService,
      undefined,
      undefined,
      progressService,
    );

    await expect(
      failingGenService.generateForDocument(actor, orgId, docId, { types: ["lesson"] }),
    ).rejects.toMatchObject({ code: "service_unavailable" });

    expect(statusAtStart[0]).toBe("extracted");
    const docAfterFail = await documentStore.findByIdForOrganization(docId, orgId);
    expect(docAfterFail?.status).toBe("extracted");
    expect(docAfterFail?.errorCode).toBeNull();
    expect(await chunkStore.listByDocument(docId)).toHaveLength(2);

    // 5 & 6. Retry generation -> uses existing document_chunks and never calls transcribeAudio again
    const workingGateway = new MockModelGateway();
    const workingGenService = new GenerationService(
      contentStore,
      citationStore,
      workingGateway,
      documentStore,
      chunkStore,
      defaultPolicy,
      auditService,
      undefined,
      undefined,
      progressService,
    );

    const retryResult = await workingGenService.generateForDocument(actor, orgId, docId, {
      types: ["lesson"],
    });
    expect(retryResult.contents.length).toBeGreaterThan(0);
    expect(transcribeSpy).toHaveBeenCalledTimes(1);
  });

  it("7 & 8: skips re-extraction when valid transcript exists without reprocess, and allows explicit reprocess=true", async () => {
    const docId = randomUUID() as DocumentId;
    await createAudioDocument(docId);

    const transcribeSpy = vi.fn();
    const processingService = new DocumentProcessingService(
      documentStore,
      chunkStore,
      storageProvider,
      defaultPolicy,
      auditService,
      organizationStore,
      progressService,
      generationChunkStore,
      contentStore,
      undefined,
      createMockTranscriber(transcribeSpy),
    );

    await processingService.processDocument(actor, orgId, docId);
    expect(transcribeSpy).toHaveBeenCalledTimes(1);

    // Simulate legacy corrupted status "failed" even though valid extraction metadata + chunks exist
    const doc = (await documentStore.findByIdForOrganization(docId, orgId))!;
    await documentStore.update({ ...doc, status: "failed", errorCode: "service_unavailable" });

    const queue = new InMemoryGenerationQueue();
    const enqueueSpy = vi.spyOn(queue, "enqueueAudioExtractionJob");

    // 7. enqueueAudioExtraction & processDocument without reprocess -> no re-extraction, restores extracted
    const enqResult = await processingService.enqueueAudioExtraction(actor, orgId, docId, queue);
    expect(enqResult.status).toBe("extracted");
    expect(enqueueSpy).not.toHaveBeenCalled();

    const procResult = await processingService.processDocument(actor, orgId, docId);
    expect(procResult.status).toBe("extracted");
    expect(transcribeSpy).toHaveBeenCalledTimes(1);

    // 8. Explicit reprocess=true -> runs extraction again
    const reprocessResult = await processingService.reprocessDocument(actor, orgId, docId);
    expect(reprocessResult.status).toBe("extracted");
    expect(transcribeSpy).toHaveBeenCalledTimes(2);
  });

  it("9: non-audio document extraction and generation continue to work without regression", async () => {
    const docId = randomUUID() as DocumentId;
    const storageKey = `org/${orgId}/${docId}/notes.txt`;
    await storageProvider.save({ storageKey, data: Buffer.from("فارماکولوژی بالینی و اصول درمان آنتی‌بیوتیکی در عفونت‌های تنفسی.") });
    const now = new Date().toISOString();
    await documentStore.create({
      id: docId,
      organizationId: orgId,
      courseId,
      ownerUserId: userId,
      originalName: "notes.txt",
      mimeType: "text/plain",
      sizeBytes: 128,
      sha256: "b".repeat(64),
      storageKey,
      pageCount: null,
      status: "uploaded",
      errorCode: null,
      retryCount: 0,
      qualityScore: null,
      qualityLevel: null,
      qualityReport: null,
      qualityAnalyzedAt: null,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    const processingService = new DocumentProcessingService(
      documentStore,
      chunkStore,
      storageProvider,
      defaultPolicy,
      auditService,
      organizationStore,
      progressService,
    );

    const extractRes = await processingService.processDocument(actor, orgId, docId);
    expect(extractRes.status).toBe("extracted");

    const genService = new GenerationService(
      contentStore,
      citationStore,
      new MockModelGateway(),
      documentStore,
      chunkStore,
      defaultPolicy,
      auditService,
      undefined,
      undefined,
      progressService,
    );
    const genRes = await genService.generateForDocument(actor, orgId, docId, { types: ["lesson"] });
    expect(genRes.document_status).toBe("review_pending");
    expect(genRes.contents.length).toBeGreaterThan(0);
  });

  it("10: generation recovery timeout restores extracted status and never marks document failed", async () => {
    const docId = randomUUID() as DocumentId;
    await createAudioDocument(docId);

    const processingService = new DocumentProcessingService(
      documentStore,
      chunkStore,
      storageProvider,
      defaultPolicy,
      auditService,
      organizationStore,
      progressService,
      generationChunkStore,
      contentStore,
      undefined,
      createMockTranscriber(),
    );
    await processingService.processDocument(actor, orgId, docId);

    // Simulate document stuck in "generating" (e.g. from async route reservation) with expired job
    const staleAt = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    const doc = (await documentStore.findByIdForOrganization(docId, orgId))!;
    await documentStore.update({ ...doc, status: "generating", updatedAt: staleAt });

    const jobId = randomUUID() as import("@avana/domain").GenerationJobId;
    await generationJobStore.create({
      id: jobId,
      organizationId: orgId,
      documentId: docId,
      courseId,
      type: "lesson",
      status: "running",
      generationKey: `key-${jobId}`,
      attempts: 1,
      errorCode: null,
      errorMessage: null,
      startedAt: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
      completedAt: null,
      heartbeatAt: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
      leaseExpiresAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
      createdAt: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
      updatedAt: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
    });

    const recoveryService = new GenerationRecoveryService(
      null as never,
      undefined as never,
      documentStore,
      contentStore,
      chunkStore,
      generationJobStore,
      generationChunkStore,
      auditService,
      progressStore,
    );

    const rec = await recoveryService.reconcileStaleDocument(orgId, docId, { maxAgeMs: 60_000 });
    expect(rec.recovered).toBe(true);
    expect(rec.newStatus).toBe("extracted");

    const afterRec = await documentStore.findByIdForOrganization(docId, orgId);
    expect(afterRec?.status).toBe("extracted");
    expect(await chunkStore.listByDocument(docId)).toHaveLength(2);
  });
});
