import { parseLegacyRevision } from '@/api/fms/catalog';
import { normalizeFmsPlatform } from '@/api/fms/normalization';
import type { FmsReportCount } from '@/api/fms/types';
import type { EntityInfo, VenueInfo } from '@/types/managementRole';
import { formatFirmwarePlatform } from './firmwareFormat';

export const REPORT_PREVIEW_LIMIT = 10;
export const REPORT_REFRESH_COOLDOWN_SECONDS = 60;

export type DistributionSortField = 'count' | 'label';
export type DistributionSortDirection = 'asc' | 'desc';

export interface DistributionRow {
  key: string;
  rawTag: string;
  searchText: string;
  label: string;
  modalLabel?: string;
  tooltip?: string;
  value: number;
  pct: number;
  barColor: string;
  statusDotColor?: string;
  isBadge?: boolean;
  isMuted?: boolean;
}

export interface NormalizedConnectionStatus {
  key: string;
  label: string;
  color: string;
  isConnected: boolean;
  isUnknown: boolean;
}

export const percentOf = (part: number, total: number): number =>
  total > 0 ? Math.min(100, Math.round((part / total) * 100)) : 0;

export const totalCount = (counts: FmsReportCount[]): number =>
  counts.reduce((total, { value }) => total + value, 0);

/**
 * Normalizes backend connection status strings into consistent operator-facing
 * labels and colors.
 */
export const normalizeConnectionStatus = (
  tag: string,
  fallbackColor = '#64748b',
): NormalizedConnectionStatus => {
  const trimmed = tag.trim();
  const normalized = trimmed.toLowerCase();
  if (normalized === 'connected' || normalized === 'online') {
    return { key: 'connected', label: 'Connected', color: '#16a34a', isConnected: true, isUnknown: false };
  }
  if (normalized === 'disconnected' || normalized === 'offline' || normalized === 'not connected') {
    return { key: 'disconnected', label: 'Disconnected', color: '#dc2626', isConnected: false, isUnknown: false };
  }
  if (!normalized || normalized === 'unknown') {
    return { key: 'unknown', label: 'Unknown', color: '#64748b', isConnected: false, isUnknown: true };
  }
  return {
    key: `other:${normalized}`,
    label: trimmed,
    color: fallbackColor,
    isConnected: false,
    isUnknown: false,
  };
};

export interface AggregatedStatusEntry {
  key: string;
  rawTags: string[];
  label: string;
  color: string;
  isUnknown: boolean;
  value: number;
}

/**
 * Merges status aliases (e.g., `not connected` + `offline`) into single
 * operator-facing buckets before calculating shares, and computes connected total.
 */
export const aggregateStatusCounts = (
  rows: FmsReportCount[],
  fallbackColor = '#16a34a',
): { connectedCount: number; entries: AggregatedStatusEntry[] } => {
  let connectedCount = 0;
  const buckets = new Map<string, AggregatedStatusEntry>();

  for (const { tag, value } of rows) {
    const status = normalizeConnectionStatus(tag, fallbackColor);
    if (status.isConnected) connectedCount += value;
    const existing = buckets.get(status.key);
    if (existing) {
      existing.value += value;
      if (!existing.rawTags.includes(tag)) existing.rawTags.push(tag);
    } else {
      buckets.set(status.key, {
        key: status.key,
        rawTags: [tag],
        label: status.label,
        color: status.color,
        isUnknown: status.isUnknown,
        value,
      });
    }
  }

  return { connectedCount, entries: [...buckets.values()] };
};

/**
 * Computes remaining cooldown seconds (0..60) after the latest snapshot or
 * manual refresh request, clamping against server/client clock skew.
 */
export const getRefreshCooldownSeconds = (
  snapshotSeconds?: number,
  lastRequestedAtMs?: number,
  nowMs = Date.now(),
): number => {
  const snapshotMs = snapshotSeconds && snapshotSeconds > 0
    ? Math.min(nowMs, snapshotSeconds * 1_000)
    : 0;
  const anchorMs = Math.max(snapshotMs, lastRequestedAtMs ?? 0);
  if (anchorMs <= 0) return 0;
  const remainingMs = anchorMs + REPORT_REFRESH_COOLDOWN_SECONDS * 1_000 - nowMs;
  if (remainingMs <= 0) return 0;
  return Math.min(REPORT_REFRESH_COOLDOWN_SECONDS, Math.ceil(remainingMs / 1_000));
};

/**
 * Formats a revision tag for compact overview cards (showing the `TIP-...`
 * half when present) while keeping the full raw string for tooltips and modals.
 */
export const formatRevisionDisplay = (
  tag: string,
): { label: string; modalLabel?: string; tooltip?: string; isMuted?: boolean } => {
  const trimmed = tag.trim();
  if (!trimmed) {
    return { label: 'Unknown Revision', isMuted: true };
  }
  const parsed = parseLegacyRevision(trimmed);
  if (parsed.prefix) {
    return {
      label: parsed.suffix,
      modalLabel: trimmed,
      tooltip: trimmed,
    };
  }
  return { label: trimmed };
};

export const formatEndpointDisplay = (
  tag: string,
): { label: string; isMuted?: boolean } => {
  const trimmed = tag.trim();
  if (!trimmed) {
    return { label: 'No Gateway Recorded', isMuted: true };
  }
  return { label: trimmed };
};

const buildHierarchyPath = (
  venue: VenueInfo,
  venuesById: Map<string, VenueInfo>,
  entitiesById: Map<string, EntityInfo>,
): { immediateParentName?: string; fullPath: string } => {
  const venueNames: string[] = [];
  const seenVenues = new Set<string>([venue.id]);
  let cursor: VenueInfo | undefined = venue;
  let inheritedEntityId = venue.entity?.trim() || '';

  while (cursor?.parent) {
    const parentId = cursor.parent.trim();
    if (!parentId || seenVenues.has(parentId)) break;
    seenVenues.add(parentId);
    const parentVenue = venuesById.get(parentId);
    if (!parentVenue) break;
    const parentName = parentVenue.name?.trim();
    if (parentName) venueNames.unshift(parentName);
    if (!inheritedEntityId && parentVenue.entity?.trim()) {
      inheritedEntityId = parentVenue.entity.trim();
    }
    cursor = parentVenue;
  }

  const entityNames: string[] = [];
  const seenEntities = new Set<string>();
  let entityId = inheritedEntityId;
  while (entityId && !seenEntities.has(entityId)) {
    seenEntities.add(entityId);
    const entity = entitiesById.get(entityId);
    if (!entity) break;
    const entityName = entity.name?.trim();
    if (entityName) entityNames.unshift(entityName);
    entityId = entity.parent?.trim() || '';
  }

  const immediateParentName = venueNames.at(-1) ?? entityNames.at(-1);
  const fullParts = [...entityNames, ...venueNames, venue.name.trim()];
  return {
    immediateParentName,
    fullPath: `${fullParts.join(' / ')} (${venue.id})`,
  };
};

/**
 * Formats a Venue report bucket uniformly: `Unassigned` badge for the
 * unassigned bucket, `Venue · Immediate Parent` with full path + ID tooltip
 * for resolved venues, and the raw ID when unresolved.
 */
export const formatVenueDisplay = (
  tag: string,
  venuesById: Map<string, VenueInfo>,
  entitiesById: Map<string, EntityInfo>,
): { label: string; tooltip?: string; isBadge?: boolean } => {
  if (tag === 'unassigned') {
    return { label: 'Unassigned', isBadge: true };
  }
  const venue = venuesById.get(tag);
  const name = venue?.name?.trim();
  if (!venue || !name) {
    return { label: tag };
  }
  const { immediateParentName, fullPath } = buildHierarchyPath(venue, venuesById, entitiesById);
  return {
    label: immediateParentName ? `${name} · ${immediateParentName}` : name,
    tooltip: fullPath,
  };
};

export type DistributionKind =
  | 'revisions'
  | 'deviceTypes'
  | 'status'
  | 'ouis'
  | 'endPoints'
  | 'venues'
  | 'platforms';

export interface BuildDistributionRowsInput {
  kind: DistributionKind;
  rawRows: FmsReportCount[];
  totalDevices: number;
  barColor: string;
  venuesById?: Map<string, VenueInfo>;
  entitiesById?: Map<string, EntityInfo>;
}

/**
 * Derives full-precision share percentages and display metadata for every entry
 * in a distribution before sorting, searching, or pagination.
 */
export const buildDistributionRows = ({
  kind,
  rawRows,
  totalDevices,
  barColor,
  venuesById = new Map(),
  entitiesById = new Map(),
}: BuildDistributionRowsInput): DistributionRow[] => {
  const distTotal = totalCount(rawRows) || totalDevices;

  if (kind === 'status') {
    const { entries } = aggregateStatusCounts(rawRows, barColor);
    return entries.map((entry) => ({
      key: entry.key,
      rawTag: entry.rawTags.join(' '),
      searchText: `${entry.label} ${entry.rawTags.join(' ')}`.toLowerCase(),
      label: entry.label,
      value: entry.value,
      pct: percentOf(entry.value, distTotal),
      barColor: entry.color,
      statusDotColor: entry.color,
      isMuted: entry.isUnknown,
    }));
  }

  const seenKeys = new Map<string, number>();
  const uniqueKey = (raw: string) => {
    const count = seenKeys.get(raw) ?? 0;
    seenKeys.set(raw, count + 1);
    return count === 0 ? raw : `${raw}__${count}`;
  };

  return rawRows.map(({ tag, value }) => {
    let label = tag.trim() || '—';
    let modalLabel: string | undefined;
    let tooltip: string | undefined;
    let isBadge = false;
    let isMuted = false;

    if (kind === 'revisions') {
      const formatted = formatRevisionDisplay(tag);
      label = formatted.label;
      modalLabel = formatted.modalLabel;
      tooltip = formatted.tooltip;
      isMuted = Boolean(formatted.isMuted);
    } else if (kind === 'endPoints') {
      const formatted = formatEndpointDisplay(tag);
      label = formatted.label;
      isMuted = Boolean(formatted.isMuted);
    } else if (kind === 'venues') {
      const formatted = formatVenueDisplay(tag, venuesById, entitiesById);
      label = formatted.label;
      tooltip = formatted.tooltip;
      isBadge = Boolean(formatted.isBadge);
    } else if (kind === 'platforms') {
      label = tag === 'unknown' ? 'Unknown' : formatFirmwarePlatform(normalizeFmsPlatform(tag));
      isMuted = tag === 'unknown';
    }

    const searchParts = [label, modalLabel, tooltip, tag].filter(Boolean);
    return {
      key: uniqueKey(tag),
      rawTag: tag,
      searchText: searchParts.join(' ').toLowerCase(),
      label,
      modalLabel,
      tooltip,
      value,
      pct: percentOf(value, distTotal),
      barColor,
      isBadge,
      isMuted,
    };
  });
};

export const sortDistributionRows = (
  rows: DistributionRow[],
  sortField: DistributionSortField = 'count',
  sortDirection: DistributionSortDirection = 'desc',
): DistributionRow[] => {
  const dir = sortDirection === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sortField === 'count') {
      if (a.value !== b.value) return (a.value - b.value) * dir;
      const byLabel = a.label.localeCompare(b.label);
      return byLabel !== 0 ? byLabel : a.rawTag.localeCompare(b.rawTag);
    }
    const byLabel = a.label.localeCompare(b.label) * dir;
    if (byLabel !== 0) return byLabel;
    if (a.value !== b.value) return b.value - a.value;
    return a.rawTag.localeCompare(b.rawTag);
  });
};

export const filterDistributionRows = (
  rows: DistributionRow[],
  query: string,
): DistributionRow[] => {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return rows;
  return rows.filter((row) => row.searchText.includes(normalized));
};

export const clampPageIndex = (
  pageIndex: number,
  totalItems: number,
  pageSize: number,
): number => {
  if (totalItems <= 0 || pageSize <= 0) return 0;
  const maxPage = Math.max(0, Math.ceil(totalItems / pageSize) - 1);
  return Math.min(Math.max(0, pageIndex), maxPage);
};
