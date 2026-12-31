/**
 * Drizzle-backed implementations of ModuleStore, LessonStore, and ProgressStore.
 *
 * These implement the store interfaces defined in learning-store.ts.
 * They are wired at the production composition root (composeProduction.ts).
 *
 * Date handling: PostgreSQL timestamptz values are mapped to ISO strings
 * on read to match the domain shape expected by in-memory stores.
 */

import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { DbClient } from "@avana/database/client";
import {
  subCourseGroups,
  modules,
  lessons,
  lessonProgress,
  documents,
  documentChunks,
  protectedPackLicenses,
} from "@avana/database/schema";
import type {
  ModuleRecord,
  LessonRecord,
  LessonProgressRecord,
  SubCourseGroupRecord,
  SubCourseGroupStore,
  ModuleStore,
  LessonStore,
  ProgressStore,
  DocumentRecord,
  DocumentChunkRecord,
  DocumentStore,
  DocumentChunkStore,
} from "./learning-store.js";
import {
  type CourseId,
  type DocumentChunkId,
  type DocumentId,
  type LessonId,
  type ModuleId,
  type OrganizationId,
  type SubCourseGroupId,
  type UserId,
  DomainError,
  isUUID,
} from "@avana/domain";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toSubCourseGroupRecord(row: {
  id: string;
  courseId: string;
  title: string;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}): SubCourseGroupRecord {
  return {
    id: row.id as SubCourseGroupId,
    courseId: row.courseId as CourseId,
    title: row.title,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

function toModuleRecord(row: {
  id: string;
  courseId: string;
  documentId?: string | null;
  subCourseGroupId?: string | null;
  title: string;
  description: string | null;
  sortOrder: number;
  previewLessonId?: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}): ModuleRecord {
  return {
    id: row.id as ModuleId,
    courseId: row.courseId as CourseId,
    documentId: (row.documentId as DocumentId) ?? null,
    subCourseGroupId: (row.subCourseGroupId as SubCourseGroupId) ?? null,
    title: row.title,
    description: row.description,
    sortOrder: row.sortOrder,
    previewLessonId: (row.previewLessonId as LessonId) ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

function toLessonRecord(row: {
  id: string;
  moduleId: string;
  title: string;
  contentType: string;
  contentMarkdown: string;
  sortOrder: number;
  estimatedMinutes: number | null;
  publicationStatus: string;
  reference?: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}): LessonRecord {
  return {
    id: row.id as LessonId,
    moduleId: row.moduleId as ModuleId,
    title: row.title,
    contentType: row.contentType,
    contentMarkdown: row.contentMarkdown,
    sortOrder: row.sortOrder,
    estimatedMinutes: row.estimatedMinutes,
    publicationStatus: row.publicationStatus as "draft" | "published",
    reference: row.reference ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

function toProgressRecord(row: {
  id: string;
  userId: string;
  lessonId: string;
  completed: boolean;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): LessonProgressRecord {
  return {
    id: row.id,
    userId: row.userId as UserId,
    lessonId: row.lessonId as LessonId,
    completed: row.completed,
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// AI Learning Engine helpers (PR6-1)
// ---------------------------------------------------------------------------

function toDocumentRecord(row: {
  id: string;
  organizationId: string;
  courseId: string | null;
  ownerUserId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
  pageCount: number | null;
  status: string;
  errorCode: string | null;
  retryCount: number;
  qualityScore: number | null;
  qualityLevel: string | null;
  qualityReport: unknown | null;
  qualityAnalyzedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}): DocumentRecord {
  return {
    id: row.id as DocumentId,
    organizationId: row.organizationId as OrganizationId,
    courseId: (row.courseId as CourseId | null) ?? null,
    ownerUserId: row.ownerUserId as UserId,
    originalName: row.originalName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    storageKey: row.storageKey,
    pageCount: row.pageCount,
    status: row.status as DocumentRecord["status"],
    errorCode: row.errorCode,
    retryCount: row.retryCount,
    qualityScore: row.qualityScore,
    qualityLevel: row.qualityLevel,
    qualityReport: (row.qualityReport as Record<string, unknown>) ?? null,
    qualityAnalyzedAt: row.qualityAnalyzedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

function toDocumentChunkRecord(row: {
  id: string;
  documentId: string;
  organizationId: string;
  sequence: number;
  heading: string | null;
  content: string;
  startPage: number;
  endPage: number;
  tokenEstimate: number;
  contentHash: string;
  createdAt: Date;
}): DocumentChunkRecord {
  return {
    id: row.id as DocumentChunkId,
    documentId: row.documentId as DocumentId,
    organizationId: row.organizationId as OrganizationId,
    sequence: row.sequence,
    heading: row.heading,
    content: row.content,
    startPage: row.startPage,
    endPage: row.endPage,
    tokenEstimate: row.tokenEstimate,
    contentHash: row.contentHash,
    createdAt: row.createdAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// DrizzleModuleStore
// ---------------------------------------------------------------------------

export class DrizzleModuleStore implements ModuleStore {
  constructor(private readonly db: DbClient) {}

  async listByCourse(courseId: CourseId): Promise<ModuleRecord[]> {
    if (!courseId || !isUUID(courseId)) {
      return [];
    }
    const rows = await this.db
      .select()
      .from(modules)
      .where(and(eq(modules.courseId, courseId), isNull(modules.deletedAt)))
      .orderBy(modules.sortOrder);

    return rows.map(toModuleRecord);
  }

  async listByCourses(courseIds: CourseId[]): Promise<ModuleRecord[]> {
    const validIds = courseIds.filter((id) => Boolean(id) && isUUID(id));
    if (validIds.length === 0) {
      return [];
    }
    const rows = await this.db
      .select()
      .from(modules)
      .where(and(inArray(modules.courseId, validIds), isNull(modules.deletedAt)))
      .orderBy(modules.sortOrder);

    return rows.map(toModuleRecord);
  }

  async findByDocument(documentId: DocumentId, courseId?: CourseId): Promise<ModuleRecord | undefined> {
    const conditions = [eq(modules.documentId, documentId), isNull(modules.deletedAt)];
    if (courseId) {
      conditions.push(eq(modules.courseId, courseId));
    }
    const row = await this.db
      .select()
      .from(modules)
      .where(and(...conditions))
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toModuleRecord(row);
  }

  async findById(moduleId: ModuleId): Promise<ModuleRecord | undefined> {
    const row = await this.db
      .select()
      .from(modules)
      .where(eq(modules.id, moduleId))
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toModuleRecord(row);
  }

  async listByIds(moduleIds: ModuleId[]): Promise<ModuleRecord[]> {
    if (moduleIds.length === 0) return [];
    const rows = await this.db
      .select()
      .from(modules)
      .where(and(inArray(modules.id, moduleIds), isNull(modules.deletedAt)))
      .orderBy(modules.sortOrder);

    return rows.map(toModuleRecord);
  }

  async create(module: ModuleRecord): Promise<ModuleRecord> {
    const [row] = await this.db
      .insert(modules)
      .values({
        id: module.id,
        courseId: module.courseId,
        documentId: module.documentId ?? null,
        subCourseGroupId: module.subCourseGroupId ?? null,
        title: module.title,
        description: module.description,
        sortOrder: module.sortOrder,
        previewLessonId: module.previewLessonId ?? null,
        createdAt: new Date(module.createdAt),
        updatedAt: new Date(module.updatedAt),
      })
      .returning();

    return toModuleRecord(row);
  }

  async update(module: ModuleRecord): Promise<ModuleRecord> {
    const [row] = await this.db
      .update(modules)
      .set({
        documentId: module.documentId ?? null,
        subCourseGroupId: module.subCourseGroupId !== undefined ? (module.subCourseGroupId ?? null) : undefined,
        title: module.title,
        description: module.description,
        sortOrder: module.sortOrder,
        previewLessonId: module.previewLessonId !== undefined ? (module.previewLessonId ?? null) : undefined,
        updatedAt: new Date(module.updatedAt),
        deletedAt: module.deletedAt ? new Date(module.deletedAt) : null,
      })
      .where(eq(modules.id, module.id))
      .returning();

    return toModuleRecord(row);
  }

  async delete(moduleId: ModuleId): Promise<void> {
    await this.db
      .update(modules)
      .set({ deletedAt: new Date() })
      .where(eq(modules.id, moduleId));
  }

  async reorder(
    courseId: CourseId,
    items: Array<{
      id: ModuleId;
      sortOrder: number;
      subCourseGroupId?: SubCourseGroupId | null;
    }>,
  ): Promise<void> {
    for (const item of items) {
      const updatePayload: Record<string, unknown> = {
        sortOrder: item.sortOrder,
        updatedAt: new Date(),
      };
      if (item.subCourseGroupId !== undefined) {
        updatePayload.subCourseGroupId = item.subCourseGroupId ?? null;
      }
      await this.db
        .update(modules)
        .set(updatePayload)
        .where(and(eq(modules.id, item.id), eq(modules.courseId, courseId)));
    }
  }

  async updatePreviewLessonId(moduleId: ModuleId, previewLessonId: LessonId | null): Promise<void> {
    await this.db
      .update(modules)
      .set({ previewLessonId: previewLessonId ?? null, updatedAt: new Date() })
      .where(and(eq(modules.id, moduleId), isNull(modules.deletedAt)));
  }

  async setPreviewLessonIdIfNull(moduleId: ModuleId, previewLessonId: LessonId): Promise<LessonId> {
    const res = await this.db
      .update(modules)
      .set({ previewLessonId, updatedAt: new Date() })
      .where(and(eq(modules.id, moduleId), isNull(modules.previewLessonId), isNull(modules.deletedAt)))
      .returning();
    if (res.length > 0 && res[0].previewLessonId) {
      return res[0].previewLessonId as LessonId;
    }
    const current = await this.findById(moduleId);
    return (current?.previewLessonId as LessonId) || previewLessonId;
  }
}

// ---------------------------------------------------------------------------
// DrizzleSubCourseGroupStore
// ---------------------------------------------------------------------------

export class DrizzleSubCourseGroupStore implements SubCourseGroupStore {
  constructor(private readonly db: DbClient) {}

  async listByCourse(courseId: CourseId): Promise<SubCourseGroupRecord[]> {
    const rows = await this.db
      .select()
      .from(subCourseGroups)
      .where(and(eq(subCourseGroups.courseId, courseId), isNull(subCourseGroups.deletedAt)))
      .orderBy(subCourseGroups.sortOrder);

    return rows.map(toSubCourseGroupRecord);
  }

  async listByCourses(courseIds: CourseId[]): Promise<SubCourseGroupRecord[]> {
    const validIds = courseIds.filter((id) => Boolean(id) && isUUID(id));
    if (validIds.length === 0) {
      return [];
    }
    const rows = await this.db
      .select()
      .from(subCourseGroups)
      .where(and(inArray(subCourseGroups.courseId, validIds), isNull(subCourseGroups.deletedAt)))
      .orderBy(subCourseGroups.sortOrder);

    return rows.map(toSubCourseGroupRecord);
  }

  async findById(id: SubCourseGroupId): Promise<SubCourseGroupRecord | undefined> {
    const row = await this.db
      .select()
      .from(subCourseGroups)
      .where(and(eq(subCourseGroups.id, id), isNull(subCourseGroups.deletedAt)))
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toSubCourseGroupRecord(row);
  }

  async create(group: SubCourseGroupRecord): Promise<SubCourseGroupRecord> {
    const [row] = await this.db
      .insert(subCourseGroups)
      .values({
        id: group.id,
        courseId: group.courseId,
        title: group.title,
        sortOrder: group.sortOrder,
        createdAt: new Date(group.createdAt),
        updatedAt: new Date(group.updatedAt),
      })
      .returning();

    return toSubCourseGroupRecord(row);
  }

  async update(group: SubCourseGroupRecord): Promise<SubCourseGroupRecord> {
    const [row] = await this.db
      .update(subCourseGroups)
      .set({
        title: group.title,
        sortOrder: group.sortOrder,
        updatedAt: new Date(group.updatedAt),
        deletedAt: group.deletedAt ? new Date(group.deletedAt) : null,
      })
      .where(eq(subCourseGroups.id, group.id))
      .returning();

    return toSubCourseGroupRecord(row);
  }

  async delete(id: SubCourseGroupId): Promise<void> {
    // Unlink modules belonging to this group
    await this.db
      .update(modules)
      .set({ subCourseGroupId: null, updatedAt: new Date() })
      .where(eq(modules.subCourseGroupId, id));

    await this.db
      .update(subCourseGroups)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(subCourseGroups.id, id));
  }

  async reorder(courseId: CourseId, groupIds: SubCourseGroupId[]): Promise<void> {
    for (let i = 0; i < groupIds.length; i++) {
      await this.db
        .update(subCourseGroups)
        .set({ sortOrder: i, updatedAt: new Date() })
        .where(and(eq(subCourseGroups.id, groupIds[i]!), eq(subCourseGroups.courseId, courseId)));
    }
  }
}

// ---------------------------------------------------------------------------
// DrizzleLessonStore
// ---------------------------------------------------------------------------

export class DrizzleLessonStore implements LessonStore {
  constructor(private readonly db: DbClient) {}

  async listByModule(moduleId: ModuleId): Promise<LessonRecord[]> {
    const rows = await this.db
      .select()
      .from(lessons)
      .where(and(eq(lessons.moduleId, moduleId), isNull(lessons.deletedAt)))
      .orderBy(lessons.sortOrder);

    return rows.map(toLessonRecord);
  }

  async listByModules(moduleIds: ModuleId[]): Promise<LessonRecord[]> {
    if (moduleIds.length === 0) return [];
    const rows = await this.db
      .select()
      .from(lessons)
      .where(
        and(inArray(lessons.moduleId, moduleIds), isNull(lessons.deletedAt)),
      )
      .orderBy(lessons.sortOrder);

    return rows.map(toLessonRecord);
  }

  async findById(lessonId: LessonId): Promise<LessonRecord | undefined> {
    const row = await this.db
      .select()
      .from(lessons)
      .where(eq(lessons.id, lessonId))
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toLessonRecord(row);
  }

  async listByIds(lessonIds: LessonId[]): Promise<LessonRecord[]> {
    if (lessonIds.length === 0) return [];
    const rows = await this.db
      .select()
      .from(lessons)
      .where(and(inArray(lessons.id, lessonIds), isNull(lessons.deletedAt)))
      .orderBy(lessons.sortOrder);

    return rows.map(toLessonRecord);
  }

  async create(lesson: LessonRecord): Promise<LessonRecord> {
    const [row] = await this.db
      .insert(lessons)
      .values({
        id: lesson.id,
        moduleId: lesson.moduleId,
        title: lesson.title,
        contentType: lesson.contentType,
        contentMarkdown: lesson.contentMarkdown,
        sortOrder: lesson.sortOrder,
        estimatedMinutes: lesson.estimatedMinutes,
        publicationStatus: lesson.publicationStatus,
        reference: lesson.reference ?? null,
        createdAt: new Date(lesson.createdAt),
        updatedAt: new Date(lesson.updatedAt),
      })
      .returning();

    return toLessonRecord(row);
  }

  async update(lesson: LessonRecord): Promise<LessonRecord> {
    const [row] = await this.db
      .update(lessons)
      .set({
        title: lesson.title,
        contentType: lesson.contentType,
        contentMarkdown: lesson.contentMarkdown,
        sortOrder: lesson.sortOrder,
        estimatedMinutes: lesson.estimatedMinutes,
        publicationStatus: lesson.publicationStatus,
        reference: lesson.reference !== undefined ? (lesson.reference ? lesson.reference.trim() : null) : undefined,
        updatedAt: new Date(lesson.updatedAt),
        deletedAt: lesson.deletedAt ? new Date(lesson.deletedAt) : null,
      })
      .where(eq(lessons.id, lesson.id))
      .returning();

    return toLessonRecord(row);
  }

  async delete(lessonId: LessonId): Promise<void> {
    await this.db
      .update(lessons)
      .set({ deletedAt: new Date() })
      .where(eq(lessons.id, lessonId));
  }
}

// ---------------------------------------------------------------------------
// DrizzleProgressStore
// ---------------------------------------------------------------------------

export class DrizzleProgressStore implements ProgressStore {
  constructor(private readonly db: DbClient) {}

  async listByUserAndCourse(
    userId: UserId,
    courseId: CourseId,
  ): Promise<LessonProgressRecord[]> {
    if (!courseId || !isUUID(courseId) || !userId || !isUUID(userId)) {
      return [];
    }
    const rows = await this.db
      .select({
        id: lessonProgress.id,
        userId: lessonProgress.userId,
        lessonId: lessonProgress.lessonId,
        completed: lessonProgress.completed,
        completedAt: lessonProgress.completedAt,
        createdAt: lessonProgress.createdAt,
        updatedAt: lessonProgress.updatedAt,
      })
      .from(lessonProgress)
      .innerJoin(lessons, eq(lessons.id, lessonProgress.lessonId))
      .innerJoin(modules, eq(modules.id, lessons.moduleId))
      .where(
        and(eq(lessonProgress.userId, userId), eq(modules.courseId, courseId)),
      );

    return rows.map(toProgressRecord);
  }

  async findByUserAndLesson(
    userId: UserId,
    lessonId: LessonId,
  ): Promise<LessonProgressRecord | undefined> {
    const row = await this.db
      .select()
      .from(lessonProgress)
      .where(
        and(
          eq(lessonProgress.userId, userId),
          eq(lessonProgress.lessonId, lessonId),
        ),
      )
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toProgressRecord(row);
  }

  async upsert(record: LessonProgressRecord): Promise<LessonProgressRecord> {
    // Check for existing record by user+lesson pair
    const existing = await this.findByUserAndLesson(
      record.userId,
      record.lessonId,
    );

    if (existing) {
      const [row] = await this.db
        .update(lessonProgress)
        .set({
          completed: record.completed,
          completedAt: record.completedAt ? new Date(record.completedAt) : null,
          updatedAt: new Date(record.updatedAt),
        })
        .where(eq(lessonProgress.id, existing.id))
        .returning();

      return toProgressRecord(row);
    }

    const [row] = await this.db
      .insert(lessonProgress)
      .values({
        id: record.id,
        userId: record.userId,
        lessonId: record.lessonId,
        completed: record.completed,
        completedAt: record.completedAt ? new Date(record.completedAt) : null,
        createdAt: new Date(record.createdAt),
        updatedAt: new Date(record.updatedAt),
      })
      .returning();

    return toProgressRecord(row);
  }

  async countCompletedByUser(userId: UserId): Promise<number> {
    const result = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(lessonProgress)
      .where(
        and(
          eq(lessonProgress.userId, userId),
          eq(lessonProgress.completed, true),
        ),
      );

    return Number(result[0]?.count ?? 0);
  }
}

// ---------------------------------------------------------------------------
// DrizzleDocumentStore
// ---------------------------------------------------------------------------

export class DrizzleDocumentStore implements DocumentStore {
  constructor(private readonly db: DbClient) {}

  async findById(id: DocumentId): Promise<DocumentRecord | undefined> {
    const row = await this.db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.id, id),
          isNull(documents.deletedAt),
        ),
      )
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toDocumentRecord(row);
  }

  async findByIdForOrganization(
    id: DocumentId,
    organizationId: OrganizationId,
  ): Promise<DocumentRecord | undefined> {
    const row = await this.db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.id, id),
          eq(documents.organizationId, organizationId),
          isNull(documents.deletedAt),
        ),
      )
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toDocumentRecord(row);
  }

  async findByIdForOwner(
    id: DocumentId,
    organizationId: OrganizationId,
    ownerUserId: UserId,
  ): Promise<DocumentRecord | undefined> {
    const row = await this.db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.id, id),
          eq(documents.organizationId, organizationId),
          eq(documents.ownerUserId, ownerUserId),
          isNull(documents.deletedAt),
        ),
      )
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toDocumentRecord(row);
  }

  async listByOrganization(
    organizationId: OrganizationId,
    courseId?: CourseId,
  ): Promise<DocumentRecord[]> {
    const conditions = [
      eq(documents.organizationId, organizationId),
      isNull(documents.deletedAt),
    ];
    if (courseId) {
      conditions.push(eq(documents.courseId, courseId));
    }

    const rows = await this.db
      .select()
      .from(documents)
      .where(and(...conditions))
      .orderBy(asc(documents.createdAt));

    return rows.map(toDocumentRecord);
  }

  async listByOwner(
    organizationId: OrganizationId,
    ownerUserId: UserId,
  ): Promise<DocumentRecord[]> {
    const rows = await this.db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.organizationId, organizationId),
          eq(documents.ownerUserId, ownerUserId),
          isNull(documents.deletedAt),
        ),
      )
      .orderBy(asc(documents.createdAt));

    return rows.map(toDocumentRecord);
  }

  async findByOrganizationAndSha256(
    organizationId: OrganizationId,
    sha256: string,
    courseId?: CourseId | null,
  ): Promise<DocumentRecord | undefined> {
    const conditions = [
      eq(documents.organizationId, organizationId),
      eq(documents.sha256, sha256),
      isNull(documents.deletedAt),
    ];
    if (courseId !== undefined) {
      if (courseId === null) {
        conditions.push(isNull(documents.courseId));
      } else {
        conditions.push(eq(documents.courseId, courseId));
      }
    }

    const row = await this.db
      .select()
      .from(documents)
      .where(and(...conditions))
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toDocumentRecord(row);
  }

  async create(document: DocumentRecord): Promise<DocumentRecord> {
    const courseCondition = document.courseId
      ? eq(documents.courseId, document.courseId)
      : isNull(documents.courseId);

    const existing = document.sha256
      ? await this.db
          .select()
          .from(documents)
          .where(
            and(
              eq(documents.organizationId, document.organizationId),
              courseCondition,
              eq(documents.sha256, document.sha256),
            ),
          )
          .limit(1)
          .then((rows) => rows[0])
      : undefined;

    if (existing) {
      if (existing.deletedAt) {
        const [licenseRef] = await this.db
          .select({ id: protectedPackLicenses.id })
          .from(protectedPackLicenses)
          .where(eq(protectedPackLicenses.documentId, existing.id))
          .limit(1);

        if (licenseRef) {
          // Preserve original documentId so protected_pack_licenses FK & audit history stay intact.
          const [restored] = await this.db
            .update(documents)
            .set({
              ownerUserId: document.ownerUserId,
              originalName: document.originalName,
              mimeType: document.mimeType,
              sizeBytes: document.sizeBytes,
              storageKey: document.storageKey,
              pageCount: document.pageCount,
              status: document.status,
              errorCode: document.errorCode,
              retryCount: document.retryCount,
              qualityScore: document.qualityScore,
              qualityLevel: document.qualityLevel,
              qualityReport: document.qualityReport,
              qualityAnalyzedAt: document.qualityAnalyzedAt ? new Date(document.qualityAnalyzedAt) : null,
              updatedAt: new Date(document.updatedAt),
              deletedAt: null,
            })
            .where(eq(documents.id, existing.id))
            .returning();
          return restored ? toDocumentRecord(restored) : toDocumentRecord(existing);
        }

        await this.db
          .delete(documents)
          .where(eq(documents.id, existing.id));
      } else {
        return toDocumentRecord(existing);
      }
    }

    try {
      const [row] = await this.db
        .insert(documents)
        .values({
          id: document.id,
          organizationId: document.organizationId,
          courseId: document.courseId,
          ownerUserId: document.ownerUserId,
          originalName: document.originalName,
          mimeType: document.mimeType,
          sizeBytes: document.sizeBytes,
          sha256: document.sha256,
          storageKey: document.storageKey,
          pageCount: document.pageCount,
          status: document.status,
          errorCode: document.errorCode,
          retryCount: document.retryCount,
          qualityScore: document.qualityScore,
          qualityLevel: document.qualityLevel,
          qualityReport: document.qualityReport,
          qualityAnalyzedAt: document.qualityAnalyzedAt ? new Date(document.qualityAnalyzedAt) : null,
          createdAt: new Date(document.createdAt),
          updatedAt: new Date(document.updatedAt),
          deletedAt: null,
        })
        .onConflictDoNothing()
        .returning();

      if (!row) {
        const existingActive = await this.findByOrganizationAndSha256(
          document.organizationId,
          document.sha256,
          document.courseId,
        );
        if (existingActive) {
          return existingActive;
        }
        throw new DomainError(
          "conflict",
          "Document could not be created due to a uniqueness conflict with no matching active record.",
          {
            organizationId: document.organizationId,
            courseId: document.courseId,
            sha256: document.sha256,
          },
        );
      }

      return toDocumentRecord(row);
    } catch (err: unknown) {
      if (err instanceof DomainError && err.code === "conflict") {
        throw err;
      }
      const existingActive = await this.findByOrganizationAndSha256(
        document.organizationId,
        document.sha256,
        document.courseId,
      );
      if (existingActive) {
        return existingActive;
      }
      throw err;
    }
  }

  async update(document: DocumentRecord): Promise<DocumentRecord> {
    const [row] = await this.db
      .update(documents)
      .set({
        courseId: document.courseId,
        pageCount: document.pageCount,
        status: document.status,
        errorCode: document.errorCode,
        retryCount: document.retryCount,
        qualityScore: document.qualityScore,
        qualityLevel: document.qualityLevel,
        qualityReport: document.qualityReport,
        qualityAnalyzedAt: document.qualityAnalyzedAt ? new Date(document.qualityAnalyzedAt) : null,
        updatedAt: new Date(document.updatedAt),
      })
      .where(eq(documents.id, document.id))
      .returning();

    if (!row) {
      throw new DomainError("not_found", "Document not found", {
        documentId: document.id,
      });
    }

    return toDocumentRecord(row);
  }

  async reserveForGeneration(
    id: DocumentId,
    organizationId: OrganizationId,
  ): Promise<{ previousStatus: DocumentRecord["status"]; document: DocumentRecord } | undefined> {
    const existing = await this.findByIdForOrganization(id, organizationId);
    if (!existing || existing.status === "pending_generation" || existing.status === "generating") {
      return undefined;
    }
    const previousStatus = existing.status;
    const now = new Date().toISOString();
    const [row] = await this.db
      .update(documents)
      .set({
        status: "pending_generation",
        updatedAt: new Date(now),
      })
      .where(
        and(
          eq(documents.id, id),
          eq(documents.organizationId, organizationId),
          isNull(documents.deletedAt),
          sql`${documents.status} NOT IN ('pending_generation', 'generating')`,
        ),
      )
      .returning();

    if (!row) return undefined;
    return { previousStatus, document: toDocumentRecord(row) };
  }

  async delete(documentId: DocumentId): Promise<void> {
    await this.db
      .update(documents)
      .set({ deletedAt: new Date() })
      .where(eq(documents.id, documentId));
  }
}

// ---------------------------------------------------------------------------
// DrizzleDocumentChunkStore
// ---------------------------------------------------------------------------

export class DrizzleDocumentChunkStore implements DocumentChunkStore {
  constructor(private readonly db: DbClient) {}

  async listByDocument(documentId: DocumentId): Promise<DocumentChunkRecord[]> {
    const rows = await this.db
      .select()
      .from(documentChunks)
      .where(eq(documentChunks.documentId, documentId))
      .orderBy(asc(documentChunks.sequence));

    return rows.map(toDocumentChunkRecord);
  }

  async findByIdForOrganization(
    id: DocumentChunkId,
    organizationId: OrganizationId,
  ): Promise<DocumentChunkRecord | undefined> {
    const row = await this.db
      .select()
      .from(documentChunks)
      .where(
        and(
          eq(documentChunks.id, id),
          eq(documentChunks.organizationId, organizationId),
        ),
      )
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toDocumentChunkRecord(row);
  }

  async createMany(
    chunks: DocumentChunkRecord[],
  ): Promise<DocumentChunkRecord[]> {
    if (chunks.length === 0) return [];

    const rows = await this.db
      .insert(documentChunks)
      .values(
        chunks.map((chunk) => ({
          id: chunk.id,
          documentId: chunk.documentId,
          organizationId: chunk.organizationId,
          sequence: chunk.sequence,
          heading: chunk.heading ? chunk.heading.replace(/\0/g, "") : null,
          content: chunk.content.replace(/\0/g, ""),
          startPage: chunk.startPage,
          endPage: chunk.endPage,
          tokenEstimate: chunk.tokenEstimate,
          contentHash: chunk.contentHash,
          createdAt: new Date(chunk.createdAt),
        })),
      )
      .returning();

    return rows.map(toDocumentChunkRecord);
  }

  async deleteByDocument(documentId: DocumentId): Promise<void> {
    await this.db
      .delete(documentChunks)
      .where(eq(documentChunks.documentId, documentId));
  }
}
