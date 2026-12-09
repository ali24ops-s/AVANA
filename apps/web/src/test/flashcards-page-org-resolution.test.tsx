import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { FlashcardsPage } from "../pages/FlashcardsPage.js";

vi.mock("../providers/AuthProvider.js", () => ({
  useAuth: () => ({
    user: { id: "user-1", email: "alice@example.com" },
    memberships: [{ organization_id: "org-real-uuid-12345", role: "organization_admin" }],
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

describe("FlashcardsPage Organization Resolution", () => {
  const mockRealOrgId = "org-real-uuid-12345";

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("fetches organizations dynamically and uses the real organization ID for flashcards summary", async () => {
    const fetchedUrls: string[] = [];

    global.fetch = vi.fn().mockImplementation((url: string) => {
      fetchedUrls.push(url);
      if (url.includes("/v1/organizations") && !url.includes("flashcard-summary")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "req-orgs",
            items: [{ id: mockRealOrgId, name: "Real Seeded Org" }],
            pagination: { limit: 1, next_cursor: null },
          }),
        });
      }
      if (url.includes(`/v1/organizations/${mockRealOrgId}/study/flashcard-summary`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "req-summary",
            courses: [
              {
                course_id: "course-1",
                title: "Pharmacology Basics",
                total_cards: 10,
                due_cards: 2,
                new_cards: 5,
                overdue_cards: 1,
              },
            ],
            total_due: 2,
            total_overdue: 1,
            total_new: 5,
          }),
        });
      }
      if (url.includes(`/v1/organizations/${mockRealOrgId}/documents`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "req-docs",
            items: [],
            pagination: { limit: 10, next_cursor: null },
          }),
        });
      }
      return Promise.resolve({
        ok: false,
        status: 404,
        json: async () => ({ code: "not_found", message: "Not found" }),
      });
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <FlashcardsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("مطالعه فشرده")).toBeDefined();
    });

    await waitFor(() => {
      expect(screen.getByText("Pharmacology Basics")).toBeDefined();
    });

    // Ensure NO request was made to dummy UUID '00000000-0000-0000-0000-000000000010'
    const dummyRequests = fetchedUrls.filter((u) => u.includes("00000000-0000-0000-0000-000000000010"));
    expect(dummyRequests.length).toBe(0);

    // Ensure request WAS made to real org ID
    const realOrgRequests = fetchedUrls.filter((u) => u.includes(mockRealOrgId));
    expect(realOrgRequests.length).toBeGreaterThan(0);

    // Ensure unnecessary /documents request was NOT made
    const docRequests = fetchedUrls.filter((u) => u.includes("/documents"));
    expect(docRequests.length).toBe(0);
  });

  it("renders shell and starts flashcard-summary and flashcard-sessions in parallel without waiting for /organizations", async () => {
    const fetchedUrls: string[] = [];
    let resolveSummary!: (value: Response) => void;
    const summaryPromise = new Promise<Response>((resolve) => {
      resolveSummary = resolve;
    });

    global.fetch = vi.fn().mockImplementation((url: string) => {
      fetchedUrls.push(url);
      if (url.includes(`/v1/organizations/${mockRealOrgId}/study/flashcard-summary`)) {
        return summaryPromise;
      }
      if (url.includes(`/v1/organizations/${mockRealOrgId}/study/flashcard-sessions`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ request_id: "req-sessions", sessions: [], items: [] }),
        } as Response);
      }
      return Promise.resolve({
        ok: false,
        status: 404,
        json: async () => ({ code: "not_found", message: "Not found" }),
      } as Response);
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <FlashcardsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Header and skeleton render immediately while summary is still pending
    expect(screen.getByText("آماده‌سازی مطالعه")).toBeDefined();
    expect(screen.getByTestId("flashcards-summary-skeleton")).toBeDefined();
    expect(screen.getByTestId("unfinished-sessions-section")).toBeDefined();

    // Both summary (with include_lessons=false) and sessions are requested in parallel
    await waitFor(() => {
      expect(fetchedUrls.some((u) => u.includes("flashcard-summary?include_lessons=false"))).toBe(true);
      expect(fetchedUrls.some((u) => u.includes("/study/flashcard-sessions"))).toBe(true);
    });

    // Should NOT call /v1/organizations or /documents when membership already provides organization_id
    expect(
      fetchedUrls.some((u) => u.includes("/v1/organizations") && !u.includes("/study/")),
    ).toBe(false);
    expect(fetchedUrls.some((u) => u.includes("/documents"))).toBe(false);

    // Resolve summary and verify page renders loaded content
    resolveSummary({
      ok: true,
      status: 200,
      json: async () => ({
        request_id: "req-summary",
        courses: [
          {
            course_id: "course-1",
            title: "Pharmacology Basics",
            total_cards: 10,
            due_cards: 2,
            new_cards: 5,
            overdue_cards: 1,
          },
        ],
        total_due: 2,
        total_overdue: 1,
        total_new: 5,
        total_cards: 10,
      }),
    } as Response);

    await waitFor(() => {
      expect(screen.getByText("Pharmacology Basics")).toBeDefined();
    });
  });
});
