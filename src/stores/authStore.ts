import { isAxiosError } from 'axios';
import { create } from 'zustand';
import {
  axiosSec,
  setApiToken,
  fetchSystemEndpoints,
  getApiErrorMessage,
  teardownSessionAndReload,
  clearAuthenticatedQueryCache,
  type OpenWiFiErrorResponse,
} from '@/api';
import type { User, LoginCredentials, LoginApiResponse, LoginRequirement } from '@/types/auth';
import { clearPropertyAssociationRecovery } from './propertyAssociationRecoveryStore';

function getLoginRequirement(error: unknown): LoginRequirement | null {
  if (!isAxiosError<LoginApiResponse>(error) || error.response?.status !== 403) return null;

  const { ErrorCode, ErrorDescription } = error.response.data ?? {};
  if (ErrorCode === 1) return 'password-change';
  if (ErrorCode === 4) return 'email-verification';

  // Code 5 means an invalid password in OWSEC. Accept the OWPROV UI mapping
  // only when the response itself explicitly describes pending verification.
  if (ErrorCode !== 5 || !ErrorDescription) return null;
  const pendingVerification = /\b(?:pending|waiting for|awaiting) (?:e-?mail )?verification\b/i;
  const unverifiedAccount = /\b(?:account|e-?mail|username)\b.*\bnot (?:yet )?(?:been )?(?:e-?mail )?(?:verified|validated)\b/i;
  if (pendingVerification.test(ErrorDescription) || unverifiedAccount.test(ErrorDescription)) {
    return 'email-verification';
  }
  return null;
}

function getPasswordChangeRejection(error: unknown): string | undefined {
  if (!isAxiosError<OpenWiFiErrorResponse>(error)) return undefined;

  const { ErrorDetails, ErrorDescription } = error.response?.data ?? {};
  // OWSEC can put the HTTP method in the details field for this POST.
  if (typeof ErrorDetails !== 'string' || ErrorDetails.trim().toUpperCase() !== 'POST' ||
      typeof ErrorDescription !== 'string') {
    return undefined;
  }
  return ErrorDescription.replace(/^\s*\d+\s*:\s*/, '').trim() || undefined;
}

function shouldRetainPasswordChange(error: unknown): boolean {
  if (!isAxiosError<OpenWiFiErrorResponse>(error) || error.response?.status !== 403) return false;
  const code = error.response.data?.ErrorCode;
  return code === 3 || code === 5;
}

function isUncertainPasswordChangeError(error: unknown): boolean {
  if (!isAxiosError(error)) return true;
  return !error.response || error.response.status >= 500;
}

function shouldRetainMfaChallenge(error: unknown): boolean {
  if (!isAxiosError<OpenWiFiErrorResponse>(error) || !error.response) return false;
  return error.response.status === 403 && error.response.data?.ErrorCode === 12;
}

export interface AuthState {
  token: string | null;
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isInitialized: boolean;
  error: string | null;
  loginRequirement: LoginRequirement | null;
  mfaChallenge: { uuid: string; method?: string } | null;

  // Lifecycle & Auth Actions
  initializeAuth: () => Promise<void>;
  login: (credentials: LoginCredentials, rememberMe?: boolean) => Promise<boolean>;
  submitMfa: (answer: string, rememberMe?: boolean) => Promise<boolean>;
  logout: () => Promise<void>;
  fetchProfile: () => Promise<User | null>;
  clearError: () => void;
  clearLoginRequirement: () => void;
  clearMfaChallenge: () => void;

  // Role & Authorization Helpers
  isRoot: () => boolean;
  isAdmin: () => boolean;
}

const STORAGE_KEY = 'access_token';

export const useAuthStore = create<AuthState>((set, get) => ({
  token: null,
  user: null,
  isAuthenticated: false,
  isLoading: false,
  isInitialized: false,
  error: null,
  loginRequirement: null,
  mfaChallenge: null,

  clearError: () => set({ error: null }),
  clearLoginRequirement: () => set({ error: null, loginRequirement: null }),
  clearMfaChallenge: () => set({ error: null, mfaChallenge: null }),

  /**
   * Bootstraps the user session on application start.
   * Checks localStorage/sessionStorage, restores Bearer token headers,
   * and fetches profile + cluster endpoints in parallel.
   */
  initializeAuth: async () => {
    const savedToken =
      sessionStorage.getItem(STORAGE_KEY) || localStorage.getItem(STORAGE_KEY);

    if (!savedToken) {
      clearPropertyAssociationRecovery();
      clearAuthenticatedQueryCache();
      set({ isInitialized: true, isAuthenticated: false, token: null, user: null });
      return;
    }

    try {
      set({ isLoading: true, error: null });
      setApiToken(savedToken);

      // Fetch user profile and cluster service endpoints in parallel
      const [profileRes] = await Promise.all([
        axiosSec.get<User>('oauth2?me=true'),
        fetchSystemEndpoints().catch((err) => {
          console.warn('System endpoints discovery notice during boot:', err);
          return {};
        }),
      ]);

      set({
        token: savedToken,
        user: profileRes.data,
        isAuthenticated: true,
        isLoading: false,
        isInitialized: true,
      });
    } catch (err) {
      console.warn('Failed to restore active session:', err);
      localStorage.removeItem(STORAGE_KEY);
      sessionStorage.removeItem(STORAGE_KEY);
      setApiToken(null);
      clearPropertyAssociationRecovery();
      clearAuthenticatedQueryCache();
      set({
        token: null,
        user: null,
        isAuthenticated: false,
        isLoading: false,
        isInitialized: true,
      });
    }
  },

  /**
   * Executes OWSEC OAuth2 Login Flow.
   */
  login: async (credentials: LoginCredentials, rememberMe = true): Promise<boolean> => {
    clearPropertyAssociationRecovery();
    set({
      isLoading: true,
      error: null,
      mfaChallenge: null,
      loginRequirement: credentials.newPassword ? 'password-change' : null,
    });

    let awaitingLoginResponse = true;
    let passwordChangeSucceeded = false;
    try {
      const { data } = await axiosSec.post<LoginApiResponse>('oauth2', credentials);
      awaitingLoginResponse = false;

      // Check if MFA Challenge is required
      if (data.uuid) {
        set({
          mfaChallenge: { uuid: data.uuid, method: data.method },
          loginRequirement: null,
          isLoading: false,
        });
        return false; // MFA pending
      }

      if (!data.access_token) {
        throw new Error('No access token received from authentication server.');
      }

      passwordChangeSucceeded = Boolean(credentials.newPassword);
      const token = data.access_token;

      // Propagate token to Axios instances to fetch profile and endpoints
      clearAuthenticatedQueryCache();
      setApiToken(token);

      // Concurrently fetch profile and discover endpoints
      const [profileRes] = await Promise.all([
        axiosSec.get<User>('oauth2?me=true'),
        fetchSystemEndpoints().catch(() => ({})),
      ]);

      // Only persist to storage once profile retrieval succeeds
      if (rememberMe) {
        localStorage.setItem(STORAGE_KEY, token);
        sessionStorage.removeItem(STORAGE_KEY);
      } else {
        sessionStorage.setItem(STORAGE_KEY, token);
        localStorage.removeItem(STORAGE_KEY);
      }

      set({
        token,
        user: profileRes.data,
        isAuthenticated: true,
        isLoading: false,
        error: null,
        loginRequirement: null,
        mfaChallenge: null,
      });

      return true;
    } catch (err) {
      // Deterministically clean up any partially attached token or storage on failure
      localStorage.removeItem(STORAGE_KEY);
      sessionStorage.removeItem(STORAGE_KEY);
      setApiToken(null);
      clearAuthenticatedQueryCache();

      const isPasswordChange = Boolean(credentials.newPassword);
      const requirement = awaitingLoginResponse ? getLoginRequirement(err) : null;
      const retainPasswordChange =
        isPasswordChange && awaitingLoginResponse && !requirement && shouldRetainPasswordChange(err);
      const passwordChangeRejection = isPasswordChange && awaitingLoginResponse
        ? getPasswordChangeRejection(err)
        : undefined;
      let message: string | null;
      if (requirement) {
        message = null;
      } else if (isPasswordChange && passwordChangeSucceeded) {
        message = "Your password was changed, but we couldn't load your profile. Sign in with your new password.";
      } else if (isPasswordChange && isUncertainPasswordChangeError(err)) {
        message =
          'Unable to confirm whether your password was changed. Try signing in with your new password; if that fails, sign in with your previous password.';
      } else {
        message = passwordChangeRejection ?? getApiErrorMessage(err, 'Invalid credentials. Please try again.');
      }
      set({
        token: null,
        user: null,
        isLoading: false,
        error: message,
        loginRequirement: requirement ?? (retainPasswordChange ? 'password-change' : null),
        isAuthenticated: false,
      });
      return false;
    }
  },

  /**
   * Completes an MFA challenge if required during login
   */
  submitMfa: async (answer: string, rememberMe = true): Promise<boolean> => {
    const { mfaChallenge } = get();
    if (!mfaChallenge?.uuid) {
      throw new Error('No active MFA challenge found.');
    }

    set({ isLoading: true, error: null });

    let awaitingMfaResponse = true;
    try {
      const { data } = await axiosSec.post<LoginApiResponse>(
        'oauth2?completeMFAChallenge=true',
        { uuid: mfaChallenge.uuid, answer }
      );
      awaitingMfaResponse = false;

      if (!data.access_token) {
        throw new Error('Invalid MFA code. Please try again.');
      }

      const token = data.access_token;

      // Propagate token to Axios instances to fetch profile and endpoints
      clearAuthenticatedQueryCache();
      setApiToken(token);

      const [profileRes] = await Promise.all([
        axiosSec.get<User>('oauth2?me=true'),
        fetchSystemEndpoints().catch(() => ({})),
      ]);

      // Only persist to storage once profile retrieval succeeds
      if (rememberMe) {
        localStorage.setItem(STORAGE_KEY, token);
        sessionStorage.removeItem(STORAGE_KEY);
      } else {
        sessionStorage.setItem(STORAGE_KEY, token);
        localStorage.removeItem(STORAGE_KEY);
      }

      set({
        token,
        user: profileRes.data,
        isAuthenticated: true,
        isLoading: false,
        mfaChallenge: null,
        error: null,
      });

      return true;
    } catch (err) {
      // Deterministically clean up any partially attached token or storage on failure
      localStorage.removeItem(STORAGE_KEY);
      sessionStorage.removeItem(STORAGE_KEY);
      setApiToken(null);
      clearAuthenticatedQueryCache();

      const requirement = awaitingMfaResponse ? getLoginRequirement(err) : null;
      const retainChallenge = awaitingMfaResponse && !requirement && shouldRetainMfaChallenge(err);
      const message = requirement ? null : getApiErrorMessage(err, 'MFA verification failed.');
      set({
        token: null,
        user: null,
        isLoading: false,
        error: message,
        loginRequirement: requirement,
        mfaChallenge: retainChallenge ? mfaChallenge : null,
        isAuthenticated: false,
      });
      return false;
    }
  },

  /**
   * Terminates the session in OWSEC and clears local state.
   */
  logout: async () => {
    const { token } = get();
    set({ isLoading: true });

    try {
      if (token) {
        await axiosSec.delete(`oauth2/${token}`).catch(() => {});
      }
    } finally {
      clearPropertyAssociationRecovery();
      teardownSessionAndReload();
    }
  },

  /**
   * Refreshes the currently logged in user profile.
   */
  fetchProfile: async () => {
    try {
      const { data } = await axiosSec.get<User>('oauth2?me=true');
      set({ user: data });
      return data;
    } catch (err) {
      console.warn('Failed to refetch user profile:', err);
      return null;
    }
  },

  // Role Checks
  isRoot: () => get().user?.userRole === 'root',
  isAdmin: () => {
    const role = get().user?.userRole;
    return role === 'root' || role === 'admin';
  },
}));
