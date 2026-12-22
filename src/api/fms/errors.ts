import { isAxiosError } from 'axios';
import { isFmsAvailable } from '../endpoints';

export const hasFmsResponseStatus = (error: unknown, status: number): boolean =>
  isAxiosError(error) && error.response?.status === status;

export const isFmsBootstrapPendingError = (error: unknown): boolean =>
  hasFmsResponseStatus(error, 503);

export const getFmsErrorCode = (error: unknown): string | undefined =>
  isAxiosError<{ code?: string }>(error) ? error.response?.data?.code : undefined;

export const isDeviceReportBootstrapPending = (error: unknown): boolean =>
  hasFmsResponseStatus(error, 503) && getFmsErrorCode(error) === 'INVENTORY_BOOTSTRAP_PENDING';

export const getDeviceReportRetryDelay = (error: unknown): number => {
  const header = isAxiosError(error) ? error.response?.headers?.['retry-after'] : undefined;
  if (typeof header !== 'string' && typeof header !== 'number') return 2_000;
  const value = String(header).trim();
  const delay = /^\d+$/.test(value) ? Number(value) * 1_000 : Date.parse(value) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, Math.min(delay, 2_147_483_647)) : 2_000;
};

export const isFmsEndpointMissing = (): boolean => !isFmsAvailable();
