import { useState } from "react";
import { useParams, Link } from "react-router-dom";
import {
  ArrowRight,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
  AlertTriangle,
  BookOpen,
  ExternalLink,
  History,
  Stethoscope,
  GitBranch,
  Clock,
  CheckCircle2,
} from "lucide-react";
import { toPersianDigits } from "@avana/domain";
import { PageHeader, Button, Alert, Card, LoadingState } from "../../components/ui/index.js";
import { AdminStatusBadge } from "../../components/admin/AdminUI.js";
import { AggregateTypeBadge } from "../../components/pocket/AggregateTypeBadge.js";
import { sanitizePocketDisplayText } from "../../components/pocket/pocketFormatters.js";
import { ClinicalReviewerBanner } from "../../components/pocket/ClinicalReviewerBanner.js";
import {
  ClinicalVerificationModal,
  type ClinicalVerificationModalMode,
} from "../../components/pocket/ClinicalVerificationModals.js";
import { ResolveConflictModal } from "../../components/admin/pocket/ResolveConflictModal.js";
import { usePocketReviewerAssertionDetail } from "../../hooks/usePocketAssertions.js";
import { usePocketVerifications } from "../../hooks/usePocketVerifications.js";
import { usePocketPermissions } from "../../hooks/usePocketPermissions.js";
import type { PocketAdminAssertionConflictItem } from "../../lib/api/pocket.js";
import { formatPersianExamDateTime } from "../../utils/date.js";

const WORKFLOW_STATUS_LABELS: Record<string, string> = {
  draft: "پیش‌نویس",
  in_review: "در انتظار بازبینی",
  reviewed: "بازبینی‌شده (آماده داوری)",
  verified: "تأییدشده بالینی",
  published: "منتشرشده",
  superseded: "منسوخ‌شده",
  retired: "بازنشسته",
};

const WORKFLOW_STATUS_COLOR_MAP: Record<string, string> = {
  "بازبینی‌شده (آماده داوری)": "text-sky-600 dark:text-sky-300 bg-sky-500/10 border-sky-500/20",
  "تأییدشده بالینی": "text-teal-600 dark:text-teal-300 bg-teal-500/10 border-teal-500/20",
  منتشرشده: "text-emerald-600 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/20",
};

const BLOCK_REASON_LABELS: Record<string, string> = {
  no_verifications: "هنوز رأی داوری بالینی ثبت نشده است",
  quorum_not_met: "حدنصاب (Quorum) داوری بالینی تکمیل نشده است",
  active_disagreement: "مخالفت فعال داور بالینی ثبت شده است",
  unresolved_clinical_conflict: "تعارض بالینی حل‌نشده وجود دارد",
  active_safety_override: "Safety Override فعال روی گزاره یا موجودیت اعمال شده است",
  all_approvals_invalidated: "تمامی تأییدهای قبلی به دلیل انقضا یا تعلیق اعتبارنامه نامعتبر شده‌اند",
};

const AUDIT_ACTION_LABELS: Record<string, string> = {
  submitted_for_review: "ارسال برای بازبینی",
  review_approved: "تأیید بازبینی اولیه",
  review_rejected: "رد در بازبینی اولیه",
  review_changes_requested: "درخواست اصلاح",
  review_withdrawn: "انصراف از بازبینی",
  clinical_verified: "تأیید بالینی (Verification)",
  clinical_verification_rejected: "رد در داوری بالینی",
  published: "انتشار رسمی",
  superseded: "منسوخ‌شدن با نسخه جدید",
};

function isSafeExternalUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function PocketReviewerAssertionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const {
    canVerify,
    canManageReviewers,
    activeCredential,
    isLoading: isPermLoading,
  } = usePocketPermissions();
  const [modalMode, setModalMode] = useState<ClinicalVerificationModalMode | null>(null);
  const [resolveConflictTarget, setResolveConflictTarget] =
    useState<PocketAdminAssertionConflictItem | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const {
    data,
    isLoading,
    isError,
    error,
    isFetching,
    refetch,
  } = usePocketReviewerAssertionDetail(id, {
    enabled: !isPermLoading && canVerify,
  });

  const {
    data: verificationsData,
    isLoading: isVerificationsLoading,
    refetch: refetchVerifications,
  } = usePocketVerifications(id, {
    enabled: !isPermLoading && canVerify,
  });

  if (isPermLoading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16 flex justify-center" dir="rtl">
        <LoadingState message="در حال بررسی اعتبارنامه داوری بالینی..." />
      </div>
    );
  }

  if (!canVerify) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 space-y-4" dir="rtl">
        <Alert variant="error" title="دسترسی محدود">
          <div className="flex items-start gap-2.5 text-sm leading-relaxed">
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
            <span>
              ثبت رأی بالینی و مشاهده جزئیات داوری فقط برای داوران دارای اعتبارنامه بالینی فعال
              و معتبر مجاز است.
            </span>
          </div>
        </Alert>
        <div>
          <Link
            to="/pocket"
            className="inline-flex items-center px-4 py-2 rounded-xl text-xs font-semibold bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text)] hover:bg-[var(--color-surface-warm)]"
          >
            بازگشت به AVANA Pocket
          </Link>
        </div>
      </div>
    );
  }

  const errorMessage =
    error instanceof Error ? error.message : "خطا در دریافت جزئیات Assertion برای داوری";

  const canVoteOnStatus =
    data &&
    (data.assertion.status === "reviewed" ||
      data.assertion.status === "verified" ||
      data.assertion.status === "published");

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6" dir="rtl">
      <PageHeader
        title="بررسی و داوری بالینی Assertion"
        badge={{
          text: activeCredential?.specialty || "میز کار داور بالینی",
          icon: <Stethoscope className="w-3.5 h-3.5" />,
        }}
        description="بررسی مستندات علمی، منابع، وضعیت Resolver و ثبت رأی مستقل بالینی"
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <Link
              to="/pocket/reviewer-workbench"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] text-xs font-semibold bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text)] hover:bg-[var(--color-surface-warm)]"
            >
              <ArrowRight className="w-4 h-4" />
              <span>بازگشت به صف داوری</span>
            </Link>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void refetch();
                void refetchVerifications();
              }}
              disabled={isFetching}
            >
              <RefreshCw className={`w-4 h-4 ${isFetching ? "animate-spin" : ""}`} />
              <span>به‌روزرسانی</span>
            </Button>
          </div>
        }
      />

      <ClinicalReviewerBanner credential={activeCredential} />

      {isLoading ? (
        <div className="py-16 flex justify-center">
          <LoadingState message="در حال دریافت جزئیات علمی Assertion..." />
        </div>
      ) : isError ? (
        <Alert variant="error" title="خطا در دریافت اطلاعات">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm">
            <span>{errorMessage}</span>
            <Button variant="secondary" size="sm" onClick={() => void refetch()}>
              <RefreshCw className="w-4 h-4" />
              <span>تلاش مجدد</span>
            </Button>
          </div>
        </Alert>
      ) : !data ? null : (
        <div className="space-y-6">
          {successBanner && (
            <Alert variant="success" title="ثبت موفق">
              <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                <span>{successBanner}</span>
                <button
                  type="button"
                  onClick={() => setSuccessBanner(null)}
                  className="underline text-xs cursor-pointer"
                >
                  بستن
                </button>
              </div>
            </Alert>
          )}

          {/* پنل عملیات داوری بالینی */}
          {canVoteOnStatus && (
            <Card className="p-4 sm:p-5 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-sm font-bold text-[var(--color-text)]">
                    ثبت تصمیم داوری بالینی
                  </h2>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    {data.myLatestVote
                      ? `آخرین رأی ثبت‌شده شما: ${
                          data.myLatestVote.verificationAction === "clinical_verified"
                            ? "تأیید بالینی"
                            : "رد بالینی"
                        } (${toPersianDigits(formatPersianExamDateTime(data.myLatestVote.verifiedAt))})`
                      : "هنوز رأی بالینی از طرف شما برای این نسخه ثبت نشده است."}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setModalMode("verify")}
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>ثبت تأیید بالینی</span>
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => setModalMode("reject_verification")}
                  >
                    <XCircle className="w-4 h-4" />
                    <span>ثبت رد بالینی</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setModalMode("conflict")}
                  >
                    <AlertTriangle className="w-4 h-4" />
                    <span>ثبت Conflict</span>
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {/* اطلاعات اصلی Assertion */}
          <Card className="p-5 sm:p-6 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border)] pb-4">
              <div>
                <span className="font-mono text-sm font-bold text-[var(--color-text)]" dir="ltr">
                  {data.assertion.assertionKey}
                </span>
                <p className="text-xs text-[var(--color-text-muted)] mt-1">
                  موجودیت مرتبط: {data.assertion.aggregateTitleFa || data.assertion.aggregateTitleEn || data.assertion.aggregateId}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <AggregateTypeBadge type={data.assertion.aggregateType} size="sm" />
                <AdminStatusBadge
                  status={WORKFLOW_STATUS_LABELS[data.assertion.status] ?? data.assertion.status}
                  colorMap={WORKFLOW_STATUS_COLOR_MAP}
                />
              </div>
            </div>

            <p className="text-sm sm:text-base text-[var(--color-text)] leading-relaxed bg-[var(--color-surface-warm)]/40 p-4 rounded-xl border border-[var(--color-border)]">
              {sanitizePocketDisplayText(data.assertion.statementText)}
            </p>
          </Card>

          {/* وضعیت Resolver و Quorum */}
          <Card className="p-5 sm:p-6 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-bold text-[var(--color-text)]">
                وضعیت اعتبارسنجی بالینی (Resolver)
              </h2>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                  data.clinicalSummary.isClinicallyVerified
                    ? "text-emerald-600 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/20"
                    : "text-amber-600 dark:text-amber-300 bg-amber-500/10 border-amber-500/20"
                }`}
              >
                {data.clinicalSummary.isClinicallyVerified
                  ? "معتبر بالینی (تأیید Resolver)"
                  : "در انتظار تکمیل اعتبارسنجی"}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[var(--color-surface-warm)]/40 border border-[var(--color-border)]">
                <span className="text-[var(--color-text-muted)] block mb-1">تأییدهای معتبر / موردنیاز</span>
                <span className="text-base font-black text-[var(--color-text)]">
                  {toPersianDigits(data.clinicalSummary.validApprovalCount)} از{" "}
                  {toPersianDigits(data.clinicalSummary.requiredApprovals)}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-[var(--color-surface-warm)]/40 border border-[var(--color-border)]">
                <span className="text-[var(--color-text-muted)] block mb-1">رأی‌های رد معتبر</span>
                <span className="text-base font-black text-[var(--color-text)]">
                  {toPersianDigits(data.clinicalSummary.validRejectionCount)}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-[var(--color-surface-warm)]/40 border border-[var(--color-border)]">
                <span className="text-[var(--color-text-muted)] block mb-1">وضعیت Quorum</span>
                <span className="font-bold text-[var(--color-text)]">
                  {data.clinicalSummary.quorumSatisfied ? "تکمیل‌شده" : "در انتظار تکمیل"}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-[var(--color-surface-warm)]/40 border border-[var(--color-border)]">
                <span className="text-[var(--color-text-muted)] block mb-1">Conflict فعال</span>
                <span className="font-bold text-[var(--color-text)]">
                  {data.clinicalSummary.hasActiveConflict ? "دارد" : "ندارد"}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-[var(--color-surface-warm)]/40 border border-[var(--color-border)]">
                <span className="text-[var(--color-text-muted)] block mb-1">Safety Override</span>
                <span className="font-bold text-[var(--color-text)]">
                  {data.clinicalSummary.hasActiveSafetyOverride ? "فعال (مسدود)" : "غیرفعال"}
                </span>
              </div>
            </div>

            {data.clinicalSummary.verificationBlockReasons.length > 0 && (
              <div className="p-3.5 rounded-xl border border-amber-500/20 bg-amber-500/5 space-y-1.5">
                <h3 className="text-xs font-bold text-amber-700 dark:text-amber-300">
                  موانع اعتبارسنجی Resolver:
                </h3>
                <ul className="list-disc list-inside text-xs text-[var(--color-text)] space-y-1">
                  {data.clinicalSummary.verificationBlockReasons.map((reason) => (
                    <li key={reason}>{BLOCK_REASON_LABELS[reason] ?? reason}</li>
                  ))}
                </ul>
              </div>
            )}

            {data.conflicts.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-bold text-[var(--color-text)]">
                  تعارض‌های ثبت‌شده ({toPersianDigits(data.conflicts.length)})
                </h3>
                {data.conflicts.map((conf) => (
                  <div
                    key={conf.id}
                    className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                      conf.status === "active_discrepancy"
                        ? "border-rose-500/20 bg-rose-500/5"
                        : "border-[var(--color-border)] bg-[var(--color-surface-warm)]/40"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[var(--color-text)]">{conf.conflictSubject}</span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-[var(--color-text-muted)]">
                          {conf.status === "active_discrepancy"
                            ? "تعارض فعال"
                            : conf.status === "resolved"
                              ? "حل‌شده (نیازمند تأیید مجدد)"
                              : "ردشده / بی‌موضوع"}
                        </span>
                        {canManageReviewers && conf.status === "active_discrepancy" && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setResolveConflictTarget(conf)}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>تعیین تکلیف تعارض</span>
                          </Button>
                        )}
                      </div>
                    </div>
                    {conf.discrepancyDescription && (
                      <p className="text-[var(--color-text)]">{sanitizePocketDisplayText(conf.discrepancyDescription)}</p>
                    )}
                    {conf.resolutionNotes && (
                      <p className="text-[var(--color-text-muted)] pt-1 border-t border-[var(--color-border)]/60">
                        توضیحات بررسی: {sanitizePocketDisplayText(conf.resolutionNotes)}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* رأی‌های بالینی ثبت‌شده (Append-Only، بدون افشای هویت داور) */}
          <Card className="p-5 sm:p-6 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl space-y-3">
            <h2 className="text-sm font-bold text-[var(--color-text)] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--color-primary-default)]" />
              <span>
                تاریخچه رأی‌های بالینی ({toPersianDigits(verificationsData?.verifications.length ?? 0)})
              </span>
            </h2>
            {isVerificationsLoading ? (
              <p className="text-xs text-[var(--color-text-muted)]">در حال بارگذاری رأی‌های بالینی...</p>
            ) : !verificationsData || verificationsData.verifications.length === 0 ? (
              <p className="text-xs text-[var(--color-text-muted)]">
                هنوز رأی بالینی برای این نسخه ثبت نشده است.
              </p>
            ) : (
              <div className="space-y-2.5">
                {verificationsData.verifications.map((v) => {
                  const isApproved = v.verificationAction === "clinical_verified";
                  return (
                    <div
                      key={v.id}
                      className="p-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-warm)]/30 text-xs space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                              isApproved
                                ? "text-emerald-600 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/20"
                                : "text-rose-600 dark:text-rose-300 bg-rose-500/10 border-rose-500/20"
                            }`}
                          >
                            {isApproved ? "تأیید بالینی" : "رد بالینی"}
                          </span>
                          {v.parentVerificationId && (
                            <span className="text-[11px] text-[var(--color-text-muted)]">
                              رأی تکمیلی در زنجیره (Append-Only)
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-[var(--color-text-muted)] flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {toPersianDigits(formatPersianExamDateTime(v.verifiedAt))}
                        </span>
                      </div>
                      {v.clinicalReviewNotes && (
                        <p className="text-[var(--color-text)] leading-relaxed bg-[var(--color-surface)] p-2.5 rounded-lg border border-[var(--color-border)]">
                          {sanitizePocketDisplayText(v.clinicalReviewNotes)}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* منابع، تاریخچه اقدامات و نسخه‌ها */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 sm:p-6 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl space-y-3">
              <h2 className="text-sm font-bold text-[var(--color-text)] flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[var(--color-primary-default)]" />
                <span>منابع و استنادات ({toPersianDigits(data.citations.length)})</span>
              </h2>
              {data.citations.length === 0 ? (
                <p className="text-xs text-[var(--color-text-muted)]">منبعی ثبت نشده است.</p>
              ) : (
                data.citations.map((cit) => (
                  <div
                    key={cit.id}
                    className="p-3 rounded-xl border border-[var(--color-border)] text-xs space-y-1"
                  >
                    <div className="font-bold text-[var(--color-text)]">{sanitizePocketDisplayText(cit.sourceTitle)}</div>
                    <div className="text-[var(--color-text-muted)]">
                      {sanitizePocketDisplayText(cit.publisher)} · {sanitizePocketDisplayText(cit.locationReference)}
                    </div>
                    {isSafeExternalUrl(cit.canonicalUrl) && (
                      <a
                        href={cit.canonicalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--color-primary-default)] hover:underline"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>مشاهده منبع</span>
                      </a>
                    )}
                  </div>
                ))
              )}
            </Card>

            <Card className="p-5 sm:p-6 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl space-y-3">
              <h2 className="text-sm font-bold text-[var(--color-text)] flex items-center gap-2">
                <History className="w-4 h-4 text-[var(--color-primary-default)]" />
                <span>تاریخچه اقدامات و Audit Log ({toPersianDigits(data.history.length)})</span>
              </h2>
              {data.history.length === 0 ? (
                <p className="text-xs text-[var(--color-text-muted)]">رویدادی ثبت نشده است.</p>
              ) : (
                data.history.map((ev) => (
                  <div
                    key={ev.id}
                    className="p-3 rounded-xl border border-[var(--color-border)] text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[var(--color-text)]">
                        {AUDIT_ACTION_LABELS[ev.action] ?? ev.action}
                      </span>
                      <span className="text-[11px] text-[var(--color-text-muted)]">
                        {toPersianDigits(formatPersianExamDateTime(ev.createdAt))}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--color-text-muted)]">
                      تغییر وضعیت:{" "}
                      <span className="font-mono">
                        {ev.previousStatus ?? "—"} ← {ev.newStatus}
                      </span>
                    </div>
                    {ev.clinicalNotes && (
                      <p className="text-[var(--color-text)] bg-[var(--color-surface-warm)]/40 p-2 rounded-lg">
                        {sanitizePocketDisplayText(ev.clinicalNotes)}
                      </p>
                    )}
                  </div>
                ))
              )}
            </Card>
          </div>

          {data.versions.length > 0 && (
            <Card className="p-5 sm:p-6 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl space-y-3">
              <h2 className="text-sm font-bold text-[var(--color-text)] flex items-center gap-2">
                <GitBranch className="w-4 h-4 text-[var(--color-primary-default)]" />
                <span>نسخه‌های Assertion ({toPersianDigits(data.versions.length)})</span>
              </h2>
              <div className="space-y-2">
                {data.versions.map((ver) => {
                  const isCurrent = ver.id === data.assertion.id;
                  return (
                    <div
                      key={ver.id}
                      className={`p-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                        isCurrent
                          ? "border-[var(--color-primary-default)] bg-[var(--color-primary-default)]/5"
                          : "border-[var(--color-border)] bg-[var(--color-surface-warm)]/30"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[var(--color-text)]">
                          نسخه {toPersianDigits(ver.versionNumber)}
                        </span>
                        {isCurrent && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-[var(--color-primary-default)] text-[var(--color-primary-contrast)]">
                            نسخه جاری
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <AdminStatusBadge
                          status={WORKFLOW_STATUS_LABELS[ver.status] ?? ver.status}
                          colorMap={WORKFLOW_STATUS_COLOR_MAP}
                        />
                        {!isCurrent && (
                          <Link
                            to={`/pocket/reviewer-workbench/${ver.id}`}
                            className="text-xs font-semibold text-[var(--color-primary-default)] hover:underline"
                          >
                            مشاهده
                          </Link>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}
        </div>
      )}

      {data && (
        <>
          <ClinicalVerificationModal
            assertionId={data.assertion.id}
            assertionKey={data.assertion.assertionKey}
            parentVerificationId={data.myLatestVote?.id ?? null}
            mode={modalMode}
            onClose={() => setModalMode(null)}
            onSuccess={(msg) => {
              setSuccessBanner(msg);
              void refetch();
              void refetchVerifications();
            }}
          />
          <ResolveConflictModal
            conflict={resolveConflictTarget}
            onClose={() => setResolveConflictTarget(null)}
            onSuccess={(outcome) => {
              setSuccessBanner(
                outcome === "resolved"
                  ? "تعارض با وضعیت «حل‌شده» ثبت شد؛ تأمین مجدد Quorum بالینی برای اعتبارسنجی الزامی است."
                  : "تعارض با وضعیت «ردشده / بی‌موضوع» ثبت شد.",
              );
              void refetch();
              void refetchVerifications();
            }}
          />
        </>
      )}
    </div>
  );
}
