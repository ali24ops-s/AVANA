/**
 * React Query hooks for AVANA User Wallet and Transaction Ledger.
 */

import { useQuery } from "@tanstack/react-query";
import { createApiClient, getApiBaseUrl } from "../lib/api/client.js";
import { createWalletApi } from "../lib/api/wallet.js";

function getWalletApi() {
  const client = createApiClient({ baseUrl: getApiBaseUrl() });
  return createWalletApi(client);
}

/**
 * Hook to fetch current user's wallet balance and currency.
 */
export function useMyWallet() {
  const api = getWalletApi();
  return useQuery({
    queryKey: ["my-wallet"],
    queryFn: () => api.getMyWallet(),
    staleTime: 15_000,
  });
}

/**
 * Hook to fetch current user's transaction history ledger.
 */
export function useMyWalletTransactions(params?: {
  limit?: number;
  offset?: number;
}) {
  const api = getWalletApi();
  return useQuery({
    queryKey: ["my-wallet-transactions", params?.limit, params?.offset],
    queryFn: () => api.getMyTransactions(params),
    staleTime: 15_000,
  });
}

/**
 * Hook to fetch current user's wallet top-up requests.
 */
export function useMyWalletTopups() {
  const api = getWalletApi();
  return useQuery({
    queryKey: ["my-wallet-topups"],
    queryFn: () => api.getMyTopups(),
    staleTime: 15_000,
  });
}

/**
 * Server-authoritative preview of active wallet top-up cashback campaign
 * for the selected top-up amount.
 */
export function useTopupCashbackPreview(amount: number, enabled = true) {
  const api = getWalletApi();
  const cleanAmount = Math.max(0, Math.round(amount || 0));
  return useQuery({
    queryKey: ["wallet-topup-cashback-preview", cleanAmount],
    queryFn: () => api.getTopupCashbackPreview(cleanAmount),
    enabled: enabled && cleanAmount >= 10_000,
    staleTime: 30_000,
  });
}
