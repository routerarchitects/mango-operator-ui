import { isAxiosError } from 'axios';
import { isFmsAvailable } from '../endpoints';

export const hasFmsResponseStatus = (error: unknown, status: number): boolean =>
  isAxiosError(error) && error.response?.status === status;

export const isFmsBootstrapPendingError = (error: unknown): boolean =>
  hasFmsResponseStatus(error, 503);

export const isFmsEndpointMissing = (): boolean => !isFmsAvailable();
