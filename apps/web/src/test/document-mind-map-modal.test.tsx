import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DocumentMindMapModal } from "../components/documents/DocumentMindMapModal.js";

const mockGetDocumentMindMap = vi.fn();

vi.mock("../lib/api/generation.js", () => ({
  createGenerationApi: () => ({
    getDocumentMindMap: mockGetDocumentMindMap,
  }),
}));

vi.mock("../components/mindmap/MindMapCanvas.js", () => ({
  MindMapCanvas: ({ chapterTitle }: { chapterTitle?: string }) => (
    <div data-testid="mocked-mind-map-canvas">{chapterTitle}</div>
  ),
}));

describe("DocumentMindMapModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders MindMapCanvas with document mind map data without requiring Course or Module", async () => {
    mockGetDocumentMindMap.mockResolvedValueOnce({
      request_id: "req-1",
      has_mind_map: true,
      mind_map: {
        id: "gc-mm-1",
        document_id: "doc-1",
        course_id: null,
        status: "draft",
        title: "آنتی‌بیوتیک‌ها",
        model: "gemini-3.5-flash-lite",
        prompt_version: "2.0-doc-skeleton",
        token_usage: { input_tokens: 1000, output_tokens: 400 },
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        aiBase: {
          rootNodeId: "root",
          generatedAt: new Date().toISOString(),
          model: "gemini-3.5-flash-lite",
          nodes: {
            root: {
              id: "root",
              parentId: null,
              title: "آنتی‌بیوتیک‌ها",
              nodeRole: "category",
              category: "general",
              childrenIds: [],
              order: 0,
            },
          },
        },
      },
    });

    const onClose = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <DocumentMindMapModal
          isOpen={true}
          onClose={onClose}
          organizationId="org-1"
          documentId="doc-1"
          documentName="antibiotics.pdf"
        />
      </QueryClientProvider>,
    );

    const canvas = await screen.findByTestId("mocked-mind-map-canvas");
    expect(canvas.textContent).toBe("آنتی‌بیوتیک‌ها");
    expect(mockGetDocumentMindMap).toHaveBeenCalledWith("org-1", "doc-1", undefined);

    fireEvent.click(screen.getByTestId("close-document-mind-map"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
