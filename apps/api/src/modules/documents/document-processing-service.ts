/**
 * Document processing service.
 *
 * Orchestrates the text extraction pipeline for a single document:
 *   1. Load the uploaded document (metadata + file bytes).
 *   2. Select the extractor by MIME type.
 *   3. Extract text.
 *   4. Chunk into `document_chunks`.
 *   5. Persist chunks and update the document status.
 *
 * Status lifecycle (PR6-3):
 *   uploaded → extracting → extracted
 *   uploaded/extracting → failed   (with error_code + retry_count)
 *
 * Worker readiness:
 *   `processDocument` is the single entry point a BullMQ worker will call
 *   later. It requires no request context, so a worker can invoke it unchanged.
 *   No queues are implemented in this PR.
 *
 * Authorization is delegated to the calling layer (routes/worker), consistent
 * with the existing service pattern.
 */

import {
  type Actor,
  type AuthorizationPolicy,
  type DocumentId,
  type OrganizationId,
  type ResourceContext,
  buildActor,
  DomainError,
  auditDocumentProcessed,
  auditDocumentFailed,
} from "@avana/domain";
import type {
  DocumentRecord,
  DocumentStore,
  DocumentChunkStore,
} from "../learning/learning-store.js";
import type { StorageProvider } from "../storage/storage-provider.js";
import type { AuditService } from "../../observability/audit-service.js";
import type { OrganizationStore } from "../organizations/organization-store.js";
import {
  selectExtractor,
  buildChunks,
  type ExtractionResult,
} from "./extraction/index.js";
import type { AudioTranscriber } from "./extraction/audio-extractor.js";
import type { GenerationQueue } from "../generation/generation-queue.js";
import type { GenerationProgressService } from "../generation/generation-progress-service.js";
import type { GenerationChunkStore } from "../generation/generation-chunk-store.js";
import type { GeneratedContentStore } from "../generation/generation-store.js";

// ---------------------------------------------------------------------------
// Response contract types
// ---------------------------------------------------------------------------

export type DocumentExtractionStatus = {
  document_id: DocumentId;
  organization_id: OrganizationId;
  status: DocumentRecord["status"];
  page_count: number | null;
  chunk_count: number | null;
  error_code: string | null;
  retry_count: number;
  updated_at: string;
};

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export class DocumentProcessingService {
  constructor(
    private readonly store: DocumentStore,
    private readonly chunkStore: DocumentChunkStore,
    private readonly storageProvider: StorageProvider,
    private readonly policy: AuthorizationPolicy,
    private readonly auditService?: AuditService,
    private readonly organizationStore?: OrganizationStore,
    private readonly progressService?: GenerationProgressService,
    private readonly generationChunkStore?: GenerationChunkStore,
    private readonly generatedContentStore?: GeneratedContentStore,
    private readonly systemOrganizationId?: OrganizationId,
    private readonly audioTranscriber?: AudioTranscriber,
  ) {}

  /**
   * Authorize a document processing action within an organization.
   */
  private async authorize(
    actor: Actor,
    organizationId: OrganizationId,
    action: "document:read",
  ): Promise<Actor> {
    if (
      this.organizationStore &&
      typeof this.organizationStore.findById === "function"
    ) {
      const org = await this.organizationStore.findById(organizationId);
      if (!org) {
        throw new DomainError("not_found", "Organization not found");
      }
    }

    const isSystemResource =
      !!this.systemOrganizationId &&
      organizationId === this.systemOrganizationId;

    let memberships = actor.memberships;
    if (
      !memberships &&
      this.organizationStore &&
      typeof this.organizationStore.listMembershipsByUserId === "function"
    ) {
      memberships = await this.organizationStore.listMembershipsByUserId(
        actor.userId,
      );
    } else if (
      !memberships &&
      this.organizationStore &&
      typeof this.organizationStore.findMembership === "function"
    ) {
      const m = await this.organizationStore.findMembership(
        organizationId,
        actor.userId,
      );
      if (m) {
        memberships = [
          {
            organizationId,
            role: m.role as import("@avana/domain").Role,
          },
        ];
      }
    }

    const fullActor = buildActor({
      userId: actor.userId,
      globalRole:
        actor.globalRole ??
        (actor.role === "platform_admin"
          ? "platform_admin"
          : actor.role === "content_worker"
            ? "content_worker"
            : actor.role === "course_editor"
              ? "course_editor"
              : undefined),
      role: actor.role,
      memberships,
    });

    const resourceContext: ResourceContext = {
      organizationId,
      resourceType: "document",
      isSystemResource,
    };

    if (!this.policy.can(fullActor, action, resourceContext)) {
      throw new DomainError("forbidden", "Forbidden");
    }

    return fullActor;
  }

  /**
   * Resolve the document scoped to the organization (non-disclosing 404).
   */
  private async requireDocument(
    organizationId: OrganizationId,
    documentId: DocumentId,
  ): Promise<DocumentRecord> {
    const doc = await this.store.findByIdForOrganization(
      documentId,
      organizationId,
    );
    if (!doc) {
      throw new DomainError("not_found", "Document not found");
    }
    return doc;
  }

  /**
   * Determine whether a document already has a valid, completed extraction persisted.
   * Requires persisted chunks AND either a post-extraction lifecycle status or
   * completed extraction metadata (`pageCount` + `qualityAnalyzedAt`), so partial
   * or interrupted extractions are never falsely treated as complete.
   */
  private hasCompletedExtraction(
    doc: DocumentRecord,
    existingChunks: readonly unknown[],
  ): boolean {
    if (existingChunks.length === 0) {
      return false;
    }

    const isExtractionCompletedStatus =
      doc.status === "extracted" ||
      doc.status === "pending_generation" ||
      doc.status === "generating" ||
      doc.status === "review_pending" ||
      doc.status === "ready";

    if (isExtractionCompletedStatus) {
      return true;
    }

    const hasCompletedExtractionMetadata =
      doc.pageCount !== null &&
      doc.pageCount > 0 &&
      doc.qualityAnalyzedAt !== null;

    return doc.status === "failed" && hasCompletedExtractionMetadata;
  }

  /**
   * Enqueue an audio document for asynchronous transcription and chunking.
   *
   * Idempotent and concurrency-safe:
   * - If the document is already `pending_extraction` or `extracting`, returns current status without enqueueing a duplicate job.
   * - If `!reprocess` and extraction is already completed with existing chunks, returns current status.
   * - Otherwise transitions status to `pending_extraction` and enqueues on the shared BullMQ queue.
   */
  async enqueueAudioExtraction(
    actor: Actor,
    organizationId: OrganizationId,
    documentId: DocumentId,
    queue: GenerationQueue,
    options?: { reprocess?: boolean; requestId?: string },
  ): Promise<DocumentExtractionStatus> {
    await this.authorize(actor, organizationId, "document:read");

    const doc = await this.requireDocument(organizationId, documentId);
    const reprocess = Boolean(options?.reprocess);

    const existingChunks = await this.chunkStore.listByDocument(documentId);

    if (doc.status === "pending_extraction" || doc.status === "extracting") {
      return this.toStatus(doc, existingChunks.length > 0 ? existingChunks.length : null);
    }

    if (!reprocess && this.hasCompletedExtraction(doc, existingChunks)) {
      if (doc.status === "failed") {
        const restored: DocumentRecord = {
          ...doc,
          status: "extracted",
          errorCode: null,
          updatedAt: new Date().toISOString(),
        };
        await this.store.update(restored);
        return this.toStatus(restored, existingChunks.length);
      }
      return this.toStatus(doc, existingChunks.length);
    }

    if (!queue.enqueueAudioExtractionJob) {
      // Fallback to synchronous processing if queue implementation does not support audio jobs.
      return reprocess
        ? this.reprocessDocument(actor, organizationId, documentId)
        : this.processDocument(actor, organizationId, documentId);
    }

    const now = new Date().toISOString();
    const pendingDoc: DocumentRecord = {
      ...doc,
      status: "pending_extraction",
      errorCode: null,
      updatedAt: now,
    };
    await this.store.update(pendingDoc);
    await this.progressService?.startStage(documentId, organizationId, "analysis", 1);

    try {
      await queue.enqueueAudioExtractionJob({
        requestId: options?.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorGlobalRole: actor.globalRole,
        organizationId,
        documentId,
        reprocess,
      });
    } catch (err) {
      const errorCode = this.resolveErrorCode(err);
      const failedDoc: DocumentRecord = {
        ...pendingDoc,
        status: "failed",
        errorCode: errorCode === "extraction_failed" ? "queue_enqueue_failed" : errorCode,
        retryCount: (doc.retryCount ?? 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      await this.store.update(failedDoc);
      await this.progressService?.fail(
        documentId,
        organizationId,
        this.toSafeProgressErrorMessage(errorCode),
      );
      throw err;
    }

    return this.toStatus(pendingDoc, existingChunks.length > 0 ? existingChunks.length : null);
  }

  /**
   * Process a document through the extraction pipeline.
   *
   * This is the worker-ready entry point. It is idempotent with respect to
   * already-extracted documents: re-processing an `extracted` document is a
   * no-op that returns its current status.
   *
   * @param actor          the actor (or worker) triggering processing
   * @param organizationId org scope
   * @param documentId     document to process
   */
  async processDocument(
    actor: Actor,
    organizationId: OrganizationId,
    documentId: DocumentId,
  ): Promise<DocumentExtractionStatus> {
    await this.authorize(actor, organizationId, "document:read");

    const doc = await this.requireDocument(organizationId, documentId);

    // Idempotency: if document has already been extracted, return current status without re-processing
    const existingChunks = await this.chunkStore.listByDocument(documentId);
    if (this.hasCompletedExtraction(doc, existingChunks)) {
      if (doc.status === "failed") {
        const restored: DocumentRecord = {
          ...doc,
          status: "extracted",
          errorCode: null,
          updatedAt: new Date().toISOString(),
        };
        await this.store.update(restored);
        return this.toStatus(restored, existingChunks.length);
      }
      return this.toStatus(doc, existingChunks.length);
    }

    // Prevent concurrent duplicate processing runs
    if (doc.status === "extracting") {
      return this.toStatus(doc, existingChunks.length);
    }

    const now = new Date().toISOString();
    const previousStatus = doc.status;

    // Transition to extracting.
    await this.store.update({ ...doc, status: "extracting", updatedAt: now });
    await this.progressService?.startStage(documentId, organizationId, "analysis", 1);

    try {
      // Load the file bytes.
      const data = await this.storageProvider.read(doc.storageKey);

      // Select + run the extractor.
      const extractor = selectExtractor(doc.mimeType, {
        audioTranscriber: this.audioTranscriber,
      });
      const result: ExtractionResult = await extractor.extract({
        data,
        mimeType: doc.mimeType,
        originalName: doc.originalName,
      });

      // Analyze Quality
      const { QualityAnalyzer } = await import("./extraction/quality-analyzer.js");
      const qualityReport = QualityAnalyzer.analyze(result);

      // Build and persist chunks.
      const chunks = buildChunks(documentId, organizationId, result.pages, 1);

      // Replace prior chunks cleanly.
      await this.chunkStore.deleteByDocument(documentId);
      if (this.generationChunkStore) {
        await this.generationChunkStore.deleteByDocument(documentId, organizationId);
      }
      if (chunks.length > 0) {
        await this.chunkStore.createMany(chunks);
      }

      const updated: DocumentRecord = {
        ...doc,
        status: "extracted",
        pageCount: result.pages.length,
        qualityScore: qualityReport.score,
        qualityLevel: qualityReport.level,
        qualityReport,
        qualityAnalyzedAt: new Date().toISOString(),
        errorCode: null,
        retryCount: 0,
        updatedAt: new Date().toISOString(),
      };
      await this.store.update(updated);
      await this.progressService?.completeStage(documentId, organizationId, "analysis");

      if (this.auditService) {
        await this.auditService.emit([
          auditDocumentProcessed(actor.userId, organizationId, documentId, {
            previousStatus,
            newStatus: "extracted",
            pageCount: updated.pageCount,
            chunkCount: chunks.length,
          }),
        ]);
      }

      return this.toStatus(updated, chunks.length);
    } catch (err) {
      const errorCode = this.resolveErrorCode(err);
      await this.progressService?.fail(
        documentId,
        organizationId,
        this.toSafeProgressErrorMessage(errorCode),
      );
      const failed: DocumentRecord = {
        ...doc,
        status: "failed",
        errorCode,
        retryCount: (doc.retryCount ?? 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      await this.store.update(failed);

      if (this.auditService) {
        await this.auditService.emit([
          auditDocumentFailed(actor.userId, organizationId, documentId, {
            errorCode,
            retryCount: failed.retryCount,
          }),
        ]);
      }

      return this.toStatus(failed, null);
    }
  }

  /**
   * Re-process a document through the extraction pipeline, resetting status and
   * regenerating chunks even if it was previously extracted or failed.
   */
  async reprocessDocument(
    actor: Actor,
    organizationId: OrganizationId,
    documentId: DocumentId,
  ): Promise<DocumentExtractionStatus> {
    await this.authorize(actor, organizationId, "document:read");

    const doc = await this.requireDocument(organizationId, documentId);

    // Prevent concurrent duplicate reprocessing runs
    if (doc.status === "extracting") {
      const existingChunks = await this.chunkStore.listByDocument(documentId);
      return this.toStatus(doc, existingChunks.length > 0 ? existingChunks.length : null);
    }

    const now = new Date().toISOString();
    const previousStatus = doc.status;

    // Transition to extracting.
    await this.store.update({ ...doc, status: "extracting", updatedAt: now });

    try {
      // Load the file bytes.
      const data = await this.storageProvider.read(doc.storageKey);

      // Select + run the extractor.
      const extractor = selectExtractor(doc.mimeType, {
        audioTranscriber: this.audioTranscriber,
      });
      const result: ExtractionResult = await extractor.extract({
        data,
        mimeType: doc.mimeType,
        originalName: doc.originalName,
      });

      // Analyze Quality
      const { QualityAnalyzer } = await import("./extraction/quality-analyzer.js");
      const qualityReport = QualityAnalyzer.analyze(result);

      // Build and persist chunks.
      const chunks = buildChunks(documentId, organizationId, result.pages, 1);

      // Replace prior chunks cleanly.
      await this.chunkStore.deleteByDocument(documentId);
      if (this.generationChunkStore) {
        await this.generationChunkStore.deleteByDocument(documentId, organizationId);
      }
      if (this.generatedContentStore) {
        await this.generatedContentStore.deleteDraftsByDocument(documentId, organizationId);
      }
      if (chunks.length > 0) {
        await this.chunkStore.createMany(chunks);
      }

      const updated: DocumentRecord = {
        ...doc,
        status: "extracted",
        pageCount: result.pages.length,
        qualityScore: qualityReport.score,
        qualityLevel: qualityReport.level,
        qualityReport,
        qualityAnalyzedAt: new Date().toISOString(),
        errorCode: null,
        retryCount: 0,
        updatedAt: new Date().toISOString(),
      };
      await this.store.update(updated);

      if (this.auditService) {
        await this.auditService.emit([
          auditDocumentProcessed(actor.userId, organizationId, documentId, {
            previousStatus,
            newStatus: "extracted",
            pageCount: updated.pageCount,
            chunkCount: chunks.length,
          }),
        ]);
      }

      return this.toStatus(updated, chunks.length);
    } catch (err) {
      const errorCode = this.resolveErrorCode(err);
      const failed: DocumentRecord = {
        ...doc,
        status: "failed",
        errorCode,
        retryCount: (doc.retryCount ?? 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      await this.store.update(failed);

      if (this.auditService) {
        await this.auditService.emit([
          auditDocumentFailed(actor.userId, organizationId, documentId, {
            errorCode,
            retryCount: failed.retryCount,
          }),
        ]);
      }

      return this.toStatus(failed, null);
    }
  }

  /**
   * Get the current extraction status for a document.
   */
  async getExtractionStatus(
    actor: Actor,
    organizationId: OrganizationId,
    documentId: DocumentId,
  ): Promise<DocumentExtractionStatus> {
    await this.authorize(actor, organizationId, "document:read");
    const doc = await this.requireDocument(organizationId, documentId);
    const shouldCountChunks =
      doc.status === "extracted" ||
      doc.status === "pending_generation" ||
      doc.status === "generating" ||
      doc.status === "review_pending" ||
      doc.status === "ready" ||
      doc.status === "failed";
    const chunkCount = shouldCountChunks
      ? (await this.chunkStore.listByDocument(documentId)).length
      : null;
    return this.toStatus(doc, chunkCount);
  }

  private toSafeProgressErrorMessage(errorCode: string): string {
    switch (errorCode) {
      case "AI_SERVICE_TEMPORARILY_UNAVAILABLE":
        return "سرویس هوش مصنوعی موقتاً در دسترس نیست. لطفاً چند دقیقه دیگر دوباره تلاش کنید.";
      case "rate_limit_exceeded":
        return "تعداد درخواست‌ها به سرویس هوش مصنوعی موقتاً به سقف مجاز رسیده است. لطفاً کمی بعد دوباره تلاش کنید.";
      case "timeout":
        return "زمان پردازش هوش مصنوعی بیش از حد طول کشید. لطفاً دوباره تلاش کنید.";
      case "service_unavailable":
        return "سرویس هوش مصنوعی موقتاً در دسترس نیست. لطفاً دوباره تلاش کنید.";
      default:
        return "پردازش و استخراج محتوای فایل با خطا مواجه شد. لطفاً دوباره تلاش کنید.";
    }
  }

  /**
   * Map an error to a stable error code.
   */
  private resolveErrorCode(err: unknown): string {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      typeof (err as { code: unknown }).code === "string"
    ) {
      return (err as { code: string }).code;
    }
    return "extraction_failed";
  }

  private toStatus(
    doc: DocumentRecord,
    chunkCount: number | null,
  ): DocumentExtractionStatus {
    return {
      document_id: doc.id,
      organization_id: doc.organizationId,
      status: doc.status,
      page_count: doc.pageCount,
      chunk_count: chunkCount,
      error_code: doc.errorCode,
      retry_count: doc.retryCount,
      updated_at: doc.updatedAt,
    };
  }
}
