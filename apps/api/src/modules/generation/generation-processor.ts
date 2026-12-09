/**
 * Generation job processor.
 *
 * Consumes `content_generate` jobs from the BullMQ queue and calls the
 * existing worker-ready `GenerationService.generateForDocument` unchanged —
 * there is no duplication of generation logic. The processor is responsible
 * only for job lifecycle accounting:
 *
 *   queued → running → succeeded
 *                   ↘ failed   (with error_code/message + attempts)
 *
 * Idempotency:
 *  - The job id is the same as the `generation_jobs` row id (set by the
 *    producer via BullMQ's `jobId` option), so a redelivered job targets the
 *    same DB row.
 *  - `GenerationService` re-authorizes and enforces `generation_key`
 *    idempotency, so a duplicated draft is never created.
 *
 * On failure the processor rethrows so BullMQ applies its retry/backoff
 * policy; the row is marked `failed` (with the current attempt count) and a
 * `generation.failed` audit event is emitted by the service.
 */

import { Worker, type Job } from "bullmq";
import {
  DomainError,
  normalizeRequestedContentTypes,
  type Actor,
  type CourseId,
  type DocumentId,
  type GenerationJobId,
  type OrganizationId,
} from "@avana/domain";
import {
  GenerationService,
  GenerationStoppedError,
  GenerationDeletedError,
} from "./generation-service.js";
import type { GenerationJobStore } from "./generation-jobs-store.js";
import type {
  GenerationJobPayload,
  AudioExtractionJobPayload,
  GenerationContext,
} from "./generation-queue.js";
import type { DocumentProcessingService } from "../documents/document-processing-service.js";
import type { GenerationProgressService } from "./generation-progress-service.js";
import type { WalletService } from "../wallet/wallet-service.js";
import type { WalletStore } from "../wallet/wallet-store.js";
import { refundGenerationJobDebit } from "./generation-refund-helper.js";
import { sanitizeText } from "../../utils/sanitize-text.js";

export type GenerationProcessorDeps = {
  generationService?: GenerationService;
  adminGenerationService?: GenerationService;
  userGenerationService?: GenerationService;
  generationJobStore: GenerationJobStore;
  generationProgressService?: GenerationProgressService;
  walletService?: WalletService;
  walletStore?: WalletStore;
  documentProcessingService?: DocumentProcessingService;
};

/**
 * Read the BullMQ job payload as a GenerationJobPayload.
 */
function toPayload(job: Job): GenerationJobPayload {
  const data = job.data as Record<string, unknown>;
  return {
    actorUserId: data.actorUserId as Actor["userId"],
    actorRole: data.actorRole as Actor["role"],
    organizationId: data.organizationId as OrganizationId,
    documentId: data.documentId as DocumentId,
    courseId: data.courseId as CourseId,
    types: normalizeRequestedContentTypes(data.types as string[] | string | undefined) ?? [],
    promptVersion:
      typeof data.promptVersion === "string" ? data.promptVersion : undefined,
    generationKey:
      typeof data.generationKey === "string" ? data.generationKey : undefined,
    force: typeof data.force === "boolean" ? data.force : undefined,
    generationContext:
      data.generationContext === "admin" || data.generationContext === "public"
        ? (data.generationContext as GenerationContext)
        : undefined,
    sources: data.sources as GenerationJobPayload["sources"],
    questionPatternId:
      typeof data.questionPatternId === "string"
        ? (data.questionPatternId as import("@avana/domain").QuestionPatternId)
        : undefined,
    questionPatternVersion:
      typeof data.questionPatternVersion === "number"
        ? data.questionPatternVersion
        : undefined,
    questionPatternIds:
      Array.isArray(data.questionPatternIds)
        ? (data.questionPatternIds as import("@avana/domain").QuestionPatternId[])
        : undefined,
  };
}

/**
 * Build the actor the service authorizes with. The service's policy layer
 * re-authorizes `content:generate` using the actor's role; ownership scoping
 * is preserved because the document is resolved org-scoped.
 */
function toActor(payload: GenerationJobPayload): Actor {
  return {
    userId: payload.actorUserId,
    role: payload.actorRole,
    globalRole:
      payload.actorRole === "course_editor"
        ? "course_editor"
        : payload.actorRole === "platform_admin"
          ? "platform_admin"
          : undefined,
  };
}

/**
 * Mark a job row as running (started_at set, status running, lease acquired).
 */
async function markRunning(
  jobStore: GenerationJobStore,
  jobId: GenerationJobId,
  payload: GenerationJobPayload,
): Promise<{ leaseExpiresAt: string }> {
  const existing = await jobStore.findByIdForOrganization(
    jobId,
    payload.organizationId,
  );
  const now = new Date().toISOString();
  const leaseExpiresAt = new Date(Date.now() + 600_000).toISOString();

  if (existing) {
    if (
      existing.status === "stopped" ||
      existing.status === "stopping" ||
      existing.status === "deleting" ||
      existing.status === "deleted"
    ) {
      return { leaseExpiresAt: existing.leaseExpiresAt ?? now };
    }
    await jobStore.update({
      ...existing,
      status: "running",
      attempts: existing.attempts + 1,
      startedAt: existing.startedAt ?? now,
      heartbeatAt: now,
      leaseExpiresAt,
      updatedAt: now,
    });
  }

  return { leaseExpiresAt };
}

/**
 * Mark a job row as succeeded (completed_at set, status succeeded, lease cleared).
 */
async function markSucceeded(
  jobStore: GenerationJobStore,
  jobId: GenerationJobId,
  payload: GenerationJobPayload,
): Promise<void> {
  const existing = await jobStore.findByIdForOrganization(
    jobId,
    payload.organizationId,
  );
  if (
    !existing ||
    existing.status === "stopped" ||
    existing.status === "stopping" ||
    existing.status === "deleting" ||
    existing.status === "deleted"
  ) {
    return;
  }

  const now = new Date().toISOString();
  await jobStore.update({
    ...existing,
    status: "succeeded",
    errorCode: null,
    errorMessage: null,
    leaseExpiresAt: null,
    completedAt: now,
    updatedAt: now,
  });
}

/**
 * Mark a job row as failed (completed_at set, status failed, error captured, lease cleared).
 */
async function markFailed(
  jobStore: GenerationJobStore,
  jobId: GenerationJobId,
  payload: GenerationJobPayload,
  err: unknown,
): Promise<{ errorCode: string; errorMessage: string }> {
  const existing = await jobStore.findByIdForOrganization(
    jobId,
    payload.organizationId,
  );
  const now = new Date().toISOString();
  const errorCode = resolveErrorCode(err);
  const rawErrorMessage = err instanceof Error ? err.message : String(err);
  const errorMessage = sanitizeText(rawErrorMessage);

  if (
    existing &&
    existing.status !== "stopped" &&
    existing.status !== "stopping" &&
    existing.status !== "deleting" &&
    existing.status !== "deleted"
  ) {
    await jobStore.update({
      ...existing,
      status: "failed",
      errorCode,
      errorMessage,
      leaseExpiresAt: null,
      completedAt: now,
      updatedAt: now,
    });
  }

  return { errorCode, errorMessage };
}

/**
 * Resolve a stable error code from an unknown error.
 */
function resolveErrorCode(err: unknown): string {
  if (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    typeof (err as { code: unknown }).code === "string"
  ) {
    return (err as { code: string }).code;
  }
  if (err instanceof Error) {
    const lower = err.message.toLowerCase();
    if (lower.includes("timeout") || lower.includes("timed out")) return "timeout";
    if (lower.includes("rate limit") || lower.includes("429")) return "rate_limit_exceeded";
    if (lower.includes("quota") || lower.includes("resource_exhausted")) return "quota_exhausted";
    if (lower.includes("unauthorized") || lower.includes("401")) return "unauthorized";
    if (lower.includes("forbidden") || lower.includes("403")) return "forbidden";
    if (lower.includes("service unavailable") || lower.includes("503")) return "service_unavailable";
  }
  return "generation_failed";
}

/**
 * Helper to atomically refund a generation debit if one exists for the given job.
 */
async function refundGenerationDebit(
  deps: GenerationProcessorDeps,
  jobId: GenerationJobId,
  payload: GenerationJobPayload,
  reason: string,
): Promise<void> {
  await refundGenerationJobDebit({
    walletService: deps.walletService,
    walletStore: deps.walletStore,
    jobId,
    actorUserId: payload.actorUserId,
    documentId: payload.documentId,
    organizationId: payload.organizationId,
    reason,
  });
}

const NON_RETRYABLE_AUDIO_ERROR_CODES = new Set([
  "empty_audio",
  "unsupported_mime",
  "audio_transcriber_unavailable",
  "empty_transcript",
  "invalid_transcript_json",
]);

/**
 * Process a background audio transcription & chunking job.
 */
export async function processAudioExtractionJob(
  job: Job,
  deps: GenerationProcessorDeps,
): Promise<{ document_id: DocumentId; status: string }> {
  const data = job.data as Partial<AudioExtractionJobPayload>;
  if (!deps.documentProcessingService) {
    throw new DomainError(
      "bad_request",
      "No DocumentProcessingService configured for audio extraction job",
    );
  }
  if (!data.organizationId || !data.documentId || !data.actorUserId || !data.actorRole) {
    throw new DomainError(
      "bad_request",
      "Invalid audio extraction job payload",
    );
  }

  const actor: Actor = {
    userId: data.actorUserId,
    role: data.actorRole,
    globalRole: data.actorGlobalRole ?? undefined,
  };

  process.stdout.write(
    `[AUDIO_EXTRACTION] job started: ${job.id} (doc: ${data.documentId}, reprocess: ${Boolean(data.reprocess)}, attempt: ${job.attemptsMade + 1})\n`,
  );

  const result = data.reprocess
    ? await deps.documentProcessingService.reprocessDocument(
        actor,
        data.organizationId,
        data.documentId,
      )
    : await deps.documentProcessingService.processDocument(
        actor,
        data.organizationId,
        data.documentId,
      );

  if (result.status === "failed") {
    const errorCode = result.error_code ?? "extraction_failed";
    const maxAttempts = job.opts?.attempts ?? 1;
    const hasRemainingAttempts = job.attemptsMade + 1 < maxAttempts;
    process.stderr.write(
      `[AUDIO_EXTRACTION] job failed: ${job.id} (doc: ${data.documentId}, error_code: ${errorCode}, attempt: ${job.attemptsMade + 1}/${maxAttempts})\n`,
    );
    if (hasRemainingAttempts && !NON_RETRYABLE_AUDIO_ERROR_CODES.has(errorCode)) {
      throw new Error(`Audio extraction failed (${errorCode}); scheduling retry`);
    }
    return { document_id: data.documentId, status: "failed" };
  }

  process.stdout.write(
    `[AUDIO_EXTRACTION] job completed: ${job.id} (doc: ${data.documentId}, status: ${result.status}, pages: ${result.page_count}, chunks: ${result.chunk_count})\n`,
  );
  return { document_id: data.documentId, status: result.status };
}

/**
 * The BullMQ processor function for a single generation job.
 *
 * @throws on failure so BullMQ retries with its configured backoff.
 */
export async function processGenerationJob(
  job: Job,
  deps: GenerationProcessorDeps,
): Promise<{ job_id?: GenerationJobId; document_id?: DocumentId; status: string }> {
  if (job.name === "extract_audio") {
    return processAudioExtractionJob(job, deps);
  }
  const payload = toPayload(job);
  const jobId = job.id as unknown as GenerationJobId;
  const { generationJobStore } = deps;

  const isActorAdmin =
    payload.actorRole === "platform_admin" ||
    payload.actorRole === "organization_admin" ||
    payload.actorRole === "course_editor";
  const effectiveContext: GenerationContext =
    payload.generationContext ?? (isActorAdmin ? "admin" : "public");

  const service =
    effectiveContext === "admin"
      ? (deps.adminGenerationService ?? deps.generationService)
      : (deps.userGenerationService ?? deps.generationService);

  if (!service) {
    throw new DomainError(
      "bad_request",
      `No GenerationService configured for generation context '${effectiveContext}'`,
    );
  }

  process.stdout.write(
    `[GENERATION] job claimed: ${jobId} (doc: ${payload.documentId}, context: ${effectiveContext})\n`,
  );

  // 1. Pre-execution check: is job already stopping, stopped, deleting, or deleted?
  const existingJob = await deps.generationJobStore.findByIdForOrganization(
    jobId,
    payload.organizationId,
  );
  if (!existingJob || existingJob.status === "deleted" || existingJob.status === "deleting") {
    return { job_id: jobId, status: "deleted" };
  }
  if (existingJob.status === "stopped" || existingJob.status === "stopping") {
    process.stdout.write(`[GENERATION] job ${jobId} is in status '${existingJob.status}'. Finalizing stop.\n`);
    const now = new Date().toISOString();
    await deps.generationJobStore.update({
      ...existingJob,
      status: "stopped",
      leaseExpiresAt: null,
      completedAt: now,
      updatedAt: now,
    });
    const progressService = deps.generationProgressService ?? service?.progressService;
    if (progressService) {
      await progressService.stop(payload.documentId, payload.organizationId);
    }
    await refundGenerationDebit(deps, jobId, payload, "job_stopped_pre_execution");
    return { job_id: jobId, status: "stopped" };
  }

  // Ensure requested types are resolved from payload or persisted generation_jobs.type; never guess defaults.
  if (!payload.types || payload.types.length === 0) {
    const recoveredTypes = normalizeRequestedContentTypes(existingJob.type);
    if (!recoveredTypes || recoveredTypes.length === 0) {
      const configErr = new DomainError(
        "bad_request",
        "تنظیمات خروجی‌های جاب نامعتبر یا ناقص است و امکان اجرای تولید وجود ندارد.",
      );
      await markFailed(generationJobStore, jobId, payload, configErr);
      throw configErr;
    }
    payload.types = recoveredTypes;
  }

  // Mark running (idempotent — reuses existing started_at) and acquire 10-minute lease.
  const { leaseExpiresAt } = await markRunning(deps.generationJobStore, jobId, payload);
  process.stdout.write(`[GENERATION] lease acquired: ${jobId} (expires: ${leaseExpiresAt})\n`);
  process.stdout.write(`[GENERATION] generation started: ${jobId} (types: ${payload.types.join(",")}, context: ${effectiveContext})\n`);

  try {
    await service.generateForDocument(
      toActor(payload),
      payload.organizationId,
      payload.documentId,
      {
        types: payload.types,
        promptVersion: payload.promptVersion,
        generationKey: payload.generationKey,
        courseId: payload.courseId,
        force: payload.force,
        jobId,
        generationContext: effectiveContext,
        sources: payload.sources,
        questionPatternId: payload.questionPatternId,
        questionPatternVersion: payload.questionPatternVersion,
        questionPatternIds: payload.questionPatternIds,
      },
    );

    // Re-check job status after pipeline finishes
    const finalJob = await generationJobStore.findByIdForOrganization(
      jobId,
      payload.organizationId,
    );
    if (finalJob?.status === "stopped" || finalJob?.status === "stopping") {
      process.stdout.write(`[GENERATION] job finished in ${finalJob.status} state: ${jobId}. Finalizing stop.\n`);
      const now = new Date().toISOString();
      if (finalJob.status === "stopping") {
        await deps.generationJobStore.update({
          ...finalJob,
          status: "stopped",
          leaseExpiresAt: null,
          completedAt: now,
          updatedAt: now,
        });
      }
      const progressService = deps.generationProgressService ?? service?.progressService;
      if (progressService) {
        await progressService.stop(payload.documentId, payload.organizationId);
      }
      await refundGenerationDebit(deps, jobId, payload, "job_stopped_post_execution");
      return { job_id: jobId, status: "stopped" };
    }
    if (finalJob?.status === "deleted" || !finalJob) {
      process.stdout.write(`[GENERATION] job finished in deleted state: ${jobId}\n`);
      return { job_id: jobId, status: "deleted" };
    }

    await markSucceeded(generationJobStore, jobId, payload);
    process.stdout.write(`[GENERATION] job completed: ${jobId}\n`);
    return { job_id: jobId, status: "succeeded" };
  } catch (err) {
    if (
      err instanceof GenerationStoppedError ||
      (err instanceof Error && err.name === "GenerationStoppedError")
    ) {
      process.stdout.write(`[GENERATION] job caught stopped error: ${jobId}\n`);
      const finalJob = await generationJobStore.findByIdForOrganization(
        jobId,
        payload.organizationId,
      );
      if (finalJob && finalJob.status === "stopping") {
        const now = new Date().toISOString();
        await deps.generationJobStore.update({
          ...finalJob,
          status: "stopped",
          leaseExpiresAt: null,
          completedAt: now,
          updatedAt: now,
        });
      }
      const progressService = deps.generationProgressService ?? service?.progressService;
      if (progressService) {
        await progressService.stop(payload.documentId, payload.organizationId);
      }
      await refundGenerationDebit(deps, jobId, payload, "job_stopped_error");
      return { job_id: jobId, status: "stopped" };
    }
    if (
      err instanceof GenerationDeletedError ||
      (err instanceof Error && err.name === "GenerationDeletedError")
    ) {
      process.stdout.write(`[GENERATION] job caught deleted error: ${jobId}\n`);
      return { job_id: jobId, status: "deleted" };
    }

    // If job was requested to stop when an error occurred, finalize as stopped
    const finalJob = await generationJobStore.findByIdForOrganization(
      jobId,
      payload.organizationId,
    );
    if (finalJob && (finalJob.status === "stopping" || finalJob.status === "stopped")) {
      process.stdout.write(`[GENERATION] job failed while in ${finalJob.status}: ${jobId}. Finalizing stop.\n`);
      const now = new Date().toISOString();
      if (finalJob.status === "stopping") {
        await deps.generationJobStore.update({
          ...finalJob,
          status: "stopped",
          leaseExpiresAt: null,
          completedAt: now,
          updatedAt: now,
        });
      }
      const progressService = deps.generationProgressService ?? service?.progressService;
      if (progressService) {
        await progressService.stop(payload.documentId, payload.organizationId);
      }
      await refundGenerationDebit(deps, jobId, payload, "job_stopped_on_failure");
      return { job_id: jobId, status: "stopped" };
    }

    const { errorCode, errorMessage } = await markFailed(generationJobStore, jobId, payload, err);
    const trackingStr = payload.requestId ? ` (requestId: ${payload.requestId})` : "";
    process.stderr.write(`[GENERATION] job failed: ${jobId}${trackingStr} (error: ${errorMessage}, code: ${errorCode})\n`);
    await refundGenerationDebit(deps, jobId, payload, `job_failed:${errorCode}`);
    throw err;
  }
}

/**
 * Create a BullMQ Worker bound to the generation processor.
 */
export function createGenerationWorker(
  connection: { url: string },
  queueName: string,
  deps: GenerationProcessorDeps,
): Worker {
  return new Worker(queueName, async (job) => processGenerationJob(job, deps), {
    connection: { url: connection.url },
    concurrency: 1,
    lockDuration: 600_000,
  });
}
