/**
 * StudyPlannerService — Orchestration for Daily Study Planner (Phase 2).
 *
 * Implements:
 * - Lazy deterministic daily plan creation and retrieval (getOrCreateDailyPlan)
 * - Candidate collection from real persisted learning state (Flashcards, Lessons, Quizzes)
 * - Deterministic capacity fitting using domain selectCandidatesForDailyPlan
 * - Plan and task synchronization with real user activity
 * - Plan regeneration without clobbering completed tasks
 * - Concurrency & idempotency handling
 */

import { randomUUID } from "node:crypto";
import {
  type Actor,
  type CourseId,
  type LessonId,
  type OrganizationId,
  type DailyStudyPlan,
  type StudyTask,
  type StudyTaskStatus,
  type PlannerCandidate,
  type ExamScope,
  STUDY_PLANNER_CONFIG,
  resolveAdaptiveDailyDuration,
  resolveExamUrgencyBudget,
  getTargetTaskCountLimit,
  getExamUrgencyPriorityBoost,
  isResourceInExamScope,
  selectCandidatesForDailyPlan,
  selectQuizQuestionsForPlan,
  validateTimezone,
  getLocalDateParts,
  formatLocalDateString,
  calculateExamDaysRemaining,
  detectActiveLearningStreams,
  pickBalancedLessonsFromStreams,
  normalizeRestDays,
  getWeekdayIndexFromDateString,
  getPersianWeekDates,
  buildWeeklyPlannerSummary,
  calculateStudyConsistency,
  assessStudyReturnAndShapeCandidates,
  type StudyReturnAssessment,
  type WeeklyPlannerSummary,
  type StudyConsistencyResult,
  toPersianDigits,
  DomainError,
} from "@avana/domain";
import type {
  DailyStudyPlanStore,
  FlashcardStore,
  UserFlashcardScheduleStore,
  QuizStore,
  QuizQuestionStore,
  QuizAttemptStore,
  StudySessionStore,
  FlashcardRecord,
  UserFlashcardScheduleRecord,
} from "./study-store.js";
import type {
  LessonStore,
  ModuleStore,
  ProgressStore,
  LessonRecord,
} from "../learning/learning-store.js";
import type { CourseStore } from "../courses/course-store.js";
import type {
  EntitlementService,
  PrecomputedCourseLessonAccessContext,
  UserAccessSnapshot,
} from "../commerce/entitlement-service.js";

export interface StudyPlannerServiceDeps {
  dailyPlanStore: DailyStudyPlanStore;
  userFlashcardScheduleStore: UserFlashcardScheduleStore;
  flashcardStore: FlashcardStore;
  progressStore: ProgressStore;
  lessonStore: LessonStore;
  moduleStore: ModuleStore;
  courseStore: CourseStore;
  quizStore: QuizStore;
  quizAttemptStore: QuizAttemptStore;
  quizQuestionStore?: QuizQuestionStore;
  studySessionStore?: StudySessionStore;
  entitlementService?: EntitlementService;
  systemOrganizationId?: OrganizationId;
}

export interface DailyPlanResult {
  plan: DailyStudyPlan;
  tasks: StudyTask[];
  preferredTargetMinutes: number;
  restDays: number[];
  returnSummary: StudyReturnAssessment | null;
}

export interface WeeklyOverviewResult {
  summary: WeeklyPlannerSummary;
  consistency: StudyConsistencyResult;
}

export class StudyPlannerService {
  constructor(private readonly deps: StudyPlannerServiceDeps) {}

  private clampTargetMinutes(minutes: number): number {
    return Math.min(
      STUDY_PLANNER_CONFIG.MAX_TARGET_MINUTES,
      Math.max(STUDY_PLANNER_CONFIG.MIN_TARGET_MINUTES, Math.round(minutes)),
    );
  }

  async getUserPreferences(actor: Actor): Promise<{
    dailyTargetMinutes: number;
    restDays: number[];
  }> {
    if (this.deps.dailyPlanStore.getUserPreferences) {
      const saved = await this.deps.dailyPlanStore.getUserPreferences(
        actor.userId,
      );
      if (saved) {
        return {
          dailyTargetMinutes: this.clampTargetMinutes(saved.dailyTargetMinutes),
          restDays: normalizeRestDays(saved.restDays),
        };
      }
    }
    if (this.deps.dailyPlanStore.getUserTargetMinutes) {
      const savedTarget = await this.deps.dailyPlanStore.getUserTargetMinutes(
        actor.userId,
      );
      if (typeof savedTarget === "number" && savedTarget > 0) {
        return {
          dailyTargetMinutes: this.clampTargetMinutes(savedTarget),
          restDays: [],
        };
      }
    }
    return {
      dailyTargetMinutes: STUDY_PLANNER_CONFIG.DEFAULT_TARGET_MINUTES,
      restDays: [],
    };
  }

  async setUserPreferences(
    actor: Actor,
    prefs: { dailyTargetMinutes?: number; restDays?: number[] },
  ): Promise<{ dailyTargetMinutes: number; restDays: number[] }> {
    const current = await this.getUserPreferences(actor);
    const nextTarget =
      prefs.dailyTargetMinutes !== undefined
        ? this.clampTargetMinutes(prefs.dailyTargetMinutes)
        : current.dailyTargetMinutes;
    const nextRestDays =
      prefs.restDays !== undefined
        ? normalizeRestDays(prefs.restDays)
        : current.restDays;

    if (this.deps.dailyPlanStore.upsertUserPreferences) {
      return this.deps.dailyPlanStore.upsertUserPreferences(actor.userId, {
        dailyTargetMinutes: nextTarget,
        restDays: nextRestDays,
      });
    }
    if (
      prefs.dailyTargetMinutes !== undefined &&
      this.deps.dailyPlanStore.upsertUserTargetMinutes
    ) {
      await this.deps.dailyPlanStore.upsertUserTargetMinutes(
        actor.userId,
        nextTarget,
      );
    }
    return { dailyTargetMinutes: nextTarget, restDays: nextRestDays };
  }

  async getUserTargetMinutes(actor: Actor): Promise<number> {
    const prefs = await this.getUserPreferences(actor);
    return prefs.dailyTargetMinutes;
  }

  async setUserTargetMinutes(
    actor: Actor,
    targetMinutes: number,
  ): Promise<number> {
    const updated = await this.setUserPreferences(actor, {
      dailyTargetMinutes: targetMinutes,
    });
    return updated.dailyTargetMinutes;
  }

  private async enrichReadLessonMetadata(
    tasks: StudyTask[],
  ): Promise<StudyTask[]> {
    const courseIdsToEnrich = Array.from(
      new Set(
        tasks
          .filter(
            (t) =>
              t.courseId &&
              ((t.taskType === "read_lesson" &&
                t.lessonId &&
                typeof t.metadata?.lessonNumber !== "number") ||
                (t.taskType === "review_flashcards" &&
                  Array.isArray(t.metadata?.chapterNumbers) &&
                  t.metadata.chapterNumbers.length > 0 &&
                  !Array.isArray(t.metadata?.chapterTitles))),
          )
          .map((t) => t.courseId as string),
      ),
    );
    if (courseIdsToEnrich.length === 0) {
      return tasks;
    }

    const orderByCourse = new Map<
      string,
      {
        lessonOrderMap: Map<string, number>;
        totalLessons: number;
        moduleTitleByChapter: Map<number, string>;
      }
    >();

    for (const courseId of courseIdsToEnrich) {
      const modules = (await this.deps.moduleStore.listByCourse(courseId))
        .filter((m) => !m.deletedAt)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const moduleIds = modules.map((m) => m.id);
      const allLessons =
        moduleIds.length > 0
          ? await this.deps.lessonStore.listByModules(moduleIds)
          : [];
      const moduleOrderMap = new Map(modules.map((m, idx) => [m.id, idx]));
      const moduleTitleByChapter = new Map<number, string>(
        modules.map((m, idx) => [idx + 1, m.title]),
      );
      const publishedLessons = allLessons
        .filter((l) => !l.deletedAt && l.publicationStatus === "published")
        .sort((a, b) => {
          const modA = moduleOrderMap.get(a.moduleId) ?? 0;
          const modB = moduleOrderMap.get(b.moduleId) ?? 0;
          if (modA !== modB) return modA - modB;
          return a.sortOrder - b.sortOrder;
        });

      orderByCourse.set(courseId, {
        lessonOrderMap: new Map(publishedLessons.map((l, idx) => [l.id, idx + 1])),
        totalLessons: publishedLessons.length,
        moduleTitleByChapter,
      });
    }

    return tasks.map((t) => {
      if (!t.courseId) {
        return t;
      }
      const courseOrder = orderByCourse.get(t.courseId);
      if (!courseOrder) {
        return t;
      }
      if (
        t.taskType === "read_lesson" &&
        t.lessonId &&
        typeof t.metadata?.lessonNumber !== "number"
      ) {
        const lessonNumber = courseOrder.lessonOrderMap.get(t.lessonId);
        if (!lessonNumber) {
          return t;
        }
        return {
          ...t,
          metadata: {
            ...t.metadata,
            lessonNumber,
            totalLessons: courseOrder.totalLessons,
          },
        };
      }
      if (
        t.taskType === "review_flashcards" &&
        Array.isArray(t.metadata?.chapterNumbers) &&
        t.metadata.chapterNumbers.length > 0 &&
        !Array.isArray(t.metadata?.chapterTitles)
      ) {
        const chapterTitles = (t.metadata.chapterNumbers as unknown[])
          .map((n) => (typeof n === "number" ? n : parseInt(String(n), 10)))
          .map((n) => courseOrder.moduleTitleByChapter.get(n))
          .filter((title): title is string => Boolean(title));
        if (chapterTitles.length > 0) {
          return {
            ...t,
            metadata: {
              ...t.metadata,
              chapterTitles,
            },
          };
        }
      }
      return t;
    });
  }

  private async getStudiedDatesSet(
    actor: Actor,
    validTz: string,
  ): Promise<Set<string>> {
    const studiedDates = new Set<string>();
    const [plans, sessions] = await Promise.all([
      this.deps.dailyPlanStore.listPlansByUser
        ? this.deps.dailyPlanStore.listPlansByUser(actor.userId)
        : Promise.resolve([]),
      this.deps.studySessionStore
        ? this.deps.studySessionStore.listByUser(actor.userId)
        : Promise.resolve([]),
    ]);

    for (const p of plans) {
      if (p.completedDurationMinutes > 0) {
        studiedDates.add(p.planDate);
      }
    }
    for (const s of sessions) {
      if (s.durationSeconds > 0 && s.startedAt) {
        const d = new Date(s.startedAt);
        if (!isNaN(d.getTime())) {
          const parts = getLocalDateParts(d, validTz);
          studiedDates.add(
            formatLocalDateString(parts.year, parts.month, parts.day),
          );
        }
      }
    }
    return studiedDates;
  }

  async getWeeklyOverview(
    actor: Actor,
    options?: { timeZone?: string; referenceDate?: Date },
  ): Promise<WeeklyOverviewResult> {
    const validTz = validateTimezone(options?.timeZone);
    const now = options?.referenceDate ?? new Date();
    const todayDate = this.resolveLocalDate(now, validTz);
    const weekRange = getPersianWeekDates(now, validTz);

    const [prefs, plans, sessions] = await Promise.all([
      this.getUserPreferences(actor),
      this.deps.dailyPlanStore.listPlansByUser
        ? this.deps.dailyPlanStore.listPlansByUser(actor.userId)
        : Promise.resolve([]),
      this.deps.studySessionStore
        ? this.deps.studySessionStore.listByUser(actor.userId)
        : Promise.resolve([]),
    ]);

    const planIds = plans.map((p) => p.id);
    const allTasks =
      planIds.length > 0 && this.deps.dailyPlanStore.listTasksByPlanIds
        ? await this.deps.dailyPlanStore.listTasksByPlanIds(planIds)
        : [];

    const tasksByPlanId = new Map<string, StudyTask[]>();
    for (const t of allTasks) {
      const list = tasksByPlanId.get(t.planId) ?? [];
      list.push(t);
      tasksByPlanId.set(t.planId, list);
    }

    // Fallback: if listTasksByPlanIds wasn't available, fetch tasks for current week's plans
    if (!this.deps.dailyPlanStore.listTasksByPlanIds) {
      const weekSet = new Set(weekRange.thisWeekDailyDates);
      for (const p of plans) {
        if (weekSet.has(p.planDate)) {
          const pTasks = await this.deps.dailyPlanStore.listTasksByPlan(p.id);
          tasksByPlanId.set(p.id, pTasks);
        }
      }
    }

    const summary = buildWeeklyPlannerSummary({
      weekDates: weekRange.thisWeekDailyDates,
      todayDate,
      plans,
      tasksByPlanId,
      sessions,
      preferredTargetMinutes: prefs.dailyTargetMinutes,
      restDays: prefs.restDays,
      timeZone: validTz,
    });

    const consistency = calculateStudyConsistency({
      plans,
      tasksByPlanId,
      sessions,
      currentWeekDates: weekRange.thisWeekDailyDates,
      todayDate,
      restDays: prefs.restDays,
      defaultTargetMinutes: prefs.dailyTargetMinutes,
      timeZone: validTz,
    });

    return { summary, consistency };
  }

  private summarizePlanTasks(
    tasks: readonly StudyTask[],
    fallbackStatus: DailyStudyPlan["status"],
  ): {
    status: DailyStudyPlan["status"];
    completedDurationMinutes: number;
  } {
    const mainTasks = tasks.filter(
      (t) => t.metadata?.category !== "extra_practice",
    );
    const completedMain = mainTasks.filter((t) => t.status === "completed");
    const completedDurationMinutes = completedMain.reduce(
      (sum, t) => sum + t.estimatedMinutes,
      0,
    );
    const isMainResolved =
      mainTasks.length > 0 &&
      mainTasks.every(
        (t) => t.status === "completed" || t.status === "skipped",
      );
    const status: DailyStudyPlan["status"] = isMainResolved
      ? "completed"
      : completedMain.length > 0
        ? "in_progress"
        : fallbackStatus;
    return { status, completedDurationMinutes };
  }

  private async computeExamRemainingRatio(
    actor: Actor,
    courseId: string,
  ): Promise<number | null> {
    const modules = (await this.deps.moduleStore.listByCourse(courseId)).filter(
      (m) => !m.deletedAt,
    );
    const moduleIds = modules.map((m) => m.id);
    if (moduleIds.length === 0) return null;

    const publishedLessons = (
      await this.deps.lessonStore.listByModules(moduleIds)
    ).filter((l) => !l.deletedAt && l.publicationStatus === "published");
    if (publishedLessons.length === 0) return null;

    const progressRecords = await this.deps.progressStore.listByUserAndCourse(
      actor.userId,
      courseId,
    );
    const completedSet = new Set(
      progressRecords.filter((p) => p.completed).map((p) => p.lessonId),
    );
    const completedCount = publishedLessons.filter((l) =>
      completedSet.has(l.id),
    ).length;
    return Math.max(
      0,
      Math.min(
        1,
        (publishedLessons.length - completedCount) / publishedLessons.length,
      ),
    );
  }

  /**
   * Resolves the calendar date (YYYY-MM-DD) for a given timezone or default.
   */
  resolveLocalDate(referenceDate: Date = new Date(), timeZone?: string): string {
    const validTz = validateTimezone(timeZone);
    const parts = getLocalDateParts(referenceDate, validTz);
    return formatLocalDateString(parts.year, parts.month, parts.day);
  }

  /**
   * Get or lazily create a Daily Study Plan for the authenticated actor.
   *
   * Idempotent & race-condition safe:
   * 1. Checks if plan already exists for (userId, planDate).
   * 2. If exists, synchronizes completion status with latest real activity and returns it.
   * 3. If does not exist, collects candidates from real learning state, packs them into daily capacity,
   *    and persists the plan with tasks.
   */
  async getOrCreateDailyPlan(
    actor: Actor,
    planDate?: string,
    options?: {
      targetMinutes?: number;
      timeZone?: string;
    },
  ): Promise<DailyPlanResult> {
    const validTz = validateTimezone(options?.timeZone);
    const targetDate =
      planDate && /^\d{4}-\d{2}-\d{2}$/.test(planDate)
        ? planDate
        : this.resolveLocalDate(new Date(), validTz);

    const savedPrefs = this.deps.dailyPlanStore.getUserPreferences
      ? await this.deps.dailyPlanStore.getUserPreferences(actor.userId)
      : undefined;
    const prefs = await this.getUserPreferences(actor);
    const preferredTargetMinutes = prefs.dailyTargetMinutes;
    const restDays = prefs.restDays;
    const isTodayRestDay = restDays.includes(
      getWeekdayIndexFromDateString(targetDate),
    );
    const existingPlan = await this.deps.dailyPlanStore.findByUserAndDate(
      actor.userId,
      targetDate,
    );

    const userCourses = await this.deps.courseStore.listUserCourses(
      actor.userId,
      undefined,
      this.deps.systemOrganizationId,
    );
    const activeCourses = userCourses.filter(
      (c) => !c.deletedAt && c.status !== "archived",
    );

    const now = new Date();
    let nearestExamDays: number | null = null;
    let nearestExamCourseId: string | null = null;
    for (const c of activeCourses) {
      if (c.examDate) {
        const days = calculateExamDaysRemaining(c.examDate, now, validTz);
        if (days !== null && days >= 0) {
          if (nearestExamDays === null || days < nearestExamDays) {
            nearestExamDays = days;
            nearestExamCourseId = c.id;
          }
        }
      }
    }

    const remainingContentRatio =
      nearestExamCourseId !== null
        ? await this.computeExamRemainingRatio(actor, nearestExamCourseId)
        : null;

    const targetMinutes = isTodayRestDay
      ? 0
      : options?.targetMinutes && options.targetMinutes > 0
        ? this.clampTargetMinutes(options.targetMinutes)
        : resolveAdaptiveDailyDuration({
            preferredMinutes: preferredTargetMinutes,
            daysUntilExam: nearestExamDays,
            remainingContentRatio,
            isRestDay: isTodayRestDay,
          });

    if (existingPlan) {
      const synced = await this.syncPlanCompletionInternal(actor, existingPlan);
      const hasExplicitPreference =
        savedPrefs !== undefined || options?.targetMinutes !== undefined;
      const isStaleLegacyLargePlan =
        !synced.plan.isRestDay &&
        targetMinutes > 0 &&
        synced.plan.targetDurationMinutes >= 240 &&
        targetMinutes < synced.plan.targetDurationMinutes;
      const isStaleUnstartedPlan =
        !synced.plan.isRestDay &&
        targetMinutes > 0 &&
        synced.plan.targetDurationMinutes !== targetMinutes &&
        synced.plan.completedDurationMinutes === 0 &&
        synced.tasks.every((t) => t.status === "pending") &&
        hasExplicitPreference;

      if (isStaleLegacyLargePlan || isStaleUnstartedPlan) {
        return this.regenerateDailyPlan(actor, targetDate, {
          targetMinutes,
          timeZone: validTz,
          persistPreference: false,
        });
      }

      const enrichedTasks = await this.enrichReadLessonMetadata(synced.tasks);
      const studiedDates = await this.getStudiedDatesSet(actor, validTz);
      const shaped = assessStudyReturnAndShapeCandidates({
        candidates: [],
        studiedDates,
        todayDate: targetDate,
        targetMinutes: synced.plan.targetDurationMinutes,
      });
      return {
        ...synced,
        tasks: enrichedTasks,
        preferredTargetMinutes,
        restDays,
        returnSummary: shaped.returnSummary,
      };
    }

    let selectedCandidates: PlannerCandidate[] = [];
    let returnSummary: StudyReturnAssessment | null = null;

    if (targetMinutes > 0) {
      const budget = resolveExamUrgencyBudget(nearestExamDays, targetMinutes);
      const [rawCandidates, studiedDates] = await Promise.all([
        this.collectCandidates(actor, activeCourses, now, validTz, {
          targetMinutes,
        }),
        this.getStudiedDatesSet(actor, validTz),
      ]);
      const shaped = assessStudyReturnAndShapeCandidates({
        candidates: rawCandidates,
        studiedDates,
        todayDate: targetDate,
        targetMinutes,
      });
      returnSummary = shaped.returnSummary;

      const mainCandidates = shaped.candidates.filter(
        (c) => c.metadata?.category !== "extra_practice",
      );
      const extraCandidates = shaped.candidates.filter(
        (c) => c.metadata?.category === "extra_practice",
      );

      const capacityResult = selectCandidatesForDailyPlan(
        mainCandidates,
        targetMinutes,
        {
          allowOversizedFirst: true,
          budget,
          maxTasks: getTargetTaskCountLimit(targetMinutes),
        },
      );
      selectedCandidates = [...capacityResult.selectedCandidates];
      if (extraCandidates.length > 0) {
        selectedCandidates.push({
          ...extraCandidates[0],
          metadata: {
            ...extraCandidates[0].metadata,
            category: "extra_practice",
            isOptional: true,
          },
        });
      }
    }

    const planId = randomUUID();
    const newPlan: Omit<DailyStudyPlan, "createdAt" | "updatedAt"> = {
      id: planId,
      userId: actor.userId,
      planDate: targetDate,
      status: selectedCandidates.length === 0 ? "pending" : "in_progress",
      targetDurationMinutes: targetMinutes,
      completedDurationMinutes: 0,
      isRestDay: isTodayRestDay,
    };

    const newTasks: Array<Omit<StudyTask, "createdAt" | "updatedAt">> =
      selectedCandidates.map((c, index) => ({
        id: randomUUID(),
        planId,
        userId: actor.userId,
        taskType: c.type,
        status: "pending",
        title: c.title,
        description: c.description ?? null,
        courseId: c.courseId ?? null,
        moduleId: c.moduleId ?? null,
        lessonId: c.lessonId ?? null,
        quizId: c.quizId ?? null,
        priority: index + 1,
        estimatedMinutes: c.estimatedMinutes,
        completedAt: null,
        metadata: c.metadata ?? {},
      }));

    const result = await this.deps.dailyPlanStore.createPlanWithTasks(
      newPlan,
      newTasks,
    );

    // Run synchronization to catch any tasks that might already be complete
    const synced = await this.syncPlanCompletionInternal(
      actor,
      result.plan,
      result.tasks,
    );
    return {
      ...synced,
      preferredTargetMinutes,
      restDays,
      returnSummary,
    };
  }

  /**
   * Regenerates a daily study plan:
   * - Preserves already completed tasks.
   * - Computes fresh candidates for the remaining time.
   * - Replaces only the uncompleted tasks.
   */
  async regenerateDailyPlan(
    actor: Actor,
    planDate?: string,
    options?: {
      targetMinutes?: number;
      timeZone?: string;
      persistPreference?: boolean;
    },
  ): Promise<DailyPlanResult> {
    const validTz = validateTimezone(options?.timeZone);
    const targetDate =
      planDate && /^\d{4}-\d{2}-\d{2}$/.test(planDate)
        ? planDate
        : this.resolveLocalDate(new Date(), validTz);

    if (
      options?.persistPreference !== false &&
      options?.targetMinutes &&
      options.targetMinutes > 0
    ) {
      await this.setUserTargetMinutes(actor, options.targetMinutes);
    }

    const existing = await this.deps.dailyPlanStore.findByUserAndDate(
      actor.userId,
      targetDate,
    );

    if (!existing) {
      return this.getOrCreateDailyPlan(actor, targetDate, options);
    }

    const prefs = await this.getUserPreferences(actor);
    const preferredTargetMinutes = prefs.dailyTargetMinutes;
    const restDays = prefs.restDays;
    const currentTasks = await this.deps.dailyPlanStore.listTasksByPlan(
      existing.id,
    );

    const completedMainTasks = currentTasks.filter(
      (t) => t.status === "completed" && t.metadata?.category !== "extra_practice",
    );
    const preservedTasks = currentTasks.filter(
      (t) => t.status === "completed" || t.status === "skipped",
    );
    const preservedMainTasks = preservedTasks.filter(
      (t) => t.metadata?.category !== "extra_practice",
    );
    const preservedExtraTasks = preservedTasks.filter(
      (t) => t.metadata?.category === "extra_practice",
    );
    const completedMinutes = completedMainTasks.reduce(
      (sum, t) => sum + t.estimatedMinutes,
      0,
    );

    // Fetch user's active courses to inspect upcoming exams and determine budget
    const userCourses = await this.deps.courseStore.listUserCourses(
      actor.userId,
      undefined,
      this.deps.systemOrganizationId,
    );
    const activeCourses = userCourses.filter(
      (c) => !c.deletedAt && c.status !== "archived",
    );

    const now = new Date();
    let nearestExamDays: number | null = null;
    let nearestExamCourseId: string | null = null;
    for (const c of activeCourses) {
      if (c.examDate) {
        const days = calculateExamDaysRemaining(c.examDate, now, validTz);
        if (days !== null && days >= 0) {
          if (nearestExamDays === null || days < nearestExamDays) {
            nearestExamDays = days;
            nearestExamCourseId = c.id;
          }
        }
      }
    }

    const remainingContentRatio =
      nearestExamCourseId !== null
        ? await this.computeExamRemainingRatio(actor, nearestExamCourseId)
        : null;

    const requestedTarget =
      options?.targetMinutes && options.targetMinutes > 0
        ? this.clampTargetMinutes(options.targetMinutes)
        : undefined;
    const isRestDay = Boolean(existing.isRestDay);
    const targetMinutes = isRestDay
      ? 0
      : requestedTarget ??
        resolveAdaptiveDailyDuration({
          preferredMinutes:
            preferredTargetMinutes > 0
              ? preferredTargetMinutes
              : existing.targetDurationMinutes > 0
                ? existing.targetDurationMinutes
                : STUDY_PLANNER_CONFIG.DEFAULT_TARGET_MINUTES,
          daysUntilExam: nearestExamDays,
          remainingContentRatio,
          isRestDay,
        });
    const budget = resolveExamUrgencyBudget(nearestExamDays, targetMinutes);
    const remainingMinutes = Math.max(0, targetMinutes - completedMinutes);

    // Exclude resources already covered by completed or skipped tasks today
    const preservedLessonIds = new Set(
      preservedTasks.map((t) => t.lessonId).filter(Boolean),
    );
    const preservedQuizIds = new Set(
      preservedTasks.map((t) => t.quizId).filter(Boolean),
    );

    let newTasksToInsert: Array<Omit<StudyTask, "createdAt" | "updatedAt">> = [];
    let returnSummary: StudyReturnAssessment | null = null;

    if (targetMinutes > 0) {
      const [rawCandidates, studiedDates] = await Promise.all([
        this.collectCandidates(actor, activeCourses, now, validTz, {
          targetMinutes,
        }),
        this.getStudiedDatesSet(actor, validTz),
      ]);
      const shaped = assessStudyReturnAndShapeCandidates({
        candidates: rawCandidates,
        studiedDates,
        todayDate: targetDate,
        targetMinutes,
      });
      returnSummary = shaped.returnSummary;
      const freshCandidates = shaped.candidates.filter((c) => {
        if (c.lessonId && preservedLessonIds.has(c.lessonId)) return false;
        if (c.quizId && preservedQuizIds.has(c.quizId)) return false;
        return true;
      });

      const freshMainCandidates = freshCandidates.filter(
        (c) => c.metadata?.category !== "extra_practice",
      );
      const freshExtraCandidates = freshCandidates.filter(
        (c) => c.metadata?.category === "extra_practice",
      );

      let selectedForInsert: PlannerCandidate[] = [];
      if (remainingMinutes > 0) {
        const remainingTaskLimit = Math.max(
          1,
          getTargetTaskCountLimit(targetMinutes) - preservedMainTasks.length,
        );
        const capacityResult = selectCandidatesForDailyPlan(
          freshMainCandidates,
          remainingMinutes,
          {
            allowOversizedFirst: true,
            budget,
            maxTasks: remainingTaskLimit,
          },
        );
        selectedForInsert = [...capacityResult.selectedCandidates];
      }

      if (preservedExtraTasks.length === 0 && freshExtraCandidates.length > 0) {
        selectedForInsert.push({
          ...freshExtraCandidates[0],
          metadata: {
            ...freshExtraCandidates[0].metadata,
            category: "extra_practice",
            isOptional: true,
          },
        });
      }

      let priorityOffset = preservedTasks.length;
      newTasksToInsert = selectedForInsert.map((c) => ({
        id: randomUUID(),
        planId: existing.id,
        userId: actor.userId,
        taskType: c.type,
        status: "pending",
        title: c.title,
        description: c.description ?? null,
        courseId: c.courseId ?? null,
        moduleId: c.moduleId ?? null,
        lessonId: c.lessonId ?? null,
        quizId: c.quizId ?? null,
        priority: ++priorityOffset,
        estimatedMinutes: c.estimatedMinutes,
        completedAt: null,
        metadata: c.metadata ?? {},
      }));
    }

    const updatedTasks = await this.deps.dailyPlanStore.replaceTasksForPlan(
      existing.id,
      newTasksToInsert,
    );

    // Deduplicate by task ID because stores may return all plan tasks or only newly inserted ones
    const taskById = new Map<string, StudyTask>();
    for (const t of preservedTasks) {
      taskById.set(t.id, t);
    }
    for (const t of updatedTasks) {
      taskById.set(t.id, t);
    }
    const allTasks = Array.from(taskById.values()).sort(
      (a, b) => a.priority - b.priority,
    );

    const { status: updatedStatus, completedDurationMinutes } =
      this.summarizePlanTasks(allTasks, "pending");

    const updatedPlan = await this.deps.dailyPlanStore.updatePlan({
      ...existing,
      status: updatedStatus,
      targetDurationMinutes: targetMinutes,
      completedDurationMinutes,
      updatedAt: new Date().toISOString(),
    });

    return {
      plan: updatedPlan,
      tasks: allTasks,
      preferredTargetMinutes,
      restDays,
      returnSummary,
    };
  }

  /**
   * Updates status of an individual study task (e.g. manual toggle or skip).
   */
  async updateTaskStatus(
    actor: Actor,
    taskId: string,
    status: StudyTaskStatus,
  ): Promise<StudyTask> {
    const task = await this.deps.dailyPlanStore.findTaskById(taskId);
    if (!task || task.userId !== actor.userId) {
      throw new DomainError("not_found", "Study task not found");
    }

    const now = new Date().toISOString();
    const completedAt = status === "completed" ? now : null;

    const updated = await this.deps.dailyPlanStore.updateTaskStatus(
      taskId,
      status,
      completedAt,
    );

    if (!updated) {
      throw new DomainError("not_found", "Study task not found");
    }

    // Sync parent plan summary (only main plan tasks affect main plan duration/status)
    const plan = await this.deps.dailyPlanStore.findById(updated.planId);
    if (plan) {
      const allTasks = await this.deps.dailyPlanStore.listTasksByPlan(plan.id);
      const { status: planStatus, completedDurationMinutes } =
        this.summarizePlanTasks(allTasks, "pending");

      await this.deps.dailyPlanStore.updatePlan({
        ...plan,
        status: planStatus,
        completedDurationMinutes,
        updatedAt: now,
      });
    }

    return updated;
  }

  /**
   * Internal synchronization: Checks real user learning activity against plan tasks
   * and auto-advances tasks to 'completed' when real activity is recorded.
   */
  private async syncPlanCompletionInternal(
    actor: Actor,
    plan: DailyStudyPlan,
    providedTasks?: StudyTask[],
  ): Promise<{ plan: DailyStudyPlan; tasks: StudyTask[] }> {
    const tasks =
      providedTasks ??
      (await this.deps.dailyPlanStore.listTasksByPlan(plan.id));

    if (tasks.length === 0) {
      return { plan, tasks: [] };
    }

    const now = new Date();
    const nowIso = now.toISOString();

    const [userSchedules, allAttempts] = await Promise.all([
      this.deps.userFlashcardScheduleStore.listByUser(actor.userId),
      this.deps.quizAttemptStore.listByUser(actor.userId),
    ]);

    const scheduleByCardId = new Map(
      userSchedules.map((s) => [s.flashcardId, s]),
    );

    const isOrphanedTask = (task: StudyTask): boolean => {
      if (task.taskType === "read_lesson") {
        return !task.lessonId || !task.courseId;
      }
      if (
        task.taskType === "take_quiz" ||
        task.taskType === "review_wrong_answers"
      ) {
        return !task.quizId;
      }
      if (task.taskType === "review_flashcards") {
        const stage = task.metadata?.learningStage;
        const hasLessonIds =
          Array.isArray(task.metadata?.lessonIds) &&
          task.metadata.lessonIds.length > 0;
        if (stage === "TARGETED_FLASHCARDS") {
          return (!task.lessonId && !hasLessonIds) || !task.courseId;
        }
        if (stage === "STUDIED_FLASHCARDS" || task.metadata?.isNewLearning) {
          return (!task.lessonId && !hasLessonIds) || !task.courseId;
        }
        // Course-scoped SRS due task whose course was deleted
        if (task.metadata?.courseName && !task.courseId) {
          return true;
        }
      }
      return false;
    };

    let planMutated = false;
    const updatedTasks: StudyTask[] = [];

    for (const task of tasks) {
      if (task.status === "completed" || task.status === "skipped") {
        updatedTasks.push(task);
        continue;
      }

      if (isOrphanedTask(task)) {
        planMutated = true;
        const updated = await this.deps.dailyPlanStore.updateTaskStatus(
          task.id,
          "skipped",
          null,
        );
        updatedTasks.push(updated ?? { ...task, status: "skipped", completedAt: null });
        continue;
      }

      let isCompletedNow = false;

      // 1. Sync Lesson Tasks
      if (task.taskType === "read_lesson" && task.lessonId) {
        const progress = await this.deps.progressStore.findByUserAndLesson(
          actor.userId,
          task.lessonId as LessonId,
        );
        if (progress?.completed) {
          isCompletedNow = true;
        }
      }

      // 2. Sync Flashcard Tasks
      if (task.taskType === "review_flashcards") {
        const learningStage = task.metadata?.learningStage;
        const courseFlashcards = task.courseId
          ? (await this.deps.flashcardStore.listByCourse(task.courseId as CourseId)).filter(
              (f) => !f.deletedAt,
            )
          : [];

        const metaLessonIds = Array.isArray(task.metadata?.lessonIds)
          ? (task.metadata.lessonIds as string[])
          : [];
        const targetLessonIdSet =
          metaLessonIds.length > 0
            ? new Set(metaLessonIds)
            : task.lessonId
              ? new Set([task.lessonId])
              : null;

        if (
          (learningStage === "STUDIED_FLASHCARDS" ||
            task.metadata?.isNewLearning) &&
          targetLessonIdSet
        ) {
          const lessonCards = courseFlashcards.filter(
            (f) => f.lessonId && targetLessonIdSet.has(f.lessonId),
          );
          if (
            lessonCards.length > 0 &&
            lessonCards.every((card) => {
              const s = scheduleByCardId.get(card.id);
              return Boolean(s && s.reviewCount > 0);
            })
          ) {
            isCompletedNow = true;
          }
        } else if (
          learningStage === "TARGETED_FLASHCARDS" &&
          targetLessonIdSet
        ) {
          const taskCreatedAtMs = new Date(task.createdAt).getTime();
          const lessonCards = courseFlashcards.filter(
            (f) => f.lessonId && targetLessonIdSet.has(f.lessonId),
          );
          if (
            lessonCards.length > 0 &&
            lessonCards.every((card) => {
              const s = scheduleByCardId.get(card.id);
              if (!s || s.reviewCount <= 0 || !s.lastReviewedAt) return false;
              const reviewedAtMs = new Date(s.lastReviewedAt).getTime();
              return !isNaN(reviewedAtMs) && reviewedAtMs >= taskCreatedAtMs;
            })
          ) {
            isCompletedNow = true;
          }
        } else {
          // SRS_DUE maintenance flashcards
          let dueRemaining = 0;
          const courseCardIds = task.courseId
            ? new Set(courseFlashcards.map((f) => f.id))
            : null;

          for (const schedule of userSchedules) {
            if (schedule.reviewCount > 0 && schedule.dueAt) {
              if (courseCardIds && !courseCardIds.has(schedule.flashcardId)) {
                continue;
              }
              const dueDate = new Date(schedule.dueAt);
              if (!isNaN(dueDate.getTime()) && dueDate <= now) {
                dueRemaining++;
              }
            }
          }

          // If initially there were due cards and now due count is 0
          const initialDue = (task.metadata?.dueCount as number) ?? 0;
          if (initialDue > 0 && dueRemaining === 0) {
            isCompletedNow = true;
          }
        }
      }

      // 3. Sync Quiz Tasks
      if (
        (task.taskType === "take_quiz" ||
          task.taskType === "review_wrong_answers") &&
        task.quizId
      ) {
        const quizAttempts = allAttempts
          .filter(
            (a) =>
              a.quizId === task.quizId &&
              (a.status === "completed" || a.completedAt != null) &&
              new Date(a.completedAt || a.startedAt) >= new Date(task.createdAt),
          )
          .sort((a, b) => {
            const timeA = new Date(a.completedAt || a.startedAt).getTime();
            const timeB = new Date(b.completedAt || b.startedAt).getTime();
            return timeA - timeB;
          });
        if (quizAttempts.length > 0) {
          const lastAttempt = quizAttempts[quizAttempts.length - 1];
          if (lastAttempt.score >= 70 || task.taskType === "take_quiz") {
            isCompletedNow = true;
          }
        }
      }

      if (isCompletedNow) {
        planMutated = true;
        const updated = await this.deps.dailyPlanStore.updateTaskStatus(
          task.id,
          "completed",
          nowIso,
        );
        updatedTasks.push(updated ?? { ...task, status: "completed", completedAt: nowIso });
      } else {
        updatedTasks.push(task);
      }
    }

    const { status: newStatus, completedDurationMinutes: completedMinutes } =
      this.summarizePlanTasks(updatedTasks, plan.status);

    let updatedPlan = plan;
    if (
      planMutated ||
      plan.completedDurationMinutes !== completedMinutes ||
      plan.status !== newStatus
    ) {
      updatedPlan = await this.deps.dailyPlanStore.updatePlan({
        ...plan,
        status: newStatus,
        completedDurationMinutes: completedMinutes,
        updatedAt: nowIso,
      });
    }

    return {
      plan: updatedPlan,
      tasks: updatedTasks,
    };
  }

  /**
   * Collects all candidate study tasks across all active/enrolled courses for a user.
   *
   * Adaptive Learning Loop:
   * 1. SRS Due Flashcards (Maintenance: reviewCount > 0, dueAt <= now)
   * 2. Weak Quiz Remediation Loop (Targeted Lesson Review -> Targeted Flashcards -> Quiz Retake)
   * 3. New Flashcards for Studied Lessons (Post-study: Lesson completed, flashcards not yet reviewed)
   * 4. Sequential Lesson Progression (Consecutive unread lessons in module/lesson order)
   * 5. Staged Quiz Unlocking (Short quiz unlocked only when lesson completed + flashcards reviewed)
   * 6. Comprehensive / Consolidation Quizzes (Unlocked after significant progression >= 50%)
   * 7. Quiz-Only Course Support (Direct quiz proposals when no lessons exist)
   */
  async collectCandidates(
    actor: Actor,
    activeCoursesInput?: Array<{
      id: string;
      name: string;
      examDate?: string | null;
      examScope?: ExamScope | null;
      deletedAt?: string | null;
      status?: string;
    }>,
    referenceDate: Date = new Date(),
    timeZone?: string,
    options?: { targetMinutes?: number },
  ): Promise<PlannerCandidate[]> {
    const validTz = validateTimezone(timeZone);
    const quizBudgetMinutes = Math.min(
      25,
      Math.max(
        10,
        Math.round(
          (options?.targetMinutes ?? STUDY_PLANNER_CONFIG.DEFAULT_TARGET_MINUTES) *
            0.35,
        ),
      ),
    );
    const candidates: PlannerCandidate[] = [];
    const now = referenceDate;

    // 1. Fetch user's enrolled / accessible courses if not provided
    const userCourses =
      activeCoursesInput ??
      (await this.deps.courseStore.listUserCourses(
        actor.userId,
        undefined,
        this.deps.systemOrganizationId,
      ));

    const activeCourses = userCourses.filter(
      (c) => !c.deletedAt && c.status !== "archived",
    );

    // Map of active upcoming exams per course (daysRemaining >= 0)
    const upcomingExamsMap = new Map<
      string,
      { daysRemaining: number; examScope?: ExamScope | null; courseName: string }
    >();

    for (const c of activeCourses) {
      if (c.examDate) {
        const days = calculateExamDaysRemaining(c.examDate, now, validTz);
        if (days !== null && days >= 0) {
          upcomingExamsMap.set(c.id, {
            daysRemaining: days,
            examScope: c.examScope,
            courseName: c.name,
          });
        }
      }
    }

    // Fetch user flashcard schedules, quiz attempts, and study sessions
    const [userSchedules, allAttempts, allSessions] = await Promise.all([
      this.deps.userFlashcardScheduleStore.listByUser(actor.userId),
      this.deps.quizAttemptStore.listByUser(actor.userId),
      this.deps.studySessionStore
        ? this.deps.studySessionStore.listByUser(actor.userId)
        : Promise.resolve([]),
    ]);

    const userScheduleMap = new Map<string, UserFlashcardScheduleRecord>(
      userSchedules.map((s) => [s.flashcardId, s]),
    );

    // Group attempts by quiz and track recently answered question IDs (last 7 days)
    const attemptsByQuiz = new Map<string, typeof allAttempts>();
    const recentlyAnsweredQuestionIds = new Set<string>();
    const recentCutoffMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;
    for (const a of allAttempts) {
      if (a.quizId) {
        const list = attemptsByQuiz.get(a.quizId) ?? [];
        list.push(a);
        attemptsByQuiz.set(a.quizId, list);
      }
      const attemptTimeMs = new Date(a.completedAt || a.startedAt).getTime();
      if (!isNaN(attemptTimeMs) && attemptTimeMs >= recentCutoffMs && a.answers) {
        for (const qId of Object.keys(a.answers)) {
          recentlyAnsweredQuestionIds.add(qId);
        }
      }
    }

    // Set of lessons with active/recent study sessions for partial progress detection
    const activeLessonSessionIds = new Set(
      allSessions
        .filter((s) => s.activityType === "lesson" && s.lessonId)
        .map((s) => s.lessonId as string),
    );

    // -----------------------------------------------------------------------
    // A. Due Flashcards Candidates (Scoped per Course, Valid Review History)
    // -----------------------------------------------------------------------
    const dueSchedules = userSchedules.filter((s) => {
      if (!s.dueAt || s.reviewCount === 0) return false;
      const dueDate = new Date(s.dueAt);
      return !isNaN(dueDate.getTime()) && dueDate <= now;
    });

    const processedDueScheduleIds = new Set<string>();
    const srsDueCourseIds = new Set<string>();

    for (const course of activeCourses) {
      const courseId = course.id;
      const examInfo = upcomingExamsMap.get(courseId);
      const isExamActive = Boolean(examInfo && examInfo.daysRemaining >= 0);

      // Fetch flashcards for this specific course
      const courseFlashcards = (
        await this.deps.flashcardStore.listByCourse(courseId)
      ).filter((f) => !f.deletedAt);
      const activeCardIds = new Set(courseFlashcards.map((f) => f.id));

      const courseDueSchedules = dueSchedules.filter((s) =>
        activeCardIds.has(s.flashcardId),
      );

      if (courseDueSchedules.length > 0) {
        srsDueCourseIds.add(courseId);
        for (const s of courseDueSchedules) {
          processedDueScheduleIds.add(s.id);
        }
        const courseDueCount = courseDueSchedules.length;
        const estimatedMinutes = Math.max(
          5,
          Math.min(30, Math.ceil(courseDueCount * 0.5)),
        );
        const inExamScope = isExamActive;
        const examUrgencyBoost = inExamScope
          ? getExamUrgencyPriorityBoost(examInfo!.daysRemaining)
          : 0;

        // Fetch modules and map lessons to extract chapter numbers for due flashcards
        const modules = (await this.deps.moduleStore.listByCourse(courseId))
          .filter((m) => !m.deletedAt)
          .sort((a, b) => a.sortOrder - b.sortOrder);
        const moduleIds = modules.map((m) => m.id);

        const allLessons =
          moduleIds.length > 0
            ? (await this.deps.lessonStore.listByModules(moduleIds)).filter(
                (l) => !l.deletedAt,
              )
            : [];

        const lessonToModuleMap = new Map<string, string>();
        for (const l of allLessons) {
          lessonToModuleMap.set(l.id, l.moduleId);
        }

        const moduleToChapterMap = new Map<string, number>();
        modules.forEach((m, idx) => {
          let chapNum = idx + 1;
          const match = m.title.match(/(?:فصل|chapter)\s*([0-9۰-۹٠-٩]+)/i);
          if (match) {
            const rawDigits = match[1]
              .replace(/[۰٠]/g, "0")
              .replace(/[۱١]/g, "1")
              .replace(/[۲٢]/g, "2")
              .replace(/[۳٣]/g, "3")
              .replace(/[۴٤]/g, "4")
              .replace(/[۵٥]/g, "5")
              .replace(/[۶٦]/g, "6")
              .replace(/[۷٧]/g, "7")
              .replace(/[۸٨]/g, "8")
              .replace(/[۹٩]/g, "9");
            const parsed = parseInt(rawDigits, 10);
            if (!isNaN(parsed) && parsed > 0) {
              chapNum = parsed;
            }
          }
          moduleToChapterMap.set(m.id, chapNum);
        });

        const dueCardIdSet = new Set(
          courseDueSchedules.map((s) => s.flashcardId),
        );
        const dueCards = courseFlashcards.filter((f) => dueCardIdSet.has(f.id));

        const chapterNumberSet = new Set<number>();
        const chapterTitleByNum = new Map<number, string>();
        for (const card of dueCards) {
          if (card.lessonId) {
            const moduleId = lessonToModuleMap.get(card.lessonId);
            if (moduleId) {
              const chapNum = moduleToChapterMap.get(moduleId);
              if (chapNum !== undefined) {
                chapterNumberSet.add(chapNum);
                const modTitle = modules.find((m) => m.id === moduleId)?.title;
                if (modTitle && !chapterTitleByNum.has(chapNum)) {
                  chapterTitleByNum.set(chapNum, modTitle);
                }
              }
            }
          }
        }

        const chapterNumbers = Array.from(chapterNumberSet).sort((a, b) => a - b);
        const chapterTitles = chapterNumbers
          .map((n) => chapterTitleByNum.get(n))
          .filter((t): t is string => Boolean(t));

        let title = `مرور فلش‌کارت‌های ${course.name}`;
        if (chapterNumbers.length === 1) {
          title = `مرور فلش‌کارت‌های فصل ${toPersianDigits(chapterNumbers[0])}`;
        } else if (chapterNumbers.length > 1) {
          title = `مرور فلش‌کارت‌های فصل ${chapterNumbers.map(toPersianDigits).join("، ")}`;
        }

        candidates.push({
          id: `cand:flashcards:due:${courseId}`,
          type: "review_flashcards",
          title,
          description: inExamScope
            ? `${courseDueCount} فلش‌کارت آماده مرور در محدوده امتحان دوره «${course.name}».`
            : `${courseDueCount} فلش‌کارت آماده مرور در دوره «${course.name}».`,
          priority: 1000 + courseDueCount + examUrgencyBoost,
          estimatedMinutes,
          courseId,
          metadata: {
            dueCount: courseDueCount,
            courseName: course.name,
            chapterNumbers,
            ...(chapterTitles.length > 0 ? { chapterTitles } : {}),
            learningStage: "SRS_DUE",
            isExamRelated: Boolean(inExamScope && examInfo),
            ...(inExamScope && examInfo
              ? {
                  examDaysRemaining: examInfo.daysRemaining,
                  examCourseName: course.name,
                }
              : {}),
          },
        });
      }
    }

    // Fallback for general / unassigned due flashcards not belonging to active courses
    const remainingDueSchedules = dueSchedules.filter(
      (s) => !processedDueScheduleIds.has(s.id),
    );
    if (remainingDueSchedules.length > 0) {
      const remainingDueCount = remainingDueSchedules.length;
      const estimatedMinutes = Math.max(
        5,
        Math.min(30, Math.ceil(remainingDueCount * 0.5)),
      );

      candidates.push({
        id: `cand:flashcards:due:all`,
        type: "review_flashcards",
        title: "مرور فلش‌کارت‌های سررسیدشده",
        description: `${remainingDueCount} فلش‌کارت آماده مرور است.`,
        priority: 1000 + remainingDueCount,
        estimatedMinutes,
        metadata: {
          dueCount: remainingDueCount,
          learningStage: "SRS_DUE",
        },
      });
    }

    // -----------------------------------------------------------------------
    // B. Course-Specific Adaptive Learning Stages
    // -----------------------------------------------------------------------
    let accessSnapshotPromise: Promise<UserAccessSnapshot | undefined> | undefined;
    const getAccessSnapshot = (): Promise<UserAccessSnapshot | undefined> => {
      if (!accessSnapshotPromise) {
        const svc = this.deps.entitlementService;
        accessSnapshotPromise =
          svc && typeof svc.createAccessSnapshot === "function"
            ? svc.createAccessSnapshot(actor)
            : Promise.resolve(undefined);
      }
      return accessSnapshotPromise;
    };

    for (const course of activeCourses) {
      const courseId = course.id;
      const examInfo = upcomingExamsMap.get(courseId);
      const isExamActive = Boolean(examInfo && examInfo.daysRemaining >= 0);

      // 1. Fetch modules and published lessons in strict order (moduleOrder, lessonOrder)
      const modules = (await this.deps.moduleStore.listByCourse(courseId))
        .filter((m) => !m.deletedAt)
        .sort((a, b) => a.sortOrder - b.sortOrder);

      const moduleIds = modules.map((m) => m.id);
      const allLessons =
        moduleIds.length > 0
          ? await this.deps.lessonStore.listByModules(moduleIds)
          : [];

      const publishedLessons = allLessons
        .filter((l) => !l.deletedAt && l.publicationStatus === "published")
        .sort((a, b) => a.sortOrder - b.sortOrder);

      const moduleOrderMap = new Map(modules.map((m, idx) => [m.id, idx]));
      publishedLessons.sort((a, b) => {
        const modA = moduleOrderMap.get(a.moduleId) ?? 0;
        const modB = moduleOrderMap.get(b.moduleId) ?? 0;
        if (modA !== modB) return modA - modB;
        return a.sortOrder - b.sortOrder;
      });

      const lessonMap = new Map<string, LessonRecord>(
        publishedLessons.map((l) => [l.id, l]),
      );
      const lessonOrderMap = new Map<string, number>(
        publishedLessons.map((l, idx) => [l.id, idx + 1]),
      );
      const lessonToModuleMap = new Map<string, string>(
        publishedLessons.map((l) => [l.id, l.moduleId]),
      );

      // Group published lessons by module
      const moduleToLessonsMap = new Map<string, LessonRecord[]>();
      for (const m of modules) {
        moduleToLessonsMap.set(
          m.id,
          publishedLessons.filter((l) => l.moduleId === m.id),
        );
      }

      // 2. Fetch flashcards for this course
      const courseFlashcards = (
        await this.deps.flashcardStore.listByCourse(courseId)
      ).filter((f) => !f.deletedAt);

      const flashcardsByLesson = new Map<string, FlashcardRecord[]>();
      const flashcardsByModule = new Map<string, FlashcardRecord[]>();

      for (const card of courseFlashcards) {
        if (card.lessonId) {
          const list = flashcardsByLesson.get(card.lessonId) ?? [];
          list.push(card);
          flashcardsByLesson.set(card.lessonId, list);

          const modId = lessonToModuleMap.get(card.lessonId);
          if (modId) {
            const mList = flashcardsByModule.get(modId) ?? [];
            mList.push(card);
            flashcardsByModule.set(modId, mList);
          }
        }
      }

      // Helper: evaluate flashcard completion/review state for a lesson
      const getLessonFlashcardsState = (lessonId: string) => {
        const cards = flashcardsByLesson.get(lessonId) ?? [];
        if (cards.length === 0) {
          return { count: 0, dueCount: 0, unreviewedCount: 0, isReviewed: true };
        }
        let dueCount = 0;
        let unreviewedCount = 0;
        for (const c of cards) {
          const s = userScheduleMap.get(c.id);
          if (!s || s.reviewCount === 0) {
            unreviewedCount++;
          } else if (s.dueAt && new Date(s.dueAt) <= now) {
            dueCount++;
          }
        }
        return {
          count: cards.length,
          dueCount,
          unreviewedCount,
          isReviewed: unreviewedCount === 0,
        };
      };

      // 3. Progress check for course
      const progressRecords = await this.deps.progressStore.listByUserAndCourse(
        actor.userId,
        courseId,
      );
      const progressMap = new Map(progressRecords.map((p) => [p.lessonId, p]));
      const completedLessonIds = new Set(
        progressRecords.filter((p) => p.completed).map((p) => p.lessonId),
      );
      const completedLessonsCount = publishedLessons.filter((l) =>
        completedLessonIds.has(l.id),
      ).length;
      const totalLessonsCount = publishedLessons.length;
      const courseProgressPercent =
        totalLessonsCount > 0
          ? (completedLessonsCount / totalLessonsCount) * 100
          : 0;

      // 4. Fetch published quizzes for course
      const publishedQuizzes = (
        await this.deps.quizStore.listByCourse(courseId)
      ).filter((q) => !q.deletedAt && q.status === "published");

      // In-scope module titles for exam boost check
      const inScopeModuleTitles = new Set(
        modules
          .filter((m) => examInfo?.examScope?.moduleIds?.includes(m.id))
          .map((m) => m.title.trim().toLowerCase()),
      );

      // ---------------------------------------------------------------------
      // 5. Weak Quiz Remediation Loop (Targeted Review -> Flashcards -> Retake)
      // ---------------------------------------------------------------------
      const targetedLessonIds = new Set<string>();
      const quizIdsAlreadyAdded = new Set<string>();
      let hasTargetedFlashcardsForCourse = false;

      for (const quiz of publishedQuizzes) {
        const matchesTopic = Boolean(
          quiz.topic && inScopeModuleTitles.has(quiz.topic.trim().toLowerCase()),
        );
        const inExamScope = isExamActive && matchesTopic;
        const examUrgencyBoost = inExamScope
          ? getExamUrgencyPriorityBoost(examInfo!.daysRemaining)
          : 0;

        const quizAttempts = attemptsByQuiz.get(quiz.id) ?? [];
        if (quizAttempts.length === 0) continue;

        // Sort attempts ascending by date
        quizAttempts.sort((a, b) => {
          const timeA = new Date(a.completedAt || a.startedAt).getTime();
          const timeB = new Date(b.completedAt || b.startedAt).getTime();
          return timeA - timeB;
        });

        const latestAttempt = quizAttempts[quizAttempts.length - 1];
        if (latestAttempt.score < 70) {
          const lastScore = Math.round(latestAttempt.score);

          // Resolve weak lesson IDs & quiz questions
          let weakLessonIds: string[] = [];
          let quizQuestions: Awaited<
            ReturnType<NonNullable<StudyPlannerServiceDeps["quizQuestionStore"]>["listByQuiz"]>
          > = [];

          if (this.deps.quizQuestionStore) {
            quizQuestions = (
              await this.deps.quizQuestionStore.listByQuiz(quiz.id)
            ).filter((q) => !q.deletedAt);
            const wrongQuestions = quizQuestions.filter((q) => {
              const userAns = latestAttempt.answers?.[q.id];
              if (userAns === undefined) return true;
              return JSON.stringify(userAns) !== JSON.stringify(q.correctAnswer);
            });

            weakLessonIds = Array.from(
              new Set(
                wrongQuestions
                  .map((q) => q.lessonId || q.lesson?.id)
                  .filter(Boolean),
              ),
            ) as string[];
          }

          if (weakLessonIds.length === 0) {
            // Fallback to quiz topic / module matching
            const matchedMod = modules.find((m) => {
              if (
                quiz.topic &&
                m.title.trim().toLowerCase() === quiz.topic.trim().toLowerCase()
              ) {
                return true;
              }
              const modMatch = m.title.match(/(?:فصل|chapter)\s*([0-9۰-۹٠-٩]+)/i);
              const quizMatch = (quiz.topic || quiz.title).match(
                /(?:فصل|chapter)\s*([0-9۰-۹٠-٩]+)/i,
              );
              return modMatch && quizMatch && modMatch[1] === quizMatch[1];
            });

            if (matchedMod) {
              const modLessons = moduleToLessonsMap.get(matchedMod.id) ?? [];
              weakLessonIds = modLessons.map((l) => l.id);
            }
          }

          // A. Targeted Weak Lesson Review Candidates
          for (const weakLessonId of weakLessonIds) {
            const weakLesson = lessonMap.get(weakLessonId);
            if (!weakLesson) continue;

            const prog = progressMap.get(weakLessonId);
            const isRestudied =
              prog?.updatedAt &&
              new Date(prog.updatedAt) >
                new Date(latestAttempt.completedAt || latestAttempt.startedAt);

            if (!isRestudied && !targetedLessonIds.has(weakLesson.id)) {
              targetedLessonIds.add(weakLesson.id);
              const estimatedMinutes =
                weakLesson.estimatedMinutes && weakLesson.estimatedMinutes > 0
                  ? weakLesson.estimatedMinutes
                  : STUDY_PLANNER_CONFIG.DEFAULT_LESSON_MINUTES;

              candidates.push({
                id: `cand:lesson:targeted:${weakLesson.id}:${quiz.id}`,
                type: "read_lesson",
                title: `مرور نقاط ضعف: ${weakLesson.title}`,
                description: `مرور درسنامه به دلیل نیاز به تقویت پس از آزمون «${quiz.title}» (${lastScore}٪).`,
                priority: 800 + (100 - lastScore) + examUrgencyBoost,
                estimatedMinutes,
                courseId,
                moduleId: weakLesson.moduleId,
                lessonId: weakLesson.id,
                metadata: {
                  isTargetedReview: true,
                  lastScore,
                  quizTitle: quiz.title,
                  courseName: course.name,
                  lessonNumber: lessonOrderMap.get(weakLesson.id),
                  totalLessons: totalLessonsCount,
                  learningStage: "TARGETED_REVIEW",
                  isExamRelated: Boolean(inExamScope && examInfo),
                  ...(inExamScope && examInfo
                    ? {
                        examDaysRemaining: examInfo.daysRemaining,
                        examCourseName: course.name,
                      }
                    : {}),
                },
              });
            }

            // B. Targeted Flashcards for Weak Scope (skip if course already has SRS_DUE or targeted flashcards)
            const weakCards = flashcardsByLesson.get(weakLessonId) ?? [];
            if (
              weakCards.length > 0 &&
              !srsDueCourseIds.has(courseId) &&
              !hasTargetedFlashcardsForCourse
            ) {
              hasTargetedFlashcardsForCourse = true;
              candidates.push({
                id: `cand:flashcards:weak:${weakLesson.id}`,
                type: "review_flashcards",
                title: `مرور فلش‌کارت‌های نقاط ضعف: ${weakLesson.title}`,
                description: `مرور فلش‌کارت‌های درس «${weakLesson.title}» پس از آزمون.`,
                priority: 780 + examUrgencyBoost,
                estimatedMinutes: Math.max(
                  5,
                  Math.min(20, Math.ceil(weakCards.length * 0.5)),
                ),
                courseId,
                moduleId: weakLesson.moduleId,
                lessonId: weakLesson.id,
                metadata: {
                  isTargetedReview: true,
                  lastScore,
                  courseName: course.name,
                  learningStage: "TARGETED_FLASHCARDS",
                  isExamRelated: Boolean(inExamScope && examInfo),
                  ...(inExamScope && examInfo
                    ? {
                        examDaysRemaining: examInfo.daysRemaining,
                        examCourseName: course.name,
                      }
                    : {}),
                },
              });
            }
          }

          // C. Quiz Retake Candidate (smart question selection)
          const retakeSelection =
            quizQuestions.length > 0
              ? selectQuizQuestionsForPlan({
                  questions: quizQuestions.map((q) => ({
                    id: q.id,
                    lessonId: q.lessonId || q.lesson?.id || null,
                    topic: q.topic ?? quiz.topic ?? null,
                    difficulty: q.difficulty ?? quiz.difficulty ?? null,
                  })),
                  allocatedMinutes: quizBudgetMinutes,
                  quizDifficulty: quiz.difficulty ?? null,
                  weakLessonIds: new Set(weakLessonIds),
                  recentlyAnsweredQuestionIds,
                })
              : null;

          if (!this.deps.quizQuestionStore || quizQuestions.length === 0 || (retakeSelection && retakeSelection.questionCount > 0)) {
            quizIdsAlreadyAdded.add(quiz.id);
            const retakeMinutes =
              retakeSelection && retakeSelection.questionCount > 0
                ? retakeSelection.estimatedMinutes
                : STUDY_PLANNER_CONFIG.DEFAULT_WRONG_ANSWERS_MINUTES;
            candidates.push({
              id: `cand:quiz:weak:${quiz.id}`,
              type: "review_wrong_answers",
              title: `مرور و آزمون مجدد: ${quiz.title}`,
              description: `عملکرد اخیر در این آزمون (${lastScore}٪) نیازمند تمرین است.`,
              priority: 750 + (100 - lastScore) + examUrgencyBoost,
              estimatedMinutes: retakeMinutes,
              courseId,
              quizId: quiz.id,
              metadata: {
                lastScore,
                quizTitle: quiz.title,
                courseName: course.name,
                learningStage: "QUIZ_RETAKE",
                ...(retakeSelection && retakeSelection.questionCount > 0
                  ? {
                      questionCount: retakeSelection.questionCount,
                      selectedQuestionIds: retakeSelection.selectedQuestionIds,
                    }
                  : {}),
                isExamRelated: Boolean(inExamScope && examInfo),
                ...(inExamScope && examInfo
                  ? {
                      examDaysRemaining: examInfo.daysRemaining,
                      examCourseName: course.name,
                    }
                  : {}),
              },
            });
          }
        }
      }

      // ---------------------------------------------------------------------
      // 6. New Flashcards for Studied Lessons (Aggregated per Course)
      // ---------------------------------------------------------------------
      if (!srsDueCourseIds.has(courseId) && !hasTargetedFlashcardsForCourse) {
        let totalUnreviewed = 0;
        const studiedLessonIdsWithNewCards: string[] = [];
        let firstModuleId: string | null = null;
        let firstLessonId: string | null = null;
        let anyInExamScope = false;

        for (const lesson of publishedLessons) {
          if (!completedLessonIds.has(lesson.id)) continue;

          const fcState = getLessonFlashcardsState(lesson.id);
          if (fcState.unreviewedCount > 0) {
            totalUnreviewed += fcState.unreviewedCount;
            studiedLessonIdsWithNewCards.push(lesson.id);
            if (!firstModuleId) firstModuleId = lesson.moduleId;
            if (!firstLessonId) firstLessonId = lesson.id;
            if (
              isExamActive &&
              isResourceInExamScope(examInfo!.examScope, {
                moduleId: lesson.moduleId,
                lessonId: lesson.id,
              })
            ) {
              anyInExamScope = true;
            }
          }
        }

        if (totalUnreviewed > 0 && studiedLessonIdsWithNewCards.length > 0) {
          const examUrgencyBoost = anyInExamScope
            ? getExamUrgencyPriorityBoost(examInfo!.daysRemaining)
            : 0;
          const estimatedMinutes = Math.max(
            5,
            Math.min(25, Math.ceil(totalUnreviewed * 0.5)),
          );

          candidates.push({
            id: `cand:flashcards:new:course:${courseId}`,
            type: "review_flashcards",
            title: `مرور فلش‌کارت‌های ${course.name}`,
            description: `${totalUnreviewed} فلش‌کارت جدید پس از مطالعه درس‌های دوره «${course.name}» آماده یادگیری است.`,
            priority: 580 + examUrgencyBoost,
            estimatedMinutes,
            courseId,
            moduleId: firstModuleId,
            lessonId: firstLessonId,
            metadata: {
              isNewLearning: true,
              dueCount: totalUnreviewed,
              lessonIds: studiedLessonIdsWithNewCards,
              courseName: course.name,
              learningStage: "STUDIED_FLASHCARDS",
              isExamRelated: Boolean(anyInExamScope && examInfo),
              ...(anyInExamScope && examInfo
                ? {
                    examDaysRemaining: examInfo.daysRemaining,
                    examCourseName: course.name,
                  }
                : {}),
            },
          });
        }
      }

      // ---------------------------------------------------------------------
      // 7. Active Learning Streams & Sequential Progression
      // ---------------------------------------------------------------------
      const activeStreams = detectActiveLearningStreams({
        courseId,
        modules,
        lessons: publishedLessons,
        progressRecords,
      });

      // Filter uncompleted lessons for this course
      const uncompletedLessons = publishedLessons.filter(
        (l) => !completedLessonIds.has(l.id),
      );

      // Entitlement helper (reuses request-level snapshot and course-level precomputed context)
      let courseAccessContextPromise:
        | Promise<PrecomputedCourseLessonAccessContext | undefined>
        | undefined;
      const getCourseAccessContext = (
        snapshot: UserAccessSnapshot | undefined,
      ): Promise<PrecomputedCourseLessonAccessContext | undefined> => {
        if (!courseAccessContextPromise) {
          const svc = this.deps.entitlementService;
          courseAccessContextPromise =
            svc &&
            snapshot &&
            publishedLessons.length > 0 &&
            typeof svc.prepareCourseLessonAccessContext === "function"
              ? svc.prepareCourseLessonAccessContext({
                  courseId,
                  modules,
                  lessons: publishedLessons,
                  snapshot,
                })
              : Promise.resolve(undefined);
        }
        return courseAccessContextPromise;
      };

      const checkLessonEntitled = async (
        lesson: LessonRecord,
      ): Promise<boolean> => {
        if (!this.deps.entitlementService) return true;
        const snapshot = await getAccessSnapshot();
        const precomputed = await getCourseAccessContext(snapshot);
        const access = await this.deps.entitlementService.checkAccess(
          actor,
          {
            userId: actor.userId,
            resourceType: "lesson",
            resourceId: lesson.id,
            courseId,
          },
          snapshot,
          precomputed,
        );
        return access.granted;
      };

      const selectedLessonCandidates: Array<{
        lesson: LessonRecord;
        isStreamDerived: boolean;
        streamId?: string;
        streamIndex?: number;
        lessonRankInStream?: number;
      }> = [];

      const pickedLessonIdSet = new Set<string>();

      if (activeStreams.length > 0) {
        // Pick balanced lessons across active streams (round-robin)
        const streamLessonInputs = pickBalancedLessonsFromStreams(activeStreams, {
          maxLessons: 6,
        });

        for (const input of streamLessonInputs) {
          const lesson = lessonMap.get(input.id);
          if (!lesson || targetedLessonIds.has(lesson.id)) continue;

          const isEntitled = await checkLessonEntitled(lesson);
          if (!isEntitled) continue;

          const sIdx = activeStreams.findIndex((s) =>
            s.nextLessons.some((nl) => nl.id === lesson.id),
          );
          const stream = sIdx >= 0 ? activeStreams[sIdx] : undefined;
          const lessonRank = stream
            ? stream.nextLessons.findIndex((nl) => nl.id === lesson.id)
            : 0;

          selectedLessonCandidates.push({
            lesson,
            isStreamDerived: true,
            streamId: stream?.id,
            streamIndex: sIdx,
            lessonRankInStream: lessonRank,
          });
          pickedLessonIdSet.add(lesson.id);
        }
      }

      // Fallback: If capacity remains (< 6 lessons), backfill with uncompleted lessons in course order
      if (selectedLessonCandidates.length < 6) {
        for (const lesson of uncompletedLessons) {
          if (selectedLessonCandidates.length >= 6) break;
          if (pickedLessonIdSet.has(lesson.id) || targetedLessonIds.has(lesson.id)) continue;

          const isEntitled = await checkLessonEntitled(lesson);
          if (!isEntitled) continue;

          selectedLessonCandidates.push({
            lesson,
            isStreamDerived: false,
          });
          pickedLessonIdSet.add(lesson.id);
        }
      }

      // Convert selected lessons into PlannerCandidates with harmonized priorities
      let fallbackIndex = 0;
      selectedLessonCandidates.forEach((item, index) => {
        const { lesson, isStreamDerived, streamIndex, lessonRankInStream } = item;
        const isPartiallyStudied = activeLessonSessionIds.has(lesson.id);

        const estimatedMinutes =
          lesson.estimatedMinutes && lesson.estimatedMinutes > 0
            ? lesson.estimatedMinutes
            : STUDY_PLANNER_CONFIG.DEFAULT_LESSON_MINUTES;

        const inExamScope =
          isExamActive &&
          isResourceInExamScope(examInfo!.examScope, {
            moduleId: lesson.moduleId,
            lessonId: lesson.id,
          });

        const examUrgencyBoost = inExamScope
          ? getExamUrgencyPriorityBoost(examInfo!.daysRemaining)
          : 0;

        let baseLessonPriority: number;
        if (isStreamDerived) {
          if (streamIndex === 0) {
            // Freshest active stream
            if (lessonRankInStream === 0) {
              baseLessonPriority = isPartiallyStudied ? 680 : 550;
            } else {
              baseLessonPriority = Math.max(
                500,
                540 - (lessonRankInStream ?? 1) * 10,
              );
            }
          } else if (streamIndex === 1) {
            // Secondary parallel active stream
            if (lessonRankInStream === 0) {
              baseLessonPriority = isPartiallyStudied ? 650 : 520;
            } else {
              baseLessonPriority = Math.max(
                480,
                510 - (lessonRankInStream ?? 1) * 10,
              );
            }
          } else {
            // Other parallel streams
            baseLessonPriority = Math.max(460, 500 - (streamIndex ?? 2) * 20);
          }
        } else {
          // Fallback sequential progression (or when no active streams exist)
          if (activeStreams.length === 0 && index === 0 && isPartiallyStudied) {
            baseLessonPriority = 600;
          } else if (activeStreams.length === 0) {
            baseLessonPriority = Math.max(400, 500 - fallbackIndex * 10);
          } else {
            baseLessonPriority = Math.max(350, 460 - fallbackIndex * 10);
          }
          fallbackIndex++;
        }

        const priority = baseLessonPriority + examUrgencyBoost;

        candidates.push({
          id: `cand:lesson:${lesson.id}`,
          type: "read_lesson",
          title: isPartiallyStudied
            ? `ادامه مطالعه: ${lesson.title}`
            : `مطالعه درس: ${lesson.title}`,
          description: inExamScope
            ? `درس در محدوده امتحان دوره «${course.name}».`
            : isStreamDerived
              ? `درس در مسیر یادگیری فعال دوره «${course.name}».`
              : `درس در دوره «${course.name}».`,
          priority,
          estimatedMinutes,
          courseId,
          moduleId: lesson.moduleId,
          lessonId: lesson.id,
          metadata: {
            isPartiallyStudied,
            courseName: course.name,
            lessonNumber: lessonOrderMap.get(lesson.id),
            totalLessons: totalLessonsCount,
            learningStage: isStreamDerived ? "ACTIVE_STREAM" : "UNSEEN",
            isStreamDerived: Boolean(isStreamDerived),
            ...(item.streamId ? { streamId: item.streamId } : {}),
            isExamRelated: Boolean(inExamScope && examInfo),
            ...(inExamScope && examInfo
              ? {
                  examDaysRemaining: examInfo.daysRemaining,
                  examCourseName: course.name,
                }
              : {}),
          },
        });
      });


      // ---------------------------------------------------------------------
      // 8. Staged Quiz Unlocking (Short Topic Quizzes & Comprehensive Quizzes)
      // ---------------------------------------------------------------------
      for (const quiz of publishedQuizzes) {
        const quizAttempts = attemptsByQuiz.get(quiz.id) ?? [];
        const hasPassed = quizAttempts.some((a) => a.score >= 70);
        const latestAttempt =
          quizAttempts.length > 0
            ? quizAttempts[quizAttempts.length - 1]
            : null;
        const isWeak = latestAttempt !== null && latestAttempt.score < 70;

        // If passed with >= 70% or already weak (handled in Stage 5), skip fresh proposal
        if (hasPassed || isWeak) {
          continue;
        }

        // Resolve quiz scope & questions
        let coveredLessons: LessonRecord[] = [];
        let isComprehensive = false;
        let quizQuestions: Awaited<
          ReturnType<NonNullable<StudyPlannerServiceDeps["quizQuestionStore"]>["listByQuiz"]>
        > = [];

        if (this.deps.quizQuestionStore) {
          quizQuestions = (
            await this.deps.quizQuestionStore.listByQuiz(quiz.id)
          ).filter((q) => !q.deletedAt);
          const qLessonIds = Array.from(
            new Set(
              quizQuestions.map((q) => q.lessonId || q.lesson?.id).filter(Boolean),
            ),
          ) as string[];

          if (qLessonIds.length > 0) {
            coveredLessons = publishedLessons.filter((l) =>
              qLessonIds.includes(l.id),
            );
            const distinctModules = new Set(
              coveredLessons.map((l) => l.moduleId),
            );
            if (distinctModules.size > 1) {
              isComprehensive = true;
            }
          }
        }

        if (coveredLessons.length === 0) {
          // Check matching module by topic or title
          const matchedMod = modules.find((m) => {
            if (
              quiz.topic &&
              m.title.trim().toLowerCase() === quiz.topic.trim().toLowerCase()
            ) {
              return true;
            }
            const modMatch = m.title.match(/(?:فصل|chapter)\s*([0-9۰-۹٠-٩]+)/i);
            const quizMatch = (quiz.topic || quiz.title).match(
              /(?:فصل|chapter)\s*([0-9۰-۹٠-٩]+)/i,
            );
            return Boolean(
              modMatch && quizMatch && modMatch[1] === quizMatch[1],
            );
          });

          if (matchedMod) {
            coveredLessons = moduleToLessonsMap.get(matchedMod.id) ?? [];
          } else if (
            publishedLessons.length > 0 &&
            (quiz.title.includes("جامع") || !quiz.topic || modules.length > 1)
          ) {
            isComprehensive = true;
            coveredLessons = publishedLessons;
          } else {
            coveredLessons = publishedLessons;
          }
        }

        const matchesTopic = Boolean(
          quiz.topic && inScopeModuleTitles.has(quiz.topic.trim().toLowerCase()),
        );
        const inExamScope = isExamActive && matchesTopic;
        const examUrgencyBoost = inExamScope
          ? getExamUrgencyPriorityBoost(examInfo!.daysRemaining)
          : 0;

        const quizSelection =
          quizQuestions.length > 0
            ? selectQuizQuestionsForPlan({
                questions: quizQuestions.map((q) => ({
                  id: q.id,
                  lessonId: q.lessonId || q.lesson?.id || null,
                  topic: q.topic ?? quiz.topic ?? null,
                  difficulty: q.difficulty ?? quiz.difficulty ?? null,
                })),
                allocatedMinutes: quizBudgetMinutes,
                quizDifficulty: quiz.difficulty ?? null,
                recentlyAnsweredQuestionIds,
              })
            : null;

        if (isComprehensive) {
          // Comprehensive Quiz Progression check:
          // Unlocks when courseProgressPercent >= 50 or when course has 0 lessons
          const isEligible =
            publishedLessons.length === 0 || courseProgressPercent >= 50;

          if (isEligible) {
            quizIdsAlreadyAdded.add(quiz.id);
            const quizMinutes =
              quizSelection && quizSelection.questionCount > 0
                ? quizSelection.estimatedMinutes
                : STUDY_PLANNER_CONFIG.DEFAULT_QUIZ_MINUTES;
            candidates.push({
              id: `cand:quiz:comprehensive:${quiz.id}`,
              type: "take_quiz",
              title: `حل آزمون: ${quiz.title}`,
              description: inExamScope
                ? `آزمون جامع در محدوده امتحان دوره «${course.name}».`
                : `آزمون جامع در دوره «${course.name}».`,
              priority: 320 + examUrgencyBoost,
              estimatedMinutes: quizMinutes,
              courseId,
              quizId: quiz.id,
              metadata: {
                quizTitle: quiz.title,
                courseName: course.name,
                learningStage: "COMPREHENSIVE_QUIZ",
                ...(quizSelection && quizSelection.questionCount > 0
                  ? {
                      questionCount: quizSelection.questionCount,
                      selectedQuestionIds: quizSelection.selectedQuestionIds,
                    }
                  : {}),
                isExamRelated: Boolean(inExamScope && examInfo),
                ...(inExamScope && examInfo
                  ? {
                      examDaysRemaining: examInfo.daysRemaining,
                      examCourseName: course.name,
                    }
                  : {}),
              },
            });
          }
        } else {
          // Single Topic / Module Short Quiz Prerequisite check:
          // 1. All covered lessons must be completed
          // 2. All flashcards for covered lessons must be reviewed
          const isLessonsCompleted =
            publishedLessons.length === 0 ||
            (coveredLessons.length > 0 &&
              coveredLessons.every((l) => completedLessonIds.has(l.id)));

          const isFlashcardsReviewed =
            publishedLessons.length === 0 ||
            (coveredLessons.length > 0 &&
              coveredLessons.every(
                (l) => getLessonFlashcardsState(l.id).isReviewed,
              ));

          const isEligible = isLessonsCompleted && isFlashcardsReviewed;

          if (isEligible) {
            quizIdsAlreadyAdded.add(quiz.id);
            const quizMinutes =
              quizSelection && quizSelection.questionCount > 0
                ? quizSelection.estimatedMinutes
                : STUDY_PLANNER_CONFIG.DEFAULT_QUIZ_MINUTES;
            candidates.push({
              id: `cand:quiz:new:${quiz.id}`,
              type: "take_quiz",
              title: `حل آزمون: ${quiz.title}`,
              description: inExamScope
                ? `آزمون مبحثی در محدوده امتحان دوره «${course.name}».`
                : `آزمون مبحثی در دوره «${course.name}».`,
              priority: (publishedLessons.length === 0 ? 300 : 350) + examUrgencyBoost,
              estimatedMinutes: quizMinutes,
              courseId,
              quizId: quiz.id,
              metadata: {
                quizTitle: quiz.title,
                courseName: course.name,
                learningStage: "SHORT_QUIZ",
                ...(quizSelection && quizSelection.questionCount > 0
                  ? {
                      questionCount: quizSelection.questionCount,
                      selectedQuestionIds: quizSelection.selectedQuestionIds,
                    }
                  : {}),
                isExamRelated: Boolean(inExamScope && examInfo),
                ...(inExamScope && examInfo
                  ? {
                      examDaysRemaining: examInfo.daysRemaining,
                      examCourseName: course.name,
                    }
                  : {}),
              },
            });
          }
        }
      }

      // ---------------------------------------------------------------------
      // 9. Extra Practice (~30m independent optional practice from real questions)
      // ---------------------------------------------------------------------
      if (
        this.deps.quizQuestionStore &&
        (completedLessonsCount > 0 || targetedLessonIds.size > 0)
      ) {
        let addedExtraPracticeForCourse = false;
        for (const quiz of publishedQuizzes) {
          if (addedExtraPracticeForCourse) break;
          if (quizIdsAlreadyAdded.has(quiz.id)) continue;

          const allQuizQuestions = (
            await this.deps.quizQuestionStore.listByQuiz(quiz.id)
          ).filter((q) => !q.deletedAt);
          if (allQuizQuestions.length === 0) continue;

          const studiedOrWeakQuestions = allQuizQuestions.filter((q) => {
            const qLessonId = q.lessonId || q.lesson?.id;
            return (
              !qLessonId ||
              completedLessonIds.has(qLessonId) ||
              targetedLessonIds.has(qLessonId)
            );
          });
          if (studiedOrWeakQuestions.length === 0) continue;

          const extraSelection = selectQuizQuestionsForPlan({
            questions: studiedOrWeakQuestions.map((q) => ({
              id: q.id,
              lessonId: q.lessonId || q.lesson?.id || null,
              topic: q.topic ?? quiz.topic ?? null,
              difficulty: q.difficulty ?? quiz.difficulty ?? null,
            })),
            allocatedMinutes: STUDY_PLANNER_CONFIG.EXTRA_PRACTICE_DEFAULT_MINUTES,
            quizDifficulty: quiz.difficulty ?? null,
            weakLessonIds: targetedLessonIds,
            recentlyAnsweredQuestionIds,
          });

          if (extraSelection.questionCount > 0) {
            addedExtraPracticeForCourse = true;
            const matchesTopic = Boolean(
              quiz.topic &&
                inScopeModuleTitles.has(quiz.topic.trim().toLowerCase()),
            );
            const inExamScope = isExamActive && matchesTopic;
            const examUrgencyBoost = inExamScope
              ? getExamUrgencyPriorityBoost(examInfo!.daysRemaining)
              : 0;

            candidates.push({
              id: `cand:extra:${courseId}:${quiz.id}`,
              type: "take_quiz",
              title: `تمرین بیشتر: ${quiz.title}`,
              description: `تمرین اختیاری از مباحث مطالعه‌شده دوره «${course.name}».`,
              priority: 280 + examUrgencyBoost,
              estimatedMinutes: extraSelection.estimatedMinutes,
              courseId,
              quizId: quiz.id,
              metadata: {
                category: "extra_practice",
                isOptional: true,
                quizTitle: quiz.title,
                courseName: course.name,
                learningStage: "EXTRA_PRACTICE",
                questionCount: extraSelection.questionCount,
                selectedQuestionIds: extraSelection.selectedQuestionIds,
                isExamRelated: Boolean(inExamScope && examInfo),
                ...(inExamScope && examInfo
                  ? {
                      examDaysRemaining: examInfo.daysRemaining,
                      examCourseName: course.name,
                    }
                  : {}),
              },
            });
          }
        }
      }
    }

    return candidates;
  }
}
