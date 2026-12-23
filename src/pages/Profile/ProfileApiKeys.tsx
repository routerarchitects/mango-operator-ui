import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  Box, Button, Dialog, Field, HStack, IconButton, Input, NativeSelect, Portal, Spinner, Stack, Table, Text, Textarea,
} from '@chakra-ui/react';
import { getApiErrorMessage } from '@/api/errors';
import {
  createOwnApiKey, listOwnApiKeys, revokeOwnApiKey, updateOwnApiKey, type ProfileApiKey,
} from '@/api/profileApiKeys';
import { Icon, type IconName } from '@/components/icons/Icon';
import { toaster } from '@/components/ui/toaster';
import { themeColors } from '@/theme';
import { formatProfileDate } from './formatProfileDate';
import { ProfileSection } from './ProfileSection';
import { profileStyles } from './profileStyles';

const keyLimit = 10;
const secondsPerDay = 86400;

type KeyAction =
  | { type: 'create' }
  | { type: 'edit'; key: ProfileApiKey }
  | { type: 'revoke'; key: ProfileApiKey }
  | { type: 'view'; key: ProfileApiKey }
  | { type: 'created'; name: string; value: string };

function KeyActionButton({ label, icon, disabled, onClick }: {
  label: string;
  icon: IconName;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <IconButton {...profileStyles.action} size="xs" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      <Icon name={icon} size={16} />
    </IconButton>
  );
}

async function copyKey(value: string) {
  if (!navigator.clipboard) throw new Error('Clipboard access is unavailable.');
  await navigator.clipboard.writeText(value);
  toaster.success({ title: 'API key copied.' });
}

function ApiKeyValue({ value }: { value?: string }) {
  const [error, setError] = useState('');

  if (!value) {
    return <Text role="alert" color={themeColors.status.error.text}>OWSEC did not return this API key’s value.</Text>;
  }

  return (
    <Stack gap={3}>
      <Box as="code" display="block" bg={themeColors.canvas.bg} borderRadius="4px" p={3} overflowWrap="anywhere">
        {value}
      </Box>
      <Button {...profileStyles.action} alignSelf="start" onClick={() => {
        void copyKey(value).catch(() => setError('Clipboard access is unavailable. Select and copy the key value.'));
      }}>
        <Icon name="copy" size={16} /> Copy API key
      </Button>
      {error && <Text role="alert" color={themeColors.status.error.text}>{error}</Text>}
    </Stack>
  );
}

function ApiKeyDialog({ action, keys, onClose, onCreated, onChanged }: {
  action: KeyAction;
  keys: ProfileApiKey[];
  onClose: () => void;
  onCreated: (name: string, value?: string) => void;
  onChanged: () => void;
}) {
  const [expiresIn, setExpiresIn] = useState('30');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const { type } = action;
  const title = type === 'create' ? 'Create API key'
    : type === 'created' ? 'API key created'
      : type === 'edit' ? 'Edit API key description'
        : type === 'revoke' ? 'Revoke API key' : 'View API key';
  const isValueDialog = type === 'created' || type === 'view';

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving || isValueDialog) return;
    const form = new FormData(event.currentTarget);
    const description = String(form.get('description') ?? '');
    let creation: { name: string; description: string; expiresOn: number } | undefined;

    if (type === 'create') {
      const name = String(form.get('name') ?? '').trim();
      if (!/^[a-z0-9]{1,20}$/i.test(name)) {
        setError('Use 1–20 letters or numbers for the key name.');
        return;
      }
      if (keys.some((key) => key.name.toLowerCase() === name.toLowerCase())) {
        setError('An API key with this name already exists.');
        return;
      }

      const now = Math.floor(Date.now() / 1000);
      const expiresOn = expiresIn === 'custom'
        ? Math.floor(new Date(String(form.get('expiresOn') ?? '')).getTime() / 1000)
        : now + Number(expiresIn) * secondsPerDay;
      if (!Number.isFinite(expiresOn) || expiresOn <= now || expiresOn > now + 365 * secondsPerDay) {
        setError('Choose an expiry in the next 365 days.');
        return;
      }
      creation = { name, description, expiresOn };
    }

    setError('');
    setIsSaving(true);
    try {
      if (creation) {
        const key = await createOwnApiKey(creation);
        toaster.success({ title: 'API key created.' });
        onCreated(key.name || creation.name, key.value);
      } else if (type === 'edit') {
        await updateOwnApiKey(action.key.id, description);
        toaster.success({ title: 'API key description updated.' });
        onChanged();
      } else if (type === 'revoke') {
        await revokeOwnApiKey(action.key.id);
        toaster.success({ title: 'API key revoked.' });
        onChanged();
      }
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not complete the API key action.'));
    } finally {
      setIsSaving(false);
    }
  };

  let content: ReactNode;
  if (type === 'view' || type === 'created') {
    const name = type === 'view' ? action.key.name : action.name;
    const value = type === 'view' ? action.key.apiKey : action.value;
    content = <Stack gap={3}><Text fontWeight="600">{name}</Text><ApiKeyValue value={value} /></Stack>;
  } else if (type === 'revoke') {
    content = <Dialog.Description>Revoke {action.key.name}? Requests using this key will lose access.</Dialog.Description>;
  } else {
    content = (
      <Stack gap={4}>
        {type === 'create' ? (
          <Field.Root required>
            <Field.Label {...profileStyles.label}>Name</Field.Label>
            <Input {...profileStyles.field} name="name" maxLength={20} autoFocus disabled={isSaving} />
          </Field.Root>
        ) : <Text fontWeight="600">{action.key.name}</Text>}
        <Field.Root>
          <Field.Label {...profileStyles.label}>Description</Field.Label>
          <Textarea {...profileStyles.field} name="description" maxLength={64} disabled={isSaving}
            defaultValue={type === 'edit' ? action.key.description : ''} />
        </Field.Root>
        {type === 'create' && (
          <Field.Root required>
            <Field.Label {...profileStyles.label}>Expires in</Field.Label>
            <NativeSelect.Root disabled={isSaving}>
              <NativeSelect.Field value={expiresIn} onChange={(event) => setExpiresIn(event.target.value)}>
                <option value="30">30 days</option>
                <option value="60">60 days</option>
                <option value="90">90 days</option>
                <option value="180">6 months</option>
                <option value="custom">Custom date and time</option>
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
            {expiresIn === 'custom' && (
              <Input {...profileStyles.field} name="expiresOn" aria-label="Expiry date and time"
                type="datetime-local" required disabled={isSaving} />
            )}
          </Field.Root>
        )}
      </Stack>
    );
  }

  return (
    <Dialog.Root open role={type === 'revoke' ? 'alertdialog' : 'dialog'}
      closeOnEscape={!isSaving} closeOnInteractOutside={!isSaving}
      onOpenChange={({ open }) => { if (!open && !isSaving) onClose(); }}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <form onSubmit={submit}>
              <Dialog.Header><Dialog.Title>{title}</Dialog.Title></Dialog.Header>
              <Dialog.Body>
                {content}
                {error && <Text role="alert" mt={3} color={themeColors.status.error.text}>{error}</Text>}
              </Dialog.Body>
              <Dialog.Footer>
                <Button {...profileStyles.action} type="button" disabled={isSaving} onClick={onClose}>
                  {isValueDialog ? 'Close' : 'Cancel'}
                </Button>
                {!isValueDialog && (
                  <Button {...(type === 'revoke' ? { colorPalette: 'red' } : profileStyles.primary)}
                    type="submit" loading={isSaving}>
                    {type === 'revoke' ? 'Revoke key' : type === 'edit' ? 'Save' : 'Create key'}
                  </Button>
                )}
              </Dialog.Footer>
            </form>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

export function ProfileApiKeys() {
  // Keep keys available for clipboard actions only while this section is mounted.
  const [result, setResult] = useState<{ data: ProfileApiKey[] } | { error: string }>();
  const [revision, setRevision] = useState(0);
  const [action, setAction] = useState<KeyAction | null>(null);
  const data = result && 'data' in result ? result.data : undefined;
  const error = result && 'error' in result ? result.error : undefined;
  const keys = [...(data ?? [])].sort((a, b) => a.expiresOn - b.expiresOn);
  const atLimit = keys.length >= keyLimit;

  useEffect(() => {
    const controller = new AbortController();
    void listOwnApiKeys(controller.signal)
      .then((data) => { if (!controller.signal.aborted) setResult({ data }); })
      .catch((err) => {
        if (!controller.signal.aborted) setResult({ error: getApiErrorMessage(err, 'Could not load API keys.') });
      });
    return () => controller.abort();
  }, [revision]);

  const refresh = () => {
    setResult(undefined);
    setRevision((current) => current + 1);
  };

  return (
    <ProfileSection
      title={data ? `API keys (${keys.length})` : 'API keys'}
      action={(
        <HStack>
          <KeyActionButton label="Create API key" icon="plus" disabled={!data || atLimit}
            onClick={() => setAction({ type: 'create' })} />
          <KeyActionButton label="Refresh API keys" icon="refresh" disabled={!result} onClick={refresh} />
        </HStack>
      )}
    >
      {!result && <HStack role="status"><Spinner size="sm" /> <Text>Loading API keys…</Text></HStack>}
      {error && <Text role="alert" color={themeColors.status.error.text}>{error}</Text>}
      {atLimit && <Text mb={3} color={themeColors.text.secondary} fontSize="sm">This account has the maximum of {keyLimit} API keys.</Text>}
      {data && (keys.length === 0 ? (
        <Text fontSize="sm" color={themeColors.text.muted}>No API keys found.</Text>
      ) : (
        <Table.ScrollArea>
          <Table.Root size="sm" aria-label="API keys">
            <Table.Header bg={themeColors.canvas.bg}>
              <Table.Row>
                <Table.ColumnHeader>Name</Table.ColumnHeader>
                <Table.ColumnHeader>Expires</Table.ColumnHeader>
                <Table.ColumnHeader>Last use</Table.ColumnHeader>
                <Table.ColumnHeader>Description</Table.ColumnHeader>
                <Table.ColumnHeader>Actions</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {keys.map((key) => (
                <Table.Row key={key.id}>
                  <Table.Cell fontWeight="600">{key.name}</Table.Cell>
                  <Table.Cell>{formatProfileDate(key.expiresOn) ?? 'Unavailable'}</Table.Cell>
                  <Table.Cell>{formatProfileDate(key.lastUse) ?? (key.lastUse === 0 ? 'Never' : 'Unavailable')}</Table.Cell>
                  <Table.Cell overflowWrap="anywhere">{key.description || '—'}</Table.Cell>
                  <Table.Cell>
                    <HStack>
                      <KeyActionButton label={`Edit description for ${key.name}`} icon="edit" onClick={() => setAction({ type: 'edit', key })} />
                      <KeyActionButton label={`View API key ${key.name}`} icon="eye" onClick={() => setAction({ type: 'view', key })} />
                      <KeyActionButton label={`Copy API key ${key.name}`} icon="copy" disabled={!key.apiKey} onClick={() => {
                        if (key.apiKey) {
                          void copyKey(key.apiKey).catch(() => toaster.error({ title: 'Clipboard access is unavailable.' }));
                        }
                      }} />
                      <KeyActionButton label={`Revoke API key ${key.name}`} icon="trash" onClick={() => setAction({ type: 'revoke', key })} />
                    </HStack>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        </Table.ScrollArea>
      ))}
      {action && (
        <ApiKeyDialog key={action.type} action={action} keys={keys} onClose={() => setAction(null)}
          onCreated={(name, value) => {
            setAction(value ? { type: 'created', name, value } : null);
            refresh();
          }}
          onChanged={() => {
            setAction(null);
            refresh();
          }}
        />
      )}
    </ProfileSection>
  );
}
