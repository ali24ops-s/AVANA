/**
 * User Referral / Invite Friends Page.
 *
 * Route: `/account/referral`
 *
 * Displays:
 * - User's unique referral code and 1-click copy
 * - Shareable invite link with copy and native share
 * - 15-day subscription reward per valid registration (up to 4 invites / 60 days max)
 * - Quick stats (successful invites: X of 4, total reward days: X of 60 days)
 * - Privacy-safe invitee history ledger
 * - Visual guide explaining registration-based referral mechanics
 */

import { useState } from "react";
import {
  Gift,
  Copy,
  Check,
  Share2,
  Users,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  Award,
  RefreshCw,
  Clock,
  UserCheck,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useMyReferralSummary, useMyReferralHistory } from "../../hooks/useReferral.js";
import {
  formatPersianDate,
} from "../../components/commerce/userCommerceUtils.js";
import {
  Button,
  Alert,
  Skeleton,
  PageHeader,
} from "../../components/ui/index.js";
import { toPersianDigits } from "@avana/domain";

export function UserReferralPage() {
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const {
    data: summary,
    isLoading: isSummaryLoading,
    isError: isSummaryError,
    error: summaryError,
    refetch: refetchSummary,
  } = useMyReferralSummary();

  const {
    data: historyData,
    isLoading: isHistoryLoading,
    isError: isHistoryError,
    error: historyError,
    refetch: refetchHistory,
  } = useMyReferralHistory();

  const referralCode = summary?.code || summary?.referralCode || "";
  const inviteUrl = summary?.invite_url || summary?.inviteUrl || "";
  const totalInvites = summary?.total_invites ?? summary?.totalInvites ?? 0;
  const pendingInvites = summary?.pending_invites ?? summary?.pendingCount ?? 0;
  const successfulInvites = summary?.successful_invites ?? summary?.rewardedCount ?? 0;
  const rewardedDays = summary?.rewarded_days ?? summary?.rewardedDays ?? (successfulInvites * 15);
  const isLimitReached = Boolean(summary?.is_limit_reached ?? summary?.isLimitReached ?? (successfulInvites >= 4));

  const handleCopyCode = async () => {
    if (!referralCode) return;
    try {
      await navigator.clipboard.writeText(referralCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Fallback
    }
  };

  const handleCopyLink = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Fallback
    }
  };

  const handleShare = async () => {
    if (!summary) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: "دعوت به سامانه یادگیری هوشمند آوانا",
          text: `با کد معرف ${referralCode} در آوانا ثبت‌نام کنید و از امکانات هوشمند یادگیری بهره‌مند شوید:`,
          url: inviteUrl,
        });
      } catch {
        // Share cancelled or failed
      }
    } else {
      handleCopyLink();
    }
  };

  const referrals = historyData?.referrals ?? [];

  return (
    <div className="space-y-4 pb-8" dir="rtl">
      {/* Header */}
      <PageHeader
        title="دعوت از دوستان"
        description="با دعوت از دوستانت، برای هر دعوت موفق ۱۵ روز اشتراک رایگان بگیر (تا ۴ دعوت / حداکثر ۶۰ روز اشتراک)."
        badge={{
          text: "۱۵ روز اشتراک هدیه",
          icon: <Gift className="w-3.5 h-3.5" />,
        }}
        actions={
          <Link to="/account/subscription">
            <Button variant="outline" size="sm" className="gap-2">
              <Sparkles className="w-4 h-4 text-primary" />
              <span>مشاهده وضعیت اشتراک</span>
            </Button>
          </Link>
        }
      />

      {/* Errors */}
      {(isSummaryError || isHistoryError) && (
        <Alert
          variant="error"
          title="خطا در دریافت اطلاعات دعوت"
        >
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
            <span>
              {(summaryError as Error)?.message ||
                (historyError as Error)?.message ||
                "برقراری ارتباط با سرور با خطا مواجه شد."}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                refetchSummary();
                refetchHistory();
              }}
              className="gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>تلاش مجدد</span>
            </Button>
          </div>
        </Alert>
      )}

      {/* Share / Referral Code Hero Section (compact) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Main Code Box */}
        <div className="lg:col-span-2 bg-gradient-to-br from-primary/8 via-[var(--color-surface)] to-[var(--color-surface)] rounded-2xl border border-primary/20 p-4 sm:p-5 shadow-xs space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded-lg bg-primary/15 text-primary">
                  <Sparkles className="w-4 h-4" />
                </span>
                <h2 className="text-sm sm:text-base font-bold text-[var(--color-text)]">
                  کد و لینک دعوت اختصاصی شما
                </h2>
              </div>
              <p className="text-xs text-[var(--color-text-muted)] leading-relaxed max-w-md">
                به ازای هر ثبت‌نام معتبر با کد شما، ۱۵ روز اشتراک رایگان دریافت می‌کنید.
              </p>
            </div>

            {/* Referral Code Display */}
            {isSummaryLoading ? (
              <Skeleton className="h-12 w-40 rounded-xl" />
            ) : (
              <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[var(--color-surface)] border border-primary/30 shadow-xs shrink-0 self-start sm:self-auto">
                <span className="text-[10px] text-[var(--color-text-muted)] font-medium">
                  کد معرف:
                </span>
                <span className="font-mono text-base sm:text-lg font-black text-primary tracking-widest" dir="ltr">
                  {referralCode || "---"}
                </span>
                <button
                  onClick={handleCopyCode}
                  title="کپی کد معرف"
                  className="p-1 rounded-lg hover:bg-[var(--color-surface-hover)] text-[var(--color-text-muted)] hover:text-primary transition-colors cursor-pointer"
                >
                  {copiedCode ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            )}
          </div>

          {/* Share Action Row */}
          <div className="pt-3 border-t border-[var(--color-border)] flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="flex-1 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--color-bg-default)] border border-[var(--color-border)] font-mono text-xs text-[var(--color-text-muted)] overflow-hidden" dir="ltr">
              <span className="truncate flex-1">
                {isSummaryLoading ? "در حال بارگذاری لینک..." : inviteUrl || ""}
              </span>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={handleCopyLink}
              className="gap-1.5 shrink-0"
              disabled={isSummaryLoading || !inviteUrl}
            >
              {copiedLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span>کپی شد</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>کپی لینک دعوت</span>
                </>
              )}
            </Button>

            <Button
              variant="primary"
              size="sm"
              onClick={handleShare}
              className="gap-1.5 shrink-0"
              disabled={isSummaryLoading || !summary}
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>اشتراک‌گذاری</span>
            </Button>
          </div>
        </div>

        {/* Total Subscription Earned Card */}
        <div className="bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] p-4 sm:p-5 shadow-xs flex flex-col justify-between gap-2">
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-[var(--color-text-muted)]">
                اشتراک رایگان دریافت‌شده
              </span>
              <span className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-600">
                <Award className="w-4 h-4" />
              </span>
            </div>

            {isSummaryLoading ? (
              <Skeleton className="h-8 w-32 mb-1" />
            ) : (
              <div className="mb-1">
                <span className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
                  {toPersianDigits(rewardedDays)}
                </span>
                <span className="text-xs font-medium text-[var(--color-text-muted)] ms-1.5">
                  روز از ۶۰ روز سقف کل
                </span>
              </div>
            )}
            <p className="text-[11px] text-[var(--color-text-muted)] leading-relaxed">
              {isLimitReached
                ? "سقف پاداش دعوت تکمیل شده است."
                : `${toPersianDigits(4 - successfulInvites)} دعوت موفق تا تکمیل سقف ۶۰ روز.`}
            </p>
          </div>

          <div className="pt-2.5 border-t border-[var(--color-border)]">
            <Link
              to="/account/subscription"
              className="text-xs font-semibold text-primary hover:underline flex items-center gap-1"
            >
              <span>مشاهده و مدیریت اشتراک</span>
              <ArrowRight className="w-3.5 h-3.5 rotate-180" />
            </Link>
          </div>
        </div>
      </div>

      {/* 3 Stats Overview Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] px-4 py-3 shadow-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-primary/10 text-primary shrink-0">
              <Users className="w-4 h-4" />
            </div>
            <span className="text-xs font-semibold text-[var(--color-text-muted)]">
              کل دوستان دعوت‌شده
            </span>
          </div>
          <span className="text-sm sm:text-base font-black text-[var(--color-text)] whitespace-nowrap">
            {isSummaryLoading ? "..." : toPersianDigits(totalInvites)} نفر
          </span>
        </div>

        <div className="bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] px-4 py-3 shadow-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-amber-500/10 text-amber-600 shrink-0">
              <Clock className="w-4 h-4" />
            </div>
            <span className="text-xs font-semibold text-[var(--color-text-muted)]">
              در انتظار اعتبارسنجی
            </span>
          </div>
          <span className="text-sm sm:text-base font-black text-[var(--color-text)] whitespace-nowrap">
            {isSummaryLoading ? "..." : toPersianDigits(pendingInvites)} نفر
          </span>
        </div>

        <div className="bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] px-4 py-3 shadow-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-600 shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <span className="text-xs font-semibold text-[var(--color-text-muted)]">
              دعوت‌های موفق
            </span>
          </div>
          <span className="text-sm sm:text-base font-black text-[var(--color-text)] whitespace-nowrap">
            {isSummaryLoading ? "..." : `${toPersianDigits(successfulInvites)} از ۴`}
          </span>
        </div>
      </div>

      {/* How It Works Steps (compact inline strip) */}
      <div className="bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gift className="w-4 h-4 text-primary shrink-0" />
            <h3 className="text-xs sm:text-sm font-bold text-[var(--color-text)]">
              راهنمای دریافت پاداش دعوت
            </h3>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded-full border border-primary/20">
            <Sparkles className="w-3 h-3" />
            <span>۱۵ روز هدیه به ازای هر دعوت</span>
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <div className="bg-[var(--color-bg-default)]/60 rounded-xl border border-[var(--color-border)] px-3 py-2.5 flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[11px] font-bold bg-primary/10 text-primary shrink-0 font-mono">۱</span>
            <Share2 className="w-3.5 h-3.5 text-primary shrink-0" />
            <h4 className="text-xs font-bold text-[var(--color-text)]">ارسال لینک دعوت به دوستان</h4>
          </div>

          <div className="bg-[var(--color-bg-default)]/60 rounded-xl border border-[var(--color-border)] px-3 py-2.5 flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[11px] font-bold bg-primary/10 text-primary shrink-0 font-mono">۲</span>
            <UserCheck className="w-3.5 h-3.5 text-primary shrink-0" />
            <h4 className="text-xs font-bold text-[var(--color-text)]">ثبت‌نام معتبر دوست شما</h4>
          </div>

          <div className="bg-[var(--color-bg-default)]/60 rounded-xl border border-[var(--color-border)] px-3 py-2.5 flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[11px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 shrink-0 font-mono">۳</span>
            <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <h4 className="text-xs font-bold text-[var(--color-text)]">دریافت پاداش اشتراک رایگان</h4>
          </div>
        </div>
      </div>

      {/* Referral History Section */}
      <div className="bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--color-border)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-primary" />
            <h3 className="text-xs sm:text-sm font-bold text-[var(--color-text)]">
              تاریخچه دعوت‌های شما
            </h3>
          </div>
          <span className="text-xs text-[var(--color-text-muted)]">
            {toPersianDigits(referrals.length)} مورد ثبت‌شده
          </span>
        </div>

        {isHistoryLoading ? (
          <div className="p-4 space-y-2">
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg" />
          </div>
        ) : referrals.length === 0 ? (
          <div className="py-6 px-4 text-center space-y-1.5">
            <div className="w-9 h-9 rounded-full bg-primary/10 text-primary flex items-center justify-center mx-auto">
              <Gift className="w-4 h-4" />
            </div>
            <h4 className="text-xs sm:text-sm font-bold text-[var(--color-text)]">
              هنوز دعوتی ثبت نشده است
            </h4>
            <p className="text-[11px] text-[var(--color-text-muted)] max-w-sm mx-auto">
              با اشتراک‌گذاری لینک دعوت بالا، اولین دعوت خود را ثبت کنید.
            </p>
          </div>
        ) : (
          <div>
            {/* Mobile Cards (< sm) */}
            <div className="block sm:hidden p-4 space-y-3">
              {referrals.map((item) => (
                <div
                  key={`mob-ref-${item.id}`}
                  className="p-3.5 rounded-2xl bg-[var(--color-bg-default)] border border-[var(--color-border)] shadow-xs space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--color-text)]">
                      {item.invitee_display_name || "کاربر جدید"}
                    </span>
                    {item.status === "rewarded" || item.reward_status === "completed" ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                        <Check className="w-3 h-3" />
                        پاداش داده شد
                      </span>
                    ) : item.reward_status === "limit_reached" ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap bg-slate-500/10 text-slate-700 dark:text-slate-300 border border-slate-500/20">
                        سقف ۴ دعوت تکمیل
                      </span>
                    ) : item.reward_status === "abuse_rejected" ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20">
                        رد شده
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                        <Clock className="w-3 h-3" />
                        در حال بررسی
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-xs pt-1 border-t border-[var(--color-border)]">
                    <span className="text-[var(--color-text-muted)]">تاریخ ثبت دعوت:</span>
                    <span className="font-mono text-[var(--color-text-secondary)]">
                      {formatPersianDate(item.created_at || item.createdAt || "")}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--color-text-muted)]">پاداش اشتراک:</span>
                    {(item.reward_amount ?? item.rewardAmount ?? 0) > 0 ? (
                      <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                        +{toPersianDigits(item.reward_amount ?? item.rewardAmount)} روز
                      </span>
                    ) : (
                      <span className="text-[var(--color-text-muted)]">---</span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table (sm+) */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full min-w-[590px] text-start text-xs">
                <thead className="bg-[var(--color-bg-default)] text-[var(--color-text-muted)] border-b border-[var(--color-border)] font-semibold">
                  <tr>
                    <th className="px-4 py-3 text-start whitespace-nowrap">کاربر دعوت‌شده</th>
                    <th className="px-4 py-3 text-start whitespace-nowrap">تاریخ دعوت</th>
                    <th className="px-4 py-3 text-start whitespace-nowrap">وضعیت</th>
                    <th className="px-4 py-3 text-start whitespace-nowrap">پاداش اشتراک</th>
                    <th className="px-4 py-3 text-start whitespace-nowrap">تاریخ اعطا</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {referrals.map((item) => (
                    <tr key={item.id} className="hover:bg-[var(--color-surface-hover)] transition-colors">
                      <td className="px-4 py-3.5 font-medium text-[var(--color-text)]">
                        {item.invitee_display_name || "کاربر جدید"}
                      </td>
                      <td className="px-4 py-3.5 text-[var(--color-text-muted)] font-mono whitespace-nowrap">
                        {formatPersianDate(item.created_at || item.createdAt || "")}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        {item.status === "rewarded" || item.reward_status === "completed" ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                            <Check className="w-3 h-3" />
                            پاداش داده شد
                          </span>
                        ) : item.reward_status === "limit_reached" ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap bg-slate-500/10 text-slate-700 dark:text-slate-300 border border-slate-500/20">
                            سقف ۴ دعوت تکمیل
                          </span>
                        ) : item.reward_status === "abuse_rejected" ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20">
                            رد شده (دستگاه تکراری)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                            <Clock className="w-3 h-3" />
                            در حال بررسی
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 font-semibold text-[var(--color-text)] whitespace-nowrap">
                        {(item.reward_amount ?? item.rewardAmount ?? 0) > 0 ? (
                          <span className="text-emerald-600 dark:text-emerald-400">
                            +{toPersianDigits(item.reward_amount ?? item.rewardAmount)} روز
                          </span>
                        ) : (
                          <span className="text-[var(--color-text-muted)]">---</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-[var(--color-text-muted)] font-mono whitespace-nowrap">
                        {item.rewarded_at || item.rewardedAt
                          ? formatPersianDate(item.rewarded_at || item.rewardedAt || "")
                          : "---"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
export default UserReferralPage;
