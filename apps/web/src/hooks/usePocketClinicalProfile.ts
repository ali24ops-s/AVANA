import { useQuery } from "@tanstack/react-query";
import { getPocketApi } from "./usePocketReviewer.js";
import { pocketKeys } from "./pocketKeys.js";
import type {
  ClinicalAggregateType,
  ConsumerClinicalProfile,
} from "../lib/api/pocket.js";
import { useAuth } from "../providers/AuthProvider.js";

export function usePocketClinicalProfile(
  type: ClinicalAggregateType,
  id: string | undefined | null,
  options?: { enabled?: boolean },
) {
  const { isAuthenticated } = useAuth();
  const api = getPocketApi();
  const extraEnabled = options?.enabled ?? true;

  return useQuery<ConsumerClinicalProfile>({
    queryKey: pocketKeys.clinicalProfile(type, id ?? ""),
    queryFn: ({ signal }) => api.getAggregateClinicalProfile(type, id!, signal),
    enabled: Boolean(extraEnabled && isAuthenticated && id && id.trim().length > 0),
    staleTime: 60_000,
  });
}
