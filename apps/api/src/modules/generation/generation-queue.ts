/**
 * Generation queue abstraction (PR6-5).
 *
 * Decouples the API route layer from the job-queue implementation (BullMQ).
 * The route layer depends only on this interface; the concrete BullMQ-backed
 * implementation is wired at the composition root.
 *
 * Design goals:
 * - The queue enqueues a job and persists a `generation_jobs` row so the
 *   lifecycle is tracked even before (or without) BullMQ processing.
 * - The job payload carries the actor, org scope, document, requested types,
 *   prompt version, and idempotency key. No raw chunk text is ever stored in
 *   the queue payload.
 * - The worker calls the existing `GenerationService.generateForDocument`
 *   unchanged (no duplication of generation logic).
 */

import type {
  Actor,
  CourseId,
  DocumentId,
  GenerationJobId,
  OrganizationId,
  QuestionPatternId,
  SourcePackRole,
} from "@avana/domain";
import type { GeneratedContentType } from "@avana/domain";
import type { GenerationJobStore } from "./generation-jobs-store.js";
import type { GenerationService } from "./generation-service.js";

/**
 * /**
 * Execution context for generation jobs (Admin vs Public).
 * - admin: strictly Gemini only (zero DeepSeek fallback).
 * - public: user-facing generation via OpenRouter / DeepSeek.
 */
export type GenerationContext = "admin" | "public";

/**
 * Payload handed to the queue for a generation job.
 */
export type GenerationJobPayload = {
  jobId?: GenerationJobId;
  requestId?: string;
  actorUserId: Actor["userId"];
  actorRole: Actor["role"];
  organizationId: OrganizationId;
  documentId: DocumentId;
  courseId: CourseId;
  types: GeneratedContentType[];
  promptVersion?: string;
  generationKey?: string;
  force?: boolean;
  generationContext?: GenerationContext;
  sources?: Array<{
    documentId: DocumentId;
    order: number;
    role?: SourcePackRole;
  }>;
  questionPatternId?: QuestionPatternId | null;
  questionPatternVersion?: number | null;
  questionPatternIds?: QuestionPatternId[] | null;
};

/**
 * Payload handed to the queue for background audio transcription & chunking.
 */
export type AudioExtractionJobPayload = {
  jobId?: string;
  requestId?: string;
  actorUserId: Actor["userId"];
  actorRole: Actor["role"];
  actorGlobalRole?: Actor["globalRole"];
  organizationId: OrganizationId;
  documentId: DocumentId;
  reprocess?: boolean;
};

/**
 * Result of enqueueing a generation job.
 */
export type EnqueueGenerationResult = {
  generationJobId: GenerationJobId;
  /** The queue implementation's job id (e.g. BullMQ job id). */
  jobId: string | null;
  status: "queued" | "running" | "succeeded" | "failed";
};

/**
 * Queue abstraction used by the API to submit generation work.
 */
export interface GenerationQueue {
  /**
   * Persist a `generation_jobs` row and enqueue the job for async processing.
   * Returns the job id the client can poll.
   */
  enqueueGenerationJob(
    payload: GenerationJobPayload,
  ): Promise<EnqueueGenerationResult>;

  /**
   * Enqueue an audio document for background transcription & chunking.
   */
  enqueueAudioExtractionJob?(
    payload: AudioExtractionJobPayload,
  ): Promise<{ jobId: string; status: "pending_extraction" }>;
}

/**
 * A local in-memory queue used for tests and local development without Redis.
 *
 * Persists the generation_jobs row (via the store) and executes generation
 * asynchronously via GenerationService when provided.
 */
export class InMemoryGenerationQueue implements GenerationQueue {
  private generationService?: GenerationService;
  private adminGenerationService?: GenerationService;
  private userGenerationService?: GenerationService;
  private audioExtractionHandler?: (payload: AudioExtractionJobPayload) => Promise<void>;

  public readonly jobs: Array<{ id: GenerationJobId; payload: GenerationJobPayload }> = [];
  public readonly audioJobs: Array<{ id: string; payload: AudioExtractionJobPayload }> = [];

  constructor(
    private readonly jobStore?: GenerationJobStore,
    generationServiceOrDeps?:
      | GenerationService
      | {
          adminGenerationService?: GenerationService;
          userGenerationService?: GenerationService;
          generationService?: GenerationService;
        },
  ) {
    if (generationServiceOrDeps) {
      if ("generateForDocument" in generationServiceOrDeps) {
        this.generationService = generationServiceOrDeps;
      } else {
        this.adminGenerationService = generationServiceOrDeps.adminGenerationService;
        this.userGenerationService = generationServiceOrDeps.userGenerationService;
        this.generationService = generationServiceOrDeps.generationService;
      }
    }
  }

  setGenerationService(service: GenerationService): void {
    this.generationService = service;
  }

  setAdminGenerationService(service: GenerationService): void {
    this.adminGenerationService = service;
  }

  setUserGenerationService(service: GenerationService): void {
    this.userGenerationService = service;
  }

  setAudioExtractionHandler(
    handler: (payload: AudioExtractionJobPayload) => Promise<void>,
  ): void {
    this.audioExtractionHandler = handler;
  }

  async enqueueAudioExtractionJob(
    payload: AudioExtractionJobPayload,
  ): Promise<{ jobId: string; status: "pending_extraction" }> {
    const jobId = payload.jobId ?? `extract-audio:${payload.documentId}`;
    this.audioJobs.push({ id: jobId, payload });
    if (this.audioExtractionHandler) {
      const handler = this.audioExtractionHandler;
      setTimeout(() => {
        void handler(payload).catch(() => {});
      }, 10);
    }
    return { jobId, status: "pending_extraction" };
  }

  async enqueueGenerationJob(
    payload: GenerationJobPayload,
  ): Promise<EnqueueGenerationResult> {
    const now = new Date().toISOString();
    const jobId = payload.jobId ?? this.newJobId();
    this.jobs.push({ id: jobId, payload });
    const record = {
      id: jobId,
      organizationId: payload.organizationId,
      documentId: payload.documentId,
      courseId: payload.courseId,
      type: payload.types.join(","),
      status: "queued" as const,
      generationKey: payload.generationKey ?? null,
      jobId: null,
      attempts: 0,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      completedAt: null,
      deletedAt: null,
      questionPatternId: payload.questionPatternId ?? null,
      questionPatternVersion: payload.questionPatternVersion ?? null,
    };
    if (this.jobStore) {
      await this.jobStore.create(record as never);

      if (payload.sources && payload.sources.length > 0 && this.jobStore.addSources) {
        await this.jobStore.addSources(
          payload.sources.map((s) => ({
            id: crypto.randomUUID(),
            generationJobId: jobId,
            documentId: s.documentId,
            role: s.role ?? (s.order === 0 ? "primary_notes" : "supplementary_reference"),
            orderIndex: s.order,
            createdAt: now,
          })),
        );
      }
    }

    const isActorAdmin =
      payload.actorRole === "platform_admin" ||
      payload.actorRole === "organization_admin" ||
      payload.actorRole === "course_editor";
    const effectiveContext: GenerationContext =
      payload.generationContext ?? (isActorAdmin ? "admin" : "public");

    const targetService =
      effectiveContext === "admin"
        ? (this.adminGenerationService ?? this.generationService)
        : (this.userGenerationService ?? this.generationService);

    if (targetService) {
      const service = targetService;
      const jobStore = this.jobStore;
      setTimeout(async () => {
        try {
          const currentJob = jobStore
            ? await jobStore.findByIdForOrganization(
                record.id,
                payload.organizationId,
              )
            : undefined;
          if (
            currentJob &&
            (currentJob.status === "stopped" ||
              currentJob.status === "stopping" ||
              currentJob.status === "deleted" ||
              currentJob.status === "deleting")
          ) {
            return;
          }

          const startedAt = new Date().toISOString();
          if (jobStore) {
            await jobStore.update({
              ...record,
              status: "running",
              attempts: 1,
              startedAt,
              updatedAt: startedAt,
            });
          }

          await service.generateForDocument(
            {
              userId: payload.actorUserId,
              role: payload.actorRole,
            },
            payload.organizationId,
            payload.documentId,
            {
              types: payload.types,
              promptVersion: payload.promptVersion,
              generationKey: payload.generationKey,
              force: payload.force,
              courseId: payload.courseId,
              jobId: record.id,
              generationContext: effectiveContext,
              sources: payload.sources,
              questionPatternId: payload.questionPatternId,
              questionPatternVersion: payload.questionPatternVersion,
              questionPatternIds: payload.questionPatternIds,
            },
          );

          const finalJob = jobStore
            ? await jobStore.findByIdForOrganization(
                record.id,
                payload.organizationId,
              )
            : undefined;
          if (
            finalJob &&
            (finalJob.status === "stopped" ||
              finalJob.status === "stopping" ||
              finalJob.status === "deleted" ||
              finalJob.status === "deleting")
          ) {
            return;
          }

          const completedAt = new Date().toISOString();
          if (jobStore) {
            await jobStore.update({
              ...record,
              status: "succeeded",
              attempts: 1,
              startedAt,
              completedAt,
              updatedAt: completedAt,
            });
          }
        } catch (err: unknown) {
          const finalJob = jobStore
            ? await jobStore.findByIdForOrganization(
                record.id,
                payload.organizationId,
              )
            : undefined;
          if (
            finalJob &&
            (finalJob.status === "stopped" ||
              finalJob.status === "stopping" ||
              finalJob.status === "deleted" ||
              finalJob.status === "deleting")
          ) {
            return;
          }

          const failedAt = new Date().toISOString();
          const errorCode =
            err && typeof err === "object" && "code" in err && typeof (err as { code: unknown }).code === "string"
              ? (err as { code: string }).code
              : "generation_failed";
          const errorMessage = err instanceof Error ? err.message : String(err);
          if (jobStore) {
            await jobStore.update({
              ...record,
              status: "failed",
              attempts: 1,
              errorCode,
              errorMessage,
              updatedAt: failedAt,
            });
          }
        }
      }, 50);
    }

    return {
      generationJobId: record.id,
      jobId: null,
      status: "queued",
    };
  }

  private newJobId(): GenerationJobId {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
      return crypto.randomUUID() as GenerationJobId;
    }
    // Fallback for environments without global crypto.randomUUID.
    return `job-${Date.now()}-${Math.random().toString(36).slice(2)}` as unknown as GenerationJobId;
  }
}
