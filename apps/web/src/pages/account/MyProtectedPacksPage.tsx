import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeftRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  X,
} from "lucide-react";
import { toPersianDigits } from "@avana/domain";
import { createApiClient, getApiBaseUrl } from "../../lib/api/client.js";
import {
  createProtectedPackApi,
  type MyProtectedPackLicensesResponse,
} from "../../lib/api/protected-packs.js";

type UserLicenseItem = MyProtectedPackLicensesResponse["licenses"][number];

function mapUserErrorToPersian(err: unknown): string {
  const apiLike =
    err && typeof err === "object"
      ? (err as { code?: unknown; statusCode?: unknown; status?: unknown; message?: unknown })
      : null;
  const status =
    typeof apiLike?.statusCode === "number"
      ? apiLike.statusCode
      : typeof apiLike?.status === "number"
        ? apiLike.status
        : undefined;
  const code = typeof apiLike?.code === "string" ? apiLike.code : "";
  const raw = err instanceof Error ? err.message : typeof apiLike?.message === "string" ? apiLike.message : "";
  const lower = raw.toLowerCase();

  if (status === 401 || code === "unauthorized") {
    return "نشست کاربری شما منقضی شده است. لطفاً دوباره وارد حساب کاربری شوید.";
  }
  if (lower.includes("سقف انتقال")) {
    return "سقف انتقال خودکار لایسنس (۲ بار) به پایان رسیده است. لطفاً با پشتیبانی یا مدیر سازمان تماس بگیرید.";
  }
  if (status === 403 || code === "forbidden") {
    return "شما مجوز انجام این عملیات روی این بسته را ندارید.";
  }
  if (status === 409 || code === "conflict") {
    return "این بسته هم‌اکنون روی دستگاه دیگری فعال است.";
  }
  if (status === 429 || code === "too_many_requests") {
    return "تعداد درخواست‌ها بیش از حد مجاز بوده است. لطفاً کمی بعد دوباره تلاش کنید.";
  }
  if (lower.includes("revoked") || lower.includes("لغو")) {
    return "این لایسنس به‌صورت دائمی لغو شده و قابل انتقال یا استفاده نیست.";
  }
  return raw || "خطایی در ارتباط با سرور رخ داد. لطفاً دوباره تلاش کنید.";
}

function formatDateFa(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("fa-IR", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function MyProtectedPacksPage() {
  const api = useMemo(
    () => createProtectedPackApi(createApiClient({ baseUrl: getApiBaseUrl() })),
    [],
  );

  const [licenses, setLicenses] = useState<UserLicenseItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [refreshingLicenseId, setRefreshingLicenseId] = useState<string | null>(null);

  const [transferTarget, setTransferTarget] = useState<UserLicenseItem | null>(null);
  const [transferReason, setTransferReason] = useState("");
  const [modalError, setModalError] = useState<string | null>(null);
  const [isTransferring, setIsTransferring] = useState(false);
  const isTransferringRef = useRef(false);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);

  const closeTransferModal = useCallback(() => {
    if (isTransferringRef.current) return;
    setTransferTarget(null);
    setTransferReason("");
    setModalError(null);
    lastTriggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!transferTarget) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeTransferModal();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [closeTransferModal, transferTarget]);

  const loadLicenses = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.listMyLicenses();
      setLicenses(res.licenses ?? []);
    } catch (err: unknown) {
      setErrorMsg(mapUserErrorToPersian(err));
    } finally {
      setIsLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadLicenses();
  }, [loadLicenses]);

  const handleRefreshGrant = async (licenseId: string) => {
    if (refreshingLicenseId) return;
    setRefreshingLicenseId(licenseId);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await api.refreshLicenseGrant(licenseId);
      setSuccessMsg(
        res.subscriptionExtended
          ? "اعتبار اشتراک و مجوز شما با موفقیت تمدید شد."
          : "وضعیت مجوز آنلاین بررسی و به‌روزرسانی شد.",
      );
      await loadLicenses();
    } catch (err: unknown) {
      setErrorMsg(mapUserErrorToPersian(err));
    } finally {
      setRefreshingLicenseId(null);
    }
  };

  const handleConfirmTransfer = async () => {
    if (!transferTarget || isTransferring || isTransferringRef.current) return;
    isTransferringRef.current = true;
    setIsTransferring(true);
    setModalError(null);
    setSuccessMsg(null);
    try {
      await api.transferOwnLicense(
        transferTarget.id,
        transferReason.trim() || "انتقال خودسرویس توسط کاربر",
      );
      setSuccessMsg(
        "انتقال لایسنس با موفقیت انجام شد. دستگاه قبلی غیرفعال شد و می‌توانید بسته را روی دستگاه جدید فعال کنید.",
      );
      isTransferringRef.current = false;
      setTransferTarget(null);
      setTransferReason("");
      lastTriggerRef.current?.focus();
      await loadLicenses();
    } catch (err: unknown) {
      setModalError(mapUserErrorToPersian(err));
    } finally {
      isTransferringRef.current = false;
      setIsTransferring(false);
    }
  };

  return (
    <div dir="rtl" className="w-full max-w-4xl mx-auto py-4 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] px-1 sm:px-2 space-y-5 font-sans text-[#1a2226]">
      <div className="space-y-5">
        <header className="rounded-2xl border border-[#E2E7EA] bg-white p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#008080]/10 text-[#008080] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-extrabold text-[#006666]">
                بسته‌های محافظت‌شده من
              </h1>
              <p className="text-xs text-[#5B6268]">
                مدیریت لایسنس، وضعیت دستگاه فعال و انتقال بسته‌های AVANA Pack
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadLicenses()}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E7EA] bg-white px-3.5 py-2 text-xs font-bold text-[#3d4f55] hover:border-[#008080] hover:text-[#006666] transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
            <span>بروزرسانی</span>
          </button>
        </header>

        {successMsg && (
          <div
            role="status"
            data-testid="my-packs-success"
            className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs sm:text-sm text-emerald-800 flex items-start gap-2.5"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            data-testid="my-packs-error"
            className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs sm:text-sm text-rose-800 flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        {isLoading ? (
          <div
            data-testid="my-packs-loading"
            className="rounded-2xl border border-[#E2E7EA] bg-white p-10 flex flex-col items-center justify-center gap-2.5 text-xs sm:text-sm text-[#5B6268]"
          >
            <Loader2 className="w-6 h-6 animate-spin text-[#008080]" />
            <span>در حال دریافت فهرست بسته‌های شما...</span>
          </div>
        ) : licenses.length === 0 ? (
          <div
            data-testid="my-packs-empty"
            className="rounded-2xl border border-[#E2E7EA] bg-white p-10 text-center space-y-2.5"
          >
            <ShieldAlert className="w-9 h-9 text-[#5B6268] opacity-60 mx-auto" />
            <h2 className="text-sm font-bold text-[#1a2226]">
              هنوز بسته محافظت‌شده‌ای برای حساب شما ثبت نشده است
            </h2>
            <p className="text-xs text-[#5B6268] max-w-md mx-auto leading-relaxed">
              پس از دریافت فایل بسته محافظت‌شده از آوانا، از صفحه فعال‌سازی آن را روی دستگاه خود فعال کنید.
            </p>
            <div className="pt-2">
              <Link
                to="/protected-pack/activate"
                className="inline-flex items-center gap-2 rounded-xl bg-[#008080] hover:bg-[#006666] text-white px-4 py-2 text-xs font-bold transition-colors"
              >
                <span>فعال‌سازی بسته جدید</span>
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-3" data-testid="my-packs-list">
            {licenses.map((item) => {
              const isRevoked = item.status === "revoked";
              const isActive = item.status === "active";
              const isExpanded = expandedId === item.id;
              const isSubscription = item.accessType === "subscription";
              const isSubExpired = Boolean(
                isSubscription &&
                  item.expiresAt &&
                  Date.parse(item.expiresAt) <= Date.now(),
              );
              const canTransfer = isActive && item.transfersRemaining > 0 && !isSubExpired;

              return (
                <article
                  key={item.id}
                  data-testid={`my-pack-card-${item.id}`}
                  className="rounded-2xl border border-[#E2E7EA] bg-white p-5 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-extrabold text-[#1a2226] truncate text-left [unicode-bidi:isolate] max-w-full" dir="ltr">
                          {item.packId}
                        </h2>
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                            isActive
                              ? "bg-[#e4f4ec] text-[#3d8f6e]"
                              : isRevoked
                                ? "bg-[#fde8e8] text-[#b84c4c]"
                                : "bg-[#fdf2e4] text-[#c2853f]"
                          }`}
                        >
                          {isActive ? "فعال" : isRevoked ? "لغوشده دائمی" : "معلق"}
                        </span>
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#F7F9FA] border border-[#E2E7EA] text-[#5B6268]">
                          {item.claimMode === "first_claim" ? "First Claim" : "تخصیص‌یافته"}
                        </span>
                        <span
                          data-testid={`my-pack-access-type-${item.id}`}
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                            isSubscription
                              ? isSubExpired
                                ? "bg-rose-100 text-rose-800"
                                : "bg-[#f0fafa] border border-[#008080]/30 text-[#006666]"
                              : "bg-emerald-50 border border-emerald-200 text-emerald-800"
                          }`}
                        >
                          {isSubscription
                            ? isSubExpired
                              ? "اشتراکی (منقضی‌شده)"
                              : "اشتراکی"
                            : "دائمی"}
                        </span>
                      </div>

                      {isSubscription && (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#5B6268]">
                          <span>
                            انقضای مجوز:{" "}
                            <strong className={isSubExpired ? "text-rose-700" : "text-[#1a2226]"}>
                              {formatDateFa(item.expiresAt)}
                            </strong>
                          </span>
                          <span>
                            آخرین Check-in:{" "}
                            <strong className="text-[#1a2226]">
                              {formatDateFa(item.lastValidatedAt)}
                            </strong>
                          </span>
                          <span>
                            (نیازمند اتصال هر {toPersianDigits(30)} روز)
                          </span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#5B6268]">
                        <span className="inline-flex items-start gap-1">
                          <Smartphone className="w-3.5 h-3.5 text-[#008080] shrink-0 mt-0.5" />
                          {item.activeDevice ? (
                            <span>
                              دستگاه فعال:{" "}
                              <bdi dir="ltr" className="font-bold text-[#1a2226]">
                                {item.activeDevice.deviceLabel || "مرورگر ثبت‌شده"}
                              </bdi>{" "}
                              <span className="whitespace-nowrap inline-block" dir="rtl">
                                ({formatDateFa(item.activeDevice.activatedAt)})
                              </span>
                            </span>
                          ) : (
                            <span>بدون دستگاه فعال</span>
                          )}
                        </span>
                        <span>
                          انتقال باقی‌مانده:{" "}
                          <strong className="text-[#1a2226]">
                            {toPersianDigits(item.transfersRemaining)} از {toPersianDigits(item.transfersUsed + item.transfersRemaining)}
                          </strong>
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
                      {isActive && item.activeDevice && (
                        <Link
                          to={`/pack-viewer?licenseId=${encodeURIComponent(item.id)}`}
                          className="col-span-2 sm:col-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#008080] hover:bg-[#006666] text-white px-3.5 py-2.5 sm:py-2 min-h-[40px] sm:min-h-0 text-xs font-bold transition-colors whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          <span>باز کردن بسته</span>
                        </Link>
                      )}

                      {isActive && isSubscription && (
                        <button
                          type="button"
                          disabled={refreshingLicenseId === item.id}
                          onClick={() => void handleRefreshGrant(item.id)}
                          data-testid={`my-pack-refresh-grant-btn-${item.id}`}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#008080]/35 bg-[#f0fafa] px-3 py-2.5 sm:py-2 min-h-[40px] sm:min-h-0 text-xs font-bold text-[#006666] hover:bg-[#e0f2f2] disabled:opacity-50 transition-colors whitespace-nowrap"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 shrink-0 ${
                              refreshingLicenseId === item.id ? "animate-spin" : ""
                            }`}
                          />
                          <span>بررسی اعتبار</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={!canTransfer}
                        onClick={(e) => {
                          lastTriggerRef.current = e.currentTarget;
                          setModalError(null);
                          setTransferTarget(item);
                          setTransferReason("");
                        }}
                        data-testid={`my-pack-transfer-btn-${item.id}`}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E7EA] bg-white px-3.5 py-2.5 sm:py-2 min-h-[40px] sm:min-h-0 text-xs font-bold text-[#3d4f55] hover:border-[#008080] hover:text-[#006666] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                        <span>انتقال لایسنس</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : item.id)}
                        className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] px-3 py-2.5 sm:py-2 min-h-[40px] sm:min-h-0 text-xs font-bold text-[#5B6268] hover:text-[#1a2226] whitespace-nowrap"
                      >
                        <span>جزئیات</span>
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    </div>
                  </div>

                  {item.status === "suspended" && (
                    <div
                      data-testid={`my-pack-suspended-${item.id}`}
                      className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 leading-relaxed"
                    >
                      این بسته در حال حاضر معلق است و امکان باز کردن یا انتقال آن وجود ندارد. برای پیگیری و رفع تعلیق با{" "}
                      <Link to="/account/support" className="font-bold underline">
                        پشتیبانی آوانا
                      </Link>{" "}
                      تماس بگیرید.
                    </div>
                  )}

                  {isExpanded && (
                    <div
                      dir="ltr"
                      className="rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono text-[#3d4f55] text-left break-all"
                    >
                      <div>licenseId: {item.id}</div>
                      <div>packSchemaVersion: v{item.packSchemaVersion}</div>
                      <div>licenseGeneration: {item.licenseGeneration}</div>
                      <div>claimedAt: {item.claimedAt ?? "—"}</div>
                      <div>transfersUsed: {item.transfersUsed}</div>
                      <div>transfersRemaining: {item.transfersRemaining}</div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Self-service Transfer Confirmation Modal */}
      {transferTarget &&
        (() => {
          const modalNode = (
            <div
              role="dialog"
              aria-modal="true"
              dir="rtl"
              data-testid="my-pack-transfer-modal-backdrop"
              onClick={(e) => {
                if (e.target === e.currentTarget) closeTransferModal();
              }}
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4 pt-[calc(1rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] overscroll-contain"
            >
              <div className="w-full max-w-md max-h-[calc(100dvh-2rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] flex flex-col overflow-hidden rounded-2xl border border-[#E2E7EA] bg-white shadow-lg">
                {/* Header */}
                <div className="flex items-start justify-between gap-2 px-5 pt-4 pb-3 border-b border-[#E2E7EA]/70 shrink-0">
                  <h3 className="text-sm font-extrabold text-[#1a2226] pt-1">
                    تأیید انتقال لایسنس به دستگاه جدید
                  </h3>
                  <button
                    type="button"
                    disabled={isTransferring}
                    onClick={closeTransferModal}
                    aria-label="بستن"
                    className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl text-[#5B6268] hover:text-[#1a2226] hover:bg-[#F7F9FA] -m-2 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Scrollable Body */}
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 space-y-4">
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 leading-relaxed space-y-1">
                    <p>
                      با تأیید این عملیات، دستگاه فعلی بلافاصله غیرفعال می‌شود و از سهمیه انتقال خودسرویس شما{" "}
                      <strong>۱ مورد</strong> کم خواهد شد.
                    </p>
                    <p>
                      انتقال باقی‌مانده پس از این عملیات:{" "}
                      <strong>{toPersianDigits(Math.max(0, transferTarget.transfersRemaining - 1))}</strong>
                    </p>
                  </div>

                  {modalError && (
                    <div
                      role="alert"
                      data-testid="my-pack-transfer-modal-error"
                      className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 flex items-start gap-2"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                      <span>{modalError}</span>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-[#1a2226]">
                      دلیل انتقال (اختیاری)
                    </label>
                    <input
                      type="text"
                      value={transferReason}
                      onChange={(e) => setTransferReason(e.target.value)}
                      disabled={isTransferring}
                      autoFocus
                      placeholder="مثلاً: تعویض گوشی یا پاک شدن حافظه مرورگر"
                      className="w-full rounded-xl border border-[#E2E7EA] px-3 py-2 text-base md:text-xs focus:outline-none focus:border-[#008080]"
                    />
                  </div>
                </div>

                {/* Footer */}
                <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[#E2E7EA]/70 bg-[#F7F9FA]/50 shrink-0">
                  <button
                    type="button"
                    disabled={isTransferring}
                    onClick={closeTransferModal}
                    className="min-h-[44px] sm:min-h-0 rounded-xl border border-[#E2E7EA] bg-white px-4 py-2 text-xs font-bold text-[#5B6268] hover:bg-[#F7F9FA]"
                  >
                    انصراف
                  </button>
                  <button
                    type="button"
                    disabled={isTransferring}
                    onClick={() => void handleConfirmTransfer()}
                    data-testid="confirm-self-transfer-btn"
                    className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#008080] hover:bg-[#006666] text-white px-4 py-2 text-xs font-bold disabled:opacity-50"
                  >
                    {isTransferring && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>تأیید انتقال</span>
                  </button>
                </div>
              </div>
            </div>
          );
          return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
        })()}
    </div>
  );
}
