import React, { useState, useEffect } from "react";
import {
  Dialog,
  DialogHeader,
  DialogContent,
  DialogFooter,
  Button,
} from "@avana/ui";
import {
  Sparkles,
  CheckCircle2,
  FileText,
  Scissors,
  Library,
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
} from "lucide-react";

interface GuideTipItem {
  id: string;
  testId: string;
  title: string;
  description: string;
  icon: React.ReactNode;
  iconContainerClass: string;
}

const GUIDE_TIPS: GuideTipItem[] = [
  {
    id: "readability",
    testId: "guide-tip-readability",
    title: "۱. کیفیت خوانش فایل (توصیه به بالای ۹۰٪)",
    description:
      "توصیه می‌کنیم فایلی با کیفیت خوانش بالاتر از ۹۰٪ انتخاب کنید. درصد پایین‌تر نشان‌دهنده ناخوانایی، حروف به‌هم‌ریخته یا احتمال مشکل در استخراج دقیق متن توسط هوش مصنوعی است.",
    icon: <CheckCircle2 className="w-4 h-4" />,
    iconContainerClass:
      "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
  },
  {
    id: "low-quality",
    testId: "guide-tip-low-quality",
    title: "۲. فایل‌های کم‌کیفیت یا اسکن‌شده",
    description:
      "اگر فایل پی‌دی‌اف شما کیفیت خوانش پایینی دارد، پیشنهاد می‌شود متن قابل‌دسترس آن را به یک فایل Word مرتب کپی کرده و مجدداً بارگذاری کنید تا محتوایی بدون نقص و دقیق ایجاد شود.",
    icon: <FileText className="w-4 h-4" />,
    iconContainerClass:
      "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20",
  },
  {
    id: "large-files",
    testId: "guide-tip-large-files",
    title: "۳. فایل‌های حجیم و منابع بزرگ",
    description:
      "توصیه می‌شود محتوای بزرگ یا کتاب‌های چندصد صفحه‌ای را به فصل‌ها یا بخش‌های کوچک‌تر تقسیم کنید؛ حجم زیاد در یک مرحله ممکن است کیفیت و تمرکز پردازش هوش مصنوعی را کاهش دهد.",
    icon: <Scissors className="w-4 h-4" />,
    iconContainerClass:
      "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
  },
  {
    id: "library",
    testId: "guide-tip-library",
    title: "۴. بررسی کتابخونه آوانا پیش از تولید",
    description:
      "پیش از بارگذاری فایل و پرداخت هزینه برای تولید محتوا، حتماً کتابخونه آوانا را بررسی کنید. در صورتی که محتوای موردنظر شما از قبل موجود باشد، نیازی به پرداخت هزینه غیرضروری نخواهید داشت.",
    icon: <Library className="w-4 h-4" />,
    iconContainerClass:
      "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20",
  },
  {
    id: "reproduction",
    testId: "guide-tip-reproduction",
    title: "۵. خروجی غیرعادی ضعیف و بازتولید",
    description:
      "در صورت دریافت خروجی با کیفیت غیرعادی ضعیف، پیش از بازتولید مجدد حتماً فایل ورودی و کیفیت خوانش آن را بررسی کنید؛ زیرا تولید مجدد بدون رفع مشکل ورودی ممکن است هزینه اضافی بدون تغییر نتیجه ایجاد کند.",
    icon: <AlertTriangle className="w-4 h-4" />,
    iconContainerClass:
      "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20",
  },
];

export interface ContentGenerationGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStartLearning?: () => void;
}

export const ContentGenerationGuideModal: React.FC<ContentGenerationGuideModalProps> = ({
  isOpen,
  onClose,
  onStartLearning,
}) => {
  const [openTipId, setOpenTipId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setOpenTipId(null);
    }
  }, [isOpen]);

  const handleToggleTip = (tipId: string) => {
    setOpenTipId((prev) => (prev === tipId ? null : tipId));
  };

  const handleConfirm = () => {
    onClose();
    if (onStartLearning) {
      onStartLearning();
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="2xl"
      ariaLabel="راهنمای تولید محتوای هوشمند"
    >
      <DialogHeader onClose={onClose} className="p-5 sm:p-6 border-b border-[var(--color-border)] bg-[var(--color-surface-warm)]">
        <div className="flex items-center gap-3" dir="rtl">
          <div className="w-10 h-10 rounded-2xl bg-[#008080]/10 border border-[#008080]/20 flex items-center justify-center text-[#008080] shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base sm:text-lg font-bold text-[var(--color-text)]">
              راهنمای تولید محتوای هوشمند در آوانا
            </h3>
            <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
              ۵ نکته کلیدی برای تولید دقیق‌ترین درسنامه‌ها، فلش‌کارت‌ها و آزمون‌های استاندارد
            </p>
          </div>
        </div>
      </DialogHeader>

      <DialogContent className="p-4 sm:p-6 space-y-4 max-h-[75vh] overflow-y-auto">
        <div className="space-y-2.5 sm:space-y-3" dir="rtl">
          {GUIDE_TIPS.map((tip) => {
            const isOpen = openTipId === tip.id;
            const triggerId = `guide-tip-trigger-${tip.id}`;
            const panelId = `guide-tip-panel-${tip.id}`;

            return (
              <div
                key={tip.id}
                data-testid={tip.testId}
                className={`rounded-2xl border bg-[var(--color-surface)] transition-colors shadow-2xs ${
                  isOpen
                    ? "border-[#008080]/50"
                    : "border-[var(--color-border)] hover:border-[#008080]/40"
                }`}
              >
                <button
                  type="button"
                  id={triggerId}
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => handleToggleTip(tip.id)}
                  className="w-full p-3.5 sm:p-4 flex items-center justify-between gap-3 text-start cursor-pointer rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008080]/40"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div
                      className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${tip.iconContainerClass}`}
                    >
                      {tip.icon}
                    </div>
                    <h4 className="text-sm font-bold text-[var(--color-text)] min-w-0 flex-1">
                      {tip.title}
                    </h4>
                  </div>
                  <ChevronDown
                    aria-hidden="true"
                    className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                      isOpen
                        ? "rotate-180 text-[#008080]"
                        : "text-[var(--color-text-muted)]"
                    }`}
                  />
                </button>

                <div
                  id={panelId}
                  role="region"
                  aria-labelledby={triggerId}
                  aria-hidden={!isOpen}
                  className={`grid transition-[grid-template-rows,opacity,visibility] duration-200 ease-out ${
                    isOpen
                      ? "grid-rows-[1fr] opacity-100 visible"
                      : "grid-rows-[0fr] opacity-0 invisible"
                  }`}
                >
                  <div className="overflow-hidden">
                    <div className="px-3.5 sm:px-4 pb-3.5 sm:pb-4">
                      <p className="text-xs text-[var(--color-text-muted)] leading-relaxed ps-12">
                        {tip.description}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}

          {/* Encouraging closing note */}
          <div
            data-testid="guide-closing-encouragement"
            className="p-4 rounded-2xl bg-teal-50/80 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 flex items-center gap-3.5 text-start"
          >
            <div className="w-9 h-9 rounded-xl bg-[#008080] text-white flex items-center justify-center shrink-0 shadow-xs">
              <Sparkles className="w-4 h-4" />
            </div>
            <p className="text-xs sm:text-sm font-bold text-teal-950 dark:text-teal-100 leading-relaxed">
              آماده‌اید؟ برای شروع، پیشنهاد می‌کنیم کار را با بارگذاری یک فصل باکیفیت و با حجم مناسب آغاز کنید تا کیفیت عالی تولید محتوای آوانا را مشاهده نمایید.
            </p>
          </div>
        </div>
      </DialogContent>

      <DialogFooter className="p-4 sm:p-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-[var(--color-surface-warm)] border-t border-[var(--color-border)]">
        <span className="text-xs text-[var(--color-text-muted)] text-start" dir="rtl">
          همواره می‌توانید از دکمه «راهنمای تولید محتوا» در بالای صفحه به این نکات دسترسی داشته باشید.
        </span>
        <div className="flex items-center gap-2 justify-end" dir="rtl">
          <Button
            variant="primary"
            size="md"
            onClick={handleConfirm}
            className="w-full sm:w-auto flex items-center justify-center gap-2 cursor-pointer font-bold"
          >
            <span>متوجه شدم و شروع</span>
            <ArrowLeft className="w-4 h-4" />
          </Button>
        </div>
      </DialogFooter>
    </Dialog>
  );
};
