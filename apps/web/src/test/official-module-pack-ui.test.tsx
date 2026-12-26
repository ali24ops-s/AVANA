import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LearningPage } from "../pages/LearningPage.js";
import { PackLessonViewer } from "../components/pack-viewer/PackLessonViewer.js";

const mockGetCourseLearning = vi.fn();
const mockGetOfficialModulePackStatus = vi.fn();
const mockExportOfficialModuleProtectedAvanaPack = vi.fn();
const mockDownloadBlob = vi.fn();

vi.mock("../providers/AuthProvider.js", () => ({
  useAuth: () => ({
    user: { id: "student-1", role: "student", globalRole: "student" },
    memberships: [{ organization_id: "user-org-1", role: "student" }],
  }),
}));

vi.mock("../lib/api/organizations.js", () => ({
  createOrganizationApi: () => ({
    listOrganizations: vi.fn().mockResolvedValue({
      items: [{ id: "user-org-1", name: "سازمان شخصی" }],
    }),
  }),
}));

vi.mock("../lib/api/learning.js", () => ({
  createLearningApi: () => ({
    getCourseLearning: (...args: unknown[]) => mockGetCourseLearning(...args),
    completeLesson: vi.fn(),
  }),
}));

vi.mock("../lib/api/review.js", () => ({
  createReviewApi: () => ({
    getReviewQueue: vi.fn().mockResolvedValue({ pending: [] }),
  }),
}));

vi.mock("../lib/api/generation.js", () => ({
  createGenerationApi: () => ({
    getOfficialModulePackStatus: (...args: unknown[]) =>
      mockGetOfficialModulePackStatus(...args),
    exportOfficialModuleProtectedAvanaPack: (...args: unknown[]) =>
      mockExportOfficialModuleProtectedAvanaPack(...args),
  }),
}));

vi.mock("../components/mindmap/export/mindMapExportUtils.js", () => ({
  downloadBlob: (...args: unknown[]) => mockDownloadBlob(...args),
  sanitizeFilename: (title: string) => `${title}.html`,
}));

vi.mock("../hooks/useStudySessionTracker.js", () => ({
  useStudySessionTracker: () => undefined,
}));

function buildCourseResponse(options: {
  isOfficial?: boolean;
  status?: string;
  accessGranted?: boolean;
  accessReason?: string;
}) {
  const isOfficial = options.isOfficial ?? true;
  return {
    course: {
      id: "course-off-1",
      slug: "official-pharma",
      organization_id: "sys-org-1",
      title: "فارماکولوژی رسمی",
      subject: "فارماکولوژی",
      status: options.status ?? "published",
      isOfficial,
      is_official: isOfficial,
      can_edit: false,
      locked: !(options.accessGranted ?? true),
    },
    groups: [],
    modules: [
      {
        id: "mod-1",
        title: "فصل اول: اصول داروشناسی",
        description: null,
        sort_order: 0,
        sub_course_group_id: null,
        lessons: [
          {
            id: "les-1",
            module_id: "mod-1",
            title: "جلسه اول: جذب",
            content_type: "markdown",
            content_markdown: "## جذب\nمتن جلسه اول",
            sort_order: 0,
            estimated_minutes: 10,
            completed: false,
            locked: !(options.accessGranted ?? true),
          },
          {
            id: "les-2",
            module_id: "mod-1",
            title: "جلسه دوم: توزیع",
            content_type: "markdown",
            content_markdown: "## توزیع\nمتن جلسه دوم",
            sort_order: 1,
            estimated_minutes: 12,
            completed: false,
            locked: !(options.accessGranted ?? true),
          },
        ],
      },
    ],
    progress: {
      total_lessons: 2,
      completed_lessons: 0,
      progress_percent: 0,
    },
    access: {
      granted: options.accessGranted ?? true,
      reason: options.accessReason ?? "course_purchase",
      expiresAt: null,
      availablePurchaseOptions: [],
    },
  };
}

function renderLearningPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/courses/official-pharma"]}>
        <Routes>
          <Route path="/courses/:courseId" element={<LearningPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Official course module Protected AVANA Pack UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetOfficialModulePackStatus.mockResolvedValue({
      request_id: "req-1",
      course_id: "course-off-1",
      module_id: "mod-1",
      module_title: "فصل اول: اصول داروشناسی",
      sections: {
        lesson: { ready: true, count: 2 },
        flashcard: { ready: true, count: 5 },
        quiz: { ready: false, count: 0 },
        review_summary: { ready: true, count: 1 },
        mind_map: { ready: false, count: 0 },
      },
      available_sections: ["lesson", "flashcard", "review_summary"],
    });
    mockExportOfficialModuleProtectedAvanaPack.mockResolvedValue({
      blob: new Blob(["<html></html>"], { type: "text/html" }),
      filename: "chapter-1-protected.html",
    });
  });

  it("shows Protected Pack button for entitled student, opens passwordless locked Protected modal, and downloads HTML", async () => {
    mockGetCourseLearning.mockResolvedValue(
      buildCourseResponse({
        isOfficial: true,
        status: "published",
        accessGranted: true,
        accessReason: "course_purchase",
      }),
    );

    renderLearningPage();

    // Open curriculum drawer (button text includes سرفصل)
    const drawerBtn = await screen.findByRole("button", { name: /سرفصل/i });
    fireEvent.click(drawerBtn);

    const packBtn = await screen.findByTestId("module-avana-pack-button-mod-1");
    fireEvent.click(packBtn);

    // Wait for modal & status fetch
    await screen.findByTestId("avana-pack-modal");
    await waitFor(() => {
      expect(mockGetOfficialModulePackStatus).toHaveBeenCalledWith(
        "course-off-1",
        "mod-1",
      );
    });

    // Protected Pack ONLY: NO badge/info block, NO password fields, NO Standard/Protected switcher, NO claimMode
    expect(screen.queryByTestId("avana-pack-protected-badge")).toBeNull();
    expect(screen.queryByTestId("avana-pack-protected-fields")).toBeNull();
    expect(screen.queryByTestId("avana-pack-password-input")).toBeNull();
    expect(screen.queryByTestId("avana-pack-confirm-password-input")).toBeNull();
    expect(screen.queryByTestId("avana-pack-mode-standard")).toBeNull();
    expect(screen.queryByTestId("avana-pack-mode-protected")).toBeNull();
    expect(screen.queryByTestId("avana-pack-claim-first")).toBeNull();
    expect(screen.queryByTestId("avana-pack-claim-assigned")).toBeNull();

    // Ready sections enabled & checked; unavailable sections disabled
    const lessonCheckbox = await screen.findByTestId("avana-pack-option-lesson");
    const quizCheckbox = screen.getByTestId("avana-pack-option-quiz");
    expect(lessonCheckbox).toBeChecked();
    expect(quizCheckbox).toBeDisabled();

    // Confirm button is immediately enabled (no user-defined password required)
    const confirmBtn = screen.getByTestId("avana-pack-confirm-export");
    expect(confirmBtn).not.toBeDisabled();

    // Confirm export triggers passwordless Protected Pack download
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mockExportOfficialModuleProtectedAvanaPack).toHaveBeenCalledWith(
        "course-off-1",
        "mod-1",
        expect.objectContaining({
          types: ["lesson", "flashcard", "review_summary"],
          idempotencyKey: expect.any(String),
        }),
      );
      expect(mockDownloadBlob).toHaveBeenCalledTimes(1);
    });

    const successBanner = await screen.findByTestId("official-module-pack-success");
    expect(successBanner).toBeInTheDocument();
    expect(successBanner.textContent).toContain("Protected Pack");
    expect(
      screen.getByRole("link", { name: /فعال‌سازی بسته محافظت‌شده/i }),
    ).toHaveAttribute("href", "/protected-pack/activate");
    expect(
      screen.getByRole("link", { name: /بسته‌های محافظت‌شده من/i }),
    ).toHaveAttribute("href", "/account/protected-packs");
  });

  it("hides module pack button when user lacks access or only has free_preview", async () => {
    mockGetCourseLearning.mockResolvedValue(
      buildCourseResponse({
        isOfficial: true,
        status: "published",
        accessGranted: true,
        accessReason: "free_preview",
      }),
    );

    renderLearningPage();
    const drawerBtn = await screen.findByRole("button", { name: /سرفصل/i });
    fireEvent.click(drawerBtn);

    expect(screen.queryByTestId("module-avana-pack-button-mod-1")).toBeNull();
  });

  it("hides module pack button when course is locked or non-official", async () => {
    mockGetCourseLearning.mockResolvedValueOnce(
      buildCourseResponse({
        isOfficial: true,
        status: "published",
        accessGranted: false,
        accessReason: "locked",
      }),
    );

    const { unmount } = renderLearningPage();
    const drawerBtn = await screen.findByRole("button", { name: /سرفصل/i });
    fireEvent.click(drawerBtn);
    expect(screen.queryByTestId("module-avana-pack-button-mod-1")).toBeNull();
    unmount();

    mockGetCourseLearning.mockResolvedValueOnce(
      buildCourseResponse({
        isOfficial: false,
        status: "published",
        accessGranted: true,
        accessReason: "course_purchase",
      }),
    );
    renderLearningPage();
    const drawerBtn2 = await screen.findByRole("button", { name: /سرفصل/i });
    fireEvent.click(drawerBtn2);
    expect(screen.queryByTestId("module-avana-pack-button-mod-1")).toBeNull();
  });

  it("renders multi-session official module lesson payload in PackLessonViewer offline", () => {
    render(
      <PackLessonViewer
        title="فصل اول: اصول داروشناسی"
        sessions={[
          {
            id: "les-1",
            title: "جلسه اول: جذب",
            renderedHtml: "<h2>جذب</h2><p>متن جلسه اول</p>",
            plainText: "جذب متن جلسه اول",
            estimatedMinutes: 10,
          },
          {
            id: "les-2",
            title: "جلسه دوم: توزیع",
            renderedHtml: "<h2>توزیع</h2><p>متن جلسه دوم</p>",
            plainText: "توزیع متن جلسه دوم",
            estimatedMinutes: 12,
          },
        ]}
      />,
    );

    // Appears in both TOC and active lesson heading
    expect(screen.getAllByText("جلسه اول: جذب").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("جلسه دوم: توزیع")).toBeInTheDocument();
    expect(screen.getByText("متن جلسه اول")).toBeInTheDocument();
    fireEvent.click(screen.getByText("جلسه دوم: توزیع"));
    expect(screen.getByText("متن جلسه دوم")).toBeInTheDocument();
  });
});
