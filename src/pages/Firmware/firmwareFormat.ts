import type { FmsPlatform } from '@/api/fms/types';

const PLATFORM_LABELS: Record<FmsPlatform, string> = { ap: 'AP', switch: 'Switch', olg: 'OLG' };

export const formatFirmwarePlatform = (platform?: FmsPlatform): string =>
  platform ? PLATFORM_LABELS[platform] : '—';

export const formatFirmwareDate = (timestamp?: number, includeTime = false): string => {
  if (!timestamp) return '—';
  const date = new Date(timestamp * 1_000);
  return includeTime ? date.toLocaleString() : date.toLocaleDateString();
};
