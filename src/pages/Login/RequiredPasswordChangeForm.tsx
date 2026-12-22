import { useState, type FormEvent } from 'react';
import { Box, Button, Field, Input, Link, VStack } from '@chakra-ui/react';
import {
  getPasswordRequirementsDescription,
  testPasswordPattern,
  useApiRequirements,
} from '@/api/users';
import { themeColors } from '@/theme';
import { loginStyles } from './loginStyles';

interface RequiredPasswordChangeFormProps {
  isSubmitting: boolean;
  onSubmit: (newPassword: string) => Promise<void>;
  onCancel: () => void;
}

export function RequiredPasswordChangeForm({
  isSubmitting,
  onSubmit,
  onCancel,
}: RequiredPasswordChangeFormProps) {
  const {
    passwordPattern,
    passwordPolicyLink,
    isLoaded,
    isLoading,
    isFetching,
    refetch,
  } = useApiRequirements();
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const hasLoadedPolicy = isLoaded && Boolean(passwordPattern);
  const policyLoading = isLoading || (!isLoaded && isFetching);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (policyLoading || isSubmitting) return;

    if (!newPassword) {
      setError('Enter a new password.');
      return;
    }
    if (hasLoadedPolicy && !testPasswordPattern(newPassword, passwordPattern)) {
      setError('Choose a password that meets the password policy.');
      return;
    }
    if (newPassword !== confirmation) {
      setError('Passwords must match.');
      return;
    }

    setError(null);
    await onSubmit(newPassword);
  };

  return (
    <form onSubmit={handleSubmit}>
      <VStack gap={4} align="stretch">
        <Field.Root required>
          <Field.Label {...loginStyles.label}>New password</Field.Label>
          <Input
            {...loginStyles.input}
            type="password"
            autoComplete="new-password"
            autoFocus
            value={newPassword}
            disabled={isSubmitting}
            onChange={(event) => {
              setNewPassword(event.target.value);
              setError(null);
            }}
          />
          {policyLoading ? (
            <Field.HelperText color={themeColors.text.secondary} fontSize="12px">
              Loading password policy…
            </Field.HelperText>
          ) : hasLoadedPolicy ? (
            <Field.HelperText color={themeColors.text.secondary} fontSize="12px">
              {getPasswordRequirementsDescription(passwordPattern)}
              {' · '}
              <Link
                href={passwordPolicyLink}
                target="_blank"
                rel="noopener noreferrer"
                color={themeColors.text.link}
                textDecoration="underline"
              >
                Password policy
              </Link>
            </Field.HelperText>
          ) : (
            <Box
              role="status"
              mt={1}
              p={2.5}
              borderRadius="4px"
              border="1px solid"
              borderColor={themeColors.status.pending.border}
              bg={themeColors.status.pending.bg}
              color={themeColors.status.pending.text}
              fontSize="12px"
            >
              Password policy is unavailable. You can retry, or submit to have the server validate your password.{' '}
              <Button
                type="button"
                variant="plain"
                size="xs"
                h="auto"
                minW="auto"
                p={0}
                verticalAlign="baseline"
                color={themeColors.status.pending.text}
                fontWeight="600"
                textDecoration="underline"
                disabled={isSubmitting || isFetching}
                onClick={() => {
                  setError(null);
                  void refetch();
                }}
              >
                Retry
              </Button>
            </Box>
          )}
        </Field.Root>
        <Field.Root required>
          <Field.Label {...loginStyles.label}>Confirm new password</Field.Label>
          <Input
            {...loginStyles.input}
            type="password"
            autoComplete="new-password"
            value={confirmation}
            disabled={isSubmitting}
            onChange={(event) => {
              setConfirmation(event.target.value);
              setError(null);
            }}
          />
        </Field.Root>
        {error && <Box role="alert" {...loginStyles.error}>{error}</Box>}
        <Button
          type="submit"
          {...loginStyles.primaryButton}
          loading={isSubmitting}
          loadingText="Changing password…"
          disabled={policyLoading || isSubmitting}
          mt={3}
        >
          Change password
        </Button>
        <Button
          type="button"
          variant="outline"
          borderColor={themeColors.input.cancelBorder}
          bg={themeColors.input.cancelBg}
          _hover={{ bg: themeColors.canvas.bg }}
          color={themeColors.text.secondary}
          borderRadius="4px"
          fontSize="14px"
          disabled={isSubmitting}
          onClick={onCancel}
        >
          Back to sign in
        </Button>
      </VStack>
    </form>
  );
}
