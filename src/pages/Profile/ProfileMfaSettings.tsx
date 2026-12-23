import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Box, Button, Dialog, Field, Flex, HStack, IconButton, Image, Input, Portal, Stack, StackSeparator, Text } from '@chakra-ui/react';
import parsePhoneNumber, { AsYouType } from 'libphonenumber-js';
import { getApiErrorMessage } from '@/api/errors';
import {
  isMfaChangeConfirmed,
  sendPhoneVerificationCode,
  startAuthenticatorEnrollment,
  updateOwnMfa,
  verifyAuthenticatorCode,
  verifyPhoneCode,
  type MfaMethod,
  type MfaSettings,
} from '@/api/profileMfa';
import { Icon } from '@/components/icons/Icon';
import { toaster } from '@/components/ui/toaster';
import { themeColors } from '@/theme';
import type { User } from '@/types/auth';
import { profileStyles } from './profileStyles';

const methods: { id: MfaMethod; label: string }[] = [
  { id: 'authenticator', label: 'Authenticator app' },
  { id: 'email', label: 'Email' },
  { id: 'sms', label: 'SMS' },
];

type MfaAction = MfaMethod | 'disable';

function MfaDialog({ action, user, onClose }: {
  action: MfaAction;
  user: User;
  onClose: () => void;
}) {
  const [step, setStep] = useState<'start' | 'scan' | 'verify' | 'confirmed'>('start');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [index, setIndex] = useState(1);
  const [qrUrl, setQrUrl] = useState('');
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const methodLabel = methods.find(({ id }) => id === action)?.label;
  const current = user.userTypeProprietaryInfo?.mfa;
  const switching = current?.enabled === true && current.method !== action && action !== 'disable';
  const parsedPhone = action === 'sms' && step === 'start' ? parsePhoneNumber(phone, { extract: false }) : undefined;
  const validPhone = parsedPhone?.isValid() ? parsedPhone.number : undefined;

  useEffect(() => {
    if (qrUrl) return () => URL.revokeObjectURL(qrUrl);
  }, [qrUrl]);

  const run = async (request: () => Promise<void>) => {
    if (isPending) return;
    setIsPending(true);
    setError('');
    setNotice('');
    try {
      await request();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not complete multi-factor authentication setup.'));
    } finally {
      setIsPending(false);
    }
  };

  const restart = () => {
    setCode('');
    setError('');
    setNotice('');
    setStep('start');
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;

    if (step === 'scan') {
      setQrUrl('');
      setStep('verify');
      return;
    }

    await run(async () => {
      if (step === 'start' && action === 'authenticator') {
        const qr = await startAuthenticatorEnrollment();
        setQrUrl(URL.createObjectURL(qr));
        setIndex(1);
        setStep('scan');
        return;
      }
      if (step === 'start' && action === 'sms') {
        if (!validPhone) {
          setError('Enter a phone number with its international country code.');
          return;
        }
        await sendPhoneVerificationCode(validPhone);
        setPhone(validPhone);
        setStep('verify');
        return;
      }
      if (step === 'verify') {
        if (!/^\d{6}$/.test(code)) {
          setError('Enter the six-digit verification code.');
          return;
        }
        setCode('');
        if (action === 'sms') {
          await verifyPhoneCode(phone, code);
        } else if (action === 'authenticator') {
          const result = await verifyAuthenticatorCode(index, code);
          if (result.moreCodes) {
            setIndex(result.nextIndex);
            return;
          }
        }
        setStep('confirmed');
        return;
      }

      const settings: MfaSettings = action === 'sms' ? { method: action, phone } : { method: action === 'disable' ? '' : action };
      const userProfile = await updateOwnMfa(settings);
      if (isMfaChangeConfirmed(settings, userProfile)) {
        toaster.success({ title: action === 'disable' ? 'Multi-factor authentication disabled.' : `${methodLabel} MFA enabled.` });
      } else {
        toaster.warning({ title: 'MFA change could not be confirmed.' });
      }
      onClose();
    });
  };

  let content: ReactNode;
  let buttonLabel: string;
  if (action === 'email') {
    content = <Dialog.Description>Send sign-in verification codes to {user.email}.</Dialog.Description>;
    buttonLabel = 'Activate email MFA';
  } else if (action === 'disable') {
    content = <Dialog.Description>Disable multi-factor authentication for your account?</Dialog.Description>;
    buttonLabel = 'Deactivate MFA';
  } else if (step === 'start' && action === 'authenticator') {
    content = <Dialog.Description>Open your authenticator app. You’ll scan a QR code and verify the codes shown in the app.</Dialog.Description>;
    buttonLabel = 'Show QR code';
  } else if (step === 'start') {
    content = (
      <Field.Root required invalid={phone.length > 1 && !validPhone}>
        <Field.Label {...profileStyles.label}>Phone number</Field.Label>
        <Input {...profileStyles.field} value={phone} type="tel" autoComplete="tel"
          disabled={isPending} onChange={(event) => {
            const value = event.target.value.trimStart();
            const international = value && !value.startsWith('+') ? `+${value}` : value;
            setPhone(new AsYouType().input(international));
            setError('');
          }} />
        <Field.HelperText>Include the international country code.</Field.HelperText>
        <Field.ErrorText>Enter a valid international phone number.</Field.ErrorText>
      </Field.Root>
    );
    buttonLabel = 'Send code';
  } else if (step === 'scan') {
    content = (
      <Stack gap={4}>
        <Dialog.Description>Scan this QR code with your authenticator app, then continue to verification.</Dialog.Description>
        <Image src={qrUrl} alt="Authenticator setup QR code" boxSize="220px" maxW="100%" objectFit="contain" alignSelf="center" />
      </Stack>
    );
    buttonLabel = 'Continue';
  } else if (step === 'verify') {
    content = (
      <Stack gap={3}>
        <Dialog.Description>
          {action === 'sms' ? `Enter the code sent to ${phone}.`
            : index === 1 ? 'Enter the current code shown in your authenticator app.'
              : 'Wait for your authenticator app to show a new code, then enter it.'}
        </Dialog.Description>
        <Field.Root required>
          <Field.Label {...profileStyles.label}>Verification code</Field.Label>
          <Input {...profileStyles.field} value={code} inputMode="numeric" autoComplete="one-time-code"
            maxLength={6} disabled={isPending} onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} />
        </Field.Root>
        <HStack flexWrap="wrap">
          {action === 'sms' && (
            <Button {...profileStyles.action} size="xs" type="button" disabled={isPending}
              onClick={() => void run(async () => {
                await sendPhoneVerificationCode(phone);
                setCode('');
                setNotice('Verification code resent.');
              })}>
              Resend code
            </Button>
          )}
          <Button {...profileStyles.action} size="xs" type="button" disabled={isPending} onClick={restart}>
            {action === 'sms' ? 'Change phone number' : 'Start over'}
          </Button>
        </HStack>
      </Stack>
    );
    buttonLabel = 'Verify code';
  } else {
    content = <Dialog.Description>{action === 'sms' ? 'Phone number verified.' : 'Authenticator codes verified.'}</Dialog.Description>;
    buttonLabel = action === 'sms' ? 'Activate SMS MFA' : 'Activate authenticator';
  }

  return (
    <Dialog.Root open closeOnEscape={!isPending} closeOnInteractOutside={!isPending}
      onOpenChange={({ open }) => { if (!open && !isPending) onClose(); }}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <form onSubmit={submit}>
              <Dialog.Header>
                <Dialog.Title>{action === 'disable' ? 'Deactivate MFA' : `Set up ${methodLabel} MFA`}</Dialog.Title>
              </Dialog.Header>
              <Dialog.Body>
                <Stack gap={3}>
                  {content}
                  {switching && (action === 'email' || step === 'confirmed') && (
                    <Text fontSize="sm" color={themeColors.text.secondary}>This replaces your current sign-in verification method.</Text>
                  )}
                  {notice && <Text role="status" fontSize="sm">{notice}</Text>}
                  {error && <Text role="alert" color={themeColors.status.error.text}>{error}</Text>}
                </Stack>
              </Dialog.Body>
              <Dialog.Footer>
                <Button {...profileStyles.action} type="button" disabled={isPending} onClick={onClose}>Cancel</Button>
                <Button {...(action === 'disable' ? { colorPalette: 'red' } : profileStyles.primary)}
                  type="submit" loading={isPending} disabled={action === 'sms' && step === 'start' && !validPhone}>
                  {buttonLabel}
                </Button>
              </Dialog.Footer>
            </form>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

export function ProfileMfaSettings({ user }: { user: User }) {
  const [action, setAction] = useState<MfaAction | null>(null);
  const mfa = user.userTypeProprietaryInfo?.mfa;
  const mobile = user.userTypeProprietaryInfo?.mobiles?.[0]?.number;
  const activeMethod = mfa?.enabled ? mfa.method : undefined;
  const badge = mfa?.enabled === true ? themeColors.status.active : themeColors.status.suspended;

  return (
    <Stack gap={3} width="100%">
      <HStack flexWrap="wrap">
        <Text fontSize="sm" fontWeight="600">Multi-factor authentication</Text>
        <Box as="span" bg={badge.bg} color={badge.text} border="1px solid" borderColor={badge.border}
          borderRadius="full" px={2.5} py={0.5} fontSize="12px" fontWeight="600">
          {mfa?.enabled === true ? 'Enabled' : mfa?.enabled === false ? 'Disabled' : 'Unavailable'}
        </Box>
      </HStack>
      <Stack gap={3} separator={<StackSeparator borderColor={themeColors.panel.divider} />}>
        {methods.map(({ id, label }) => (
          <Flex key={id} justify="space-between" align="center" wrap="wrap" gap={2}>
            <Stack gap={0.5}>
              <Text fontSize="sm" fontWeight="600">{label}</Text>
              {id === 'sms' && activeMethod === id && mobile && (
                <Text fontSize="xs" color={themeColors.text.secondary}>{mobile}</Text>
              )}
            </Stack>
            <HStack>
              {activeMethod === 'sms' && id === 'sms' && (
                <IconButton {...profileStyles.action} size="xs" aria-label="Edit MFA phone number"
                  title="Edit MFA phone number" onClick={() => setAction('sms')}>
                  <Icon name="edit" size={14} />
                </IconButton>
              )}
              <Button {...profileStyles.action} size="xs"
                aria-label={activeMethod === id ? `Deactivate ${label} MFA` : `Activate ${label} MFA`}
                onClick={() => setAction(activeMethod === id ? 'disable' : id)}>
                {activeMethod === id ? 'Deactivate' : 'Activate'}
              </Button>
            </HStack>
          </Flex>
        ))}
      </Stack>
      {mfa?.enabled && !methods.some(({ id }) => id === activeMethod) && (
        <Button {...profileStyles.action} size="xs" alignSelf="start" onClick={() => setAction('disable')}>Deactivate MFA</Button>
      )}
      {action && <MfaDialog action={action} user={user} onClose={() => setAction(null)} />}
    </Stack>
  );
}
