/**
 * Daily Study Planner domain primitives and deterministic capacity engine.
 *
 * Pure, framework-independent types and algorithms for:
 * - Daily Study Plan & Study Task models
 * - Task types: read_lesson, review_flashcards, take_quiz, review_wrong_answers
 * - Pure candidate ranking and capacity packing algorithm
 * - 100% deterministic, zero AI/external dependency
 */

import {
  formatLocalDateString,
  getDaysBetween,
  getDaysSinceSaturday,
  getLocalDateParts,
  getPersianWeekDates,
  getPreviousDateString,
  type StudySessionRecord,
  validateTimezone,
} from "./study-session.js";

// ---------------------------------------------------------------------------
// Task & Plan Types and Status Enums
// ---------------------------------------------------------------------------

export type StudyTaskType =
  | "read_lesson"
  | "review_flashcards"
  | "take_quiz"
  | "review_wrong_answers";

export const STUDY_TASK_TYPES: readonly StudyTaskType[] = [
  "read_lesson",
  "review_flashcards",
  "take_quiz",
  "review_wrong_answers",
] as const;

export function isStudyTaskType(value: string): value is StudyTaskType {
  return (STUDY_TASK_TYPES as readonly string[]).includes(value);
}

export type StudyPlanStatus = "pending" | "in_progress" | "completed";

export const STUDY_PLAN_STATUSES: readonly StudyPlanStatus[] = [
  "pending",
  "in_progress",
  "completed",
] as const;

export function isStudyPlanStatus(value: string): value is StudyPlanStatus {
  return (STUDY_PLAN_STATUSES as readonly string[]).includes(value);
}

export type StudyTaskStatus = "pending" | "in_progress" | "completed" | "skipped";

export const STUDY_TASK_STATUSES: readonly StudyTaskStatus[] = [
  "pending",
  "in_progress",
  "completed",
  "skipped",
] as const;

export function isStudyTaskStatus(value: string): value is StudyTaskStatus {
  return (STUDY_TASK_STATUSES as readonly string[]).includes(value);
}

export type StudyTaskCategory = "mandatory" | "optional" | "extra_practice";

export const STUDY_TASK_CATEGORIES: readonly StudyTaskCategory[] = [
  "mandatory",
  "optional",
  "extra_practice",
] as const;

export function isStudyTaskCategory(value: string): value is StudyTaskCategory {
  return (STUDY_TASK_CATEGORIES as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Exam Scope & Time Budget Configurations
// ---------------------------------------------------------------------------

export interface ExamScope {
  moduleIds?: string[];
  lessonIds?: string[];
}

export interface ExamPlannerBudget {
  mandatoryMinutes: number;
  optionalMinutes: number;
  extraPracticeMinutes: number;
  totalTargetMinutes: number;
}

export const EXAM_PLANNER_CONFIG = {
  NORMAL_BUDGET: {
    mandatoryMinutes: 45,
    optionalMinutes: 30,
    extraPracticeMinutes: 0,
    totalTargetMinutes: 75,
  },
  NEAR_BUDGET: {
    // 3 <= daysUntilExam < 7 (within user's chosen budget)
    mandatoryMinutes: 60,
    optionalMinutes: 15,
    extraPracticeMinutes: 0,
    totalTargetMinutes: 75,
  },
  CRITICAL_BUDGET: {
    // daysUntilExam < 3 (within user's chosen budget)
    mandatoryMinutes: 75,
    optionalMinutes: 0,
    extraPracticeMinutes: 0,
    totalTargetMinutes: 75,
  },
  PRIORITY_BOOST: {
    CRITICAL: 800, // < 3 days
    NEAR: 400, // 3 <= days < 7
    FAR: 150, // >= 7 days
  },
} as const;

/**
 * Checks whether an exam string represents a calendar date without a specific time of day
 * (e.g. "2026-10-27" or "2026-10-27T00:00:00.000Z").
 */
export function isDateOnlyExamString(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return true;
  if (/^\d{4}-\d{2}-\d{2}[T\s]00:00:00(?:\.0+)?(?:Z|[+-]00(?::?00)?)?$/i.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * Determines whether an exam timestamp or date string represents an upcoming/active exam
 * vs an expired/past exam based on calendar date in Asia/Tehran.
 *
 * Rules:
 * 1. Default reference timezone is "Asia/Tehran".
 * 2. Exam scheduling is strictly date-based: any exam scheduled for the current calendar
 *    day in Asia/Tehran remains upcoming/active until the end of that day (23:59:59.999).
 * 3. Exams with dates prior to the current calendar day are considered expired/past.
 * 4. Existing legacy exams with timestamps are evaluated strictly by their calendar date
 *    in Asia/Tehran without time-of-day cutoff.
 * 5. Invalid strings, null, undefined, and empty strings always return false.
 */
export function isExamUpcoming(
  examDateInput: string | Date | null | undefined,
  referenceDate: Date = new Date(),
  timeZone: string = "Asia/Tehran",
): boolean {
  if (!examDateInput) return false;
  if (typeof examDateInput === "string" && examDateInput.trim() === "") return false;

  const validTz = validateTimezone(timeZone);
  const examDate = typeof examDateInput === "string" ? new Date(examDateInput) : examDateInput;
  if (isNaN(examDate.getTime())) return false;

  const examStr = typeof examDateInput === "string" ? examDateInput.trim() : "";
  const match = examStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  let examYear: number;
  let examMonth: number;
  let examDay: number;

  if (match) {
    examYear = parseInt(match[1], 10);
    examMonth = parseInt(match[2], 10);
    examDay = parseInt(match[3], 10);
  } else {
    const parts = getLocalDateParts(examDate, validTz);
    examYear = parts.year;
    examMonth = parts.month;
    examDay = parts.day;
  }

  const refParts = getLocalDateParts(referenceDate, validTz);
  const examUtcDays = Date.UTC(examYear, examMonth - 1, examDay) / 86400000;
  const refUtcDays = Date.UTC(refParts.year, refParts.month - 1, refParts.day) / 86400000;
  const dayDiff = Math.round(examUtcDays - refUtcDays);

  return dayDiff >= 0;
}

/**
 * Determines whether an exam timestamp or date string has already passed/expired.
 * Returns true ONLY for valid dates that are in the past.
 * Returns false for upcoming dates, as well as null/undefined/invalid values.
 */
export function isExamPast(
  examDateInput: string | Date | null | undefined,
  referenceDate: Date = new Date(),
  timeZone: string = "Asia/Tehran",
): boolean {
  if (!examDateInput) return false;
  if (typeof examDateInput === "string" && examDateInput.trim() === "") return false;

  const examDate = typeof examDateInput === "string" ? new Date(examDateInput) : examDateInput;
  if (isNaN(examDate.getTime())) return false;

  return !isExamUpcoming(examDateInput, referenceDate, timeZone);
}

/**
 * Deterministically calculates calendar days remaining until an exam date (safe across all timezones).
 *
 * Rules:
 * - Returns null for null/empty/invalid input.
 * - Negative numbers indicate past/expired exams (-1 for expired today or yesterday, etc.).
 * - 0 indicates today (upcoming/active).
 * - 1 indicates tomorrow, etc.
 */
export function calculateExamDaysRemaining(
  examDateStr: string | null | undefined,
  referenceDate: Date = new Date(),
  timeZone: string = "Asia/Tehran",
): number | null {
  if (!examDateStr) return null;
  if (typeof examDateStr === "string" && examDateStr.trim() === "") return null;

  const validTz = validateTimezone(timeZone);
  const parsed = typeof examDateStr === "string" ? new Date(examDateStr) : examDateStr;
  if (isNaN(parsed.getTime())) return null;

  const match = typeof examDateStr === "string" ? examDateStr.match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
  let examYear: number;
  let examMonth: number;
  let examDay: number;

  if (match) {
    examYear = parseInt(match[1], 10);
    examMonth = parseInt(match[2], 10);
    examDay = parseInt(match[3], 10);
  } else {
    const parts = getLocalDateParts(parsed, validTz);
    examYear = parts.year;
    examMonth = parts.month;
    examDay = parts.day;
  }

  const refParts = getLocalDateParts(referenceDate, validTz);
  const examUtcDays = Date.UTC(examYear, examMonth - 1, examDay) / 86400000;
  const refUtcDays = Date.UTC(refParts.year, refParts.month - 1, refParts.day) / 86400000;
  const dayDiff = Math.round(examUtcDays - refUtcDays);

  return dayDiff;
}

/**
 * Resolves the deterministic daily study time budget based on the user's chosen
 * targetMinutes and the nearest upcoming exam.
 *
 * Rules:
 * - Respects the user's targetMinutes (default 45 min); never forcibly inflates total time near exams.
 * - Near/critical exams shift category allocation toward mandatory exam-priority tasks.
 */
export function resolveExamUrgencyBudget(
  daysUntilExam: number | null | undefined,
  targetMinutes: number = STUDY_PLANNER_CONFIG.DEFAULT_TARGET_MINUTES,
): ExamPlannerBudget {
  const safeTarget = Math.max(
    STUDY_PLANNER_CONFIG.MIN_TARGET_MINUTES,
    Math.min(
      STUDY_PLANNER_CONFIG.MAX_TARGET_MINUTES,
      Math.round(targetMinutes || STUDY_PLANNER_CONFIG.DEFAULT_TARGET_MINUTES),
    ),
  );

  if (daysUntilExam !== null && daysUntilExam !== undefined && daysUntilExam >= 0) {
    if (daysUntilExam < 3) {
      return {
        mandatoryMinutes: safeTarget,
        optionalMinutes: 0,
        extraPracticeMinutes: 0,
        totalTargetMinutes: safeTarget,
      };
    }
    if (daysUntilExam < 7) {
      const mandatoryMinutes = Math.round(safeTarget * 0.8);
      const optionalMinutes = Math.max(0, safeTarget - mandatoryMinutes);
      return {
        mandatoryMinutes,
        optionalMinutes,
        extraPracticeMinutes: 0,
        totalTargetMinutes: safeTarget,
      };
    }
  }

  const mandatoryMinutes = Math.round(safeTarget * 0.65);
  const optionalMinutes = Math.max(0, safeTarget - mandatoryMinutes);
  return {
    mandatoryMinutes,
    optionalMinutes,
    extraPracticeMinutes: 0,
    totalTargetMinutes: safeTarget,
  };
}

export const MAX_EXAM_TIME_INCREASE_MINUTES = 30;

export interface AdaptiveDailyDurationParams {
  preferredMinutes: number;
  daysUntilExam?: number | null;
  remainingContentRatio?: number | null;
  isRestDay?: boolean;
}

/**
 * Pure function: Computes the adaptive daily study duration based on the user's
 * preferred duration, exam proximity, remaining content ratio, and rest-day status.
 *
 * Rules:
 * - Rest day -> 0 minutes (no study tasks).
 * - Normal conditions (no exam or > 7 days) -> preferredMinutes.
 * - Exam 3..7 days -> up to +25% of preferredMinutes, scaled by remainingContentRatio.
 * - Exam < 3 days -> up to +40% of preferredMinutes, scaled by remainingContentRatio.
 * - Absolute increase cap is 30 minutes; never jumps to 240/360.
 * - If remainingContentRatio is unknown (null/undefined), keeps preferredMinutes.
 */
export function resolveAdaptiveDailyDuration(
  params: AdaptiveDailyDurationParams,
): number {
  const { preferredMinutes, daysUntilExam, remainingContentRatio, isRestDay } =
    params;

  if (isRestDay) {
    return 0;
  }

  const safePreferred = Math.max(
    STUDY_PLANNER_CONFIG.MIN_TARGET_MINUTES,
    Math.min(
      STUDY_PLANNER_CONFIG.MAX_TARGET_MINUTES,
      Math.round(
        preferredMinutes || STUDY_PLANNER_CONFIG.DEFAULT_TARGET_MINUTES,
      ),
    ),
  );

  if (
    daysUntilExam === null ||
    daysUntilExam === undefined ||
    daysUntilExam < 0 ||
    daysUntilExam > 7
  ) {
    return safePreferred;
  }

  if (
    remainingContentRatio === null ||
    remainingContentRatio === undefined ||
    isNaN(remainingContentRatio)
  ) {
    return safePreferred;
  }

  const clampedRatio = Math.max(0, Math.min(1, remainingContentRatio));
  if (clampedRatio <= 0) {
    return safePreferred;
  }

  const maxPercentBoost = daysUntilExam < 3 ? 0.4 : 0.25;
  const rawIncrease = Math.round(
    safePreferred * maxPercentBoost * clampedRatio,
  );
  const cappedIncrease = Math.min(MAX_EXAM_TIME_INCREASE_MINUTES, rawIncrease);

  return Math.min(
    STUDY_PLANNER_CONFIG.MAX_TARGET_MINUTES,
    safePreferred + cappedIncrease,
  );
}

/**
 * Soft design target for daily task count proportional to targetMinutes.
 * Keeps daily plans concise and achievable (e.g. 30m -> 2, 60m -> 3, 90m -> 4, 120m -> 5).
 */
export function getTargetTaskCountLimit(targetMinutes: number): number {
  if (targetMinutes <= 0) return 0;
  if (targetMinutes <= 35) return 2;
  if (targetMinutes <= 70) return 3;
  if (targetMinutes <= 100) return 4;
  return 5;
}

/**
 * Returns the deterministic priority boost for candidates in an active upcoming exam scope.
 */
export function getExamUrgencyPriorityBoost(
  daysUntilExam: number | null | undefined,
): number {
  if (daysUntilExam === null || daysUntilExam === undefined || daysUntilExam < 0) {
    return 0;
  }
  if (daysUntilExam < 3) {
    return EXAM_PLANNER_CONFIG.PRIORITY_BOOST.CRITICAL;
  }
  if (daysUntilExam < 7) {
    return EXAM_PLANNER_CONFIG.PRIORITY_BOOST.NEAR;
  }
  return EXAM_PLANNER_CONFIG.PRIORITY_BOOST.FAR;
}

/**
 * Determines whether a given resource (module or lesson) falls within an exam's scope.
 *
 * Rules:
 * - If scope is empty/null/undefined -> false
 * - If module matches scope.moduleIds -> true (covers module and implicitly all lessons under it)
 * - If lesson matches scope.lessonIds -> true
 * - If both moduleIds and lessonIds exist -> UNION (either matching returns true)
 */
export function isResourceInExamScope(
  scope: ExamScope | null | undefined,
  resource: { moduleId?: string | null; lessonId?: string | null },
): boolean {
  if (!scope) return false;
  const hasModules = Array.isArray(scope.moduleIds) && scope.moduleIds.length > 0;
  const hasLessons = Array.isArray(scope.lessonIds) && scope.lessonIds.length > 0;
  if (!hasModules && !hasLessons) return false;

  if (resource.moduleId && hasModules && scope.moduleIds!.includes(resource.moduleId)) {
    return true;
  }

  if (resource.lessonId && hasLessons && scope.lessonIds!.includes(resource.lessonId)) {
    return true;
  }

  return false;
}

// ---------------------------------------------------------------------------
// Default Configurations
// ---------------------------------------------------------------------------

export const STUDY_PLANNER_CONFIG = {
  DEFAULT_TARGET_MINUTES: 75,
  EXTRA_PRACTICE_DEFAULT_MINUTES: 30,
  MIN_TARGET_MINUTES: 10,
  MAX_TARGET_MINUTES: 360,
  DEFAULT_LESSON_MINUTES: 20,
  DEFAULT_FLASHCARD_MINUTES: 15,
  DEFAULT_QUIZ_MINUTES: 15,
  DEFAULT_WRONG_ANSWERS_MINUTES: 15,
} as const;

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

export interface DailyStudyPlan {
  id: string;
  userId: string;
  planDate: string; // Calendar date in format YYYY-MM-DD
  status: StudyPlanStatus;
  targetDurationMinutes: number;
  completedDurationMinutes: number;
  isRestDay?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StudyTaskMetadata {
  category?: StudyTaskCategory;
  isOptional?: boolean;
  isExamRelated?: boolean;
  examDaysRemaining?: number;
  examCourseName?: string;
  dueCount?: number;
  isPartiallyStudied?: boolean;
  isTargetedReview?: boolean;
  isNewLearning?: boolean;
  learningStage?: string;
  courseName?: string;
  quizTitle?: string;
  lastScore?: number;
  chapterNumbers?: number[];
  questionCount?: number;
  selectedQuestionIds?: string[];
  lessonIds?: string[];
  [key: string]: unknown;
}

export interface StudyTask {
  id: string;
  planId: string;
  userId: string;
  taskType: StudyTaskType;
  status: StudyTaskStatus;
  title: string;
  description?: string | null;
  courseId?: string | null;
  moduleId?: string | null;
  lessonId?: string | null;
  quizId?: string | null;
  priority: number;
  estimatedMinutes: number;
  completedAt?: string | null;
  metadata?: StudyTaskMetadata;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Planner Candidate Model
// ---------------------------------------------------------------------------

export interface PlannerCandidate {
  id: string;
  type: StudyTaskType;
  title: string;
  description?: string;
  priority: number; // Higher number = higher priority
  estimatedMinutes: number;
  courseId?: string | null;
  moduleId?: string | null;
  lessonId?: string | null;
  quizId?: string | null;
  metadata?: StudyTaskMetadata;
}

export interface DailyCapacityResult {
  selectedCandidates: PlannerCandidate[];
  totalEstimatedMinutes: number;
  targetMinutes: number;
  remainingMinutes: number;
  skippedCandidates: PlannerCandidate[];
}

export interface CapacitySelectionOptions {
  /**
   * If true (default), allows selecting a single oversized candidate
   * if the candidate pool has no other items that fit when selectedCandidates is empty.
   */
  allowOversizedFirst?: boolean;
  /**
   * Optional budget for splitting packed tasks into mandatory / optional / extra_practice categories.
   */
  budget?: ExamPlannerBudget;
  /**
   * Optional soft maximum number of tasks to pack into the daily plan.
   */
  maxTasks?: number;
}

// ---------------------------------------------------------------------------
// Pure Deterministic Capacity & Packing Engine
// ---------------------------------------------------------------------------

/**
 * Selects and packs planner candidates into a daily study plan based on target duration.
 *
 * Algorithm Rules (100% Deterministic):
 * 1. Sanitization: Filters out invalid candidates (estimatedMinutes <= 0).
 * 2. Deduplication: Keeps first occurrence of unique candidate ID or resource key with highest priority.
 * 3. Sorting & Ranking:
 *    - Priority (descending: higher priority first)
 *    - Estimated minutes (ascending: ties broken by smaller tasks)
 *    - ID (lexicographical ascending for stable deterministic tie-breaking)
 * 4. Capacity Packing (Knapsack-inspired greedy pack):
 *    - Greedily packs candidates that fit within `targetMinutes`.
 *    - If an initial task is oversized (estimatedMinutes > targetMinutes) and allowOversizedFirst is true:
 *      it is selected if no other task has been selected yet.
 *    - If a candidate doesn't fit, it is skipped and subsequent smaller fitting candidates can still be selected.
 */
export function selectCandidatesForDailyPlan(
  candidates: readonly PlannerCandidate[],
  targetMinutes: number = STUDY_PLANNER_CONFIG.DEFAULT_TARGET_MINUTES,
  options: CapacitySelectionOptions = { allowOversizedFirst: true },
): DailyCapacityResult {
  if (!candidates || candidates.length === 0 || targetMinutes <= 0) {
    return {
      selectedCandidates: [],
      totalEstimatedMinutes: 0,
      targetMinutes: Math.max(0, targetMinutes),
      remainingMinutes: Math.max(0, targetMinutes),
      skippedCandidates: [],
    };
  }

  const allowOversizedFirst = options.allowOversizedFirst !== false;

  // 1. Deduplication by ID (or stable resource signature)
  const uniqueMap = new Map<string, PlannerCandidate>();
  for (const c of candidates) {
    if (!c || c.estimatedMinutes <= 0) continue;
    const existing = uniqueMap.get(c.id);
    if (!existing || c.priority > existing.priority) {
      uniqueMap.set(c.id, c);
    }
  }

  const uniqueCandidates = Array.from(uniqueMap.values());

  // 2. Deterministic Sorting
  uniqueCandidates.sort((a, b) => {
    // Primary: Priority descending
    if (b.priority !== a.priority) {
      return b.priority - a.priority;
    }
    // Secondary: Estimated minutes ascending
    if (a.estimatedMinutes !== b.estimatedMinutes) {
      return a.estimatedMinutes - b.estimatedMinutes;
    }
    // Tertiary: ID string comparison
    return a.id.localeCompare(b.id);
  });

  // 3. Greedy Packing with deterministic category quotas
  const selected: PlannerCandidate[] = [];
  const skipped: PlannerCandidate[] = [];

  const budget = options.budget;
  const maxTasks =
    options.maxTasks && options.maxTasks > 0 ? options.maxTasks : Infinity;
  let allocatedMandatory = 0;
  let allocatedOptional = 0;
  let allocatedExtra = 0;

  if (budget) {
    const mandatoryLimit = budget.mandatoryMinutes;
    const optionalLimit = budget.optionalMinutes;
    const extraLimit = budget.extraPracticeMinutes;

    for (const candidate of uniqueCandidates) {
      if (candidate.estimatedMinutes <= 0) continue;
      if (selected.length >= maxTasks) {
        skipped.push(candidate);
        continue;
      }

      const currentTotal = allocatedMandatory + allocatedOptional + allocatedExtra;

      if (currentTotal + candidate.estimatedMinutes > targetMinutes) {
        if (selected.length === 0 && allowOversizedFirst) {
          selected.push({
            ...candidate,
            metadata: {
              ...candidate.metadata,
              category: candidate.metadata?.category ?? "mandatory",
            },
          });
          allocatedMandatory += candidate.estimatedMinutes;
        } else {
          skipped.push(candidate);
        }
        continue;
      }

      if (candidate.metadata?.category === "extra_practice") {
        if (currentTotal + candidate.estimatedMinutes <= targetMinutes) {
          selected.push({
            ...candidate,
            metadata: {
              ...candidate.metadata,
              category: "extra_practice",
            },
          });
          allocatedExtra += candidate.estimatedMinutes;
        } else {
          skipped.push(candidate);
        }
        continue;
      }

      if (allocatedMandatory + candidate.estimatedMinutes <= mandatoryLimit) {
        selected.push({
          ...candidate,
          metadata: {
            ...candidate.metadata,
            category: candidate.metadata?.category ?? "mandatory",
          },
        });
        allocatedMandatory += candidate.estimatedMinutes;
      } else if (
        allocatedOptional + candidate.estimatedMinutes <= optionalLimit
      ) {
        selected.push({
          ...candidate,
          metadata: {
            ...candidate.metadata,
            category: candidate.metadata?.category ?? "optional",
          },
        });
        allocatedOptional += candidate.estimatedMinutes;
      } else if (
        allocatedExtra + candidate.estimatedMinutes <= extraLimit
      ) {
        selected.push({
          ...candidate,
          metadata: {
            ...candidate.metadata,
            category: candidate.metadata?.category ?? "extra_practice",
          },
        });
        allocatedExtra += candidate.estimatedMinutes;
      } else if (currentTotal + candidate.estimatedMinutes <= targetMinutes) {
        // Fits within total daily targetMinutes despite category budget fragmentation
        selected.push({
          ...candidate,
          metadata: {
            ...candidate.metadata,
            category: candidate.metadata?.category ?? "extra_practice",
          },
        });
        allocatedExtra += candidate.estimatedMinutes;
      } else if (selected.length === 0 && allowOversizedFirst) {
        selected.push({
          ...candidate,
          metadata: {
            ...candidate.metadata,
            category: candidate.metadata?.category ?? "mandatory",
          },
        });
        allocatedMandatory += candidate.estimatedMinutes;
      } else {
        skipped.push(candidate);
      }
    }
  } else {
    let totalMinutes = 0;
    for (const candidate of uniqueCandidates) {
      if (candidate.estimatedMinutes <= 0) continue;
      if (selected.length >= maxTasks) {
        skipped.push(candidate);
        continue;
      }

      if (totalMinutes + candidate.estimatedMinutes <= targetMinutes) {
        selected.push({
          ...candidate,
          metadata: {
            ...candidate.metadata,
            category: candidate.metadata?.category ?? "mandatory",
          },
        });
        totalMinutes += candidate.estimatedMinutes;
      } else if (selected.length === 0 && allowOversizedFirst) {
        selected.push({
          ...candidate,
          metadata: {
            ...candidate.metadata,
            category: candidate.metadata?.category ?? "mandatory",
          },
        });
        totalMinutes += candidate.estimatedMinutes;
      } else {
        skipped.push(candidate);
      }
    }
    allocatedMandatory = totalMinutes;
  }

  const totalAllocated = allocatedMandatory + allocatedOptional + allocatedExtra;

  return {
    selectedCandidates: selected,
    totalEstimatedMinutes: totalAllocated,
    targetMinutes,
    remainingMinutes: Math.max(0, targetMinutes - totalAllocated),
    skippedCandidates: skipped,
  };
}

// ---------------------------------------------------------------------------
// Active Learning Streams (Pure Domain Models & Algorithms)
// ---------------------------------------------------------------------------

export interface StreamModuleInput {
  id: string;
  courseId: string;
  title?: string;
  sortOrder: number;
  deletedAt?: string | null;
}

export interface StreamLessonInput {
  id: string;
  moduleId: string;
  title: string;
  sortOrder: number;
  estimatedMinutes?: number | null;
  publicationStatus?: string;
  deletedAt?: string | null;
}

export interface StreamProgressInput {
  lessonId: string;
  completed: boolean;
  completedAt?: string | null;
}

export interface StreamModuleState {
  moduleId: string;
  title: string;
  sortOrder: number;
  isStarted: boolean;
  learningStartAt: string | null;
  lastLearningActivityAt: string | null;
  isCompleted: boolean;
  totalPublishedLessons: number;
  completedPublishedLessons: number;
}

export interface ActiveLearningStream {
  id: string;
  courseId: string;
  moduleIds: string[]; // List of started module IDs belonging to this stream (ordered by course module order)
  headModuleId: string; // The most advanced started module in this stream
  frontierModuleId: string; // The module where next uncompleted lesson should come from
  learningStartAt: string; // Earliest valid completedAt among started modules in this stream
  lastActivityAt: string; // Latest valid completedAt among started modules in this stream
  isCompleted: boolean; // True if all lessons in all modules up to the end of the course for this stream are completed
  nextLessons: StreamLessonInput[]; // Uncompleted published lessons ready to study in this stream (from frontierModule)
}

export interface DetectActiveStreamsParams {
  courseId: string;
  modules: readonly StreamModuleInput[];
  lessons: readonly StreamLessonInput[];
  progressRecords: readonly StreamProgressInput[];
}

export interface BalancedLessonsOptions {
  maxLessons?: number;
}

/**
 * Validates whether a timestamp string is parseable and valid.
 */
function isValidTimestamp(isoStr: string | null | undefined): boolean {
  if (!isoStr || typeof isoStr !== "string") return false;
  const time = Date.parse(isoStr);
  return !isNaN(time);
}

/**
 * Pure function: Detects all Active Learning Streams for a user within a course.
 *
 * Domain Rules:
 * 1. Explicit Completion is the ONLY start signal.
 * 2. learningStartAt = minimum valid completedAt among completed lessons in that module.
 * 3. Module Started is NOT the same as Frontier. Frontier advancement never makes next module started.
 * 4. Contiguous clustering of started modules based on official course module order.
 * 5. Returns ALL detected streams sorted by lastActivityAt DESC (NO cap in domain).
 */
export function detectActiveLearningStreams(
  params: DetectActiveStreamsParams,
): ActiveLearningStream[] {
  const { courseId, modules, lessons, progressRecords } = params;

  // 1. Filter active (non-deleted) modules ordered strictly by sortOrder
  const activeModules = modules
    .filter((m) => !m.deletedAt)
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder);

  if (activeModules.length === 0) {
    return [];
  }

  // 2. Filter active published lessons (non-deleted, published)
  const publishedLessons = lessons.filter(
    (l) => !l.deletedAt && l.publicationStatus === "published",
  );

  // Group published lessons by module
  const publishedLessonsByModule = new Map<string, StreamLessonInput[]>();
  for (const m of activeModules) {
    publishedLessonsByModule.set(m.id, []);
  }
  for (const l of publishedLessons) {
    const list = publishedLessonsByModule.get(l.moduleId);
    if (list) {
      list.push(l);
    }
  }
  // Sort lessons within each module by sortOrder
  for (const list of publishedLessonsByModule.values()) {
    list.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  // 3. Map user's completed published lessons
  // Keep earliest completedAt per lesson in case of duplicates
  const publishedLessonIdSet = new Set(publishedLessons.map((l) => l.id));
  const completedLessonProgressMap = new Map<string, string>(); // lessonId -> valid completedAt

  for (const p of progressRecords) {
    if (!p.completed || !publishedLessonIdSet.has(p.lessonId)) continue;
    const completedAtStr = isValidTimestamp(p.completedAt)
      ? p.completedAt!
      : new Date(0).toISOString(); // deterministic fallback for valid completion without date
    const existing = completedLessonProgressMap.get(p.lessonId);
    if (!existing) {
      completedLessonProgressMap.set(p.lessonId, completedAtStr);
    } else {
      // Pick earliest completedAt to preserve learning start
      if (Date.parse(completedAtStr) < Date.parse(existing)) {
        completedLessonProgressMap.set(p.lessonId, completedAtStr);
      }
    }
  }

  const completedLessonIds = new Set(completedLessonProgressMap.keys());

  // 4. Compute Module State for each active module
  const moduleStateMap = new Map<string, StreamModuleState>();
  const startedModuleStates: StreamModuleState[] = [];

  for (const m of activeModules) {
    const modLessons = publishedLessonsByModule.get(m.id) ?? [];
    const totalPublished = modLessons.length;
    const completedLessons = modLessons.filter((l) => completedLessonIds.has(l.id));
    const completedCount = completedLessons.length;

    const isStarted = completedCount > 0;
    let learningStartAt: string | null = null;
    let lastLearningActivityAt: string | null = null;

    if (isStarted) {
      let minTime = Infinity;
      let minStr = "";
      let maxTime = -Infinity;
      let maxStr = "";

      for (const cl of completedLessons) {
        const timeStr = completedLessonProgressMap.get(cl.id)!;
        const t = Date.parse(timeStr);
        if (t < minTime) {
          minTime = t;
          minStr = timeStr;
        }
        if (t > maxTime) {
          maxTime = t;
          maxStr = timeStr;
        }
      }

      learningStartAt = minStr;
      lastLearningActivityAt = maxStr;
    }

    const isCompleted = totalPublished > 0 && completedCount === totalPublished;

    const state: StreamModuleState = {
      moduleId: m.id,
      title: m.title ?? "",
      sortOrder: m.sortOrder,
      isStarted,
      learningStartAt,
      lastLearningActivityAt,
      isCompleted,
      totalPublishedLessons: totalPublished,
      completedPublishedLessons: completedCount,
    };

    moduleStateMap.set(m.id, state);
    if (isStarted) {
      startedModuleStates.push(state);
    }
  }

  // If no module has any completed lessons, no active stream exists
  if (startedModuleStates.length === 0) {
    return [];
  }

  // Index map of active modules in course order
  const moduleIndexMap = new Map<string, number>();
  activeModules.forEach((m, idx) => {
    moduleIndexMap.set(m.id, idx);
  });

  // 5. Contiguous Clustering of Started Modules
  // Note: startedModuleStates is already in course module order because activeModules was sorted
  const clusters: StreamModuleState[][] = [];
  let currentCluster: StreamModuleState[] = [startedModuleStates[0]];

  for (let i = 1; i < startedModuleStates.length; i++) {
    const prev = startedModuleStates[i - 1];
    const curr = startedModuleStates[i];
    const prevIdx = moduleIndexMap.get(prev.moduleId)!;
    const currIdx = moduleIndexMap.get(curr.moduleId)!;

    if (currIdx === prevIdx + 1) {
      // Contiguous in course structure -> belongs to same stream
      currentCluster.push(curr);
    } else {
      // Gap in course structure -> new stream
      clusters.push(currentCluster);
      currentCluster = [curr];
    }
  }
  clusters.push(currentCluster);

  // 6. Build ActiveLearningStream for each cluster
  const streams: ActiveLearningStream[] = [];

  for (const cluster of clusters) {
    const moduleIds = cluster.map((c) => c.moduleId);
    const headModule = cluster[cluster.length - 1];
    const headModuleId = headModule.moduleId;

    // Earliest start and latest activity across this stream's started modules
    let streamMinTime = Infinity;
    let streamMinStr = cluster[0].learningStartAt!;
    let streamMaxTime = -Infinity;
    let streamMaxStr = cluster[0].lastLearningActivityAt!;

    for (const mod of cluster) {
      if (mod.learningStartAt) {
        const tStart = Date.parse(mod.learningStartAt);
        if (tStart < streamMinTime) {
          streamMinTime = tStart;
          streamMinStr = mod.learningStartAt;
        }
      }
      if (mod.lastLearningActivityAt) {
        const tAct = Date.parse(mod.lastLearningActivityAt);
        if (tAct > streamMaxTime) {
          streamMaxTime = tAct;
          streamMaxStr = mod.lastLearningActivityAt;
        }
      }
    }

    let frontierModuleId: string;
    let isStreamCompleted = false;
    let nextLessons: StreamLessonInput[] = [];

    if (!headModule.isCompleted) {
      // Head module is still incomplete -> frontier is the head module itself
      frontierModuleId = headModuleId;
      const modLessons = publishedLessonsByModule.get(headModuleId) ?? [];
      nextLessons = modLessons.filter((l) => !completedLessonIds.has(l.id));
    } else {
      // Head module is fully completed -> frontier advances to next module in course structure
      const headIdx = moduleIndexMap.get(headModuleId)!;
      const nextActiveModule = activeModules[headIdx + 1];

      if (nextActiveModule) {
        frontierModuleId = nextActiveModule.id;
        const modLessons = publishedLessonsByModule.get(frontierModuleId) ?? [];
        nextLessons = modLessons.filter((l) => !completedLessonIds.has(l.id));
      } else {
        // Entire course finished from this stream onward
        frontierModuleId = headModuleId;
        isStreamCompleted = true;
        nextLessons = [];
      }
    }

    const firstModuleId = cluster[0].moduleId;
    const streamId = `stream:${courseId}:${firstModuleId}`;

    streams.push({
      id: streamId,
      courseId,
      moduleIds,
      headModuleId,
      frontierModuleId,
      learningStartAt: streamMinStr,
      lastActivityAt: streamMaxStr,
      isCompleted: isStreamCompleted,
      nextLessons,
    });
  }

  // 7. Sort streams by lastActivityAt DESC (freshest activity first), then learningStartAt DESC, then id
  streams.sort((a, b) => {
    const timeB = Date.parse(b.lastActivityAt);
    const timeA = Date.parse(a.lastActivityAt);
    if (timeB !== timeA) {
      return timeB - timeA;
    }
    const startB = Date.parse(b.learningStartAt);
    const startA = Date.parse(a.learningStartAt);
    if (startB !== startA) {
      return startB - startA;
    }
    return a.id.localeCompare(b.id);
  });

  return streams;
}

/**
 * Pure function: Selects balanced lessons across active streams using round-robin.
 *
 * Stream ranking is preserved: freshest stream provides its first lesson first,
 * then subsequent streams provide their first lesson, then round 2, until maxLessons.
 */
export function pickBalancedLessonsFromStreams(
  streams: readonly ActiveLearningStream[],
  options?: BalancedLessonsOptions,
): StreamLessonInput[] {
  const maxLessons = options?.maxLessons && options.maxLessons > 0 ? options.maxLessons : 6;
  if (!streams || streams.length === 0 || maxLessons <= 0) {
    return [];
  }

  const activeStreamsWithLessons = streams.filter(
    (s) => s.nextLessons && s.nextLessons.length > 0,
  );
  if (activeStreamsWithLessons.length === 0) {
    return [];
  }

  const selected: StreamLessonInput[] = [];
  const selectedLessonIds = new Set<string>();
  const lessonPointers = new Array<number>(activeStreamsWithLessons.length).fill(0);

  let hasMore = true;
  while (selected.length < maxLessons && hasMore) {
    hasMore = false;
    for (let sIdx = 0; sIdx < activeStreamsWithLessons.length; sIdx++) {
      if (selected.length >= maxLessons) break;

      const stream = activeStreamsWithLessons[sIdx];
      let ptr = lessonPointers[sIdx];

      // Find next unselected lesson in this stream
      while (ptr < stream.nextLessons.length) {
        const candidateLesson = stream.nextLessons[ptr];
        ptr++;
        if (!selectedLessonIds.has(candidateLesson.id)) {
          selectedLessonIds.add(candidateLesson.id);
          selected.push(candidateLesson);
          hasMore = true;
          break;
        }
      }

      lessonPointers[sIdx] = ptr;
      if (ptr < stream.nextLessons.length) {
        hasMore = true;
      }
    }
  }

  return selected;
}

// ---------------------------------------------------------------------------
// Weekly View, Rest Days, Study Consistency & Smart Return Engine
// ---------------------------------------------------------------------------

export const PERSIAN_WEEKDAY_LABELS = [
  "شنبه",
  "یکشنبه",
  "دوشنبه",
  "سه‌شنبه",
  "چهارشنبه",
  "پنج‌شنبه",
  "جمعه",
] as const;

export const MAX_REST_DAYS_PER_WEEK = 2;

/**
 * Normalizes restDays input into a sorted, deduplicated array of weekday indices (0=Sat..6=Fri),
 * capped at MAX_REST_DAYS_PER_WEEK (2).
 */
export function normalizeRestDays(input: unknown): number[] {
  if (!Array.isArray(input)) return [];
  const valid = new Set<number>();
  for (const item of input) {
    const num = typeof item === "number" ? item : parseInt(String(item), 10);
    if (Number.isInteger(num) && num >= 0 && num <= 6) {
      valid.add(num);
      if (valid.size >= MAX_REST_DAYS_PER_WEEK) break;
    }
  }
  return Array.from(valid).sort((a, b) => a - b);
}

/**
 * Returns Persian weekday index (0=Saturday .. 6=Friday) for a YYYY-MM-DD calendar date.
 */
export function getWeekdayIndexFromDateString(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map((n) => parseInt(n, 10));
  if (!y || !m || !d) return 0;
  const utcMidday = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const parts = getLocalDateParts(utcMidday, "UTC");
  return getDaysSinceSaturday(parts.weekday);
}

export interface WeeklyPlannerDaySummary {
  date: string;
  weekdayIndex: number;
  weekdayLabel: string;
  isToday: boolean;
  isRestDay: boolean;
  actualMinutes: number;
  targetMinutes: number;
  completedTasksCount: number;
  totalTasksCount: number;
  completionPercent: number;
}

export interface WeeklyPlannerSummary {
  weekStartDate: string;
  weekEndDate: string;
  weeklyTotalMinutes: number;
  weeklyTargetMinutes: number;
  hasAnyData: boolean;
  days: WeeklyPlannerDaySummary[];
}

export interface StudyConsistencyResult {
  studyDaysThisWeek: number;
  totalMinutesThisWeek: number;
  consistentWeeksCount: number;
  currentStreakDays: number;
  bestStreakDays: number;
}

function getDateMinutesMapFromSessions(
  sessions: readonly StudySessionRecord[],
  timeZone: string,
): Map<string, number> {
  const validTz = validateTimezone(timeZone);
  const secondsByDate = new Map<string, number>();

  for (const s of sessions) {
    if (!s || s.durationSeconds <= 0 || !s.startedAt) continue;
    const d = new Date(s.startedAt);
    if (isNaN(d.getTime())) continue;
    const parts = getLocalDateParts(d, validTz);
    const dateKey = formatLocalDateString(parts.year, parts.month, parts.day);
    secondsByDate.set(
      dateKey,
      (secondsByDate.get(dateKey) ?? 0) + s.durationSeconds,
    );
  }

  const minutesByDate = new Map<string, number>();
  for (const [dateKey, secs] of secondsByDate.entries()) {
    minutesByDate.set(dateKey, Math.max(1, Math.round(secs / 60)));
  }
  return minutesByDate;
}

/**
 * Pure function: Builds the 7-day Persian week summary (Saturday to Friday).
 * Historical plans retain their own targetDurationMinutes and isRestDay snapshot.
 * Unstudied past days without a plan are NOT retroactively marked as rest days.
 */
export function buildWeeklyPlannerSummary(params: {
  weekDates: readonly string[];
  todayDate: string;
  plans: readonly DailyStudyPlan[];
  tasksByPlanId: ReadonlyMap<string, readonly StudyTask[]>;
  sessions: readonly StudySessionRecord[];
  preferredTargetMinutes: number;
  restDays: readonly number[];
  timeZone?: string;
}): WeeklyPlannerSummary {
  const {
    weekDates,
    todayDate,
    plans,
    tasksByPlanId,
    sessions,
    preferredTargetMinutes,
    restDays,
    timeZone = "Asia/Tehran",
  } = params;

  const validTz = validateTimezone(timeZone);
  const restDaySet = new Set(normalizeRestDays(restDays));
  const planByDate = new Map<string, DailyStudyPlan>();
  for (const p of plans) {
    planByDate.set(p.planDate, p);
  }

  const sessionMinutesByDate = getDateMinutesMapFromSessions(sessions, validTz);

  const days: WeeklyPlannerDaySummary[] = weekDates.map((date) => {
    const weekdayIndex = getWeekdayIndexFromDateString(date);
    const weekdayLabel = PERSIAN_WEEKDAY_LABELS[weekdayIndex] ?? "";
    const isToday = date === todayDate;
    const plan = planByDate.get(date);
    const tasks = plan ? tasksByPlanId.get(plan.id) ?? [] : [];

    const completedTasksCount = tasks.filter(
      (t) => t.status === "completed",
    ).length;
    const totalTasksCount = tasks.length;

    let isRestDay = false;
    let targetMinutes = 0;

    if (plan) {
      isRestDay = Boolean(plan.isRestDay);
      targetMinutes = isRestDay ? 0 : plan.targetDurationMinutes;
    } else if (date >= todayDate) {
      isRestDay = restDaySet.has(weekdayIndex);
      targetMinutes = isRestDay ? 0 : preferredTargetMinutes;
    }

    const sessionMinutes = sessionMinutesByDate.get(date) ?? 0;
    const planCompletedMinutes = plan?.completedDurationMinutes ?? 0;
    const actualMinutes =
      sessionMinutes > 0 ? sessionMinutes : planCompletedMinutes;

    let completionPercent = 0;
    if (targetMinutes > 0) {
      completionPercent = Math.min(
        100,
        Math.round((actualMinutes / targetMinutes) * 100),
      );
    } else if (actualMinutes > 0 || completedTasksCount > 0) {
      completionPercent = 100;
    }

    return {
      date,
      weekdayIndex,
      weekdayLabel,
      isToday,
      isRestDay,
      actualMinutes,
      targetMinutes,
      completedTasksCount,
      totalTasksCount,
      completionPercent,
    };
  });

  const weeklyTotalMinutes = days.reduce((sum, d) => sum + d.actualMinutes, 0);
  const weeklyTargetMinutes = days.reduce((sum, d) => sum + d.targetMinutes, 0);
  const hasAnyData = days.some(
    (d) =>
      d.actualMinutes > 0 ||
      d.completedTasksCount > 0 ||
      d.totalTasksCount > 0 ||
      d.isRestDay,
  );

  return {
    weekStartDate: weekDates[0] ?? todayDate,
    weekEndDate: weekDates[weekDates.length - 1] ?? todayDate,
    weeklyTotalMinutes,
    weeklyTargetMinutes,
    hasAnyData,
    days,
  };
}

/**
 * Pure function: Calculates multi-dimensional study consistency metrics.
 *
 * Rules:
 * - Only real study (session > 0 or completed tasks/minutes > 0) counts as studied.
 * - Scheduled rest days (historical plan.isRestDay or today's restDay) do NOT break streaks.
 * - Unstudied past days without a rest-day plan are NEVER treated as rest days.
 * - Historical calculations do NOT mutate when current preferences change.
 */
export function calculateStudyConsistency(params: {
  plans: readonly DailyStudyPlan[];
  tasksByPlanId: ReadonlyMap<string, readonly StudyTask[]>;
  sessions: readonly StudySessionRecord[];
  currentWeekDates: readonly string[];
  todayDate: string;
  restDays: readonly number[];
  defaultTargetMinutes?: number;
  timeZone?: string;
}): StudyConsistencyResult {
  const {
    plans,
    tasksByPlanId,
    sessions,
    currentWeekDates,
    todayDate,
    restDays,
    defaultTargetMinutes = STUDY_PLANNER_CONFIG.DEFAULT_TARGET_MINUTES,
    timeZone = "Asia/Tehran",
  } = params;

  const validTz = validateTimezone(timeZone);
  const restDaySet = new Set(normalizeRestDays(restDays));
  const sessionMinutesByDate = getDateMinutesMapFromSessions(sessions, validTz);

  const studiedDates = new Set<string>();
  const restDayDates = new Set<string>();
  const planMinutesByDate = new Map<string, number>();

  for (const [dateStr, mins] of sessionMinutesByDate.entries()) {
    if (mins > 0 && dateStr <= todayDate) {
      studiedDates.add(dateStr);
    }
  }

  for (const plan of plans) {
    if (plan.planDate > todayDate) continue;
    if (plan.isRestDay) {
      restDayDates.add(plan.planDate);
    }
    const tasks = tasksByPlanId.get(plan.id) ?? [];
    const hasCompletedTask = tasks.some((t) => t.status === "completed");
    if (plan.completedDurationMinutes > 0 || hasCompletedTask) {
      studiedDates.add(plan.planDate);
      planMinutesByDate.set(plan.planDate, plan.completedDurationMinutes);
    }
  }

  // Only today can use current restDays preference if today's plan doesn't exist yet
  if (
    !plans.some((p) => p.planDate === todayDate) &&
    restDaySet.has(getWeekdayIndexFromDateString(todayDate))
  ) {
    restDayDates.add(todayDate);
  }

  // 1. Study days & total minutes this week
  let studyDaysThisWeek = 0;
  let totalMinutesThisWeek = 0;
  for (const d of currentWeekDates) {
    if (studiedDates.has(d)) {
      studyDaysThisWeek++;
    }
    const sMins = sessionMinutesByDate.get(d) ?? 0;
    const pMins = planMinutesByDate.get(d) ?? 0;
    totalMinutesThisWeek += sMins > 0 ? sMins : pMins;
  }

  // 2. Consistent weeks count (Persian weeks with >= 4 days reaching daily study goal)
  const planByDate = new Map<string, DailyStudyPlan>();
  for (const plan of plans) {
    if (plan.planDate <= todayDate) {
      planByDate.set(plan.planDate, plan);
    }
  }

  const goalReachedDaysByWeek = new Map<string, number>();
  for (const d of studiedDates) {
    if (restDayDates.has(d)) continue;
    const plan = planByDate.get(d);
    const sMins = sessionMinutesByDate.get(d) ?? 0;
    const pMins = planMinutesByDate.get(d) ?? 0;
    const actualMinutes = sMins > 0 ? sMins : pMins;
    const targetMinutes =
      plan && plan.targetDurationMinutes > 0
        ? plan.targetDurationMinutes
        : defaultTargetMinutes;
    if (targetMinutes <= 0 || actualMinutes < targetMinutes) {
      continue;
    }

    const [y, m, day] = d.split("-").map((n) => parseInt(n, 10));
    if (!y || !m || !day) continue;
    const weekStart = getPersianWeekDates(
      new Date(Date.UTC(y, m - 1, day, 12, 0, 0)),
      "UTC",
    ).thisWeekStartDate;
    goalReachedDaysByWeek.set(
      weekStart,
      (goalReachedDaysByWeek.get(weekStart) ?? 0) + 1,
    );
  }
  let consistentWeeksCount = 0;
  for (const count of goalReachedDaysByWeek.values()) {
    if (count >= 4) {
      consistentWeeksCount++;
    }
  }

  // 3. Current streak & best streak (rest days preserve streak without incrementing)
  let currentStreakDays = 0;
  let bestStreakDays = 0;

  if (studiedDates.size > 0) {
    // Find earliest date among studiedDates
    const sortedStudied = Array.from(studiedDates).sort();
    const earliest = sortedStudied[0];

    // Walk forward from earliest to todayDate
    let cursor = earliest;
    let runningStreak = 0;
    let guard = 0;
    while (cursor <= todayDate && guard < 1500) {
      guard++;
      if (studiedDates.has(cursor)) {
        runningStreak++;
        if (runningStreak > bestStreakDays) {
          bestStreakDays = runningStreak;
        }
      } else if (restDayDates.has(cursor)) {
        // Rest day preserves streak without breaking or incrementing
      } else if (cursor < todayDate) {
        runningStreak = 0;
      }

      if (cursor === todayDate) break;
      // Advance by 1 day
      const [y, m, d] = cursor.split("-").map((n) => parseInt(n, 10));
      const next = new Date(Date.UTC(y, m - 1, d + 1, 12, 0, 0));
      const nextParts = getLocalDateParts(next, "UTC");
      cursor = formatLocalDateString(
        nextParts.year,
        nextParts.month,
        nextParts.day,
      );
    }

    // Current streak: walk backward from todayDate
    let backCursor = todayDate;
    let backGuard = 0;
    while (backCursor >= earliest && backGuard < 1500) {
      backGuard++;
      if (studiedDates.has(backCursor)) {
        currentStreakDays++;
      } else if (restDayDates.has(backCursor)) {
        // Rest day preserves streak
      } else if (backCursor === todayDate) {
        // Today hasn't been studied yet; check yesterday onward
      } else {
        break;
      }
      backCursor = getPreviousDateString(backCursor);
    }
  }

  return {
    studyDaysThisWeek,
    totalMinutesThisWeek,
    consistentWeeksCount,
    currentStreakDays,
    bestStreakDays,
  };
}

export interface StudyReturnAssessment {
  isReturning: boolean;
  daysAway: number;
  message: string;
}

/**
 * Pure function: Evaluates absence/backlog and shapes candidates for a calm,
 * achievable return after >= 3 days without study, while preventing SRS backlog
 * from crowding out active learning on any day.
 */
export function assessStudyReturnAndShapeCandidates(params: {
  candidates: readonly PlannerCandidate[];
  studiedDates: ReadonlySet<string>;
  todayDate: string;
  targetMinutes: number;
}): {
  candidates: PlannerCandidate[];
  returnSummary: StudyReturnAssessment | null;
} {
  const { candidates, studiedDates, todayDate, targetMinutes } = params;

  const pastStudied = Array.from(studiedDates)
    .filter((d) => d < todayDate)
    .sort();
  const lastStudiedDate =
    pastStudied.length > 0 ? pastStudied[pastStudied.length - 1] : null;
  const daysAway = lastStudiedDate
    ? Math.max(0, getDaysBetween(lastStudiedDate, todayDate))
    : 0;
  const isReturning = daysAway >= 3;

  // Cap SRS_DUE flashcards so a large card backlog never consumes the entire daily budget
  const srsCapMinutes = isReturning
    ? Math.min(15, Math.max(10, Math.round(targetMinutes * 0.4)))
    : targetMinutes <= 60
      ? Math.min(20, Math.max(10, Math.round(targetMinutes * 0.45)))
      : 30;

  let shaped = candidates.map((c) => {
    if (
      c.type === "review_flashcards" &&
      c.metadata?.learningStage === "SRS_DUE" &&
      c.estimatedMinutes > srsCapMinutes
    ) {
      return {
        ...c,
        estimatedMinutes: srsCapMinutes,
      };
    }
    return c;
  });

  if (!isReturning) {
    const message =
      lastStudiedDate !== null
        ? "عالیه! با همین روند منظم پیش برو؛ برنامه امروز متناسب با مسیر یادگیری تو چیده شده است."
        : studiedDates.has(todayDate)
          ? "عالیه! امروز مطالعه رو شروع کردی؛ با همین ریتم منظم ادامه بده."
          : "برنامه امروزت آماده است؛ با یک قدم کوتاه و منظم، مطالعه روزانه رو شروع کن.";
    return {
      candidates: shaped,
      returnSummary: {
        isReturning: false,
        daysAway,
        message,
      },
    };
  }

  // On return after >= 3 days: boost the primary active lesson or exam item
  // and drop low-priority UNSEEN backfill if higher-priority items already exist
  const hasCoreItem = shaped.some(
    (c) =>
      c.metadata?.isExamRelated ||
      c.metadata?.learningStage === "ACTIVE_STREAM" ||
      c.metadata?.learningStage === "SRS_DUE",
  );
  if (hasCoreItem) {
    shaped = shaped.filter((c) => c.metadata?.learningStage !== "UNSEEN");
  }

  shaped = shaped.map((c) => {
    if (c.metadata?.learningStage === "ACTIVE_STREAM") {
      return { ...c, priority: c.priority + 120 };
    }
    return c;
  });

  return {
    candidates: shaped,
    returnSummary: {
      isReturning: true,
      daysAway,
      message:
        "خوش برگشتی! برنامه امروز سبک و روی اولویت‌های اصلی چیده شده تا راحت به روال برگردی.",
    },
  };
}

// ---------------------------------------------------------------------------
// Smart Quiz Question Selection & Time Estimation
// ---------------------------------------------------------------------------

export interface QuizQuestionSelectionInput {
  id: string;
  lessonId?: string | null;
  topic?: string | null;
  difficulty?: string | null;
}

export interface SelectQuizQuestionsParams {
  questions: readonly QuizQuestionSelectionInput[];
  allocatedMinutes: number;
  perQuestionTimeSeconds?: number | null;
  quizDifficulty?: string | null;
  weakLessonIds?: ReadonlySet<string>;
  recentlyAnsweredQuestionIds?: ReadonlySet<string>;
}

export interface SelectQuizQuestionsResult {
  selectedQuestionIds: string[];
  questionCount: number;
  estimatedMinutes: number;
}

/**
 * Estimates average seconds required per question based on explicit quiz setting
 * (`perQuestionTimeSeconds`) or difficulty level.
 */
export function estimateQuizSecondsPerQuestion(
  perQuestionTimeSeconds?: number | null,
  difficulty?: string | null,
): number {
  if (
    typeof perQuestionTimeSeconds === "number" &&
    !isNaN(perQuestionTimeSeconds) &&
    perQuestionTimeSeconds > 0
  ) {
    return Math.max(15, Math.min(300, Math.round(perQuestionTimeSeconds)));
  }

  const normalized = (difficulty ?? "medium").trim().toLowerCase();
  if (normalized === "hard" || normalized === "سخت") {
    return 90;
  }
  if (normalized === "easy" || normalized === "آسان") {
    return 45;
  }
  return 60;
}

/**
 * Pure function: Selects a focused, time-bounded subset of real quiz questions
 * prioritizing weak-lesson questions and avoiding recently answered ones.
 * Never fabricates questions when fewer than targetCount exist.
 */
export function selectQuizQuestionsForPlan(
  params: SelectQuizQuestionsParams,
): SelectQuizQuestionsResult {
  const {
    questions,
    allocatedMinutes,
    perQuestionTimeSeconds,
    quizDifficulty,
    weakLessonIds,
    recentlyAnsweredQuestionIds,
  } = params;

  if (!questions || questions.length === 0 || allocatedMinutes <= 0) {
    return {
      selectedQuestionIds: [],
      questionCount: 0,
      estimatedMinutes: 0,
    };
  }

  const avgSeconds =
    perQuestionTimeSeconds && perQuestionTimeSeconds > 0
      ? estimateQuizSecondsPerQuestion(perQuestionTimeSeconds, quizDifficulty)
      : Math.round(
          questions.reduce(
            (sum, q) =>
              sum +
              estimateQuizSecondsPerQuestion(
                null,
                q.difficulty ?? quizDifficulty,
              ),
            0,
          ) / questions.length,
        );

  const targetCount = Math.max(
    1,
    Math.floor((allocatedMinutes * 60) / Math.max(15, avgSeconds)),
  );

  // Rank deterministically into 4 tiers:
  // 0: weak & not recently answered
  // 1: not weak & not recently answered
  // 2: weak & recently answered
  // 3: not weak & recently answered
  const getTier = (q: QuizQuestionSelectionInput): number => {
    const isWeak = Boolean(q.lessonId && weakLessonIds?.has(q.lessonId));
    const isRecent = Boolean(recentlyAnsweredQuestionIds?.has(q.id));
    if (isWeak && !isRecent) return 0;
    if (!isWeak && !isRecent) return 1;
    if (isWeak && isRecent) return 2;
    return 3;
  };

  const ranked = questions
    .map((q, idx) => ({ q, tier: getTier(q), idx }))
    .sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      return a.idx - b.idx;
    })
    .map((item) => item.q);

  const selected = ranked.slice(0, Math.min(targetCount, ranked.length));
  const totalSeconds = selected.reduce(
    (sum, q) =>
      sum +
      estimateQuizSecondsPerQuestion(
        perQuestionTimeSeconds,
        q.difficulty ?? quizDifficulty,
      ),
    0,
  );

  const estimatedMinutes = Math.max(5, Math.ceil(totalSeconds / 60));

  return {
    selectedQuestionIds: selected.map((q) => q.id),
    questionCount: selected.length,
    estimatedMinutes,
  };
}
