/**
 * Drizzle-backed implementation of CourseStore.
 *
 * Implements the CourseStore interface defined in course-store.ts.
 * Uses db.transaction() for atomic multi-table writes (course + audit).
 *
 * Date handling: PostgreSQL timestamptz values are mapped to ISO strings
 * on read to match the domain shape expected by in-memory stores.
 */

import { and, asc, eq, inArray, isNull, isNotNull, or, sql } from "drizzle-orm";
import type { DbClient } from "@avana/database/client";
import {
  courses,
  courseSlugRedirects,
  auditLogs,
  organizationMemberships,
  courseMemberships,
  coursePublications,
  users,
} from "@avana/database/schema";
import type {
  CourseRecord,
  CourseResolutionResult,
  CreateCourseRecords,
  CourseStore,
  CoursePublicationStore,
} from "./course-store.js";
import type {
  AuditEvent,
  CourseId,
  CoursePublicationId,
  CoursePublicationMetadata,
  CoursePublicationRecord,
  CoursePublicationSnapshot,
  CoursePublicationStatus,
  ExamScope,
  OrganizationId,
  UserId,
} from "@avana/domain";
import {
  DomainError,
  isUUID,
  generateDefaultCourseSlug,
  COURSE_SLUG_MAX_LENGTH,
  buildSlugCandidates,
  isPgUniqueViolationFor,
} from "@avana/domain";

export const COURSE_SLUG_UNIQUE_CONSTRAINTS = [
  "idx_courses_slug",
  "idx_course_slug_redirects_slug",
] as const;

const COURSE_SLUG_LOCK_PREFIX = "course_slug:";
const MAX_NUMERIC_SLUG_ATTEMPTS = 25;

type TxLike = Parameters<Parameters<DbClient["transaction"]>[0]>[0];

export async function acquireCourseSlugLocks(
  tx: TxLike,
  slugs: readonly (string | null | undefined)[],
): Promise<void> {
  const uniqueSorted = Array.from(
    new Set(
      slugs
        .map((s) => (s ?? "").trim().toLowerCase())
        .filter((s) => s.length > 0),
    ),
  ).sort();

  for (const slug of uniqueSorted) {
    const lockKey = `${COURSE_SLUG_LOCK_PREFIX}${slug}`;
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`,
    );
  }
}

export async function isCourseSlugOccupiedInTx(
  tx: TxLike,
  slug: string,
  excludeCourseId?: string,
): Promise<boolean> {
  const clean = slug.trim();
  if (!clean) return false;

  const active = await tx
    .select({ id: courses.id })
    .from(courses)
    .where(
      and(
        eq(courses.slug, clean),
        isNull(courses.deletedAt),
        excludeCourseId ? sql`${courses.id} != ${excludeCourseId}` : undefined,
      ),
    )
    .limit(1);

  if (active.length > 0) return true;

  const redirects = await tx
    .select({ id: courseSlugRedirects.id })
    .from(courseSlugRedirects)
    .where(
      and(
        eq(courseSlugRedirects.slug, clean),
        excludeCourseId
          ? sql`${courseSlugRedirects.courseId} != ${excludeCourseId}`
          : undefined,
      ),
    )
    .limit(1);

  return redirects.length > 0;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type CourseRowInput = {
  id: string;
  organizationId: string;
  name: string;
  slug?: string | null;
  description?: string | null;
  subject?: string | null;
  targetAcademicFields?: unknown;
  status?: string | null;
  isOfficial?: boolean | null;
  examDate: Date | string | null;
  examScope?: unknown;
  officialExamDate?: Date | string | null;
  officialExamScope?: unknown;
  version?: number | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  deletedAt: Date | string | null;
};

function toCourseRecord(row: CourseRowInput): CourseRecord {
  return {
    id: row.id as CourseId,
    organizationId: row.organizationId as OrganizationId,
    name: row.name,
    slug: row.slug ?? null,
    description: row.description ?? null,
    subject: row.subject ?? null,
    targetAcademicFields: Array.isArray(row.targetAcademicFields)
      ? (row.targetAcademicFields as string[])
      : [],
    status: (row.status as CourseRecord["status"]) ?? "published",
    isOfficial: Boolean(row.isOfficial),
    examDate:
      row.examDate instanceof Date
        ? row.examDate.toISOString()
        : row.examDate ?? null,
    examScope: (row.examScope as ExamScope | null) ?? null,
    officialExamDate:
      row.officialExamDate instanceof Date
        ? row.officialExamDate.toISOString()
        : row.officialExamDate ?? null,
    officialExamScope: (row.officialExamScope as ExamScope | null) ?? null,
    version: row.version ?? 1,
    createdAt:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : new Date(row.createdAt).toISOString(),
    updatedAt:
      row.updatedAt instanceof Date
        ? row.updatedAt.toISOString()
        : new Date(row.updatedAt).toISOString(),
    deletedAt:
      row.deletedAt instanceof Date
        ? row.deletedAt.toISOString()
        : (row.deletedAt ? new Date(row.deletedAt).toISOString() : null),
  };
}

// ---------------------------------------------------------------------------
// DrizzleCourseStore
// ---------------------------------------------------------------------------

export class DrizzleCourseStore implements CourseStore {
  constructor(private readonly db: DbClient) {}

  async create(records: CreateCourseRecords): Promise<CourseRecord> {
    const result = await this.db.transaction(async (tx) => {
      const explicitSlug =
        records.course.slug !== undefined &&
        records.course.slug !== null &&
        records.course.slug.trim().length > 0
          ? records.course.slug.trim()
          : null;

      let insertedRow: CourseRowInput | undefined;

      const tryInsertWithSlug = async (slugValue: string) => {
        return tx.transaction(async (sp) => {
          const [row] = await sp
            .insert(courses)
            .values({
              id: records.course.id,
              organizationId: records.course.organizationId,
              name: records.course.name,
              slug: slugValue,
              description: records.course.description ?? null,
              subject: records.course.subject,
              targetAcademicFields: records.course.targetAcademicFields ?? [],
              status: records.course.status ?? "published",
              isOfficial: records.course.isOfficial ?? false,
              examDate: records.course.officialExamDate
                ? new Date(records.course.officialExamDate)
                : null,
              examScope: records.course.officialExamScope ?? null,
              createdAt: new Date(records.course.createdAt),
              updatedAt: new Date(records.course.updatedAt),
            })
            .returning();
          return row;
        });
      };

      if (explicitSlug) {
        await acquireCourseSlugLocks(tx, [explicitSlug]);
        if (await isCourseSlugOccupiedInTx(tx, explicitSlug)) {
          throw new DomainError(
            "conflict",
            "این شناسه (اسلاگ) قبلاً استفاده شده است.",
          );
        }
        try {
          insertedRow = await tryInsertWithSlug(explicitSlug);
        } catch (err) {
          if (isPgUniqueViolationFor(err, COURSE_SLUG_UNIQUE_CONSTRAINTS)) {
            throw new DomainError(
              "conflict",
              "این شناسه (اسلاگ) قبلاً استفاده شده است.",
            );
          }
          throw err;
        }
      } else {
        const baseSlug = generateDefaultCourseSlug({
          id: records.course.id,
          name: records.course.name,
          subject: records.course.subject,
        });
        const shortId = records.course.id.replace(/-/g, "").slice(0, 8).toLowerCase();
        const candidates = buildSlugCandidates(baseSlug, {
          maxNumericAttempts: MAX_NUMERIC_SLUG_ATTEMPTS,
          fallbackSuffix: shortId,
          maxLength: COURSE_SLUG_MAX_LENGTH,
        });

        for (const candidate of candidates) {
          await acquireCourseSlugLocks(tx, [candidate]);
          if (await isCourseSlugOccupiedInTx(tx, candidate)) {
            continue;
          }
          try {
            insertedRow = await tryInsertWithSlug(candidate);
            break;
          } catch (err) {
            if (isPgUniqueViolationFor(err, COURSE_SLUG_UNIQUE_CONSTRAINTS)) {
              // Savepoint rolled back; outer transaction remains healthy for the next candidate.
              continue;
            }
            // Non-slug errors (FK, NOT NULL, PK collision, timeouts, etc.) fail immediately.
            throw err;
          }
        }

        if (!insertedRow) {
          throw new DomainError(
            "conflict",
            "تولید شناسه یکتا برای دوره با خطا مواجه شد. لطفاً مجدداً تلاش کنید.",
          );
        }
      }

      if (records.creatorUserId) {
        const initialExamDate = records.initialExamSchedule?.examDate
          ? new Date(records.initialExamSchedule.examDate)
          : null;
        const initialExamScope =
          records.initialExamSchedule?.examScope !== undefined
            ? records.initialExamSchedule.examScope
            : null;

        await tx
          .insert(courseMemberships)
          .values({
            courseId: records.course.id,
            userId: records.creatorUserId,
            role: "student",
            examDate: initialExamDate,
            examScope: initialExamScope,
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          .onConflictDoNothing();
      }

      for (const event of records.auditEvents) {
        await tx.insert(auditLogs).values({
          actorId: event.actorId,
          organizationId: event.organizationId,
          action: event.action,
          entityType: event.entityType,
          entityId: event.entityId,
          details: event.details as Record<string, unknown> | null,
        });
      }

      const createdRecord = toCourseRecord(insertedRow);
      if (records.initialExamSchedule) {
        createdRecord.examDate = records.initialExamSchedule.examDate ?? null;
        createdRecord.examScope = records.initialExamSchedule.examScope ?? null;
      }
      return createdRecord;
    });

    return result;
  }

  async findUserPersonalCourseByName(
    userId: UserId,
    organizationId: OrganizationId,
    name: string,
  ): Promise<CourseRecord | undefined> {
    const trimmed = name.trim().toLowerCase();
    const rows = await this.db
      .select({
        id: courses.id,
        organizationId: courses.organizationId,
        name: courses.name,
        slug: courses.slug,
        description: courses.description,
        subject: courses.subject,
        targetAcademicFields: courses.targetAcademicFields,
        status: courses.status,
        isOfficial: courses.isOfficial,
        examDate: courseMemberships.examDate,
        examScope: courseMemberships.examScope,
        officialExamDate: courses.examDate,
        officialExamScope: courses.examScope,
        createdAt: courses.createdAt,
        updatedAt: courses.updatedAt,
        deletedAt: courses.deletedAt,
      })
      .from(courses)
      .innerJoin(
        courseMemberships,
        and(
          eq(courseMemberships.courseId, courses.id),
          eq(courseMemberships.userId, userId),
        ),
      )
      .where(
        and(
          eq(courses.organizationId, organizationId),
          eq(courses.isOfficial, false),
          isNull(courses.deletedAt),
          sql`lower(trim(${courses.name})) = ${trimmed}`,
        ),
      )
      .limit(1);

    if (rows.length === 0) return undefined;
    return toCourseRecord(rows[0]);
  }

  async findById(courseId: CourseId): Promise<CourseRecord | undefined> {
    if (!courseId || !isUUID(courseId)) {
      return undefined;
    }
    const row = await this.db
      .select({
        id: courses.id,
        organizationId: courses.organizationId,
        name: courses.name,
        slug: courses.slug,
        description: courses.description,
        subject: courses.subject,
        targetAcademicFields: courses.targetAcademicFields,
        status: courses.status,
        isOfficial: courses.isOfficial,
        examDate: sql<Date | string | null>`NULL`,
        examScope: sql<unknown>`NULL`,
        officialExamDate: courses.examDate,
        officialExamScope: courses.examScope,
        version: courses.version,
        createdAt: courses.createdAt,
        updatedAt: courses.updatedAt,
        deletedAt: courses.deletedAt,
      })
      .from(courses)
      .where(and(eq(courses.id, courseId), isNull(courses.deletedAt)))
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toCourseRecord(row);
  }

  async findByIdOrSlug(
    identifier: string,
  ): Promise<CourseResolutionResult | undefined> {
    if (!identifier || !identifier.trim()) return undefined;
    const clean = identifier.trim();

    if (isUUID(clean)) {
      const course = await this.findById(clean as CourseId);
      if (!course) return undefined;
      return {
        course,
        isRedirect: false,
        canonicalSlug: course.slug ?? undefined,
      };
    }

    // 1. Direct active slug lookup
    const row = await this.db
      .select({
        id: courses.id,
        organizationId: courses.organizationId,
        name: courses.name,
        slug: courses.slug,
        description: courses.description,
        subject: courses.subject,
        targetAcademicFields: courses.targetAcademicFields,
        status: courses.status,
        isOfficial: courses.isOfficial,
        examDate: sql<Date | string | null>`NULL`,
        examScope: sql<unknown>`NULL`,
        officialExamDate: courses.examDate,
        officialExamScope: courses.examScope,
        version: courses.version,
        createdAt: courses.createdAt,
        updatedAt: courses.updatedAt,
        deletedAt: courses.deletedAt,
      })
      .from(courses)
      .where(and(eq(courses.slug, clean), isNull(courses.deletedAt)))
      .limit(1)
      .then((rows) => rows[0]);

    if (row) {
      const course = toCourseRecord(row);
      return {
        course,
        isRedirect: false,
        canonicalSlug: course.slug ?? undefined,
      };
    }

    // 2. Historical slug redirect lookup
    const redirectRow = await this.db
      .select({
        courseId: courseSlugRedirects.courseId,
      })
      .from(courseSlugRedirects)
      .where(eq(courseSlugRedirects.slug, clean))
      .limit(1)
      .then((rows) => rows[0]);

    if (!redirectRow) return undefined;

    const targetCourse = await this.findById(redirectRow.courseId as CourseId);
    if (!targetCourse) return undefined;

    return {
      course: targetCourse,
      isRedirect: true,
      canonicalSlug: targetCourse.slug ?? undefined,
    };
  }

  async findByIdOrSlugForUser(
    identifier: string,
    userId: UserId,
    systemOrganizationId?: OrganizationId,
  ): Promise<CourseResolutionResult | undefined> {
    if (!identifier || !identifier.trim()) return undefined;
    const clean = identifier.trim();

    if (isUUID(clean)) {
      const course = await this.findByIdForUser(
        clean as CourseId,
        userId,
        systemOrganizationId,
      );
      if (!course) return undefined;
      return {
        course,
        isRedirect: false,
        canonicalSlug: course.slug ?? undefined,
      };
    }

    // First resolve the canonical course via active slug or historical redirect
    const resolved = await this.findByIdOrSlug(clean);
    if (!resolved) return undefined;

    // Check user/org authorization with the canonical UUID
    const accessible = await this.findByIdForUser(
      resolved.course.id,
      userId,
      systemOrganizationId,
    );
    if (!accessible) return undefined;

    return {
      course: accessible,
      isRedirect: resolved.isRedirect,
      canonicalSlug: accessible.slug ?? resolved.canonicalSlug,
    };
  }

  async findByIdForUser(
    courseId: CourseId,
    userId: UserId,
    systemOrganizationId?: OrganizationId,
  ): Promise<CourseRecord | undefined> {
    if (!courseId || !isUUID(courseId)) {
      return undefined;
    }
    const isPublicApproved = and(
      eq(courses.status, "published"),
      or(
        eq(courses.isOfficial, true),
        sql`EXISTS (SELECT 1 FROM ${coursePublications} cp WHERE cp.course_id = ${courses.id} AND cp.status = 'published' AND cp.deleted_at IS NULL)`,
      ),
    );

    const isEnrolledInCourse = eq(courseMemberships.userId, userId);

    const isPlatformAdmin = sql`EXISTS (SELECT 1 FROM ${users} u WHERE u.id = ${userId} AND u.global_role = 'platform_admin' AND u.deleted_at IS NULL)`;

    const accessConditions = [
      eq(organizationMemberships.userId, userId),
      isPublicApproved,
      isEnrolledInCourse,
      isPlatformAdmin,
    ];

    if (systemOrganizationId) {
      accessConditions.push(eq(courses.organizationId, systemOrganizationId));
    }

    const accessFilter = or(...accessConditions);

    const row = await this.db
      .select({
        id: courses.id,
        organizationId: courses.organizationId,
        name: courses.name,
        slug: courses.slug,
        description: courses.description,
        subject: courses.subject,
        targetAcademicFields: courses.targetAcademicFields,
        status: courses.status,
        isOfficial: courses.isOfficial,
        examDate: courseMemberships.examDate,
        examScope: courseMemberships.examScope,
        officialExamDate: courses.examDate,
        officialExamScope: courses.examScope,
        createdAt: courses.createdAt,
        updatedAt: courses.updatedAt,
        deletedAt: courses.deletedAt,
      })
      .from(courses)
      .leftJoin(
        organizationMemberships,
        and(
          eq(organizationMemberships.organizationId, courses.organizationId),
          eq(organizationMemberships.userId, userId),
        ),
      )
      .leftJoin(
        courseMemberships,
        and(
          eq(courseMemberships.courseId, courses.id),
          eq(courseMemberships.userId, userId),
        ),
      )
      .where(
        and(
          eq(courses.id, courseId),
          accessFilter,
          isNull(courses.deletedAt),
        ),
      )
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toCourseRecord(row);
  }

  async listByOrganization(
    organizationId: OrganizationId,
    _userId: UserId,
    systemOrganizationId?: OrganizationId,
  ): Promise<CourseRecord[]> {
    const isPublicApproved = and(
      eq(courses.status, "published"),
      or(
        eq(courses.isOfficial, true),
        sql`EXISTS (SELECT 1 FROM ${coursePublications} cp WHERE cp.course_id = ${courses.id} AND cp.status = 'published' AND cp.deleted_at IS NULL)`,
      ),
    );

    const orgFilter =
      systemOrganizationId && systemOrganizationId !== organizationId
        ? or(
            eq(courses.organizationId, organizationId),
            eq(courses.organizationId, systemOrganizationId),
            isPublicApproved,
          )
        : or(eq(courses.organizationId, organizationId), isPublicApproved);

    const rows = await this.db
      .select({
        id: courses.id,
        organizationId: courses.organizationId,
        name: courses.name,
        slug: courses.slug,
        description: courses.description,
        subject: courses.subject,
        targetAcademicFields: courses.targetAcademicFields,
        status: courses.status,
        isOfficial: courses.isOfficial,
        examDate: sql<Date | string | null>`NULL`,
        examScope: sql<unknown>`NULL`,
        officialExamDate: courses.examDate,
        officialExamScope: courses.examScope,
        createdAt: courses.createdAt,
        updatedAt: courses.updatedAt,
        deletedAt: courses.deletedAt,
      })
      .from(courses)
      .where(and(orgFilter, isNull(courses.deletedAt)));

    return rows.map(toCourseRecord);
  }

  async update(course: CourseRecord): Promise<CourseRecord> {
    const [row] = await this.db
      .update(courses)
      .set({
        name: course.name,
        description: course.description ?? null,
        subject: course.subject,
        targetAcademicFields:
          course.targetAcademicFields !== undefined
            ? course.targetAcademicFields
            : [],
        status: course.status ?? "published",
        isOfficial: course.isOfficial ?? false,
        version: course.version !== undefined ? course.version : undefined,
        examDate: course.officialExamDate ? new Date(course.officialExamDate) : null,
        examScope: course.officialExamScope !== undefined ? course.officialExamScope : null,
        updatedAt: new Date(course.updatedAt),
      })
      .where(eq(courses.id, course.id))
      .returning();

    return toCourseRecord(row);
  }

  async appendAuditEvents(events: readonly AuditEvent[]): Promise<void> {
    for (const event of events) {
      await this.db.insert(auditLogs).values({
        actorId: event.actorId,
        organizationId: event.organizationId,
        action: event.action,
        entityType: event.entityType,
        entityId: event.entityId,
        details: event.details as Record<string, unknown> | null,
      });
    }
  }

  async listUserCourses(
    userId: UserId,
    organizationId?: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<CourseRecord[]> {
    const isOfficialOrSystem = systemOrganizationId
      ? or(
          eq(courses.isOfficial, true),
          eq(courses.organizationId, systemOrganizationId),
        )
      : eq(courses.isOfficial, true);

    const isPublicApproved = and(
      eq(courses.status, "published"),
      or(
        isOfficialOrSystem,
        sql`EXISTS (SELECT 1 FROM ${coursePublications} cp WHERE cp.course_id = ${courses.id} AND cp.status = 'published' AND cp.deleted_at IS NULL)`,
      ),
    );

    const orgFilter = organizationId
      ? or(eq(courses.organizationId, organizationId), isPublicApproved)
      : undefined;

    const whereClause = orgFilter
      ? and(
          eq(courseMemberships.userId, userId),
          isNull(courses.deletedAt),
          orgFilter,
        )
      : and(
          eq(courseMemberships.userId, userId),
          isNull(courses.deletedAt),
        );

    const rows = await this.db
      .select({
        id: courses.id,
        organizationId: courses.organizationId,
        name: courses.name,
        slug: courses.slug,
        description: courses.description,
        subject: courses.subject,
        targetAcademicFields: courses.targetAcademicFields,
        status: courses.status,
        isOfficial: courses.isOfficial,
        examDate: courseMemberships.examDate,
        examScope: courseMemberships.examScope,
        officialExamDate: courses.examDate,
        officialExamScope: courses.examScope,
        createdAt: courses.createdAt,
        updatedAt: courses.updatedAt,
        deletedAt: courses.deletedAt,
      })
      .from(courseMemberships)
      .innerJoin(courses, eq(courses.id, courseMemberships.courseId))
      .where(whereClause);

    return rows.map(toCourseRecord);
  }

  async listUserCourseIds(userId: UserId): Promise<CourseId[]> {
    const rows = await this.db
      .select({ courseId: courseMemberships.courseId })
      .from(courseMemberships)
      .where(eq(courseMemberships.userId, userId));

    return rows.map((row) => row.courseId as CourseId);
  }

  async addUserCourse(
    userId: UserId,
    courseId: CourseId,
    role: string = "student",
  ): Promise<void> {
    const existing = await this.db
      .select({ id: courseMemberships.id })
      .from(courseMemberships)
      .where(
        and(
          eq(courseMemberships.userId, userId),
          eq(courseMemberships.courseId, courseId),
        ),
      )
      .limit(1);

    if (existing.length > 0) return;

    await this.db.insert(courseMemberships).values({
      userId,
      courseId,
      role,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  async isUserEnrolled(
    userId: UserId,
    courseId: CourseId,
  ): Promise<boolean> {
    const rows = await this.db
      .select({ id: courseMemberships.id })
      .from(courseMemberships)
      .where(
        and(
          eq(courseMemberships.userId, userId),
          eq(courseMemberships.courseId, courseId),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async getCourseCreatorUserId(courseId: CourseId): Promise<UserId | undefined> {
    const [pub] = await this.db
      .select({ creatorUserId: coursePublications.creatorUserId })
      .from(coursePublications)
      .where(and(eq(coursePublications.courseId, courseId), isNull(coursePublications.deletedAt)))
      .orderBy(asc(coursePublications.createdAt))
      .limit(1);

    if (pub?.creatorUserId) {
      return pub.creatorUserId as UserId;
    }

    const [audit] = await this.db
      .select({ actorId: auditLogs.actorId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.entityType, "course"),
          eq(auditLogs.entityId, courseId),
          eq(auditLogs.action, "course.created"),
        ),
      )
      .orderBy(asc(auditLogs.createdAt))
      .limit(1);

    return audit?.actorId ? (audit.actorId as UserId) : undefined;
  }

  async removeUserCourse(
    userId: UserId,
    courseId: CourseId,
  ): Promise<void> {
    await this.db
      .delete(courseMemberships)
      .where(
        and(
          eq(courseMemberships.userId, userId),
          eq(courseMemberships.courseId, courseId),
        ),
      );
  }

  async setUserExamSchedule(
    userId: UserId,
    courseId: CourseId,
    examDate: string | null,
    examScope?: ExamScope | null,
  ): Promise<CourseRecord> {
    const parsedExamDate = examDate ? new Date(examDate) : null;
    const sanitizedScope = examScope !== undefined ? examScope : null;

    const existing = await this.db
      .select({ id: courseMemberships.id })
      .from(courseMemberships)
      .where(
        and(
          eq(courseMemberships.userId, userId),
          eq(courseMemberships.courseId, courseId),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      await this.db
        .update(courseMemberships)
        .set({
          examDate: parsedExamDate,
          examScope: sanitizedScope,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(courseMemberships.userId, userId),
            eq(courseMemberships.courseId, courseId),
          ),
        );
    } else {
      await this.db.insert(courseMemberships).values({
        userId,
        courseId,
        role: "student",
        examDate: parsedExamDate,
        examScope: sanitizedScope,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    const course = await this.findByIdForUser(courseId, userId);
    if (!course) {
      throw new Error("Course not found after setting exam schedule");
    }
    return course;
  }

  async deleteUserExamSchedule(
    userId: UserId,
    courseId: CourseId,
  ): Promise<CourseRecord> {
    await this.db
      .update(courseMemberships)
      .set({
        examDate: null,
        examScope: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(courseMemberships.userId, userId),
          eq(courseMemberships.courseId, courseId),
        ),
      );

    const course = await this.findByIdForUser(courseId, userId);
    if (!course) {
      throw new Error("Course not found after deleting exam schedule");
    }
    return course;
  }

  async syncUserCourses(
    userId: UserId,
    courseIds: CourseId[],
  ): Promise<void> {
    const targetIds = Array.from(new Set(courseIds));

    await this.db.transaction(async (tx) => {
      const current = await tx
        .select({ courseId: courseMemberships.courseId })
        .from(courseMemberships)
        .where(eq(courseMemberships.userId, userId));

      const currentIds = new Set(current.map((r) => r.courseId));
      const targetIdSet = new Set(targetIds);

      // 1. Delete memberships that are no longer in target list
      const toRemove = current.filter((r) => !targetIdSet.has(r.courseId as CourseId));
      if (toRemove.length > 0) {
        const removeCourseIds = toRemove.map((r) => r.courseId);
        await tx
          .delete(courseMemberships)
          .where(
            and(
              eq(courseMemberships.userId, userId),
              inArray(courseMemberships.courseId, removeCourseIds),
            ),
          );
      }

      // 2. Insert newly selected courses; retained courses keep their existing examDate & examScope
      const toAdd = targetIds.filter((id) => !currentIds.has(id));
      if (toAdd.length > 0) {
        const now = new Date();
        for (const cId of toAdd) {
          await tx.insert(courseMemberships).values({
            userId,
            courseId: cId,
            role: "student",
            createdAt: now,
            updatedAt: now,
          });
        }
      }
    });
  }

  async listPopular(
    organizationId: OrganizationId,
    systemOrganizationId?: OrganizationId,
    limit: number = 8,
  ): Promise<CourseRecord[]> {
    const orgFilter =
      systemOrganizationId && systemOrganizationId !== organizationId
        ? sql`(c.organization_id = ${organizationId} OR c.organization_id = ${systemOrganizationId})`
        : sql`c.organization_id = ${organizationId}`;

    const queryResult = await this.db.execute(sql`
      SELECT 
        c.id,
        c.organization_id AS "organizationId",
        c.name,
        c.slug,
        c.description,
        c.subject,
        c.target_academic_fields AS "targetAcademicFields",
        c.status,
        c.is_official AS "isOfficial",
        NULL AS "examDate",
        NULL AS "examScope",
        c.exam_date AS "officialExamDate",
        c.exam_scope AS "officialExamScope",
        c.created_at AS "createdAt",
        c.updated_at AS "updatedAt",
        c.deleted_at AS "deletedAt"
      FROM courses c
      LEFT JOIN (
        SELECT course_id, COUNT(DISTINCT user_id) AS added_users
        FROM course_memberships
        GROUP BY course_id
      ) m_stat ON m_stat.course_id = c.id
      LEFT JOIN (
        SELECT 
          m.course_id,
          COUNT(DISTINCT lp.user_id) AS active_users,
          COUNT(DISTINCT CASE WHEN lp.completed = true THEN lp.user_id END) AS completed_users
        FROM lesson_progress lp
        JOIN lessons l ON l.id = lp.lesson_id AND l.deleted_at IS NULL
        JOIN modules m ON m.id = l.module_id AND m.deleted_at IS NULL
        GROUP BY m.course_id
      ) p_stat ON p_stat.course_id = c.id
      WHERE ${orgFilter}
        AND c.deleted_at IS NULL
        AND c.status = 'published'
      ORDER BY 
        (
          COALESCE(m_stat.added_users, 0) * 5 +
          COALESCE(p_stat.active_users, 0) * 3 +
          COALESCE(p_stat.completed_users, 0) * 2
        ) DESC,
        c.created_at DESC,
        c.name ASC,
        c.id ASC
      LIMIT ${limit}
    `);

    const resultRows: CourseRowInput[] = Array.isArray(queryResult)
      ? (queryResult as unknown as CourseRowInput[])
      : (((queryResult as { rows?: unknown[] })?.rows ?? []) as unknown as CourseRowInput[]);

    return resultRows.map(toCourseRecord);
  }

  async isSlugTaken(slug: string, excludeCourseId?: CourseId): Promise<boolean> {
    const clean = slug.trim();
    if (!clean) return false;

    // Check active courses
    const active = await this.db
      .select({ id: courses.id })
      .from(courses)
      .where(
        and(
          eq(courses.slug, clean),
          isNull(courses.deletedAt),
          excludeCourseId ? sql`${courses.id} != ${excludeCourseId}` : undefined,
        ),
      )
      .limit(1);

    if (active.length > 0) return true;

    // Check historical redirects
    const redirects = await this.db
      .select({ id: courseSlugRedirects.id })
      .from(courseSlugRedirects)
      .where(
        and(
          eq(courseSlugRedirects.slug, clean),
          excludeCourseId ? sql`${courseSlugRedirects.courseId} != ${excludeCourseId}` : undefined,
        ),
      )
      .limit(1);

    return redirects.length > 0;
  }

  async updateCourseSlug(
    courseId: CourseId,
    newSlug: string,
  ): Promise<{ success: boolean; course: CourseRecord }> {
    const cleanNew = newSlug.trim();

    const updated = await this.db.transaction(async (tx) => {
      const [current] = await tx
        .select({
          id: courses.id,
          organizationId: courses.organizationId,
          name: courses.name,
          slug: courses.slug,
          description: courses.description,
          subject: courses.subject,
          targetAcademicFields: courses.targetAcademicFields,
          status: courses.status,
          isOfficial: courses.isOfficial,
          examDate: sql<Date | string | null>`NULL`,
          examScope: sql<unknown>`NULL`,
          officialExamDate: courses.examDate,
          officialExamScope: courses.examScope,
          version: courses.version,
          createdAt: courses.createdAt,
          updatedAt: courses.updatedAt,
          deletedAt: courses.deletedAt,
        })
        .from(courses)
        .where(and(eq(courses.id, courseId), isNull(courses.deletedAt)))
        .limit(1)
        .for("update");

      if (!current) {
        throw new DomainError("not_found", "Course not found");
      }

      if (current.slug === cleanNew) {
        return toCourseRecord(current);
      }

      // Lock both current and target slugs in sorted order to eliminate deadlocks.
      await acquireCourseSlugLocks(tx, [current.slug, cleanNew]);

      if (await isCourseSlugOccupiedInTx(tx, cleanNew, courseId)) {
        throw new DomainError(
          "conflict",
          "این شناسه (اسلاگ) قبلاً استفاده شده است.",
        );
      }

      try {
        return await tx.transaction(async (sp) => {
          // 1. Remove newSlug from redirects if it previously pointed to this course (prevents redirect loop)
          await sp
            .delete(courseSlugRedirects)
            .where(
              and(
                eq(courseSlugRedirects.courseId, courseId),
                eq(courseSlugRedirects.slug, cleanNew),
              ),
            );

          // 2. Save current slug as historical redirect if it was non-empty
          if (current.slug && current.slug.trim()) {
            await sp
              .insert(courseSlugRedirects)
              .values({
                courseId,
                slug: current.slug.trim(),
              })
              .onConflictDoNothing();
          }

          // 3. Update active course slug
          const [row] = await sp
            .update(courses)
            .set({
              slug: cleanNew,
              updatedAt: new Date(),
            })
            .where(eq(courses.id, courseId))
            .returning();

          return toCourseRecord(row);
        });
      } catch (err) {
        if (isPgUniqueViolationFor(err, COURSE_SLUG_UNIQUE_CONSTRAINTS)) {
          throw new DomainError(
            "conflict",
            "این شناسه (اسلاگ) قبلاً استفاده شده است.",
          );
        }
        throw err;
      }
    });

    return { success: true, course: updated };
  }

  async delete(courseId: CourseId): Promise<void> {
    await this.db.delete(courses).where(eq(courses.id, courseId));
  }

  async listOfficialPublished(): Promise<Array<{ id: CourseId; slug: string | null; name: string; updatedAt?: string | null }>> {
    const rows = await this.db
      .select({
        id: courses.id,
        slug: courses.slug,
        name: courses.name,
        updatedAt: courses.updatedAt,
      })
      .from(courses)
      .where(
        and(
          isNull(courses.deletedAt),
          eq(courses.isOfficial, true),
          eq(courses.status, "published"),
          isNotNull(courses.slug),
        ),
      );
    return rows.map((r) => ({
      id: r.id as CourseId,
      slug: r.slug,
      name: r.name,
      updatedAt: r.updatedAt ? r.updatedAt.toISOString() : null,
    }));
  }
}

// ---------------------------------------------------------------------------
// DrizzleCoursePublicationStore
// ---------------------------------------------------------------------------

function toCoursePublicationRecord(row: typeof coursePublications.$inferSelect): CoursePublicationRecord {
  return {
    id: row.id as CoursePublicationId,
    courseId: row.courseId as CourseId,
    creatorUserId: (row.creatorUserId as UserId) ?? null,
    organizationId: (row.organizationId as OrganizationId) ?? null,
    title: row.title,
    description: row.description,
    subject: row.subject,
    version: row.version,
    status: row.status as CoursePublicationStatus,
    publishedAt: row.publishedAt instanceof Date ? row.publishedAt.toISOString() : (row.publishedAt ?? null),
    metadata: (row.metadata as CoursePublicationMetadata) ?? {},
    snapshot: (row.snapshot as CoursePublicationSnapshot) ?? { chapters: [], stats: {} },
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : new Date(row.createdAt).toISOString(),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : new Date(row.updatedAt).toISOString(),
    deletedAt: row.deletedAt instanceof Date ? row.deletedAt.toISOString() : (row.deletedAt ?? null),
  };
}

export class DrizzleCoursePublicationStore implements CoursePublicationStore {
  constructor(private readonly db: DbClient) {}

  async create(publication: CoursePublicationRecord): Promise<CoursePublicationRecord> {
    try {
      const [row] = await this.db
        .insert(coursePublications)
        .values({
          id: publication.id,
          courseId: publication.courseId,
          creatorUserId: publication.creatorUserId,
          organizationId: publication.organizationId,
          title: publication.title,
          description: publication.description,
          subject: publication.subject,
          version: publication.version,
          status: publication.status,
          publishedAt: publication.publishedAt ? new Date(publication.publishedAt) : null,
          metadata: publication.metadata,
          snapshot: publication.snapshot,
          createdAt: new Date(publication.createdAt),
          updatedAt: new Date(publication.updatedAt),
          deletedAt: publication.deletedAt ? new Date(publication.deletedAt) : null,
        })
        .returning();

      return toCoursePublicationRecord(row);
    } catch (err: unknown) {
      const errObj = err as {
        code?: string;
        constraint?: string;
        message?: string;
        cause?: { code?: string; constraint?: string; message?: string };
      };
      const errorCode = errObj?.code ?? errObj?.cause?.code;
      const constraint = errObj?.constraint ?? errObj?.cause?.constraint;
      const errorMsg = String(errObj?.message || "");
      const causeMsg = String(errObj?.cause?.message || "");
      const isCourseVersionConflict =
        errorCode === "23505" &&
        (constraint === "idx_course_publications_course_version" ||
          errorMsg.includes("idx_course_publications_course_version") ||
          causeMsg.includes("idx_course_publications_course_version"));
      if (isCourseVersionConflict) {
        throw new DomainError(
          "conflict",
          `یک درخواست انتشار با نسخه ${publication.version} قبلاً ثبت شده است. لطفاً مجدداً تلاش کنید.`,
        );
      }
      throw err;
    }
  }

  async findById(id: CoursePublicationId): Promise<CoursePublicationRecord | undefined> {
    const [row] = await this.db
      .select()
      .from(coursePublications)
      .where(and(eq(coursePublications.id, id), isNull(coursePublications.deletedAt)));

    return row ? toCoursePublicationRecord(row) : undefined;
  }

  async findLatestByCourse(courseId: CourseId): Promise<CoursePublicationRecord | undefined> {
    const [row] = await this.db
      .select()
      .from(coursePublications)
      .where(and(eq(coursePublications.courseId, courseId), isNull(coursePublications.deletedAt)))
      .orderBy(sql`${coursePublications.version} DESC, ${coursePublications.createdAt} DESC`)
      .limit(1);

    return row ? toCoursePublicationRecord(row) : undefined;
  }

  async findPublishedByCourse(courseId: CourseId): Promise<CoursePublicationRecord | undefined> {
    const [row] = await this.db
      .select()
      .from(coursePublications)
      .where(
        and(
          eq(coursePublications.courseId, courseId),
          eq(coursePublications.status, "published"),
          isNull(coursePublications.deletedAt),
        ),
      )
      .orderBy(sql`${coursePublications.version} DESC`)
      .limit(1);

    return row ? toCoursePublicationRecord(row) : undefined;
  }

  async findLatestApprovedByCourse(courseId: CourseId): Promise<CoursePublicationRecord | undefined> {
    const [row] = await this.db
      .select()
      .from(coursePublications)
      .where(
        and(
          eq(coursePublications.courseId, courseId),
          or(
            eq(coursePublications.status, "published"),
            eq(coursePublications.status, "unpublished"),
          ),
          sql`${coursePublications.publishedAt} IS NOT NULL`,
          isNull(coursePublications.deletedAt),
        ),
      )
      .orderBy(sql`${coursePublications.version} DESC, ${coursePublications.publishedAt} DESC`)
      .limit(1);

    return row ? toCoursePublicationRecord(row) : undefined;
  }

  async unpublishCourseAtomic(params: {
    courseId: CourseId;
    actorUserId: UserId;
    now: string;
    unpublishReason: string;
    cancellationReason: string;
  }): Promise<{
    course: CourseRecord;
    publication: CoursePublicationRecord;
    supersededPublications: CoursePublicationRecord[];
  }> {
    return await this.db.transaction(async (tx) => {
      // 1. Lock and fetch course row
      const [courseRow] = await tx
        .select()
        .from(courses)
        .where(and(eq(courses.id, params.courseId), isNull(courses.deletedAt)))
        .for("update");

      if (!courseRow) {
        throw new DomainError("not_found", "Course not found");
      }

      // 2. Fetch published publication if exists
      const [publishedRow] = await tx
        .select()
        .from(coursePublications)
        .where(
          and(
            eq(coursePublications.courseId, params.courseId),
            eq(coursePublications.status, "published"),
            isNull(coursePublications.deletedAt),
          ),
        )
        .orderBy(sql`${coursePublications.version} DESC`)
        .limit(1)
        .for("update");

      if (!publishedRow && courseRow.status !== "published") {
        throw new DomainError("bad_request", "این دوره در حال حاضر منتشر نشده است.");
      }

      // 3. Find and supersede pending review or changes requested submissions
      const pendingRows = await tx
        .select()
        .from(coursePublications)
        .where(
          and(
            eq(coursePublications.courseId, params.courseId),
            or(
              eq(coursePublications.status, "pending_review"),
              eq(coursePublications.status, "changes_requested"),
            ),
            isNull(coursePublications.deletedAt),
          ),
        )
        .for("update");

      const supersededPublications: CoursePublicationRecord[] = [];
      for (const pRow of pendingRows) {
        const [updatedPending] = await tx
          .update(coursePublications)
          .set({
            status: "superseded",
            metadata: {
              ...((pRow.metadata as Record<string, unknown> | null) ?? {}),
              supersededAt: params.now,
              cancellationReason: params.cancellationReason,
              supersededByUserId: params.actorUserId,
            },
            updatedAt: new Date(params.now),
          })
          .where(eq(coursePublications.id, pRow.id))
          .returning();
        if (updatedPending) {
          supersededPublications.push(toCoursePublicationRecord(updatedPending));
        }
      }

      // 4. Mark active published publication as unpublished
      let finalPublishedPub: CoursePublicationRecord;
      if (publishedRow) {
        const [updatedPub] = await tx
          .update(coursePublications)
          .set({
            status: "unpublished",
            metadata: {
              ...((publishedRow.metadata as Record<string, unknown> | null) ?? {}),
              unpublishedAt: params.now,
              unpublishedByUserId: params.actorUserId,
              unpublishReason: params.unpublishReason,
            },
            updatedAt: new Date(params.now),
          })
          .where(eq(coursePublications.id, publishedRow.id))
          .returning();
        finalPublishedPub = toCoursePublicationRecord(updatedPub);
      } else {
        const candidateRow = pendingRows[0] ?? publishedRow;
        if (!candidateRow) {
          throw new DomainError(
            "bad_request",
            "دوره در وضعیت انتشار عمومی قرار ندارد و هیچ رکورد انتشار معتبری برای آن یافت نشد.",
          );
        }
        finalPublishedPub = toCoursePublicationRecord(candidateRow);
      }

      // 5. Update course row status to unpublished
      const [updatedCourseRow] = await tx
        .update(courses)
        .set({
          status: "unpublished",
          updatedAt: new Date(params.now),
        })
        .where(eq(courses.id, params.courseId))
        .returning();

      return {
        course: toCourseRecord(updatedCourseRow),
        publication: finalPublishedPub,
        supersededPublications,
      };
    });
  }

  async updateStatus(
    id: CoursePublicationId,
    status: CoursePublicationStatus,
    metadata: CoursePublicationMetadata,
    publishedAt?: string | null,
  ): Promise<CoursePublicationRecord> {
    const updateValues: Record<string, unknown> = {
      status,
      metadata,
      updatedAt: new Date(),
    };
    if (publishedAt !== undefined) {
      updateValues.publishedAt = publishedAt ? new Date(publishedAt) : null;
    }

    const [row] = await this.db
      .update(coursePublications)
      .set(updateValues)
      .where(eq(coursePublications.id, id))
      .returning();

    if (!row) {
      throw new Error(`Course publication ${id} not found`);
    }

    return toCoursePublicationRecord(row);
  }

  async listAll(options: {
    status?: string;
    search?: string;
    courseId?: string;
    page?: number;
    limit?: number;
  }): Promise<{ items: CoursePublicationRecord[]; totalCount: number }> {
    const page = Math.max(1, options.page ?? 1);
    const limit = Math.max(1, Math.min(100, options.limit ?? 20));
    const offset = (page - 1) * limit;

    const conditions = [isNull(coursePublications.deletedAt)];

    if (options.courseId) {
      conditions.push(eq(coursePublications.courseId, options.courseId));
    }

    if (options.status && options.status !== "all") {
      conditions.push(eq(coursePublications.status, options.status));
    }

    if (options.search && options.search.trim().length > 0) {
      const term = `%${options.search.trim()}%`;
      conditions.push(
        or(
          sql`${coursePublications.title} ILIKE ${term}`,
          sql`${coursePublications.description} ILIKE ${term}`,
          sql`${coursePublications.subject} ILIKE ${term}`,
        )!,
      );
    }

    const whereClause = and(...conditions);

    const [countResult] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(coursePublications)
      .where(whereClause);

    const rows = await this.db
      .select()
      .from(coursePublications)
      .where(whereClause)
      .orderBy(sql`${coursePublications.createdAt} DESC`)
      .limit(limit)
      .offset(offset);

    return {
      items: rows.map(toCoursePublicationRecord),
      totalCount: countResult?.count ?? 0,
    };
  }

  async listPublished(options: {
    q?: string;
    subject?: string;
    sort?: "popular" | "newest";
    page?: number;
    limit?: number;
  }): Promise<{ items: CoursePublicationRecord[]; totalCount: number }> {
    const page = Math.max(1, options.page ?? 1);
    const limit = Math.max(1, Math.min(100, options.limit ?? 20));
    const offset = (page - 1) * limit;

    const conditions = [
      eq(coursePublications.status, "published"),
      isNull(coursePublications.deletedAt),
    ];

    if (options.subject && options.subject !== "all") {
      conditions.push(eq(coursePublications.subject, options.subject));
    }

    if (options.q && options.q.trim().length > 0) {
      const term = `%${options.q.trim()}%`;
      conditions.push(
        or(
          sql`${coursePublications.title} ILIKE ${term}`,
          sql`${coursePublications.description} ILIKE ${term}`,
          sql`${coursePublications.subject} ILIKE ${term}`,
        )!,
      );
    }

    const whereClause = and(...conditions);

    const [countResult] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(coursePublications)
      .where(whereClause);

    const orderBy =
      options.sort === "newest"
        ? sql`${coursePublications.publishedAt} DESC NULLS LAST, ${coursePublications.createdAt} DESC`
        : sql`${coursePublications.createdAt} DESC`;

    const rows = await this.db
      .select()
      .from(coursePublications)
      .where(whereClause)
      .orderBy(orderBy)
      .limit(limit)
      .offset(offset);

    return {
      items: rows.map(toCoursePublicationRecord),
      totalCount: countResult?.count ?? 0,
    };
  }

  async getCreatorPublicInfo(
    creatorUserId: UserId | null,
  ): Promise<{ id: string; name: string } | null> {
    if (!creatorUserId) return null;
    const [user] = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(eq(users.id, creatorUserId));
    if (!user) return null;
    return { id: user.id, name: user.name };
  }
}
