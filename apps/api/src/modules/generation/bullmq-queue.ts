/**
 * BullMQ-backed generation queue implementation (PR6-5).
 *
 * Implements the `GenerationQueue` interface using BullMQ + ioredis. The
 * producer enqueues a job on the `content_generate` queue and persists a
 * `generation_jobs` row via the `GenerationJobStore` so the lifecycle is
 * tracked in the database.
 *
 * The job `jobId` is set to our own `generation_jobs` id (via BullMQ's
 * `jobId` option) so BullMQ's job id matches our DB id — this makes
 * redelivery idempotent and lets the API map a client-facing job id to the
 * queue entry directly.
 *
 * The worker consumes these jobs and calls `GenerationService` unchanged.
 * This module is only wired in environments with Redis (production / local
 * dev with Redis up). Tests use `InMemoryGenerationQueue`.
 */

import { Queue } from "bullmq";
import type { GenerationJobId } from "@avana/domain";
import type {
  GenerationQueue,
  GenerationJobPayload,
  AudioExtractionJobPayload,
  EnqueueGenerationResult,
} from "./generation-queue.js";
import type { GenerationJobStore } from "./generation-jobs-store.js";

export type BullMqGenerationQueueOptions = {
  jobStore: GenerationJobStore;
  connection: { url: string };
  queueName?: string;
  newJobId?: () => GenerationJobId;
};

/**
 * BullMQ-backed queue. Assumes Redis is available.
 */
export class BullMqGenerationQueue implements GenerationQueue {
  private readonly queue: Queue;
  private readonly jobStore: GenerationJobStore;
  private readonly queueName: string;
  private readonly newJobId: () => GenerationJobId;

  constructor(options: BullMqGenerationQueueOptions) {
    this.jobStore = options.jobStore;
    this.queueName = options.queueName ?? "content_generate";
    this.newJobId =
      options.newJobId ?? (() => crypto.randomUUID() as GenerationJobId);
    this.queue = new Queue(this.queueName, {
      connection: { url: options.connection.url },
    });
  }

  async enqueueGenerationJob(
    payload: GenerationJobPayload,
  ): Promise<EnqueueGenerationResult> {
    const generationJobId = payload.jobId ?? this.newJobId();
    const now = new Date().toISOString();

    // Persist the job row first (status queued).
    await this.jobStore.create({
      id: generationJobId,
      organizationId: payload.organizationId,
      documentId: payload.documentId,
      courseId: payload.courseId,
      type: payload.types.join(","),
      status: "queued",
      generationKey: payload.generationKey ?? null,
      jobId: generationJobId,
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
    });

    if (payload.sources && payload.sources.length > 0 && this.jobStore.addSources) {
      await this.jobStore.addSources(
        payload.sources.map((s) => ({
          id: crypto.randomUUID(),
          generationJobId: generationJobId,
          documentId: s.documentId,
          role: s.role ?? (s.order === 0 ? "primary_notes" : "supplementary_reference"),
          orderIndex: s.order,
          createdAt: now,
        })),
      );
    }

    process.stdout.write(`[GENERATION] job created: ${generationJobId} (doc: ${payload.documentId})\n`);

    // Enqueue the job with the same id (idempotent redelivery; jobId matches DB).
    // Gateway is the sole owner of provider-level transient retries (max 3 attempts).
    // BullMQ attempts is set to 1 to eliminate multi-layer retry multiplication.
    await this.queue.add("generate", this.toBullPayload(payload), {
      jobId: generationJobId,
      attempts: 1,
      removeOnComplete: {
        count: 1000,
        age: 7 * 24 * 3600, // 7 days in seconds
      },
      removeOnFail: {
        count: 5000,
        age: 14 * 24 * 3600, // 14 days in seconds
      },
    });

    return { generationJobId, jobId: generationJobId, status: "queued" };
  }

  /**
   * Enqueue an audio document for background transcription and chunking
   * on the existing `content_generate` BullMQ queue.
   */
  async enqueueAudioExtractionJob(
    payload: AudioExtractionJobPayload,
  ): Promise<{ jobId: string; status: "pending_extraction" }> {
    const bullJobId = payload.jobId ?? `extract-audio:${payload.documentId}`;
    const existingJob = await this.queue.getJob(bullJobId);
    if (existingJob) {
      const state = await existingJob.getState();
      if (state === "active" || state === "waiting" || state === "delayed") {
        return { jobId: bullJobId, status: "pending_extraction" };
      }
      // Remove completed/failed job with same ID so retry/reprocess can re-enqueue cleanly.
      await existingJob.remove().catch(() => {});
    }

    await this.queue.add(
      "extract_audio",
      {
        jobId: bullJobId,
        requestId: payload.requestId,
        actorUserId: payload.actorUserId,
        actorRole: payload.actorRole,
        actorGlobalRole: payload.actorGlobalRole ?? null,
        organizationId: payload.organizationId,
        documentId: payload.documentId,
        reprocess: Boolean(payload.reprocess),
      },
      {
        jobId: bullJobId,
        attempts: 2,
        backoff: {
          type: "exponential",
          delay: 5000,
        },
        removeOnComplete: {
          count: 1000,
          age: 7 * 24 * 3600,
        },
        removeOnFail: {
          count: 5000,
          age: 14 * 24 * 3600,
        },
      },
    );

    process.stdout.write(
      `[AUDIO_EXTRACTION] job enqueued: ${bullJobId} (doc: ${payload.documentId}, reprocess: ${Boolean(payload.reprocess)})\n`,
    );

    return { jobId: bullJobId, status: "pending_extraction" };
  }

  private toBullPayload(
    payload: GenerationJobPayload,
  ): Record<string, unknown> {
    return {
      jobId: payload.jobId,
      requestId: payload.requestId,
      actorUserId: payload.actorUserId,
      actorRole: payload.actorRole,
      organizationId: payload.organizationId,
      documentId: payload.documentId,
      courseId: payload.courseId,
      types: payload.types,
      promptVersion: payload.promptVersion,
      generationKey: payload.generationKey,
      force: payload.force,
      generationContext: payload.generationContext,
      sources: payload.sources,
      questionPatternId: payload.questionPatternId,
      questionPatternVersion: payload.questionPatternVersion,
      questionPatternIds: payload.questionPatternIds,
    };
  }

  /**
   * Access the underlying BullMQ Queue for metrics/monitoring.
   */
  getRawQueue(): Queue {
    return this.queue;
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}

export type {
  GenerationJobPayload,
  EnqueueGenerationResult,
} from "./generation-queue.js";
