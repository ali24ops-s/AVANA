import { useState, useCallback, useRef } from "react";
import { Upload as UploadIcon, FileText, AlertCircle, Loader2, CheckCircle2 } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createApiClient, getApiBaseUrl } from "../../lib/api/client.js";
import { createDocumentsApi } from "../../lib/api/documents.js";
import { createOrganizationApi } from "../../lib/api/organizations.js";
import { createCourseApi } from "../../lib/api/courses.js";
import type { DocumentResource } from "@avana/contracts";

export interface DocumentUploaderProps {
  organizationId: string;
  courseId?: string | null;
  onUploaded?: (doc: DocumentResource) => void;
  autoUpload?: boolean;
}

export const DOCUMENT_EXTENSIONS = [".pdf", ".docx", ".doc", ".pptx", ".ppt"] as const;
export const AUDIO_EXTENSIONS = [".mp3", ".m4a", ".wav", ".aac", ".ogg", ".flac", ".webm"] as const;
export const SUPPORTED_EXTENSIONS: readonly string[] = [
  ...DOCUMENT_EXTENSIONS,
  ...AUDIO_EXTENSIONS,
];
export const SUPPORTED_ACCEPT_ATTR = SUPPORTED_EXTENSIONS.join(",");
export const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50MB
export const MAX_AUDIO_FILE_SIZE_BYTES = 200 * 1024 * 1024; // 200MB

export function getFileExtension(fileName: string): string {
  const lastDot = fileName.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === fileName.length - 1) return "";
  return fileName.slice(lastDot).toLowerCase();
}

export function isAudioFileName(fileName: string): boolean {
  return (AUDIO_EXTENSIONS as readonly string[]).includes(getFileExtension(fileName));
}

export function DocumentUploader({
  organizationId,
  courseId,
  onUploaded,
  autoUpload = false,
}: DocumentUploaderProps) {
  const [isDragOver, setIsDragOver] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [extractionTriggerError, setExtractionTriggerError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const queryClient = useQueryClient();
  const apiClient = createApiClient({ baseUrl: getApiBaseUrl() });
  const docsApi = createDocumentsApi(apiClient);
  const orgApi = createOrganizationApi(apiClient);
  const courseApi = createCourseApi(apiClient);

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      let targetOrgId = organizationId;
      let targetCourseId = courseId;

      // Ensure valid organization exists in backend for current user only if missing
      if (!targetOrgId || targetOrgId.trim().length === 0 || targetOrgId === "00000000-0000-0000-0000-000000000010") {
        try {
          const orgList = await orgApi.listOrganizations();
          if (orgList.items && orgList.items.length > 0) {
            targetOrgId = orgList.items[0].id;
          } else {
            const created = await orgApi.createOrganization("فضای یادگیری آوانا");
            targetOrgId = created.organization.id;
          }
        } catch {
          // Keep targetOrgId if resolution fails
        }
      }

      // If targetCourseId is missing, check or create course for this organization
      if (targetOrgId && (!targetCourseId || targetCourseId.trim().length === 0)) {
        try {
          const coursesList = await courseApi.listCourses(targetOrgId);
          if (coursesList.items && coursesList.items.length > 0) {
            targetCourseId = coursesList.items[0].id;
          }
        } catch {
          // Optional course lookup
        }
      }

      setExtractionTriggerError(null);
      const confirmRes = await docsApi.uploadDocument(
        targetOrgId,
        file,
        targetCourseId || undefined,
      );

      // Also automatically trigger extraction on successful upload
      let updatedDoc = confirmRes.document;
      try {
        const extractRes = await docsApi.triggerExtraction(targetOrgId, confirmRes.document.id);
        if (extractRes?.status?.status) {
          updatedDoc = {
            ...updatedDoc,
            status: extractRes.status.status,
          };
        }
      } catch (err: unknown) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : "خطا در شروع پردازش خودکار فایل";
        setExtractionTriggerError(
          `فایل آپلود شد اما شروع خودکار پردازش با خطا مواجه شد: ${msg}. می‌توانید از کارت فایل مجدداً تلاش کنید.`,
        );
      }

      return updatedDoc;
    },
    onSuccess: (document) => {
      setSelectedFile(null);
      void queryClient.invalidateQueries({
        queryKey: ["documents"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["organizations"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["courses"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["course-documents"],
      });
      onUploaded?.(document);
    },
  });

  const validateFile = (file: File): boolean => {
    setValidationError(null);
    const ext = getFileExtension(file.name);
    if (!SUPPORTED_EXTENSIONS.includes(ext)) {
      setValidationError(
        `فرمت فایل پشتیبانی نمی‌شود. فرمت‌های مجاز: ${SUPPORTED_EXTENSIONS.join(", ")}`,
      );
      return false;
    }
    const maxBytes = isAudioFileName(file.name)
      ? MAX_AUDIO_FILE_SIZE_BYTES
      : MAX_FILE_SIZE_BYTES;
    if (file.size > maxBytes) {
      const limitLabel = isAudioFileName(file.name) ? "۲۰۰ مگابایت" : "۵۰ مگابایت";
      setValidationError(`حجم فایل بیشتر از سقف مجاز (${limitLabel}) است.`);
      return false;
    }
    return true;
  };

  const handleFile = (file: File) => {
    if (validateFile(file)) {
      setSelectedFile(file);
      if (autoUpload && !uploadMutation.isPending) {
        uploadMutation.mutate(file);
      }
    }
  };

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFile(e.dataTransfer.files[0]);
    }
  }, [autoUpload, uploadMutation.isPending]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  }, []);

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFile(e.target.files[0]);
    }
  };

  const handleStartUpload = () => {
    if (selectedFile && !uploadMutation.isPending) {
      uploadMutation.mutate(selectedFile);
    }
  };

  return (
    <div className="bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] p-4 sm:p-6 space-y-4 shadow-xs">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-bold text-[var(--color-text)]">
            بارگذاری منابع و جزوات آموزشی
          </h3>
          <p className="text-xs text-[var(--color-text-muted)] mt-0.5 leading-relaxed">
            فایل جزوه، اسلاید، سرفصل یا فایل صوتی دوره را بارگذاری کنید (PDF, PPTX, DOCX یا صوتی تا حداکثر ۵۰ مگابایت)
          </p>
        </div>
      </div>

      <div
        role="button"
        tabIndex={0}
        aria-label="فایل‌ها را به این قسمت بکشید یا برای انتخاب کلیک کنید"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        className={`border-2 border-dashed rounded-2xl p-5 sm:p-8 text-center cursor-pointer transition-all focus:outline-none focus:ring-2 focus:ring-[#008080] ${
          isDragOver
            ? "border-[#008080] bg-teal-50/50"
            : "border-[var(--color-border)] hover:border-[#008080] hover:bg-slate-50"
        }`}
      >
        <input
          ref={fileInputRef}
          id="pdf-document-file-input"
          type="file"
          accept={SUPPORTED_ACCEPT_ATTR}
          className="hidden"
          onChange={handleFileInputChange}
          data-testid="document-file-input"
        />

        <div className="flex flex-col items-center justify-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-teal-50 border border-teal-200 text-[#008080] flex items-center justify-center">
            <UploadIcon className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <p className="text-xs sm:text-sm font-bold text-[var(--color-text)]">
              برای انتخاب فایل کلیک کنید یا فایل را به اینجا بکشید
            </p>
            <p className="text-[11px] sm:text-xs text-[var(--color-text-muted)] font-mono" dir="ltr">
              PDF, PPTX, DOCX, PPT, DOC, MP3, M4A, WAV, AAC, OGG, FLAC, WEBM (Max 50MB)
            </p>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
            className="mt-1 sm:mt-2 px-5 py-2.5 bg-[#008080] hover:bg-[#006666] text-white rounded-xl text-xs font-bold shadow-xs transition-all w-full sm:w-auto"
          >
            انتخاب فایل از سیستم
          </button>
        </div>
      </div>

      {validationError && (
        <div
          role="alert"
          aria-live="polite"
          className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs font-medium"
        >
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{validationError}</span>
        </div>
      )}

      {selectedFile && (
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-3.5 sm:p-4 bg-[var(--color-surface-warm)] rounded-xl border border-[var(--color-border)]">
          <div className="flex items-center gap-3 min-w-0">
            <FileText className="w-5 h-5 text-[#008080] flex-shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-bold text-[var(--color-text)] truncate" dir="ltr">
                {selectedFile.name}
              </p>
              <p className="text-[11px] text-[var(--color-text-muted)] mt-0.5" dir="ltr">
                {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 justify-end">
            <button
              type="button"
              onClick={() => setSelectedFile(null)}
              disabled={uploadMutation.isPending}
              className="flex-1 sm:flex-initial px-3 py-2 text-xs font-bold text-[var(--color-text-muted)] hover:text-[var(--color-text)] rounded-xl text-center"
            >
              انصراف
            </button>
            <button
              type="button"
              onClick={handleStartUpload}
              disabled={uploadMutation.isPending}
              className="flex-1 sm:flex-initial px-4 py-2 bg-[#008080] hover:bg-[#006666] text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50 transition-all shadow-xs"
            >
              {uploadMutation.isPending ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>در حال آپلود...</span>
                </>
              ) : (
                <>
                  <UploadIcon className="w-3.5 h-3.5" />
                  <span>آپلود و شروع پردازش</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {uploadMutation.isPending && !selectedFile && (
        <div className="flex items-center gap-2 p-3 bg-teal-50 border border-teal-200 rounded-xl text-teal-800 text-xs font-medium">
          <Loader2 className="w-4 h-4 animate-spin flex-shrink-0" />
          <span>در حال آپلود فایل و استخراج خودکار متن...</span>
        </div>
      )}

      {uploadMutation.isError && (
        <div className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs font-medium">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{uploadMutation.error.message || "خطا در بارگذاری فایل"}</span>
        </div>
      )}

      {extractionTriggerError && (
        <div
          role="alert"
          aria-live="polite"
          className="flex items-center gap-2 p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs font-medium"
        >
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{extractionTriggerError}</span>
        </div>
      )}

      {uploadMutation.isSuccess && !extractionTriggerError && (
        <div className="flex items-center gap-2 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs font-medium">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          <span>فایل با موفقیت بارگذاری شد و پردازش آن آغاز گردید.</span>
        </div>
      )}
    </div>
  );
}
