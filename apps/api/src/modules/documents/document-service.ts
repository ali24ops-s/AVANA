/**
 * Document business logic.
 *
 * Coordinates the DocumentStore (metadata) and StorageProvider (files) for
 * the document upload pipeline. Follows the existing service pattern:
 * - Thin layer coordinating stores
 * - Authorization delegated to the domain policy layer
 * - No HTTP concerns
 * - Audit events emitted for mutations
 */

import { createHash, randomUUID } from "node:crypto";
import {
  type Actor,
  type AuthorizationPolicy,
  type CourseId,
  type DocumentId,
  type OrganizationId,
  type ResourceContext,
  type UserId,
  buildActor,
  defaultPolicy,
  DomainError,
  auditDocumentUploaded,
  auditDocumentDeleted,
  isOfficialCourse,
  canManageOfficialContent,
} from "@avana/domain";
import type {
  DocumentRecord,
  DocumentStatus,
  DocumentStore,
  DocumentChunkStore,
  ModuleStore,
  LessonStore,
} from "../learning/learning-store.js";
import type { CourseStore, CoursePublicationStore } from "../courses/course-store.js";
import type {
  OrganizationStore,
} from "../organizations/organization-store.js";
import type { GeneratedContentStore } from "../generation/generation-store.js";
import type { GenerationJobStore } from "../generation/generation-jobs-store.js";
import type { FlashcardStore, QuizStore } from "../study/study-store.js";
import type { StorageProvider } from "../storage/storage-provider.js";
import type { AuditService } from "../../observability/audit-service.js";
import type { DocumentProcessingService } from "./document-processing-service.js";
import type { EntitlementService } from "../commerce/entitlement-service.js";
import type { SourcePackStore } from "../source-packs/source-pack-store.js";
import type {
  DocumentDetailResource,
  DocumentQualityLevel,
  BulkOperationResponse,
  BulkOperationItemResult,
} from "@avana/contracts";
import { StorageLockCoordinator } from "./storage-lock-coordinator.js";
import {
  courses,
  modules,
  lessons,
  lessonProgress,
  quizzes,
  quizQuestions,
  quizAttempts,
  flashcards,
  flashcardReviews,
  userFlashcardSchedules,
  flashcardStudySessionCards,
  generationJobs,
  generationChunks,
  generatedContents,
  generatedContentCitations,
} from "@avana/database/schema";
import { eq, and, isNull, inArray, ne } from "drizzle-orm";

// ---------------------------------------------------------------------------
// Validation constants
// ---------------------------------------------------------------------------

/** Max accepted upload size in bytes for standard documents (50 MB). */
export const MAX_DOCUMENT_SIZE_BYTES = 50 * 1024 * 1024;

/** Max accepted upload size in bytes for audio recordings (200 MB, e.g. 1-hour+ voice). */
export const MAX_AUDIO_SIZE_BYTES = 200 * 1024 * 1024;

/** Allowed MIME types and their canonical form. */
const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation", // pptx
  "application/vnd.ms-powerpoint", // ppt
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // docx
  "application/msword", // doc
  "text/plain",
  "text/markdown",
  "text/x-markdown",
  "text/csv",
  "application/json",
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/aac",
  "audio/x-aac",
  "audio/ogg",
  "audio/flac",
  "audio/x-flac",
  "audio/webm",
]);

const MIME_TO_EXTENSION: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    "pptx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
  "application/msword": "doc",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/x-markdown": "md",
  "text/csv": "csv",
  "application/json": "json",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/m4a": "m4a",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/aac": "aac",
  "audio/x-aac": "aac",
  "audio/ogg": "ogg",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
  "audio/webm": "webm",
};

/**
 * Resolve canonical MIME type from name and provided MIME type.
 */
export function normalizeMimeType(originalName: string, mimeType: string): string {
  const norm = mimeType.toLowerCase().trim();
  if (ALLOWED_MIME_TYPES.has(norm)) {
    return norm;
  }
  const ext = originalName.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return "application/pdf";
  if (ext === "pptx") return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  if (ext === "ppt") return "application/vnd.ms-powerpoint";
  if (ext === "docx") return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (ext === "doc") return "application/msword";
  if (ext === "txt") return "text/plain";
  if (ext === "md" || ext === "markdown") return "text/markdown";
  if (ext === "csv") return "text/csv";
  if (ext === "json") return "application/json";
  if (ext === "m4a") return "audio/mp4";
  if (ext === "mp3") return "audio/mpeg";
  if (ext === "wav") return "audio/wav";
  if (ext === "aac") return "audio/aac";
  if (ext === "ogg") return "audio/ogg";
  if (ext === "flac") return "audio/flac";
  if (ext === "webm") return "audio/webm";
  return norm;
}

// ---------------------------------------------------------------------------
// Response contract types
// ---------------------------------------------------------------------------

export type DocumentResource = {
  id: DocumentId;
  organization_id: OrganizationId;
  course_id: string | null;
  owner_user_id: UserId;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  status: DocumentStatus;
  error_code: string | null;
  retry_count: number;
  created_at: string;
  updated_at: string;
};

export type DocumentListFilter = {
  search?: string;
  status?: DocumentStatus;
  type?: string; // mime type prefix, e.g. "application/pdf"
  courseId?: string;
  used?: "used" | "unused";
  sort?: "newest" | "oldest" | "largest" | "smallest" | "name" | "updated";
  page?: number;
  limit?: number;
};

export type DocumentListPage = {
  items: DocumentResource[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
};

export type DocumentStats = {
  total_count: number;
  total_size_bytes: number;
  status_counts: Record<string, number>;
  used_count: number;
  unused_count: number;
};

export type UploadIntentResponse = {
  document_id: DocumentId;
  storage_key: string;
  upload_url: string | null;
  expires_at: string;
};

/**
 * Validate a document upload's metadata (name, mime type, size).
 *
 * Rejects unsupported MIME types and empty uploads. Size is validated against
 * MAX_DOCUMENT_SIZE_BYTES.
 */
export function validateUploadMetadata(input: {
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}): void {
  if (!input.originalName || input.originalName.trim().length === 0) {
    throw new DomainError("bad_request", "File name is required");
  }
  if (input.originalName.length > 255) {
    throw new DomainError(
      "bad_request",
      "File name must not exceed 255 characters",
    );
  }
  if (!ALLOWED_MIME_TYPES.has(input.mimeType)) {
    throw new DomainError(
      "bad_request",
      `Unsupported file type: ${input.mimeType}. Accepted: pdf, ppt/pptx, doc/docx`,
    );
  }
  if (input.sizeBytes <= 0) {
    throw new DomainError("bad_request", "Cannot upload an empty file");
  }
  const maxBytes = input.mimeType.toLowerCase().startsWith("audio/")
    ? MAX_AUDIO_SIZE_BYTES
    : MAX_DOCUMENT_SIZE_BYTES;
  if (input.sizeBytes > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new DomainError(
      "bad_request",
      `File exceeds the ${maxMb} MB maximum size`,
    );
  }
}

function sha256Hex(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function mapDocumentStatus(status: DocumentRecord["status"]): import("@avana/contracts").DocumentStatus {
  if (status === "processing") return "extracting";
  return status as import("@avana/contracts").DocumentStatus;
}

function toDocumentResource(doc: DocumentRecord): import("@avana/contracts").DocumentResource {
  return {
    id: doc.id,
    organization_id: doc.organizationId,
    course_id: doc.courseId,
    owner_user_id: doc.ownerUserId,
    original_name: doc.originalName,
    mime_type: doc.mimeType,
    size_bytes: doc.sizeBytes,
    sha256: doc.sha256,
    status: mapDocumentStatus(doc.status),
    error_code: doc.errorCode,
    retry_count: doc.retryCount,
    quality_score: doc.qualityScore ?? null,
    quality_level: (doc.qualityLevel as DocumentQualityLevel | null) ?? null,
    quality_report: doc.qualityReport ?? null,
    quality_analyzed_at: doc.qualityAnalyzedAt ?? null,
    created_at: doc.createdAt,
    updated_at: doc.updatedAt,
  };
}

export class DocumentService {
  constructor(
    private readonly store: DocumentStore,
    private readonly storageProvider: StorageProvider,
    private readonly organizationStore: OrganizationStore,
    private readonly policy: AuthorizationPolicy = defaultPolicy,
    private readonly auditService?: AuditService,
    private readonly chunkStore?: DocumentChunkStore,
    private readonly generatedContentStore?: GeneratedContentStore,
    private readonly generationJobStore?: GenerationJobStore,
    private readonly flashcardStore?: FlashcardStore,
    private readonly quizStore?: QuizStore,
    private readonly courseStore?: CourseStore,
    private readonly moduleStore?: ModuleStore,
    private readonly lessonStore?: LessonStore,
    private readonly entitlementService?: EntitlementService,
    private readonly systemOrganizationId?: OrganizationId,
    private sourcePackStore?: SourcePackStore,
    private readonly coursePublicationStore?: CoursePublicationStore,
  ) {}

  setSourcePackStore(sourcePackStore: SourcePackStore): void {
    this.sourcePackStore = sourcePackStore;
  }

  /**
   * Resolve the actor's scoped role and authorize an action within an org.
   *
   * For regular tenant users:
   * - Requires active membership in the organization (non-disclosing 404).
   * - Scopes actor role to membership.role.
   * - Enforces domain authorization policy for the scoped actor.
   *
   * For platform_admin:
   * - Platform admins are global superusers and do not require tenant membership rows.
   * - Explicitly verifies the organization genuinely exists in the store (non-disclosing 404 if not).
   * - Evaluates policy.require(action, actor, context) to ensure RoleBasedPolicy explicitly
   *   permits the action for platform_admin.
   */
  private async authorize(
    actor: Actor,
    organizationId: OrganizationId,
    action: "document:upload" | "document:read",
    options?: {
      isPublicPublication?: boolean;
      isPublicResource?: boolean;
      courseId?: CourseId;
    },
  ): Promise<Actor> {
    const org = await this.organizationStore.findById(organizationId);
    if (!org) {
      throw new DomainError("not_found", "Organization not found");
    }

    const isSystemResource =
      !!this.systemOrganizationId &&
      organizationId === this.systemOrganizationId;

    const memberships = await this.organizationStore.listMembershipsByUserId(
      actor.userId,
    );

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
      isPublicPublication: options?.isPublicPublication,
      isPublicResource: options?.isPublicResource,
      courseId: options?.courseId,
    };

    if (!this.policy.can(fullActor, action, resourceContext)) {
      const targetMembership = memberships?.find(
        (m) => m.organizationId === organizationId,
      );
      if (targetMembership) {
        throw new DomainError(
          "forbidden",
          `Role does not permit ${action} in this context`,
        );
      }
      throw new DomainError("not_found", "Organization not found");
    }

    return fullActor;
  }

  /**
   * Resolve the actor's effective role in an organization context (returns null if not a member).
   * Note: Returning "platform_admin" here is purely an in-memory representation for internal
   * query scoping (e.g. isPrivileged check in listDocuments/getDocumentStats) and does NOT create
   * any database membership or alter data ownership.
   */
  private async getMembershipRole(
    actor: Actor,
    organizationId: OrganizationId,
  ): Promise<string | null> {
    if (
      actor.role === "platform_admin" ||
      actor.globalRole === "platform_admin"
    ) {
      return "platform_admin";
    }
    if (
      (actor.role === "content_worker" ||
        actor.globalRole === "content_worker") &&
      this.systemOrganizationId &&
      organizationId === this.systemOrganizationId
    ) {
      return "content_worker";
    }
    if (
      (actor.role === "course_editor" ||
        actor.globalRole === "course_editor") &&
      this.systemOrganizationId &&
      organizationId === this.systemOrganizationId
    ) {
      return "course_editor";
    }
    const membership = await this.organizationStore.findMembership(
      organizationId,
      actor.userId,
    );
    return membership?.role ?? null;
  }

  private isStaffRole(role: string | null | undefined): boolean {
    return (
      role === "organization_admin" ||
      role === "course_editor" ||
      role === "content_worker" ||
      role === "teacher" ||
      role === "platform_admin" ||
      role === "support_agent"
    );
  }

  private isStaffActor(actor: Actor, role: string | null | undefined): boolean {
    if (
      actor.globalRole === "platform_admin" ||
      actor.role === "platform_admin" ||
      actor.globalRole === "content_worker" ||
      actor.globalRole === "course_editor"
    ) {
      return true;
    }
    return this.isStaffRole(role);
  }

  private async isOfficialDocument(doc: DocumentRecord): Promise<boolean> {
    if (this.systemOrganizationId && doc.organizationId === this.systemOrganizationId) {
      return true;
    }
    if (doc.courseId && this.courseStore) {
      const course = await this.courseStore.findById(doc.courseId as CourseId);
      if (course && isOfficialCourse(course, this.systemOrganizationId)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Validate whether an actor has permission to access an existing document.
   * Ensures duplicate reuse is strictly bounded by user access permissions and multi-tenancy.
   */
  async canActorAccessDocument(
    actor: Actor,
    organizationId: OrganizationId,
    doc: DocumentRecord,
  ): Promise<boolean> {
    const isSystemResource =
      !!this.systemOrganizationId &&
      organizationId === this.systemOrganizationId;

    const memberships = this.organizationStore
      ? await this.organizationStore.listMembershipsByUserId(actor.userId)
      : (actor.memberships ?? []);

    const fullActor = buildActor({
      userId: actor.userId,
      globalRole: actor.globalRole,
      role: actor.role,
      memberships,
    });

    const isOfficialDoc = await this.isOfficialDocument(doc);
    const role = await this.getMembershipRole(actor, organizationId);
    const isPrivileged = this.isStaffActor(actor, role);

    // Regular users / students must NEVER access raw source documents of official courses (draft or published)
    if (isOfficialDoc && !isPrivileged) {
      return false;
    }

    let isPublicPublication = false;
    if (doc.courseId && this.courseStore && !isOfficialDoc) {
      const course = await this.courseStore.findByIdForUser(
        doc.courseId as CourseId,
        actor.userId,
        this.systemOrganizationId,
      );
      if (course && !isOfficialCourse(course, this.systemOrganizationId)) {
        if (this.coursePublicationStore) {
          const pub = await this.coursePublicationStore.findPublishedByCourse(course.id);
          if (pub && pub.status === "published" && pub.deletedAt === null) {
            isPublicPublication = true;
          }
        }
      }
    }

    const resourceContext: ResourceContext = {
      organizationId,
      resourceType: "document",
      resourceId: doc.id,
      courseId: doc.courseId ?? undefined,
      isSystemResource,
      isPublicPublication,
      isPublicResource: isPublicPublication,
    };

    if (!this.policy.can(fullActor, "document:read", resourceContext)) {
      return false;
    }

    if (isPrivileged || isPublicPublication) {
      return true;
    }

    // Student ownership: user uploaded their own document in non-official course
    if (doc.ownerUserId === actor.userId) {
      return true;
    }

    // Student course access if attached to user's non-official course
    if (doc.courseId && this.courseStore && !isOfficialDoc) {
      const course = await this.courseStore.findByIdForUser(
        doc.courseId as CourseId,
        actor.userId,
        this.systemOrganizationId,
      );
      if (course && !isOfficialCourse(course, this.systemOrganizationId)) {
        return true;
      }
    }

    return false;
  }

  /**
   * Begin an upload intent for a new document.
   *
   * Validates metadata and authorization up front, then returns a storage key
   * the client can upload to. No metadata row is created until the upload is
   * confirmed (confirmUpload).
   */
  private async assertCourseUploadPermission(
    actor: Actor,
    organizationId: OrganizationId,
    courseId: CourseId,
  ): Promise<void> {
    if (!this.courseStore) return;
    const course = await this.courseStore.findById(courseId);
    if (!course) {
      throw new DomainError("not_found", "Course not found");
    }
    const isOfficial = isOfficialCourse(course, this.systemOrganizationId);
    if (isOfficial) {
      if (!canManageOfficialContent(actor, this.systemOrganizationId)) {
        throw new DomainError(
          "forbidden",
          "بارگذاری سند برای دوره‌های رسمی آوانا مجاز نیست.",
        );
      }
    } else {
      if (course.organizationId !== organizationId) {
        throw new DomainError(
          "bad_request",
          "دوره انتخاب‌شده متعلق به این سازمان نیست.",
        );
      }
    }
  }

  async createUploadIntent(
    actor: Actor,
    organizationId: OrganizationId,
    input: { originalName: string; mimeType: string; sizeBytes: number; courseId?: string | null },
  ): Promise<UploadIntentResponse> {
    await this.authorize(actor, organizationId, "document:upload");

    if (input.courseId) {
      await this.assertCourseUploadPermission(
        actor,
        organizationId,
        input.courseId as CourseId,
      );
    }

    const mimeType = normalizeMimeType(input.originalName, input.mimeType);
    validateUploadMetadata({
      originalName: input.originalName,
      mimeType,
      sizeBytes: input.sizeBytes,
    });

    const documentId = randomUUID() as DocumentId;
    const extension = MIME_TO_EXTENSION[mimeType] ?? "bin";
    const storageKey = `uploads/${documentId}.${extension}`;

    const intent = await this.storageProvider.createUpload({
      storageKey,
      mimeType,
    });

    return {
      document_id: documentId,
      storage_key: intent.storageKey,
      upload_url: intent.uploadUrl,
      expires_at: intent.expiresAt,
    };
  }

  /**
   * Confirm an upload by persisting the file and creating a document record.
   *
   * Authorization: requires document:upload.
   *
   * Duplicate detection: if another active document in the same organization
   * already has the same SHA256, no duplicate processing work is created and
   * the existing document is returned (200), not a new record (201).
   */
  async confirmUpload(
    actor: Actor,
    organizationId: OrganizationId,
    input: {
      originalName: string;
      mimeType: string;
      sizeBytes: number;
      data: Buffer;
      courseId?: string | null;
    },
  ): Promise<{ document: DocumentResource; duplicate: boolean }> {
    await this.authorize(actor, organizationId, "document:upload");

    const inputCourseId = input.courseId ? (input.courseId as CourseId) : null;
    if (inputCourseId) {
      await this.assertCourseUploadPermission(actor, organizationId, inputCourseId);
    }

    const mimeType = normalizeMimeType(input.originalName, input.mimeType);
    validateUploadMetadata({
      originalName: input.originalName,
      mimeType,
      sizeBytes: input.sizeBytes,
    });
    const sha256 = sha256Hex(input.data);

    // Duplicate detection:
    // 1. Look for existing document in the same course (or unattached if inputCourseId is null)
    let existing = await this.store.findByOrganizationAndSha256(
      organizationId,
      sha256,
      inputCourseId ?? null,
    );

    // 2. If uploading into a course and not found, check if an unattached document exists in this organization
    if (!existing && inputCourseId) {
      existing = await this.store.findByOrganizationAndSha256(
        organizationId,
        sha256,
        null,
      );
    }

    if (existing) {
      // Validate actor has permission to access this existing document
      const canAccess = await this.canActorAccessDocument(
        actor,
        organizationId,
        existing,
      );
      if (!canAccess) {
        // Must not disclose file existence or details to unauthorized actor
        throw new DomainError(
          "forbidden",
          "Role does not permit accessing this document",
        );
      }

      // If document was unattached (courseId === null) and user now uploads into a course,
      // associate it with that course.
      if (!existing.courseId && inputCourseId) {
        const updatedRecord: DocumentRecord = {
          ...existing,
          courseId: inputCourseId,
          updatedAt: new Date().toISOString(),
        };
        await this.store.update(updatedRecord);
        return { document: toDocumentResource(updatedRecord), duplicate: true };
      }

      // If document is already attached to this exact course:
      if (existing.courseId === inputCourseId) {
        return { document: toDocumentResource(existing), duplicate: true };
      }

      // If document was already attached to a different course:
      // Preserve existing course connection (do NOT overwrite existing.courseId)
      // and link to target course's source pack if sourcePackStore is available.
      if (inputCourseId && this.sourcePackStore) {
        try {
          const packs = await this.sourcePackStore.listByCourse(inputCourseId, organizationId);
          let targetPack = packs.find((p) => p.status === "active");
          if (!targetPack) {
            targetPack = await this.sourcePackStore.create({
              organizationId,
              courseId: inputCourseId,
              title: "منابع دوره",
              documents: [],
            });
          }
          const alreadyLinked = targetPack.documents.some((d) => d.documentId === existing.id);
          if (!alreadyLinked) {
            await this.sourcePackStore.update(targetPack.id, organizationId, {
              documents: [
                ...targetPack.documents.map((d) => ({
                  documentId: d.documentId,
                  role: d.role,
                  orderIndex: d.orderIndex,
                })),
                {
                  documentId: existing.id,
                  role: "supplementary_reference",
                  orderIndex: targetPack.documents.length,
                },
              ],
            });
          }
        } catch {
          // Gracefully continue if source pack linking fails
        }
      }

      const contextualResource = toDocumentResource(existing);
      return { document: contextualResource, duplicate: true };
    }

    const documentId = randomUUID() as DocumentId;
    const extension = MIME_TO_EXTENSION[mimeType] ?? "bin";
    const storageKey = `uploads/${documentId}.${extension}`;

    // Persist the file through the storage provider first.
    await this.storageProvider.save({
      storageKey,
      data: input.data,
      mimeType,
    });

    const now = new Date().toISOString();
    const record: DocumentRecord = {
      id: documentId,
      organizationId,
      courseId: input.courseId ? (input.courseId as CourseId) : null,
      ownerUserId: actor.userId,
      originalName: input.originalName,
      mimeType,
      sizeBytes: input.sizeBytes,
      sha256,
      storageKey,
      pageCount: null,
      status: "uploaded",
      errorCode: null,
      retryCount: 0,
      qualityScore: null,
      qualityLevel: null,
      qualityReport: null,
      qualityAnalyzedAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    const createdRecord = await this.store.create(record);

    // Concurrency race condition safety: if another concurrent request created the document first
    if (createdRecord.id !== documentId) {
      await this.storageProvider.delete(storageKey).catch(() => {});
      return { document: toDocumentResource(createdRecord), duplicate: true };
    }

    if (this.auditService) {
      await this.auditService.emit([
        auditDocumentUploaded(actor.userId, organizationId, documentId, {
          courseId: input.courseId ?? "",
          ownerUserId: actor.userId,
          originalName: input.originalName,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          sha256,
        }),
      ]);
    }

    return { document: toDocumentResource(record), duplicate: false };
  }

  /**
   * List documents in an organization with optional filters and pagination.
   *
   * Authorization: requires document:read.
   * - organization_admin / course_editor: see all org documents
   * - student: sees only their own uploads
   */
  /**
   * List documents in an organization with optional filters and pagination.
   *
   * Authorization: requires document:read.
   * - organization_admin / course_editor: see all org documents
   * - student: sees only their own uploads
   */
  async listDocuments(
    actor: Actor,
    organizationId: OrganizationId,
    filters: DocumentListFilter | string = {},
  ): Promise<DocumentListPage> {
    const parsedFilters: DocumentListFilter =
      typeof filters === "string" ? {} : (filters || {});

    const limit = Math.min(Math.max(parsedFilters.limit ?? 25, 1), 100);
    const page = Math.max(parsedFilters.page ?? 1, 1);

    let targetOrgId = organizationId;
    let isPublicPublication = false;

    if (parsedFilters.courseId && this.courseStore) {
      const course =
        (await this.courseStore.findById(parsedFilters.courseId as CourseId)) ??
        (await this.courseStore.findByIdForUser(
          parsedFilters.courseId as CourseId,
          actor.userId,
          this.systemOrganizationId,
        ));
      if (!course) {
        throw new DomainError("not_found", "Organization not found");
      }
      targetOrgId = course.organizationId as OrganizationId;
      const isOfficial = isOfficialCourse(course, this.systemOrganizationId);

      const role = await this.getMembershipRole(actor, targetOrgId);
      const isStaff = this.isStaffActor(actor, role);

      // Regular users / students must NEVER list source documents of official courses (draft or published)
      if (isOfficial && !isStaff) {
        return {
          items: [],
          total: 0,
          page,
          limit,
          totalPages: 0,
        };
      }

      if (this.coursePublicationStore) {
        const pub = await this.coursePublicationStore.findPublishedByCourse(course.id);
        if (pub && pub.status === "published" && pub.deletedAt === null) {
          isPublicPublication = true;
        }
      }

      if (!isStaff && !isPublicPublication) {
        const hasAccess = await this.courseStore.findByIdForUser(
          parsedFilters.courseId as CourseId,
          actor.userId,
          this.systemOrganizationId,
        );
        if (!hasAccess) {
          throw new DomainError("not_found", "Organization not found");
        }
      }
    }

    await this.authorize(actor, targetOrgId, "document:read", {
      isPublicPublication,
      isPublicResource: isPublicPublication,
      courseId: parsedFilters.courseId ? (parsedFilters.courseId as CourseId) : undefined,
    });

    const role = await this.getMembershipRole(actor, targetOrgId);
    const isPrivileged = this.isStaffActor(actor, role);

    // Fetch the full list — only privileged staff or enrolled public students can view published documents.
    // Regular students/users can only see their own uploaded documents.
    const allDocs = isPrivileged || isPublicPublication
      ? await this.store.listByOrganization(targetOrgId)
      : await this.store.listByOwner(targetOrgId, actor.userId);

    let docs = allDocs;

    // If a string was passed (legacy ownerUserId filter)
    if (typeof filters === "string") {
      docs = docs.filter((d) => d.ownerUserId === filters);
    }

    // --- server-side filtering ---
    if (typeof parsedFilters.search === "string") {
      const q = parsedFilters.search.toLowerCase().trim();
      if (q.length > 0) {
        docs = docs.filter((d) => d.originalName.toLowerCase().includes(q));
      }
    }
    if (parsedFilters.status) {
      docs = docs.filter((d) => d.status === parsedFilters.status);
    }
    if (parsedFilters.type) {
      const typeLower = parsedFilters.type.toLowerCase();
      docs = docs.filter((d) => d.mimeType.toLowerCase().startsWith(typeLower));
    }
    const linkedPackDocIds = new Set<string>();
    if (parsedFilters.courseId) {
      if (this.sourcePackStore) {
        try {
          const packs = await this.sourcePackStore.listByCourse(
            parsedFilters.courseId as CourseId,
            targetOrgId,
          );
          for (const pack of packs) {
            for (const item of pack.documents || []) {
              linkedPackDocIds.add(item.documentId);
            }
          }
        } catch {
          // Gracefully continue with direct courseId filter if store throws
        }
      }
      docs = docs.filter(
        (d) => d.courseId === parsedFilters.courseId || linkedPackDocIds.has(d.id),
      );
    }
    if (parsedFilters.used === "used") {
      docs = docs.filter((d) => d.courseId !== null);
    } else if (parsedFilters.used === "unused") {
      docs = docs.filter((d) => d.courseId === null);
    }

    // --- sorting ---
    const sort = parsedFilters.sort ?? "newest";
    docs = [...docs].sort((a, b) => {
      switch (sort) {
        case "newest":
          return b.createdAt.localeCompare(a.createdAt);
        case "oldest":
          return a.createdAt.localeCompare(b.createdAt);
        case "largest":
          return b.sizeBytes - a.sizeBytes;
        case "smallest":
          return a.sizeBytes - b.sizeBytes;
        case "name":
          return a.originalName.localeCompare(b.originalName);
        case "updated":
          return b.updatedAt.localeCompare(a.updatedAt);
        default:
          return b.createdAt.localeCompare(a.createdAt);
      }
    });

    // --- pagination ---
    const total = docs.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const start = (page - 1) * limit;
    const pageItems = docs.slice(start, start + limit);

    return {
      items: pageItems.map((d) => {
        const res = toDocumentResource(d);
        if (parsedFilters.courseId && linkedPackDocIds.has(d.id)) {
          res.course_id = parsedFilters.courseId as CourseId;
        }
        return res;
      }),
      total,
      page,
      limit,
      totalPages,
    };
  }

  /**
   * Check whether a document is associated with a course (either directly or via source packs).
   */
  async isDocumentAssociatedWithCourse(
    documentId: DocumentId,
    courseId: CourseId,
    organizationId: OrganizationId,
  ): Promise<boolean> {
    const doc = await this.store.findByIdForOrganization(documentId, organizationId);
    if (!doc) return false;
    if (doc.courseId === courseId) return true;
    if (this.sourcePackStore) {
      try {
        const packs = await this.sourcePackStore.listByCourse(courseId, organizationId);
        return packs.some((p) => p.documents?.some((d) => d.documentId === documentId));
      } catch {
        return false;
      }
    }
    return false;
  }

  /**
   * Return aggregate statistics for documents in an organization.
   */
  async getDocumentStats(
    actor: Actor,
    organizationId: OrganizationId,
  ): Promise<DocumentStats> {
    await this.authorize(actor, organizationId, "document:read");

    const role = await this.getMembershipRole(actor, organizationId);
    const isPrivileged = this.isStaffActor(actor, role);

    const docs = isPrivileged
      ? await this.store.listByOrganization(organizationId)
      : await this.store.listByOwner(organizationId, actor.userId);

    const statusCounts: Record<string, number> = {};
    let totalSize = 0;
    let usedCount = 0;

    for (const doc of docs) {
      statusCounts[doc.status] = (statusCounts[doc.status] ?? 0) + 1;
      totalSize += doc.sizeBytes;
      if (doc.courseId) usedCount++;
    }

    return {
      total_count: docs.length,
      total_size_bytes: totalSize,
      status_counts: statusCounts,
      used_count: usedCount,
      unused_count: docs.length - usedCount,
    };
  }

  /**
   * Read document bytes for download/preview (org-scoped).
   */
  async downloadDocument(
    actor: Actor,
    organizationId: OrganizationId,
    documentId: DocumentId,
  ): Promise<{ data: Buffer; mimeType: string; originalName: string }> {
    const doc = this.store.findById
      ? await this.store.findById(documentId)
      : await this.store.findByIdForOrganization(documentId, organizationId);
    if (!doc || doc.deletedAt !== null) {
      throw new DomainError("not_found", "Document not found");
    }

    const authoritativeOrgId = doc.organizationId as OrganizationId;
    let isPublicPublication = false;

    if (doc.courseId && this.courseStore) {
      const course = await this.courseStore.findByIdForUser(
        doc.courseId as CourseId,
        actor.userId,
        this.systemOrganizationId,
      );
      if (course) {
        const isOfficial = isOfficialCourse(course, this.systemOrganizationId);
        if (isOfficial) {
          isPublicPublication = true;
        } else if (this.coursePublicationStore) {
          const pub = await this.coursePublicationStore.findPublishedByCourse(course.id);
          if (pub && pub.status === "published" && pub.deletedAt === null) {
            isPublicPublication = true;
          }
        }
      }
    }

    const role = await this.getMembershipRole(actor, authoritativeOrgId);
    const isStaff =
      actor.globalRole === "platform_admin" ||
      actor.role === "platform_admin" ||
      actor.globalRole === "content_worker" ||
      actor.globalRole === "course_editor" ||
      role === "organization_admin" ||
      role === "course_editor" ||
      role === "content_worker" ||
      role === "platform_admin";
    const isOwner = doc.ownerUserId === actor.userId;

    if (
      !isPublicPublication &&
      authoritativeOrgId !== organizationId &&
      (!this.systemOrganizationId ||
        authoritativeOrgId !== this.systemOrganizationId)
    ) {
      throw new DomainError("not_found", "Document not found");
    }

    await this.authorize(actor, authoritativeOrgId, "document:read", {
      isPublicPublication,
      isPublicResource: isPublicPublication,
      courseId: doc.courseId ?? undefined,
    });

    if (!isStaff && !isOwner) {
      if (this.entitlementService) {
        const access = await this.entitlementService.checkAccess(actor, {
          userId: actor.userId,
          resourceType: "document",
          resourceId: documentId,
          courseId: doc.courseId ?? undefined,
        });
        if (!access.granted) {
          throw new DomainError(
            "forbidden",
            "برای دانلود و مشاهده این سند، فعال‌سازی اشتراک آوانا پلاس یا خرید دوره مربوطه الزامی است.",
          );
        }
      } else {
        throw new DomainError(
          "forbidden",
          "برای دانلود و مشاهده این سند، فعال‌سازی اشتراک آوانا پلاس یا خرید دوره مربوطه الزامی است.",
        );
      }
    }

    const data = await this.storageProvider.read(doc.storageKey);
    return { data, mimeType: doc.mimeType, originalName: doc.originalName };
  }

  /**
   * Get a single document, scoped to the organization, enriched with full usage hierarchy.
   *
   * Authorization: requires document:read. Returns non-disclosing 404 if the
   * document does not exist or belongs to another organization.
   */
  async getDocument(
    actor: Actor,
    organizationId: OrganizationId,
    documentId: DocumentId,
  ): Promise<DocumentDetailResource> {
    // 1. Authoritative document lookup
    const doc = this.store.findById
      ? await this.store.findById(documentId)
      : await this.store.findByIdForOrganization(documentId, organizationId);
    if (!doc || doc.deletedAt !== null) {
      throw new DomainError("not_found", "Document not found");
    }

    // 2. Anti-spoofing organization check & official check
    const authoritativeOrgId = doc.organizationId as OrganizationId;
    const isOfficialDoc = await this.isOfficialDocument(doc);
    const role = await this.getMembershipRole(actor, authoritativeOrgId);
    const isPrivileged = this.isStaffActor(actor, role);

    // Regular users / students must NEVER access raw source documents of official courses (draft or published)
    if (isOfficialDoc && !isPrivileged) {
      throw new DomainError("not_found", "Document not found");
    }

    let isPublicPublication = false;
    if (doc.courseId && this.courseStore) {
      const course = await this.courseStore.findByIdForUser(
        doc.courseId as CourseId,
        actor.userId,
        this.systemOrganizationId,
      );
      if (course) {
        const isOfficial = isOfficialCourse(course, this.systemOrganizationId);
        if (isOfficial) {
          isPublicPublication = true;
        } else if (this.coursePublicationStore) {
          const pub = await this.coursePublicationStore.findPublishedByCourse(course.id);
          if (pub && pub.status === "published" && pub.deletedAt === null) {
            isPublicPublication = true;
          }
        }
      }
    }

    if (
      !isPublicPublication &&
      authoritativeOrgId !== organizationId &&
      (!this.systemOrganizationId ||
        authoritativeOrgId !== this.systemOrganizationId)
    ) {
      throw new DomainError("not_found", "Document not found");
    }

    const isSystemResource =
      !!this.systemOrganizationId &&
      authoritativeOrgId === this.systemOrganizationId;

    // 3. Load all memberships and build full Actor
    const memberships = this.organizationStore
      ? await this.organizationStore.listMembershipsByUserId(actor.userId)
      : (actor.memberships ?? []);

    const fullActor = buildActor({
      userId: actor.userId,
      globalRole: actor.globalRole,
      role: actor.role,
      memberships,
    });

    // 4. Build ResourceContext
    const resourceContext: ResourceContext = {
      organizationId: authoritativeOrgId,
      resourceType: "document",
      resourceId: doc.id,
      courseId: doc.courseId ?? undefined,
      isSystemResource,
      isPublicPublication,
      isPublicResource: isPublicPublication,
    };

    // 5. Policy Check (Action: "document:read")
    if (!this.policy.can(fullActor, "document:read", resourceContext)) {
      const targetMembership = memberships.find(
        (m) => m.organizationId === authoritativeOrgId,
      );
      if (targetMembership) {
        throw new DomainError(
          "forbidden",
          "Role does not permit reading this document",
        );
      }
      throw new DomainError("not_found", "Document not found");
    }

    // For non-official documents: non-privileged users must own the document or have course access
    if (!isPrivileged && !isPublicPublication && doc.ownerUserId !== actor.userId) {
      if (doc.courseId && this.courseStore) {
        const course = await this.courseStore.findByIdForUser(
          doc.courseId as CourseId,
          actor.userId,
          this.systemOrganizationId,
        );
        if (!course) {
          throw new DomainError("not_found", "Document not found");
        }
      } else {
        throw new DomainError("not_found", "Document not found");
      }
    }

    // Resolve linked course information
    let courseInfo: { id: string; name: string } | null = null;
    if (doc.courseId && this.courseStore) {
      const course = await this.courseStore.findByIdForUser(
        doc.courseId as CourseId,
        actor.userId,
        this.systemOrganizationId,
      );
      if (course) {
        courseInfo = { id: course.id, name: course.name };
      }
    }

    // Resolve linked module information
    const moduleList: Array<{ id: string; title: string }> = [];
    let lessonCount = 0;
    if (this.moduleStore) {
      const mod = await this.moduleStore.findByDocument(documentId);
      if (mod) {
        moduleList.push({ id: mod.id, title: mod.title });
        if (this.lessonStore) {
          const lessons = await this.lessonStore.listByModule(mod.id);
          lessonCount = lessons.length;
        }
      }
    }

    // Count chunks
    let chunkCount = 0;
    if (this.chunkStore) {
      const chunks = await this.chunkStore.listByDocument(documentId);
      chunkCount = chunks.length;
    }

    // Count flashcards
    let flashcardCount = 0;
    if (this.flashcardStore) {
      if (doc.courseId) {
        const cards = await this.flashcardStore.listByCourse(doc.courseId, organizationId);
        flashcardCount = cards.filter((c) => c.documentId === documentId).length;
      } else {
        const cards = await this.flashcardStore.listByOrganization(organizationId);
        flashcardCount = cards.filter((c) => c.documentId === documentId).length;
      }
    }

    // Count quizzes
    let quizCount = 0;
    if (this.quizStore) {
      if (doc.courseId) {
        const qz = await this.quizStore.listByCourse(doc.courseId, organizationId);
        quizCount = qz.filter((q) => q.documentId === documentId).length;
      } else {
        const qz = await this.quizStore.listByOrganization(organizationId);
        quizCount = qz.filter((q) => q.documentId === documentId).length;
      }
    }

    // Count generated content drafts
    let generatedContentCount = 0;
    if (this.generatedContentStore) {
      const contents = await this.generatedContentStore.listByDocument(documentId, organizationId);
      generatedContentCount = contents.length;
    }

    return {
      ...toDocumentResource(doc),
      storage_key: doc.storageKey,
      page_count: doc.pageCount,
      usage: {
        course: courseInfo,
        modules: moduleList,
        lessons_count: lessonCount,
        flashcards_count: flashcardCount,
        quizzes_count: quizCount,
        chunks_count: chunkCount,
        generated_contents_count: generatedContentCount,
      },
    };
  }

  /**
   * Update a document's metadata (original_name, course_id).
   * Renaming does NOT mutate the storage_key to keep physical storage and references stable.
   */
  async updateDocument(
    actor: Actor,
    organizationId: OrganizationId,
    documentId: DocumentId,
    input: { originalName?: string; courseId?: string | null },
  ): Promise<DocumentResource> {
    await this.authorize(actor, organizationId, "document:read");

    const doc = await this.store.findByIdForOrganization(
      documentId,
      organizationId,
    );
    if (!doc) {
      throw new DomainError("not_found", "Document not found");
    }

    let updated = false;
    let newOriginalName = doc.originalName;
    let newCourseId = doc.courseId;

    if (input.originalName !== undefined) {
      const trimmed = input.originalName.trim();
      if (!trimmed) {
        throw new DomainError("bad_request", "File name cannot be empty");
      }
      if (trimmed.length > 255) {
        throw new DomainError("bad_request", "File name must not exceed 255 characters");
      }
      newOriginalName = trimmed;
      updated = true;
    }

    if (input.courseId !== undefined) {
      if (input.courseId === null) {
        newCourseId = null;
        updated = true;
      } else {
        if (this.courseStore) {
          const course = await this.courseStore.findByIdForUser(
            input.courseId as CourseId,
            actor.userId,
          );
          if (!course || course.organizationId !== organizationId) {
            throw new DomainError("bad_request", "Course does not belong to this organization");
          }
        }
        newCourseId = input.courseId as CourseId;
        updated = true;
      }
    }

    if (updated) {
      const updatedRecord: DocumentRecord = {
        ...doc,
        originalName: newOriginalName,
        courseId: newCourseId,
        updatedAt: new Date().toISOString(),
      };
      await this.store.update(updatedRecord);
      return toDocumentResource(updatedRecord);
    }

    return toDocumentResource(doc);
  }

  /**
   * Validates multi-course associations and cascades cleanup for a deleted document.
   *
   * Invariants:
   * 1. Multi-course Guard: If this document has active accepted contents in ANY published course,
   *    deletion is strictly BLOCKED with 409 Conflict.
   * 2. Unpublished cleanup: For unpublished courses, deletes generated content, attributable
   *    materialized lessons, flashcards, and quizzes so no orphan records are left behind.
   */
  private async validateAndCascadeDocumentDeletion(
    documentId: DocumentId,
    organizationId: OrganizationId,
    doc: DocumentRecord,
    tx?: any,
  ): Promise<void> {
    const db = tx ?? (this.store as unknown as { db?: any })?.db;
    if (!db) {
      if (this.chunkStore) {
        await this.chunkStore.deleteByDocument(documentId);
      }
      if (this.generatedContentStore) {
        await this.generatedContentStore.deleteByDocument(documentId, organizationId);
      }
      if (this.generationJobStore) {
        await this.generationJobStore.deleteByDocument(documentId, organizationId);
      }
      return;
    }

    // 1. Identify all courses associated with this document (directly or via generated_contents)
    const associatedCourseIds = new Set<string>();
    if (doc.courseId) {
      associatedCourseIds.add(doc.courseId);
    }

    const genRows = await db
      .select({
        id: generatedContents.id,
        courseId: generatedContents.courseId,
        status: generatedContents.status,
        materializedLessonId: generatedContents.materializedLessonId,
      })
      .from(generatedContents)
      .where(
        and(
          eq(generatedContents.documentId, documentId as any),
          isNull(generatedContents.deletedAt),
        ),
      );

    for (const g of genRows) {
      if (g.courseId) {
        associatedCourseIds.add(g.courseId);
      }
    }

    if (associatedCourseIds.size > 0) {
      const courseRows = await db
        .select({
          id: courses.id,
          status: courses.status,
          name: courses.name,
        })
        .from(courses)
        .where(inArray(courses.id, Array.from(associatedCourseIds) as any));

      const publishedCourseIds = new Set(
        courseRows.filter((c: any) => c.status === "published").map((c: any) => c.id),
      );

      // Multi-Course Guard: check if any published course has accepted content from this document
      const hasAcceptedInPublished = genRows.some(
        (g: any) => g.status === "accepted" && publishedCourseIds.has(g.courseId),
      );

      if (hasAcceptedInPublished) {
        throw new DomainError(
          "conflict",
          "امکان حذف این فایل وجود ندارد، زیرا محتوای فعال و تأییدشده آن در یک یا چند دوره منتشرشده قرار دارد.",
        );
      }
    }

    // 2. Cascade cleanup for attributable entities in unpublished courses
    const lessonIdsToDelete: string[] = [];
    for (const g of genRows) {
      if (g.materializedLessonId) {
        lessonIdsToDelete.push(g.materializedLessonId);
      }
    }

    if (lessonIdsToDelete.length > 0) {
      const sharedLessons = await db
        .select({ materializedLessonId: generatedContents.materializedLessonId })
        .from(generatedContents)
        .where(
          and(
            inArray(generatedContents.materializedLessonId, lessonIdsToDelete as any),
            ne(generatedContents.documentId, documentId as any),
          ),
        );
      const sharedLessonSet = new Set(sharedLessons.map((s: any) => s.materializedLessonId));
      const unsharedLessonIds = lessonIdsToDelete.filter((id) => !sharedLessonSet.has(id));

      if (unsharedLessonIds.length > 0) {
        await db
          .update(modules)
          .set({ previewLessonId: null, updatedAt: new Date() })
          .where(inArray(modules.previewLessonId, unsharedLessonIds as any));

        await db
          .delete(lessonProgress)
          .where(inArray(lessonProgress.lessonId, unsharedLessonIds as any));

        await db
          .delete(lessons)
          .where(inArray(lessons.id, unsharedLessonIds as any));
      }
    }

    // Cascade flashcards
    const flashcardRows = await db
      .select({ id: flashcards.id })
      .from(flashcards)
      .where(eq(flashcards.documentId, documentId as any));
    const flashcardIds = flashcardRows.map((f: any) => f.id);
    if (flashcardIds.length > 0) {
      await db
        .delete(userFlashcardSchedules)
        .where(inArray(userFlashcardSchedules.flashcardId, flashcardIds));
      await db
        .delete(flashcardReviews)
        .where(inArray(flashcardReviews.flashcardId, flashcardIds));
      await db
        .delete(flashcardStudySessionCards)
        .where(inArray(flashcardStudySessionCards.flashcardId, flashcardIds));
      await db
        .delete(flashcards)
        .where(inArray(flashcards.id, flashcardIds));
    }

    // Cascade quizzes
    const quizRows = await db
      .select({ id: quizzes.id })
      .from(quizzes)
      .where(eq(quizzes.documentId, documentId as any));
    const quizIds = quizRows.map((q: any) => q.id);
    if (quizIds.length > 0) {
      await db
        .delete(quizAttempts)
        .where(inArray(quizAttempts.quizId, quizIds));
      await db
        .delete(quizQuestions)
        .where(inArray(quizQuestions.quizId, quizIds));
      await db
        .delete(quizzes)
        .where(inArray(quizzes.id, quizIds));
    }

    // Cascade generated contents & citations
    if (genRows.length > 0) {
      await db
        .delete(generatedContentCitations)
        .where(inArray(generatedContentCitations.generatedContentId, genRows.map((g: any) => g.id)));
      await db
        .delete(generatedContents)
        .where(eq(generatedContents.documentId, documentId as any));
    }

    // Cascade generation jobs and chunks
    await db
      .delete(generationChunks)
      .where(eq(generationChunks.documentId, documentId as any));
    await db
      .delete(generationJobs)
      .where(eq(generationJobs.documentId, documentId as any));
  }

  /**
   * Delete a document bypassing organization membership checks (Admin only).
   */
  async adminDeleteDocument(
    actor: Actor,
    organizationId: OrganizationId,
    documentId: DocumentId,
  ): Promise<void> {
    if (
      actor.role !== "platform_admin" &&
      actor.globalRole !== "platform_admin" &&
      actor.role !== "course_editor" &&
      actor.globalRole !== "course_editor"
    ) {
      throw new DomainError("forbidden", "Only platform admins and course editors can use this operation");
    }

    const doc = await this.store.findByIdForOrganization(
      documentId,
      organizationId,
    );
    if (!doc) {
      throw new DomainError("not_found", "Document not found");
    }

    // Safely delete document and check storage references within coordinated lock
    let shouldDeletePhysical = false;
    const db = (this.store as unknown as { db?: any })?.db;
    if (db && typeof db.transaction === "function") {
      await db.transaction(async (tx: any) => {
        // Multi-course guard and atomic cascading cleanup
        await this.validateAndCascadeDocumentDeletion(documentId, organizationId, doc, tx);

        await StorageLockCoordinator.withLock(
          organizationId,
          doc.storageKey,
          tx,
          async () => {
            // Soft-delete the metadata row first so concurrent checks see it as deleted.
            await this.store.delete(documentId);

            // Check if any other active document in the organization shares this storageKey
            const remainingActiveDocs = await this.store.listByOrganization(organizationId);
            const isStorageShared = remainingActiveDocs.some(
              (d) => d.id !== documentId && d.storageKey === doc.storageKey,
            );
            if (!isStorageShared) {
              shouldDeletePhysical = true;
            }
          },
        );
      });

      // Remove the file from physical storage strictly AFTER the DB transaction has successfully committed!
      // To eliminate race conditions with concurrent Imports, re-verify active references under StorageLockCoordinator.
      if (shouldDeletePhysical) {
        await StorageLockCoordinator.withLock(
          organizationId,
          doc.storageKey,
          (this.store as unknown as { db?: any })?.db,
          async () => {
            const remainingActiveDocs = await this.store.listByOrganization(organizationId);
            const isStorageShared = remainingActiveDocs.some(
              (d) => d.id !== documentId && d.storageKey === doc.storageKey,
            );
            if (!isStorageShared) {
              await this.storageProvider.delete(doc.storageKey).catch(() => {});
            }
          },
        );
      }
    } else {
      await StorageLockCoordinator.withLock(
        organizationId,
        doc.storageKey,
        undefined,
        async () => {
          await this.store.delete(documentId);
          const remainingActiveDocs = await this.store.listByOrganization(organizationId);
          const isStorageShared = remainingActiveDocs.some(
            (d) => d.id !== documentId && d.storageKey === doc.storageKey,
          );
          if (!isStorageShared) {
            await this.storageProvider.delete(doc.storageKey).catch(() => {});
          }
        },
      );
    }

    if (this.auditService) {
      await this.auditService.emit([
        auditDocumentDeleted(
          actor.userId,
          organizationId,
          documentId,
          doc.courseId ?? "",
        ),
      ]);
    }
  }

  /**
   * Download a document bypassing organization membership checks (Admin only).
   * Streams the document instead of loading it entirely into memory.
   */
  async adminDownloadDocument(
    actor: Actor,
    organizationId: OrganizationId,
    documentId: DocumentId,
  ): Promise<{ stream: NodeJS.ReadableStream; sizeBytes: number; mimeType: string; originalName: string }> {
    if (
      actor.role !== "platform_admin" &&
      actor.globalRole !== "platform_admin" &&
      actor.role !== "content_worker" &&
      actor.globalRole !== "content_worker" &&
      actor.role !== "course_editor" &&
      actor.globalRole !== "course_editor"
    ) {
      throw new DomainError("forbidden", "Only platform admins, content workers and course editors can use this operation");
    }

    const doc = await this.store.findByIdForOrganization(
      documentId,
      organizationId,
    );
    if (!doc) {
      throw new DomainError("not_found", "Document not found");
    }

    try {
      let stream: NodeJS.ReadableStream;
      if (this.storageProvider.readStream) {
        stream = await this.storageProvider.readStream(doc.storageKey);
      } else {
        const data = await this.storageProvider.read(doc.storageKey);
        // Fallback for providers that don't implement stream
        const { Readable } = await import("node:stream");
        stream = Readable.from(data);
      }

      return {
        stream,
        sizeBytes: doc.sizeBytes,
        mimeType: doc.mimeType,
        originalName: doc.originalName,
      };
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === "ENOENT") {
        throw new DomainError("not_found", "Document file not found in storage");
      }
      throw err;
    }
  }

  /**
   * Soft-delete a document and remove its file from storage and source-owned data (chunks).
   *
   * Authorization: requires document:read. Non-disclosing 404 if the
   * document does not exist or belongs to another organization.
   */
  async deleteDocument(
    actor: Actor,
    organizationId: OrganizationId,
    documentId: DocumentId,
  ): Promise<void> {
    await this.authorize(actor, organizationId, "document:read");

    const doc = await this.store.findByIdForOrganization(
      documentId,
      organizationId,
    );
    if (!doc) {
      throw new DomainError("not_found", "Document not found");
    }

    // Safely delete document and check storage references within coordinated lock
    let shouldDeletePhysical = false;
    const db = (this.store as unknown as { db?: any })?.db;
    if (db && typeof db.transaction === "function") {
      await db.transaction(async (tx: any) => {
        // Multi-course guard and atomic cascading cleanup
        await this.validateAndCascadeDocumentDeletion(documentId, organizationId, doc, tx);

        await StorageLockCoordinator.withLock(
          organizationId,
          doc.storageKey,
          tx,
          async () => {
            // Soft-delete the metadata row first so concurrent checks see it as deleted.
            await this.store.delete(documentId);

            // Check if any other active document in the organization shares this storageKey
            const remainingActiveDocs = await this.store.listByOrganization(organizationId);
            const isStorageShared = remainingActiveDocs.some(
              (d) => d.id !== documentId && d.storageKey === doc.storageKey,
            );
            if (!isStorageShared) {
              shouldDeletePhysical = true;
            }
          },
        );
      });

      // Remove file strictly AFTER DB transaction has successfully committed
      // To eliminate race conditions with concurrent Imports, re-verify active references under StorageLockCoordinator.
      if (shouldDeletePhysical) {
        await StorageLockCoordinator.withLock(
          organizationId,
          doc.storageKey,
          (this.store as unknown as { db?: any })?.db,
          async () => {
            const remainingActiveDocs = await this.store.listByOrganization(organizationId);
            const isStorageShared = remainingActiveDocs.some(
              (d) => d.id !== documentId && d.storageKey === doc.storageKey,
            );
            if (!isStorageShared) {
              await this.storageProvider.delete(doc.storageKey).catch(() => {});
            }
          },
        );
      }
    } else {
      await StorageLockCoordinator.withLock(
        organizationId,
        doc.storageKey,
        undefined,
        async () => {
          await this.store.delete(documentId);
          const remainingActiveDocs = await this.store.listByOrganization(organizationId);
          const isStorageShared = remainingActiveDocs.some(
            (d) => d.id !== documentId && d.storageKey === doc.storageKey,
          );
          if (!isStorageShared) {
            await this.storageProvider.delete(doc.storageKey).catch(() => {});
          }
        },
      );
    }

    if (this.auditService) {
      await this.auditService.emit([
        auditDocumentDeleted(
          actor.userId,
          organizationId,
          documentId,
          doc.courseId ?? "",
        ),
      ]);
    }
  }

  /**
   * Bulk delete documents with partial-failure reporting.
   */
  async bulkDelete(
    actor: Actor,
    organizationId: OrganizationId,
    documentIds: DocumentId[],
  ): Promise<BulkOperationResponse> {
    await this.authorize(actor, organizationId, "document:read");

    const results: BulkOperationItemResult[] = [];
    let succeeded = 0;
    let failed = 0;

    for (const docId of documentIds) {
      try {
        await this.deleteDocument(actor, organizationId, docId);
        results.push({ document_id: docId, success: true });
        succeeded++;
      } catch (err) {
        failed++;
        const code =
          err instanceof DomainError
            ? err.code
            : "delete_failed";
        const message = err instanceof Error ? err.message : "Failed to delete document";
        results.push({
          document_id: docId,
          success: false,
          error: { code, message },
        });
      }
    }

    return {
      request_id: randomUUID(),
      total: documentIds.length,
      succeeded,
      failed,
      results,
    };
  }

  /**
   * Bulk attach / move documents to a course with partial-failure reporting.
   */
  async bulkAttachCourse(
    actor: Actor,
    organizationId: OrganizationId,
    documentIds: DocumentId[],
    courseId: CourseId | null,
  ): Promise<BulkOperationResponse> {
    await this.authorize(actor, organizationId, "document:read");

    const results: BulkOperationItemResult[] = [];
    let succeeded = 0;
    let failed = 0;

    for (const docId of documentIds) {
      try {
        await this.updateDocument(actor, organizationId, docId, { courseId });
        results.push({ document_id: docId, success: true });
        succeeded++;
      } catch (err) {
        failed++;
        const code =
          err instanceof DomainError
            ? err.code
            : "update_failed";
        const message = err instanceof Error ? err.message : "Failed to attach course";
        results.push({
          document_id: docId,
          success: false,
          error: { code, message },
        });
      }
    }

    return {
      request_id: randomUUID(),
      total: documentIds.length,
      succeeded,
      failed,
      results,
    };
  }

  /**
   * Bulk reprocess documents with partial-failure reporting.
   */
  async bulkReprocess(
    actor: Actor,
    organizationId: OrganizationId,
    documentIds: DocumentId[],
    processingService: DocumentProcessingService,
  ): Promise<BulkOperationResponse> {
    await this.authorize(actor, organizationId, "document:read");

    const results: BulkOperationItemResult[] = [];
    let succeeded = 0;
    let failed = 0;

    for (const docId of documentIds) {
      try {
        await processingService.reprocessDocument(actor, organizationId, docId);
        results.push({ document_id: docId, success: true });
        succeeded++;
      } catch (err) {
        failed++;
        const code =
          err instanceof DomainError
            ? err.code
            : "reprocess_failed";
        const message = err instanceof Error ? err.message : "Failed to reprocess document";
        results.push({
          document_id: docId,
          success: false,
          error: { code, message },
        });
      }
    }

    return {
      request_id: randomUUID(),
      total: documentIds.length,
      succeeded,
      failed,
      results,
    };
  }
}
