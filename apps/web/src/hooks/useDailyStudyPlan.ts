/**
 * React Query hooks for AVANA Daily Study Planner.
 *
 * Provides queries and mutations to connect UI components directly to
 * Daily Study Planner API endpoints (/v1/study/daily-plan).
 */

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { createApiClient, getApiBaseUrl } from "../lib/api/client.js";
import { createStudyApi } from "../lib/api/study.js";
import type {
  DailyStudyPlanResponse,
  RegenerateDailyPlanRequest,
  StudyTaskStatus,
  UpdateStudyPlannerPreferencesRequest,
  WeeklyStudyOverviewResponse,
} from "@avana/contracts";

function getStudyApi() {
  const client = createApiClient({ baseUrl: getApiBaseUrl() });
  return createStudyApi(client);
}

export function getBrowserTimezone(): string | undefined {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && tz.trim().length > 0 ? tz : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Fetch today's daily study plan from GET /v1/study/daily-plan
 */
export function useDailyStudyPlan(options?: {
  timezone?: string;
  targetMinutes?: number;
}) {
  const api = getStudyApi();
  const tz = options?.timezone ?? getBrowserTimezone() ?? "";
  const tm = options?.targetMinutes ?? 0;

  return useQuery<DailyStudyPlanResponse>({
    queryKey: ["daily-study-plan", tz, tm],
    queryFn: () =>
      api.getDailyStudyPlan({
        ...(tz ? { timezone: tz } : {}),
        ...(options?.targetMinutes !== undefined
          ? { targetMinutes: options.targetMinutes }
          : {}),
      }),
    staleTime: 30_000,
  });
}

/**
 * Fetch 7-day Persian week overview & consistency metrics from GET /v1/study/daily-plan/weekly
 */
export function useWeeklyStudyOverview(options?: {
  timezone?: string;
  enabled?: boolean;
}) {
  const api = getStudyApi();
  const tz = options?.timezone ?? getBrowserTimezone() ?? "";

  return useQuery<WeeklyStudyOverviewResponse>({
    queryKey: ["daily-study-plan-weekly", tz],
    queryFn: () => api.getWeeklyStudyOverview(tz ? { timezone: tz } : undefined),
    staleTime: 30_000,
    enabled: options?.enabled ?? true,
  });
}

/**
 * Mutation to regenerate uncompleted tasks in today's daily study plan
 */
export function useRegenerateDailyPlan() {
  const queryClient = useQueryClient();
  const api = getStudyApi();

  return useMutation({
    mutationFn: (data?: RegenerateDailyPlanRequest) => {
      const tz = data?.timezone ?? getBrowserTimezone();
      return api.regenerateDailyPlan({
        ...data,
        ...(tz ? { timezone: tz } : {}),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["daily-study-plan"] });
      void queryClient.invalidateQueries({
        queryKey: ["daily-study-plan-weekly"],
      });
    },
  });
}

/**
 * Mutation to update an individual task status in today's daily study plan
 */
export function useUpdateStudyTaskStatus() {
  const queryClient = useQueryClient();
  const api = getStudyApi();

  return useMutation({
    mutationFn: ({
      taskId,
      status,
    }: {
      taskId: string;
      status: StudyTaskStatus;
    }) => api.updateStudyTaskStatus(taskId, { status }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["daily-study-plan"] });
      void queryClient.invalidateQueries({
        queryKey: ["daily-study-plan-weekly"],
      });
    },
  });
}

/**
 * Mutation to persist user's daily study time & rest-day preferences
 */
export function useUpdateStudyPlannerPreferences() {
  const queryClient = useQueryClient();
  const api = getStudyApi();

  return useMutation({
    mutationFn: (data: UpdateStudyPlannerPreferencesRequest) =>
      api.updateStudyPlannerPreferences(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["daily-study-plan"] });
      void queryClient.invalidateQueries({
        queryKey: ["daily-study-plan-weekly"],
      });
    },
  });
}
