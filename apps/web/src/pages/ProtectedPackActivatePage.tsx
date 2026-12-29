import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  FileCheck2,
  Loader2,
  Lock,
  ShieldCheck,
  Upload,
  WifiOff,
  Wrench,
} from "lucide-react";
import type { ActivationTransport, ProtectedPackEnvelope } from "@avana/domain";
import { createApiClient, getApiBaseUrl } from "../lib/api/client.js";
import {
  createProtectedPackActivationTransport,
  createProtectedPackApi,
  type SourcePackInspectionResponse,
} from "../lib/api/protected-packs.js";
import {
  activatePackInViewer,
  createBrowserIdbStore,
  type DecryptedAvanaPackPayload,
  formatPackViewerError,
  inspectDeviceLicenseState,
  type PackViewerRecordStatus,
  parseProtectedPackHtml,
} from "../lib/protected-pack/packViewerController.js";
import { useAuth } from "../providers/AuthProvider.js";
import { isUserAdmin } from "../utils/adminPermissions.js";
import { RecipientLicensePanel } from "../components/protected-pack/RecipientLicensePanel.js";

type ActivationStage =
  | "idle"
  | "identifying"
  | "checking_account"
  | "activating_device"
  | "success";

interface FriendlyErrorInfo {
  message: string;
  solution: string;
  requiresSignIn?: boolean;
}

const PROCESS_STEPS: Array<{
  key: Exclude<ActivationStage, "idle">;
  label: string;
}> = [
  { key: "identifying", label: "در حال شناسایی بسته" },
  { key: "checking_account", label: "در حال بررسی حساب کاربری" },
  { key: "activating_device", label: "در حال فعالسازی دستگاه" },
  { key: "success", label: "فعالسازی موفق" },
];

function getStageIndex(stage: ActivationStage): number {
  if (stage === "idle") return -1;
  return PROCESS_STEPS.findIndex((s) => s.key === stage);
}

function buildFriendlyActivationError(err: unknown): FriendlyErrorInfo {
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

  const raw =
    err instanceof Error
      ? err.message
      : typeof apiLike?.message === "string"
        ? apiLike.message
        : "";
  const lower = raw.toLowerCase();
  const code = typeof apiLike?.code === "string" ? apiLike.code : "";
  const statusCode =
    typeof apiLike?.statusCode === "number"
      ? apiLike.statusCode
      : typeof apiLike?.status === "number"
        ? apiLike.status
        : undefined;

  if (
    lower.includes("یک بسته محافظت‌شده معتبر آوانا نیست") ||
    lower.includes("ساختار رمزنگاری بسته محافظت‌شده نامعتبر")
  ) {
    return {
      message: "فایل انتخاب‌شده یک بسته محافظت‌شده معتبر آوانا نیست.",
      solution:
        "فایل HTML اصلی دانلودشده از آوانا را بدون تغییر یا ویرایش مجدداً انتخاب کنید.",
    };
  }

  if (lower.includes("indexeddb") || lower.includes("حافظه امن")) {
    return {
      message: "مرورگر اجازه ذخیره‌سازی امن اطلاعات فعالسازی را نمی‌دهد.",
      solution:
        "از حالت عادی مرورگر (غیر از حالت ناشناس/Incognito) استفاده کنید و مطمئن شوید ذخیره‌سازی مرورگر فعال است.",
    };
  }

  if (lower.includes("operationerror") || lower.includes("decrypt")) {
    return {
      message:
        "رمز اختصاصی واردشده نادرست است یا فایل بسته دچار تغییر شده است.",
      solution:
        "از صحت رمز اختصاصی بسته (حروف کوچک و بزرگ و زبان صفحه‌کلید) مطمئن شوید و دوباره تلاش کنید.",
    };
  }

  if (
    apiLike?.isTimeout === true ||
    code === "timeout" ||
    statusCode === 408 ||
    lower.includes("timeout")
  ) {
    return {
      message: "پاسخگویی سرور بیش از حد طول کشید.",
      solution:
        "اتصال اینترنت خود را بررسی کرده و چند لحظه بعد دوباره روی دکمه فعالسازی کلیک کنید.",
    };
  }

  if (
    apiLike?.isNetworkError === true ||
    code === "service_unavailable" ||
    statusCode === 503 ||
    lower.includes("network") ||
    lower.includes("failed to fetch")
  ) {
    return {
      message: "ارتباط با سرور آوانا برقرار نشد.",
      solution:
        "اتصال اینترنت خود را بررسی کنید و پس از برقراری اتصال دوباره تلاش کنید.",
    };
  }

  if (
    code === "unauthorized" ||
    statusCode === 401 ||
    lower.includes("401")
  ) {
    return {
      message: "نشست کاربری شما معتبر نیست یا منقضی شده است.",
      solution:
        "دوباره وارد حساب کاربری آوانا شوید و فرآیند فعالسازی را تکرار کنید.",
      requiresSignIn: true,
    };
  }

  if (lower.includes("revoked") || lower.includes("لغو") || lower.includes("غیرفعال شده")) {
    return {
      message: "این مجوز یا دستگاه غیرفعال شده است.",
      solution:
        "برای بررسی وضعیت مجوز یا بازیابی دسترسی، با پشتیبانی آوانا یا مدیر سازمان تماس بگیرید.",
    };
  }

  if (code === "forbidden" || statusCode === 403 || lower.includes("403")) {
    if (lower.includes("رمز اختصاصی")) {
      return {
        message: "رمز اختصاصی بسته نادرست است. فعال‌سازی انجام نشد.",
        solution:
          "از صحت رمز اختصاصی بسته (حروف کوچک و بزرگ و زبان صفحه‌کلید) مطمئن شوید و دوباره تلاش کنید.",
      };
    }
    return {
      message: "این بسته متعلق به حساب کاربری دیگری است. لطفاً با همان حساب وارد شوید.",
      solution:
        "مطمئن شوید با همان حسابی که بسته را دریافت کرده‌اید وارد سایت شده‌اید.",
    };
  }

  if (code === "conflict" || statusCode === 409) {
    return {
      message: "این بسته قبلاً روی یک دستگاه دیگر فعال شده است.",
      solution:
        "هر بسته فقط روی یک دستگاه قابل استفاده است. در صورت تعویض دستگاه یا مرورگر، از بخش «انتقال لایسنس» در پنل کاربری اقدام کنید.",
    };
  }

  if (code === "not_found" || statusCode === 404) {
    return {
      message: "اطلاعات مجوز این بسته در سرور یافت نشد.",
      solution:
        "مطمئن شوید فایل بسته را از پنل رسمی آوانا دریافت کرده‌اید یا با پشتیبانی تماس بگیرید.",
    };
  }

  if (code === "too_many_requests" || statusCode === 429) {
    return {
      message: "تعداد تلاش‌های ناموفق بیش از حد مجاز بوده است.",
      solution:
        "لطفاً چند دقیقه صبر کنید و سپس با رمز اختصاصی صحیح دوباره تلاش کنید.",
    };
  }

  const fallbackMsg = formatPackViewerError(err);
  return {
    message: fallbackMsg,
    solution:
      "فایل بسته و رمز اختصاصی را بررسی کرده و در صورت تکرار خطا با پشتیبانی آوانا تماس بگیرید.",
  };
}

export function ProtectedPackActivatePage() {
  const { isAuthenticated, isLoading: isAuthLoading, user, memberships } =
    useAuth();
  const [searchParams] = useSearchParams();

  const queryLicenseId = searchParams.get("licenseId")?.trim() ?? "";
  const queryPackId = searchParams.get("packId")?.trim() ?? "";
  const queryHasPubSign = Boolean(searchParams.get("pubSign")?.trim());
  const queryHasPubWrap = Boolean(searchParams.get("pubWrap")?.trim());

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [envelope, setEnvelope] = useState<ProtectedPackEnvelope | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [licenseState, setLicenseState] =
    useState<PackViewerRecordStatus>("unactivated");
  const [isLegacyOwnerMissing, setIsLegacyOwnerMissing] = useState(false);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [stage, setStage] = useState<ActivationStage>("idle");
  const [isWorking, setIsWorking] = useState(false);
  const isActivatingRef = useRef(false);

  const [activatedPack, setActivatedPack] =
    useState<DecryptedAvanaPackPayload | null>(null);
  const [sourceInspection, setSourceInspection] =
    useState<SourcePackInspectionResponse | null>(null);
  const [effectiveLicenseIdOverride, setEffectiveLicenseIdOverride] = useState<
    string | null
  >(null);
  const [isClaimingRecipient, setIsClaimingRecipient] = useState(false);
  const [errorInfo, setErrorInfo] = useState<FriendlyErrorInfo | null>(null);
  const [rawDebugError, setRawDebugError] = useState<string | null>(null);
  const [isDebugOpen, setIsDebugOpen] = useState(false);
  const [isDebugUnlocked, setIsDebugUnlocked] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const isAdminOrDev = useMemo(
    () => isUserAdmin(user, memberships) || import.meta.env.DEV,
    [user, memberships],
  );

  const apiBaseUrl = useMemo(() => getApiBaseUrl(), []);
  const apiClient = useMemo(
    () => createApiClient({ baseUrl: apiBaseUrl }),
    [apiBaseUrl],
  );
  const protectedPackApi = useMemo(
    () => createProtectedPackApi(apiClient),
    [apiClient],
  );

  const signInRedirectUrl = useMemo(() => {
    if (typeof window === "undefined") return "/sign-in";
    const target = `${window.location.pathname}${window.location.search}`;
    return `/sign-in?redirect=${encodeURIComponent(target)}`;
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const inspectExistingLicense = useCallback(async (licenseId: string) => {
    if (!licenseId) return;
    setStage("identifying");
    try {
      const idbStore = createBrowserIdbStore();
      const inspected = await inspectDeviceLicenseState({
        licenseId,
        idbStore,
        currentUserId: user?.id ?? null,
      });
      setLicenseState(inspected.status);
      setIsLegacyOwnerMissing(inspected.denialReason === "missing_owner");
      if (inspected.envelope) {
        setEnvelope(inspected.envelope);
      }
      if (inspected.status === "active") {
        setStage("success");
      } else if (inspected.status === "revoked" || inspected.status === "corrupted") {
        setStage("idle");
        setErrorInfo({
          message:
            inspected.errorMessage ??
            "وضعیت فعالسازی این بسته روی دستگاه معتبر نیست.",
          solution:
            inspected.denialReason === "missing_owner"
              ? "برای ثبت مالکیت این بسته با حساب کاربری فعلی، روی دکمه فعالسازی کلیک کنید."
              : inspected.denialReason === "wrong_owner"
                ? "با همان حساب کاربری که بسته را فعال کرده است وارد شوید."
                : inspected.status === "revoked"
                  ? "برای بررسی وضعیت مجوز یا فعالسازی مجدد، با پشتیبانی آوانا یا مدیر سازمان تماس بگیرید."
                  : "فایل HTML بسته را مجدداً انتخاب کنید یا از بخش «انتقال لایسنس» در پنل کاربری اقدام نمایید.",
        });
      } else {
        setStage("idle");
      }
    } catch (err: unknown) {
      setStage("idle");
      setRawDebugError(err instanceof Error ? err.message : String(err));
    }
  }, [user?.id]);

  useEffect(() => {
    if (!isAuthenticated || !queryLicenseId) return;
    void inspectExistingLicense(queryLicenseId);
  }, [inspectExistingLicense, isAuthenticated, queryLicenseId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleWindowDragOver = (e: globalThis.DragEvent) => {
      e.preventDefault();
    };
    const handleWindowDrop = (e: globalThis.DragEvent) => {
      e.preventDefault();
      setIsDraggingOver(false);
    };
    window.addEventListener("dragover", handleWindowDragOver);
    window.addEventListener("drop", handleWindowDrop);
    return () => {
      window.removeEventListener("dragover", handleWindowDragOver);
      window.removeEventListener("drop", handleWindowDrop);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !isAdminOrDev) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      const tagName = target?.tagName?.toLowerCase();
      if (
        tagName === "input" ||
        tagName === "textarea" ||
        tagName === "select" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.code === "KeyA" || e.key.toLowerCase() === "a" || e.key === "ش") {
        e.preventDefault();
        setIsDebugUnlocked((prev) => {
          const next = !prev;
          if (next) setIsDebugOpen(true);
          return next;
        });
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isAdminOrDev]);

  const processSelectedFile = async (file: File) => {
    setErrorInfo(null);
    setRawDebugError(null);
    setActivatedPack(null);
    setStage("identifying");

    try {
      const html = await file.text();
      const parsedEnvelope = parseProtectedPackHtml(html);

      if (queryLicenseId && parsedEnvelope.licenseId !== queryLicenseId) {
        setEnvelope(null);
        setSelectedFileName(null);
        setStage("idle");
        setErrorInfo({
          message: "فایل انتخاب‌شده با بسته درخواستی مطابقت ندارد.",
          solution:
            "لطفاً همان فایل HTML بسته‌ای را انتخاب کنید که قصد فعالسازی آن را دارید.",
        });
        return;
      }

      setEnvelope(parsedEnvelope);
      setSelectedFileName(file.name);

      const idbStore = createBrowserIdbStore();
      const inspected = await inspectDeviceLicenseState({
        licenseId: parsedEnvelope.licenseId,
        envelope: parsedEnvelope,
        idbStore,
        currentUserId: user?.id ?? null,
      });
      setLicenseState(inspected.status);
      setIsLegacyOwnerMissing(inspected.denialReason === "missing_owner");

      if (inspected.status === "active") {
        setStage("success");
      } else if (inspected.status === "revoked" || inspected.status === "corrupted") {
        setStage("idle");
        setErrorInfo({
          message:
            inspected.errorMessage ??
            "وضعیت فعالسازی این بسته روی دستگاه معتبر نیست.",
          solution:
            inspected.denialReason === "missing_owner"
              ? "برای ثبت مالکیت این بسته با حساب کاربری فعلی، روی دکمه فعالسازی کلیک کنید."
              : inspected.denialReason === "wrong_owner"
                ? "با همان حساب کاربری که بسته را فعال کرده است وارد شوید."
                : inspected.status === "revoked"
                  ? "برای بازیابی دسترسی با پشتیبانی آوانا یا مدیر سازمان تماس بگیرید."
                  : "اطلاعات قبلی دستگاه آسیب دیده است. از بخش «انتقال لایسنس» در حساب کاربری خود اقدام کنید.",
        });
      } else {
        setStage("idle");
      }
    } catch (err: unknown) {
      setEnvelope(null);
      setSelectedFileName(null);
      setStage("idle");
      setRawDebugError(err instanceof Error ? err.message : String(err));
      setErrorInfo(buildFriendlyActivationError(err));
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await processSelectedFile(file);
    } finally {
      e.target.value = "";
    }
  };

  const handleDragEnter = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isWorking) {
      setIsDraggingOver(true);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = isWorking ? "none" : "copy";
    if (!isWorking && !isDraggingOver) {
      setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const nextTarget = e.relatedTarget as Node | null;
    if (!nextTarget || !e.currentTarget.contains(nextTarget)) {
      setIsDraggingOver(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    if (isWorking) return;
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    void processSelectedFile(file);
  };

  const requiresPassword = envelope?.formatVersion === 1;

  useEffect(() => {
    if (!isAuthenticated || !envelope || !isOnline) {
      setSourceInspection(null);
      setEffectiveLicenseIdOverride(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        if (typeof protectedPackApi.inspectSourcePack !== "function") return;
        const inspected = await protectedPackApi.inspectSourcePack(
          envelope.licenseId,
        );
        if (cancelled) return;
        setSourceInspection(inspected);
        if (
          inspected.status === "already_claimed" &&
          inspected.effectiveLicense?.id
        ) {
          setEffectiveLicenseIdOverride(inspected.effectiveLicense.id);
          try {
            const idbStore = createBrowserIdbStore();
            const localRec = await inspectDeviceLicenseState({
              licenseId: inspected.effectiveLicense.id,
              envelope,
              idbStore,
              currentUserId: user?.id ?? null,
            });
            if (!cancelled && localRec.status !== "unactivated") {
              setLicenseState(localRec.status);
              if (localRec.status === "active") {
                setStage("success");
              }
            }
          } catch {
            // Leave existing state
          }
        } else {
          setEffectiveLicenseIdOverride(null);
        }
      } catch {
        // Silently ignore inspect failures (e.g. legacy mock/offline) so standard flow is unaffected
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [envelope, isAuthenticated, isOnline, protectedPackApi, user?.id]);

  const handleActivate = async (licenseIdOverrideParam?: string) => {
    const resolvedLicenseIdOverride =
      licenseIdOverrideParam ?? effectiveLicenseIdOverride ?? undefined;
    if (
      !envelope ||
      (requiresPassword && !password.trim()) ||
      isWorking ||
      isActivatingRef.current
    ) {
      return;
    }

    if (!isOnline) {
      setErrorInfo({
        message: "در حال حاضر به اینترنت متصل نیستید.",
        solution:
          "فعالسازی اولیه نیازمند اتصال اینترنت است. اتصال خود را برقرار کرده و دوباره تلاش کنید.",
      });
      return;
    }

    isActivatingRef.current = true;
    setIsWorking(true);
    setErrorInfo(null);
    setRawDebugError(null);
    setStage("checking_account");

    try {
      const idbStore = createBrowserIdbStore();
      const baseTransport = createProtectedPackActivationTransport(
        protectedPackApi,
        typeof navigator !== "undefined" ? navigator.platform : "Web Browser",
      );
      const trackedTransport: ActivationTransport = {
        async requestChallenge(input) {
          setStage("checking_account");
          return baseTransport.requestChallenge(input);
        },
        async submitActivation(input) {
          setStage("activating_device");
          return baseTransport.submitActivation(input);
        },
      };

      const result = await activatePackInViewer({
        envelope,
        ...(resolvedLicenseIdOverride
          ? { licenseIdOverride: resolvedLicenseIdOverride }
          : {}),
        ...(requiresPassword ? { password } : {}),
        ownerUserId: user?.id ?? null,
        idbStore,
        transport: trackedTransport,
      });

      setPassword("");
      setIsLegacyOwnerMissing(false);
      setLicenseState("active");
      setActivatedPack(result.pack);
      setStage("success");
    } catch (err: unknown) {
      setStage("idle");
      setRawDebugError(err instanceof Error ? err.message : String(err));
      setErrorInfo(buildFriendlyActivationError(err));
      try {
        const idbStore = createBrowserIdbStore();
        const inspected = await inspectDeviceLicenseState({
          licenseId: resolvedLicenseIdOverride ?? envelope.licenseId,
          envelope,
          idbStore,
          currentUserId: user?.id ?? null,
        });
        setLicenseState(inspected.status);
        setIsLegacyOwnerMissing(inspected.denialReason === "missing_owner");
      } catch {
        // Keep primary activation error message
      }
    } finally {
      isActivatingRef.current = false;
      setIsWorking(false);
    }
  };

  const refreshSourceInspection = useCallback(async () => {
    if (!envelope || !isAuthenticated || !isOnline) return;
    if (typeof protectedPackApi.inspectSourcePack !== "function") return;
    const inspected = await protectedPackApi.inspectSourcePack(envelope.licenseId);
    setSourceInspection(inspected);
    if (
      inspected.status === "already_claimed" &&
      inspected.effectiveLicense?.id
    ) {
      setEffectiveLicenseIdOverride(inspected.effectiveLicense.id);
    }
  }, [envelope, isAuthenticated, isOnline, protectedPackApi]);

  const handlePurchasePermanent = async (idempotencyKey: string) => {
    if (!envelope || !isOnline || isWorking) return;
    setErrorInfo(null);
    setRawDebugError(null);
    const existingLicenseId = sourceInspection?.effectiveLicense?.id;
    const purchaseRes =
      existingLicenseId && sourceInspection?.status === "already_claimed"
        ? await protectedPackApi.purchaseLicense(existingLicenseId, idempotencyKey)
        : await protectedPackApi.purchaseFromSource(envelope.licenseId, idempotencyKey);
    const nextLicenseId = purchaseRes.license.id;
    setEffectiveLicenseIdOverride(nextLicenseId);
    setSourceInspection((prev) =>
      prev
        ? {
            ...prev,
            status: "already_claimed",
            canClaim: false,
            canUpgradeToPermanent: false,
            effectiveLicense: purchaseRes.license,
          }
        : prev,
    );
    if (purchaseRes.license.status === "active" && !existingLicenseId) {
      await handleActivate(nextLicenseId);
    }
  };

  const handleClaimRecipientLicense = async () => {
    if (!envelope || !isOnline || isClaimingRecipient || isWorking) return;
    setIsClaimingRecipient(true);
    setErrorInfo(null);
    setRawDebugError(null);
    try {
      const claimRes = await protectedPackApi.claimRecipientLicense(
        envelope.licenseId,
      );
      const newLicenseId = claimRes.license.id;
      setEffectiveLicenseIdOverride(newLicenseId);
      setSourceInspection((prev) =>
        prev
          ? {
              ...prev,
              status: "already_claimed",
              canClaim: false,
              effectiveLicense: claimRes.license,
            }
          : prev,
      );
      setIsClaimingRecipient(false);
      await handleActivate(newLicenseId);
    } catch (err: unknown) {
      setRawDebugError(err instanceof Error ? err.message : String(err));
      setErrorInfo(buildFriendlyActivationError(err));
      setIsClaimingRecipient(false);
    }
  };

  const activeLicenseId =
    effectiveLicenseIdOverride || envelope?.licenseId || queryLicenseId;
  const activePackId = envelope?.packId || queryPackId;
  const packViewerHref = activeLicenseId
    ? `/pack-viewer?licenseId=${encodeURIComponent(activeLicenseId)}`
    : "/pack-viewer";

  const activeStageIndex = getStageIndex(stage);

  return (
    <div
      dir="rtl"
      className="min-h-screen bg-[#F7F9FA] text-[#1a2226] py-8 pt-[calc(2rem+env(safe-area-inset-top,0px))] pb-[calc(6rem+env(safe-area-inset-bottom,0px))] pl-[calc(1rem+env(safe-area-inset-left,0px))] pr-[calc(1rem+env(safe-area-inset-right,0px))] sm:pl-[calc(1.5rem+env(safe-area-inset-left,0px))] sm:pr-[calc(1.5rem+env(safe-area-inset-right,0px))]"
    >
      <div className="max-w-3xl mx-auto space-y-5">
        {/* Main Light-first AVANA Card */}
        <div className="rounded-2xl border border-[#E2E7EA] bg-white p-5 sm:p-7 shadow-xs space-y-6">
          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-[#006666]/10 text-[#006666] flex items-center justify-center shrink-0">
                <img
                  src="/brand/avana-logo.svg"
                  alt="AVANA"
                  className="w-6 h-6 object-contain"
                />
              </div>
              <div className="space-y-1">
                <h1 className="text-base sm:text-lg font-extrabold text-[#006666]">
                  فعالسازی بسته آموزشی آوانا
                </h1>
                <p className="text-xs sm:text-sm text-[#5B6268] leading-relaxed">
                  بسته را انتخاب کنید تا مالکیت حساب کاربری شما بررسی و روی این دستگاه فعال شود.
                </p>
              </div>
            </div>

            {!isOnline && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#fdf2e4] text-[#c2853f] px-2.5 py-1 text-[11px] font-bold shrink-0">
                <WifiOff className="w-3.5 h-3.5" />
                <span>آفلاین</span>
              </span>
            )}
          </div>

          {/* Auth Loading State */}
          {isAuthLoading ? (
            <div
              data-testid="protected-pack-auth-checking"
              className="rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] p-5 flex items-center justify-center gap-3 text-xs sm:text-sm font-bold text-[#006666]"
            >
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>در حال بررسی حساب کاربری</span>
            </div>
          ) : !isAuthenticated ? (
            /* Unauthenticated Prompt */
            <div
              data-testid="protected-pack-auth-required"
              className="rounded-xl border border-amber-500/30 bg-amber-50/80 p-5 space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-amber-500/15 text-amber-700 flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-sm font-bold text-[#1a2226]">
                    ورود به حساب کاربری آوانا
                  </h2>
                  <p className="text-xs text-[#5B6268] leading-relaxed">
                    برای فعالسازی بسته روی این دستگاه، ابتدا باید وارد حساب کاربری خود شوید.
                  </p>
                </div>
              </div>
              <Link
                to={signInRedirectUrl}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#008080] hover:bg-[#006666] text-white text-xs sm:text-sm font-bold transition-colors"
              >
                <span>ورود به حساب کاربری آوانا</span>
                <ArrowLeft className="w-4 h-4" />
              </Link>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Authenticated User Summary */}
              <div className="text-xs text-[#5B6268] flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#F7F9FA] border border-[#E2E7EA]">
                <span>حساب کاربری:</span>
                <span className="font-bold text-[#1a2226]" dir="ltr">
                  {user?.email || user?.name || "کاربر آوانا"}
                </span>
              </div>

              {/* Process Status Steps */}
              {stage !== "idle" && (
                <div
                  data-testid="activation-progress-stepper"
                  aria-live="polite"
                  className="rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] p-4 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {PROCESS_STEPS.map((step, idx) => {
                      const isDone =
                        stage === "success" || idx < activeStageIndex;
                      const isCurrent =
                        stage !== "success" && idx === activeStageIndex;
                      return (
                        <div
                          key={step.key}
                          data-testid={`activation-step-${step.key}`}
                          className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-bold border transition-colors ${
                            isDone
                              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                              : isCurrent
                                ? "border-[#008080]/40 bg-[#f0fafa] text-[#006666]"
                                : "border-transparent bg-white/70 text-[#5B6268]"
                          }`}
                        >
                          {isDone ? (
                            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                          ) : isCurrent ? (
                            <Loader2 className="w-4 h-4 shrink-0 animate-spin text-[#008080]" />
                          ) : (
                            <span className="w-4 h-4 rounded-full border border-[#cbd5e1] shrink-0" />
                          )}
                          <span>{step.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Friendly Error Message + Solution */}
              {errorInfo && (
                <div
                  role="alert"
                  data-testid="protected-pack-activate-error"
                  className="rounded-xl border border-rose-200 bg-rose-50/90 p-4 space-y-2 text-xs"
                >
                  <div className="flex items-start gap-2.5 text-rose-800 font-bold">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errorInfo.message}</span>
                  </div>
                  <p className="text-rose-700 leading-relaxed pr-6">
                    <strong className="font-bold">راهکار: </strong>
                    {errorInfo.solution}
                  </p>
                  {errorInfo.requiresSignIn && (
                    <div className="pr-6 pt-1">
                      <Link
                        to={signInRedirectUrl}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#008080] text-white font-bold hover:bg-[#006666]"
                      >
                        <span>ورود مجدد به حساب کاربری</span>
                      </Link>
                    </div>
                  )}
                </div>
              )}

              {/* Success State */}
              {stage === "success" ? (
                <div
                  data-testid="activation-success-box"
                  className="rounded-xl border border-[#E2E7EA] border-t-4 border-t-[#008080] bg-[#F7F9FA] p-5 space-y-4"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[#008080]/10 text-[#006666] flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <h2 className="text-sm sm:text-base font-extrabold text-[#006666]">
                        فعالسازی موفق
                      </h2>
                      <p className="text-xs sm:text-[13px] text-[#374151] leading-relaxed">
                        {activatedPack?.title
                          ? `بسته «${activatedPack.title}» با موفقیت روی این دستگاه فعال شد و از این پس به‌صورت آفلاین نیز در دسترس است.`
                          : "این بسته با موفقیت روی دستگاه شما فعال شده است و می‌توانید بدون نیاز به ورود مجدد رمز، آن را مطالعه کنید."}
                      </p>
                    </div>
                  </div>

                  <Link
                    to={packViewerHref}
                    data-testid="open-in-pack-viewer-button"
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#008080] hover:bg-[#006666] text-white text-xs sm:text-sm font-bold transition-colors"
                  >
                    <span>باز کردن بسته در Pack Viewer</span>
                    <ArrowLeft className="w-4 h-4" />
                  </Link>
                </div>
              ) : (
                /* Step 1: Select Pack File (or open via Pack Viewer) + Step 2: Password + Activate */
                <div className="space-y-4">
                  {/* Pack File Picker */}
                  <div className="space-y-2.5">
                    <label
                      data-testid="protected-pack-dropzone"
                      onDragEnter={handleDragEnter}
                      onDragOver={handleDragOver}
                      onDragLeave={handleDragLeave}
                      onDrop={handleDrop}
                      className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center cursor-pointer transition-colors ${
                        isDraggingOver
                          ? "border-[#006666] bg-[#d7efef] text-[#004d4d] ring-4 ring-[#008080]/15"
                          : envelope
                            ? "border-[#008080] bg-[#f0fafa] text-[#006666]"
                            : "border-[#008080]/70 bg-[#f0fafa] text-[#006666] hover:bg-[#e0f2f2]"
                      }`}
                    >
                      {envelope ? (
                        <FileCheck2 className="w-6 h-6 text-[#006666]" />
                      ) : (
                        <Upload className="w-6 h-6 text-[#008080]" />
                      )}
                      <div className="space-y-0.5">
                        <div className="text-xs sm:text-sm font-bold">
                          {isDraggingOver
                            ? "فایل بسته را اینجا رها کنید"
                            : envelope
                              ? selectedFileName
                                ? `فایل «${selectedFileName}» آماده فعالسازی است`
                                : "بسته آموزشی شناسایی شد"
                              : "انتخاب فایل بسته محافظت‌شده (HTML)"}
                        </div>
                        <div className="text-[11px] text-[#5B6268]">
                          {isDraggingOver
                            ? "فایل در همین صفحه خوانده و بررسی می‌شود"
                            : envelope
                              ? "برای تغییر فایل، مجدداً کلیک کنید یا فایل جدید را اینجا بکشید"
                              : "فایل دانلودشده را اینجا بکشید و رها کنید یا کلیک کنید تا انتخاب شود"}
                        </div>
                      </div>
                      <input
                        type="file"
                        accept=".html,text/html"
                        onChange={(e) => void handleFileChange(e)}
                        disabled={isWorking}
                        data-testid="protected-pack-file-input"
                        className="hidden"
                      />
                    </label>

                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 text-[11px] text-[#5B6268] px-1">
                      <span>یا مدیریت مستقیم در نمایشگر آفلاین آوانا:</span>
                      <Link
                        to={packViewerHref}
                        className="inline-flex items-center gap-1 font-bold text-[#006666] hover:underline whitespace-nowrap shrink-0 self-start sm:self-auto"
                      >
                        <span>
                          باز کردن <bdi dir="ltr">Pack Viewer</bdi>
                        </span>
                        <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                      </Link>
                    </div>
                  </div>

                  {/* Password (legacy v1 only) & Activate Button (shown once pack is identified and not blocked) */}
                  {envelope &&
                    licenseState !== "revoked" &&
                    (licenseState !== "corrupted" || isLegacyOwnerMissing) && (
                      <div className="space-y-4 rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] p-4">
                        {requiresPassword ? (
                          <div className="space-y-1.5">
                            <label
                              htmlFor="protected-pack-password"
                              className="block text-xs font-bold text-[#1a2226]"
                            >
                              رمز اختصاصی بسته (نسخه قدیمی)
                            </label>
                            <div className="relative">
                              <input
                                id="protected-pack-password"
                                type={showPassword ? "text" : "password"}
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" && password.trim() && !isWorking) {
                                    void handleActivate();
                                  }
                                }}
                                disabled={isWorking}
                                autoComplete="off"
                                data-testid="protected-pack-password-input"
                                placeholder="رمز اختصاصی بسته را وارد کنید..."
                                className="w-full rounded-xl border border-[#E2E7EA] bg-white px-3.5 py-2.5 pl-12 text-base md:text-sm focus:outline-none focus:border-[#008080]"
                              />
                              <button
                                type="button"
                                onClick={() => setShowPassword((prev) => !prev)}
                                aria-label={
                                  showPassword ? "مخفی کردن رمز" : "نمایش رمز"
                                }
                                className="absolute left-1 top-1/2 -translate-y-1/2 text-[#5B6268] hover:text-[#1a2226] min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg"
                              >
                                {showPassword ? (
                                  <EyeOff className="w-4 h-4" />
                                ) : (
                                  <Eye className="w-4 h-4" />
                                )}
                              </button>
                            </div>
                            <p className="text-[11px] text-[#5B6268]">
                              این فایل با نسخه قدیمی رمزدار ساخته شده است و رمز آن فقط یک‌بار برای فعالسازی این دستگاه دریافت می‌شود.
                            </p>
                          </div>
                        ) : (
                          <div className="flex items-start gap-2.5 rounded-xl border border-[#008080]/25 border-r-4 border-r-[#008080] bg-[#f0fafa] px-4 py-3.5">
                            <ShieldCheck className="w-4.5 h-4.5 text-[#006666] shrink-0 mt-0.5" />
                            <p
                              data-testid="protected-pack-passwordless-notice"
                              className="text-xs sm:text-[13px] font-medium text-[#1a2226] leading-relaxed"
                            >
                              مالکیت این بسته از طریق <strong className="font-bold text-[#006666]">حساب کاربری آوانای شما</strong> بررسی و <strong className="font-bold text-[#006666]">بدون نیاز به رمز عبور</strong>، فقط روی همین دستگاه فعال می‌شود. پس از فعالسازی می‌توانید از بخش Pack Viewer <strong className="font-bold text-[#006666]">به‌صورت آفلاین</strong> مطالعه کنید.
                            </p>
                          </div>
                        )}

                        {sourceInspection &&
                        (sourceInspection.status === "claimable" ||
                          sourceInspection.status === "already_claimed" ||
                          sourceInspection.status === "claim_disabled" ||
                          sourceInspection.status === "source_revoked" ||
                          sourceInspection.status === "recipient_revoked" ||
                          sourceInspection.status ===
                            "derived_source_not_allowed") ? (
                          <RecipientLicensePanel
                            inspection={sourceInspection}
                            isOnline={isOnline}
                            isBusy={isClaimingRecipient || isWorking}
                            onClaimWithSubscription={handleClaimRecipientLicense}
                            onPurchasePermanent={handlePurchasePermanent}
                            onRefreshStatus={refreshSourceInspection}
                            onActivateExisting={
                              sourceInspection.status === "already_claimed" &&
                              sourceInspection.effectiveLicense?.status === "active"
                                ? () => void handleActivate(sourceInspection.effectiveLicense?.id)
                                : undefined
                            }
                            testIdPrefix="protected-pack-recipient"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleActivate()}
                            disabled={
                              isWorking || (requiresPassword && !password.trim())
                            }
                            data-testid="protected-pack-activate-button"
                            className="w-full py-2.5 px-4 rounded-xl bg-[#008080] hover:bg-[#006666] disabled:opacity-50 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors"
                          >
                            {isWorking ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                <span>در حال فعالسازی دستگاه...</span>
                              </>
                            ) : (
                              <>
                                <ShieldCheck className="w-4 h-4" />
                                <span>فعالسازی بسته</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Admin / Developer Technical Diagnostics Panel (hidden until Shift+A / Shift+ش) */}
        {isAdminOrDev && isDebugUnlocked && (
          <div
            data-testid="protected-pack-admin-debug"
            className="rounded-2xl border border-[#E2E7EA] bg-white overflow-hidden"
          >
            <button
              type="button"
              onClick={() => setIsDebugOpen((prev) => !prev)}
              className="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-[#5B6268] hover:bg-[#F7F9FA] transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <Wrench className="w-3.5 h-3.5" />
                <span>اطلاعات فنی و عیب‌یابی (ادمین / توسعه‌دهنده)</span>
              </span>
              <ChevronDown
                className={`w-4 h-4 transition-transform ${
                  isDebugOpen ? "rotate-180" : ""
                }`}
              />
            </button>
            {isDebugOpen && (
              <div
                dir="ltr"
                className="px-4 pb-4 pt-2 border-t border-[#E2E7EA] bg-[#F7F9FA] text-left text-[11px] font-mono text-[#2d383d] space-y-1.5"
              >
                <div>stage: {stage}</div>
                <div>licenseState: {licenseState}</div>
                <div>licenseId: {activeLicenseId || "—"}</div>
                <div>packId: {activePackId || "—"}</div>
                <div>queryPubSign: {queryHasPubSign ? "present" : "none"}</div>
                <div>queryPubWrap: {queryHasPubWrap ? "present" : "none"}</div>
                <div>apiBaseUrl: {apiBaseUrl || "(same-origin)"}</div>
                <div>isOnline: {String(isOnline)}</div>
                {rawDebugError && (
                  <div className="text-rose-700 break-all">
                    rawError: {rawDebugError}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
