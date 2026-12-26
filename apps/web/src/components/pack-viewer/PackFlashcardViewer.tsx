import { useEffect, useState } from "react";
import { toPersianDigits } from "@avana/domain";
import {
  type PackFlashcard,
  sanitizePackHtml,
} from "../../lib/protected-pack/packViewerController.js";
import type { PackMasteryLevel } from "../../lib/protected-pack/packProgressStorage.js";

interface PackFlashcardViewerProps {
  cards: PackFlashcard[];
  cardMastery?: Record<string, PackMasteryLevel>;
  onMarkReviewed?: (cardId: string) => void;
  onSetMastery?: (cardId: string, level: PackMasteryLevel) => void;
}

function getDifficultyLabel(diff: string): string {
  if (diff === "easy") return "آسان";
  if (diff === "hard") return "دشوار";
  return "متوسط";
}

function getStatusMeta(mastery: PackMasteryLevel | null) {
  if (mastery === "not_mastered") {
    return {
      label: "عدم تسلط",
      cls: "bg-[#fde8e8] border-[#e8a0a0] text-[#b84c4c]",
    };
  }
  if (mastery === "partial") {
    return {
      label: "تسلط نسبی",
      cls: "bg-[#fdf2e4] border-[#ebd0a7] text-[#c2853f]",
    };
  }
  if (mastery === "mastered") {
    return {
      label: "تسلط کامل",
      cls: "bg-[#e4f4ec] border-[#9ed4bb] text-[#3d8f6e]",
    };
  }
  return {
    label: "بدون وضعیت",
    cls: "bg-white border-[#E2E7EA] text-[#3d4f55]",
  };
}

export function PackFlashcardViewer({
  cards,
  cardMastery,
  onMarkReviewed,
  onSetMastery,
}: PackFlashcardViewerProps) {
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [localMastery, setLocalMastery] = useState<
    Record<string, PackMasteryLevel>
  >({});

  const effectiveMastery = cardMastery ?? localMastery;
  const safeIdx =
    cards && cards.length > 0
      ? ((index % cards.length) + cards.length) % cards.length
      : 0;
  const currentCard = cards?.[safeIdx];

  useEffect(() => {
    if (currentCard?.id && onMarkReviewed) {
      onMarkReviewed(currentCard.id);
    }
  }, [currentCard?.id, onMarkReviewed]);

  if (!cards || cards.length === 0 || !currentCard) {
    return (
      <div className="rounded-2xl border border-[#E2E7EA] bg-white p-6 text-center text-sm text-[#5B6268] shadow-[0_2px_8px_rgba(26,34,38,0.04)]">
        فلش‌کارتی در این بسته موجود نیست.
      </div>
    );
  }

  let notMasteredCount = 0;
  let partialCount = 0;
  let masteredCount = 0;
  let unratedCount = 0;
  cards.forEach((c) => {
    const st = effectiveMastery[c.id];
    if (st === "not_mastered") notMasteredCount += 1;
    else if (st === "partial") partialCount += 1;
    else if (st === "mastered") masteredCount += 1;
    else unratedCount += 1;
  });

  const currentStatus = effectiveMastery[currentCard.id] ?? null;
  const statusMeta = getStatusMeta(currentStatus);

  const handleSelectMastery = (level: PackMasteryLevel) => {
    if (onSetMastery) {
      onSetMastery(currentCard.id, level);
    } else {
      setLocalMastery((prev) => ({ ...prev, [currentCard.id]: level }));
    }
    setFlipped(false);
    setIndex((prev) => (prev + 1) % cards.length);
  };

  return (
    <div className="max-w-[720px] mx-auto">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full bg-white border border-[#E2E7EA] text-[#3d4f55]">
          کارت {toPersianDigits(safeIdx + 1)} از {toPersianDigits(cards.length)}{" "}
          • سختی: {getDifficultyLabel(currentCard.difficulty)}
        </span>

        <div className="flex items-center flex-wrap gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11.5px] font-bold px-2.5 py-1 rounded-full border bg-[#e4f4ec] border-[#9ed4bb] text-[#3d8f6e]">
            تسلط کامل: {toPersianDigits(masteredCount)}
          </span>
          <span className="inline-flex items-center gap-1 text-[11.5px] font-bold px-2.5 py-1 rounded-full border bg-[#fdf2e4] border-[#ebd0a7] text-[#c2853f]">
            تسلط نسبی: {toPersianDigits(partialCount)}
          </span>
          <span className="inline-flex items-center gap-1 text-[11.5px] font-bold px-2.5 py-1 rounded-full border bg-[#fde8e8] border-[#e8a0a0] text-[#b84c4c]">
            عدم تسلط: {toPersianDigits(notMasteredCount)}
          </span>
          <span className="inline-flex items-center gap-1 text-[11.5px] font-bold px-2.5 py-1 rounded-full border bg-white border-[#E2E7EA] text-[#3d4f55]">
            بدون وضعیت: {toPersianDigits(unratedCount)}
          </span>
        </div>
      </div>

      <div
        role="button"
        tabIndex={0}
        aria-label={flipped ? "نمایش پرسش کارت" : "برگرداندن کارت"}
        onClick={() => setFlipped((f) => !f)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setFlipped((f) => !f);
          }
        }}
        className="pack-fc-perspective"
      >
        <div className={`pack-fc-inner ${flipped ? "flipped" : ""}`}>
          <div className="pack-fc-face front">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-[#5B6268]">
                پرسش — برای مشاهده پاسخ کلیک کنید
              </span>
              <span
                className={`inline-flex items-center text-[11.5px] font-bold px-2.5 py-1 rounded-full border ${statusMeta.cls}`}
              >
                {statusMeta.label}
              </span>
            </div>

            <div
              dir="rtl"
              className="pack-rich-content my-auto text-[17px] font-bold"
              dangerouslySetInnerHTML={{
                __html: sanitizePackHtml(currentCard.questionHtml),
              }}
            />

            <div className="text-[11px] text-[#008080]">ورق زدن کارت</div>
          </div>

          <div className="pack-fc-face back">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-[#006666] font-bold">پاسخ</span>
              <span
                className={`inline-flex items-center text-[11.5px] font-bold px-2.5 py-1 rounded-full border ${statusMeta.cls}`}
              >
                {statusMeta.label}
              </span>
            </div>

            <div
              dir="rtl"
              className="pack-rich-content my-auto text-[16px] font-bold"
              dangerouslySetInnerHTML={{
                __html: sanitizePackHtml(currentCard.answerHtml),
              }}
            />

            {currentCard.explanationHtml ? (
              <div
                dir="rtl"
                className="pack-rich-content mt-3 p-2.5 rounded-[10px] bg-white/85 text-[13px] text-right"
                dangerouslySetInnerHTML={{
                  __html: sanitizePackHtml(currentCard.explanationHtml),
                }}
              />
            ) : (
              <div />
            )}
          </div>
        </div>
      </div>

      <div
        role="group"
        aria-label="ثبت میزان تسلط روی فلش‌کارت"
        className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-2.5 mt-4"
      >
        <button
          type="button"
          onClick={() => handleSelectMastery("not_mastered")}
          className={`px-3 py-2.5 rounded-xl border-[1.5px] text-[13px] font-bold cursor-pointer transition-all text-center ${
            currentStatus === "not_mastered"
              ? "bg-[#fde8e8] border-[#b84c4c] text-[#b84c4c]"
              : "bg-white border-[#E2E7EA] text-[#3d4f55] hover:bg-[#fde8e8] hover:border-[#b84c4c] hover:text-[#b84c4c]"
          }`}
        >
          عدم تسلط
        </button>
        <button
          type="button"
          onClick={() => handleSelectMastery("partial")}
          className={`px-3 py-2.5 rounded-xl border-[1.5px] text-[13px] font-bold cursor-pointer transition-all text-center ${
            currentStatus === "partial"
              ? "bg-[#fdf2e4] border-[#c2853f] text-[#a16522]"
              : "bg-white border-[#E2E7EA] text-[#3d4f55] hover:bg-[#fdf2e4] hover:border-[#c2853f] hover:text-[#a16522]"
          }`}
        >
          تسلط نسبی
        </button>
        <button
          type="button"
          onClick={() => handleSelectMastery("mastered")}
          className={`px-3 py-2.5 rounded-xl border-[1.5px] text-[13px] font-bold cursor-pointer transition-all text-center ${
            currentStatus === "mastered"
              ? "bg-[#e4f4ec] border-[#3d8f6e] text-[#3d8f6e]"
              : "bg-white border-[#E2E7EA] text-[#3d4f55] hover:bg-[#e4f4ec] hover:border-[#3d8f6e] hover:text-[#3d8f6e]"
          }`}
        >
          تسلط کامل
        </button>
      </div>

      <div className="flex items-center justify-between gap-2.5 mt-4 flex-wrap">
        <button
          type="button"
          onClick={() => {
            setFlipped(false);
            setIndex((prev) => (prev - 1 + cards.length) % cards.length);
          }}
          className="px-4 py-2 rounded-[10px] border border-[#E2E7EA] bg-white text-[#1a2226] text-[13px] font-bold cursor-pointer transition-all hover:border-[#008080] hover:text-[#006666]"
        >
          کارت قبلی
        </button>
        <span className="text-xs text-[#5B6268]">
          با انتخاب وضعیت، کارت بعدی نمایش داده می‌شود
        </span>
        <button
          type="button"
          onClick={() => {
            setFlipped(false);
            setIndex((prev) => (prev + 1) % cards.length);
          }}
          className="px-4 py-2 rounded-[10px] border border-[#E2E7EA] bg-white text-[#1a2226] text-[13px] font-bold cursor-pointer transition-all hover:border-[#008080] hover:text-[#006666]"
        >
          کارت بعدی
        </button>
      </div>
    </div>
  );
}
