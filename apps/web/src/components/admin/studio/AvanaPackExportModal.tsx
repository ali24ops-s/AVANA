import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  Lock,
  Package,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { toPersianDigits } from "@avana/domain";

export type AvanaPackExportMode = "standard" | "protected";

export type AvanaPackSectionKey =
  | "lesson"
  | "flashcard"
  | "quiz"
  | "review_summary"
  | "mind_map";

export interface AvanaPackSectionOption {
  key: AvanaPackSectionKey;
  label: string;
  description: string;
  ready: boolean;
}

export interface AvanaPackExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  documentName: string;
  options: AvanaPackSectionOption[];
  selectedTypes: AvanaPackSectionKey[];
  onToggleType: (key: AvanaPackSectionKey) => void;
  onSelectAllReady: () => void;
  onConfirmExport: () => void;
  isLoadingStatus: boolean;
  isStatusError: boolean;
  statusErrorMessage?: string | null;
  onRetryStatus: () => void;
  isExporting: boolean;
  exportError?: string | null;
  exportMode?: AvanaPackExportMode;
  onChangeExportMode?: (mode: AvanaPackExportMode) => void;
  password?: string;
  onChangePassword?: (value: string) => void;
  confirmPassword?: string;
  onChangeConfirmPassword?: (value: string) => void;
  claimMode?: "assigned" | "first_claim";
  onChangeClaimMode?: (mode: "assigned" | "first_claim") => void;
  ownerUserId?: string;
  onChangeOwnerUserId?: (value: string) => void;
}

export function AvanaPackExportModal({
  isOpen,
  onClose,
  documentName,
  options,
  selectedTypes,
  onToggleType,
  onSelectAllReady,
  onConfirmExport,
  isLoadingStatus,
  isStatusError,
  statusErrorMessage,
  onRetryStatus,
  isExporting,
  exportError,
  exportMode = "standard",
  onChangeExportMode,
  password = "",
  onChangePassword,
  confirmPassword = "",
  onChangeConfirmPassword,
  claimMode = "first_claim",
  onChangeClaimMode,
  ownerUserId = "",
  onChangeOwnerUserId,
}: AvanaPackExportModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isExporting) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, isExporting, onClose]);

  if (!isOpen) return null;

  const readyCount = options.filter((o) => o.ready).length;
  const hasAnyReady = readyCount > 0;
  const isProtectedMode = exportMode === "protected";
  // Password is ONLY required for admin-issued unclaimed first_claim (Protocol B, Format v1).
  // All owner-bound / assigned Protected Packs (Format v2) authenticate solely via Avana account + device keys.
  const requiresPassword =
    isProtectedMode && Boolean(onChangeClaimMode) && claimMode === "first_claim";
  const isPasswordTooShort = requiresPassword && password.length < 8;
  const isPasswordMismatch =
    requiresPassword &&
    confirmPassword.length > 0 &&
    password !== confirmPassword;
  const isProtectedInvalid =
    requiresPassword && (password.length < 8 || password !== confirmPassword);
  const showExportModeOrProtectedSection = Boolean(
    onChangeExportMode || (isProtectedMode && (onChangeClaimMode || requiresPassword)),
  );

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/45 p-0 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] sm:p-4 sm:pt-[calc(1rem+env(safe-area-inset-top,0px))] sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px))] overscroll-contain animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="avana-pack-modal-title"
      dir="rtl"
      data-testid="avana-pack-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isExporting) {
          onClose();
        }
      }}
    >
      <div
        ref={modalRef}
        className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-t-2xl sm:rounded-2xl w-full sm:max-w-lg max-h-[calc(100dvh-0.75rem-env(safe-area-inset-top,0px))] sm:max-h-[min(90dvh,calc(100dvh-2rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)))] flex flex-col shadow-lg overflow-hidden animate-in zoom-in-95 duration-200 font-sans"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 p-4 sm:p-5 border-b border-[var(--color-border)] bg-[var(--color-surface-warm)]/50 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[var(--color-primary-default)]/10 border border-[var(--color-primary-default)]/20 text-[var(--color-primary-default)] flex items-center justify-center shrink-0 mt-0.5">
              <Package className="w-4.5 h-4.5" />
            </div>
            <div className="space-y-1 min-w-0">
              <h3
                id="avana-pack-modal-title"
                className="text-sm sm:text-base font-bold text-[var(--color-text)]"
              >
                ساخت بسته آموزشی AVANA Pack
              </h3>
              <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                محتواهای آموزشی آماده‌شده این منبع را انتخاب کن و در قالب یک بسته یکپارچه دریافت کن.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 -m-2 sm:m-0 sm:p-1.5 inline-flex items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] transition-colors disabled:opacity-40 shrink-0"
            aria-label="بستن"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto overscroll-contain flex-1 min-h-0">
          {/* Source document badge */}
          <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[var(--color-surface-warm)]/60 border border-[var(--color-border)]">
            <FileText className="w-4 h-4 text-[var(--color-primary-default)] shrink-0" />
            <span className="text-xs text-[var(--color-text-muted)] shrink-0">منبع:</span>
            <span
              className="text-xs font-semibold text-[var(--color-text)] truncate"
              dir="ltr"
            >
              {documentName}
            </span>
          </div>

          {/* Loading State */}
          {isLoadingStatus && (
            <div
              data-testid="avana-pack-status-loading"
              className="py-8 flex flex-col items-center justify-center gap-2.5 text-xs text-[var(--color-text-muted)] rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-warm)]/30"
            >
              <Loader2 className="w-5 h-5 animate-spin text-[var(--color-primary-default)]" />
              <span>در حال بررسی وضعیت محتواهای آماده...</span>
            </div>
          )}

          {/* Status Error State */}
          {!isLoadingStatus && isStatusError && (
            <div
              data-testid="avana-pack-status-error"
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 text-xs"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>
                  {statusErrorMessage ||
                    "خطا در دریافت وضعیت محتوای آماده. لطفاً دوباره تلاش کنید."}
                </span>
              </div>
              <button
                type="button"
                onClick={onRetryStatus}
                className="self-end sm:self-auto px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-800 dark:text-rose-200 font-bold flex items-center gap-1.5 transition-colors shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>تلاش مجدد</span>
              </button>
            </div>
          )}

          {/* Empty State */}
          {!isLoadingStatus && !isStatusError && !hasAnyReady && (
            <div
              data-testid="avana-pack-empty-state"
              className="py-7 px-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-warm)]/40 text-center space-y-2"
            >
              <Package className="w-8 h-8 text-[var(--color-text-muted)] opacity-60 mx-auto" />
              <p className="text-xs font-bold text-[var(--color-text)]">
                هنوز محتوای آماده‌ای برای این منبع وجود ندارد
              </p>
              <p className="text-xs text-[var(--color-text-muted)] leading-relaxed max-w-sm mx-auto">
                پس از تولید حداقل یکی از خروجی‌های آموزشی (درسنامه، فلش‌کارت، آزمون، خلاصه مرور یا نقشه ذهنی)، می‌توانید بسته AVANA Pack را دریافت کنید.
              </p>
            </div>
          )}

          {/* Content Selection Cards */}
          {!isLoadingStatus && !isStatusError && hasAnyReady && (
            <div data-testid="avana-pack-selector-panel" className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-[var(--color-text-muted)]">
                  {selectedTypes.length === 0
                    ? "حداقل یک خروجی آماده را انتخاب کنید."
                    : `${toPersianDigits(selectedTypes.length)} از ${toPersianDigits(readyCount)} خروجی آماده انتخاب شده است.`}
                </span>
                <button
                  type="button"
                  onClick={onSelectAllReady}
                  disabled={isExporting}
                  data-testid="avana-pack-select-all"
                  className="text-xs font-bold text-[var(--color-primary-default)] hover:underline disabled:opacity-50"
                >
                  انتخاب همه
                </button>
              </div>

              <div className="space-y-2">
                {options.map((opt) => {
                  const isChecked = selectedTypes.includes(opt.key);
                  return (
                    <label
                      key={opt.key}
                      className={`flex items-start justify-between gap-3 rounded-xl border p-3 transition-colors ${
                        opt.ready
                          ? isChecked
                            ? "border-[var(--color-primary-default)] bg-[var(--color-primary-default)]/5 cursor-pointer"
                            : "border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-primary-default)]/40 cursor-pointer"
                          : "border-[var(--color-border)] bg-[var(--color-surface-warm)]/50 opacity-70 cursor-not-allowed"
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={!opt.ready || isExporting}
                          onChange={() => onToggleType(opt.key)}
                          data-testid={`avana-pack-option-${opt.key}`}
                          className="mt-0.5 accent-[var(--color-primary-default)] shrink-0"
                        />
                        <div className="space-y-0.5 min-w-0">
                          <div
                            className={`text-xs font-bold ${
                              opt.ready
                                ? isChecked
                                  ? "text-[var(--color-primary-default)]"
                                  : "text-[var(--color-text)]"
                                : "text-[var(--color-text-muted)]"
                            }`}
                          >
                            {opt.label}
                          </div>
                          <div className="text-[11px] text-[var(--color-text-muted)] leading-relaxed">
                            {opt.description}
                          </div>
                        </div>
                      </div>

                      {opt.ready ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 shrink-0">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>آماده</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-[var(--color-surface-warm)] text-[var(--color-text-muted)] border border-[var(--color-border)] shrink-0">
                          آماده نیست
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Export Mode & Protected Pack Credentials */}
          {!isLoadingStatus && !isStatusError && hasAnyReady && showExportModeOrProtectedSection && (
            <div className="space-y-3 pt-1 border-t border-[var(--color-border)]">
              {onChangeExportMode ? (
                <>
                  <div className="text-xs font-bold text-[var(--color-text)]">
                    نوع خروجی بسته
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => onChangeExportMode("standard")}
                      data-testid="avana-pack-mode-standard"
                      className={`rounded-xl border p-3 text-right transition-colors ${
                        !isProtectedMode
                          ? "border-[var(--color-primary-default)] bg-[var(--color-primary-default)]/8 text-[var(--color-primary-default)]"
                          : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] hover:border-[var(--color-primary-default)]/40"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-bold">
                        <Package className="w-3.5 h-3.5 shrink-0" />
                        <span>Standard Pack</span>
                      </div>
                      <ul className="text-[11px] text-[var(--color-text-muted)] mt-1.5 space-y-0.5 leading-relaxed list-disc pr-4">
                        <li>خروجی HTML مستقل</li>
                        <li>بدون رمز عبور و بدون محدودیت دستگاه</li>
                        <li>قابل استفاده آفلاین</li>
                        <li>مناسب استفاده شخصی و انتقال آزاد فایل</li>
                      </ul>
                    </button>

                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => onChangeExportMode("protected")}
                      data-testid="avana-pack-mode-protected"
                      className={`rounded-xl border p-3 text-right transition-colors ${
                        isProtectedMode
                          ? "border-[var(--color-primary-default)] bg-[var(--color-primary-default)]/8 text-[var(--color-primary-default)]"
                          : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] hover:border-[var(--color-primary-default)]/40"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-bold">
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>Protected Pack</span>
                      </div>
                      <ul className="text-[11px] text-[var(--color-text-muted)] mt-1.5 space-y-0.5 leading-relaxed list-disc pr-4">
                        <li>خروجی رمزنگاری‌شده متصل به حساب کاربری</li>
                        <li>بدون نیاز به تعیین رمز در حالت مالک مشخص</li>
                        <li>فعالسازی فقط روی یک دستگاه</li>
                        <li>استفاده آفلاین پس از فعالسازی</li>
                      </ul>
                    </button>
                  </div>
                </>
              ) : (
                <div
                  data-testid="avana-pack-protected-badge"
                  className="flex items-center gap-2 text-xs font-bold text-[var(--color-primary-default)]"
                >
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>بسته محافظت‌شده (Protected Pack)</span>
                </div>
              )}

              {isProtectedMode && (
                <div
                  data-testid="avana-pack-protected-fields"
                  className="space-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-warm)]/50 p-3.5"
                >
                  <div className="space-y-1.5 text-[11px] text-[var(--color-text-muted)] leading-relaxed">
                    <div className="flex items-start gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-[var(--color-primary-default)] shrink-0 mt-0.5" />
                      <span>
                        این بسته فقط روی <strong className="text-[var(--color-text)]">یک دستگاه</strong> قابل فعال‌سازی است و به حساب کاربری شما متصل می‌شود. فعال‌سازی اولیه به اینترنت نیاز دارد.
                      </span>
                    </div>
                    <div className="flex items-start gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-[var(--color-primary-default)] shrink-0 mt-0.5" />
                      <span>
                        پس از فعال‌سازی اولیه در Viewer، مطالعه در دفعات بعدی به‌صورت <strong className="text-[var(--color-text)]">Offline Unlock</strong> و بدون نیاز به اینترنت انجام می‌شود.
                      </span>
                    </div>
                    {!requiresPassword && (
                      <div className="pt-1 text-[11px] text-[var(--color-text-sec)] font-medium">
                        این بسته بدون رمز انتخابی کاربر صادر می‌شود و فعال‌سازی آن در مسیر{" "}
                        <span dir="ltr" className="font-mono font-bold">/protected-pack/activate</span>{" "}
                        صرفاً با حساب کاربری آوانا و کلید اختصاصی دستگاه انجام می‌گیرد.
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    {onChangeClaimMode && (
                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-bold text-[var(--color-text)]">
                          نحوه مالکیت بسته
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={isExporting}
                            onClick={() => onChangeClaimMode("first_claim")}
                            data-testid="avana-pack-claim-first"
                            className={`rounded-lg border px-2.5 py-2 text-[11px] font-bold text-right transition-colors ${
                              claimMode === "first_claim"
                                ? "border-[var(--color-primary-default)] bg-[var(--color-primary-default)]/10 text-[var(--color-primary-default)]"
                                : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
                            }`}
                          >
                            اولین فعال‌سازی معتبر (First Claim)
                          </button>
                          <button
                            type="button"
                            disabled={isExporting}
                            onClick={() => onChangeClaimMode("assigned")}
                            data-testid="avana-pack-claim-assigned"
                            className={`rounded-lg border px-2.5 py-2 text-[11px] font-bold text-right transition-colors ${
                              claimMode === "assigned"
                                ? "border-[var(--color-primary-default)] bg-[var(--color-primary-default)]/10 text-[var(--color-primary-default)]"
                                : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
                            }`}
                          >
                            تخصیص به کاربر مشخص (Assigned)
                          </button>
                        </div>
                        {claimMode === "assigned" && onChangeOwnerUserId && (
                          <input
                            type="text"
                            dir="ltr"
                            value={ownerUserId}
                            onChange={(e) => onChangeOwnerUserId(e.target.value)}
                            disabled={isExporting}
                            placeholder="شناسه کاربر مالک (UUID)..."
                            data-testid="avana-pack-owner-user-id"
                            className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-base md:text-xs text-[var(--color-text)]"
                          />
                        )}
                      </div>
                    )}

                    {requiresPassword && (
                      <>
                        <div>
                          <label className="block text-[11px] font-bold text-[var(--color-text)] mb-1">
                            رمز فعال‌سازی بسته (حداقل ۸ کاراکتر)
                          </label>
                          <input
                            type="password"
                            value={password}
                            onChange={(e) => onChangePassword?.(e.target.value)}
                            disabled={isExporting}
                            autoComplete="off"
                            data-1p-ignore
                            data-lpignore="true"
                            placeholder="رمز اختصاصی بسته را وارد کنید..."
                            data-testid="avana-pack-password-input"
                            className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-base md:text-xs text-[var(--color-text)]"
                          />
                          {password.length > 0 && isPasswordTooShort && (
                            <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                              رمز عبور باید حداقل {toPersianDigits(8)} کاراکتر باشد.
                            </p>
                          )}
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-[var(--color-text)] mb-1">
                            تأیید مجدد رمز فعال‌سازی
                          </label>
                          <input
                            type="password"
                            value={confirmPassword}
                            onChange={(e) => onChangeConfirmPassword?.(e.target.value)}
                            disabled={isExporting}
                            autoComplete="off"
                            data-1p-ignore
                            data-lpignore="true"
                            placeholder="رمز فعال‌سازی را دوباره وارد کنید..."
                            data-testid="avana-pack-confirm-password-input"
                            className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-base md:text-xs text-[var(--color-text)]"
                          />
                          {isPasswordMismatch && (
                            <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                              رمز عبور و تکرار آن یکسان نیستند.
                            </p>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Export Error */}
          {exportError && (
            <div
              data-testid="avana-pack-export-error"
              className="text-xs text-rose-700 dark:text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-xl p-3 flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{exportError}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3 p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:p-5 border-t border-[var(--color-border)] bg-[var(--color-surface-warm)]/40 shrink-0">
          <button
            type="button"
            onClick={onConfirmExport}
            disabled={
              isLoadingStatus ||
              isStatusError ||
              !hasAnyReady ||
              selectedTypes.length === 0 ||
              isProtectedInvalid ||
              isExporting
            }
            data-testid="avana-pack-confirm-export"
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-4 sm:px-5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 bg-[var(--color-primary-default)] hover:bg-[var(--color-primary-hover)] active:bg-[var(--color-primary-active)] text-white shadow-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isExporting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>در حال آماده‌سازی بسته...</span>
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {isProtectedMode
                    ? "صدور و دریافت Protected Pack"
                    : "دریافت AVANA Pack"}
                </span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            data-testid="avana-pack-cancel-button"
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-4 py-2.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] text-xs font-bold text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            انصراف
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
