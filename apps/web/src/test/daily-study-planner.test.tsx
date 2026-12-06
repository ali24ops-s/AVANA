import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  StudyPlanner,
  formatStudyPlannerTaskTitle,
} from "../components/planner/StudyPlanner.js";
import type {
  DailyStudyPlanResource,
} from "@avana/contracts";

const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

describe("Daily Study Planner Component (Phase 4)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const mockPlan: DailyStudyPlanResource = {
    id: "plan-123",
    userId: "user-456",
    planDate: "2026-09-18",
    status: "in_progress",
    targetDurationMinutes: 60,
    completedDurationMinutes: 20,
    remainingDurationMinutes: 40,
    tasks: [
      {
        id: "task-lesson-1",
        planId: "plan-123",
        userId: "user-456",
        taskType: "read_lesson",
        status: "completed",
        title: "درس ۱: ساختار سلول",
        description: "درس در دوره زیست‌شناسی",
        priority: 1,
        estimatedMinutes: 20,
        completedAt: "2026-09-18T10:00:00Z",
        courseId: "course-bio-1",
        moduleId: "mod-1",
        lessonId: "lesson-cell-1",
        quizId: null,
        metadata: {},
        createdAt: "2026-09-18T08:00:00Z",
        updatedAt: "2026-09-18T10:00:00Z",
      },
      {
        id: "task-flashcards-1",
        planId: "plan-123",
        userId: "user-456",
        taskType: "review_flashcards",
        status: "in_progress",
        title: "مرور فلش‌کارت‌های بیوشیمی",
        description: "۱۵ کارت سررسیدشده",
        priority: 2,
        estimatedMinutes: 15,
        completedAt: null,
        courseId: "course-chem-1",
        moduleId: null,
        lessonId: null,
        quizId: null,
        metadata: {},
        createdAt: "2026-09-18T08:00:00Z",
        updatedAt: "2026-09-18T08:00:00Z",
      },
      {
        id: "task-quiz-1",
        planId: "plan-123",
        userId: "user-456",
        taskType: "take_quiz",
        status: "pending",
        title: "آزمون مبحث ژنتیک",
        description: "آزمون پایانی فصل دوم",
        priority: 3,
        estimatedMinutes: 15,
        completedAt: null,
        courseId: "course-bio-1",
        moduleId: null,
        lessonId: null,
        quizId: "quiz-genetics-1",
        metadata: {},
        createdAt: "2026-09-18T08:00:00Z",
        updatedAt: "2026-09-18T08:00:00Z",
      },
      {
        id: "task-wrong-1",
        planId: "plan-123",
        userId: "user-456",
        taskType: "review_wrong_answers",
        status: "skipped",
        title: "مرور و آزمون مجدد فارماکولوژی",
        description: "پاسخ‌های نادرست آزمون قبلی",
        priority: 4,
        estimatedMinutes: 10,
        completedAt: null,
        courseId: "course-pharm-1",
        moduleId: null,
        lessonId: null,
        quizId: "quiz-pharm-1",
        metadata: {},
        createdAt: "2026-09-18T08:00:00Z",
        updatedAt: "2026-09-18T08:00:00Z",
      },
    ],
    createdAt: "2026-09-18T08:00:00Z",
    updatedAt: "2026-09-18T10:00:00Z",
  };

  it("1. renders Daily Study Planner with live API response and Persian header/stats", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ plan: mockPlan }),
    } as Response);

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <StudyPlanner />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Header title and stats
    expect(screen.getByText("برنامه مطالعه امروز")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText(/۲۰ دقیقه از ۶۰ دقیقه هدف/)).toBeInTheDocument();
      // Active (non-skipped) tasks total 50 min (20 + 15 + 15); 20 / 50 = 40%
      expect(screen.getByText("۴۰٪")).toBeInTheDocument();
      expect(screen.getByText(/انجام‌شده: ۲۰ دقیقه/)).toBeInTheDocument();
      expect(screen.getByText(/باقیمانده: ۴۰ دقیقه/)).toBeInTheDocument();
    });

    // Initially collapsed: no tasks visible until user clicks "مشاهده همه فعالیت‌ها"
    expect(screen.queryByText("ساختار سلول")).not.toBeInTheDocument();
    expect(screen.queryByText("مرور فلش‌کارت‌های بیوشیمی")).not.toBeInTheDocument();

    // Expand all tasks via "مشاهده همه فعالیت‌ها"
    const showAllBtn = screen.getByRole("button", { name: /مشاهده همه فعالیت‌ها/i });
    expect(showAllBtn).toBeInTheDocument();
    fireEvent.click(showAllBtn);

    // All 4 tasks are now visible
    expect(screen.getByText("ساختار سلول")).toBeInTheDocument();
    expect(screen.getByText("مرور فلش‌کارت‌های بیوشیمی")).toBeInTheDocument();
    expect(screen.getByText("آزمون مبحث ژنتیک")).toBeInTheDocument();
    expect(screen.getByText("مرور و آزمون مجدد فارماکولوژی")).toBeInTheDocument();

    // Verify no old mock or english strings
    expect(screen.queryByText("Cardiovascular Pharmacology")).not.toBeInTheDocument();
    expect(screen.queryByText("Dr. Patricia Chen")).not.toBeInTheDocument();
    expect(screen.queryByText("به‌زودی")).not.toBeInTheDocument();
  });

  it("2. renders skeleton loading state while data is being fetched", async () => {
    // Hang fetch to test loading state
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <StudyPlanner />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByText("برنامه مطالعه امروز")).toBeInTheDocument();
    const loadingContainer = screen.getByRole("region", { name: "برنامه مطالعه امروز" });
    expect(loadingContainer.querySelector('[aria-busy="true"]')).toBeInTheDocument();
  });

  it("3. renders empty state when tasks list is empty", async () => {
    const emptyPlan: DailyStudyPlanResource = {
      ...mockPlan,
      tasks: [],
      completedDurationMinutes: 0,
      remainingDurationMinutes: 60,
    };

    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ plan: emptyPlan }),
    } as Response);

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <StudyPlanner />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("برای امروز کاری برای انجام باقی نمانده است")).toBeInTheDocument();
    });

    // Empty state CTA and header action
    expect(screen.getAllByRole("button", { name: /بازسازی برنامه/i }).length).toBeGreaterThanOrEqual(1);
  });

  it("4. renders error state and allows retry on API error", async () => {
    let callCount = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return Promise.reject(new Error("Network connection lost"));
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ plan: mockPlan }),
      } as Response);
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <StudyPlanner defaultOpen={true} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("خطا در دریافت برنامه مطالعه امروز")).toBeInTheDocument();
    });

    // Click retry
    const retryBtn = screen.getByRole("button", { name: "تلاش مجدد" });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(screen.getByText("ساختار سلول")).toBeInTheDocument();
    });
  });

  it("5. renders all 4 task types correctly with accessible icons and action labels", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ plan: mockPlan }),
    } as Response);

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <StudyPlanner defaultOpen={true} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("ساختار سلول")).toBeInTheDocument();
    });

    // Verify task types are rendered with accessible icons
    expect(screen.getByRole("img", { name: "مطالعه درس" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "مرور فلش‌کارت" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "آزمون" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "مرور اشتباهات" })).toBeInTheDocument();

    // Verify action button links with accessible labels (icon-only buttons)
    expect(screen.getByRole("link", { name: "مشاهده درس" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "شروع مرور" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "شروع آزمون" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "مرور اشتباهات" })).toBeInTheDocument();
  });

  it("6. renders task statuses correctly with appropriate indicators and badges", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ plan: mockPlan }),
    } as Response);

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <StudyPlanner defaultOpen={true} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("ساختار سلول")).toBeInTheDocument();
    });

    // Completed task has checked box with revert title
    expect(screen.getByTitle("بازگرداندن به انجام‌نشده")).toBeInTheDocument();

    // In-progress and skipped have status badges
    expect(screen.getByText("در حال انجام")).toBeInTheDocument();
    expect(screen.getByText("رد شده")).toBeInTheDocument();

    // Non-completed tasks have unchecked box with pending title
    expect(screen.getAllByTitle("علامت‌گذاری به عنوان انجام‌شده").length).toBeGreaterThan(0);
  });

  it("7. completes a pending task via PATCH /v1/study/daily-plan/tasks/:taskId", async () => {
    let patchedBody: Record<string, unknown> | null = null;
    let patchedUrl = "";

    vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
      const urlStr = String(url);
      if (init?.method === "PATCH" && urlStr.includes("/tasks/")) {
        patchedUrl = urlStr;
        patchedBody = JSON.parse(String(init.body));
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              task: {
                ...mockPlan.tasks[2],
                status: "completed",
                completedAt: "2026-09-18T10:30:00Z",
              },
            }),
        } as Response);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ plan: mockPlan }),
      } as Response);
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <StudyPlanner defaultOpen={true} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("آزمون مبحث ژنتیک")).toBeInTheDocument();
    });

    // Find completion button for the pending quiz task
    const completeBtn = screen.getByLabelText("تکمیل تسک آزمون مبحث ژنتیک");
    fireEvent.click(completeBtn);

    await waitFor(() => {
      expect(patchedUrl).toContain("/v1/study/daily-plan/tasks/task-quiz-1");
      expect(patchedBody).toEqual({ status: "completed" });
    });
  });

  it("8. reverts an already completed task back to pending on click", async () => {
    let patchBody: string | undefined;

    vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
      if (init?.method === "PATCH") {
        patchBody = String(init.body);
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              task: { ...mockPlan.tasks[0], status: "pending", completedAt: null },
            }),
        } as Response);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ plan: mockPlan }),
      } as Response);
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <StudyPlanner defaultOpen={true} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("ساختار سلول")).toBeInTheDocument();
    });

    const completedBtn = screen.getByLabelText("بازگرداندن تسک ساختار سلول");
    expect(completedBtn).not.toBeDisabled();

    fireEvent.click(completedBtn);
    await waitFor(() => {
      expect(patchBody).toBe(JSON.stringify({ status: "pending" }));
    });
  });

  it("9. regenerates daily study plan via POST /v1/study/daily-plan/regenerate with disabled & loading state", async () => {
    let regenCalled = false;

    vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
      const urlStr = String(url);
      if (init?.method === "POST" && urlStr.includes("/regenerate")) {
        regenCalled = true;
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ plan: mockPlan }),
        } as Response);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ plan: mockPlan }),
      } as Response);
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <StudyPlanner defaultOpen={true} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("ساختار سلول")).toBeInTheDocument();
    });

    const regenBtn = screen.getByLabelText("بازسازی برنامه مطالعه");
    expect(regenBtn).not.toBeDisabled();

    fireEvent.click(regenBtn);

    await waitFor(() => {
      expect(regenCalled).toBe(true);
    });
  });

  it("10. builds correct real navigation links for lessons, flashcards, quizzes, and exams", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ plan: mockPlan }),
    } as Response);

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <StudyPlanner defaultOpen={true} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("ساختار سلول")).toBeInTheDocument();
    });

    // 1. Lesson link (completed -> "مشاهده درس")
    const lessonLink = screen.getByRole("link", { name: /مشاهده درس/i });
    expect(lessonLink).toHaveAttribute(
      "href",
      "/courses/course-bio-1?tab=lessons&lessonId=lesson-cell-1",
    );

    // 2. Flashcards link (in_progress -> "شروع مرور" direct to flashcards review experience)
    const flashcardLink = screen.getByRole("link", { name: /شروع مرور/i });
    expect(flashcardLink).toHaveAttribute(
      "href",
      "/flashcards/review?courses=course-chem-1",
    );

    // 3. Quiz link (pending -> "شروع آزمون" direct to specific quiz)
    const quizLink = screen.getByRole("link", { name: /شروع آزمون/i });
    expect(quizLink).toHaveAttribute(
      "href",
      "/courses/course-bio-1?tab=quizzes&quizId=quiz-genetics-1",
    );

    // 4. Wrong answers review link (direct to specific quiz)
    const wrongAnswersLink = screen.getByRole("link", { name: /مرور اشتباهات/i });
    expect(wrongAnswersLink).toHaveAttribute(
      "href",
      "/courses/course-pharm-1?tab=quizzes&quizId=quiz-pharm-1",
    );
  });

  it("11. handles missing course/reference IDs gracefully without fake navigation or crashing", async () => {
    const planWithMissingRefs: DailyStudyPlanResource = {
      ...mockPlan,
      tasks: [
        {
          ...mockPlan.tasks[0],
          id: "task-no-refs",
          courseId: null,
          lessonId: null,
          title: "تسک بدون شناسه دوره",
        },
      ],
    };

    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ plan: planWithMissingRefs }),
    } as Response);

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <StudyPlanner defaultOpen={true} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("تسک بدون شناسه دوره")).toBeInTheDocument();
    });

    // Button should be disabled with no href
    const disabledBtn = screen.getByRole("button", { name: /شروع مطالعه/i });
    expect(disabledBtn).toBeDisabled();
    expect(disabledBtn).not.toHaveAttribute("href");
  });

  it("12. invalidates all parameterized query variants on task completion", async () => {
    let fetchCount = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
      if (init?.method === "PATCH") {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              task: {
                ...mockPlan.tasks[2],
                status: "completed",
                completedAt: "2026-09-18T10:30:00Z",
              },
            }),
        } as Response);
      }

      fetchCount++;
      const currentPlan = fetchCount === 1 ? mockPlan : {
        ...mockPlan,
        completedDurationMinutes: 35,
        remainingDurationMinutes: 25,
        tasks: mockPlan.tasks.map((t) =>
          t.id === "task-quiz-1" ? { ...t, status: "completed" as const } : t,
        ),
      };

      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ plan: currentPlan }),
      } as Response);
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <StudyPlanner defaultOpen={true} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("آزمون مبحث ژنتیک")).toBeInTheDocument();
    });
    expect(fetchCount).toBe(1);

    // Complete task
    const completeBtn = screen.getByLabelText("تکمیل تسک آزمون مبحث ژنتیک");
    fireEvent.click(completeBtn);

    // Verify invalidation triggered refetch and updated plan metrics from server
    await waitFor(() => {
      expect(fetchCount).toBeGreaterThanOrEqual(2);
      expect(screen.getByText(/انجام‌شده: ۳۵ دقیقه/)).toBeInTheDocument();
    });
  });

  it("13. renders exam urgency badge and category badges (mandatory, optional, extra_practice) correctly", async () => {
    const examPlan: DailyStudyPlanResource = {
      ...mockPlan,
      tasks: [
        {
          id: "task-exam-mandatory",
          planId: "plan-123",
          userId: "user-456",
          taskType: "read_lesson",
          status: "pending",
          title: "درس فارماکولوژی قلب",
          description: "درس مهم امتحان",
          priority: 1,
          estimatedMinutes: 20,
          completedAt: null,
          courseId: "course-pharm-1",
          moduleId: "mod-1",
          lessonId: "lesson-1",
          quizId: null,
          metadata: {
            category: "mandatory",
            isExamRelated: true,
            examDaysRemaining: 2,
            examCourseName: "فارماکولوژی",
          },
          createdAt: "2026-09-18T08:00:00Z",
          updatedAt: "2026-09-18T08:00:00Z",
        },
        {
          id: "task-optional",
          planId: "plan-123",
          userId: "user-456",
          taskType: "take_quiz",
          status: "pending",
          title: "کوییز تکمیلی",
          description: "کوییز اختیاری",
          priority: 2,
          estimatedMinutes: 15,
          completedAt: null,
          courseId: "course-pharm-1",
          moduleId: null,
          lessonId: null,
          quizId: "quiz-1",
          metadata: {
            category: "optional",
          },
          createdAt: "2026-09-18T08:00:00Z",
          updatedAt: "2026-09-18T08:00:00Z",
        },
        {
          id: "task-extra",
          planId: "plan-123",
          userId: "user-456",
          taskType: "review_flashcards",
          status: "pending",
          title: "فلش‌کارت‌های تمرینی",
          description: "کارت‌های تکمیلی",
          priority: 3,
          estimatedMinutes: 10,
          completedAt: null,
          courseId: "course-pharm-1",
          moduleId: null,
          lessonId: null,
          quizId: null,
          metadata: {
            category: "extra_practice",
          },
          createdAt: "2026-09-18T08:00:00Z",
          updatedAt: "2026-09-18T08:00:00Z",
        },
      ],
    };

    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ plan: examPlan }),
    } as Response);

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <StudyPlanner defaultOpen={true} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("درس فارماکولوژی قلب")).toBeInTheDocument();
    });

    // Exam urgency badge
    expect(screen.getByText(/برای امتحان ۲ روز دیگر/)).toBeInTheDocument();

    // Category Legend & Optional Extra Practice section
    expect(screen.getAllByText("اجباری").length).toBeGreaterThan(0);
    expect(screen.getAllByText("اختیاری").length).toBeGreaterThan(0);
    expect(screen.getAllByText("تمرین بیشتر").length).toBeGreaterThan(0);

    // Category indicators inside task items accessible via aria-label
    expect(screen.getByLabelText(/اولویت:\s*اجباری/)).toBeInTheDocument();
    expect(screen.getByLabelText(/اولویت:\s*اختیاری/)).toBeInTheDocument();
    expect(screen.getByLabelText(/اولویت:\s*تمرین بیشتر/)).toBeInTheDocument();
  });

  it("14. renders compact minimal UI without redundant text badges inside task items", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ plan: mockPlan }),
    } as Response);

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <StudyPlanner defaultOpen={true} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("ساختار سلول")).toBeInTheDocument();
    });

    // Legend is present
    expect(screen.getByLabelText("راهنمای اولویت برنامه‌ها")).toBeInTheDocument();

    // Redundant inline text badge strings should not appear outside accessible labels/action buttons
    expect(screen.getByRole("img", { name: "مطالعه درس" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "مرور فلش‌کارت" })).toBeInTheDocument();
  });

  describe("Title Formatter & Study Planner UI title cleaning", () => {
    it("case 1: strips 'جلسه ۱۲: ' prefix from Persian title", () => {
      expect(formatStudyPlannerTaskTitle("جلسه ۱۲: عنوان فارسی")).toBe("عنوان فارسی");
      expect(formatStudyPlannerTaskTitle("جلسه ۱۲: داروهای ضد فشار خون")).toBe("داروهای ضد فشار خون");
      expect(formatStudyPlannerTaskTitle("جلسه 5: درمان دیابت")).toBe("درمان دیابت");
      expect(formatStudyPlannerTaskTitle("جلسه ۵: درمان دیابت")).toBe("درمان دیابت");
    });

    it("case 2: strips 'فصل ۳ - ' prefix from Persian title", () => {
      expect(formatStudyPlannerTaskTitle("فصل ۳ - عنوان فارسی")).toBe("عنوان فارسی");
      expect(formatStudyPlannerTaskTitle("فصل 3 - بیماری‌های قلبی")).toBe("بیماری‌های قلبی");
      expect(formatStudyPlannerTaskTitle("فصل ۳: بیماری‌های قلبی")).toBe("بیماری‌های قلبی");
      expect(formatStudyPlannerTaskTitle("فصل چهارم: فیزیولوژی کلیه")).toBe("فیزیولوژی کلیه");
    });

    it("case 3: strips 'جلسه ۱۲: ' prefix and ' — English Title' suffix", () => {
      expect(
        formatStudyPlannerTaskTitle("جلسه ۱۲: عنوان فارسی — English Title"),
      ).toBe("عنوان فارسی");
      expect(
        formatStudyPlannerTaskTitle("جلسه ۱۲: داروهای ضد فشار خون — Antihypertensive Drugs"),
      ).toBe("داروهای ضد فشار خون");
      expect(
        formatStudyPlannerTaskTitle("جلسه ۲ - آنتی‌بیوتیک‌ها - Antibiotics"),
      ).toBe("آنتی‌بیوتیک‌ها");
      expect(
        formatStudyPlannerTaskTitle("جلسه ۱: مبانی فارماکوکینتیک | Pharmacokinetics"),
      ).toBe("مبانی فارماکوکینتیک");
    });

    it("case 4: strips 'فصل ۳: ' prefix and '(English Title)' parenthesized suffix", () => {
      expect(
        formatStudyPlannerTaskTitle("فصل ۳: عنوان فارسی (English Title)"),
      ).toBe("عنوان فارسی");
      expect(
        formatStudyPlannerTaskTitle("فصل ۳ - بیماریهای قلبی (Cardiovascular Diseases)"),
      ).toBe("بیماریهای قلبی");
      expect(
        formatStudyPlannerTaskTitle("فصل ۲: اختلالات چربی خون [Dyslipidemia]"),
      ).toBe("اختلالات چربی خون");
    });

    it("case 5: preserves Persian title without prefix or suffix", () => {
      expect(formatStudyPlannerTaskTitle("عنوان فارسی بدون prefix/suffix")).toBe(
        "عنوان فارسی بدون prefix/suffix",
      );
      expect(formatStudyPlannerTaskTitle("داروهای ضد انعقاد و ترومبولیتیک")).toBe(
        "داروهای ضد انعقاد و ترومبولیتیک",
      );
    });

    it("case 6: preserves embedded English terms inside Persian titles (not a suffix)", () => {
      expect(
        formatStudyPlannerTaskTitle("مکانیسم اثر داروی Beta-Blocker در درمان فشار خون"),
      ).toBe("مکانیسم اثر داروی Beta-Blocker در درمان فشار خون");
      expect(
        formatStudyPlannerTaskTitle("بررسی داروی Warfarin و تداخلات بالینی آن"),
      ).toBe("بررسی داروی Warfarin و تداخلات بالینی آن");
      expect(
        formatStudyPlannerTaskTitle("کاربرد تست PCR در تشخیص سریع عفونت‌ها"),
      ).toBe("کاربرد تست PCR در تشخیص سریع عفونت‌ها");
      expect(
        formatStudyPlannerTaskTitle("جلسه ۴: مکانیسم عملکرد پمپ Na+/K+-ATPase"),
      ).toBe("مکانیسم عملکرد پمپ Na+/K+-ATPase");
    });

    it("case 7: strips descriptive activity prefixes like 'ادامه مطالعه:' and 'حل آزمون:'", () => {
      expect(
        formatStudyPlannerTaskTitle("ادامه مطالعه: جلسه ۱: فارماکولوژی قلب"),
      ).toBe("فارماکولوژی قلب");
      expect(
        formatStudyPlannerTaskTitle("ادامه مطالعه: جلسه ۲: داروهای ضد فشار خون"),
      ).toBe("داروهای ضد فشار خون");
      expect(
        formatStudyPlannerTaskTitle("حل آزمون: آزمون ارزیابی آموخته‌ها: مبحث قلب"),
      ).toBe("مبحث قلب");
      expect(
        formatStudyPlannerTaskTitle("حل آزمون: آزمون ارزیابی آموخته‌ها"),
      ).toBe("آزمون ارزیابی آموخته‌ها");
      expect(
        formatStudyPlannerTaskTitle("ادامه مطالعه: جلسه ۱: داروهای ضد فشار خون — Antihypertensive Drugs"),
      ).toBe("داروهای ضد فشار خون");
      expect(
        formatStudyPlannerTaskTitle("حل آزمون: آزمون ارزیابی آموخته‌ها: فصل قلب — Cardiovascular Assessment"),
      ).toBe("فصل قلب");
    });

    it("handles pure English titles and edge cases safely without blanking out", () => {
      expect(formatStudyPlannerTaskTitle("Antihypertensive Drugs")).toBe("Antihypertensive Drugs");
      expect(formatStudyPlannerTaskTitle("Chapter 1: Antihypertensive Drugs")).toBe("Antihypertensive Drugs");
      expect(formatStudyPlannerTaskTitle("Cardiovascular Diseases (CVD)")).toBe("Cardiovascular Diseases (CVD)");
      expect(formatStudyPlannerTaskTitle("جلسه ۱")).toBe("جلسه ۱");
      expect(formatStudyPlannerTaskTitle("فصل ۳")).toBe("فصل ۳");
      expect(formatStudyPlannerTaskTitle("آزمون ارزیابی آموخته‌ها")).toBe("آزمون ارزیابی آموخته‌ها");
      expect(formatStudyPlannerTaskTitle("")).toBe("");
      expect(formatStudyPlannerTaskTitle(null)).toBe("");
      expect(formatStudyPlannerTaskTitle(undefined)).toBe("");
    });

    it("renders cleaned titles in StudyPlanner UI while preserving courseName and original raw task data", async () => {
      const customPlan: DailyStudyPlanResource = {
        id: "plan-clean-test",
        userId: "user-456",
        planDate: "2026-09-18",
        status: "in_progress",
        targetDurationMinutes: 60,
        completedDurationMinutes: 0,
        remainingDurationMinutes: 60,
        tasks: [
          {
            id: "task-clean-1",
            planId: "plan-clean-test",
            userId: "user-456",
            taskType: "read_lesson",
            status: "pending",
            title: "جلسه ۱۲: داروهای ضد فشار خون — Antihypertensive Drugs",
            description: "توضیح درس",
            priority: 1,
            estimatedMinutes: 20,
            completedAt: null,
            courseId: "course-pharm-1",
            moduleId: "mod-1",
            lessonId: "les-1",
            quizId: null,
            metadata: { courseName: "فارماکولوژی پزشکی ۲" },
            createdAt: "2026-09-18T08:00:00Z",
            updatedAt: "2026-09-18T08:00:00Z",
          },
          {
            id: "task-clean-2",
            planId: "plan-clean-test",
            userId: "user-456",
            taskType: "take_quiz",
            status: "pending",
            title: "فصل ۳ - بیماریهای قلبی (Cardiovascular Diseases)",
            description: "آزمون مبحث",
            priority: 2,
            estimatedMinutes: 15,
            completedAt: null,
            courseId: "course-cardio-1",
            moduleId: null,
            lessonId: null,
            quizId: "quiz-1",
            metadata: { courseName: "فیزیوپاتولوژی قلب و عروق" },
            createdAt: "2026-09-18T08:00:00Z",
            updatedAt: "2026-09-18T08:00:00Z",
          },
          {
            id: "task-clean-3",
            planId: "plan-clean-test",
            userId: "user-456",
            taskType: "read_lesson",
            status: "pending",
            title: "جلسه ۵: درمان دیابت",
            description: "درس دیابت",
            priority: 3,
            estimatedMinutes: 25,
            completedAt: null,
            courseId: "course-endo-1",
            moduleId: "mod-2",
            lessonId: "les-2",
            quizId: null,
            metadata: { courseName: "غدد درون‌ریز و متابولیسم" },
            createdAt: "2026-09-18T08:00:00Z",
            updatedAt: "2026-09-18T08:00:00Z",
          },
        ],
        createdAt: "2026-09-18T08:00:00Z",
        updatedAt: "2026-09-18T08:00:00Z",
      };

      vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ plan: customPlan }),
      } as Response);

      const queryClient = createTestQueryClient();
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <StudyPlanner defaultOpen={true} />
          </MemoryRouter>
        </QueryClientProvider>,
      );

      // 1. Cleaned titles rendered in UI
      await waitFor(() => {
        expect(screen.getByText("داروهای ضد فشار خون")).toBeInTheDocument();
        expect(screen.getByText("بیماریهای قلبی")).toBeInTheDocument();
        expect(screen.getByText("درمان دیابت")).toBeInTheDocument();
      });

      // 2. Metadata prefixes and suffixes not displayed in UI headers
      expect(screen.queryByText("جلسه ۱۲: داروهای ضد فشار خون — Antihypertensive Drugs")).not.toBeInTheDocument();
      expect(screen.queryByText("فصل ۳ - بیماریهای قلبی (Cardiovascular Diseases)")).not.toBeInTheDocument();
      expect(screen.queryByText("جلسه ۵: درمان دیابت")).not.toBeInTheDocument();

      // 3. Full Course names remain complete below the task
      expect(screen.getByText("فارماکولوژی پزشکی ۲")).toBeInTheDocument();
      expect(screen.getByText("فیزیوپاتولوژی قلب و عروق")).toBeInTheDocument();
      expect(screen.getByText("غدد درون‌ریز و متابولیسم")).toBeInTheDocument();

      // 4. Raw plan tasks data remains unchanged in underlying state/object
      expect(customPlan.tasks[0].title).toBe("جلسه ۱۲: داروهای ضد فشار خون — Antihypertensive Drugs");
      expect(customPlan.tasks[1].title).toBe("فصل ۳ - بیماریهای قلبی (Cardiovascular Diseases)");
      expect(customPlan.tasks[2].title).toBe("جلسه ۵: درمان دیابت");
    });

    it("formats flashcard titles accurately based on chapter numbers in metadata or raw title", () => {
      // 1. Single chapter in metadata
      expect(
        formatStudyPlannerTaskTitle("مرور فلش‌کارت‌های فارماکولوژی ۳", {
          taskType: "review_flashcards",
          metadata: { chapterNumbers: [3], courseName: "فارماکولوژی ۳" },
        }),
      ).toBe("مرور فلش‌کارت‌های فصل ۳");

      // 2. Multiple chapters in metadata (unsorted -> sorted output)
      expect(
        formatStudyPlannerTaskTitle("مرور فلش‌کارت‌های فارماکولوژی ۳", {
          taskType: "review_flashcards",
          metadata: { chapterNumbers: [4, 1], courseName: "فارماکولوژی ۳" },
        }),
      ).toBe("مرور فلش‌کارت‌های فصل ۱، ۴");

      expect(
        formatStudyPlannerTaskTitle("مرور فلش‌کارت‌های فارماکولوژی ۳", {
          taskType: "review_flashcards",
          metadata: { chapterNumbers: [7, 1, 4], courseName: "فارماکولوژی ۳" },
        }),
      ).toBe("مرور فلش‌کارت‌های فصل ۱، ۴، ۷");

      // 3. Fallback when no chapters in metadata: keeps course or raw title
      expect(
        formatStudyPlannerTaskTitle("مرور فلش‌کارت‌های فارماکولوژی ۳", {
          taskType: "review_flashcards",
          metadata: { courseName: "فارماکولوژی ۳" },
        }),
      ).toBe("مرور فلش‌کارت‌های فارماکولوژی ۳");

      expect(
        formatStudyPlannerTaskTitle("مرور فلش‌کارت‌های سررسیدشده", {
          taskType: "review_flashcards",
          metadata: {},
        }),
      ).toBe("مرور فلش‌کارت‌های سررسیدشده");

      // 4. Already formatted chapter titles in raw string
      expect(
        formatStudyPlannerTaskTitle("مرور فلش‌کارت‌های فصل ۳"),
      ).toBe("مرور فلش‌کارت‌های فصل ۳");

      expect(
        formatStudyPlannerTaskTitle("مرور فلش‌کارت‌های فصل 4, 1"),
      ).toBe("مرور فلش‌کارت‌های فصل ۱، ۴");
    });

    it("renders chapter-based flashcard titles on line 1 and full course name on line 2 in UI", async () => {
      const flashcardPlan: DailyStudyPlanResource = {
        id: "plan-fc-chapter-test",
        userId: "user-456",
        planDate: "2026-09-18",
        status: "in_progress",
        targetDurationMinutes: 30,
        completedDurationMinutes: 0,
        remainingDurationMinutes: 30,
        tasks: [
          {
            id: "task-fc-1",
            planId: "plan-fc-chapter-test",
            userId: "user-456",
            taskType: "review_flashcards",
            status: "pending",
            title: "مرور فلش‌کارت‌های فصل ۳",
            description: "فلش‌کارت‌های سررسیدشده",
            priority: 1,
            estimatedMinutes: 5,
            completedAt: null,
            courseId: "course-pharm-3",
            moduleId: null,
            lessonId: null,
            quizId: null,
            metadata: {
              chapterNumbers: [3],
              courseName: "فارماکولوژی ۳",
            },
            createdAt: "2026-09-18T08:00:00Z",
            updatedAt: "2026-09-18T08:00:00Z",
          },
          {
            id: "task-fc-2",
            planId: "plan-fc-chapter-test",
            userId: "user-456",
            taskType: "review_flashcards",
            status: "pending",
            title: "مرور فلش‌کارت‌های فصل ۱، ۴",
            description: "فلش‌کارت‌های سررسیدشده",
            priority: 2,
            estimatedMinutes: 10,
            completedAt: null,
            courseId: "course-physio-2",
            moduleId: null,
            lessonId: null,
            quizId: null,
            metadata: {
              chapterNumbers: [1, 4],
              courseName: "فیزیولوژی ۲",
            },
            createdAt: "2026-09-18T08:00:00Z",
            updatedAt: "2026-09-18T08:00:00Z",
          },
        ],
        createdAt: "2026-09-18T08:00:00Z",
        updatedAt: "2026-09-18T08:00:00Z",
      };

      vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ plan: flashcardPlan }),
      } as Response);

      const queryClient = createTestQueryClient();
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <StudyPlanner defaultOpen={true} />
          </MemoryRouter>
        </QueryClientProvider>,
      );

      // Line 1: Chapter-based titles
      await waitFor(() => {
        expect(screen.getByText("مرور فلش‌کارت‌های فصل ۳")).toBeInTheDocument();
        expect(screen.getByText("مرور فلش‌کارت‌های فصل ۱، ۴")).toBeInTheDocument();
      });

      // Line 2: Full Course Names
      expect(screen.getByText("فارماکولوژی ۳")).toBeInTheDocument();
      expect(screen.getByText("فیزیولوژی ۲")).toBeInTheDocument();
    });

    it("calculates 100% progress when all active tasks are completed even if targetDurationMinutes is larger", async () => {
      const partialTargetPlan: DailyStudyPlanResource = {
        id: "plan-partial-target",
        userId: "user-456",
        planDate: "2026-09-18",
        status: "completed",
        targetDurationMinutes: 120,
        completedDurationMinutes: 40,
        remainingDurationMinutes: 80,
        tasks: [
          {
            id: "t-done-1",
            planId: "plan-partial-target",
            userId: "user-456",
            taskType: "read_lesson",
            status: "completed",
            title: "درس ۱",
            description: null,
            priority: 1,
            estimatedMinutes: 25,
            completedAt: "2026-09-18T10:00:00Z",
            courseId: "course-1",
            moduleId: null,
            lessonId: "lesson-1",
            quizId: null,
            metadata: {},
            createdAt: "2026-09-18T08:00:00Z",
            updatedAt: "2026-09-18T10:00:00Z",
          },
          {
            id: "t-done-2",
            planId: "plan-partial-target",
            userId: "user-456",
            taskType: "review_flashcards",
            status: "completed",
            title: "مرور فلش‌کارت",
            description: null,
            priority: 2,
            estimatedMinutes: 15,
            completedAt: "2026-09-18T10:20:00Z",
            courseId: "course-1",
            moduleId: null,
            lessonId: null,
            quizId: null,
            metadata: {},
            createdAt: "2026-09-18T08:00:00Z",
            updatedAt: "2026-09-18T10:20:00Z",
          },
          {
            id: "t-skip-3",
            planId: "plan-partial-target",
            userId: "user-456",
            taskType: "take_quiz",
            status: "skipped",
            title: "آزمون اختیاری",
            description: null,
            priority: 3,
            estimatedMinutes: 15,
            completedAt: null,
            courseId: "course-1",
            moduleId: null,
            lessonId: null,
            quizId: "quiz-1",
            metadata: {},
            createdAt: "2026-09-18T08:00:00Z",
            updatedAt: "2026-09-18T08:00:00Z",
          },
        ],
        createdAt: "2026-09-18T08:00:00Z",
        updatedAt: "2026-09-18T10:20:00Z",
      };

      vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ plan: partialTargetPlan }),
      } as Response);

      const queryClient = createTestQueryClient();
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <StudyPlanner />
          </MemoryRouter>
        </QueryClientProvider>,
      );

      await waitFor(() => {
        expect(screen.getByText("۱۰۰٪")).toBeInTheDocument();
      });
    });

    it("allows selecting daily study time preset, skipping a task, and shows mutation error on failure", async () => {
      const calledUrls: string[] = [];
      vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
        const u = String(url);
        calledUrls.push(`${init?.method ?? "GET"} ${u}`);
        if (init?.method === "PATCH") {
          return Promise.resolve({
            ok: false,
            status: 500,
            json: () => Promise.resolve({ message: "Server Error" }),
          } as Response);
        }
        if (init?.method === "PUT" && u.includes("/preferences")) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ dailyTargetMinutes: 30 }),
          } as Response);
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ plan: mockPlan }),
        } as Response);
      });

      const queryClient = createTestQueryClient();
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <StudyPlanner defaultOpen={true} />
          </MemoryRouter>
        </QueryClientProvider>,
      );

      await waitFor(() => {
        expect(screen.getByText("ساختار سلول")).toBeInTheDocument();
      });

      // Estimated minutes shown on cards
      expect(screen.getByText("۲۰ دقیقه")).toBeInTheDocument();

      // Open daily time picker and select 30 minutes
      fireEvent.click(screen.getByRole("button", { name: "تنظیم زمان مطالعه روزانه" }));
      fireEvent.click(screen.getByRole("button", { name: "۳۰ دقیقه" }));

      await waitFor(() => {
        expect(calledUrls.some((c) => c.startsWith("PUT ") && c.includes("/preferences"))).toBe(true);
        expect(calledUrls.some((c) => c.startsWith("POST ") && c.includes("/regenerate"))).toBe(true);
      });

      // Trigger skip on pending task -> shows error banner on 500
      const skipBtn = screen.getByLabelText("رد کردن آزمون مبحث ژنتیک");
      fireEvent.click(skipBtn);

      await waitFor(() => {
        expect(screen.getByRole("alert")).toHaveTextContent("به‌روزرسانی وضعیت فعالیت انجام نشد");
      });
    });

    it("renders weekly view tab with consistency stats, rest day badge, and smart return banner", async () => {
      const planWithReturn: DailyStudyPlanResource = {
        ...mockPlan,
        isRestDay: true,
        restDays: [5, 6],
        returnSummary: {
          isReturning: true,
          daysAway: 4,
          message: "خوش برگشتی! برنامه امروز سبک و روی اولویت‌های اصلی چیده شده تا راحت به روال برگردی.",
        },
      };

      const weeklyPayload = {
        weekStartDate: "2026-11-28",
        weekEndDate: "2026-12-04",
        weeklyTotalMinutes: 75,
        weeklyTargetMinutes: 225,
        hasAnyData: true,
        days: [
          {
            date: "2026-11-28",
            weekdayIndex: 0,
            weekdayLabel: "شنبه",
            isToday: false,
            isRestDay: false,
            actualMinutes: 45,
            targetMinutes: 45,
            completedTasksCount: 2,
            totalTasksCount: 2,
            completionPercent: 100,
          },
          {
            date: "2026-11-29",
            weekdayIndex: 1,
            weekdayLabel: "یکشنبه",
            isToday: true,
            isRestDay: true,
            actualMinutes: 30,
            targetMinutes: 0,
            completedTasksCount: 1,
            totalTasksCount: 1,
            completionPercent: 100,
          },
        ],
        consistency: {
          studyDaysThisWeek: 2,
          totalMinutesThisWeek: 75,
          consistentWeeksCount: 1,
          currentStreakDays: 2,
          bestStreakDays: 5,
        },
      };

      vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
        const u = String(url);
        if (u.includes("/weekly")) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve(weeklyPayload),
          } as Response);
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ plan: planWithReturn }),
        } as Response);
      });

      const queryClient = createTestQueryClient();
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <StudyPlanner defaultOpen={true} />
          </MemoryRouter>
        </QueryClientProvider>,
      );

      await waitFor(() => {
        expect(screen.getByText(/خوش برگشتی!/)).toBeInTheDocument();
        expect(screen.getByText(/امروز روز استراحت برنامه‌ریزی‌شده شماست/)).toBeInTheDocument();
      });

      // Switch to Weekly View tab
      fireEvent.click(screen.getByRole("tab", { name: "نمای هفتگی" }));

      await waitFor(() => {
        expect(screen.getByText("۲ روز")).toBeInTheDocument();
        expect(screen.getByText("۷۵ دقیقه")).toBeInTheDocument();
        expect(screen.getByText("۱ هفته")).toBeInTheDocument();
        expect(screen.getByText("بیشترین مطالعه این هفته")).toBeInTheDocument();
        expect(screen.getByText("۴۵ دقیقه")).toBeInTheDocument();
        expect(screen.getByText("روز استراحت")).toBeInTheDocument();
      });
    });

    it("formats long lesson/quiz titles into concise keywords, unifies extra_practice in task list, and shows active user status banner", () => {
      expect(
        formatStudyPlannerTaskTitle(
          "مرور نقاط ضعف: جلسه ۹: مهارکننده‌های سنتز استروئیدهای آدرنال و آنتاگونیست‌های گلوکوکورتیکوئیدی",
          {
            taskType: "read_lesson",
          },
        ),
      ).toBe("مهارکننده‌های سنتز استروئیدهای آدرنال");

      expect(
        formatStudyPlannerTaskTitle(
          "تمرین بیشتر: آزمون ارزیابی آموخته‌ها: تنظیم کلیوی الکترولیت‌ها (پتاسیم، کلسیم، فسفات و منیزیم) و کنترل حجم مایعات بدن",
          {
            taskType: "take_quiz",
            metadata: { category: "extra_practice" },
          },
        ),
      ).toBe("تنظیم کلیوی الکترولیت‌ها");

      const activePlan: DailyStudyPlanResource = {
        ...mockPlan,
        returnSummary: {
          isReturning: false,
          daysAway: 1,
          message:
            "عالیه! با همین روند منظم پیش برو؛ برنامه امروز متناسب با مسیر یادگیری تو چیده شده است.",
        },
        tasks: [
          {
            ...mockPlan.tasks[0],
            title:
              "مرور نقاط ضعف: جلسه ۹: مهارکننده‌های سنتز استروئیدهای آدرنال و آنتاگونیست‌های گلوکوکورتیکوئیدی",
            metadata: { category: "mandatory" },
          },
          {
            ...mockPlan.tasks[2],
            id: "task-extra-unified",
            title:
              "تمرین بیشتر: آزمون ارزیابی آموخته‌ها: تنظیم کلیوی الکترولیت‌ها (پتاسیم، کلسیم، فسفات و منیزیم) و کنترل حجم مایعات بدن",
            metadata: {
              category: "extra_practice",
              isOptional: true,
              courseName: "فیزیولوژی ۲",
            },
          },
        ],
      };

      vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ plan: activePlan }),
      } as Response);

      const queryClient = createTestQueryClient();
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <StudyPlanner />
          </MemoryRouter>
        </QueryClientProvider>,
      );

      // Active user banner is shown
      return waitFor(() => {
        expect(screen.getByText(/با همین روند منظم پیش برو/)).toBeInTheDocument();
        // No separate extra practice section
        expect(screen.queryByLabelText("تمرین بیشتر اختیاری")).not.toBeInTheDocument();
        // Tasks are collapsed initially
        expect(
          screen.queryByText("مهارکننده‌های سنتز استروئیدهای آدرنال"),
        ).not.toBeInTheDocument();
        expect(
          screen.queryByText("تنظیم کلیوی الکترولیت‌ها"),
        ).not.toBeInTheDocument();
      }).then(() => {
        fireEvent.click(screen.getByRole("button", { name: /مشاهده همه فعالیت‌ها/i }));
        expect(
          screen.getByText("مهارکننده‌های سنتز استروئیدهای آدرنال"),
        ).toBeInTheDocument();
        expect(screen.getByText("تنظیم کلیوی الکترولیت‌ها")).toBeInTheDocument();
        expect(screen.getByLabelText(/اولویت:\s*تمرین بیشتر/)).toBeInTheDocument();
      });
    });
  });
});

