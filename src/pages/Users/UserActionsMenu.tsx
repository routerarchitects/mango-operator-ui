import { useRef, useState } from 'react';
import { Button, Dialog, IconButton, Menu, Portal } from '@chakra-ui/react';
import { useSuspendUser, useUserSecurityAction, type UserSecurityAction } from '@/api/users';
import { getApiErrorMessage } from '@/api/errors';
import { Icon } from '@/components/icons/Icon';
import { toaster } from '@/components/ui/toaster';
import { themeColors } from '@/theme';
import type { User } from '@/types/user';

type UserAction = UserSecurityAction | 'suspend' | 'activate';

export function UserActionsMenu({ user }: { user: User }) {
  const suspendUser = useSuspendUser();
  const securityAction = useUserSecurityAction();
  const [selectedAction, setSelectedAction] = useState<UserAction | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const isPending = suspendUser.isPending || securityAction.isPending;

  const emailPending = user.waitingForEmailCheck ?? (user.validated === false);
  const suspensionAction = user.suspended ? 'activate' : 'suspend';
  const mfaInfo = user.userTypeProprietaryInfo;
  const canResetMfa = Boolean(mfaInfo?.mfa?.enabled || mfaInfo?.mfa?.method || mfaInfo?.mobiles?.length);
  const actions = {
    activate: {
      label: 'Activate',
      description: `Restore sign-in access for ${user.email}?`,
      success: 'User activated.',
    },
    suspend: {
      label: 'Suspend',
      description: `Suspend sign-in access for ${user.email}?`,
      success: 'User suspended.',
    },
    'verify-email': {
      label: emailPending ? 'Resend verification email' : user.validated ? 'Re-validate email' : 'Send verification email',
      description: emailPending
        ? `Request a new verification email for ${user.email}?`
        : `Request a verification email for ${user.email}? The user must complete verification before signing in.`,
      success: 'Verification email requested.',
    },
    'reset-mfa': {
      label: 'Reset MFA',
      description: `Reset MFA for ${user.email}? This will disable MFA and remove all registered mobile numbers from this account. The user will need to configure MFA again to restore multi-factor authentication.`,
      success: 'MFA reset.',
    },
    'reset-password': {
      label: 'Send password reset email',
      description: `Request a password reset link for ${user.email}?`,
      success: 'Password reset email requested.',
    },
  };
  const actionDetails = selectedAction ? actions[selectedAction] : null;
  const isResetMfa = selectedAction === 'reset-mfa';
  const resetUnavailable = isResetMfa && !canResetMfa;

  const confirm = async () => {
    if (!selectedAction || isPending || resetUnavailable) return;

    try {
      if (selectedAction === 'suspend' || selectedAction === 'activate') {
        await suspendUser.mutateAsync({ id: user.id, suspended: selectedAction === 'suspend' });
      } else {
        await securityAction.mutateAsync({ id: user.id, action: selectedAction });
      }
      toaster.success({ title: actions[selectedAction].success });
      setSelectedAction(null);
    } catch (err) {
      toaster.error({
        title: 'User action failed',
        description: getApiErrorMessage(err, 'The action could not be completed.'),
      });
    }
  };

  return (
    <>
      <Menu.Root positioning={{ placement: 'bottom-end' }}>
        <Menu.Trigger asChild>
          <IconButton
            ref={triggerRef}
            aria-label="User actions"
            title="User actions"
            variant="outline"
            size="xs"
            disabled={isPending}
          >
            <Icon name="wrench" size={16} />
          </IconButton>
        </Menu.Trigger>
        <Portal>
          <Menu.Positioner>
            <Menu.Content>
              <Menu.Item value={suspensionAction} onSelect={() => setSelectedAction(suspensionAction)}>
                {actions[suspensionAction].label}
              </Menu.Item>
              <Menu.Item value="verify-email" onSelect={() => setSelectedAction('verify-email')}>
                {actions['verify-email'].label}
              </Menu.Item>
              <Menu.Item value="reset-mfa" disabled={!canResetMfa} onSelect={() => setSelectedAction('reset-mfa')}>
                {actions['reset-mfa'].label}
              </Menu.Item>
              <Menu.Item value="reset-password" onSelect={() => setSelectedAction('reset-password')}>
                {actions['reset-password'].label}
              </Menu.Item>
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
      <Dialog.Root
        open={Boolean(actionDetails)}
        role="alertdialog"
        initialFocusEl={() => cancelRef.current}
        finalFocusEl={() => triggerRef.current}
        closeOnEscape={!isPending}
        closeOnInteractOutside={!isPending}
        onOpenChange={({ open }) => { if (!open && !isPending) setSelectedAction(null); }}
      >
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content>
              <Dialog.Header><Dialog.Title>{actionDetails?.label}</Dialog.Title></Dialog.Header>
              <Dialog.Body>
                <Dialog.Description>{actionDetails?.description}</Dialog.Description>
              </Dialog.Body>
              <Dialog.Footer>
                <Dialog.ActionTrigger asChild>
                  <Button ref={cancelRef} variant="outline" disabled={isPending}>Cancel</Button>
                </Dialog.ActionTrigger>
                <Button
                  key={selectedAction}
                  onClick={confirm}
                  loading={isPending}
                  disabled={resetUnavailable}
                  {...(isResetMfa ? { colorPalette: 'red' } : {
                    bg: themeColors.brand.primary,
                    color: themeColors.text.inverse,
                    _hover: { bg: themeColors.brand.primaryHover },
                  })}
                >
                  {actionDetails?.label}
                </Button>
              </Dialog.Footer>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>
    </>
  );
}
