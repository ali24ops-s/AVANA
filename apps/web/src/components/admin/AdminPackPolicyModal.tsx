import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Settings2,
  X,
} from "lucide-react";
import { formatTomanPrice } from "@avana/domain";
import type {
  ProtectedPackApi,
  ProtectedPackPolicyPublicView,
} from "../../lib/api/protected-packs.js";

type PolicyWithMeta = ProtectedPackPolicyPublicView & {
  packId?: string;
  updatedAt?: string | null;
  updatedBy?: string | null;
};

export interface AdminPackPolicyModalProps {
  api: ProtectedPackApi;
  organizationId: string;
  packId: string;
  onClose: () => void;
  onSaved?: (policy: ProtectedPackPolicyPublicView & { packId: string }) => void;
}

function formatDateTimeFa(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("fa-IR", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function AdminPackPolicyModal({
  api,
  organizationId,
  packId,
  onClose,
  onSaved,
}: AdminPackPolicyModalProps) {
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [salesStatus, setSalesStatus] =
    useState<ProtectedPackPolicyPublicView["salesStatus"]>("disabled");
  const [allowSubscription, setAllowSubscription] = useState(false);
  const [allowPermanentPurchase, setAllowPermanentPurchase] = useState(false);
  const [permanentPriceInput, setPermanentPriceInput] = useState("");
  const [currency, setCurrency] = useState("toman");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [updatedBy, setUpdatedBy] = useState<string | null>(null);

  const loadPolicy = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.getPackPolicy(organizationId, packId);
      const p = res.policy as PolicyWithMeta;
      setSalesStatus(p.salesStatus ?? "disabled");
      setAllowSubscription(Boolean(p.allowSubscription));
      setAllowPermanentPurchase(Boolean(p.allowPermanentPurchase));
      setPermanentPriceInput(
        typeof p.permanentPrice === "number" && p.permanentPrice > 0
          ? String(p.permanentPrice)
          : "",
      );
      setCurrency(p.currency || "toman");
      setUpdatedAt(p.updatedAt ?? null);
      setUpdatedBy(p.updatedBy ?? null);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "خطا در دریافت سیاست فروش بسته از سرور.";
      setErrorMsg(msg);
    } finally {
      setIsLoading(false);
    }
  }, [api, organizationId, packId]);

  useEffect(() => {
    void loadPolicy();
  }, [loadPolicy]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSaving) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isSaving, onClose]);

  const parsedPrice = permanentPriceInput.trim()
    ? Number(permanentPriceInput.trim().replace(/,/g, ""))
    : null;

  const isPriceInvalid =
    allowPermanentPurchase &&
    (parsedPrice === null || !Number.isFinite(parsedPrice) || parsedPrice <= 0);

  const handleConfirmSave = async () => {
    if (isSaving || isPriceInvalid) return;
    setIsSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await api.upsertPackPolicy(organizationId, packId, {
        salesStatus,
        allowSubscription,
        allowPermanentPurchase,
        permanentPrice: allowPermanentPurchase ? Math.round(parsedPrice ?? 0) : null,
        currency,
      });
      const p = res.policy as PolicyWithMeta;
      setSalesStatus(p.salesStatus);
      setAllowSubscription(p.allowSubscription);
      setAllowPermanentPurchase(p.allowPermanentPurchase);
      setPermanentPriceInput(
        typeof p.permanentPrice === "number" && p.permanentPrice > 0
          ? String(p.permanentPrice)
          : "",
      );
      setUpdatedAt(p.updatedAt ?? new Date().toISOString());
      setUpdatedBy(p.updatedBy ?? null);
      setShowConfirm(false);
      setSuccessMsg("سیاست فروش بسته با موفقیت ذخیره شد.");
      onSaved?.(res.policy);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "خطا در ذخیره‌سازی سیاست فروش بسته.";
      setErrorMsg(msg);
      setShowConfirm(false);
    } finally {
      setIsSaving(false);
    }
  };

  const modalNode = (
    <div
      role="dialog"
      aria-modal="true"
      dir="rtl"
      data-testid="admin-policy-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4 pt-[calc(1rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] overscroll-contain"
    >
      <div className="w-full max-w-lg max-h-[calc(100dvh-2rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] flex flex-col overflow-hidden rounded-2xl border border-[#E2E7EA] bg-white shadow-lg">
        {/* Header */}
        <div className="flex items-start justify-between gap-2 px-5 pt-4 pb-3 border-b border-[#E2E7EA]/70 shrink-0">
          <div className="space-y-0.5 min-w-0">
            <h3 className="text-sm font-extrabold text-[#1a2226] flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-[#008080]" />
              <span>سیاست فروش بسته</span>
            </h3>
            <p className="text-[11px] font-mono text-[#5B6268] truncate" dir="ltr">
              {packId}
            </p>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            aria-label="بستن"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl text-[#5B6268] hover:text-[#1a2226] hover:bg-[#F7F9FA] -m-1.5 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 space-y-4">
          {isLoading ? (
            <div
              data-testid="admin-policy-loading"
              className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-[#5B6268]"
            >
              <Loader2 className="w-5 h-5 animate-spin text-[#008080]" />
              <span>در حال دریافت سیاست فروش فعلی...</span>
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[#5B6268]">وضعیت فعلی سیاست:</span>
                <span
                  data-testid="admin-policy-current-status"
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    salesStatus === "active"
                      ? "bg-[#e4f4ec] text-[#3d8f6e]"
                      : salesStatus === "paused"
                        ? "bg-[#fdf2e4] text-[#c2853f]"
                        : "bg-[#F7F9FA] border border-[#E2E7EA] text-[#5B6268]"
                  }`}
                >
                  {salesStatus === "active"
                    ? "فعال"
                    : salesStatus === "paused"
                      ? "متوقف"
                      : "غیرفعال (پیش‌فرض)"}
                </span>
              </div>

              {(updatedAt || updatedBy) && (
                <div className="text-[11px] text-[#5B6268] flex flex-wrap items-center justify-between gap-2 px-1">
                  <span>آخرین تغییر: {formatDateTimeFa(updatedAt)}</span>
                  {updatedBy && (
                    <span dir="ltr" className="font-mono">
                      {updatedBy}
                    </span>
                  )}
                </div>
              )}

              {successMsg && (
                <div
                  role="status"
                  data-testid="admin-policy-success"
                  className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 flex items-start gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                  <span>{successMsg}</span>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  data-testid="admin-policy-error"
                  className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="admin-policy-sales-status"
                  className="block text-xs font-bold text-[#1a2226]"
                >
                  وضعیت فروش
                </label>
                <select
                  id="admin-policy-sales-status"
                  data-testid="admin-policy-sales-status-select"
                  value={salesStatus}
                  onChange={(e) =>
                    setSalesStatus(
                      e.target.value as ProtectedPackPolicyPublicView["salesStatus"],
                    )
                  }
                  disabled={isSaving}
                  className="w-full rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] px-3 py-2 text-base md:text-xs font-bold text-[#1a2226] focus:outline-none focus:border-[#008080]"
                >
                  <option value="disabled">غیرفعال (Disabled)</option>
                  <option value="active">فعال (Active)</option>
                  <option value="paused">متوقف موقت (Paused)</option>
                </select>
              </div>

              <label className="flex items-start gap-2.5 rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] p-3 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="admin-policy-allow-subscription"
                  checked={allowSubscription}
                  onChange={(e) => setAllowSubscription(e.target.checked)}
                  disabled={isSaving}
                  className="mt-0.5 accent-[#008080]"
                />
                <div className="space-y-0.5">
                  <div className="text-xs font-bold text-[#1a2226]">
                    اجازه دریافت مجوز اشتراکی
                  </div>
                  <div className="text-[11px] text-[#5B6268]">
                    کاربران دارای اشتراک فعال آوانا می‌توانند مجوز اشتراکی مستقل دریافت کنند.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] p-3 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="admin-policy-allow-permanent"
                  checked={allowPermanentPurchase}
                  onChange={(e) => setAllowPermanentPurchase(e.target.checked)}
                  disabled={isSaving}
                  className="mt-0.5 accent-[#008080]"
                />
                <div className="space-y-0.5">
                  <div className="text-xs font-bold text-[#1a2226]">
                    اجازه خرید دائمی از کیف پول
                  </div>
                  <div className="text-[11px] text-[#5B6268]">
                    تغییر قیمت یا غیرفعال‌سازی فروش، تأثیری بر لایسنس‌های صادرشده قبلی ندارد.
                  </div>
                </div>
              </label>

              {allowPermanentPurchase && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="admin-policy-price"
                    className="block text-xs font-bold text-[#1a2226]"
                  >
                    قیمت خرید دائمی (تومان)
                  </label>
                  <input
                    id="admin-policy-price"
                    data-testid="admin-policy-price-input"
                    type="number"
                    min={1}
                    step={1000}
                    value={permanentPriceInput}
                    onChange={(e) => setPermanentPriceInput(e.target.value)}
                    disabled={isSaving}
                    placeholder="مثلاً: 150000"
                    dir="ltr"
                    className="w-full rounded-xl border border-[#E2E7EA] bg-white px-3 py-2 text-base md:text-xs font-bold text-left focus:outline-none focus:border-[#008080]"
                  />
                  {parsedPrice !== null && Number.isFinite(parsedPrice) && parsedPrice > 0 && (
                    <p className="text-[11px] text-[#006666] font-bold">
                      معادل نمایشی: {formatTomanPrice(Math.round(parsedPrice))}
                    </p>
                  )}
                  {isPriceInvalid && (
                    <p className="text-[11px] text-rose-700 font-medium">
                      لطفاً یک مبلغ معتبر بیشتر از صفر وارد کنید.
                    </p>
                  )}
                </div>
              )}

              {showConfirm && (
                <div
                  data-testid="admin-policy-confirm-box"
                  className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-2"
                >
                  <p className="leading-relaxed">
                    آیا از ذخیره تغییرات سیاست فروش برای بسته{" "}
                    <bdi dir="ltr" className="font-mono font-bold">
                      {packId}
                    </bdi>{" "}
                    اطمینان دارید؟
                  </p>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[#E2E7EA]/70 bg-[#F7F9FA]/50 shrink-0">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="min-h-[40px] sm:min-h-0 rounded-xl border border-[#E2E7EA] bg-white px-4 py-2 text-xs font-bold text-[#5B6268] hover:bg-[#F7F9FA]"
          >
            بستن
          </button>
          {!showConfirm ? (
            <button
              type="button"
              disabled={isLoading || isSaving || isPriceInvalid}
              onClick={() => {
                setErrorMsg(null);
                setShowConfirm(true);
              }}
              data-testid="admin-policy-save-btn"
              className="min-h-[40px] sm:min-h-0 rounded-xl bg-[#008080] hover:bg-[#006666] text-white px-4 py-2 text-xs font-bold disabled:opacity-50"
            >
              ذخیره سیاست فروش
            </button>
          ) : (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleConfirmSave()}
              data-testid="admin-policy-confirm-save-btn"
              className="min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#008080] hover:bg-[#006666] text-white px-4 py-2 text-xs font-bold disabled:opacity-50"
            >
              {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>تأیید نهایی</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(modalNode, document.body)
    : modalNode;
}
