import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { axiosFms } from '../client';
import { isAuthorizationError } from '../errors';
import { getFmsCapabilities } from './capabilities';
import { hasFmsResponseStatus, isFmsEndpointMissing } from './errors';
import { normalizeFmsPlatform, normalizeOffsetPage } from './normalization';
import type {
  FirmwareItem, FirmwareListPage, FirmwareNote, FmsOffsetOptions, FmsOffsetPage, FmsPlatform,
} from './types';

export interface FirmwareListOptions extends FmsOffsetOptions {
  deviceType?: string;
  revision?: string;
  rcOnly?: boolean;
}

type FirmwarePayload = Omit<FirmwareItem, 'platform'> & {
  platform?: string;
  deviceClass?: string;
};

interface FirmwareListPayload extends Partial<FmsOffsetPage> {
  firmwares?: FirmwarePayload[];
}

export interface ParsedLegacyRevision {
  prefix?: string;
  suffix: string;
}

/**
 * Splits a legacy OWFMS revision string (`<build-prefix> / <TIP-revision>`)
 * around a single slash, trimming whitespace on both sides.
 */
export const parseLegacyRevision = (revision: string): ParsedLegacyRevision => {
  const trimmed = revision.trim();
  const tokens = trimmed.split('/');
  if (tokens.length === 2) {
    const prefix = tokens[0].trim();
    const suffix = tokens[1].trim();
    if (prefix && suffix) return { prefix, suffix };
  }
  return { suffix: trimmed };
};

export const isLegacyReleaseCandidate = (revision: string): boolean => {
  const { prefix, suffix } = parseLegacyRevision(revision);
  return Boolean(prefix) && suffix.startsWith('TIP-v');
};

/**
 * Compares a catalog revision against a device's running firmware.
 * Mango FMS requires exact trimmed equality; legacy OWFMS also matches
 * whitespace-normalized `prefix/suffix` equivalents and short `suffix`
 * strings without collapsing two distinct full builds.
 */
export const isMatchingFirmwareRevision = (
  candidateRevision?: string,
  runningRevision?: string,
  legacy = false,
): boolean => {
  const candidate = candidateRevision?.trim();
  const running = runningRevision?.trim();
  if (!candidate || !running) return false;
  if (candidate === running) return true;
  if (!legacy) return false;

  const parsedCandidate = parseLegacyRevision(candidate);
  const parsedRunning = parseLegacyRevision(running);
  if (parsedCandidate.prefix && parsedRunning.prefix) {
    return parsedCandidate.prefix === parsedRunning.prefix &&
      parsedCandidate.suffix === parsedRunning.suffix;
  }
  return parsedCandidate.suffix === parsedRunning.suffix;
};

const normalizeFirmware = (
  { deviceClass, platform, ...firmware }: FirmwarePayload,
  legacy = getFmsCapabilities().flavor === 'owfms',
): FirmwareItem => ({
  ...firmware,
  platform: normalizeFmsPlatform(platform ?? deviceClass),
  isRC: legacy ? isLegacyReleaseCandidate(firmware.revision) : firmware.isRC,
});

const LEGACY_RC_SCAN_BATCH_SIZE = 500;

interface LegacyRcScanCacheEntry {
  items: FirmwareItem[];
  nextSourceOffset: number;
  done: boolean;
}

const legacyRcScanCache = new Map<string, LegacyRcScanCacheEntry>();

const getLegacyReleaseCandidatesPage = async (
  deviceType: string | undefined,
  { limit, offset }: Required<FmsOffsetOptions>,
  signal?: AbortSignal,
): Promise<FirmwareListPage> => {
  const key = deviceType?.trim() ?? '';
  let entry = legacyRcScanCache.get(key);
  if (!entry) {
    entry = { items: [], nextSourceOffset: 0, done: false };
    legacyRcScanCache.set(key, entry);
  }

  // owfms applies rcOnly after its database LIMIT/OFFSET. Scan in large batches and cache progress
  // so subsequent pages resume from nextSourceOffset instead of restarting from offset 0.
  while (!entry.done && entry.items.length <= offset + limit) {
    const { data } = await axiosFms.get<FirmwareListPayload>('firmwares', {
      params: { deviceType, limit: LEGACY_RC_SCAN_BATCH_SIZE, offset: entry.nextSourceOffset },
      signal,
    }).catch((error: unknown) => {
      if (deviceType && hasFmsResponseStatus(error, 404)) return { data: { firmwares: [] } };
      throw error;
    });
    const sourceItems = data.firmwares ?? [];
    for (const firmware of sourceItems) {
      const item = normalizeFirmware(firmware, true);
      if (item.isRC) entry.items.push(item);
    }
    entry.nextSourceOffset += sourceItems.length;
    if (sourceItems.length < LEGACY_RC_SCAN_BATCH_SIZE) {
      entry.done = true;
    }
  }

  return {
    items: entry.items.slice(offset, offset + limit),
    limit,
    offset,
    hasMore: entry.items.length > offset + limit || !entry.done,
  };
};

export const getFirmwaresPage = async (
  { limit = 25, offset = 0, ...filters }: FirmwareListOptions = {},
  signal?: AbortSignal,
): Promise<FirmwareListPage> => {
  const legacy = getFmsCapabilities().flavor === 'owfms';
  if (legacy && filters.rcOnly) {
    return getLegacyReleaseCandidatesPage(filters.deviceType, { limit, offset }, signal);
  }

  const { data } = await axiosFms.get<FirmwareListPayload>('firmwares', {
    params: { ...filters, limit, offset },
    signal,
  });
  const items = (data.firmwares ?? []).map((firmware) => normalizeFirmware(firmware, legacy));
  return { items, ...normalizeOffsetPage(data, { limit, offset }, items.length) };
};

export interface FirmwareUploadInput {
  deviceType: string;
  platform: FmsPlatform;
  revision: string;
  isRC: boolean;
  release?: string;
  description?: string;
  imageDate?: number;
  firmwareHash?: string;
  notes?: FirmwareNote[];
  firmware: File;
}

const FIRMWARE_UPLOAD_TIMEOUT_MS = 10 * 60_000;

export const uploadFirmwareMultipart = async ({
  deviceType, platform, revision, isRC, release, description, imageDate, firmwareHash, notes, firmware,
}: FirmwareUploadInput): Promise<FirmwareItem> => {
  const form = new FormData();
  form.append('deviceType', deviceType);
  form.append('platform', platform);
  form.append('revision', revision);
  form.append('isRC', String(isRC));
  if (release !== undefined) form.append('release', release);
  if (description !== undefined) form.append('description', description);
  if (imageDate !== undefined) form.append('imageDate', String(imageDate));
  if (firmwareHash !== undefined) form.append('firmwareHash', firmwareHash);
  if (notes !== undefined) form.append('notes', JSON.stringify(notes));
  // Mango FMS streams the binary and requires all metadata to precede it.
  form.append('firmware', firmware);

  const { data } = await axiosFms.post<FirmwarePayload>('firmware', form, {
    headers: { 'Content-Type': undefined },
    timeout: FIRMWARE_UPLOAD_TIMEOUT_MS,
  });
  return normalizeFirmware(data);
};

export const getFirmwareById = async (id: string, signal?: AbortSignal): Promise<FirmwareItem> => {
  const { data } = await axiosFms.get<FirmwarePayload>(`firmware/${encodeURIComponent(id.trim())}`, { signal });
  return normalizeFirmware(data);
};

export interface FirmwareMetadataUpdate {
  id: string;
  description: string;
  notes: FirmwareNote[];
}

export const updateFirmwareMetadata = async ({
  id, description, notes,
}: FirmwareMetadataUpdate): Promise<FirmwareItem> => {
  const { data } = await axiosFms.put<FirmwarePayload>(
    `firmware/${encodeURIComponent(id.trim())}`,
    { description, notes },
  );
  return normalizeFirmware(data);
};

export const syncS3Catalog = async (): Promise<unknown> => {
  const { data } = await axiosFms.put('firmwares?update=true');
  return data;
};

const S3_SYNC_POLL_INTERVAL_MS = 2_000;
const S3_SYNC_CONFIRMATION_TIMEOUT_MS = 60_000;

const getS3CatalogUpdateTime = async (signal: AbortSignal): Promise<number | undefined> => {
  const { data } = await axiosFms.get<{ lastUpdateTime?: number }>('firmwares?updateTimeOnly=true', { signal });
  const timestamp = data?.lastUpdateTime;
  return typeof timestamp === 'number' && Number.isFinite(timestamp) ? timestamp : undefined;
};

const requestS3CatalogSync = async () => {
  const previousUpdate = await getS3CatalogUpdateTime(AbortSignal.timeout(S3_SYNC_POLL_INTERVAL_MS))
    .catch(() => undefined);
  await syncS3Catalog();
  return previousUpdate;
};

const waitForS3CatalogPoll = (signal: AbortSignal) => new Promise<void>((resolve) => {
  const finish = () => {
    clearTimeout(timer);
    signal.removeEventListener('abort', finish);
    resolve();
  };
  const timer = setTimeout(finish, S3_SYNC_POLL_INTERVAL_MS);
  signal.addEventListener('abort', finish, { once: true });
});

const waitForS3CatalogUpdate = async (previousUpdate: number, signal: AbortSignal): Promise<boolean> => {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), S3_SYNC_CONFIRMATION_TIMEOUT_MS);
  const pollSignal = AbortSignal.any([signal, deadline.signal]);
  try {
    while (!pollSignal.aborted) {
      await waitForS3CatalogPoll(pollSignal);
      if (pollSignal.aborted) break;
      const timestamp = await getS3CatalogUpdateTime(pollSignal).catch(() => undefined);
      if (timestamp !== undefined && timestamp !== previousUpdate) return true;
    }
    return false;
  } finally {
    clearTimeout(timer);
  }
};

export const FIRMWARE_CATALOG_STALE_TIME_MS = 30_000;

const FIRMWARE_DEVICE_CATALOG_KEY = ['firmware-device-catalog'] as const;
const AVAILABLE_FIRMWARE_KEY = ['available-firmware'] as const;

export interface MergedDeviceTypeCatalog {
  deviceClasses: string[];
  deviceTypes: string[];
  deviceTypesByClass: Record<string, string[]>;
  missingDeviceTypes: Set<string>;
}

export interface DeviceTypeSetPayload {
  deviceTypes?: string[];
  deviceClasses?: string[];
  deviceTypesByClass?: Record<string, string[]>;
}

export interface DeviceTypeInfoResponse extends DeviceTypeSetPayload {
  missingDeviceSet?: DeviceTypeSetPayload;
}

const isStringArray = (val: unknown): val is string[] =>
  Array.isArray(val) && val.every((item) => typeof item === 'string');

const isValidDeviceSetPayload = (data: unknown): data is DeviceTypeSetPayload =>
  !!data &&
  typeof data === 'object' &&
  !Array.isArray(data) &&
  isStringArray((data as DeviceTypeSetPayload).deviceTypes) &&
  isStringArray((data as DeviceTypeSetPayload).deviceClasses) &&
  !!(data as DeviceTypeSetPayload).deviceTypesByClass &&
  typeof (data as DeviceTypeSetPayload).deviceTypesByClass === 'object' &&
  !Array.isArray((data as DeviceTypeSetPayload).deviceTypesByClass) &&
  Object.values((data as DeviceTypeSetPayload).deviceTypesByClass!).every(isStringArray);

export const mergeDeviceTypeCatalogs = (
  deviceSetInfo?: DeviceTypeSetPayload | null,
  missingDeviceSetInfo?: DeviceTypeSetPayload | null
): MergedDeviceTypeCatalog => {
  const deviceClasses = Array.from(
    new Set([...(deviceSetInfo?.deviceClasses || []), ...(missingDeviceSetInfo?.deviceClasses || [])])
  );

  const deviceTypesByClass: Record<string, string[]> = {};
  const allClasses = new Set([
    ...Object.keys(deviceSetInfo?.deviceTypesByClass || {}),
    ...Object.keys(missingDeviceSetInfo?.deviceTypesByClass || {}),
  ]);
  for (const cls of allClasses) {
    deviceTypesByClass[cls] = Array.from(
      new Set([
        ...(deviceSetInfo?.deviceTypesByClass?.[cls] || []),
        ...(missingDeviceSetInfo?.deviceTypesByClass?.[cls] || []),
      ])
    );
  }

  const availableTypes = new Set<string>(deviceSetInfo?.deviceTypes || []);
  for (const types of Object.values(deviceSetInfo?.deviceTypesByClass || {})) {
    for (const t of types || []) availableTypes.add(t);
  }

  const missingDeviceTypes = new Set<string>();
  for (const t of missingDeviceSetInfo?.deviceTypes || []) {
    if (!availableTypes.has(t)) missingDeviceTypes.add(t);
  }
  for (const types of Object.values(missingDeviceSetInfo?.deviceTypesByClass || {})) {
    for (const t of types || []) {
      if (!availableTypes.has(t)) missingDeviceTypes.add(t);
    }
  }

  return {
    deviceClasses,
    deviceTypes: Array.from(new Set([...availableTypes, ...missingDeviceTypes])),
    deviceTypesByClass,
    missingDeviceTypes,
  };
};

const getUnifiedDeviceTypeCatalog = async (
  signal: AbortSignal
): Promise<MergedDeviceTypeCatalog> => {
  const { data } = await axiosFms.get<DeviceTypeInfoResponse>('firmwares?deviceSet=true', {
    signal,
  });
  const missingDeviceSet = getFmsCapabilities().supportsMissingDeviceSet ? data?.missingDeviceSet : undefined;
  if (!isValidDeviceSetPayload(data) ||
      (missingDeviceSet !== undefined && !isValidDeviceSetPayload(missingDeviceSet))) {
    throw new Error('FMS returned an invalid hardware catalog.');
  }
  return mergeDeviceTypeCatalogs(data, missingDeviceSet);
};

export const useMergedDeviceTypeCatalog = (enabled = true) => {
  const { data, isPending, isFetching, isError, error, refetch } = useQuery({
    queryKey: FIRMWARE_DEVICE_CATALOG_KEY,
    queryFn: ({ signal }) => getUnifiedDeviceTypeCatalog(signal),
    staleTime: FIRMWARE_CATALOG_STALE_TIME_MS,
    refetchInterval: FIRMWARE_CATALOG_STALE_TIME_MS,
    enabled: (query) => enabled && !isAuthorizationError(query.state.error),
  });

  return {
    mergedCatalog: enabled && !isAuthorizationError(error) ? data : undefined,
    isLoading: enabled && isPending,
    failures: isError ? ['device-type catalog'] : [],
    error: isError ? error : null,
    isFetching,
    refetch: () => refetch({ cancelRefetch: false }),
  };
};

export const invalidateFirmwareCatalogQueries = (
  client: Pick<QueryClient, 'cancelQueries' | 'invalidateQueries'>
): void => {
  legacyRcScanCache.clear();
  // A firmware mutation needs a new catalog snapshot even if a pre-mutation refresh is in flight.
  void client.cancelQueries({ queryKey: FIRMWARE_DEVICE_CATALOG_KEY });
  void client.cancelQueries({ queryKey: AVAILABLE_FIRMWARE_KEY });
  void client.cancelQueries({ queryKey: ['fms', 'firmware-age'] });
  void client.cancelQueries({ queryKey: ['fms', 'device-report'] });
  void client.invalidateQueries({ queryKey: FIRMWARE_DEVICE_CATALOG_KEY });
  void client.invalidateQueries({ queryKey: AVAILABLE_FIRMWARE_KEY });
  void client.invalidateQueries({ queryKey: ['fms', 'firmware-age'] });
  void client.invalidateQueries({ queryKey: ['fms', 'device-report'] });
};

export const uploadFirmware = async (payload: Record<string, unknown> | FormData): Promise<unknown> => {
  const res = await axiosFms.post('firmware', payload);
  return res.data;
};

export const useUploadFirmware = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: uploadFirmware,
    onSuccess: () => {
      invalidateFirmwareCatalogQueries(queryClient);
    },
  });
};

export const deleteFirmware = async (firmwareId: string): Promise<unknown> => {
  const clean = firmwareId.trim();
  const res = await axiosFms.delete(`firmware/${encodeURIComponent(clean)}`);
  return res.data;
};

export const useDeleteFirmware = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteFirmware,
    onSuccess: () => {
      invalidateFirmwareCatalogQueries(queryClient);
    },
  });
};

export interface FmsFirmwareItem {
  id?: string;
  deviceType?: string;
  platform?: string;
  deviceClass?: string;
  revision?: string;
  uri?: string;
  imageDate?: number | string;
  size?: number;
  digest?: string;
  isRC?: boolean;
}

export interface FmsFirmwaresResponse {
  firmwares?: FmsFirmwareItem[];
}

export const getAvailableFirmwares = async (
  deviceType: string,
  signal?: AbortSignal,
): Promise<FmsFirmwareItem[]> => {
  const clean = deviceType?.trim();
  if (!clean) return [];

  const limit = 500;
  let offset = 0;
  const firmwares: FmsFirmwareItem[] = [];
  let batch: FmsFirmwareItem[];

  do {
    const res = await axiosFms.get<FmsFirmwaresResponse>(
      `firmwares?deviceType=${encodeURIComponent(clean)}&limit=${limit}&offset=${offset}`,
      { signal },
    );
    batch = res.data?.firmwares || [];
    firmwares.push(...batch);
    offset += limit;
  } while (batch.length === limit);

  return firmwares;
};

export const useGetAvailableFirmware = (deviceType?: string) => {
  const clean = (deviceType || '').trim();
  return useQuery({
    queryKey: [...AVAILABLE_FIRMWARE_KEY, clean],
    queryFn: ({ signal }) => getAvailableFirmwares(clean, signal),
    enabled: Boolean(clean),
    staleTime: 0,
  });
};

export const useGetFirmwaresPage = (options: FirmwareListOptions = {}, enabled = true) =>
  useQuery({
    queryKey: [...AVAILABLE_FIRMWARE_KEY, 'page', options],
    queryFn: ({ signal }) => getFirmwaresPage(options, signal),
    enabled: enabled && !isFmsEndpointMissing(),
  });

export const useGetFirmwareByRevision = (deviceType = '', revision = '', enabled = true) => {
  const cleanType = deviceType.trim();
  const cleanRevision = revision.trim();
  return useQuery({
    queryKey: [...AVAILABLE_FIRMWARE_KEY, 'by-revision', cleanType, cleanRevision],
    queryFn: ({ signal }) => getFirmwaresPage(
      { deviceType: cleanType, revision: cleanRevision, limit: 1, offset: 0 },
      signal,
    ).then((page) => page.items[0]),
    enabled: enabled && Boolean(cleanType && cleanRevision) && !isFmsEndpointMissing(),
  });
};

export const useGetFirmwareById = (id = '', enabled = true) => {
  const clean = id.trim();
  return useQuery({
    queryKey: [...AVAILABLE_FIRMWARE_KEY, 'detail', clean],
    queryFn: ({ signal }) => getFirmwareById(clean, signal),
    enabled: enabled && Boolean(clean) && !isFmsEndpointMissing(),
  });
};

export const useUploadFirmwareMultipart = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: uploadFirmwareMultipart,
    onSuccess: () => invalidateFirmwareCatalogQueries(queryClient),
  });
};

export const useUpdateFirmwareMetadata = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateFirmwareMetadata,
    onSuccess: () => invalidateFirmwareCatalogQueries(queryClient),
  });
};

export const useSyncS3Catalog = () => {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: requestS3CatalogSync,
    onSuccess: (previousUpdate) => {
      if (previousUpdate === undefined) {
        invalidateFirmwareCatalogQueries(queryClient);
      }
    },
  });
  const previousUpdate = mutation.data;
  const canCheckCatalog = mutation.isSuccess && previousUpdate !== undefined;
  const confirmation = useQuery({
    queryKey: ['s3-catalog-sync', mutation.submittedAt, previousUpdate],
    enabled: canCheckCatalog,
    queryFn: async ({ signal }) => {
      if (previousUpdate === undefined) return false;
      const updated = await waitForS3CatalogUpdate(previousUpdate, signal);
      invalidateFirmwareCatalogQueries(queryClient);
      return updated;
    },
    gcTime: 0,
    retry: false,
    staleTime: Infinity,
  });
  return {
    ...mutation,
    catalogUpdated: mutation.isSuccess && !canCheckCatalog ? false : confirmation.data,
    checkingCatalog: canCheckCatalog && confirmation.isPending,
  };
};
