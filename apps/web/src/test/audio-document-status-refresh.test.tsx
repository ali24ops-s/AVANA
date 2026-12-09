/**
 * UI Tests for Audio Document Extraction & Generation Status Separation after Refresh.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DocumentStatusCard } from "../components/documents/DocumentStatusCard.js";
import type { DocumentResource } from "@avana/contracts";

vi.mock("../providers/AuthProvider.js", () => ({
  useAuth: () => ({
    user: { id: "user-1", email: "admin@avana.ir", role: "organization_admin" },
    memberships: [
      {
        organization_id: "00000000-0000-0000-0000-000000000001",
        role: "organization_admin",
      },
    ],
    isAuthenticated: true,
  }),
}));

const { mockGetDocumentStatus, mockGetDocumentContentStatus } = vi.hoisted(() => ({
  mockGetDocumentStatus: vi.fn(),
  mockGetDocumentContentStatus: vi.fn(),
}));

vi.mock("../lib/api/documents.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api/documents.js")>();
  return {
    ...actual,
    createDocumentsApi: () => ({
      getDocumentStatus: mockGetDocumentStatus,
      triggerExtraction: vi.fn(),
      deleteDocument: vi.fn(),
    }),
  };
});

vi.mock("../lib/api/generation.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api/generation.js")>();
  return {
    ...actual,
    createGenerationApi: () => ({
      getDocumentContentStatus: mockGetDocumentContentStatus,
      triggerGeneration: vi.fn(),
      getJobStatus: vi.fn(),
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

const baseAudioDoc: DocumentResource = {
  id: "doc-audio-1",
  organization_id: "00000000-0000-0000-0000-000000000001",
  course_id: "course-1",
  owner_user_id: "user-1",
  original_name: "lecture.m4a",
  mime_type: "audio/x-m4a",
  size_bytes: 19959368,
  sha256: "a".repeat(64),
  status: "extracted",
  error_code: null,
  retry_count: 0,
  quality_score: 90,
  quality_level: "high",
  quality_report: null,
  quality_analyzed_at: "2026-12-09T10:00:00.000Z",
  created_at: "2026-12-09T09:50:00.000Z",
  updated_at: "2026-12-09T10:00:00.000Z",
};

describe("DocumentStatusCard after Refresh when extraction succeeded and generation failed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows extracted status and generation retry without showing extraction error or re-extract button", async () => {
    mockGetDocumentStatus.mockResolvedValue({
      request_id: "req-1",
      status: {
        document_id: baseAudioDoc.id,
        organization_id: baseAudioDoc.organization_id,
        status: "extracted",
        page_count: 115,
        chunk_count: 115,
        error_code: null,
        retry_count: 0,
        updated_at: "2026-12-09T10:00:00.000Z",
      },
    });
    mockGetDocumentContentStatus.mockResolvedValue({
      request_id: "req-2",
      all_generated: false,
      lesson: { generated: false },
      flashcards: { generated: false },
      exam: { generated: false },
      review_summary: { generated: false },
      latest_job: {
        id: "job-failed-1",
        status: "failed",
        type: "lesson",
        error_message: "خطا در ارتباط با سرویس هوش مصنوعی",
      },
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <MemoryRouter>
          <DocumentStatusCard
            document={baseAudioDoc}
            organizationId={baseAudioDoc.organization_id}
            courseId="course-1"
            canGenerate={true}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("استخراج‌شده و آماده")).toBeTruthy();
      expect(screen.getByText("تلاش مجدد")).toBeTruthy();
    });

    expect(screen.queryByText("تلاش مجدد استخراج")).toBeNull();
    expect(screen.queryByText("شروع تبدیل صوت به متن")).toBeNull();
    expect(screen.getByText("تولید هوشمند محتوای آموزشی")).toBeTruthy();
  });

  it("recovers gracefully even if legacy document.status is failed when valid chunks exist", async () => {
    mockGetDocumentStatus.mockResolvedValue({
      request_id: "req-1",
      status: {
        document_id: baseAudioDoc.id,
        organization_id: baseAudioDoc.organization_id,
        status: "failed",
        page_count: 115,
        chunk_count: 115,
        error_code: "service_unavailable",
        retry_count: 1,
        updated_at: "2026-12-09T10:00:00.000Z",
      },
    });
    mockGetDocumentContentStatus.mockResolvedValue({
      request_id: "req-2",
      all_generated: false,
      lesson: { generated: false },
      flashcards: { generated: false },
      exam: { generated: false },
      review_summary: { generated: false },
      latest_job: {
        id: "job-failed-2",
        status: "failed",
        type: "lesson",
        error_message: "خطا در تولید درس",
      },
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <MemoryRouter>
          <DocumentStatusCard
            document={{ ...baseAudioDoc, status: "failed", error_code: "service_unavailable" }}
            organizationId={baseAudioDoc.organization_id}
            courseId="course-1"
            canGenerate={true}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("استخراج‌شده و آماده")).toBeTruthy();
    });

    expect(screen.queryByText("تلاش مجدد استخراج")).toBeNull();
    expect(screen.queryByText("شروع تبدیل صوت به متن")).toBeNull();
    expect(screen.getByText("تولید هوشمند محتوای آموزشی")).toBeTruthy();
  });
});
