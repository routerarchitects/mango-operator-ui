import type { FmsOffsetPage, FmsPlatform } from './types';

export const normalizeFmsPlatform = (value?: string | null): FmsPlatform | undefined => {
  const platform = value?.trim().toLowerCase();
  if (platform === 'ap' || platform === 'switch' || platform === 'olg') return platform;
};

export const normalizeOffsetPage = (
  data: Partial<FmsOffsetPage>,
  requested: Pick<FmsOffsetPage, 'limit' | 'offset'>,
  count: number,
): FmsOffsetPage => {
  const { total, limit = requested.limit, offset = requested.offset } = data;
  return {
    total,
    limit,
    offset,
    hasMore: data.hasMore ?? (total === undefined ? count === limit : offset + count < total),
  };
};
