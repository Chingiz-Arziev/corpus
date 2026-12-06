import { QueryClient } from '@tanstack/react-query';
import { isApiError } from './client';

/** Cache keys, in one place so invalidation cannot drift from the queries. */
export const keys = {
  config: ['config'] as const,
  me: ['me'] as const,
  catalog: (filters: object) => ['catalog', filters] as const,
  catalogAll: ['catalog'] as const,
  dataset: (id: string) => ['dataset', id] as const,
  myDatasets: ['my-datasets'] as const,
  purchases: ['purchases'] as const,
  earnings: ['earnings'] as const,
  adminStats: ['admin', 'stats'] as const,
  adminDatasets: (status: string) => ['admin', 'datasets', status] as const,
  adminOrders: (status: string) => ['admin', 'orders', status] as const,
  adminUsers: (q: string, status: string) => ['admin', 'users', q, status] as const,
  admin: ['admin'] as const,
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      // Retrying helps with a dropped connection, not with "not found" or "forbidden".
      retry: (failures, error) =>
        failures < 2 && (!isApiError(error) || error.code === 'network_error' || error.status >= 500),
    },
    mutations: { retry: false },
  },
});
