import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Infinity as InfinityIcon,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wallet,
  WifiOff,
} from "lucide-react";
import { formatTomanPrice, toPersianDigits } from "@avana/domain";
import { createApiClient, getApiBaseUrl } from "../../lib/api/client.js";
import { createWalletApi } from "../../lib/api/wallet.js";
import type { SourcePackInspectionResponse } from "../../lib/api/protected-packs.js";

export interface RecipientPurchaseErrorState {
  kind:
    | "insufficient_balance"
    | "sales_disabled"
    | "subscription_expired"
    | "conflict"
    | "network"
    | "ambiguous"
    | "revoked"
    | "server";
  message: string;
  needsRefresh: boolean;
}

export function formatShamsiDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("fa-IR", {
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function classifyPurchaseError(err: unknown): RecipientPurchaseErrorState {
  const apiLike =
    err && typeof err === "object"
      ? (err as {
          code?: unknown;
          statusCode?: unknown;
          status?: unknown;
          isNetworkError?: unknown;
          isTimeout?: unknown;
          message?: unknown;
        })
      : null;

  const status =
    typeof apiLike?.statusCode === "number"
      ? apiLike.statusCode
      : typeof apiLike?.status === "number"
        ? apiLike.status
        : undefined;
  const code = typeof apiLike?.code === "string" ? apiLike.code : "";
  const raw =
    err instanceof Error
      ? err.message
      : typeof apiLike?.message === "string"
        ? apiLike.message
        : "";
  const lower = raw.toLowerCase();

  if (
    lower.includes("insufficient") ||
    lower.includes("موجودی") ||
    code === "insufficient_funds" ||
    code === "INSUFFICIENT_FUNDS"
  ) {
    return {
      kind: "insufficient_balance",
      message: "موجودی کیف پول شما برای خرید دائمی این بسته کافی نیست.",
      needsRefresh: false,
    };
  }

  if (status === 409 || code === "conflict") {
    return {
      kind: "conflict",
      message:
        "یک درخواست هم‌زمان دیگر روی این لایسنس ثبت شده است. وضعیت واقعی لایسنس در حال بررسی مجدد است؛ پیش از اطمینان از نتیجه، خرید جدیدی آغاز نمی‌شود.",
      needsRefresh: true,
    };
  }

  if (
    apiLike?.isTimeout === true ||
    code === "timeout" ||
    status === 408 ||
    lower.includes("timeout") ||
    lower.includes("abort")
  ) {
    return {
      kind: "ambiguous",
      message:
        "نتیجه درخواست به‌دلیل تأخیر شبکه نامشخص است. برای جلوگیری از کسر وجه مجدد، ابتدا وضعیت واقعی لایسنس از سرور دریافت می‌شود.",
      needsRefresh: true,
    };
  }

  if (
    apiLike?.isNetworkError === true ||
    lower.includes("network") ||
    lower.includes("failed to fetch")
  ) {
    return {
      kind: "network",
      message:
        "ارتباط با سرور قطع شد و نتیجه درخواست نامشخص است. پس از برقراری اتصال، ابتدا وضعیت لایسنس مجدداً بررسی می‌شود.",
      needsRefresh: true,
    };
  }

  if (lower.includes("لغو") || lower.includes("revoked")) {
    return {
      kind: "revoked",
      message: "این لایسنس لغو شده است و امکان خرید یا فعال‌سازی مجدد آن وجود ندارد.",
      needsRefresh: false,
    };
  }

  if (lower.includes("اشتراک") && (lower.includes("پایان") || lower.includes("منقضی"))) {
    return {
      kind: "subscription_expired",
      message:
        "اعتبار اشتراک شما به پایان رسیده است. برای دسترسی به این بسته، اشتراک خود را تمدید یا نسخه دائمی آن را خریداری کنید.",
      needsRefresh: false,
    };
  }

  if (
    (status === 403 || code === "forbidden") &&
    (lower.includes("فعال نیست") || lower.includes("فروش") || lower.includes("سیاست"))
  ) {
    return {
      kind: "sales_disabled",
      message: "خرید دائمی برای این بسته در حال حاضر غیرفعال است.",
      needsRefresh: false,
    };
  }

  return {
    kind: "server",
    message:
      raw || "خطای عمومی سرور رخ داد. لطفاً وضعیت لایسنس را بررسی کرده و دوباره تلاش کنید.",
    needsRefresh: typeof status === "number" && status >= 500,
  };
}

export interface RecipientLicensePanelProps {
  inspection: SourcePackInspectionResponse;
  isOnline: boolean;
  isBusy: boolean;
  walletBalanceOverride?: number | null;
  onClaimWithSubscription: () => Promise<void>;
  onPurchasePermanent: (idempotencyKey: string) => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onActivateExisting?: () => void;
  testIdPrefix?: string;
}

export function RecipientLicensePanel({
  inspection,
  isOnline,
  isBusy,
  walletBalanceOverride,
  onClaimWithSubscription,
  onPurchasePermanent,
  onRefreshStatus,
  onActivateExisting,
  testIdPrefix = "recipient-panel",
}: RecipientLicensePanelProps) {
  const walletApi = useMemo(
    () => createWalletApi(createApiClient({ baseUrl: getApiBaseUrl() })),
    [],
  );

  const [fetchedBalance, setFetchedBalance] = useState<number | null>(null);
  const [isLoadingWallet, setIsLoadingWallet] = useState(false);
  const [showConfirmPurchase, setShowConfirmPurchase] = useState(false);
  const [isSubmittingPurchase, setIsSubmittingPurchase] = useState(false);
  const [isRefreshingStatus, setIsRefreshingStatus] = useState(false);
  const [errorState, setErrorState] = useState<RecipientPurchaseErrorState | null>(null);
  const [mustRefreshBeforeRetry, setMustRefreshBeforeRetry] = useState(false);

  const idempotencyKeyRef = useRef<string | null>(null);

  const policy = inspection.policy;
  const effectiveLicense = inspection.effectiveLicense ?? null;
  const isPermanentPurchaseEnabled = Boolean(
    policy &&
      policy.salesStatus === "active" &&
      policy.allowPermanentPurchase &&
      typeof policy.permanentPrice === "number" &&
      policy.permanentPrice > 0,
  );
  const permanentPrice = isPermanentPurchaseEnabled ? (policy?.permanentPrice ?? null) : null;
  const walletBalance =
    walletBalanceOverride !== undefined ? walletBalanceOverride : fetchedBalance;

  const isExistingPermanent =
    inspection.status === "source_owner" ||
    (inspection.status === "already_claimed" &&
      effectiveLicense?.accessType !== "subscription");

  const isExistingSubscription =
    inspection.status === "already_claimed" &&
    effectiveLicense?.accessType === "subscription";

  const isSubscriptionExpired = Boolean(
    isExistingSubscription &&
      effectiveLicense?.expiresAt &&
      Date.parse(effectiveLicense.expiresAt) <= Date.now(),
  );

  const isRevoked =
    inspection.status === "recipient_revoked" ||
    inspection.status === "source_revoked" ||
    effectiveLicense?.status === "revoked";

  const needsWalletBalance =
    isOnline &&
    walletBalanceOverride === undefined &&
    isPermanentPurchaseEnabled &&
    !isExistingPermanent &&
    !isRevoked &&
    (inspection.status === "claimable" || isExistingSubscription);

  useEffect(() => {
    if (!needsWalletBalance) return;
    let cancelled = false;
    setIsLoadingWallet(true);
    void walletApi
      .getMyWallet()
      .then((res) => {
        if (!cancelled) {
          setFetchedBalance(typeof res.balance === "number" ? res.balance : null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFetchedBalance(null);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingWallet(false);
      });
    return () => {
      cancelled = true;
    };
  }, [needsWalletBalance, walletApi]);

  const getStableIdempotencyKey = () => {
    if (!idempotencyKeyRef.current) {
      const target = effectiveLicense?.id ?? inspection.sourceLicenseId ?? inspection.packId ?? "pack";
      idempotencyKeyRef.current =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? `ui-pp-${target}-${crypto.randomUUID()}`
          : `ui-pp-${target}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }
    return idempotencyKeyRef.current;
  };

  const handleRefresh = async () => {
    if (isRefreshingStatus) return;
    setIsRefreshingStatus(true);
    try {
      await onRefreshStatus();
      setMustRefreshBeforeRetry(false);
    } finally {
      setIsRefreshingStatus(false);
    }
  };

  const handleConfirmPurchase = async () => {
    if (
      isSubmittingPurchase ||
      isBusy ||
      mustRefreshBeforeRetry ||
      !isPermanentPurchaseEnabled ||
      !isOnline
    ) {
      return;
    }
    setIsSubmittingPurchase(true);
    setErrorState(null);
    const key = getStableIdempotencyKey();
    try {
      await onPurchasePermanent(key);
      idempotencyKeyRef.current = null;
      setShowConfirmPurchase(false);
      setMustRefreshBeforeRetry(false);
    } catch (err: unknown) {
      const classified = classifyPurchaseError(err);
      setErrorState(classified);
      setShowConfirmPurchase(false);
      if (classified.needsRefresh) {
        setMustRefreshBeforeRetry(true);
        try {
          await onRefreshStatus();
          setMustRefreshBeforeRetry(false);
        } catch {
          // Keep mustRefreshBeforeRetry=true until user explicitly refreshes successfully
        }
      }
    } finally {
      setIsSubmittingPurchase(false);
    }
  };

  const hasInsufficientBalance =
    permanentPrice !== null &&
    walletBalance !== null &&
    walletBalance < permanentPrice;

  // Case 5: Revoked
  if (isRevoked) {
    return (
      <div
        data-testid={`${testIdPrefix}-revoked`}
        className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3.5 space-y-2"
      >
        <div className="flex items-start gap-2.5 text-rose-800">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="text-xs sm:text-sm font-extrabold">
              لایسنس لغو شده است
            </div>
            <p className="text-xs leading-relaxed text-rose-900">
              {inspection.claimDisabledReason ??
                "این لایسنس لغو شده است و امکان خرید یا فعال‌سازی مجدد آن وجود ندارد."}
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Case 4: Existing Permanent License (or Source Owner)
  if (isExistingPermanent) {
    return (
      <div
        data-testid={`${testIdPrefix}-permanent`}
        className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3.5 space-y-3"
      >
        <div className="flex items-start gap-2.5 text-emerald-900">
          <InfinityIcon className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs sm:text-sm font-extrabold">
                دسترسی دائمی فعال است
              </span>
              <span className="inline-flex items-center rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-bold">
                دائمی
              </span>
            </div>
            <p className="text-xs leading-relaxed text-emerald-800">
              شما مجوز دائمی این بسته را در اختیار دارید. پایان اشتراک آوانا تأثیری بر دسترسی شما ندارد و نیازی به خرید مجدد نیست.
            </p>
          </div>
        </div>
        {onActivateExisting && (
          <button
            type="button"
            onClick={onActivateExisting}
            disabled={isBusy}
            data-testid={`${testIdPrefix}-activate-btn`}
            className="w-full py-2.5 px-4 rounded-xl bg-[#008080] hover:bg-[#006666] disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>فعال‌سازی روی این دستگاه</span>
          </button>
        )}
      </div>
    );
  }

  // Case 3: Existing Subscription License
  if (isExistingSubscription && effectiveLicense) {
    return (
      <div
        data-testid={`${testIdPrefix}-subscription-existing`}
        className="rounded-xl border border-[#E2E7EA] bg-white px-4 py-4 space-y-3.5"
      >
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div className="flex items-start gap-2.5">
            <CalendarClock className="w-4 h-4 shrink-0 mt-0.5 text-[#008080]" />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs sm:text-sm font-extrabold text-[#1a2226]">
                  مجوز اشتراکی
                </span>
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    isSubscriptionExpired
                      ? "bg-rose-100 text-rose-800"
                      : "bg-[#e4f4ec] text-[#3d8f6e]"
                  }`}
                >
                  {isSubscriptionExpired ? "منقضی‌شده" : "اشتراکی"}
                </span>
              </div>
              <p className="text-xs text-[#5B6268] leading-relaxed">
                تاریخ انقضا:{" "}
                <strong className="text-[#1a2226]">
                  {formatShamsiDate(effectiveLicense.expiresAt)}
                </strong>
                {effectiveLicense.lastValidatedAt ? (
                  <>
                    {" "}
                    • آخرین بررسی آنلاین:{" "}
                    <strong className="text-[#1a2226]">
                      {formatShamsiDate(effectiveLicense.lastValidatedAt)}
                    </strong>
                  </>
                ) : null}
              </p>
              <p className="text-[11px] text-[#5B6268] leading-relaxed">
                برای ادامه استفاده آفلاین از مجوز اشتراکی، حداقل هر {toPersianDigits(30)} روز یک‌بار اتصال آنلاین (Check-in) لازم است. پس از انقضای اشتراک، این مجوز دیگر معتبر نخواهد بود.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={isRefreshingStatus || !isOnline}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E2E7EA] bg-[#F7F9FA] px-2.5 py-1.5 text-[11px] font-bold text-[#3d4f55] hover:border-[#008080] disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${isRefreshingStatus ? "animate-spin" : ""}`} />
            <span>بررسی وضعیت</span>
          </button>
        </div>

        {errorState && (
          <div
            role="alert"
            data-testid={`${testIdPrefix}-error`}
            className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800 space-y-2"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span className="leading-relaxed">{errorState.message}</span>
            </div>
            {errorState.kind === "insufficient_balance" && (
              <Link
                to="/account/wallet"
                className="inline-flex items-center gap-1 font-bold text-[#006666] hover:underline pr-6"
              >
                <Wallet className="w-3.5 h-3.5" />
                <span>افزایش موجودی کیف پول</span>
              </Link>
            )}
            {mustRefreshBeforeRetry && (
              <button
                type="button"
                onClick={() => void handleRefresh()}
                disabled={isRefreshingStatus || !isOnline}
                data-testid={`${testIdPrefix}-retry-refresh-btn`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 font-bold text-rose-800 hover:bg-rose-100 mr-6"
              >
                <RefreshCw className={`w-3 h-3 ${isRefreshingStatus ? "animate-spin" : ""}`} />
                <span>دریافت وضعیت واقعی از سرور</span>
              </button>
            )}
          </div>
        )}

        {isPermanentPurchaseEnabled && permanentPrice !== null && (
          <div className="rounded-xl border border-[#008080]/25 bg-[#f0fafa] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[#006666]">
                ارتقا به دسترسی دائمی
              </span>
              <span className="font-extrabold text-[#1a2226]" data-testid={`${testIdPrefix}-upgrade-price`}>
                {formatTomanPrice(permanentPrice)}
              </span>
            </div>

            {walletBalance !== null && (
              <div className="flex items-center justify-between text-[11px] text-[#5B6268]">
                <span className="inline-flex items-center gap-1">
                  <Wallet className="w-3.5 h-3.5 text-[#008080]" />
                  <span>موجودی کیف پول:</span>
                </span>
                <span className="font-bold text-[#1a2226]">
                  {isLoadingWallet ? "در حال دریافت..." : formatTomanPrice(walletBalance)}
                </span>
              </div>
            )}

            {hasInsufficientBalance && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
                <span>موجودی کیف پول کافی نیست.</span>
                <Link to="/account/wallet" className="font-bold text-[#006666] underline">
                  شارژ کیف پول
                </Link>
              </div>
            )}

            {!showConfirmPurchase ? (
              <button
                type="button"
                disabled={isBusy || isSubmittingPurchase || mustRefreshBeforeRetry || !isOnline}
                onClick={() => {
                  setErrorState(null);
                  setShowConfirmPurchase(true);
                }}
                data-testid={`${testIdPrefix}-upgrade-open-btn`}
                className="w-full py-2 px-4 rounded-xl border border-[#008080] bg-white hover:bg-[#e0f2f2] disabled:opacity-50 text-[#006666] text-xs font-bold transition-colors"
              >
                ارتقا به نسخه دائمی ({formatTomanPrice(permanentPrice)})
              </button>
            ) : (
              <div
                data-testid={`${testIdPrefix}-confirm-box`}
                className="rounded-lg border border-[#008080]/30 bg-white p-3 space-y-2.5"
              >
                <p className="text-xs text-[#1a2226] leading-relaxed">
                  آیا از کسر{" "}
                  <strong>{formatTomanPrice(permanentPrice)}</strong> از کیف پول خود برای ارتقای این لایسنس به نسخه دائمی اطمینان دارید؟
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isSubmittingPurchase || mustRefreshBeforeRetry}
                    onClick={() => void handleConfirmPurchase()}
                    data-testid={`${testIdPrefix}-confirm-purchase-btn`}
                    className="flex-1 py-2 px-3 rounded-lg bg-[#008080] hover:bg-[#006666] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                  >
                    {isSubmittingPurchase && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>تأیید و پرداخت</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSubmittingPurchase}
                    onClick={() => setShowConfirmPurchase(false)}
                    className="py-2 px-3 rounded-lg border border-[#E2E7EA] bg-white text-xs font-bold text-[#5B6268] hover:bg-[#F7F9FA]"
                  >
                    انصراف
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {!isSubscriptionExpired && onActivateExisting && (
          <button
            type="button"
            onClick={onActivateExisting}
            disabled={isBusy}
            data-testid={`${testIdPrefix}-activate-btn`}
            className="w-full py-2.5 px-4 rounded-xl bg-[#008080] hover:bg-[#006666] disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>فعال‌سازی روی این دستگاه</span>
          </button>
        )}
      </div>
    );
  }

  // Claim disabled / blocked non-revoked states
  if (
    inspection.status === "claim_disabled" ||
    inspection.status === "derived_source_not_allowed"
  ) {
    return (
      <div
        data-testid={`${testIdPrefix}-blocked`}
        className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3.5"
      >
        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
        <p className="text-xs sm:text-[13px] font-medium text-rose-900 leading-relaxed">
          {inspection.claimDisabledReason ??
            "در حال حاضر امکان دریافت لایسنس مستقل برای این بسته وجود ندارد."}
        </p>
      </div>
    );
  }

  // Cases 1 & 2: Claimable recipient pack (with or without active subscription)
  const canClaimSubscription =
    inspection.status === "claimable" &&
    inspection.subscriptionEligible === true &&
    policy?.allowSubscription !== false;

  return (
    <div
      data-testid={`${testIdPrefix}-claimable`}
      className="space-y-3.5 rounded-xl border border-[#E2E7EA] bg-white px-4 py-4"
    >
      <p className="text-xs sm:text-[13px] font-medium text-[#1a2226] leading-relaxed">
        این بسته متعلق به حساب کاربری دیگری است. برای استفاده از همین فایل روی دستگاه خودتان، می‌توانید یک{" "}
        <strong className="font-bold text-[#006666]">لایسنس مستقل</strong>{" "}
        برای حساب آوانای خود دریافت کنید.
      </p>

      {!isOnline && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>دریافت یا خرید لایسنس نیازمند اتصال اینترنت است.</span>
        </div>
      )}

      {errorState && (
        <div
          role="alert"
          data-testid={`${testIdPrefix}-error`}
          className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800 space-y-2"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span className="leading-relaxed">{errorState.message}</span>
          </div>
          {errorState.kind === "insufficient_balance" && (
            <Link
              to="/account/wallet"
              className="inline-flex items-center gap-1 font-bold text-[#006666] hover:underline pr-6"
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>افزایش موجودی کیف پول</span>
            </Link>
          )}
          {mustRefreshBeforeRetry && (
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={isRefreshingStatus || !isOnline}
              data-testid={`${testIdPrefix}-retry-refresh-btn`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 font-bold text-rose-800 hover:bg-rose-100 mr-6"
            >
              <RefreshCw className={`w-3 h-3 ${isRefreshingStatus ? "animate-spin" : ""}`} />
              <span>دریافت وضعیت واقعی از سرور</span>
            </button>
          )}
        </div>
      )}

      {/* Case 1: Active Subscription Eligible */}
      {canClaimSubscription ? (
        <div
          data-testid={`${testIdPrefix}-sub-eligible`}
          className="rounded-xl border border-[#008080]/25 bg-[#f0fafa] p-3.5 space-y-2.5"
        >
          <div className="flex items-center gap-2 text-xs font-extrabold text-[#006666]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>دریافت با اشتراک فعال آوانا</span>
          </div>
          {inspection.subscriptionExpiresAt && (
            <p className="text-xs text-[#1a2226]">
              تاریخ انقضای اشتراک و این مجوز:{" "}
              <strong>{formatShamsiDate(inspection.subscriptionExpiresAt)}</strong>
            </p>
          )}
          <p className="text-[11px] text-[#5B6268] leading-relaxed">
            برای ادامه استفاده آفلاین، حداقل هر {toPersianDigits(30)} روز یک‌بار Check-in آنلاین نیاز است. پس از پایان اشتراک، مجوز اشتراکی دیگر معتبر نخواهد بود.
          </p>
          <button
            type="button"
            onClick={() => void onClaimWithSubscription()}
            disabled={isBusy || isSubmittingPurchase || !isOnline}
            data-testid={`${testIdPrefix}-claim-sub-btn`}
            className="w-full py-2.5 px-4 rounded-xl bg-[#008080] hover:bg-[#006666] disabled:opacity-50 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors"
          >
            {isBusy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>در حال صدور و فعال‌سازی مجوز...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" />
                <span>دریافت مجوز اشتراکی و فعال‌سازی</span>
              </>
            )}
          </button>
        </div>
      ) : inspection.subscriptionEligible === false ? (
        /* Case 2: No Active Subscription */
        <div
          data-testid={`${testIdPrefix}-no-sub`}
          className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 leading-relaxed"
        >
          شما اشتراک فعال واجد شرایط برای دریافت رایگان این بسته ندارید.
        </div>
      ) : null}

      {/* Permanent Purchase Option */}
      {isPermanentPurchaseEnabled && permanentPrice !== null ? (
        <div
          data-testid={`${testIdPrefix}-permanent-purchase-box`}
          className="rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-extrabold text-[#1a2226] inline-flex items-center gap-1.5">
              <InfinityIcon className="w-4 h-4 text-[#008080]" />
              <span>خرید دسترسی دائمی</span>
            </span>
            <span
              data-testid={`${testIdPrefix}-permanent-price`}
              className="font-extrabold text-[#006666]"
            >
              {formatTomanPrice(permanentPrice)}
            </span>
          </div>

          <div className="flex items-center justify-between text-[11px] text-[#5B6268]">
            <span className="inline-flex items-center gap-1">
              <Wallet className="w-3.5 h-3.5 text-[#008080]" />
              <span>موجودی کیف پول شما:</span>
            </span>
            <span className="font-bold text-[#1a2226]">
              {isLoadingWallet
                ? "در حال دریافت..."
                : walletBalance !== null
                  ? formatTomanPrice(walletBalance)
                  : "نامشخص"}
            </span>
          </div>

          {hasInsufficientBalance && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <span>موجودی کیف پول کافی نیست.</span>
              <Link to="/account/wallet" className="font-bold text-[#006666] underline">
                افزایش موجودی
              </Link>
            </div>
          )}

          {!showConfirmPurchase ? (
            <button
              type="button"
              disabled={isBusy || isSubmittingPurchase || mustRefreshBeforeRetry || !isOnline}
              onClick={() => {
                setErrorState(null);
                setShowConfirmPurchase(true);
              }}
              data-testid={`${testIdPrefix}-buy-permanent-btn`}
              className="w-full py-2.5 px-4 rounded-xl border border-[#008080] bg-white hover:bg-[#f0fafa] disabled:opacity-50 text-[#006666] text-xs sm:text-sm font-bold transition-colors"
            >
              خرید دائمی از کیف پول ({formatTomanPrice(permanentPrice)})
            </button>
          ) : (
            <div
              data-testid={`${testIdPrefix}-confirm-box`}
              className="rounded-lg border border-[#008080]/30 bg-white p-3 space-y-2.5"
            >
              <p className="text-xs text-[#1a2226] leading-relaxed">
                آیا از کسر{" "}
                <strong>{formatTomanPrice(permanentPrice)}</strong> از کیف پول خود برای خرید دسترسی دائمی به این بسته اطمینان دارید؟
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSubmittingPurchase || mustRefreshBeforeRetry}
                  onClick={() => void handleConfirmPurchase()}
                  data-testid={`${testIdPrefix}-confirm-purchase-btn`}
                  className="flex-1 py-2 px-3 rounded-lg bg-[#008080] hover:bg-[#006666] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  {isSubmittingPurchase && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>تأیید و پرداخت</span>
                </button>
                <button
                  type="button"
                  disabled={isSubmittingPurchase}
                  onClick={() => setShowConfirmPurchase(false)}
                  className="py-2 px-3 rounded-lg border border-[#E2E7EA] bg-white text-xs font-bold text-[#5B6268] hover:bg-[#F7F9FA]"
                >
                  انصراف
                </button>
              </div>
            </div>
          )}
        </div>
      ) : !canClaimSubscription ? (
        <div
          data-testid={`${testIdPrefix}-sales-disabled`}
          className="rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] px-3.5 py-2.5 text-xs text-[#5B6268]"
        >
          در حال حاضر فروش دائمی برای این بسته فعال نیست.
        </div>
      ) : null}

      {/* Phase 1 legacy fallback when no policy object is returned at all */}
      {!policy && !canClaimSubscription && inspection.subscriptionEligible === undefined && (
        <button
          type="button"
          onClick={() => void onClaimWithSubscription()}
          disabled={isBusy || !isOnline}
          data-testid={`${testIdPrefix}-claim-legacy-btn`}
          className="w-full py-2.5 px-4 rounded-xl bg-[#008080] hover:bg-[#006666] disabled:opacity-50 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors"
        >
          <ShieldCheck className="w-4 h-4" />
          <span>دریافت لایسنس مستقل و فعال‌سازی</span>
        </button>
      )}
    </div>
  );
}
