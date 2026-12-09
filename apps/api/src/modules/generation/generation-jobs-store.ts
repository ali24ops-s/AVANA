/**
 * Generation job store abstraction (PR6-5).
 *
 * Decouples generation job lifecycle data access from the database, following
 * the existing store pattern (GeneratedContentStore/DocumentStore).
 *
 * The job lifecycle (queued/running/succeeded/failed) is intentionally kept
 * separate from the generated-content lifecycle (draft/accepted/...) and the
 * document lifecycle. This table is a domain/application tracking table, NOT
 * a mirror of BullMQ — it stores only the minimal lifecycle fields needed for
 * status reads, retry accounting, and failure recovery. It remains valid even
 * if the queue implementation changes.
 *
 * Interfaces are implemented by in-memory stores (for tests) and Drizzle
 * stores (for production).
 */

import {
  normalizeRequestedContentTypes,
  type CourseId,
  type DocumentId,
  type GeneratedContentType,
  type GenerationJobId,
  type OrganizationId,
  type SourcePackRole,
} from "@avana/domain";
import type { GenerationJobStatus } from "@avana/domain";

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

/**
 * A single AI generation job lifecycle record.
 */
export type GenerationJobRecord = {
  id: GenerationJobId;
  organizationId: OrganizationId;
  documentId: DocumentId;
  courseId: CourseId;
  type: string;
  status: GenerationJobStatus;
  generationKey: string | null;
  /** The queue implementation's job id (BullMQ). Nullable + optional. */
  jobId: string | null;
  attempts: number;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  heartbeatAt?: string | null;
  leaseExpiresAt?: string | null;
  completedAt: string | null;
  deletedAt: string | null;
  questionPatternId?: string | null;
  questionPatternVersion?: number | null;
};

export type GenerationJobSourceRecord = {
  id: string;
  generationJobId: GenerationJobId;
  documentId: DocumentId;
  role?: SourcePackRole;
  orderIndex: number;
  createdAt: string;
};

// ---------------------------------------------------------------------------
// Store interface
// ---------------------------------------------------------------------------

export interface GenerationJobStore {
  /**
   * Persist source document mappings for a multi-source generation job.
   */
  addSources?(sources: GenerationJobSourceRecord[]): Promise<void>;

  /**
   * List source documents linked to a generation job, ordered by order_index.
   */
  listSourcesByJob?(
    generationJobId: GenerationJobId,
  ): Promise<GenerationJobSourceRecord[]>;

  /**
   * Find a generation job by ID, scoped to an organization.
   * Returns undefined for missing/cross-org/soft-deleted rows (non-disclosing).
   */
  findByIdForOrganization(
    id: GenerationJobId,
    organizationId: OrganizationId,
  ): Promise<GenerationJobRecord | undefined>;

  /**
   * List generation jobs for a document within an organization.
   */
  listByDocument(
    documentId: DocumentId,
    organizationId: OrganizationId,
  ): Promise<GenerationJobRecord[]>;

  /**
   * Find an existing job by its idempotency key + type + document.
   * Used to prevent duplicate job rows on duplicate submission/redelivery.
   */
  findByGenerationKey(
    documentId: DocumentId,
    type: string,
    generationKey: string,
    organizationId: OrganizationId,
  ): Promise<GenerationJobRecord | undefined>;

  /**
   * Insert a new generation job record (status queued).
   */
  create(record: GenerationJobRecord): Promise<GenerationJobRecord>;

  /**
   * Update a generation job record (status transitions, attempts, errors).
   */
  update(record: GenerationJobRecord): Promise<GenerationJobRecord>;

  /**
   * Update heartbeat timestamp and lease expiration for an active job.
   */
  updateHeartbeat?(
    id: GenerationJobId,
    organizationId: OrganizationId,
    heartbeatAt?: string,
    leaseExpiresAt?: string,
  ): Promise<void>;

  /**
   * Find and mark stale jobs ('queued' or 'running' exceeding maxAgeMs with no fresh heartbeat) as 'failed'.
   */
  reconcileStaleJobs?(params: {
    maxAgeMs?: number;
    organizationId?: OrganizationId;
  }): Promise<{ reconciledCount: number; jobIds: string[] }>;

  /**
   * Soft delete a generation job for an organization.
   */
  delete(
    id: GenerationJobId,
    organizationId: OrganizationId,
  ): Promise<void>;

  /**
   * Soft delete all generation jobs for a document in an organization.
   */
  deleteByDocument(
    documentId: DocumentId,
    organizationId: OrganizationId,
  ): Promise<void>;
}

/**
 * Select the newest valid generation job for (documentId, organizationId).
 * When `courseId` is provided, only jobs matching that `courseId` are eligible
 * (jobs from a previous course are never reused). When `courseId` is absent,
 * any valid job for the same (documentId, organizationId) may be selected.
 * When `progressStatus` is `"failed"` or `"stopped"`, a job with
 * `status = "succeeded"` is never selected as a retry source.
 */
export function selectLatestValidGenerationJob(
  jobs: GenerationJobRecord[],
  documentId: DocumentId,
  organizationId: OrganizationId,
  courseId?: CourseId | null,
  options?: {
    progressStatus?: string | null;
  },
): { job: GenerationJobRecord; requestedTypes: GeneratedContentType[] } | undefined {
  const validScopedJobs: Array<{
    job: GenerationJobRecord;
    requestedTypes: GeneratedContentType[];
  }> = [];

  for (const job of jobs) {
    if (
      job.deletedAt !== null ||
      job.documentId !== documentId ||
      job.organizationId !== organizationId
    ) {
      continue;
    }
    if (courseId && job.courseId !== courseId) {
      continue;
    }
    const requestedTypes = normalizeRequestedContentTypes(job.type);
    if (!requestedTypes || requestedTypes.length === 0) {
      continue;
    }
    validScopedJobs.push({ job, requestedTypes });
  }

  if (validScopedJobs.length === 0) {
    return undefined;
  }

  validScopedJobs.sort(
    (a, b) =>
      new Date(b.job.createdAt).getTime() - new Date(a.job.createdAt).getTime(),
  );

  const newest = validScopedJobs[0];
  const isRetryableProgress =
    options?.progressStatus === "failed" ||
    options?.progressStatus === "stopped";
  if (isRetryableProgress && newest.job.status === "succeeded") {
    return undefined;
  }

  return newest;
}
