import { Coffee, CalendarDays, CheckCircle2, Flame, Clock, Award, AlertCircle, Loader2 } from "lucide-react";
import { toPersianDigits } from "@avana/domain";
import type { WeeklyStudyOverviewResponse } from "@avana/contracts";

export interface WeeklyPlannerViewProps {
  data?: WeeklyStudyOverviewResponse;
  isLoading: boolean;
  isError: boolean;
  onRetry?: () => void;
}

export function WeeklyPlannerView({
  data,
  isLoading,
  isError,
  onRetry,
}: WeeklyPlannerViewProps) {
  if (isLoading) {
    return (
      <div className="py-6 flex items-center justify-center" aria-busy="true">
        <Loader2 className="w-5 h-5 animate-spin text-primary" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="py-5 px-4 rounded-card border border-dashed border-[var(--color-border)] bg-[var(--color-surface-warm)] text-center space-y-2">
        <AlertCircle className="w-5 h-5 text-[var(--avana-error)] mx-auto" />
        <p className="text-xs font-bold text-[var(--color-text)]">
          خطا در دریافت نمای هفتگی
        </p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="text-[11px] font-medium text-primary hover:underline cursor-pointer"
          >
            تلاش مجدد
          </button>
        )}
      </div>
    );
  }

  const { days, consistency, weeklyTotalMinutes, hasAnyData } = data;
  const maxDailyMinutesThisWeek = days.reduce(
    (max, day) => Math.max(max, day.actualMinutes),
    0,
  );

  return (
    <div className="space-y-3.5" aria-label="نمای هفتگی برنامه مطالعه">
      {/* Multi-dimensional Consistency Summary */}
      <div className="grid grid-cols-2 gap-2">
        <div className="p-2.5 rounded-card border border-[var(--color-border)] bg-[var(--color-surface-warm)]">
          <div className="flex items-center gap-1.5 text-[10px] text-[var(--color-text-muted)]">
            <CalendarDays className="w-3 h-3 text-primary shrink-0" />
            <span>روزهای مطالعه هفته</span>
          </div>
          <p className="text-xs font-bold text-[var(--color-text)] mt-1">
            {toPersianDigits(consistency.studyDaysThisWeek)} روز
          </p>
        </div>

        <div className="p-2.5 rounded-card border border-[var(--color-border)] bg-[var(--color-surface-warm)]">
          <div className="flex items-center gap-1.5 text-[10px] text-[var(--color-text-muted)]">
            <Clock className="w-3 h-3 text-primary shrink-0" />
            <span>مجموع مطالعه هفته</span>
          </div>
          <p className="text-xs font-bold text-[var(--color-text)] mt-1">
            {toPersianDigits(weeklyTotalMinutes)} دقیقه
          </p>
        </div>

        <div className="p-2.5 rounded-card border border-[var(--color-border)] bg-[var(--color-surface-warm)]">
          <div className="flex items-center gap-1.5 text-[10px] text-[var(--color-text-muted)]">
            <Flame className="w-3 h-3 text-amber-500 shrink-0" />
            <span>هفته‌های با استمرار</span>
          </div>
          <p className="text-xs font-bold text-[var(--color-text)] mt-1">
            {toPersianDigits(consistency.consistentWeeksCount)} هفته
          </p>
        </div>

        <div className="p-2.5 rounded-card border border-[var(--color-border)] bg-[var(--color-surface-warm)]">
          <div className="flex items-center gap-1.5 text-[10px] text-[var(--color-text-muted)]">
            <Award className="w-3 h-3 text-emerald-500 shrink-0" />
            <span>بیشترین مطالعه این هفته</span>
          </div>
          <p className="text-xs font-bold text-[var(--color-text)] mt-1">
            {toPersianDigits(maxDailyMinutesThisWeek)} دقیقه
          </p>
        </div>
      </div>

      {/* Empty State or 7-Day Breakdown */}
      {!hasAnyData ? (
        <div className="py-5 px-4 rounded-card border border-dashed border-[var(--color-border)] bg-[var(--color-surface-warm)] text-center space-y-1.5">
          <p className="text-xs font-bold text-[var(--color-text)]">
            هنوز مطالعه‌ای در این هفته ثبت نشده است
          </p>
          <p className="text-[11px] text-[var(--color-text-muted)] leading-relaxed">
            با شروع اولین فعالیت امروز، روند هفتگی شما اینجا نمایش داده می‌شود.
          </p>
        </div>
      ) : (
        <div className="space-y-1.5">
          {days.map((day) => (
            <div
              key={day.date}
              className={`px-3 py-2 rounded-card border text-xs space-y-1.5 ${
                day.isToday
                  ? "border-primary/40 bg-[var(--avana-accent-soft)]/35"
                  : "border-[var(--color-border)] bg-[var(--color-surface)]"
              }`}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-bold text-[var(--color-text)]">
                    {day.weekdayLabel}
                  </span>
                  {day.isToday && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-primary/15 text-primary font-medium">
                      امروز
                    </span>
                  )}
                  {day.isRestDay && (
                    <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800/60">
                      <Coffee className="w-2.5 h-2.5" aria-hidden="true" />
                      <span>روز استراحت</span>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 text-[11px] text-[var(--color-text-muted)] shrink-0">
                  {day.completedTasksCount > 0 && (
                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                      <span>{toPersianDigits(day.completedTasksCount)}</span>
                    </span>
                  )}
                  <span>
                    {toPersianDigits(day.actualMinutes)}
                    {day.targetMinutes > 0
                      ? ` / ${toPersianDigits(day.targetMinutes)} دقیقه`
                      : " دقیقه"}
                  </span>
                  <span className="font-semibold text-primary min-w-[2.2rem] text-left">
                    {toPersianDigits(day.completionPercent)}٪
                  </span>
                </div>
              </div>

              <div className="w-full h-1.5 rounded-full bg-[var(--color-surface-warm)] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    day.isRestDay && day.actualMinutes === 0
                      ? "bg-sky-400/50"
                      : "bg-primary"
                  }`}
                  style={{ width: `${day.completionPercent}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
