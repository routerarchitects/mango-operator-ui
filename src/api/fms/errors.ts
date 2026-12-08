import { isAxiosError } from 'axios';
import { getFmsFlavor } from '../client';
import { isFmsAvailable } from '../endpoints';

export const hasFmsResponseStatus = (error: unknown, status: number): boolean =>
  isAxiosError(error) && error.response?.status === status;

export const isFmsBootstrapPendingError = (error: unknown): boolean =>
  hasFmsResponseStatus(error, 503);

export const isFmsUnsupportedEndpointError = (error: unknown): boolean => {
  if (getFmsFlavor() !== 'mango-fms' || !isAxiosError(error) || error.response?.status !== 404) {
    return false;
  }

  const path = error.config?.url?.split(/[?#]/, 1)[0] ?? '';
  return /(?:^|\/)(?:deviceReport|(?:deviceInformation|connectedDevice)\/[^/]+)\/?$/.test(path);
};

export const isFmsEndpointMissing = (): boolean => !isFmsAvailable();
