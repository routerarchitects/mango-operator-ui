import { useQuery } from '@tanstack/react-query';
import { axiosFms, axiosMdu } from '../client';
import { normalizeSerial } from '../serial';
import { getFmsCapabilities } from './capabilities';
import { hasFmsResponseStatus, isFmsBootstrapPendingError, isFmsEndpointMissing } from './errors';
import { normalizeFmsPlatform, normalizeOffsetPage } from './normalization';
import type {
  DeviceReportSummary, FirmwareAgeStatus, FleetRevisionPage, FmsConnectedDevice, FmsDeviceInformation, FmsDeviceListPage,
  FmsDeviceStatus, FmsDeviceSummary, FmsInventoryMissingField, FmsOffsetOptions, FmsPlatform, FmsReportCount,
  FmsRevisionHistoryEntry, RevisionHistoryPage,
} from './types';

interface FirmwareAgePayload {
  serialNumber?: string;
  ageKnown?: boolean;
  latest?: boolean;
  age?: number;
  latestId?: string;
  revision?: string;
  uri?: string;
  image?: string;
  imageDate?: number;
}

// FMS also accepts serials containing punctuation. Only strip separators from a formatted MAC.
export const normalizeFmsSerial = (serial: string): string => {
  const clean = serial.trim().toLowerCase();
  return /^(?:[a-f0-9]{2}[:-]){5}[a-f0-9]{2}$/.test(clean) ? normalizeSerial(clean) : clean;
};

const uniqueSerials = (serials: readonly string[]) =>
  [...new Set(serials.map(normalizeFmsSerial).filter(Boolean))];

const unknownFirmwareAge = (): FirmwareAgeStatus => ({ status: 'unknown', ageKnown: false });

const normalizeFirmwareAge = (
  { age, latest, ageKnown, latestId, revision, uri, image, imageDate }: FirmwareAgePayload,
  supportsAgeKnownFlag: boolean,
): FirmwareAgeStatus => {
  const hasComparison = typeof age === 'number' && typeof latest === 'boolean';
  const known = hasComparison && (supportsAgeKnownFlag ? ageKnown !== false : latest || age !== 0);
  return {
    status: known ? (latest ? 'latest' : 'outdated') : 'unknown',
    ageKnown: known,
    ageSeconds: known ? age : undefined,
    latestId: latestId || undefined,
    latestRevision: revision || undefined,
    latestUri: uri || undefined,
    latestImage: image || undefined,
    latestImageDate: imageDate || undefined,
  };
};

const MAX_FIRMWARE_AGE_BATCH = 200;

export const getFirmwareAgeBatch = async (
  serials: readonly string[],
  signal?: AbortSignal,
): Promise<Record<string, FirmwareAgeStatus>> => {
  const unique = uniqueSerials(serials);
  const { supportsAgeKnownFlag } = getFmsCapabilities();
  const results = new Map(unique.map((serial) => [serial, unknownFirmwareAge()]));

  for (let offset = 0; offset < unique.length; offset += MAX_FIRMWARE_AGE_BATCH) {
    const chunk = unique.slice(offset, offset + MAX_FIRMWARE_AGE_BATCH);
    const { data } = await axiosFms.get<{ ages?: FirmwareAgePayload[] }>('firmwareAge', {
      params: { select: chunk.join(',') },
      signal,
    });
    for (const item of data.ages ?? []) {
      const serial = normalizeFmsSerial(item.serialNumber ?? '');
      if (results.has(serial)) results.set(serial, normalizeFirmwareAge(item, supportsAgeKnownFlag));
    }
  }

  return Object.fromEntries(results);
};

export const getDeviceRevisionHistory = async (
  serial: string,
  { limit = 25, offset = 0 }: FmsOffsetOptions = {},
  signal?: AbortSignal,
): Promise<RevisionHistoryPage> => {
  const params = { limit, offset };
  try {
    const { data } = await axiosFms.get<Partial<RevisionHistoryPage>>(
      `revisionHistory/${encodeURIComponent(normalizeFmsSerial(serial))}`,
      { params, signal },
    );
    const history = data.history ?? [];
    return { history, ...normalizeOffsetPage(data, params, history.length) };
  } catch (error) {
    if (hasFmsResponseStatus(error, 404)) {
      return { history: [], total: 0, ...params, hasMore: false };
    }
    throw error;
  }
};

type ReportCountPayload = FmsReportCount[] | { tagList?: FmsReportCount[] };
type DeviceReportPayload = Pick<DeviceReportSummary, 'snapshot' | 'numberOfDevices'> &
  Partial<Record<Exclude<keyof DeviceReportSummary, 'snapshot' | 'numberOfDevices'>, ReportCountPayload>>;

const reportCounts = (counts?: ReportCountPayload): FmsReportCount[] =>
  Array.isArray(counts) ? counts : counts?.tagList ?? [];

export const getDeviceReport = async (signal?: AbortSignal): Promise<DeviceReportSummary> => {
  const { data } = await axiosFms.get<DeviceReportPayload>('deviceReport', { signal });
  return {
    snapshot: data.snapshot,
    numberOfDevices: data.numberOfDevices,
    ouis: reportCounts(data.ouis),
    revisions: reportCounts(data.revisions),
    deviceTypes: reportCounts(data.deviceTypes),
    status: reportCounts(data.status),
    endPoints: reportCounts(data.endPoints),
    unknownFirmwares: reportCounts(data.unknownFirmwares),
    usingLatest: reportCounts(data.usingLatest),
    totalSecondsOld: reportCounts(data.totalSecondsOld),
  };
};

export interface FmsInventoryFilters {
  cursor?: string;
  limit?: number;
  registered?: boolean;
  incompleteMetadata?: boolean;
  missingField?: FmsInventoryMissingField;
  platform?: FmsPlatform;
  status?: FmsDeviceStatus;
  deviceType?: string;
  entityId?: string;
  venueId?: string;
  sortBy?: 'serialNumber' | 'lastUpdate' | 'status';
  sortOrder?: 'asc' | 'desc';
}

type InventoryPayload = Omit<FmsDeviceListPage, 'devices'> & {
  devices?: (Omit<FmsDeviceSummary, 'platform' | 'missingFields'> & {
    platform?: string;
    missingFields?: FmsInventoryMissingField[] | null;
  })[] | null;
};

export const getFmsInventoryDevices = async (
  filters: FmsInventoryFilters = {},
  signal?: AbortSignal,
): Promise<FmsDeviceListPage> => {
  const { data } = await axiosFms.get<InventoryPayload>('devices', { params: filters, signal });
  return {
    devices: (data.devices ?? []).map((device) => ({
      ...device,
      platform: normalizeFmsPlatform(device.platform),
      missingFields: device.missingFields ?? [],
    })),
    nextCursor: data.nextCursor || undefined,
    limit: data.limit,
    hasMore: data.hasMore,
  };
};

interface DeviceInformationPayload extends Omit<FmsDeviceInformation, 'platform' | 'history' | 'latestFirmwareAvailable'> {
  platform?: string | null;
  history?: FmsRevisionHistoryEntry[] | {
    history?: FmsRevisionHistoryEntry[];
    deviceTypes?: FmsRevisionHistoryEntry[];
  };
  currentFirmwareVersion?: string | null;
  latestFirmwareURI?: string;
  latestRevision?: string | null;
  latestFirmwareAvailable?: boolean;
  imageDate?: number;
  uri?: string | null;
}

export const getDeviceInformation = async (
  serial: string,
  signal?: AbortSignal,
): Promise<FmsDeviceInformation> => {
  const { data } = await axiosFms.get<DeviceInformationPayload>(
    `deviceInformation/${encodeURIComponent(normalizeFmsSerial(serial))}`,
    { signal },
  );
  const latestFirmware = data.latestFirmware || data.latestRevision || undefined;
  return {
    serialNumber: data.serialNumber,
    deviceType: data.deviceType || undefined,
    platform: normalizeFmsPlatform(data.platform),
    status: data.status,
    history: Array.isArray(data.history) ? data.history : data.history?.history ?? data.history?.deviceTypes ?? [],
    currentFirmware: data.currentFirmware || data.currentFirmwareVersion || undefined,
    currentFirmwareDate: data.currentFirmwareDate || undefined,
    latestFirmware,
    latestFirmwareDate: data.latestFirmwareDate || data.imageDate || undefined,
    latestUri: data.latestFirmwareURI || data.uri || undefined,
    latestFirmwareAvailable: data.latestFirmwareAvailable ?? Boolean(latestFirmware),
    activeJob: data.activeJob,
  };
};

type ConnectedDevicePayload = Omit<FmsConnectedDevice, 'platform'> & {
  platform?: string | null;
  currentFirmwareVersion?: string | null;
};

export const getConnectedDevice = async (serial: string, signal?: AbortSignal): Promise<FmsConnectedDevice> => {
  const { data } = await axiosFms.get<ConnectedDevicePayload>(
    `connectedDevice/${encodeURIComponent(normalizeFmsSerial(serial))}`,
    { signal },
  );
  const { platform, currentFirmwareVersion, ...device } = data;
  return {
    ...device,
    platform: normalizeFmsPlatform(platform),
    revision: device.revision || currentFirmwareVersion || undefined,
  };
};

export const getFirmwareAgeSingle = async (
  deviceType: string,
  revision: string,
  signal?: AbortSignal,
): Promise<FirmwareAgeStatus> => {
  try {
    const { data } = await axiosFms.get<FirmwareAgePayload>('firmwareAge', {
      params: { deviceType: deviceType.trim(), revision: revision.trim() },
      signal,
    });
    return normalizeFirmwareAge(data, getFmsCapabilities().supportsAgeKnownFlag);
  } catch (error) {
    if (hasFmsResponseStatus(error, 404)) return unknownFirmwareAge();
    throw error;
  }
};

export type FmsFleetRevisionList = 'currentList' | 'unknownList';

export const getFleetRevisions = async (
  list: FmsFleetRevisionList,
  { limit = 25, offset = 0 }: FmsOffsetOptions = {},
  signal?: AbortSignal,
): Promise<FleetRevisionPage> => {
  const { data } = await axiosFms.get<Partial<FleetRevisionPage>>('revisionHistory/000000000000', {
    params: { [list]: true, limit, offset },
    signal,
  });
  const devices = data.devices ?? [];
  return { devices, ...normalizeOffsetPage(data, { limit, offset }, devices.length) };
};

export interface DeviceFirmwareUpgradeInput {
  serialNumber: string;
  uri: string;
  keepRedirector?: boolean;
}

export const dispatchDeviceFirmwareUpgrade = async ({
  serialNumber, uri, keepRedirector = true,
}: DeviceFirmwareUpgradeInput) => {
  const clean = normalizeSerial(serialNumber);
  const { data } = await axiosMdu.post(`devices/${clean}/upgrade`, {
    serialNumber: clean,
    when: 0,
    keepRedirector,
    uri,
  });
  return data;
};

// Expose the 503 immediately so the caller can show bootstrap progress while polling.
const bootstrapQueryOptions = {
  retry: (failureCount: number, error: unknown) =>
    !isFmsBootstrapPendingError(error) && failureCount < 2,
  refetchInterval: ({ state }: { state: { error: unknown } }): number | false =>
    isFmsBootstrapPendingError(state.error) ? 5_000 : false,
};

export const useFleetFirmwareAge = (serials: readonly string[], enabled = true) => {
  const selected = uniqueSerials(serials).sort();
  return useQuery({
    queryKey: ['fms', 'firmware-age', 'fleet', selected],
    queryFn: ({ signal }) => getFirmwareAgeBatch(selected, signal),
    enabled: enabled && selected.length > 0 && !isFmsEndpointMissing(),
    staleTime: 30_000,
    ...bootstrapQueryOptions,
  });
};

export const useFirmwareAgeSingle = (deviceType = '', revision = '', enabled = true) => {
  const cleanType = deviceType.trim();
  const cleanRevision = revision.trim();
  return useQuery({
    queryKey: ['fms', 'firmware-age', cleanType, cleanRevision],
    queryFn: ({ signal }) => getFirmwareAgeSingle(cleanType, cleanRevision, signal),
    enabled: enabled && Boolean(cleanType && cleanRevision) && !isFmsEndpointMissing(),
    staleTime: 30_000,
    ...bootstrapQueryOptions,
  });
};

export const useDeviceRevisionHistory = (serial = '', options: FmsOffsetOptions = {}, enabled = true) => {
  const clean = normalizeFmsSerial(serial);
  return useQuery({
    queryKey: ['fms', 'revision-history', clean, options],
    queryFn: ({ signal }) => getDeviceRevisionHistory(clean, options, signal),
    enabled: enabled && Boolean(clean) && !isFmsEndpointMissing(),
    ...bootstrapQueryOptions,
  });
};

export const useFleetRevisions = (
  list: FmsFleetRevisionList,
  options: FmsOffsetOptions = {},
  enabled = true,
) => {
  return useQuery({
    queryKey: ['fms', 'fleet-revisions', list, options],
    queryFn: ({ signal }) => getFleetRevisions(list, options, signal),
    enabled: enabled && getFmsCapabilities().supportsFleetRevisions && !isFmsEndpointMissing(),
  });
};

export const useFmsInventoryDevices = (filters: FmsInventoryFilters = {}, enabled = true) =>
  useQuery({
    queryKey: ['fms', 'inventory', filters],
    queryFn: ({ signal }) => getFmsInventoryDevices(filters, signal),
    enabled: enabled && getFmsCapabilities().supportsInventoryHealth && !isFmsEndpointMissing(),
    ...bootstrapQueryOptions,
  });

const retryLegacyFmsEndpoint = (failureCount: number, error: unknown) =>
  !hasFmsResponseStatus(error, 404) && failureCount < 2;

export const useDeviceReport = (enabled = true) =>
  useQuery({
    queryKey: ['fms', 'device-report'],
    queryFn: ({ signal }) => getDeviceReport(signal),
    enabled: enabled && !isFmsEndpointMissing(),
    retry: retryLegacyFmsEndpoint,
  });

export const useDeviceInformation = (serial = '', enabled = true) => {
  const clean = normalizeFmsSerial(serial);
  return useQuery({
    queryKey: ['fms', 'device-information', clean],
    queryFn: ({ signal }) => getDeviceInformation(clean, signal),
    enabled: enabled && Boolean(clean) && !isFmsEndpointMissing(),
    retry: retryLegacyFmsEndpoint,
  });
};

export const useConnectedDevice = (serial = '', enabled = true) => {
  const clean = normalizeFmsSerial(serial);
  return useQuery({
    queryKey: ['fms', 'connected-device', clean],
    queryFn: ({ signal }) => getConnectedDevice(clean, signal),
    enabled: enabled && Boolean(clean) && !isFmsEndpointMissing(),
    retry: retryLegacyFmsEndpoint,
  });
};
