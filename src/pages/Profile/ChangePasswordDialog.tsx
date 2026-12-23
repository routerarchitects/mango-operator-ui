import { useRef, useState, type FormEvent } from 'react';
import { Button, Dialog, Field, Input, Link, Portal, Stack, Text } from '@chakra-ui/react';
import { getApiErrorMessage } from '@/api/errors';
import { changeOwnPassword } from '@/api/profile';
import { testPasswordPattern, useApiRequirements } from '@/api/users';
import { themeColors } from '@/theme';
import { profileStyles } from './profileStyles';

export function ChangePasswordDialog({ onClose, onSaved }: {
  onClose: () => void;
  onSaved: (message: string, refreshed: boolean) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { passwordPattern, passwordPolicyLink, isLoading } = useApiRequirements();
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving || isLoading) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get('newPassword') ?? '');
    if (!testPasswordPattern(password, passwordPattern)) {
      setError('Enter a password that meets the password policy.');
      return;
    }
    if (password !== form.get('confirmation')) {
      setError('Passwords must match.');
      return;
    }

    setIsSaving(true);
    setError('');
    try {
      const profile = await changeOwnPassword(password);
      onSaved('Password changed.', Boolean(profile));
      onClose();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not change your password.'));
      setIsSaving(false);
    }
  };

  return (
    <Dialog.Root
      open
      initialFocusEl={() => inputRef.current}
      closeOnEscape={!isSaving}
      closeOnInteractOutside={!isSaving}
      onOpenChange={({ open }) => { if (!open && !isSaving) onClose(); }}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <form onSubmit={handleSubmit}>
              <Dialog.Header><Dialog.Title>Change password</Dialog.Title></Dialog.Header>
              <Dialog.Body>
                <Stack gap={4}>
                  <Field.Root required>
                    <Field.Label {...profileStyles.label}>New password</Field.Label>
                    <Input {...profileStyles.field} ref={inputRef} name="newPassword" type="password" autoComplete="new-password" disabled={isSaving} />
                  </Field.Root>
                  <Field.Root required>
                    <Field.Label {...profileStyles.label}>Confirm new password</Field.Label>
                    <Input {...profileStyles.field} name="confirmation" type="password" autoComplete="new-password" disabled={isSaving} />
                  </Field.Root>
                  <Link href={passwordPolicyLink} target="_blank" rel="noopener noreferrer" color={themeColors.text.link}>
                    Password policy
                  </Link>
                  {error && <Text role="alert" color={themeColors.status.error.text}>{error}</Text>}
                </Stack>
              </Dialog.Body>
              <Dialog.Footer>
                <Button {...profileStyles.action} type="button" disabled={isSaving} onClick={onClose}>Cancel</Button>
                <Button
                  type="submit"
                  {...profileStyles.primary}
                  loading={isSaving}
                  disabled={isLoading}
                >
                  Change password
                </Button>
              </Dialog.Footer>
            </form>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
