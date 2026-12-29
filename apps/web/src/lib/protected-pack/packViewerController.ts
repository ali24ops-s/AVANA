import {
  type ActivationTransport,
  extractProtectedPackEnvelopeFromHtml,
  type IdbFactoryLike,
  type ProtectedPackEnvelope,
  ProtectedPackIndexedDbStore,
  type ProtectedPackStoredLicenseRecord,
  runClientActivationFlow,
  unlockOfflineWithDeviceKey,
  type WebSubtleCrypto,
} from "@avana/domain";

export {
  hardenMindMapHtml,
  sanitizePackHtml,
  type DecryptedAvanaPackPayload,
  type PackFlashcard,
  type PackLessonSession,
  type PackQuizQuestion,
  type PackReviewSummary,
  type PackReviewSummarySection,
  type PackSectionKey,
} from "@avana/pack-renderer";

import type { DecryptedAvanaPackPayload } from "@avana/pack-renderer";

export type PackViewerRecordStatus =
  | "unactivated"
  | "pending_resumable"
  | "active"
  | "revoked"
  | "corrupted";

export interface PackViewerInspectionResult {
  status: PackViewerRecordStatus;
  record: ProtectedPackStoredLicenseRecord | null;
  envelope: ProtectedPackEnvelope | null;
  errorMessage?: string;
  denialReason?: "unauthenticated" | "missing_owner" | "wrong_owner";
}

export interface DevicePackListItem {
  licenseId: string;
  packId: string;
  packTitle: string;
  courseTitle: string | null;
  status: Exclude<PackViewerRecordStatus, "unactivated">;
  activatedAt: string | null;
  createdAt: string;
  hasEnvelope: boolean;
  errorMessage?: string;
}

export function formatPackViewerError(err: unknown): string {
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

  if (lower.includes("operationerror") || lower.includes("decrypt")) {
    return "رمزگشایی بسته ناموفق بود. ممکن است رمز اشتباه باشد، فایل تغییر یافته باشد یا بسته متعلق به دستگاه دیگری باشد.";
  }
  if (
    apiLike?.isTimeout === true ||
    code === "timeout" ||
    statusCode === 408 ||
    lower.includes("timeout")
  ) {
    return "مهلت زمانی ارتباط با سرور به پایان رسید. لطفاً اتصال خود را بررسی کرده و دوباره تلاش کنید.";
  }
  if (
    apiLike?.isNetworkError === true ||
    code === "service_unavailable" ||
    statusCode === 503 ||
    lower.includes("network") ||
    lower.includes("failed to fetch")
  ) {
    return "ارتباط با سرور آوانا برقرار نشد. اتصال اینترنت خود را بررسی کنید و دوباره تلاش کنید.";
  }
  if (
    code === "unauthorized" ||
    statusCode === 401 ||
    lower.includes("401")
  ) {
    return "دسترسی حساب کاربری برای فعال‌سازی این لایسنس تأیید نشد. لطفاً دوباره وارد حساب آوانا شوید.";
  }
  if (lower.includes("revoked") || lower.includes("لغو")) {
    return "این لایسنس یا دستگاه غیرفعال شده است. برای بازیابی با پشتیبانی یا مدیر سازمان تماس بگیرید.";
  }
  if (
    code === "forbidden" ||
    statusCode === 403 ||
    lower.includes("403")
  ) {
    return raw || "دسترسی حساب کاربری برای فعال‌سازی این لایسنس تأیید نشد. لطفاً دوباره وارد حساب آوانا شوید.";
  }
  if (code === "not_found" || statusCode === 404) {
    return raw || "لایسنس یا بسته مورد نظر در سرور یافت نشد.";
  }
  if (code === "conflict" || statusCode === 409) {
    return raw || "این بسته قبلاً روی یک دستگاه دیگر فعال شده است.";
  }
  if (code === "too_many_requests" || statusCode === 429) {
    return raw || "تعداد تلاش‌های ناموفق بیش از حد مجاز بوده است. لطفاً کمی بعد دوباره تلاش کنید.";
  }
  if (!raw) {
    return "عملیات بازگشایی بسته با خطا مواجه شد.";
  }
  return raw;
}

export function createBrowserIdbStore(
  idbFactory?: IdbFactoryLike,
): ProtectedPackIndexedDbStore {
  const factory =
    idbFactory ??
    (typeof window !== "undefined"
      ? (window.indexedDB as unknown as IdbFactoryLike)
      : undefined);

  if (!factory) {
    throw new Error("مرورگر از حافظه امن IndexedDB پشتیبانی نمی‌کند.");
  }
  return new ProtectedPackIndexedDbStore(factory);
}

export function parseProtectedPackHtml(html: string): ProtectedPackEnvelope {
  return extractProtectedPackEnvelopeFromHtml(html);
}

function classifyRecord(
  rec: ProtectedPackStoredLicenseRecord,
  externalEnvelope?: ProtectedPackEnvelope | null,
): PackViewerInspectionResult {
  if (
    !rec.licenseId ||
    !rec.packId ||
    (externalEnvelope && rec.packId !== externalEnvelope.packId) ||
    !rec.deviceSignPrivateKey ||
    !rec.deviceWrapPrivateKey ||
    rec.deviceSignPrivateKey.extractable ||
    rec.deviceWrapPrivateKey.extractable
  ) {
    return {
      status: "corrupted",
      record: null,
      envelope: externalEnvelope ?? rec.encryptedEnvelope ?? null,
      errorMessage:
        externalEnvelope && rec.packId !== externalEnvelope.packId
          ? "شناسه بسته انتخاب‌شده با رکورد فعالسازی دستگاه مطابقت ندارد."
          : "اطلاعات کلید دستگاه نامعتبر یا آسیب‌دیده است. برای بازیابی از مسیر انتقال لایسنس استفاده کنید.",
    };
  }

  const resolvedEnvelope = externalEnvelope ?? rec.encryptedEnvelope ?? null;

  if (rec.status === "revoked") {
    return {
      status: "revoked",
      record: rec,
      envelope: resolvedEnvelope,
      errorMessage: "این دستگاه غیرفعال شده است.",
    };
  }

  if (rec.status === "active") {
    if (!rec.wrappedCek || !resolvedEnvelope) {
      return {
        status: "corrupted",
        record: rec,
        envelope: resolvedEnvelope,
        errorMessage: "اطلاعات بسته یا کلید رمزنگاری‌شده در حافظه ناقص است.",
      };
    }
    return {
      status: "active",
      record: rec,
      envelope: resolvedEnvelope,
    };
  }

  return {
    status: "pending_resumable",
    record: rec,
    envelope: resolvedEnvelope,
  };
}

function checkRecordOwnership(
  rec: ProtectedPackStoredLicenseRecord,
  currentUserId: string | null | undefined,
  fallbackEnvelope?: ProtectedPackEnvelope | null,
): PackViewerInspectionResult | null {
  if (!currentUserId || currentUserId.trim().length === 0) {
    return {
      status: "corrupted",
      record: null,
      envelope: fallbackEnvelope ?? null,
      denialReason: "unauthenticated",
      errorMessage:
        "برای مشاهده یا بازگشایی بسته‌های ذخیره‌شده روی این دستگاه، ابتدا وارد حساب کاربری آوانا شوید.",
    };
  }
  if (!rec.ownerUserId || rec.ownerUserId.trim().length === 0) {
    return {
      status: "corrupted",
      record: null,
      envelope: fallbackEnvelope ?? null,
      denialReason: "missing_owner",
      errorMessage:
        "این رکورد قدیمی فاقد اطلاعات مالکیت حساب است. لطفاً بسته را مجدداً با حساب کاربری خود فعال کنید.",
    };
  }
  if (rec.ownerUserId !== currentUserId) {
    return {
      status: "corrupted",
      record: null,
      envelope: fallbackEnvelope ?? null,
      denialReason: "wrong_owner",
      errorMessage: "این بسته متعلق به حساب کاربری دیگری است.",
    };
  }
  return null;
}

export async function inspectDeviceLicenseState(params: {
  licenseId: string;
  envelope?: ProtectedPackEnvelope | null;
  idbStore: ProtectedPackIndexedDbStore;
  currentUserId?: string | null;
}): Promise<PackViewerInspectionResult> {
  let rec: ProtectedPackStoredLicenseRecord | null = null;
  try {
    rec = await params.idbStore.getLicenseRecord(params.licenseId);
  } catch {
    return {
      status: "corrupted",
      record: null,
      envelope: params.envelope ?? null,
      errorMessage: "خطا در دسترسی به حافظه امن دستگاه (IndexedDB).",
    };
  }

  if (!rec) {
    return {
      status: "unactivated",
      record: null,
      envelope: params.envelope ?? null,
    };
  }

  if (rec.licenseId !== params.licenseId) {
    return {
      status: "corrupted",
      record: null,
      envelope: params.envelope ?? rec.encryptedEnvelope ?? null,
      errorMessage: "عدم تطابق شناسه لایسنس در حافظه دستگاه.",
    };
  }

  // Fail-closed per-user isolation: deny unauthenticated, legacy ownerless, or cross-account records.
  if ("currentUserId" in params) {
    const denied = checkRecordOwnership(
      rec,
      params.currentUserId,
      params.envelope ?? null,
    );
    if (denied) {
      return denied;
    }
  }

  return classifyRecord(rec, params.envelope);
}

export async function findRecipientLicenseRecordBySourceEnvelope(params: {
  sourceEnvelopeLicenseId: string;
  idbStore: ProtectedPackIndexedDbStore;
  currentUserId: string | null | undefined;
}): Promise<ProtectedPackStoredLicenseRecord | null> {
  if (
    !params.currentUserId ||
    params.currentUserId.trim().length === 0 ||
    !params.sourceEnvelopeLicenseId
  ) {
    return null;
  }

  let records: ProtectedPackStoredLicenseRecord[] = [];
  try {
    records = await params.idbStore.listLicenseRecords();
  } catch {
    return null;
  }

  const matches = records.filter(
    (rec) =>
      rec &&
      typeof rec.licenseId === "string" &&
      rec.licenseId !== params.sourceEnvelopeLicenseId &&
      rec.ownerUserId === params.currentUserId &&
      rec.encryptedEnvelope?.licenseId === params.sourceEnvelopeLicenseId,
  );

  if (matches.length === 0) {
    return null;
  }

  const activeMatch = matches.find(
    (rec) => rec.status === "active" && Boolean(rec.wrappedCek),
  );
  return activeMatch ?? matches[0] ?? null;
}

export async function listDevicePacks(
  idbStore: ProtectedPackIndexedDbStore,
  currentUserId: string | null | undefined,
): Promise<DevicePackListItem[]> {
  if (!currentUserId || currentUserId.trim().length === 0) {
    return [];
  }
  const records = await idbStore.listLicenseRecords();
  const items: DevicePackListItem[] = [];

  for (const rec of records) {
    if (!rec || typeof rec.licenseId !== "string") continue;
    // Fail-closed: hide legacy ownerless records and records belonging to other accounts.
    if (!rec.ownerUserId || rec.ownerUserId !== currentUserId) continue;
    const inspected = classifyRecord(rec, null);
    if (inspected.status === "unactivated") continue;

    items.push({
      licenseId: rec.licenseId,
      packId: rec.packId ?? "",
      packTitle:
        rec.packTitle && rec.packTitle.trim().length > 0
          ? rec.packTitle
          : `بسته آموزشی (${(rec.packId ?? rec.licenseId).slice(0, 8)})`,
      courseTitle: rec.courseTitle ?? null,
      status: inspected.status,
      activatedAt: rec.activatedAt ?? null,
      createdAt: rec.createdAt ?? new Date(0).toISOString(),
      hasEnvelope: Boolean(rec.encryptedEnvelope),
      errorMessage: inspected.errorMessage,
    });
  }

  items.sort((a, b) => {
    const tA = Date.parse(a.activatedAt ?? a.createdAt) || 0;
    const tB = Date.parse(b.activatedAt ?? b.createdAt) || 0;
    return tB - tA;
  });

  return items;
}

async function persistTitleMetadataOnly(
  idbStore: ProtectedPackIndexedDbStore,
  record: ProtectedPackStoredLicenseRecord,
  pack: DecryptedAvanaPackPayload,
): Promise<ProtectedPackStoredLicenseRecord> {
  if (
    record.packTitle === pack.title &&
    record.courseTitle === pack.courseTitle
  ) {
    return record;
  }
  const updated: ProtectedPackStoredLicenseRecord = {
    ...record,
    packTitle: pack.title,
    courseTitle: pack.courseTitle,
  };
  await idbStore.saveLicenseRecord(updated);
  return updated;
}

export async function activatePackInViewer(params: {
  envelope: ProtectedPackEnvelope;
  licenseIdOverride?: string;
  password?: string;
  ownerUserId?: string | null;
  idbStore: ProtectedPackIndexedDbStore;
  transport: ActivationTransport;
  subtle?: WebSubtleCrypto;
}): Promise<{
  record: ProtectedPackStoredLicenseRecord;
  pack: DecryptedAvanaPackPayload;
}> {
  const { record, plaintextJson } = await runClientActivationFlow(params);
  const pack = JSON.parse(plaintextJson) as DecryptedAvanaPackPayload;
  const updatedRecord = await persistTitleMetadataOnly(
    params.idbStore,
    record,
    pack,
  );
  return { record: updatedRecord, pack };
}

export async function unlockPackOfflineInViewer(params: {
  licenseId: string;
  envelope?: ProtectedPackEnvelope | null;
  idbStore: ProtectedPackIndexedDbStore;
  currentUserId: string | null | undefined;
  subtle?: WebSubtleCrypto;
}): Promise<{
  record: ProtectedPackStoredLicenseRecord;
  pack: DecryptedAvanaPackPayload;
}> {
  const inspection = await inspectDeviceLicenseState({
    licenseId: params.licenseId,
    envelope: params.envelope,
    idbStore: params.idbStore,
    currentUserId: params.currentUserId,
  });

  if (
    inspection.status !== "active" ||
    !inspection.record ||
    !inspection.record.wrappedCek ||
    !inspection.envelope
  ) {
    throw new Error(
      inspection.errorMessage ??
        "این دستگاه برای این بسته فعال نشده است.",
    );
  }

  const plaintextJson = await unlockOfflineWithDeviceKey({
    envelope: inspection.envelope,
    wrappedCek: inspection.record.wrappedCek,
    deviceWrapPrivateKey: inspection.record.deviceWrapPrivateKey,
    subtle: params.subtle,
  });

  const pack = JSON.parse(plaintextJson) as DecryptedAvanaPackPayload;
  const updatedRecord = await persistTitleMetadataOnly(
    params.idbStore,
    inspection.record,
    pack,
  );
  return { record: updatedRecord, pack };
}
