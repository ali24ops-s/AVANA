import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toPersianDigits } from "@avana/domain";

import {
  MultiChapterExamModal,
  ExamOperationProgressCard,
} from "../components/studio/exam-generation/index.js";
import {
  type createStudioApi,
  type QuestionBankSourcesResponse,
  type CreatedExamOperationResponse,
  type ExamOperationProgressSummary,
  type FullExamOperationDetails,
  type CancelExamOperationResponse,
  type StudioExamOperationRecord,
} from "../lib/api/studio-api.js";

type MockStudioApi = ReturnType<typeof createStudioApi>;

function createTestWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  return ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client: queryClient }, children);
}

const mockSourcesData: QuestionBankSourcesResponse = {
  courses: [
    {
      id: "course-1",
      title: "فارماکولوژی پایه و بالینی",
      modules: [
        { id: "mod-1", title: "فصل ۱: کلیات و فارماکوکینتیک", lessons: [{ id: "l1", title: "درس ۱" }] },
        { id: "mod-2", title: "فصل ۲: فارماکودینامیک و گیرنده‌ها", lessons: [{ id: "l2", title: "درس ۲" }] },
        { id: "mod-3", title: "فصل ۳: داروهای سیستم خودکار", lessons: [] },
      ],
    },
    {
      id: "course-2",
      title: "فیزیولوژی پزشکی گایتون",
      modules: [
        { id: "mod-4", title: "فصل ۱: فیزیولوژی سلول", lessons: [] },
      ],
    },
  ],
  questionTypes: [{ id: "multiple_choice", label: "چهارگزینه‌ای" }],
  topics: ["فارماکولوژی", "فیزیولوژی"],
};

describe("Multi-Chapter AI Exam Generation UI (Phase 2.1)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("MultiChapterExamModal", () => {
    it("1. loads and displays courses and chapters when opened", async () => {
      const mockApi = {
        getExamSources: vi.fn().mockResolvedValue(mockSourcesData),
        createExamOperation: vi.fn(),
      } as unknown as MockStudioApi;

      const wrapper = createTestWrapper();
      render(
        <MultiChapterExamModal
          isOpen={true}
          onClose={vi.fn()}
          quizId="quiz-100"
          studioApi={mockApi}
        />,
        { wrapper },
      );

      // Verify sources requested
      expect(mockApi.getExamSources).toHaveBeenCalled();

      // Verify AvanaSelect course combobox rendered
      await waitFor(() => {
        expect(screen.getByRole("combobox")).toBeInTheDocument();
      });

      // Open AvanaSelect, search, and select course-1
      fireEvent.click(screen.getByRole("combobox"));
      const searchInput = screen.getByPlaceholderText("جستجو در دوره‌های رسمی...");
      fireEvent.change(searchInput, { target: { value: "فارماکولوژی" } });
      fireEvent.click(screen.getByText(/فارماکولوژی پایه و بالینی/));

      // Verify chapters rendered
      expect(screen.getByText("فصل ۱: کلیات و فارماکوکینتیک")).toBeInTheDocument();
      expect(screen.getByText("فصل ۲: فارماکودینامیک و گیرنده‌ها")).toBeInTheDocument();
      expect(screen.getByText("فصل ۳: داروهای سیستم خودکار")).toBeInTheDocument();
    });

    it("2. allows selecting and toggling multiple chapters", async () => {
      const mockApi = {
        getExamSources: vi.fn().mockResolvedValue(mockSourcesData),
        createExamOperation: vi.fn(),
      } as unknown as MockStudioApi;

      const wrapper = createTestWrapper();
      render(
        <MultiChapterExamModal
          isOpen={true}
          onClose={vi.fn()}
          quizId="quiz-100"
          initialCourseId="course-1"
          studioApi={mockApi}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByText("فصل ۱: کلیات و فارماکوکینتیک")).toBeInTheDocument();
      });

      // Click chapter 1
      fireEvent.click(screen.getByText("فصل ۱: کلیات و فارماکوکینتیک"));
      expect(screen.getByText(`${toPersianDigits(1)} از ${toPersianDigits(3)} فصل`)).toBeInTheDocument();

      // Click chapter 2
      fireEvent.click(screen.getByText("فصل ۲: فارماکودینامیک و گیرنده‌ها"));
      expect(screen.getByText(`${toPersianDigits(2)} از ${toPersianDigits(3)} فصل`)).toBeInTheDocument();

      // Unclick chapter 1
      fireEvent.click(screen.getByText("فصل ۱: کلیات و فارماکوکینتیک"));
      expect(screen.getByText(`${toPersianDigits(1)} از ${toPersianDigits(3)} فصل`)).toBeInTheDocument();
    });

    it("3. handles 'select all' and 'deselect all' chapters", async () => {
      const mockApi = {
        getExamSources: vi.fn().mockResolvedValue(mockSourcesData),
        createExamOperation: vi.fn(),
      } as unknown as MockStudioApi;

      const wrapper = createTestWrapper();
      render(
        <MultiChapterExamModal
          isOpen={true}
          onClose={vi.fn()}
          quizId="quiz-100"
          initialCourseId="course-1"
          studioApi={mockApi}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByText(`انتخاب همه (${toPersianDigits(3)})`)).toBeInTheDocument();
      });

      // Select all
      fireEvent.click(screen.getByText(`انتخاب همه (${toPersianDigits(3)})`));
      expect(screen.getByText(`${toPersianDigits(3)} از ${toPersianDigits(3)} فصل`)).toBeInTheDocument();

      // Deselect all
      fireEvent.click(screen.getByText("لغو انتخاب همه"));
      expect(screen.getByText(`${toPersianDigits(0)} از ${toPersianDigits(3)} فصل`)).toBeInTheDocument();
    });

    it("4. handles switching to manual distribution mode and validates quotas sum", async () => {
      const mockApi = {
        getExamSources: vi.fn().mockResolvedValue(mockSourcesData),
        createExamOperation: vi.fn(),
      } as unknown as MockStudioApi;

      const wrapper = createTestWrapper();
      render(
        <MultiChapterExamModal
          isOpen={true}
          onClose={vi.fn()}
          quizId="quiz-100"
          initialCourseId="course-1"
          studioApi={mockApi}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByText("فصل ۱: کلیات و فارماکوکینتیک")).toBeInTheDocument();
      });

      // Select 2 chapters
      fireEvent.click(screen.getByText("فصل ۱: کلیات و فارماکوکینتیک"));
      fireEvent.click(screen.getByText("فصل ۲: فارماکودینامیک و گیرنده‌ها"));

      // Switch to manual mode
      fireEvent.click(screen.getByText("سهمیه‌بندی دستی"));

      // Default quotas for 10 questions across 2 chapters should sum to 10
      expect(screen.getByText(`${toPersianDigits(10)} از ${toPersianDigits(10)} سؤال`)).toBeInTheDocument();

      // Change one quota input to make sum mismatched (e.g. set to 2)
      const inputs = screen.getAllByRole("spinbutton");
      // Find chapter quota input (last two spinbuttons are for chapters)
      const chapter1Input = inputs[1]; // input 0 is totalQuestions
      fireEvent.change(chapter1Input, { target: { value: "2" } });

      // Now sum is 2 + 5 = 7 (mismatch with 10)
      expect(screen.getByText(/مجموع سهمیه فصول .* با تعداد کل .* برابر نیست/)).toBeInTheDocument();

      // Submit button should be disabled
      const submitBtn = screen.getByRole("button", { name: /شروع تولید هوشمند/ });
      expect(submitBtn).toBeDisabled();
    });

    it("5. validates total questions bounds and preset buttons", async () => {
      const mockApi = {
        getExamSources: vi.fn().mockResolvedValue(mockSourcesData),
        createExamOperation: vi.fn(),
      } as unknown as MockStudioApi;

      const wrapper = createTestWrapper();
      render(
        <MultiChapterExamModal
          isOpen={true}
          onClose={vi.fn()}
          quizId="quiz-100"
          initialCourseId="course-1"
          studioApi={mockApi}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByText("فصل ۱: کلیات و فارماکوکینتیک")).toBeInTheDocument();
      });

      // Select 1 chapter
      fireEvent.click(screen.getByText("فصل ۱: کلیات و فارماکوکینتیک"));

      // Click preset 30
      fireEvent.click(screen.getByText(toPersianDigits(30)));
      expect(screen.getByRole("button", { name: `شروع تولید هوشمند (${toPersianDigits(30)} سؤال)` })).toBeInTheDocument();

      // Set invalid number 0
      const totalInput = screen.getAllByRole("spinbutton")[0];
      fireEvent.change(totalInput, { target: { value: "0" } });
      expect(screen.getByRole("button", { name: /شروع تولید هوشمند/ })).toBeDisabled();
    });

    it("6. submits valid auto-distribution request and calls onSuccess and onClose", async () => {
      const mockCreated: CreatedExamOperationResponse = {
        operation: {
          id: "op-created-101",
          quizId: "quiz-100",
          status: "pending",
          totalRequestedQuestions: 10,
          totalGeneratedQuestions: 0,
          progressPercentage: 0,
          createdAt: "2026-11-25T12:00:00Z",
          updatedAt: "2026-11-25T12:00:00Z",
        } as unknown as StudioExamOperationRecord,
        tasks: [],
        batches: [],
      };

      const mockApi = {
        getExamSources: vi.fn().mockResolvedValue(mockSourcesData),
        createExamOperation: vi.fn().mockResolvedValue(mockCreated),
      } as unknown as MockStudioApi;

      const onSuccess = vi.fn();
      const onClose = vi.fn();
      const wrapper = createTestWrapper();

      render(
        <MultiChapterExamModal
          isOpen={true}
          onClose={onClose}
          onSuccess={onSuccess}
          quizId="quiz-100"
          initialCourseId="course-1"
          studioApi={mockApi}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByText("فصل ۱: کلیات و فارماکوکینتیک")).toBeInTheDocument();
      });

      // Select chapters
      fireEvent.click(screen.getByText("فصل ۱: کلیات و فارماکوکینتیک"));
      fireEvent.click(screen.getByText("فصل ۲: فارماکودینامیک و گیرنده‌ها"));

      // Set difficulty to hard
      fireEvent.click(screen.getByText("دشوار"));

      // Fill instructions
      const textarea = screen.getByPlaceholderText(/مثال: سؤالات دارای سناریوی بالینی باشند/);
      fireEvent.change(textarea, { target: { value: "سؤالات متمرکز بر فارماکوکینتیک بالینی باشند" } });

      // Submit
      const submitBtn = screen.getByRole("button", { name: /شروع تولید هوشمند/ });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(mockApi.createExamOperation).toHaveBeenCalledWith(
          "quiz-100",
          expect.objectContaining({
            totalQuestions: 10,
            sourceType: "official_course",
            courseId: "course-1",
            difficulty: "hard",
            instructions: "سؤالات متمرکز بر فارماکوکینتیک بالینی باشند",
            moduleIds: ["mod-1", "mod-2"],
          }),
        );
      });

      expect(onSuccess).toHaveBeenCalledWith("op-created-101");
      expect(onClose).toHaveBeenCalled();
    });

    it("7. displays API error message when creation fails", async () => {
      const mockApi = {
        getExamSources: vi.fn().mockResolvedValue(mockSourcesData),
        createExamOperation: vi.fn().mockRejectedValue(new Error("سرور در دسترس نیست.")),
      } as unknown as MockStudioApi;

      const wrapper = createTestWrapper();
      render(
        <MultiChapterExamModal
          isOpen={true}
          onClose={vi.fn()}
          quizId="quiz-100"
          initialCourseId="course-1"
          studioApi={mockApi}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByText("فصل ۱: کلیات و فارماکوکینتیک")).toBeInTheDocument();
      });

      fireEvent.click(screen.getByText("فصل ۱: کلیات و فارماکوکینتیک"));
      const submitBtn = screen.getByRole("button", { name: /شروع تولید هوشمند/ });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByText("سرور در دسترس نیست.")).toBeInTheDocument();
      });
    });

    it("8. supports multi-file upload, extraction status, file removal, and submits documentIds", async () => {
      const mockApi = {
        getExamSources: vi.fn().mockResolvedValue(mockSourcesData),
        createExamOperation: vi.fn().mockResolvedValue({
          operation: { id: "op-doc-1" },
          tasks: [],
          batches: [],
        }),
      } as unknown as MockStudioApi;

      const mockDocsApi = {
        uploadDocument: vi
          .fn()
          .mockResolvedValueOnce({ document: { id: "doc-pdf-1" } })
          .mockResolvedValueOnce({ document: { id: "doc-docx-2" } }),
        triggerExtraction: vi
          .fn()
          .mockResolvedValueOnce({ status: { status: "extracted", chunk_count: 3 } })
          .mockResolvedValueOnce({ status: { status: "extracted", chunk_count: 2 } }),
        getDocumentStatus: vi.fn(),
      };

      const onSuccess = vi.fn();
      const wrapper = createTestWrapper();
      render(
        <MultiChapterExamModal
          isOpen={true}
          onClose={vi.fn()}
          quizId="quiz-100"
          organizationId="org-1"
          studioApi={mockApi}
          documentsApi={mockDocsApi as never}
          onSuccess={onSuccess}
        />,
        { wrapper },
      );

      // Switch to My Files tab
      fireEvent.click(screen.getByText("فایل‌های من"));

      const fileInput = screen.getByTestId("studio-files-input") as HTMLInputElement;
      const pdfFile = new File(["pdf-bytes"], "pharma.pdf", { type: "application/pdf" });
      const docxFile = new File(["docx-bytes"], "notes.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      });

      fireEvent.change(fileInput, { target: { files: [pdfFile, docxFile] } });

      await waitFor(() => {
        expect(screen.getAllByText("آماده")).toHaveLength(2);
      });
      expect(screen.getByText("pharma.pdf")).toBeInTheDocument();
      expect(screen.getByText("notes.docx")).toBeInTheDocument();
      expect(screen.getByText("PDF")).toBeInTheDocument();
      expect(screen.getByText("DOCX")).toBeInTheDocument();

      // Remove second file before submit
      fireEvent.click(screen.getByLabelText("حذف notes.docx"));
      expect(screen.queryByText("notes.docx")).not.toBeInTheDocument();

      // Submit with remaining ready file
      const submitBtn = screen.getByRole("button", { name: /شروع تولید هوشمند/ });
      expect(submitBtn).not.toBeDisabled();
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(mockApi.createExamOperation).toHaveBeenCalledWith(
          "quiz-100",
          expect.objectContaining({
            totalQuestions: 10,
            sourceType: "documents",
            documentIds: ["doc-pdf-1"],
          }),
        );
      });
      expect(onSuccess).toHaveBeenCalledWith("op-doc-1", {
        documentTitles: { "doc-pdf-1": "pharma.pdf" },
      });
    });

    it("9. blocks unsupported formats and empty extraction errors until removed", async () => {
      const mockApi = {
        getExamSources: vi.fn().mockResolvedValue(mockSourcesData),
        createExamOperation: vi.fn(),
      } as unknown as MockStudioApi;

      const mockDocsApi = {
        uploadDocument: vi.fn().mockResolvedValue({ document: { id: "doc-empty-1" } }),
        triggerExtraction: vi.fn().mockResolvedValue({ status: { status: "extracted", chunk_count: 0 } }),
        getDocumentStatus: vi.fn(),
      };

      const wrapper = createTestWrapper();
      render(
        <MultiChapterExamModal
          isOpen={true}
          onClose={vi.fn()}
          quizId="quiz-100"
          organizationId="org-1"
          studioApi={mockApi}
          documentsApi={mockDocsApi as never}
        />,
        { wrapper },
      );

      fireEvent.click(screen.getByText("فایل‌های من"));

      const fileInput = screen.getByTestId("studio-files-input") as HTMLInputElement;
      const legacyDoc = new File(["old-doc"], "legacy.doc", { type: "application/msword" });
      const emptyPdf = new File(["scan"], "scan.pdf", { type: "application/pdf" });

      fireEvent.change(fileInput, { target: { files: [legacyDoc, emptyPdf] } });

      await waitFor(() => {
        expect(screen.getAllByText("ناموفق")).toHaveLength(2);
      });
      expect(screen.getByText(/فرمت فایل مجاز نیست/)).toBeInTheDocument();
      expect(screen.getByText(/متن قابل استفاده‌ای در این فایل یافت نشد/)).toBeInTheDocument();

      const submitBtn = screen.getByRole("button", { name: /شروع تولید هوشمند/ });
      expect(submitBtn).toBeDisabled();
      expect(mockApi.createExamOperation).not.toHaveBeenCalled();

      // Switch back to official courses -> official course path still works
      fireEvent.click(screen.getByText("دوره‌های رسمی آوانا"));
      expect(screen.getByRole("combobox")).toBeInTheDocument();
    });

    it("10. preserves selections/quotas across source tab switches and supports retrying a failed valid file", async () => {
      const mockApi = {
        getExamSources: vi.fn().mockResolvedValue(mockSourcesData),
        createExamOperation: vi.fn(),
      } as unknown as MockStudioApi;

      const mockDocsApi = {
        uploadDocument: vi
          .fn()
          .mockRejectedValueOnce(new Error("خطای موقت شبکه"))
          .mockResolvedValueOnce({ document: { id: "doc-retry-1" } }),
        triggerExtraction: vi
          .fn()
          .mockResolvedValueOnce({ status: { status: "extracted", chunk_count: 4 } }),
        getDocumentStatus: vi.fn(),
      };

      const wrapper = createTestWrapper();
      render(
        <MultiChapterExamModal
          isOpen={true}
          onClose={vi.fn()}
          quizId="quiz-100"
          organizationId="org-1"
          initialCourseId="course-1"
          studioApi={mockApi}
          documentsApi={mockDocsApi as never}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByText("فصل ۱: کلیات و فارماکوکینتیک")).toBeInTheDocument();
      });

      // Select two chapters and switch to manual mode
      fireEvent.click(screen.getByText("فصل ۱: کلیات و فارماکوکینتیک"));
      fireEvent.click(screen.getByText("فصل ۲: فارماکودینامیک و گیرنده‌ها"));
      fireEvent.click(screen.getByText("سهمیه‌بندی دستی"));
      expect(screen.getByText(`${toPersianDigits(10)} از ${toPersianDigits(10)} سؤال`)).toBeInTheDocument();

      // Switch to My Files, upload a file that fails initially, then retry
      fireEvent.click(screen.getByText("فایل‌های من"));
      const fileInput = screen.getByTestId("studio-files-input") as HTMLInputElement;
      const validPdf = new File(["pdf-content"], "retry-doc.pdf", { type: "application/pdf" });
      fireEvent.change(fileInput, { target: { files: [validPdf] } });

      await waitFor(() => {
        expect(screen.getByText("خطای موقت شبکه")).toBeInTheDocument();
      });

      fireEvent.click(screen.getByLabelText("تلاش مجدد retry-doc.pdf"));
      await waitFor(() => {
        expect(screen.getByText("آماده")).toBeInTheDocument();
      });

      // Switch back to official courses -> chapters and manual mode are preserved!
      fireEvent.click(screen.getByText("دوره‌های رسمی آوانا"));
      expect(screen.getByText(`${toPersianDigits(2)} از ${toPersianDigits(3)} فصل`)).toBeInTheDocument();
      expect(screen.getByText(`${toPersianDigits(10)} از ${toPersianDigits(10)} سؤال`)).toBeInTheDocument();
    });
  });

  describe("ExamOperationProgressCard", () => {
    it("1. renders pending state correctly", async () => {
      const pendingProgress: ExamOperationProgressSummary = {
        operationId: "op-pending",
        quizId: "quiz-1",
        status: "pending",
        totalRequestedQuestions: 20,
        totalGeneratedQuestions: 0,
        progressPercentage: 0,
        updatedAt: "2026-11-25T12:00:00Z",
        tasks: [],
      };

      const mockApi = {
        getExamOperationProgress: vi.fn().mockResolvedValue(pendingProgress),
        getExamOperationDetails: vi.fn(),
      } as unknown as MockStudioApi;

      const wrapper = createTestWrapper();
      render(
        <ExamOperationProgressCard
          operationId="op-pending"
          quizId="quiz-1"
          courseTitle="فارماکولوژی پزشکی"
          studioApi={mockApi}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByText("در صف پردازش")).toBeInTheDocument();
      });

      expect(screen.getByText("فارماکولوژی پزشکی")).toBeInTheDocument();
      expect(screen.getByText(`${toPersianDigits(0)} از ${toPersianDigits(20)} سؤال (${toPersianDigits(0)}٪)`)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "لغو عملیات" })).toBeInTheDocument();
    });

    it("2. renders processing state with chapter progress correctly", async () => {
      const processingProgress: ExamOperationProgressSummary = {
        operationId: "op-proc",
        quizId: "quiz-1",
        status: "processing",
        totalRequestedQuestions: 20,
        totalGeneratedQuestions: 10,
        progressPercentage: 50,
        updatedAt: "2026-11-25T12:01:00Z",
        tasks: [
          {
            taskId: "t-1",
            moduleId: "mod-1",
            courseId: "course-1",
            targetCount: 10,
            generatedCount: 7,
            status: "processing",
          },
          {
            taskId: "t-2",
            moduleId: "mod-2",
            courseId: "course-1",
            targetCount: 10,
            generatedCount: 3,
            status: "processing",
          },
        ],
      };

      const mockApi = {
        getExamOperationProgress: vi.fn().mockResolvedValue(processingProgress),
        getExamOperationDetails: vi.fn(),
      } as unknown as MockStudioApi;

      const wrapper = createTestWrapper();
      render(
        <ExamOperationProgressCard
          operationId="op-proc"
          quizId="quiz-1"
          chapterTitles={{
            "mod-1": "فصل ۱: فارماکوکینتیک",
            "mod-2": "فصل ۲: فارماکودینامیک",
          }}
          studioApi={mockApi}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByText("در حال تولید هوشمند")).toBeInTheDocument();
      });

      expect(screen.getByText(`${toPersianDigits(10)} از ${toPersianDigits(20)} سؤال (${toPersianDigits(50)}٪)`)).toBeInTheDocument();
      expect(screen.getByText("فصل ۱: فارماکوکینتیک")).toBeInTheDocument();
      expect(screen.getByText(`${toPersianDigits(7)} / ${toPersianDigits(10)} سؤال`)).toBeInTheDocument();
      expect(screen.getByText("فصل ۲: فارماکودینامیک")).toBeInTheDocument();
      expect(screen.getByText(`${toPersianDigits(3)} / ${toPersianDigits(10)} سؤال`)).toBeInTheDocument();
    });

    it("3. handles cancel flow with confirmation", async () => {
      const processingProgress: ExamOperationProgressSummary = {
        operationId: "op-cancel",
        quizId: "quiz-1",
        status: "processing",
        totalRequestedQuestions: 10,
        totalGeneratedQuestions: 2,
        progressPercentage: 20,
        updatedAt: "2026-11-25T12:01:00Z",
        tasks: [],
      };

      const mockCancelResponse: CancelExamOperationResponse = {
        cancelled: true,
        reason: "لغو توسط کاربر",
      };

      const mockApi = {
        getExamOperationProgress: vi.fn().mockResolvedValue(processingProgress),
        cancelExamOperation: vi.fn().mockResolvedValue(mockCancelResponse),
      } as unknown as MockStudioApi;

      const wrapper = createTestWrapper();
      render(
        <ExamOperationProgressCard
          operationId="op-cancel"
          quizId="quiz-1"
          studioApi={mockApi}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "لغو عملیات" })).toBeInTheDocument();
      });

      // Click cancel button -> opens confirmation
      fireEvent.click(screen.getByRole("button", { name: "لغو عملیات" }));
      expect(screen.getByText(/آیا از لغو این عملیات مطمئن هستید؟/)).toBeInTheDocument();

      // Click "بله، لغو شود"
      fireEvent.click(screen.getByRole("button", { name: "بله، لغو شود" }));

      await waitFor(() => {
        expect(mockApi.cancelExamOperation).toHaveBeenCalledWith("op-cancel", "لغو توسط کاربر از پنل کاربری");
      });
    });

    it("4. renders completed state and invokes onReviewQuestions", async () => {
      const completedProgress: ExamOperationProgressSummary = {
        operationId: "op-comp",
        quizId: "quiz-1",
        status: "completed",
        totalRequestedQuestions: 15,
        totalGeneratedQuestions: 15,
        progressPercentage: 100,
        updatedAt: "2026-11-25T12:05:00Z",
        tasks: [],
      };

      const mockApi = {
        getExamOperationProgress: vi.fn().mockResolvedValue(completedProgress),
      } as unknown as MockStudioApi;

      const onReviewQuestions = vi.fn();
      const wrapper = createTestWrapper();

      render(
        <ExamOperationProgressCard
          operationId="op-comp"
          quizId="quiz-1"
          onReviewQuestions={onReviewQuestions}
          studioApi={mockApi}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByText("تکمیل شد")).toBeInTheDocument();
      });

      expect(screen.getByText("تولید هوشمند سؤالات با موفقیت به پایان رسید!")).toBeInTheDocument();

      const reviewBtn = screen.getByRole("button", { name: /بررسی و افزودن سؤالات/ });
      fireEvent.click(reviewBtn);

      expect(onReviewQuestions).toHaveBeenCalledWith("op-comp");
    });

    it("5. renders failed state with sanitized error message from details", async () => {
      const failedProgress: ExamOperationProgressSummary = {
        operationId: "op-fail",
        quizId: "quiz-1",
        status: "failed",
        totalRequestedQuestions: 10,
        totalGeneratedQuestions: 1,
        progressPercentage: 10,
        updatedAt: "2026-11-25T12:05:00Z",
        tasks: [],
      };

      const fullDetails: FullExamOperationDetails = {
        operation: { id: "op-fail", status: "failed" } as unknown as StudioExamOperationRecord,
        tasks: [
          {
            id: "t-failed",
            errorMessage: "متن فصل دارای محتوای کافی برای تولید سؤالات چهارگزینه‌ای نبود.",
          } as unknown as FullExamOperationDetails["tasks"][0],
        ],
        batches: [],
      };

      const mockApi = {
        getExamOperationProgress: vi.fn().mockResolvedValue(failedProgress),
        getExamOperationDetails: vi.fn().mockResolvedValue(fullDetails),
      } as unknown as MockStudioApi;

      const wrapper = createTestWrapper();
      render(
        <ExamOperationProgressCard
          operationId="op-fail"
          quizId="quiz-1"
          studioApi={mockApi}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByText("خطا در تولید")).toBeInTheDocument();
      });

      await waitFor(() => {
        expect(screen.getByText("متن فصل دارای محتوای کافی برای تولید سؤالات چهارگزینه‌ای نبود.")).toBeInTheDocument();
      });
    });

    it("6. renders cancelled state appropriately", async () => {
      const cancelledProgress: ExamOperationProgressSummary = {
        operationId: "op-cancelled",
        quizId: "quiz-1",
        status: "cancelled",
        totalRequestedQuestions: 10,
        totalGeneratedQuestions: 2,
        progressPercentage: 20,
        updatedAt: "2026-11-25T12:05:00Z",
        tasks: [],
      };

      const mockApi = {
        getExamOperationProgress: vi.fn().mockResolvedValue(cancelledProgress),
      } as unknown as MockStudioApi;

      const wrapper = createTestWrapper();
      render(
        <ExamOperationProgressCard
          operationId="op-cancelled"
          quizId="quiz-1"
          studioApi={mockApi}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByText("لغو شده")).toBeInTheDocument();
      });

      expect(screen.getByText("عملیات تولید سؤالات متوقف گردید.")).toBeInTheDocument();
    });

    it("7. renders partial state with insufficient_content task badge and shows review button when generatedCount > 0", async () => {
      const partialProgress: ExamOperationProgressSummary = {
        operationId: "op-partial",
        quizId: "quiz-1",
        status: "partial",
        totalRequestedQuestions: 10,
        totalGeneratedQuestions: 5,
        progressPercentage: 50,
        updatedAt: "2026-11-25T12:05:00Z",
        tasks: [
          {
            taskId: "t-ok",
            moduleId: "mod-1",
            courseId: "course-1",
            targetCount: 5,
            generatedCount: 5,
            status: "completed",
          },
          {
            taskId: "t-bad",
            moduleId: "mod-2",
            courseId: "course-1",
            targetCount: 5,
            generatedCount: 0,
            status: "insufficient_content",
          },
        ],
      };

      const fullDetails: FullExamOperationDetails = {
        operation: { id: "op-partial", status: "partial" } as unknown as StudioExamOperationRecord,
        tasks: [
          {
            id: "t-bad",
            errorMessage: "محتوای متنی درس‌های فصل دوم کافی نیست.",
          } as unknown as FullExamOperationDetails["tasks"][0],
        ],
        batches: [],
      };

      const mockApi = {
        getExamOperationProgress: vi.fn().mockResolvedValue(partialProgress),
        getExamOperationDetails: vi.fn().mockResolvedValue(fullDetails),
      } as unknown as MockStudioApi;

      const onReviewQuestions = vi.fn();
      const wrapper = createTestWrapper();

      render(
        <ExamOperationProgressCard
          operationId="op-partial"
          quizId="quiz-1"
          chapterTitles={{
            "mod-1": "فصل ۱",
            "mod-2": "فصل ۲",
          }}
          onReviewQuestions={onReviewQuestions}
          studioApi={mockApi}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByText("تکمیل جزئی")).toBeInTheDocument();
      });

      expect(screen.getByText("محتوای ناکافی")).toBeInTheDocument();
      expect(screen.getByText("تولید هوشمند به‌صورت جزئی تکمیل شد")).toBeInTheDocument();

      await waitFor(() => {
        expect(screen.getByText("محتوای متنی درس‌های فصل دوم کافی نیست.")).toBeInTheDocument();
      });

      const reviewBtn = screen.getByRole("button", { name: /بررسی و افزودن سؤالات/ });
      fireEvent.click(reviewBtn);
      expect(onReviewQuestions).toHaveBeenCalledWith("op-partial");
    });

    it("8. hides review button in partial state when generatedCount is 0", async () => {
      const zeroPartialProgress: ExamOperationProgressSummary = {
        operationId: "op-partial-zero",
        quizId: "quiz-1",
        status: "partial",
        totalRequestedQuestions: 10,
        totalGeneratedQuestions: 0,
        progressPercentage: 0,
        updatedAt: "2026-11-25T12:05:00Z",
        tasks: [],
      };

      const mockApi = {
        getExamOperationProgress: vi.fn().mockResolvedValue(zeroPartialProgress),
        getExamOperationDetails: vi.fn().mockResolvedValue({
          operation: { id: "op-partial-zero", status: "partial" },
          tasks: [],
          batches: [],
        }),
      } as unknown as MockStudioApi;

      const wrapper = createTestWrapper();
      render(
        <ExamOperationProgressCard
          operationId="op-partial-zero"
          quizId="quiz-1"
          onReviewQuestions={vi.fn()}
          studioApi={mockApi}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByText("تکمیل جزئی")).toBeInTheDocument();
      });

      expect(screen.queryByRole("button", { name: /بررسی و افزودن سؤالات/ })).not.toBeInTheDocument();
    });

    it("9. renders document-sourced tasks with moduleId = null safely with title and fallback without crashing", async () => {
      const docProgress: ExamOperationProgressSummary = {
        operationId: "op-doc-progress",
        quizId: "quiz-1",
        status: "processing",
        totalRequestedQuestions: 10,
        totalGeneratedQuestions: 4,
        progressPercentage: 40,
        updatedAt: "2026-11-25T12:05:00Z",
        tasks: [
          {
            taskId: "t-doc-1",
            moduleId: null,
            courseId: null,
            documentId: "11111111-1111-4111-8111-111111111111",
            targetCount: 5,
            generatedCount: 4,
            status: "completed",
          },
          {
            taskId: "t-doc-2",
            moduleId: null,
            courseId: null,
            documentId: "22222222-2222-4222-8222-222222222222",
            targetCount: 5,
            generatedCount: 0,
            status: "processing",
          },
        ],
      };

      const mockApi = {
        getExamOperationProgress: vi.fn().mockResolvedValue(docProgress),
        getExamOperationDetails: vi.fn().mockResolvedValue({
          operation: { id: "op-doc-progress", status: "processing" },
          tasks: [],
          batches: [],
        }),
      } as unknown as MockStudioApi;

      const wrapper = createTestWrapper();
      render(
        <ExamOperationProgressCard
          operationId="op-doc-progress"
          quizId="quiz-1"
          documentTitles={{ "11111111-1111-4111-8111-111111111111": "جزوه فارماکولوژی.pdf" }}
          onReviewQuestions={vi.fn()}
          studioApi={mockApi}
        />,
        { wrapper },
      );

      await waitFor(() => {
        expect(screen.getByText("وضعیت فایل‌های در حال پردازش:")).toBeInTheDocument();
      });

      expect(screen.getByText("جزوه فارماکولوژی.pdf")).toBeInTheDocument();
      expect(screen.getByText("فایل شخصی ۲")).toBeInTheDocument();
      expect(screen.queryByText(/22222222/)).not.toBeInTheDocument();
    });
  });
});
