import { useState, type FormEvent } from 'react';
import { Button, Dialog, Field, Portal, Stack, Text, Textarea } from '@chakra-ui/react';
import { getApiErrorMessage } from '@/api/errors';
import { useGetFirmwareById, useUpdateFirmwareMetadata } from '@/api/fms/catalog';
import type { FirmwareItem } from '@/api/fms/types';
import { themeColors } from '@/theme';
import { FirmwareNotesFields } from './FirmwareNotesFields';

const EditFirmwareMetadataForm = ({
  firmware, onClose,
}: { firmware: FirmwareItem; onClose: () => void }) => {
  const update = useUpdateFirmwareMetadata();
  const [description, setDescription] = useState(firmware.description ?? '');
  const [notes, setNotes] = useState(firmware.notes ?? []);
  const [validationError, setValidationError] = useState('');
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (update.isPending) return;
    if (notes.some(({ note }) => !note.trim())) {
      setValidationError('Enter a release note or remove the empty entry.');
      return;
    }
    setValidationError('');
    update.mutate({ id: firmware.id, description, notes }, { onSuccess: onClose });
  };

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
            <Dialog.Body asChild>
              <form id="edit-firmware-metadata-form" onSubmit={submit}>
                <Stack gap={4}>
                  <Text>{firmware.deviceType} · {firmware.revision}</Text>
                  <Field.Root disabled={update.isPending}>
                    <Field.Label>Description</Field.Label>
                    <Textarea maxLength={4096} value={description} onChange={(event) => setDescription(event.target.value)} />
                  </Field.Root>
                  <FirmwareNotesFields notes={notes} onChange={setNotes} disabled={update.isPending} required />
                  {(validationError || update.isError) && (
                    <Text role="alert" fontSize="sm" color={themeColors.status.error.text}>
                      {validationError || getApiErrorMessage(update.error, 'Could not save firmware metadata.')}
                    </Text>
                  )}
                </Stack>
              </form>
            </Dialog.Body>
            <Dialog.Footer>
              <Dialog.ActionTrigger asChild>
                <Button variant="outline" disabled={update.isPending}>Cancel</Button>
              </Dialog.ActionTrigger>
              <Button type="submit" form="edit-firmware-metadata-form" loading={update.isPending}>
                Save changes
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
};

export const EditFirmwareMetadataModal = ({ firmwareId, onClose }: { firmwareId: string; onClose: () => void }) => {
  const details = useGetFirmwareById(firmwareId);
  if (details.data) return <EditFirmwareMetadataForm key={firmwareId} firmware={details.data} onClose={onClose} />;

  return (
    <Dialog.Root open onOpenChange={({ open }) => { if (!open) onClose(); }} size="lg">
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header><Dialog.Title>Edit Firmware Metadata</Dialog.Title></Dialog.Header>
            <Dialog.Body>
              {details.isError ? (
                <Stack gap={3} align="start">
                  <Text role="alert" fontSize="sm" color={themeColors.status.error.text}>
                    {getApiErrorMessage(details.error, 'Could not load firmware metadata.')}
                  </Text>
                  <Button size="sm" variant="outline" loading={details.isFetching} onClick={() => void details.refetch()}>
                    Retry metadata
                  </Button>
                </Stack>
              ) : (
                <Text role="status">Loading firmware metadata…</Text>
              )}
            </Dialog.Body>
            <Dialog.Footer>
              <Dialog.ActionTrigger asChild><Button variant="outline">Cancel</Button></Dialog.ActionTrigger>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
};
