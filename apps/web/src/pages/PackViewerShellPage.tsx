import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  FolderOpen,
  Layers,
  Lock,
  Network,
  ShieldCheck,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
} from "lucide-react";
import { toPersianDigits } from "@avana/domain";
import type { ProtectedPackEnvelope } from "@avana/domain";
import { createApiClient, getApiBaseUrl } from "../lib/api/client.js";
import {
  createProtectedPackActivationTransport,
  createProtectedPackApi,
  type SourcePackInspectionResponse,
} from "../lib/api/protected-packs.js";
import {
  loadPackStudyProgress,
  savePackStudyProgress,
  type PackMasteryLevel,
  type PackQuizResultSummary,
  type PackStudyProgress,
} from "../lib/protected-pack/packProgressStorage.js";
import {
  activatePackInViewer,
  createBrowserIdbStore,
  type DecryptedAvanaPackPayload,
  type DevicePackListItem,
  findRecipientLicenseRecordBySourceEnvelope,
  formatPackViewerError,
  inspectDeviceLicenseState,
  listDevicePacks,
  type PackSectionKey,
  type PackViewerRecordStatus,
  parseProtectedPackHtml,
  unlockPackOfflineInViewer,
} from "../lib/protected-pack/packViewerController.js";
import { PackFlashcardViewer } from "../components/pack-viewer/PackFlashcardViewer.js";
import { PackIntroViewer } from "../components/pack-viewer/PackIntroViewer.js";
import { PackLessonViewer } from "../components/pack-viewer/PackLessonViewer.js";
import { PackMindMapViewer } from "../components/pack-viewer/PackMindMapViewer.js";
import { PackQuizViewer } from "../components/pack-viewer/PackQuizViewer.js";
import { PackReviewSummaryViewer } from "../components/pack-viewer/PackReviewSummaryViewer.js";
import { PACK_VIEWER_USER_ID_KEY, useAuth } from "../providers/AuthProvider.js";
import { RecipientLicensePanel } from "../components/protected-pack/RecipientLicensePanel.js";

type PackViewerActiveSection = "intro" | PackSectionKey;

const SECTION_META: Record<
  PackViewerActiveSection,
  { label: string; icon: typeof BookOpen }
> = {
  intro: { label: "معرفی بسته", icon: FolderOpen },
  lesson: { label: "درسنامه", icon: BookOpen },
  flashcards: { label: "فلش‌کارت‌ها", icon: Layers },
  quiz: { label: "آزمون تعاملی", icon: ClipboardCheck },
  review_summary: { label: "خلاصه مروری", icon: FileText },
  mind_map: { label: "نقشه ذهنی", icon: Network },
};

function getInitialSectionForPack(
  pack: DecryptedAvanaPackPayload,
  savedSection?: string,
): PackViewerActiveSection {
  if (
    savedSection &&
    (savedSection === "intro" ||
      pack.availableSections.includes(savedSection as PackSectionKey))
  ) {
    return savedSection as PackViewerActiveSection;
  }
  return "intro";
}

export function PackViewerShellPage() {
  const { isAuthenticated, isLoading: isAuthLoading, user } = useAuth();
  const [storedUserId, setStoredUserId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      return window.localStorage?.getItem(PACK_VIEWER_USER_ID_KEY) ?? null;
    } catch {
      return null;
    }
  });
  const effectiveUserId = user?.id ?? (isAuthLoading ? null : storedUserId);
  const prevEffectiveUserIdRef = useRef<string | null>(effectiveUserId);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [devicePacks, setDevicePacks] = useState<DevicePackListItem[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [envelope, setEnvelope] = useState<ProtectedPackEnvelope | null>(null);
  const [licenseState, setLicenseState] =
    useState<PackViewerRecordStatus>("unactivated");
  const [password, setPassword] = useState("");
  const [isWorking, setIsWorking] = useState(false);
  const isActivatingRef = useRef(false);
  const [sourceInspection, setSourceInspection] =
    useState<SourcePackInspectionResponse | null>(null);
  const [effectiveLicenseIdOverride, setEffectiveLicenseIdOverride] = useState<
    string | null
  >(null);
  const [isClaimingRecipient, setIsClaimingRecipient] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [decryptedPack, setDecryptedPack] =
    useState<DecryptedAvanaPackPayload | null>(null);
  const [activeSection, setActiveSection] =
    useState<PackViewerActiveSection>("intro");
  const [studyProgress, setStudyProgress] = useState<PackStudyProgress>(() =>
    loadPackStudyProgress("", null),
  );

  const apiClient = useMemo(
    () => createApiClient({ baseUrl: getApiBaseUrl() }),
    [],
  );
  const protectedPackApi = useMemo(
    () => createProtectedPackApi(apiClient),
    [apiClient],
  );

  const refreshDevicePacks = useCallback(async () => {
    setIsLoadingList(true);
    try {
      if (!effectiveUserId) {
        setDevicePacks([]);
        return;
      }
      const idbStore = createBrowserIdbStore();
      const list = await listDevicePacks(idbStore, effectiveUserId);
      setDevicePacks(list);
    } catch (err: unknown) {
      setErrorMsg(formatPackViewerError(err));
    } finally {
      setIsLoadingList(false);
    }
  }, [effectiveUserId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleStorage = (ev: StorageEvent) => {
      if (ev.key === PACK_VIEWER_USER_ID_KEY || ev.key === null) {
        setStoredUserId(ev.newValue ?? null);
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  // Keep offline marker synced with live auth state without overwriting during initial load.
  useEffect(() => {
    if (isAuthLoading) return;
    if (user?.id) {
      setStoredUserId(user.id);
    } else if (typeof window !== "undefined") {
      try {
        setStoredUserId(
          window.localStorage?.getItem(PACK_VIEWER_USER_ID_KEY) ?? null,
        );
      } catch {
        setStoredUserId(null);
      }
    }
  }, [isAuthLoading, user?.id]);

  // Clear in-memory decrypted pack & selection immediately when active account changes or signs out.
  useEffect(() => {
    if (prevEffectiveUserIdRef.current !== effectiveUserId) {
      prevEffectiveUserIdRef.current = effectiveUserId;
      setDecryptedPack(null);
      setEnvelope(null);
      setLicenseState("unactivated");
      setPassword("");
      setErrorMsg(null);
      setSourceInspection(null);
      setEffectiveLicenseIdOverride(null);
      setStudyProgress(loadPackStudyProgress("", null));
    }
  }, [effectiveUserId]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const openUnlockedPack = useCallback(
    (pack: DecryptedAvanaPackPayload) => {
      const loaded = loadPackStudyProgress(pack.packId, effectiveUserId);
      setStudyProgress(loaded);
      setDecryptedPack(pack);
      setActiveSection(getInitialSectionForPack(pack, loaded.lastSection));
    },
    [effectiveUserId],
  );

  const updateStudyProgress = useCallback(
    (updater: (prev: PackStudyProgress) => PackStudyProgress) => {
      setStudyProgress((prev) => {
        const next = updater(prev);
        if (decryptedPack?.packId && effectiveUserId) {
          savePackStudyProgress(decryptedPack.packId, next, effectiveUserId);
        }
        return next;
      });
    },
    [decryptedPack?.packId, effectiveUserId],
  );

  const navigateSection = useCallback(
    (section: PackViewerActiveSection) => {
      setActiveSection(section);
      updateStudyProgress((prev) => ({ ...prev, lastSection: section }));
      if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
        window.scrollTo(0, 0);
      }
    },
    [updateStudyProgress],
  );

  const handleToggleSessionComplete = useCallback(
    (sessionId: string) => {
      updateStudyProgress((prev) => {
        const exists = prev.completedSessions.includes(sessionId);
        return {
          ...prev,
          completedSessions: exists
            ? prev.completedSessions.filter((id) => id !== sessionId)
            : [...prev.completedSessions, sessionId],
        };
      });
    },
    [updateStudyProgress],
  );

  const handleSessionIndexChange = useCallback(
    (idx: number) => {
      updateStudyProgress((prev) => ({ ...prev, lastSessionIndex: idx }));
    },
    [updateStudyProgress],
  );

  const handleMarkCardReviewed = useCallback(
    (cardId: string) => {
      updateStudyProgress((prev) => {
        if (prev.reviewedCards.includes(cardId)) return prev;
        return {
          ...prev,
          reviewedCards: [...prev.reviewedCards, cardId],
        };
      });
    },
    [updateStudyProgress],
  );

  const handleSetCardMastery = useCallback(
    (cardId: string, level: PackMasteryLevel) => {
      updateStudyProgress((prev) => {
        const nextMap = { ...prev.cardMastery, [cardId]: level };
        const nextMastered = Object.keys(nextMap).filter(
          (id) => nextMap[id] === "mastered",
        );
        return {
          ...prev,
          cardMastery: nextMap,
          masteredCards: nextMastered,
        };
      });
    },
    [updateStudyProgress],
  );

  const handleQuizComplete = useCallback(
    (result: PackQuizResultSummary) => {
      updateStudyProgress((prev) => ({ ...prev, quizResults: result }));
    },
    [updateStudyProgress],
  );

  const clearInMemorySession = useCallback(
    (keepSelectedEnvelope: boolean) => {
      setDecryptedPack(null);
      setPassword("");
      setErrorMsg(null);
      if (!keepSelectedEnvelope) {
        setEnvelope(null);
        setLicenseState("unactivated");
      }
      void refreshDevicePacks();
    },
    [refreshDevicePacks],
  );

  useEffect(() => {
    void refreshDevicePacks();

    if (isAuthLoading) return;
    const params = new URLSearchParams(window.location.search);
    const licenseIdParam = params.get("licenseId");
    if (!licenseIdParam) return;

    void (async () => {
      try {
        const idbStore = createBrowserIdbStore();
        const inspected = await inspectDeviceLicenseState({
          licenseId: licenseIdParam,
          idbStore,
          currentUserId: effectiveUserId,
        });
        setLicenseState(inspected.status);
        if (inspected.envelope) {
          setEnvelope(inspected.envelope);
        }
        if (inspected.status === "active" && inspected.envelope) {
          const unlocked = await unlockPackOfflineInViewer({
            licenseId: licenseIdParam,
            envelope: inspected.envelope,
            idbStore,
            currentUserId: effectiveUserId,
          });
          openUnlockedPack(unlocked.pack);
          await refreshDevicePacks();
        } else if (inspected.errorMessage) {
          setErrorMsg(inspected.errorMessage);
        }
      } catch (err: unknown) {
        setErrorMsg(formatPackViewerError(err));
      }
    })();
  }, [effectiveUserId, isAuthLoading, openUnlockedPack, refreshDevicePacks]);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setDecryptedPack(null);
    setPassword("");

    try {
      const html = await file.text();
      const parsedEnvelope = parseProtectedPackHtml(html);
      setEnvelope(parsedEnvelope);

      const idbStore = createBrowserIdbStore();
      let resolvedLicenseId = parsedEnvelope.licenseId;
      let inspected = await inspectDeviceLicenseState({
        licenseId: parsedEnvelope.licenseId,
        envelope: parsedEnvelope,
        idbStore,
        currentUserId: effectiveUserId,
      });

      // Offline-safe fallback for recipients (`L_B`) re-selecting the shared source HTML (`L_A`).
      // Never selects another user's record or a different pack's envelope.
      if (
        effectiveUserId &&
        (inspected.status === "unactivated" ||
          inspected.denialReason === "wrong_owner")
      ) {
        const recipientRec = await findRecipientLicenseRecordBySourceEnvelope({
          sourceEnvelopeLicenseId: parsedEnvelope.licenseId,
          idbStore,
          currentUserId: effectiveUserId,
        });
        if (recipientRec) {
          resolvedLicenseId = recipientRec.licenseId;
          setEffectiveLicenseIdOverride(recipientRec.licenseId);
          inspected = await inspectDeviceLicenseState({
            licenseId: recipientRec.licenseId,
            envelope: parsedEnvelope,
            idbStore,
            currentUserId: effectiveUserId,
          });
        } else {
          setEffectiveLicenseIdOverride(null);
        }
      } else {
        setEffectiveLicenseIdOverride(null);
      }

      setLicenseState(inspected.status);

      if (inspected.status === "active") {
        const unlocked = await unlockPackOfflineInViewer({
          licenseId: resolvedLicenseId,
          envelope: parsedEnvelope,
          idbStore,
          currentUserId: effectiveUserId,
        });
        openUnlockedPack(unlocked.pack);
        await refreshDevicePacks();
      } else if (inspected.errorMessage) {
        setErrorMsg(inspected.errorMessage);
      }
    } catch (err: unknown) {
      setErrorMsg(formatPackViewerError(err));
    } finally {
      e.target.value = "";
    }
  };

  const handleSelectStoredPack = async (item: DevicePackListItem) => {
    setErrorMsg(null);
    setPassword("");
    try {
      const idbStore = createBrowserIdbStore();
      const inspected = await inspectDeviceLicenseState({
        licenseId: item.licenseId,
        idbStore,
        currentUserId: effectiveUserId,
      });
      setLicenseState(inspected.status);
      setEnvelope(inspected.envelope);

      if (inspected.status === "active" && inspected.envelope) {
        const unlocked = await unlockPackOfflineInViewer({
          licenseId: item.licenseId,
          envelope: inspected.envelope,
          idbStore,
          currentUserId: effectiveUserId,
        });
        openUnlockedPack(unlocked.pack);
        await refreshDevicePacks();
      } else if (inspected.errorMessage) {
        setErrorMsg(inspected.errorMessage);
      } else if (!inspected.envelope) {
        setErrorMsg(
          "فایل بسته رمزنگاری‌شده در حافظه یافت نشد. لطفاً فایل HTML بسته را انتخاب کنید.",
        );
      }
    } catch (err: unknown) {
      setErrorMsg(formatPackViewerError(err));
    }
  };

  const handleDeleteStoredRecord = async (licenseId: string) => {
    setErrorMsg(null);
    try {
      const idbStore = createBrowserIdbStore();
      await idbStore.deleteLicenseRecord(licenseId);
      if (envelope?.licenseId === licenseId) {
        setEnvelope(null);
        setLicenseState("unactivated");
      }
      await refreshDevicePacks();
    } catch (err: unknown) {
      setErrorMsg(formatPackViewerError(err));
    }
  };

  const requiresPassword = envelope?.formatVersion === 1;

  useEffect(() => {
    if (!user?.id || !envelope || !isOnline) {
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
              currentUserId: effectiveUserId,
            });
            if (!cancelled && localRec.status !== "unactivated") {
              setLicenseState(localRec.status);
            }
          } catch {
            // Keep existing state
          }
        } else {
          setEffectiveLicenseIdOverride(null);
        }
      } catch {
        // Silently ignore inspect failures (e.g. legacy mock/offline)
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [effectiveUserId, envelope, isOnline, protectedPackApi, user?.id]);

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
    isActivatingRef.current = true;
    setErrorMsg(null);
    setIsWorking(true);
    try {
      const idbStore = createBrowserIdbStore();
      const transport = createProtectedPackActivationTransport(
        protectedPackApi,
        typeof navigator !== "undefined" ? navigator.platform : "Web Browser",
      );
      const result = await activatePackInViewer({
        envelope,
        ...(resolvedLicenseIdOverride
          ? { licenseIdOverride: resolvedLicenseIdOverride }
          : {}),
        ...(requiresPassword ? { password } : {}),
        ownerUserId: user?.id ?? null,
        idbStore,
        transport,
      });
      setPassword("");
      setLicenseState("active");
      openUnlockedPack(result.pack);
      await refreshDevicePacks();
    } catch (err: unknown) {
      setErrorMsg(formatPackViewerError(err));
      try {
        const idbStore = createBrowserIdbStore();
        const inspected = await inspectDeviceLicenseState({
          licenseId: resolvedLicenseIdOverride ?? envelope.licenseId,
          envelope,
          idbStore,
          currentUserId: effectiveUserId,
        });
        setLicenseState(inspected.status);
        await refreshDevicePacks();
      } catch {
        // Keep primary activation error message if inspection fails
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
    setErrorMsg(null);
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
    setErrorMsg(null);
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
      setErrorMsg(formatPackViewerError(err));
      setIsClaimingRecipient(false);
    }
  };

  const handleOfflineUnlock = async () => {
    if (!envelope || isWorking) return;
    setErrorMsg(null);
    setIsWorking(true);
    try {
      const idbStore = createBrowserIdbStore();
      let resolvedLicenseId = effectiveLicenseIdOverride ?? envelope.licenseId;
      if (!effectiveLicenseIdOverride && effectiveUserId) {
        const direct = await inspectDeviceLicenseState({
          licenseId: envelope.licenseId,
          envelope,
          idbStore,
          currentUserId: effectiveUserId,
        });
        if (
          direct.status === "unactivated" ||
          direct.denialReason === "wrong_owner"
        ) {
          const recipientRec = await findRecipientLicenseRecordBySourceEnvelope({
            sourceEnvelopeLicenseId: envelope.licenseId,
            idbStore,
            currentUserId: effectiveUserId,
          });
          if (recipientRec) {
            resolvedLicenseId = recipientRec.licenseId;
            setEffectiveLicenseIdOverride(recipientRec.licenseId);
          }
        }
      }
      const unlocked = await unlockPackOfflineInViewer({
        licenseId: resolvedLicenseId,
        envelope,
        idbStore,
        currentUserId: effectiveUserId,
      });
      openUnlockedPack(unlocked.pack);
      await refreshDevicePacks();
    } catch (err: unknown) {
      setErrorMsg(formatPackViewerError(err));
    } finally {
      setIsWorking(false);
    }
  };

  const availableSectionKeys = useMemo<PackSectionKey[]>(() => {
    if (!decryptedPack) return [];
    const keys: PackSectionKey[] = [];
    if (decryptedPack.lesson && decryptedPack.lesson.sessions.length > 0) {
      keys.push("lesson");
    }
    if (decryptedPack.flashcards && decryptedPack.flashcards.length > 0) {
      keys.push("flashcards");
    }
    if (decryptedPack.quiz && decryptedPack.quiz.questions.length > 0) {
      keys.push("quiz");
    }
    if (decryptedPack.reviewSummary) {
      keys.push("review_summary");
    }
    if (decryptedPack.mindMapHtml) {
      keys.push("mind_map");
    }
    return keys;
  }, [decryptedPack]);

  // Full Study Environment when unlocked
  if (decryptedPack) {
    const navItems: PackViewerActiveSection[] = [
      "intro",
      ...availableSectionKeys,
    ];
    const isMindMapFullBleed =
      activeSection === "mind_map" && Boolean(decryptedPack.mindMapHtml);

    return (
      <div
        dir="rtl"
        className={
          isMindMapFullBleed
            ? "h-screen h-[100dvh] overflow-hidden bg-[#F7F9FA] text-[#1a2226] flex flex-col"
            : "min-h-screen bg-[#F7F9FA] text-[#1a2226] flex flex-col"
        }
      >
        <header className="sticky top-0 z-40 shrink-0 bg-white/95 backdrop-blur-md border-b border-[#E2E7EA] pt-[calc(0.5rem+env(safe-area-inset-top,0px))] pb-2 pl-[calc(0.75rem+env(safe-area-inset-left,0px))] pr-[calc(0.75rem+env(safe-area-inset-right,0px))] lg:pt-[calc(0.625rem+env(safe-area-inset-top,0px))] lg:pb-2.5 lg:px-5">
          <div className="max-w-[1440px] mx-auto flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 lg:gap-3">
            <div className="flex items-center gap-2 min-w-0 flex-1 lg:flex-initial lg:max-w-[340px]">
              <button
                type="button"
                onClick={() => clearInMemorySession(false)}
                aria-label="بازگشت به فهرست"
                className="inline-flex items-center gap-1 rounded-[10px] border border-[#E2E7EA] bg-white px-2.5 sm:px-3 py-1.5 min-h-[40px] lg:min-h-0 text-xs font-bold text-[#3d4f55] hover:border-[#008080] hover:text-[#006666] hover:bg-[#f0fafa] transition-all cursor-pointer shrink-0 whitespace-nowrap"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span className="sm:hidden">بازگشت</span>
                <span className="hidden sm:inline">بازگشت به فهرست</span>
              </button>

              <button
                type="button"
                onClick={() => navigateSection("intro")}
                className="flex items-center gap-2 min-w-0 text-right cursor-pointer bg-transparent border-0 p-0"
              >
                <img
                  src="/brand/avana-logo.svg"
                  alt="AVANA"
                  className="w-8 h-5 object-contain shrink-0 hidden md:block"
                />
                <div className="min-w-0">
                  <div className="text-[13px] sm:text-[14px] font-extrabold text-[#1a2226] leading-[1.3] truncate">
                    {decryptedPack.title}
                  </div>
                  <div className="text-[10.5px] sm:text-[11px] text-[#5B6268] truncate">
                    {decryptedPack.courseTitle} •{" "}
                    {toPersianDigits(availableSectionKeys.length)} بخش
                  </div>
                </div>
              </button>
            </div>

            <div className="order-2 lg:order-3 flex items-center gap-1.5 shrink-0">
              <span
                data-testid="pack-viewer-network-badge"
                className={`inline-flex items-center gap-1 rounded-full px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-bold whitespace-nowrap ${
                  isOnline
                    ? "bg-[#e4f4ec] text-[#3d8f6e]"
                    : "bg-[#fdf2e4] text-[#c2853f]"
                }`}
              >
                {isOnline ? (
                  <>
                    <Wifi className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">آنلاین</span>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">آفلاین</span>
                  </>
                )}
              </span>

              <button
                type="button"
                onClick={() => clearInMemorySession(true)}
                aria-label="قفل کردن"
                className="inline-flex items-center gap-1 rounded-[10px] border border-[#E2E7EA] bg-white px-2.5 sm:px-3 py-1.5 min-h-[40px] lg:min-h-0 text-xs font-bold text-[#1a2226] hover:bg-[#fde8e8] hover:text-[#b84c4c] hover:border-[#e8a0a0] transition-colors cursor-pointer whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5" />
                <span className="sm:hidden">قفل</span>
                <span className="hidden sm:inline">قفل کردن</span>
              </button>
            </div>

            <nav
              aria-label="بخش‌های بسته آموزشی"
              className="order-3 lg:order-2 w-full lg:w-auto flex items-center gap-1.5 flex-nowrap overflow-x-auto lg:overflow-visible [scrollbar-width:none] [&::-webkit-scrollbar]:hidden shrink-0"
            >
              {navItems.map((secKey) => {
                const meta = SECTION_META[secKey];
                const isActive = activeSection === secKey;
                return (
                  <button
                    key={secKey}
                    type="button"
                    onClick={() => navigateSection(secKey)}
                    className={`px-2.5 lg:px-3 py-1.5 min-h-[40px] lg:min-h-0 rounded-[10px] border text-[12px] font-bold cursor-pointer transition-all whitespace-nowrap shrink-0 inline-flex items-center ${
                      isActive
                        ? "bg-[#008080] border-[#008080] text-white"
                        : "bg-white border-[#E2E7EA] text-[#3d4f55] hover:border-[#008080] hover:text-[#008080] hover:bg-[#f0fafa]"
                    }`}
                  >
                    {meta.label}
                  </button>
                );
              })}
            </nav>
          </div>
        </header>

        <main
          className={
            isMindMapFullBleed
              ? "w-full max-w-none p-0 flex-1 min-h-0 overflow-hidden"
              : "flex-1 max-w-[1320px] w-full mx-auto pt-4 pb-[calc(3rem+env(safe-area-inset-bottom,0px))] pl-[calc(0.75rem+env(safe-area-inset-left,0px))] pr-[calc(0.75rem+env(safe-area-inset-right,0px))] sm:px-7 sm:pt-7 sm:pb-[calc(4rem+env(safe-area-inset-bottom,0px))]"
          }
        >
          {availableSectionKeys.length === 0 ? (
            <div className="rounded-2xl border border-[#E2E7EA] bg-white p-8 text-center text-sm text-[#5B6268] shadow-[0_2px_8px_rgba(26,34,38,0.04)]">
              این بسته فاقد بخش آموزشی قابل نمایش است.
            </div>
          ) : activeSection === "intro" ? (
            <PackIntroViewer
              pack={decryptedPack}
              availableSections={availableSectionKeys}
              progress={studyProgress}
              onNavigate={navigateSection}
            />
          ) : activeSection === "lesson" && decryptedPack.lesson ? (
            <PackLessonViewer
              title={decryptedPack.lesson.title}
              sessions={decryptedPack.lesson.sessions}
              completedSessionIds={studyProgress.completedSessions}
              initialSessionIndex={studyProgress.lastSessionIndex}
              onToggleSessionComplete={handleToggleSessionComplete}
              onSessionIndexChange={handleSessionIndexChange}
            />
          ) : activeSection === "flashcards" && decryptedPack.flashcards ? (
            <PackFlashcardViewer
              cards={decryptedPack.flashcards}
              cardMastery={studyProgress.cardMastery}
              onMarkReviewed={handleMarkCardReviewed}
              onSetMastery={handleSetCardMastery}
            />
          ) : activeSection === "quiz" && decryptedPack.quiz ? (
            <PackQuizViewer
              title={decryptedPack.quiz.title}
              questions={decryptedPack.quiz.questions}
              lastQuizResult={studyProgress.quizResults}
              onQuizComplete={handleQuizComplete}
            />
          ) : activeSection === "review_summary" &&
            decryptedPack.reviewSummary ? (
            <PackReviewSummaryViewer
              reviewSummary={decryptedPack.reviewSummary}
            />
          ) : activeSection === "mind_map" ? (
            <PackMindMapViewer mindMapHtml={decryptedPack.mindMapHtml} />
          ) : null}
        </main>
      </div>
    );
  }

  // Pack Management & Activation Home
  return (
    <div
      dir="rtl"
      className="min-h-screen bg-[#F7F9FA] text-[#1a2226] py-8 pt-[calc(2rem+env(safe-area-inset-top,0px))] pb-[calc(2rem+env(safe-area-inset-bottom,0px))] pl-[calc(1rem+env(safe-area-inset-left,0px))] pr-[calc(1rem+env(safe-area-inset-right,0px))] sm:px-6"
    >
      <div className="max-w-3xl mx-auto space-y-5">
        <header className="rounded-2xl border border-[#E2E7EA] bg-white p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/brand/avana-logo.svg"
              alt="AVANA"
              className="w-9 h-9 object-contain"
            />
            <div>
              <h1 className="text-base sm:text-lg font-extrabold text-[#006666]">
                نمایشگر آفلاین AVANA Pack
              </h1>
              <p className="text-xs text-[#5B6268]">
                مدیریت و مطالعه بسته‌های محافظت‌شده آوانا روی این دستگاه
              </p>
            </div>
          </div>

          <span
            data-testid="pack-viewer-network-badge"
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
              isOnline
                ? "bg-[#e4f4ec] text-[#3d8f6e]"
                : "bg-[#fdf2e4] text-[#c2853f]"
            }`}
          >
            {isOnline ? (
              <>
                <Wifi className="w-3.5 h-3.5" />
                <span>آنلاین</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5" />
                <span>آفلاین</span>
              </>
            )}
          </span>
        </header>

        {errorMsg && (
          <div
            role="alert"
            className="rounded-2xl border border-[#e8a0a0] bg-[#fde8e8] p-4 text-xs sm:text-sm text-[#8f2f2f] flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Import new Protected Pack HTML */}
        <section className="rounded-2xl border border-[#E2E7EA] bg-white p-5 space-y-4">
          <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-[#008080] bg-[#f0fafa] px-4 py-4 text-xs sm:text-sm font-bold text-[#006666] cursor-pointer hover:bg-[#e0f2f2] transition-colors">
            <Upload className="w-4 h-4" />
            <span>
              {envelope
                ? `فایل بسته بارگذاری شد (${envelope.packId.slice(0, 8)})`
                : "انتخاب فایل HTML بسته محافظت‌شده آوانا"}
            </span>
            <input
              type="file"
              accept=".html,text/html"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>

          {envelope && licenseState === "active" && (
            <button
              type="button"
              onClick={handleOfflineUnlock}
              disabled={isWorking}
              className="w-full rounded-xl bg-[#008080] hover:bg-[#006666] text-white py-2.5 text-xs sm:text-sm font-bold transition-colors"
            >
              بازگشایی آفلاین بسته (بدون نیاز به رمز)
            </button>
          )}

          {envelope &&
            licenseState !== "active" &&
            licenseState !== "revoked" &&
            licenseState !== "corrupted" && (
              <div className="space-y-3 rounded-xl border border-[#E2E7EA] p-4 bg-[#F7F9FA]">
                <div className="flex items-center gap-2 text-xs font-bold text-[#006666]">
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {licenseState === "pending_resumable"
                      ? "ادامه فعالسازی قبلی روی این دستگاه"
                      : requiresPassword
                        ? "فعالسازی اولیه بسته نسخه قدیمی (نیازمند اینترنت و ورود یک‌باره رمز)"
                        : "فعالسازی اولیه بسته روی این دستگاه (از طریق حساب کاربری آوانا)"}
                  </span>
                </div>
                {!isAuthenticated && (
                  <p className="text-xs text-[#c2853f]">
                    برای فعالسازی اولیه، ابتدا در تب دیگری وارد حساب آوانا شوید.
                  </p>
                )}
                {requiresPassword && (
                  <input
                    type="password"
                    value={password}
                    onChange={(ev) => setPassword(ev.target.value)}
                    placeholder="رمز اختصاصی بسته را وارد کنید..."
                    autoComplete="off"
                    className="w-full rounded-xl border border-[#E2E7EA] bg-white px-3.5 py-2.5 text-base md:text-sm"
                  />
                )}
                {sourceInspection &&
                (sourceInspection.status === "claimable" ||
                  sourceInspection.status === "already_claimed" ||
                  sourceInspection.status === "claim_disabled" ||
                  sourceInspection.status === "source_revoked" ||
                  sourceInspection.status === "recipient_revoked" ||
                  sourceInspection.status === "derived_source_not_allowed") ? (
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
                    testIdPrefix="pack-viewer-recipient"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleActivate()}
                    disabled={
                      isWorking ||
                      (requiresPassword && !password.trim()) ||
                      !isOnline
                    }
                    className="w-full rounded-xl bg-[#008080] hover:bg-[#006666] disabled:opacity-50 text-white py-2.5 text-xs sm:text-sm font-bold transition-colors"
                  >
                    {isWorking
                      ? "در حال فعالسازی و رمزگشایی..."
                      : "فعالسازی و بازگشایی بسته"}
                  </button>
                )}
              </div>
            )}
        </section>

        {/* Stored Device Packs List */}
        <section className="rounded-2xl border border-[#E2E7EA] bg-white p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold text-[#006666] flex items-center gap-2">
              <FolderOpen className="w-4 h-4" />
              <span>بسته‌های ذخیره‌شده روی این دستگاه</span>
            </h2>
            <span className="text-xs text-[#5B6268]">
              {toPersianDigits(devicePacks.length)} مورد
            </span>
          </div>

          {isLoadingList ? (
            <div className="py-6 text-center text-xs text-[#5B6268]">
              در حال بررسی حافظه دستگاه...
            </div>
          ) : devicePacks.length === 0 ? (
            <div className="rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] p-6 text-center space-y-1.5">
              <p className="text-xs sm:text-sm font-bold text-[#2d383d]">
                هنوز هیچ بسته فعالی روی این دستگاه ثبت نشده است.
              </p>
              <p className="text-xs text-[#5B6268]">
                فایل HTML بسته محافظت‌شده خود را از بخش بالا انتخاب و یک‌بار فعال کنید.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {devicePacks.map((item) => {
                const isActiveValid = item.status === "active" && item.hasEnvelope;
                const isResumable = item.status === "pending_resumable";
                return (
                  <div
                    key={item.licenseId}
                    className="rounded-xl border border-[#E2E7EA] bg-[#F7F9FA] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-[#1a2226] truncate">
                          {item.packTitle}
                        </span>
                        {isActiveValid ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#e4f4ec] text-[#3d8f6e] px-2 py-0.5 text-[11px] font-bold">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>آماده بازگشایی آفلاین</span>
                          </span>
                        ) : isResumable ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#fdf2e4] text-[#c2853f] px-2 py-0.5 text-[11px] font-bold">
                            <span>نیازمند تکمیل فعالسازی</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#fde8e8] text-[#8f2f2f] px-2 py-0.5 text-[11px] font-bold">
                            <span>
                              {item.status === "revoked"
                                ? "غیرفعال‌شده"
                                : "ناقص / نامعتبر"}
                            </span>
                          </span>
                        )}
                      </div>
                      {item.courseTitle && (
                        <div className="text-xs text-[#5B6268]">
                          {item.courseTitle}
                        </div>
                      )}
                      {item.errorMessage && (
                        <div className="text-xs text-[#8f2f2f]">
                          {item.errorMessage}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isActiveValid && (
                        <button
                          type="button"
                          onClick={() => handleSelectStoredPack(item)}
                          className="rounded-xl bg-[#008080] hover:bg-[#006666] text-white px-3.5 py-2 text-xs font-bold transition-colors"
                        >
                          باز کردن بسته
                        </button>
                      )}
                      {isResumable && item.hasEnvelope && (
                        <button
                          type="button"
                          onClick={() => handleSelectStoredPack(item)}
                          className="rounded-xl border border-[#008080] bg-white text-[#006666] hover:bg-[#f0fafa] px-3.5 py-2 text-xs font-bold transition-colors"
                        >
                          ادامه فعالسازی
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`حذف رکورد ${item.packTitle}`}
                        onClick={() => handleDeleteStoredRecord(item.licenseId)}
                        className="rounded-xl border border-[#E2E7EA] bg-white p-2 text-[#5B6268] hover:text-[#8f2f2f] hover:border-[#e8a0a0] transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
