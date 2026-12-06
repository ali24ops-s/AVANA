/**
 * AVANA Daily Study Planner Component.
 *
 * Connected to /v1/study/daily-plan API with:
 * - Persistent daily study time preference (15, 30, 45, 60, 90, or custom)
 * - Immediate visibility of top 3 priority tasks without accordion friction
 * - Full task status control (complete, revert to pending, skip/restore)
 * - Optional overflow suggestions and gentle exam load notice
 */

import { useState } from "react";
import {
  Calendar,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
  Loader2,
  Sparkles,
  ChevronDown,
  Clock,
  SlidersHorizontal,
  Coffee,
} from "lucide-react";
import { Button } from "@avana/ui";
import {
  toPersianDigits,
  STUDY_PLANNER_CONFIG,
  PERSIAN_WEEKDAY_LABELS,
  MAX_REST_DAYS_PER_WEEK,
} from "@avana/domain";
import type { StudyTaskResource, StudyTaskStatus } from "@avana/contracts";
import {
  useDailyStudyPlan,
  useWeeklyStudyOverview,
  useRegenerateDailyPlan,
  useUpdateStudyTaskStatus,
  useUpdateStudyPlannerPreferences,
} from "../../hooks/useDailyStudyPlan.js";
import { WeeklyPlannerView } from "./WeeklyPlannerView.js";

import {
  StudyTaskCard,
  formatStudyPlannerTaskTitle,
  resolveTaskNavigationUrl,
  getTaskTypeConfig,
  getTaskStatusConfig,
  getTaskCourseName,
  CATEGORY_CONFIG,
  type StudyTaskCategory,
  type TaskCategoryConfig,
  type StudyTaskCardProps,
} from "./StudyTaskCard.js";

export {
  StudyTaskCard,
  formatStudyPlannerTaskTitle,
  resolveTaskNavigationUrl,
  getTaskTypeConfig,
  getTaskStatusConfig,
  getTaskCourseName,
  CATEGORY_CONFIG,
  type StudyTaskCategory,
  type TaskCategoryConfig,
  type StudyTaskCardProps,
};

const PRESET_DAILY_MINUTES = [15, 30, 45, 60, 90] as const;

export interface StudyPlannerProps {
  className?: string;
  defaultOpen?: boolean;
}

export function StudyPlanner({
  className = "",
  defaultOpen = false,
}: StudyPlannerProps) {
  const { data, isLoading, isError, refetch } = useDailyStudyPlan();
  const [activeTab, setActiveTab] = useState<"today" | "weekly">("today");
  const weeklyQuery = useWeeklyStudyOverview({
    enabled: activeTab === "weekly",
  });
  const regenerateMutation = useRegenerateDailyPlan();
  const updateTaskMutation = useUpdateStudyTaskStatus();
  const preferencesMutation = useUpdateStudyPlannerPreferences();

  // Top 3 tasks are always visible; defaultOpen=true expands all tasks immediately
  const [showAllTasks, setShowAllTasks] = useState(defaultOpen);
  // Toggle time preference selector
  const [isTimePickerOpen, setIsTimePickerOpen] = useState(false);
  const [customMinutesInput, setCustomMinutesInput] = useState("");
  const [timeInputError, setTimeInputError] = useState<string | null>(null);

  // Track pending update for specific task ID to provide instant button feedback
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);

  const plan = data?.plan;
  const tasks = plan?.tasks ?? [];
  const mainTasks = tasks.filter(
    (t) => t.metadata?.category !== "extra_practice",
  );
  const restDays = plan?.restDays ?? [];
  const returnSummary = plan?.returnSummary ?? null;

  // Completion calculation based on active (non-skipped) main plan tasks
  const targetMinutes = plan?.targetDurationMinutes ?? 0;
  const completedMinutes = plan?.completedDurationMinutes ?? 0;
  const remainingMinutes = plan?.remainingDurationMinutes ?? 0;

  const activeTasks = mainTasks.filter(
    (t) => t.status !== "skipped" && t.estimatedMinutes > 0,
  );
  const activeTotalMinutes = activeTasks.reduce(
    (sum, t) => sum + t.estimatedMinutes,
    0,
  );
  const activeCompletedMinutes = activeTasks
    .filter((t) => t.status === "completed")
    .reduce((sum, t) => sum + t.estimatedMinutes, 0);

  const progressPercent =
    activeTotalMinutes > 0
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round((activeCompletedMinutes / activeTotalMinutes) * 100),
          ),
        )
      : mainTasks.length > 0 &&
          mainTasks.every(
            (t) => t.status === "completed" || t.status === "skipped",
          )
        ? 100
        : targetMinutes > 0
          ? Math.min(
              100,
              Math.max(0, Math.round((completedMinutes / targetMinutes) * 100)),
            )
          : 0;

  const isBusy =
    regenerateMutation.isPending || preferencesMutation.isPending;

  const mutationError =
    (updateTaskMutation.isError &&
      "به‌روزرسانی وضعیت فعالیت انجام نشد. لطفاً دوباره تلاش کنید.") ||
    (regenerateMutation.isError &&
      "بازسازی برنامه با خطا مواجه شد. لطفاً دوباره تلاش کنید.") ||
    (preferencesMutation.isError &&
      "ذخیره زمان مطالعه روزانه انجام نشد. لطفاً دوباره تلاش کنید.") ||
    null;

  const handleRegenerate = () => {
    if (isBusy) return;
    regenerateMutation.mutate(undefined);
  };

  const handleSelectDailyMinutes = async (minutes: number) => {
    if (isBusy) return;
    setTimeInputError(null);
    try {
      await preferencesMutation.mutateAsync({ dailyTargetMinutes: minutes });
      await regenerateMutation.mutateAsync({ targetMinutes: minutes });
      setIsTimePickerOpen(false);
    } catch {
      // Error surfaced via mutationError banner
    }
  };

  const handleApplyCustomMinutes = async () => {
    const parsed = parseInt(customMinutesInput.trim(), 10);
    if (
      isNaN(parsed) ||
      parsed < STUDY_PLANNER_CONFIG.MIN_TARGET_MINUTES ||
      parsed > STUDY_PLANNER_CONFIG.MAX_TARGET_MINUTES
    ) {
      setTimeInputError(
        `عدد بین ${toPersianDigits(STUDY_PLANNER_CONFIG.MIN_TARGET_MINUTES)} تا ${toPersianDigits(STUDY_PLANNER_CONFIG.MAX_TARGET_MINUTES)} دقیقه وارد کنید.`,
      );
      return;
    }
    await handleSelectDailyMinutes(parsed);
  };

  const handleToggleRestDay = async (dayIndex: number) => {
    if (isBusy) return;
    setTimeInputError(null);
    const exists = restDays.includes(dayIndex);
    if (!exists && restDays.length >= MAX_REST_DAYS_PER_WEEK) {
      setTimeInputError("حداکثر ۲ روز استراحت در هفته قابل انتخاب است.");
      return;
    }
    const nextRestDays = exists
      ? restDays.filter((d) => d !== dayIndex)
      : [...restDays, dayIndex].sort((a, b) => a - b);
    try {
      await preferencesMutation.mutateAsync({ restDays: nextRestDays });
    } catch {
      // Error surfaced via mutationError banner
    }
  };

  const handleTaskStatusChange = (
    task: StudyTaskResource,
    nextStatus: StudyTaskStatus,
  ) => {
    if (updateTaskMutation.isPending && updatingTaskId === task.id) {
      return;
    }

    setUpdatingTaskId(task.id);
    updateTaskMutation.mutate(
      { taskId: task.id, status: nextStatus },
      {
        onSettled: () => {
          setUpdatingTaskId(null);
        },
      },
    );
  };

  const visibleTasks = showAllTasks ? tasks : [];
  const hasToggleTasks = tasks.length > 0;

  return (
    <section
      className={`bg-[var(--color-surface)] p-4 sm:p-5 md:p-6 rounded-card border border-[var(--color-border)] shadow-xs space-y-4 relative overflow-hidden ${className}`}
      aria-label="برنامه مطالعه امروز"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-card bg-[var(--avana-accent-soft)] flex items-center justify-center text-primary border border-primary/20 shrink-0">
            <Calendar className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-bold text-[var(--color-text)] truncate">
              برنامه مطالعه امروز
            </h3>
            {plan && (
              <p className="text-[11px] text-[var(--color-text-muted)] truncate">
                {toPersianDigits(completedMinutes)} دقیقه از{" "}
                {toPersianDigits(targetMinutes)} دقیقه هدف
              </p>
            )}
          </div>
        </div>

        {/* Actions: Daily Time Setting & Regenerate */}
        <div className="flex items-center gap-1 shrink-0">
          <Button
            type="button"
            onClick={() => {
              setTimeInputError(null);
              setIsTimePickerOpen((prev) => !prev);
            }}
            disabled={isLoading || isBusy}
            variant="ghost"
            size="sm"
            className="!px-2 !py-1 text-xs text-[var(--color-text-muted)] hover:text-primary transition-colors shrink-0"
            title="تنظیم زمان مطالعه روزانه"
            aria-label="تنظیم زمان مطالعه روزانه"
            aria-expanded={isTimePickerOpen}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">زمان روزانه</span>
          </Button>

          <Button
            type="button"
            onClick={handleRegenerate}
            disabled={isBusy || isLoading}
            variant="ghost"
            size="sm"
            className="!px-2 !py-1 text-xs text-[var(--color-text-muted)] hover:text-primary transition-colors shrink-0"
            title="بازسازی برنامه مطالعه"
            aria-label="بازسازی برنامه مطالعه"
          >
            {regenerateMutation.isPending ? (
              <Loader2 className="w-4 h-4 animate-spin text-primary" />
            ) : (
              <RotateCcw className="w-4 h-4" />
            )}
            <span className="hidden sm:inline">بازسازی برنامه</span>
          </Button>
        </div>
      </div>

      {/* View Switcher (Today | Weekly) */}
      <div
        className="grid grid-cols-2 gap-1 p-1 rounded-card bg-[var(--color-surface-warm)] border border-[var(--color-border)]"
        role="tablist"
        aria-label="نمای برنامه مطالعاتی"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "today"}
          onClick={() => setActiveTab("today")}
          className={`py-1.5 px-2.5 rounded-button text-xs font-semibold transition-colors cursor-pointer ${
            activeTab === "today"
              ? "bg-[var(--color-surface)] text-primary shadow-2xs border border-[var(--color-border)]"
              : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
          }`}
        >
          برنامه امروز
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "weekly"}
          onClick={() => setActiveTab("weekly")}
          className={`py-1.5 px-2.5 rounded-button text-xs font-semibold transition-colors cursor-pointer ${
            activeTab === "weekly"
              ? "bg-[var(--color-surface)] text-primary shadow-2xs border border-[var(--color-border)]"
              : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
          }`}
        >
          نمای هفتگی
        </button>
      </div>

      {/* Daily Study Time & Rest-Days Picker */}
      {isTimePickerOpen && (
        <div className="p-3 rounded-card border border-[var(--color-border)] bg-[var(--color-surface-warm)] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-[var(--color-text)] flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-primary" />
              <span>زمان در دسترس روزانه</span>
            </span>
            {preferencesMutation.isPending && (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {PRESET_DAILY_MINUTES.map((mins) => {
              const isSelected = targetMinutes === mins;
              return (
                <button
                  key={mins}
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleSelectDailyMinutes(mins)}
                  className={`px-2.5 py-1 rounded-button text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-50 ${
                    isSelected
                      ? "bg-primary text-[var(--color-primary-foreground)] border-primary"
                      : "bg-[var(--color-surface)] text-[var(--color-text)] border-[var(--color-border)] hover:border-primary/50"
                  }`}
                >
                  {toPersianDigits(mins)} دقیقه
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="number"
              min={STUDY_PLANNER_CONFIG.MIN_TARGET_MINUTES}
              max={STUDY_PLANNER_CONFIG.MAX_TARGET_MINUTES}
              value={customMinutesInput}
              onChange={(e) => {
                setCustomMinutesInput(e.target.value);
                setTimeInputError(null);
              }}
              placeholder="مقدار دلخواه (دقیقه)"
              aria-label="مقدار دلخواه زمان مطالعه روزانه"
              className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-input border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] focus:outline-none focus:border-primary"
            />
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={isBusy || customMinutesInput.trim() === ""}
              onClick={() => void handleApplyCustomMinutes()}
            >
              ذخیره
            </Button>
          </div>
          {timeInputError && (
            <p className="text-[11px] text-[var(--avana-error)]">
              {timeInputError}
            </p>
          )}

          {/* Weekly Rest Days Selector (Max 2 days) */}
          <div className="pt-2 border-t border-[var(--color-border)] space-y-1.5">
            <span className="text-[11px] font-bold text-[var(--color-text)] flex items-center gap-1.5">
              <Coffee className="w-3.5 h-3.5 text-sky-500" />
              <span>روزهای استراحت هفتگی (حداکثر ۲ روز)</span>
            </span>
            <div className="flex items-center gap-1 flex-wrap">
              {PERSIAN_WEEKDAY_LABELS.map((label, idx) => {
                const isSelected = restDays.includes(idx);
                return (
                  <button
                    key={label}
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleToggleRestDay(idx)}
                    aria-pressed={isSelected}
                    className={`px-2 py-1 rounded-button text-[10px] font-medium border transition-colors cursor-pointer disabled:opacity-50 ${
                      isSelected
                        ? "bg-sky-500 text-white border-sky-500"
                        : "bg-[var(--color-surface)] text-[var(--color-text)] border-[var(--color-border)] hover:border-sky-400"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Mutation Error Alert */}
      {mutationError && (
        <div
          role="alert"
          className="p-2.5 rounded-card border border-[var(--avana-error-border)] bg-[var(--avana-error-bg)] text-[var(--avana-error-text)] text-[11px] flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 text-[var(--avana-error)]" />
          <span>{mutationError}</span>
        </div>
      )}

      {/* Weekly View Tab */}
      {activeTab === "weekly" && (
        <WeeklyPlannerView
          data={weeklyQuery.data}
          isLoading={weeklyQuery.isLoading}
          isError={weeklyQuery.isError}
          onRetry={() => void weeklyQuery.refetch()}
        />
      )}

      {/* Today Tab: Loading Skeleton State */}
      {activeTab === "today" && isLoading && (
        <div className="space-y-4" aria-busy="true" aria-live="polite">
          <div className="space-y-2">
            <div className="h-2 w-full bg-[var(--color-surface-warm)] rounded-full animate-pulse" />
            <div className="flex justify-between text-xs text-[var(--color-text-muted)]">
              <span className="h-3 w-16 bg-[var(--color-surface-warm)] rounded animate-pulse" />
              <span className="h-3 w-12 bg-[var(--color-surface-warm)] rounded animate-pulse" />
            </div>
          </div>
          <div className="space-y-2.5">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="py-2.5 px-3 rounded-card border border-[var(--color-border)] bg-[var(--color-surface-warm)] flex items-center justify-between gap-2.5 animate-pulse"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="w-5 h-5 rounded-input bg-[var(--color-border)] shrink-0" />
                  <div className="w-6 h-6 rounded-input bg-[var(--color-border)] shrink-0" />
                  <div className="space-y-1 flex-1">
                    <div className="h-3.5 bg-[var(--color-border)] rounded w-3/4" />
                    <div className="h-2.5 bg-[var(--color-border)] rounded w-1/3" />
                  </div>
                </div>
                <div className="h-7 w-7 bg-[var(--color-border)] rounded-button shrink-0" />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Today Tab: Error State */}
      {activeTab === "today" && isError && !isLoading && (
        <div className="py-6 flex flex-col items-center justify-center text-center p-5 rounded-card border border-dashed border-[var(--color-border)] bg-[var(--color-surface-warm)] space-y-3">
          <div className="w-10 h-10 rounded-full bg-[var(--avana-error-bg)] border border-[var(--avana-error-border)] flex items-center justify-center text-[var(--avana-error)] shadow-xs">
            <AlertCircle className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-bold text-[var(--color-text)]">
              خطا در دریافت برنامه مطالعه امروز
            </p>
            <p className="text-[11px] text-[var(--color-text-muted)] mt-1 max-w-[240px] leading-relaxed">
              امکان دریافت برنامه مطالعه وجود ندارد. لطفاً مجدداً تلاش کنید.
            </p>
          </div>
          <Button
            type="button"
            onClick={() => void refetch()}
            variant="primary"
            size="sm"
          >
            <span>تلاش مجدد</span>
          </Button>
        </div>
      )}

      {/* Today Tab: Plan Content */}
      {activeTab === "today" && !isLoading && !isError && plan && (
        <>
          {/* Rest Day Optional Notice */}
          {plan.isRestDay && (
            <div className="p-2.5 rounded-card border border-sky-200 dark:border-sky-800/60 bg-sky-50/70 dark:bg-sky-950/30 text-[11px] text-sky-800 dark:text-sky-200 flex items-center gap-2">
              <Coffee className="w-4 h-4 text-sky-500 shrink-0" />
              <span>
                امروز روز استراحت برنامه‌ریزی‌شده شماست؛ در صورت تمایل می‌توانید بهصورت اختیاری مطالعه کنید.
              </span>
            </div>
          )}

          {/* Study Status / Return Notice */}
          {returnSummary?.message && (
            <div className="px-3 py-2 rounded-card border border-[var(--color-border)] bg-[var(--color-surface-warm)] text-[11px] text-[var(--color-text-secondary)] leading-relaxed">
              <span>{returnSummary.message}</span>
            </div>
          )}
          {/* Progress Indicator & Legend */}
          <div className="space-y-2 bg-[var(--color-surface-warm)] p-3 rounded-card border border-[var(--color-border)]">
            <div className="flex justify-between items-center text-xs font-medium">
              <span className="text-[var(--color-text)] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-primary" />
                <span>پیشرفت مطالعه امروز</span>
              </span>
              <span className="text-primary font-bold">
                {toPersianDigits(progressPercent)}٪
              </span>
            </div>

            <div
              className="w-full bg-[var(--color-surface)] rounded-full h-2 overflow-hidden border border-[var(--color-border)]"
              role="progressbar"
              aria-valuenow={progressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`پیشرفت برنامه مطالعه ${toPersianDigits(progressPercent)} درصد`}
            >
              <div
                className="bg-primary h-full transition-all duration-300 rounded-full"
                style={{ width: `${progressPercent}%` }}
              />
            </div>

            <div className="flex justify-between items-center text-[11px] text-[var(--color-text-muted)] pt-0.5">
              <span>انجام‌شده: {toPersianDigits(completedMinutes)} دقیقه</span>
              <span>باقیمانده: {toPersianDigits(remainingMinutes)} دقیقه</span>
            </div>

            {/* Category Color Legend */}
            <div
              className="flex items-center justify-between text-[11px] text-[var(--color-text-muted)] pt-2 border-t border-[var(--color-border)] flex-wrap gap-2"
              aria-label="راهنمای اولویت برنامه‌ها"
            >
              <span className="font-medium text-[var(--color-text)]">راهنمای اولویت:</span>
              <div className="flex items-center gap-3">
                <span
                  className="inline-flex items-center gap-1.5"
                  title="برنامه اجباری"
                  aria-label="اجباری"
                >
                  <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" aria-hidden="true" />
                  <span>اجباری</span>
                </span>
                <span
                  className="inline-flex items-center gap-1.5"
                  title="برنامه اختیاری"
                  aria-label="اختیاری"
                >
                  <span className="w-2 h-2 rounded-full bg-sky-500 shrink-0" aria-hidden="true" />
                  <span>اختیاری</span>
                </span>
                <span
                  className="inline-flex items-center gap-1.5"
                  title="تمرین بیشتر"
                  aria-label="تمرین بیشتر"
                >
                  <span className="w-2 h-2 rounded-full bg-purple-500 shrink-0" aria-hidden="true" />
                  <span>تمرین بیشتر</span>
                </span>
              </div>
            </div>
          </div>

          {/* Empty Tasks State */}
          {tasks.length === 0 ? (
            <div className="py-6 flex flex-col items-center justify-center text-center p-5 rounded-card border border-dashed border-[var(--color-border)] bg-[var(--color-surface-warm)] space-y-3">
              <div className="w-10 h-10 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] flex items-center justify-center text-primary shadow-xs">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-bold text-[var(--color-text)]">
                  برای امروز کاری برای انجام باقی نمانده است
                </p>
                <p className="text-[11px] text-[var(--color-text-muted)] mt-1 max-w-[240px] leading-relaxed">
                  برنامه روزانه شما کامل است. در صورت نیاز می‌توانید برنامه جدید بسازید.
                </p>
              </div>
              <Button
                type="button"
                onClick={handleRegenerate}
                disabled={isBusy}
                variant="primary"
                size="sm"
              >
                {regenerateMutation.isPending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" />
                )}
                <span>بازسازی برنامه</span>
              </Button>
            </div>
          ) : (
            /* Today's Tasks (collapsed by default; click to reveal all including extra_practice) */
            <div id="study-planner-tasks-list" className="space-y-2.5">
              {visibleTasks.map((task) => (
                <StudyTaskCard
                  key={task.id}
                  task={task}
                  isUpdating={
                    updateTaskMutation.isPending && updatingTaskId === task.id
                  }
                  onComplete={(t) => handleTaskStatusChange(t, "completed")}
                  onStatusChange={handleTaskStatusChange}
                  hideCourseName={false}
                />
              ))}

              {hasToggleTasks && (
                <button
                  type="button"
                  onClick={() => setShowAllTasks((prev) => !prev)}
                  aria-expanded={showAllTasks}
                  aria-controls="study-planner-tasks-list"
                  className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-card bg-[var(--color-surface-warm)] hover:bg-[var(--color-surface)] border border-[var(--color-border)] text-[11px] font-medium text-primary transition-colors cursor-pointer"
                >
                  <span>
                    {showAllTasks
                      ? "بستن فعالیت‌ها"
                      : `مشاهده همه فعالیت‌ها (${toPersianDigits(tasks.length)})`}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-200 ${
                      showAllTasks ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
