/**
 * Study consumption & analytics API calls (PR6-7) using typed client and contract types.
 *
 * All types come from @avana/contracts — no manual duplication.
 */

import type {
  FlashcardListResponse,
  FlashcardReviewQueueResponse,
  SubmitFlashcardReviewRequest,
  SubmitFlashcardReviewResponse,
  QuizListResponse,
  QuizResponse,
  SubmitQuizAttemptRequest,
  SubmitQuizAttemptResponse,
  QuizAttemptResponse,
  StudyAnalyticsResponse,
  StudyRecommendationsResponse,
  FlashcardSummaryResponse,
  CreateFlashcardStudySessionRequest,
  CreateFlashcardStudySessionResponse,
  FlashcardStudySessionsListResponse,
  FlashcardStudySessionDetailResponse,
  UpdateFlashcardStudySessionProgressRequest,
  UpdateFlashcardStudySessionProgressResponse,
  DailyStudyPlanResponse,
  RegenerateDailyPlanRequest,
  UpdateStudyTaskStatusRequest,
  UpdateStudyTaskStatusResponse,
  StudyPlannerPreferencesResponse,
  UpdateStudyPlannerPreferencesRequest,
  WeeklyStudyOverviewResponse,
} from "@avana/contracts";
import type { ExamCoverageCourse, ActivityHeatmapSummary } from "@avana/domain";
import type { ApiClient } from "./client.js";

export function createStudyApi(client: ApiClient) {
  return {
    /**
     * POST /v1/organizations/:organizationId/study/flashcard-sessions
     * Creates a new persistent flashcard study session snapshot.
     */
    createFlashcardStudySession(
      organizationId: string,
      data: CreateFlashcardStudySessionRequest,
    ): Promise<CreateFlashcardStudySessionResponse> {
      return client.post<CreateFlashcardStudySessionResponse>(
        `/v1/organizations/${organizationId}/study/flashcard-sessions`,
        data,
      );
    },

    /**
     * GET /v1/organizations/:organizationId/study/flashcard-sessions
     * Lists active in-progress flashcard study sessions for the user.
     */
    getActiveFlashcardStudySessions(
      organizationId: string,
    ): Promise<FlashcardStudySessionsListResponse> {
      return client.get<FlashcardStudySessionsListResponse>(
        `/v1/organizations/${organizationId}/study/flashcard-sessions`,
      );
    },

    /**
     * GET /v1/organizations/:organizationId/study/flashcard-sessions/:sessionId
     * Gets a flashcard study session and its snapshotted card queue.
     */
    getFlashcardStudySession(
      organizationId: string,
      sessionId: string,
    ): Promise<FlashcardStudySessionDetailResponse> {
      return client.get<FlashcardStudySessionDetailResponse>(
        `/v1/organizations/${organizationId}/study/flashcard-sessions/${sessionId}`,
      );
    },

    /**
     * PATCH /v1/organizations/:organizationId/study/flashcard-sessions/:sessionId/progress
     * Updates session index and card progress.
     */
    updateFlashcardStudySessionProgress(
      organizationId: string,
      sessionId: string,
      data: UpdateFlashcardStudySessionProgressRequest,
    ): Promise<UpdateFlashcardStudySessionProgressResponse> {
      return client.patch<UpdateFlashcardStudySessionProgressResponse>(
        `/v1/organizations/${organizationId}/study/flashcard-sessions/${sessionId}/progress`,
        data,
      );
    },

    /**
     * POST /v1/organizations/:organizationId/study/flashcard-sessions/:sessionId/complete
     * Explicitly completes a study session.
     */
    completeFlashcardStudySession(
      organizationId: string,
      sessionId: string,
    ): Promise<UpdateFlashcardStudySessionProgressResponse> {
      return client.post<UpdateFlashcardStudySessionProgressResponse>(
        `/v1/organizations/${organizationId}/study/flashcard-sessions/${sessionId}/complete`,
        {},
      );
    },

    /**
     * POST /v1/organizations/:organizationId/study/flashcard-sessions/:sessionId/cancel
     * Cancels / abandons a study session (soft delete / status = cancelled).
     */
    cancelFlashcardStudySession(
      organizationId: string,
      sessionId: string,
    ): Promise<UpdateFlashcardStudySessionProgressResponse> {
      return client.post<UpdateFlashcardStudySessionProgressResponse>(
        `/v1/organizations/${organizationId}/study/flashcard-sessions/${sessionId}/cancel`,
        {},
      );
    },
    /**
     * GET /v1/organizations/:organizationId/courses/:courseId/flashcards
     * Lists all flashcards for a course along with the count of cards currently due.
     */
    listFlashcards(
      organizationId: string,
      courseId: string,
    ): Promise<FlashcardListResponse> {
      return client.get<FlashcardListResponse>(
        `/v1/organizations/${organizationId}/courses/${courseId}/flashcards`,
      );
    },

    /**
     * GET /v1/organizations/:organizationId/courses/:courseId/flashcards/review-queue
     * Lists due flashcards for spaced-repetition review.
     */
    getFlashcardReviewQueue(
      organizationId: string,
      courseId: string,
    ): Promise<FlashcardReviewQueueResponse> {
      return client.get<FlashcardReviewQueueResponse>(
        `/v1/organizations/${organizationId}/courses/${courseId}/flashcards/review-queue`,
      );
    },

    /**
     * GET /v1/organizations/:organizationId/study/flashcards/review-queue
     * Lists due flashcards for spaced-repetition review across multiple courses.
     */
    getMultiReviewQueue(
      organizationId: string,
      courseIds?: string[],
      documentIds?: string[],
    ): Promise<FlashcardReviewQueueResponse> {
      const params = new URLSearchParams();
      if (courseIds && courseIds.length > 0) params.set("courseIds", courseIds.join(","));
      if (documentIds && documentIds.length > 0) params.set("documentIds", documentIds.join(","));
      const qs = params.toString() ? `?${params.toString()}` : "";
      return client.get<FlashcardReviewQueueResponse>(
        `/v1/organizations/${organizationId}/study/flashcards/review-queue${qs}`,
      );
    },

    /**
     * GET /v1/organizations/:organizationId/study/flashcards/exam-queue
     * Lists prioritized flashcards for Exam Mode intensive review.
     */
    getExamQueue(
      organizationId: string,
      courseIds?: string[],
      limit?: number,
      documentIds?: string[],
    ): Promise<FlashcardReviewQueueResponse> {
      const params = new URLSearchParams();
      if (courseIds && courseIds.length > 0) params.set("courseIds", courseIds.join(","));
      if (documentIds && documentIds.length > 0) params.set("documentIds", documentIds.join(","));
      if (limit) params.set("limit", limit.toString());
      
      const qs = params.toString() ? `?${params.toString()}` : "";
      return client.get<FlashcardReviewQueueResponse>(
        `/v1/organizations/${organizationId}/study/flashcards/exam-queue${qs}`,
      );
    },

    /**
     * GET /v1/organizations/:organizationId/study/flashcards/custom-queue
     * Lists flashcards for Custom Study (weak, forgotten, overdue, review_ahead, new).
     */
    getCustomQueue(
      organizationId: string,
      mode: "weak" | "forgotten" | "overdue" | "review_ahead" | "new" | "due" | "learned",
      courseIds?: string[],
      limit?: number,
      aheadDays?: number,
      documentIds?: string[],
      onlyStudied?: boolean,
    ): Promise<FlashcardReviewQueueResponse> {
      const params = new URLSearchParams();
      params.set("mode", mode);
      if (courseIds && courseIds.length > 0) params.set("courseIds", courseIds.join(","));
      if (documentIds && documentIds.length > 0) params.set("documentIds", documentIds.join(","));
      if (limit) params.set("limit", limit.toString());
      if (aheadDays) params.set("aheadDays", aheadDays.toString());
      if (onlyStudied !== undefined) params.set("onlyStudied", String(onlyStudied));

      const qs = params.toString() ? `?${params.toString()}` : "";
      return client.get<FlashcardReviewQueueResponse>(
        `/v1/organizations/${organizationId}/study/flashcards/custom-queue${qs}`,
      );
    },

    /**
     * GET /v1/organizations/:organizationId/study/flashcard-summary
     * Gets a summary of all flashcards grouped by course.
     */
    getFlashcardSummary(
      organizationId: string,
      options?: { includeLessons?: boolean },
    ): Promise<FlashcardSummaryResponse> {
      const query =
        options?.includeLessons === false ? "?include_lessons=false" : "";
      return client.get<FlashcardSummaryResponse>(
        `/v1/organizations/${organizationId}/study/flashcard-summary${query}`,
      );
    },

    /**
     * POST /v1/organizations/:organizationId/courses/:courseId/flashcards/:flashcardId/review
     * Submits a flashcard review rating (again/hard/good/easy).
     */
    submitFlashcardReview(
      organizationId: string,
      courseId: string,
      flashcardId: string,
      data: SubmitFlashcardReviewRequest,
    ): Promise<SubmitFlashcardReviewResponse> {
      return client.post<SubmitFlashcardReviewResponse>(
        `/v1/organizations/${organizationId}/courses/${courseId}/flashcards/${flashcardId}/review`,
        data,
      );
    },

    /**
     * GET /v1/organizations/:organizationId/study/exams/topics
     * Gets available section and chapter tree hierarchy with question counts from DB.
     */
    getExamTopics(
      organizationId: string,
      options?: { format?: "courses" },
    ): Promise<{
      request_id: string;
      courses: Array<{
        courseId: string;
        courseTitle: string;
        hasAccess?: boolean;
        questionCount: number;
        easyCount: number;
        mediumCount: number;
        hardCount: number;
        modules: Array<{
          moduleId: string;
          moduleTitle: string;
          sortOrder?: number;
          questionCount: number;
          easyCount: number;
          mediumCount: number;
          hardCount: number;
        }>;
      }>;
      sections?: Array<{
        id: string;
        title: string;
        topic: string;
        questionCount: number;
        easyCount: number;
        mediumCount: number;
        hardCount: number;
        chapters: Array<{
          id: string;
          title: string;
          topic: string;
          questionCount: number;
          easyCount: number;
          mediumCount: number;
          hardCount: number;
        }>;
      }>;
      topics?: Array<{
        topic: string;
        titleFa: string;
        totalQuestions: number;
        easyCount: number;
        mediumCount: number;
        hardCount: number;
      }>;
    }> {
      const query = options?.format === "courses" ? "?format=courses" : "";
      return client.get(`/v1/organizations/${organizationId}/study/exams/topics${query}`);
    },

    /**
     * POST /v1/organizations/:organizationId/study/exams/start
     * Starts a new configured exam attempt, locking and snapshotting question IDs.
     */
    startExamAttempt(
      organizationId: string,
      data: {
        sections?: string[];
        chapters?: string[];
        topics?: string[];
        questionCount?: number;
        difficulty?: string;
      },
    ): Promise<{
      request_id: string;
      attemptId: string;
      topics: string[];
      difficulty: string;
      requestedCount: number;
      questions: Array<{
        id: string;
        quizId: string;
        question: string;
        topic?: string | null;
        difficulty?: string | null;
        questionType: string;
        choices: string[] | null;
        explanation?: string | null;
        lessonId?: string | null;
        lesson?: { id: string; title: string } | null;
        chapter?: { id: string; title: string } | null;
        course?: { id: string; title: string } | null;
      }>;
      coverage?: ExamCoverageCourse[];
      startedAt: string;
    }> {
      return client.post(`/v1/organizations/${organizationId}/study/exams/start`, data);
    },

    /**
     * GET /v1/organizations/:organizationId/study/exams/history
     * Retrieves recent exam and quiz attempts for the student.
     */
    getExamHistory(
      organizationId: string,
      limit?: number,
    ): Promise<{
      request_id: string;
      items: Array<{
        attemptId: string;
        quizId?: string | null;
        topic?: string | null;
        difficulty?: string | null;
        score: number;
        totalQuestions: number;
        correct: number;
        incorrect: number;
        unanswered: number;
        partial: number;
        status: string;
        isSpecialExam?: boolean;
        startedAt: string;
        completedAt?: string | null;
      }>;
    }> {
      const url = limit
        ? `/v1/organizations/${organizationId}/study/exams/history?limit=${limit}`
        : `/v1/organizations/${organizationId}/study/exams/history`;
      return client.get(url);
    },

    /**
     * DELETE /v1/organizations/:organizationId/study/exams/history/:attemptId
     * Removes an exam attempt from recent exams list (soft-hide).
     */
    removeExamAttemptFromHistory(
      organizationId: string,
      attemptId: string,
    ): Promise<{ request_id: string; success: boolean; attemptId: string }> {
      return client.delete(`/v1/organizations/${organizationId}/study/exams/history/${attemptId}`);
    },

    /**
     * GET /v1/organizations/:organizationId/study/exams/attempts/:attemptId
     * Gets a locked exam attempt and its questions.
     */
    getExamAttemptDetail(
      organizationId: string,
      attemptId: string,
    ): Promise<{
      request_id: string;
      attempt: {
        id: string;
        quizId?: string | null;
        userId: string;
        score: number;
        answers: Record<string, unknown>;
        questionIds?: string[] | null;
        topic?: string | null;
        difficulty?: string | null;
        metrics?: Record<string, unknown> | null;
        timeLimitMinutes?: number | null;
        status?: string;
        startedAt: string;
        completedAt?: string | null;
      };
      questions: Array<{
        id: string;
        quizId: string;
        question: string;
        topic?: string | null;
        difficulty?: string | null;
        questionType: string;
        choices: string[] | null;
        lessonId?: string | null;
        lesson?: { id: string; title: string } | null;
        chapter?: { id: string; title: string } | null;
        course?: { id: string; title: string } | null;
        keyPoint?: string | null;
        keyPoints?: string[] | null;
        correctAnswer?: unknown;
        explanation?: string | null;
      }>;
      coverage?: ExamCoverageCourse[];
      isCompleted: boolean;
      answers?: Record<string, unknown>;
      questionResults?: Record<string, {
        status: "correct" | "incorrect" | "unanswered" | "partial";
        scoreRatio: number;
        selectedValues: string[];
        correctValues: string[];
      }>;
      correct?: number;
      incorrect?: number;
      unanswered?: number;
      partial?: number;
    }> {
      return client.get(
        `/v1/organizations/${organizationId}/study/exams/attempts/${attemptId}`,
      );
    },

    /**
     * POST /v1/organizations/:organizationId/study/exams/attempts/:attemptId/answers
     * Saves user answers during an in-progress attempt for real-time persistence and refresh resilience.
     */
    saveExamAnswers(
      organizationId: string,
      attemptId: string,
      data: {
        answers?: Array<{
          questionId: string;
          answer: unknown;
          revision?: number;
          clientUpdatedAt?: string;
        }>;
        elapsedSeconds?: number;
      },
    ): Promise<{
      request_id: string;
      success: boolean;
      acknowledged?: Array<{ questionId: string; revision: number }>;
      answers: Record<string, unknown>;
      elapsedSeconds?: number;
    }> {
      return client.post(
        `/v1/organizations/${organizationId}/study/exams/attempts/${attemptId}/answers`,
        data,
      );
    },

    /**
     * POST /v1/organizations/:organizationId/study/exams/attempts/:attemptId/submit
     * Submits user answers for a configured exam attempt and returns evaluated result with explanations.
     */
    submitExamAttempt(
      organizationId: string,
      attemptId: string,
      data: {
        answers: Array<{ questionId: string; answer: unknown }>;
        elapsedSeconds?: number;
      },
    ): Promise<{
      request_id: string;
      attempt: {
        id: string;
        score: number;
        correct: number;
        total: number;
        answers: Record<string, unknown>;
        completedAt: string;
      };
      attemptId: string;
      score: number;
      correct: number;
      incorrect?: number;
      unanswered?: number;
      partial?: number;
      total: number;
      passed: boolean;
      answers?: Record<string, unknown>;
      questionResults?: Record<string, {
        status: "correct" | "incorrect" | "unanswered" | "partial";
        scoreRatio: number;
        selectedValues: string[];
        correctValues: string[];
      }>;
      questions?: Array<{
        id: string;
        question: string;
        choices: string[] | null;
        correctAnswer: unknown;
        explanation?: string | null;
      }>;
    }> {
      return client.post(
        `/v1/organizations/${organizationId}/study/exams/attempts/${attemptId}/submit`,
        data,
      );
    },

    /**
     * POST /v1/organizations/:organizationId/study/exams/attempts/:attemptId/retake
     * Creates a brand new attempt from a previous exam attempt while keeping the previous attempt intact.
     */
    retakeExamAttempt(
      organizationId: string,
      attemptId: string,
    ): Promise<{
      request_id: string;
      attemptId: string;
      topics: string[];
      difficulty: string;
      requestedCount: number;
      questions: Array<{
        id: string;
        quizId: string;
        question: string;
        topic?: string | null;
        difficulty?: string | null;
        questionType: string;
        choices: string[] | null;
        explanation?: string | null;
        lessonId?: string | null;
        lesson?: { id: string; title: string } | null;
        chapter?: { id: string; title: string } | null;
        course?: { id: string; title: string } | null;
      }>;
      coverage?: ExamCoverageCourse[];
      startedAt: string;
    }> {
      return client.post(
        `/v1/organizations/${organizationId}/study/exams/attempts/${attemptId}/retake`,
        {},
      );
    },

    /**
     * GET /v1/organizations/:organizationId/courses/:courseId/quizzes
     * Lists published quizzes for a course.
     */
    listQuizzes(
      organizationId: string,
      courseId: string,
      options?: { limit?: number; offset?: number },
    ): Promise<QuizListResponse & { total?: number; limit?: number; offset?: number; has_more?: boolean }> {
      const params = new URLSearchParams();
      if (options?.limit !== undefined) params.set("limit", String(options.limit));
      if (options?.offset !== undefined) params.set("offset", String(options.offset));
      const qs = params.toString() ? `?${params.toString()}` : "";
      return client.get<QuizListResponse & { total?: number; limit?: number; offset?: number; has_more?: boolean }>(
        `/v1/organizations/${organizationId}/courses/${courseId}/quizzes${qs}`,
      );
    },

    /**
     * GET /v1/organizations/:organizationId/courses/:courseId/quizzes/:quizId
     * Gets quiz details and questions for taking an attempt.
     */
    getQuiz(
      organizationId: string,
      courseId: string,
      quizId: string,
    ): Promise<QuizResponse> {
      return client.get<QuizResponse>(
        `/v1/organizations/${organizationId}/courses/${courseId}/quizzes/${quizId}`,
      );
    },

    /**
     * POST /v1/organizations/:organizationId/courses/:courseId/quizzes/:quizId/attempts
     * Submits answers for a quiz attempt and returns scored results.
     */
    submitQuizAttempt(
      organizationId: string,
      courseId: string,
      quizId: string,
      data: SubmitQuizAttemptRequest,
    ): Promise<SubmitQuizAttemptResponse> {
      return client.post<SubmitQuizAttemptResponse>(
        `/v1/organizations/${organizationId}/courses/${courseId}/quizzes/${quizId}/attempts`,
        data,
      );
    },

    /**
     * GET /v1/organizations/:organizationId/courses/:courseId/quizzes/:quizId/attempts/:attemptId
     * Gets the details of a previous quiz attempt.
     */
    getQuizAttempt(
      organizationId: string,
      courseId: string,
      quizId: string,
      attemptId: string,
    ): Promise<QuizAttemptResponse> {
      return client.get<QuizAttemptResponse>(
        `/v1/organizations/${organizationId}/courses/${courseId}/quizzes/${quizId}/attempts/${attemptId}`,
      );
    },

    /**
     * GET /v1/courses/:courseId/flashcards — Direct course flashcards (auto-resolves preview for non-buyers).
     */
    getCourseFlashcards(
      courseId: string,
      options?: { moduleId?: string; previewLessonId?: string; previewSessionId?: string; limit?: number },
    ): Promise<FlashcardListResponse> {
      const params = new URLSearchParams();
      if (options?.moduleId) {
        params.set("moduleId", options.moduleId);
      }
      if (options?.previewLessonId) {
        params.set("previewLessonId", options.previewLessonId);
      }
      if (options?.previewSessionId) {
        params.set("previewSessionId", options.previewSessionId);
      }
      if (options?.limit) {
        params.set("limit", String(options.limit));
      }
      const query = params.toString();
      return client.get<FlashcardListResponse>(
        `/v1/courses/${courseId}/flashcards${query ? `?${query}` : ""}`,
      );
    },

    /**
     * GET /v1/courses/:courseId/quizzes — Direct course quizzes.
     */
    getCourseQuizzes(
      courseId: string,
      options?: { limit?: number; offset?: number },
    ): Promise<QuizListResponse & { total?: number; limit?: number; offset?: number; has_more?: boolean }> {
      const params = new URLSearchParams();
      if (options?.limit !== undefined) params.set("limit", String(options.limit));
      if (options?.offset !== undefined) params.set("offset", String(options.offset));
      const qs = params.toString() ? `?${params.toString()}` : "";
      return client.get<QuizListResponse & { total?: number; limit?: number; offset?: number; has_more?: boolean }>(
        `/v1/courses/${courseId}/quizzes${qs}`,
      );
    },

    /**
     * GET /v1/courses/:courseId/quizzes/:quizId — Direct course quiz for attempt (auto-strips secret keys in preview).
     */
    getCourseQuiz(
      courseId: string,
      quizId: string,
      options?: { moduleId?: string; previewLessonId?: string; previewSessionId?: string },
    ): Promise<QuizResponse> {
      const params = new URLSearchParams();
      if (options?.moduleId) {
        params.set("moduleId", options.moduleId);
      }
      if (options?.previewLessonId) {
        params.set("previewLessonId", options.previewLessonId);
      }
      if (options?.previewSessionId) {
        params.set("previewSessionId", options.previewSessionId);
      }
      const query = params.toString();
      return client.get<QuizResponse>(
        `/v1/courses/${courseId}/quizzes/${quizId}${query ? `?${query}` : ""}`,
      );
    },

    /**
     * POST /v1/courses/:courseId/quizzes/:quizId/attempts — Direct submit quiz attempt.
     */
    submitCourseQuizAttempt(
      courseId: string,
      quizId: string,
      data: SubmitQuizAttemptRequest,
    ): Promise<SubmitQuizAttemptResponse> {
      return client.post<SubmitQuizAttemptResponse>(
        `/v1/courses/${courseId}/quizzes/${quizId}/attempts`,
        data,
      );
    },

    /**
     * GET /v1/organizations/:organizationId/courses/:courseId/study/analytics
     * Gets aggregated study metrics (lesson progress, flashcard mastery, quiz performance, weak areas).
     */
    getStudyAnalytics(
      organizationId: string,
      courseId: string,
    ): Promise<StudyAnalyticsResponse> {
      return client.get<StudyAnalyticsResponse>(
        `/v1/organizations/${organizationId}/courses/${courseId}/study/analytics`,
      );
    },

    /**
     * GET /v1/organizations/:organizationId/courses/:courseId/study/recommendations
     * Gets actionable next steps derived from study data.
     */
    getStudyRecommendations(
      organizationId: string,
      courseId: string,
    ): Promise<StudyRecommendationsResponse> {
      return client.get<StudyRecommendationsResponse>(
        `/v1/organizations/${organizationId}/courses/${courseId}/study/recommendations`,
      );
    },

    /**
     * POST /v1/study-sessions/start
     * Starts a new active study session for an educational activity.
     */
    startStudySession(data: {
      activityType: "lesson" | "flashcard" | "exam" | "ai_tutor" | "pdf";
      courseId?: string;
      moduleId?: string;
      lessonId?: string;
    }): Promise<{
      request_id: string;
      session: {
        id: string;
        userId: string;
        activityType: string;
        courseId?: string | null;
        moduleId?: string | null;
        lessonId?: string | null;
        startedAt: string;
        lastActivityAt: string;
        endedAt?: string | null;
        durationSeconds: number;
      };
    }> {
      return client.post("/v1/study-sessions/start", data);
    },

    /**
     * POST /v1/study-sessions/heartbeat
     * Sends a heartbeat for an active study session.
     */
    heartbeatStudySession(sessionId: string): Promise<{
      request_id: string;
      sessionId: string;
      durationSeconds: number;
      lastActivityAt: string;
    }> {
      return client.post("/v1/study-sessions/heartbeat", { sessionId });
    },

    /**
     * POST /v1/study-sessions/end
     * Ends an active study session.
     */
    endStudySession(sessionId: string): Promise<{
      request_id: string;
      sessionId: string;
      durationSeconds: number;
      endedAt: string | null;
    }> {
      return client.post("/v1/study-sessions/end", { sessionId });
    },

    /**
     * GET /v1/dashboard/stats
     * Gets all aggregated dashboard metrics (completed lessons, completed exams, streaks, weekly study time).
     */
    getDashboardStats(timezone?: string): Promise<{
      request_id: string;
      stats: {
        completedLessons: number;
        completedExams: number;
        currentStreak: number;
        longestStreak: number;
        todayIsActive: boolean;
        todayStudySeconds: number;
      };
      thisWeek: {
        seconds: number;
        minutes: number;
        formatted: string;
      };
      lastWeek: {
        seconds: number;
        minutes: number;
        formatted: string;
      };
      changePercent: number | null;
      daily: Array<{
        date: string;
        seconds: number;
        minutes: number;
      }>;
      heatmap?: ActivityHeatmapSummary;
    }> {
      const tz = timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Tehran";
      return client.get(`/v1/dashboard/stats?timezone=${encodeURIComponent(tz)}`);
    },

    /**
     * GET /v1/dashboard/study-time
     * Gets weekly study time metrics and breakdown for the dashboard.
     */
    getDashboardStudyTime(timezone?: string): Promise<{
      request_id: string;
      stats?: {
        completedLessons: number;
        completedExams: number;
        currentStreak: number;
        longestStreak: number;
        todayIsActive: boolean;
        todayStudySeconds: number;
      };
      thisWeek: {
        seconds: number;
        minutes: number;
        formatted: string;
      };
      lastWeek: {
        seconds: number;
        minutes: number;
        formatted: string;
      };
      changePercent: number | null;
      daily: Array<{
        date: string;
        seconds: number;
        minutes: number;
      }>;
      heatmap?: ActivityHeatmapSummary;
    }> {
      const tz = timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Tehran";
      return client.get(`/v1/dashboard/study-time?timezone=${encodeURIComponent(tz)}`);
    },

    /**
     * GET /v1/study/daily-plan
     * Returns (or lazily creates) the daily study plan for today.
     */
    getDailyStudyPlan(options?: {
      timezone?: string;
      targetMinutes?: number;
    }): Promise<DailyStudyPlanResponse> {
      const params = new URLSearchParams();
      if (options?.timezone) {
        params.set("timezone", options.timezone);
      }
      if (options?.targetMinutes !== undefined) {
        params.set("targetMinutes", String(options.targetMinutes));
      }
      const qs = params.toString() ? `?${params.toString()}` : "";
      return client.get<DailyStudyPlanResponse>(`/v1/study/daily-plan${qs}`);
    },

    /**
     * POST /v1/study/daily-plan/regenerate
     * Regenerates uncompleted tasks for today while preserving completed tasks.
     */
    regenerateDailyPlan(
      data?: RegenerateDailyPlanRequest,
    ): Promise<DailyStudyPlanResponse> {
      return client.post<DailyStudyPlanResponse>(
        "/v1/study/daily-plan/regenerate",
        data ?? {},
      );
    },

    /**
     * PATCH /v1/study/daily-plan/tasks/:taskId
     * Updates status of an individual study task.
     */
    updateStudyTaskStatus(
      taskId: string,
      data: UpdateStudyTaskStatusRequest,
    ): Promise<UpdateStudyTaskStatusResponse> {
      return client.patch<UpdateStudyTaskStatusResponse>(
        `/v1/study/daily-plan/tasks/${taskId}`,
        data,
      );
    },

    /**
     * GET /v1/study/daily-plan/preferences
     */
    getStudyPlannerPreferences(): Promise<StudyPlannerPreferencesResponse> {
      return client.get<StudyPlannerPreferencesResponse>(
        "/v1/study/daily-plan/preferences",
      );
    },

    /**
     * PUT /v1/study/daily-plan/preferences
     */
    updateStudyPlannerPreferences(
      data: UpdateStudyPlannerPreferencesRequest,
    ): Promise<StudyPlannerPreferencesResponse> {
      return client.put<StudyPlannerPreferencesResponse>(
        "/v1/study/daily-plan/preferences",
        data,
      );
    },

    /**
     * GET /v1/study/daily-plan/weekly
     */
    getWeeklyStudyOverview(options?: {
      timezone?: string;
    }): Promise<WeeklyStudyOverviewResponse> {
      const params = new URLSearchParams();
      if (options?.timezone) {
        params.set("timezone", options.timezone);
      }
      const qs = params.toString() ? `?${params.toString()}` : "";
      return client.get<WeeklyStudyOverviewResponse>(
        `/v1/study/daily-plan/weekly${qs}`,
      );
    },
  };
}

export type StudyApi = ReturnType<typeof createStudyApi>;

