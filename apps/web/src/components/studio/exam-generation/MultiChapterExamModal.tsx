import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  Sparkles,
  BookOpen,
  Layers,
  Sliders,
  CheckSquare,
  Square,
  AlertCircle,
  Loader2,
  HelpCircle,
  Upload,
  FileText,
  Trash2,
  CheckCircle2,
  Clock,
  XCircle,
  RefreshCw,
} from "lucide-react";
import { Dialog, Button, Alert, Badge, AvanaSelect, SegmentedControl } from "../../ui/index.js";
import { toPersianDigits } from "@avana/domain";
import { createApiClient, getApiBaseUrl } from "../../../lib/api/client.js";
import { createDocumentsApi, type DocumentsApi } from "../../../lib/api/documents.js";
import {
  getStudioApi,
  type CreateExamOperationInput,
  type QuestionBankSourcesResponse,
} from "../../../lib/api/studio-api.js";
import { useCreateExamOperation } from "../../../hooks/useStudioExamOperation.js";

export interface MultiChapterExamModalProps {
  isOpen: boolean;
  onClose: () => void;
  quizId: string;
  organizationId?: string;
  onSuccess?: (
    operationId: string,
    meta?: { documentTitles?: Record<string, string> },
  ) => void;
  initialCourseId?: string;
  studioApi?: ReturnType<typeof getStudioApi>;
  documentsApi?: DocumentsApi;
}

const MIN_QUESTIONS = 1;
const MAX_QUESTIONS = 100;
const DEFAULT_TOTAL_QUESTIONS = 10;
const MAX_UPLOAD_FILES = 10;
const MAX_UPLOAD_FILE_BYTES = 50 * 1024 * 1024; // 50 MB

const ALLOWED_FILE_EXTENSIONS = new Set(["pdf", "docx", "pptx"]);
const ALLOWED_FILE_MIMES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

type SourceMode = "official_course" | "documents";
type StudioFileStatus = "pending" | "uploading" | "extracting" | "ready" | "error";

interface StudioFileItem {
  localId: string;
  file: File;
  name: string;
  format: "PDF" | "DOCX" | "PPTX" | "نامعتبر";
  sizeBytes: number;
  status: StudioFileStatus;
  documentId?: string;
  errorMessage?: string;
}

function getFileExtension(filename: string): string {
  const parts = filename.split(".");
  return parts.length > 1 ? (parts.pop()?.toLowerCase() ?? "") : "";
}

function resolveAllowedFormat(file: File): "PDF" | "DOCX" | "PPTX" | null {
  const ext = getFileExtension(file.name);
  if (ext === "pdf") return "PDF";
  if (ext === "docx") return "DOCX";
  if (ext === "pptx") return "PPTX";
  const mime = (file.type || "").toLowerCase().trim();
  if (mime === "application/pdf") return "PDF";
  if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "DOCX";
  if (mime === "application/vnd.openxmlformats-officedocument.presentationml.presentation") return "PPTX";
  return null;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${toPersianDigits(bytes)} بایت`;
  if (bytes < 1024 * 1024) return `${toPersianDigits(Math.max(1, Math.round(bytes / 1024)))} کیلوبایت`;
  const mb = (bytes / (1024 * 1024)).toFixed(1);
  return `${toPersianDigits(mb)} مگابایت`;
}

const fileStatusMeta: Record<
  StudioFileStatus,
  { label: string; variant: "neutral" | "primary" | "warning" | "success" | "error" }
> = {
  pending: { label: "در انتظار", variant: "neutral" },
  uploading: { label: "در حال آپلود", variant: "primary" },
  extracting: { label: "در حال استخراج", variant: "warning" },
  ready: { label: "آماده", variant: "success" },
  error: { label: "ناموفق", variant: "error" },
};

export const MultiChapterExamModal: React.FC<MultiChapterExamModalProps> = ({
  isOpen,
  onClose,
  quizId,
  organizationId,
  onSuccess,
  initialCourseId,
  studioApi,
  documentsApi,
}) => {
  const api = useMemo(() => studioApi ?? getStudioApi(), [studioApi]);
  const docsApi = useMemo(
    () =>
      documentsApi ??
      createDocumentsApi(createApiClient({ baseUrl: getApiBaseUrl() })),
    [documentsApi],
  );
  const createMutation = useCreateExamOperation(quizId, { api });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Source Mode State
  const [sourceMode, setSourceMode] = useState<SourceMode>("official_course");

  // Sources State
  const [sources, setSources] = useState<QuestionBankSourcesResponse | null>(null);
  const [isLoadingSources, setIsLoadingSources] = useState<boolean>(false);
  const [sourcesError, setSourcesError] = useState<string | null>(null);

  // Official Course Form State
  const [selectedCourseId, setSelectedCourseId] = useState<string>("");
  const [selectedModuleIds, setSelectedModuleIds] = useState<string[]>([]);

  // My Files Form State
  const [uploadedFiles, setUploadedFiles] = useState<StudioFileItem[]>([]);
  const [fileSelectionError, setFileSelectionError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  // Shared Generation Settings (per-mode distribution preserved on tab switch)
  const [totalQuestions, setTotalQuestions] = useState<number>(DEFAULT_TOTAL_QUESTIONS);
  const [courseDistributionMode, setCourseDistributionMode] = useState<"auto" | "manual">("auto");
  const [courseManualQuotas, setCourseManualQuotas] = useState<Record<string, number>>({});
  const [docDistributionMode, setDocDistributionMode] = useState<"auto" | "manual">("auto");
  const [docManualQuotas, setDocManualQuotas] = useState<Record<string, number>>({});
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard">("medium");
  const [instructions, setInstructions] = useState<string>("");
  const [submitError, setSubmitError] = useState<string | null>(null);

  const distributionMode =
    sourceMode === "documents" ? docDistributionMode : courseDistributionMode;
  const setDistributionMode =
    sourceMode === "documents" ? setDocDistributionMode : setCourseDistributionMode;
  const manualQuotas =
    sourceMode === "documents" ? docManualQuotas : courseManualQuotas;
  const setManualQuotas =
    sourceMode === "documents" ? setDocManualQuotas : setCourseManualQuotas;

  // Load question bank sources when modal opens
  const fetchSources = useCallback(async () => {
    if (!isOpen) return;
    setIsLoadingSources(true);
    setSourcesError(null);
    try {
      const data = await api.getExamSources();
      setSources(data);

      // Auto-select course if initialCourseId provided or only one exists
      if (initialCourseId && data.courses.some((c) => c.id === initialCourseId)) {
        setSelectedCourseId(initialCourseId);
      } else if (data.courses.length === 1) {
        setSelectedCourseId(data.courses[0].id);
      }
    } catch (err) {
      setSourcesError(
        err instanceof Error ? err.message : "خطا در بارگذاری دوره‌ها و سرفصل‌ها.",
      );
    } finally {
      setIsLoadingSources(false);
    }
  }, [isOpen, api, initialCourseId]);

  useEffect(() => {
    if (isOpen) {
      void fetchSources();
      setSubmitError(null);
    } else {
      // Reset transient state upon modal close
      setSourceMode("official_course");
      setSelectedModuleIds([]);
      setUploadedFiles([]);
      setFileSelectionError(null);
      setIsDragging(false);
      setCourseManualQuotas({});
      setCourseDistributionMode("auto");
      setDocManualQuotas({});
      setDocDistributionMode("auto");
      setInstructions("");
      setSubmitError(null);
      setTotalQuestions(DEFAULT_TOTAL_QUESTIONS);
      setDifficulty("medium");
    }
  }, [isOpen, fetchSources]);

  const courseOptions = useMemo(
    () =>
      (sources?.courses ?? []).map((course) => ({
        value: course.id,
        label: `${course.title} (${toPersianDigits(course.modules.length)} فصل)`,
      })),
    [sources],
  );

  // Modules of selected course
  const currentCourse = useMemo(() => {
    if (!sources || !selectedCourseId) return null;
    return sources.courses.find((c) => c.id === selectedCourseId) ?? null;
  }, [sources, selectedCourseId]);

  const courseModules = useMemo(() => {
    return currentCourse?.modules ?? [];
  }, [currentCourse]);

  // When changing course, reset module selections
  const handleCourseChange = (newCourseId: string) => {
    setSelectedCourseId(newCourseId);
    setSelectedModuleIds([]);
    setManualQuotas({});
    setSubmitError(null);
  };

  // Toggle selection of a single module
  const toggleModule = (moduleId: string) => {
    setSelectedModuleIds((prev) => {
      const isSelected = prev.includes(moduleId);
      const next = isSelected ? prev.filter((id) => id !== moduleId) : [...prev, moduleId];

      // Update manual quota default
      setManualQuotas((quotas) => {
        const updated = { ...quotas };
        if (isSelected) {
          delete updated[moduleId];
        } else {
          updated[moduleId] = updated[moduleId] || 1;
        }
        return updated;
      });

      return next;
    });
    setSubmitError(null);
  };

  // Select all modules of current course
  const handleSelectAllModules = () => {
    const allIds = courseModules.map((m) => m.id);
    setSelectedModuleIds(allIds);
    setManualQuotas((prev) => {
      const next: Record<string, number> = {};
      for (const id of allIds) {
        next[id] = prev[id] || 1;
      }
      return next;
    });
    setSubmitError(null);
  };

  // Deselect all modules
  const handleDeselectAllModules = () => {
    setSelectedModuleIds([]);
    setManualQuotas({});
    setSubmitError(null);
  };

  const readyFileItems = useMemo(
    () => uploadedFiles.filter((f) => f.status === "ready" && Boolean(f.documentId)),
    [uploadedFiles],
  );

  const activeAllocationIds = useMemo(() => {
    if (sourceMode === "documents") {
      return readyFileItems.map((f) => f.documentId!);
    }
    return selectedModuleIds;
  }, [sourceMode, readyFileItems, selectedModuleIds]);

  // Switch source mode cleanly WITHOUT losing selections or quotas in either mode
  const handleSourceModeChange = (mode: string) => {
    const nextMode = mode === "documents" ? "documents" : "official_course";
    setSourceMode(nextMode);
    setSubmitError(null);
  };

  // Upload and extract a single valid file via existing Documents API
  const processUploadedFile = useCallback(
    async (localId: string, file: File) => {
      if (!organizationId) {
        setUploadedFiles((prev) =>
          prev.map((item) =>
            item.localId === localId
              ? {
                  ...item,
                  status: "error",
                  errorMessage: "شناسه سازمان برای بارگذاری فایل در دسترس نیست.",
                }
              : item,
          ),
        );
        return;
      }

      setUploadedFiles((prev) =>
        prev.map((item) =>
          item.localId === localId ? { ...item, status: "uploading", errorMessage: undefined } : item,
        ),
      );

      try {
        const uploadRes = await docsApi.uploadDocument(organizationId, file);
        const docId = uploadRes.document.id;

        setUploadedFiles((prev) =>
          prev.map((item) =>
            item.localId === localId
              ? { ...item, status: "extracting", documentId: docId }
              : item,
          ),
        );

        let statusRes = await docsApi.triggerExtraction(organizationId, docId);
        let statusObj = statusRes.status;
        let attempts = 0;
        while (
          (statusObj.status === "extracting" || statusObj.status === "uploaded") &&
          attempts < 10
        ) {
          attempts += 1;
          await new Promise((r) => setTimeout(r, 400));
          statusRes = await docsApi.getDocumentStatus(organizationId, docId);
          statusObj = statusRes.status;
        }

        if (statusObj.status === "failed") {
          setUploadedFiles((prev) =>
            prev.map((item) =>
              item.localId === localId
                ? {
                    ...item,
                    status: "error",
                    documentId: docId,
                    errorMessage: "استخراج متن از این فایل با خطا مواجه شد.",
                  }
                : item,
            ),
          );
          return;
        }

        if (statusObj.status !== "extracted" && statusObj.status !== "ready") {
          setUploadedFiles((prev) =>
            prev.map((item) =>
              item.localId === localId
                ? {
                    ...item,
                    status: "error",
                    documentId: docId,
                    errorMessage: "زمان استخراج متن فایل به پایان رسید. لطفاً دوباره تلاش کنید.",
                  }
                : item,
            ),
          );
          return;
        }

        if ((statusObj.chunk_count ?? 0) === 0) {
          setUploadedFiles((prev) =>
            prev.map((item) =>
              item.localId === localId
                ? {
                    ...item,
                    status: "error",
                    documentId: docId,
                    errorMessage: "متن قابل استفاده‌ای در این فایل یافت نشد (ممکن است فایل اسکن‌شده یا خالی باشد).",
                  }
                : item,
            ),
          );
          return;
        }

        setUploadedFiles((prev) =>
          prev.map((item) =>
            item.localId === localId
              ? { ...item, status: "ready", documentId: docId, errorMessage: undefined }
              : item,
          ),
        );
        setDocManualQuotas((prev) => ({
          ...prev,
          [docId]: prev[docId] || 1,
        }));
      } catch (err) {
        setUploadedFiles((prev) =>
          prev.map((item) =>
            item.localId === localId
              ? {
                  ...item,
                  status: "error",
                  errorMessage:
                    err instanceof Error && err.message
                      ? err.message
                      : "خطا در آپلود یا استخراج فایل.",
                }
              : item,
          ),
        );
      }
    },
    [docsApi, organizationId],
  );

  // Handle selecting one or multiple files
  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setFileSelectionError(null);
    setSubmitError(null);

    const incoming = Array.from(fileList);
    if (uploadedFiles.length + incoming.length > MAX_UPLOAD_FILES) {
      setFileSelectionError(
        `حداکثر ${toPersianDigits(MAX_UPLOAD_FILES)} فایل می‌توانید همزمان انتخاب کنید.`,
      );
      return;
    }

    const itemsToAdd: StudioFileItem[] = [];
    const itemsToProcess: Array<{ localId: string; file: File }> = [];

    for (const file of incoming) {
      const localId = `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const format = resolveAllowedFormat(file);
      const ext = getFileExtension(file.name);
      const mime = (file.type || "").toLowerCase().trim();
      const isMimeAllowed = !mime || mime === "application/octet-stream" || ALLOWED_FILE_MIMES.has(mime);

      if (!format || (!ALLOWED_FILE_EXTENSIONS.has(ext) && !isMimeAllowed)) {
        itemsToAdd.push({
          localId,
          file,
          name: file.name,
          format: "نامعتبر",
          sizeBytes: file.size,
          status: "error",
          errorMessage: "فرمت فایل مجاز نیست. فقط فایل‌های PDF، DOCX و PPTX پشتیبانی می‌شوند.",
        });
        continue;
      }

      if (file.size <= 0) {
        itemsToAdd.push({
          localId,
          file,
          name: file.name,
          format,
          sizeBytes: file.size,
          status: "error",
          errorMessage: "فایل انتخاب‌شده خالی است.",
        });
        continue;
      }

      if (file.size > MAX_UPLOAD_FILE_BYTES) {
        itemsToAdd.push({
          localId,
          file,
          name: file.name,
          format,
          sizeBytes: file.size,
          status: "error",
          errorMessage: "حجم فایل نباید بیشتر از ۵۰ مگابایت باشد.",
        });
        continue;
      }

      const duplicate = uploadedFiles.some(
        (existing) => existing.name === file.name && existing.sizeBytes === file.size,
      );
      if (duplicate) {
        setFileSelectionError(`فایل «${file.name}» قبلاً اضافه شده است.`);
        continue;
      }

      itemsToAdd.push({
        localId,
        file,
        name: file.name,
        format,
        sizeBytes: file.size,
        status: "pending",
      });
      itemsToProcess.push({ localId, file });
    }

    if (itemsToAdd.length > 0) {
      setUploadedFiles((prev) => [...prev, ...itemsToAdd]);
      for (const item of itemsToProcess) {
        void processUploadedFile(item.localId, item.file);
      }
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleRemoveFile = (localId: string) => {
    const removed = uploadedFiles.find((f) => f.localId === localId);
    setUploadedFiles((prev) => prev.filter((f) => f.localId !== localId));
    if (removed?.documentId) {
      setManualQuotas((prev) => {
        const next = { ...prev };
        delete next[removed.documentId!];
        return next;
      });
    }
    setFileSelectionError(null);
    setSubmitError(null);
  };

  // Switch distribution mode & initialize quotas
  const handleDistributionModeChange = (mode: "auto" | "manual") => {
    setDistributionMode(mode);
    setSubmitError(null);

    if (mode === "manual" && activeAllocationIds.length > 0) {
      // Evenly distribute totalQuestions across selected chapters or ready files
      const count = activeAllocationIds.length;
      const baseQuota = Math.max(1, Math.floor(totalQuestions / count));
      let remainder = totalQuestions - baseQuota * count;

      const newQuotas: Record<string, number> = {};
      for (const id of activeAllocationIds) {
        let q = baseQuota;
        if (remainder > 0) {
          q += 1;
          remainder -= 1;
        }
        newQuotas[id] = q;
      }
      setManualQuotas(newQuotas);
    }
  };

  // Handle manual quota change for a chapter or document
  const handleQuotaChange = (sourceId: string, value: number) => {
    const sanitized = Math.max(1, Math.min(MAX_QUESTIONS, Math.floor(value || 1)));
    setManualQuotas((prev) => ({
      ...prev,
      [sourceId]: sanitized,
    }));
    setSubmitError(null);
  };

  // Compute sum of manual quotas
  const manualQuotasSum = useMemo(() => {
    return activeAllocationIds.reduce((sum, id) => sum + (manualQuotas[id] || 0), 0);
  }, [activeAllocationIds, manualQuotas]);

  // Validation
  const validationError = useMemo((): string | null => {
    if (sourceMode === "official_course") {
      if (!selectedCourseId) {
        return "لطفاً ابتدا دوره آموزشی مورد نظر را انتخاب کنید.";
      }
      if (selectedModuleIds.length === 0) {
        return "حداقل باید یک فصل برای تولید سؤالات انتخاب شود.";
      }
    } else {
      if (uploadedFiles.length === 0) {
        return "حداقل یک فایل PDF، DOCX یا PPTX برای تولید سؤالات انتخاب کنید.";
      }
      if (uploadedFiles.some((f) => f.status === "pending" || f.status === "uploading" || f.status === "extracting")) {
        return "لطفاً تا پایان آپلود و استخراج تمام فایل‌ها صبر کنید.";
      }
      if (uploadedFiles.some((f) => f.status === "error")) {
        return "برخی فایل‌ها نامعتبر هستند یا استخراج آن‌ها ناموفق بوده است؛ لطفاً آن‌ها را حذف کنید.";
      }
      if (readyFileItems.length === 0) {
        return "هیچ فایل آماده‌ای برای تولید سؤال وجود ندارد.";
      }
    }

    if (
      !Number.isInteger(totalQuestions) ||
      totalQuestions < MIN_QUESTIONS ||
      totalQuestions > MAX_QUESTIONS
    ) {
      return `تعداد کل سؤالات باید بین ${toPersianDigits(MIN_QUESTIONS)} تا ${toPersianDigits(MAX_QUESTIONS)} باشد.`;
    }
    if (distributionMode === "manual") {
      for (const id of activeAllocationIds) {
        if (!manualQuotas[id] || manualQuotas[id] < 1) {
          return sourceMode === "documents"
            ? "سهمیه سؤالات هر فایل باید حداقل ۱ سؤال باشد."
            : "سهمیه سؤالات هر فصل باید حداقل ۱ سؤال باشد.";
        }
      }
      if (manualQuotasSum !== totalQuestions) {
        const diff = Math.abs(totalQuestions - manualQuotasSum);
        if (manualQuotasSum < totalQuestions) {
          return `مجموع سهمیه (${toPersianDigits(manualQuotasSum)}) با تعداد کل (${toPersianDigits(totalQuestions)}) برابر نیست. (${toPersianDigits(diff)} سؤال باقیمانده)`;
        } else {
          return `مجموع سهمیه (${toPersianDigits(manualQuotasSum)}) بیشتر از سقف مجاز (${toPersianDigits(totalQuestions)}) است. (${toPersianDigits(diff)} سؤال مازاد)`;
        }
      }
    }
    return null;
  }, [
    sourceMode,
    selectedCourseId,
    selectedModuleIds,
    uploadedFiles,
    readyFileItems,
    activeAllocationIds,
    totalQuestions,
    distributionMode,
    manualQuotas,
    manualQuotasSum,
  ]);

  // Submit Handler
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createMutation.isPending) {
      return;
    }
    if (validationError) {
      setSubmitError(validationError);
      return;
    }

    setSubmitError(null);

    const documentTitles: Record<string, string> = {};
    if (sourceMode === "documents") {
      for (const f of readyFileItems) {
        if (f.documentId) {
          documentTitles[f.documentId] = f.name;
        }
      }
    }

    const payload: CreateExamOperationInput =
      sourceMode === "documents"
        ? {
            totalQuestions,
            sourceType: "documents",
            difficulty,
            instructions: instructions.trim() || undefined,
            ...(distributionMode === "auto"
              ? { documentIds: readyFileItems.map((f) => f.documentId!) }
              : {
                  documentAllocations: readyFileItems.map((f) => ({
                    documentId: f.documentId!,
                    quota: manualQuotas[f.documentId!] || 1,
                  })),
                }),
          }
        : {
            totalQuestions,
            sourceType: "official_course",
            courseId: selectedCourseId,
            difficulty,
            instructions: instructions.trim() || undefined,
            ...(distributionMode === "auto"
              ? { moduleIds: selectedModuleIds }
              : {
                  chapterAllocations: selectedModuleIds.map((moduleId) => ({
                    moduleId,
                    quota: manualQuotas[moduleId] || 1,
                  })),
                }),
          };

    try {
      const response = await createMutation.mutateAsync(payload);
      if (sourceMode === "documents") {
        onSuccess?.(response.operation.id, { documentTitles });
      } else {
        onSuccess?.(response.operation.id);
      }
      onClose();
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "خطایی در ایجاد عملیات تولید آزمون رخ داد.",
      );
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={createMutation.isPending ? () => {} : onClose}
      maxWidth="3xl"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-6" dir="rtl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-[var(--color-border)] pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 flex items-center justify-center text-[#008080]">
              <Sparkles className="w-5 h-5 text-[#008080]" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-[var(--color-text)]">
                تولید هوشمند آزمون چندفصلی
              </h2>
              <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
                تولید خودکار سؤالات استاندارد چهارگزینه‌ای از چندین فصل دوره با هوش مصنوعی
              </p>
            </div>
          </div>
          <Badge variant="primary" size="sm" className="hidden sm:inline-flex">
            نسل جدید آزمون‌ساز
          </Badge>
        </div>

        {/* Source Path Switcher */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span className="text-xs font-bold text-[var(--color-text)]">منبع تولید سؤالات:</span>
          <SegmentedControl
            value={sourceMode}
            onChange={handleSourceModeChange}
            options={[
              {
                value: "official_course",
                label: (
                  <span className="flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>دوره‌های رسمی آوانا</span>
                  </span>
                ),
              },
              {
                value: "documents",
                label: (
                  <span className="flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5" />
                    <span>فایل‌های من</span>
                  </span>
                ),
              },
            ]}
          />
        </div>

        {/* Global Errors */}
        {sourceMode === "official_course" && sourcesError && (
          <Alert variant="error" icon={<AlertCircle className="w-4 h-4" />}>
            <div className="flex items-center justify-between gap-2">
              <span>{sourcesError}</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void fetchSources()}
                type="button"
              >
                تلاش مجدد
              </Button>
            </div>
          </Alert>
        )}

        {submitError && (
          <Alert variant="error" icon={<AlertCircle className="w-4 h-4" />}>
            {submitError}
          </Alert>
        )}

        {/* Loading Sources State (Official Course mode only) */}
        {sourceMode === "official_course" && isLoadingSources ? (
          <div className="py-12 flex flex-col items-center justify-center gap-3 text-[var(--color-text-muted)]">
            <Loader2 className="w-8 h-8 animate-spin text-[#008080]" />
            <span className="text-xs">در حال بارگذاری دوره‌ها و فصول آموزشی...</span>
          </div>
        ) : (
          <div className="space-y-6">
            {sourceMode === "official_course" ? (
              <>
                {/* Step 1: Select Course */}
                <div className="space-y-2">
                  <label
                    htmlFor="course-select"
                    className="text-xs font-bold text-[var(--color-text)] flex items-center gap-1.5"
                  >
                    <BookOpen className="w-4 h-4 text-[#008080]" />
                    <span>۱. انتخاب دوره آموزشی</span>
                    <span className="text-red-500">*</span>
                  </label>
                  <AvanaSelect
                    id="course-select"
                    options={courseOptions}
                    value={selectedCourseId}
                    onChange={(val) =>
                      handleCourseChange(Array.isArray(val) ? (val[0] ?? "") : val)
                    }
                    placeholder="-- لطفاً یک دوره را انتخاب کنید --"
                    searchPlaceholder="جستجو در دوره‌های رسمی..."
                    isSearchable={true}
                    usePortal={true}
                    disabled={createMutation.isPending}
                    size="md"
                  />
                </div>

                {/* Step 2: Select Chapters */}
            {selectedCourseId && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[var(--color-text)] flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-[#008080]" />
                    <span>۲. انتخاب فصل‌ها (سرفصل‌های آزمون)</span>
                    <span className="text-red-500">*</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSelectAllModules}
                      disabled={createMutation.isPending || courseModules.length === 0}
                      className="text-[11px] font-semibold text-[#008080] hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      انتخاب همه ({toPersianDigits(courseModules.length)})
                    </button>
                    <span className="text-[var(--color-border)]">|</span>
                    <button
                      type="button"
                      onClick={handleDeselectAllModules}
                      disabled={createMutation.isPending || selectedModuleIds.length === 0}
                      className="text-[11px] font-semibold text-[var(--color-text-muted)] hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      لغو انتخاب همه
                    </button>
                  </div>
                </div>

                {courseModules.length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-[var(--color-border)] text-center text-xs text-[var(--color-text-muted)]">
                    هیچ فصلی در این دوره یافت نشد.
                  </div>
                ) : (
                  <div
                    role="group"
                    aria-label="فهرست فصل‌های آزمون"
                    className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto p-1 border border-[var(--color-border)] rounded-xl bg-[var(--color-surface-warm)]/50"
                  >
                    {courseModules.map((module) => {
                      const isSelected = selectedModuleIds.includes(module.id);
                      return (
                        <div
                          key={module.id}
                          onClick={() => !createMutation.isPending && toggleModule(module.id)}
                          className={`flex items-center justify-between p-2.5 rounded-lg border text-xs cursor-pointer transition-all select-none ${
                            isSelected
                              ? "bg-teal-50/80 dark:bg-teal-950/40 border-teal-300 dark:border-teal-700/80 text-[var(--color-text)] shadow-xs"
                              : "bg-[var(--color-surface)] border-[var(--color-border)] hover:border-teal-200 text-[var(--color-text-muted)]"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {isSelected ? (
                              <CheckSquare className="w-4 h-4 text-[#008080] shrink-0" />
                            ) : (
                              <Square className="w-4 h-4 text-[var(--color-text-muted)] shrink-0" />
                            )}
                            <span className="truncate font-medium">{module.title}</span>
                          </div>
                          <span className="text-[10px] text-[var(--color-text-muted)] shrink-0 mr-1">
                            {toPersianDigits(module.lessons?.length || 0)} درس
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
                <div className="text-[11px] text-[var(--color-text-muted)] flex items-center justify-between">
                  <span>تعداد فصل‌های انتخاب‌شده:</span>
                  <span className="font-bold text-[#008080]">
                    {toPersianDigits(selectedModuleIds.length)} از {toPersianDigits(courseModules.length)} فصل
                  </span>
                </div>
              </div>
            )}
              </>
            ) : (
              /* My Files Upload Path */
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="studio-files-input"
                    className="text-xs font-bold text-[var(--color-text)] flex items-center gap-1.5"
                  >
                    <FileText className="w-4 h-4 text-[#008080]" />
                    <span>۱. بارگذاری فایل‌های شخصی</span>
                    <span className="text-red-500">*</span>
                  </label>
                  <span className="text-[11px] text-[var(--color-text-muted)]">
                    {toPersianDigits(uploadedFiles.length)} از {toPersianDigits(MAX_UPLOAD_FILES)} فایل
                  </span>
                </div>

                <div
                  role="button"
                  tabIndex={0}
                  aria-label="انتخاب یا کشیدن فایل‌های PDF، DOCX و PPTX"
                  onClick={() => !createMutation.isPending && fileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if ((e.key === "Enter" || e.key === " ") && !createMutation.isPending) {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!createMutation.isPending) setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    if (!createMutation.isPending) {
                      handleFilesSelected(e.dataTransfer.files);
                    }
                  }}
                  className={`p-4 rounded-xl border-2 border-dashed transition-colors cursor-pointer flex flex-col items-center justify-center gap-2 text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008080] ${
                    isDragging
                      ? "border-[#008080] bg-teal-50/70"
                      : "border-[var(--color-border)] hover:border-[#008080]/60 bg-[var(--color-surface-warm)]/40"
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    id="studio-files-input"
                    data-testid="studio-files-input"
                    type="file"
                    multiple
                    accept=".pdf,.docx,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation"
                    disabled={createMutation.isPending || uploadedFiles.length >= MAX_UPLOAD_FILES}
                    onChange={(e) => handleFilesSelected(e.target.files)}
                    className="sr-only"
                  />
                  <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 flex items-center justify-center text-[#008080]">
                    <Upload className="w-4 h-4" />
                  </div>
                  <div className="space-y-0.5">
                    <p className="text-xs font-bold text-[var(--color-text)]">
                      برای انتخاب فایل کلیک کنید یا فایل‌ها را اینجا بکشید
                    </p>
                    <p className="text-[11px] text-[var(--color-text-muted)]">
                      فرمت‌های مجاز: PDF، DOCX، PPTX • حداکثر ۵۰ مگابایت برای هر فایل (تا ۱۰ فایل)
                    </p>
                  </div>
                </div>

                {fileSelectionError && (
                  <Alert variant="error" icon={<AlertCircle className="w-4 h-4" />}>
                    {fileSelectionError}
                  </Alert>
                )}

                {uploadedFiles.length > 0 && (
                  <div className="space-y-2">
                    <div className="space-y-2 max-h-52 overflow-y-auto p-1">
                      {uploadedFiles.map((item) => {
                        const meta = fileStatusMeta[item.status];
                        const canRetry =
                          item.status === "error" &&
                          item.format !== "نامعتبر" &&
                          item.sizeBytes > 0 &&
                          item.sizeBytes <= MAX_UPLOAD_FILE_BYTES;
                        return (
                          <div
                            key={item.localId}
                            className="flex flex-col gap-1.5 p-2.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <FileText className="w-4 h-4 text-[#008080] shrink-0" />
                                <span className="font-semibold text-[var(--color-text)] truncate">
                                  {item.name}
                                </span>
                                <Badge variant="neutral" size="sm">
                                  {item.format}
                                </Badge>
                                <span className="text-[11px] text-[var(--color-text-muted)] shrink-0">
                                  {formatFileSize(item.sizeBytes)}
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <Badge
                                  variant={meta.variant}
                                  size="sm"
                                  icon={
                                    item.status === "uploading" || item.status === "extracting" ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : item.status === "ready" ? (
                                      <CheckCircle2 className="w-3 h-3" />
                                    ) : item.status === "error" ? (
                                      <XCircle className="w-3 h-3" />
                                    ) : (
                                      <Clock className="w-3 h-3" />
                                    )
                                  }
                                >
                                  {meta.label}
                                </Badge>
                                {canRetry && (
                                  <button
                                    type="button"
                                    onClick={() => void processUploadedFile(item.localId, item.file)}
                                    disabled={createMutation.isPending}
                                    aria-label={`تلاش مجدد ${item.name}`}
                                    className="p-1 rounded-lg text-[#008080] hover:bg-teal-50 transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleRemoveFile(item.localId)}
                                  disabled={createMutation.isPending}
                                  aria-label={`حذف ${item.name}`}
                                  className="p-1 rounded-lg text-[var(--color-text-muted)] hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer disabled:opacity-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            {(item.status === "uploading" || item.status === "extracting") && (
                              <div className="space-y-1 pr-6">
                                <div className="h-1.5 w-full rounded-full bg-[var(--color-surface-warm)] overflow-hidden">
                                  <div
                                    className={`h-full rounded-full bg-[#008080] transition-all duration-300 ${
                                      item.status === "uploading" ? "w-1/2" : "w-4/5"
                                    }`}
                                  />
                                </div>
                                <p className="text-[10px] text-[var(--color-text-muted)]">
                                  {item.status === "uploading"
                                    ? "مرحله ۱ از ۲: در حال انتقال فایل به سرور..."
                                    : "مرحله ۲ از ۲: در حال استخراج و آماده‌سازی متن..."}
                                </p>
                              </div>
                            )}

                            {item.status === "error" && item.errorMessage && (
                              <p className="text-[11px] text-red-600 font-medium pr-6">
                                {item.errorMessage}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div className="text-[11px] text-[var(--color-text-muted)] flex flex-col sm:flex-row sm:items-center justify-between gap-1 px-1">
                      <span>هر فایل به‌عنوان یک منبع مستقل برای تولید سؤال پردازش می‌شود.</span>
                      <span className="font-bold text-[#008080] shrink-0">
                        {toPersianDigits(readyFileItems.length)} فایل آماده از {toPersianDigits(uploadedFiles.length)} فایل
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Step 3: Total Questions & Difficulty */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Total Questions */}
              <div className="space-y-1.5">
                <label
                  htmlFor="total-questions-input"
                  className="text-xs font-bold text-[var(--color-text)] flex items-center justify-between"
                >
                  <span>۳. تعداد کل سؤالات آزمون</span>
                  <span className="text-[10px] text-[var(--color-text-muted)]">
                    (بین {toPersianDigits(MIN_QUESTIONS)} تا {toPersianDigits(MAX_QUESTIONS)})
                  </span>
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="total-questions-input"
                    type="number"
                    min={MIN_QUESTIONS}
                    max={MAX_QUESTIONS}
                    value={totalQuestions}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      setTotalQuestions(isNaN(val) ? 0 : val);
                      setSubmitError(null);
                    }}
                    disabled={createMutation.isPending}
                    className="w-full text-xs sm:text-sm px-3 py-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] text-center font-bold focus:outline-none focus:ring-2 focus:ring-[#008080]"
                  />
                  {/* Quick Preset Buttons */}
                  <div className="flex items-center gap-1 shrink-0">
                    {[10, 20, 30, 50].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setTotalQuestions(preset);
                          setSubmitError(null);
                        }}
                        disabled={createMutation.isPending}
                        className={`px-2 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                          totalQuestions === preset
                            ? "bg-[#008080] text-white border-[#008080]"
                            : "border-[var(--color-border)] hover:bg-[var(--color-surface-warm)] text-[var(--color-text)]"
                        }`}
                      >
                        {toPersianDigits(preset)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Difficulty Level */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[var(--color-text)] flex items-center justify-between">
                  <span>۴. سطح دشواری آزمون</span>
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: "easy", label: "آسان" },
                    { id: "medium", label: "متوسط" },
                    { id: "hard", label: "دشوار" },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setDifficulty(item.id as "easy" | "medium" | "hard")}
                      disabled={createMutation.isPending}
                      className={`py-2 px-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                        difficulty === item.id
                          ? "bg-teal-50 dark:bg-teal-950/60 border-teal-500 text-[#008080] shadow-xs"
                          : "border-[var(--color-border)] hover:bg-[var(--color-surface-warm)] text-[var(--color-text-muted)]"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Step 4: Distribution Mode */}
            {activeAllocationIds.length > 0 && (
              <div className="space-y-3 p-3.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-warm)]/40">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[var(--color-text)] flex items-center gap-1.5">
                    <Sliders className="w-4 h-4 text-[#008080]" />
                    <span>
                      {sourceMode === "documents"
                        ? "۵. شیوه توزیع سهمیه سؤالات بین فایل‌ها"
                        : "۵. شیوه توزیع سهمیه سؤالات بین فصول"}
                    </span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleDistributionModeChange("auto")}
                      disabled={createMutation.isPending}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                        distributionMode === "auto"
                          ? "bg-[#008080] text-white border-[#008080] shadow-xs"
                          : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                      }`}
                    >
                      توزیع خودکار متوازن
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDistributionModeChange("manual")}
                      disabled={createMutation.isPending}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                        distributionMode === "manual"
                          ? "bg-[#008080] text-white border-[#008080] shadow-xs"
                          : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                      }`}
                    >
                      سهمیه‌بندی دستی
                    </button>
                  </div>
                </div>

                {/* Auto mode explanation */}
                {distributionMode === "auto" && (
                  <p className="text-[11px] text-[var(--color-text-muted)] leading-relaxed">
                    سیستم هوش مصنوعی تعداد {toPersianDigits(totalQuestions)} سؤال را به نسبت برابر و
                    عادلانه بین {toPersianDigits(activeAllocationIds.length)}{" "}
                    {sourceMode === "documents" ? "فایل آماده" : "فصل انتخاب‌شده"} توزیع
                    می‌کند (حدوداً {toPersianDigits(Math.round(totalQuestions / activeAllocationIds.length))} سؤال به ازای هر{" "}
                    {sourceMode === "documents" ? "فایل" : "فصل"}).
                  </p>
                )}

                {/* Manual mode inputs per chapter or document */}
                {distributionMode === "manual" && (
                  <div className="space-y-2 pt-2 border-t border-[var(--color-border)]">
                    <div className="flex items-center justify-between text-[11px] font-bold text-[var(--color-text-muted)] px-1">
                      <span>{sourceMode === "documents" ? "نام فایل" : "نام فصل"}</span>
                      <div className="flex items-center gap-2">
                        {manualQuotasSum !== totalQuestions && (
                          <button
                            type="button"
                            onClick={() => handleDistributionModeChange("manual")}
                            disabled={createMutation.isPending}
                            className="text-[11px] font-semibold text-[#008080] hover:underline cursor-pointer"
                          >
                            توزیع متوازن خودکار
                          </button>
                        )}
                        <span>سهمیه سؤال</span>
                      </div>
                    </div>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto p-1">
                      {activeAllocationIds.map((sourceId) => {
                        const label =
                          sourceMode === "documents"
                            ? readyFileItems.find((f) => f.documentId === sourceId)?.name || sourceId
                            : courseModules.find((m) => m.id === sourceId)?.title || sourceId;
                        const quota = manualQuotas[sourceId] || 1;
                        return (
                          <div
                            key={sourceId}
                            className="flex items-center justify-between p-2 rounded-lg bg-[var(--color-surface)] border border-[var(--color-border)] text-xs"
                          >
                            <span className="truncate max-w-[220px] font-medium text-[var(--color-text)]">
                              {label}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min={1}
                                max={totalQuestions}
                                value={quota}
                                onChange={(e) =>
                                  handleQuotaChange(sourceId, parseInt(e.target.value, 10))
                                }
                                disabled={createMutation.isPending}
                                className="w-16 px-2 py-1 rounded-lg border border-[var(--color-border)] text-center text-xs font-bold focus:outline-none focus:ring-1 focus:ring-[#008080]"
                              />
                              <span className="text-[10px] text-[var(--color-text-muted)]">سؤال</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex items-center justify-between pt-2 px-1 text-xs font-bold border-t border-[var(--color-border)]">
                      <span>مجموع سهمیه‌ها:</span>
                      <span
                        className={
                          manualQuotasSum === totalQuestions
                            ? "text-[#008080]"
                            : "text-red-500"
                        }
                      >
                        {toPersianDigits(manualQuotasSum)} از {toPersianDigits(totalQuestions)} سؤال
                      </span>
                    </div>
                    {manualQuotasSum !== totalQuestions && (
                      <div className="text-[11px] text-red-600 font-medium px-1 pt-1 flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          مجموع سهمیه فصول ({toPersianDigits(manualQuotasSum)}) با تعداد کل ({toPersianDigits(totalQuestions)}) برابر نیست. ({toPersianDigits(Math.abs(totalQuestions - manualQuotasSum))} سؤال {manualQuotasSum < totalQuestions ? "باقیمانده" : "مازاد"})
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Step 5: Custom Instructions (Optional) */}
            <div className="space-y-1.5">
              <label
                htmlFor="instructions-textarea"
                className="text-xs font-bold text-[var(--color-text)] flex items-center gap-1.5"
              >
                <HelpCircle className="w-4 h-4 text-[#008080]" />
                <span>۶. دستورالعمل یا پرامپت تکمیلی (اختیاری)</span>
              </label>
              <textarea
                id="instructions-textarea"
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder="مثال: سؤالات دارای سناریوی بالینی باشند و تمرکز بیشتری روی عوارض دارویی داشته باشند..."
                rows={2}
                disabled={createMutation.isPending}
                className="w-full text-xs p-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] focus:outline-none focus:ring-2 focus:ring-[#008080] resize-none"
              />
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-between pt-4 border-t border-[var(--color-border)]">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={createMutation.isPending}
          >
            انصراف
          </Button>

          <Button
            type="submit"
            variant="primary"
            disabled={
              (sourceMode === "official_course" && isLoadingSources) ||
              createMutation.isPending ||
              Boolean(validationError)
            }
            isLoading={createMutation.isPending}
            leftIcon={<Sparkles className="w-4 h-4" />}
          >
            {createMutation.isPending
              ? "در حال ثبت عملیات..."
              : `شروع تولید هوشمند (${toPersianDigits(totalQuestions)} سؤال)`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
