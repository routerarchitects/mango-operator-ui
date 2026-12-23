import { useEffect, useState, type ChangeEvent } from 'react';
import { Button, Dialog, Image, Input, Portal, Stack, Text } from '@chakra-ui/react';
import { getApiErrorMessage } from '@/api/errors';
import { removeOwnAvatar, uploadOwnAvatar } from '@/api/profile';
import { ProfileAvatar } from '@/components/ui/ProfileAvatar';
import { themeColors } from '@/theme';
import type { User } from '@/types/auth';
import { profileStyles } from './profileStyles';

function getAvatarSizeLimit() {
  const configured = window._env_?.VITE_OWSEC_AVATAR_MAXSIZE || import.meta.env?.VITE_OWSEC_AVATAR_MAXSIZE;
  const bytes = Number(configured);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : 2_000_000;
}

export function ProfilePictureDialog({ user, onClose, onSaved }: {
  user: User;
  onClose: () => void;
  onSaved: (message: string, refreshed: boolean) => void;
}) {
  const [picture, setPicture] = useState<{ file: File; preview: string } | null>(null);
  const [remove, setRemove] = useState(false);
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const hasAvatar = Boolean(user.avatar && user.avatar !== '0');

  useEffect(() => {
    if (picture) return () => URL.revokeObjectURL(picture.preview);
  }, [picture]);

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    setRemove(false);
    setPicture(null);
    if (!file.type.startsWith('image/') || file.size === 0) {
      setError('Choose an image file.');
      return;
    }
    const limit = getAvatarSizeLimit();
    if (file.size >= limit) {
      setError(`Choose an image smaller than ${limit.toLocaleString()} bytes.`);
      return;
    }
    setPicture({ file, preview: URL.createObjectURL(file) });
  };

  const save = async () => {
    if ((!remove && !picture) || isSaving) return;
    setIsSaving(true);
    setError('');
    try {
      const profile = picture ? await uploadOwnAvatar(picture.file) : await removeOwnAvatar();
      onSaved(picture ? 'Profile picture updated.' : 'Profile picture removed.', Boolean(profile));
      onClose();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not update your profile picture.'));
      setIsSaving(false);
    }
  };

  return (
    <Dialog.Root
      open
      closeOnEscape={!isSaving}
      closeOnInteractOutside={!isSaving}
      onOpenChange={({ open }) => { if (!open && !isSaving) onClose(); }}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header><Dialog.Title>Manage profile picture</Dialog.Title></Dialog.Header>
            <Dialog.Body>
              <Stack gap={4} align="start">
                {picture ? (
                  <Image src={picture.preview} alt="Selected profile picture" boxSize="72px" borderRadius="full" objectFit="cover" />
                ) : (
                  <ProfileAvatar user={remove ? { ...user, avatar: undefined } : user} size="xl" />
                )}
                <Input {...profileStyles.field} aria-label="Upload profile picture" type="file" accept="image/*" disabled={isSaving} onChange={handleFile} />
                {(picture || (hasAvatar && !remove)) && (
                  <Button
                    {...profileStyles.action}
                    disabled={isSaving}
                    onClick={() => {
                      setError('');
                      setRemove(!picture && hasAvatar);
                      setPicture(null);
                    }}
                  >
                    {picture ? 'Discard selected picture' : 'Remove profile picture'}
                  </Button>
                )}
                {error && <Text role="alert" color={themeColors.status.error.text}>{error}</Text>}
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <Button {...profileStyles.action} disabled={isSaving} onClick={onClose}>Cancel</Button>
              <Button
                {...profileStyles.primary}
                loading={isSaving}
                disabled={!picture && !remove}
                onClick={save}
              >
                Save
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
