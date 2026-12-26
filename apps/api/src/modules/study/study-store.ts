/**
 * Study store abstractions (PR6-7).
 *
 * Decouples flashcard review and quiz attempt data access from the database.
 * Follows the existing store pattern.
 */

import type { DbClient } from "@avana/database/client";
import type {
  CourseId,
  DocumentId,
  FlashcardId,
  GeneratedContentId,
  LessonId,
  OrganizationId,
  QuizAttemptId,
  QuizId,
  QuizQuestionId,
  UserId,
} from "@avana/domain";
import type {
  FlashcardRating,
  QuizAttemptRecord,
  StudySessionRecord,
  FlashcardStudySessionRecord,
  FlashcardStudySessionCardRecord,
  FlashcardSessionStatus,
  QuestionLessonInfo,
  QuestionChapterInfo,
  QuestionCourseInfo,
  DailyStudyPlan,
  StudyTask,
  StudyTaskStatus,
} from "@avana/domain";

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

export type FlashcardRecord = {
  id: FlashcardId;
  organizationId: OrganizationId;
  courseId: CourseId;
  documentId?: DocumentId | null;
  generatedContentId: GeneratedContentId | null;
  lessonId?: LessonId | null;
  question: string;
  answer: string;
  explanation: string | null;
  cardType: string;
  difficulty: string;
  /** When the card is next due for review (ISO string). Defaults to now. */
  dueAt: string;
  /** Interval in days produced by the last review. Defaults to 0. */
  intervalDays: number;
  /** Ease factor multiplier (FSRS-inspired). Defaults to 2.5. */
  easeFactor: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type FlashcardReviewRecord = {
  id: string;
  flashcardId: FlashcardId;
  userId: UserId;
  rating: FlashcardRating;
  reviewedAt: string;
  reactionMs: number | null;
};

export type UserFlashcardScheduleRecord = {
  id: string;
  userId: UserId;
  flashcardId: FlashcardId;
  dueAt: string;
  intervalDays: number;
  easeFactor: number;
  lastReviewedAt: string | null;
  reviewCount: number;
  createdAt: string;
  updatedAt: string;
};

export type QuizRecord = {
  id: QuizId;
  organizationId: OrganizationId;
  courseId: CourseId;
  moduleId?: string | null;
  documentId: DocumentId | null;
  generatedContentId?: GeneratedContentId | null;
  title: string;
  topic?: string | null;
  difficulty?: string | null;
  status: "draft" | "published";
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type QuizQuestionRecord = {
  id: QuizQuestionId;
  quizId: QuizId;
  generatedContentId: GeneratedContentId | null;
  lessonId?: LessonId | null;
  question: string;
  topic?: string | null;
  difficulty?: string | null;
  questionType: string;
  choices: string[] | null;
  correctAnswer: unknown;
  explanation: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  lesson?: QuestionLessonInfo | null;
  chapter?: QuestionChapterInfo | null;
  course?: QuestionCourseInfo | null;
};

// ---------------------------------------------------------------------------
// Scheduling update payload
// ---------------------------------------------------------------------------

/**
 * Fields written back to a flashcard row after a review.
 * Called via FlashcardStore.updateSchedule().
 */
export type FlashcardScheduleUpdate = {
  dueAt: string;
  intervalDays: number;
  easeFactor: number;
  updatedAt: string;
};

// ---------------------------------------------------------------------------
// Store interfaces
// ---------------------------------------------------------------------------

export interface FlashcardStore {
  findById?(id: FlashcardId): Promise<FlashcardRecord | undefined>;

  findByIdForOrganization(
    id: FlashcardId,
    organizationId?: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<FlashcardRecord | undefined>;

  listByCourse(
    courseId: CourseId,
    organizationId?: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<FlashcardRecord[]>;

  listByOrganization(
    organizationId: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<FlashcardRecord[]>;

  findManyByIds?(ids: FlashcardId[]): Promise<FlashcardRecord[]>;

  getCardCountsByCourseLesson?(
    organizationId?: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<Array<{ courseId: string; lessonId: string | null; documentId: string | null; totalCards: number }>>;

  create(record: FlashcardRecord): Promise<FlashcardRecord>;

  createMany(records: FlashcardRecord[]): Promise<FlashcardRecord[]>;

  /**
   * Persist the updated spaced-repetition scheduling state on a flashcard
   * after a review. Updates due_at, interval_days, ease_factor.
   */
  updateSchedule(
    id: FlashcardId,
    schedule: FlashcardScheduleUpdate,
  ): Promise<void>;

  /**
   * Find a flashcard by its source generated content ID.
   * Used for idempotency check during materialization.
   */
  findByGeneratedContent(
    generatedContentId: GeneratedContentId,
  ): Promise<FlashcardRecord | undefined>;

  /**
   * Find a flashcard by ID.
   */
  findById?(id: FlashcardId): Promise<FlashcardRecord | undefined>;

  /**
   * Update flashcard contents.
   */
  update?(record: FlashcardRecord): Promise<FlashcardRecord>;

  /**
   * Soft-delete a flashcard by ID.
   */
  delete?(id: FlashcardId): Promise<void>;

  /**
   * Soft-delete all flashcards for a document.
   */
  deleteByDocument(
    documentId: DocumentId,
    organizationId: OrganizationId,
  ): Promise<void>;
}

export interface FlashcardReviewStore {
  create(record: FlashcardReviewRecord): Promise<FlashcardReviewRecord>;

  listByUserAndFlashcard(
    userId: UserId,
    flashcardId: FlashcardId,
  ): Promise<FlashcardReviewRecord[]>;

  listByUser(userId: UserId): Promise<FlashcardReviewRecord[]>;

  /** Count total review events for a user (for analytics). */
  countByUser(userId: UserId): Promise<number>;
}

export interface UserFlashcardScheduleStore {
  getByUserAndCard(
    userId: UserId,
    flashcardId: FlashcardId,
  ): Promise<UserFlashcardScheduleRecord | undefined>;

  listByUser(userId: UserId): Promise<UserFlashcardScheduleRecord[]>;

  upsertSchedule(
    record: Omit<UserFlashcardScheduleRecord, "id" | "createdAt" | "updatedAt">,
  ): Promise<UserFlashcardScheduleRecord>;

  getByUserAndCardIds?(
    userId: UserId,
    flashcardIds: FlashcardId[],
  ): Promise<UserFlashcardScheduleRecord[]>;

  getDueCardsWithFlashcards?(
    userId: UserId,
    options?: { courseIds?: string[]; documentIds?: string[]; limit?: number },
  ): Promise<Array<{ flashcard: FlashcardRecord; schedule: UserFlashcardScheduleRecord }>>;

  getUserScheduleAggregates?(
    userId: UserId,
  ): Promise<Array<{
    courseId: string;
    lessonId: string | null;
    documentId: string | null;
    dueCards: number;
    overdueCards: number;
    learningCards: number;
    reviewedCards: number;
  }>>;
}

export interface QuizStore {
  findById?(id: QuizId): Promise<QuizRecord | undefined>;

  findByIdForOrganization(
    id: QuizId,
    organizationId?: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<QuizRecord | undefined>;

  listByCourse(
    courseId: CourseId,
    organizationId?: OrganizationId,
  ): Promise<QuizRecord[]>;

  listByCourseWithQuestionCount?(
    courseId: CourseId,
    organizationId?: OrganizationId,
    options?: { limit?: number; offset?: number; status?: string },
  ): Promise<{ items: Array<QuizRecord & { questionCount: number }>; total: number }>;

  listByOrganization(
    organizationId: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<QuizRecord[]>;

  create(record: QuizRecord): Promise<QuizRecord>;

  update?(record: QuizRecord): Promise<QuizRecord>;
  delete?(id: QuizId): Promise<void>;

  /**
   * Find a quiz by its source generated content ID.
   * Used for idempotency check during materialization.
   */
  findByGeneratedContent(
    generatedContentId: GeneratedContentId,
  ): Promise<QuizRecord | undefined>;

  /**
   * Soft-delete all quizzes for a document.
   */
  deleteByDocument(
    documentId: DocumentId,
    organizationId: OrganizationId,
  ): Promise<void>;
}

export interface QuizQuestionStore {
  create?(record: QuizQuestionRecord): Promise<QuizQuestionRecord>;
  update?(record: QuizQuestionRecord): Promise<QuizQuestionRecord>;
  listByQuiz(quizId: QuizId): Promise<QuizQuestionRecord[]>;
  listByIds(ids: QuizQuestionId[]): Promise<QuizQuestionRecord[]>;
  listByFilter(filter: {
    organizationId?: OrganizationId;
    systemOrganizationId?: OrganizationId;
    topics?: string[];
    difficulty?: string;
  }): Promise<QuizQuestionRecord[]>;
  countByTopicAndDifficulty(
    organizationId?: OrganizationId,
  ): Promise<Array<{ topic: string; difficulty: string; questionCount: number }>>;
  countByCourseAndDifficulty?(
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
  }>>;
  createMany(records: QuizQuestionRecord[]): Promise<QuizQuestionRecord[]>;
  delete?(id: QuizQuestionId): Promise<void>;
  deleteByQuiz?(quizId: QuizId): Promise<void>;
  restore?(id: QuizQuestionId): Promise<void>;
}

export interface QuizAttemptSyncMeta {
  id: QuizAttemptId;
  userId: UserId;
  status: string;
  startedAt: string;
  completedAt: string | null;
  answers: Record<string, unknown>;
  metrics: Record<string, unknown> | null;
  questionIds: string[] | null;
}

export interface QuizAttemptHistoryRow {
  id: QuizAttemptId;
  quizId: QuizId | null;
  topic: string | null;
  difficulty: string | null;
  score: number;
  status: string | null;
  metrics: Record<string, unknown> | null;
  startedAt: string;
  completedAt: string | null;
  snapshotLength: number;
  questionIdsLength: number;
  answersCount: number;
}

export interface QuizAttemptStore {
  findById(id: QuizAttemptId): Promise<QuizAttemptRecord | undefined>;
  /**
   * Lightweight projection for answer synchronization.
   * Reads only the minimal columns needed for validation and merging,
   * completely avoiding the heavy questionSnapshot JSONB column.
   */
  findAttemptForAnswerSync?(
    id: QuizAttemptId,
  ): Promise<QuizAttemptSyncMeta | undefined>;
  listByUserAndQuiz(userId: UserId, quizId: QuizId): Promise<QuizAttemptRecord[]>;
  listByUser(userId: UserId): Promise<QuizAttemptRecord[]>;
  /**
   * Lightweight projection for exam history listing.
   * Excludes heavy JSONB payloads (questionSnapshot, questionIds, answers) and
   * filters hiddenFromRecent + applies LIMIT directly in SQL.
   */
  listHistoryByUser?(
    userId: UserId,
    limit: number,
  ): Promise<QuizAttemptHistoryRow[]>;
  /** Count total completed/submitted attempts for a user across all exams/quizzes. */
  countCompletedByUser(userId: UserId): Promise<number>;
  /**
   * List all attempts across all quizzes in a course for a user.
   * Used for analytics aggregation.
   */
  listByUserAndCourse(userId: UserId, courseId: CourseId): Promise<QuizAttemptRecord[]>;
  create(record: QuizAttemptRecord, tx?: DbClient): Promise<QuizAttemptRecord>;
  update(record: QuizAttemptRecord): Promise<QuizAttemptRecord>;
  /**
   * Lightweight update that persists only answers and metrics,
   * avoiding costly JSONB rewrites of questionSnapshot on every sync.
   */
  updateAnswersAndMetrics(
    id: QuizAttemptId,
    answers: Record<string, unknown>,
    metrics: Record<string, unknown>,
  ): Promise<void>;
  /**
   * Atomic row-locked sync update:
   * Acquires a row-level lock (e.g. SELECT ... FOR UPDATE in PostgreSQL) on the quiz_attempt,
   * passes the locked latest snapshot to mutateFn, and commits the updated answers and metrics
   * in the same transaction to guarantee monotonic revision safety under real concurrency.
   */
  saveAttemptAnswersAtomic?(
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
  } | undefined>;
}

export interface StudySessionStore {
  create(
    record: Omit<StudySessionRecord, "createdAt" | "updatedAt">,
  ): Promise<StudySessionRecord>;

  findById(id: string): Promise<StudySessionRecord | undefined>;

  findActiveByUser(userId: UserId): Promise<StudySessionRecord | undefined>;

  update(record: StudySessionRecord): Promise<StudySessionRecord>;

  closeActiveSessionsForUser(
    userId: UserId,
    endedAt: string,
  ): Promise<void>;

  listByUser(userId: UserId): Promise<StudySessionRecord[]>;

  listByUserAndDateRange(
    userId: UserId,
    fromDate: string,
    toDate: string,
  ): Promise<StudySessionRecord[]>;

  /**
   * Find the most recent active or closed study session for a lesson within a specific course.
   */
  findLatestLessonSession?(
    userId: UserId,
    courseId: CourseId,
  ): Promise<StudySessionRecord | undefined>;
}

export interface FlashcardStudySessionStore {
  createSessionWithCards(
    session: Omit<FlashcardStudySessionRecord, "createdAt" | "updatedAt">,
    cards: Array<{ flashcardId: string; sortOrder: number }>,
  ): Promise<FlashcardStudySessionRecord>;

  findById(id: string): Promise<FlashcardStudySessionRecord | undefined>;

  listActiveByUser(
    userId: UserId,
    organizationId?: OrganizationId,
  ): Promise<FlashcardStudySessionRecord[]>;

  listSessionCards(
    sessionId: string,
  ): Promise<FlashcardStudySessionCardRecord[]>;

  updateProgress(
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
  ): Promise<FlashcardStudySessionRecord | undefined>;

  updateStatus(
    sessionId: string,
    status: FlashcardSessionStatus,
    completedAt?: string | null,
    lastActivityAt?: string,
  ): Promise<FlashcardStudySessionRecord | undefined>;
}

export interface DailyStudyPlanStore {
  /** Find a plan for a specific user on a given calendar date (YYYY-MM-DD). */
  findByUserAndDate(
    userId: UserId,
    planDate: string,
  ): Promise<DailyStudyPlan | undefined>;

  /** Find a plan by its unique ID. */
  findById(id: string): Promise<DailyStudyPlan | undefined>;

  /**
   * Atomically creates a daily study plan with its initial study tasks.
   * Handles unique constraint gracefully if concurrent call occurs.
   */
  createPlanWithTasks(
    plan: Omit<DailyStudyPlan, "createdAt" | "updatedAt">,
    tasks: Array<Omit<StudyTask, "createdAt" | "updatedAt">>,
  ): Promise<{ plan: DailyStudyPlan; tasks: StudyTask[] }>;

  /** List all tasks belonging to a specific plan, ordered by priority. */
  listTasksByPlan(planId: string): Promise<StudyTask[]>;

  /** List all tasks for a user on a specific date. */
  listTasksByUserAndDate(userId: UserId, planDate: string): Promise<StudyTask[]>;

  /** Find a specific task by ID. */
  findTaskById(taskId: string): Promise<StudyTask | undefined>;

  /** Update an existing plan header (e.g. status, completedDurationMinutes). */
  updatePlan(plan: DailyStudyPlan): Promise<DailyStudyPlan>;

  /** Update an existing task. */
  updateTask(task: StudyTask): Promise<StudyTask>;

  /** Update task status (e.g. completed, skipped) and completedAt timestamp. */
  updateTaskStatus(
    taskId: string,
    status: StudyTaskStatus,
    completedAt?: string | null,
  ): Promise<StudyTask | undefined>;

  /** Atomically replace pending/unfinished tasks with a fresh task list during plan regeneration. */
  replaceTasksForPlan(
    planId: string,
    tasks: Array<Omit<StudyTask, "createdAt" | "updatedAt">>,
  ): Promise<StudyTask[]>;

  /** Delete a plan (cascades to tasks). */
  deletePlan(id: string): Promise<void>;

  /** Get user's saved daily study time preference (minutes), if any. */
  getUserTargetMinutes?(userId: UserId): Promise<number | undefined>;

  /** Persist user's daily study time preference (minutes). */
  upsertUserTargetMinutes?(userId: UserId, targetMinutes: number): Promise<number>;

  /** List all daily study plans for a user (ordered newest first). */
  listPlansByUser?(userId: UserId): Promise<DailyStudyPlan[]>;

  /** Batch-list all tasks across a set of plan IDs. */
  listTasksByPlanIds?(planIds: string[]): Promise<StudyTask[]>;

  /** Get user's saved study planner preferences (target minutes & rest days). */
  getUserPreferences?(
    userId: UserId,
  ): Promise<{ dailyTargetMinutes: number; restDays: number[] } | undefined>;

  /** Upsert user's saved study planner preferences (target minutes & rest days). */
  upsertUserPreferences?(
    userId: UserId,
    prefs: { dailyTargetMinutes?: number; restDays?: number[] },
  ): Promise<{ dailyTargetMinutes: number; restDays: number[] }>;
}
