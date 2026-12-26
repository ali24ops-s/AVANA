import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DocumentStatusCard } from "../components/documents/DocumentStatusCard.js";
import type { DocumentResource } from "@avana/contracts";

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("../components/Toast.js", () => ({
  useToast: () => ({ addToast: vi.fn() }),
}));

vi.mock("../components/mindmap/MindMapCanvas.js", () => ({
  MindMapCanvas: ({ chapterTitle, readOnly }: { chapterTitle?: string; readOnly?: boolean }) => (
    <div data-testid="mocked-mind-map-canvas" data-readonly={String(Boolean(readOnly))}>
      {chapterTitle}
    </div>
  ),
}));

const ORG_ID = "b4a0b464-16db-4087-92b7-163a1e6f6776";
const COURSE_ID = "3a6d05f7-f61b-4470-9b72-6b56686bb09e";
const DOC_ID = "a2a8caed-5f6c-460a-8324-3802c176bf46";

const mockDocument: DocumentResource = {
  id: DOC_ID,
  organization_id: ORG_ID,
  course_id: COURSE_ID,
  owner_user_id: "user-123",
  original_name: "beta-lactams.pdf",
  mime_type: "application/pdf",
  size_bytes: 1024 * 120,
  sha256: "abc123sha",
  status: "extracted",
  error_code: null,
  retry_count: 0,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}>
      <DocumentStatusCard
        document={mockDocument}
        organizationId={ORG_ID}
        courseId={COURSE_ID}
      />
    </QueryClientProvider>,
  );
}

describe("DocumentStatusCard — Mind Map 4 lifecycle states", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. completed: shows clickable view-document-mind-map-btn and opens readOnly modal", async () => {
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.includes("/content-status")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "r1",
            document_id: DOC_ID,
            course_id: COURSE_ID,
            lesson: { generated: true, count: 3 },
            flashcards: { generated: false, count: 0 },
            exam: { generated: false, count: 0 },
            review_summary: { generated: false, count: 0 },
            mind_map: { generated: true, count: 1 },
            can_generate: true,
            all_generated: false,
          }),
        };
      }
      if (u.includes("/mind-map")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "mm1",
            has_mind_map: true,
            mind_map: {
              id: "gc-mm-1",
              document_id: DOC_ID,
              course_id: COURSE_ID,
              status: "completed",
              title: "بتالاکتام‌ها",
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              aiBase: {
                rootNodeId: "root",
                generatedAt: new Date().toISOString(),
                model: "test",
                nodes: {
                  root: { id: "root", parentId: null, title: "بتالاکتام‌ها", nodeRole: "category", category: "general", childrenIds: [], order: 0 },
                },
              },
            },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ request_id: "s1", status: { ...mockDocument, page_count: 4, chunk_count: 8 } }),
      };
    });

    renderCard();

    const btn = await screen.findByTestId("view-document-mind-map-btn");
    expect(btn).toBeDefined();
    expect(screen.getByTestId("pipeline-stage-mind_map").getAttribute("data-status")).toBe("completed");

    fireEvent.click(btn);
    const canvas = await screen.findByTestId("mocked-mind-map-canvas");
    expect(canvas.getAttribute("data-readonly")).toBe("true");
  });

  it("2. processing: shows processing status without view button", async () => {
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.includes("/content-status")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "r2",
            document_id: DOC_ID,
            course_id: COURSE_ID,
            lesson: { generated: false, count: 0 },
            flashcards: { generated: false, count: 0 },
            exam: { generated: false, count: 0 },
            review_summary: { generated: false, count: 0 },
            mind_map: { generated: false, count: 0 },
            can_generate: true,
            all_generated: false,
            active_job_id: "job-mm-1",
            latest_job: { job_id: "job-mm-1", status: "running", types: ["mind_map"], created_at: new Date().toISOString() },
          }),
        };
      }
      if (u.includes("jobs/job-mm-1")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "j1",
            job: {
              id: "job-mm-1",
              document_id: DOC_ID,
              organization_id: ORG_ID,
              course_id: COURSE_ID,
              status: "running",
              type: "mind_map",
              types: ["mind_map"],
              progress: { currentStage: "mind_map", completed: 0, total: 1, percentage: 25 },
            },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ request_id: "s2", status: { ...mockDocument, page_count: 4, chunk_count: 8 } }),
      };
    });

    renderCard();

    const stage = await screen.findByTestId("pipeline-stage-mind_map");
    await waitFor(() => {
      expect(stage.getAttribute("data-status")).toBe("processing");
    });
    expect(screen.queryByTestId("view-document-mind-map-btn")).toBeNull();
  });

  it("3. failed: preserves failed state and retry button without view button", async () => {
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.includes("/content-status")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "r3",
            document_id: DOC_ID,
            course_id: COURSE_ID,
            lesson: { generated: false, count: 0 },
            flashcards: { generated: false, count: 0 },
            exam: { generated: false, count: 0 },
            review_summary: { generated: false, count: 0 },
            mind_map: { generated: false, count: 0 },
            can_generate: true,
            all_generated: false,
            active_job_id: "job-mm-fail",
            latest_job: { job_id: "job-mm-fail", status: "failed", types: ["mind_map"], created_at: new Date().toISOString() },
          }),
        };
      }
      if (u.includes("jobs/job-mm-fail")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "j2",
            job: {
              id: "job-mm-fail",
              document_id: DOC_ID,
              organization_id: ORG_ID,
              course_id: COURSE_ID,
              status: "failed",
              type: "mind_map",
              types: ["mind_map"],
            },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ request_id: "s3", status: { ...mockDocument, page_count: 4, chunk_count: 8 } }),
      };
    });

    renderCard();

    const stage = await screen.findByTestId("pipeline-stage-mind_map");
    await waitFor(() => {
      expect(stage.getAttribute("data-status")).toBe("failed");
    });
    expect(screen.queryByTestId("view-document-mind-map-btn")).toBeNull();
    expect(within(stage).getByText("تلاش مجدد")).toBeDefined();
  });

  it("4. not generated: preserves neutral badge without view button", async () => {
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.includes("/content-status")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "r4",
            document_id: DOC_ID,
            course_id: COURSE_ID,
            lesson: { generated: false, count: 0 },
            flashcards: { generated: false, count: 0 },
            exam: { generated: false, count: 0 },
            review_summary: { generated: false, count: 0 },
            mind_map: { generated: false, count: 0 },
            can_generate: true,
            all_generated: false,
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ request_id: "s4", status: { ...mockDocument, page_count: 4, chunk_count: 8 } }),
      };
    });

    renderCard();

    await waitFor(() => {
      expect(screen.getByText("نقشه ذهنی")).toBeDefined();
    });
    expect(screen.queryByTestId("view-document-mind-map-btn")).toBeNull();
    expect(screen.queryByTestId("pipeline-stage-mind_map")).toBeNull();
  });
});
