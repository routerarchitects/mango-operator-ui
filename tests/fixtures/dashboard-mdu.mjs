import { AxiosError } from 'axios';

export const endpoints = {
  tree: 'properties/tree',
  summary: 'dashboard/summary',
  certificates: 'dashboard/certificates',
  busiest: 'dashboard/busiest-locations',
};

const summaryTime = '2026-11-19T13:00:00Z';
export const pageTimes = {
  expired: '2026-11-19T13:10:00Z',
  upcoming: '2026-11-19T13:11:00Z',
  busiest: '2026-11-19T13:12:00Z',
};
const dataQuality = (asOf, state = 'complete') => ({
  asOf, generatedAt: asOf, authorizationAsOf: asOf, inventoryAuthoritative: true, state,
});
const property = { id: 'property-a', type: 'property', name: 'Test Property' };
const venue = { id: 'venue-a', type: 'venue', name: 'Test Venue', children: [] };
const locationFields = {
  scopeType: venue.type,
  scopeId: venue.id,
  visiblePath: [property.name, venue.name],
  onlineDevices: 1,
  totalDevices: 3,
  devicesWithData: 1,
  totalClients: 4,
  clients2G: 1,
  clients5G: 3,
  clients6G: 0,
};

export const location = (name, scopeId = venue.id) => ({ ...locationFields, name, scopeId });
const certificate = (name, status) => ({
  name, serialNumber: name, scopeType: venue.type, scopeId: venue.id, locationName: venue.name,
  expiresAt: status === 'expired' ? '2020-01-01T00:00:00Z' : '2099-01-01T00:00:00Z',
});

export const dashboardSummary = (updated, hasVenue) => ({
  scope: { type: 'all', name: 'All authorized locations' },
  summary: {
    totalDevices: updated ? 47 : 40, onlineDevices: 1, offlineDevices: 1, unknownDevices: updated ? 45 : 38,
    statusMeasuredFor: 2, sanityMeasuredDevices: 1, sanityUnavailableDevices: 0, affectedLocations: 1,
    onlinePercent: updated ? 2.1 : 2.5, statusCoveragePercent: updated ? 4.3 : 5,
  },
  attention: {
    items: hasVenue ? [{
      ...location(venue.name), offlineDevices: 1, unknownDevices: 1, affectedDevices: 2, primaryReason: 'offline',
    }] : [],
    pageIndex: 0, pageSize: 10, totalCount: hasVenue ? 1 : 0, totalPages: 1,
  },
  certificates: {
    knownExpiryDevices: updated ? 33 : 24,
    unknownExpiryDevices: 0,
    expiredDevices: updated ? 19 : 12,
    expired: hasVenue ? [certificate(updated ? 'New expired preview' : 'Expired preview', 'expired')] : [],
    nextExpirations: hasVenue ? [certificate(updated ? 'New upcoming preview' : 'Upcoming preview', 'upcoming')] : [],
  },
  busiestLocations: {
    totalCount: updated ? 18 : 10,
    items: hasVenue ? [location(updated ? 'New busiest preview' : 'Busiest preview')] : [],
  },
  dataQuality: dataQuality(updated ? '2026-11-19T13:15:00Z' : summaryTime),
});

export function deferred() {
  let resolve;
  const promise = new Promise((finish) => { resolve = finish; });
  return { promise, resolve };
}

export function mockDashboardMdu() {
  const calls = [];
  const failures = new Map();
  const pending = new Map();
  const pageQuality = new Map();
  const state = { hasVenue: true, updated: false };

  async function adapter(config) {
    const { url, params, signal } = config;
    calls.push({ url, params, signal });
    const delayed = pending.get(url);
    if (delayed) pending.delete(url);
    const failure = failures.get(url);
    let data;
    if (delayed) {
      // Deliberately let the transport return a late response even after abort.
      data = await delayed.promise;
    } else if (url === endpoints.tree) {
      data = { nodes: [{ ...property, children: state.hasVenue ? [venue] : [] }] };
    } else if (url === endpoints.summary) {
      data = dashboardSummary(state.updated, state.hasVenue);
    } else if (url === endpoints.certificates) {
      const { status } = params;
      data = {
        items: [certificate(status === 'expired' ? 'Expanded expired' : 'Expanded upcoming', status)],
        totalCount: status === 'expired' ? 12 : 15,
        nextOffset: status === 'expired' ? 5 : 6,
        dataQuality: dataQuality(pageTimes[status], pageQuality.get(status)),
      };
    } else if (url === endpoints.busiest) {
      data = {
        items: [location('Expanded busiest', 'venue-b')],
        totalCount: 17,
        nextOffset: 7,
        dataQuality: dataQuality(pageTimes.busiest, pageQuality.get('busiest')),
      };
    } else {
      throw new Error(`Unexpected request: ${url}`);
    }

    if (failure === 'timeout') throw new AxiosError('Request timed out', 'ECONNABORTED', config);
    const response = { status: failure ?? 200, data, headers: {}, config };
    if (failure) throw new AxiosError(`HTTP ${failure}`, 'ERR_BAD_RESPONSE', config, undefined, response);
    return response;
  }

  return { adapter, calls, failures, pending, pageQuality, state };
}
