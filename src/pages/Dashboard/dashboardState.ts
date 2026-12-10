import type {
  DashboardBusiestLocations,
  DashboardCertificates,
  DashboardClients,
  DashboardDataQuality,
  DashboardSummaryMetrics,
  DashboardScopeType,
  PropertyTreeNode,
} from '@/api';

type Scope = { type: DashboardScopeType; id?: string };

export const scopeValue = ({ type, id }: Scope): string =>
  type === 'all' ? 'all' : `${type}:${id}`;

export type ScopeOption = Scope & { name: string; depth: number; parentKey?: string };

export const flattenScopes = (nodes: PropertyTreeNode[], depth = 0, parentKey?: string): ScopeOption[] =>
  nodes.flatMap((node) => [
    { type: node.type, id: node.id, name: node.name, depth, parentKey },
    ...flattenScopes(node.children || [], depth + 1, scopeValue(node)),
  ]);

export const hasScopeRemoval = (previous: ScopeOption[], current: ScopeOption[]): boolean => {
  const currentParents = new Map(current.map((scope) => [scopeValue(scope), scope.parentKey]));
  return previous.some((scope) => {
    const key = scopeValue(scope);
    return !currentParents.has(key) || currentParents.get(key) !== scope.parentKey;
  });
};

export const limitDashboardSearch = (value: string): string =>
  Array.from(value).slice(0, 128).join('');

export const attentionPageIndex = (requestedPage: number, totalPages: number, totalCount: number): number =>
  totalCount === 0 ? 0 : Math.min(requestedPage, Math.max(0, totalPages - 1));

export const dashboardMetricAvailability = (
  summary: DashboardSummaryMetrics,
  quality: DashboardDataQuality,
  clients?: DashboardClients,
  busiestLocations?: DashboardBusiestLocations,
  certificates?: DashboardCertificates
) => {
  const inventory = quality.inventoryAuthoritative === true;
  const connectivity = summary.statusMeasuredFor > 0 || (inventory && summary.totalDevices === 0);
  return {
    inventory,
    connectivity,
    clients: Boolean(clients && (connectivity || clients.devicesWithData > 0)),
    busiestLocations: Boolean(busiestLocations && (
      connectivity || busiestLocations.items.some((item) => item.devicesWithData > 0)
    )),
    certificates: Boolean(certificates && (
      certificates.knownExpiryDevices > 0 || certificates.unknownExpiryDevices > 0 ||
      (inventory && summary.totalDevices === 0)
    )),
  };
};

export const remainingResults = (totalCount: number, nextOffset: number | null): number =>
  nextOffset === null ? 0 : Math.max(0, totalCount - nextOffset);

export type PaginationQuality = 'partial' | 'stale' | null;

export const retainPaginationQuality = (
  previous: PaginationQuality, state?: DashboardDataQuality['state']
): PaginationQuality => {
  if (previous === 'partial' || state === 'partial') return 'partial';
  if (previous === 'stale' || state === 'stale') return 'stale';
  return null;
};

export const paginationQualityMessage = (label: string, quality: PaginationQuality): string | undefined => {
  if (quality === 'partial') return `${label} contains partial data. Results may be incomplete.`;
  if (quality === 'stale') return `${label} contains stale data. Some results may have changed.`;
  return undefined;
};
