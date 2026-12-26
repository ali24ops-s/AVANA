/**
 * StudyService (PR6-7) — Student-facing study consumption.
 *
 * Implements the student-facing study module:
 *  - Flashcard reviews (spaced-repetition scheduling via FSRS-inspired algorithm).
 *  - Quiz attempts and scoring.
 *  - Study analytics and recommendations.
 */

import { randomUUID } from "node:crypto";
import type { DbClient } from "@avana/database/client";
import {
  type Actor,
  type AuthorizationPolicy,
  type CourseId,
  type FlashcardId,
  type LessonId,
  type ModuleId,
  type OrganizationId,
  type QuizAttemptId,
  type QuizId,
  type QuizQuestionId,
  type StudySessionRecord,
  type StartStudySessionInput,
  type WeeklyStudyTimeSummary,
  type DashboardStatsSummary,
  type ResourceContext,
  buildActor,
  DomainError,
  DEFAULT_FLASHCARD_SCHEDULE,
  nextReviewInterval,
  nextDueAt,
  auditFlashcardReviewed,
  auditQuizAttempted,
  isStudyActivityType,
  STUDY_SESSION_CONFIG,
  validateTimezone,
  getPersianWeekDates,
  calculateWeeklyStudyTimeSummary,
  calculateStreakSummary,
  calculateActivityHeatmap,
  type ActivityHeatmapSummary,
  evaluateQuestionAnswer,
  type QuestionEvaluationResult,
  seededRandomShuffle,
  FLASHCARD_MASTERY_INTERVAL_DAYS,
  FLASHCARD_DEFAULT_DAILY_REVIEW_LIMIT,
  FLASHCARD_DEFAULT_DAILY_NEW_LIMIT,
  QUIZ_WEAKNESS_THRESHOLD_PERCENT,
  QUIZ_STRENGTH_THRESHOLD_PERCENT,
  MAX_RECOMMENDATIONS_COUNT,
  toPersianDigits,
  detectActiveLearningStreams,
  filterAndDistributeQuestions,
  isUUID,
} from "@avana/domain";
import type {
  FlashcardRating,
  QuizAttemptInput,
  QuizAttemptResult,
  QuizAttemptRecord,
  ExamHistoryItem,
  StudyAnalytics,
  StudyRecommendation,
  FlashcardStudySessionRecord,
  FlashcardStudySessionCardRecord,
  ExamCoverageCourse,
  ProductRecord,
  SpecialExamMetadata,
  SpecialExamScope,
  ExamBlueprintItem,
  QuestionLessonInfo,
  QuestionChapterInfo,
  QuestionCourseInfo,
} from "@avana/domain";
import type {
  FlashcardStore,
  FlashcardReviewStore,
  UserFlashcardScheduleStore,
  QuizStore,
  QuizQuestionStore,
  QuizAttemptStore,
  QuizAttemptSyncMeta,
  StudySessionStore,
  FlashcardStudySessionStore,
  FlashcardRecord,
  QuizRecord,
  QuizQuestionRecord,
} from "./study-store.js";
import type { CourseStore, CourseRecord, CoursePublicationStore } from "../courses/course-store.js";
import type { ModuleStore, LessonStore, ProgressStore, SubCourseGroupStore, LessonRecord, ModuleRecord, LessonProgressRecord } from "../learning/learning-store.js";
import type { OrganizationStore } from "../organizations/organization-store.js";
import type { AuditService } from "../../observability/audit-service.js";
import type { EntitlementService } from "../commerce/entitlement-service.js";
import { orderModulesByCurriculum } from "../learning/curriculum-ordering.js";
import { CANONICAL_COURSES } from "../courses/course-service.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const EXAM_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXAM_INTERNAL_ID_REGEX = /^(course|mod|les|quiz|q|doc|chk|user|org|att|attempt)-[0-9a-z_-]+$/i;

function isInternalIdentifier(val: unknown): boolean {
  if (typeof val !== "string") return false;
  const s = val.trim();
  if (s.length === 0) return false;
  if (EXAM_UUID_REGEX.test(s)) return true;
  if (EXAM_INTERNAL_ID_REGEX.test(s)) return true;
  if (s === "course-unassigned" || s === "mod-unassigned") return true;
  return false;
}

/**
 * Truncate/compose attempt topic string so it fits safely within database column limits (max 250 chars)
 * without cutting words abruptly or overflowing PostgreSQL varchar limits.
 */
function buildSafeAttemptTopic(titles: string[], maxLength: number = 250): string {
  if (titles.length === 0) return "آزمون جامع";

  const fittingTitles: string[] = [];
  let currentLen = 0;

  for (const title of titles) {
    const clean = title.trim();
    if (!clean) continue;

    const additionalLen = (fittingTitles.length > 0 ? 2 : 0) + clean.length;
    if (currentLen + additionalLen <= maxLength) {
      fittingTitles.push(clean);
      currentLen += additionalLen;
    } else {
      break;
    }
  }

  if (fittingTitles.length === 0) {
    return titles[0].slice(0, maxLength).trim();
  }

  const remaining = titles.length - fittingTitles.length;
  if (remaining > 0) {
    const suffix = ` (و ${remaining} مبحث دیگر)`;
    if (fittingTitles.join("، ").length + suffix.length <= maxLength) {
      return fittingTitles.join("، ") + suffix;
    }
  }

  return fittingTitles.join("، ");
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export class StudyService {
  constructor(
    private readonly flashcardStore: FlashcardStore,
    private readonly flashcardReviewStore: FlashcardReviewStore,
    private readonly quizStore: QuizStore,
    private readonly quizQuestionStore: QuizQuestionStore,
    private readonly quizAttemptStore: QuizAttemptStore,
    private readonly moduleStore: ModuleStore,
    private readonly lessonStore: LessonStore,
    private readonly progressStore: ProgressStore,
    private readonly policy: AuthorizationPolicy,
    private readonly auditService?: AuditService,
    private readonly organizationStore?: OrganizationStore,
    private readonly userFlashcardScheduleStore?: UserFlashcardScheduleStore,
    private readonly courseStore?: CourseStore,
    private readonly systemOrganizationId?: OrganizationId,
    private readonly studySessionStore?: StudySessionStore,
    private readonly flashcardStudySessionStore?: FlashcardStudySessionStore,
    private entitlementService?: EntitlementService,
    private readonly subCourseGroupStore?: SubCourseGroupStore,
    private readonly coursePublicationStore?: CoursePublicationStore,
  ) {}

  private getTopicSummaryCacheKey(organizationId: OrganizationId): string {
    return `${organizationId}:${this.systemOrganizationId ?? ""}`;
  }

  private topicSummaryCache = new Map<
    string,
    {
      timestamp: number;
      data: {
        catalogCourses: Array<{
          courseId: string;
          courseTitle: string;
          questionCount: number;
          easyCount: number;
          mediumCount: number;
          hardCount: number;
          modules: Array<{
            moduleId: string;
            moduleTitle: string;
            sortOrder?: number;
            questionCount: number;
            easyCount: number;
            mediumCount: number;
            hardCount: number;
            lessons: Array<{
              lessonId: string;
              lessonTitle: string;
              questionCount: number;
              easyCount: number;
              mediumCount: number;
              hardCount: number;
            }>;
          }>;
        }>;
        legacySections: Array<{
          id: string;
          title: string;
          topic: string;
          questionCount: number;
          easyCount: number;
          mediumCount: number;
          hardCount: number;
          chapters: Array<{
            id: string;
            title: string;
            topic: string;
            questionCount: number;
            easyCount: number;
            mediumCount: number;
            hardCount: number;
          }>;
        }>;
        topicsFlatList: Array<{
          topic: string;
          title: string;
          questionCount: number;
          easyCount: number;
          mediumCount: number;
          hardCount: number;
        }>;
      };
    }
  >();
  private flashcardCourseTotalsCache = new Map<
    string,
    {
      timestamp: number;
      data: {
        cardCounts: Array<{
          courseId: string;
          lessonId: string | null;
          documentId: string | null;
          totalCards: number;
        }>;
      };
    }
  >();
  private flashcardCatalogCache = new Map<
    string,
    {
      timestamp: number;
      data: {
        cardCounts: Array<{
          courseId: string;
          lessonId: string | null;
          documentId: string | null;
          totalCards: number;
        }>;
        courses: CourseRecord[];
        modulesByCourse: Map<string, ModuleRecord[]>;
        lessons: LessonRecord[] | null;
      };
    }
  >();

  invalidateTopicSummaryCache(organizationId?: OrganizationId): void {
    if (organizationId) {
      for (const key of this.topicSummaryCache.keys()) {
        if (
          key === organizationId ||
          key.startsWith(`${organizationId}:`) ||
          key.endsWith(`:${organizationId}`)
        ) {
          this.topicSummaryCache.delete(key);
        }
      }
    } else {
      this.topicSummaryCache.clear();
    }
  }

  invalidateFlashcardSummaryCache(organizationId?: OrganizationId): void {
    if (organizationId) {
      for (const key of this.flashcardCourseTotalsCache.keys()) {
        if (
          key === organizationId ||
          key.startsWith(`${organizationId}:`) ||
          key.endsWith(`:${organizationId}`)
        ) {
          this.flashcardCourseTotalsCache.delete(key);
        }
      }
      for (const key of this.flashcardCatalogCache.keys()) {
        if (
          key === organizationId ||
          key.startsWith(`${organizationId}:`) ||
          key.endsWith(`:${organizationId}`)
        ) {
          this.flashcardCatalogCache.delete(key);
        }
      }
    } else {
      this.flashcardCourseTotalsCache.clear();
      this.flashcardCatalogCache.clear();
    }
  }

  /**
   * Returns cached org-level flashcard catalog data (card counts, courses with cards,
   * modules, and optionally lessons). Never caches user-specific study schedules.
   */
  async getFlashcardCatalogData(
    actor: Actor,
    organizationId: OrganizationId,
    options?: { includeLessons?: boolean },
  ): Promise<{
    cardCounts: Array<{
      courseId: string;
      lessonId: string | null;
      documentId: string | null;
      totalCards: number;
    }>;
    courses: CourseRecord[];
    modulesByCourse: Map<string, ModuleRecord[]>;
    lessons: LessonRecord[];
  } | null> {
    if (!this.flashcardStore.getCardCountsByCourseLesson) {
      return null;
    }

    const includeLessons = options?.includeLessons !== false;
    const cacheKey = this.getTopicSummaryCacheKey(organizationId);
    const cached = this.flashcardCatalogCache.get(cacheKey);
    const now = Date.now();

    if (cached && now - cached.timestamp < 5 * 60 * 1000) {
      if (includeLessons && cached.data.lessons === null) {
        const allModuleIds = Array.from(cached.data.modulesByCourse.values())
          .flat()
          .map((m) => m.id);
        cached.data.lessons =
          allModuleIds.length > 0 && this.lessonStore
            ? await this.lessonStore.listByModules(allModuleIds)
            : [];
      }
      return {
        cardCounts: cached.data.cardCounts,
        courses: cached.data.courses,
        modulesByCourse: cached.data.modulesByCourse,
        lessons: includeLessons ? (cached.data.lessons ?? []) : [],
      };
    }

    const [cardCounts, allCourses] = await Promise.all([
      this.flashcardStore.getCardCountsByCourseLesson(
        organizationId,
        this.systemOrganizationId,
      ),
      this.courseStore?.listByOrganization(
        organizationId,
        actor.userId,
        this.systemOrganizationId,
      ) || Promise.resolve([]),
    ]);

    const courseIdsWithCards = new Set(
      cardCounts.filter((c) => c.totalCards > 0).map((c) => c.courseId),
    );
    const courses = allCourses.filter((c) => courseIdsWithCards.has(c.id));

    const modulesByCourse = new Map<string, ModuleRecord[]>();
    if (courses.length > 0 && this.moduleStore) {
      const courseIds = courses.map((c) => c.id as CourseId);
      const allModules = this.moduleStore.listByCourses
        ? await this.moduleStore.listByCourses(courseIds)
        : (
            await Promise.all(
              courseIds.map((cId) => this.moduleStore.listByCourse(cId)),
            )
          ).flat();

      for (const mod of allModules) {
        const list = modulesByCourse.get(mod.courseId) ?? [];
        list.push(mod);
        modulesByCourse.set(mod.courseId, list);
      }
    }

    const allModuleIds = Array.from(modulesByCourse.values())
      .flat()
      .map((m) => m.id);
    const lessons =
      includeLessons && allModuleIds.length > 0 && this.lessonStore
        ? await this.lessonStore.listByModules(allModuleIds)
        : null;

    this.flashcardCatalogCache.set(cacheKey, {
      timestamp: now,
      data: {
        cardCounts,
        courses,
        modulesByCourse,
        lessons,
      },
    });

    return {
      cardCounts,
      courses,
      modulesByCourse,
      lessons: includeLessons ? (lessons ?? []) : [],
    };
  }

  // -------------------------------------------------------------------------
  // Authorization helpers
  // -------------------------------------------------------------------------

  /** Authorize a study consumption action with tenant isolation (non-disclosing 404). */
  async authorize(
    actor: Actor,
    organizationId: OrganizationId,
    action: "study:read" | "flashcard:review" | "quiz:attempt",
    courseId?: CourseId,
  ): Promise<Actor> {
    const isSystemOrg =
      !!this.systemOrganizationId &&
      organizationId === this.systemOrganizationId;

    let memberships = actor.memberships;
    if (
      !memberships &&
      this.organizationStore &&
      typeof this.organizationStore.listMembershipsByUserId === "function"
    ) {
      memberships = await this.organizationStore.listMembershipsByUserId(
        actor.userId,
      );
    } else if (
      !memberships &&
      this.organizationStore &&
      typeof this.organizationStore.findMembership === "function"
    ) {
      const m = await this.organizationStore.findMembership(
        organizationId,
        actor.userId,
      );
      if (m) {
        memberships = [
          {
            organizationId,
            role: m.role as import("@avana/domain").Role,
          },
        ];
      }
    }

    const fullActor = buildActor({
      userId: actor.userId,
      globalRole:
        actor.globalRole ??
        (actor.role === "platform_admin" ? "platform_admin" : undefined),
      role: actor.role,
      memberships,
    });

    let isPublicPublication = false;
    let isPublicResource = false;
    let isEnrolledMember = false;

    if (courseId && this.courseStore) {
      const course = await this.courseStore.findByIdForUser(
        courseId,
        actor.userId,
        this.systemOrganizationId,
      );
      if (course) {
        const isOfficial =
          course.isOfficial === true ||
          (!!this.systemOrganizationId &&
            course.organizationId === this.systemOrganizationId);

        if (
          this.courseStore.isUserEnrolled &&
          (course.status === "published" || course.status === "unpublished")
        ) {
          isEnrolledMember = await this.courseStore.isUserEnrolled(actor.userId, courseId);
        }

        if (isOfficial && course.status === "published") {
          isPublicPublication = true;
          isPublicResource = true;
        } else if (this.coursePublicationStore) {
          const pub = await this.coursePublicationStore.findPublishedByCourse(courseId);
          if (pub && pub.status === "published" && pub.deletedAt === null) {
            isPublicPublication = true;
            isPublicResource = true;
          }
        } else if (course.status === "published") {
          isPublicPublication = true;
          isPublicResource = true;
        }
      }
    }

    const resourceContext: ResourceContext = {
      organizationId,
      resourceType: "course",
      courseId,
      isSystemResource: isSystemOrg,
      isPublicPublication,
      isEnrolledMember,
      isPublicResource: isPublicResource || isEnrolledMember,
    };

    if (!this.policy.can(fullActor, action, resourceContext)) {
      throw new DomainError("not_found", "Organization not found");
    }

    return fullActor;
  }

  private async authorizeRead(actor: Actor, organizationId: OrganizationId, courseId?: CourseId): Promise<void> {
    await this.authorize(actor, organizationId, "study:read", courseId);
  }

  private async authorizeFlashcardReview(actor: Actor, organizationId: OrganizationId, courseId?: CourseId): Promise<void> {
    await this.authorize(actor, organizationId, "flashcard:review", courseId);
  }

  private async authorizeQuizAttempt(actor: Actor, organizationId: OrganizationId, courseId?: CourseId): Promise<void> {
    await this.authorize(actor, organizationId, "quiz:attempt", courseId);
  }

  public getEntitlementService(): EntitlementService | undefined {
    return this.entitlementService;
  }

  public setEntitlementService(service: EntitlementService): void {
    this.entitlementService = service;
  }

  /**
   * Get preview flashcards for a course.
   * Prioritizes flashcards from the resolved preview lesson / first module,
   * returning up to limit (default 5) real flashcards without leaking the full deck.
   */
  async getPreviewFlashcards(
    actor: Actor,
    organizationId: OrganizationId,
    courseId: CourseId,
    options?: { moduleId?: string; previewLessonId?: string; previewSessionId?: string; limit?: number },
  ): Promise<{
    flashcards: FlashcardRecord[];
    total_count: number;
    is_preview: true;
    preview_lesson_id?: string;
  }> {
    let targetOrgId = organizationId;
    if (this.courseStore) {
      const course = await this.courseStore.findByIdForUser(
        courseId,
        actor.userId,
        this.systemOrganizationId,
      );
      if (!course) {
        throw new DomainError("not_found", "Course not found");
      }
      targetOrgId = (course.organizationId || (course as { organization_id?: OrganizationId }).organization_id) as OrganizationId;
    }

    await this.authorizeRead(actor, targetOrgId, courseId);
    const limit = options?.limit ?? (options?.moduleId ? 15 : 5);

    let selectedCards: FlashcardRecord[] = [];
    if (this.entitlementService) {
      selectedCards = await this.entitlementService
        .getPreviewResolver()
        .resolvePreviewFlashcards(courseId, targetOrgId, limit, {
          moduleId: options?.moduleId,
          previewLessonId: options?.previewLessonId,
          previewSessionId: options?.previewSessionId,
        });
    } else {
      const allCards = await this.flashcardStore.listByCourse(courseId, targetOrgId);
      selectedCards = allCards.filter((c) => c.deletedAt === null).slice(0, limit);
    }

    let resolvedPreviewLessonId = options?.previewLessonId;
    if (this.entitlementService && options?.moduleId && !resolvedPreviewLessonId) {
      const canonicalLesson = await this.entitlementService.getPreviewResolver().resolvePreviewLesson(options.moduleId);
      resolvedPreviewLessonId = canonicalLesson?.id;
    } else if (!resolvedPreviewLessonId && selectedCards.length > 0 && selectedCards[0].lessonId) {
      resolvedPreviewLessonId = selectedCards[0].lessonId;
    }

    return {
      flashcards: selectedCards,
      total_count: selectedCards.length,
      is_preview: true,
      preview_lesson_id: resolvedPreviewLessonId,
    };
  }

  // -------------------------------------------------------------------------
  // Flashcards
  // -------------------------------------------------------------------------

  /**
   * List flashcards that are due for review for the current student in a course.
   * Filters by user per-user schedule AND due_at column: only cards reviewed at least once
   * by the user where due_at <= now are returned. Unread cards are never returned.
   * For unentitled users, seamlessly returns the preview flashcards.
   */
  async listFlashcardsForReview(
    actor: Actor,
    organizationId: OrganizationId,
    courseId: CourseId,
  ): Promise<FlashcardRecord[]> {
    let targetOrgId = organizationId;
    if (this.courseStore) {
      const course = await this.courseStore.findByIdForUser(
        courseId,
        actor.userId,
        this.systemOrganizationId,
      );
      if (!course) {
        throw new DomainError("not_found", "Course not found");
      }
      targetOrgId = (course.organizationId || (course as { organization_id?: OrganizationId }).organization_id) as OrganizationId;
    }

    await this.authorizeRead(actor, targetOrgId, courseId);

    if (this.entitlementService) {
      const access = await this.entitlementService.checkAccess(actor, {
        userId: actor.userId,
        resourceType: "course",
        resourceId: courseId,
      });
      if (!access.granted) {
        const preview = await this.getPreviewFlashcards(actor, targetOrgId, courseId);
        return preview.flashcards;
      }
    }

    const course = this.courseStore
      ? await this.courseStore.findById(courseId).catch(() => undefined)
      : undefined;
    const courseOrgId = (course?.organizationId || (course as { organization_id?: OrganizationId } | undefined)?.organization_id) as OrganizationId | undefined;
    const systemOrgId = this.systemOrganizationId ?? courseOrgId;

    const [allFlashcards, userSchedules] = await Promise.all([
      this.flashcardStore.listByCourse(courseId, organizationId, systemOrgId),
      this.userFlashcardScheduleStore
        ? this.userFlashcardScheduleStore.listByUser(actor.userId)
        : Promise.resolve([]),
    ]);

    const scheduleMap = new Map(userSchedules.map((s) => [s.flashcardId, s]));
    const now = new Date();

    return allFlashcards
      .filter((f) => {
        const schedule = scheduleMap.get(f.id);
        if (!schedule || schedule.reviewCount < 1) return false;
        const rawDueAt = schedule.dueAt;
        if (!rawDueAt) return false;
        const dueAt = new Date(rawDueAt);
        return !isNaN(dueAt.getTime()) && dueAt <= now;
      })
      .map((f) => {
        const schedule = scheduleMap.get(f.id)!;
        return {
          ...f,
          dueAt: schedule.dueAt,
          intervalDays: schedule.intervalDays,
          easeFactor: schedule.easeFactor,
        };
      });
  }

  /**
   * Submit a flashcard review.
   * Persists the review record and advances the per-user scheduling state (due_at, interval_days, ease_factor).
   */
  async submitFlashcardReview(
    actor: Actor,
    organizationId: OrganizationId,
    input: {
      flashcardId: FlashcardId;
      rating: FlashcardRating;
      reactionMs?: number;
      isExamMode?: boolean;
      courseId?: CourseId;
    },
  ): Promise<void> {
    const flashcard = await this.flashcardStore.findByIdForOrganization(
      input.flashcardId,
      organizationId,
      this.systemOrganizationId,
    );
    if (!flashcard) {
      throw new DomainError("not_found", "Flashcard not found");
    }

    const effectiveCourseId = (input.courseId ?? flashcard.courseId ?? undefined) as CourseId | undefined;
    await this.authorizeFlashcardReview(actor, organizationId, effectiveCourseId);

    if (this.entitlementService) {
      const access = await this.entitlementService.checkAccess(actor, {
        userId: actor.userId,
        resourceType: "flashcard",
        resourceId: input.flashcardId,
        courseId: effectiveCourseId,
      });
      if (!access.granted) {
        throw new DomainError(
          "forbidden",
          "برای ثبت مرور فلش‌کارت، فعال‌سازی اشتراک یا خرید دوره الزامی است.",
        );
      }
    }

    const existingSchedule = this.userFlashcardScheduleStore
      ? await this.userFlashcardScheduleStore.getByUserAndCard(actor.userId, input.flashcardId)
      : undefined;

    const previousState = existingSchedule
      ? { intervalDays: existingSchedule.intervalDays, easeFactor: existingSchedule.easeFactor }
      : DEFAULT_FLASHCARD_SCHEDULE;

    const isNewCard = previousState.intervalDays === 0;
    const now = new Date().toISOString();

    let nextIntervalDays: number;
    let nextEaseFactor: number;
    let newDueAt: string;

    if (isNewCard) {
      if (input.rating === "easy") {
        nextIntervalDays = 2;
        nextEaseFactor = Math.min(3.0, previousState.easeFactor + 0.15);
        newDueAt = nextDueAt("easy", previousState, new Date(now));
      } else if (input.rating === "good") {
        const userReviews = await this.flashcardReviewStore.listByUserAndFlashcard(actor.userId, input.flashcardId);
        // Find last 'again' review timestamp if any
        let lastAgainTime = 0;
        for (const r of userReviews) {
          if (r.rating === "again") {
            const t = new Date(r.reviewedAt).getTime();
            if (t > lastAgainTime) lastAgainTime = t;
          }
        }
        const goodsSinceAgain = userReviews.filter((r) => {
          if (r.rating !== "good") return false;
          return lastAgainTime === 0 || new Date(r.reviewedAt).getTime() > lastAgainTime;
        }).length;

        if (goodsSinceAgain >= 1) {
          // This is the 2nd Good -> graduates to 1 day!
          nextIntervalDays = 1;
          nextEaseFactor = previousState.easeFactor;
          newDueAt = nextDueAt("good", previousState, new Date(now));
        } else {
          // 1st Good -> remains in learning step for today's second review
          nextIntervalDays = 0;
          nextEaseFactor = previousState.easeFactor;
          newDueAt = now;
        }
      } else if (input.rating === "hard") {
        nextIntervalDays = 0;
        nextEaseFactor = Math.max(1.3, previousState.easeFactor - 0.15);
        newDueAt = nextDueAt("hard", previousState, new Date(now));
      } else {
        // again
        nextIntervalDays = 0;
        nextEaseFactor = Math.max(1.3, previousState.easeFactor - 0.2);
        newDueAt = nextDueAt("again", previousState, new Date(now));
      }
    } else {
      // Review card (intervalDays >= 1)
      const next = nextReviewInterval(input.rating, previousState);
      nextIntervalDays = next.intervalDays;
      nextEaseFactor = next.easeFactor;
      newDueAt = nextDueAt(input.rating, previousState, new Date(now));
    }

    // Persist review event.
    await this.flashcardReviewStore.create({
      id: randomUUID(),
      flashcardId: input.flashcardId,
      userId: actor.userId,
      rating: input.rating,
      reviewedAt: now,
      reactionMs: input.reactionMs ?? null,
    });

    // Persist updated scheduling state on per-user schedule table (if not in Exam Mode).
    if (!input.isExamMode && this.userFlashcardScheduleStore) {
      await this.userFlashcardScheduleStore.upsertSchedule({
        userId: actor.userId,
        flashcardId: input.flashcardId,
        dueAt: newDueAt,
        intervalDays: nextIntervalDays,
        easeFactor: nextEaseFactor,
        lastReviewedAt: now,
        reviewCount: (existingSchedule?.reviewCount ?? 0) + 1,
      });
    }

    if (this.auditService) {
      await this.auditService.emit([
        auditFlashcardReviewed(actor.userId, organizationId, input.flashcardId, {
          courseId: flashcard.courseId,
          rating: input.rating,
          reactionMs: input.reactionMs ?? null,
        }),
      ]);
    }
  }

  /**
   * Get an organization-wide summary of flashcard queues, grouped by course.
   */
  async getFlashcardSummary(actor: Actor, organizationId: OrganizationId) {
    await this.authorizeRead(actor, organizationId);

    const [allFlashcards, userSchedules, userReviews] = await Promise.all([
      this.flashcardStore.listByOrganization(organizationId, this.systemOrganizationId),
      this.userFlashcardScheduleStore
        ? this.userFlashcardScheduleStore.listByUser(actor.userId)
        : Promise.resolve([]),
      this.flashcardReviewStore.listByUser(actor.userId),
    ]);

    const scheduleMap = new Map(userSchedules.map((s) => [s.flashcardId, s]));
    const reviewedCardIds = new Set(userReviews.map((r) => r.flashcardId));
    const now = new Date();

    const courseMap = new Map<
      string,
      {
        total: number;
        due: number;
        overdue: number;
        newCards: number;
        learningCards: number;
        topics: Map<
          string,
          { total: number; due: number; overdue: number; newCards: number; learningCards: number }
        >;
      }
    >();

    for (const f of allFlashcards) {
      const courseId = f.courseId;
      // Effective topic key: use documentId if valid, otherwise fallback to cardType or default topic key
      const docId = f.documentId && f.documentId !== "00000000-0000-0000-0000-000000000000"
        ? f.documentId
        : `topic-${f.cardType || "general"}`;

      if (!courseMap.has(courseId)) {
        courseMap.set(courseId, {
          total: 0,
          due: 0,
          overdue: 0,
          newCards: 0,
          learningCards: 0,
          topics: new Map(),
        });
      }
      const courseStats = courseMap.get(courseId)!;
      courseStats.total += 1;

      if (!courseStats.topics.has(docId)) {
        courseStats.topics.set(docId, {
          total: 0,
          due: 0,
          overdue: 0,
          newCards: 0,
          learningCards: 0,
        });
      }

      const topicStats = courseStats.topics.get(docId)!;

      const schedule = scheduleMap.get(f.id);
      const isReviewed = schedule ? schedule.reviewCount > 0 : reviewedCardIds.has(f.id);
      const rawDueAt = schedule ? schedule.dueAt : null;
      const intervalDays = schedule ? schedule.intervalDays : 0;

      const hasDueAt = rawDueAt != null && !isNaN(new Date(rawDueAt).getTime());
      const dueAt = hasDueAt ? new Date(rawDueAt) : null;
      const isDue = isReviewed && dueAt !== null && dueAt <= now;

      if (!isReviewed) {
        // Unread card: strictly count as newCard, never as due or overdue
        courseStats.newCards += 1;
        if (topicStats) topicStats.newCards += 1;
      } else {
        // Reviewed card
        if (isDue) {
          courseStats.due += 1;
          if (topicStats) topicStats.due += 1;

          // Overdue: due >= 24 hours ago with interval >= 1
          if (intervalDays >= 1 && dueAt !== null && now.getTime() - dueAt.getTime() > 24 * 60 * 60 * 1000) {
            courseStats.overdue += 1;
            if (topicStats) topicStats.overdue += 1;
          }
        } else if (intervalDays === 0) {
          // Learning: reviewed card with interval 0 (e.g. rated 'again')
          courseStats.learningCards += 1;
          if (topicStats) topicStats.learningCards += 1;
        }
      }

      if (topicStats) {
        topicStats.total += 1;
      }
    }

    return { courseMap };
  }

  /**
   * Restrict candidate flashcards across courses to respect entitlements.
   * If a user is not entitled to a course, only the deterministic preview subset (max 5 cards)
   * is allowed for that course.
   */
  private async filterFlashcardsByEntitlement(
    actor: Actor,
    organizationId: OrganizationId,
    flashcards: FlashcardRecord[],
  ): Promise<{
    allowedCards: FlashcardRecord[];
    unentitledCourseIds: Set<CourseId>;
    previewCardIds: Set<string>;
  }> {
    if (!this.entitlementService) {
      return {
        allowedCards: flashcards,
        unentitledCourseIds: new Set(),
        previewCardIds: new Set(),
      };
    }

    const uniqueCourseIds = Array.from(new Set(flashcards.map((f) => f.courseId)));
    if (uniqueCourseIds.length === 0) {
      return {
        allowedCards: flashcards,
        unentitledCourseIds: new Set(),
        previewCardIds: new Set(),
      };
    }

    const unentitledCourseIds = new Set<CourseId>();
    const previewCardIds = new Set<string>();
    const allowedCardIds = new Set<string>();

    await Promise.all(
      uniqueCourseIds.map(async (courseId) => {
        try {
          const access = await this.entitlementService!.checkAccess(actor, {
            userId: actor.userId,
            resourceType: "course",
            resourceId: courseId,
          });

          if (access.granted) {
            for (const card of flashcards) {
              if (card.courseId === courseId) {
                allowedCardIds.add(card.id);
              }
            }
          } else {
            unentitledCourseIds.add(courseId);
            const preview = await this.getPreviewFlashcards(actor, organizationId, courseId, { limit: 5 });
            for (const pCard of preview.flashcards) {
              previewCardIds.add(pCard.id);
              allowedCardIds.add(pCard.id);
            }
          }
        } catch {
          unentitledCourseIds.add(courseId);
        }
      }),
    );

    const allowedCards = flashcards.filter((f) => allowedCardIds.has(f.id));
    return {
      allowedCards,
      unentitledCourseIds,
      previewCardIds,
    };
  }

  /**
   * List flashcards for normal review across multiple courses.
   */
  async listFlashcardsForReviewMulti(
    actor: Actor,
    organizationId: OrganizationId,
    courseIds?: CourseId[],
    documentIds?: string[],
    limit: number = FLASHCARD_DEFAULT_DAILY_REVIEW_LIMIT,
  ): Promise<FlashcardRecord[]> {
    await this.authorizeRead(actor, organizationId);

    const maxLimit = Math.min(limit > 0 ? limit : FLASHCARD_DEFAULT_DAILY_REVIEW_LIMIT, 500);

    if (this.userFlashcardScheduleStore?.getDueCardsWithFlashcards) {
      const duePairs = await this.userFlashcardScheduleStore.getDueCardsWithFlashcards(actor.userId, {
        courseIds,
        documentIds,
        limit: maxLimit,
      });

      const dueRecords = duePairs.map((p) => ({
        ...p.flashcard,
        dueAt: p.schedule.dueAt,
        intervalDays: p.schedule.intervalDays,
        easeFactor: p.schedule.easeFactor,
      }));

      const { allowedCards } = await this.filterFlashcardsByEntitlement(actor, organizationId, dueRecords);
      return allowedCards;
    }

    const [allFlashcards, userSchedules] = await Promise.all([
      this.flashcardStore.listByOrganization(organizationId, this.systemOrganizationId),
      this.userFlashcardScheduleStore
        ? this.userFlashcardScheduleStore.listByUser(actor.userId)
        : Promise.resolve([]),
    ]);

    const { allowedCards, unentitledCourseIds, previewCardIds } =
      await this.filterFlashcardsByEntitlement(actor, organizationId, allFlashcards);

    const scheduleMap = new Map(userSchedules.map((s) => [s.flashcardId, s]));
    const now = new Date();
    const courseSet = courseIds && courseIds.length > 0 ? new Set(courseIds) : null;
    const docSet = documentIds && documentIds.length > 0 ? new Set(documentIds) : null;

    const mapped = allowedCards
      .filter((f) => {
        if (courseSet && !courseSet.has(f.courseId)) return false;
        if (docSet && (!f.documentId || !docSet.has(f.documentId))) return false;
        if (unentitledCourseIds.has(f.courseId)) {
          return previewCardIds.has(f.id);
        }
        const schedule = scheduleMap.get(f.id);
        if (!schedule || schedule.reviewCount < 1) return false;
        const rawDueAt = schedule.dueAt;
        if (!rawDueAt) return false;
        const dueAt = new Date(rawDueAt);
        return !isNaN(dueAt.getTime()) && dueAt <= now;
      })
      .map((f) => {
        const schedule = scheduleMap.get(f.id);
        if (!schedule) return f;
        return {
          ...f,
          dueAt: schedule.dueAt,
          intervalDays: schedule.intervalDays,
          easeFactor: schedule.easeFactor,
        };
      });

    return mapped.slice(0, maxLimit);
  }

  /**
   * List flashcards for Exam Mode across multiple courses.
   * Priority: 1. Overdue, 2. Lowest ease factor, 3. Due, 4. New.
   */
  async getExamModeFlashcards(
    actor: Actor,
    organizationId: OrganizationId,
    courseIds?: CourseId[],
    limit: number = 50,
    documentIds?: string[],
  ): Promise<FlashcardRecord[]> {
    await this.authorizeRead(actor, organizationId);

    const [allFlashcards, userSchedules] = await Promise.all([
      this.flashcardStore.listByOrganization(organizationId, this.systemOrganizationId),
      this.userFlashcardScheduleStore
        ? this.userFlashcardScheduleStore.listByUser(actor.userId)
        : Promise.resolve([]),
    ]);

    const { allowedCards } =
      await this.filterFlashcardsByEntitlement(actor, organizationId, allFlashcards);

    const scheduleMap = new Map(userSchedules.map((s) => [s.flashcardId, s]));
    const now = new Date();
    const courseSet = courseIds && courseIds.length > 0 ? new Set(courseIds) : null;
    const docSet = documentIds && documentIds.length > 0 ? new Set(documentIds) : null;

    let filtered = allowedCards.map((f) => {
      const schedule = scheduleMap.get(f.id);
      if (!schedule) return f;
      return {
        ...f,
        dueAt: schedule.dueAt,
        intervalDays: schedule.intervalDays,
        easeFactor: schedule.easeFactor,
      };
    });

    if (courseSet) {
      filtered = filtered.filter((f) => courseSet.has(f.courseId));
    }
    if (docSet) {
      filtered = filtered.filter((f) => Boolean(f.documentId && docSet.has(f.documentId)));
    }

    // Sorting heuristic for Exam Mode
    filtered.sort((a, b) => {
      const aDue = new Date(a.dueAt) <= now;
      const bDue = new Date(b.dueAt) <= now;
      const aOverdue = aDue && a.intervalDays > 0 && now.getTime() - new Date(a.dueAt).getTime() > 86400000;
      const bOverdue = bDue && b.intervalDays > 0 && now.getTime() - new Date(b.dueAt).getTime() > 86400000;
      const aNew = a.intervalDays === 0;
      const bNew = b.intervalDays === 0;

      // 1. Overdue cards first
      if (aOverdue && !bOverdue) return -1;
      if (!aOverdue && bOverdue) return 1;

      // 2. Sort by ease factor (hardest first)
      if (a.easeFactor !== b.easeFactor) {
        return a.easeFactor - b.easeFactor;
      }

      // 3. Due cards
      if (aDue && !bDue) return -1;
      if (!aDue && bDue) return 1;

      // 4. New cards
      if (aNew && !bNew) return -1;
      if (!aNew && bNew) return 1;

      return 0;
    });

    const maxLimit = Math.min(limit, 500);
    return filtered.slice(0, maxLimit);
  }

  /**
   * List flashcards for Custom Study (Filtered queue: weak, forgotten, overdue, review_ahead, new, due, learned).
   */
  async getCustomStudyFlashcards(
    actor: Actor,
    organizationId: OrganizationId,
    mode: "weak" | "forgotten" | "overdue" | "review_ahead" | "new" | "due" | "learned",
    courseIds?: CourseId[],
    limit?: number,
    aheadDays: number = 3,
    documentIds?: string[],
    moduleIds?: string[],
    lessonIds?: string[],
    onlyStudied?: boolean,
  ): Promise<FlashcardRecord[]> {
    const res = await this.getCustomStudyFlashcardsWithMeta(
      actor,
      organizationId,
      mode,
      courseIds,
      limit,
      aheadDays,
      documentIds,
      moduleIds,
      lessonIds,
      onlyStudied,
    );
    return res.cards;
  }

  /**
   * List flashcards for Custom Study along with metadata (quota, total new in scope, studied status).
   */
  async getCustomStudyFlashcardsWithMeta(
    actor: Actor,
    organizationId: OrganizationId,
    mode: "weak" | "forgotten" | "overdue" | "review_ahead" | "new" | "due" | "learned",
    courseIds?: CourseId[],
    limit?: number,
    aheadDays: number = 3,
    documentIds?: string[],
    moduleIds?: string[],
    lessonIds?: string[],
    onlyStudied?: boolean,
  ): Promise<{
    cards: FlashcardRecord[];
    totalNewInScope: number;
    learnedToday: number;
    remainingQuota: number;
    completedLessonsCount: number;
  }> {
    await this.authorizeRead(actor, organizationId);

    const resolvedCourseIdMap = new Map<string, CourseId>();
    const flashcardsPromise =
      courseIds && courseIds.length > 0
        ? Promise.all(
            courseIds.map(async (cId) => {
              let targetOrg = organizationId;
              let canonicalId = cId;
              if (this.courseStore) {
                const c = await (this.courseStore.findByIdOrSlugForUser
                  ? this.courseStore.findByIdOrSlugForUser(
                      cId,
                      actor.userId,
                      this.systemOrganizationId,
                    ).then((r) => r?.course)
                  : this.courseStore.findByIdForUser(
                      cId as CourseId,
                      actor.userId,
                      this.systemOrganizationId,
                    ));
                if (c) {
                  targetOrg = c.organizationId;
                  canonicalId = c.id;
                  resolvedCourseIdMap.set(cId, c.id);
                }
              }
              return this.flashcardStore.listByCourse(canonicalId, targetOrg, this.systemOrganizationId);
            }),
          ).then((res) => res.flat())
        : this.flashcardStore.listByOrganization(organizationId, this.systemOrganizationId);

    const [allFlashcards, userSchedules, userReviews] = await Promise.all([
      flashcardsPromise,
      this.userFlashcardScheduleStore
        ? this.userFlashcardScheduleStore.listByUser(actor.userId)
        : Promise.resolve([]),
      this.flashcardReviewStore.listByUser(actor.userId),
    ]);

    const { allowedCards } =
      await this.filterFlashcardsByEntitlement(actor, organizationId, allFlashcards);

    const scheduleMap = new Map(userSchedules.map((s) => [s.flashcardId, s]));
    const reviewedCardIds = new Set(userReviews.map((r) => r.flashcardId));
    const now = new Date();

    const hasScopeFilter = Boolean(
      (courseIds && courseIds.length > 0) ||
      (moduleIds && moduleIds.length > 0) ||
      (lessonIds && lessonIds.length > 0) ||
      (documentIds && documentIds.length > 0),
    );

    const courseSet =
      courseIds && courseIds.length > 0
        ? new Set([...courseIds, ...Array.from(resolvedCourseIdMap.values())])
        : null;
    const modSet = moduleIds && moduleIds.length > 0 ? new Set(moduleIds) : null;
    const lesSet = lessonIds && lessonIds.length > 0 ? new Set(lessonIds) : null;
    const docSet = documentIds && documentIds.length > 0 ? new Set(documentIds) : null;

    const lessonToModuleMap = new Map<string, string>();
    const docToModuleMap = new Map<string, string>();
    const singleModuleCourseMap = new Map<string, string>();

    if (hasScopeFilter && this.moduleStore) {
      const distinctCourseIds = Array.from(new Set(allowedCards.map((f) => f.courseId)));
      for (const cId of distinctCourseIds) {
        const cModules = await this.moduleStore.listByCourse(cId as CourseId).catch(() => []);
        if (cModules.length === 1) {
          singleModuleCourseMap.set(cId, cModules[0].id);
        }
        for (const m of cModules) {
          if (m.documentId) {
            docToModuleMap.set(m.documentId, m.id);
          }
        }
        if (this.lessonStore && cModules.length > 0) {
          const cLessons = await this.lessonStore.listByModules(cModules.map((m) => m.id)).catch(() => []);
          for (const les of cLessons) {
            lessonToModuleMap.set(les.id, les.moduleId);
          }
        }
      }
    }

    // Determine completed lessons for studied content restriction
    let completedLessonIds = new Set<string>();
    let completedLessonsCount = 0;
    if (onlyStudied || mode === "new") {
      const coursesToCheck =
        courseIds && courseIds.length > 0
          ? courseIds.map((id) => (resolvedCourseIdMap.get(id) ?? id) as CourseId)
          : Array.from(new Set(allowedCards.map((f) => f.courseId as CourseId)));

      const progressResults = await Promise.all(
        coursesToCheck.map((cId) =>
          this.progressStore.listByUserAndCourse(actor.userId, cId).catch(() => []),
        ),
      );
      completedLessonIds = new Set(
        progressResults.flat().filter((p) => p.completed).map((p) => p.lessonId),
      );
      completedLessonsCount = completedLessonIds.size;
    }

    const mapped = allowedCards.map((f) => {
      const schedule = scheduleMap.get(f.id);
      if (!schedule) return f;
      return {
        ...f,
        dueAt: schedule.dueAt,
        intervalDays: schedule.intervalDays,
        easeFactor: schedule.easeFactor,
      };
    });

    let filtered = mapped.filter((f) => {
      if (!f || f.deletedAt) return false;
      if (hasScopeFilter) {
        const cardLessonId = f.lessonId ?? null;
        const cardModuleId =
          (f.lessonId && lessonToModuleMap.get(f.lessonId)) ||
          (f.documentId && docToModuleMap.get(f.documentId)) ||
          singleModuleCourseMap.get(f.courseId) ||
          null;

        const inScope = Boolean(
          (courseSet && courseSet.has(f.courseId)) ||
          (cardModuleId && modSet && modSet.has(cardModuleId)) ||
          (cardLessonId && lesSet && lesSet.has(cardLessonId)) ||
          (f.documentId && docSet && docSet.has(f.documentId)),
        );
        if (!inScope) return false;
      }
      if (onlyStudied) {
        if (!f.lessonId || !completedLessonIds.has(f.lessonId)) {
          return false;
        }
      }
      return true;
    });

    let totalNewInScope = 0;
    let learnedTodayInScope = 0;
    let remainingQuota = limit ?? 50;

    if (mode === "weak") {
      filtered = filtered.filter((f) => Number(f.easeFactor) < 2.3 || f.intervalDays === 0);
      filtered.sort((a, b) => Number(a.easeFactor) - Number(b.easeFactor));
    } else if (mode === "forgotten" || mode === "overdue") {
      filtered = filtered.filter((f) => {
        const schedule = scheduleMap.get(f.id);
        const isReviewed = schedule ? schedule.reviewCount > 0 : reviewedCardIds.has(f.id);
        if (!isReviewed) return false;
        const rawDueAt = schedule ? schedule.dueAt : f.dueAt;
        const intervalDays = schedule ? schedule.intervalDays : f.intervalDays;
        const hasDueAt = rawDueAt != null && !isNaN(new Date(rawDueAt).getTime());
        const dueAt = hasDueAt ? new Date(rawDueAt) : null;
        return (
          dueAt !== null &&
          dueAt <= now &&
          intervalDays >= 1 &&
          now.getTime() - dueAt.getTime() > 24 * 60 * 60 * 1000
        );
      });
      filtered.sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
    } else if (mode === "new") {
      filtered = filtered.filter((f) => {
        const schedule = scheduleMap.get(f.id);
        const isReviewed = schedule ? schedule.reviewCount > 0 : reviewedCardIds.has(f.id);
        return !isReviewed;
      });
      totalNewInScope = filtered.length;

      // Calculate new cards learned today in the relevant scope
      const cardToCourse = new Map(allowedCards.map((c) => [c.id, c.courseId]));
      const firstReviewByCard = new Map<string, number>();
      for (const r of userReviews) {
        const time = new Date(r.reviewedAt).getTime();
        if (isNaN(time)) continue;
        const existing = firstReviewByCard.get(r.flashcardId);
        if (existing === undefined || time < existing) {
          firstReviewByCard.set(r.flashcardId, time);
        }
      }

      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      const startOfDayMs = startOfDay.getTime();

      learnedTodayInScope = Array.from(firstReviewByCard.entries()).filter(
        ([cardId, time]) =>
          time >= startOfDayMs &&
          (!courseSet || (cardToCourse.has(cardId) && courseSet.has(cardToCourse.get(cardId)!))),
      ).length;

      const defaultLimit = FLASHCARD_DEFAULT_DAILY_NEW_LIMIT;
      const resolvedLimit = limit !== undefined && limit > 0 ? limit : defaultLimit;
      remainingQuota = Math.max(0, resolvedLimit - learnedTodayInScope);
      filtered = filtered.slice(0, remainingQuota);
    } else if (mode === "due") {
      filtered = filtered.filter((f) => {
        const schedule = scheduleMap.get(f.id);
        const isReviewed = schedule ? schedule.reviewCount > 0 : reviewedCardIds.has(f.id);
        if (!isReviewed) return false;
        const rawDueAt = schedule ? schedule.dueAt : f.dueAt;
        const hasDueAt = rawDueAt != null && !isNaN(new Date(rawDueAt).getTime());
        const dueAt = hasDueAt ? new Date(rawDueAt) : null;
        return dueAt !== null && dueAt <= now;
      });
      filtered.sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
    } else if (mode === "learned") {
      filtered = filtered.filter((f) => {
        const schedule = scheduleMap.get(f.id);
        const isReviewed = schedule ? schedule.reviewCount > 0 : reviewedCardIds.has(f.id);
        if (!isReviewed) return false;
        const rawDueAt = schedule ? schedule.dueAt : f.dueAt;
        const intervalDays = schedule ? schedule.intervalDays : f.intervalDays;
        const hasDueAt = rawDueAt != null && !isNaN(new Date(rawDueAt).getTime());
        const dueAt = hasDueAt ? new Date(rawDueAt) : null;
        return intervalDays >= 1 && dueAt !== null && dueAt > now;
      });
      filtered.sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
    } else if (mode === "review_ahead") {
      const cutoff = new Date(now.getTime() + aheadDays * 86400000);
      filtered = filtered.filter((f) => {
        const schedule = scheduleMap.get(f.id);
        const isReviewed = schedule ? schedule.reviewCount > 0 : reviewedCardIds.has(f.id);
        if (!isReviewed) return false;
        const rawDueAt = schedule ? schedule.dueAt : f.dueAt;
        const hasDueAt = rawDueAt != null && !isNaN(new Date(rawDueAt).getTime());
        const dueAt = hasDueAt ? new Date(rawDueAt) : null;
        return dueAt !== null && dueAt <= cutoff;
      });
      filtered.sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
    }

    if (mode !== "new") {
      const defaultLimit = FLASHCARD_DEFAULT_DAILY_REVIEW_LIMIT;
      const resolvedLimit = limit !== undefined && limit > 0 ? limit : defaultLimit;
      const maxLimit = Math.min(resolvedLimit, 500);
      filtered = filtered.slice(0, maxLimit);
      remainingQuota = maxLimit;
    }

    return {
      cards: filtered,
      totalNewInScope,
      learnedToday: learnedTodayInScope,
      remainingQuota,
      completedLessonsCount,
    };
  }

  // -------------------------------------------------------------------------
  // Flashcard Study Sessions (Persistence & Resume)
  // -------------------------------------------------------------------------

  /**
   * Create a new flashcard study session snapshot with exact card ordering.
   */
  async createFlashcardStudySession(
    actor: Actor,
    organizationId: OrganizationId,
    input: {
      courseId?: CourseId;
      courseIds?: CourseId[];
      moduleIds?: string[];
      lessonIds?: string[];
      documentIds?: string[];
      mode?: "daily" | "exam" | "custom" | "normal";
      customMode?: "weak" | "forgotten" | "overdue" | "review_ahead" | "new" | "due" | "learned";
      cardIds?: string[];
      limit?: number;
      aheadDays?: number;
      title?: string;
    },
  ): Promise<FlashcardStudySessionRecord> {
    await this.authorizeRead(actor, organizationId);
    if (!this.flashcardStudySessionStore) {
      throw new DomainError("bad_request", "Flashcard study session store not configured");
    }

    const mode = input.mode || "daily";
    let cards: FlashcardRecord[] = [];

    // Resolve documentIds from moduleIds if provided and documentIds not explicitly given
    const effectiveDocIds = input.documentIds ? [...input.documentIds] : [];
    if (input.moduleIds && input.moduleIds.length > 0 && this.moduleStore) {
      for (const modId of input.moduleIds) {
        const mod = await this.moduleStore.findById(modId as ModuleId).catch(() => undefined);
        if (mod && mod.documentId) {
          effectiveDocIds.push(mod.documentId);
        }
      }
    }
    const resolvedDocIds = effectiveDocIds.length > 0 ? effectiveDocIds : undefined;

    if (input.cardIds && input.cardIds.length > 0) {
      const explicitCards = this.flashcardStore.findManyByIds
        ? await this.flashcardStore.findManyByIds(input.cardIds as FlashcardId[])
        : (await this.flashcardStore.listByOrganization(organizationId, this.systemOrganizationId))
            .filter((c) => input.cardIds!.includes(c.id));
      const cardMap = new Map(explicitCards.map((c) => [c.id, c]));
      cards = [];
      for (const id of input.cardIds) {
        const found = cardMap.get(id as FlashcardId);
        if (found && !found.deletedAt) {
          cards.push(found);
        }
      }
    } else if (mode === "exam") {
      cards = await this.getExamModeFlashcards(
        actor,
        organizationId,
        input.courseIds,
        input.limit ?? 50,
        resolvedDocIds,
      );
    } else if (mode === "custom" && input.customMode) {
      const defaultLimit = input.customMode === "new" ? FLASHCARD_DEFAULT_DAILY_NEW_LIMIT : FLASHCARD_DEFAULT_DAILY_REVIEW_LIMIT;
      const effectiveLimit = input.limit !== undefined && input.limit > 0 ? input.limit : defaultLimit;
      cards = await this.getCustomStudyFlashcards(
        actor,
        organizationId,
        input.customMode,
        input.courseIds,
        effectiveLimit,
        input.aheadDays ?? 3,
        resolvedDocIds,
        input.moduleIds,
        input.lessonIds,
      );
    } else {
      const effectiveLimit = input.limit !== undefined && input.limit > 0 ? input.limit : FLASHCARD_DEFAULT_DAILY_REVIEW_LIMIT;
      cards = await this.listFlashcardsForReviewMulti(
        actor,
        organizationId,
        input.courseIds,
        resolvedDocIds,
        effectiveLimit,
      );
      // Fallback: If no cards are due by timestamp but user explicitly requested study,
      // return new (unreviewed) cards within the selected scope, respecting entitlements and daily limits
      if (cards.length === 0) {
        const newLimit = Math.min(effectiveLimit, FLASHCARD_DEFAULT_DAILY_NEW_LIMIT);
        cards = await this.getCustomStudyFlashcards(
          actor,
          organizationId,
          "new",
          input.courseIds,
          newLimit,
          undefined,
          resolvedDocIds,
          input.moduleIds,
          input.lessonIds,
        );
      }
    }

    if (cards.length === 0) {
      throw new DomainError("bad_request", "هیچ فلش‌کارتی برای مطالعه در این دسته یافت نشد");
    }

    // Determine a descriptive Persian title
    let sessionTitle = input.title;
    if (!sessionTitle) {
      if (input.courseIds && input.courseIds.length === 1 && this.courseStore) {
        const course = await this.courseStore.findByIdForUser(
          input.courseIds[0],
          actor.userId,
          this.systemOrganizationId,
        );
        if (course) {
          sessionTitle = `مطالعه ${course.name}`;
        }
      }
      if (!sessionTitle) {
        if (mode === "exam") {
          sessionTitle = "مطالعه مرور آزمون";
        } else if (mode === "custom") {
          const modeLabels: Record<string, string> = {
            weak: "مطالعه کارت‌های ضعیف",
            forgotten: "مطالعه کارت‌های فراموش‌شده",
            overdue: "مطالعه کارت‌های فراموش‌شده",
            new: "مطالعه کارت‌های جدید",
            due: "مرور کارت‌های نیازمند یادآوری",
            learned: "مرور کارت‌های یادگرفته‌شده",
            review_ahead: "مطالعه پیش‌رو",
          };
          sessionTitle = modeLabels[input.customMode || ""] || "مطالعه سفارشی";
        } else {
          sessionTitle = "مرور روزانه فلش‌کارت‌ها";
        }
      }
    }

    const now = new Date().toISOString();
    const sessionId = randomUUID();

    const sessionRecord = await this.flashcardStudySessionStore.createSessionWithCards(
      {
        id: sessionId,
        userId: actor.userId,
        organizationId,
        courseId: input.courseId || (input.courseIds && input.courseIds.length === 1 ? input.courseIds[0] : null),
        title: sessionTitle,
        mode,
        customMode: input.customMode ?? null,
        status: "in_progress",
        totalCards: cards.length,
        completedCards: 0,
        currentIndex: 0,
        currentCardId: cards[0]?.id ?? null,
        startedAt: now,
        lastActivityAt: now,
        completedAt: null,
        metadata: {
          courseIds: input.courseIds ?? [],
          moduleIds: input.moduleIds ?? [],
          lessonIds: input.lessonIds ?? [],
          documentIds: input.documentIds ?? [],
          limit: input.limit,
          aheadDays: input.aheadDays,
        },
      },
      cards.map((c, idx) => ({
        flashcardId: c.id,
        sortOrder: idx,
      })),
    );

    return sessionRecord;
  }

  /**
   * List all in-progress flashcard study sessions for the user.
   */
  async listActiveFlashcardStudySessions(
    actor: Actor,
    organizationId: OrganizationId,
  ): Promise<FlashcardStudySessionRecord[]> {
    await this.authorizeRead(actor, organizationId);
    if (!this.flashcardStudySessionStore) {
      return [];
    }

    return this.flashcardStudySessionStore.listActiveByUser(
      actor.userId,
      organizationId,
    );
  }

  /**
   * Get flashcard study session detail including snapshotted card ordering and flashcard resources.
   * Handles deleted flashcards safely.
   */
  async getFlashcardStudySession(
    actor: Actor,
    organizationId: OrganizationId,
    sessionId: string,
  ): Promise<{
    session: FlashcardStudySessionRecord;
    cards: FlashcardRecord[];
    sessionCards: FlashcardStudySessionCardRecord[];
  }> {
    await this.authorizeRead(actor, organizationId);
    if (!this.flashcardStudySessionStore) {
      throw new DomainError("not_found", "Flashcard study session store not configured");
    }

    const session = await this.flashcardStudySessionStore.findById(sessionId);
    if (!session || session.organizationId !== organizationId) {
      throw new DomainError("not_found", "مطالعه یافت نشد");
    }

    if (session.userId !== actor.userId) {
      throw new DomainError("forbidden", "دسترسی به این مطالعه مجاز نیست");
    }

    const sessionCards = await this.flashcardStudySessionStore.listSessionCards(sessionId);
    const sessionCardIds = sessionCards
      .map((sc) => sc.flashcardId)
      .filter((id): id is FlashcardId => Boolean(id));

    const [sessionFlashcards, userSchedules] = await Promise.all([
      this.flashcardStore.findManyByIds
        ? this.flashcardStore.findManyByIds(sessionCardIds)
        : this.flashcardStore.listByOrganization(organizationId, this.systemOrganizationId),
      this.userFlashcardScheduleStore?.getByUserAndCardIds
        ? this.userFlashcardScheduleStore.getByUserAndCardIds(actor.userId, sessionCardIds)
        : this.userFlashcardScheduleStore
        ? this.userFlashcardScheduleStore.listByUser(actor.userId)
        : Promise.resolve([]),
    ]);

    const scheduleMap = new Map(userSchedules.map((s) => [s.flashcardId, s]));
    const cardMap = new Map(
      sessionFlashcards.map((c) => {
        const schedule = scheduleMap.get(c.id);
        if (!schedule) return [c.id, c];
        return [
          c.id,
          {
            ...c,
            dueAt: schedule.dueAt,
            intervalDays: schedule.intervalDays,
            easeFactor: schedule.easeFactor,
          },
        ];
      }),
    );

    // Preserve the snapshotted sortOrder and skip deleted cards safely
    const orderedCards: FlashcardRecord[] = [];
    for (const sc of sessionCards) {
      if (sc.flashcardId) {
        const found = cardMap.get(sc.flashcardId as FlashcardId);
        if (found && !found.deletedAt) {
          orderedCards.push(found);
        }
      }
    }

    return {
      session,
      cards: orderedCards,
      sessionCards,
    };
  }

  /**
   * Update flashcard study session progress atomically.
   */
  async updateFlashcardStudySessionProgress(
    actor: Actor,
    organizationId: OrganizationId,
    sessionId: string,
    data: {
      currentIndex: number;
      completedCards?: number;
      currentCardId?: string;
      cardId?: string;
      rating?: FlashcardRating;
      reactionMs?: number;
    },
  ): Promise<FlashcardStudySessionRecord> {
    await this.authorizeFlashcardReview(actor, organizationId);
    if (!this.flashcardStudySessionStore) {
      throw new DomainError("bad_request", "Flashcard study session store not configured");
    }

    const session = await this.flashcardStudySessionStore.findById(sessionId);
    if (!session || session.organizationId !== organizationId) {
      throw new DomainError("not_found", "مطالعه یافت نشد");
    }

    if (session.userId !== actor.userId) {
      throw new DomainError("forbidden", "دسترسی به این مطالعه مجاز نیست");
    }

    if (session.status !== "in_progress") {
      return session;
    }

    const now = new Date().toISOString();
    let completedCards = data.completedCards ?? session.completedCards;
    if (data.cardId && data.completedCards === undefined) {
      const sessionCards = await this.flashcardStudySessionStore.listSessionCards(sessionId);
      const uniqueReviewed = new Set(
        sessionCards
          .filter((sc) => sc.status === "reviewed" || sc.flashcardId === data.cardId)
          .map((sc) => sc.flashcardId),
      );
      completedCards = Math.min(session.totalCards, uniqueReviewed.size);
    }

    const cardUpdate = data.cardId
      ? {
          flashcardId: data.cardId,
          status: "reviewed" as const,
          rating: data.rating ?? null,
          reactionMs: data.reactionMs ?? null,
          reviewedAt: now,
        }
      : undefined;

    const updated = await this.flashcardStudySessionStore.updateProgress(sessionId, {
      currentIndex: data.currentIndex,
      completedCards,
      currentCardId: data.currentCardId ?? null,
      lastActivityAt: now,
      cardUpdate,
    });

    if (!updated) {
      throw new DomainError("not_found", "مطالعه یافت نشد");
    }

    // If all cards graduated, auto-mark completed
    if (updated.totalCards > 0 && updated.completedCards >= updated.totalCards) {
      const completed = await this.flashcardStudySessionStore.updateStatus(
        sessionId,
        "completed",
        now,
        now,
      );
      return completed || updated;
    }

    return updated;
  }

  /**
   * Explicitly mark a study session as completed.
   */
  async completeFlashcardStudySession(
    actor: Actor,
    organizationId: OrganizationId,
    sessionId: string,
  ): Promise<FlashcardStudySessionRecord> {
    await this.authorizeFlashcardReview(actor, organizationId);
    if (!this.flashcardStudySessionStore) {
      throw new DomainError("bad_request", "Flashcard study session store not configured");
    }

    const session = await this.flashcardStudySessionStore.findById(sessionId);
    if (!session || session.organizationId !== organizationId) {
      throw new DomainError("not_found", "مطالعه یافت نشد");
    }

    if (session.userId !== actor.userId) {
      throw new DomainError("forbidden", "دسترسی به این مطالعه مجاز نیست");
    }

    const now = new Date().toISOString();
    const updated = await this.flashcardStudySessionStore.updateStatus(
      sessionId,
      "completed",
      now,
      now,
    );

    if (!updated) {
      throw new DomainError("not_found", "مطالعه یافت نشد");
    }

    return updated;
  }

  /**
   * Cancel/abandon a study session (sets status = cancelled, soft delete only).
   */
  async cancelFlashcardStudySession(
    actor: Actor,
    organizationId: OrganizationId,
    sessionId: string,
  ): Promise<FlashcardStudySessionRecord> {
    await this.authorizeFlashcardReview(actor, organizationId);
    if (!this.flashcardStudySessionStore) {
      throw new DomainError("bad_request", "Flashcard study session store not configured");
    }

    const session = await this.flashcardStudySessionStore.findById(sessionId);
    if (!session || session.organizationId !== organizationId) {
      throw new DomainError("not_found", "مطالعه یافت نشد");
    }

    if (session.userId !== actor.userId) {
      throw new DomainError("forbidden", "دسترسی به این مطالعه مجاز نیست");
    }

    const now = new Date().toISOString();
    const updated = await this.flashcardStudySessionStore.updateStatus(
      sessionId,
      "cancelled",
      null,
      now,
    );

    if (!updated) {
      throw new DomainError("not_found", "مطالعه یافت نشد");
    }

    return updated;
  }

  // -------------------------------------------------------------------------
  // Quizzes
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // Quizzes & Exam Configuration
  // -------------------------------------------------------------------------

  /** List published quizzes for a course with pagination and question counts. */
  async listQuizzes(
    actor: Actor,
    organizationId: OrganizationId,
    courseId: CourseId,
    options?: { limit?: number; offset?: number },
  ): Promise<Array<QuizRecord & { questionCount?: number; question_count?: number }> & {
    items: Array<QuizRecord & { questionCount?: number; question_count?: number }>;
    total: number;
    limit: number;
    offset: number;
    has_more: boolean;
  }> {
    let targetOrgId = organizationId;
    if (this.courseStore) {
      const course = await this.courseStore.findByIdForUser(
        courseId,
        actor.userId,
        this.systemOrganizationId,
      );
      if (!course) {
        throw new DomainError("not_found", "Course not found");
      }
      targetOrgId = (course.organizationId || (course as { organization_id?: OrganizationId }).organization_id) as OrganizationId;
    }

    await this.authorizeRead(actor, targetOrgId, courseId);

    const limit = options?.limit ?? 15;
    const offset = options?.offset ?? 0;

    let items: Array<QuizRecord & { questionCount?: number; question_count?: number }> = [];
    let total = 0;

    if (this.quizStore.listByCourseWithQuestionCount) {
      const paginated = await this.quizStore.listByCourseWithQuestionCount(courseId, targetOrgId, {
        limit,
        offset,
        status: "published",
      });
      items = paginated.items.map((q) => ({ ...q, question_count: q.questionCount }));
      total = paginated.total;
    } else {
      const allQuizzes = await this.quizStore.listByCourse(courseId, targetOrgId);
      const published = allQuizzes.filter((q) => q.status === "published");
      total = published.length;
      items = published.slice(offset, offset + limit).map((q) => ({ ...q, question_count: 0 }));
    }

    const has_more = offset + items.length < total;
    return Object.assign(items, {
      items,
      total,
      limit,
      offset,
      has_more,
    });
  }

  /**
   * Get preview quiz for a course.
   * Returns a published quiz with at most limit (default 5) real questions
   * prioritizing questions from the preview lesson, with secret answer keys stripped.
   */
  async getPreviewQuiz(
    actor: Actor,
    organizationId: OrganizationId,
    courseId: CourseId,
    options?: { quizId?: QuizId; moduleId?: string; previewLessonId?: string; previewSessionId?: string; limit?: number },
  ): Promise<{
    quiz: (QuizRecord & {
      questions: Array<Omit<QuizQuestionRecord, "correctAnswer" | "explanation">>;
    }) | null;
    total_questions: number;
    is_preview: true;
    preview_lesson_id?: string;
  }> {
    await this.authorizeRead(actor, organizationId);
    const limit = options?.limit ?? 5;

    let targetOrgId = organizationId;
    if (this.courseStore) {
      const course = await this.courseStore.findByIdForUser(
        courseId,
        actor.userId,
        this.systemOrganizationId,
      );
      if (!course) {
        throw new DomainError("not_found", "Course not found");
      }
      targetOrgId = (course.organizationId || (course as { organization_id?: OrganizationId }).organization_id) as OrganizationId;
    }

    const quizzes = await this.quizStore.listByCourse(courseId, targetOrgId);
    const publishedQuizzes = quizzes.filter(
      (q) => q.status === "published" && (q.deletedAt === null || q.deletedAt === undefined),
    );
    if (publishedQuizzes.length === 0) {
      return {
        quiz: null,
        total_questions: 0,
        is_preview: true,
      };
    }

    // Resolve previewLessonId and effectiveModuleId
    let previewLessonId = options?.previewLessonId;
    let effectiveModuleId = options?.moduleId;

    if (effectiveModuleId && this.entitlementService) {
      const canonicalPreview = await this.entitlementService
        .getPreviewResolver()
        .resolvePreviewLesson(effectiveModuleId);
      // Security: canonical preview lesson of this module always takes precedence
      previewLessonId = canonicalPreview?.id;
    } else if (effectiveModuleId && this.lessonStore && !previewLessonId) {
      const modLessons = await this.lessonStore.listByModule(effectiveModuleId as ModuleId);
      const activeLessons = modLessons.filter(
        (l) => l.deletedAt === null && (!l.publicationStatus || l.publicationStatus === "published"),
      );
      if (activeLessons.length > 0) {
        previewLessonId = activeLessons[0].id;
      }
    }

    // If course-level (no moduleId provided in options)
    if (!effectiveModuleId) {
      if (previewLessonId && this.lessonStore) {
        const matchLesson = await this.lessonStore.findById(previewLessonId as LessonId);
        if (matchLesson?.moduleId) {
          effectiveModuleId = matchLesson.moduleId;
        }
      } else if (this.entitlementService) {
        const canonical = await this.entitlementService
          .getPreviewResolver()
          .resolveCoursePreviewLesson(courseId);
        if (canonical) {
          previewLessonId = canonical.id;
          effectiveModuleId = canonical.moduleId;
        }
      }
      if (!effectiveModuleId && this.moduleStore && this.lessonStore) {
        const modules = await this.moduleStore.listByCourse(courseId);
        const activeModules = modules
          .filter((m) => m.deletedAt === null)
          .sort((a, b) => a.sortOrder - b.sortOrder);
        if (activeModules.length > 0) {
          const allLessons = await this.lessonStore.listByModules(activeModules.map((m) => m.id));
          const activeLessons = allLessons
            .filter((l) => l.deletedAt === null && l.publicationStatus === "published")
            .sort((a, b) => a.sortOrder - b.sortOrder);
          if (this.entitlementService) {
            previewLessonId =
              (await this.entitlementService.resolveCoursePreviewLessonId(courseId, activeLessons)) ??
              undefined;
          } else if (activeLessons.length > 0) {
            previewLessonId = activeLessons[0].id;
          }
          if (previewLessonId) {
            const matchLes = activeLessons.find((l) => l.id === previewLessonId);
            effectiveModuleId = matchLes?.moduleId;
          }
        }
      }
    }

    // Select Quiz based on effectiveModuleId (previewLesson -> parentModule -> quiz)
    let selectedQuiz: QuizRecord | undefined;
    if (options?.quizId) {
      selectedQuiz = publishedQuizzes.find((q) => q.id === options.quizId);
      if (selectedQuiz && effectiveModuleId && this.moduleStore) {
        const targetModule = await this.moduleStore.findById(effectiveModuleId as ModuleId);
        const matchesModule =
          (selectedQuiz.moduleId && selectedQuiz.moduleId === effectiveModuleId) ||
          (targetModule?.documentId && selectedQuiz.documentId && selectedQuiz.documentId === targetModule.documentId);
        // If an explicit quizId does not belong to the requested module, fail closed
        if (!matchesModule && (selectedQuiz.moduleId || selectedQuiz.documentId)) {
          return {
            quiz: null,
            total_questions: 0,
            is_preview: true,
            preview_lesson_id: previewLessonId,
          };
        }
      }
    } else if (effectiveModuleId) {
      let targetModule: ModuleRecord | undefined;
      if (this.moduleStore) {
        targetModule = await this.moduleStore.findById(effectiveModuleId as ModuleId);
      }
      const moduleQuizzes = publishedQuizzes.filter((q) => {
        if (q.moduleId && q.moduleId === effectiveModuleId) return true;
        if (targetModule?.documentId && q.documentId && q.documentId === targetModule.documentId) return true;
        return false;
      });

      if (moduleQuizzes.length > 0) {
        moduleQuizzes.sort((a, b) => {
          const titleCompare = (a.title || "").localeCompare(b.title || "");
          if (titleCompare !== 0) return titleCompare;
          return a.id.localeCompare(b.id);
        });
        selectedQuiz = moduleQuizzes[0];
      } else if (!options?.moduleId) {
        // Only in course-level preview (no explicit moduleId requested in options):
        // If the course has general unattached quizzes without module/document attachment:
        const unattachedQuizzes = publishedQuizzes.filter((q) => !q.moduleId && !q.documentId);
        if (unattachedQuizzes.length > 0) {
          unattachedQuizzes.sort((a, b) => {
            const titleCompare = (a.title || "").localeCompare(b.title || "");
            if (titleCompare !== 0) return titleCompare;
            return a.id.localeCompare(b.id);
          });
          selectedQuiz = unattachedQuizzes[0];
        }
      }

      if (!selectedQuiz) {
        // Fail-closed: No valid quiz for this module exists. NEVER pick an alien module's quiz!
        return {
          quiz: null,
          total_questions: 0,
          is_preview: true,
          preview_lesson_id: previewLessonId,
        };
      }
    } else {
      // Course has no modules/lessons: only consider unattached quizzes
      const unattachedQuizzes = publishedQuizzes.filter((q) => !q.moduleId && !q.documentId);
      const fallbackQuizzes = unattachedQuizzes.length > 0 ? unattachedQuizzes : publishedQuizzes;
      fallbackQuizzes.sort((a, b) => {
        const titleCompare = (a.title || "").localeCompare(b.title || "");
        if (titleCompare !== 0) return titleCompare;
        return a.id.localeCompare(b.id);
      });
      selectedQuiz = fallbackQuizzes[0];
    }

    if (!selectedQuiz) {
      return {
        quiz: null,
        total_questions: 0,
        is_preview: true,
        preview_lesson_id: previewLessonId,
      };
    }

    const allQuestions = await this.quizQuestionStore.listByQuiz(selectedQuiz.id);

    // Filter questions: strictly from the canonical preview lesson when scoped to module
    let eligibleQuestions: QuizQuestionRecord[] = [];
    if (options?.moduleId) {
      if (previewLessonId) {
        eligibleQuestions = allQuestions.filter((q) => q.lessonId === previewLessonId);
      }
    } else {
      if (previewLessonId) {
        const matchingQuestions = allQuestions.filter((q) => q.lessonId === previewLessonId);
        const unattachedQuestions = allQuestions.filter((q) => !q.lessonId);
        eligibleQuestions = [...matchingQuestions, ...unattachedQuestions];
      } else {
        eligibleQuestions = allQuestions;
      }
    }

    if (eligibleQuestions.length === 0) {
      return {
        quiz: {
          ...selectedQuiz,
          questions: [],
        },
        total_questions: 0,
        is_preview: true,
        preview_lesson_id: previewLessonId,
      };
    }

    // Shuffle deterministically
    const seed = `${options?.previewSessionId || options?.moduleId || previewLessonId || selectedQuiz.id}:quiz`;
    const shuffled = seededRandomShuffle(eligibleQuestions, seed);
    const selectedQuestions = shuffled.slice(0, Math.min(limit, eligibleQuestions.length));

    const enrichedPreview = await this.resolveQuestionHierarchyContext(selectedQuestions);

    // Strip correctAnswer prior to submission
    const sanitized = enrichedPreview.map(
      ({ correctAnswer: _ca, explanation: _exp, ...q }) => q,
    );

    return {
      quiz: {
        ...selectedQuiz,
        questions: sanitized,
      },
      total_questions: eligibleQuestions.length,
      is_preview: true,
      preview_lesson_id: previewLessonId,
    };
  }

  /** Get a published quiz with its questions for attempt. Supports preview mode for prospective students. */
  async getQuizForAttempt(
    actor: Actor,
    organizationId: OrganizationId,
    quizId: QuizId,
    options?: { moduleId?: string; previewLessonId?: string; previewSessionId?: string },
  ): Promise<
    QuizRecord & {
      questions: Array<Omit<QuizQuestionRecord, "correctAnswer" | "explanation">>;
      is_preview?: boolean;
    }
  > {
    const quiz = this.quizStore.findById
      ? await this.quizStore.findById(quizId)
      : await this.quizStore.findByIdForOrganization(
          quizId,
          organizationId,
          this.systemOrganizationId,
        );
    if (!quiz) throw new DomainError("not_found", "Quiz not found");
    if (quiz.status !== "published") throw new DomainError("not_found", "Quiz not found");

    let targetOrgId = quiz.organizationId;
    if (this.courseStore && quiz.courseId) {
      const course = await this.courseStore.findByIdForUser(
        quiz.courseId,
        actor.userId,
        this.systemOrganizationId,
      );
      if (!course) {
        throw new DomainError("not_found", "Quiz not found");
      }
      targetOrgId = (course.organizationId || (course as { organization_id?: OrganizationId }).organization_id) as OrganizationId;
    }

    await this.authorizeRead(actor, targetOrgId, quiz.courseId ?? undefined);

    let isPreview = false;
    if (this.entitlementService) {
      const access = await this.entitlementService.checkAccess(actor, {
        userId: actor.userId,
        resourceType: "quiz",
        resourceId: quizId,
        courseId: quiz.courseId ?? undefined,
        moduleId: (options?.moduleId as ModuleId) ?? undefined,
        previewSessionId: options?.previewSessionId,
      });
      if (!access.granted && access.reason !== "free_preview") {
        throw new DomainError(
          "forbidden",
          "دسترسی به این آزمون محدود است. برای شروع آزمون نیاز به خرید اشتراک یا دوره دارید.",
        );
      }
      if (access.reason === "free_preview") {
        isPreview = true;
      }
    }

    let questions = await this.quizQuestionStore.listByQuiz(quizId);
    if (isPreview) {
      try {
        const preview = await this.getPreviewQuiz(
          actor,
          organizationId,
          (quiz.courseId ?? (quiz as { course_id?: CourseId }).course_id) as CourseId,
          {
            quizId,
            moduleId: options?.moduleId,
            previewLessonId: options?.previewLessonId,
            previewSessionId: options?.previewSessionId,
            limit: 5,
          },
        );
        if (preview.quiz && preview.quiz.questions.length > 0) {
          const previewIds = new Set(preview.quiz.questions.map((q) => q.id));
          questions = questions.filter((q) => previewIds.has(q.id));
        } else {
          // Fail-closed: If preview has no eligible questions, return empty questions
          questions = [];
        }
      } catch {
        questions = [];
      }
    }

    const enriched = await this.resolveQuestionHierarchyContext(questions);

    // Security: strip correctAnswer and explanation from questions response prior to submission
    const sanitized = enriched.map(
      ({ correctAnswer: _correctAnswer, explanation: _explanation, ...q }) => q,
    );
    return { ...quiz, questions: sanitized, is_preview: isPreview };
  }
  /**
   * Get dynamic topic & section/chapter hierarchy summary with question counts from DB.
   * Reads real Learning Core hierarchy (Course -> Module [Section] -> Lesson [Chapter]) from DB.
   * Aggregates question counts per Section -> Chapter -> Difficulty dynamically from DB.
   */
  async getExamTopicSummary(actor: Actor, organizationId: OrganizationId) {
    await this.authorizeRead(actor, organizationId);

    const cacheKey = this.getTopicSummaryCacheKey(organizationId);
    const cached = this.topicSummaryCache.get(cacheKey);
    const now = Date.now();

    type LessonSummary = {
      lessonId: string;
      lessonTitle: string;
      questionCount: number;
      easyCount: number;
      mediumCount: number;
      hardCount: number;
    };

    type ModuleSummary = {
      moduleId: string;
      moduleTitle: string;
      sortOrder?: number;
      questionCount: number;
      easyCount: number;
      mediumCount: number;
      hardCount: number;
      lessons: LessonSummary[];
    };

    type CourseSummary = {
      courseId: string;
      courseTitle: string;
      hasAccess: boolean;
      questionCount: number;
      easyCount: number;
      mediumCount: number;
      hardCount: number;
      modules: ModuleSummary[];
    };

    type LegacySection = {
      id: string;
      title: string;
      topic: string;
      questionCount: number;
      easyCount: number;
      mediumCount: number;
      hardCount: number;
      chapters: Array<{
        id: string;
        title: string;
        topic: string;
        questionCount: number;
        easyCount: number;
        mediumCount: number;
        hardCount: number;
      }>;
    };

    type TopicFlat = {
      topic: string;
      title: string;
      questionCount: number;
      easyCount: number;
      mediumCount: number;
      hardCount: number;
    };

    let catalogCourses: Array<Omit<CourseSummary, "hasAccess">>;
    let legacySections: LegacySection[];
    let topicsFlatList: TopicFlat[];

    if (cached && now - cached.timestamp < 5 * 60 * 1000) {
      catalogCourses = cached.data.catalogCourses;
      legacySections = cached.data.legacySections;
      topicsFlatList = cached.data.topicsFlatList;
    } else {
      const [coursesInfo, questionAggregates, allQuizzes] = await Promise.all([
        this.courseStore
          ? this.courseStore.listByOrganization(organizationId, actor.userId, this.systemOrganizationId)
          : Promise.resolve([]),
        this.quizQuestionStore.countByCourseAndDifficulty
          ? this.quizQuestionStore.countByCourseAndDifficulty(
              organizationId,
              this.systemOrganizationId,
            )
          : (async () => {
              const raw = await this.quizQuestionStore.listByFilter({
                organizationId,
                systemOrganizationId: this.systemOrganizationId,
              });
              return raw.map((q) => ({
                courseId: null,
                documentId: null,
                quizId: q.quizId,
                lessonId: q.lessonId ?? null,
                topic: q.topic ?? null,
                difficulty: q.difficulty ?? null,
                questionCount: 1,
              }));
            })(),
        this.quizStore
          ? this.quizStore.listByOrganization(organizationId, this.systemOrganizationId)
          : Promise.resolve([]),
      ]);

      const quizMap = new Map(allQuizzes.map((q) => [q.id, q]));
      const processedIndices = new Set<number>();
      catalogCourses = [];
      legacySections = [];

      // Skip courses that have 0 questions whenever courseId can be resolved from aggregates/quizzes
      const courseIdsWithQuestions = new Set<string>();
      let allAggregatesHaveCourseId = questionAggregates.length > 0;
      for (const q of questionAggregates) {
        const resolvedCourseId = q.courseId || quizMap.get(q.quizId)?.courseId;
        if (resolvedCourseId) {
          courseIdsWithQuestions.add(resolvedCourseId);
        } else {
          allAggregatesHaveCourseId = false;
        }
      }

      const activeCourses = allAggregatesHaveCourseId
        ? coursesInfo.filter((c) => courseIdsWithQuestions.has(c.id))
        : questionAggregates.length === 0
        ? []
        : coursesInfo;

      const activeCourseIds = activeCourses.map((c) => c.id as CourseId);

      // Batch-fetch modules and sub-course groups in parallel across all active courses
      const [allModules, allGroups] =
        activeCourseIds.length > 0
          ? await Promise.all([
              this.moduleStore
                ? this.moduleStore.listByCourses
                  ? this.moduleStore.listByCourses(activeCourseIds)
                  : (
                      await Promise.all(
                        activeCourseIds.map((cId) =>
                          this.moduleStore.listByCourse(cId),
                        ),
                      )
                    ).flat()
                : Promise.resolve([]),
              this.subCourseGroupStore
                ? this.subCourseGroupStore.listByCourses
                  ? this.subCourseGroupStore.listByCourses(activeCourseIds)
                  : (
                      await Promise.all(
                        activeCourseIds.map((cId) =>
                          this.subCourseGroupStore!.listByCourse(cId),
                        ),
                      )
                    ).flat()
                : Promise.resolve([]),
            ])
          : [[], []];

      const modulesByCourse = new Map<string, ModuleRecord[]>();
      for (const m of allModules) {
        const list = modulesByCourse.get(m.courseId) ?? [];
        list.push(m);
        modulesByCourse.set(m.courseId, list);
      }

      const groupsByCourse = new Map<string, typeof allGroups>();
      for (const g of allGroups) {
        const list = groupsByCourse.get(g.courseId) ?? [];
        list.push(g);
        groupsByCourse.set(g.courseId, list);
      }

      // Batch-fetch all lessons in one query
      const allModuleIds = allModules.map((m) => m.id);
      const allLessons =
        allModuleIds.length > 0 && this.lessonStore
          ? await this.lessonStore.listByModules(allModuleIds)
          : [];
      const lessonsByModule = new Map<string, LessonRecord[]>();
      for (const l of allLessons) {
        const list = lessonsByModule.get(l.moduleId) ?? [];
        list.push(l);
        lessonsByModule.set(l.moduleId, list);
      }

      for (const c of activeCourses) {
        const courseModules = modulesByCourse.get(c.id) ?? [];
        const courseGroups = groupsByCourse.get(c.id) ?? [];
        const orderedCourseModules = orderModulesByCurriculum(courseModules, courseGroups);
        const courseLessons = orderedCourseModules.flatMap(
          (m) => lessonsByModule.get(m.id) ?? [],
        );

        // Map documentId to authoritative Module for this course
        const docToModuleMap = new Map<string, ModuleRecord>();
        for (const m of courseModules) {
          if (m.documentId) {
            docToModuleMap.set(m.documentId, m);
          }
        }

        const lessonMap = new Map<string, LessonSummary>();
        for (const les of courseLessons) {
          lessonMap.set(les.id, {
            lessonId: les.id,
            lessonTitle: les.title,
            questionCount: 0,
            easyCount: 0,
            mediumCount: 0,
            hardCount: 0,
          });
        }

        // Track unmapped questions (lessonId = null) per module
        const unmappedModuleCounts = new Map<
          string,
          { total: number; easy: number; med: number; hard: number }
        >();
        for (const m of courseModules) {
          unmappedModuleCounts.set(m.id, { total: 0, easy: 0, med: 0, hard: 0 });
        }

        for (let i = 0; i < questionAggregates.length; i++) {
          if (processedIndices.has(i)) continue;
          const q = questionAggregates[i];

          // Path A: Question -> lessonId -> Lesson -> Module
          let matchedLessonId: string | null = q.lessonId ?? null;
          if (!matchedLessonId && q.topic) {
            const found = courseLessons.find((l) => l.title === q.topic);
            if (found) matchedLessonId = found.id;
          }

          if (matchedLessonId && lessonMap.has(matchedLessonId)) {
            processedIndices.add(i);
            const lSummary = lessonMap.get(matchedLessonId)!;
            lSummary.questionCount += q.questionCount;
            const diff = (q.difficulty || "medium").toLowerCase();
            if (diff === "easy" || diff === "آسان") lSummary.easyCount += q.questionCount;
            else if (diff === "hard" || diff === "سخت") lSummary.hardCount += q.questionCount;
            else lSummary.mediumCount += q.questionCount;
            continue;
          }

          // Path B: Question -> Quiz -> Document -> Authoritative Module (when lessonId is null)
          const parentQuiz = quizMap.get(q.quizId);
          const targetDocId = q.documentId || parentQuiz?.documentId;
          if (targetDocId) {
            const targetModule = docToModuleMap.get(targetDocId);
            if (targetModule && unmappedModuleCounts.has(targetModule.id)) {
              processedIndices.add(i);
              const mObj = unmappedModuleCounts.get(targetModule.id)!;
              mObj.total += q.questionCount;
              const diff = (q.difficulty || "medium").toLowerCase();
              if (diff === "easy" || diff === "آسان") mObj.easy += q.questionCount;
              else if (diff === "hard" || diff === "سخت") mObj.hard += q.questionCount;
              else mObj.med += q.questionCount;
              continue;
            }
          }

          // Path C: Questions belonging to Course c without explicit lesson/document module mapping
          const targetCourseId = q.courseId || parentQuiz?.courseId;
          if (targetCourseId === c.id) {
            processedIndices.add(i);
            const tName = q.topic || c.name;
            let mObj = unmappedModuleCounts.get(`course-topic-${tName}`);
            if (!mObj) {
              mObj = { total: 0, easy: 0, med: 0, hard: 0 };
              unmappedModuleCounts.set(`course-topic-${tName}`, mObj);
            }
            mObj.total += q.questionCount;
            const diff = (q.difficulty || "medium").toLowerCase();
            if (diff === "easy" || diff === "آسان") mObj.easy += q.questionCount;
            else if (diff === "hard" || diff === "سخت") mObj.hard += q.questionCount;
            else mObj.med += q.questionCount;
          }
        }

        const modulesResult: ModuleSummary[] = orderedCourseModules.map((m) => {
          const modLessons = courseLessons
            .filter((l) => l.moduleId === m.id)
            .map((l) => lessonMap.get(l.id)!)
            .sort((a, b) => {
              const lesA = courseLessons.find((l) => l.id === a.lessonId);
              const lesB = courseLessons.find((l) => l.id === b.lessonId);
              const orderA = lesA?.sortOrder ?? 0;
              const orderB = lesB?.sortOrder ?? 0;
              if (orderA !== orderB) return orderA - orderB;
              return a.lessonTitle.localeCompare(b.lessonTitle, "fa");
            });

          const unmapped = unmappedModuleCounts.get(m.id) ?? {
            total: 0,
            easy: 0,
            med: 0,
            hard: 0,
          };

          let mQ = unmapped.total;
          let mEasy = unmapped.easy;
          let mMed = unmapped.med;
          let mHard = unmapped.hard;

          for (const l of modLessons) {
            mQ += l.questionCount;
            mEasy += l.easyCount;
            mMed += l.mediumCount;
            mHard += l.hardCount;
          }

          return {
            moduleId: m.id,
            moduleTitle: m.title,
            sortOrder: m.sortOrder ?? 0,
            questionCount: mQ,
            easyCount: mEasy,
            mediumCount: mMed,
            hardCount: mHard,
            lessons: modLessons,
          };
        });

        // Add modules derived from unmapped course-level topics
        for (const [key, val] of unmappedModuleCounts.entries()) {
          if (key.startsWith("course-topic-") && val.total > 0) {
            const topicName = key.replace("course-topic-", "");
            modulesResult.push({
              moduleId: `mod-${c.id}-${topicName}`,
              moduleTitle: topicName,
              sortOrder: 9999,
              questionCount: val.total,
              easyCount: val.easy,
              mediumCount: val.med,
              hardCount: val.hard,
              lessons: [
                {
                  lessonId: `lesson-${c.id}-${topicName}`,
                  lessonTitle: topicName,
                  questionCount: val.total,
                  easyCount: val.easy,
                  mediumCount: val.med,
                  hardCount: val.hard,
                },
              ],
            });
          }
        }

        const filteredModules: ModuleSummary[] = modulesResult.filter((m) => m.questionCount > 0);

        let cQ = 0, cEasy = 0, cMed = 0, cHard = 0;
        for (const m of filteredModules) {
          cQ += m.questionCount;
          cEasy += m.easyCount;
          cMed += m.mediumCount;
          cHard += m.hardCount;

          legacySections.push({
            id: m.moduleId,
            title: m.moduleTitle,
            topic: m.moduleTitle,
            questionCount: m.questionCount,
            easyCount: m.easyCount,
            mediumCount: m.mediumCount,
            hardCount: m.hardCount,
            chapters: m.lessons.map((l) => ({
              id: l.lessonId,
              title: l.lessonTitle,
              topic: l.lessonTitle,
              questionCount: l.questionCount,
              easyCount: l.easyCount,
              mediumCount: l.mediumCount,
              hardCount: l.hardCount,
            })),
          });
        }

        if (cQ > 0 && filteredModules.length > 0) {
          catalogCourses.push({
            courseId: c.id,
            courseTitle: c.name,
            questionCount: cQ,
            easyCount: cEasy,
            mediumCount: cMed,
            hardCount: cHard,
            modules: filteredModules,
          });
        }
      }

      // Fallback for questions unassigned to any course/module: group by actual topic title (never placeholder titles)
      const unassignedQuestions = questionAggregates.filter(
        (_, idx) => !processedIndices.has(idx),
      );
      if (unassignedQuestions.length > 0) {
        const topicGroupMap = new Map<
          string,
          { title: string; count: number; easy: number; med: number; hard: number }
        >();
        for (const q of unassignedQuestions) {
          const tName = q.topic || "مباحث آموزشی";
          if (!topicGroupMap.has(tName)) {
            topicGroupMap.set(tName, { title: tName, count: 0, easy: 0, med: 0, hard: 0 });
          }
          const tObj = topicGroupMap.get(tName)!;
          tObj.count += q.questionCount;
          const diff = (q.difficulty || "medium").toLowerCase();
          if (diff === "easy" || diff === "آسان") tObj.easy += q.questionCount;
          else if (diff === "hard" || diff === "سخت") tObj.hard += q.questionCount;
          else tObj.med += q.questionCount;
        }

        for (const [tName, tObj] of topicGroupMap.entries()) {
          const modId = `mod-top-${tName}`;
          const lesId = `lesson-top-${tName}`;
          const orphanModule: ModuleSummary = {
            moduleId: modId,
            moduleTitle: tName,
            questionCount: tObj.count,
            easyCount: tObj.easy,
            mediumCount: tObj.med,
            hardCount: tObj.hard,
            lessons: [
              {
                lessonId: lesId,
                lessonTitle: tName,
                questionCount: tObj.count,
                easyCount: tObj.easy,
                mediumCount: tObj.med,
                hardCount: tObj.hard,
              },
            ],
          };

          catalogCourses.push({
            courseId: `course-top-${tName}`,
            courseTitle: tName,
            questionCount: tObj.count,
            easyCount: tObj.easy,
            mediumCount: tObj.med,
            hardCount: tObj.hard,
            modules: [orphanModule],
          });

          legacySections.push({
            id: modId,
            title: tName,
            topic: tName,
            questionCount: tObj.count,
            easyCount: tObj.easy,
            mediumCount: tObj.med,
            hardCount: tObj.hard,
            chapters: [
              {
                id: lesId,
                title: tName,
                topic: tName,
                questionCount: tObj.count,
                easyCount: tObj.easy,
                mediumCount: tObj.med,
                hardCount: tObj.hard,
              },
            ],
          });
        }
      }

      topicsFlatList = [];
      for (const s of legacySections) {
        for (const ch of s.chapters) {
          topicsFlatList.push({
            topic: ch.topic,
            title: ch.title,
            questionCount: ch.questionCount,
            easyCount: ch.easyCount,
            mediumCount: ch.mediumCount,
            hardCount: ch.hardCount,
          });
        }
      }

      this.topicSummaryCache.set(cacheKey, {
        timestamp: now,
        data: {
          catalogCourses,
          legacySections,
          topicsFlatList,
        },
      });
    }

    const accessSnapshot = this.entitlementService
      ? await this.entitlementService.createAccessSnapshot(actor)
      : null;

    const coursesResult: CourseSummary[] = await Promise.all(
      catalogCourses.map(async (c) => {
        let hasAccess = true;
        if (this.entitlementService && accessSnapshot) {
          if (c.courseId.startsWith("course-top-")) {
            hasAccess = Boolean(
              actor.role === "platform_admin" ||
              actor.role === "organization_admin" ||
              accessSnapshot?.hasActiveSubscription,
            );
          } else {
            const access = await this.entitlementService.checkAccess(
              actor,
              {
                userId: actor.userId,
                resourceType: "course",
                resourceId: c.courseId,
              },
              accessSnapshot,
            );
            hasAccess = access.granted;
          }
        }
        return {
          ...c,
          hasAccess,
        };
      }),
    );

    const canonicalOrder: readonly string[] = CANONICAL_COURSES;
    coursesResult.sort((a, b) => {
      // 1. Accessible courses first
      if (a.hasAccess !== b.hasAccess) {
        return a.hasAccess ? -1 : 1;
      }
      // 2. Canonical curriculum order
      const idxA = canonicalOrder.indexOf(a.courseTitle);
      const idxB = canonicalOrder.indexOf(b.courseTitle);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.courseTitle.localeCompare(b.courseTitle, "fa");
    });

    return {
      courses: coursesResult,
      sections: legacySections,
      topics: topicsFlatList,
    };
  }

  /**
   * Batch resolves lesson, chapter (module), and course hierarchy context for quiz questions.
   * Completely avoids N+1 queries by executing at most 3 batch queries (lessons, modules, courses).
   */
  async resolveQuestionHierarchyContext<
    T extends {
      lessonId?: LessonId | null;
      lesson?: QuestionLessonInfo | null;
      chapter?: QuestionChapterInfo | null;
      course?: QuestionCourseInfo | null;
    },
  >(questions: T[]): Promise<T[]> {
    if (!questions || questions.length === 0) return [];

    const lessonIds = Array.from(
      new Set(
        questions
          .map((q) => q.lessonId)
          .filter((id): id is LessonId => typeof id === "string" && id.trim().length > 0),
      ),
    );

    const lessonMap = new Map<string, LessonRecord>();
    const moduleMap = new Map<string, ModuleRecord>();
    const courseMap = new Map<string, CourseRecord>();

    if (lessonIds.length > 0 && this.lessonStore) {
      const fetchedLessons = this.lessonStore.listByIds
        ? await this.lessonStore.listByIds(lessonIds)
        : (
            await Promise.all(
              lessonIds.map((id) => this.lessonStore.findById(id).catch(() => undefined)),
            )
          ).filter((l): l is LessonRecord => l != null);

      for (const les of fetchedLessons) {
        if (les) lessonMap.set(les.id, les);
      }

      const moduleIds = Array.from(
        new Set(
          fetchedLessons
            .map((l) => l.moduleId)
            .filter((id): id is ModuleId => typeof id === "string" && id.trim().length > 0),
        ),
      );

      if (moduleIds.length > 0 && this.moduleStore) {
        const fetchedModules = this.moduleStore.listByIds
          ? await this.moduleStore.listByIds(moduleIds)
          : (
              await Promise.all(
                moduleIds.map((id) => this.moduleStore.findById(id).catch(() => undefined)),
              )
            ).filter((m): m is ModuleRecord => m != null);

        for (const mod of fetchedModules) {
          if (mod) moduleMap.set(mod.id, mod);
        }

        const courseIds = Array.from(
          new Set(
            fetchedModules
              .map((m) => m.courseId)
              .filter((id): id is CourseId => typeof id === "string" && id.trim().length > 0),
          ),
        );

        if (courseIds.length > 0 && this.courseStore) {
          const fetchedCourses = (
            await Promise.all(
              courseIds.map((id) => this.courseStore!.findById(id).catch(() => undefined)),
            )
          ).filter((c): c is CourseRecord => c != null);

          for (const crs of fetchedCourses) {
            if (crs) courseMap.set(crs.id, crs);
          }
        }
      }
    }

    return questions.map((q) => {
      const les = q.lessonId ? lessonMap.get(q.lessonId) : undefined;
      const mod = les?.moduleId ? moduleMap.get(les.moduleId) : undefined;
      const crs = mod?.courseId ? courseMap.get(mod.courseId) : undefined;

      const lessonInfo: QuestionLessonInfo | null = les
        ? { id: les.id, title: les.title }
        : (q.lesson ?? null);
      const chapterInfo: QuestionChapterInfo | null = mod
        ? { id: mod.id, title: mod.title }
        : (q.chapter ?? null);
      const courseInfo: QuestionCourseInfo | null = crs
        ? { id: crs.id, title: (crs as { title?: string }).title || crs.name }
        : (q.course ?? null);

      return {
        ...q,
        lesson: lessonInfo,
        chapter: chapterInfo,
        course: courseInfo,
      };
    });
  }

  /**
   * Resolve hierarchical Course -> Module coverage from selected exam questions.
   * Derives exact courses and modules from question provenance (lessonId, quizId, documentId).
   * Ensures only courses and modules with questionCount >= 1 are included.
   * Strictly suppresses any Lesson IDs, Lesson titles, or internal UUIDs from display titles.
   */
  async resolveExamCoverage(
    questions: QuizQuestionRecord[],
    organizationId?: OrganizationId,
  ): Promise<ExamCoverageCourse[]> {
    if (!questions || questions.length === 0) {
      return [];
    }

    const quizIds = Array.from(new Set(questions.map((q) => q.quizId).filter(Boolean)));
    const lessonIds = Array.from(
      new Set(questions.map((q) => q.lessonId).filter(Boolean)),
    ) as LessonId[];

    const allQuizzes =
      this.quizStore && organizationId
        ? await this.quizStore.listByOrganization(organizationId, this.systemOrganizationId).catch(() => [])
        : [];
    const quizMap = new Map(allQuizzes.map((q) => [q.id, q]));

    for (const qzId of quizIds) {
      if (!quizMap.has(qzId) && this.quizStore) {
        const qz = await this.quizStore
          .findByIdForOrganization(qzId, organizationId, this.systemOrganizationId)
          .catch(() => undefined);
        if (qz) quizMap.set(qz.id, qz);
      }
    }

    const lessonMap = new Map<string, LessonRecord>();
    const moduleIds = new Set<ModuleId>();

    for (const lesId of lessonIds) {
      if (this.lessonStore) {
        const les = await this.lessonStore.findById(lesId).catch(() => undefined);
        if (les) {
          lessonMap.set(les.id, les);
          if (les.moduleId) moduleIds.add(les.moduleId as ModuleId);
        }
      }
    }

    for (const qz of quizMap.values()) {
      if (qz.documentId && this.moduleStore) {
        const mod = await this.moduleStore.findByDocument(qz.documentId).catch(() => undefined);
        if (mod) moduleIds.add(mod.id);
      }
    }

    const moduleMap = new Map<string, ModuleRecord>();
    const courseIds = new Set<CourseId>();

    for (const modId of moduleIds) {
      if (this.moduleStore) {
        const mod = await this.moduleStore.findById(modId).catch(() => undefined);
        if (mod) {
          moduleMap.set(mod.id, mod);
          if (mod.courseId) courseIds.add(mod.courseId as CourseId);
        }
      }
    }

    for (const qz of quizMap.values()) {
      if (qz.courseId) {
        courseIds.add(qz.courseId as CourseId);
      }
    }

    const courseMap = new Map<string, CourseRecord>();
    for (const cId of courseIds) {
      if (this.courseStore) {
        const course = await this.courseStore.findById(cId).catch(() => undefined);
        if (course) {
          courseMap.set(course.id, course);
        }
      }
    }

    type ResolvedModuleEntry = {
      id: string;
      title: string;
      sortOrder: number;
      questionCount: number;
    };
    type ResolvedCourseEntry = {
      id: string;
      title: string;
      sortOrder: number;
      questionCount: number;
      modules: Map<string, ResolvedModuleEntry>;
    };

    const courseEntries = new Map<string, ResolvedCourseEntry>();

    for (const q of questions) {
      let resolvedModule: ModuleRecord | undefined;
      let resolvedCourse: CourseRecord | undefined;

      if (q.lessonId && lessonMap.has(q.lessonId)) {
        const les = lessonMap.get(q.lessonId)!;
        if (les.moduleId && moduleMap.has(les.moduleId)) {
          resolvedModule = moduleMap.get(les.moduleId);
        }
      }

      const parentQuiz = quizMap.get(q.quizId);

      if (!resolvedModule && parentQuiz?.documentId) {
        for (const m of moduleMap.values()) {
          if (m.documentId === parentQuiz.documentId) {
            resolvedModule = m;
            break;
          }
        }
      }

      if (resolvedModule?.courseId && courseMap.has(resolvedModule.courseId)) {
        resolvedCourse = courseMap.get(resolvedModule.courseId);
      } else if (parentQuiz?.courseId && courseMap.has(parentQuiz.courseId)) {
        resolvedCourse = courseMap.get(parentQuiz.courseId);
      }

      if (resolvedCourse && !resolvedModule && this.moduleStore) {
        const cModules = await this.moduleStore.listByCourse(resolvedCourse.id as CourseId).catch(() => []);
        if (q.topic) {
          resolvedModule = cModules.find((m) => m.title === q.topic);
        }
        if (!resolvedModule && cModules.length > 0) {
          resolvedModule = cModules[0];
        }
      }

      const rawCourseTitle = (resolvedCourse as { title?: string })?.title || resolvedCourse?.name || parentQuiz?.topic || "آزمون جامع";
      const courseTitle = isInternalIdentifier(rawCourseTitle) ? "آزمون جامع" : rawCourseTitle;
      const courseId = resolvedCourse?.id || "course-default";

      let rawModuleTitle = resolvedModule?.title;
      if (!rawModuleTitle && q.topic && !isInternalIdentifier(q.topic) && !q.topic.includes("جلسه")) {
        rawModuleTitle = q.topic;
      }
      if (!rawModuleTitle) {
        rawModuleTitle = "مباحث آزمون";
      }
      const moduleTitle = isInternalIdentifier(rawModuleTitle) ? "مباحث آزمون" : rawModuleTitle;
      const moduleId = resolvedModule?.id || `mod-${moduleTitle}`;

      if (!courseEntries.has(courseId)) {
        courseEntries.set(courseId, {
          id: courseId,
          title: courseTitle,
          sortOrder: courseEntries.size,
          questionCount: 0,
          modules: new Map(),
        });
      }

      const cEntry = courseEntries.get(courseId)!;
      cEntry.questionCount += 1;

      if (!cEntry.modules.has(moduleId)) {
        cEntry.modules.set(moduleId, {
          id: moduleId,
          title: moduleTitle,
          sortOrder: resolvedModule?.sortOrder ?? cEntry.modules.size,
          questionCount: 0,
        });
      }

      const mEntry = cEntry.modules.get(moduleId)!;
      mEntry.questionCount += 1;
    }

    const result: ExamCoverageCourse[] = Array.from(courseEntries.values())
      .filter((c) => c.questionCount > 0)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title))
      .map((c) => ({
        id: c.id,
        title: c.title,
        questionCount: c.questionCount,
        modules: Array.from(c.modules.values())
          .filter((m) => m.questionCount > 0)
          .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title))
          .map((m) => ({
            id: m.id,
            title: m.title,
            questionCount: m.questionCount,
          })),
      }));

    return result;
  }

  /**
   * Start a custom-configured exam attempt.
   * Resolves selected Module/Lesson IDs and topics, filters Questions by difficulty,
   * validates available count, and persists the snapshot to DB.
   */
  async startConfiguredExamAttempt(
    actor: Actor,
    organizationId: OrganizationId,
    input: {
      sections?: string[];
      chapters?: string[];
      topics?: string[];
      questionCount?: number;
      difficulty?: string;
    },
  ) {
    await this.authorizeQuizAttempt(actor, organizationId);

    if (input.questionCount !== undefined) {
      const qCount = Number(input.questionCount);
      if (!Number.isInteger(qCount) || qCount <= 0) {
        throw new DomainError("bad_request", "تعداد سؤالات باید یک عدد صحیح مثبت باشد.");
      }
    }

    const VALID_DIFFICULTIES = new Set(["easy", "medium", "hard", "all", "آسان", "متوسط", "سخت"]);
    if (input.difficulty !== undefined) {
      const diffStr = typeof input.difficulty === "string" ? input.difficulty.trim().toLowerCase() : "";
      if (!diffStr || !VALID_DIFFICULTIES.has(diffStr)) {
        throw new DomainError("bad_request", "سطح دشواری نامعتبر است. مقادیر مجاز: easy, medium, hard, all");
      }
    }

    const requestedCount = input.questionCount ?? 10;
    const difficulty = input.difficulty ?? "medium";

    const rawSelection = [
      ...(input.chapters ?? []),
      ...(input.sections ?? []),
      ...(input.topics ?? []),
    ].filter(Boolean);

    // 1. Internal selection primitives for query, filtering, and database lookup
    const selectedLessonIds = new Set<string>();
    const selectedDocumentIds = new Set<string>();
    const selectedModuleIds = new Set<string>();
    const selectedCourseIds = new Set<string>();

    // 2. Candidate keywords/topics for question matching
    const freeTextTopics = new Set<string>();
    const matchTopics = new Set<string>();

    // 3. Clean, human-readable display titles for UI/attempt presentation (preserving order)
    const displayTitles = new Set<string>();

    for (const rawItem of rawSelection) {
      const item = typeof rawItem === "string" ? rawItem.trim() : String(rawItem).trim();
      if (!item) continue;
      const isId = isInternalIdentifier(item);

      // A. Try resolving as Lesson
      if (this.lessonStore) {
        const lesson = await this.lessonStore.findById(item as LessonId).catch(() => undefined);
        if (lesson) {
          selectedLessonIds.add(lesson.id);
          matchTopics.add(lesson.title);
          if (lesson.title && !isInternalIdentifier(lesson.title)) {
            displayTitles.add(lesson.title);
          }
          continue;
        }
      }

      // B. Try resolving as Module
      if (this.moduleStore) {
        const mod = await this.moduleStore.findById(item as ModuleId).catch(() => undefined);
        if (mod) {
          selectedModuleIds.add(mod.id);
          if (mod.documentId) {
            selectedDocumentIds.add(mod.documentId);
          }
          matchTopics.add(mod.title);
          if (mod.title && !isInternalIdentifier(mod.title)) {
            displayTitles.add(mod.title);
          }
          if (this.lessonStore) {
            const lessons = await this.lessonStore.listByModule(mod.id).catch(() => []);
            for (const l of lessons) {
              selectedLessonIds.add(l.id);
              matchTopics.add(l.title);
            }
          }
          continue;
        }
      }

      // C. Try resolving as Course
      if (this.courseStore) {
        const course =
          (await this.courseStore.findById(item as CourseId).catch(() => undefined)) ||
          (await this.courseStore.findByIdForUser(item as CourseId, actor.userId, this.systemOrganizationId).catch(() => undefined));
        if (course) {
          selectedCourseIds.add(course.id);
          const courseTitle = (course as { title?: string }).title || course.name;
          if (courseTitle) {
            matchTopics.add(courseTitle);
            if (!isInternalIdentifier(courseTitle)) {
              displayTitles.add(courseTitle);
            }
          }
          // Expand course modules and lessons for question selection
          if (this.moduleStore) {
            const courseModules = await this.moduleStore.listByCourse(course.id).catch(() => []);
            for (const mod of courseModules) {
              selectedModuleIds.add(mod.id);
              if (mod.documentId) {
                selectedDocumentIds.add(mod.documentId);
              }
              matchTopics.add(mod.title);
              if (this.lessonStore) {
                const lessons = await this.lessonStore.listByModule(mod.id).catch(() => []);
                for (const l of lessons) {
                  selectedLessonIds.add(l.id);
                  matchTopics.add(l.title);
                }
              }
            }
          }
          continue;
        }
      }

      // D. If not resolved as an entity in database:
      // If it is NOT an internal ID/UUID, it is a human-readable topic name passed directly (e.g. "Pharmacology")
      if (!isId) {
        freeTextTopics.add(item);
        matchTopics.add(item);
        displayTitles.add(item);
      }
    }

    // Enforce access control: user must have active access (subscription, course purchase, admin/creator)
    // to all selected courses / modules to start a free practice exam attempt.
    if (this.entitlementService) {
      const accessSnapshot = await this.entitlementService.createAccessSnapshot(actor);
      if (!accessSnapshot.hasActiveSubscription && actor.role !== "platform_admin") {
        const targetCourseIds = new Set<string>(selectedCourseIds);

        if (this.moduleStore && selectedModuleIds.size > 0) {
          for (const modId of selectedModuleIds) {
            const mRecord = await this.moduleStore.findById(modId as ModuleId).catch(() => undefined);
            if (mRecord?.courseId) {
              targetCourseIds.add(mRecord.courseId);
            }
          }
        }

        if (this.lessonStore && selectedLessonIds.size > 0) {
          for (const lesId of selectedLessonIds) {
            const lRecord = await this.lessonStore.findById(lesId as LessonId).catch(() => undefined);
            if (lRecord?.moduleId && this.moduleStore) {
              const mRecord = await this.moduleStore.findById(lRecord.moduleId).catch(() => undefined);
              if (mRecord?.courseId) {
                targetCourseIds.add(mRecord.courseId);
              }
            }
          }
        }

        if (targetCourseIds.size === 0 && rawSelection.length > 0) {
          // Check if any free text topic matches an inaccessible course in the organization
          if (this.courseStore) {
            const orgCourses = await this.courseStore.listByOrganization(organizationId, actor.userId, this.systemOrganizationId).catch(() => []);
            for (const c of orgCourses) {
              const cTitle = (c as { title?: string }).title || c.name;
              if (cTitle && (matchTopics.has(cTitle) || freeTextTopics.has(cTitle))) {
                targetCourseIds.add(c.id);
              }
            }
          }
        }

        // If targetCourseIds is still empty (e.g. empty selection or global pool request),
        // enforce access across all organization courses so unauthorized users cannot bypass course scope
        if (targetCourseIds.size === 0) {
          if (this.courseStore) {
            const orgCourses = await this.courseStore.listByOrganization(organizationId, actor.userId, this.systemOrganizationId).catch(() => []);
            for (const c of orgCourses) {
              targetCourseIds.add(c.id);
            }
          }
        }

        if (targetCourseIds.size > 0) {
          for (const cId of targetCourseIds) {
            const access = await this.entitlementService.checkAccess(actor, {
              userId: actor.userId,
              resourceType: "course",
              resourceId: cId,
            }, accessSnapshot);
            if (!access.granted) {
              throw new DomainError(
                "forbidden",
                "برای شرکت در آزمون این دوره نیاز به اشتراک فعال یا خرید آزمون ویژه دارید.",
              );
            }
          }
        } else {
          throw new DomainError(
            "forbidden",
            "برای شرکت در آزمون این دوره نیاز به اشتراک فعال یا خرید آزمون ویژه دارید.",
          );
        }
      }
    }

    // Fetch candidate questions from DB
    const allQuestions = await this.quizQuestionStore.listByFilter({
      organizationId,
      systemOrganizationId: this.systemOrganizationId,
      difficulty: "all",
    });

    const allQuizzes = this.quizStore
      ? await this.quizStore.listByOrganization(organizationId, this.systemOrganizationId)
      : [];
    const quizMap = new Map(allQuizzes.map((q) => [q.id, q]));

    const hasHierarchySelection =
      selectedLessonIds.size > 0 ||
      selectedModuleIds.size > 0 ||
      selectedCourseIds.size > 0 ||
      selectedDocumentIds.size > 0;

    const matchesSelection = (q: QuizQuestionRecord): boolean => {
      // If no selection criteria were specified at all, all questions are candidates
      if (rawSelection.length === 0) return true;

      const parentQuiz = quizMap.get(q.quizId);

      // 1. If explicit hierarchy entities (Lessons, Modules, Courses, Documents) were selected:
      if (hasHierarchySelection) {
        // If question is explicitly assigned to a lesson:
        if (q.lessonId) {
          if (selectedLessonIds.has(q.lessonId)) return true;
          // If the question's lesson is NOT in selectedLessonIds, check if free-text topic matches
          if (freeTextTopics.size > 0 && q.topic) {
            if (freeTextTopics.has(q.topic)) return true;
            for (const ft of freeTextTopics) {
              if (ft.length >= 3 && (q.topic.includes(ft) || ft.includes(q.topic))) return true;
            }
          }
          return false;
        }

        // If question is NOT assigned to a lesson (e.g. quiz-level question without lessonId):
        if (parentQuiz) {
          if (parentQuiz.courseId && selectedCourseIds.has(parentQuiz.courseId)) return true;
          if (parentQuiz.documentId && selectedDocumentIds.has(parentQuiz.documentId)) return true;
        }

        if (q.topic) {
          if (matchTopics.has(q.topic)) return true;
          for (const t of matchTopics) {
            if (t.length >= 3 && (q.topic.includes(t) || t.includes(q.topic))) return true;
          }
        }

        if (freeTextTopics.size > 0 && parentQuiz) {
          if (parentQuiz.topic && freeTextTopics.has(parentQuiz.topic)) return true;
          if (parentQuiz.title && freeTextTopics.has(parentQuiz.title)) return true;
          for (const ft of freeTextTopics) {
            if (ft.length >= 3) {
              if (parentQuiz.topic && (parentQuiz.topic.includes(ft) || ft.includes(parentQuiz.topic))) return true;
              if (parentQuiz.title && (parentQuiz.title.includes(ft) || ft.includes(parentQuiz.title))) return true;
            }
          }
        }

        return false;
      }

      // 2. If ONLY free-text topics were selected (no hierarchy entity IDs):
      if (freeTextTopics.size > 0) {
        if (q.topic) {
          if (freeTextTopics.has(q.topic)) return true;
          for (const ft of freeTextTopics) {
            if (ft.length >= 3 && (q.topic.includes(ft) || ft.includes(q.topic))) return true;
          }
        }
        if (parentQuiz) {
          if (parentQuiz.topic && freeTextTopics.has(parentQuiz.topic)) return true;
          if (parentQuiz.title && freeTextTopics.has(parentQuiz.title)) return true;
          for (const ft of freeTextTopics) {
            if (ft.length >= 3) {
              if (parentQuiz.topic && (parentQuiz.topic.includes(ft) || ft.includes(parentQuiz.topic))) return true;
              if (parentQuiz.title && (parentQuiz.title.includes(ft) || ft.includes(parentQuiz.title))) return true;
            }
          }
        }
        return false;
      }

      return false;
    };

    const matchesDifficulty = (q: QuizQuestionRecord): boolean => {
      if (difficulty === "all") return true;
      const qDiff = (q.difficulty || "medium").toLowerCase();
      const reqDiff = difficulty.toLowerCase();
      return qDiff === reqDiff || qDiff === (reqDiff === "easy" ? "آسان" : reqDiff === "hard" ? "سخت" : "متوسط");
    };

    const matchingQuestions = allQuestions.filter(
      (q) => matchesDifficulty(q) && matchesSelection(q),
    );

    let candidateQuestions = matchingQuestions;
    if (candidateQuestions.length < requestedCount && difficulty !== "all") {
      const relaxedQuestions = allQuestions.filter((q) => matchesSelection(q));
      if (relaxedQuestions.length >= candidateQuestions.length) {
        candidateQuestions = relaxedQuestions;
      }
    }

    // Defense-in-depth: For users without global access, filter candidate questions to strictly authorized courses
    if (this.entitlementService) {
      const accessSnapshot = await this.entitlementService.createAccessSnapshot(actor);
      if (!accessSnapshot.hasActiveSubscription && actor.role !== "platform_admin") {
        const enrichedCandidates = await this.resolveQuestionHierarchyContext(candidateQuestions);
        const authorizedCandidates: typeof candidateQuestions = [];
        for (let i = 0; i < candidateQuestions.length; i++) {
          const eq = enrichedCandidates[i];
          const courseId = eq?.course?.id;
          if (courseId) {
            const access = await this.entitlementService.checkAccess(actor, {
              userId: actor.userId,
              resourceType: "course",
              resourceId: courseId,
            }, accessSnapshot);
            if (access.granted) {
              authorizedCandidates.push(candidateQuestions[i]);
            }
          }
        }
        candidateQuestions = authorizedCandidates;
      }
    }

    if (candidateQuestions.length < requestedCount) {
      throw new DomainError(
        "bad_request",
        `فقط ${candidateQuestions.length} سؤال برای سرفصل‌ها و سطح دشواری انتخاب‌شده در دسترس است. حداقل تعداد درخواستی (${requestedCount}) تأمین نمی‌شود.`,
      );
    }

    // Shuffle & snapshot exact question IDs for this attempt
    const shuffled = [...candidateQuestions].sort(() => Math.random() - 0.5);
    const selectedQuestions = shuffled.slice(0, requestedCount);
    const questionIds = selectedQuestions.map((q) => q.id);

    // Enrich questions with lesson, chapter, course hierarchy
    const enrichedQuestions = await this.resolveQuestionHierarchyContext(selectedQuestions);

    const attemptId = randomUUID() as QuizAttemptId;
    const now = new Date().toISOString();

    // Derive structured Course -> Module coverage strictly from selected questions
    const coverage = await this.resolveExamCoverage(selectedQuestions, organizationId);
    const courseTitles = coverage.map((c) => c.title).filter((t) => t && !isInternalIdentifier(t));
    const safeTopic = courseTitles.length > 0 ? buildSafeAttemptTopic(courseTitles, 250) : "آزمون جامع";

    const attempt: QuizAttemptRecord = {
      id: attemptId,
      quizId: null,
      userId: actor.userId,
      score: 0,
      answers: {},
      questionIds,
      questionSnapshot: enrichedQuestions,
      topic: safeTopic,
      difficulty,
      status: "in_progress",
      startedAt: now,
      completedAt: null,
    };

    await this.quizAttemptStore.create(attempt);

    // Security: return questions with correctAnswer and explanation hidden during attempt
    const sanitizedQuestions = enrichedQuestions.map(
      ({ correctAnswer: _correctAnswer, explanation: _explanation, ...q }) => q,
    );

    return {
      attemptId,
      topic: safeTopic,
      topics: courseTitles.length > 0 ? courseTitles : ["آزمون جامع"],
      difficulty,
      requestedCount,
      questions: sanitizedQuestions,
      coverage,
      startedAt: now,
    };
  }

  /**
   * Helper to resolve all questions in question bank that match an item criteria:
   * topic, moduleId/moduleIds, lessonId/lessonIds, courseId/courseIds, difficulty.
   */
  async resolveCandidateQuestionsForPool(
    organizationId: OrganizationId,
    item: {
      topic?: string;
      moduleId?: string;
      moduleIds?: string[];
      lessonId?: string;
      lessonIds?: string[];
      courseId?: string;
      courseIds?: string[];
      difficulty?: string;
    },
    allQuestionsCache?: QuizQuestionRecord[],
    allQuizzesCache?: QuizRecord[],
  ): Promise<QuizQuestionRecord[]> {
    const allQuestions =
      allQuestionsCache ??
      (await this.quizQuestionStore.listByFilter({
        organizationId,
        systemOrganizationId: this.systemOrganizationId,
        difficulty: "all",
      }));

    const allQuizzes =
      allQuizzesCache ??
      (this.quizStore
        ? await this.quizStore.listByOrganization(
            organizationId,
            this.systemOrganizationId,
          )
        : []);
    const quizMap = new Map(allQuizzes.map((q) => [q.id, q]));

    const targetLessonIds = new Set<string>();
    if (item.lessonId) {
      targetLessonIds.add(item.lessonId);
    }
    if (item.lessonIds) {
      for (const lId of item.lessonIds) {
        if (lId) targetLessonIds.add(lId);
      }
    }

    const effectiveModuleIds = new Set<string>();
    if (item.moduleId) effectiveModuleIds.add(item.moduleId);
    if (item.moduleIds) {
      for (const mId of item.moduleIds) {
        if (mId) effectiveModuleIds.add(mId);
      }
    }

    const targetModuleDocumentIds = new Set<string>();

    if (effectiveModuleIds.size > 0 && this.lessonStore) {
      for (const modId of effectiveModuleIds) {
        const modLessons = await this.lessonStore
          .listByModule(modId as ModuleId)
          .catch(() => []);
        for (const l of modLessons) targetLessonIds.add(l.id);
      }
    }
    if (effectiveModuleIds.size > 0 && this.moduleStore) {
      for (const modId of effectiveModuleIds) {
        const mod = await this.moduleStore
          .findById(modId as ModuleId)
          .catch(() => null);
        if (mod?.documentId) {
          targetModuleDocumentIds.add(mod.documentId);
        }
      }
    }

    const effectiveCourseIds = new Set<string>();
    if (item.courseId) effectiveCourseIds.add(item.courseId);
    if (item.courseIds) {
      for (const cId of item.courseIds) {
        if (cId) effectiveCourseIds.add(cId);
      }
    }

    if (
      effectiveCourseIds.size > 0 &&
      effectiveModuleIds.size === 0 &&
      !item.lessonId &&
      !item.lessonIds?.length &&
      this.moduleStore &&
      this.lessonStore
    ) {
      for (const cId of effectiveCourseIds) {
        const courseModules = await this.moduleStore
          .listByCourse(cId as CourseId)
          .catch(() => []);
        for (const m of courseModules) {
          const modLessons = await this.lessonStore
            .listByModule(m.id)
            .catch(() => []);
          for (const l of modLessons) targetLessonIds.add(l.id);
        }
      }
    }

    const normTopic = item.topic ? item.topic.trim().toLowerCase() : "";
    const requestedDiff =
      item.difficulty && item.difficulty !== "all"
        ? item.difficulty.toLowerCase()
        : null;

    return allQuestions.filter((q) => {
      if (requestedDiff) {
        const qDiff = (q.difficulty || "medium").toLowerCase();
        const matchesDiff =
          qDiff === requestedDiff ||
          qDiff ===
            (requestedDiff === "easy"
              ? "آسان"
              : requestedDiff === "hard"
                ? "سخت"
                : "متوسط");
        if (!matchesDiff) return false;
      }

      const hasScopeFilter =
        item.lessonId ||
        (item.lessonIds && item.lessonIds.length > 0) ||
        effectiveModuleIds.size > 0 ||
        effectiveCourseIds.size > 0;

      if (hasScopeFilter) {
        let matchesScope = false;
        if (q.lessonId && targetLessonIds.has(q.lessonId)) {
          matchesScope = true;
        } else {
          const parentQuiz = quizMap.get(q.quizId);
          if (parentQuiz) {
            if (
              effectiveModuleIds.size > 0 &&
              targetModuleDocumentIds.size > 0 &&
              parentQuiz.documentId &&
              targetModuleDocumentIds.has(parentQuiz.documentId)
            ) {
              matchesScope = true;
            } else if (
              effectiveCourseIds.size > 0 &&
              effectiveModuleIds.size === 0 &&
              !item.lessonId &&
              !item.lessonIds?.length &&
              parentQuiz.courseId &&
              effectiveCourseIds.has(parentQuiz.courseId)
            ) {
              matchesScope = true;
            }
          }
        }
        if (!matchesScope) {
          return false;
        }
        return true;
      }

      if (normTopic) {
        if (q.topic && q.topic.toLowerCase().includes(normTopic)) return true;
        const parentQuiz = quizMap.get(q.quizId);
        if (parentQuiz) {
          if (
            parentQuiz.topic &&
            parentQuiz.topic.toLowerCase().includes(normTopic)
          )
            return true;
          if (
            parentQuiz.title &&
            parentQuiz.title.toLowerCase().includes(normTopic)
          )
            return true;
        }
        if (q.question && q.question.toLowerCase().includes(normTopic))
          return true;
        return false;
      }

      return true;
    });
  }

  /**
   * Validate pool sufficiency for a proposed Special Exam blueprint.
   */
  async validateExamBlueprintPool(
    organizationId: OrganizationId,
    input: {
      questionCount: number;
      difficulty?: string;
      scope?: SpecialExamScope;
      blueprint?: ExamBlueprintItem[];
    },
  ): Promise<{
    isValid: boolean;
    totalRequired: number;
    totalAvailable: number;
    items: Array<{
      name: string;
      required: number;
      available: number;
      isSufficient: boolean;
    }>;
    errors: string[];
  }> {
    const allQuestions = await this.quizQuestionStore.listByFilter({
      organizationId,
      systemOrganizationId: this.systemOrganizationId,
      difficulty: "all",
    });
    const allQuizzes = this.quizStore
      ? await this.quizStore.listByOrganization(
          organizationId,
          this.systemOrganizationId,
        )
      : [];

    const blueprintItems: ExamBlueprintItem[] =
      input.blueprint && input.blueprint.length > 0
        ? input.blueprint
        : [
            {
              name: input.scope?.topics?.[0] || "کل مباحث",
              topic: input.scope?.topics?.[0],
              moduleId: input.scope?.moduleId,
              moduleIds: input.scope?.moduleIds || (input.scope?.moduleId ? [input.scope.moduleId] : undefined),
              lessonId: input.scope?.lessonId,
              lessonIds: input.scope?.lessonIds || (input.scope?.lessonId ? [input.scope.lessonId] : undefined),
              courseId: input.scope?.courseId,
              courseIds: input.scope?.courseIds || (input.scope?.courseId ? [input.scope.courseId] : undefined),
              difficulty: input.difficulty,
              count: input.questionCount,
            },
          ];

    const results: Array<{
      name: string;
      required: number;
      available: number;
      isSufficient: boolean;
    }> = [];
    const errors: string[] = [];

    const seenQuestionIds = new Set<string>();
    const totalRequired = input.questionCount;

    for (const item of blueprintItems) {
      const candidates = await this.resolveCandidateQuestionsForPool(
        organizationId,
        {
          topic: item.topic,
          moduleId: item.moduleId,
          moduleIds: item.moduleIds,
          lessonId: item.lessonId,
          lessonIds: item.lessonIds,
          courseId: item.courseId,
          courseIds: item.courseIds,
          difficulty: item.difficulty || input.difficulty,
        },
        allQuestions,
        allQuizzes,
      );

      for (const q of candidates) seenQuestionIds.add(q.id);

      const isSufficient = candidates.length >= item.count;
      if (!isSufficient) {
        errors.push(
          `تعداد سؤال کافی در بانک سؤال برای «${item.name || item.topic || "مبحث انتخاب‌شده"}» وجود ندارد (موجود: ${candidates.length}، موردنیاز: ${item.count}).`,
        );
      }

      results.push({
        name: item.name || item.topic || "مبحث",
        required: item.count,
        available: candidates.length,
        isSufficient,
      });
    }

    const blueprintSum = blueprintItems.reduce((acc, it) => acc + it.count, 0);
    if (blueprintSum !== totalRequired) {
      errors.push(
        `مجموع سؤالات Blueprint (${blueprintSum}) با تعداد سؤالات کل آزمون (${totalRequired}) مطابقت ندارد.`,
      );
    }

    const isValid = errors.length === 0;
    return {
      isValid,
      totalRequired,
      totalAvailable: seenQuestionIds.size,
      items: results,
      errors,
    };
  }

  /**
   * Create an isolated, frozen Exam Attempt from a Special Exam Product.
   * Performs dynamic randomized selection from Question Bank respecting blueprint quotas.
   * Idempotent per orderId.
   */
  async createSpecialExamAttempt(
    actor: Actor,
    organizationId: OrganizationId,
    product: ProductRecord,
    orderId: string,
    options?: { tx?: DbClient },
  ): Promise<{ attempt: QuizAttemptRecord; questions: QuizQuestionRecord[] }> {
    // 1. Idempotency Check: if attempt already exists for this orderId, return it directly
    const existingAttempts = await this.quizAttemptStore.listByUser(actor.userId);
    const existingAttempt = existingAttempts.find(
      (a) => (a.metrics as Record<string, unknown> | null)?.orderId === orderId,
    );
    if (existingAttempt) {
      const snapshot = Array.isArray(existingAttempt.questionSnapshot)
        ? (existingAttempt.questionSnapshot as QuizQuestionRecord[])
        : [];
      const enrichedSnapshot = await this.resolveQuestionHierarchyContext(snapshot);
      return { attempt: existingAttempt, questions: enrichedSnapshot };
    }

    const metadata = (product.metadata ?? {}) as SpecialExamMetadata;
    const questionCount = metadata.questionCount ?? 20;
    const difficulty = metadata.difficulty ?? "medium";

    const allQuestions = await this.quizQuestionStore.listByFilter({
      organizationId,
      systemOrganizationId: this.systemOrganizationId,
      difficulty: "all",
    });
    const allQuizzes = this.quizStore
      ? await this.quizStore.listByOrganization(
          organizationId,
          this.systemOrganizationId,
        )
      : [];

    const blueprintItems: ExamBlueprintItem[] =
      metadata.blueprint && metadata.blueprint.length > 0
        ? metadata.blueprint
        : [
            {
              name: metadata.scope?.topics?.[0] || product.title,
              topic: metadata.scope?.topics?.[0],
              moduleId: metadata.scope?.moduleId,
              moduleIds: metadata.scope?.moduleIds || (metadata.scope?.moduleId ? [metadata.scope.moduleId] : undefined),
              lessonId: metadata.scope?.lessonId,
              lessonIds: metadata.scope?.lessonIds || (metadata.scope?.lessonId ? [metadata.scope.lessonId] : undefined),
              courseId: metadata.scope?.courseId,
              courseIds: metadata.scope?.courseIds || (metadata.scope?.courseId ? [metadata.scope.courseId] : undefined),
              difficulty,
              count: questionCount,
            },
          ];

    const selectedQuestions: QuizQuestionRecord[] = [];
    const usedQuestionIds = new Set<string>();

    for (const item of blueprintItems) {
      const candidates = await this.resolveCandidateQuestionsForPool(
        organizationId,
        {
          topic: item.topic,
          moduleId: item.moduleId,
          moduleIds: item.moduleIds,
          lessonId: item.lessonId,
          lessonIds: item.lessonIds,
          courseId: item.courseId,
          courseIds: item.courseIds,
          difficulty: item.difficulty || difficulty,
        },
        allQuestions,
        allQuizzes,
      );

      const availablePool = candidates.filter((q) => !usedQuestionIds.has(q.id));
      if (availablePool.length < item.count) {
        throw new DomainError(
          "bad_request",
          `تعداد سؤال کافی در بانک سؤال برای «${item.name || item.topic || "مبحث انتخاب‌شده"}» وجود ندارد (موجود: ${availablePool.length}، موردنیاز: ${item.count}).`,
        );
      }

      // Dynamic Randomization: shuffle available pool
      const shuffled = [...availablePool].sort(() => Math.random() - 0.5);
      const picked = shuffled.slice(0, item.count);

      for (const q of picked) {
        usedQuestionIds.add(q.id);
        selectedQuestions.push(q);
      }
    }

    if (selectedQuestions.length !== questionCount) {
      throw new DomainError(
        "bad_request",
        `خطا در گزینش سؤالات: تعداد سؤالات انتخاب‌شده (${selectedQuestions.length}) با مشخصات آزمون (${questionCount}) همخوانی ندارد.`,
      );
    }

    const enrichedSelected = await this.resolveQuestionHierarchyContext(selectedQuestions);

    const attemptId = randomUUID() as QuizAttemptId;
    const now = new Date().toISOString();

    const attemptRecord: QuizAttemptRecord = {
      id: attemptId,
      quizId: null,
      userId: actor.userId,
      score: 0,
      answers: {},
      questionIds: enrichedSelected.map((q) => q.id),
      questionSnapshot: enrichedSelected, // Frozen forever!
      topic: product.title,
      difficulty,
      status: "in_progress",
      metrics: {
        isSpecialExam: true,
        productId: product.id,
        orderId,
        total: enrichedSelected.length,
      },
      startedAt: now,
      completedAt: null,
    };

    await this.quizAttemptStore.create(attemptRecord, options?.tx);
    return { attempt: attemptRecord, questions: enrichedSelected };
  }

  private async checkSpecialExamAccess(
    actor: Actor,
    attempt: QuizAttemptRecord | QuizAttemptSyncMeta,
    metrics: Record<string, unknown>,
  ): Promise<void> {
    if (!metrics.isSpecialExam || actor.role === "platform_admin") {
      return;
    }
    let hasEntitlement = false;
    if (this.entitlementService) {
      if (metrics.productId) {
        const access = await this.entitlementService.checkAccess(actor, {
          userId: actor.userId,
          resourceType: "special_exam",
          resourceId: metrics.productId as string,
        });
        hasEntitlement = access.granted;
      }
      if (!hasEntitlement) {
        const access = await this.entitlementService.checkAccess(actor, {
          userId: actor.userId,
          resourceType: "special_exam",
          resourceId: attempt.id,
        });
        hasEntitlement = access.granted;
      }
      if (!hasEntitlement && metrics.retakeOfAttemptId) {
        const accessRetake = await this.entitlementService.checkAccess(actor, {
          userId: actor.userId,
          resourceType: "special_exam",
          resourceId: metrics.retakeOfAttemptId as string,
        });
        hasEntitlement = accessRetake.granted;
      }
      if (!hasEntitlement && metrics.orderId) {
        const accessOrder = await this.entitlementService.checkAccess(actor, {
          userId: actor.userId,
          resourceType: "special_exam",
          resourceId: metrics.orderId as string,
        });
        hasEntitlement = accessOrder.granted;
      }
    }
    if (!hasEntitlement) {
      throw new DomainError(
        "forbidden",
        "دسترسی به این آزمون ویژه نیازمند خرید معتبر است.",
      );
    }
  }

  /**
   * Save user answers during an in-progress exam attempt.
   * Merges partial or full answers into the attempt record for real-time persistence and refresh resilience.
   */
  async saveExamAttemptAnswer(
    actor: Actor,
    organizationId: OrganizationId,
    attemptId: QuizAttemptId,
    inputAnswers: Array<{
      questionId: string;
      answer: unknown;
      revision?: number;
      clientUpdatedAt?: string;
    }>,
    elapsedSeconds?: number,
  ) {
    await this.authorizeQuizAttempt(actor, organizationId);

    const computeAnswerMutation = async (attempt: QuizAttemptSyncMeta | QuizAttemptRecord) => {
      if (attempt.userId !== actor.userId) {
        throw new DomainError("not_found", "Quiz attempt not found");
      }

      const metrics = (attempt.metrics ?? {}) as Record<string, unknown>;
      await this.checkSpecialExamAccess(actor, attempt, metrics);

      if (attempt.status === "completed" || attempt.completedAt != null) {
        throw new DomainError("bad_request", "امکان تغییر پاسخ‌های آزمون پایان‌یافته وجود ندارد.");
      }

      // Authoritative server-side time limit check
      const timeLimitMinutes =
        (typeof metrics.timeLimitMinutes === "number" ? metrics.timeLimitMinutes : null) ??
        (typeof metrics.durationMinutes === "number" ? metrics.durationMinutes : null);
      if (timeLimitMinutes && timeLimitMinutes > 0 && attempt.startedAt) {
        const startedAtMs = new Date(attempt.startedAt).getTime();
        // Allow 120s grace period for batch sync interval and clock skew
        const maxAllowedMs = startedAtMs + (timeLimitMinutes * 60 + 120) * 1000;
        if (Date.now() > maxAllowedMs) {
          throw new DomainError("bad_request", "مهلت شرکت در این آزمون به پایان رسیده است.");
        }
      }

      // Validate that questions belong to this exam attempt without transferring questionSnapshot
      let questionIds = attempt.questionIds;
      if (!questionIds || questionIds.length === 0) {
        // Safe fallback if legacy record did not have questionIds column populated
        const fullAttempt = await this.quizAttemptStore.findById(attemptId);
        const snapshot = fullAttempt?.questionSnapshot as Array<{ id: string }> | undefined;
        questionIds = (fullAttempt?.questionIds as string[] | undefined) || snapshot?.map((q) => q.id) || null;
      }
      const allowedQuestionIds = questionIds && questionIds.length > 0 ? new Set(questionIds) : null;

      const currentMeta = {
        ...((metrics.answersMeta as Record<string, number> | undefined) || {}),
      };
      const updatedAnswers = { ...((attempt.answers as Record<string, unknown>) || {}) };
      const acknowledged: Array<{ questionId: string; revision: number }> = [];

      for (const item of inputAnswers) {
        if (!item.questionId) continue;

        if (allowedQuestionIds && !allowedQuestionIds.has(item.questionId)) {
          throw new DomainError("bad_request", `سؤال ${item.questionId} متعلق به این آزمون نیست.`);
        }

        const existingRevision = currentMeta[item.questionId];
        const itemRevision =
          typeof item.revision === "number"
            ? item.revision
            : (existingRevision !== undefined ? existingRevision + 1 : 1);

        if (existingRevision !== undefined && itemRevision < existingRevision) {
          // Stale revision arriving after a newer revision:
          // Do NOT overwrite answer, but acknowledge the current higher revision so client knows server has newer
          acknowledged.push({ questionId: item.questionId, revision: existingRevision });
          continue;
        }

        // Newer or equal revision:
        updatedAnswers[item.questionId] = item.answer;
        currentMeta[item.questionId] = itemRevision;
        acknowledged.push({ questionId: item.questionId, revision: itemRevision });
      }

      const updatedMetrics: Record<string, unknown> = {
        ...metrics,
        answersMeta: currentMeta,
        ...(typeof elapsedSeconds === "number" && elapsedSeconds >= 0
          ? {
              elapsedSeconds: Math.max(
                typeof metrics.elapsedSeconds === "number" ? metrics.elapsedSeconds : 0,
                elapsedSeconds,
              ),
            }
          : {}),
      };

      return {
        answers: updatedAnswers,
        metrics: updatedMetrics,
        acknowledged,
      };
    };

    if (this.quizAttemptStore.saveAttemptAnswersAtomic) {
      const atomicResult = await this.quizAttemptStore.saveAttemptAnswersAtomic(
        attemptId,
        computeAnswerMutation,
      );
      if (!atomicResult) {
        throw new DomainError("not_found", "Quiz attempt not found");
      }
      return atomicResult;
    }

    const attempt = this.quizAttemptStore.findAttemptForAnswerSync
      ? await this.quizAttemptStore.findAttemptForAnswerSync(attemptId)
      : await this.quizAttemptStore.findById(attemptId);
    if (!attempt) {
      throw new DomainError("not_found", "Quiz attempt not found");
    }

    const mutation = await computeAnswerMutation(attempt);
    await this.quizAttemptStore.updateAnswersAndMetrics(
      attemptId,
      mutation.answers,
      mutation.metrics,
    );

    return {
      attemptId,
      answers: mutation.answers,
      acknowledged: mutation.acknowledged,
      elapsedSeconds: (mutation.metrics as { elapsedSeconds?: number }).elapsedSeconds,
    };
  }

  /**
   * Retake an exam from an existing attempt.
   * Creates a brand new, independent attempt in 'in_progress' status with a new UUID,
   * fresh timestamp, and empty answers, while preserving the previous attempt completely unmodified.
   */
  async retakeExamAttempt(
    actor: Actor,
    organizationId: OrganizationId,
    attemptId: QuizAttemptId,
  ) {
    await this.authorizeQuizAttempt(actor, organizationId);

    const previousAttempt = await this.quizAttemptStore.findById(attemptId);
    if (!previousAttempt || (previousAttempt.userId !== actor.userId && actor.role !== "platform_admin")) {
      throw new DomainError("not_found", "Quiz attempt not found");
    }

    const previousMetrics = ((previousAttempt.metrics ?? {}) as Record<string, unknown>);
    await this.checkSpecialExamAccess(actor, previousAttempt, previousMetrics);

    // Resolve questions from snapshot or question IDs or quiz
    let questions: QuizQuestionRecord[] = [];
    if (
      previousAttempt.questionSnapshot &&
      Array.isArray(previousAttempt.questionSnapshot) &&
      previousAttempt.questionSnapshot.length > 0
    ) {
      questions = [...(previousAttempt.questionSnapshot as QuizQuestionRecord[])];
    } else {
      const questionIds = (previousAttempt.questionIds as QuizQuestionId[]) || [];
      if (questionIds.length > 0) {
        questions = await this.quizQuestionStore.listByIds(questionIds);
      } else if (previousAttempt.quizId) {
        questions = await this.quizQuestionStore.listByQuiz(previousAttempt.quizId as QuizId);
      }
    }

    if (questions.length === 0) {
      throw new DomainError("not_found", "سؤالات آزمون مورد نظر یافت نشد.");
    }

    const enrichedQuestions = await this.resolveQuestionHierarchyContext(questions);
    const coverage = await this.resolveExamCoverage(questions, organizationId);
    const courseTitles = coverage.map((c) => c.title).filter((t) => t && !isInternalIdentifier(t));
    const safeTopic = previousAttempt.topic || (courseTitles.length > 0 ? buildSafeAttemptTopic(courseTitles, 250) : "آزمون جامع");
    const difficulty = previousAttempt.difficulty || "medium";

    const newAttemptId = randomUUID() as QuizAttemptId;
    const now = new Date().toISOString();

    // Clone metrics, preserving configuration (such as timeLimitMinutes, isSpecialExam, productId, orderId),
    // while resetting elapsedSeconds and tagging root retake reference
    const rootAttemptId = (previousMetrics.retakeOfAttemptId as string) || previousAttempt.id;
    const cleanMetrics = { ...previousMetrics };
    delete cleanMetrics.elapsedSeconds;
    const newMetrics: Record<string, unknown> = {
      ...cleanMetrics,
      retakeOfAttemptId: rootAttemptId,
      total: enrichedQuestions.length,
    };

    const newAttempt: QuizAttemptRecord = {
      id: newAttemptId,
      quizId: previousAttempt.quizId ?? null,
      userId: actor.userId,
      score: 0,
      answers: {},
      questionIds: enrichedQuestions.map((q) => q.id),
      questionSnapshot: enrichedQuestions,
      metrics: newMetrics,
      topic: safeTopic,
      difficulty,
      status: "in_progress",
      startedAt: now,
      completedAt: null,
    };

    await this.quizAttemptStore.create(newAttempt);

    // Security: sanitize questions for in-progress attempt (hide correctAnswer & explanation)
    const sanitizedQuestions = enrichedQuestions.map(
      ({ correctAnswer: _correctAnswer, explanation: _explanation, ...q }) => q,
    );

    return {
      attemptId: newAttemptId,
      topic: safeTopic,
      topics: courseTitles.length > 0 ? courseTitles : [safeTopic],
      difficulty,
      requestedCount: enrichedQuestions.length,
      questions: sanitizedQuestions,
      coverage,
      startedAt: now,
    };
  }

  /**
   * Retrieve an attempt and its locked question snapshot.
   * If in_progress, strips correctAnswer and explanation. If completed, returns full answers & explanations.
   * Resolves Course -> Module coverage hierarchy for active or completed attempt.
   */
  async getExamAttempt(
    actor: Actor,
    organizationId: OrganizationId,
    attemptId: QuizAttemptId,
  ) {
    await this.authorizeRead(actor, organizationId);
    const attempt = await this.quizAttemptStore.findById(attemptId);
    if (!attempt || (attempt.userId !== actor.userId && actor.role !== "platform_admin")) {
      throw new DomainError("not_found", "Quiz attempt not found");
    }

    const metrics = (attempt.metrics ?? {}) as Record<string, unknown>;
    await this.checkSpecialExamAccess(actor, attempt, metrics);

    let questions: QuizQuestionRecord[] = [];
    if (attempt.questionSnapshot && Array.isArray(attempt.questionSnapshot) && attempt.questionSnapshot.length > 0) {
      questions = attempt.questionSnapshot as QuizQuestionRecord[];
    } else {
      const questionIds = (attempt.questionIds as QuizQuestionId[]) || [];
      if (questionIds.length > 0) {
        questions = await this.quizQuestionStore.listByIds(questionIds);
      } else if (attempt.quizId) {
        questions = await this.quizQuestionStore.listByQuiz(attempt.quizId as QuizId);
      }
    }

    const enrichedQuestions = await this.resolveQuestionHierarchyContext(questions);

    const isCompleted = attempt.status === "completed" || attempt.completedAt != null;
    const coverage = await this.resolveExamCoverage(questions, organizationId);

    if (!isCompleted) {
      // In-progress: security mask correctAnswer and explanation
      const sanitizedQuestions = enrichedQuestions.map(
        ({ correctAnswer: _correctAnswer, explanation: _explanation, ...q }) => q,
      );
      return {
        attempt,
        questions: sanitizedQuestions,
        coverage,
        isCompleted: false,
      };
    }

    // Completed: return full questions with answers, explanations, and canonical evaluations
    const answersMap = (attempt.answers as Record<string, unknown>) || {};
    const questionResults: Record<string, QuestionEvaluationResult> = {};
    let correctCount = 0;
    let incorrectCount = 0;
    let unansweredCount = 0;
    let partialCount = 0;

    for (const q of enrichedQuestions) {
      const val = answersMap[q.id] ?? null;
      const evaluation = evaluateQuestionAnswer(val, q);
      questionResults[q.id] = evaluation;
      if (evaluation.status === "correct") correctCount++;
      else if (evaluation.status === "partial") partialCount++;
      else if (evaluation.status === "unanswered") unansweredCount++;
      else incorrectCount++;
    }

    return {
      attempt,
      questions: enrichedQuestions,
      answers: answersMap,
      questionResults,
      correct: correctCount,
      incorrect: incorrectCount,
      unanswered: unansweredCount,
      partial: partialCount,
      coverage,
      isCompleted: true,
    };
  }

  /**
   * Submit answers for a configured exam or quiz attempt.
   * Evaluates user answers against the locked attempt snapshot questions,
   * calculates score, updates attempt status to 'completed', and returns breakdown.
   */
  async submitConfiguredExamAttempt(
    actor: Actor,
    organizationId: OrganizationId,
    attemptId: QuizAttemptId,
    inputAnswers: Array<{ questionId: string; answer: unknown }>,
    elapsedSeconds?: number,
  ): Promise<QuizAttemptResult & { questions?: QuizQuestionRecord[]; questionResults?: Record<string, QuestionEvaluationResult> }> {
    await this.authorizeQuizAttempt(actor, organizationId);

    const attempt = await this.quizAttemptStore.findById(attemptId);
    if (!attempt || attempt.userId !== actor.userId) {
      throw new DomainError("not_found", "Quiz attempt not found");
    }

    const existingMetrics = (attempt.metrics ?? {}) as Record<string, unknown>;
    await this.checkSpecialExamAccess(actor, attempt, existingMetrics);

    let questions: QuizQuestionRecord[] = [];
    if (attempt.questionSnapshot && Array.isArray(attempt.questionSnapshot) && attempt.questionSnapshot.length > 0) {
      questions = attempt.questionSnapshot as QuizQuestionRecord[];
    } else {
      const questionIds = (attempt.questionIds as QuizQuestionId[]) || [];
      if (questionIds.length > 0) {
        questions = await this.quizQuestionStore.listByIds(questionIds);
      } else if (attempt.quizId) {
        questions = await this.quizQuestionStore.listByQuiz(attempt.quizId as QuizId);
      }
    }

    if (questions.length === 0) {
      throw new DomainError("unprocessable", "Quiz attempt has no questions");
    }

    if (attempt.status === "completed" || attempt.completedAt != null) {
      const enrichedQuestions = await this.resolveQuestionHierarchyContext(questions);
      const answersMap = (attempt.answers as Record<string, unknown>) || {};
      const questionResults: Record<string, QuestionEvaluationResult> = {};
      let correctCount = 0;
      let incorrectCount = 0;
      let unansweredCount = 0;
      let partialCount = 0;

      for (const q of enrichedQuestions) {
        const val = answersMap[q.id] ?? null;
        const evaluation = evaluateQuestionAnswer(val, q);
        questionResults[q.id] = evaluation;
        if (evaluation.status === "correct") correctCount++;
        else if (evaluation.status === "partial") partialCount++;
        else if (evaluation.status === "unanswered") unansweredCount++;
        else incorrectCount++;
      }

      return {
        attemptId: attempt.id,
        quizId: attempt.quizId || "configured-exam",
        score: attempt.score,
        correct: (existingMetrics.correct as number) ?? correctCount,
        incorrect: (existingMetrics.incorrect as number) ?? incorrectCount,
        unanswered: (existingMetrics.unanswered as number) ?? unansweredCount,
        partial: (existingMetrics.partial as number) ?? partialCount,
        total: questions.length,
        answers: answersMap,
        questionResults,
        completedAt: attempt.completedAt || new Date().toISOString(),
        questions: enrichedQuestions,
      };
    }

    let correctCount = 0;
    let incorrectCount = 0;
    let unansweredCount = 0;
    let partialCount = 0;
    let earnedPoints = 0;

    const answersMap: Record<string, unknown> = {};
    const questionResults: Record<string, QuestionEvaluationResult> = {};

    const existingAnswers = (attempt.answers as Record<string, unknown>) || {};
    for (const q of questions) {
      const studentAns = inputAnswers.find((a) => a.questionId === q.id);
      const val = studentAns !== undefined ? studentAns.answer : (existingAnswers[q.id] ?? null);
      answersMap[q.id] = val;

      const evaluation = evaluateQuestionAnswer(val, q);
      questionResults[q.id] = evaluation;

      if (evaluation.status === "correct") {
        correctCount++;
        earnedPoints += 1;
      } else if (evaluation.status === "partial") {
        partialCount++;
        earnedPoints += evaluation.scoreRatio;
      } else if (evaluation.status === "unanswered") {
        unansweredCount++;
      } else {
        incorrectCount++;
      }
    }

    const score = Math.round((earnedPoints / questions.length) * 100 * 100) / 100;
    const now = new Date().toISOString();

    const finalElapsedSeconds =
      typeof elapsedSeconds === "number" && elapsedSeconds >= 0
        ? Math.max(
            typeof existingMetrics.elapsedSeconds === "number" ? existingMetrics.elapsedSeconds : 0,
            elapsedSeconds,
          )
        : existingMetrics.elapsedSeconds;

    const metrics = {
      ...existingMetrics,
      ...(typeof finalElapsedSeconds === "number" ? { elapsedSeconds: finalElapsedSeconds } : {}),
      correct: correctCount,
      incorrect: incorrectCount,
      unanswered: unansweredCount,
      partial: partialCount,
      total: questions.length,
    };

    const updatedAttempt: QuizAttemptRecord = {
      ...attempt,
      score,
      answers: answersMap,
      questionSnapshot: questions,
      metrics,
      status: "completed",
      completedAt: now,
    };

    await this.quizAttemptStore.update(updatedAttempt);

    if (this.auditService && attempt.quizId) {
      await this.auditService.emit([
        auditQuizAttempted(actor.userId, organizationId, attempt.quizId as QuizId, {
          courseId: "configured-exam" as CourseId,
          attemptId: attempt.id,
          score,
          correct: correctCount,
          total: questions.length,
        }),
      ]);
    }

    const enrichedQuestions = await this.resolveQuestionHierarchyContext(questions);

    return {
      attemptId: attempt.id,
      quizId: attempt.quizId || "configured-exam",
      score,
      correct: correctCount,
      incorrect: incorrectCount,
      unanswered: unansweredCount,
      partial: partialCount,
      total: questions.length,
      answers: answersMap,
      questionResults,
      completedAt: now,
      questions: enrichedQuestions,
    };
  }

  /**
   * Retrieve list of past exam attempts for the authenticated student.
   * Returns metadata including topic, score, question counts, status, and timestamps.
   */
  async listExamHistory(
    actor: Actor,
    organizationId: OrganizationId,
    limit = 50,
  ): Promise<{ items: ExamHistoryItem[] }> {
    await this.authorizeRead(actor, organizationId);

    const historyRows = this.quizAttemptStore.listHistoryByUser
      ? await this.quizAttemptStore.listHistoryByUser(actor.userId, limit)
      : (await this.quizAttemptStore.listByUser(actor.userId))
          .filter(
            (a) =>
              (a.metrics as { hiddenFromRecent?: boolean } | null)
                ?.hiddenFromRecent !== true,
          )
          .slice(0, limit)
          .map((a) => ({
            id: a.id,
            quizId: a.quizId ?? null,
            topic: a.topic ?? null,
            difficulty: a.difficulty ?? null,
            score: a.score,
            status: a.status ?? null,
            metrics: (a.metrics as Record<string, unknown> | null) ?? null,
            startedAt: a.startedAt,
            completedAt: a.completedAt ?? null,
            snapshotLength: Array.isArray(a.questionSnapshot)
              ? a.questionSnapshot.length
              : 0,
            questionIdsLength: Array.isArray(a.questionIds)
              ? a.questionIds.length
              : 0,
            answersCount: Object.keys(
              (a.answers as Record<string, unknown>) || {},
            ).length,
          }));

    const items: ExamHistoryItem[] = historyRows.map((a) => {
      const metrics =
        (a.metrics as {
          correct?: number;
          incorrect?: number;
          unanswered?: number;
          partial?: number;
          total?: number;
          isSpecialExam?: boolean;
        }) || {};

      const totalQuestions =
        metrics.total ??
        (a.snapshotLength || a.questionIdsLength || a.answersCount || 0);

      const isCompleted = a.status === "completed" || a.completedAt != null;

      let correct = metrics.correct ?? 0;
      let incorrect = metrics.incorrect ?? 0;
      const unanswered = metrics.unanswered ?? 0;
      const partial = metrics.partial ?? 0;

      if (isCompleted && metrics.correct === undefined && totalQuestions > 0) {
        correct = Math.round((a.score / 100) * totalQuestions);
        incorrect = Math.max(0, totalQuestions - correct);
      }

      return {
        attemptId: a.id,
        quizId: a.quizId ?? null,
        topic: a.topic ?? (a.quizId ? "آزمون دوره" : "آزمون جامع"),
        difficulty: a.difficulty ?? null,
        score: a.score,
        totalQuestions,
        correct,
        incorrect,
        unanswered,
        partial,
        status: a.status ?? (isCompleted ? "completed" : "in_progress"),
        isSpecialExam: Boolean(metrics.isSpecialExam),
        startedAt: a.startedAt,
        completedAt: a.completedAt ?? null,
      };
    });

    return { items };
  }

  /**
   * Hide an exam attempt from recent exam history (soft-hide without modifying attempt results, snapshot, answers or purchases).
   */
  async hideExamAttemptFromHistory(
    actor: Actor,
    organizationId: OrganizationId,
    attemptId: QuizAttemptId,
  ): Promise<{ success: boolean; attemptId: string }> {
    await this.authorizeRead(actor, organizationId);

    const attempt = await this.quizAttemptStore.findById(attemptId);
    if (!attempt || (attempt.userId !== actor.userId && actor.role !== "platform_admin")) {
      throw new DomainError("not_found", "Quiz attempt not found");
    }

    const existingMetrics = (attempt.metrics ?? {}) as Record<string, unknown>;
    const updatedMetrics = {
      ...existingMetrics,
      hiddenFromRecent: true,
      hiddenFromRecentAt: new Date().toISOString(),
    };

    const updatedAttempt: QuizAttemptRecord = {
      ...attempt,
      metrics: updatedMetrics,
    };

    await this.quizAttemptStore.update(updatedAttempt);

    return {
      success: true,
      attemptId: attempt.id,
    };
  }

  /**
   * Resolves the set of all legitimate preview question IDs for a quiz/course.
   * Includes questions from canonical preview lessons of any active module in the course,
   * the course-level preview lesson, and standard preview fallback questions.
   */
  async resolveEligiblePreviewQuestionIds(
    _actor: Actor,
    _organizationId: OrganizationId,
    courseId: CourseId,
    _quizId: QuizId,
    allQuizQuestions: QuizQuestionRecord[],
  ): Promise<Set<string>> {
    const allowedIds = new Set<string>();
    const previewLessonIds = new Set<string>();

    if (this.moduleStore && this.entitlementService) {
      const modules = await this.moduleStore.listByCourse(courseId).catch(() => []);
      for (const m of modules) {
        if (m.deletedAt === null) {
          let prevId = m.previewLessonId;
          if (!prevId && this.entitlementService) {
            const prevLesson = await this.entitlementService
              .getPreviewResolver()
              .resolvePreviewLesson(m.id)
              .catch(() => undefined);
            prevId = prevLesson?.id;
          }
          if (!prevId && this.lessonStore) {
            const modLessons = await this.lessonStore.listByModule(m.id).catch(() => []);
            const activeLessons = modLessons.filter(
              (l) => l.deletedAt === null && (!l.publicationStatus || l.publicationStatus === "published"),
            );
            if (activeLessons.length > 0) {
              prevId = activeLessons[0].id;
            }
          }
          if (prevId) {
            previewLessonIds.add(prevId);
          }
        }
      }
    }

    if (this.entitlementService) {
      const coursePrevLesson = await this.entitlementService
        .getPreviewResolver()
        .resolveCoursePreviewLesson(courseId)
        .catch(() => undefined);
      if (coursePrevLesson) {
        previewLessonIds.add(coursePrevLesson.id);
      }
    }

    // Any question in this quiz linked to an authorized preview lesson or unattached is allowed
    for (const q of allQuizQuestions) {
      if (q.lessonId) {
        if (previewLessonIds.has(q.lessonId)) {
          allowedIds.add(q.id);
        }
      } else {
        allowedIds.add(q.id);
      }
    }

    // If no preview lessons were configured at all in the course and all questions are unassigned, allow first 5 questions
    if (allowedIds.size === 0 && previewLessonIds.size === 0) {
      for (const q of allQuizQuestions.slice(0, 5)) {
        allowedIds.add(q.id);
      }
    }

    return allowedIds;
  }

  /** Submit a quiz attempt. Scores the answers and persists the result. */
  async submitQuizAttempt(
    actor: Actor,
    organizationId: OrganizationId,
    input: QuizAttemptInput,
  ): Promise<QuizAttemptResult> {
    const quiz = this.quizStore.findById
      ? await this.quizStore.findById(input.quizId as QuizId)
      : await this.quizStore.findByIdForOrganization(
          input.quizId as QuizId,
          organizationId,
          this.systemOrganizationId,
        );
    if (!quiz) throw new DomainError("not_found", "Quiz not found");

    let targetOrgId = quiz.organizationId;
    if (this.courseStore && quiz.courseId) {
      const course = await this.courseStore.findByIdForUser(
        quiz.courseId,
        actor.userId,
        this.systemOrganizationId,
      );
      if (!course) {
        throw new DomainError("not_found", "Quiz not found");
      }
      targetOrgId = (course.organizationId || (course as { organization_id?: OrganizationId }).organization_id) as OrganizationId;
    }

    await this.authorizeQuizAttempt(actor, targetOrgId, quiz.courseId ?? undefined);

    let isPreviewAttempt = false;
    if (this.entitlementService) {
      const access = await this.entitlementService.checkAccess(actor, {
        userId: actor.userId,
        resourceType: "quiz",
        resourceId: input.quizId,
        courseId: quiz.courseId ?? undefined,
      });
      if (!access.granted || access.reason === "free_preview") {
        isPreviewAttempt = true;
      }
    }

    const allQuizQuestions = await this.quizQuestionStore.listByQuiz(input.quizId as QuizId);
    if (allQuizQuestions.length === 0) {
      throw new DomainError("unprocessable", "Quiz has no questions");
    }

    let questions = allQuizQuestions;
    const quizQuestionMap = new Map(allQuizQuestions.map((q) => [q.id, q]));

    if (input.questionIds !== undefined) {
      if (!Array.isArray(input.questionIds) || input.questionIds.length === 0) {
        throw new DomainError("bad_request", "لیست شناسه‌های سؤال نمی‌تواند خالی باشد.");
      }

      for (const qId of input.questionIds) {
        if (typeof qId !== "string" || !qId.trim()) {
          throw new DomainError("bad_request", "شناسه سؤال نامعتبر است.");
        }
      }

      const uniqueIds = new Set(input.questionIds);
      if (uniqueIds.size !== input.questionIds.length) {
        throw new DomainError("bad_request", "شناسه تکراری در لیست سؤالات مجاز نیست.");
      }

      if (input.questionIds.length > allQuizQuestions.length) {
        throw new DomainError("bad_request", "تعداد سؤالات ارسالی بیش از کل سؤالات آزمون است.");
      }

      for (const qId of input.questionIds) {
        if (!quizQuestionMap.has(qId as QuizQuestionId)) {
          throw new DomainError("bad_request", `سؤال با شناسه ${qId} متعلق به این آزمون نیست.`);
        }
      }

      if (input.questionIds.length < allQuizQuestions.length && !isPreviewAttempt) {
        const isValid = this.isValidQuizSubset(allQuizQuestions, uniqueIds);
        if (!isValid) {
          throw new DomainError(
            "bad_request",
            "مجموعه سؤالات ارسالی با گزینه‌های فیلتر مجاز این آزمون مطابقت ندارد.",
          );
        }
      }

      questions = allQuizQuestions.filter((q) => uniqueIds.has(q.id));
    }

    if (isPreviewAttempt) {
      // In preview mode, restrict attempt strictly to the preview questions
      const effectiveCourseId = (quiz.courseId ?? (quiz as { course_id?: CourseId }).course_id) as CourseId;
      const allowedPreviewIds = await this.resolveEligiblePreviewQuestionIds(
        actor,
        organizationId,
        effectiveCourseId,
        input.quizId as QuizId,
        questions,
      );

      for (const a of input.answers) {
        if (!allowedPreviewIds.has(a.questionId)) {
          throw new DomainError(
            "forbidden",
            "برای شرکت در آزمون کامل، فعال‌سازی اشتراک یا خرید دوره الزامی است.",
          );
        }
      }

      const answeredIds = new Set(input.answers.map((a) => a.questionId));
      questions = questions.filter((q) => answeredIds.has(q.id) || (input.answers.length === 0 && allowedPreviewIds.has(q.id)));
      if (questions.length === 0) {
        throw new DomainError("unprocessable", "سؤال معتبری برای پیش‌نمایش یافت نشد.");
      }
    }

    const effectiveQuestionIds = new Set(questions.map((q) => q.id));
    const seenAnsweredQuestions = new Set<string>();

    for (const a of input.answers) {
      if (!effectiveQuestionIds.has(a.questionId)) {
        throw new DomainError(
          "bad_request",
          `پاسخ ارسال‌شده برای سؤال ${a.questionId} معتبر نیست یا جزو سؤالات این تلاش آزمون نمی‌باشد.`,
        );
      }
      if (seenAnsweredQuestions.has(a.questionId)) {
        throw new DomainError("bad_request", `ثبت بیش از یک پاسخ برای سؤال ${a.questionId} مجاز نیست.`);
      }
      seenAnsweredQuestions.add(a.questionId);
    }

    let correctCount = 0;
    let incorrectCount = 0;
    let unansweredCount = 0;
    let partialCount = 0;
    let earnedPoints = 0;

    const answersMap: Record<string, unknown> = {};
    const questionResults: Record<string, QuestionEvaluationResult> = {};

    for (const q of questions) {
      const studentAnswer = input.answers.find((a: { questionId: string }) => a.questionId === q.id);
      const val = studentAnswer?.answer ?? null;
      answersMap[q.id] = val;

      const evaluation = evaluateQuestionAnswer(val, q);
      questionResults[q.id] = evaluation;

      if (evaluation.status === "correct") {
        correctCount++;
        earnedPoints += 1;
      } else if (evaluation.status === "partial") {
        partialCount++;
        earnedPoints += evaluation.scoreRatio;
      } else if (evaluation.status === "unanswered") {
        unansweredCount++;
      } else {
        incorrectCount++;
      }
    }

    const score = Math.round((earnedPoints / questions.length) * 100 * 100) / 100;
    const attemptId = randomUUID();
    const now = new Date().toISOString();

    const questionSnapshot = questions.map((q) => ({
      id: q.id,
      quizId: q.quizId,
      lessonId: q.lessonId ?? null,
      question: q.question,
      choices: q.choices,
      correctAnswer: q.correctAnswer,
      explanation: q.explanation,
      topic: q.topic,
      difficulty: q.difficulty,
      questionType: q.questionType,
      sortOrder: q.sortOrder,
    }));

    const metrics = {
      correct: correctCount,
      incorrect: incorrectCount,
      unanswered: unansweredCount,
      partial: partialCount,
      total: questions.length,
    };

    if (isPreviewAttempt) {
      return {
        attemptId,
        quizId: input.quizId,
        score,
        correct: correctCount,
        incorrect: incorrectCount,
        unanswered: unansweredCount,
        partial: partialCount,
        total: questions.length,
        answers: answersMap,
        questionResults,
        completedAt: now,
        questions,
      };
    }

    const attempt: QuizAttemptRecord = {
      id: attemptId,
      quizId: input.quizId,
      userId: actor.userId,
      score,
      answers: answersMap,
      questionSnapshot,
      metrics,
      topic: quiz.title ?? (questions[0]?.topic ?? "آزمون دوره"),
      status: "completed",
      startedAt: now,
      completedAt: now,
    };

    await this.quizAttemptStore.create(attempt);

    if (this.auditService) {
      await this.auditService.emit([
        auditQuizAttempted(actor.userId, organizationId, input.quizId as QuizId, {
          courseId: quiz.courseId,
          attemptId,
          score,
          correct: correctCount,
          total: questions.length,
        }),
      ]);
    }

    const enrichedQuestions = await this.resolveQuestionHierarchyContext(questions);

    return {
      attemptId,
      quizId: input.quizId,
      score,
      correct: correctCount,
      incorrect: incorrectCount,
      unanswered: unansweredCount,
      partial: partialCount,
      total: questions.length,
      answers: answersMap,
      questionResults,
      completedAt: now,
      questions: enrichedQuestions,
    };
  }

  /**
   * Validates whether a provided subset of question IDs corresponds to a legitimate
   * filtered configuration (count in [10, 20, 30, null] x difficulty in ['easy', 'medium', 'hard', null]).
   * Prevents cheating via arbitrary question cherry-picking.
   */
  private isValidQuizSubset(
    allQuestions: QuizQuestionRecord[],
    targetIds: Set<string>,
  ): boolean {
    const counts: Array<10 | 20 | 30 | null> = [10, 20, 30, null];
    const difficulties: Array<"easy" | "medium" | "hard" | null> = ["easy", "medium", "hard", null];

    for (const count of counts) {
      for (const difficulty of difficulties) {
        const candidate = filterAndDistributeQuestions(allQuestions, { count, difficulty });
        if (candidate.length === targetIds.size) {
          let allMatch = true;
          for (const q of candidate) {
            if (!targetIds.has(q.id)) {
              allMatch = false;
              break;
            }
          }
          if (allMatch) {
            return true;
          }
        }
      }
    }

    return false;
  }

  /** Get a specific quiz attempt by ID. Non-disclosing for other users. */
  async getQuizAttempt(
    actor: Actor,
    organizationId: OrganizationId,
    attemptId: QuizAttemptId,
  ): Promise<QuizAttemptRecord & { questions?: QuizQuestionRecord[]; questionResults?: Record<string, QuestionEvaluationResult> }> {
    await this.authorizeRead(actor, organizationId);
    const attempt = await this.quizAttemptStore.findById(attemptId);
    if (!attempt || attempt.userId !== actor.userId) {
      throw new DomainError("not_found", "Quiz attempt not found");
    }

    let questions: QuizQuestionRecord[] = [];
    if (attempt.questionSnapshot && Array.isArray(attempt.questionSnapshot) && attempt.questionSnapshot.length > 0) {
      questions = attempt.questionSnapshot as QuizQuestionRecord[];
    } else if (attempt.quizId) {
      questions = await this.quizQuestionStore.listByQuiz(attempt.quizId as QuizId);
    }
    const enrichedQuestions = await this.resolveQuestionHierarchyContext(questions);
    const answersMap = (attempt.answers as Record<string, unknown>) || {};
    const questionResults: Record<string, QuestionEvaluationResult> = {};
    for (const q of enrichedQuestions) {
      const val = answersMap[q.id] ?? null;
      questionResults[q.id] = evaluateQuestionAnswer(val, q);
    }

    return {
      ...attempt,
      questions: enrichedQuestions,
      questionResults,
    };
  }

  /**
   * Generates structured study recommendations based on course learning state.
   * Single Source of Truth for all recommendations in AVANA.
   */
  generateRecommendations(
    courseId: CourseId,
    analytics: StudyAnalytics,
    context: {
      modules?: ModuleRecord[];
      progressRecords?: LessonProgressRecord[];
      publishedLessons: LessonRecord[];
      completedLessonIds: Set<string>;
      quizzes: QuizRecord[];
      attemptsByQuiz: Map<string, QuizAttemptRecord[]>;
      dueFlashcardsCount: number;
      dailyReviewLimit?: number;
    },
  ): StudyRecommendation[] {
    const candidates: Array<StudyRecommendation & { severity: number }> = [];

    // 1. Due Flashcards Candidate
    const totalDueCards = context.dueFlashcardsCount;
    const dailyLimit = context.dailyReviewLimit ?? FLASHCARD_DEFAULT_DAILY_REVIEW_LIMIT;
    const displayCount = Math.min(totalDueCards, dailyLimit);

    if (displayCount > 0) {
      candidates.push({
        id: `rec:course:${courseId}:flashcards:due`,
        type: "flashcard_review",
        priority: "high",
        title: "مرور فلش‌کارت‌ها",
        reason: `${toPersianDigits(displayCount)} فلش‌کارت برای مرور آماده است.`,
        target: {
          tab: "flashcards",
          courseId,
        },
        metadata: {
          dueCount: displayCount,
        },
        summary: `شما ${toPersianDigits(displayCount)} فلش‌کارت آماده برای مرور دارید.`,
        topics: ["مرور فلش‌کارت", "Flashcard Review"],
        source: "flashcard_review",
        severity: 1000 + displayCount,
      });
    }

    // 2. Weak Quiz Candidates
    for (const quiz of context.quizzes) {
      if (analytics.weak_areas.includes(quiz.title)) {
        const quizAttempts = context.attemptsByQuiz.get(quiz.id) ?? [];
        const lastAttempt = quizAttempts[quizAttempts.length - 1];
        const lastScore = lastAttempt ? lastAttempt.score : 0;
        const isCritical = lastScore < 50;
        const priority = isCritical ? "high" : "medium";
        const severity = isCritical
          ? 2000 + (100 - lastScore)
          : 500 + (100 - lastScore);

        candidates.push({
          id: `rec:course:${courseId}:quiz:${quiz.id}:weak`,
          type: "quiz_retry_weak",
          priority,
          title: `مرور و آزمون مجدد: ${quiz.title}`,
          reason: `عملکرد اخیر شما در این آزمون (${toPersianDigits(Math.round(lastScore))}٪) نیازمند تمرین و تقویت است.`,
          target: {
            tab: "quizzes",
            courseId,
            quizId: quiz.id,
            topic: quiz.topic ?? undefined,
          },
          metadata: {
            lastScore: Math.round(lastScore),
          },
          summary: `آزمون «${quiz.title}» نیازمند تمرین و مرور مجدد است.`,
          topics: [quiz.title],
          source: "quiz_attempt",
          severity,
        });
      }
    }

    // 3. Unfinished Lesson Candidate (Next Lesson - Active Stream aware)
    if (analytics.completed_lessons < analytics.total_lessons) {
      let nextLesson: LessonRecord | undefined;
      let isStreamDerived = false;

      if (context.modules && context.progressRecords) {
        const activeStreams = detectActiveLearningStreams({
          courseId,
          modules: context.modules,
          lessons: context.publishedLessons,
          progressRecords: context.progressRecords,
        });
        if (activeStreams.length > 0 && activeStreams[0].nextLessons.length > 0) {
          const streamNext = activeStreams[0].nextLessons[0];
          nextLesson = context.publishedLessons.find(
            (l) => l.id === streamNext.id,
          );
          isStreamDerived = Boolean(nextLesson);
        }
      }

      if (!nextLesson) {
        nextLesson = context.publishedLessons.find(
          (l) => !context.completedLessonIds.has(l.id),
        );
      }

      if (nextLesson) {
        candidates.push({
          id: `rec:course:${courseId}:lesson:${nextLesson.id}`,
          type: "lesson_continue",
          priority: isStreamDerived ? "high" : "medium",
          title: `مطالعه درس: ${nextLesson.title}`,
          reason: isStreamDerived
            ? "درس بعدی در مسیر یادگیری فعال شما در این دوره."
            : "درس بعدی در مسیر یادگیری این دوره.",
          target: {
            tab: "lessons",
            courseId,
            moduleId: nextLesson.moduleId,
            lessonId: nextLesson.id,
          },
          metadata: {
            remainingLessonsCount:
              analytics.total_lessons - analytics.completed_lessons,
            isStreamDerived,
          },
          summary: `مطالعه درس «${nextLesson.title}» را ادامه دهید.`,
          topics: ["مطالعه درس"],
          source: "accepted_lesson",
          severity:
            (isStreamDerived ? 400 : 200) +
            (analytics.total_lessons - analytics.completed_lessons),
        });
      }
    }

    // Deterministic Deduplication & Ranking
    const uniqueMap = new Map<string, StudyRecommendation & { severity: number }>();
    for (const c of candidates) {
      if (!uniqueMap.has(c.id)) {
        uniqueMap.set(c.id, c);
      }
    }

    const priorityWeight: Record<string, number> = {
      high: 3,
      medium: 2,
      low: 1,
    };

    const sorted = Array.from(uniqueMap.values()).sort((a, b) => {
      const pDiff = (priorityWeight[b.priority ?? "low"] ?? 0) - (priorityWeight[a.priority ?? "low"] ?? 0);
      if (pDiff !== 0) return pDiff;
      const sDiff = b.severity - a.severity;
      if (sDiff !== 0) return sDiff;
      return a.id.localeCompare(b.id);
    });

    return sorted
      .slice(0, MAX_RECOMMENDATIONS_COUNT)
      .map(({ severity: _severity, ...rec }) => rec);
  }

  /**
   * Internal helper to compute aggregated course learning state and recommendations.
   */
  private async computeCourseLearningState(
    actor: Actor,
    organizationId: OrganizationId,
    courseId: CourseId,
    options?: { dailyReviewLimit?: number },
  ): Promise<{
    analytics: StudyAnalytics;
    recommendations: StudyRecommendation[];
  }> {
    const course = this.courseStore
      ? await this.courseStore.findById(courseId).catch(() => undefined)
      : undefined;

    const courseOrgId = (course?.organizationId || (course as { organization_id?: OrganizationId } | undefined)?.organization_id) as OrganizationId | undefined;
    const systemOrgId = this.systemOrganizationId ?? courseOrgId;

    // Fetch all data in parallel.
    const [modules, flashcards, courseAttempts, progressRecords, allUserAttempts, userSchedules, quizzes] =
      await Promise.all([
        this.moduleStore.listByCourse(courseId),
        this.flashcardStore.listByCourse(courseId, organizationId, systemOrgId),
        this.quizAttemptStore.listByUserAndCourse(actor.userId, courseId),
        this.progressStore.listByUserAndCourse(actor.userId, courseId),
        this.quizAttemptStore.listByUser(actor.userId),
        this.userFlashcardScheduleStore ? this.userFlashcardScheduleStore.listByUser(actor.userId) : Promise.resolve([]),
        this.quizStore.listByCourse(courseId, courseOrgId || organizationId),
      ]);

    // Include completed configured exam attempts (quizId = null) alongside course quizzes
    const courseTitle = course?.name?.trim().toLowerCase();
    const configuredAttempts = allUserAttempts.filter((a) => {
      if (a.quizId !== null) return false;
      const isCompleted = a.status === "completed" || a.completedAt != null;
      if (!isCompleted) return false;
      if (!courseTitle) return true;
      const topic = (a.topic || "").toLowerCase();
      return topic.includes(courseTitle) || topic.includes("آزمون جامع") || topic.includes("جامع");
    });

    const attempts = [...courseAttempts, ...configuredAttempts];

    // Batch-load lessons for all modules.
    const moduleIds = modules.map((m: ModuleRecord) => m.id);
    const lessons = moduleIds.length > 0
      ? await this.lessonStore.listByModules(moduleIds)
      : [];

    const publishedLessons = lessons.filter((l: LessonRecord) => l.publicationStatus === "published");
    const completedLessonIds = new Set(
      progressRecords
        .filter((p: { completed?: boolean; lessonId: string }) => p.completed)
        .map((p: { lessonId: string }) => p.lessonId),
    );

    const totalLessons = publishedLessons.length;
    const completedLessons = publishedLessons.filter((l: LessonRecord) =>
      completedLessonIds.has(l.id),
    ).length;
    const lessonProgressPercent =
      totalLessons > 0
        ? Math.round((completedLessons / totalLessons) * 100)
        : 0;

    // Flashcard metrics & scheduling state
    const totalFlashcards = flashcards.length;
    const now = new Date();
    const scheduleMap = new Map(userSchedules.map((s) => [s.flashcardId, s]));

    let dueFlashcardsCount = 0;
    let reviewedFlashcards = 0;
    let masteredFlashcards = 0;

    for (const f of flashcards) {
      const schedule = scheduleMap.get(f.id);
      const isReviewed = schedule ? schedule.reviewCount > 0 : false;

      if (isReviewed) {
        reviewedFlashcards++;
      }

      const intervalDays = schedule ? schedule.intervalDays : 0;
      if (intervalDays >= FLASHCARD_MASTERY_INTERVAL_DAYS) {
        masteredFlashcards++;
      }

      const rawDueAt = schedule ? schedule.dueAt : null;
      const hasDueAt = rawDueAt != null && !isNaN(new Date(rawDueAt).getTime());
      const dueAt = hasDueAt ? new Date(rawDueAt) : null;
      if (isReviewed && dueAt !== null && dueAt <= now) {
        dueFlashcardsCount++;
      }
    }

    const flashcardMasteryPercent =
      totalFlashcards > 0
        ? Math.round((masteredFlashcards / totalFlashcards) * 100)
        : 0;

    // Quiz analytics
    const publishedQuizzes = quizzes.filter((q: QuizRecord) => q.status === "published");
    const totalQuizzes = publishedQuizzes.length;
    const attemptsTaken = attempts.length;
    const averageQuizScore =
      attemptsTaken > 0
        ? Math.round(
            (attempts.reduce((sum: number, a: QuizAttemptRecord) => sum + a.score, 0) / attemptsTaken) * 100,
          ) / 100
        : 0;

    // Group attempts by quiz chronologically
    const attemptsByQuiz = new Map<string, QuizAttemptRecord[]>();
    for (const a of courseAttempts) {
      if (a.quizId) {
        const list = attemptsByQuiz.get(a.quizId) ?? [];
        list.push(a);
        attemptsByQuiz.set(a.quizId, list);
      }
    }

    for (const [, list] of attemptsByQuiz.entries()) {
      list.sort((a, b) => {
        const aTime = a.completedAt ? new Date(a.completedAt).getTime() : new Date(a.startedAt).getTime();
        const bTime = b.completedAt ? new Date(b.completedAt).getTime() : new Date(b.startedAt).getTime();
        return aTime - bTime;
      });
    }

    const weakAreas: string[] = [];
    const strengths: string[] = [];

    for (const quiz of publishedQuizzes) {
      const quizAttempts = attemptsByQuiz.get(quiz.id);
      if (quizAttempts && quizAttempts.length > 0) {
        const lastAttempt = quizAttempts[quizAttempts.length - 1];
        if (quizAttempts.length === 1) {
          if (lastAttempt.score < QUIZ_WEAKNESS_THRESHOLD_PERCENT) {
            weakAreas.push(quiz.title);
          }
        } else {
          const last2 = quizAttempts.slice(-2);
          const avgLast2 = (last2[0].score + last2[1].score) / 2;
          if (avgLast2 < QUIZ_WEAKNESS_THRESHOLD_PERCENT) {
            weakAreas.push(quiz.title);
          }
        }

        if (lastAttempt.score >= QUIZ_STRENGTH_THRESHOLD_PERCENT) {
          strengths.push(quiz.title);
        }
      }
    }

    const baseAnalytics: StudyAnalytics = {
      total_lessons: totalLessons,
      completed_lessons: completedLessons,
      lesson_progress_percent: lessonProgressPercent,
      total_flashcards: totalFlashcards,
      reviewed_flashcards: reviewedFlashcards,
      mastered_flashcards: masteredFlashcards,
      flashcard_mastery_percent: flashcardMasteryPercent,
      total_quizzes: totalQuizzes,
      attempts_taken: attemptsTaken,
      average_quiz_score: averageQuizScore,
      weak_areas: weakAreas,
      strengths,
      recommended_next_steps: [],
    };

    const recommendations = this.generateRecommendations(courseId, baseAnalytics, {
      modules,
      progressRecords,
      publishedLessons,
      completedLessonIds,
      quizzes: publishedQuizzes,
      attemptsByQuiz,
      dueFlashcardsCount,
      dailyReviewLimit: options?.dailyReviewLimit,
    });

    const analytics: StudyAnalytics = {
      ...baseAnalytics,
      recommended_next_steps: recommendations.map((r) => r.title ?? r.summary),
    };

    return {
      analytics,
      recommendations,
    };
  }

  /**
   * Get study analytics for a user in a course.
   * Derived from real persisted data: lesson progress, flashcard reviews, quiz attempts.
   */
  async getStudyAnalytics(
    actor: Actor,
    organizationId: OrganizationId,
    courseId: CourseId,
    options?: { dailyReviewLimit?: number },
  ): Promise<StudyAnalytics> {
    await this.authorizeRead(actor, organizationId);
    const state = await this.computeCourseLearningState(actor, organizationId, courseId, options);
    return state.analytics;
  }

  /**
   * Get study recommendations for a user in a course.
   * Derived from analytics: surfaces actionable next steps as structured records.
   */
  async getStudyRecommendations(
    actor: Actor,
    organizationId: OrganizationId,
    courseId: CourseId,
    options?: { dailyReviewLimit?: number },
  ): Promise<StudyRecommendation[]> {
    await this.authorizeRead(actor, organizationId);
    const state = await this.computeCourseLearningState(actor, organizationId, courseId, options);
    return state.recommendations;
  }

  // -------------------------------------------------------------------------
  // Study Sessions & Active Time Tracking (PR6-10)
  // -------------------------------------------------------------------------

  /**
   * Starts a new educational study session for an active learning activity
   * (lesson, flashcard, exam, ai_tutor, pdf).
   *
   * Enforces single active educational session policy: automatically finalizes
   * any open active session for the same user to prevent double counting across tabs.
   */
  async startStudySession(
    actor: Actor,
    input: StartStudySessionInput,
  ): Promise<StudySessionRecord> {
    if (!this.studySessionStore) {
      throw new DomainError("bad_request", "Study session store not configured");
    }

    if (!isStudyActivityType(input.activityType)) {
      throw new DomainError("bad_request", `Invalid study activity type: ${input.activityType}`);
    }

    const now = new Date().toISOString();

    // Finalize any previous open session for this user to avoid double counting
    await this.studySessionStore.closeActiveSessionsForUser(actor.userId, now);

    let safeCourseId: CourseId | null = null;
    if (input.courseId) {
      if (isUUID(input.courseId)) {
        safeCourseId = input.courseId as CourseId;
      } else if (this.courseStore && typeof this.courseStore.findByIdOrSlugForUser === "function") {
        const resolved = await this.courseStore.findByIdOrSlugForUser(
          input.courseId,
          actor.userId,
          this.systemOrganizationId,
        );
        if (!resolved || !resolved.course || resolved.course.deletedAt !== null) {
          throw new DomainError("not_found", "Course not found");
        }
        safeCourseId = resolved.course.id;
      } else {
        throw new DomainError("not_found", "Course not found");
      }
    }

    const id = randomUUID();
    const record = await this.studySessionStore.create({
      id,
      userId: actor.userId,
      activityType: input.activityType,
      courseId: safeCourseId,
      moduleId: input.moduleId ?? null,
      lessonId: input.lessonId ? (input.lessonId as LessonId) : null,
      startedAt: now,
      lastActivityAt: now,
      endedAt: null,
      durationSeconds: 0,
    });

    return record;
  }

  /**
   * Records a heartbeat for an active study session.
   *
   * Duration calculation rules (Server-side validation):
   * - Calculates elapsed time between now and lastActivityAt.
   * - If elapsed <= IDLE_TIMEOUT_SECONDS (120s): user was active, adds elapsed time (capped by MAX_HEARTBEAT_GAP_SECONDS).
   * - If elapsed > IDLE_TIMEOUT_SECONDS: idle period detected, do NOT add idle gap; resume tracking from now.
   * - Client duration or client timestamps are never accepted or trusted.
   */
  async recordHeartbeat(
    actor: Actor,
    sessionId: string,
  ): Promise<{ sessionId: string; durationSeconds: number; lastActivityAt: string }> {
    if (!this.studySessionStore) {
      throw new DomainError("bad_request", "Study session store not configured");
    }

    const session = await this.studySessionStore.findById(sessionId);
    if (!session || session.userId !== actor.userId) {
      throw new DomainError("not_found", "Study session not found");
    }

    if (session.endedAt) {
      throw new DomainError("bad_request", "Study session has already ended");
    }

    const now = new Date();
    const lastActivity = new Date(session.lastActivityAt);
    const elapsedSeconds = Math.max(
      0,
      Math.floor((now.getTime() - lastActivity.getTime()) / 1000),
    );

    let addedSeconds = 0;
    if (elapsedSeconds <= STUDY_SESSION_CONFIG.IDLE_TIMEOUT_SECONDS) {
      // User was active within idle timeout
      addedSeconds = Math.min(
        elapsedSeconds,
        STUDY_SESSION_CONFIG.MAX_HEARTBEAT_GAP_SECONDS,
      );
    } else {
      // User was idle for > 2 minutes. Do NOT credit idle time.
      addedSeconds = 0;
    }

    const updatedDuration = session.durationSeconds + addedSeconds;
    const updatedRecord = await this.studySessionStore.update({
      ...session,
      lastActivityAt: now.toISOString(),
      durationSeconds: updatedDuration,
      updatedAt: now.toISOString(),
    });

    return {
      sessionId: updatedRecord.id,
      durationSeconds: updatedRecord.durationSeconds,
      lastActivityAt: updatedRecord.lastActivityAt,
    };
  }

  /**
   * Ends an active study session (e.g. on navigation departure, lesson switch, modal close).
   * Best-effort finalization that bounds elapsed time.
   */
  async endStudySession(
    actor: Actor,
    sessionId: string,
  ): Promise<{ sessionId: string; durationSeconds: number; endedAt: string | null }> {
    if (!this.studySessionStore) {
      throw new DomainError("bad_request", "Study session store not configured");
    }

    const session = await this.studySessionStore.findById(sessionId);
    if (!session || session.userId !== actor.userId) {
      throw new DomainError("not_found", "Study session not found");
    }

    if (session.endedAt) {
      return {
        sessionId: session.id,
        durationSeconds: session.durationSeconds,
        endedAt: session.endedAt,
      };
    }

    const now = new Date();
    const lastActivity = new Date(session.lastActivityAt);
    const elapsedSeconds = Math.max(
      0,
      Math.floor((now.getTime() - lastActivity.getTime()) / 1000),
    );

    let addedSeconds = 0;
    if (elapsedSeconds <= STUDY_SESSION_CONFIG.IDLE_TIMEOUT_SECONDS) {
      addedSeconds = Math.min(
        elapsedSeconds,
        STUDY_SESSION_CONFIG.MAX_HEARTBEAT_GAP_SECONDS,
      );
    }

    const finalDuration = session.durationSeconds + addedSeconds;
    const nowIso = now.toISOString();

    const updatedRecord = await this.studySessionStore.update({
      ...session,
      lastActivityAt: nowIso,
      endedAt: nowIso,
      durationSeconds: finalDuration,
      updatedAt: nowIso,
    });

    return {
      sessionId: updatedRecord.id,
      durationSeconds: updatedRecord.durationSeconds,
      endedAt: updatedRecord.endedAt ?? null,
    };
  }

  /**
   * Aggregates active study time for this week, comparison with last week,
   * and 7-day daily breakdown for the dashboard.
   *
   * Computes week boundaries based on the validated user timezone (with Asia/Tehran fallback)
   * where the Iranian/Persian week starts on Saturday (شنبه).
   */
  async getWeeklyStudyTimeSummary(
    actor: Actor,
    timezone?: string,
  ): Promise<WeeklyStudyTimeSummary> {
    if (!this.studySessionStore) {
      throw new DomainError("bad_request", "Study session store not configured");
    }

    const validTz = validateTimezone(timezone);
    const now = new Date();
    const weekRange = getPersianWeekDates(now, validTz);

    // Query all sessions from the start of last week until now
    const sessions = await this.studySessionStore.listByUserAndDateRange(
      actor.userId,
      `${weekRange.earliestDate}T00:00:00.000Z`,
      now.toISOString(),
    );

    return calculateWeeklyStudyTimeSummary(sessions, now, validTz);
  }

  /**
   * Aggregates all dashboard metrics for the authenticated user:
   * - completedLessons: Total unique completed lessons (from lesson_progress)
   * - completedExams: Total completed/submitted exams & quizzes (from quiz_attempts)
   * - currentStreak & longestStreak: Based on study days with >= 5 min active study time (from study_sessions)
   * - todayIsActive & todayStudySeconds: Real-time status for today
   * - thisWeek & lastWeek study time summary: Persian week breakdown
   *
   * All metrics are scoped strictly to the authenticated actor's userId.
   * Concurrently queries stores with zero N+1 queries.
   */
  async getDashboardStats(
    actor: Actor,
    timezone?: string,
  ): Promise<{
    stats: DashboardStatsSummary;
    thisWeek: WeeklyStudyTimeSummary["thisWeek"];
    lastWeek: WeeklyStudyTimeSummary["lastWeek"];
    changePercent: WeeklyStudyTimeSummary["changePercent"];
    daily: WeeklyStudyTimeSummary["daily"];
    heatmap: ActivityHeatmapSummary;
  }> {
    const validTz = validateTimezone(timezone);
    const now = new Date();

    const [completedLessons, completedExams, allUserSessions] =
      await Promise.all([
        this.progressStore.countCompletedByUser(actor.userId),
        this.quizAttemptStore.countCompletedByUser(actor.userId),
        this.studySessionStore
          ? this.studySessionStore.listByUser(actor.userId)
          : Promise.resolve([]),
      ]);

    const weeklySummary = calculateWeeklyStudyTimeSummary(
      allUserSessions,
      now,
      validTz,
    );
    const streakSummary = calculateStreakSummary(
      allUserSessions,
      now,
      validTz,
    );
    const heatmap = calculateActivityHeatmap(
      allUserSessions,
      now,
      validTz,
      52,
    );

    return {
      stats: {
        completedLessons,
        completedExams,
        currentStreak: streakSummary.currentStreak,
        longestStreak: streakSummary.longestStreak,
        todayIsActive: streakSummary.todayIsActive,
        todayStudySeconds: streakSummary.todayStudySeconds,
      },
      thisWeek: weeklySummary.thisWeek,
      lastWeek: weeklySummary.lastWeek,
      changePercent: weeklySummary.changePercent,
      daily: weeklySummary.daily,
      heatmap,
    };
  }
}

