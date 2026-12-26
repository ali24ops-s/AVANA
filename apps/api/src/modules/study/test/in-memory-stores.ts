/**
 * In-memory implementations of study stores for testing (PR6-7).
 *
 * Follows the existing in-memory store pattern (learning/test/in-memory-stores).
 * Supports pre-loading seed data for integration tests.
 */

import type { DbClient } from "@avana/database/client";
import type {
  CourseId,
  DocumentId,
  FlashcardId,
  GeneratedContentId,
  OrganizationId,
  QuizAttemptId,
  QuizId,
  QuizQuestionId,
  UserId,
} from "@avana/domain";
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
  StudySessionStore,
  FlashcardStudySessionStore,
} from "../study-store.js";
import type {
  QuizAttemptRecord,
  StudySessionRecord,
  FlashcardStudySessionRecord,
  FlashcardStudySessionCardRecord,
  FlashcardSessionStatus,
  DailyStudyPlan,
  StudyTask,
  StudyTaskStatus,
} from "@avana/domain";
import type { DailyStudyPlanStore } from "../study-store.js";

// ---------------------------------------------------------------------------
// InMemoryFlashcardStore
// ---------------------------------------------------------------------------

export class InMemoryFlashcardStore implements FlashcardStore {
  private flashcards: Map<string, FlashcardRecord> = new Map();

  takeSnapshot(): Map<string, FlashcardRecord> {
    const map = new Map<string, FlashcardRecord>();
    for (const [k, v] of this.flashcards.entries()) {
      map.set(k, { ...v });
    }
    return map;
  }

  restoreSnapshot(snapshot: Map<string, FlashcardRecord>): void {
    this.flashcards = new Map();
    for (const [k, v] of snapshot.entries()) {
      this.flashcards.set(k, { ...v });
    }
  }

  async findById(id: FlashcardId): Promise<FlashcardRecord | undefined> {
    const record = this.flashcards.get(id);
    if (!record || record.deletedAt !== null) {
      return undefined;
    }
    return { ...record };
  }

  async findByIdForOrganization(
    id: FlashcardId,
    organizationId?: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<FlashcardRecord | undefined> {
    const record = this.flashcards.get(id);
    if (!record || record.deletedAt !== null) {
      return undefined;
    }
    if (organizationId) {
      const matchesOrg = record.organizationId === organizationId;
      const matchesSystem = Boolean(systemOrganizationId && record.organizationId === systemOrganizationId);
      if (!matchesOrg && !matchesSystem) {
        return undefined;
      }
    }
    return { ...record };
  }

  async listByCourse(
    courseId: CourseId,
    organizationId?: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<FlashcardRecord[]> {
    return Array.from(this.flashcards.values())
      .filter((f) => {
        if (f.courseId !== courseId || f.deletedAt !== null) return false;
        if (organizationId && systemOrganizationId && organizationId !== systemOrganizationId) {
          return f.organizationId === organizationId || f.organizationId === systemOrganizationId;
        }
        if (organizationId) {
          return f.organizationId === organizationId;
        }
        return true;
      })
      .map((f) => ({ ...f }));
  }

  async listByOrganization(
    organizationId: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<FlashcardRecord[]> {
    return Array.from(this.flashcards.values())
      .filter(
        (f) =>
          (f.organizationId === organizationId ||
            (systemOrganizationId && f.organizationId === systemOrganizationId)) &&
          f.deletedAt === null,
      )
      .map((f) => ({ ...f }));
  }

  async findManyByIds(ids: FlashcardId[]): Promise<FlashcardRecord[]> {
    const idSet = new Set(ids);
    return Array.from(this.flashcards.values())
      .filter((f) => idSet.has(f.id) && f.deletedAt === null)
      .map((f) => ({ ...f }));
  }

  async getCardCountsByCourseLesson(
    organizationId?: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<Array<{ courseId: string; lessonId: string | null; documentId: string | null; totalCards: number }>> {
    const counts = new Map<string, { courseId: string; lessonId: string | null; documentId: string | null; totalCards: number }>();
    for (const f of this.flashcards.values()) {
      if (f.deletedAt !== null) continue;
      if (
        organizationId &&
        f.organizationId !== organizationId &&
        (!systemOrganizationId || f.organizationId !== systemOrganizationId)
      ) {
        continue;
      }
      const key = `${f.courseId}-${f.lessonId ?? ""}-${f.documentId ?? ""}`;
      const existing = counts.get(key);
      if (existing) {
        existing.totalCards += 1;
      } else {
        counts.set(key, {
          courseId: f.courseId,
          lessonId: f.lessonId ?? null,
          documentId: f.documentId ?? null,
          totalCards: 1,
        });
      }
    }
    return Array.from(counts.values());
  }

  async create(record: FlashcardRecord): Promise<FlashcardRecord> {
    this.flashcards.set(record.id, { ...record });
    return { ...record };
  }

  async createMany(records: FlashcardRecord[]): Promise<FlashcardRecord[]> {
    for (const r of records) {
      this.flashcards.set(r.id, { ...r });
    }
    return records.map((r) => ({ ...r }));
  }

  async updateSchedule(
    id: FlashcardId,
    schedule: FlashcardScheduleUpdate,
  ): Promise<void> {
    const existing = this.flashcards.get(id);
    if (existing) {
      this.flashcards.set(id, {
        ...existing,
        dueAt: schedule.dueAt,
        intervalDays: schedule.intervalDays,
        easeFactor: schedule.easeFactor,
        updatedAt: schedule.updatedAt,
      });
    }
  }

  async findByGeneratedContent(
    generatedContentId: GeneratedContentId,
  ): Promise<FlashcardRecord | undefined> {
    for (const f of this.flashcards.values()) {
      if (f.generatedContentId === generatedContentId && f.deletedAt === null) {
        return { ...f };
      }
    }
    return undefined;
  }

  async update(record: FlashcardRecord): Promise<FlashcardRecord> {
    this.flashcards.set(record.id, { ...record });
    return { ...record };
  }

  async delete(id: FlashcardId): Promise<void> {
    const existing = this.flashcards.get(id);
    if (existing) {
      this.flashcards.set(id, {
        ...existing,
        deletedAt: new Date().toISOString(),
      });
    }
  }

  async deleteByDocument(
    documentId: DocumentId,
    organizationId: OrganizationId,
  ): Promise<void> {
    for (const [id, f] of this.flashcards) {
      if (
        f.documentId === documentId &&
        f.organizationId === organizationId &&
        f.deletedAt === null
      ) {
        this.flashcards.set(id, {
          ...f,
          deletedAt: new Date().toISOString(),
        });
      }
    }
  }

  /** Directly insert a record (used for seeding). */
  insert(record: FlashcardRecord): void {
    this.flashcards.set(record.id, { ...record });
  }

  /** Get all stored records (for test assertions). */
  getAll(): FlashcardRecord[] {
    return Array.from(this.flashcards.values()).map((f) => ({ ...f }));
  }

  /** Clear all records (for test isolation). */
  clear(): void {
    this.flashcards.clear();
  }
}

// ---------------------------------------------------------------------------
// In-Memory Flashcard Review Store
// ---------------------------------------------------------------------------

export class InMemoryFlashcardReviewStore implements FlashcardReviewStore {
  private reviews: FlashcardReviewRecord[] = [];

  async create(record: FlashcardReviewRecord): Promise<FlashcardReviewRecord> {
    this.reviews.push({ ...record });
    return { ...record };
  }

  async listByUserAndFlashcard(
    userId: UserId,
    flashcardId: FlashcardId,
  ): Promise<FlashcardReviewRecord[]> {
    return this.reviews
      .filter((r) => r.userId === userId && r.flashcardId === flashcardId)
      .map((r) => ({ ...r }));
  }

  async listByUser(userId: UserId): Promise<FlashcardReviewRecord[]> {
    return this.reviews
      .filter((r) => r.userId === userId)
      .map((r) => ({ ...r }));
  }

  async countByUser(userId: UserId): Promise<number> {
    return this.reviews.filter((r) => r.userId === userId).length;
  }

  /** Directly insert a review (used for seeding). */
  insert(record: FlashcardReviewRecord): void {
    this.reviews.push({ ...record });
  }

  /** Get all stored reviews (for test assertions). */
  getAll(): FlashcardReviewRecord[] {
    return this.reviews.map((r) => ({ ...r }));
  }

  /** Clear all reviews (for test isolation). */
  clear(): void {
    this.reviews = [];
  }
}

// ---------------------------------------------------------------------------
// In-Memory User Flashcard Schedule Store
// ---------------------------------------------------------------------------

export class InMemoryUserFlashcardScheduleStore
  implements UserFlashcardScheduleStore
{
  private schedules: Map<string, UserFlashcardScheduleRecord> = new Map();

  private key(userId: string, flashcardId: string): string {
    return `${userId}:${flashcardId}`;
  }

  async getByUserAndCard(
    userId: UserId,
    flashcardId: FlashcardId,
  ): Promise<UserFlashcardScheduleRecord | undefined> {
    const record = this.schedules.get(this.key(userId, flashcardId));
    return record ? { ...record } : undefined;
  }

  async listByUser(userId: UserId): Promise<UserFlashcardScheduleRecord[]> {
    return Array.from(this.schedules.values())
      .filter((s) => s.userId === userId)
      .map((s) => ({ ...s }));
  }

  async upsertSchedule(
    record: Omit<UserFlashcardScheduleRecord, "id" | "createdAt" | "updatedAt">,
  ): Promise<UserFlashcardScheduleRecord> {
    const k = this.key(record.userId, record.flashcardId);
    const existing = this.schedules.get(k);
    const now = new Date().toISOString();
    const fullRecord: UserFlashcardScheduleRecord = {
      id: existing?.id ?? `sched-${k}`,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      ...record,
      reviewCount: existing ? existing.reviewCount + 1 : (record.reviewCount ?? 1),
    };
    this.schedules.set(k, fullRecord);
    return { ...fullRecord };
  }

  async getByUserAndCardIds(
    userId: UserId,
    flashcardIds: FlashcardId[],
  ): Promise<UserFlashcardScheduleRecord[]> {
    const idSet = new Set(flashcardIds);
    return Array.from(this.schedules.values())
      .filter((s) => s.userId === userId && idSet.has(s.flashcardId))
      .map((s) => ({ ...s }));
  }

  clear(): void {
    this.schedules.clear();
  }
}

// ---------------------------------------------------------------------------
// InMemoryQuizStore
// ---------------------------------------------------------------------------

export class InMemoryQuizStore implements QuizStore {
  private quizzes: Map<string, QuizRecord> = new Map();
  private questionsByQuiz: Map<string, QuizQuestionRecord[]> = new Map();

  takeSnapshot(): { quizzes: Map<string, QuizRecord>; questionsByQuiz: Map<string, QuizQuestionRecord[]> } {
    const qMap = new Map<string, QuizRecord>();
    for (const [k, v] of this.quizzes.entries()) {
      qMap.set(k, { ...v });
    }
    const qbMap = new Map<string, QuizQuestionRecord[]>();
    for (const [k, v] of this.questionsByQuiz.entries()) {
      qbMap.set(k, v.map((item) => ({ ...item })));
    }
    return { quizzes: qMap, questionsByQuiz: qbMap };
  }

  restoreSnapshot(snapshot: { quizzes: Map<string, QuizRecord>; questionsByQuiz: Map<string, QuizQuestionRecord[]> }): void {
    this.quizzes = new Map();
    for (const [k, v] of snapshot.quizzes.entries()) {
      this.quizzes.set(k, { ...v });
    }
    this.questionsByQuiz = new Map();
    for (const [k, v] of snapshot.questionsByQuiz.entries()) {
      this.questionsByQuiz.set(k, v.map((item) => ({ ...item })));
    }
  }

  async findByIdForOrganization(
    id: QuizId,
    organizationId?: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<QuizRecord | undefined> {
    const record = this.quizzes.get(id);
    if (!record || record.deletedAt !== null) {
      return undefined;
    }
    if (organizationId) {
      if (
        record.organizationId !== organizationId &&
        (!systemOrganizationId || record.organizationId !== systemOrganizationId)
      ) {
        return undefined;
      }
    }
    return { ...record };
  }

  async listByCourse(
    courseId: CourseId,
    organizationId?: OrganizationId,
  ): Promise<QuizRecord[]> {
    return Array.from(this.quizzes.values())
      .filter(
        (q) =>
          q.courseId === courseId &&
          (!organizationId || q.organizationId === organizationId) &&
          q.deletedAt === null,
      )
      .map((q) => ({ ...q }));
  }

  private questionStore?: { getRawQuestions: () => QuizQuestionRecord[] };

  setQuestionStore(store: { getRawQuestions: () => QuizQuestionRecord[] }): void {
    this.questionStore = store;
  }

  async listByCourseWithQuestionCount(
    courseId: CourseId,
    organizationId?: OrganizationId,
    options?: { limit?: number; offset?: number; status?: string },
  ): Promise<{ items: Array<QuizRecord & { questionCount: number }>; total: number }> {
    const statusFilter = options?.status ?? "published";
    const all = Array.from(this.quizzes.values())
      .filter(
        (q) =>
          q.courseId === courseId &&
          (organizationId === undefined || q.organizationId === organizationId) &&
          q.status === statusFilter &&
          q.deletedAt === null,
      )
      .map((q) => {
        let questionCount = this.questionsByQuiz.get(q.id)?.filter((qn) => !qn.deletedAt).length ?? 0;
        if (questionCount === 0 && this.questionStore) {
          questionCount = this.questionStore.getRawQuestions().filter((qn) => qn.quizId === q.id && !qn.deletedAt).length;
        }
        return {
          ...q,
          questionCount,
        };
      });

    const total = all.length;
    const limit = options?.limit ?? 15;
    const offset = options?.offset ?? 0;
    const items = all.slice(offset, offset + limit);
    return { items, total };
  }

  async listByOrganization(
    organizationId: OrganizationId,
    systemOrganizationId?: OrganizationId,
  ): Promise<QuizRecord[]> {
    return Array.from(this.quizzes.values())
      .filter(
        (q) =>
          (q.organizationId === organizationId ||
            (systemOrganizationId && q.organizationId === systemOrganizationId)) &&
          q.deletedAt === null,
      )
      .map((q) => ({ ...q }));
  }

  async create(record: QuizRecord): Promise<QuizRecord> {
    this.quizzes.set(record.id, { ...record });
    return { ...record };
  }

  async delete(id: QuizId): Promise<void> {
    const q = this.quizzes.get(id);
    if (q) {
      this.quizzes.set(id, {
        ...q,
        deletedAt: new Date().toISOString(),
      });
    }
  }

  async findByGeneratedContent(
    generatedContentId: GeneratedContentId,
  ): Promise<QuizRecord | undefined> {
    // Look up question by generatedContentId to find the parent quiz
    for (const [quizId, questions] of this.questionsByQuiz.entries()) {
      if (questions.some((q) => q.generatedContentId === generatedContentId && !q.deletedAt)) {
        const quiz = this.quizzes.get(quizId);
        if (quiz && !quiz.deletedAt) {
          return { ...quiz };
        }
      }
    }
    return undefined;
  }

  async deleteByDocument(
    documentId: DocumentId,
    organizationId: OrganizationId,
  ): Promise<void> {
    for (const [id, q] of this.quizzes) {
      if (
        q.documentId === documentId &&
        q.organizationId === organizationId &&
        q.deletedAt === null
      ) {
        this.quizzes.set(id, {
          ...q,
          deletedAt: new Date().toISOString(),
        });
      }
    }
  }

  /** Helper to link questions for findByGeneratedContent */
  setQuestionsForQuiz(quizId: string, questions: QuizQuestionRecord[]): void {
    this.questionsByQuiz.set(quizId, questions);
  }

  /** Directly insert a record (used for seeding). */
  insert(record: QuizRecord): void {
    this.quizzes.set(record.id, { ...record });
  }

  /** Get all stored records (for test assertions). */
  getAll(): QuizRecord[] {
    return Array.from(this.quizzes.values()).map((q) => ({ ...q }));
  }

  /** Clear all records (for test isolation). */
  clear(): void {
    this.quizzes.clear();
    this.questionsByQuiz.clear();
  }
}

// ---------------------------------------------------------------------------
// InMemoryQuizQuestionStore
// ---------------------------------------------------------------------------

export class InMemoryQuizQuestionStore implements QuizQuestionStore {
  private questions: QuizQuestionRecord[] = [];

  constructor(private readonly quizStore?: InMemoryQuizStore) {}

  takeSnapshot(): QuizQuestionRecord[] {
    return this.questions.map((q) => ({ ...q }));
  }

  restoreSnapshot(snapshot: QuizQuestionRecord[]): void {
    this.questions = snapshot.map((q) => ({ ...q }));
  }

  getRawQuestions(): QuizQuestionRecord[] {
    return this.questions;
  }

  async listByQuiz(quizId: QuizId): Promise<QuizQuestionRecord[]> {
    return this.questions
      .filter((q) => q.quizId === quizId)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((q) => ({ ...q }));
  }

  async listByIds(ids: QuizQuestionId[]): Promise<QuizQuestionRecord[]> {
    const idSet = new Set(ids);
    const foundMap = new Map(
      this.questions.filter((q) => idSet.has(q.id)).map((q) => [q.id, q]),
    );
    const ordered: QuizQuestionRecord[] = [];
    for (const id of ids) {
      const q = foundMap.get(id);
      if (q) ordered.push({ ...q });
    }
    return ordered;
  }

  async listByFilter(filter: {
    organizationId?: OrganizationId;
    systemOrganizationId?: OrganizationId;
    topics?: string[];
    difficulty?: string;
  }): Promise<QuizQuestionRecord[]> {
    return this.questions
      .filter((q) => {
        if (filter.organizationId && this.quizStore) {
          const quiz = this.quizStore.getAll().find((qz) => qz.id === q.quizId);
          if (
            quiz &&
            quiz.organizationId !== filter.organizationId &&
            (!filter.systemOrganizationId || quiz.organizationId !== filter.systemOrganizationId)
          ) {
            return false;
          }
        }
        if (filter.difficulty && filter.difficulty !== "all") {
          if ((q.difficulty || "medium") !== filter.difficulty) {
            return false;
          }
        }
        if (filter.topics && filter.topics.length > 0) {
          const matchTopic = filter.topics.some(
            (t) =>
              q.topic === t ||
              q.question.toLowerCase().includes(t.toLowerCase()),
          );
          if (!matchTopic) return false;
        }
        return true;
      })
      .map((q) => ({ ...q }));
  }

  async countByTopicAndDifficulty(
    _organizationId?: OrganizationId,
  ): Promise<Array<{ topic: string; difficulty: string; questionCount: number }>> {
    const map = new Map<string, number>();
    for (const q of this.questions) {
      const topic = q.topic || "عمومی";
      const difficulty = q.difficulty || "medium";
      const key = `${topic}:::${difficulty}`;
      map.set(key, (map.get(key) ?? 0) + 1);
    }

    const result: Array<{ topic: string; difficulty: string; questionCount: number }> = [];
    for (const [key, count] of map.entries()) {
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
    const groups = new Map<string, {
      quizId: string;
      courseId: string;
      documentId: string | null;
      lessonId: string | null;
      topic: string | null;
      difficulty: string | null;
      questionCount: number;
    }>();

    for (const q of this.questions) {
      if (q.deletedAt) continue;
      const quiz = this.quizStore?.getAll().find((qz) => qz.id === q.quizId);
      if (!quiz || quiz.deletedAt) continue;
      if (organizationId) {
        if (quiz.organizationId !== organizationId && (!systemOrganizationId || quiz.organizationId !== systemOrganizationId)) {
          continue;
        }
      }
      const key = `${q.quizId}-${quiz.courseId}-${quiz.documentId ?? ""}-${q.lessonId ?? ""}-${q.topic ?? ""}-${q.difficulty ?? ""}`;
      const existing = groups.get(key);
      if (existing) {
        existing.questionCount += 1;
      } else {
        groups.set(key, {
          quizId: q.quizId,
          courseId: quiz.courseId,
          documentId: quiz.documentId ?? null,
          lessonId: q.lessonId ?? null,
          topic: q.topic ?? null,
          difficulty: q.difficulty ?? "medium",
          questionCount: 1,
        });
      }
    }
    return Array.from(groups.values());
  }

  async createMany(
    records: QuizQuestionRecord[],
  ): Promise<QuizQuestionRecord[]> {
    for (const r of records) {
      this.questions.push({ ...r });
    }
    if (this.quizStore && records.length > 0) {
      const quizId = records[0].quizId;
      const quizQuestions = this.questions.filter((q) => q.quizId === quizId);
      this.quizStore.setQuestionsForQuiz(quizId, quizQuestions);
    }
    return records.map((r) => ({ ...r }));
  }

  async update(record: QuizQuestionRecord): Promise<QuizQuestionRecord> {
    const idx = this.questions.findIndex((q) => q.id === record.id);
    if (idx >= 0) {
      this.questions[idx] = { ...record };
    } else {
      this.questions.push({ ...record });
    }
    if (this.quizStore) {
      const quizQuestions = this.questions.filter((q) => q.quizId === record.quizId);
      this.quizStore.setQuestionsForQuiz(record.quizId, quizQuestions);
    }
    return { ...record };
  }

  async delete(id: QuizQuestionId): Promise<void> {
    const idx = this.questions.findIndex((q) => q.id === id);
    if (idx >= 0) {
      this.questions[idx] = {
        ...this.questions[idx],
        deletedAt: new Date().toISOString(),
      };
      if (this.quizStore) {
        const quizId = this.questions[idx].quizId;
        const quizQuestions = this.questions.filter((q) => q.quizId === quizId);
        this.quizStore.setQuestionsForQuiz(quizId, quizQuestions);
      }
    }
  }

  /** Directly insert questions (used for seeding). */
  insert(record: QuizQuestionRecord): void {
    this.questions.push({ ...record });
  }

  /** Get all stored questions (for test assertions). */
  getAll(): QuizQuestionRecord[] {
    return this.questions.map((q) => ({ ...q }));
  }

  /** Clear all questions (for test isolation). */
  clear(): void {
    this.questions = [];
  }
}

// ---------------------------------------------------------------------------
// InMemoryQuizAttemptStore
// ---------------------------------------------------------------------------

export class InMemoryQuizAttemptStore implements QuizAttemptStore {
  private attempts: Map<string, QuizAttemptRecord> = new Map();
  private quizStore?: InMemoryQuizStore;

  constructor(quizStore?: InMemoryQuizStore) {
    this.quizStore = quizStore;
  }

  setQuizStore(quizStore: InMemoryQuizStore): void {
    this.quizStore = quizStore;
  }

  async findById(id: QuizAttemptId): Promise<QuizAttemptRecord | undefined> {
    const record = this.attempts.get(id);
    return record ? { ...record } : undefined;
  }

  async findAttemptForAnswerSync(
    id: QuizAttemptId,
  ): Promise<QuizAttemptSyncMeta | undefined> {
    const existing = this.attempts.get(id);
    if (!existing) return undefined;
    const questionIds =
      (existing.questionIds as string[] | undefined) ||
      (Array.isArray(existing.questionSnapshot)
        ? (existing.questionSnapshot as Array<{ id: string }>).map((q) => q.id)
        : null);

    return {
      id: existing.id,
      userId: existing.userId,
      status: existing.status ?? "in_progress",
      startedAt: existing.startedAt,
      completedAt: existing.completedAt ?? null,
      answers: (existing.answers ?? {}) as Record<string, unknown>,
      metrics: (existing.metrics ?? {}) as Record<string, unknown>,
      questionIds,
    };
  }

  async listByUserAndQuiz(
    userId: UserId,
    quizId: QuizId,
  ): Promise<QuizAttemptRecord[]> {
    return Array.from(this.attempts.values())
      .filter((a) => a.userId === userId && a.quizId === quizId)
      .map((a) => ({ ...a }));
  }

  async listByUser(userId: UserId): Promise<QuizAttemptRecord[]> {
    return Array.from(this.attempts.values())
      .filter((a) => a.userId === userId)
      .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
      .map((a) => ({ ...a }));
  }

  async countCompletedByUser(userId: UserId): Promise<number> {
    return Array.from(this.attempts.values()).filter(
      (a) => a.userId === userId && (a.status === "completed" || a.completedAt !== null),
    ).length;
  }

  async listByUserAndCourse(
    userId: UserId,
    courseId: CourseId,
  ): Promise<QuizAttemptRecord[]> {
    return Array.from(this.attempts.values())
      .filter((a) => {
        if (a.userId !== userId) return false;
        if (!this.quizStore) return true;
        const allQuizzes = this.quizStore.getAll();
        const quiz = allQuizzes.find((q) => q.id === a.quizId);
        return quiz?.courseId === courseId;
      })
      .map((a) => ({ ...a }));
  }

  async create(
    record: QuizAttemptRecord,
    _tx?: DbClient,
  ): Promise<QuizAttemptRecord> {
    this.attempts.set(record.id, { ...record });
    return { ...record };
  }

  async update(record: QuizAttemptRecord): Promise<QuizAttemptRecord> {
    const existing = this.attempts.get(record.id);
    const updated: QuizAttemptRecord = {
      ...existing,
      ...record,
    };
    this.attempts.set(record.id, updated);
    return { ...updated };
  }

  async updateAnswersAndMetrics(
    id: QuizAttemptId,
    answers: Record<string, unknown>,
    metrics: Record<string, unknown>,
  ): Promise<void> {
    const existing = this.attempts.get(id);
    if (existing) {
      this.attempts.set(id, {
        ...existing,
        answers: { ...answers },
        metrics: { ...metrics },
      });
    }
  }

  private syncLocks: Map<string, Promise<void>> = new Map();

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
    let releaseLock: () => void = () => {};
    const lockPromise = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const prevLock = this.syncLocks.get(id) ?? Promise.resolve();
    this.syncLocks.set(id, prevLock.then(() => lockPromise));

    await prevLock;
    try {
      const syncMeta = await this.findAttemptForAnswerSync(id);
      if (!syncMeta) return undefined;

      const mutation = await mutateFn(syncMeta);

      await this.updateAnswersAndMetrics(id, mutation.answers, mutation.metrics);

      return {
        attemptId: id,
        answers: mutation.answers,
        acknowledged: mutation.acknowledged,
        elapsedSeconds: (mutation.metrics as { elapsedSeconds?: number })?.elapsedSeconds,
      };
    } finally {
      releaseLock();
      if (this.syncLocks.get(id) === lockPromise) {
        this.syncLocks.delete(id);
      }
    }
  }

  /** Directly insert an attempt (used for seeding). */
  insert(record: QuizAttemptRecord): void {
    this.attempts.set(record.id, { ...record });
  }

  /** Get all stored attempts (for test assertions). */
  getAll(): QuizAttemptRecord[] {
    return Array.from(this.attempts.values()).map((a) => ({ ...a }));
  }

  /** Clear all attempts (for test isolation). */
  clear(): void {
    this.attempts.clear();
  }
}

// ---------------------------------------------------------------------------
// InMemoryStudySessionStore
// ---------------------------------------------------------------------------

export class InMemoryStudySessionStore implements StudySessionStore {
  private sessions: Map<string, StudySessionRecord> = new Map();

  async create(
    record: Omit<StudySessionRecord, "createdAt" | "updatedAt">,
  ): Promise<StudySessionRecord> {
    const now = new Date().toISOString();
    const fullRecord: StudySessionRecord = {
      ...record,
      createdAt: now,
      updatedAt: now,
    };
    this.sessions.set(record.id, { ...fullRecord });
    return { ...fullRecord };
  }

  async findById(id: string): Promise<StudySessionRecord | undefined> {
    const s = this.sessions.get(id);
    return s ? { ...s } : undefined;
  }

  async findActiveByUser(userId: UserId): Promise<StudySessionRecord | undefined> {
    const active = Array.from(this.sessions.values())
      .filter((s) => s.userId === userId && (!s.endedAt || s.endedAt === null))
      .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());

    return active[0] ? { ...active[0] } : undefined;
  }

  async update(record: StudySessionRecord): Promise<StudySessionRecord> {
    const existing = this.sessions.get(record.id);
    const updated: StudySessionRecord = {
      ...existing,
      ...record,
      updatedAt: record.updatedAt || new Date().toISOString(),
    };
    this.sessions.set(record.id, { ...updated });
    return { ...updated };
  }

  async closeActiveSessionsForUser(
    userId: UserId,
    endedAt: string,
  ): Promise<void> {
    for (const [id, s] of this.sessions) {
      if (s.userId === userId && (!s.endedAt || s.endedAt === null)) {
        this.sessions.set(id, {
          ...s,
          endedAt,
          updatedAt: endedAt,
        });
      }
    }
  }

  async listByUser(userId: UserId): Promise<StudySessionRecord[]> {
    return Array.from(this.sessions.values())
      .filter((s) => s.userId === userId)
      .sort((a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime())
      .map((s) => ({ ...s }));
  }

  async listByUserAndDateRange(
    userId: UserId,
    fromDate: string,
    toDate: string,
  ): Promise<StudySessionRecord[]> {
    const from = new Date(fromDate).getTime();
    const to = new Date(toDate).getTime();

    return Array.from(this.sessions.values())
      .filter((s) => {
        if (s.userId !== userId) return false;
        const start = new Date(s.startedAt).getTime();
        return start >= from && start <= to;
      })
      .sort((a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime())
      .map((s) => ({ ...s }));
  }

  async findLatestLessonSession(
    userId: UserId,
    courseId: CourseId,
  ): Promise<StudySessionRecord | undefined> {
    const matching = Array.from(this.sessions.values())
      .reverse()
      .filter(
        (s) =>
          s.userId === userId &&
          s.courseId === courseId &&
          s.activityType === "lesson" &&
          Boolean(s.lessonId),
      )
      .sort(
        (a, b) =>
          new Date(b.lastActivityAt || b.startedAt).getTime() -
          new Date(a.lastActivityAt || a.startedAt).getTime(),
      );

    return matching[0] ? { ...matching[0] } : undefined;
  }

  insert(record: StudySessionRecord): void {
    this.sessions.set(record.id, { ...record });
  }

  getAll(): StudySessionRecord[] {
    return Array.from(this.sessions.values()).map((s) => ({ ...s }));
  }

  clear(): void {
    this.sessions.clear();
  }
}

// ---------------------------------------------------------------------------
// In-Memory Flashcard Study Session Store
// ---------------------------------------------------------------------------

export class InMemoryFlashcardStudySessionStore
  implements FlashcardStudySessionStore
{
  private sessions: Map<string, FlashcardStudySessionRecord> = new Map();
  private sessionCards: Map<string, FlashcardStudySessionCardRecord[]> = new Map();

  async createSessionWithCards(
    session: Omit<FlashcardStudySessionRecord, "createdAt" | "updatedAt">,
    cards: Array<{ flashcardId: string; sortOrder: number }>,
  ): Promise<FlashcardStudySessionRecord> {
    const now = new Date().toISOString();
    const fullSession: FlashcardStudySessionRecord = {
      ...session,
      createdAt: now,
      updatedAt: now,
    };
    this.sessions.set(session.id, { ...fullSession });

    const cardRecords: FlashcardStudySessionCardRecord[] = cards.map((c, idx) => ({
      id: `fssc-${session.id}-${idx}`,
      sessionId: session.id,
      flashcardId: c.flashcardId,
      sortOrder: c.sortOrder,
      status: "unseen",
      rating: null,
      reactionMs: null,
      reviewedAt: null,
      createdAt: now,
    }));
    this.sessionCards.set(session.id, cardRecords);

    return { ...fullSession };
  }

  async findById(id: string): Promise<FlashcardStudySessionRecord | undefined> {
    const s = this.sessions.get(id);
    return s ? { ...s } : undefined;
  }

  async listActiveByUser(
    userId: UserId,
    organizationId?: OrganizationId,
  ): Promise<FlashcardStudySessionRecord[]> {
    return Array.from(this.sessions.values())
      .filter((s) => {
        if (s.userId !== userId) return false;
        if (s.status !== "in_progress") return false;
        if (organizationId && s.organizationId !== organizationId) return false;
        return true;
      })
      .sort((a, b) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime())
      .map((s) => ({ ...s }));
  }

  async listSessionCards(
    sessionId: string,
  ): Promise<FlashcardStudySessionCardRecord[]> {
    const cards = this.sessionCards.get(sessionId) || [];
    return [...cards].sort((a, b) => a.sortOrder - b.sortOrder).map((c) => ({ ...c }));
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
    const existing = this.sessions.get(sessionId);
    if (!existing) return undefined;

    if (data.cardUpdate) {
      const cards = this.sessionCards.get(sessionId) || [];
      const card = cards.find((c) => c.flashcardId === data.cardUpdate!.flashcardId);
      if (card) {
        card.status = data.cardUpdate.status;
        card.rating = data.cardUpdate.rating ?? null;
        card.reactionMs = data.cardUpdate.reactionMs ?? null;
        card.reviewedAt = data.cardUpdate.reviewedAt;
      }
    }

    const updated: FlashcardStudySessionRecord = {
      ...existing,
      currentIndex: data.currentIndex,
      completedCards: data.completedCards,
      currentCardId: data.currentCardId ?? null,
      lastActivityAt: data.lastActivityAt,
      updatedAt: data.lastActivityAt,
    };
    this.sessions.set(sessionId, updated);
    return { ...updated };
  }

  async updateStatus(
    sessionId: string,
    status: FlashcardSessionStatus,
    completedAt?: string | null,
    lastActivityAt?: string,
  ): Promise<FlashcardStudySessionRecord | undefined> {
    const existing = this.sessions.get(sessionId);
    if (!existing) return undefined;

    const now = lastActivityAt || new Date().toISOString();
    const updated: FlashcardStudySessionRecord = {
      ...existing,
      status,
      completedAt: completedAt ? completedAt : null,
      lastActivityAt: now,
      updatedAt: now,
    };
    this.sessions.set(sessionId, updated);
    return { ...updated };
  }

  insert(record: FlashcardStudySessionRecord): void {
    this.sessions.set(record.id, { ...record });
  }

  clear(): void {
    this.sessions.clear();
    this.sessionCards.clear();
  }
}

// ---------------------------------------------------------------------------
// In-Memory Daily Study Plan Store
// ---------------------------------------------------------------------------

export class InMemoryDailyStudyPlanStore implements DailyStudyPlanStore {
  public plans = new Map<string, DailyStudyPlan>();
  public tasks = new Map<string, StudyTask>();

  async findByUserAndDate(
    userId: UserId,
    planDate: string,
  ): Promise<DailyStudyPlan | undefined> {
    for (const p of this.plans.values()) {
      if (p.userId === userId && p.planDate === planDate) {
        return { ...p };
      }
    }
    return undefined;
  }

  async findById(id: string): Promise<DailyStudyPlan | undefined> {
    const p = this.plans.get(id);
    return p ? { ...p } : undefined;
  }

  async createPlanWithTasks(
    plan: Omit<DailyStudyPlan, "createdAt" | "updatedAt">,
    tasks: Array<Omit<StudyTask, "createdAt" | "updatedAt">>,
  ): Promise<{ plan: DailyStudyPlan; tasks: StudyTask[] }> {
    const existing = await this.findByUserAndDate(
      plan.userId as UserId,
      plan.planDate,
    );
    if (existing) {
      const existingTasks = await this.listTasksByPlan(existing.id);
      return { plan: existing, tasks: existingTasks };
    }

    const now = new Date().toISOString();
    const createdPlan: DailyStudyPlan = {
      ...plan,
      createdAt: now,
      updatedAt: now,
    };
    this.plans.set(createdPlan.id, createdPlan);

    const createdTasks: StudyTask[] = tasks.map((t) => ({
      ...t,
      createdAt: now,
      updatedAt: now,
    }));

    for (const t of createdTasks) {
      this.tasks.set(t.id, t);
    }

    return {
      plan: { ...createdPlan },
      tasks: createdTasks.map((t) => ({ ...t })),
    };
  }

  async listTasksByPlan(planId: string): Promise<StudyTask[]> {
    const res: StudyTask[] = [];
    for (const t of this.tasks.values()) {
      if (t.planId === planId) {
        res.push({ ...t });
      }
    }
    return res.sort((a, b) => a.priority - b.priority);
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
    const t = this.tasks.get(taskId);
    return t ? { ...t } : undefined;
  }

  async updatePlan(plan: DailyStudyPlan): Promise<DailyStudyPlan> {
    const updated: DailyStudyPlan = {
      ...plan,
      updatedAt: new Date().toISOString(),
    };
    this.plans.set(updated.id, updated);
    return { ...updated };
  }

  async updateTask(task: StudyTask): Promise<StudyTask> {
    const updated: StudyTask = {
      ...task,
      updatedAt: new Date().toISOString(),
    };
    this.tasks.set(updated.id, updated);
    return { ...updated };
  }

  async updateTaskStatus(
    taskId: string,
    status: StudyTaskStatus,
    completedAt?: string | null,
  ): Promise<StudyTask | undefined> {
    const task = this.tasks.get(taskId);
    if (!task) return undefined;

    const updated: StudyTask = {
      ...task,
      status,
      completedAt: completedAt !== undefined ? completedAt : task.completedAt,
      updatedAt: new Date().toISOString(),
    };
    this.tasks.set(taskId, updated);
    return { ...updated };
  }

  async replaceTasksForPlan(
    planId: string,
    newTasks: Array<Omit<StudyTask, "createdAt" | "updatedAt">>,
  ): Promise<StudyTask[]> {
    for (const [id, t] of this.tasks.entries()) {
      if (t.planId === planId && t.status !== "completed" && t.status !== "skipped") {
        this.tasks.delete(id);
      }
    }

    const now = new Date().toISOString();
    const inserted: StudyTask[] = newTasks.map((t) => ({
      ...t,
      createdAt: now,
      updatedAt: now,
    }));

    for (const t of inserted) {
      this.tasks.set(t.id, t);
    }

    return this.listTasksByPlan(planId);
  }

  async deletePlan(id: string): Promise<void> {
    this.plans.delete(id);
    for (const [taskId, t] of this.tasks.entries()) {
      if (t.planId === id) {
        this.tasks.delete(taskId);
      }
    }
  }

  private preferences = new Map<
    string,
    { dailyTargetMinutes: number; restDays: number[] }
  >();

  async getUserTargetMinutes(userId: UserId): Promise<number | undefined> {
    return this.preferences.get(userId)?.dailyTargetMinutes;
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
    const res: DailyStudyPlan[] = [];
    for (const p of this.plans.values()) {
      if (p.userId === userId) {
        res.push({ ...p });
      }
    }
    return res.sort((a, b) => b.planDate.localeCompare(a.planDate));
  }

  async listTasksByPlanIds(planIds: string[]): Promise<StudyTask[]> {
    const set = new Set(planIds);
    const res: StudyTask[] = [];
    for (const t of this.tasks.values()) {
      if (set.has(t.planId)) {
        res.push({ ...t });
      }
    }
    return res.sort((a, b) => a.priority - b.priority);
  }

  async getUserPreferences(
    userId: UserId,
  ): Promise<{ dailyTargetMinutes: number; restDays: number[] } | undefined> {
    const p = this.preferences.get(userId);
    return p ? { dailyTargetMinutes: p.dailyTargetMinutes, restDays: [...p.restDays] } : undefined;
  }

  async upsertUserPreferences(
    userId: UserId,
    prefs: { dailyTargetMinutes?: number; restDays?: number[] },
  ): Promise<{ dailyTargetMinutes: number; restDays: number[] }> {
    const existing = this.preferences.get(userId);
    const next = {
      dailyTargetMinutes: prefs.dailyTargetMinutes ?? existing?.dailyTargetMinutes ?? 75,
      restDays: prefs.restDays ?? existing?.restDays ?? [],
    };
    this.preferences.set(userId, next);
    return { dailyTargetMinutes: next.dailyTargetMinutes, restDays: [...next.restDays] };
  }

  clear(): void {
    this.plans.clear();
    this.tasks.clear();
    this.preferences.clear();
  }
}


