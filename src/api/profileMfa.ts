import { axiosSec } from './client';
import { getProfileSession, saveOwnProfile } from './profile';
import type { User } from '@/types/auth';

export type MfaMethod = 'authenticator' | 'email' | 'sms';

export type MfaSettings =
  | { method: 'authenticator' | 'email' | '' }
  | { method: 'sms'; phone: string };

export function isMfaChangeConfirmed(settings: MfaSettings, profile: User | null): boolean {
  const info = profile?.userTypeProprietaryInfo;
  const mfa = info?.mfa;
  if (settings.method === '') return mfa?.enabled === false;

  return mfa?.enabled === true && mfa.method === settings.method &&
    (settings.method !== 'sms' || info?.mobiles?.[0]?.number === settings.phone);
}

export async function startAuthenticatorEnrollment() {
  getProfileSession();
  const { data } = await axiosSec.get<Blob>('totp', {
    params: { reset: true },
    responseType: 'blob',
  });
  if (!data.size || data.type.split(';')[0] !== 'image/svg+xml') {
    throw new Error('OWSEC did not return an authenticator QR code.');
  }
  return data;
}

export async function verifyAuthenticatorCode(index: number, code: string) {
  getProfileSession();
  const { data } = await axiosSec.put<{ nextIndex: number; moreCodes: boolean }>(
    'totp', {}, { params: { index, value: code } },
  );
  if (typeof data?.moreCodes !== 'boolean' ||
      (data.moreCodes && (!Number.isInteger(data.nextIndex) || data.nextIndex <= index))) {
    throw new Error('OWSEC returned an invalid authenticator verification response.');
  }
  return data;
}

export async function sendPhoneVerificationCode(phone: string) {
  getProfileSession();
  await axiosSec.post('sms', { to: phone }, { params: { validateNumber: true } });
}

export async function verifyPhoneCode(phone: string, code: string) {
  getProfileSession();
  await axiosSec.post('sms', { to: phone }, { params: { completeValidation: true, validationCode: code } });
}

export function updateOwnMfa(settings: MfaSettings) {
  return saveOwnProfile({
    userTypeProprietaryInfo: {
      mfa: { enabled: settings.method !== '', method: settings.method },
      ...(settings.method === 'sms' ? { mobiles: [{ number: settings.phone }] } : {}),
    },
  });
}
