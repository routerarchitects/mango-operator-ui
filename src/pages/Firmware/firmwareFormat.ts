import type { FmsPlatform } from '@/api/fms/types';

const PLATFORM_LABELS: Record<FmsPlatform, string> = { ap: 'AP', switch: 'Switch', olg: 'OLG' };

export const formatFirmwarePlatform = (platform?: FmsPlatform): string =>
  platform ? PLATFORM_LABELS[platform] : '—';
