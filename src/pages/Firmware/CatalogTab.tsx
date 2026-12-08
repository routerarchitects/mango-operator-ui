import { useState } from 'react';
import { Badge, Box, Button, Flex, HStack, NativeSelect, Switch, Table, Text } from '@chakra-ui/react';
import { getApiErrorMessage } from '@/api/errors';
import { useGetFirmwaresPage, useMergedDeviceTypeCatalog, useSyncS3Catalog } from '@/api/fms/catalog';
import type { FmsCapabilities } from '@/api/fms/capabilities';
import type { FirmwareItem } from '@/api/fms/types';
import { Icon } from '@/components/icons/Icon';
import { FirmwareCatalogStatus } from '@/components/ui/FirmwareCatalogStatus';
import { formatBytes } from '@/pages/Devices/components/DeviceFleetTable/deviceTableHelpers';
import { useFirmwareUiStore } from '@/stores/firmwareUiStore';
import { themeColors } from '@/theme';
import { DeleteFirmwareModal } from './DeleteFirmwareModal';
import { EditFirmwareMetadataModal } from './EditFirmwareMetadataModal';
import { DeviceTypeFilter } from './DeviceTypeFilter';
import { FirmwareDetailsDialog } from './FirmwareDetailsDialog';
import { UploadFirmwareModal } from './UploadFirmwareModal';
import { formatFirmwareDate, formatFirmwarePlatform } from './firmwareFormat';

const EMPTY_DEVICE_TYPES: string[] = [];
const PAGE_SIZES = [25, 50, 100];

export const CatalogTab = ({ capabilities }: { capabilities: FmsCapabilities }) => {
  const {
    deviceType, rcOnly, pageSize, pageIndex, selectedFirmwareId,
    setDeviceType, setRcOnly, setPageSize, setPageIndex, selectFirmware,
  } = useFirmwareUiStore();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [editingId, setEditingId] = useState<string>();
  const [deletingFirmware, setDeletingFirmware] = useState<FirmwareItem>();
  const hardwareCatalog = useMergedDeviceTypeCatalog();
  const { mergedCatalog } = hardwareCatalog;
  const page = useGetFirmwaresPage({
    deviceType: deviceType || undefined,
    rcOnly: rcOnly || undefined,
    limit: pageSize,
    offset: pageIndex * pageSize,
  });
  const sync = useSyncS3Catalog();
  const total = page.data?.total;
  const totalPages = total === undefined ? undefined : Math.max(1, Math.ceil(total / pageSize));

  return (
    <Box bg={themeColors.panel.bg} border="1px solid" borderColor={themeColors.panel.border} borderRadius="8px">
      <Flex align="end" justify="space-between" p={4} gap={4} wrap="wrap">
        <HStack align="end" gap={4} wrap="wrap">
          <DeviceTypeFilter
            value={deviceType}
            onChange={setDeviceType}
            deviceTypes={mergedCatalog?.deviceTypes ?? EMPTY_DEVICE_TYPES}
            missingDeviceTypes={capabilities.supportsMissingDeviceSet ? mergedCatalog?.missingDeviceTypes : undefined}
          />
          <Switch.Root
            checked={rcOnly}
            onCheckedChange={({ checked }) => setRcOnly(checked)}
            colorPalette="blue"
            minH="36px"
          >
            <Switch.HiddenInput />
            <Switch.Control />
            <Switch.Label>Release Candidates Only</Switch.Label>
          </Switch.Root>
        </HStack>
        {capabilities.canUploadFirmware && (
          <Button size="sm" onClick={() => setUploadOpen(true)}>Upload Firmware</Button>
        )}
        {capabilities.canSyncS3Catalog && (
          <HStack gap={3} wrap="wrap">
            <Badge variant="subtle">Read-only catalog (S3-managed)</Badge>
            <Button size="sm" variant="outline" loading={sync.isPending} onClick={() => sync.mutate()}>
              <Icon name="refresh" size={15} />
              Sync S3 Catalog
            </Button>
          </HStack>
        )}
      </Flex>

      {(hardwareCatalog.isLoading || hardwareCatalog.failures.length > 0 || sync.isError || sync.isSuccess) && (
        <Box px={4} pb={3}>
          <FirmwareCatalogStatus {...hardwareCatalog} />
          {sync.isError && (
            <Text role="alert" fontSize="sm" color={themeColors.status.error.text}>
              {getApiErrorMessage(sync.error, 'Could not sync the S3 catalog.')}
            </Text>
          )}
          {sync.isSuccess && <Text role="status" fontSize="sm">S3 catalog synced.</Text>}
        </Box>
      )}

      <Table.ScrollArea>
        <Table.Root size="sm" variant="line">
          <Table.Header bg={themeColors.canvas.bg}>
            <Table.Row>
              <Table.ColumnHeader>Device Type</Table.ColumnHeader>
              <Table.ColumnHeader>Platform</Table.ColumnHeader>
              <Table.ColumnHeader>Revision</Table.ColumnHeader>
              <Table.ColumnHeader>Release</Table.ColumnHeader>
              <Table.ColumnHeader>Channel / Latest</Table.ColumnHeader>
              <Table.ColumnHeader>Image Date</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">Size</Table.ColumnHeader>
              <Table.ColumnHeader>Actions</Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {page.data?.items.map((item) => (
              <Table.Row key={item.id}>
                <Table.Cell>{item.deviceType}</Table.Cell>
                <Table.Cell>{formatFirmwarePlatform(item.platform)}</Table.Cell>
                <Table.Cell>{item.revision}</Table.Cell>
                <Table.Cell>{item.release || '—'}</Table.Cell>
                <Table.Cell>
                  <HStack gap={1} wrap="wrap">
                    {item.isRC && <Badge colorPalette="purple">Release Candidate</Badge>}
                    {item.latest && <Badge colorPalette="green">Latest</Badge>}
                    {!item.isRC && !item.latest && '—'}
                  </HStack>
                </Table.Cell>
                <Table.Cell>{formatFirmwareDate(item.imageDate)}</Table.Cell>
                <Table.Cell textAlign="end">{formatBytes(item.size)}</Table.Cell>
                <Table.Cell>
                  <HStack gap={2}>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => selectFirmware(item.id)}
                      aria-label={`View details for ${item.deviceType} ${item.revision}`}
                    >
                      View Details
                    </Button>
                    {capabilities.canEditFirmware && (
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label={`Edit Metadata for ${item.deviceType} ${item.revision}`}
                        onClick={() => setEditingId(item.id)}
                      >
                        Edit Metadata
                      </Button>
                    )}
                    {capabilities.canDeleteFirmware && (
                      <Button
                        size="xs"
                        variant="ghost"
                        colorPalette="red"
                        aria-label={`Delete Firmware for ${item.deviceType} ${item.revision}`}
                        onClick={() => setDeletingFirmware(item)}
                      >
                        Delete Firmware
                      </Button>
                    )}
                  </HStack>
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Root>
      </Table.ScrollArea>

      {page.isPending && <Text role="status" p={4} fontSize="sm">Loading firmware catalog…</Text>}
      {page.isError && (
        <Flex role="alert" p={4} align="center" wrap="wrap" gap={3}>
          <Text fontSize="sm" color={themeColors.status.error.text}>
            {getApiErrorMessage(page.error, 'Could not load the firmware catalog.')}
          </Text>
          <Button size="xs" variant="outline" loading={page.isFetching} onClick={() => void page.refetch()}>
            Retry catalog
          </Button>
        </Flex>
      )}
      {page.data?.items.length === 0 && (
        <Text p={4} fontSize="sm" color={themeColors.text.secondary}>No firmware matches these filters.</Text>
      )}

      <Flex
        p={3}
        align="center"
        justify="space-between"
        wrap="wrap"
        gap={3}
        borderTop="1px solid"
        borderColor={themeColors.panel.border}
      >
        <HStack gap={3} fontSize="sm" color={themeColors.text.secondary}>
          <Text aria-live="polite">
            Page {pageIndex + 1}{totalPages === undefined ? '' : ` of ${totalPages}`}
          </Text>
          <NativeSelect.Root size="sm" w="auto">
            <NativeSelect.Field
              aria-label="Firmware rows per page"
              value={pageSize}
              onChange={(event) => setPageSize(Number(event.target.value))}
            >
              {PAGE_SIZES.map((size) => <option key={size} value={size}>{size} per page</option>)}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        </HStack>
        <HStack gap={2}>
          <Button size="sm" variant="outline" disabled={pageIndex === 0} onClick={() => setPageIndex(pageIndex - 1)}>
            Previous
          </Button>
          <Button size="sm" variant="outline" disabled={!page.data?.hasMore} onClick={() => setPageIndex(pageIndex + 1)}>
            Next
          </Button>
        </HStack>
      </Flex>
      {capabilities.canUploadFirmware && uploadOpen && <UploadFirmwareModal onClose={() => setUploadOpen(false)} />}
      {capabilities.canEditFirmware && editingId && (
        <EditFirmwareMetadataModal firmwareId={editingId} onClose={() => setEditingId(undefined)} />
      )}
      {capabilities.canDeleteFirmware && deletingFirmware && (
        <DeleteFirmwareModal firmware={deletingFirmware} onClose={() => setDeletingFirmware(undefined)} />
      )}
      <FirmwareDetailsDialog firmwareId={selectedFirmwareId} onClose={() => selectFirmware(null)} />
    </Box>
  );
};
