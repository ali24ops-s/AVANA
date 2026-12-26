import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CourseDocumentsView } from "../components/documents/CourseDocumentsView.js";
import type { DocumentResource } from "@avana/contracts";

const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

describe("CourseDocumentsView effective organizationId for document content-status", () => {
  const officialOrgId = "b4a0b464-16db-4087-92b7-163a1e6f6776";
  const personalOrgId = "11111111-1111-1111-1111-111111111111";
  const otherOrgId = "22222222-2222-2222-2222-222222222222";
  const courseId = "b34316ac-ad13-4025-a75b-5c0d400455f1";
  const docId = "6d538252-c927-4417-bb30-d40b73f045db";

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  function makeDocument(orgId: string): DocumentResource {
    return {
      id: docId,
      organization_id: orgId,
      course_id: courseId,
      owner_user_id: "00000000-0000-0000-0000-000000000099",
      original_name: "Respiratory Tract Infections.PDF",
      mime_type: "application/pdf",
      size_bytes: 204800,
      sha256: "abc123",
      status: "extracted",
      error_code: null,
      retry_count: 0,
      quality_score: 95,
      quality_level: "good",
      quality_report: null,
      quality_analyzed_at: "2026-12-01T00:00:00.000Z",
      created_at: "2026-12-01T00:00:00.000Z",
      updated_at: "2026-12-01T00:00:00.000Z",
    };
  }

  it("uses doc.organization_id (AVANA OFFICIAL) for content-status and opens AvanaPackExportModal without 404", async () => {
    const requestedStatusUrls: string[] = [];

    global.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);

      if (url.includes("/source-packs")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ request_id: "req-packs", items: [] }),
        };
      }

      if (url.includes("/content-status")) {
        requestedStatusUrls.push(url);
        if (url.includes(`/v1/organizations/${officialOrgId}/`)) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              request_id: "req-status",
              document_id: docId,
              course_id: courseId,
              lesson: { generated: true, count: 2 },
              flashcards: { generated: true, count: 5 },
              exam: { generated: false, count: 0 },
              review_summary: { generated: false, count: 0 },
              mind_map: { generated: false, count: 0 },
              can_generate: true,
              all_generated: false,
            }),
          };
        }
        return {
          ok: false,
          status: 404,
          json: async () => ({ code: "not_found", message: "Document not found" }),
        };
      }

      if (url.includes(`/documents/${docId}/status`)) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "req-doc-status",
            status: { page_count: 10, chunk_count: 24 },
          }),
        };
      }

      if (url.includes("/documents")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "req-docs",
            items: [makeDocument(officialOrgId)],
          }),
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({ request_id: "req-default", items: [] }),
      };
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <CourseDocumentsView
          organizationId={personalOrgId}
          courseId={courseId}
        />
      </QueryClientProvider>,
    );

    const exportButton = await screen.findByTestId("avana-pack-export-button");
    fireEvent.click(exportButton);

    await waitFor(() => {
      expect(screen.getByTestId("avana-pack-modal")).toBeDefined();
      expect(screen.getByTestId("avana-pack-selector-panel")).toBeDefined();
    });

    expect(screen.queryByTestId("avana-pack-status-error")).toBeNull();
    expect(requestedStatusUrls.length).toBeGreaterThan(0);
    expect(
      requestedStatusUrls.every((url) =>
        url.includes(`/v1/organizations/${officialOrgId}/courses/${courseId}/documents/${docId}/content-status`),
      ),
    ).toBe(true);
  });

  it("targets the foreign course's own organization_id instead of a mismatched prop organizationId", async () => {
    const requestedStatusUrls: string[] = [];

    global.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);

      if (url.includes("/source-packs")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ request_id: "req-packs", items: [] }),
        };
      }

      if (url.includes("/content-status")) {
        requestedStatusUrls.push(url);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "req-status",
            document_id: docId,
            course_id: courseId,
            lesson: { generated: false, count: 0 },
            flashcards: { generated: false, count: 0 },
            exam: { generated: false, count: 0 },
            can_generate: true,
            all_generated: false,
          }),
        };
      }

      if (url.includes("/documents")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            request_id: "req-docs",
            items: [makeDocument(otherOrgId)],
          }),
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({ request_id: "req-default", items: [] }),
      };
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <CourseDocumentsView
          organizationId={personalOrgId}
          courseId={courseId}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(requestedStatusUrls.length).toBeGreaterThan(0);
    });

    expect(
      requestedStatusUrls.every((url) =>
        url.includes(`/v1/organizations/${otherOrgId}/courses/${courseId}/documents/${docId}/content-status`),
      ),
    ).toBe(true);
    expect(
      requestedStatusUrls.some((url) => url.includes(`/v1/organizations/${personalOrgId}/`)),
    ).toBe(false);
  });

  it("does not fire listDocuments or sourcePacks requests when organizationId is empty", async () => {
    const fetchSpy = vi.fn();
    global.fetch = fetchSpy;

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <CourseDocumentsView organizationId="" courseId={courseId} />
      </QueryClientProvider>,
    );

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
