import { QueryCache, QueryClient, notifyManager, type Query } from '@tanstack/react-query';
import { isAxiosError } from 'axios';

export const isForbidden = (error: unknown) => isAxiosError(error) && error.response?.status === 403;
const denialRevalidations = new WeakMap<object, Promise<unknown>>();
const isDashboardScopeQuery = ({ queryKey: [family] }: Pick<Query, 'queryKey'>) =>
  family === 'dashboard-summary' || family === 'dashboard-property-tree';

// QueryClient configuration matching OpenWiFi standards
export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError(error, owner) {
      if (isForbidden(error)) {
        clearCacheAfterResourceDenial(owner);
      }
    },
  }),
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => failureCount < 1 && !isForbidden(error),
      refetchOnWindowFocus: false,
      staleTime: 30000, // 30 seconds
    },
  },
});

/**
 * Deterministically clears all cached queries and mutations across the application.
 * Called upon logout, session restoration failure, or authentication identity switch
 * to guarantee zero cache retention of permission-sensitive data.
 */
export const clearAuthenticatedQueryCache = (): void => {
  queryClient.clear();
};

function clearCacheAfterResourceDenial(owner: Query<unknown, unknown, unknown>) {
  const cache = queryClient.getQueryCache();
  if (cache.get(owner.queryHash) !== owner) return;

  notifyManager.batch(() => {
    // The query has already received its 403. Keep that error and discard any
    // previously authorized response from a background refetch.
    owner.setState({ data: undefined, dataUpdatedAt: 0, isInvalidated: true });
    // Revalidation is a single pass. A persistent denial can update its own
    // error state without triggering another round of requests.
    if (denialRevalidations.has(owner)) return;

    const dashboardOwnsRecovery = isDashboardScopeQuery(owner);
    revalidateQueriesAfterDenial(queryClient, (query) =>
      query !== owner && !(dashboardOwnsRecovery && isDashboardScopeQuery(query)));
  });
}

export function revalidateQueriesAfterDenial(client: QueryClient, matches: (query: Query) => boolean) {
  const cache = client.getQueryCache();
  const revalidate = new Set<Query>();
  notifyManager.batch(() => {
    for (const query of cache.getAll()) {
      if (!matches(query)) continue;
      if (!query.getObserversCount()) {
        cache.remove(query);
        continue;
      }

      const { data, error, fetchStatus } = query.state;
      if (data === undefined && fetchStatus === 'idle') continue;

      // Cancel the entire query result, including any aggregate assembled from
      // requests that were already in flight before the denial.
      if (fetchStatus !== 'idle') void query.cancel({ silent: true });
      if (isForbidden(error)) {
        query.setState({ data: undefined, dataUpdatedAt: 0, fetchStatus: 'idle', isInvalidated: true });
        continue;
      }

      query.setState({
        data: undefined,
        dataUpdatedAt: 0,
        error: null,
        status: 'pending',
        fetchStatus: 'idle',
        isInvalidated: true,
      });
      if (query.isActive() && !query.isStatic()) revalidate.add(query);
    }

    for (const query of revalidate) {
      const request = query.fetch();
      denialRevalidations.set(query, request);
      const finish = () => {
        if (denialRevalidations.get(query) === request) denialRevalidations.delete(query);
      };
      void request.then(finish, finish);
    }
  });
}

