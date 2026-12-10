import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Box, Button, chakra, Flex, Input, SimpleGrid, Spinner, Text, VStack } from '@chakra-ui/react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  fetchDashboardBusiestLocations,
  fetchDashboardCertificates,
  dashboardSummaryKey,
  isTransientApiError,
  scopeAccessFailure,
  useDashboardSummary,
  usePropertyTree,
  type DashboardAttentionItem,
  type DashboardBusiestLocationItem,
  type DashboardCertificateItem,
  type DashboardCertificateStatus,
  type DashboardDataQuality,
  type DashboardIssue,
  type DashboardSummaryFilters,
  type DashboardSummaryResponse,
} from '@/api';
import { Icon } from '@/components/icons/Icon';
import { Header } from '@/layout/Header';
import { useAuthStore } from '@/stores/authStore';
import { useDevicesUiStore } from '@/stores/devicesUiStore';
import { themeColors } from '@/theme';
import { AttentionLocations } from './components/AttentionLocations';
import { BusiestLocations } from './components/BusiestLocations';
import { ClientBands } from './components/ClientBands';
import { CertificateExpiry } from './components/CertificateExpiry';
import { DashboardMetrics } from './components/DashboardMetrics';
import { DeviceConnectivity } from './components/DeviceConnectivity';
import {
  attentionPageIndex,
  dashboardMetricAvailability,
  flattenScopes,
  hasScopeRemoval,
  limitDashboardSearch,
  remainingResults,
  retainPaginationQuality,
  scopeValue,
  type PaginationQuality,
  type ScopeOption,
} from './dashboardState';

const ALL_LOCATIONS: ScopeOption = { type: 'all', name: 'All authorized locations', depth: 0 };

const qualityMessage = (state?: string): string | undefined => {
  if (state === 'partial') return 'Some dashboard measurements are unavailable. Counts shown reflect the data received.';
  if (state === 'stale') return 'Showing the last usable operational snapshot while current data is refreshed.';
  if (state === 'unavailable') return 'Some dashboard data could not be verified.';
  return undefined;
};

const DASHBOARD_PAGE_LIMIT = 20;

const mergeUniqueByKey = <T,>(base: T[], extra: T[], getKey: (item: T) => string): T[] => {
  if (extra.length === 0) return base;
  const seen = new Set(base.map(getKey));
  const merged = [...base];
  for (const item of extra) {
    const key = getKey(item);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
  }
  return merged;
};

type PaginatedBucket<T> = {
  baseItems: T[] | null;
  extraItems: T[];
  totalCount: number | null;
  nextOffset: number | null;
  refreshedAt: string | null;
  quality: PaginationQuality;
};

const emptyBucket = <T,>(): PaginatedBucket<T> => ({
  baseItems: null,
  extraItems: [],
  totalCount: null,
  nextOffset: null,
  refreshedAt: null,
  quality: null,
});

const resolveBucketView = <T,>(
  bucket: PaginatedBucket<T>,
  livePreview: T[],
  liveTotal: number,
  getKey: (item: T) => string
) => {
  if (bucket.baseItems === null) {
    return {
      items: livePreview,
      totalCount: liveTotal,
      remaining: remainingResults(liveTotal, livePreview.length),
      nextOffset: livePreview.length < liveTotal ? livePreview.length : null,
      refreshedAt: null as string | null,
      quality: null,
    };
  }
  return {
    items: mergeUniqueByKey(bucket.baseItems, bucket.extraItems, getKey),
    totalCount: bucket.totalCount ?? liveTotal,
    remaining: remainingResults(bucket.totalCount ?? liveTotal, bucket.nextOffset),
    nextOffset: bucket.nextOffset,
    refreshedAt: bucket.refreshedAt,
    quality: bucket.quality,
  };
};

type DualBucketLoadState<K extends string, T> = {
  scopeKey: string;
  buckets: Record<K, PaginatedBucket<T>>;
  loading: K | null;
  error: string | null;
};

const emptyCertificateLoadState = (scopeKey = ''): DualBucketLoadState<DashboardCertificateStatus, DashboardCertificateItem> => ({
  scopeKey,
  buckets: { expired: emptyBucket(), upcoming: emptyBucket() },
  loading: null,
  error: null,
});

type BusiestLocationsLoadState = {
  scopeKey: string;
  bucket: PaginatedBucket<DashboardBusiestLocationItem>;
  loading: boolean;
  error: string | null;
};

const emptyBusiestLocationsLoadState = (scopeKey = ''): BusiestLocationsLoadState => ({
  scopeKey,
  bucket: emptyBucket(),
  loading: false,
  error: null,
});

export const DashboardPage: React.FC = () => {
  const user = useAuthStore((state) => state.user);
  const principalKey = user?.id || user?.email;
  return principalKey ? <DashboardSession key={principalKey} principalKey={principalKey} /> : null;
};

const DashboardSession: React.FC<{ principalKey: string }> = ({ principalKey }) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [accessFailure, setAccessFailure] = useState<'denied' | 'missing'>();
  const [treeRevision, setTreeRevision] = useState(0);
  const [summaryRevision, setSummaryRevision] = useState(0);
  const tree = usePropertyTree({ principalKey, revision: treeRevision, enabled: !accessFailure });
  const treeScopes = useMemo(() => flattenScopes(tree.data ?? []), [tree.data]);
  const [previousTreeScopes, setPreviousTreeScopes] = useState<ScopeOption[]>();
  const [selectedScope, setSelectedScope] = useState<ScopeOption>(ALL_LOCATIONS);
  const [issue, setIssue] = useState<DashboardIssue>('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [recovery, setRecovery] = useState<{ pageIndex: number; previousUpdates: number }>();

  const scopeKey = scopeValue(selectedScope);
  const activeScopeKey = `${scopeKey}:${summaryRevision}`;
  const [certLoadState, setCertLoadState] = useState(() => emptyCertificateLoadState(activeScopeKey));
  const [busiestLoadState, setBusiestLoadState] = useState(() => emptyBusiestLocationsLoadState(activeScopeKey));
  const [lastSummary, setLastSummary] = useState<{
    scope: string;
    filters: DashboardSummaryFilters;
  }>();
  const paginationController = useRef<AbortController | null>(null);

  const paginationSignal = () => {
    if (!paginationController.current || paginationController.current.signal.aborted) {
      paginationController.current = new AbortController();
    }
    return paginationController.current.signal;
  };

  useEffect(() => {
    const nextSearch = searchInput.trim();
    if (nextSearch === search) return;
    const timeout = window.setTimeout(() => {
      setSearch(nextSearch);
      setRecovery(undefined);
      setPageIndex(0);
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [searchInput, search]);

  const treeFailure = scopeAccessFailure(tree.error);
  const scopeRemoved = Boolean(tree.data && scopeKey !== 'all' &&
    !treeScopes.some((option) => scopeValue(option) === scopeKey));
  const treeUsable = Boolean(tree.data && (!tree.isError || isTransientApiError(tree.error)));
  const canLoadSummary = !accessFailure && !treeFailure && treeUsable && !scopeRemoved;
  const filters = useMemo<DashboardSummaryFilters>(() => ({
    scopeType: selectedScope.type,
    scopeId: selectedScope.id,
    issue,
    search: search || undefined,
    pageIndex,
    pageSize: 10,
  }), [selectedScope, issue, search, pageIndex]);
  const recoveringPage = recovery?.pageIndex === pageIndex;
  const query = useDashboardSummary(filters, principalKey, summaryRevision, canLoadSummary, recoveringPage);

  const failure = accessFailure ?? treeFailure ?? scopeAccessFailure(query.error);
  // A tree change can invalidate cached summaries for multiple selections.
  // Move them to a fresh query revision before committing the next render.
  if (!failure && tree.isSuccess && previousTreeScopes !== treeScopes) {
    setPreviousTreeScopes(treeScopes);
    if (previousTreeScopes && hasScopeRemoval(previousTreeScopes, treeScopes)) {
      setSummaryRevision(summaryRevision + 1);
      setRecovery(undefined);
    }
  }
  if (!accessFailure && failure) {
    setAccessFailure(failure);
    setPreviousTreeScopes(undefined);
  }

  useLayoutEffect(() => {
    queryClient.removeQueries({
      queryKey: ['dashboard-summary', principalKey],
      predicate: ({ queryKey }) => Boolean(failure) || queryKey[3] !== summaryRevision,
    });
    if (failure) queryClient.removeQueries({ queryKey: ['dashboard-property-tree', principalKey] });
  }, [failure, principalKey, queryClient, summaryRevision]);

  useLayoutEffect(() => () => {
    paginationController.current?.abort();
  }, [activeScopeKey, failure, scopeRemoved]);

  const canShowSummary = canLoadSummary && !failure && (!query.isError || isTransientApiError(query.error));
  const currentSummary = canShowSummary ? query.data : undefined;
  const previousSummary = canShowSummary && lastSummary?.scope === activeScopeKey
    ? queryClient.getQueryState<DashboardSummaryResponse>(dashboardSummaryKey(principalKey, lastSummary.filters, summaryRevision))
    : undefined;
  // An attention filter can revisit an older cached response. Its rows are
  // usable for that filter, but must not replace newer scope-wide metrics.
  const isLatestSummary = currentSummary && (!previousSummary?.data || query.dataUpdatedAt >= previousSummary.dataUpdatedAt);
  if (isLatestSummary && query.isSuccess &&
      (lastSummary?.scope !== activeScopeKey || lastSummary.filters !== filters)) {
    setLastSummary({ scope: activeScopeKey, filters });
  }
  if ((failure || scopeRemoved) && lastSummary) setLastSummary(undefined);

  const retainedData = isLatestSummary ? currentSummary : previousSummary?.data;

  const recovered = !recoveringPage || (queryClient.getQueryState(
    dashboardSummaryKey(principalKey, filters, summaryRevision)
  )?.dataUpdateCount ?? 0) > recovery.previousUpdates;
  const attention = recovered ? currentSummary?.attention : undefined;
  const validPage = attention ? attentionPageIndex(pageIndex, attention.totalPages, attention.totalCount) : pageIndex;
  if (validPage !== pageIndex) {
    const targetKey = dashboardSummaryKey(principalKey, { ...filters, pageIndex: validPage }, summaryRevision);
    // The target page may still be cached from before the results shrank.
    setRecovery({ pageIndex: validPage, previousUpdates: queryClient.getQueryState(targetKey)?.dataUpdateCount ?? 0 });
    setPageIndex(validPage);
  } else if (recoveringPage && recovered) {
    setRecovery(undefined);
  }

  const paginationScopeKey = failure || scopeRemoved ? '' : activeScopeKey;
  if (certLoadState.scopeKey !== paginationScopeKey) setCertLoadState(emptyCertificateLoadState(paginationScopeKey));
  if (busiestLoadState.scopeKey !== paginationScopeKey) setBusiestLoadState(emptyBusiestLocationsLoadState(paginationScopeKey));

  const refreshFailed = Boolean(retainedData && (tree.isError || query.isError));
  const warning = refreshFailed
    ? tree.isError
      ? 'Locations could not be refreshed. Showing the last authorized dashboard data.'
      : 'Refresh failed. Showing the last authorized dashboard snapshot.'
    : qualityMessage(retainedData?.dataQuality.state);
  const unavailable = Boolean(failure || scopeRemoved || (!retainedData && (tree.isError || query.isError)));
  const scopeOptions = failure ? [] : [ALL_LOCATIONS, ...treeScopes];

  const handleRefresh = () => {
    paginationController.current?.abort();
    setCertLoadState(emptyCertificateLoadState(activeScopeKey));
    setBusiestLoadState(emptyBusiestLocationsLoadState(activeScopeKey));
    if (failure) {
      setRecovery(undefined);
      setTreeRevision(treeRevision + 1);
      setSummaryRevision(summaryRevision + 1);
      setAccessFailure(undefined);
      return;
    }
    void tree.refetch();
    if (canLoadSummary) void query.refetch();
  };

  const summaryFreshness = retainedData?.dataQuality.asOf || retainedData?.dataQuality.generatedAt || null;
  const availability = retainedData && dashboardMetricAvailability(
    retainedData.summary, retainedData.dataQuality, retainedData.clients,
    retainedData.busiestLocations, retainedData.certificates
  );

  const expiredCertView = useMemo(
    () => resolveBucketView(
      certLoadState.buckets.expired,
      retainedData?.certificates?.expired || [],
      retainedData?.certificates?.expiredDevices ?? 0,
      (item) => item.serialNumber
    ),
    [certLoadState.buckets.expired, retainedData?.certificates?.expired, retainedData?.certificates?.expiredDevices]
  );
  const upcomingCertView = useMemo(
    () => resolveBucketView(
      certLoadState.buckets.upcoming,
      retainedData?.certificates?.nextExpirations || [],
      Math.max(0, (retainedData?.certificates?.knownExpiryDevices ?? 0) - (retainedData?.certificates?.expiredDevices ?? 0)),
      (item) => item.serialNumber
    ),
    [
      certLoadState.buckets.upcoming,
      retainedData?.certificates?.nextExpirations,
      retainedData?.certificates?.knownExpiryDevices,
      retainedData?.certificates?.expiredDevices,
    ]
  );
  const busiestLocationView = useMemo(
    () => resolveBucketView(
      busiestLoadState.bucket,
      retainedData?.busiestLocations?.items || [],
      retainedData?.busiestLocations?.totalCount ?? 0,
      (item) => `${item.scopeType}:${item.scopeId}`
    ),
    [busiestLoadState.bucket, retainedData?.busiestLocations?.items, retainedData?.busiestLocations?.totalCount]
  );

  const loadMoreDualBucket = async <K extends string, T>(
    bucketKey: K,
    activeState: DualBucketLoadState<K, T>,
    setState: React.Dispatch<React.SetStateAction<DualBucketLoadState<K, T>>>,
    makeEmpty: (scopeKey: string) => DualBucketLoadState<K, T>,
    capturedPreview: T[],
    capturedTotal: number,
    requestOffset: number | null,
    fetcher: (offset: number, signal: AbortSignal) => Promise<{
      items: T[];
      totalCount: number;
      nextOffset?: number;
      dataQuality: DashboardDataQuality;
    }>,
    errorMessage: string
  ) => {
    if (activeState.loading !== null || requestOffset === null) return;
    const requestScopeKey = activeScopeKey;
    const signal = paginationSignal();
    const previewQuality = retainPaginationQuality(null, retainedData?.dataQuality.state);
    setState((current) => {
      const base = current.scopeKey === requestScopeKey ? current : makeEmpty(requestScopeKey);
      return { ...base, loading: bucketKey, error: null };
    });
    try {
      const page = await fetcher(requestOffset, signal);
      if (signal.aborted) return;
      if (page.dataQuality?.state === 'unavailable') throw new Error(errorMessage);
      const pageRefreshedAt = page.dataQuality?.asOf || page.dataQuality?.generatedAt || summaryFreshness;
      setState((current) => {
        const base = current.scopeKey === requestScopeKey ? current : makeEmpty(requestScopeKey);
        const existingBucket = base.buckets[bucketKey];
        const nextBucket: PaginatedBucket<T> = {
          baseItems: existingBucket.baseItems ?? capturedPreview,
          extraItems: [...existingBucket.extraItems, ...page.items],
          totalCount: page.totalCount ?? existingBucket.totalCount ?? capturedTotal,
          nextOffset: page.nextOffset ?? null,
          refreshedAt: pageRefreshedAt,
          quality: retainPaginationQuality(
            existingBucket.baseItems === null ? previewQuality : existingBucket.quality,
            page.dataQuality?.state
          ),
        };
        return {
          ...base,
          buckets: { ...base.buckets, [bucketKey]: nextBucket },
          loading: null,
          error: null,
        };
      });
    } catch (error) {
      if (signal.aborted) return;
      const failure = scopeAccessFailure(error);
      if (failure) {
        paginationController.current?.abort();
        setAccessFailure(failure);
        setPreviousTreeScopes(undefined);
        return;
      }
      setState((current) => {
        const base = current.scopeKey === requestScopeKey ? current : makeEmpty(requestScopeKey);
        return { ...base, loading: null, error: errorMessage };
      });
    }
  };

  const handleLoadMoreCertificates = (status: DashboardCertificateStatus) => {
    const view = status === 'expired' ? expiredCertView : upcomingCertView;
    return loadMoreDualBucket(
      status,
      certLoadState,
      setCertLoadState,
      emptyCertificateLoadState,
      view.items,
      view.totalCount,
      view.nextOffset,
      (offset, signal) => fetchDashboardCertificates({
        scopeType: selectedScope.type,
        scopeId: selectedScope.id,
        status,
        offset,
        limit: DASHBOARD_PAGE_LIMIT,
      }, signal),
      'Unable to load additional certificates. Please try again.'
    );
  };

  const handleLoadMoreBusiestLocations = async () => {
    if (busiestLoadState.loading || busiestLocationView.nextOffset === null) return;
    const requestScopeKey = activeScopeKey;
    const signal = paginationSignal();
    const capturedPreview = busiestLocationView.items;
    const capturedTotal = busiestLocationView.totalCount;
    const previewQuality = retainPaginationQuality(null, retainedData?.dataQuality.state);
    const requestOffset = busiestLocationView.nextOffset;
    setBusiestLoadState((current) => {
      const base = current.scopeKey === requestScopeKey ? current : emptyBusiestLocationsLoadState(requestScopeKey);
      return { ...base, loading: true, error: null };
    });
    try {
      const page = await fetchDashboardBusiestLocations({
        scopeType: selectedScope.type,
        scopeId: selectedScope.id,
        offset: requestOffset,
        limit: DASHBOARD_PAGE_LIMIT,
      }, signal);
      if (signal.aborted) return;
      if (page.dataQuality?.state === 'unavailable') throw new Error('Busiest locations page is unavailable.');
      const pageRefreshedAt = page.dataQuality?.asOf || page.dataQuality?.generatedAt || summaryFreshness;
      setBusiestLoadState((current) => {
        const base = current.scopeKey === requestScopeKey ? current : emptyBusiestLocationsLoadState(requestScopeKey);
        return {
          ...base,
          bucket: {
            baseItems: base.bucket.baseItems ?? capturedPreview,
            extraItems: [...base.bucket.extraItems, ...page.items],
            totalCount: page.totalCount ?? base.bucket.totalCount ?? capturedTotal,
            nextOffset: page.nextOffset ?? null,
            refreshedAt: pageRefreshedAt,
            quality: retainPaginationQuality(
              base.bucket.baseItems === null ? previewQuality : base.bucket.quality,
              page.dataQuality?.state
            ),
          },
          loading: false,
          error: null,
        };
      });
    } catch (error) {
      if (signal.aborted) return;
      const failure = scopeAccessFailure(error);
      if (failure) {
        paginationController.current?.abort();
        setAccessFailure(failure);
        setPreviousTreeScopes(undefined);
        return;
      }
      setBusiestLoadState((current) => {
        const base = current.scopeKey === requestScopeKey ? current : emptyBusiestLocationsLoadState(requestScopeKey);
        return {
          ...base,
          loading: false,
          error: 'Unable to load additional busiest locations. Please try again.',
        };
      });
    }
  };

  const changeScope = (value: string) => {
    const next = scopeOptions.find((option) => scopeValue(option) === value);
    if (!next) return;
    paginationController.current?.abort();
    setSelectedScope(next);
    setRecovery(undefined);
    setPageIndex(0);
  };

  const changePage = (next: number) => {
    setRecovery(undefined);
    setPageIndex(next);
  };

  const changeIssue = (next: DashboardIssue) => {
    setIssue(next);
    changePage(0);
  };

  const investigate = (item: DashboardAttentionItem) => {
    const availability = issue === 'all' ? item.primaryReason : issue;
    const params = new URLSearchParams();
    params.set('availability', availability);
    navigate(`/properties/${item.scopeType}/${encodeURIComponent(item.scopeId)}/devices?${params.toString()}`);
  };

  const openDeviceTableWithStatus = (status: 'online' | 'offline') => {
    const devicesStore = useDevicesUiStore.getState();
    devicesStore.setMainTab('all');
    devicesStore.setSearchQuery('');
    devicesStore.setUnassignedOnly(false);
    devicesStore.setStatusFilter(status);
    navigate('/devices');
  };

  const openDevice = (serialNumber: string) => {
    navigate(`/devices?serial=${encodeURIComponent(serialNumber)}`);
  };

  const openLocation = (item: DashboardBusiestLocationItem) => {
    navigate(`/properties/${item.scopeType}/${encodeURIComponent(item.scopeId)}/devices`);
  };

  return (
    <Box>
      <Header
        title="Dashboard"
        subtitle="Monitor current connectivity and operational attention across authorized locations."
        onRefresh={handleRefresh}
      />

      {!failure && (
        <Flex justify="flex-end" mb={3}>
          <Box minW={{ base: '100%', md: '310px' }}>
            <chakra.select
              value={scopeValue(selectedScope)}
              onChange={(event) => changeScope(event.target.value)}
              h="38px"
              width="100%"
              px={3}
              bg="#fff"
              border="1px solid"
              borderColor={themeColors.input.border}
              borderRadius="6px"
              fontSize="12px"
              aria-label="Dashboard scope"
            >
              {scopeRemoved && <option value={scopeKey} disabled>Previously selected location</option>}
              {scopeOptions.map((option) => (
                <option key={scopeValue(option)} value={scopeValue(option)}>
                  {'\u00a0'.repeat(option.depth * 3)}{option.name}
                </option>
              ))}
            </chakra.select>
          </Box>
        </Flex>
      )}
      {warning && (
        <Box mb={3} p={3} bg="#fffbeb" border="1px solid #fde68a" borderRadius="8px" color="#92400e" fontSize="12px">
          {warning}
        </Box>
      )}

      {unavailable ? (
        <Flex minH="360px" align="center" justify="center" direction="column" gap={3} bg="#fff" border="1px solid" borderColor={themeColors.panel.border} borderRadius="10px">
          <Icon name={failure === 'denied' || scopeRemoved ? 'lock' : 'alertTriangle'} size={30} color="#64748b" />
          <Text fontSize="14px" fontWeight="700">Dashboard data is unavailable</Text>
          <Text fontSize="12px" color={themeColors.text.muted}>
            {failure === 'denied'
              ? 'Access was denied. Previously cached data has been hidden.'
              : scopeRemoved
                ? 'The selected scope is no longer authorized or no longer exists. Select another authorized location.'
                : failure === 'missing'
                  ? 'The hierarchy or selected location is unavailable. Retry to check access again.'
                  : 'The authorized dashboard data could not be loaded.'}
          </Text>
          <Button size="sm" onClick={handleRefresh}>Retry</Button>
        </Flex>
      ) : retainedData && availability ? (
        <VStack align="stretch" gap={4}>
          <DashboardMetrics
            summary={retainedData.summary}
            availability={availability}
            activeIssue={issue}
            onIssue={(next) => changeIssue(issue === next ? 'all' : next)}
          />

          <SimpleGrid columns={{ base: 1, lg: 2 }} gap={4}>
            <DeviceConnectivity summary={retainedData.summary} availability={availability} onSelectStatus={openDeviceTableWithStatus} />
            <ClientBands clients={availability.clients ? retainedData.clients : undefined} />
          </SimpleGrid>

          <Box bg="#fff" border="1px solid" borderColor={themeColors.panel.border} borderRadius="10px" p={3}>
            <Flex gap={3} wrap="wrap">
              <Flex align="center" flex="1" minW="230px" border="1px solid" borderColor={themeColors.input.border} borderRadius="6px" px={3}>
                <Icon name="search" size={15} color={themeColors.text.muted} />
                <Input value={searchInput} onChange={(event) => setSearchInput(limitDashboardSearch(event.target.value))} border="none" outline="none" fontSize="12px" placeholder="Search affected locations" aria-label="Search affected locations" />
              </Flex>
              <chakra.select value={issue} onChange={(event) => changeIssue(event.target.value as DashboardIssue)} h="38px" px={3} border="1px solid" borderColor={themeColors.input.border} borderRadius="6px" fontSize="12px" aria-label="Attention issue filter">
                <option value="all">All issues</option>
                <option value="offline">Offline</option>
                <option value="unknown">Unknown connectivity</option>
              </chakra.select>
            </Flex>
          </Box>

          <SimpleGrid columns={{ base: 1, xl: 2 }} gap={4} alignItems="start">
            <AttentionLocations
              attention={attention}
              dataQuality={currentSummary?.dataQuality}
              issue={issue}
              loading={query.isFetching || query.isPending}
              error={!attention && query.isError}
              onPage={changePage}
              onInvestigate={investigate}
            />
            <CertificateExpiry
              certificates={availability.certificates ? retainedData.certificates : undefined}
              expiredItems={expiredCertView.items}
              upcomingItems={upcomingCertView.items}
              expiredTotalCount={expiredCertView.totalCount}
              upcomingTotalCount={upcomingCertView.totalCount}
              remainingExpired={expiredCertView.remaining}
              remainingUpcoming={upcomingCertView.remaining}
              expiredRefreshedAt={expiredCertView.refreshedAt}
              upcomingRefreshedAt={upcomingCertView.refreshedAt}
              expiredQuality={expiredCertView.quality}
              upcomingQuality={upcomingCertView.quality}
              loadingStatus={certLoadState.loading}
              loadError={certLoadState.error}
              onLoadMore={handleLoadMoreCertificates}
              onOpenDevice={openDevice}
            />
          </SimpleGrid>

          <BusiestLocations
            items={busiestLocationView.items}
            totalCount={busiestLocationView.totalCount}
            remaining={busiestLocationView.remaining}
            unavailable={!availability.busiestLocations && !busiestLocationView.refreshedAt}
            expandedRefreshedAt={busiestLocationView.refreshedAt}
            quality={busiestLocationView.quality}
            loading={busiestLoadState.loading}
            loadError={busiestLoadState.error}
            onLoadMore={handleLoadMoreBusiestLocations}
            onOpenLocation={openLocation}
          />

          <Flex justify="space-between" align="center" color={themeColors.text.muted} fontSize="10px">
            <Text>Authorization checked: {new Date(retainedData.dataQuality.authorizationAsOf).toLocaleString()}</Text>
            <Text>Generated: {new Date(retainedData.dataQuality.generatedAt).toLocaleString()}</Text>
          </Flex>
        </VStack>
      ) : (
        <Flex minH="420px" align="center" justify="center" direction="column" gap={3}>
          <Spinner />
          <Text fontSize="12px" color={themeColors.text.muted}>Loading authorized dashboard data…</Text>
        </Flex>
      )}
    </Box>
  );
};

export default DashboardPage;
