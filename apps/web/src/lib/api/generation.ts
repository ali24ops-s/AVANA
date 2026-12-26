/**
 * AI Content Generation API calls using typed client and contract types.
 *
 * All types come from @avana/contracts — no manual duplication.
 */

import type {
  GeneratedContentListResponse,
  GeneratedContentResponse,
  GenerateContentRequest,
  MultiSourceGenerationRequest,
} from "@avana/contracts";
import type { ApiClient } from "./client.js";

export type GenerationProgress = {
  total: number;
  completed: number;
  failed: number;
  pending: number;
  status: "queued" | "running" | "partial" | "succeeded" | "failed";
  currentStage?: "planning" | "lesson" | "flashcard" | "quiz" | "review_summary" | "mind_map";
  currentChunkKey?: string;
};

export type DocumentGenerationProgressResource = {
  status: "idle" | "queued" | "planning" | "generating" | "reviewing" | "stopping" | "stopped" | "deleting" | "completed" | "failed";
  stage: "analysis" | "planning" | "lesson" | "flashcard" | "quiz" | "summary" | "review" | "publishing" | null;
  stageLabel: string | null;
  progress: {
    current: number;
    total: number;
    percentage: number;
  } | null;
  stageStartedAt: string | null;
  lastActivityAt: string | null;
  error: string | null;
};

export type ActiveGenerationItem = {
  documentId: string;
  documentName: string;
  courseId: string | null;
  organizationId?: string;
  status: "idle" | "queued" | "planning" | "generating" | "reviewing" | "stopping" | "stopped" | "deleting" | "completed" | "failed";
  stage: "analysis" | "planning" | "lesson" | "flashcard" | "quiz" | "summary" | "review" | "publishing" | null;
  stageLabel: string | null;
  progress: {
    current: number;
    total: number;
    percentage: number;
  } | null;
  stageStartedAt: string | null;
  lastActivityAt: string | null;
  error: string | null;
  updatedAt: string;
  latestJobId?: string | null;
  requestedTypes?: ("lesson" | "flashcard" | "quiz" | "review_summary" | "mind_map")[];
  questionPatternId?: string | null;
  questionPatternVersion?: number | null;
};

export type DocumentContentStatus = {
  generated: boolean;
  count: number;
  accepted?: boolean;
};

export type DocumentContentStatusResponse = {
  request_id: string;
  document_id: string;
  course_id: string | null;
  requested_types?: ("lesson" | "flashcard" | "quiz" | "review_summary" | "mind_map")[];
  active_job_id?: string | null;
  latest_job?: {
    id: string;
    status: string;
    type: string;
    error_message?: string | null;
    started_at?: string | null;
    created_at: string;
    completed_at?: string | null;
  } | null;
  lesson: DocumentContentStatus;
  flashcards: DocumentContentStatus;
  exam: DocumentContentStatus;
  review_summary?: DocumentContentStatus;
  mind_map?: DocumentContentStatus;
  progress?: GenerationProgress;
  generationProgress?: DocumentGenerationProgressResource;
  can_generate: boolean;
  all_generated: boolean;
  has_publishable_content?: boolean;
};

export type GenerateContentOptions = GenerateContentRequest & {
  lesson?: boolean;
  flashcards?: boolean;
  exam?: boolean;
  review_summary?: boolean;
  mind_map?: boolean;
  force?: boolean;
  question_pattern_id?: string | null;
  question_pattern_version?: number | null;
  question_pattern_ids?: string[] | null;
};

export type GenerationJobResource = {
  id: string;
  organization_id: string;
  document_id: string;
  course_id: string;
  type: string;
  types?: string[];
  status: "queued" | "running" | "succeeded" | "failed";
  attempts: number;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
  progress?: GenerationProgress;
};

export type GenerationJobResponse = {
  request_id: string;
  job: GenerationJobResource;
};

export type TriggerGenerationResponse = {
  request_id: string;
  job_id: string;
  status: string;
};

export type GenerationCostEstimateResponse = {
  request_id: string;
  estimated_price_toman: number;
  formatted_price: string;
  currency: string;
  disclaimer: string;
};

export function createGenerationApi(client: ApiClient) {
  return {
    /**
     * POST /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/estimate-cost
     * Returns pre-generation cost estimate in Toman based on selected content types.
     */
    estimateGenerationCost(
      organizationId: string,
      documentId: string,
      courseId?: string | null,
      data?: { types?: string[]; lesson?: boolean; flashcards?: boolean; exam?: boolean; review_summary?: boolean; mind_map?: boolean },
    ): Promise<GenerationCostEstimateResponse> {
      const url = courseId
        ? `/v1/organizations/${organizationId}/courses/${courseId}/documents/${documentId}/estimate-cost`
        : `/v1/organizations/${organizationId}/documents/${documentId}/estimate-cost`;
      return client.post<GenerationCostEstimateResponse>(url, data ?? {});
    },
    /**
     * GET /v1/organizations/:organizationId/documents/:documentId/mind-map
     * Reads the latest document-level mind_map directly from generated_contents
     * without requiring a Course or Module.
     */
    getDocumentMindMap(
      organizationId: string,
      documentId: string,
      courseId?: string | null,
    ): Promise<{
      request_id: string;
      has_mind_map: boolean;
      mind_map: {
        id: string;
        document_id: string;
        course_id: string | null;
        status: string;
        title: string;
        aiBase: import("@avana/contracts").MindMapAiBase | null;
        model: string | null;
        prompt_version: string | null;
        token_usage: { input_tokens: number; output_tokens: number };
        created_at: string;
        updated_at: string;
      } | null;
    }> {
      const url = courseId
        ? `/v1/organizations/${organizationId}/courses/${courseId}/documents/${documentId}/mind-map`
        : `/v1/organizations/${organizationId}/documents/${documentId}/mind-map`;
      return client.get(url);
    },
    /**
     * GET /v1/organizations/:organizationId/documents/:documentId/content-status
     * Returns true DB status for lesson, flashcards, exam, and review summary.
     */
    getDocumentContentStatus(
      organizationId: string,
      documentId: string,
      courseId?: string | null,
    ): Promise<DocumentContentStatusResponse> {
      const url = courseId
        ? `/v1/organizations/${organizationId}/courses/${courseId}/documents/${documentId}/content-status`
        : `/v1/organizations/${organizationId}/documents/${documentId}/content-status`;
      return client.get<DocumentContentStatusResponse>(url);
    },

    /**
     * POST /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generate
     * Starts async content generation job (returns 202 with job_id).
     */
    triggerGeneration(
      organizationId: string,
      courseId: string,
      documentId: string,
      data?: GenerateContentOptions,
    ): Promise<TriggerGenerationResponse> {
      return client.post<TriggerGenerationResponse>(
        `/v1/organizations/${organizationId}/courses/${courseId}/documents/${documentId}/generate`,
        data ?? {},
      );
    },

    /**
     * POST /v1/organizations/:organizationId/courses/:courseId/generate
     * Starts async multi-source content generation job (returns 202 with job_id).
     */
    triggerMultiSourceGeneration(
      organizationId: string,
      courseId: string,
      data: MultiSourceGenerationRequest,
    ): Promise<TriggerGenerationResponse> {
      return client.post<TriggerGenerationResponse>(
        `/v1/organizations/${organizationId}/courses/${courseId}/generate`,
        data,
      );
    },

    /**
     * POST /v1/organizations/:organizationId/courses/:courseId/estimate-cost
     * Estimates cost for multi-source generation.
     */
    estimateMultiSourceCost(
      organizationId: string,
      courseId: string,
      data: MultiSourceGenerationRequest,
    ): Promise<{ request_id: string; estimate: unknown }> {
      return client.post<{ request_id: string; estimate: unknown }>(
        `/v1/organizations/${organizationId}/courses/${courseId}/estimate-cost`,
        data,
      );
    },

    /**
     * GET /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generate/jobs/:jobId
     * GET /v1/organizations/:organizationId/documents/:documentId/generate/jobs/:jobId
     * Polls status of a generation job.
     */
    getGenerationJob(
      organizationId: string,
      courseId: string | null | undefined,
      documentId: string,
      jobId: string,
    ): Promise<GenerationJobResponse> {
      const url =
        courseId && courseId.trim().length > 0
          ? `/v1/organizations/${organizationId}/courses/${courseId.trim()}/documents/${documentId}/generate/jobs/${jobId}`
          : `/v1/organizations/${organizationId}/documents/${documentId}/generate/jobs/${jobId}`;
      return client.get<GenerationJobResponse>(url);
    },

    /**
     * GET /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generated
     * Lists generated content drafts for a document with optional pagination and filters.
     */
    listGeneratedContent(
      organizationId: string,
      courseId: string,
      documentId: string,
      options?: { page?: number; limit?: number; type?: string },
    ): Promise<GeneratedContentListResponse> {
      const params = new URLSearchParams();
      if (options?.page) params.set("page", String(options.page));
      if (options?.limit) params.set("limit", String(options.limit));
      if (options?.type) params.set("type", options.type);
      const qs = params.toString();
      return client.get<GeneratedContentListResponse>(
        `/v1/organizations/${organizationId}/courses/${courseId}/documents/${documentId}/generated${qs ? `?${qs}` : ""}`,
      );
    },

    /**
     * GET /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generated/:contentId
     * Gets a single generated content with citations.
     */
    getGeneratedContent(
      organizationId: string,
      courseId: string,
      documentId: string,
      contentId: string,
    ): Promise<GeneratedContentResponse> {
      return client.get<GeneratedContentResponse>(
        `/v1/organizations/${organizationId}/courses/${courseId}/documents/${documentId}/generated/${contentId}`,
      );
    },

    /**
     * GET /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/review-summary
     * Gets the generated Review Summary for a document.
     */
    getReviewSummary(
      organizationId: string,
      documentId: string,
      courseId?: string | null,
    ): Promise<{ request_id: string; content: GeneratedContentResponse["content"] | null }> {
      const url = courseId
        ? `/v1/organizations/${organizationId}/courses/${courseId}/documents/${documentId}/review-summary`
        : `/v1/organizations/${organizationId}/documents/${documentId}/review-summary`;
      return client.get<{ request_id: string; content: GeneratedContentResponse["content"] | null }>(url);
    },

    /**
     * POST /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/review-summary
     * Generates or fetches the Review Summary for a document.
     */
    triggerReviewSummary(
      organizationId: string,
      documentId: string,
      courseId?: string | null,
      options?: { prompt_version?: string; force?: boolean },
    ): Promise<{ request_id: string; content: GeneratedContentResponse["content"] }> {
      const url = courseId
        ? `/v1/organizations/${organizationId}/courses/${courseId}/documents/${documentId}/review-summary`
        : `/v1/organizations/${organizationId}/documents/${documentId}/review-summary`;
      return client.post<{ request_id: string; content: GeneratedContentResponse["content"] }>(
        url,
        options ?? {},
      );
    },

    /**
     * GET /v1/organizations/:organizationId/generation/active
     * GET /v1/generation/active
     * Returns all active generation progress items for the authenticated user/org.
     */
    getActiveGenerations(
      organizationId?: string,
      courseId?: string | null,
    ): Promise<{ request_id: string; items: ActiveGenerationItem[] }> {
      const url = organizationId && organizationId.trim().length > 0
        ? (courseId && courseId.trim().length > 0
          ? `/v1/organizations/${organizationId.trim()}/courses/${courseId.trim()}/generation/active`
          : `/v1/organizations/${organizationId.trim()}/generation/active`)
        : `/v1/generation/active`;
      return client.get<{ request_id: string; items: ActiveGenerationItem[] }>(url);
    },

    /**
     * GET /v1/organizations/:organizationId/documents/:documentId/progress
     * Returns canonical generation progress for a single document.
     */
    getDocumentGenerationProgress(
      organizationId: string,
      documentId: string,
      courseId?: string | null,
    ): Promise<{
      request_id: string;
      document_id: string;
      document_name: string;
      course_id: string | null;
      generationProgress: DocumentGenerationProgressResource;
    }> {
      const url = courseId
        ? `/v1/organizations/${organizationId}/courses/${courseId}/documents/${documentId}/progress`
        : `/v1/organizations/${organizationId}/documents/${documentId}/progress`;
      return client.get<{
        request_id: string;
        document_id: string;
        document_name: string;
        course_id: string | null;
        generationProgress: DocumentGenerationProgressResource;
      }>(url);
    },

    /**
     * POST /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generation/stop
     * POST /v1/organizations/:organizationId/documents/:documentId/generation/stop
     * Stops running or queued generation for a document.
     */
    stopGeneration(
      organizationId: string,
      documentId: string,
      courseId?: string | null,
    ): Promise<{
      request_id: string;
      status: "stopped" | "stopping";
      previous_status?: string;
      job_id?: string;
    }> {
      const url = courseId
        ? `/v1/organizations/${organizationId}/courses/${courseId}/documents/${documentId}/generation/stop`
        : `/v1/organizations/${organizationId}/documents/${documentId}/generation/stop`;
      return client.post(url, {});
    },

    /**
     * POST /v1/organizations/:organizationId/generation/:jobId/stop
     * Stops a specific generation job.
     */
    stopGenerationJob(
      organizationId: string,
      jobId: string,
    ): Promise<{
      request_id: string;
      status: "stopped" | "stopping";
      previous_status?: string;
      job_id?: string;
    }> {
      return client.post(`/v1/organizations/${organizationId}/generation/${jobId}/stop`, {});
    },

    /**
     * DELETE /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/generation
     * DELETE /v1/organizations/:organizationId/documents/:documentId/generation
     * Safely deletes generation process and unaccepted drafts for a document.
     */
    deleteGeneration(
      organizationId: string,
      documentId: string,
      courseId?: string | null,
    ): Promise<{
      request_id: string;
      status: "deleted";
    }> {
      const url = courseId
        ? `/v1/organizations/${organizationId}/courses/${courseId}/documents/${documentId}/generation`
        : `/v1/organizations/${organizationId}/documents/${documentId}/generation`;
      return client.delete(url);
    },

    /**
     * DELETE /v1/organizations/:organizationId/generation/:jobId
     * Safely deletes a specific generation job and cleans up transient chunks.
     */
    deleteGenerationJob(
      organizationId: string,
      jobId: string,
    ): Promise<{
      request_id: string;
      status: "deleted";
      previous_status?: string;
      job_id?: string;
    }> {
      return client.delete(`/v1/organizations/${organizationId}/generation/${jobId}`);
    },

    /**
     * POST /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/pack/export
     * POST /v1/organizations/:organizationId/documents/:documentId/pack/export
     * Downloads a standalone offline HTML AVANA Pack (Standard Pack).
     */
    exportAvanaPack(
      organizationId: string,
      documentId: string,
      courseId?: string | null,
      types?: Array<"lesson" | "flashcard" | "quiz" | "review_summary" | "mind_map">,
    ) {
      const url = courseId
        ? `/v1/organizations/${organizationId}/courses/${courseId}/documents/${documentId}/pack/export`
        : `/v1/organizations/${organizationId}/documents/${documentId}/pack/export`;
      return client.postBlob(url, types && types.length > 0 ? { types } : {});
    },

    /**
     * POST /v1/organizations/:organizationId/courses/:courseId/documents/:documentId/pack/export-protected
     * POST /v1/organizations/:organizationId/documents/:documentId/pack/export-protected
     * Issues a Protected Pack license, encrypts the pack with the provided password,
     * and downloads the protected HTML file.
     */
    async exportProtectedAvanaPack(
      organizationId: string,
      documentId: string,
      params: {
        courseId?: string | null;
        types?: Array<"lesson" | "flashcard" | "quiz" | "review_summary" | "mind_map">;
        password?: string;
        claimMode?: "assigned" | "first_claim";
        ownerUserId?: string;
        idempotencyKey?: string;
      },
    ) {
      const url = params.courseId
        ? `/v1/organizations/${organizationId}/courses/${params.courseId}/documents/${documentId}/pack/export-protected`
        : `/v1/organizations/${organizationId}/documents/${documentId}/pack/export-protected`;
      const controller =
        typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller
        ? setTimeout(() => {
            controller.abort(new DOMException("Request timeout", "TimeoutError"));
          }, 60_000)
        : null;
      try {
        return await client.postBlob(
          url,
          {
            ...(params.types && params.types.length > 0
              ? { types: params.types }
              : {}),
            ...(params.password ? { password: params.password } : {}),
            ...(params.claimMode ? { claimMode: params.claimMode } : {}),
            ...(params.ownerUserId ? { ownerUserId: params.ownerUserId } : {}),
            ...(params.idempotencyKey
              ? { idempotencyKey: params.idempotencyKey }
              : {}),
          },
          {
            signal: controller?.signal,
            headers: params.idempotencyKey
              ? { "x-idempotency-key": params.idempotencyKey }
              : undefined,
          },
        );
      } finally {
        if (timer) clearTimeout(timer);
      }
    },

    /**
     * POST /v1/organizations/:organizationId/documents/:documentId/pack/export-personal
     * Downloads a personal standalone offline HTML AVANA Pack (Standard Pack).
     */
    exportPersonalAvanaPack(
      organizationId: string,
      documentId: string,
      types?: Array<"lesson" | "flashcard" | "quiz" | "review_summary" | "mind_map">,
    ) {
      const url = `/v1/organizations/${organizationId}/documents/${documentId}/pack/export-personal`;
      return client.postBlob(url, types && types.length > 0 ? { types } : {});
    },

    /**
     * POST /v1/organizations/:organizationId/documents/:documentId/pack/export-personal-protected
     * Issues a personal Protected Pack license owned by the authenticated user
     * and downloads the encrypted HTML file. Never sends ownerUserId or claimMode.
     */
    async exportPersonalProtectedAvanaPack(
      organizationId: string,
      documentId: string,
      params: {
        types?: Array<"lesson" | "flashcard" | "quiz" | "review_summary" | "mind_map">;
        password?: string;
        idempotencyKey?: string;
      },
    ) {
      const url = `/v1/organizations/${organizationId}/documents/${documentId}/pack/export-personal-protected`;
      const controller =
        typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller
        ? setTimeout(() => {
            controller.abort(new DOMException("Request timeout", "TimeoutError"));
          }, 60_000)
        : null;
      try {
        return await client.postBlob(
          url,
          {
            ...(params.types && params.types.length > 0
              ? { types: params.types }
              : {}),
            ...(params.password ? { password: params.password } : {}),
            ...(params.idempotencyKey
              ? { idempotencyKey: params.idempotencyKey }
              : {}),
          },
          {
            signal: controller?.signal,
            headers: params.idempotencyKey
              ? { "x-idempotency-key": params.idempotencyKey }
              : undefined,
          },
        );
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
    /**
     * GET /v1/courses/:courseId/modules/:moduleId/pack/status
     * Returns published-only section availability for an official course module.
     */
    getOfficialModulePackStatus(courseId: string, moduleId: string): Promise<{
      request_id: string;
      course_id: string;
      module_id: string;
      module_title: string;
      sections: Record<
        "lesson" | "flashcard" | "quiz" | "review_summary" | "mind_map",
        { ready: boolean; count: number }
      >;
      available_sections: Array<
        "lesson" | "flashcard" | "quiz" | "review_summary" | "mind_map"
      >;
    }> {
      return client.get(`/v1/courses/${courseId}/modules/${moduleId}/pack/status`);
    },

    /**
     * POST /v1/courses/:courseId/modules/:moduleId/pack/export
     * Downloads a Standard offline HTML AVANA Pack (official content admins only).
     */
    exportOfficialModuleAvanaPack(
      courseId: string,
      moduleId: string,
      types?: Array<"lesson" | "flashcard" | "quiz" | "review_summary" | "mind_map">,
    ) {
      return client.postBlob(
        `/v1/courses/${courseId}/modules/${moduleId}/pack/export`,
        types && types.length > 0 ? { types } : {},
      );
    },

    /**
     * POST /v1/courses/:courseId/modules/:moduleId/pack/export-protected
     * Issues a Protected Pack license bound exclusively to the authenticated entitled student
     * and downloads the encrypted HTML file. Never sends ownerUserId or claimMode.
     */
    async exportOfficialModuleProtectedAvanaPack(
      courseId: string,
      moduleId: string,
      params: {
        types?: Array<"lesson" | "flashcard" | "quiz" | "review_summary" | "mind_map">;
        password?: string;
        idempotencyKey?: string;
      },
    ) {
      const url = `/v1/courses/${courseId}/modules/${moduleId}/pack/export-protected`;
      const controller =
        typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller
        ? setTimeout(() => {
            controller.abort(new DOMException("Request timeout", "TimeoutError"));
          }, 60_000)
        : null;
      try {
        return await client.postBlob(
          url,
          {
            ...(params.types && params.types.length > 0
              ? { types: params.types }
              : {}),
            ...(params.password ? { password: params.password } : {}),
            ...(params.idempotencyKey
              ? { idempotencyKey: params.idempotencyKey }
              : {}),
          },
          {
            signal: controller?.signal,
            headers: params.idempotencyKey
              ? { "x-idempotency-key": params.idempotencyKey }
              : undefined,
          },
        );
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  };
}

export type GenerationApi = ReturnType<typeof createGenerationApi>;

