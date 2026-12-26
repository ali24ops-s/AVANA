import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DocumentStatusCard } from "../components/documents/DocumentStatusCard.js";
import type { DocumentResource } from "@avana/contracts";

const mockExportAvanaPack = vi.fn();
const mockExportProtectedAvanaPack = vi.fn();
const mockGetContentStatus = vi.fn();
const mockDownloadBlob = vi.fn();

vi.mock("../providers/AuthProvider.js", () => ({
  useAuth: () => ({
    user: { id: "user-1", role: "student", globalRole: "user" },
    memberships: [{ organizationId: "org-1", role: "student" }],
  }),
}));

vi.mock("../utils/generationPermissions.js", () => ({
  canUserGenerateContent: () => true,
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
    exportPersonalAvanaPack: (...args: unknown[]) => mockExportAvanaPack(...args),
    exportPersonalProtectedAvanaPack: (...args: unknown[]) => mockExportProtectedAvanaPack(...args),
    generateForDocument: vi.fn(),
    getGenerationJob: vi.fn(),
    stopGenerationJob: vi.fn(),
    deleteGeneration: vi.fn(),
    deleteGenerationJob: vi.fn(),
  }),
}));

vi.mock("../lib/api/documents.js", () => ({
  createDocumentsApi: () => ({
    extractDocument: vi.fn(),
    deleteDocument: vi.fn(),
  }),
}));

describe("AVANA Pack Section Selection UI in DocumentStatusCard", () => {
  const baseDoc: DocumentResource = {
    id: "doc-1",
    organization_id: "org-1",
    course_id: "course-1",
    owner_user_id: "user-1",
    original_name: "فصل_قلب.pdf",
    mime_type: "application/pdf",
    size_bytes: 2048,
    sha256: "abc",
    status: "extracted",
    error_code: null,
    retry_count: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  function renderCard() {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    return render(
      <QueryClientProvider client={qc}>
        <DocumentStatusCard
          document={baseDoc}
          organizationId="org-1"
          courseId="course-1"
        />
      </QueryClientProvider>,
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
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
      blob: new Blob(["<html></html>"], { type: "text/html" }),
      filename: "فصل_قلب-avana-pack.html",
      contentType: "text/html",
    });
  });

  it("shows only ready sections as selectable and disables unready sections", async () => {
    renderCard();

    const trigger = (await screen.findByTestId("avana-pack-export-button")) as HTMLButtonElement;
    await waitFor(() => expect(trigger.disabled).toBe(false));
    fireEvent.click(trigger);

    const lessonCb = screen.getByTestId("avana-pack-option-lesson") as HTMLInputElement;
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
  });

  it("allows multi-selection, select-all-ready, prevents empty export, and sends exact selected types", async () => {
    renderCard();

    const trigger = (await screen.findByTestId("avana-pack-export-button")) as HTMLButtonElement;
    await waitFor(() => expect(trigger.disabled).toBe(false));
    fireEvent.click(trigger);

    const lessonCb = screen.getByTestId("avana-pack-option-lesson") as HTMLInputElement;
    const flashcardCb = screen.getByTestId("avana-pack-option-flashcard") as HTMLInputElement;
    const summaryCb = screen.getByTestId("avana-pack-option-review_summary") as HTMLInputElement;
    const confirmBtn = screen.getByTestId("avana-pack-confirm-export") as HTMLButtonElement;

    // Uncheck all 3 ready options -> confirm button disabled and API not called
    fireEvent.click(lessonCb);
    fireEvent.click(flashcardCb);
    fireEvent.click(summaryCb);
    expect(confirmBtn.disabled).toBe(true);
    fireEvent.click(confirmBtn);
    expect(mockExportAvanaPack).not.toHaveBeenCalled();

    // Select all ready -> re-checks all 3
    fireEvent.click(screen.getByTestId("avana-pack-select-all"));
    expect(lessonCb.checked).toBe(true);
    expect(flashcardCb.checked).toBe(true);
    expect(summaryCb.checked).toBe(true);
    expect(confirmBtn.disabled).toBe(false);

    // Uncheck summary -> export only lesson & flashcard
    fireEvent.click(summaryCb);
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mockExportAvanaPack).toHaveBeenCalledTimes(1);
    });
    expect(mockExportAvanaPack).toHaveBeenCalledWith(
      "org-1",
      "doc-1",
      ["lesson", "flashcard"],
    );
    expect(mockDownloadBlob).toHaveBeenCalledTimes(1);
  });

  it("prevents duplicate clicks while exporting and displays error message on failure", async () => {
    let rejectExport!: (err: Error) => void;
    mockExportAvanaPack.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectExport = reject;
        }),
    );

    renderCard();
    const trigger = (await screen.findByTestId("avana-pack-export-button")) as HTMLButtonElement;
    await waitFor(() => expect(trigger.disabled).toBe(false));
    fireEvent.click(trigger);

    const confirmBtn = screen.getByTestId("avana-pack-confirm-export") as HTMLButtonElement;
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    expect(mockExportAvanaPack).toHaveBeenCalledTimes(1);
    expect(confirmBtn.disabled).toBe(true);

    rejectExport(new Error("خطای ارتباط با سرور"));

    await waitFor(() => {
      expect(screen.getByText(/خطای ارتباط با سرور|خطا در آماده‌سازی بسته آموزشی آوانا/)).toBeTruthy();
    });
  });

  it("enables mind_map option when contentStatus.mind_map.generated is true and sends mind_map to export API", async () => {
    mockGetContentStatus.mockResolvedValueOnce({
      request_id: "req-mm",
      document_id: "doc-1",
      course_id: "course-1",
      lesson: { generated: true, count: 1 },
      flashcards: { generated: false, count: 0 },
      exam: { generated: false, count: 0 },
      review_summary: { generated: false, count: 0 },
      mind_map: { generated: true, count: 1 },
      can_generate: true,
      all_generated: false,
    });

    renderCard();
    const trigger = (await screen.findByTestId("avana-pack-export-button")) as HTMLButtonElement;
    await waitFor(() => expect(trigger.disabled).toBe(false));
    fireEvent.click(trigger);

    const mindMapCb = screen.getByTestId("avana-pack-option-mind_map") as HTMLInputElement;
    expect(mindMapCb.disabled).toBe(false);
    expect(mindMapCb.checked).toBe(true);

    fireEvent.click(screen.getByTestId("avana-pack-confirm-export"));

    await waitFor(() => {
      expect(mockExportAvanaPack).toHaveBeenCalledWith(
        "org-1",
        "doc-1",
        ["lesson", "mind_map"],
      );
    });
  });

  it("renders compact AVANA Pack action button matching admin panel and enables all 5 options when all 5 content types are ready", async () => {
    mockGetContentStatus.mockResolvedValueOnce({
      request_id: "req-all-5",
      document_id: "doc-1",
      course_id: "course-1",
      lesson: { generated: true, count: 3 },
      flashcards: { generated: true, count: 10 },
      exam: { generated: true, count: 8 },
      review_summary: { generated: true, count: 1 },
      mind_map: { generated: true, count: 1 },
      can_generate: false,
      all_generated: true,
    });

    renderCard();

    const trigger = await screen.findByTestId("avana-pack-export-button");
    expect(trigger.textContent).toContain("AVANA Pack");
    await waitFor(() => {
      expect((trigger as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(trigger);

    expect(screen.getByText("ساخت بسته آموزشی AVANA Pack")).toBeTruthy();

    const keys = ["lesson", "flashcard", "quiz", "review_summary", "mind_map"] as const;
    for (const key of keys) {
      const cb = screen.getByTestId(`avana-pack-option-${key}`) as HTMLInputElement;
      expect(cb.disabled).toBe(false);
      expect(cb.checked).toBe(true);
    }

    fireEvent.click(screen.getByTestId("avana-pack-confirm-export"));
    await waitFor(() => {
      expect(mockExportAvanaPack).toHaveBeenCalledWith(
        "org-1",
        "doc-1",
        ["lesson", "flashcard", "quiz", "review_summary", "mind_map"],
      );
    });
  });

  it("handles document with only lesson and flashcards ready", async () => {
    mockGetContentStatus.mockResolvedValueOnce({
      request_id: "req-2",
      document_id: "doc-1",
      course_id: "course-1",
      lesson: { generated: true, count: 2 },
      flashcards: { generated: true, count: 6 },
      exam: { generated: false, count: 0 },
      review_summary: { generated: false, count: 0 },
      mind_map: { generated: false, count: 0 },
      can_generate: true,
      all_generated: false,
    });

    renderCard();
    const trigger = await screen.findByTestId("avana-pack-export-button");
    await waitFor(() => {
      expect((trigger as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(trigger);

    expect((screen.getByTestId("avana-pack-option-lesson") as HTMLInputElement).disabled).toBe(false);
    expect((screen.getByTestId("avana-pack-option-flashcard") as HTMLInputElement).disabled).toBe(false);
    expect((screen.getByTestId("avana-pack-option-quiz") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId("avana-pack-option-review_summary") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId("avana-pack-option-mind_map") as HTMLInputElement).disabled).toBe(true);
  });

  it("handles document with only MindMap ready", async () => {
    mockGetContentStatus.mockResolvedValueOnce({
      request_id: "req-mm-only",
      document_id: "doc-1",
      course_id: "course-1",
      lesson: { generated: false, count: 0 },
      flashcards: { generated: false, count: 0 },
      exam: { generated: false, count: 0 },
      review_summary: { generated: false, count: 0 },
      mind_map: { generated: true, count: 1 },
      can_generate: true,
      all_generated: false,
    });

    renderCard();
    const trigger = await screen.findByTestId("avana-pack-export-button");
    await waitFor(() => {
      expect((trigger as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(trigger);

    expect((screen.getByTestId("avana-pack-option-lesson") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId("avana-pack-option-flashcard") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId("avana-pack-option-quiz") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId("avana-pack-option-review_summary") as HTMLInputElement).disabled).toBe(true);
    const mindMapCb = screen.getByTestId("avana-pack-option-mind_map") as HTMLInputElement;
    expect(mindMapCb.disabled).toBe(false);
    expect(mindMapCb.checked).toBe(true);

    fireEvent.click(screen.getByTestId("avana-pack-confirm-export"));
    await waitFor(() => {
      expect(mockExportAvanaPack).toHaveBeenCalledWith(
        "org-1",
        "doc-1",
        ["mind_map"],
      );
    });
  });

  it("shows clear empty-state message inside AVANA Pack modal when no content is ready", async () => {
    mockGetContentStatus.mockResolvedValueOnce({
      request_id: "req-empty",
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

    renderCard();
    expect(screen.getByTestId("avana-pack-section")).toBeTruthy();
    const trigger = screen.getByTestId("avana-pack-export-button") as HTMLButtonElement;
    expect(trigger.disabled).toBe(false);
    fireEvent.click(trigger);

    const emptyState = await screen.findByTestId("avana-pack-empty-state");
    expect(emptyState.textContent).toContain("هنوز محتوای آماده‌ای");
    const confirmBtn = screen.getByTestId("avana-pack-confirm-export") as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
  });

  it("shows clear Persian error inside AVANA Pack modal when Content Status fails", async () => {
    mockGetContentStatus.mockRejectedValueOnce(new Error("Network error"));

    renderCard();
    expect(screen.getByTestId("avana-pack-section")).toBeTruthy();
    const trigger = screen.getByTestId("avana-pack-export-button") as HTMLButtonElement;
    expect(trigger.disabled).toBe(false);
    fireEvent.click(trigger);

    const errorBox = await screen.findByTestId("avana-pack-status-error");
    expect(errorBox).toBeTruthy();
    const confirmBtn = screen.getByTestId("avana-pack-confirm-export") as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
  });

  it("shows download success message on successful export and hides it on failure", async () => {
    renderCard();
    const trigger = (await screen.findByTestId("avana-pack-export-button")) as HTMLButtonElement;
    await waitFor(() => expect(trigger.disabled).toBe(false));
    fireEvent.click(trigger);

    fireEvent.click(screen.getByTestId("avana-pack-confirm-export"));

    const successBanner = await screen.findByTestId("avana-pack-export-success");
    expect(successBanner.textContent).toContain("با موفقیت ساخته و دانلود شد");

    // Trigger another export that fails -> success message must disappear, error must show
    mockExportAvanaPack.mockRejectedValueOnce(new Error("خطای دانلود"));
    fireEvent.click(screen.getByTestId("avana-pack-export-button"));
    fireEvent.click(screen.getByTestId("avana-pack-confirm-export"));

    await waitFor(() => {
      expect(screen.getByTestId("avana-pack-export-error")).toBeTruthy();
    });
    expect(screen.queryByTestId("avana-pack-export-success")).toBeNull();
  });

  it("preserves user selections when readyPackKeysSignature changes and does not auto-select newly ready options", async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <DocumentStatusCard
          document={baseDoc}
          organizationId="org-1"
          courseId="course-1"
        />
      </QueryClientProvider>,
    );

    const trigger = (await screen.findByTestId("avana-pack-export-button")) as HTMLButtonElement;
    await waitFor(() => expect(trigger.disabled).toBe(false));
    fireEvent.click(trigger);

    // Initially lesson, flashcard, review_summary are ready and checked.
    // User unchecks review_summary so only lesson & flashcard remain selected.
    const summaryCb = screen.getByTestId("avana-pack-option-review_summary") as HTMLInputElement;
    fireEvent.click(summaryCb);
    expect(summaryCb.checked).toBe(false);

    // Simulate contentStatus updating so quiz also becomes ready
    mockGetContentStatus.mockResolvedValueOnce({
      request_id: "req-updated",
      document_id: "doc-1",
      course_id: "course-1",
      lesson: { generated: true, count: 2 },
      flashcards: { generated: true, count: 5 },
      exam: { generated: true, count: 4 },
      review_summary: { generated: true, count: 1 },
      mind_map: { generated: false, count: 0 },
      can_generate: true,
      all_generated: false,
    });

    await qc.invalidateQueries({
      queryKey: ["document-content-status", "org-1", "doc-1", "course-1"],
    });
    rerender(
      <QueryClientProvider client={qc}>
        <DocumentStatusCard
          document={baseDoc}
          organizationId="org-1"
          courseId="course-1"
        />
      </QueryClientProvider>,
    );

    const quizCb = screen.getByTestId("avana-pack-option-quiz") as HTMLInputElement;
    await waitFor(() => expect(quizCb.disabled).toBe(false));

    // User's previous choices are preserved; newly ready quiz is NOT auto-selected
    expect((screen.getByTestId("avana-pack-option-lesson") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId("avana-pack-option-flashcard") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId("avana-pack-option-review_summary") as HTMLInputElement).checked).toBe(false);
    expect(quizCb.checked).toBe(false);
  });
});
