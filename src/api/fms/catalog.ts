import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { axiosFms } from '../client';
import { getFmsCapabilities } from './capabilities';
import { isFmsEndpointMissing } from './errors';
import { normalizeFmsPlatform, normalizeOffsetPage } from './normalization';
import type {
  FirmwareItem, FirmwareListPage, FirmwareNote, FmsOffsetOptions, FmsOffsetPage, FmsPlatform,
} from './types';

export interface FirmwareListOptions extends FmsOffsetOptions {
  deviceType?: string;
  rcOnly?: boolean;
}

type FirmwarePayload = Omit<FirmwareItem, 'platform'> & {
  platform?: string;
  deviceClass?: string;
};

interface FirmwareListPayload extends Partial<FmsOffsetPage> {
  firmwares?: FirmwarePayload[];
}

const normalizeFirmware = ({ deviceClass, platform, ...firmware }: FirmwarePayload): FirmwareItem => ({
  ...firmware,
  platform: normalizeFmsPlatform(platform ?? deviceClass),
});

export const getFirmwaresPage = async (
  { limit = 25, offset = 0, ...filters }: FirmwareListOptions = {},
  signal?: AbortSignal,
): Promise<FirmwareListPage> => {
  const { data } = await axiosFms.get<FirmwareListPayload>('firmwares', {
    params: { ...filters, limit, offset },
    signal,
  });
  const items = (data.firmwares ?? []).map(normalizeFirmware);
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
  const { data, isPending, isFetching, isError, refetch } = useQuery({
    queryKey: FIRMWARE_DEVICE_CATALOG_KEY,
    queryFn: ({ signal }) => getUnifiedDeviceTypeCatalog(signal),
    staleTime: FIRMWARE_CATALOG_STALE_TIME_MS,
    refetchInterval: FIRMWARE_CATALOG_STALE_TIME_MS,
    enabled,
  });

  return {
    mergedCatalog: enabled ? data : undefined,
    isLoading: enabled && isPending,
    failures: isError ? ['device-type catalog'] : [],
    isFetching,
    refetch: () => refetch({ cancelRefetch: false }),
  };
};

export const invalidateFirmwareCatalogQueries = (
  client: Pick<QueryClient, 'cancelQueries' | 'invalidateQueries'>
): void => {
  // A firmware mutation needs a new catalog snapshot even if a pre-mutation refresh is in flight.
  void client.cancelQueries({ queryKey: FIRMWARE_DEVICE_CATALOG_KEY });
  void client.cancelQueries({ queryKey: AVAILABLE_FIRMWARE_KEY });
  void client.invalidateQueries({ queryKey: FIRMWARE_DEVICE_CATALOG_KEY });
  void client.invalidateQueries({ queryKey: AVAILABLE_FIRMWARE_KEY });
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
  revision?: string;
  uri?: string;
  imageDate?: number | string;
  size?: number;
  digest?: string;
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
  });
};

export const useGetFirmwaresPage = (options: FirmwareListOptions = {}, enabled = true) =>
  useQuery({
    queryKey: [...AVAILABLE_FIRMWARE_KEY, 'page', options],
    queryFn: ({ signal }) => getFirmwaresPage(options, signal),
    enabled: enabled && !isFmsEndpointMissing(),
  });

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
  return useMutation({
    mutationFn: syncS3Catalog,
    onSuccess: () => invalidateFirmwareCatalogQueries(queryClient),
  });
};
