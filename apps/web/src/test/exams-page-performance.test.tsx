import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ExamsPage } from "../pages/ExamsPage.js";

let mockMemberships: Array<{ organization_id: string; role: string }> = [
  { organization_id: "org-mem-123", role: "student" },
];

vi.mock("../providers/AuthProvider.js", () => ({
  useAuth: () => ({
    user: { id: "user-1", email: "student@example.com" },
    memberships: mockMemberships,
    isLoading: false,
    isAuthenticated: true,
  }),
}));

const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

describe("ExamsPage Performance & Loading Optimization", () => {
  const mockOrgId = "org-mem-123";

  beforeEach(() => {
    vi.restoreAllMocks();
    mockMemberships = [{ organization_id: mockOrgId, role: "student" }];
  });

  it("uses membership organization_id directly, renders skeletons immediately, skips /organizations & /wallet on initial load, and requests format=courses", async () => {
    const fetchedUrls: string[] = [];
    let resolveTopics!: (val: Response) => void;
    let resolveHistory!: (val: Response) => void;

    const topicsPromise = new Promise<Response>((resolve) => {
      resolveTopics = resolve;
    });
    const historyPromise = new Promise<Response>((resolve) => {
      resolveHistory = resolve;
    });

    global.fetch = vi.fn().mockImplementation((url: string) => {
      fetchedUrls.push(url);
      if (url.includes(`/v1/organizations/${mockOrgId}/study/exams/topics`)) {
        return topicsPromise;
      }
      if (url.includes(`/v1/organizations/${mockOrgId}/study/exams/history`)) {
        return historyPromise;
      }
      if (url.includes("/wallet")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ balance: 100000 }),
        } as Response);
      }
      return Promise.resolve({
        ok: false,
        status: 404,
        json: async () => ({ code: "not_found" }),
      } as Response);
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/exams"]}>
          <Routes>
            <Route path="/exams" element={<ExamsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Header and both skeletons render immediately without blocking
    expect(screen.getByText("تنظیمات آزمون")).toBeDefined();
    expect(screen.getByTestId("exam-topics-skeleton")).toBeDefined();
    expect(screen.getByTestId("exam-history-skeleton")).toBeDefined();
    expect(screen.queryByText("هنوز آزمونی ثبت نکرده‌اید.")).toBeNull();

    // Topics (format=courses) and History start in parallel; /organizations and /wallet are NOT called
    await waitFor(() => {
      expect(fetchedUrls.some((u) => u.includes("exams/topics?format=courses"))).toBe(true);
      expect(fetchedUrls.some((u) => u.includes("exams/history?limit=12"))).toBe(true);
    });
    expect(
      fetchedUrls.some((u) => u.includes("/v1/organizations") && !u.includes("/study/")),
    ).toBe(false);
    expect(fetchedUrls.some((u) => u.includes("/wallet"))).toBe(false);

    // Resolve topics with 1 accessible course and 1 inaccessible course
    resolveTopics({
      ok: true,
      status: 200,
      json: async () => ({
        request_id: "req-topics",
        courses: [
          {
            courseId: "course-acc",
            courseTitle: "فارماکولوژی ۱",
            hasAccess: true,
            questionCount: 10,
            easyCount: 4,
            mediumCount: 4,
            hardCount: 2,
            modules: [
              {
                moduleId: "mod-acc-1",
                moduleTitle: "فصل اول",
                questionCount: 10,
                easyCount: 4,
                mediumCount: 4,
                hardCount: 2,
              },
            ],
          },
          {
            courseId: "course-locked",
            courseTitle: "پاتولوژی پیشرفته",
            hasAccess: false,
            questionCount: 15,
            easyCount: 5,
            mediumCount: 5,
            hardCount: 5,
            modules: [
              {
                moduleId: "mod-locked-1",
                moduleTitle: "فصل قفل",
                questionCount: 15,
                easyCount: 5,
                mediumCount: 5,
                hardCount: 5,
              },
            ],
          },
        ],
      }),
    } as Response);

    resolveHistory({
      ok: true,
      status: 200,
      json: async () => ({ request_id: "req-hist", items: [] }),
    } as Response);

    await waitFor(() => {
      expect(screen.getByText("فارماکولوژی ۱")).toBeDefined();
      expect(screen.getByText("دوره‌های دیگر")).toBeDefined();
    });

    // Wallet still NOT called until user selects an inaccessible course
    expect(fetchedUrls.some((u) => u.includes("/wallet"))).toBe(false);

    // Open "دوره‌های دیگر" and select the locked course -> triggers wallet query
    fireEvent.click(screen.getByText("دوره‌های دیگر"));
    await waitFor(() => {
      expect(screen.getByText("پاتولوژی پیشرفته")).toBeDefined();
    });
    fireEvent.click(screen.getByText("پاتولوژی پیشرفته"));
    await waitFor(() => {
      expect(screen.getByText("فصل قفل")).toBeDefined();
    });
    fireEvent.click(screen.getByText("فصل قفل"));

    await waitFor(() => {
      expect(fetchedUrls.some((u) => u.includes("/wallet"))).toBe(true);
    });
  });

  it("loads /exams/attempt/:attemptId directly without calling /organizations when membership exists", async () => {
    const fetchedUrls: string[] = [];
    const attemptId = "attempt-123";

    global.fetch = vi.fn().mockImplementation((url: string) => {
      fetchedUrls.push(url);
      if (url.includes(`/v1/organizations/${mockOrgId}/study/exams/attempts/${attemptId}`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "req-att",
            isCompleted: true,
            attempt: {
              id: attemptId,
              score: 100,
              answers: { q1: "A" },
              startedAt: new Date().toISOString(),
              completedAt: new Date().toISOString(),
            },
            questions: [
              {
                id: "q1",
                question: "سؤال تستی",
                choices: ["A", "B"],
                correctAnswer: "A",
              },
            ],
            correct: 1,
            incorrect: 0,
            unanswered: 0,
            partial: 0,
            questionResults: [],
          }),
        } as Response);
      }
      return Promise.resolve({
        ok: false,
        status: 404,
        json: async () => ({ code: "not_found" }),
      } as Response);
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/exams/attempt/${attemptId}`]}>
          <Routes>
            <Route path="/exams/attempt/:attemptId" element={<ExamsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(
        fetchedUrls.some((u) => u.includes(`/study/exams/attempts/${attemptId}`)),
      ).toBe(true);
    });
    expect(
      fetchedUrls.some((u) => u.includes("/v1/organizations") && !u.includes("/study/")),
    ).toBe(false);
  });
});
