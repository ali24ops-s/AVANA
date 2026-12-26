import { toPersianDigits } from "@avana/domain";
import {
  type PackReviewSummary,
  sanitizePackHtml,
} from "../../lib/protected-pack/packViewerController.js";

interface PackReviewSummaryViewerProps {
  reviewSummary: PackReviewSummary;
}

function SummaryListBlock({
  title,
  items,
  variant = "default",
}: {
  title: string;
  items: string[];
  variant?: "default" | "memory" | "exam";
}) {
  if (!items || items.length === 0) return null;

  const containerClass =
    variant === "exam"
      ? "mb-5 last:mb-0 bg-[#fffbeb] border border-[#fde68a] border-r-[3px] border-r-[#d97706] rounded-xl px-3.5 py-3.5 sm:px-5 sm:py-4"
      : variant === "memory"
        ? "mb-5 last:mb-0 bg-[#f5f3ff] border border-[#ddd6fe] border-r-[3px] border-r-[#7c3aed] rounded-xl px-3.5 py-3.5 sm:px-5 sm:py-4"
        : "mb-5 last:mb-0";

  const titleClass =
    variant === "exam"
      ? "text-[13.5px] font-extrabold text-[#b45309] mb-2.5 flex items-center gap-1.5"
      : variant === "memory"
        ? "text-[13.5px] font-extrabold text-[#6d28d9] mb-2.5 flex items-center gap-1.5"
        : "text-[13.5px] font-extrabold text-[#006666] mb-2.5 flex items-center gap-1.5";

  return (
    <div className={containerClass}>
      <h4 className={titleClass}>{title}</h4>
      <ul className="pack-rich-content list-disc pr-5 m-0 space-y-2.5">
        {items.map((html, idx) => (
          <li
            key={idx}
            dir="rtl"
            className="text-[14.5px] leading-[1.95] text-[#1a2226] last:mb-0"
            dangerouslySetInnerHTML={{ __html: sanitizePackHtml(html) }}
          />
        ))}
      </ul>
    </div>
  );
}

export function PackReviewSummaryViewer({
  reviewSummary,
}: PackReviewSummaryViewerProps) {
  return (
    <div className="max-w-[1120px] mx-auto">
      <div
        className="border border-[#008080] rounded-[14px] sm:rounded-[18px] p-5 sm:px-9 sm:py-7 mb-5.5"
        style={{
          background: "linear-gradient(135deg, #f0fafa 0%, #FFFFFF 85%)",
        }}
      >
        <h1 className="text-[20px] font-extrabold text-[#006666] leading-[1.45]">
          {reviewSummary.title}
        </h1>
        <div className="text-[12.5px] text-[#5B6268] mt-1.5 mb-3.5">
          زمان مطالعه تخمینی:{" "}
          {toPersianDigits(reviewSummary.estimatedReadingMinutes)} دقیقه
        </div>
        {reviewSummary.overviewHtml && (
          <div
            dir="rtl"
            className="pack-rich-content"
            dangerouslySetInnerHTML={{
              __html: sanitizePackHtml(reviewSummary.overviewHtml),
            }}
          />
        )}
      </div>

      {reviewSummary.sections.map((sec, idx) => (
        <section
          key={`${sec.title}-${idx}`}
          className="bg-white border border-[#E2E7EA] rounded-[14px] sm:rounded-[18px] p-5 sm:px-9 sm:py-7 mb-5.5 shadow-[0_2px_8px_rgba(26,34,38,0.03)]"
        >
          <h2 className="text-[18px] font-extrabold text-[#006666] pb-3 mb-4.5 border-b border-[#EEF1F3] leading-normal">
            {toPersianDigits(idx + 1)}. {sec.title}
          </h2>

          <SummaryListBlock title="نکات کلیدی" items={sec.keyPointsHtml} />
          <SummaryListBlock title="مکانیزم‌ها" items={sec.mechanismsHtml} />
          <SummaryListBlock
            title="دسته‌بندی‌ها"
            items={sec.classificationsHtml}
          />

          {sec.comparisons && sec.comparisons.length > 0 && (
            <div className="mb-5 last:mb-0">
              <h4 className="text-[13.5px] font-extrabold text-[#006666] mb-2.5">
                مقایسه‌های کلیدی
              </h4>
              {sec.comparisons.map((c, cIdx) =>
                c.kind === "text" ? (
                  <div
                    key={cIdx}
                    dir="rtl"
                    className="pack-rich-content bg-[#F7F9FA] border border-[#E2E7EA] rounded-xl p-3.5 sm:px-5 sm:py-4 mb-3 last:mb-0 text-sm leading-[1.9]"
                    dangerouslySetInnerHTML={{ __html: sanitizePackHtml(c.html) }}
                  />
                ) : (
                  <div
                    key={cIdx}
                    className="bg-[#F7F9FA] border border-[#E2E7EA] rounded-xl p-3.5 sm:px-5 sm:py-4 mb-3 last:mb-0 text-sm leading-[1.9]"
                  >
                    <strong className="text-[#006666]">
                      {c.conceptA} در برابر {c.conceptB}
                    </strong>
                    {c.keyDifferences && (
                      <div className="mt-1.5 text-[#1a2226]">
                        {c.keyDifferences}
                      </div>
                    )}
                    {c.axes && c.axes.length > 0 && (
                      <ul className="list-disc pr-5 mt-2 space-y-2 text-[14.5px] leading-[1.95]">
                        {c.axes.map((ax, aIdx) => (
                          <li key={aIdx}>
                            <strong>{ax.criterion}:</strong> {ax.valueA} در برابر{" "}
                            {ax.valueB}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ),
              )}
            </div>
          )}

          <SummaryListBlock
            title="نکات حفظی"
            items={sec.memorizationPointsHtml}
            variant="memory"
          />
          <SummaryListBlock
            title="نکات امتحانی"
            items={sec.examPointsHtml}
            variant="exam"
          />
        </section>
      ))}

      {reviewSummary.finalTakeawaysHtml &&
        reviewSummary.finalTakeawaysHtml.length > 0 && (
          <section className="bg-white border border-[#E2E7EA] rounded-[14px] sm:rounded-[18px] p-5 sm:px-9 sm:py-7 mb-5.5 shadow-[0_2px_8px_rgba(26,34,38,0.03)]">
            <SummaryListBlock
              title="جمع‌بندی نهایی"
              items={reviewSummary.finalTakeawaysHtml}
            />
          </section>
        )}
    </div>
  );
}
