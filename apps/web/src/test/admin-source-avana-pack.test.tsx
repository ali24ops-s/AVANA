import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SourceProductionPanel } from "../components/admin/studio/SourceProductionPanel.js";
import type { OfficialCourse } from "../lib/api/admin.js";
import type { DocumentResource } from "@avana/contracts";

const mockExportAvanaPack = vi.fn();
const mockExportProtectedAvanaPack = vi.fn();
const mockGetContentStatus = vi.fn();
const mockListDocuments = vi.fn();
const mockDownloadBlob = vi.fn();

vi.mock("../providers/AuthProvider.js", () => ({
  useAuth: () => ({
    user: { id: "admin-1", role: "platform_admin", globalRole: "platform_admin" },
    memberships: [{ organizationId: "org-1", role: "admin" }],
  }),
}));

vi.mock("../hooks/useAdmin.js", () => ({
  useAdmin: () => ({
    officialContentStudio: {
      triggerOfficialGeneration: vi.fn(),
      purgeGeneratedContent: vi.fn(),
    },
  }),
}));

vi.mock("../components/mindmap/export/mindMapExportUtils.js", () => ({
  downloadBlob: (...args: unknown[]) => mockDownloadBlob(...args),
  sanitizeFilename: (title: string, suffix: string) => `${title}-${suffix}`,
  escapeHtml: (v: string) => v,
  escapeXml: (v: string) => v,
}));

vi.mock("../lib/api/generation.js", () => ({
  createGenerationApi: () => ({
    getDocumentContentStatus: (...args: unknown[]) => mockGetContentStatus(...args),
    exportAvanaPack: (...args: unknown[]) => mockExportAvanaPack(...args),
    exportProtectedAvanaPack: (...args: unknown[]) =>
      mockExportProtectedAvanaPack(...args),
    generateForDocument: vi.fn(),
    getGenerationJob: vi.fn(),
    stopGenerationJob: vi.fn(),
    deleteGeneration: vi.fn(),
    deleteGenerationJob: vi.fn(),
  }),
}));

vi.mock("../lib/api/documents.js", () => ({
  createDocumentsApi: () => ({
    listDocuments: (...args: unknown[]) => mockListDocuments(...args),
    triggerExtraction: vi.fn(),
    deleteDocument: vi.fn(),
  }),
}));

const mockCourse: OfficialCourse = {
  id: "course-1",
  name: "دوره رسمی فیزیولوژی",
  description: "توضیحات دوره",
  level: "intermediate",
  subject: "پزشکی",
  organizationId: "org-1",
  status: "draft",
  created_at: "2026-08-01T00:00:00Z",
  updated_at: "2026-08-01T00:00:00Z",
  modules_count: 1,
  lessons_count: 2,
  flashcards_count: 5,
  quizzes_count: 1,
};

const mockDoc: DocumentResource = {
  id: "doc-1",
  organization_id: "org-1",
  course_id: "course-1",
  owner_user_id: "admin-1",
  original_name: "physiology_ch1.pdf",
  mime_type: "application/pdf",
  size_bytes: 2048 * 1024,
  sha256: "sha-doc-1",
  status: "ready",
  error_code: null,
  retry_count: 0,
  created_at: "2026-08-01T00:00:00Z",
  updated_at: "2026-08-01T00:00:00Z",
};

function renderPanel(withReviewHandler = true) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <SourceProductionPanel
        course={mockCourse}
        organizationId="org-1"
        onNavigateToReview={withReviewHandler ? vi.fn() : undefined}
      />
    </QueryClientProvider>,
  );
}

describe("AVANA Pack Modal & Action Row in Admin SourceProductionPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListDocuments.mockResolvedValue({ items: [mockDoc], total: 1 });
    mockGetContentStatus.mockResolvedValue({
      request_id: "req-1",
      document_id: "doc-1",
      course_id: "course-1",
      lesson: { generated: true, count: 2 },
      flashcards: { generated: true, count: 5 },
      exam: { generated: false, count: 0 },
      review_summary: { generated: true, count: 1 },
      mind_map: { generated: false, count: 0 },
      can_generate: true,
      all_generated: false,
    });
    mockExportAvanaPack.mockResolvedValue({
      blob: new Blob(["<html>pack</html>"], { type: "text/html" }),
      filename: "physiology_ch1-avana-pack.html",
      contentType: "text/html",
    });
  });

  it("renders AVANA Pack button in the action row between Review and Delete buttons", async () => {
    renderPanel(true);

    const avanaPackBtn = await screen.findByTestId("avana-pack-export-button");
    const reviewBtn = await screen.findByRole("button", { name: /مشاهده در بازبینی/ });
    const deleteContentBtn = await screen.findByRole("button", { name: "حذف محتوا" });

    expect(avanaPackBtn.textContent).toContain("AVANA Pack");
    // Verify order: Review -> AVANA Pack -> Delete
    expect(
      reviewBtn.compareDocumentPosition(avanaPackBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      avanaPackBtn.compareDocumentPosition(deleteContentBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Ensure inline section is no longer rendered inside card
    expect(screen.queryByTestId("avana-pack-section")).toBeNull();
  });

  it("opens RTL responsive modal on button click and displays all 5 options with ready/unready states", async () => {
    renderPanel();

    const trigger = await screen.findByTestId("avana-pack-export-button");
    fireEvent.click(trigger);

    const modal = await screen.findByTestId("avana-pack-modal");
    expect(modal.getAttribute("dir")).toBe("rtl");
    expect(modal.className).toContain("items-end");
    expect(modal.className).toContain("sm:items-center");

    expect(screen.getByText("ساخت بسته آموزشی AVANA Pack")).toBeTruthy();
    expect(
      screen.getByText(
        "محتواهای آموزشی آماده‌شده این منبع را انتخاب کن و در قالب یک بسته یکپارچه دریافت کن.",
      ),
    ).toBeTruthy();

    const lessonCb = (await screen.findByTestId("avana-pack-option-lesson")) as HTMLInputElement;
    const flashcardCb = screen.getByTestId("avana-pack-option-flashcard") as HTMLInputElement;
    const quizCb = screen.getByTestId("avana-pack-option-quiz") as HTMLInputElement;
    const summaryCb = screen.getByTestId("avana-pack-option-review_summary") as HTMLInputElement;
    const mindMapCb = screen.getByTestId("avana-pack-option-mind_map") as HTMLInputElement;

    expect(lessonCb.disabled).toBe(false);
    expect(lessonCb.checked).toBe(true);
    expect(flashcardCb.disabled).toBe(false);
    expect(flashcardCb.checked).toBe(true);
    expect(summaryCb.disabled).toBe(false);
    expect(summaryCb.checked).toBe(true);

    expect(quizCb.disabled).toBe(true);
    expect(quizCb.checked).toBe(false);
    expect(mindMapCb.disabled).toBe(true);
    expect(mindMapCb.checked).toBe(false);
    expect(screen.getAllByText("آماده").length).toBe(3);
    expect(screen.getAllByText("آماده نیست").length).toBe(2);
  });

  it("supports single/multi-select, select-all, disables export when empty, and downloads file", async () => {
    mockGetContentStatus.mockResolvedValue({
      request_id: "req-1",
      document_id: "doc-1",
      course_id: "course-1",
      lesson: { generated: true, count: 2 },
      flashcards: { generated: true, count: 5 },
      exam: { generated: true, count: 10 },
      review_summary: { generated: true, count: 1 },
      mind_map: { generated: true, count: 1 },
      can_generate: false,
      all_generated: true,
    });

    renderPanel();

    fireEvent.click(await screen.findByTestId("avana-pack-export-button"));

    const lessonCb = (await screen.findByTestId("avana-pack-option-lesson")) as HTMLInputElement;
    const flashcardCb = screen.getByTestId("avana-pack-option-flashcard") as HTMLInputElement;
    const quizCb = screen.getByTestId("avana-pack-option-quiz") as HTMLInputElement;
    const summaryCb = screen.getByTestId("avana-pack-option-review_summary") as HTMLInputElement;
    const mindMapCb = screen.getByTestId("avana-pack-option-mind_map") as HTMLInputElement;
    const confirmBtn = screen.getByTestId("avana-pack-confirm-export") as HTMLButtonElement;

    // Deselect all 5 -> confirm button should be disabled
    fireEvent.click(lessonCb);
    fireEvent.click(flashcardCb);
    fireEvent.click(quizCb);
    fireEvent.click(summaryCb);
    fireEvent.click(mindMapCb);
    expect(confirmBtn.disabled).toBe(true);
    expect(screen.getByText("حداقل یک خروجی آماده را انتخاب کنید.")).toBeTruthy();

    // Select all ready items
    fireEvent.click(screen.getByTestId("avana-pack-select-all"));
    expect(lessonCb.checked).toBe(true);
    expect(flashcardCb.checked).toBe(true);
    expect(quizCb.checked).toBe(true);
    expect(summaryCb.checked).toBe(true);
    expect(mindMapCb.checked).toBe(true);
    expect(confirmBtn.disabled).toBe(false);

    // Narrow selection to lesson + quiz
    fireEvent.click(flashcardCb);
    fireEvent.click(summaryCb);
    fireEvent.click(mindMapCb);

    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mockExportAvanaPack).toHaveBeenCalledTimes(1);
    });
    expect(mockExportAvanaPack).toHaveBeenCalledWith(
      "org-1",
      "doc-1",
      "course-1",
      ["lesson", "quiz"],
    );
    expect(mockDownloadBlob).toHaveBeenCalledTimes(1);
    expect(mockDownloadBlob).toHaveBeenCalledWith(
      expect.any(Blob),
      "physiology_ch1-avana-pack.html",
    );
    await waitFor(() => expect(screen.queryByTestId("avana-pack-modal")).toBeNull());
  });

  it("shows empty state in modal when no content is ready", async () => {
    mockGetContentStatus.mockResolvedValue({
      request_id: "req-1",
      document_id: "doc-1",
      course_id: "course-1",
      lesson: { generated: false, count: 0 },
      flashcards: { generated: false, count: 0 },
      exam: { generated: false, count: 0 },
      review_summary: { generated: false, count: 0 },
      mind_map: { generated: false, count: 0 },
      can_generate: true,
      all_generated: false,
    });

    renderPanel();

    fireEvent.click(await screen.findByTestId("avana-pack-export-button"));

    const emptyState = await screen.findByTestId("avana-pack-empty-state");
    expect(emptyState).toBeTruthy();
    const confirmBtn = screen.getByTestId("avana-pack-confirm-export") as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
  });

  it("shows loading state in modal while fetching content status", async () => {
    mockGetContentStatus.mockImplementation(() => new Promise(() => {}));

    renderPanel();

    fireEvent.click(await screen.findByTestId("avana-pack-export-button"));

    const loading = await screen.findByTestId("avana-pack-status-loading");
    expect(loading).toBeTruthy();
    const confirmBtn = screen.getByTestId("avana-pack-confirm-export") as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
  });

  it("shows Persian error and retry button in modal when content status fails", async () => {
    mockGetContentStatus.mockRejectedValueOnce(new Error("Network error"));

    renderPanel();

    fireEvent.click(await screen.findByTestId("avana-pack-export-button"));

    const errorBox = await screen.findByTestId("avana-pack-status-error");
    expect(errorBox).toBeTruthy();
    const retryBtn = screen.getByRole("button", { name: "تلاش مجدد" });

    mockGetContentStatus.mockResolvedValueOnce({
      request_id: "req-2",
      document_id: "doc-1",
      course_id: "course-1",
      lesson: { generated: true, count: 1 },
      flashcards: { generated: false, count: 0 },
      exam: { generated: false, count: 0 },
      review_summary: { generated: false, count: 0 },
      mind_map: { generated: false, count: 0 },
      can_generate: true,
      all_generated: false,
    });

    fireEvent.click(retryBtn);

    const lessonCb = (await screen.findByTestId("avana-pack-option-lesson")) as HTMLInputElement;
    expect(lessonCb.disabled).toBe(false);
  });

  it("prevents duplicate export requests, locks cancel while exporting, and closes on cancel", async () => {
    let rejectExport!: (err: Error) => void;
    mockExportAvanaPack.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectExport = reject;
        }),
    );

    renderPanel();

    fireEvent.click(await screen.findByTestId("avana-pack-export-button"));

    const confirmBtn = (await screen.findByTestId("avana-pack-confirm-export")) as HTMLButtonElement;
    const cancelBtn = screen.getByTestId("avana-pack-cancel-button") as HTMLButtonElement;

    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    expect(mockExportAvanaPack).toHaveBeenCalledTimes(1);
    expect(confirmBtn.disabled).toBe(true);
    expect(cancelBtn.disabled).toBe(true);
    expect(screen.getByText("در حال آماده‌سازی بسته...")).toBeTruthy();

    rejectExport(new Error("Export failed"));

    const exportError = await screen.findByTestId("avana-pack-export-error");
    expect(exportError).toBeTruthy();
    await waitFor(() => expect(cancelBtn.disabled).toBe(false));

    // Clicking cancel closes the modal
    fireEvent.click(cancelBtn);
    await waitFor(() => expect(screen.queryByTestId("avana-pack-modal")).toBeNull());
  });

  it("supports Protected Pack mode with password/confirmation validation, duplicate click guard, and blob download", async () => {
    mockExportProtectedAvanaPack.mockResolvedValueOnce({
      blob: new Blob(["<html>protected</html>"], { type: "text/html" }),
      filename: "physiology-protected.html",
    });

    renderPanel();

    fireEvent.click(await screen.findByTestId("avana-pack-export-button"));

    const protectedModeBtn = await screen.findByTestId("avana-pack-mode-protected");
    fireEvent.click(protectedModeBtn);

    const protectedFields = await screen.findByTestId("avana-pack-protected-fields");
    expect(protectedFields).toBeTruthy();

    const pwInput = screen.getByTestId("avana-pack-password-input") as HTMLInputElement;
    const confirmInput = screen.getByTestId(
      "avana-pack-confirm-password-input",
    ) as HTMLInputElement;
    const confirmBtn = screen.getByTestId(
      "avana-pack-confirm-export",
    ) as HTMLButtonElement;

    // Too short password -> disabled
    fireEvent.change(pwInput, { target: { value: "short" } });
    fireEvent.change(confirmInput, { target: { value: "short" } });
    expect(confirmBtn.disabled).toBe(true);
    expect(screen.getByText(/رمز عبور باید حداقل/)).toBeTruthy();

    // Mismatched confirmation -> disabled
    fireEvent.change(pwInput, { target: { value: "StrongPass123!" } });
    fireEvent.change(confirmInput, { target: { value: "Different123!" } });
    expect(confirmBtn.disabled).toBe(true);
    expect(screen.getByText("رمز عبور و تکرار آن یکسان نیستند.")).toBeTruthy();

    // Valid matching password -> enabled
    fireEvent.change(confirmInput, { target: { value: "StrongPass123!" } });
    expect(confirmBtn.disabled).toBe(false);

    // Rapid double click -> only 1 call
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(mockExportProtectedAvanaPack).toHaveBeenCalledTimes(1));
    expect(mockExportProtectedAvanaPack).toHaveBeenCalledWith(
      "org-1",
      "doc-1",
      expect.objectContaining({
        courseId: "course-1",
        password: "StrongPass123!",
        idempotencyKey: expect.any(String),
      }),
    );
    await waitFor(() => expect(mockDownloadBlob).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId("avana-pack-modal")).toBeNull());
  });
});
