import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ArrowLeftRight,
  Ban,
  Building2,
  CheckCircle2,
  History,
  Loader2,
  PowerOff,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";
import { AdminPackPolicyModal } from "../../components/admin/AdminPackPolicyModal.js";
import { toPersianDigits } from "@avana/domain";
import { createApiClient, getApiBaseUrl } from "../../lib/api/client.js";
import { createOrganizationApi } from "../../lib/api/organizations.js";
import {
  createProtectedPackApi,
  type OrganizationProtectedPackLicensesResponse,
  type ProtectedPackActivationEventView,
} from "../../lib/api/protected-packs.js";
import { useAuth } from "../../providers/AuthProvider.js";
import { isUserAdmin } from "../../utils/adminPermissions.js";

type OrgLicenseItem = OrganizationProtectedPackLicensesResponse["licenses"][number];
type AdminActionType = "deactivate" | "transfer" | "revoke" | "refund";

function formatTomanFa(amount: number): string {
  return `${toPersianDigits(amount.toLocaleString("en-US"))} تومان`;
}

function isRefundEligible(item: OrgLicenseItem): boolean {
  return Boolean(
    item.accessType === "permanent" &&
      item.status === "active" &&
      !item.refundedAt &&
      !item.refundTransactionId &&
      item.walletTransactionId &&
      typeof item.paidAmount === "number" &&
      item.paidAmount > 0,
  );
}

function mapAdminErrorToPersian(err: unknown): string {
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
  const raw =
    err instanceof Error
      ? err.message
      : typeof apiLike?.message === "string"
        ? apiLike.message
        : "";

  if (status === 401 || code === "unauthorized") {
    return "نشست کاربری شما منقضی شده است. لطفاً دوباره وارد شوید.";
  }
  if (status === 403 || code === "forbidden") {
    return "شما مجوز مدیریت این لایسنس در سازمان انتخاب‌شده را ندارید.";
  }
  if (status === 404 || code === "not_found") {
    return "لایسنس مورد نظر یافت نشد.";
  }
  if (status === 409 || code === "conflict") {
    return raw || "این عملیات قبلاً انجام شده یا با وضعیت فعلی مجوز تداخل دارد.";
  }
  if (status === 400 || code === "bad_request") {
    return raw || "اطلاعات واردشده معتبر نیست. لطفاً مجدداً بررسی کنید.";
  }
  if (status === 429 || code === "too_many_requests") {
    return "تعداد درخواست‌ها بیش از حد مجاز بوده است. لطفاً چند لحظه بعد دوباره تلاش کنید.";
  }
  if ((typeof status === "number" && status >= 500) || code === "internal_error") {
    return "خطای موقت در سرور رخ داد. لطفاً چند لحظه بعد دوباره تلاش کنید.";
  }
  return raw || "خطایی در ارتباط با سرور رخ داد.";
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

export function AdminProtectedPackLicensesPage() {
  const { user, memberships } = useAuth();
  const isAdmin = useMemo(() => isUserAdmin(user, memberships), [user, memberships]);

  // Only organizations where the authenticated user actually has an authorized admin membership
  const authorizedOrgs = useMemo(() => {
    const list = memberships ?? [];
    const filtered =
      user?.role === "platform_admin"
        ? list
        : list.filter(
            (m) =>
              m.role === "organization_admin" ||
              m.role === "platform_admin",
          );
    const seen = new Set<string>();
    return filtered.filter((m) => {
      if (!m.organization_id || seen.has(m.organization_id)) return false;
      seen.add(m.organization_id);
      return true;
    });
  }, [memberships, user]);

  // Never blindly pick memberships[0] when multiple organizations exist
  const [selectedOrgId, setSelectedOrgId] = useState<string>(() =>
    authorizedOrgs.length === 1 ? authorizedOrgs[0]!.organization_id : "",
  );

  useEffect(() => {
    if (
      authorizedOrgs.length === 1 &&
      selectedOrgId !== authorizedOrgs[0]!.organization_id
    ) {
      setSelectedOrgId(authorizedOrgs[0]!.organization_id);
    } else if (
      selectedOrgId &&
      !authorizedOrgs.some((o) => o.organization_id === selectedOrgId)
    ) {
      setSelectedOrgId("");
    }
  }, [authorizedOrgs, selectedOrgId]);

  const apiClient = useMemo(
    () => createApiClient({ baseUrl: getApiBaseUrl() }),
    [],
  );
  const api = useMemo(() => createProtectedPackApi(apiClient), [apiClient]);
  const organizationApi = useMemo(
    () => createOrganizationApi(apiClient),
    [apiClient],
  );
  const [orgNamesById, setOrgNamesById] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!isAdmin || authorizedOrgs.length === 0) return;
    if (typeof apiClient?.get !== "function") return;
    let cancelled = false;
    void organizationApi
      .listOrganizations()
      .then((res) => {
        if (cancelled) return;
        const map: Record<string, string> = {};
        const items = res?.items ?? [];
        for (const org of items) {
          if (org.id && org.name) {
            map[org.id] = org.name;
          }
        }
        setOrgNamesById(map);
      })
      .catch(() => {
        // Fallback gracefully to organization_id if organization list cannot be fetched
      });
    return () => {
      cancelled = true;
    };
  }, [apiClient, authorizedOrgs.length, isAdmin, organizationApi]);

  const [licenses, setLicenses] = useState<OrgLicenseItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<"" | "active" | "suspended" | "revoked">("");
  const [claimModeFilter, setClaimModeFilter] = useState<"" | "assigned" | "first_claim">("");
  const [ownerFilter, setOwnerFilter] = useState("");

  const [pendingAction, setPendingAction] = useState<{
    type: AdminActionType;
    license: OrgLicenseItem;
  } | null>(null);
  const [actionReason, setActionReason] = useState("");
  const [modalError, setModalError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);

  const [eventsLicenseId, setEventsLicenseId] = useState<string | null>(null);
  const [events, setEvents] = useState<ProtectedPackActivationEventView[]>([]);
  const [isLoadingEvents, setIsLoadingEvents] = useState(false);
  const [policyPackId, setPolicyPackId] = useState<string | null>(null);

  const closeActionModal = useCallback(() => {
    if (isSubmittingRef.current) return;
    setPendingAction(null);
    setActionReason("");
    setModalError(null);
    lastTriggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!pendingAction) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeActionModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [closeActionModal, pendingAction]);

  const handleChangeOrganization = (nextOrgId: string) => {
    setSelectedOrgId(nextOrgId);
    setLicenses([]);
    setStatusFilter("");
    setClaimModeFilter("");
    setOwnerFilter("");
    setEventsLicenseId(null);
    setEvents([]);
    setErrorMsg(null);
    setSuccessMsg(null);
    setPendingAction(null);
    setModalError(null);
  };

  const loadLicenses = useCallback(async () => {
    if (!isAdmin || !selectedOrgId) {
      setLicenses([]);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.listOrganizationLicenses(selectedOrgId, {
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(claimModeFilter ? { claimMode: claimModeFilter } : {}),
      });
      setLicenses(res.licenses ?? []);
    } catch (err: unknown) {
      setErrorMsg(mapAdminErrorToPersian(err));
    } finally {
      setIsLoading(false);
    }
  }, [api, claimModeFilter, isAdmin, selectedOrgId, statusFilter]);

  useEffect(() => {
    void loadLicenses();
  }, [loadLicenses]);

  const filteredLicenses = useMemo(() => {
    const q = ownerFilter.trim().toLowerCase();
    if (!q) return licenses;
    return licenses.filter(
      (l) =>
        (l.ownerUserId ?? "").toLowerCase().includes(q) ||
        l.packId.toLowerCase().includes(q) ||
        l.id.toLowerCase().includes(q),
    );
  }, [licenses, ownerFilter]);

  const handleToggleEvents = async (licenseId: string) => {
    if (!selectedOrgId) return;
    if (eventsLicenseId === licenseId) {
      setEventsLicenseId(null);
      setEvents([]);
      return;
    }
    setEventsLicenseId(licenseId);
    setIsLoadingEvents(true);
    setErrorMsg(null);
    try {
      const res = await api.listActivationEvents(selectedOrgId, licenseId);
      setEvents(res.events ?? []);
    } catch (err: unknown) {
      setErrorMsg(mapAdminErrorToPersian(err));
    } finally {
      setIsLoadingEvents(false);
    }
  };

  const handleConfirmAction = async () => {
    if (
      !pendingAction ||
      !selectedOrgId ||
      !actionReason.trim() ||
      isSubmitting ||
      isSubmittingRef.current
    ) {
      return;
    }
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setModalError(null);
    setSuccessMsg(null);
    const { type, license } = pendingAction;
    try {
      if (type === "deactivate") {
        await api.deactivateDevice(selectedOrgId, license.id, actionReason.trim());
        setSuccessMsg("دستگاه فعال با موفقیت غیرفعال شد.");
      } else if (type === "transfer") {
        await api.adminTransferLicense(selectedOrgId, license.id, actionReason.trim());
        setSuccessMsg("انتقال مدیریتی لایسنس انجام شد (بدون مصرف سهمیه انتقال کاربر).");
      } else if (type === "refund") {
        const res = await api.refundLicense(selectedOrgId, license.id, actionReason.trim());
        setSuccessMsg(
          `بازپرداخت ${formatTomanFa(res.refundedAmount)} به کیف پول کاربر با موفقیت انجام شد و مجوز و دستگاه فعال لغو شدند. شناسه تراکنش بازپرداخت: ${res.refundTransactionId}`,
        );
      } else {
        await api.revokeLicense(selectedOrgId, license.id, actionReason.trim());
        setSuccessMsg("لایسنس به‌صورت دائمی لغو شد.");
      }
      isSubmittingRef.current = false;
      setPendingAction(null);
      setActionReason("");
      lastTriggerRef.current?.focus();
      await loadLicenses();
      if (eventsLicenseId === license.id) {
        const res = await api.listActivationEvents(selectedOrgId, license.id);
        setEvents(res.events ?? []);
      }
    } catch (err: unknown) {
      setModalError(mapAdminErrorToPersian(err));
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  if (!isAdmin) {
    return (
      <div dir="rtl" className="py-6 px-4 font-sans">
        <div
          role="alert"
          data-testid="admin-licenses-forbidden"
          className="max-w-lg mx-auto rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center space-y-2"
        >
          <ShieldAlert className="w-8 h-8 text-rose-600 mx-auto" />
          <h1 className="text-sm font-extrabold text-rose-900">عدم دسترسی</h1>
          <p className="text-xs text-rose-800">
            شما مجوز مشاهده و مدیریت لایسنس‌های Protected Pack سازمانی را ندارید.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div dir="rtl" className="w-full max-w-6xl mx-auto py-4 px-1 sm:px-2 space-y-5 font-sans text-[#1a2226]">
      <header className="rounded-2xl border border-[#E2E7EA] bg-white p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#008080]/10 text-[#008080] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-extrabold text-[#006666]">
              مدیریت لایسنس‌های Protected Pack
            </h1>
            <p className="text-xs text-[#5B6268]">
              مشاهده، فیلتر، غیرفعال‌سازی دستگاه، انتقال مدیریتی و لغو دائمی لایسنس‌های سازمانی
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadLicenses()}
          disabled={isLoading || !selectedOrgId}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E7EA] bg-white px-3.5 py-2 text-xs font-bold text-[#3d4f55] hover:border-[#008080] hover:text-[#006666] disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
          <span>بروزرسانی</span>
        </button>
      </header>

      {/* Organization selector */}
      <section className="rounded-2xl border border-[#E2E7EA] bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-bold text-[#1a2226]">
          <Building2 className="w-4 h-4 text-[#008080]" />
          <span>سازمان فعال:</span>
        </div>
        {authorizedOrgs.length === 0 ? (
          <div
            data-testid="admin-no-org"
            className="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2"
          >
            هیچ سازمان مجازی برای حساب شما ثبت نشده است.
          </div>
        ) : (
          <select
            value={selectedOrgId}
            onChange={(e) => handleChangeOrganization(e.target.value)}
            aria-label="انتخاب سازمان"
            data-testid="admin-org-selector"
            className="w-full min-w-0 max-w-full sm:w-80 rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] px-3 py-2 text-base md:text-xs font-bold text-[#1a2226]"
          >
            {authorizedOrgs.length > 1 && (
              <option value="">لطفاً یک سازمان را انتخاب کنید...</option>
            )}
            {authorizedOrgs.map((org) => (
              <option key={org.organization_id} value={org.organization_id}>
                {orgNamesById[org.organization_id] ?? org.organization_id}
              </option>
            ))}
          </select>
        )}
      </section>

      {!selectedOrgId ? (
        <div
          data-testid="admin-org-required"
          className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center text-xs sm:text-sm text-amber-900 font-medium"
        >
          {authorizedOrgs.length === 0
            ? "سازمان معتبری برای مدیریت لایسنس‌ها در دسترس نیست."
            : "برای مشاهده و مدیریت لایسنس‌ها، ابتدا سازمان مورد نظر را از فهرست بالا انتخاب کنید."}
        </div>
      ) : (
        <>
          {/* Filters */}
          <section className="rounded-2xl border border-[#E2E7EA] bg-white p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              aria-label="فیلتر وضعیت"
              className="w-full min-w-0 max-w-full rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] px-3 py-2 text-base md:text-xs font-bold text-[#1a2226]"
            >
              <option value="">همه وضعیت‌ها</option>
              <option value="active">فعال</option>
              <option value="suspended">معلق</option>
              <option value="revoked">لغوشده</option>
            </select>

            <select
              value={claimModeFilter}
              onChange={(e) => setClaimModeFilter(e.target.value as typeof claimModeFilter)}
              aria-label="فیلتر نوع Claim"
              className="w-full min-w-0 max-w-full rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] px-3 py-2 text-base md:text-xs font-bold text-[#1a2226]"
            >
              <option value="">همه انواع Claim</option>
              <option value="assigned">Assigned (تخصیص‌یافته)</option>
              <option value="first_claim">First Claim</option>
            </select>

            <input
              type="search"
              value={ownerFilter}
              onChange={(e) => setOwnerFilter(e.target.value)}
              placeholder="جستجو بر اساس مالک یا شناسه بسته..."
              className="w-full min-w-0 rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] px-3 py-2 text-base md:text-xs text-[#1a2226] focus:outline-none focus:border-[#008080]"
            />
          </section>

          {successMsg && (
            <div
              role="status"
              data-testid="admin-licenses-success"
              className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs sm:text-sm text-emerald-800 flex items-start gap-2.5"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span>{successMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              data-testid="admin-licenses-error"
              className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs sm:text-sm text-rose-800 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {isLoading ? (
            <div
              data-testid="admin-licenses-loading"
              className="rounded-2xl border border-[#E2E7EA] bg-white p-10 flex flex-col items-center justify-center gap-2 text-xs text-[#5B6268]"
            >
              <Loader2 className="w-6 h-6 animate-spin text-[#008080]" />
              <span>در حال بارگذاری لایسنس‌های سازمانی...</span>
            </div>
          ) : filteredLicenses.length === 0 ? (
            <div
              data-testid="admin-licenses-empty"
              className="rounded-2xl border border-[#E2E7EA] bg-white p-10 text-center text-xs sm:text-sm text-[#5B6268]"
            >
              هیچ لایسنسی مطابق فیلتر فعلی یافت نشد.
            </div>
          ) : (
            <div className="space-y-3" data-testid="admin-licenses-list">
              {filteredLicenses.map((item) => {
                const isRevoked = item.status === "revoked";
                const isRefunded = Boolean(item.refundedAt || item.refundTransactionId);
                const canRefund = isRefundEligible(item);
                const isEventsOpen = eventsLicenseId === item.id;
                return (
                  <article
                    key={item.id}
                    data-testid={`admin-license-card-${item.id}`}
                    className="rounded-2xl border border-[#E2E7EA] bg-white p-5 space-y-3.5"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-extrabold text-[#1a2226] truncate" dir="ltr">
                            {item.packId}
                          </span>
                          <span
                            data-testid={`admin-license-status-${item.id}`}
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                              isRefunded
                                ? "bg-purple-50 text-purple-800 border border-purple-200"
                                : item.status === "active"
                                  ? "bg-[#e4f4ec] text-[#3d8f6e]"
                                  : isRevoked
                                    ? "bg-[#fde8e8] text-[#b84c4c]"
                                    : "bg-[#fdf2e4] text-[#c2853f]"
                            }`}
                          >
                            {isRefunded
                              ? "بازپرداخت‌شده"
                              : item.status === "active"
                                ? "فعال"
                                : isRevoked
                                  ? "لغوشده"
                                  : "معلق"}
                          </span>
                          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#F7F9FA] border border-[#E2E7EA] text-[#5B6268]">
                            {item.accessType === "subscription"
                              ? "اشتراکی"
                              : item.accessType === "permanent"
                                ? "دائمی"
                                : item.claimMode === "first_claim"
                                  ? "First Claim"
                                  : "Assigned"}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#5B6268]">
                          <span>
                            مالک:{" "}
                            {item.ownerUserId ? (
                              <bdi dir="ltr" className="font-mono text-[#1a2226] break-all">
                                {item.ownerUserId}
                              </bdi>
                            ) : (
                              <span className="text-[#1a2226]">
                                بدون مالک (<bdi dir="ltr">Claim</bdi> نشده)
                              </span>
                            )}
                          </span>
                          <span>
                            دستگاه:{" "}
                            <strong className="text-[#1a2226]">
                              {item.activeDevice?.deviceLabel || (item.activeDevice ? "ثبت‌شده" : "ندارد")}
                            </strong>
                          </span>
                          {typeof item.paidAmount === "number" && item.paidAmount > 0 && (
                            <span>
                              مبلغ پرداختی:{" "}
                              <strong className="text-[#006666]">
                                {formatTomanFa(item.paidAmount)}
                              </strong>
                            </span>
                          )}
                          <span>انتقال کاربر: {toPersianDigits(item.transferCount)}</span>
                          <span>نسل: {toPersianDigits(item.licenseGeneration)}</span>
                        </div>
                        {isRefunded && (
                          <div
                            data-testid={`admin-license-refund-meta-${item.id}`}
                            className="rounded-lg border border-purple-200 bg-purple-50/70 px-3 py-1.5 text-[11px] text-purple-900 flex flex-wrap items-center gap-x-4 gap-y-1"
                          >
                            <span>زمان بازپرداخت: {formatDateTimeFa(item.refundedAt)}</span>
                            {item.refundTransactionId && (
                              <span>
                                شناسه تراکنش:{" "}
                                <bdi dir="ltr" className="font-mono">
                                  {item.refundTransactionId}
                                </bdi>
                              </span>
                            )}
                            {item.refundReason && <span>دلیل: {item.refundReason}</span>}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPolicyPackId(item.packId)}
                          data-testid={`admin-policy-btn-${item.id}`}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#008080]/35 bg-[#f0fafa] px-3 py-2 text-xs font-bold text-[#006666] hover:bg-[#e0f2f2]"
                        >
                          <Settings2 className="w-3.5 h-3.5" />
                          <span>سیاست فروش</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleToggleEvents(item.id)}
                          data-testid={`admin-events-btn-${item.id}`}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] px-3 py-2 text-xs font-bold text-[#3d4f55] hover:border-[#008080]"
                        >
                          <History className="w-3.5 h-3.5" />
                          <span>رویدادها</span>
                        </button>

                        <button
                          type="button"
                          disabled={isRevoked || !item.activeDevice}
                          onClick={(e) => {
                            lastTriggerRef.current = e.currentTarget;
                            setModalError(null);
                            setPendingAction({ type: "deactivate", license: item });
                            setActionReason("");
                          }}
                          data-testid={`admin-deactivate-btn-${item.id}`}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E7EA] bg-white px-3 py-2 text-xs font-bold text-[#3d4f55] hover:border-amber-500 disabled:opacity-40"
                        >
                          <PowerOff className="w-3.5 h-3.5" />
                          <span>Deactivate</span>
                        </button>

                        <button
                          type="button"
                          disabled={isRevoked}
                          onClick={(e) => {
                            lastTriggerRef.current = e.currentTarget;
                            setModalError(null);
                            setPendingAction({ type: "transfer", license: item });
                            setActionReason("");
                          }}
                          data-testid={`admin-transfer-btn-${item.id}`}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E7EA] bg-white px-3 py-2 text-xs font-bold text-[#006666] hover:border-[#008080] disabled:opacity-40"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                          <span>انتقال مدیریتی</span>
                        </button>

                        <button
                          type="button"
                          disabled={!canRefund}
                          onClick={(e) => {
                            lastTriggerRef.current = e.currentTarget;
                            setModalError(null);
                            setPendingAction({ type: "refund", license: item });
                            setActionReason("");
                          }}
                          title={
                            canRefund
                              ? "بازپرداخت مبلغ پرداخت‌شده به کیف پول و لغو دائمی مجوز"
                              : item.accessType === "subscription"
                                ? "مجوز اشتراکی قابل بازپرداخت نیست"
                                : isRefunded
                                  ? "این مجوز قبلاً بازپرداخت شده است"
                                  : isRevoked
                                    ? "مجوز لغوشده قابل بازپرداخت نیست"
                                    : "تراکنش پرداخت معتبر برای بازپرداخت وجود ندارد"
                          }
                          data-testid={`admin-refund-btn-${item.id}`}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-purple-200 bg-purple-50 px-3 py-2 text-xs font-bold text-purple-800 hover:bg-purple-100 disabled:opacity-40"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>بازپرداخت و لغو</span>
                        </button>

                        <button
                          type="button"
                          disabled={isRevoked}
                          onClick={(e) => {
                            lastTriggerRef.current = e.currentTarget;
                            setModalError(null);
                            setPendingAction({ type: "revoke", license: item });
                            setActionReason("");
                          }}
                          data-testid={`admin-revoke-btn-${item.id}`}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          <span>Revoke</span>
                        </button>
                      </div>
                    </div>

                    {isEventsOpen && (
                      <div
                        data-testid={`admin-events-panel-${item.id}`}
                        className="rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] p-3.5 space-y-2"
                      >
                        <div className="text-xs font-bold text-[#006666]">
                          تاریخچه رویدادهای لایسنس
                        </div>
                        {isLoadingEvents ? (
                          <div className="text-xs text-[#5B6268] flex items-center gap-2">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>در حال دریافت رویدادها...</span>
                          </div>
                        ) : events.length === 0 ? (
                          <div className="text-xs text-[#5B6268]">رویدادی ثبت نشده است.</div>
                        ) : (
                          <ul className="space-y-1.5 text-xs">
                            {events.map((ev) => (
                              <li
                                key={ev.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white border border-[#E2E7EA] px-3 py-2"
                              >
                                <span className="font-bold text-[#1a2226]" dir="ltr">
                                  {ev.eventType}
                                </span>
                                <span className="text-[#5B6268]">
                                  {formatDateTimeFa(ev.createdAt)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Pack Sales Policy Modal */}
      {policyPackId && selectedOrgId && (
        <AdminPackPolicyModal
          api={api}
          organizationId={selectedOrgId}
          packId={policyPackId}
          onClose={() => setPolicyPackId(null)}
          onSaved={() => {
            setSuccessMsg("سیاست فروش بسته با موفقیت به‌روزرسانی شد.");
          }}
        />
      )}

      {/* Confirmation Modal requiring mandatory reason */}
      {pendingAction &&
        (() => {
          const modalNode = (
            <div
              role="dialog"
              aria-modal="true"
              dir="rtl"
              data-testid="admin-action-modal-backdrop"
              onClick={(e) => {
                if (e.target === e.currentTarget) closeActionModal();
              }}
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4 pt-[calc(1rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] overscroll-contain"
            >
              <div className="w-full max-w-md max-h-[calc(100dvh-2rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] flex flex-col overflow-hidden rounded-2xl border border-[#E2E7EA] bg-white shadow-lg">
                {/* Header */}
                <div className="flex items-start justify-between gap-2 px-5 pt-4 pb-3 border-b border-[#E2E7EA]/70 shrink-0">
                  <h3 className="text-sm font-extrabold text-[#1a2226] pt-1">
                    {pendingAction.type === "refund"
                      ? "تأیید بازپرداخت و لغو دائمی مجوز"
                      : pendingAction.type === "revoke"
                        ? "تأیید لغو دائمی لایسنس (غیرقابل بازگشت)"
                        : pendingAction.type === "transfer"
                          ? "تأیید انتقال مدیریتی لایسنس"
                          : "تأیید غیرفعال‌سازی دستگاه"}
                  </h3>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={closeActionModal}
                    aria-label="بستن"
                    className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl text-[#5B6268] hover:text-[#1a2226] hover:bg-[#F7F9FA] -m-2 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Scrollable Body */}
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 space-y-4">
                  <div
                    className={`rounded-xl border p-3 text-xs leading-relaxed ${
                      pendingAction.type === "revoke" || pendingAction.type === "refund"
                        ? "border-rose-200 bg-rose-50 text-rose-900"
                        : "border-amber-200 bg-amber-50 text-amber-900"
                    }`}
                  >
                    {pendingAction.type === "refund"
                      ? "هشدار: این عملیات اتمیک و غیرقابل بازگشت است. مبلغ پرداخت‌شده به کیف پول کاربر بازگردانده می‌شود، مجوز دائمی و دستگاه متصل فوراً لغو می‌شوند و در اولین اتصال بعدی Grant قبلی رد خواهد شد."
                      : pendingAction.type === "revoke"
                        ? "هشدار: لغو لایسنس غیرقابل بازگشت است. دستگاه فعال باطل می‌شود و دیگر هیچ دستگاهی اجازه فعال‌سازی این لایسنس را نخواهد داشت."
                        : pendingAction.type === "transfer"
                          ? "دستگاه فعال قبلی باطل می‌شود تا کاربر روی دستگاه جدید فعال‌سازی کند. این عملیات سهمیه انتقال خودسرویس کاربر را مصرف نمی‌کند."
                          : "دستگاه فعال فعلی غیرفعال می‌شود و لایسنس برای فعال‌سازی مجدد آزاد می‌ماند. سهمیه انتقال کاربر تغییر نمی‌کند."}
                  </div>

                  {pendingAction.type === "refund" && (
                    <div
                      data-testid="admin-refund-summary"
                      className="rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] p-3.5 space-y-2 text-xs"
                    >
                      <div className="flex items-center gap-1.5 font-extrabold text-[#006666]">
                        <Wallet className="w-3.5 h-3.5" />
                        <span>جزئیات خرید اولیه و بازپرداخت</span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[#5B6268]">مبلغ قابل بازپرداخت:</span>
                        <strong
                          data-testid="admin-refund-amount"
                          className="text-sm font-extrabold text-[#008080]"
                        >
                          {typeof pendingAction.license.paidAmount === "number"
                            ? formatTomanFa(pendingAction.license.paidAmount)
                            : "—"}
                        </strong>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[#5B6268]">کیف پول دریافت‌کننده (مالک):</span>
                        <bdi dir="ltr" className="font-mono text-[#1a2226] break-all">
                          {pendingAction.license.ownerUserId ?? "—"}
                        </bdi>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[#5B6268]">شناسه تراکنش خرید اولیه:</span>
                        <bdi dir="ltr" className="font-mono text-[#1a2226] break-all">
                          {pendingAction.license.walletTransactionId ?? "—"}
                        </bdi>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[#5B6268]">وضعیت فعلی مجوز:</span>
                        <strong className="text-[#1a2226]">
                          {pendingAction.license.status === "active"
                            ? "فعال (مجوز دائمی)"
                            : pendingAction.license.status === "revoked"
                              ? "لغوشده"
                              : "معلق"}
                        </strong>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[#5B6268]">دستگاه متصل:</span>
                        <strong className="text-[#1a2226]">
                          {pendingAction.license.activeDevice?.deviceLabel ||
                            (pendingAction.license.activeDevice ? "ثبت‌شده" : "ندارد")}
                        </strong>
                      </div>
                    </div>
                  )}

                  {modalError && (
                    <div
                      role="alert"
                      data-testid="admin-action-modal-error"
                      className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 flex items-start gap-2"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                      <span>{modalError}</span>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-[#1a2226]">
                      دلیل عملیات (الزامی)
                    </label>
                    <textarea
                      rows={3}
                      value={actionReason}
                      onChange={(e) => setActionReason(e.target.value)}
                      disabled={isSubmitting}
                      data-testid="admin-action-reason-input"
                      placeholder="دلیل دقیق این عملیات برای ثبت در Audit Log..."
                      className="w-full rounded-xl border border-[#E2E7EA] px-3 py-2 text-base md:text-xs focus:outline-none focus:border-[#008080]"
                    />
                  </div>
                </div>

                {/* Footer */}
                <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[#E2E7EA]/70 bg-[#F7F9FA]/50 shrink-0">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={closeActionModal}
                    className="min-h-[44px] sm:min-h-0 rounded-xl border border-[#E2E7EA] bg-white px-4 py-2 text-xs font-bold text-[#5B6268] hover:bg-[#F7F9FA]"
                  >
                    انصراف
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting || !actionReason.trim()}
                    onClick={() => void handleConfirmAction()}
                    data-testid="admin-confirm-action-btn"
                    className={`min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white disabled:opacity-50 ${
                      pendingAction.type === "revoke" || pendingAction.type === "refund"
                        ? "bg-rose-600 hover:bg-rose-700"
                        : "bg-[#008080] hover:bg-[#006666]"
                    }`}
                  >
                    {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>
                      {pendingAction.type === "refund"
                        ? "تأیید بازپرداخت و لغو"
                        : "تأیید نهایی"}
                    </span>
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
