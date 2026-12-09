/**
 * Regression Tests: Frontend Generation Retry Settings Preservation.
 *
 * Covers:
 * - Scenario 8: GlobalGenerationIndicator -> GenerationDetailsModal retry preserves
 *   requestedTypes (lesson-only, flashcard-only, lesson+quiz, consecutive retries,
 *   fallback lookup via getDocumentContentStatus, and explicit error when config is incomplete).
 * - Scenario 9: DocumentStatusCard -> GenerateContentModal retry preserves
 *   requested_types (lesson-only) and does NOT auto-select all outputs when config is incomplete.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GlobalGenerationIndicator } from "../components/generation/GlobalGenerationIndicator.js";
import { GenerateContentModal } from "../components/documents/GenerateContentModal.js";
import type { ActiveGenerationItem } from "../lib/api/generation.js";

vi.mock("../providers/AuthProvider.js", () => ({
  useAuth: () => ({
    user: { id: "user-1", email: "admin@avana.ir", role: "organization_admin" },
    memberships: [
      { organization_id: "00000000-0000-0000-0000-000000000001", role: "organization_admin" },
    ],
    isAuthenticated: true,
  }),
}));

const {
  mockGetActiveGenerations,
  mockGetDocumentContentStatus,
  mockTriggerGeneration,
  mockStopGeneration,
  mockDeleteGeneration,
} = vi.hoisted(() => ({
  mockGetActiveGenerations: vi.fn(),
  mockGetDocumentContentStatus: vi.fn(),
  mockTriggerGeneration: vi.fn(),
  mockStopGeneration: vi.fn(),
  mockDeleteGeneration: vi.fn(),
}));

vi.mock("../lib/api/generation.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api/generation.js")>();
  return {
    ...actual,
    createGenerationApi: () => ({
      getActiveGenerations: mockGetActiveGenerations,
      getDocumentContentStatus: mockGetDocumentContentStatus,
      triggerGeneration: mockTriggerGeneration,
      stopGeneration: mockStopGeneration,
      deleteGeneration: mockDeleteGeneration,
      listQuestionPatterns: vi.fn().mockResolvedValue({ patterns: [] }),
      estimateGenerationCost: vi.fn().mockResolvedValue({
        estimated_price_toman: 0,
        formatted_price: "۰ تومان",
        currency: "toman",
        disclaimer: "",
      }),
    }),
  };
});

const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

const orgId = "00000000-0000-0000-0000-000000000001";
const courseId = "00000000-0000-0000-0000-000000000002";
const docId = "00000000-0000-0000-0000-000000000003";

describe("Frontend Generation Retry Settings Preservation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTriggerGeneration.mockResolvedValue({
      request_id: "req-retry",
      job_id: "job-retry",
      status: "queued",
    });
  });

  async function renderIndicatorAndOpenModal(item: ActiveGenerationItem) {
    mockGetActiveGenerations.mockResolvedValue({
      request_id: "req-1",
      items: [item],
    });
    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <GlobalGenerationIndicator organizationId={orgId} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const indicatorBtn = await screen.findByLabelText("نشانگر وضعیت تولید محتوا");
    fireEvent.click(indicatorBtn);
  }

  it("Scenario 8a: GlobalGenerationIndicator retry on failed 'lesson'-only job triggers ONLY ['lesson']", async () => {
    await renderIndicatorAndOpenModal({
      documentId: docId,
      documentName: "pharmacology.pdf",
      courseId,
      organizationId: orgId,
      status: "failed",
      stage: "lesson",
      stageLabel: "تولید درسنامه",
      progress: { current: 1, total: 3, percentage: 33 },
      stageStartedAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
      error: "Provider error",
      updatedAt: new Date().toISOString(),
      requestedTypes: ["lesson"],
    });

    const retryBtn = await screen.findByRole("button", { name: /تلاش مجدد تولید/i });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(mockTriggerGeneration).toHaveBeenCalledTimes(1);
    });
    expect(mockTriggerGeneration).toHaveBeenCalledWith(orgId, courseId, docId, {
      types: ["lesson"],
    });
  });

  it("Scenario 8b: GlobalGenerationIndicator retry on stopped 'lesson,quiz' job triggers ONLY ['lesson', 'quiz']", async () => {
    await renderIndicatorAndOpenModal({
      documentId: docId,
      documentName: "pharmacology.pdf",
      courseId,
      organizationId: orgId,
      status: "stopped",
      stage: "lesson",
      stageLabel: "تولید متوقف شد",
      progress: { current: 1, total: 4, percentage: 25 },
      stageStartedAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
      error: null,
      updatedAt: new Date().toISOString(),
      requestedTypes: ["lesson", "quiz"],
    });

    const retryBtn = await screen.findByRole("button", { name: /شروع مجدد تولید/i });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(mockTriggerGeneration).toHaveBeenCalledTimes(1);
    });
    expect(mockTriggerGeneration).toHaveBeenCalledWith(orgId, courseId, docId, {
      types: ["lesson", "quiz"],
    });
  });

  it("Scenario 8c: If requestedTypes is absent on ActiveGenerationItem, GlobalGenerationIndicator fetches content-status and preserves ['flashcard']", async () => {
    mockGetDocumentContentStatus.mockResolvedValueOnce({
      request_id: "req-cs",
      document_id: docId,
      course_id: courseId,
      requested_types: ["flashcard"],
      lesson: { generated: false, count: 0 },
      flashcards: { generated: false, count: 0 },
      exam: { generated: false, count: 0 },
      can_generate: true,
      all_generated: false,
    });

    await renderIndicatorAndOpenModal({
      documentId: docId,
      documentName: "pharmacology.pdf",
      courseId,
      organizationId: orgId,
      status: "failed",
      stage: "flashcard",
      stageLabel: "تولید فلش‌کارت",
      progress: { current: 0, total: 2, percentage: 0 },
      stageStartedAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
      error: "Network error",
      updatedAt: new Date().toISOString(),
    });

    const retryBtn = await screen.findByRole("button", { name: /تلاش مجدد تولید/i });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(mockTriggerGeneration).toHaveBeenCalledTimes(1);
    });
    expect(mockGetDocumentContentStatus).toHaveBeenCalledWith(orgId, docId, courseId);
    expect(mockTriggerGeneration).toHaveBeenCalledWith(orgId, courseId, docId, {
      types: ["flashcard"],
    });
  });

  it("Scenario 7 & 8d: Incomplete settings (missing requestedTypes in both ActiveGenerationItem and content-status) blocks retry with explicit error", async () => {
    mockGetDocumentContentStatus.mockResolvedValueOnce({
      request_id: "req-cs",
      document_id: docId,
      course_id: courseId,
      requested_types: undefined,
      latest_job: { id: "job-1", status: "failed", type: "", created_at: new Date().toISOString() },
      lesson: { generated: false, count: 0 },
      flashcards: { generated: false, count: 0 },
      exam: { generated: false, count: 0 },
      can_generate: true,
      all_generated: false,
    });

    await renderIndicatorAndOpenModal({
      documentId: docId,
      documentName: "pharmacology.pdf",
      courseId,
      organizationId: orgId,
      status: "failed",
      stage: "planning",
      stageLabel: "خطا",
      progress: null,
      stageStartedAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
      error: "Failed",
      updatedAt: new Date().toISOString(),
    });

    const retryBtn = await screen.findByRole("button", { name: /تلاش مجدد تولید/i });
    fireEvent.click(retryBtn);

    await screen.findByText(/تنظیمات اولیه تولید برای این فایل یافت نشد/);
    expect(screen.getByRole("button", { name: /انتخاب دستی خروجی‌ها/i })).toBeDefined();
    expect(mockTriggerGeneration).not.toHaveBeenCalled();
  });

  it("Scenario 9a: GenerateContentModal on retry of failed 'lesson'-only job selects ONLY lesson", async () => {
    const onConfirmGenerate = vi.fn();
    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <GenerateContentModal
          isOpen={true}
          onClose={vi.fn()}
          documentName="pharmacology.pdf"
          documentId={docId}
          organizationId={orgId}
          courseId={courseId}
          hideCostEstimate={true}
          contentStatus={{
            requested_types: ["lesson"],
            active_job_id: null,
            latest_job: {
              id: "job-1",
              status: "failed",
              type: "lesson",
              created_at: new Date().toISOString(),
            },
            lesson: { generated: false, count: 0 },
            flashcards: { generated: false, count: 0 },
            exam: { generated: false, count: 0 },
            review_summary: { generated: false, count: 0 },
          }}
          onConfirmGenerate={onConfirmGenerate}
        />
      </QueryClientProvider>,
    );

    const submitBtn = screen.getByRole("button", { name: /تولید محتوای انتخاب‌شده/i });
    fireEvent.click(submitBtn);

    expect(onConfirmGenerate).toHaveBeenCalledTimes(1);
    expect(onConfirmGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        lesson: true,
        flashcards: false,
        exam: false,
        review_summary: false,
      }),
    );
  });

  it("Scenario 9b: GenerateContentModal on retry with incomplete config (no requested_types) does NOT auto-select all outputs and shows warning", async () => {
    const onConfirmGenerate = vi.fn();
    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <GenerateContentModal
          isOpen={true}
          onClose={vi.fn()}
          documentName="pharmacology.pdf"
          documentId={docId}
          organizationId={orgId}
          courseId={courseId}
          hideCostEstimate={true}
          contentStatus={{
            requested_types: undefined,
            active_job_id: null,
            latest_job: {
              id: "job-1",
              status: "failed",
              type: "",
              created_at: new Date().toISOString(),
            },
            lesson: { generated: false, count: 0 },
            flashcards: { generated: false, count: 0 },
            exam: { generated: false, count: 0 },
            review_summary: { generated: false, count: 0 },
          }}
          onConfirmGenerate={onConfirmGenerate}
        />
      </QueryClientProvider>,
    );

    expect(
      screen.getByText(/تنظیمات اولیه تولید قبلی ناقص است/),
    ).toBeDefined();

    const submitBtn = screen.getByRole("button", { name: /تولید محتوای انتخاب‌شده/i }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
    expect(onConfirmGenerate).not.toHaveBeenCalled();
  });

  it("Risk 3a: GenerateContentModal when latest_job is null (no generation_job) does NOT auto-select all outputs and requires conscious user selection", async () => {
    const onConfirmGenerate = vi.fn();
    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <GenerateContentModal
          isOpen={true}
          onClose={vi.fn()}
          documentName="pharmacology.pdf"
          documentId={docId}
          organizationId={orgId}
          courseId={courseId}
          hideCostEstimate={true}
          contentStatus={{
            requested_types: undefined,
            active_job_id: null,
            latest_job: null,
            lesson: { generated: false, count: 0 },
            flashcards: { generated: false, count: 0 },
            exam: { generated: false, count: 0 },
            review_summary: { generated: false, count: 0 },
          }}
          onConfirmGenerate={onConfirmGenerate}
        />
      </QueryClientProvider>,
    );

    const submitBtn = screen.getByRole("button", { name: /تولید محتوای انتخاب‌شده/i }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
    expect(screen.getByText("حداقل یک نوع محتوا را برای تولید انتخاب کنید.")).toBeDefined();
    expect(onConfirmGenerate).not.toHaveBeenCalled();

    // User consciously selects ONLY flashcards
    const flashcardCheckbox = screen.getByLabelText("انتخاب فلش‌کارت");
    fireEvent.click(flashcardCheckbox);

    expect(submitBtn.disabled).toBe(false);
    fireEvent.click(submitBtn);

    expect(onConfirmGenerate).toHaveBeenCalledTimes(1);
    expect(onConfirmGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        lesson: false,
        flashcards: true,
        exam: false,
        review_summary: false,
      }),
    );
  });

  it("Risk 3b: GenerateContentModal when latest_job is null and generationProgress is failed matches Retry warning and blocks default all-selection", async () => {
    const onConfirmGenerate = vi.fn();
    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <GenerateContentModal
          isOpen={true}
          onClose={vi.fn()}
          documentName="pharmacology.pdf"
          documentId={docId}
          organizationId={orgId}
          courseId={courseId}
          hideCostEstimate={true}
          contentStatus={{
            requested_types: undefined,
            active_job_id: null,
            latest_job: null,
            generationProgress: {
              status: "failed",
              stage: null,
              stageLabel: "خطا",
              progress: null,
              stageStartedAt: null,
              lastActivityAt: null,
              error: "Failed",
            },
            lesson: { generated: false, count: 0 },
            flashcards: { generated: false, count: 0 },
            exam: { generated: false, count: 0 },
            review_summary: { generated: false, count: 0 },
          }}
          onConfirmGenerate={onConfirmGenerate}
        />
      </QueryClientProvider>,
    );

    expect(
      screen.getByText(/تنظیمات اولیه تولید قبلی ناقص است/),
    ).toBeDefined();

    const submitBtn = screen.getByRole("button", { name: /تولید محتوای انتخاب‌شده/i }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
    expect(onConfirmGenerate).not.toHaveBeenCalled();
  });
});
