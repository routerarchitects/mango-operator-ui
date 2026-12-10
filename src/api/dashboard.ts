import { useQuery } from '@tanstack/react-query';
import { axiosMdu, dashboardRequestConfig } from './client';
import { retryScopeRequest, scopeAccessFailure } from './errors';
import { propertyPollingInterval, type DataQuality, type PropertyScopeType } from './properties';

export type DashboardIssue = 'all' | 'offline' | 'unknown';
export type DashboardScopeType = 'all' | PropertyScopeType;

export interface DashboardSummaryMetrics {
  totalDevices: number;
  onlineDevices: number;
  offlineDevices: number;
  unknownDevices: number;
  statusMeasuredFor: number;
  sanityMeasuredDevices: number;
  sanityUnavailableDevices: number;
  affectedLocations: number;
  onlinePercent: number | null;
  statusCoveragePercent: number | null;
}

export interface DashboardAttentionItem {
  scopeType: PropertyScopeType;
  scopeId: string;
  name: string;
  visiblePath: string[];
  totalDevices: number;
  onlineDevices: number;
  offlineDevices: number;
  unknownDevices: number;
  affectedDevices: number;
  primaryReason: Exclude<DashboardIssue, 'all'>;
}

export interface DashboardClients {
  totalClients: number;
  clients2G: number;
  clients5G: number;
  clients6G: number;
  devicesWithData: number;
}

export interface DashboardBusiestLocationItem {
  scopeType: PropertyScopeType;
  scopeId: string;
  name: string;
  visiblePath: string[];
  totalDevices: number;
  onlineDevices: number;
  devicesWithData: number;
  totalClients: number;
  clients2G: number;
  clients5G: number;
  clients6G: number;
}

export interface DashboardBusiestLocations {
  totalCount: number;
  items: DashboardBusiestLocationItem[];
}

export interface DashboardBusiestLocationPage {
  scope: { type: DashboardScopeType; id?: string; name: string };
  items: DashboardBusiestLocationItem[];
  offset: number;
  limit: number;
  totalCount: number;
  nextOffset?: number;
  dataQuality: DashboardDataQuality;
}

export interface DashboardBusiestLocationsQuery {
  scopeType: DashboardScopeType;
  scopeId?: string;
  offset: number;
  limit?: number;
}

export interface DashboardDistributionItem {
  name: string;
  count: number;
}

export interface DashboardDistribution {
  items: DashboardDistributionItem[];
  otherCount: number;
  unknownCount: number;
  distinctCount: number;
}

export interface DashboardCertificateItem {
  serialNumber: string;
  name: string;
  scopeType: PropertyScopeType;
  scopeId: string;
  locationName: string;
  expiresAt: string;
}

export interface DashboardCertificates {
  knownExpiryDevices: number;
  unknownExpiryDevices: number;
  expiredDevices: number;
  expired: DashboardCertificateItem[];
  nextExpirations: DashboardCertificateItem[];
}

export type DashboardCertificateStatus = 'expired' | 'upcoming';

export interface DashboardCertificatePage {
  scope: { type: DashboardScopeType; id?: string; name: string };
  status: DashboardCertificateStatus;
  items: DashboardCertificateItem[];
  offset: number;
  limit: number;
  totalCount: number;
  nextOffset?: number;
  dataQuality: DashboardDataQuality;
}

export interface DashboardCertificatesQuery {
  scopeType: DashboardScopeType;
  scopeId?: string;
  status: DashboardCertificateStatus;
  offset: number;
  limit?: number;
}

export interface DashboardDataQuality extends DataQuality {
  inventoryAuthoritative: boolean;
  authorizationAsOf: string;
  generatedAt: string;
}

export interface DashboardSummaryResponse {
  scope: { type: DashboardScopeType; id?: string; name: string };
  summary: DashboardSummaryMetrics;
  clients?: DashboardClients;
  busiestLocations?: DashboardBusiestLocations;
  firmware?: DashboardDistribution;
  models?: DashboardDistribution;
  certificates?: DashboardCertificates;
  attention: {
    items: DashboardAttentionItem[];
    pageIndex: number;
    pageSize: number;
    totalCount: number;
    totalPages: number;
  };
  dataQuality: DashboardDataQuality;
}

export interface DashboardSummaryFilters {
  scopeType: DashboardScopeType;
  scopeId?: string;
  issue?: DashboardIssue;
  search?: string;
  pageIndex?: number;
  pageSize?: number;
}

export const dashboardSummaryKey = (principalKey: string, filters: DashboardSummaryFilters, revision: number) =>
  ['dashboard-summary', principalKey, filters, revision] as const;

export const useDashboardSummary = (
  filters: DashboardSummaryFilters,
  principalKey: string,
  revision: number,
  enabled: boolean,
  recoveringPage: boolean
) => useQuery({
  queryKey: dashboardSummaryKey(principalKey, filters, revision),
  queryFn: async ({ signal }) => {
    const { data } = await axiosMdu.get<DashboardSummaryResponse>('dashboard/summary', {
      ...dashboardRequestConfig,
      params: filters,
      signal,
    });
    return data;
  },
  enabled: enabled && Boolean(principalKey),
  staleTime: recoveringPage ? 0 : 10_000,
  refetchInterval: (query) => scopeAccessFailure(query.state.error) ? false : propertyPollingInterval(query, 15_000),
  refetchIntervalInBackground: false,
  retry: retryScopeRequest,
});

export const fetchDashboardCertificates = async (
  params: DashboardCertificatesQuery,
  signal: AbortSignal
): Promise<DashboardCertificatePage> => {
  const { data } = await axiosMdu.get<DashboardCertificatePage>('dashboard/certificates', {
    ...dashboardRequestConfig,
    params,
    signal,
  });
  return data;
};

export const fetchDashboardBusiestLocations = async (
  params: DashboardBusiestLocationsQuery,
  signal: AbortSignal
): Promise<DashboardBusiestLocationPage> => {
  const { data } = await axiosMdu.get<DashboardBusiestLocationPage>('dashboard/busiest-locations', {
    ...dashboardRequestConfig,
    params,
    signal,
  });
  return data;
};
