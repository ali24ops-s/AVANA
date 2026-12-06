import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DocumentUploader } from "../components/documents/DocumentUploader.js";
import { DocumentStatusCard } from "../components/documents/DocumentStatusCard.js";
import { CourseDocumentsView } from "../components/documents/CourseDocumentsView.js";
import type { DocumentResource } from "@avana/contracts";

const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

describe("Document Ingestion Views", () => {
  const mockOrgId = "00000000-0000-0000-0000-000000000001";
  const mockCourseId = "00000000-0000-0000-0000-000000000002";

  beforeEach(() => {
    // Reset fetch
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ request_id: "req-1", items: [] }),
    });
  });

  it("renders upload dropzone and displays file when selected", async () => {
    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <DocumentUploader
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText(/بارگذاری منابع و جزوات آموزشی/i)).toBeDefined();
    expect(screen.getByText(/برای انتخاب فایل کلیک کنید یا فایل را به اینجا بکشید/i)).toBeDefined();

    const file = new File(["test document content"], "lecture1.pdf", {
      type: "application/pdf",
    });

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeDefined();

    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText("lecture1.pdf")).toBeDefined();
      expect(screen.getByRole("button", { name: /آپلود و شروع پردازش/i })).toBeDefined();
    });
  });

  it("renders CourseDocumentsView with empty state", async () => {
    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <CourseDocumentsView
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("هنوز سندی بارگذاری نشده است")).toBeDefined();
    });
  });

  it("CourseDocumentsView excludes documents belonging to other courses or unassigned", async () => {
    const queryClient = createTestQueryClient();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        request_id: "req-filter",
        items: [
          {
            id: "doc-correct",
            organization_id: mockOrgId,
            course_id: mockCourseId,
            original_name: "valid-course-syllabus.pdf",
            mime_type: "application/pdf",
            size_bytes: 1024,
            status: "ready",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          {
            id: "doc-foreign",
            organization_id: mockOrgId,
            course_id: "other-course-uuid",
            original_name: "leaked-foreign-file.pdf",
            mime_type: "application/pdf",
            size_bytes: 2048,
            status: "ready",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          {
            id: "doc-unassigned",
            organization_id: mockOrgId,
            course_id: null,
            original_name: "unassigned-library-file.pdf",
            mime_type: "application/pdf",
            size_bytes: 4096,
            status: "ready",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ],
      }),
    });

    render(
      <QueryClientProvider client={queryClient}>
        <CourseDocumentsView
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("valid-course-syllabus.pdf")).toBeDefined();
    });

    expect(screen.queryByText("leaked-foreign-file.pdf")).toBeNull();
    expect(screen.queryByText("unassigned-library-file.pdf")).toBeNull();
  });

  it("shows only the pack item when 3 files belong to a pack (constituent files do not appear as standalone cards)", async () => {
    const queryClient = createTestQueryClient();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/source-packs")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "req-packs",
            source_packs: [
              {
                id: "pack-1",
                organization_id: mockOrgId,
                course_id: mockCourseId,
                title: "پک ۳ فایلی فارماکولوژی",
                description: null,
                created_by_user_id: "user-1",
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                documents: [
                  {
                    document_id: "doc-1",
                    role: "primary_notes",
                    order_index: 0,
                    original_name: "lecture1.pdf",
                    status: "ready",
                  },
                  {
                    document_id: "doc-2",
                    role: "supplementary_reference",
                    order_index: 1,
                    original_name: "slides1.pdf",
                    status: "ready",
                  },
                  {
                    document_id: "doc-3",
                    role: "question_template",
                    order_index: 2,
                    original_name: "sample-questions.pdf",
                    status: "ready",
                  },
                ],
              },
            ],
          }),
        });
      }

      if (url.includes("/documents")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "req-docs",
            items: [
              {
                id: "doc-1",
                organization_id: mockOrgId,
                course_id: mockCourseId,
                original_name: "lecture1.pdf",
                mime_type: "application/pdf",
                size_bytes: 1024,
                status: "ready",
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
              {
                id: "doc-2",
                organization_id: mockOrgId,
                course_id: mockCourseId,
                original_name: "slides1.pdf",
                mime_type: "application/pdf",
                size_bytes: 2048,
                status: "ready",
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
              {
                id: "doc-3",
                organization_id: mockOrgId,
                course_id: mockCourseId,
                original_name: "sample-questions.pdf",
                mime_type: "application/pdf",
                size_bytes: 4096,
                status: "ready",
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
            ],
          }),
        });
      }

      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ request_id: "req-fallback", items: [] }),
      });
    });

    render(
      <QueryClientProvider client={queryClient}>
        <CourseDocumentsView
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      // The single pack title is displayed
      expect(screen.getByText("پک ۳ فایلی فارماکولوژی")).toBeDefined();
    });

    // Resource counter displays exactly 1 resource ("۱ منبع")
    expect(screen.getByText("۱ منبع")).toBeDefined();

    // The files are visible inside the pack card (role badges exist)
    expect(screen.getByText("جزوه اصلی")).toBeDefined();
    expect(screen.getByText("رفرنس تکمیلی")).toBeDefined();
    expect(screen.getByText("قالب سؤالات")).toBeDefined();

    // But no standalone DocumentStatusCard checkbox/actions are rendered
    // Standalone cards have checkboxes with input type="checkbox", while packs do not
    const checkboxes = screen.queryAllByRole("checkbox");
    expect(checkboxes.length).toBe(0);

    // Standalone cards render "حذف سند", whereas pack card renders "حذف پک"
    expect(screen.queryByTitle("حذف سند")).toBeNull();
    expect(screen.getByTitle("حذف پک")).toBeDefined();
  });

  it("maintains single pack display after page reload with same backend data", async () => {
    const queryClient = createTestQueryClient();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/source-packs")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "req-packs-reload",
            source_packs: [
              {
                id: "pack-1",
                organization_id: mockOrgId,
                course_id: mockCourseId,
                title: "پک بعد از ریلود",
                documents: [
                  { document_id: "doc-a", role: "primary_notes", order_index: 0, original_name: "a.pdf", status: "ready" },
                  { document_id: "doc-b", role: "supplementary_reference", order_index: 1, original_name: "b.pdf", status: "ready" },
                ],
              },
            ],
          }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          request_id: "req-docs-reload",
          items: [
            { id: "doc-a", organization_id: mockOrgId, course_id: mockCourseId, original_name: "a.pdf", status: "ready" },
            { id: "doc-b", organization_id: mockOrgId, course_id: mockCourseId, original_name: "b.pdf", status: "ready" },
          ],
        }),
      });
    });

    render(
      <QueryClientProvider client={queryClient}>
        <CourseDocumentsView
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("پک بعد از ریلود")).toBeDefined();
    });

    expect(screen.getByText("۱ منبع")).toBeDefined();
    expect(screen.queryByTitle("حذف سند")).toBeNull();
  });

  it("renders a standalone file independently when not part of any pack", async () => {
    const queryClient = createTestQueryClient();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/source-packs")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "req-packs-empty",
            source_packs: [],
          }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          request_id: "req-docs-standalone",
          items: [
            {
              id: "doc-standalone-1",
              organization_id: mockOrgId,
              course_id: mockCourseId,
              original_name: "single-handout.pdf",
              mime_type: "application/pdf",
              size_bytes: 2048,
              status: "ready",
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          ],
        }),
      });
    });

    render(
      <QueryClientProvider client={queryClient}>
        <CourseDocumentsView
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("single-handout.pdf")).toBeDefined();
    });

    expect(screen.getByText("۱ منبع")).toBeDefined();
    expect(screen.getByTitle("حذف سند")).toBeDefined();
    expect(screen.queryByTitle("حذف پک")).toBeNull();
  });

  it("renders two distinct packs each once with no constituent files as standalone cards", async () => {
    const queryClient = createTestQueryClient();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/source-packs")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "req-two-packs",
            source_packs: [
              {
                id: "pack-1",
                organization_id: mockOrgId,
                course_id: mockCourseId,
                title: "پک اول فیزیولوژی",
                documents: [
                  { document_id: "doc-1", role: "primary_notes", order_index: 0, original_name: "p1-doc1.pdf", status: "ready" },
                  { document_id: "doc-2", role: "supplementary_reference", order_index: 1, original_name: "p1-doc2.pdf", status: "ready" },
                ],
              },
              {
                id: "pack-2",
                organization_id: mockOrgId,
                course_id: mockCourseId,
                title: "پک دوم بیوشیمی",
                documents: [
                  { document_id: "doc-3", role: "primary_notes", order_index: 0, original_name: "p2-doc3.pdf", status: "ready" },
                  { document_id: "doc-4", role: "supplementary_reference", order_index: 1, original_name: "p2-doc4.pdf", status: "ready" },
                ],
              },
            ],
          }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          request_id: "req-docs",
          items: [
            { id: "doc-1", organization_id: mockOrgId, course_id: mockCourseId, original_name: "p1-doc1.pdf", status: "ready" },
            { id: "doc-2", organization_id: mockOrgId, course_id: mockCourseId, original_name: "p1-doc2.pdf", status: "ready" },
            { id: "doc-3", organization_id: mockOrgId, course_id: mockCourseId, original_name: "p2-doc3.pdf", status: "ready" },
            { id: "doc-4", organization_id: mockOrgId, course_id: mockCourseId, original_name: "p2-doc4.pdf", status: "ready" },
          ],
        }),
      });
    });

    render(
      <QueryClientProvider client={queryClient}>
        <CourseDocumentsView
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("پک اول فیزیولوژی")).toBeDefined();
      expect(screen.getByText("پک دوم بیوشیمی")).toBeDefined();
    });

    expect(screen.getByText("۲ منبع")).toBeDefined();
    expect(screen.queryByTitle("حذف سند")).toBeNull();
  });

  it("does not render shared document as standalone when referenced in multiple packs", async () => {
    const queryClient = createTestQueryClient();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/source-packs")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "req-shared-doc",
            source_packs: [
              {
                id: "pack-alpha",
                organization_id: mockOrgId,
                course_id: mockCourseId,
                title: "پک آلفا",
                documents: [
                  { document_id: "shared-doc", role: "primary_notes", order_index: 0, original_name: "shared.pdf", status: "ready" },
                  { document_id: "doc-x", role: "supplementary_reference", order_index: 1, original_name: "x.pdf", status: "ready" },
                ],
              },
              {
                id: "pack-beta",
                organization_id: mockOrgId,
                course_id: mockCourseId,
                title: "پک بتا",
                documents: [
                  { document_id: "shared-doc", role: "primary_reference", order_index: 0, original_name: "shared.pdf", status: "ready" },
                  { document_id: "doc-y", role: "primary_notes", order_index: 1, original_name: "y.pdf", status: "ready" },
                ],
              },
            ],
          }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          request_id: "req-docs",
          items: [
            { id: "shared-doc", organization_id: mockOrgId, course_id: mockCourseId, original_name: "shared.pdf", status: "ready" },
            { id: "doc-x", organization_id: mockOrgId, course_id: mockCourseId, original_name: "x.pdf", status: "ready" },
            { id: "doc-y", organization_id: mockOrgId, course_id: mockCourseId, original_name: "y.pdf", status: "ready" },
          ],
        }),
      });
    });

    render(
      <QueryClientProvider client={queryClient}>
        <CourseDocumentsView
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("پک آلفا")).toBeDefined();
      expect(screen.getByText("پک بتا")).toBeDefined();
    });

    expect(screen.getByText("۲ منبع")).toBeDefined();
    expect(screen.queryByTitle("حذف سند")).toBeNull();
  });

  it("correctly displays 1 standalone file and 1 pack together with count '۲ منبع'", async () => {
    const queryClient = createTestQueryClient();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/source-packs")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "req-combo",
            source_packs: [
              {
                id: "pack-1",
                organization_id: mockOrgId,
                course_id: mockCourseId,
                title: "پک جامع آزمون",
                documents: [
                  { document_id: "pack-doc-1", role: "primary_notes", order_index: 0, original_name: "pd1.pdf", status: "ready" },
                  { document_id: "pack-doc-2", role: "question_template", order_index: 1, original_name: "pd2.pdf", status: "ready" },
                ],
              },
            ],
          }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          request_id: "req-docs",
          items: [
            { id: "pack-doc-1", organization_id: mockOrgId, course_id: mockCourseId, original_name: "pd1.pdf", status: "ready" },
            { id: "pack-doc-2", organization_id: mockOrgId, course_id: mockCourseId, original_name: "pd2.pdf", status: "ready" },
            { id: "standalone-doc-1", organization_id: mockOrgId, course_id: mockCourseId, original_name: "extra-notes.pdf", status: "ready" },
          ],
        }),
      });
    });

    render(
      <QueryClientProvider client={queryClient}>
        <CourseDocumentsView
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("پک جامع آزمون")).toBeDefined();
      expect(screen.getByText("extra-notes.pdf")).toBeDefined();
    });

    // 1 pack + 1 standalone document = 2 sources
    expect(screen.getByText("۲ منبع")).toBeDefined();

    // 1 pack delete button and 1 file delete button
    expect(screen.getByTitle("حذف پک")).toBeDefined();
    expect(screen.getByTitle("حذف سند")).toBeDefined();
  });

  it("supports selecting and drag-and-dropping all expected audio formats in DocumentUploader", async () => {
    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <DocumentUploader
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeDefined();
    const accept = fileInput.getAttribute("accept") ?? "";
    for (const ext of [".pdf", ".docx", ".doc", ".pptx", ".ppt", ".mp3", ".m4a", ".wav", ".aac", ".ogg", ".flac", ".webm"]) {
      expect(accept).toContain(ext);
    }

    expect(screen.getByText(/MP3, M4A, WAV, AAC, OGG, FLAC, WEBM/i)).toBeDefined();

    // Test file input selection for audio formats
    for (const [name, mime] of [
      ["lecture.mp3", "audio/mpeg"],
      ["voice.m4a", "audio/mp4"],
      ["recording.wav", "audio/wav"],
      ["clip.aac", "audio/aac"],
      ["notes.ogg", "audio/ogg"],
      ["lossless.flac", "audio/flac"],
      ["meeting.webm", "audio/webm"],
    ] as const) {
      const audioFile = new File(["audio bytes"], name, { type: mime });
      fireEvent.change(fileInput, { target: { files: [audioFile] } });
      await waitFor(() => {
        expect(screen.getByText(name)).toBeDefined();
      });
    }

    // Test Drag & Drop for audio file
    const dropzone = screen.getByRole("button", {
      name: /فایل‌ها را به این قسمت بکشید یا برای انتخاب کلیک کنید/i,
    });
    const droppedAudio = new File(["dropped audio"], "dropped-lecture.m4a", {
      type: "audio/x-m4a",
    });
    fireEvent.drop(dropzone, {
      dataTransfer: { files: [droppedAudio] },
    });
    await waitFor(() => {
      expect(screen.getByText("dropped-lecture.m4a")).toBeDefined();
    });
  });

  it("validates unsupported formats and 50MB limit while keeping PDF, Word, and PowerPoint working", async () => {
    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <DocumentUploader
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;

    // Non-regression for PDF, Word, PowerPoint
    for (const [name, mime] of [
      ["syllabus.pdf", "application/pdf"],
      ["notes.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
      ["legacy.doc", "application/msword"],
      ["slides.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
      ["legacy-slides.ppt", "application/vnd.ms-powerpoint"],
    ] as const) {
      const docFile = new File(["doc bytes"], name, { type: mime });
      fireEvent.change(fileInput, { target: { files: [docFile] } });
      await waitFor(() => {
        expect(screen.getByText(name)).toBeDefined();
      });
    }

    // Unsupported format rejected
    const badFile = new File(["text"], "notes.txt", { type: "text/plain" });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toMatch(/فرمت فایل پشتیبانی نمی‌شود/i);
      expect(alert.textContent).toContain(".mp3");
    });

    // 100MB audio (e.g. ~1 hour voice) is accepted
    const oneHourAudio = new File(["x"], "one-hour.mp3", { type: "audio/mpeg" });
    Object.defineProperty(oneHourAudio, "size", { value: 100 * 1024 * 1024 });
    fireEvent.change(fileInput, { target: { files: [oneHourAudio] } });
    await waitFor(() => {
      expect(screen.getByText("one-hour.mp3")).toBeDefined();
    });

    // Over 200MB audio rejected
    const hugeAudio = new File(["x"], "huge.mp3", { type: "audio/mpeg" });
    Object.defineProperty(hugeAudio, "size", { value: 200 * 1024 * 1024 + 1 });
    fireEvent.change(fileInput, { target: { files: [hugeAudio] } });
    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toMatch(/۲۰۰ مگابایت/);
    });
  });

  it("supports audio and document files in CourseDocumentsView multi-file mode", async () => {
    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <CourseDocumentsView
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );

    const multiBtn = screen.getByRole("button", { name: /تولید محتوا از چند فایل/i });
    fireEvent.click(multiBtn);

    await waitFor(() => {
      expect(screen.getByText(/MP3, M4A, WAV, AAC, OGG, FLAC, WEBM/i)).toBeDefined();
    });

    const multiInput = document.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    expect(multiInput).toBeDefined();
    expect(multiInput.getAttribute("accept")).toContain(".mp3");
    expect(multiInput.getAttribute("accept")).toContain(".webm");

    const pdfFile = new File(["pdf"], "chapter1.pdf", { type: "application/pdf" });
    const audioFile = new File(["audio"], "lecture1.mp3", { type: "audio/mpeg" });

    fireEvent.change(multiInput, { target: { files: [pdfFile, audioFile] } });

    await waitFor(() => {
      expect(screen.getByText("chapter1.pdf")).toBeDefined();
      expect(screen.getByText("lecture1.mp3")).toBeDefined();
    });
  });

  it("renders audio status states clearly in DocumentStatusCard (uploaded, extracting, extracted, failed)", async () => {
    const queryClient = createTestQueryClient();
    const baseAudioDoc: DocumentResource = {
      id: "doc-audio-1",
      organization_id: mockOrgId,
      course_id: mockCourseId,
      owner_user_id: "00000000-0000-0000-0000-000000000001",
      original_name: "voice-lecture.m4a",
      mime_type: "audio/mp4",
      size_bytes: 12 * 1024 * 1024,
      sha256: "a".repeat(64),
      status: "uploaded",
      error_code: null,
      retry_count: 0,
      quality_score: null,
      quality_level: null,
      quality_report: null,
      quality_analyzed_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <DocumentStatusCard
          document={baseAudioDoc}
          organizationId={mockOrgId}
          courseId={mockCourseId}
          canGenerate={true}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByText("در انتظار پردازش")).toBeDefined();

    rerender(
      <QueryClientProvider client={queryClient}>
        <DocumentStatusCard
          document={{ ...baseAudioDoc, status: "extracting" }}
          organizationId={mockOrgId}
          courseId={mockCourseId}
          canGenerate={true}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByText("در حال تبدیل صوت به متن")).toBeDefined();

    rerender(
      <QueryClientProvider client={queryClient}>
        <DocumentStatusCard
          document={{
            ...baseAudioDoc,
            status: "failed",
            error_code: "audio_transcription_failed",
          }}
          organizationId={mockOrgId}
          courseId={mockCourseId}
          canGenerate={true}
        />
      </QueryClientProvider>,
    );
    expect(
      screen.getByText(/تبدیل صوت به متن به دلیل خطای موقت شبکه/i),
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: /تلاش مجدد استخراج/i }),
    ).toBeDefined();

    rerender(
      <QueryClientProvider client={queryClient}>
        <DocumentStatusCard
          document={{ ...baseAudioDoc, status: "extracted" }}
          organizationId={mockOrgId}
          courseId={mockCourseId}
          canGenerate={true}
        />
      </QueryClientProvider>,
    );
    expect(
      screen.getByRole("button", { name: /تولید هوشمند محتوای آموزشی/i }),
    ).toBeDefined();
  });

  it("surfaces triggerExtraction error in DocumentUploader instead of silently swallowing it", async () => {
    const queryClient = createTestQueryClient();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/documents/") && url.endsWith("/extract")) {
        return new Response(
          JSON.stringify({
            request_id: "req-1",
            error: { code: "service_unavailable", message: "صف پردازش در دسترس نیست" },
          }),
          { status: 503, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/documents") || url.includes("/documents?")) {
        return new Response(
          JSON.stringify({
            request_id: "req-1",
            duplicate: false,
            document: {
              id: "doc-audio-err",
              organization_id: mockOrgId,
              course_id: mockCourseId,
              owner_user_id: "00000000-0000-0000-0000-000000000001",
              original_name: "lecture.mp3",
              mime_type: "audio/mpeg",
              size_bytes: 1024,
              sha256: "b".repeat(64),
              status: "uploaded",
              error_code: null,
              retry_count: 0,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const onUploaded = vi.fn();
    render(
      <QueryClientProvider client={queryClient}>
        <DocumentUploader
          organizationId={mockOrgId}
          courseId={mockCourseId}
          onUploaded={onUploaded}
        />
      </QueryClientProvider>,
    );

    const fileInput = screen.getByTestId("document-file-input");
    const audioFile = new File(["audio"], "lecture.mp3", { type: "audio/mpeg" });
    fireEvent.change(fileInput, { target: { files: [audioFile] } });

    const uploadBtn = await screen.findByRole("button", { name: /آپلود و شروع پردازش/i });
    fireEvent.click(uploadBtn);

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain("شروع خودکار پردازش با خطا مواجه شد");
    });
    expect(onUploaded).toHaveBeenCalledTimes(1);
    fetchSpy.mockRestore();
  });

  it("shows content generation button for extracted audio even with quality_level=poor, preserves PDF/DOCX behavior, and hides button when not extracted", async () => {
    const queryClient = createTestQueryClient();
    const baseDoc: Omit<DocumentResource, "id" | "original_name" | "mime_type" | "status"> = {
      organization_id: mockOrgId,
      course_id: mockCourseId,
      owner_user_id: "00000000-0000-0000-0000-000000000001",
      size_bytes: 24_697_732,
      sha256: "c".repeat(64),
      error_code: null,
      retry_count: 0,
      quality_score: 44,
      quality_level: "poor",
      quality_report: {
        level: "poor",
        score: 44,
        metrics: {
          extractionHealth: 100,
          characterHealth: 100,
          textDensity: 12,
          pageCoverage: 93,
          noiseHealth: 100,
        },
        warnings: ["Text density is unusually low for this document."],
      },
      quality_analyzed_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <DocumentStatusCard
          document={{
            ...baseDoc,
            id: "b4f9ffac-4202-4fe6-909f-999a9dc70e21",
            original_name: "گنوزی_۲۲.m4a",
            mime_type: "audio/x-m4a",
            status: "extracted",
          }}
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );

    const audioGenBtn = await screen.findByRole("button", {
      name: /تولید هوشمند محتوای آموزشی/i,
    });
    expect(audioGenBtn).toBeDefined();
    expect((audioGenBtn as HTMLButtonElement).disabled).toBe(false);

    // PDF extracted -> button shown
    rerender(
      <QueryClientProvider client={queryClient}>
        <DocumentStatusCard
          document={{
            ...baseDoc,
            id: "doc-pdf-extracted",
            original_name: "lecture.pdf",
            mime_type: "application/pdf",
            status: "extracted",
            quality_score: 92,
            quality_level: "excellent",
            quality_report: null,
          }}
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );
    expect(
      screen.getByRole("button", { name: /تولید هوشمند محتوای آموزشی/i }),
    ).toBeDefined();

    // DOCX extracted -> button shown
    rerender(
      <QueryClientProvider client={queryClient}>
        <DocumentStatusCard
          document={{
            ...baseDoc,
            id: "doc-docx-extracted",
            original_name: "notes.docx",
            mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            status: "extracted",
            quality_score: 88,
            quality_level: "excellent",
            quality_report: null,
          }}
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );
    expect(
      screen.getByRole("button", { name: /تولید هوشمند محتوای آموزشی/i }),
    ).toBeDefined();

    // Extracting audio -> generation button NOT shown
    rerender(
      <QueryClientProvider client={queryClient}>
        <DocumentStatusCard
          document={{
            ...baseDoc,
            id: "doc-audio-extracting",
            original_name: "still-processing.m4a",
            mime_type: "audio/x-m4a",
            status: "extracting",
            quality_score: null,
            quality_level: null,
            quality_report: null,
          }}
          organizationId={mockOrgId}
          courseId={mockCourseId}
        />
      </QueryClientProvider>,
    );
    expect(
      screen.queryByRole("button", { name: /تولید هوشمند محتوای آموزشی/i }),
    ).toBeNull();
  });
});
