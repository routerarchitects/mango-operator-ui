import { useState } from 'react';
import { Button, Stack, Text } from '@chakra-ui/react';
import { axiosSec } from '@/api/client';
import { getApiErrorMessage } from '@/api/errors';
import { themeColors } from '@/theme';

export function ResendMfaCode({ uuid, disabled }: { uuid: string; disabled: boolean }) {
  const [isSending, setIsSending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();

  const resend = async () => {
    if (isSending || disabled) return;
    setIsSending(true);
    setMessage(undefined);
    try {
      await axiosSec.post('oauth2?resendMFACode=true', { uuid });
      setMessage({ text: 'Verification code resent.', error: false });
    } catch (err) {
      setMessage({ text: getApiErrorMessage(err, 'Could not resend the verification code.'), error: true });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <Stack gap={1} mt={2} align="start">
      <Button type="button" size="xs" variant="plain" px={0} color={themeColors.text.link}
        loading={isSending} disabled={disabled} onClick={resend}>
        Resend code
      </Button>
      {message && (
        <Text role={message.error ? 'alert' : 'status'} fontSize="12px"
          color={message.error ? themeColors.status.error.text : themeColors.text.secondary}>
          {message.text}
        </Text>
      )}
    </Stack>
  );
}
