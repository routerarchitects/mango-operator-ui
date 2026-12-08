import { useRef } from 'react';
import { Button, Dialog, Portal, Stack, Text } from '@chakra-ui/react';
import { isAxiosError } from 'axios';
import { getApiErrorMessage } from '@/api/errors';
import { useDeleteFirmware } from '@/api/fms/catalog';
import type { FirmwareItem } from '@/api/fms/types';
import { themeColors } from '@/theme';

const deleteErrorMessage = (error: unknown) => {
  const detail = getApiErrorMessage(error, 'Could not delete firmware.');
  if (isAxiosError<{ code?: string }>(error) &&
      error.response?.status === 409 && error.response.data?.code === 'FIRMWARE_IN_USE') {
    return detail === 'FIRMWARE_IN_USE' ? 'This firmware is in use and cannot be deleted.' : detail;
  }
  return detail;
};

export const DeleteFirmwareModal = ({
  firmware, onClose,
}: { firmware: FirmwareItem; onClose: () => void }) => {
  const deletion = useDeleteFirmware();
  const cancelRef = useRef<HTMLButtonElement>(null);

  return (
    <Dialog.Root
      open
      role="alertdialog"
      initialFocusEl={() => cancelRef.current}
      onOpenChange={({ open }) => { if (!open && !deletion.isPending) onClose(); }}
      closeOnEscape={!deletion.isPending}
      closeOnInteractOutside={!deletion.isPending}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header><Dialog.Title>Delete Firmware</Dialog.Title></Dialog.Header>
            <Dialog.Body>
              <Stack gap={3}>
                <Dialog.Description>
                  Delete {firmware.deviceType} revision {firmware.revision} and its stored files?
                </Dialog.Description>
                {deletion.isError && (
                  <Text role="alert" fontSize="sm" color={themeColors.status.error.text}>
                    {deleteErrorMessage(deletion.error)}
                  </Text>
                )}
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <Dialog.ActionTrigger asChild>
                <Button ref={cancelRef} variant="outline" disabled={deletion.isPending}>Cancel</Button>
              </Dialog.ActionTrigger>
              <Button
                colorPalette="red"
                loading={deletion.isPending}
                onClick={() => deletion.mutate(firmware.id, { onSuccess: onClose })}
              >
                Delete Firmware
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
};
