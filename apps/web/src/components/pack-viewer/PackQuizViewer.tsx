import { useEffect, useRef, useState } from "react";
import { toPersianDigits } from "@avana/domain";
import {
  type PackQuizQuestion,
  sanitizePackHtml,
} from "../../lib/protected-pack/packViewerController.js";
import type { PackQuizResultSummary } from "../../lib/protected-pack/packProgressStorage.js";

interface PackQuizViewerProps {
  title: string;
  questions: PackQuizQuestion[];
  lastQuizResult?: PackQuizResultSummary | null;
  onQuizComplete?: (result: PackQuizResultSummary) => void;
}

type QuizPhase = "setup" | "active" | "results";
type FeedbackMode = "immediate" | "end";
type ResultFilter = "all" | "wrong" | "unanswered";

function shuffleArray<T>(list: T[]): T[] {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function isAnswerCorrect(q: PackQuizQuestion, userVal: string): boolean {
  const ans = String(userVal || "").trim().toLowerCase();
  const cor = String(q.correctAnswerText || "").trim().toLowerCase();
  return Boolean(ans && ans === cor);
}

function renderMatchedQuizAnswer(q: PackQuizQuestion, rawText: string) {
  const matched = q.choicesHtml.find((c) => c.text === rawText);
  const candidateHtml =
    matched?.html ??
    (q.correctAnswerHtml && rawText === q.correctAnswerText
      ? q.correctAnswerHtml
      : undefined);
  if (candidateHtml) {
    return (
      <span
        dir="rtl"
        className="pack-rich-content inline [&_p]:inline [&_p]:m-0"
        dangerouslySetInnerHTML={{
          __html: sanitizePackHtml(candidateHtml),
        }}
      />
    );
  }
  return rawText;
}

export function PackQuizViewer({
  title,
  questions,
  lastQuizResult = null,
  onQuizComplete,
}: PackQuizViewerProps) {
  const totalBank = questions?.length ?? 0;
  const [phase, setPhase] = useState<QuizPhase>("setup");
  const [selectedCount, setSelectedCount] = useState<number>(() =>
    Math.min(10, totalBank || 1),
  );
  const [feedbackMode, setFeedbackMode] = useState<FeedbackMode>("immediate");
  const [activeQuestions, setActiveQuestions] = useState<PackQuizQuestion[]>(
    [],
  );
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<ResultFilter>("all");
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [localLastResult, setLocalLastResult] =
    useState<PackQuizResultSummary | null>(null);
  const finishBtnRef = useRef<HTMLButtonElement | null>(null);
  const cancelFinishBtnRef = useRef<HTMLButtonElement | null>(null);
  const shouldRestoreFocusRef = useRef(false);

  useEffect(() => {
    if (confirmFinish) {
      shouldRestoreFocusRef.current = true;
      cancelFinishBtnRef.current?.focus();
    } else if (shouldRestoreFocusRef.current) {
      shouldRestoreFocusRef.current = false;
      finishBtnRef.current?.focus();
    }
  }, [confirmFinish]);

  useEffect(() => {
    if (!confirmFinish) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setConfirmFinish(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmFinish]);

  if (!questions || questions.length === 0) {
    return (
      <div className="rounded-2xl border border-[#E2E7EA] bg-white p-6 text-center text-sm text-[#5B6268] shadow-[0_2px_8px_rgba(26,34,38,0.04)]">
        سؤالی در آزمون این بسته موجود نیست.
      </div>
    );
  }

  const clampedCount = Math.max(1, Math.min(totalBank, selectedCount || 1));
  const displayedLastResult = lastQuizResult ?? localLastResult;

  const startNewQuizSession = () => {
    const picked = shuffleArray(questions).slice(0, clampedCount);
    setActiveQuestions(picked);
    setCurrentIndex(0);
    setAnswers({});
    setRevealed({});
    setFilter("all");
    setConfirmFinish(false);
    setPhase("active");
  };

  const finalizeQuizResults = () => {
    shouldRestoreFocusRef.current = false;
    setConfirmFinish(false);
    let score = 0;
    activeQuestions.forEach((q, idx) => {
      const key = q.id || String(idx);
      if (isAnswerCorrect(q, answers[key] || "")) score += 1;
    });
    const summary: PackQuizResultSummary = {
      correct: score,
      total: activeQuestions.length,
      percent:
        activeQuestions.length > 0
          ? Math.round((score / activeQuestions.length) * 100)
          : 0,
      completedAt: new Date().toISOString(),
    };
    setLocalLastResult(summary);
    onQuizComplete?.(summary);
    setPhase("results");
  };

  if (phase === "setup") {
    const presets = [5, 10, 15, 20];
    return (
      <div className="max-w-[720px] mx-auto">
        <div className="bg-white border border-[#E2E7EA] rounded-2xl p-5 sm:px-7.5 sm:py-7 shadow-[0_2px_8px_rgba(26,34,38,0.04)]">
          <div className="flex justify-between items-center flex-wrap gap-2.5">
            <div>
              <h1 className="text-[19px] font-extrabold text-[#006666]">
                {title || "آزمون تعاملی"}
              </h1>
              <div className="text-[12.5px] text-[#5B6268] mt-1">
                بانک سؤالات موجود: {toPersianDigits(totalBank)} سؤال (انتخاب و
                ترتیب تصادفی در هر نوبت)
              </div>
            </div>
            {displayedLastResult && (
              <span className="inline-flex items-center text-xs font-semibold px-3 py-1 rounded-full bg-white border border-[#E2E7EA] text-[#3d4f55]">
                آخرین نتیجه: {toPersianDigits(displayedLastResult.percent)}٪
              </span>
            )}
          </div>

          <div className="mt-5.5">
            <label
              htmlFor="packQuizCountInput"
              className="text-[13.5px] font-extrabold text-[#1a2226] mb-2.5 block"
            >
              ۱. تعداد سؤالات تصادفی
            </label>
            <div className="flex items-center flex-wrap gap-2">
              {presets.map((n) => {
                const disabled = n > totalBank;
                const isActive = !disabled && clampedCount === n;
                return (
                  <button
                    key={n}
                    type="button"
                    disabled={disabled}
                    onClick={() => setSelectedCount(n)}
                    className={`px-3.5 py-2 rounded-[10px] border text-[13px] font-bold cursor-pointer transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                      isActive
                        ? "bg-[#f0fafa] border-[#008080] text-[#006666]"
                        : "bg-white border-[#E2E7EA] text-[#3d4f55] hover:border-[#008080] hover:text-[#006666]"
                    }`}
                  >
                    {toPersianDigits(n)} سؤال
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setSelectedCount(totalBank)}
                className={`px-3.5 py-2 rounded-[10px] border text-[13px] font-bold cursor-pointer transition-all ${
                  clampedCount === totalBank
                    ? "bg-[#f0fafa] border-[#008080] text-[#006666]"
                    : "bg-white border-[#E2E7EA] text-[#3d4f55] hover:border-[#008080] hover:text-[#006666]"
                }`}
              >
                همه ({toPersianDigits(totalBank)})
              </button>
              <input
                id="packQuizCountInput"
                type="number"
                min={1}
                max={totalBank}
                value={clampedCount}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (!Number.isNaN(val)) {
                    setSelectedCount(Math.max(1, Math.min(totalBank, val)));
                  }
                }}
                aria-label="تعداد سؤالات دلخواه"
                className="w-[92px] px-2.5 py-2 rounded-[10px] border border-[#E2E7EA] text-base md:text-[13px] font-bold text-center text-[#1a2226] bg-[#F7F9FA] focus:outline-none focus:border-[#008080] focus:bg-white"
              />
              <span className="text-xs text-[#5B6268]">
                از {toPersianDigits(totalBank)} سؤال
              </span>
            </div>
          </div>

          <div className="mt-5.5">
            <span className="text-[13.5px] font-extrabold text-[#1a2226] mb-2.5 block">
              ۲. شیوه نمایش پاسخ صحیح
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setFeedbackMode("immediate")}
                className={`text-right p-4 rounded-[14px] border-[1.5px] cursor-pointer transition-all ${
                  feedbackMode === "immediate"
                    ? "border-[#008080] bg-[#f0fafa]"
                    : "border-[#E2E7EA] bg-white hover:border-[#008080]"
                }`}
              >
                <div className="text-[13.5px] font-extrabold text-[#1a2226] mb-1">
                  نمایش پاسخ بلافاصله
                </div>
                <div className="text-xs text-[#5B6268] leading-[1.65]">
                  پس از ثبت پاسخ هر سؤال، درستی یا نادرستی، پاسخ صحیح و توضیحات
                  بلافاصله نمایش داده می‌شود.
                </div>
              </button>
              <button
                type="button"
                onClick={() => setFeedbackMode("end")}
                className={`text-right p-4 rounded-[14px] border-[1.5px] cursor-pointer transition-all ${
                  feedbackMode === "end"
                    ? "border-[#008080] bg-[#f0fafa]"
                    : "border-[#E2E7EA] bg-white hover:border-[#008080]"
                }`}
              >
                <div className="text-[13.5px] font-extrabold text-[#1a2226] mb-1">
                  نمایش پاسخ در پایان آزمون
                </div>
                <div className="text-xs text-[#5B6268] leading-[1.65]">
                  ابتدا به تمام سؤالات پاسخ می‌دهید و پس از اتمام آزمون، کارنامه
                  و پاسخ‌های صحیح نمایش داده می‌شوند.
                </div>
              </button>
            </div>
          </div>

          <div className="mt-6.5 flex justify-end">
            <button
              type="button"
              onClick={startNewQuizSession}
              className="px-6 py-2.5 rounded-[10px] bg-[#008080] hover:bg-[#006666] text-white text-sm font-bold cursor-pointer transition-colors"
            >
              شروع آزمون ({toPersianDigits(clampedCount)} سؤال)
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (phase === "active") {
    const total = activeQuestions.length;
    const safeIdx = Math.min(Math.max(currentIndex, 0), total - 1);
    const q = activeQuestions[safeIdx];
    const qKey = q.id || String(safeIdx);
    const userVal = answers[qKey] || "";
    const hasAnswer = userVal.trim().length > 0;
    const isImmediate = feedbackMode === "immediate";
    const isRevealed = isImmediate && Boolean(revealed[qKey]);
    const answeredCount = activeQuestions.filter(
      (item, idx) => (answers[item.id || String(idx)] || "").trim().length > 0,
    ).length;
    const pct = Math.round(((safeIdx + 1) / total) * 100);
    const isLast = safeIdx === total - 1;
    const isCorrect = isRevealed && isAnswerCorrect(q, userVal);

    return (
      <div className="max-w-[720px] mx-auto">
        <div className="bg-white border border-[#E2E7EA] rounded-[14px] px-4.5 py-3.5 mb-4">
          <div className="flex items-center justify-between gap-2.5 flex-wrap text-[13px] font-bold text-[#1a2226] mb-2.5">
            <span>
              سؤال {toPersianDigits(safeIdx + 1)} از {toPersianDigits(total)}
            </span>
            <span className="text-xs text-[#5B6268] font-semibold">
              پاسخ‌داده‌شده: {toPersianDigits(answeredCount)} از{" "}
              {toPersianDigits(total)} •{" "}
              {isImmediate ? "نمایش پاسخ بلافاصله" : "نمایش پاسخ در پایان"}
            </span>
          </div>

          <div className="bg-[#EEF1F3] rounded-full h-[7px] overflow-hidden">
            <div
              className="h-full rounded-full transition-[width] duration-300 ease-out"
              style={{
                width: `${pct}%`,
                background: "linear-gradient(90deg, #008080, #5ba0c4)",
              }}
            />
          </div>

          <div className="flex flex-wrap gap-2 lg:gap-1.5 mt-3">
            {activeQuestions.map((item, idx) => {
              const key = item.id || String(idx);
              const ans = (answers[key] || "").trim().length > 0;
              const rev = isImmediate && Boolean(revealed[key]);
              let dotCls =
                "min-w-[40px] h-[40px] lg:min-w-[32px] lg:h-[32px] px-1.5 rounded-lg border text-[12px] lg:text-[11.5px] font-bold cursor-pointer transition-all inline-flex items-center justify-center ";
              if (rev) {
                dotCls += isAnswerCorrect(item, answers[key] || "")
                  ? "bg-[#e4f4ec] border-[#9ed4bb] text-[#3d8f6e] "
                  : "bg-[#fde8e8] border-[#e8a0a0] text-[#b84c4c] ";
              } else if (ans) {
                dotCls += "bg-[#e0f2f2] border-[#008080] text-[#006666] ";
              } else {
                dotCls += "bg-white border-[#E2E7EA] text-[#5B6268] ";
              }
              if (idx === safeIdx) {
                dotCls +=
                  "!border-[#008080] shadow-[0_0_0_2px_rgba(0,128,128,0.18)] ";
              }
              return (
                <button
                  key={key}
                  type="button"
                  title={`سؤال ${toPersianDigits(idx + 1)}`}
                  onClick={() => setCurrentIndex(idx)}
                  className={dotCls}
                >
                  {toPersianDigits(idx + 1)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="bg-white border border-[#E2E7EA] rounded-2xl p-4.5 sm:p-5.5 shadow-[0_2px_8px_rgba(26,34,38,0.04)]">
          <div
            dir="rtl"
            className="pack-rich-content font-bold text-[15.5px] mb-4"
            dangerouslySetInnerHTML={{ __html: sanitizePackHtml(q.questionHtml) }}
          />

          {q.questionType === "fill_blank" || q.choicesHtml.length === 0 ? (
            <input
              type="text"
              value={userVal}
              disabled={isRevealed}
              onChange={(e) =>
                setAnswers((prev) => ({ ...prev, [qKey]: e.target.value }))
              }
              placeholder="پاسخ خود را بنویسید..."
              className="w-full px-3.5 py-2.5 rounded-[10px] border border-[#E2E7EA] text-base md:text-sm bg-[#F7F9FA] text-[#1a2226] focus:outline-none focus:border-[#008080] focus:bg-white"
            />
          ) : (
            <div>
              {q.choicesHtml.map((c, cIdx) => {
                const isSelected = userVal === c.text;
                const isCorrectChoice = c.text === q.correctAnswerText;
                let optCls =
                  "w-full text-right px-4 py-3 rounded-xl border text-sm cursor-pointer transition-all mb-2 leading-[1.7] ";
                if (isRevealed) {
                  if (isCorrectChoice) {
                    optCls +=
                      "border-[#3d8f6e] bg-[#e4f4ec] text-[#3d8f6e] font-bold ";
                  } else if (isSelected && !isCorrectChoice) {
                    optCls +=
                      "border-[#b84c4c] bg-[#fde8e8] text-[#b84c4c] font-bold ";
                  } else {
                    optCls += "border-[#E2E7EA] bg-white text-[#1a2226] ";
                  }
                } else if (isSelected) {
                  optCls +=
                    "border-[#008080] bg-[#e0f2f2] font-bold text-[#1a2226] ";
                } else {
                  optCls +=
                    "border-[#E2E7EA] bg-white text-[#1a2226] hover:border-[#008080] hover:bg-[#f0fafa] ";
                }
                return (
                  <button
                    key={`${qKey}-choice-${cIdx}`}
                    type="button"
                    disabled={isRevealed}
                    onClick={() => {
                      if (!isRevealed) {
                        setAnswers((prev) => ({ ...prev, [qKey]: c.text }));
                      }
                    }}
                    className={optCls}
                  >
                    <span
                      dir="rtl"
                      className="pack-rich-content"
                      dangerouslySetInnerHTML={{
                        __html: sanitizePackHtml(c.html),
                      }}
                    />
                  </button>
                );
              })}
            </div>
          )}

          {isRevealed && (
            <div
              className={`mt-3.5 px-4 py-3.5 rounded-xl border text-[13.5px] leading-[1.8] ${
                isCorrect
                  ? "bg-[#e4f4ec] border-[#9ed4bb]"
                  : "bg-[#fde8e8] border-[#e8a0a0]"
              }`}
            >
              <div
                className={`font-extrabold mb-1 ${
                  isCorrect ? "text-[#3d8f6e]" : "text-[#b84c4c]"
                }`}
              >
                {isCorrect ? "✓ پاسخ شما صحیح است" : "✕ پاسخ شما نادرست است"}
              </div>
              <div>
                <strong>پاسخ صحیح:</strong>{" "}
                {renderMatchedQuizAnswer(q, q.correctAnswerText)}
              </div>
              {q.explanationHtml && (
                <div
                  dir="rtl"
                  className="pack-rich-content mt-2 text-[#3d4f55]"
                  dangerouslySetInnerHTML={{
                    __html: sanitizePackHtml(q.explanationHtml),
                  }}
                />
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2.5 mt-4.5 pt-4 border-t border-[#EEF1F3] flex-wrap">
            <div className="flex gap-2 flex-wrap">
              <button
                type="button"
                disabled={safeIdx === 0}
                onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                className="px-4 py-2 rounded-[10px] border border-[#E2E7EA] bg-white text-[#1a2226] text-[13px] font-bold cursor-pointer transition-all hover:border-[#008080] hover:text-[#006666] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                سؤال قبلی
              </button>
              <button
                type="button"
                onClick={() => setPhase("setup")}
                className="px-4 py-2 rounded-[10px] border border-transparent bg-transparent text-[#3d4f55] text-[13px] font-bold cursor-pointer transition-all hover:bg-[#F7F9FA] hover:text-[#1a2226]"
              >
                تنظیمات آزمون
              </button>
            </div>

            <div className="flex gap-2 flex-wrap">
              {isImmediate ? (
                !isRevealed ? (
                  <button
                    type="button"
                    disabled={!hasAnswer}
                    onClick={() =>
                      setRevealed((prev) => ({ ...prev, [qKey]: true }))
                    }
                    className="px-4 py-2 rounded-[10px] bg-[#008080] hover:bg-[#006666] text-white text-[13px] font-bold cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    ثبت پاسخ
                  </button>
                ) : !isLast ? (
                  <button
                    type="button"
                    onClick={() =>
                      setCurrentIndex((i) => Math.min(total - 1, i + 1))
                    }
                    className="px-4 py-2 rounded-[10px] bg-[#008080] hover:bg-[#006666] text-white text-[13px] font-bold cursor-pointer transition-colors"
                  >
                    سؤال بعدی
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={finalizeQuizResults}
                    className="px-4 py-2 rounded-[10px] bg-[#008080] hover:bg-[#006666] text-white text-[13px] font-bold cursor-pointer transition-colors"
                  >
                    مشاهده نتیجه نهایی
                  </button>
                )
              ) : (
                <>
                  {!isLast && (
                    <button
                      type="button"
                      onClick={() =>
                        setCurrentIndex((i) => Math.min(total - 1, i + 1))
                      }
                      className="px-4 py-2 rounded-[10px] border border-[#E2E7EA] bg-white text-[#1a2226] text-[13px] font-bold cursor-pointer transition-all hover:border-[#008080] hover:text-[#006666]"
                    >
                      سؤال بعدی
                    </button>
                  )}
                  <button
                    ref={finishBtnRef}
                    type="button"
                    aria-haspopup="dialog"
                    aria-expanded={confirmFinish}
                    onClick={() => {
                      const unanswered = total - answeredCount;
                      if (!isImmediate && unanswered > 0) {
                        setConfirmFinish(true);
                        return;
                      }
                      finalizeQuizResults();
                    }}
                    className="px-4 py-2 min-h-[40px] lg:min-h-0 rounded-[10px] bg-[#008080] hover:bg-[#006666] text-white text-[13px] font-bold cursor-pointer transition-colors"
                  >
                    پایان و ثبت آزمون
                  </button>
                </>
              )}
            </div>
          </div>

          {confirmFinish && !isImmediate && total - answeredCount > 0 && (
            <div
              role="alertdialog"
              aria-modal="false"
              aria-label="تأیید پایان آزمون"
              className="mt-4 rounded-xl border border-[#e8c18a] bg-[#fdf2e4] p-4 text-[13px] leading-[1.8] text-[#1a2226]"
            >
              <div className="font-extrabold text-[#c2853f] mb-1">
                توجه: سؤال‌های بی‌پاسخ باقی مانده‌اند
              </div>
              <p className="m-0 mb-3">
                شما هنوز{" "}
                <strong>{toPersianDigits(total - answeredCount)}</strong> سؤال
                را بی‌پاسخ گذاشته‌اید. آیا از پایان و ثبت آزمون مطمئن هستید؟
              </p>
              <div className="flex flex-wrap gap-2 justify-end">
                <button
                  ref={cancelFinishBtnRef}
                  type="button"
                  onClick={() => setConfirmFinish(false)}
                  className="px-4 py-2 min-h-[40px] lg:min-h-0 rounded-[10px] border border-[#E2E7EA] bg-white text-[#1a2226] text-[13px] font-bold cursor-pointer hover:border-[#008080] hover:text-[#006666]"
                >
                  بازگشت به آزمون
                </button>
                <button
                  type="button"
                  onClick={finalizeQuizResults}
                  className="px-4 py-2 min-h-[40px] sm:min-h-0 rounded-[10px] bg-[#008080] hover:bg-[#006666] text-white text-[13px] font-bold cursor-pointer"
                >
                  تأیید و ثبت آزمون
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Results Phase
  let correctCount = 0;
  let unansweredCount = 0;
  activeQuestions.forEach((q, idx) => {
    const val = (answers[q.id || String(idx)] || "").trim();
    if (!val) unansweredCount += 1;
    else if (isAnswerCorrect(q, val)) correctCount += 1;
  });
  const wrongCount = activeQuestions.length - correctCount - unansweredCount;
  const percent =
    activeQuestions.length > 0
      ? Math.round((correctCount / activeQuestions.length) * 100)
      : 0;

  const filteredQuestions = activeQuestions
    .map((q, idx) => ({ q, idx }))
    .filter(({ q, idx }) => {
      const val = (answers[q.id || String(idx)] || "").trim();
      if (filter === "wrong") return val.length > 0 && !isAnswerCorrect(q, val);
      if (filter === "unanswered") return val.length === 0;
      return true;
    });

  return (
    <div className="max-w-[720px] mx-auto">
      <div className="rounded-2xl border border-[#008080] bg-[#f0fafa] p-4.5 sm:p-5.5 mb-4.5 shadow-[0_2px_8px_rgba(26,34,38,0.04)]">
        <div className="flex justify-between items-center flex-wrap gap-3">
          <div>
            <div className="text-[18px] font-extrabold text-[#006666]">
              نتیجه آزمون: {toPersianDigits(correctCount)} از{" "}
              {toPersianDigits(activeQuestions.length)} (
              {toPersianDigits(percent)}٪)
            </div>
            <div className="text-[12.5px] text-[#3d4f55] mt-1.5">
              صحیح: {toPersianDigits(correctCount)} • اشتباه:{" "}
              {toPersianDigits(wrongCount)} • بدون پاسخ:{" "}
              {toPersianDigits(unansweredCount)}
            </div>
          </div>

          <div className="flex gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setPhase("setup")}
              className="px-4 py-2 rounded-[10px] border border-[#E2E7EA] bg-white text-[#1a2226] text-[13px] font-bold cursor-pointer hover:border-[#008080] hover:text-[#006666]"
            >
              تغییر تنظیمات
            </button>
            <button
              type="button"
              onClick={startNewQuizSession}
              className="px-4 py-2 rounded-[10px] bg-[#008080] hover:bg-[#006666] text-white text-[13px] font-bold cursor-pointer"
            >
              شروع مجدد (تصادفی)
            </button>
          </div>
        </div>

        <div className="flex gap-2 flex-wrap mt-4 pt-3.5 border-t border-[#008080]/20">
          <button
            type="button"
            onClick={() => setFilter("all")}
            className={`px-3.5 py-2 rounded-[10px] border text-[13px] font-bold cursor-pointer ${
              filter === "all"
                ? "bg-[#f0fafa] border-[#008080] text-[#006666]"
                : "bg-white border-[#E2E7EA] text-[#3d4f55]"
            }`}
          >
            همه ({toPersianDigits(activeQuestions.length)})
          </button>
          <button
            type="button"
            onClick={() => setFilter("wrong")}
            className={`px-3.5 py-2 rounded-[10px] border text-[13px] font-bold cursor-pointer ${
              filter === "wrong"
                ? "bg-[#f0fafa] border-[#008080] text-[#006666]"
                : "bg-white border-[#E2E7EA] text-[#3d4f55]"
            }`}
          >
            اشتباه ({toPersianDigits(wrongCount)})
          </button>
          <button
            type="button"
            onClick={() => setFilter("unanswered")}
            className={`px-3.5 py-2 rounded-[10px] border text-[13px] font-bold cursor-pointer ${
              filter === "unanswered"
                ? "bg-[#f0fafa] border-[#008080] text-[#006666]"
                : "bg-white border-[#E2E7EA] text-[#3d4f55]"
            }`}
          >
            بدون پاسخ ({toPersianDigits(unansweredCount)})
          </button>
        </div>
      </div>

      {filteredQuestions.length === 0 ? (
        <div className="bg-white border border-[#E2E7EA] rounded-2xl p-6 text-center text-sm text-[#5B6268]">
          موردی در این فیلتر وجود ندارد.
        </div>
      ) : (
        filteredQuestions.map(({ q, idx }) => {
          const qKey = q.id || String(idx);
          const userVal = (answers[qKey] || "").trim();
          const isUnanswered = userVal.length === 0;
          const isCorrect = !isUnanswered && isAnswerCorrect(q, userVal);

          return (
            <div
              key={qKey}
              className="bg-white border border-[#E2E7EA] rounded-2xl p-4.5 sm:p-5.5 mb-3.5 shadow-[0_2px_8px_rgba(26,34,38,0.04)]"
            >
              <div className="flex justify-between items-center text-xs text-[#5B6268] mb-2">
                <span>سؤال {toPersianDigits(idx + 1)}</span>
                {isCorrect ? (
                  <span className="text-[#3d8f6e] font-extrabold">✓ صحیح</span>
                ) : isUnanswered ? (
                  <span className="text-[#c2853f] font-extrabold">
                    — بدون پاسخ
                  </span>
                ) : (
                  <span className="text-[#b84c4c] font-extrabold">
                    ✕ اشتباه
                  </span>
                )}
              </div>

              <div
                dir="rtl"
                className="pack-rich-content font-bold mb-3"
                dangerouslySetInnerHTML={{
                  __html: sanitizePackHtml(q.questionHtml),
                }}
              />

              {q.questionType === "fill_blank" || q.choicesHtml.length === 0 ? (
                <div className="text-[13.5px] mb-2">
                  <strong>پاسخ شما:</strong>{" "}
                  {isUnanswered ? (
                    <span className="text-[#5B6268]">بدون پاسخ</span>
                  ) : (
                    renderMatchedQuizAnswer(q, userVal)
                  )}
                </div>
              ) : (
                <div>
                  {q.choicesHtml.map((c, cIdx) => {
                    const isSelected = userVal === c.text;
                    const isRight = c.text === q.correctAnswerText;
                    let cls =
                      "w-full text-right px-4 py-3 rounded-xl border text-sm mb-2 leading-[1.7] cursor-default ";
                    if (isRight) {
                      cls +=
                        "border-[#3d8f6e] bg-[#e4f4ec] text-[#3d8f6e] font-bold ";
                    } else if (isSelected && !isRight) {
                      cls +=
                        "border-[#b84c4c] bg-[#fde8e8] text-[#b84c4c] font-bold ";
                    } else {
                      cls += "border-[#E2E7EA] bg-white text-[#1a2226] ";
                    }
                    return (
                      <div key={`${qKey}-rev-${cIdx}`} className={cls}>
                        <span
                          dir="rtl"
                          className="pack-rich-content"
                          dangerouslySetInnerHTML={{
                            __html: sanitizePackHtml(c.html),
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="mt-3.5 px-4 py-3.5 rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] text-[13.5px] leading-[1.8]">
                <div>
                  <strong>پاسخ شما:</strong>{" "}
                  {isUnanswered ? (
                    <span className="text-[#5B6268]">پاسخ داده نشده</span>
                  ) : (
                    renderMatchedQuizAnswer(q, userVal)
                  )}
                </div>
                <div className="mt-1">
                  <strong>پاسخ صحیح:</strong>{" "}
                  {renderMatchedQuizAnswer(q, q.correctAnswerText)}
                </div>
                {q.explanationHtml && (
                  <div
                    dir="rtl"
                    className="pack-rich-content mt-2 text-[#3d4f55]"
                    dangerouslySetInnerHTML={{
                      __html: sanitizePackHtml(q.explanationHtml),
                    }}
                  />
                )}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
