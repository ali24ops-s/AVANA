/**
 * Drizzle-backed implementations of FlashcardStore, QuizStore, and AttemptStore.
 *
 * Date handling: PostgreSQL timestamptz values are mapped to ISO strings
 * on read to match the domain shape.
 */

import { and, asc, count, desc, eq, gt, inArray, isNull, isNotNull, lte, or, sql } from "drizzle-orm";
import type { DbClient } from "@avana/database/client";
import {
  flashcards,
  flashcardReviews,
  userFlashcardSchedules,
  quizzes,
  quizQuestions,
  quizAttempts,
  studySessions,
  flashcardStudySessions,
  flashcardStudySessionCards,
  dailyStudyPlans,
  studyTasks,
  studyPlannerPreferences,
} from "@avana/database/schema";
import type {
  FlashcardRecord,
  FlashcardReviewRecord,
  FlashcardScheduleUpdate,
  UserFlashcardScheduleRecord,
  QuizRecord,
  QuizQuestionRecord,
  FlashcardStore,
  FlashcardReviewStore,
  UserFlashcardScheduleStore,
  QuizStore,
  QuizQuestionStore,
  QuizAttemptStore,
  QuizAttemptSyncMeta,
  QuizAttemptHistoryRow,
  StudySessionStore,
  FlashcardStudySessionStore,
  DailyStudyPlanStore,
} from "./study-store.js";
import type {
  CourseId,
  DocumentId,
  FlashcardId,
  GeneratedContentId,
  OrganizationId,
  QuizId,
  QuizQuestionId,
  QuizAttemptId,
  UserId,
  QuizAttemptRecord,
  FlashcardRating,
  StudySessionRecord,
  FlashcardStudySessionRecord,
  FlashcardStudySessionCardRecord,
  FlashcardSessionStatus,
  LessonId,
  StudyActivityType,
  DailyStudyPlan,
  StudyTask,
  StudyTaskType,
  StudyTaskStatus,
  StudyPlanStatus,
} from "@avana/domain";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toFlashcardRecord(row: {
  id: string;
  organizationId: string;
  courseId: string;
  documentId: string | null;
  generatedContentId: string | null;
  lessonId?: string | null;
  question: string;
  answer: string;
  explanation: string | null;
  cardType: string;
  difficulty: string;
  dueAt: Date | string | null;
  intervalDays: number | null;
  easeFactor: string | number | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}): FlashcardRecord {
  return {
    id: row.id as FlashcardId,
    organizationId: row.organizationId as OrganizationId,
    courseId: row.courseId as CourseId,
    documentId: (row.documentId as DocumentId) ?? null,
    generatedContentId: row.generatedContentId as GeneratedContentId | null,
    lessonId: (row.lessonId as LessonId) ?? null,
    question: row.question,
    answer: row.answer,
    explanation: row.explanation,
    cardType: row.cardType,
    difficulty: row.difficulty,
    dueAt:
      row.dueAt instanceof Date
        ? row.dueAt.toISOString()
        : (row.dueAt ?? new Date().toISOString()),
    intervalDays: row.intervalDays ?? 0,
    easeFactor:
      typeof row.easeFactor === "string"
        ? parseFloat(row.easeFactor)
        : (row.easeFactor ?? 2.5),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

function toFlashcardReviewRecord(row: {
  id: string;
  flashcardId: string;
  userId: string;
  rating: string;
  reviewedAt: Date;
  reactionMs: number | null;
}): FlashcardReviewRecord {
  return {
    id: row.id,
    flashcardId: row.flashcardId as FlashcardId,
    userId: row.userId as UserId,
    rating: row.rating as FlashcardRating,
    reviewedAt: row.reviewedAt.toISOString(),
    reactionMs: row.reactionMs,
  };
}

function toUserFlashcardScheduleRecord(row: {
  id: string;
  userId: string;
  flashcardId: string;
  dueAt: Date;
  intervalDays: number;
  easeFactor: string | number;
  lastReviewedAt: Date | null;
  reviewCount: number;
  createdAt: Date;
  updatedAt: Date;
}): UserFlashcardScheduleRecord {
  return {
    id: row.id,
    userId: row.userId as UserId,
    flashcardId: row.flashcardId as FlashcardId,
    dueAt: row.dueAt.toISOString(),
    intervalDays: row.intervalDays,
    easeFactor:
      typeof row.easeFactor === "string"
        ? parseFloat(row.easeFactor)
        : row.easeFactor,
    lastReviewedAt: row.lastReviewedAt ? row.lastReviewedAt.toISOString() : null,
    reviewCount: row.reviewCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toQuizRecord(row: {
  id: string;
  organizationId: string;
  courseId: string;
  documentId: string | null;
  title: string;
  topic?: string | null;
  difficulty?: string | null;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}): QuizRecord {
  return {
    id: row.id as QuizId,
    organizationId: row.organizationId as OrganizationId,
    courseId: row.courseId as CourseId,
    documentId: (row.documentId as DocumentId) || null,
    title: row.title,
    topic: row.topic ?? null,
    difficulty: row.difficulty ?? "medium",
    status: row.status as "draft" | "published",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

function toQuizQuestionRecord(row: {
  id: string;
  quizId: string;
  generatedContentId: string | null;
  lessonId?: string | null;
  question: string;
  topic?: string | null;
  difficulty?: string | null;
  questionType: string;
  choices: unknown;
  correctAnswer: unknown;
  explanation: string | null;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date | null;
}): QuizQuestionRecord {
  return {
    id: row.id as QuizQuestionId,
    quizId: row.quizId as QuizId,
    generatedContentId: row.generatedContentId as GeneratedContentId | null,
    lessonId: (row.lessonId as LessonId) ?? null,
    question: row.question,
    topic: row.topic ?? null,
    difficulty: row.difficulty ?? "medium",
    questionType: row.questionType,
    choices: (row.choices as string[]) ?? null,
    correctAnswer: row.correctAnswer,
    explanation: row.explanation,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
  };
}

function toQuizAttemptRecord(row: {
  id: string;
  quizId: string | null;
  userId: string;
  score: string;
  answers: unknown;
  questionIds?: unknown;
  questionSnapshot?: unknown;
  metrics?: unknown;
  topic?: string | null;
  difficulty?: string | null;
  status?: string | null;
  startedAt: Date;
  completedAt: Date | null;
}): QuizAttemptRecord {
  return {
    id: row.id,
    quizId: row.quizId ?? null,
    userId: row.userId as UserId,
    score: Number(row.score),
    answers: (row.answers as Record<string, unknown>) ?? {},
    questionIds: (row.questionIds as string[]) ?? null,
    questionSnapshot: (row.questionSnapshot as unknown[]) ?? null,
    metrics: row.metrics ?? null,
    topic: row.topic ?? null,
    difficulty: row.difficulty ?? null,
    status: row.status ?? "in_progress",
    startedAt: row.startedAt.toISOString(),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

function toStudySessionRecord(row: {
  id: string;
  userId: string;
  activityType: string;
  courseId: string | null;
  moduleId: string | null;
  lessonId: string | null;
  startedAt: Date;
  lastActivityAt: Date;
  endedAt: Date | null;
  durationSeconds: number;
  createdAt: Date;
  updatedAt: Date;
}): StudySessionRecord {
  return {
    id: row.id,
    userId: row.userId as UserId,
    activityType: row.activityType as StudyActivityType,
    courseId: (row.courseId as CourseId) ?? null,
    moduleId: row.moduleId ?? null,
    lessonId: row.lessonId ?? null,
    startedAt: row.startedAt.toISOString(),
    lastActivityAt: row.lastActivityAt.toISOString(),
    endedAt: row.endedAt ? row.endedAt.toISOString() : null,
    durationSeconds: row.durationSeconds,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// DrizzleFlashcardStore
// ---------------------------------------------------------------------------

export class DrizzleFlashcardStore implements FlashcardStore {
  constructor(private readonly db: DbClient) {}

  async findById(id: FlashcardId): Promise<FlashcardRecord | undefined> {
    const row = await this.db
      .select()
      .from(flashcards)
      .where(and(eq(flashcards.id, id), isNull(flashcards.deletedAt)))
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toFlashcardRecord(row);
  }

  async findByIdForOrganization(
    id: FlashcardId,
    organizationId?: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<FlashcardRecord | undefined> {
    const conditions = [
      eq(flashcards.id, id),
      isNull(flashcards.deletedAt),
    ];

    if (organizationId) {
      if (systemOrganizationId && systemOrganizationId !== organizationId) {
        conditions.push(
          or(
            eq(flashcards.organizationId, organizationId),
            eq(flashcards.organizationId, systemOrganizationId),
          )!,
        );
      } else {
        conditions.push(eq(flashcards.organizationId, organizationId));
      }
    }

    const row = await this.db
      .select()
      .from(flashcards)
      .where(and(...conditions))
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toFlashcardRecord(row);
  }

  async listByCourse(
    courseId: CourseId,
    organizationId?: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<FlashcardRecord[]> {
    const orgFilter =
      organizationId && systemOrganizationId && organizationId !== systemOrganizationId
        ? or(
            eq(flashcards.organizationId, organizationId),
            eq(flashcards.organizationId, systemOrganizationId),
          )
        : organizationId
          ? eq(flashcards.organizationId, organizationId)
          : undefined;

    const conditions = [
      eq(flashcards.courseId, courseId),
      isNull(flashcards.deletedAt),
    ];
    if (orgFilter) {
      conditions.push(orgFilter);
    }

    const rows = await this.db
      .select()
      .from(flashcards)
      .where(and(...conditions))
      .orderBy(asc(flashcards.createdAt));

    return rows.map(toFlashcardRecord);
  }

  async listByOrganization(
    organizationId: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<FlashcardRecord[]> {
    const orgFilter =
      systemOrganizationId && systemOrganizationId !== organizationId
        ? or(
            eq(flashcards.organizationId, organizationId),
            eq(flashcards.organizationId, systemOrganizationId),
          )
        : eq(flashcards.organizationId, organizationId);

    const rows = await this.db
      .select()
      .from(flashcards)
      .where(and(orgFilter, isNull(flashcards.deletedAt)))
      .orderBy(asc(flashcards.createdAt));

    return rows.map(toFlashcardRecord);
  }

  async findManyByIds(ids: FlashcardId[]): Promise<FlashcardRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.db
      .select()
      .from(flashcards)
      .where(and(inArray(flashcards.id, ids), isNull(flashcards.deletedAt)));
    return rows.map(toFlashcardRecord);
  }

  async getCardCountsByCourseLesson(
    organizationId?: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<Array<{ courseId: string; lessonId: string | null; documentId: string | null; totalCards: number }>> {
    const orgFilter =
      systemOrganizationId && systemOrganizationId !== organizationId
        ? or(
            eq(flashcards.organizationId, organizationId!),
            eq(flashcards.organizationId, systemOrganizationId),
          )
        : organizationId
        ? eq(flashcards.organizationId, organizationId)
        : undefined;

    const conditions = [isNull(flashcards.deletedAt)];
    if (orgFilter) conditions.push(orgFilter);

    const rows = await this.db
      .select({
        courseId: flashcards.courseId,
        lessonId: flashcards.lessonId,
        documentId: flashcards.documentId,
        totalCards: sql<number>`count(*)::int`,
      })
      .from(flashcards)
      .where(and(...conditions))
      .groupBy(flashcards.courseId, flashcards.lessonId, flashcards.documentId);

    return rows;
  }

  async create(record: FlashcardRecord): Promise<FlashcardRecord> {
    const [row] = await this.db
      .insert(flashcards)
      .values({
        id: record.id,
        organizationId: record.organizationId,
        courseId: record.courseId,
        documentId: record.documentId,
        generatedContentId: record.generatedContentId,
        lessonId: record.lessonId ?? null,
        question: record.question,
        answer: record.answer,
        explanation: record.explanation,
        cardType: record.cardType,
        difficulty: record.difficulty,
        dueAt: new Date(record.dueAt),
        intervalDays: record.intervalDays,
        easeFactor: record.easeFactor.toString(),
        createdAt: new Date(record.createdAt),
        updatedAt: new Date(record.updatedAt),
      })
      .returning();

    return toFlashcardRecord(row);
  }

  async createMany(records: FlashcardRecord[]): Promise<FlashcardRecord[]> {
    if (records.length === 0) return [];
    const rows = await this.db
      .insert(flashcards)
      .values(
        records.map((r) => ({
          id: r.id,
          organizationId: r.organizationId,
          courseId: r.courseId,
          documentId: r.documentId,
          generatedContentId: r.generatedContentId,
          lessonId: r.lessonId ?? null,
          question: r.question,
          answer: r.answer,
          explanation: r.explanation,
          cardType: r.cardType,
          difficulty: r.difficulty,
          dueAt: new Date(r.dueAt),
          intervalDays: r.intervalDays,
          easeFactor: r.easeFactor.toString(),
          createdAt: new Date(r.createdAt),
          updatedAt: new Date(r.updatedAt),
        })),
      )
      .returning();

    return rows.map(toFlashcardRecord);
  }

  async updateSchedule(
    id: FlashcardId,
    schedule: FlashcardScheduleUpdate,
  ): Promise<void> {
    await this.db
      .update(flashcards)
      .set({
        dueAt: new Date(schedule.dueAt),
        intervalDays: schedule.intervalDays,
        easeFactor: schedule.easeFactor.toString(),
        updatedAt: new Date(schedule.updatedAt),
      })
      .where(eq(flashcards.id, id));
  }

  async findByGeneratedContent(
    generatedContentId: GeneratedContentId,
  ): Promise<FlashcardRecord | undefined> {
    const row = await this.db
      .select()
      .from(flashcards)
      .where(
        and(
          eq(flashcards.generatedContentId, generatedContentId),
          isNull(flashcards.deletedAt),
        ),
      )
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toFlashcardRecord(row);
  }

  async update(record: FlashcardRecord): Promise<FlashcardRecord> {
    const [row] = await this.db
      .update(flashcards)
      .set({
        question: record.question,
        answer: record.answer,
        explanation: record.explanation ?? null,
        cardType: record.cardType,
        difficulty: record.difficulty,
        updatedAt: new Date(record.updatedAt),
        deletedAt: record.deletedAt ? new Date(record.deletedAt) : null,
      })
      .where(eq(flashcards.id, record.id))
      .returning();

    return toFlashcardRecord(row);
  }

  async delete(id: FlashcardId): Promise<void> {
    await this.db
      .update(flashcards)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(flashcards.id, id));
  }

  async deleteByDocument(
    documentId: DocumentId,
    organizationId: OrganizationId,
  ): Promise<void> {
    await this.db
      .update(flashcards)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(flashcards.documentId, documentId),
          eq(flashcards.organizationId, organizationId),
          isNull(flashcards.deletedAt),
        ),
      );
  }
}

// ---------------------------------------------------------------------------
// DrizzleFlashcardReviewStore
// ---------------------------------------------------------------------------

export class DrizzleFlashcardReviewStore implements FlashcardReviewStore {
  constructor(private readonly db: DbClient) {}

  async create(record: FlashcardReviewRecord): Promise<FlashcardReviewRecord> {
    const [row] = await this.db
      .insert(flashcardReviews)
      .values({
        id: record.id,
        flashcardId: record.flashcardId,
        userId: record.userId,
        rating: record.rating,
        reviewedAt: new Date(record.reviewedAt),
        reactionMs: record.reactionMs,
      })
      .returning();

    return toFlashcardReviewRecord(row);
  }

  async listByUserAndFlashcard(
    userId: UserId,
    flashcardId: FlashcardId,
  ): Promise<FlashcardReviewRecord[]> {
    const rows = await this.db
      .select()
      .from(flashcardReviews)
      .where(
        and(
          eq(flashcardReviews.userId, userId),
          eq(flashcardReviews.flashcardId, flashcardId),
        ),
      )
      .orderBy(asc(flashcardReviews.reviewedAt));

    return rows.map(toFlashcardReviewRecord);
  }

  async listByUser(userId: UserId): Promise<FlashcardReviewRecord[]> {
    const rows = await this.db
      .select()
      .from(flashcardReviews)
      .where(eq(flashcardReviews.userId, userId))
      .orderBy(asc(flashcardReviews.reviewedAt));

    return rows.map(toFlashcardReviewRecord);
  }

  async countByUser(userId: UserId): Promise<number> {
    const result = await this.db
      .select({ value: count() })
      .from(flashcardReviews)
      .where(eq(flashcardReviews.userId, userId));
    return result[0]?.value ?? 0;
  }
}

// ---------------------------------------------------------------------------
// DrizzleUserFlashcardScheduleStore
// ---------------------------------------------------------------------------

export class DrizzleUserFlashcardScheduleStore
  implements UserFlashcardScheduleStore
{
  constructor(private readonly db: DbClient) {}

  async getByUserAndCard(
    userId: UserId,
    flashcardId: FlashcardId,
  ): Promise<UserFlashcardScheduleRecord | undefined> {
    const row = await this.db
      .select()
      .from(userFlashcardSchedules)
      .where(
        and(
          eq(userFlashcardSchedules.userId, userId),
          eq(userFlashcardSchedules.flashcardId, flashcardId),
        ),
      )
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toUserFlashcardScheduleRecord(row);
  }

  async listByUser(userId: UserId): Promise<UserFlashcardScheduleRecord[]> {
    const rows = await this.db
      .select()
      .from(userFlashcardSchedules)
      .where(eq(userFlashcardSchedules.userId, userId));

    return rows.map(toUserFlashcardScheduleRecord);
  }

  async upsertSchedule(
    record: Omit<UserFlashcardScheduleRecord, "id" | "createdAt" | "updatedAt">,
  ): Promise<UserFlashcardScheduleRecord> {
    const now = new Date();
    const rows = await this.db
      .insert(userFlashcardSchedules)
      .values({
        userId: record.userId,
        flashcardId: record.flashcardId,
        dueAt: new Date(record.dueAt),
        intervalDays: record.intervalDays,
        easeFactor: record.easeFactor.toString(),
        lastReviewedAt: record.lastReviewedAt ? new Date(record.lastReviewedAt) : null,
        reviewCount: record.reviewCount,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [userFlashcardSchedules.userId, userFlashcardSchedules.flashcardId],
        set: {
          dueAt: new Date(record.dueAt),
          intervalDays: record.intervalDays,
          easeFactor: record.easeFactor.toString(),
          lastReviewedAt: record.lastReviewedAt ? new Date(record.lastReviewedAt) : null,
          reviewCount: record.reviewCount,
          updatedAt: now,
        },
      })
      .returning();

    return toUserFlashcardScheduleRecord(rows[0]);
  }

  async getByUserAndCardIds(
    userId: UserId,
    flashcardIds: FlashcardId[],
  ): Promise<UserFlashcardScheduleRecord[]> {
    if (flashcardIds.length === 0) return [];
    const rows = await this.db
      .select()
      .from(userFlashcardSchedules)
      .where(
        and(
          eq(userFlashcardSchedules.userId, userId),
          inArray(userFlashcardSchedules.flashcardId, flashcardIds),
        ),
      );
    return rows.map(toUserFlashcardScheduleRecord);
  }

  async getDueCardsWithFlashcards(
    userId: UserId,
    options?: { courseIds?: string[]; documentIds?: string[]; limit?: number },
  ): Promise<Array<{ flashcard: FlashcardRecord; schedule: UserFlashcardScheduleRecord }>> {
    const conditions = [
      eq(userFlashcardSchedules.userId, userId),
      lte(userFlashcardSchedules.dueAt, new Date()),
      gt(userFlashcardSchedules.reviewCount, 0),
      isNull(flashcards.deletedAt),
    ];
    if (options?.courseIds && options.courseIds.length > 0) {
      conditions.push(inArray(flashcards.courseId, options.courseIds));
    }
    if (options?.documentIds && options.documentIds.length > 0) {
      conditions.push(inArray(flashcards.documentId, options.documentIds));
    }

    const rows = await this.db
      .select({
        flashcard: flashcards,
        schedule: userFlashcardSchedules,
      })
      .from(userFlashcardSchedules)
      .innerJoin(flashcards, eq(userFlashcardSchedules.flashcardId, flashcards.id))
      .where(and(...conditions))
      .orderBy(asc(userFlashcardSchedules.dueAt))
      .limit(options?.limit ?? 20);

    return rows.map((r) => ({
      flashcard: toFlashcardRecord(r.flashcard),
      schedule: toUserFlashcardScheduleRecord(r.schedule),
    }));
  }

  async getUserScheduleAggregates(
    userId: UserId,
  ): Promise<Array<{
    courseId: string;
    lessonId: string | null;
    documentId: string | null;
    dueCards: number;
    overdueCards: number;
    learningCards: number;
    reviewedCards: number;
  }>> {
    const rows = await this.db
      .select({
        courseId: flashcards.courseId,
        lessonId: flashcards.lessonId,
        documentId: flashcards.documentId,
        dueCards: sql<number>`count(case when ${userFlashcardSchedules.reviewCount} > 0 and ${userFlashcardSchedules.dueAt} <= now() then 1 end)::int`,
        overdueCards: sql<number>`count(case when ${userFlashcardSchedules.reviewCount} > 0 and ${userFlashcardSchedules.intervalDays} >= 1 and ${userFlashcardSchedules.dueAt} <= now() - interval '24 hours' then 1 end)::int`,
        learningCards: sql<number>`count(case when ${userFlashcardSchedules.reviewCount} > 0 and ${userFlashcardSchedules.intervalDays} = 0 then 1 end)::int`,
        reviewedCards: sql<number>`count(case when ${userFlashcardSchedules.reviewCount} > 0 then 1 end)::int`,
      })
      .from(userFlashcardSchedules)
      .innerJoin(flashcards, eq(userFlashcardSchedules.flashcardId, flashcards.id))
      .where(and(eq(userFlashcardSchedules.userId, userId), isNull(flashcards.deletedAt)))
      .groupBy(flashcards.courseId, flashcards.lessonId, flashcards.documentId);

    return rows;
  }
}

// ---------------------------------------------------------------------------
// DrizzleQuizStore
// ---------------------------------------------------------------------------

export class DrizzleQuizStore implements QuizStore {
  constructor(private readonly db: DbClient) {}

  async findByIdForOrganization(
    id: QuizId,
    organizationId?: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<QuizRecord | undefined> {
    const conditions = [
      eq(quizzes.id, id),
      isNull(quizzes.deletedAt),
    ];

    if (organizationId) {
      if (systemOrganizationId && systemOrganizationId !== organizationId) {
        conditions.push(
          or(
            eq(quizzes.organizationId, organizationId),
            eq(quizzes.organizationId, systemOrganizationId),
          )!,
        );
      } else {
        conditions.push(eq(quizzes.organizationId, organizationId));
      }
    }

    const row = await this.db
      .select()
      .from(quizzes)
      .where(and(...conditions))
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toQuizRecord(row);
  }

  async findById(id: QuizId): Promise<QuizRecord | undefined> {
    const row = await this.db
      .select()
      .from(quizzes)
      .where(and(eq(quizzes.id, id), isNull(quizzes.deletedAt)))
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toQuizRecord(row);
  }

  async listByCourse(
    courseId: CourseId,
    organizationId?: OrganizationId,
  ): Promise<QuizRecord[]> {
    const conditions = [
      eq(quizzes.courseId, courseId),
      isNull(quizzes.deletedAt),
    ];
    if (organizationId) {
      conditions.push(eq(quizzes.organizationId, organizationId));
    }

    const rows = await this.db
      .select()
      .from(quizzes)
      .where(and(...conditions))
      .orderBy(asc(quizzes.createdAt));

    return rows.map(toQuizRecord);
  }

  async listByCourseWithQuestionCount(
    courseId: CourseId,
    organizationId?: OrganizationId,
    options?: { limit?: number; offset?: number; status?: string },
  ): Promise<{ items: Array<QuizRecord & { questionCount: number }>; total: number }> {
    const statusFilter = options?.status ?? "published";
    const conditions = [
      eq(quizzes.courseId, courseId),
      isNull(quizzes.deletedAt),
      eq(quizzes.status, statusFilter),
    ];
    if (organizationId) {
      conditions.push(eq(quizzes.organizationId, organizationId));
    }

    const [countRow] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(quizzes)
      .where(and(...conditions));
    const total = countRow?.count ?? 0;

    const limit = options?.limit ?? 15;
    const offset = options?.offset ?? 0;

    const rows = await this.db
      .select({
        quiz: quizzes,
        questionCount: sql<number>`count(${quizQuestions.id})::int`,
      })
      .from(quizzes)
      .leftJoin(
        quizQuestions,
        and(
          eq(quizzes.id, quizQuestions.quizId),
          isNull(quizQuestions.deletedAt),
        ),
      )
      .where(and(...conditions))
      .groupBy(quizzes.id)
      .orderBy(asc(quizzes.createdAt))
      .limit(limit)
      .offset(offset);

    const items = rows.map((r) => ({
      ...toQuizRecord(r.quiz),
      questionCount: r.questionCount,
    }));

    return { items, total };
  }

  async listByOrganization(
    organizationId: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<QuizRecord[]> {
    const orgFilter =
      systemOrganizationId && systemOrganizationId !== organizationId
        ? or(
            eq(quizzes.organizationId, organizationId),
            eq(quizzes.organizationId, systemOrganizationId),
          )
        : eq(quizzes.organizationId, organizationId);

    const rows = await this.db
      .select()
      .from(quizzes)
      .where(and(orgFilter, isNull(quizzes.deletedAt)))
      .orderBy(asc(quizzes.createdAt));

    return rows.map(toQuizRecord);
  }

  async create(record: QuizRecord): Promise<QuizRecord> {
    const [row] = await this.db
      .insert(quizzes)
      .values({
        id: record.id,
        organizationId: record.organizationId,
        courseId: record.courseId,
        documentId: record.documentId,
        title: record.title,
        topic: record.topic,
        difficulty: record.difficulty ?? "medium",
        status: record.status,
        createdAt: new Date(record.createdAt),
        updatedAt: new Date(record.updatedAt),
      })
      .returning();

    return toQuizRecord(row);
  }

  async findByGeneratedContent(
    generatedContentId: GeneratedContentId,
  ): Promise<QuizRecord | undefined> {
    const row = await this.db
      .select({ quiz: quizzes })
      .from(quizzes)
      .innerJoin(quizQuestions, eq(quizzes.id, quizQuestions.quizId))
      .where(
        and(
          eq(quizQuestions.generatedContentId, generatedContentId),
          isNull(quizzes.deletedAt),
          isNull(quizQuestions.deletedAt),
        ),
      )
      .limit(1)
      .then((rows) => rows[0]?.quiz);

    if (!row) return undefined;
    return toQuizRecord(row);
  }

  async update(record: QuizRecord): Promise<QuizRecord> {
    const [row] = await this.db
      .update(quizzes)
      .set({
        title: record.title,
        topic: record.topic ?? null,
        difficulty: record.difficulty ?? "medium",
        status: record.status,
        updatedAt: new Date(record.updatedAt),
        deletedAt: record.deletedAt ? new Date(record.deletedAt) : null,
      })
      .where(eq(quizzes.id, record.id))
      .returning();

    return toQuizRecord(row);
  }

  async delete(id: QuizId): Promise<void> {
    await this.db
      .update(quizzes)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(quizzes.id, id));
  }

  async deleteByDocument(
    documentId: DocumentId,
    organizationId: OrganizationId,
  ): Promise<void> {
    await this.db
      .update(quizzes)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(quizzes.documentId, documentId),
          eq(quizzes.organizationId, organizationId),
          isNull(quizzes.deletedAt),
        ),
      );
  }
}

// ---------------------------------------------------------------------------
// DrizzleQuizQuestionStore
// ---------------------------------------------------------------------------

export class DrizzleQuizQuestionStore implements QuizQuestionStore {
  constructor(private readonly db: DbClient) {}

  async listByQuiz(quizId: QuizId): Promise<QuizQuestionRecord[]> {
    const rows = await this.db
      .select()
      .from(quizQuestions)
      .where(
        and(
          eq(quizQuestions.quizId, quizId),
          isNull(quizQuestions.deletedAt),
        ),
      )
      .orderBy(asc(quizQuestions.sortOrder));

    return rows.map(toQuizQuestionRecord);
  }

  async listByIds(ids: QuizQuestionId[]): Promise<QuizQuestionRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.db
      .select()
      .from(quizQuestions)
      .where(
        and(
          inArray(quizQuestions.id, ids),
          isNull(quizQuestions.deletedAt),
        ),
      );

    const map = new Map(rows.map((r) => [r.id, r]));
    const ordered: QuizQuestionRecord[] = [];
    for (const id of ids) {
      const found = map.get(id);
      if (found) ordered.push(toQuizQuestionRecord(found));
    }
    return ordered;
  }

  async listByFilter(filter: {
    organizationId?: OrganizationId;
    systemOrganizationId?: OrganizationId;
    topics?: string[];
    difficulty?: string;
  }): Promise<QuizQuestionRecord[]> {
    const query = this.db
      .select({ question: quizQuestions })
      .from(quizQuestions)
      .innerJoin(quizzes, eq(quizQuestions.quizId, quizzes.id))
      .$dynamic();

    const conditions = [
      isNull(quizzes.deletedAt),
      isNull(quizQuestions.deletedAt),
    ];

    if (filter.organizationId) {
      if (
        filter.systemOrganizationId &&
        filter.systemOrganizationId !== filter.organizationId
      ) {
        conditions.push(
          or(
            eq(quizzes.organizationId, filter.organizationId),
            eq(quizzes.organizationId, filter.systemOrganizationId),
          )!,
        );
      } else {
        conditions.push(eq(quizzes.organizationId, filter.organizationId));
      }
    }

    if (filter.difficulty && filter.difficulty !== "all") {
      conditions.push(
        or(
          eq(quizQuestions.difficulty, filter.difficulty),
          eq(quizzes.difficulty, filter.difficulty),
        )!,
      );
    }

    if (filter.topics && filter.topics.length > 0) {
      const topicConditions = filter.topics.map(
        (t) =>
          or(
            eq(quizQuestions.topic, t),
            eq(quizzes.topic, t),
            sql`lower(${quizzes.title}) LIKE lower(${`%${t}%`})`,
            sql`lower(${quizQuestions.question}) LIKE lower(${`%${t}%`})`,
          )!,
      );
      conditions.push(or(...topicConditions)!);
    }

    const rows = await query.where(and(...conditions)).orderBy(asc(quizQuestions.sortOrder));
    return rows.map((r) => toQuizQuestionRecord(r.question));
  }

  async countByTopicAndDifficulty(
    organizationId?: OrganizationId,
  ): Promise<Array<{ topic: string; difficulty: string; questionCount: number }>> {
    const query = this.db
      .select({
        questionTopic: quizQuestions.topic,
        quizTopic: quizzes.topic,
        quizTitle: quizzes.title,
        questionDifficulty: quizQuestions.difficulty,
        quizDifficulty: quizzes.difficulty,
        cnt: sql<number>`count(${quizQuestions.id})`,
      })
      .from(quizQuestions)
      .innerJoin(quizzes, eq(quizQuestions.quizId, quizzes.id))
      .$dynamic();

    const conditions = [
      isNull(quizzes.deletedAt),
      isNull(quizQuestions.deletedAt),
    ];
    if (organizationId) {
      conditions.push(eq(quizzes.organizationId, organizationId));
    }

    const rows = await query
      .where(and(...conditions))
      .groupBy(
        quizQuestions.topic,
        quizzes.topic,
        quizzes.title,
        quizQuestions.difficulty,
        quizzes.difficulty,
      );

    const countsMap = new Map<string, number>();
    for (const r of rows) {
      const rawTopic = r.questionTopic || r.quizTopic || r.quizTitle || "عمومی";
      const rawDiff = r.questionDifficulty || r.quizDifficulty || "medium";
      const key = `${rawTopic}:::${rawDiff}`;
      countsMap.set(key, (countsMap.get(key) ?? 0) + Number(r.cnt));
    }

    const result: Array<{ topic: string; difficulty: string; questionCount: number }> = [];
    for (const [key, count] of countsMap.entries()) {
      const [topic, difficulty] = key.split(":::");
      result.push({ topic, difficulty, questionCount: count });
    }
    return result;
  }

  async countByCourseAndDifficulty(
    organizationId?: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<Array<{
    quizId: string;
    courseId: string;
    documentId: string | null;
    lessonId: string | null;
    topic: string | null;
    difficulty: string | null;
    questionCount: number;
  }>> {
    const orgFilter =
      systemOrganizationId && systemOrganizationId !== organizationId
        ? or(
            eq(quizzes.organizationId, organizationId!),
            eq(quizzes.organizationId, systemOrganizationId),
          )
        : organizationId
        ? eq(quizzes.organizationId, organizationId)
        : undefined;

    const conditions = [
      isNull(quizzes.deletedAt),
      isNull(quizQuestions.deletedAt),
    ];
    if (orgFilter) conditions.push(orgFilter);

    const rows = await this.db
      .select({
        quizId: quizQuestions.quizId,
        courseId: quizzes.courseId,
        documentId: quizzes.documentId,
        lessonId: quizQuestions.lessonId,
        topic: quizQuestions.topic,
        difficulty: quizQuestions.difficulty,
        questionCount: sql<number>`count(*)::int`,
      })
      .from(quizQuestions)
      .innerJoin(quizzes, eq(quizQuestions.quizId, quizzes.id))
      .where(and(...conditions))
      .groupBy(
        quizQuestions.quizId,
        quizzes.courseId,
        quizzes.documentId,
        quizQuestions.lessonId,
        quizQuestions.topic,
        quizQuestions.difficulty,
      );

    return rows;
  }

  async delete(id: QuizQuestionId): Promise<void> {
    await this.db
      .update(quizQuestions)
      .set({ deletedAt: new Date() })
      .where(eq(quizQuestions.id, id));
  }

  async deleteByQuiz(quizId: QuizId): Promise<void> {
    await this.db
      .update(quizQuestions)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(quizQuestions.quizId, quizId),
          isNull(quizQuestions.deletedAt),
        ),
      );
  }

  async restore(id: QuizQuestionId): Promise<void> {
    await this.db
      .update(quizQuestions)
      .set({ deletedAt: null })
      .where(eq(quizQuestions.id, id));
  }

  async create(record: QuizQuestionRecord): Promise<QuizQuestionRecord> {
    const [row] = await this.db
      .insert(quizQuestions)
      .values({
        id: record.id,
        quizId: record.quizId,
        generatedContentId: record.generatedContentId ?? null,
        lessonId: record.lessonId ?? null,
        question: record.question,
        topic: record.topic ?? null,
        difficulty: record.difficulty ?? "medium",
        questionType: record.questionType,
        choices: record.choices ?? [],
        correctAnswer: record.correctAnswer,
        explanation: record.explanation ?? null,
        sortOrder: record.sortOrder,
        deletedAt: record.deletedAt ? new Date(record.deletedAt) : null,
      })
      .returning();

    return toQuizQuestionRecord(row);
  }

  async update(record: QuizQuestionRecord): Promise<QuizQuestionRecord> {
    const [row] = await this.db
      .update(quizQuestions)
      .set({
        question: record.question,
        topic: record.topic ?? null,
        difficulty: record.difficulty ?? "medium",
        questionType: record.questionType,
        choices: record.choices ?? [],
        correctAnswer: record.correctAnswer,
        explanation: record.explanation ?? null,
        sortOrder: record.sortOrder,
        updatedAt: new Date(record.updatedAt),
        deletedAt: record.deletedAt ? new Date(record.deletedAt) : null,
      })
      .where(eq(quizQuestions.id, record.id))
      .returning();

    return toQuizQuestionRecord(row);
  }

  async createMany(
    records: QuizQuestionRecord[],
  ): Promise<QuizQuestionRecord[]> {
    if (records.length === 0) return [];
    const rows = await this.db
      .insert(quizQuestions)
      .values(
        records.map((r) => ({
          id: r.id,
          quizId: r.quizId,
          generatedContentId: r.generatedContentId,
          lessonId: r.lessonId ?? null,
          question: r.question,
          topic: r.topic,
          difficulty: r.difficulty ?? "medium",
          questionType: r.questionType,
          choices: r.choices,
          correctAnswer: r.correctAnswer,
          explanation: r.explanation,
          sortOrder: r.sortOrder,
          createdAt: new Date(r.createdAt),
          updatedAt: new Date(r.updatedAt),
          deletedAt: r.deletedAt ? new Date(r.deletedAt) : null,
        })),
      )
      .returning();

    return rows.map(toQuizQuestionRecord);
  }
}

// ---------------------------------------------------------------------------
// DrizzleQuizAttemptStore
// ---------------------------------------------------------------------------

export class DrizzleQuizAttemptStore implements QuizAttemptStore {
  constructor(private readonly db: DbClient) {}

  async findById(id: QuizAttemptId): Promise<QuizAttemptRecord | undefined> {
    const row = await this.db
      .select()
      .from(quizAttempts)
      .where(eq(quizAttempts.id, id))
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return toQuizAttemptRecord(row);
  }

  async findAttemptForAnswerSync(
    id: QuizAttemptId,
  ): Promise<QuizAttemptSyncMeta | undefined> {
    const row = await this.db
      .select({
        id: quizAttempts.id,
        userId: quizAttempts.userId,
        status: quizAttempts.status,
        startedAt: quizAttempts.startedAt,
        completedAt: quizAttempts.completedAt,
        answers: quizAttempts.answers,
        metrics: quizAttempts.metrics,
        questionIds: quizAttempts.questionIds,
      })
      .from(quizAttempts)
      .where(eq(quizAttempts.id, id))
      .limit(1)
      .then((rows) => rows[0]);

    if (!row) return undefined;
    return {
      id: row.id as QuizAttemptId,
      userId: row.userId as UserId,
      status: row.status ?? "in_progress",
      startedAt: row.startedAt.toISOString(),
      completedAt: row.completedAt ? row.completedAt.toISOString() : null,
      answers: (row.answers as Record<string, unknown>) ?? {},
      metrics: (row.metrics as Record<string, unknown>) ?? null,
      questionIds: (row.questionIds as string[]) ?? null,
    };
  }

  async listByUserAndQuiz(
    userId: UserId,
    quizId: QuizId,
  ): Promise<QuizAttemptRecord[]> {
    const rows = await this.db
      .select()
      .from(quizAttempts)
      .where(
        and(eq(quizAttempts.userId, userId), eq(quizAttempts.quizId, quizId)),
      )
      .orderBy(asc(quizAttempts.completedAt));

    return rows.map(toQuizAttemptRecord);
  }

  async listByUser(userId: UserId): Promise<QuizAttemptRecord[]> {
    const rows = await this.db
      .select()
      .from(quizAttempts)
      .where(eq(quizAttempts.userId, userId))
      .orderBy(desc(quizAttempts.startedAt));

    return rows.map(toQuizAttemptRecord);
  }

  async listHistoryByUser(
    userId: UserId,
    limit: number,
  ): Promise<QuizAttemptHistoryRow[]> {
    const safeLimit = Math.max(1, Math.min(100, limit));
    const rows = await this.db
      .select({
        id: quizAttempts.id,
        quizId: quizAttempts.quizId,
        topic: quizAttempts.topic,
        difficulty: quizAttempts.difficulty,
        score: quizAttempts.score,
        status: quizAttempts.status,
        metrics: quizAttempts.metrics,
        startedAt: quizAttempts.startedAt,
        completedAt: quizAttempts.completedAt,
        snapshotLength: sql<number>`case when jsonb_typeof(${quizAttempts.questionSnapshot}) = 'array' then jsonb_array_length(${quizAttempts.questionSnapshot}) else 0 end`,
        questionIdsLength: sql<number>`case when jsonb_typeof(${quizAttempts.questionIds}) = 'array' then jsonb_array_length(${quizAttempts.questionIds}) else 0 end`,
        answersCount: sql<number>`case when jsonb_typeof(${quizAttempts.answers}) = 'object' then (select count(*)::int from jsonb_object_keys(${quizAttempts.answers})) else 0 end`,
      })
      .from(quizAttempts)
      .where(
        and(
          eq(quizAttempts.userId, userId),
          sql`coalesce((${quizAttempts.metrics}->>'hiddenFromRecent')::boolean, false) = false`,
        ),
      )
      .orderBy(desc(quizAttempts.startedAt))
      .limit(safeLimit);

    return rows.map((row) => ({
      id: row.id as QuizAttemptId,
      quizId: (row.quizId as QuizId) ?? null,
      topic: row.topic ?? null,
      difficulty: row.difficulty ?? null,
      score: Number(row.score),
      status: row.status ?? null,
      metrics: (row.metrics as Record<string, unknown> | null) ?? null,
      startedAt:
        row.startedAt instanceof Date
          ? row.startedAt.toISOString()
          : String(row.startedAt),
      completedAt:
        row.completedAt instanceof Date
          ? row.completedAt.toISOString()
          : row.completedAt
          ? String(row.completedAt)
          : null,
      snapshotLength: Number(row.snapshotLength ?? 0),
      questionIdsLength: Number(row.questionIdsLength ?? 0),
      answersCount: Number(row.answersCount ?? 0),
    }));
  }

  async countCompletedByUser(userId: UserId): Promise<number> {
    const result = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(quizAttempts)
      .where(
        and(
          eq(quizAttempts.userId, userId),
          or(
            eq(quizAttempts.status, "completed"),
            isNotNull(quizAttempts.completedAt),
          )!,
        ),
      );

    return Number(result[0]?.count ?? 0);
  }

  async listByUserAndCourse(
    userId: UserId,
    courseId: CourseId,
  ): Promise<QuizAttemptRecord[]> {
    const rows = await this.db
      .select({ attempt: quizAttempts })
      .from(quizAttempts)
      .innerJoin(quizzes, eq(quizAttempts.quizId, quizzes.id))
      .where(
        and(
          eq(quizAttempts.userId, userId),
          eq(quizzes.courseId, courseId),
        ),
      )
      .orderBy(asc(quizAttempts.completedAt));

    return rows.map((r) => toQuizAttemptRecord(r.attempt));
  }

  async create(
    record: QuizAttemptRecord,
    tx?: DbClient,
  ): Promise<QuizAttemptRecord> {
    const executor = tx ?? this.db;
    const [row] = await executor
      .insert(quizAttempts)
      .values({
        id: record.id,
        quizId: record.quizId ?? null,
        userId: record.userId,
        score: record.score.toString(),
        answers: record.answers,
        questionIds: record.questionIds ?? null,
        questionSnapshot: record.questionSnapshot ?? null,
        metrics: record.metrics ?? null,
        topic: record.topic ?? null,
        difficulty: record.difficulty ?? null,
        status: record.status ?? "in_progress",
        startedAt: new Date(record.startedAt),
        completedAt: record.completedAt ? new Date(record.completedAt) : null,
      })
      .returning();

    return toQuizAttemptRecord(row);
  }

  async update(record: QuizAttemptRecord): Promise<QuizAttemptRecord> {
    const [row] = await this.db
      .update(quizAttempts)
      .set({
        score: record.score.toString(),
        answers: record.answers,
        questionSnapshot: record.questionSnapshot ?? null,
        metrics: record.metrics ?? null,
        status: record.status ?? "in_progress",
        completedAt: record.completedAt ? new Date(record.completedAt) : null,
      })
      .where(eq(quizAttempts.id, record.id))
      .returning();

    return toQuizAttemptRecord(row);
  }

  async updateAnswersAndMetrics(
    id: QuizAttemptId,
    answers: Record<string, unknown>,
    metrics: Record<string, unknown>,
  ): Promise<void> {
    await this.db
      .update(quizAttempts)
      .set({
        answers,
        metrics,
      })
      .where(eq(quizAttempts.id, id));
  }

  async saveAttemptAnswersAtomic(
    id: QuizAttemptId,
    mutateFn: (attempt: QuizAttemptSyncMeta) => Promise<{
      answers: Record<string, unknown>;
      metrics: Record<string, unknown>;
      acknowledged: Array<{ questionId: string; revision: number }>;
    }> | {
      answers: Record<string, unknown>;
      metrics: Record<string, unknown>;
      acknowledged: Array<{ questionId: string; revision: number }>;
    },
  ): Promise<{
    attemptId: QuizAttemptId;
    answers: Record<string, unknown>;
    acknowledged: Array<{ questionId: string; revision: number }>;
    elapsedSeconds?: number;
  } | undefined> {
    return await this.db.transaction(async (tx) => {
      // 1. SELECT ... FOR UPDATE (pessimistic row lock, reading latest committed state)
      const rows = await tx
        .select({
          id: quizAttempts.id,
          userId: quizAttempts.userId,
          status: quizAttempts.status,
          startedAt: quizAttempts.startedAt,
          completedAt: quizAttempts.completedAt,
          answers: quizAttempts.answers,
          metrics: quizAttempts.metrics,
          questionIds: quizAttempts.questionIds,
        })
        .from(quizAttempts)
        .where(eq(quizAttempts.id, id))
        .for("update")
        .limit(1);

      const row = rows[0];
      if (!row) return undefined;

      const syncMeta: QuizAttemptSyncMeta = {
        id: row.id as QuizAttemptId,
        userId: row.userId as UserId,
        status: row.status ?? "in_progress",
        startedAt: row.startedAt.toISOString(),
        completedAt: row.completedAt ? row.completedAt.toISOString() : null,
        answers: (row.answers as Record<string, unknown>) ?? {},
        metrics: (row.metrics as Record<string, unknown>) ?? null,
        questionIds: (row.questionIds as string[]) ?? null,
      };

      // 2. Perform in-lock monotonic revision validation and merging
      const mutation = await mutateFn(syncMeta);

      // 3. Atomically update only answers and metrics within the same transaction
      await tx
        .update(quizAttempts)
        .set({
          answers: mutation.answers,
          metrics: mutation.metrics,
        })
        .where(eq(quizAttempts.id, id));

      return {
        attemptId: id,
        answers: mutation.answers,
        acknowledged: mutation.acknowledged,
        elapsedSeconds: (mutation.metrics as { elapsedSeconds?: number })?.elapsedSeconds,
      };
    });
  }
}

// ---------------------------------------------------------------------------
// DrizzleStudySessionStore
// ---------------------------------------------------------------------------

export class DrizzleStudySessionStore implements StudySessionStore {
  constructor(private readonly db: DbClient) {}

  async create(
    record: Omit<StudySessionRecord, "createdAt" | "updatedAt">,
  ): Promise<StudySessionRecord> {
    const [row] = await this.db
      .insert(studySessions)
      .values({
        id: record.id,
        userId: record.userId,
        activityType: record.activityType,
        courseId: record.courseId ?? null,
        moduleId: record.moduleId ?? null,
        lessonId: record.lessonId ?? null,
        startedAt: new Date(record.startedAt),
        lastActivityAt: new Date(record.lastActivityAt),
        endedAt: record.endedAt ? new Date(record.endedAt) : null,
        durationSeconds: record.durationSeconds,
      })
      .returning();

    return toStudySessionRecord(row);
  }

  async findById(id: string): Promise<StudySessionRecord | undefined> {
    const [row] = await this.db
      .select()
      .from(studySessions)
      .where(eq(studySessions.id, id))
      .limit(1);

    return row ? toStudySessionRecord(row) : undefined;
  }

  async findActiveByUser(userId: UserId): Promise<StudySessionRecord | undefined> {
    const [row] = await this.db
      .select()
      .from(studySessions)
      .where(
        and(
          eq(studySessions.userId, userId),
          isNull(studySessions.endedAt),
        ),
      )
      .orderBy(sql`${studySessions.startedAt} DESC`)
      .limit(1);

    return row ? toStudySessionRecord(row) : undefined;
  }

  async update(record: StudySessionRecord): Promise<StudySessionRecord> {
    const [row] = await this.db
      .update(studySessions)
      .set({
        lastActivityAt: new Date(record.lastActivityAt),
        endedAt: record.endedAt ? new Date(record.endedAt) : null,
        durationSeconds: record.durationSeconds,
        updatedAt: new Date(record.updatedAt),
      })
      .where(eq(studySessions.id, record.id))
      .returning();

    return toStudySessionRecord(row);
  }

  async closeActiveSessionsForUser(
    userId: UserId,
    endedAt: string,
  ): Promise<void> {
    const endedDate = new Date(endedAt);
    await this.db
      .update(studySessions)
      .set({
        endedAt: endedDate,
        updatedAt: endedDate,
      })
      .where(
        and(
          eq(studySessions.userId, userId),
          isNull(studySessions.endedAt),
        ),
      );
  }

  async listByUser(userId: UserId): Promise<StudySessionRecord[]> {
    const rows = await this.db
      .select()
      .from(studySessions)
      .where(eq(studySessions.userId, userId))
      .orderBy(sql`${studySessions.startedAt} ASC`);

    return rows.map(toStudySessionRecord);
  }

  async listByUserAndDateRange(
    userId: UserId,
    fromDate: string,
    toDate: string,
  ): Promise<StudySessionRecord[]> {
    const from = new Date(fromDate);
    const to = new Date(toDate);

    const rows = await this.db
      .select()
      .from(studySessions)
      .where(
        and(
          eq(studySessions.userId, userId),
          sql`${studySessions.startedAt} >= ${from}`,
          sql`${studySessions.startedAt} <= ${to}`,
        ),
      )
      .orderBy(sql`${studySessions.startedAt} ASC`);

    return rows.map(toStudySessionRecord);
  }

  async findLatestLessonSession(
    userId: UserId,
    courseId: CourseId,
  ): Promise<StudySessionRecord | undefined> {
    const [row] = await this.db
      .select()
      .from(studySessions)
      .where(
        and(
          eq(studySessions.userId, userId),
          eq(studySessions.courseId, courseId),
          eq(studySessions.activityType, "lesson"),
          isNotNull(studySessions.lessonId),
        ),
      )
      .orderBy(sql`${studySessions.lastActivityAt} DESC, ${studySessions.startedAt} DESC`)
      .limit(1);

    return row ? toStudySessionRecord(row) : undefined;
  }
}

// ---------------------------------------------------------------------------
// Flashcard Study Session Helpers & Store
// ---------------------------------------------------------------------------

function toFlashcardStudySessionRecord(row: {
  id: string;
  userId: string;
  organizationId: string;
  courseId: string | null;
  title: string;
  mode: string;
  customMode: string | null;
  status: string;
  totalCards: number;
  completedCards: number;
  currentIndex: number;
  currentCardId: string | null;
  startedAt: Date;
  lastActivityAt: Date;
  completedAt: Date | null;
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
}): FlashcardStudySessionRecord {
  return {
    id: row.id,
    userId: row.userId,
    organizationId: row.organizationId,
    courseId: row.courseId ?? null,
    title: row.title,
    mode: row.mode,
    customMode: row.customMode ?? null,
    status: row.status as FlashcardSessionStatus,
    totalCards: row.totalCards,
    completedCards: row.completedCards,
    currentIndex: row.currentIndex,
    currentCardId: row.currentCardId ?? null,
    startedAt: row.startedAt.toISOString(),
    lastActivityAt: row.lastActivityAt.toISOString(),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    metadata: (row.metadata as Record<string, unknown>) ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toFlashcardStudySessionCardRecord(row: {
  id: string;
  sessionId: string;
  flashcardId: string | null;
  sortOrder: number;
  status: string;
  rating: string | null;
  reactionMs: number | null;
  reviewedAt: Date | null;
  createdAt: Date;
}): FlashcardStudySessionCardRecord {
  return {
    id: row.id,
    sessionId: row.sessionId,
    flashcardId: row.flashcardId ?? null,
    sortOrder: row.sortOrder,
    status: row.status as "unseen" | "reviewed",
    rating: row.rating ?? null,
    reactionMs: row.reactionMs ?? null,
    reviewedAt: row.reviewedAt ? (row.reviewedAt instanceof Date ? row.reviewedAt.toISOString() : new Date(String(row.reviewedAt)).toISOString()) : null,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : new Date(String(row.createdAt)).toISOString(),
  };
}

export class DrizzleFlashcardStudySessionStore
  implements FlashcardStudySessionStore
{
  constructor(private readonly db: DbClient) {}

  async createSessionWithCards(
    session: Omit<FlashcardStudySessionRecord, "createdAt" | "updatedAt">,
    cards: Array<{ flashcardId: string; sortOrder: number }>,
  ): Promise<FlashcardStudySessionRecord> {
    const [sessionRow] = await this.db
      .insert(flashcardStudySessions)
      .values({
        id: session.id,
        userId: session.userId,
        organizationId: session.organizationId,
        courseId: session.courseId ?? null,
        title: session.title,
        mode: session.mode,
        customMode: session.customMode ?? null,
        status: session.status,
        totalCards: session.totalCards,
        completedCards: session.completedCards,
        currentIndex: session.currentIndex,
        currentCardId: session.currentCardId ?? null,
        startedAt: new Date(session.startedAt),
        lastActivityAt: new Date(session.lastActivityAt),
        completedAt: session.completedAt ? new Date(session.completedAt) : null,
        metadata: session.metadata ?? null,
      })
      .returning();

    if (cards.length > 0) {
      await this.db.insert(flashcardStudySessionCards).values(
        cards.map((c) => ({
          sessionId: session.id,
          flashcardId: c.flashcardId,
          sortOrder: c.sortOrder,
          status: "unseen",
        })),
      );
    }

    return toFlashcardStudySessionRecord(sessionRow);
  }

  async findById(id: string): Promise<FlashcardStudySessionRecord | undefined> {
    const [row] = await this.db
      .select()
      .from(flashcardStudySessions)
      .where(eq(flashcardStudySessions.id, id))
      .limit(1);

    return row ? toFlashcardStudySessionRecord(row) : undefined;
  }

  async listActiveByUser(
    userId: UserId,
    organizationId?: OrganizationId,
  ): Promise<FlashcardStudySessionRecord[]> {
    const conditions = [
      eq(flashcardStudySessions.userId, userId),
      eq(flashcardStudySessions.status, "in_progress"),
    ];
    if (organizationId) {
      conditions.push(eq(flashcardStudySessions.organizationId, organizationId));
    }

    const rows = await this.db
      .select()
      .from(flashcardStudySessions)
      .where(and(...conditions))
      .orderBy(sql`${flashcardStudySessions.lastActivityAt} DESC`);

    return rows.map(toFlashcardStudySessionRecord);
  }

  async listSessionCards(
    sessionId: string,
  ): Promise<FlashcardStudySessionCardRecord[]> {
    const rows = await this.db
      .select()
      .from(flashcardStudySessionCards)
      .where(eq(flashcardStudySessionCards.sessionId, sessionId))
      .orderBy(asc(flashcardStudySessionCards.sortOrder));

    return rows.map(toFlashcardStudySessionCardRecord);
  }

  async updateProgress(
    sessionId: string,
    data: {
      currentIndex: number;
      completedCards: number;
      currentCardId?: string | null;
      lastActivityAt: string;
      cardUpdate?: {
        flashcardId: string;
        status: "reviewed";
        rating?: string | null;
        reactionMs?: number | null;
        reviewedAt: string;
      };
    },
  ): Promise<FlashcardStudySessionRecord | undefined> {
    const now = new Date(data.lastActivityAt);

    if (data.cardUpdate) {
      await this.db
        .update(flashcardStudySessionCards)
        .set({
          status: data.cardUpdate.status,
          rating: data.cardUpdate.rating ?? null,
          reactionMs: data.cardUpdate.reactionMs ?? null,
          reviewedAt: new Date(data.cardUpdate.reviewedAt),
        })
        .where(
          and(
            eq(flashcardStudySessionCards.sessionId, sessionId),
            eq(flashcardStudySessionCards.flashcardId, data.cardUpdate.flashcardId),
          ),
        );
    }

    const [sessionRow] = await this.db
      .update(flashcardStudySessions)
      .set({
        currentIndex: data.currentIndex,
        completedCards: data.completedCards,
        currentCardId: data.currentCardId ?? null,
        lastActivityAt: now,
        updatedAt: now,
      })
      .where(eq(flashcardStudySessions.id, sessionId))
      .returning();

    return sessionRow ? toFlashcardStudySessionRecord(sessionRow) : undefined;
  }

  async updateStatus(
    sessionId: string,
    status: FlashcardSessionStatus,
    completedAt?: string | null,
    lastActivityAt?: string,
  ): Promise<FlashcardStudySessionRecord | undefined> {
    const now = lastActivityAt ? new Date(lastActivityAt) : new Date();
    const [row] = await this.db
      .update(flashcardStudySessions)
      .set({
        status,
        completedAt: completedAt ? new Date(completedAt) : null,
        lastActivityAt: now,
        updatedAt: now,
      })
      .where(eq(flashcardStudySessions.id, sessionId))
      .returning();

    return row ? toFlashcardStudySessionRecord(row) : undefined;
  }
}

// ---------------------------------------------------------------------------
// Daily Study Planner Mappers & Drizzle Store
// ---------------------------------------------------------------------------

function toDailyStudyPlanRecord(row: {
  id: string;
  userId: string;
  planDate: string;
  status: string;
  targetDurationMinutes: number;
  completedDurationMinutes: number;
  isRestDay?: boolean;
  createdAt: Date;
  updatedAt: Date;
}): DailyStudyPlan {
  return {
    id: row.id,
    userId: row.userId,
    planDate:
      typeof row.planDate === "string"
        ? row.planDate
        : new Date(row.planDate).toISOString().split("T")[0],
    status: row.status as StudyPlanStatus,
    targetDurationMinutes: row.targetDurationMinutes,
    completedDurationMinutes: row.completedDurationMinutes,
    isRestDay: Boolean(row.isRestDay),
    createdAt:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : String(row.createdAt),
    updatedAt:
      row.updatedAt instanceof Date
        ? row.updatedAt.toISOString()
        : String(row.updatedAt),
  };
}

function toStudyTaskRecord(row: {
  id: string;
  planId: string;
  userId: string;
  taskType: string;
  status: string;
  title: string;
  description: string | null;
  courseId: string | null;
  moduleId: string | null;
  lessonId: string | null;
  quizId: string | null;
  priority: number;
  estimatedMinutes: number;
  completedAt: Date | string | null;
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
}): StudyTask {
  return {
    id: row.id,
    planId: row.planId,
    userId: row.userId,
    taskType: row.taskType as StudyTaskType,
    status: row.status as StudyTaskStatus,
    title: row.title,
    description: row.description ?? null,
    courseId: row.courseId ?? null,
    moduleId: row.moduleId ?? null,
    lessonId: row.lessonId ?? null,
    quizId: row.quizId ?? null,
    priority: row.priority,
    estimatedMinutes: row.estimatedMinutes,
    completedAt:
      row.completedAt instanceof Date
        ? row.completedAt.toISOString()
        : (row.completedAt ?? null),
    metadata: (row.metadata as Record<string, unknown>) ?? {},
    createdAt:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : String(row.createdAt),
    updatedAt:
      row.updatedAt instanceof Date
        ? row.updatedAt.toISOString()
        : String(row.updatedAt),
  };
}

export class DrizzleDailyStudyPlanStore implements DailyStudyPlanStore {
  constructor(private readonly db: DbClient) {}

  async findByUserAndDate(
    userId: UserId,
    planDate: string,
  ): Promise<DailyStudyPlan | undefined> {
    const [row] = await this.db
      .select()
      .from(dailyStudyPlans)
      .where(
        and(
          eq(dailyStudyPlans.userId, userId),
          eq(dailyStudyPlans.planDate, planDate),
        ),
      );

    return row ? toDailyStudyPlanRecord(row) : undefined;
  }

  async findById(id: string): Promise<DailyStudyPlan | undefined> {
    const [row] = await this.db
      .select()
      .from(dailyStudyPlans)
      .where(eq(dailyStudyPlans.id, id));

    return row ? toDailyStudyPlanRecord(row) : undefined;
  }

  async createPlanWithTasks(
    plan: Omit<DailyStudyPlan, "createdAt" | "updatedAt">,
    tasks: Array<Omit<StudyTask, "createdAt" | "updatedAt">>,
  ): Promise<{ plan: DailyStudyPlan; tasks: StudyTask[] }> {
    const now = new Date();

    // Insert plan with ON CONFLICT DO NOTHING to handle concurrent calls
    const [planRow] = await this.db
      .insert(dailyStudyPlans)
      .values({
        id: plan.id,
        userId: plan.userId,
        planDate: plan.planDate,
        status: plan.status,
        targetDurationMinutes: plan.targetDurationMinutes,
        completedDurationMinutes: plan.completedDurationMinutes,
        isRestDay: Boolean(plan.isRestDay),
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();

    if (!planRow) {
      // Race condition occurred: plan already exists, fetch it
      const existingPlan = await this.findByUserAndDate(
        plan.userId as UserId,
        plan.planDate,
      );
      if (existingPlan) {
        const existingTasks = await this.listTasksByPlan(existingPlan.id);
        return { plan: existingPlan, tasks: existingTasks };
      }
    }

    const createdPlan = toDailyStudyPlanRecord(
      planRow ?? (await this.findById(plan.id))!,
    );

    if (tasks.length === 0) {
      return { plan: createdPlan, tasks: [] };
    }

    const taskRows = await this.db
      .insert(studyTasks)
      .values(
        tasks.map((t) => ({
          id: t.id,
          planId: createdPlan.id,
          userId: t.userId,
          taskType: t.taskType,
          status: t.status,
          title: t.title,
          description: t.description ?? null,
          courseId: t.courseId ?? null,
          moduleId: t.moduleId ?? null,
          lessonId: t.lessonId ?? null,
          quizId: t.quizId ?? null,
          priority: t.priority,
          estimatedMinutes: t.estimatedMinutes,
          completedAt: t.completedAt ? new Date(t.completedAt) : null,
          metadata: t.metadata ?? {},
          createdAt: now,
          updatedAt: now,
        })),
      )
      .returning();

    return {
      plan: createdPlan,
      tasks: taskRows.map(toStudyTaskRecord),
    };
  }

  async listTasksByPlan(planId: string): Promise<StudyTask[]> {
    const rows = await this.db
      .select()
      .from(studyTasks)
      .where(eq(studyTasks.planId, planId))
      .orderBy(asc(studyTasks.priority));

    return rows.map(toStudyTaskRecord);
  }

  async listTasksByUserAndDate(
    userId: UserId,
    planDate: string,
  ): Promise<StudyTask[]> {
    const plan = await this.findByUserAndDate(userId, planDate);
    if (!plan) return [];
    return this.listTasksByPlan(plan.id);
  }

  async findTaskById(taskId: string): Promise<StudyTask | undefined> {
    const [row] = await this.db
      .select()
      .from(studyTasks)
      .where(eq(studyTasks.id, taskId));

    return row ? toStudyTaskRecord(row) : undefined;
  }

  async updatePlan(plan: DailyStudyPlan): Promise<DailyStudyPlan> {
    const now = new Date();
    const [row] = await this.db
      .update(dailyStudyPlans)
      .set({
        status: plan.status,
        targetDurationMinutes: plan.targetDurationMinutes,
        completedDurationMinutes: plan.completedDurationMinutes,
        updatedAt: now,
      })
      .where(eq(dailyStudyPlans.id, plan.id))
      .returning();

    return row ? toDailyStudyPlanRecord(row) : plan;
  }

  async updateTask(task: StudyTask): Promise<StudyTask> {
    const now = new Date();
    const [row] = await this.db
      .update(studyTasks)
      .set({
        status: task.status,
        title: task.title,
        description: task.description ?? null,
        priority: task.priority,
        estimatedMinutes: task.estimatedMinutes,
        completedAt: task.completedAt ? new Date(task.completedAt) : null,
        metadata: task.metadata ?? {},
        updatedAt: now,
      })
      .where(eq(studyTasks.id, task.id))
      .returning();

    return row ? toStudyTaskRecord(row) : task;
  }

  async updateTaskStatus(
    taskId: string,
    status: StudyTaskStatus,
    completedAt?: string | null,
  ): Promise<StudyTask | undefined> {
    const now = new Date();
    const [row] = await this.db
      .update(studyTasks)
      .set({
        status,
        completedAt: completedAt ? new Date(completedAt) : null,
        updatedAt: now,
      })
      .where(eq(studyTasks.id, taskId))
      .returning();

    return row ? toStudyTaskRecord(row) : undefined;
  }

  async replaceTasksForPlan(
    planId: string,
    tasks: Array<Omit<StudyTask, "createdAt" | "updatedAt">>,
  ): Promise<StudyTask[]> {
    const now = new Date();

    return await this.db.transaction(async (tx) => {
      // Delete tasks that are neither completed nor skipped (preserve completed & skipped history)
      await tx
        .delete(studyTasks)
        .where(
          and(
            eq(studyTasks.planId, planId),
            sql`${studyTasks.status} NOT IN ('completed', 'skipped')`,
          ),
        );

      if (tasks.length > 0) {
        await tx.insert(studyTasks).values(
          tasks.map((t) => ({
            id: t.id,
            planId: t.planId,
            userId: t.userId,
            taskType: t.taskType,
            status: t.status,
            title: t.title,
            description: t.description ?? null,
            courseId: t.courseId ?? null,
            moduleId: t.moduleId ?? null,
            lessonId: t.lessonId ?? null,
            quizId: t.quizId ?? null,
            priority: t.priority,
            estimatedMinutes: t.estimatedMinutes,
            completedAt: t.completedAt ? new Date(t.completedAt) : null,
            metadata: t.metadata ?? {},
            createdAt: now,
            updatedAt: now,
          })),
        );
      }

      const rows = await tx
        .select()
        .from(studyTasks)
        .where(eq(studyTasks.planId, planId))
        .orderBy(asc(studyTasks.priority));

      return rows.map(toStudyTaskRecord);
    });
  }

  async deletePlan(id: string): Promise<void> {
    await this.db.delete(dailyStudyPlans).where(eq(dailyStudyPlans.id, id));
  }

  async getUserTargetMinutes(userId: UserId): Promise<number | undefined> {
    const [row] = await this.db
      .select({ dailyTargetMinutes: studyPlannerPreferences.dailyTargetMinutes })
      .from(studyPlannerPreferences)
      .where(eq(studyPlannerPreferences.userId, userId));

    return row?.dailyTargetMinutes;
  }

  async upsertUserTargetMinutes(
    userId: UserId,
    targetMinutes: number,
  ): Promise<number> {
    const prefs = await this.upsertUserPreferences(userId, {
      dailyTargetMinutes: targetMinutes,
    });
    return prefs.dailyTargetMinutes;
  }

  async listPlansByUser(userId: UserId): Promise<DailyStudyPlan[]> {
    const rows = await this.db
      .select()
      .from(dailyStudyPlans)
      .where(eq(dailyStudyPlans.userId, userId))
      .orderBy(desc(dailyStudyPlans.planDate));

    return rows.map(toDailyStudyPlanRecord);
  }

  async listTasksByPlanIds(planIds: string[]): Promise<StudyTask[]> {
    if (planIds.length === 0) return [];
    const rows = await this.db
      .select()
      .from(studyTasks)
      .where(inArray(studyTasks.planId, planIds))
      .orderBy(asc(studyTasks.priority));

    return rows.map(toStudyTaskRecord);
  }

  async getUserPreferences(
    userId: UserId,
  ): Promise<{ dailyTargetMinutes: number; restDays: number[] } | undefined> {
    const [row] = await this.db
      .select({
        dailyTargetMinutes: studyPlannerPreferences.dailyTargetMinutes,
        restDays: studyPlannerPreferences.restDays,
      })
      .from(studyPlannerPreferences)
      .where(eq(studyPlannerPreferences.userId, userId));

    if (!row) return undefined;
    return {
      dailyTargetMinutes: row.dailyTargetMinutes,
      restDays: Array.isArray(row.restDays) ? row.restDays : [],
    };
  }

  async upsertUserPreferences(
    userId: UserId,
    prefs: { dailyTargetMinutes?: number; restDays?: number[] },
  ): Promise<{ dailyTargetMinutes: number; restDays: number[] }> {
    const existing = await this.getUserPreferences(userId);
    const nextTarget =
      prefs.dailyTargetMinutes ?? existing?.dailyTargetMinutes ?? 75;
    const nextRestDays = prefs.restDays ?? existing?.restDays ?? [];
    const now = new Date();

    const [row] = await this.db
      .insert(studyPlannerPreferences)
      .values({
        userId,
        dailyTargetMinutes: nextTarget,
        restDays: nextRestDays,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: studyPlannerPreferences.userId,
        set: {
          dailyTargetMinutes: nextTarget,
          restDays: nextRestDays,
          updatedAt: now,
        },
      })
      .returning({
        dailyTargetMinutes: studyPlannerPreferences.dailyTargetMinutes,
        restDays: studyPlannerPreferences.restDays,
      });

    return {
      dailyTargetMinutes: row?.dailyTargetMinutes ?? nextTarget,
      restDays: Array.isArray(row?.restDays) ? row.restDays : nextRestDays,
    };
  }
}
