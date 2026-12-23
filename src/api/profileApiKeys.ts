import { isAxiosError } from 'axios';
import { axiosSec } from './client';
import { getProfileSession, isCurrentProfileSession } from './profile';

export interface ProfileApiKey {
  id: string;
  name: string;
  description: string;
  expiresOn: number;
  lastUse: number;
  apiKey?: string;
}

interface ApiKeyResponse extends ProfileApiKey {
  userUuid: string;
}

const keyPath = (id: string) => `apiKey/${encodeURIComponent(id)}`;

function assertCurrentSession(session: ReturnType<typeof getProfileSession>) {
  if (!isCurrentProfileSession(session)) {
    throw new Error('Your session changed. Open My Profile again.');
  }
}

export async function listOwnApiKeys(signal?: AbortSignal): Promise<ProfileApiKey[]> {
  const session = getProfileSession();
  try {
    const { data } = await axiosSec.get<{ apiKeys: ApiKeyResponse[] }>(keyPath(session.id), { signal });
    assertCurrentSession(session);
    return (data.apiKeys ?? [])
      .filter((key) => key.userUuid === session.id)
      .map(({ id, name, description, expiresOn, lastUse, apiKey }) => ({ id, name, description, expiresOn, lastUse, apiKey }));
  } catch (error) {
    if (isAxiosError(error) && error.response?.status === 404) {
      assertCurrentSession(session);
      return [];
    }
    throw error;
  }
}

export async function createOwnApiKey({ name, description, expiresOn }: {
  name: string;
  description: string;
  expiresOn: number;
}) {
  const session = getProfileSession();
  const { data } = await axiosSec.post<ApiKeyResponse>(keyPath(session.id), {
    userUuid: session.id, name, description, expiresOn,
  });
  assertCurrentSession(session);
  return { name: data.name, value: data.apiKey };
}

export async function updateOwnApiKey(keyId: string, description: string) {
  const session = getProfileSession();
  await axiosSec.put(keyPath(session.id), { id: keyId, userUuid: session.id, description }, { params: { keyUuid: keyId } });
  assertCurrentSession(session);
}

export async function revokeOwnApiKey(keyId: string) {
  const session = getProfileSession();
  await axiosSec.delete(keyPath(session.id), { params: { keyUuid: keyId } });
  assertCurrentSession(session);
}
