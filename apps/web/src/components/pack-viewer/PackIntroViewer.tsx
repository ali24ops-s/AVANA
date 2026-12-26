import { toPersianDigits } from "@avana/domain";
import type {
  DecryptedAvanaPackPayload,
  PackSectionKey,
} from "../../lib/protected-pack/packViewerController.js";
import type { PackStudyProgress } from "../../lib/protected-pack/packProgressStorage.js";

interface PackIntroViewerProps {
  pack: DecryptedAvanaPackPayload;
  availableSections: PackSectionKey[];
  progress: PackStudyProgress;
  onNavigate: (section: PackSectionKey) => void;
}

const INTRO_SECTION_META: Record<
  PackSectionKey,
  { label: string; desc: string }
> = {
  lesson: { label: "درسنامه", desc: "متن آموزشی کامل و فرمول‌ها" },
  flashcards: { label: "فلش‌کارت‌ها", desc: "مرور و تثبیت مفاهیم" },
  quiz: { label: "آزمون تعاملی", desc: "ارزیابی و تصحیح خودکار" },
  review_summary: { label: "خلاصه مروری", desc: "مرور سریع نکات کلیدی و امتحانی" },
  mind_map: { label: "نقشه ذهنی", desc: "درخت مفهومی تعاملی" },
};

function computeProgressPercent(
  pack: DecryptedAvanaPackPayload,
  progress: PackStudyProgress,
): number {
  let total = 0;
  let done = 0;
  if (pack.lesson) {
    total += pack.lesson.sessions.length;
    done += progress.completedSessions.length;
  }
  if (pack.flashcards) {
    total += pack.flashcards.length;
    done += progress.masteredCards.length;
  }
  if (pack.quiz) {
    total += 1;
    if (progress.quizResults) done += 1;
  }
  if (total === 0) return 0;
  return Math.min(100, Math.round((done / total) * 100));
}

export function PackIntroViewer({
  pack,
  availableSections,
  progress,
  onNavigate,
}: PackIntroViewerProps) {
  const pct = computeProgressPercent(pack, progress);

  return (
    <div>
      <section
        className="rounded-[20px] border border-[#E2E7EA] p-5 sm:p-7 mb-6"
        style={{
          background:
            "linear-gradient(135deg, #f0fafa 0%, #FFFFFF 65%, #F0E6D2 130%)",
        }}
      >
        <h1 className="text-[22px] font-extrabold text-[#006666] leading-snug">
          {pack.title}
        </h1>
        <p className="text-[#3d4f55] mt-1.5 text-sm leading-relaxed">
          بسته آموزشی یکپارچه و آفلاین آوانا — تمام بخش‌های زیر بدون نیاز به
          اینترنت در دسترس هستند.
        </p>

        <div className="flex flex-wrap gap-2.5 mt-3.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-white border border-[#E2E7EA] text-[#3d4f55]">
            تعداد بخش‌ها: {toPersianDigits(availableSections.length)}
          </span>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-white border border-[#E2E7EA] text-[#3d4f55]">
            پیشرفت مطالعه: {toPersianDigits(pct)}٪
          </span>
          {progress.quizResults && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-white border border-[#E2E7EA] text-[#3d4f55]">
              بهترین نمره آزمون: {toPersianDigits(progress.quizResults.percent)}٪
            </span>
          )}
        </div>

        <div className="mt-4.5 bg-[#EEF1F3] rounded-full h-2.5 overflow-hidden">
          <div
            className="h-full rounded-full transition-[width] duration-300 ease-out"
            style={{
              width: `${pct}%`,
              background: "linear-gradient(90deg, #008080, #5ba0c4)",
            }}
          />
        </div>
      </section>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 mt-5">
        {availableSections.map((key) => {
          const meta = INTRO_SECTION_META[key];
          let countText = "";
          if (key === "lesson" && pack.lesson) {
            countText = `${toPersianDigits(pack.lesson.sessions.length)} جلسه درسنامه`;
          } else if (key === "flashcards" && pack.flashcards) {
            countText = `${toPersianDigits(pack.flashcards.length)} فلش‌کارت`;
          } else if (key === "quiz" && pack.quiz) {
            countText = `${toPersianDigits(pack.quiz.questions.length)} سوال آزمون`;
          } else if (key === "review_summary" && pack.reviewSummary) {
            countText = `${toPersianDigits(pack.reviewSummary.sections.length)} بخش خلاصه`;
          } else if (key === "mind_map") {
            countText = "نمای درختی تعاملی";
          }

          return (
            <button
              key={key}
              type="button"
              onClick={() => onNavigate(key)}
              className="bg-white border border-[#E2E7EA] rounded-2xl p-4.5 cursor-pointer text-right flex flex-col gap-2 transition-all duration-150 hover:border-[#008080] hover:-translate-y-0.5 hover:shadow-[0_8px_20px_rgba(0,128,128,0.08)]"
            >
              <div className="text-[15px] font-extrabold text-[#1a2226]">
                {meta.label}
              </div>
              <div className="text-xs text-[#5B6268]">{meta.desc}</div>
              {countText && (
                <div className="mt-auto w-fit inline-flex items-center text-xs font-semibold px-3 py-1 rounded-full bg-white border border-[#E2E7EA] text-[#3d4f55]">
                  {countText}
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
