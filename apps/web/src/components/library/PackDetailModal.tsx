/**
 * PackDetailModal Component.
 *
 * Safe student-friendly preview modal for a published Content Pack.
 * Displays lesson outline, sample flashcards, quiz topics, and review summary
 * without leaking raw payloads, source document IDs, or storage keys.
 */

import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  X,
  BookOpen,
  Layers,
  HelpCircle,
  FileText,
  Clock,
  Users,
  PlusCircle,
  Loader2,
  AlertCircle,
  Sparkles,
  ShoppingBag,
} from "lucide-react";
import { useLibraryPack } from "../../hooks/useLibrary.js";
import { toPersianDigits } from "@avana/domain";
import {
  useCommerceProducts,
  useMyEntitlements,
  useMySubscription,
} from "../../hooks/useCommerce.js";
import { formatToman } from "../commerce/userCommerceUtils.js";
import type { PublicContentPackDetailResource } from "@avana/domain";

export interface PackDetailModalProps {
  packId: string | null;
  open: boolean;
  onClose: () => void;
  onAddToCourse: (pack: PublicContentPackDetailResource) => void;
}

type TabType = "lesson" | "flashcard" | "quiz" | "summary";

export function PackDetailModal({
  packId,
  open,
  onClose,
  onAddToCourse,
}: PackDetailModalProps) {
  const [activeTab, setActiveTab] = useState<TabType>("lesson");
  const { data, isLoading, isError, error, refetch } = useLibraryPack(
    open ? packId : null,
  );

  const { data: productsData } = useCommerceProducts();
  const { data: entitlementsData } = useMyEntitlements();
  const { data: subData } = useMySubscription();

  // Resolve product for this pack
  const packProduct = (productsData?.items ?? []).find(
    (p) => p.target_type === "content_pack" && p.target_id === packId,
  );

  // Check if user purchased this pack permanently
  const isPurchased = (entitlementsData?.items ?? []).some(
    (e) => e.resource_type === "content_pack" && e.resource_id === packId,
  );

  // Check if active subscription
  const hasSubscription = subData?.subscription?.status === "active";

  const handleBuyPack = () => {
    if (packProduct) {
      window.location.href = `/checkout/card-to-card?productId=${encodeURIComponent(packProduct.id)}`;
    }
  };

  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  useEffect(() => {
    const preview = data?.pack?.preview;
    if (preview) {
      if (preview.lesson) {
        setActiveTab("lesson");
      } else if (preview.flashcard) {
        setActiveTab("flashcard");
      } else if (preview.quiz) {
        setActiveTab("quiz");
      } else if (preview.review_summary) {
        setActiveTab("summary");
      }
    }
  }, [data]);

  // Handle ESC key to close
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open || !packId) return null;

  const pack = data?.pack;
  const preview = pack?.preview;

  const modal = (
    <div
      className="fixed inset-x-0 bottom-0 top-[var(--header-height,5rem)] z-[9999] flex items-center justify-center p-3 sm:p-6 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] bg-black/50 backdrop-blur-xs overflow-y-auto overscroll-contain"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pack-detail-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="relative w-full max-w-3xl bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[calc(100dvh-var(--header-height,5rem)-1.5rem-env(safe-area-inset-bottom,0px))] sm:max-h-[calc(100dvh-var(--header-height,5rem)-3rem-env(safe-area-inset-bottom,0px))] my-auto">
        {/* Modal Header */}
        <div className="p-4 sm:p-6 border-b border-[var(--color-border)] flex items-start justify-between gap-3 sm:gap-4 bg-[var(--color-surface)] shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-teal-50 text-teal-700 border border-teal-200">
                <Sparkles className="w-3 h-3" />
                <span>{pack?.subject || "آموزش پزشکی و بالینی"}</span>
              </span>
              {pack && (
                <span className="text-xs text-[var(--color-text-muted)] flex items-center gap-1.5 whitespace-nowrap">
                  <Users className="w-3.5 h-3.5 text-[#008080] shrink-0" />
                  <span>{toPersianDigits(pack.usage_count)} افزوده‌شده به دوره‌ها</span>
                </span>
              )}
            </div>

            <h2
              id="pack-detail-title"
              className="text-base sm:text-xl font-bold text-[var(--color-text)] truncate"
            >
              {pack?.title || "جزئیات بسته آموزشی"}
            </h2>
            <p className="text-xs text-[var(--color-text-muted)] mt-1">
              سازنده:{" "}
              <span className="text-[var(--color-text)] font-medium">
                {pack?.creator?.name || "کاربر آوانا"}
              </span>{" "}
              • انتشار:{" "}
              {pack?.published_at
                ? new Date(pack.published_at).toLocaleDateString("fa-IR")
                : "—"}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="بستن پنجره"
            className="text-[var(--color-text-muted)] hover:text-[var(--color-text)] min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] inline-flex items-center justify-center rounded-[10px] hover:bg-[var(--color-surface-warm)] transition-colors shrink-0 -m-1.5 sm:m-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-6 overflow-y-auto overscroll-contain flex-1 min-h-0 space-y-6">
          {isLoading && (
            <div className="flex flex-col items-center justify-center py-16 gap-3">
              <Loader2 className="w-8 h-8 text-[#008080] animate-spin" />
              <p className="text-xs text-[var(--color-text-muted)]">در حال دریافت پیش‌نمایش بسته...</p>
            </div>
          )}

          {isError && (
            <div className="p-6 bg-rose-50 border border-rose-200 rounded-2xl text-center space-y-3">
              <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
              <p className="text-sm font-bold text-rose-700">
                خطا در دریافت اطلاعات بسته آموزشی
              </p>
              <p className="text-xs text-[var(--color-text-muted)]">
                {error?.message || "امکان اتصال به سرور وجود ندارد."}
              </p>
              <button
                type="button"
                onClick={() => void refetch()}
                className="px-4 py-2 bg-rose-100 hover:bg-rose-200 text-rose-800 text-xs font-bold rounded-xl transition-colors"
              >
                تلاش مجدد
              </button>
            </div>
          )}

          {pack && (
            <>
              {/* Description */}
              {pack.description && (
                <div className="p-4 rounded-xl bg-[var(--color-surface-warm)] border border-[var(--color-border)] text-xs text-[var(--color-text)] leading-relaxed">
                  {pack.description}
                </div>
              )}

              {/* Stats Summary Bar */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 flex items-center gap-3">
                  <BookOpen className="w-4 h-4 text-blue-600" />
                  <div>
                    <div className="text-xs font-bold text-[var(--color-text)]">
                      {toPersianDigits(pack.stats.session_count)} جلسه
                    </div>
                    <div className="text-[10px] text-[var(--color-text-muted)]">درسنامه آموزشی</div>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center gap-3">
                  <Layers className="w-4 h-4 text-amber-600" />
                  <div>
                    <div className="text-xs font-bold text-[var(--color-text)]">
                      {toPersianDigits(pack.stats.flashcard_count)} کارت
                    </div>
                    <div className="text-[10px] text-[var(--color-text-muted)]">فلش‌کارت مرور</div>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-purple-50 border border-purple-200 flex items-center gap-3">
                  <HelpCircle className="w-4 h-4 text-purple-600" />
                  <div>
                    <div className="text-xs font-bold text-[var(--color-text)]">
                      {toPersianDigits(pack.stats.quiz_question_count)} سوال
                    </div>
                    <div className="text-[10px] text-[var(--color-text-muted)]">آزمون ارزیابی</div>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center gap-3">
                  <Clock className="w-4 h-4 text-emerald-600" />
                  <div>
                    <div className="text-xs font-bold text-[var(--color-text)]">
                      ~{toPersianDigits(pack.stats.estimated_reading_minutes)} دقیقه
                    </div>
                    <div className="text-[10px] text-[var(--color-text-muted)]">زمان مطالعه تقریبی</div>
                  </div>
                </div>
              </div>

              {/* Preview Navigation Tabs */}
              <div className="flex items-center gap-1 border-b border-[var(--color-border)] pb-1 overflow-x-auto flex-nowrap sm:flex-wrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {preview?.lesson && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("lesson")}
                    className={`flex items-center gap-2 px-3.5 sm:px-4 py-2 min-h-[40px] sm:min-h-0 rounded-[10px] text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === "lesson"
                        ? "bg-[#e0f2f2] text-[#006666] border border-[#b3d9d9]"
                        : "text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-warm)]"
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5 shrink-0" />
                    <span>عناوین جلسات درس</span>
                  </button>
                )}

                {preview?.flashcard && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("flashcard")}
                    className={`flex items-center gap-2 px-3.5 sm:px-4 py-2 min-h-[40px] sm:min-h-0 rounded-[10px] text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === "flashcard"
                        ? "bg-[#e0f2f2] text-[#006666] border border-[#b3d9d9]"
                        : "text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-warm)]"
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5 shrink-0" />
                    <span>نمونه فلش‌کارت‌ها</span>
                  </button>
                )}

                {preview?.quiz && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("quiz")}
                    className={`flex items-center gap-2 px-3.5 sm:px-4 py-2 min-h-[40px] sm:min-h-0 rounded-[10px] text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === "quiz"
                        ? "bg-[#e0f2f2] text-[#006666] border border-[#b3d9d9]"
                        : "text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-warm)]"
                    }`}
                  >
                    <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>سرفصل‌های آزمون</span>
                  </button>
                )}

                {preview?.review_summary && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("summary")}
                    className={`flex items-center gap-2 px-3.5 sm:px-4 py-2 min-h-[40px] sm:min-h-0 rounded-[10px] text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === "summary"
                        ? "bg-[#e0f2f2] text-[#006666] border border-[#b3d9d9]"
                        : "text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-warm)]"
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span>خلاصه مروری</span>
                  </button>
                )}
              </div>

              {/* Tab Content Panels */}
              <div className="space-y-4">
                {/* 1. Lesson Sessions Outline */}
                {activeTab === "lesson" && (
                  <div className="space-y-3">
                    <h4 className="text-xs font-bold text-[var(--color-text)]">
                      سرفصل جلسات درسنامه:
                    </h4>
                    {preview?.lesson?.sessionTitles &&
                    preview.lesson.sessionTitles.length > 0 ? (
                      <div className="divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-warm)] overflow-hidden">
                        {preview.lesson.sessionTitles.map((title, idx) => (
                          <div
                            key={idx}
                            className="flex items-center gap-3 p-3 text-xs text-[var(--color-text)]"
                          >
                            <span className="w-6 h-6 rounded-lg bg-teal-100 text-teal-800 flex items-center justify-center font-bold text-[11px] shrink-0">
                              {toPersianDigits(idx + 1)}
                            </span>
                            <span className="font-medium">{title}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--color-text-muted)]">
                        {preview?.lesson?.title || "درسنامه آموزشی شامل جلسات ساختاریافته"}
                      </p>
                    )}
                  </div>
                )}

                {/* 2. Sample Flashcards */}
                {activeTab === "flashcard" && (
                  <div className="space-y-3">
                    <h4 className="text-xs font-bold text-[var(--color-text)]">
                      نمونه پرسش‌های فلش‌کارت ({toPersianDigits(preview?.flashcard?.totalCards ?? pack.stats.flashcard_count)} کارت در بسته):
                    </h4>
                    {preview?.flashcard?.sampleQuestions &&
                    preview.flashcard.sampleQuestions.length > 0 ? (
                      <div className="grid gap-2.5">
                        {preview.flashcard.sampleQuestions.map((q, idx) => (
                          <div
                            key={idx}
                            className="p-3 rounded-xl bg-amber-50/50 border border-amber-200 text-xs text-[var(--color-text)] flex items-start gap-2.5"
                          >
                            <Layers className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                            <span>{q}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--color-text-muted)]">
                        مجموعه فلش‌کارت‌های مرور مبتنی بر الگوریتم فاصله‌گذاری تکرار (Spaced Repetition).
                      </p>
                    )}
                  </div>
                )}

                {/* 3. Sample Quiz */}
                {activeTab === "quiz" && (
                  <div className="space-y-3">
                    <h4 className="text-xs font-bold text-[var(--color-text)]">
                      مباحث و ساختار آزمون ({toPersianDigits(preview?.quiz?.totalQuestions ?? pack.stats.quiz_question_count)} سوال تستی چهارگزینه‌ای):
                    </h4>
                    {preview?.quiz?.topics && preview.quiz.topics.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {preview.quiz.topics.map((t, idx) => (
                          <span
                            key={idx}
                            className="px-3 py-1.5 rounded-xl bg-purple-50 border border-purple-200 text-purple-800 text-xs font-medium"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--color-text-muted)]">
                        آزمون ارزیابی استاندارد چندگزینه‌ای با کلید پاسخ و توضیحات تشریحی.
                      </p>
                    )}
                  </div>
                )}

                {/* 4. Review Summary */}
                {activeTab === "summary" && (
                  <div className="space-y-3">
                    <h4 className="text-xs font-bold text-[var(--color-text)]">
                      مرور اجمالی مباحث و نکات مهم:
                    </h4>
                    <div className="p-4 rounded-xl bg-emerald-50/50 border border-emerald-200 text-xs text-[var(--color-text)] leading-relaxed">
                      {preview?.review_summary?.overview ||
                        "این بسته شامل خلاصه جامع نکات کلیدی برای مرور سریع و جمع‌بندی پیش از امتحانات می‌باشد."}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Modal Footer with Primary Add & Purchase CTAs */}
        {pack && (
          <div className="p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:p-6 border-t border-[var(--color-border)] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3 bg-[var(--color-surface)] shrink-0">
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] sm:min-h-0 px-4 py-2.5 rounded-[10px] text-xs font-bold text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] transition-colors"
              >
                بستن
              </button>

              {packProduct && !isPurchased && !hasSubscription && (
                <span className="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-[10px]">
                  قیمت: {formatToman(packProduct.price)}
                </span>
              )}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              {!isPurchased && !hasSubscription && packProduct && (
                <button
                  type="button"
                  onClick={handleBuyPack}
                  className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 px-5 py-2.5 rounded-[10px] text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 shadow-xs transition-all cursor-pointer"
                >
                  <ShoppingBag className="w-4 h-4 shrink-0" />
                  <span>خرید دائمی بسته ({formatToman(packProduct.price)})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onAddToCourse(pack);
                }}
                className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 px-6 py-2.5 rounded-[10px] text-xs font-bold text-white bg-[#008080] hover:bg-[#007575] active:bg-[#006060] shadow-xs transition-all cursor-pointer"
              >
                <PlusCircle className="w-4 h-4 shrink-0" />
                <span>افزودن این بسته به دوره من</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
}
