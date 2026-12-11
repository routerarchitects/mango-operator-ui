import { useState } from 'react';
import { Badge, Box, Button, Flex, HStack, IconButton, Switch, Table, Text } from '@chakra-ui/react';
import { getApiErrorMessage } from '@/api/errors';
import { useGetFirmwaresPage, useMergedDeviceTypeCatalog, useSyncS3Catalog } from '@/api/fms/catalog';
import type { FmsCapabilities } from '@/api/fms/capabilities';
import type { FirmwareItem, FmsPlatform } from '@/api/fms/types';
import { Icon } from '@/components/icons/Icon';
import { FirmwareCatalogStatus } from '@/components/ui/FirmwareCatalogStatus';
import { useFirmwareUiStore } from '@/stores/firmwareUiStore';
import { themeColors } from '@/theme';
import { formatBytes, formatEpochSeconds } from '@/utils/format';
import { DeleteFirmwareModal } from './DeleteFirmwareModal';
import { EditFirmwareMetadataModal } from './EditFirmwareMetadataModal';
import { DeviceTypeFilter } from './DeviceTypeFilter';
import { FirmwareDetailsDialog } from './FirmwareDetailsDialog';
import { OffsetPager } from './OffsetPager';
import { UploadFirmwareModal } from './UploadFirmwareModal';
import { formatFirmwarePlatform } from './firmwareFormat';

const EMPTY_DEVICE_TYPES: string[] = [];
const PAGE_SIZES = [25, 50, 100];

const PLATFORM_BADGE_STYLES: Record<FmsPlatform, { bg: string; color: string; borderColor: string }> = {
  ap: { bg: '#eff6ff', color: '#1d4ed8', borderColor: '#bfdbfe' },
  switch: { bg: '#faf5ff', color: '#7e22ce', borderColor: '#e9d5ff' },
  olg: { bg: '#f0fdfa', color: '#0f766e', borderColor: '#99f6e4' },
};

const TABLE_HEADER_PROPS = {
  fontSize: '11px',
  fontWeight: '700',
  color: themeColors.text.secondary,
  textTransform: 'uppercase' as const,
  letterSpacing: '0.5px',
};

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
  const showActions = capabilities.canEditFirmware || capabilities.canDeleteFirmware;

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
            <Button size="sm" variant="outline" loading={sync.isPending || sync.checkingCatalog} onClick={() => sync.mutate()}>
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
          {sync.isSuccess && (
            <Text role="status" fontSize="sm">
              {sync.catalogUpdated ? 'S3 catalog refreshed.' : 'S3 catalog sync requested.'}
              {sync.catalogUpdated === false && ' A catalog update could not be confirmed.'}
            </Text>
          )}
        </Box>
      )}

      <Table.ScrollArea>
        <Table.Root size="sm" variant="line">
          <Table.Header bg={themeColors.canvas.bg}>
            <Table.Row>
              <Table.ColumnHeader {...TABLE_HEADER_PROPS}>Device Type</Table.ColumnHeader>
              <Table.ColumnHeader {...TABLE_HEADER_PROPS}>Platform</Table.ColumnHeader>
              <Table.ColumnHeader {...TABLE_HEADER_PROPS}>Revision</Table.ColumnHeader>
              <Table.ColumnHeader {...TABLE_HEADER_PROPS}>Release</Table.ColumnHeader>
              <Table.ColumnHeader {...TABLE_HEADER_PROPS}>Channel / Latest</Table.ColumnHeader>
              <Table.ColumnHeader {...TABLE_HEADER_PROPS}>Image Date</Table.ColumnHeader>
              <Table.ColumnHeader {...TABLE_HEADER_PROPS} textAlign="end">Size</Table.ColumnHeader>
              {showActions && <Table.ColumnHeader {...TABLE_HEADER_PROPS}>Actions</Table.ColumnHeader>}
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {page.data?.items.map((item) => (
              <Table.Row
                key={item.id}
                onClick={() => selectFirmware(item.id)}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
                    e.preventDefault();
                    selectFirmware(item.id);
                  }
                }}
                tabIndex={0}
                cursor="pointer"
                transition="background 0.1s ease"
                _hover={{ bg: '#f8fafc' }}
                _focusVisible={{ outline: `2px solid ${themeColors.brand.accent}`, outlineOffset: '-2px' }}
              >
                <Table.Cell
                  fontFamily="monospace"
                  fontSize="12px"
                  fontWeight="600"
                  color={themeColors.brand.accent}
                >
                  {item.deviceType}
                </Table.Cell>
                <Table.Cell>
                  {item.platform ? (
                    <Box
                      as="span"
                      display="inline-block"
                      fontSize="11px"
                      fontWeight="700"
                      px={2}
                      py={0.5}
                      borderRadius="full"
                      border="1px solid"
                      fontFamily="monospace"
                      whiteSpace="nowrap"
                      {...PLATFORM_BADGE_STYLES[item.platform]}
                    >
                      {formatFirmwarePlatform(item.platform)}
                    </Box>
                  ) : (
                    <Text as="span" color={themeColors.text.muted}>—</Text>
                  )}
                </Table.Cell>
                <Table.Cell>
                  <Box
                    as="span"
                    display="inline-flex"
                    alignItems="center"
                    gap="6px"
                    bg="#fef3c7"
                    border="1px solid #fde68a"
                    color="#92400e"
                    px="10px"
                    py="3px"
                    borderRadius="full"
                    whiteSpace="nowrap"
                    fontSize="11px"
                    fontFamily="monospace"
                    fontWeight="600"
                    lineHeight="1.2"
                    title={item.revision}
                  >
                    <Box as="span" fontSize="10px" fontWeight="700" color="#b45309" flexShrink={0}>
                      &lt;&gt;
                    </Box>
                    <Box as="span" whiteSpace="nowrap">
                      {item.revision}
                    </Box>
                  </Box>
                </Table.Cell>
                <Table.Cell
                  fontFamily="monospace"
                  fontSize="12px"
                  color={item.release ? themeColors.text.secondary : themeColors.text.muted}
                >
                  {item.release || '—'}
                </Table.Cell>
                <Table.Cell>
                  <HStack gap={1.5} wrap="wrap">
                    {item.isRC && (
                      <Badge colorPalette="purple" borderRadius="full" px={2.5} fontSize="11px">
                        Release Candidate
                      </Badge>
                    )}
                    {item.latest && (
                      <Badge colorPalette="green" borderRadius="full" px={2.5} fontSize="11px">
                        Latest
                      </Badge>
                    )}
                    {!item.isRC && !item.latest && (
                      <Text as="span" color={themeColors.text.muted}>—</Text>
                    )}
                  </HStack>
                </Table.Cell>
                <Table.Cell fontSize="12px" color={themeColors.text.secondary} whiteSpace="nowrap">
                  {formatEpochSeconds(item.imageDate)}
                </Table.Cell>
                <Table.Cell textAlign="end" fontFamily="monospace" fontSize="12px" color={themeColors.text.secondary} whiteSpace="nowrap">
                  {formatBytes(item.size)}
                </Table.Cell>
                {showActions && (
                  <Table.Cell>
                    <HStack gap={1} onClick={(e) => e.stopPropagation()}>
                      {capabilities.canEditFirmware && (
                        <IconButton
                          size="xs"
                          variant="ghost"
                          color={themeColors.text.secondary}
                          _hover={{ bg: '#eff6ff', color: themeColors.brand.accent }}
                          aria-label={`Edit Metadata for ${item.deviceType} ${item.revision}`}
                          title="Edit Metadata"
                          onClick={() => setEditingId(item.id)}
                        >
                          <Icon name="edit" size={14} />
                        </IconButton>
                      )}
                      {capabilities.canDeleteFirmware && (
                        <IconButton
                          size="xs"
                          variant="ghost"
                          colorPalette="red"
                          color={themeColors.status.error.text}
                          _hover={{ bg: '#fee2e2', color: '#b91c1c' }}
                          aria-label={`Delete Firmware for ${item.deviceType} ${item.revision}`}
                          title="Delete Firmware"
                          onClick={() => setDeletingFirmware(item)}
                        >
                          <Icon name="trash" size={14} />
                        </IconButton>
                      )}
                    </HStack>
                  </Table.Cell>
                )}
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

      <OffsetPager
        pageIndex={pageIndex}
        pageSize={pageSize}
        total={page.data?.total}
        hasMore={page.data?.hasMore}
        onPageChange={setPageIndex}
        pageSizeSelector={{ sizes: PAGE_SIZES, onChange: setPageSize }}
      />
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
