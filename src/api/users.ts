import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { axiosSec, axiosProv, axiosProvV2, axiosMdu, getSecBaseUrl } from './client';
import type { User, CreateUserPayload, UpdateUserPayload } from '@/types/user';
import type {
  ManagementRole,
  ManagementPolicy,
  CreateManagementRolePayload,
  UpdateManagementRolePayload,
  CreateManagementPolicyPayload,
  EntityInfo,
  VenueInfo,
} from '@/types/managementRole';

// ==========================================
// 1. LAZY USER AVATAR FETCHING (OWSEC: Port 16001)
// ==========================================
export const useGetUserAvatar = (userId?: string, avatarToken?: string) => {
  return useQuery({
    queryKey: ['avatar', userId, avatarToken],
    queryFn: async () => {
      if (!userId || !avatarToken || avatarToken === '' || avatarToken === '0') {
        return '';
      }
      try {
        const response = await axiosSec.get(`avatar/${userId}?cache=${avatarToken}`, {
          responseType: 'blob',
        });
        return URL.createObjectURL(response.data);
      } catch (err) {
        console.warn(`Failed to fetch avatar for user ${userId}:`, err);
        return '';
      }
    },
    enabled: Boolean(userId && avatarToken && avatarToken !== '' && avatarToken !== '0'),
    staleTime: Infinity,
    gcTime: 60 * 60 * 1000,
  });
};

// ==========================================
// 2. USERS BATCH FETCHING (OWSEC: Port 16001)
// ==========================================
export const getBatchUsers = async (offset = 0, limit = 500): Promise<User[]> => {
  const { data } = await axiosSec.get<{ users: User[] }>(
    `users?offset=${offset}&limit=${limit}&withExtendedInfo=true`
  );
  return data?.users || [];
};

export const getAllUsers = async (_queryClient?: QueryClient): Promise<User[]> => {
  let allUsers: User[] = [];
  let offset = 0;
  const limit = 500;
  let lastLength = 0;

  do {
    const batch = await getBatchUsers(offset, limit);
    allUsers = [...allUsers, ...batch];
    offset += limit;
    lastLength = batch.length;
  } while (lastLength === limit);

  return allUsers;
};

// ==========================================
// 3. REACT QUERY HOOKS FOR USERS
// ==========================================
export const useGetUsers = () => {
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: ['users'],
    queryFn: () => getAllUsers(queryClient),
    staleTime: 30 * 1000,
    retry: 1,
  });
};

export const useGetUser = (id?: string) => {
  return useQuery({
    queryKey: ['users', id],
    queryFn: async () => {
      if (!id) throw new Error('User ID required');
      const { data } = await axiosSec.get<User>(`user/${id}?withExtendedInfo=true`);
      return data;
    },
    enabled: Boolean(id),
    staleTime: 30 * 1000,
  });
};

export const useCreateUser = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: CreateUserPayload) => {
      const url = `user/0${payload.emailValidation ? '?email_verification=true' : ''}`;
      const { data } = await axiosSec.post(url, payload);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['policyOverview'] });
    },
  });
};

export const useUpdateUser = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: UpdateUserPayload) => {
      const { id, ...body } = payload;
      delete (body as Record<string, unknown>).email;
      const { data } = await axiosSec.put(`user/${id}`, body);
      return data;
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['users', variables.id] });
      queryClient.invalidateQueries({ queryKey: ['avatar', variables.id] });
      queryClient.invalidateQueries({ queryKey: ['policyOverview'] });
    },
  });
};

export const useSuspendUser = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, suspended }: { id: string; suspended: boolean }) => {
      const { data } = await axiosSec.put(`user/${id}`, { suspended });
      return data;
    },
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ['users'] }),
      queryClient.invalidateQueries({ queryKey: ['policyOverview'] }),
    ]),
  });
};

const userSecurityActionParams = {
  'verify-email': 'email_verification',
  'reset-mfa': 'resetMFA',
  'reset-password': 'forgotPassword',
} as const;

export type UserSecurityAction = keyof typeof userSecurityActionParams;

export const useUserSecurityAction = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: UserSecurityAction }) => {
      await axiosSec.put(`user/${id}`, {}, { params: { [userSecurityActionParams[action]]: true } });
    },
    onSuccess: (_, { action }) => {
      if (action !== 'reset-password') {
        return queryClient.invalidateQueries({ queryKey: ['users'] });
      }
    },
  });
};

export const useDeleteUser = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (userId: string) => {
      const { data } = await axiosSec.delete(`user/${userId}`);
      return data;
    },
    onSuccess: (_, userId) => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      if (userId) {
        queryClient.invalidateQueries({ queryKey: ['users', userId] });
        queryClient.invalidateQueries({ queryKey: ['managementRoles', userId] });
        queryClient.invalidateQueries({ queryKey: ['avatar', userId] });
      }
      queryClient.invalidateQueries({ queryKey: ['managementRoles'] });
      queryClient.invalidateQueries({ queryKey: ['policyOverview'] });
    },
  });
};

// ==========================================
// 4. MANAGEMENT ROLES (SCOPED ACCESS: OWPROV Port 16005)
// ==========================================
export const useGetManagementRoles = (userId?: string) => {
  return useQuery({
    queryKey: ['managementRoles', userId],
    queryFn: async () => {
      const { data } = await axiosProv.get<{ roles: ManagementRole[] }>('managementRole', {
        params: userId ? { userId } : undefined,
      });
      return data?.roles || [];
    },
    staleTime: 60 * 1000,
    retry: 1,
  });
};

export const useCreateManagementRole = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: CreateManagementRolePayload) => {
      const { data } = await axiosProvV2.post<any>('managementRole/0', payload);
      if (Array.isArray(data?.roles)) {
        return data.roles as ManagementRole[];
      }
      if (Array.isArray(data)) {
        return data as ManagementRole[];
      }
      return data ? [data as ManagementRole] : [];
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['managementRoles'] });
      queryClient.invalidateQueries({ queryKey: ['policyOverview'] });
    },
  });
};

export const useUpdateManagementRole = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, ...payload }: UpdateManagementRolePayload) => {
      const { data } = await axiosProvV2.put<ManagementRole>(`managementRole/${id}`, payload);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['managementRoles'] });
      queryClient.invalidateQueries({ queryKey: ['policyOverview'] });
    },
  });
};

export const useDeleteManagementRole = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (roleId: string) => {
      const { data } = await axiosProvV2.delete(`managementRole/${roleId}`);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['managementRoles'] });
      queryClient.invalidateQueries({ queryKey: ['policyOverview'] });
    },
  });
};

// ==========================================
// 5. ENTITIES & VENUES (OWPROV Port 16005)
// ==========================================
export const useGetEntities = () => {
  return useQuery({
    queryKey: ['entities'],
    queryFn: async () => {
      const { data } = await axiosProv.get<{ entities: EntityInfo[] }>('entity');
      return data?.entities || [];
    },
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
};

export const useGetVenues = () => {
  return useQuery({
    queryKey: ['venues'],
    queryFn: async () => {
      const { data } = await axiosProv.get<{ venues: VenueInfo[] }>('venue');
      return data?.venues || [];
    },
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
};

export interface VenueDetail {
  id: string;
  name: string;
  description?: string;
  entity?: string;
  variables?: string[];
  configurations?: string[];
  children?: string[];
  devices?: string[];
  [key: string]: unknown;
}

export interface EntityDetail {
  id: string;
  name: string;
  description?: string;
  parent?: string;
  variables?: string[];
  configurations?: string[];
  venues?: string[];
  devices?: string[];
  [key: string]: unknown;
}

export const useGetVenue = (id?: string | null) => {
  return useQuery({
    queryKey: ['venue', id],
    queryFn: async () => {
      if (!id) return null;
      const { data } = await axiosProv.get<VenueDetail>(`venue/${encodeURIComponent(id)}?withExtendedInfo=true`);
      return data;
    },
    enabled: Boolean(id),
    staleTime: 30 * 1000,
  });
};

export const useGetEntity = (id?: string | null) => {
  return useQuery({
    queryKey: ['entity', id],
    queryFn: async () => {
      if (!id) return null;
      const { data } = await axiosProv.get<EntityDetail>(`entity/${encodeURIComponent(id)}?withExtendedInfo=true`);
      return data;
    },
    enabled: Boolean(id),
    staleTime: 30 * 1000,
  });
};

// ==========================================
// 6. MANAGEMENT POLICIES (OWPROV Port 16005)
// ==========================================
export const useGetManagementPolicies = () => {
  return useQuery({
    queryKey: ['managementPolicies'],
    queryFn: async () => {
      const { data } = await axiosProv.get<any>('managementPolicy');
      if (Array.isArray(data?.managementPolicies)) {
        return data.managementPolicies as ManagementPolicy[];
      }
      if (Array.isArray(data)) {
        return data as ManagementPolicy[];
      }
      return [];
    },
    staleTime: 60 * 1000,
    retry: 1,
  });
};

export const useCreateManagementPolicy = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: CreateManagementPolicyPayload) => {
      const id = payload.id || crypto.randomUUID();
      const { data } = await axiosProv.post(`managementPolicy/${id}`, {
        entity: '',
        venue: '',
        ...payload,
        id,
      });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['managementPolicies'] });
      queryClient.invalidateQueries({ queryKey: ['policyOverview'] });
    },
  });
};

export const useUpdateManagementPolicy = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, ...payload }: Partial<ManagementPolicy> & { id: string }) => {
      const { data } = await axiosProv.put(`managementPolicy/${id}`, payload);
      return data;
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['managementPolicies'] });
      if (variables?.id) {
        queryClient.invalidateQueries({ queryKey: ['policyOverview', variables.id] });
      }
      queryClient.invalidateQueries({ queryKey: ['policyOverview'] });
    },
  });
};

export const useDeleteManagementPolicy = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await axiosProv.delete(`managementPolicy/${id}`);
      return data;
    },
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ['managementPolicies'] });
      if (id) {
        queryClient.invalidateQueries({ queryKey: ['policyOverview', id] });
      }
      queryClient.invalidateQueries({ queryKey: ['policyOverview'] });
    },
  });
};

// ==========================================
// 6b. POLICY OVERVIEW (MANGO-MDU-SERVICE: Port 16010)
// ==========================================
export interface PolicyScopeInfo {
  entityId: string;
  entityName: string;
  venueId: string;
  venueName: string;
}

export interface UserWithPolicySummary {
  id: string;
  name: string;
  email: string;
  userRole: string;
  avatar?: string;
  scopedAssignmentsCount: number;
  scopes: PolicyScopeInfo[];
}

export interface PolicyOverviewResponse {
  policy: {
    id: string;
    name: string;
    description: string;
    entity: string;
    venue: string;
    created: number;
    modified: number;
  };
  totalUsers: number;
  totalScopedAssignments: number;
  totalProperties: number;
  totalVenues: number;
  usersWithPolicy: UserWithPolicySummary[];
}

export const useGetPolicyOverview = (
  policyId?: string,
  optionsOrEnabled: { enabled?: boolean } | boolean = true
) => {
  const isEnabled =
    typeof optionsOrEnabled === 'boolean'
      ? optionsOrEnabled
      : (optionsOrEnabled?.enabled ?? true);

  const isMduConfigured = Boolean(axiosMdu.defaults.baseURL);

  return useQuery<PolicyOverviewResponse | null>({
    queryKey: ['policyOverview', policyId],
    queryFn: async () => {
      if (!policyId || !axiosMdu.defaults.baseURL) return null;
      const { data } = await axiosMdu.get<PolicyOverviewResponse>(`policy/${policyId}/overview`);
      return data;
    },
    enabled: Boolean(policyId) && isEnabled && isMduConfigured,
    staleTime: 30 * 1000,
  });
};

// ==========================================
// 7. SECURITY REQUIREMENTS & PASSWORD POLICY (OWSEC: TC-USR-007)
// ==========================================
export interface SecurityRequirements {
  passwordPattern?: string;
  accessPolicy?: string;
  passwordPolicy?: string;
}

export interface ApiRequirements {
  passwordPattern: string | null;
  passwordPolicyLink: string;
  accessPolicyLink: string;
  isLoaded: boolean;
  isLoading: boolean;
  isFetching: boolean;
  refetch: () => Promise<unknown>;
}

export const DEFAULT_PASSWORD_PATTERN =
  '^(?=.*?[A-Z])(?=.*?[a-z])(?=.*?[0-9])(?=.*?[\\{\\}\\(\\)~_\\+\\|\\\\\\[\\]\\;\\:\\<\\>\\.\\,\\/\\?\\"\\\'\\`\\=#?!@$%^&*-]).{8,}$';

export const useGetRequirements = () => {
  return useQuery<SecurityRequirements>({
    queryKey: ['securityRequirements'],
    queryFn: async () => {
      const { data } = await axiosSec.post('oauth2?requirements=true', {});
      return data;
    },
    staleTime: Infinity,
    retry: 1,
  });
};

export const useApiRequirements = (): ApiRequirements => {
  const { data: requirements, isLoading, isFetching, isSuccess, refetch } = useGetRequirements();

  return useMemo(() => {
    const secBase = getSecBaseUrl().split('/api/v1')[0];

    const resolveLink = (isAccess: boolean, apiResult?: string): string => {
      const defaultPath = isAccess ? '/wwwassets/access_policy.html' : '/wwwassets/password_policy.html';
      if (!apiResult) return `${secBase}${defaultPath}`;
      if (apiResult.startsWith('http://') || apiResult.startsWith('https://')) return apiResult;

      // Sanitize filesystem paths like $OWSEC_ROOT/persist/wwwassets/... to web route /wwwassets/...
      const wwwAssetsIdx = apiResult.indexOf('wwwassets');
      if (wwwAssetsIdx !== -1) {
        return `${secBase}/${apiResult.substring(wwwAssetsIdx)}`;
      }

      const cleanPath = apiResult.startsWith('/') ? apiResult : `/${apiResult}`;
      return `${secBase}${cleanPath}`;
    };

    return {
      passwordPattern: requirements?.passwordPattern ?? null,
      passwordPolicyLink: resolveLink(false, requirements?.passwordPolicy),
      accessPolicyLink: resolveLink(true, requirements?.accessPolicy),
      isLoaded: isSuccess && requirements !== undefined,
      isLoading,
      isFetching,
      refetch,
    };
  }, [requirements, isLoading, isFetching, isSuccess, refetch]);
};

export const testPasswordPattern = (password: string, pattern?: string | null): boolean => {
  if (!password) return false;
  const regexStr = pattern || DEFAULT_PASSWORD_PATTERN;
  try {
    const regex = new RegExp(regexStr);
    return regex.test(password);
  } catch (err) {
    console.warn('Invalid regex in passwordPattern, falling back to default:', err);
    try {
      return new RegExp(DEFAULT_PASSWORD_PATTERN).test(password);
    } catch {
      return password.length >= 8;
    }
  }
};

export const getPasswordRequirementsDescription = (pattern?: string | null): string => {
  const raw = pattern || DEFAULT_PASSWORD_PATTERN;
  let minLen = 8;
  const lenMatch = raw.match(/\{(\d+),/);
  if (lenMatch && lenMatch[1]) {
    minLen = parseInt(lenMatch[1], 10);
  }

  const parts: string[] = [`Min ${minLen} chars`];
  if (raw.includes('[A-Z]')) parts.push('uppercase');
  if (raw.includes('[a-z]')) parts.push('lowercase');
  if (raw.includes('[0-9]')) parts.push('number');
  if (raw.includes('?') || raw.includes('!') || raw.includes('@') || raw.includes('$')) {
    parts.push('symbol');
  }

  if (parts.length <= 1) return `Min ${minLen} characters`;
  const last = parts.pop();
  return `${parts.join(', ')} & ${last}`;
};

export interface PasswordPolicyRule {
  id: string;
  label: string;
  detail: string;
  test: (password: string) => boolean;
}

export const parsePasswordPolicy = (pattern?: string | null): PasswordPolicyRule[] => {
  const raw = pattern || DEFAULT_PASSWORD_PATTERN;
  const rules: PasswordPolicyRule[] = [];

  let minLen = 8;
  const lenMatch = raw.match(/\{(\d+),/);
  if (lenMatch && lenMatch[1]) {
    minLen = parseInt(lenMatch[1], 10);
  }
  rules.push({
    id: 'length',
    label: `Minimum length of ${minLen} characters`,
    detail: `Must contain at least ${minLen} characters in total`,
    test: (pw) => pw.length >= minLen,
  });

  if (raw.includes('[A-Z]')) {
    rules.push({
      id: 'uppercase',
      label: 'At least one uppercase letter (A–Z)',
      detail: 'Must contain an uppercase Latin letter (A–Z)',
      test: (pw) => /[A-Z]/.test(pw),
    });
  }

  if (raw.includes('[a-z]')) {
    rules.push({
      id: 'lowercase',
      label: 'At least one lowercase letter (a–z)',
      detail: 'Must contain a lowercase Latin letter (a–z)',
      test: (pw) => /[a-z]/.test(pw),
    });
  }

  if (raw.includes('[0-9]') || raw.includes('\\d')) {
    rules.push({
      id: 'number',
      label: 'At least one number (0–9)',
      detail: 'Must contain at least one numeric digit (0–9)',
      test: (pw) => /[0-9]/.test(pw),
    });
  }

  if (
    raw.includes('?') ||
    raw.includes('!') ||
    raw.includes('@') ||
    raw.includes('$') ||
    raw.includes('^') ||
    raw.includes('&')
  ) {
    rules.push({
      id: 'symbol',
      label: 'At least one special character',
      detail: 'Allowed symbols: ! @ # $ % ^ & * - _ + = ~ ( ) { } [ ] : ; < > . , / ?',
      test: (pw) => /[#?!@$%^&*\-_+=\~(){}[\]:;<>,.?/\\|`'"]/.test(pw),
    });
  }

  return rules;
};
