import { Box, Button, Dialog, Flex, Portal, SimpleGrid, Stack, Text } from '@chakra-ui/react';
import { getApiErrorMessage } from '@/api/errors';
import { useGetFirmwareById } from '@/api/fms/catalog';
import type { FirmwareItem } from '@/api/fms/types';
import { formatBytes } from '@/pages/Devices/components/DeviceFleetTable/deviceTableHelpers';
import { themeColors } from '@/theme';
import { formatFirmwareDate, formatFirmwarePlatform } from './firmwareFormat';

interface FirmwareDetailsDialogProps {
  firmwareId: string | null;
  onClose: () => void;
}

const FirmwareDetails = ({ item }: { item: FirmwareItem }) => {
  const details = [
    { label: 'ID', value: item.id },
    { label: 'Device Type', value: item.deviceType },
    { label: 'Platform', value: formatFirmwarePlatform(item.platform) },
    { label: 'Revision', value: item.revision },
    { label: 'Release', value: item.release },
    { label: 'Image', value: item.image },
    { label: 'Image Date', value: formatFirmwareDate(item.imageDate) },
    { label: 'Size', value: formatBytes(item.size) },
    { label: 'Created', value: formatFirmwareDate(item.created) },
    { label: 'Uploader', value: item.uploader },
    { label: 'Download Count', value: item.downloadCount },
    { label: 'Status', value: item.status },
    { label: 'URI', value: item.uri },
    { label: 'Digest', value: item.digest },
    { label: 'Firmware Hash', value: item.firmwareHash },
    { label: 'Description', value: item.description },
  ];

  return (
    <Stack gap={5}>
      <SimpleGrid as="dl" columns={{ base: 1, sm: 2 }} gap={4}>
        {details.map(({ label, value }) => (
          <Box key={label} minW={0}>
            <Text as="dt" fontSize="xs" fontWeight="semibold" color={themeColors.text.secondary}>
              {label}
            </Text>
            <Text as="dd" fontSize="sm" overflowWrap="anywhere" whiteSpace="pre-wrap">
              {value === 0 ? 0 : value || '—'}
            </Text>
          </Box>
        ))}
      </SimpleGrid>
      <Box>
        <Text as="h3" fontSize="sm" fontWeight="semibold">Release Notes</Text>
        {item.notes?.length ? (
          <Stack as="ul" gap={2} mt={2} listStyle="none">
            {item.notes.map((note, index) => (
              <Box as="li" key={index} p={3} bg={themeColors.canvas.bg} borderRadius="6px">
                <Text fontSize="sm" whiteSpace="pre-wrap" overflowWrap="anywhere">{note.note}</Text>
                {(note.createdBy || note.created) && (
                  <Text mt={1} fontSize="xs" color={themeColors.text.secondary}>
                    {[note.createdBy, note.created && formatFirmwareDate(note.created)].filter(Boolean).join(' · ')}
                  </Text>
                )}
              </Box>
            ))}
          </Stack>
        ) : (
          <Text mt={1} fontSize="sm" color={themeColors.text.secondary}>No release notes.</Text>
        )}
      </Box>
    </Stack>
  );
};

export const FirmwareDetailsDialog = ({ firmwareId, onClose }: FirmwareDetailsDialogProps) => {
  const details = useGetFirmwareById(firmwareId ?? '');

  return (
    <Dialog.Root
      open={firmwareId !== null}
      onOpenChange={({ open }) => { if (!open) onClose(); }}
      scrollBehavior="inside"
      size="lg"
      lazyMount
      unmountOnExit
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>Firmware Details</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              {details.data && <FirmwareDetails item={details.data} />}
              {firmwareId && details.isPending && <Text role="status">Loading firmware details…</Text>}
              {details.isError && (
                <Flex align="center" gap={3} wrap="wrap" role="alert">
                  <Text fontSize="sm" color={themeColors.status.error.text}>
                    {getApiErrorMessage(details.error, 'Could not load firmware details.')}
                  </Text>
                  <Button size="xs" variant="outline" loading={details.isFetching} onClick={() => void details.refetch()}>
                    Retry details
                  </Button>
                </Flex>
              )}
            </Dialog.Body>
            <Dialog.Footer>
              <Dialog.ActionTrigger asChild>
                <Button size="sm" variant="outline">Close</Button>
              </Dialog.ActionTrigger>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
};
