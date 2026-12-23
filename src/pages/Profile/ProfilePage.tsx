import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  Box, Button, Field, Flex, Grid, HStack, IconButton, Input, Spinner, Stack, StackSeparator, Text, Textarea,
} from '@chakra-ui/react';
import { getApiErrorMessage } from '@/api/errors';
import { updateOwnProfile } from '@/api/profile';
import { Icon } from '@/components/icons/Icon';
import { ProfileAvatar } from '@/components/ui/ProfileAvatar';
import { toaster } from '@/components/ui/toaster';
import { Header } from '@/layout/Header';
import { useAuthStore } from '@/stores/authStore';
import { themeColors } from '@/theme';
import type { User } from '@/types/auth';
import { ChangePasswordDialog } from './ChangePasswordDialog';
import { ProfilePictureDialog } from './ProfilePictureDialog';
import { ProfileSection } from './ProfileSection';
import { ProfileNotes } from './ProfileNotes';
import { ProfileApiKeys } from './ProfileApiKeys';
import { ProfileMfaSettings } from './ProfileMfaSettings';
import { formatProfileDate } from './formatProfileDate';
import { profileStyles } from './profileStyles';

function Detail({ label, value }: { label: string; value?: ReactNode }) {
  return (
    <Box>
      <Text as="dt" {...profileStyles.label} mb={1}>{label}</Text>
      <Box as="dd" fontSize="14px" color={themeColors.text.primary} overflowWrap="anywhere">
        {value || <Text color={themeColors.text.muted}>Unavailable</Text>}
      </Box>
    </Box>
  );
}

function StatusBadge({ label, tone }: { label: string; tone: keyof typeof themeColors.status }) {
  const { bg, border, text } = themeColors.status[tone];
  return (
    <Box as="span" display="inline-flex" alignItems="center" bg={bg} border="1px solid" borderColor={border}
      color={text} borderRadius="full" px={2.5} py={0.5} fontSize="12px" fontWeight="600">
      {label}
    </Box>
  );
}

function reportSaved(message: string, refreshed: boolean) {
  toaster.success({ title: message });
  if (!refreshed) {
    toaster.warning({ title: 'Could not refresh your profile. Refresh to see the latest information.' });
  }
}

function PersonalInformation({ user }: { user: User }) {
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving) return;
    const form = new FormData(event.currentTarget);
    const name = String(form.get('name') ?? '').trim();
    if (!name) {
      setError('Enter your name.');
      return;
    }

    setIsSaving(true);
    setError('');
    try {
      const profile = await updateOwnProfile({ name, description: String(form.get('description') ?? '') });
      reportSaved('Profile updated.', Boolean(profile));
      setIsEditing(false);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not save your profile.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <ProfileSection
      title="Personal information"
      action={!isEditing && (
        <IconButton
          {...profileStyles.action}
          size="sm"
          type="button"
          aria-label="Edit personal information"
          title="Edit personal information"
          onClick={() => {
            setError('');
            setIsEditing(true);
          }}
        >
          <Icon name="edit" size={16} />
        </IconButton>
      )}
    >
      {isEditing ? (
        <form onSubmit={save}>
          <Stack gap={4}>
            <Field.Root required>
              <Field.Label {...profileStyles.label}>Name</Field.Label>
              <Input {...profileStyles.field} name="name" defaultValue={user.name} disabled={isSaving} autoComplete="name" autoFocus />
            </Field.Root>
            <Box as="dl"><Detail label="Email" value={user.email} /></Box>
            <Field.Root>
              <Field.Label {...profileStyles.label}>Description</Field.Label>
              <Textarea {...profileStyles.field} minH="112px" name="description" defaultValue={user.description ?? ''} disabled={isSaving} />
            </Field.Root>
            {error && <Text role="alert" color={themeColors.status.error.text}>{error}</Text>}
            <HStack justify="flex-end">
              <Button {...profileStyles.action} type="button" disabled={isSaving} onClick={() => setIsEditing(false)}>Cancel</Button>
              <Button {...profileStyles.primary} type="submit" loading={isSaving}>Save</Button>
            </HStack>
          </Stack>
        </form>
      ) : (
        <Stack as="dl" gap={4} separator={<StackSeparator borderColor={themeColors.panel.divider} />}>
          <Detail label="Name" value={user.name} />
          <Detail label="Email" value={user.email} />
          <Detail label="Description" value={user.description
            ? <Text whiteSpace="pre-wrap">{user.description}</Text>
            : <Text color={themeColors.text.muted}>No description</Text>}
          />
        </Stack>
      )}
    </ProfileSection>
  );
}

function ProfileDetails({ user }: { user: User }) {
  const [dialog, setDialog] = useState<'picture' | 'password' | null>(null);
  const accountStatus = user.suspended === true ? <StatusBadge label="Suspended" tone="suspended" />
    : user.suspended === false ? <StatusBadge label="Active" tone="active" /> : undefined;
  const verification = user.waitingForEmailCheck === true
    ? <StatusBadge label="Pending verification" tone="pending" />
    : user.validated === true ? <StatusBadge label="Verified" tone="active" />
      : user.validated === false ? <StatusBadge label="Unverified" tone="suspended" /> : undefined;
  return (
    <>
      <Stack gap={5}>
        <ProfileSection title="Profile summary">
          <Flex direction={{ base: 'column', md: 'row' }} align={{ base: 'start', md: 'center' }}
            justify="space-between" gap={4}>
            <HStack gap={4} minW={0} align="center">
              <ProfileAvatar user={user} size="xl" />
              <Stack gap={1} minW={0}>
                <Text fontSize="20px" fontWeight="700" color={themeColors.text.title} overflowWrap="anywhere">
                  {user.name || user.email}
                </Text>
                {user.name && <Text fontSize="13px" color={themeColors.text.secondary} overflowWrap="anywhere">{user.email}</Text>}
                <HStack flexWrap="wrap" mt={1}>
                  <Text fontSize="12px" fontWeight="600" textTransform="capitalize" color={themeColors.text.secondary}>
                    {user.userRole || 'Unavailable'}
                  </Text>
                  {accountStatus}
                </HStack>
              </Stack>
            </HStack>
            <Button {...profileStyles.action} size="sm" onClick={() => setDialog('picture')}>Manage profile picture</Button>
          </Flex>
        </ProfileSection>
        <Grid alignItems="start" templateColumns={{ base: 'minmax(0, 1fr)', lg: 'minmax(0, 3fr) minmax(0, 2fr)' }} gap={5}>
          <Stack gap={5} minW={0}>
            <PersonalInformation user={user} />
            <ProfileNotes user={user} />
          </Stack>
          <Stack gap={5} minW={0}>
            <ProfileSection title="Account details">
              <Grid as="dl" gap={4} templateColumns={{ base: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }}>
                <Detail label="Email verification" value={verification} />
                <Detail label="Account status" value={accountStatus} />
                <Detail label="Account created" value={formatProfileDate(user.creationDate)} />
                <Detail label="Last sign-in" value={formatProfileDate(user.lastLogin)} />
              </Grid>
            </ProfileSection>
            <ProfileSection title="Account security">
              <Stack gap={4} align="start" separator={<StackSeparator borderColor={themeColors.panel.divider} />}>
                <ProfileMfaSettings user={user} />
                <Button {...profileStyles.action} size="sm" onClick={() => setDialog('password')}>Change password</Button>
              </Stack>
            </ProfileSection>
          </Stack>
        </Grid>
        <ProfileApiKeys />
      </Stack>
      {dialog === 'picture' && <ProfilePictureDialog user={user} onClose={() => setDialog(null)} onSaved={reportSaved} />}
      {dialog === 'password' && <ChangePasswordDialog onClose={() => setDialog(null)} onSaved={reportSaved} />}
    </>
  );
}

export function ProfilePage() {
  const user = useAuthStore((state) => state.user);
  const fetchProfile = useAuthStore((state) => state.fetchProfile);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshFailed, setRefreshFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchProfile().then((profile) => {
      if (!active) return;
      setRefreshFailed(!profile);
      setIsLoading(false);
    });
    return () => { active = false; };
  }, [fetchProfile]);

  const refresh = async () => {
    setIsLoading(true);
    setRefreshFailed(!(await fetchProfile()));
    setIsLoading(false);
  };

  return (
    <>
      <Header title="My profile" subtitle="Manage your profile and account security." />
      {isLoading ? (
        <HStack role="status" gap={3}><Spinner size="sm" /> <Text>Loading profile…</Text></HStack>
      ) : (
        <>
          {refreshFailed && (
            <HStack role="alert" mb={4} color={themeColors.status.error.text}>
              <Text>Could not load your latest profile.</Text>
              <Button variant="outline" size="sm" onClick={() => void refresh()}>Retry</Button>
            </HStack>
          )}
          {user && <ProfileDetails key={user.id} user={user} />}
        </>
      )}
    </>
  );
}
