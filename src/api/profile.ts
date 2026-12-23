import { axiosSec } from './client';
import { queryClient } from './queryClient';
import { readSessionProfile, useAuthStore, type ProfileSession } from '@/stores/authStore';
import type { User, UserNote } from '@/types/auth';

export function getProfileSession(): ProfileSession {
  const { user, token, isAuthenticated, isLoggingOut } = useAuthStore.getState();
  if (isLoggingOut || !isAuthenticated || !user?.id || !token) {
    throw new Error('Sign in again to update your profile.');
  }
  return { id: user.id, token };
}

export function isCurrentProfileSession(session: ProfileSession) {
  const { user, token, isAuthenticated, isLoggingOut } = useAuthStore.getState();
  return !isLoggingOut && isAuthenticated && token === session.token && user?.id === session.id;
}

const authorization = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

type OwnProfileUpdate = { name: string; description: string } | { notes: UserNote[] }
  | { currentPassword: string } | { userTypeProprietaryInfo: NonNullable<User['userTypeProprietaryInfo']> };

export function saveOwnProfile(payload: OwnProfileUpdate) {
  return useAuthStore.getState().updateSessionProfile(async ({ id, token }) => {
    const { data } = await axiosSec.put<User>(`user/${encodeURIComponent(id)}`, payload, authorization(token));
    return data;
  });
}

export function addOwnProfileNote(note: string) {
  return saveOwnProfile({ notes: [{ note, created: 0 }] });
}

export function updateOwnProfile({ name, description }: { name: string; description: string }) {
  return saveOwnProfile({ name, description });
}

export function changeOwnPassword(newPassword: string) {
  // OWSEC's user-update payload uses currentPassword for the replacement password.
  return saveOwnProfile({ currentPassword: newPassword });
}

async function updateOwnAvatar(write: (path: string, token: string) => Promise<unknown>) {
  const session = getProfileSession();
  const profile = await useAuthStore.getState().updateSessionProfile(async (activeSession) => {
    await write(`avatar/${encodeURIComponent(activeSession.id)}`, activeSession.token);
    return isCurrentProfileSession(activeSession) ? readSessionProfile(activeSession) : null;
  });
  if (isCurrentProfileSession(session)) {
    await queryClient.invalidateQueries({ queryKey: ['avatar', session.id] });
  }
  return profile;
}

export function uploadOwnAvatar(file: File) {
  return updateOwnAvatar(async (path, token) => {
    const form = new FormData();
    form.append('file', file);
    const { data } = await axiosSec.post<{ errorCode?: number; errorText?: string }>(path, form, {
      headers: { ...authorization(token).headers, 'Content-Type': undefined },
    });
    if (data?.errorCode !== 0) throw new Error(data?.errorText || 'The profile picture could not be uploaded.');
  });
}

export function removeOwnAvatar() {
  return updateOwnAvatar((path, token) => axiosSec.delete(path, authorization(token)));
}
