import React, { useState, useRef, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import {
  Bell,
  CheckCheck,
  CheckCircle2,
  Sparkles,
  ShoppingBag,
  AlertCircle,
  XCircle,
  ShieldCheck,
  Loader2,
  ArrowLeft,
  Wallet,
  HelpCircle,
  FileText,
  MessageSquare,
} from "lucide-react";
import { Badge, Button } from "@avana/ui";
import { type NotificationItem, type NotificationType, toPersianDigits } from "@avana/domain";
import {
  useNotifications,
  useUnreadNotificationCount,
  useMarkNotificationAsRead,
  useMarkAllNotificationsAsRead,
} from "../../hooks/useNotifications.js";

function formatRelativeTime(dateString: string): string {
  try {
    const date = new Date(dateString);
    const now = new Date();
    const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);

    if (diffSec < 60) return "همین الان";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${toPersianDigits(diffMin)} دقیقه پیش`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return `${toPersianDigits(diffHour)} ساعت پیش`;
    const diffDay = Math.floor(diffHour / 24);
    if (diffDay < 7) return `${toPersianDigits(diffDay)} روز پیش`;
    return date.toLocaleDateString("fa-IR", {
      month: "short",
      day: "numeric",
    });
  } catch {
    return "";
  }
}

function getNotificationIcon(type: NotificationType) {
  switch (type) {
    case "classroom_exam_published":
    case "classroom_exam_results_released":
    case "classroom_exam_closed":
    case "classroom_exam_archived":
      return (
        <div className="w-8 h-8 rounded-full bg-violet-50 dark:bg-violet-950/40 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
          <HelpCircle className="w-4 h-4" />
        </div>
      );
    case "classroom_assignment_published":
    case "classroom_assignment_due_changed":
    case "classroom_assignment_archived":
      return (
        <div className="w-8 h-8 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
          <FileText className="w-4 h-4" />
        </div>
      );
    case "teacher_new_message":
    case "teacher_reply_message":
      return (
        <div className="w-8 h-8 rounded-full bg-teal-50 dark:bg-teal-950/40 text-[#008080] dark:text-teal-400 flex items-center justify-center shrink-0">
          <MessageSquare className="w-4 h-4" />
        </div>
      );
    case "purchase_completed":
      return (
        <div className="w-8 h-8 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
          <ShoppingBag className="w-4 h-4" />
        </div>
      );
    case "wallet_topup_approved":
      return (
        <div className="w-8 h-8 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
          <Wallet className="w-4 h-4" />
        </div>
      );
    case "wallet_topup_rejected":
      return (
        <div className="w-8 h-8 rounded-full bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
          <Wallet className="w-4 h-4" />
        </div>
      );
    case "generation_completed":
      return (
        <div className="w-8 h-8 rounded-full bg-teal-50 dark:bg-teal-950/40 text-[#008080] dark:text-teal-400 flex items-center justify-center shrink-0">
          <Sparkles className="w-4 h-4" />
        </div>
      );
    case "content_report_status_changed":
      return (
        <div className="w-8 h-8 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
          <AlertCircle className="w-4 h-4" />
        </div>
      );
    case "generation_failed":
    case "payment_failed":
      return (
        <div className="w-8 h-8 rounded-full bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
          <XCircle className="w-4 h-4" />
        </div>
      );
    case "email_verified":
      return (
        <div className="w-8 h-8 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
          <CheckCircle2 className="w-4 h-4" />
        </div>
      );
    case "login_success":
      return (
        <div className="w-8 h-8 rounded-full bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
          <ShieldCheck className="w-4 h-4" />
        </div>
      );
    case "registration_success":
      return (
        <div className="w-8 h-8 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
          <Sparkles className="w-4 h-4" />
        </div>
      );
    default:
      return (
        <div className="w-8 h-8 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 flex items-center justify-center shrink-0">
          <Bell className="w-4 h-4" />
        </div>
      );
  }
}

export function NotificationDropdown() {
  const [isOpen, setIsOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const dropdownRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  const { data: countData } = useUnreadNotificationCount();
  const unreadCount = countData?.unread_count ?? 0;

  const { data, isLoading } = useNotifications(
    { unread_only: filter === "unread" },
    { enabled: isOpen },
  );

  const markAsReadMutation = useMarkNotificationAsRead();
  const markAllAsReadMutation = useMarkAllNotificationsAsRead();

  // Close on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  const handleItemClick = (item: NotificationItem) => {
    if (!item.isRead) {
      markAsReadMutation.mutate(item.id);
    }
    if (item.action?.url) {
      setIsOpen(false);
      navigate(item.action.url);
    }
  };

  const handleMarkAllRead = () => {
    if (unreadCount > 0 && !markAllAsReadMutation.isPending) {
      markAllAsReadMutation.mutate();
    }
  };

  return (
    <div className="relative shrink-0" ref={dropdownRef}>
      {/* Bell Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="relative w-10 h-10 sm:w-9 sm:h-9 flex items-center justify-center rounded-xl bg-[var(--color-surface)] border border-[var(--color-border)] sm:bg-transparent sm:border-transparent sm:rounded-full text-[var(--color-text-secondary)] sm:text-[var(--color-text-muted)] hover:border-[#008080] hover:text-[#008080] hover:bg-[var(--color-surface-warm)] transition-colors cursor-pointer shrink-0 focus:outline-none focus:ring-2 focus:ring-[#008080]/30"
        aria-label="اعلانات"
        aria-expanded={isOpen}
      >
        <Bell className="w-[18px] h-[18px] sm:w-5 sm:h-5" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -end-1 sm:top-0.5 sm:end-0.5 flex h-[18px] min-w-[18px] sm:h-4 sm:min-w-[16px] px-1 items-center justify-center rounded-full bg-[#008080] text-[10px] leading-none font-bold text-white shadow-sm ring-2 ring-[var(--color-surface)]">
            {unreadCount > 99 ? "+۹۹" : toPersianDigits(unreadCount)}
          </span>
        )}
      </button>

      {/* Floating Dropdown Panel */}
      {isOpen && (
        <div
          className="max-sm:fixed max-sm:inset-x-3 max-sm:top-18 max-sm:w-auto max-sm:max-h-[calc(100vh-5.5rem)] sm:absolute sm:inset-x-auto sm:top-full sm:end-0 sm:mt-2 sm:w-[360px] md:w-[380px] sm:max-h-[480px] max-w-[calc(100vw-1.5rem)] sm:max-w-md rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] shadow-xl z-50 overflow-hidden flex flex-col transition-all animate-in fade-in zoom-in-95 duration-150"
          role="dialog"
          aria-label="اعلانات"
        >
          {/* Header */}
          <div className="p-4 border-b border-[var(--color-border)] flex items-center justify-between bg-[var(--color-surface)]">
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm text-[var(--color-text)]">
                اعلانات
              </span>
              {unreadCount > 0 && (
                <Badge variant="primary" size="sm">
                  {toPersianDigits(unreadCount)} جدید
                </Badge>
              )}
            </div>

            {unreadCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleMarkAllRead}
                disabled={markAllAsReadMutation.isPending}
                leftIcon={
                  markAllAsReadMutation.isPending ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCheck className="w-3.5 h-3.5 text-[#008080]" />
                  )
                }
                className="text-xs text-[#008080] hover:bg-[#008080]/10 px-2 py-1 h-7"
              >
                خواندن همه
              </Button>
            )}
          </div>

          {/* Filter Bar */}
          <div className="flex items-center px-4 py-2 border-b border-[var(--color-border)] bg-[var(--color-surface-warm)]/50 gap-2">
            <button
              type="button"
              onClick={() => setFilter("all")}
              className={`px-3 py-1 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                filter === "all"
                  ? "bg-[var(--color-surface)] text-[var(--color-text)] shadow-xs border border-[var(--color-border)]"
                  : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
              }`}
            >
              همه
            </button>
            <button
              type="button"
              onClick={() => setFilter("unread")}
              className={`px-3 py-1 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                filter === "unread"
                  ? "bg-[var(--color-surface)] text-[var(--color-text)] shadow-xs border border-[var(--color-border)]"
                  : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
              }`}
            >
              خوانده‌نشده
            </button>
          </div>

          {/* Notification Items List */}
          <div className="max-h-[300px] sm:max-h-[360px] overflow-y-auto divide-y divide-[var(--color-border)] overscroll-contain">
            {isLoading ? (
              <div className="p-6 flex flex-col items-center justify-center gap-3 text-[var(--color-text-muted)]">
                <Loader2 className="w-6 h-6 animate-spin text-[#008080]" />
                <span className="text-xs">در حال بارگذاری اعلانات...</span>
              </div>
            ) : !data?.items || data.items.length === 0 ? (
              <div className="p-8 flex flex-col items-center justify-center text-center gap-2">
                <div className="w-12 h-12 rounded-full bg-[var(--color-surface-warm)] flex items-center justify-center text-[var(--color-text-muted)]">
                  <Bell className="w-6 h-6 opacity-40" />
                </div>
                <p className="text-xs font-medium text-[var(--color-text-muted)]">
                  {filter === "unread"
                    ? "اعلان خوانده‌نشده‌ای ندارید."
                    : "هنوز اعلانی ثبت نشده است."}
                </p>
              </div>
            ) : (
              data.items.map((item) => (
                <div
                  key={item.id}
                  onClick={() => handleItemClick(item)}
                  className={`p-3.5 flex items-start gap-3 transition-colors cursor-pointer text-right group ${
                    !item.isRead
                      ? "bg-[#008080]/5 hover:bg-[#008080]/10"
                      : "hover:bg-[var(--color-surface-warm)]"
                  }`}
                >
                  {getNotificationIcon(item.type)}

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1.5 mb-1">
                      <span className="text-xs font-bold text-[var(--color-text)] truncate">
                        {item.title}
                      </span>
                      <span className="text-[10px] text-[var(--color-text-muted)] shrink-0">
                        {formatRelativeTime(item.createdAt)}
                      </span>
                    </div>

                    <p className="text-xs text-[var(--color-text-muted)] leading-relaxed line-clamp-2">
                      {item.message}
                    </p>

                    {item.action?.url && (
                      <div className="mt-2 flex items-center gap-1 text-[11px] font-semibold text-[#008080] group-hover:underline">
                        <span>مشاهده</span>
                        <ArrowLeft className="w-3 h-3 transition-transform group-hover:-translate-x-0.5" />
                      </div>
                    )}
                  </div>

                  {!item.isRead && (
                    <span className="w-2 h-2 rounded-full bg-[#008080] mt-1 shrink-0" />
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
