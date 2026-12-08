import { useId, useState, type FormEvent } from 'react';
import { Button, Dialog, Field, Portal, Stack, Text, Textarea } from '@chakra-ui/react';
import { getApiErrorMessage } from '@/api/errors';
import { useGetFirmwareById, useUpdateFirmwareMetadata, type FirmwareMetadataUpdate } from '@/api/fms/catalog';
import type { FirmwareItem } from '@/api/fms/types';
import { themeColors } from '@/theme';
import { FirmwareNotesFields } from './FirmwareNotesFields';

interface EditFirmwareMetadataFormProps {
  firmware: FirmwareItem;
  formId: string;
  disabled: boolean;
  onSubmit: (metadata: FirmwareMetadataUpdate) => void;
}

const EditFirmwareMetadataForm = ({ firmware, formId, disabled, onSubmit }: EditFirmwareMetadataFormProps) => {
  const [description, setDescription] = useState(firmware.description ?? '');
  const [notes, setNotes] = useState(firmware.notes ?? []);
  const [validationError, setValidationError] = useState('');
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled) return;
    if (notes.some(({ note }) => !note.trim())) {
      setValidationError('Enter a release note or remove the empty entry.');
      return;
    }
    setValidationError('');
    onSubmit({ id: firmware.id, description, notes });
  };

  return (
    <form id={formId} onSubmit={submit}>
      <Stack gap={4}>
        <Text>{firmware.deviceType} · {firmware.revision}</Text>
        <Field.Root disabled={disabled}>
          <Field.Label>Description</Field.Label>
          <Textarea maxLength={4096} value={description} onChange={(event) => setDescription(event.target.value)} />
        </Field.Root>
        <FirmwareNotesFields notes={notes} onChange={setNotes} disabled={disabled} required />
        {validationError && (
          <Text role="alert" fontSize="sm" color={themeColors.status.error.text}>{validationError}</Text>
        )}
      </Stack>
    </form>
  );
};

export const EditFirmwareMetadataModal = ({ firmwareId, onClose }: { firmwareId: string; onClose: () => void }) => {
  const formId = useId();
  const details = useGetFirmwareById(firmwareId);
  const update = useUpdateFirmwareMetadata();

  return (
    <Dialog.Root
      open
      onOpenChange={({ open }) => { if (!open && !update.isPending) onClose(); }}
      closeOnEscape={!update.isPending}
      closeOnInteractOutside={!update.isPending}
      scrollBehavior="inside"
      size="lg"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header><Dialog.Title>Edit Firmware Metadata</Dialog.Title></Dialog.Header>
            <Dialog.Body>
              {details.data && (
                <EditFirmwareMetadataForm
                  key={firmwareId}
                  firmware={details.data}
                  formId={formId}
                  disabled={update.isPending}
                  onSubmit={(metadata) => update.mutate(metadata, { onSuccess: onClose })}
                />
              )}
              {!details.data && details.isError && (
                <Stack gap={3} align="start">
                  <Text role="alert" fontSize="sm" color={themeColors.status.error.text}>
                    {getApiErrorMessage(details.error, 'Could not load firmware metadata.')}
                  </Text>
                  <Button size="sm" variant="outline" loading={details.isFetching} onClick={() => void details.refetch()}>
                    Retry metadata
                  </Button>
                </Stack>
              )}
              {details.isPending && <Text role="status">Loading firmware metadata…</Text>}
              {update.isError && (
                <Text role="alert" mt={3} fontSize="sm" color={themeColors.status.error.text}>
                  {getApiErrorMessage(update.error, 'Could not save firmware metadata.')}
                </Text>
              )}
            </Dialog.Body>
            <Dialog.Footer>
              <Dialog.ActionTrigger asChild>
                <Button variant="outline" disabled={update.isPending}>Cancel</Button>
              </Dialog.ActionTrigger>
              <Button type="submit" form={formId} loading={update.isPending} disabled={!details.data}>
                Save changes
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
};
