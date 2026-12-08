import { useState } from 'react';
import { Alert, Badge, Box, Button, Field, Flex, HStack, Link, NativeSelect, Switch, Table, Text } from '@chakra-ui/react';
import { Link as RouterLink } from 'react-router-dom';
import { getApiErrorMessage } from '@/api/errors';
import { useMergedDeviceTypeCatalog } from '@/api/fms/catalog';
import { useFmsInventoryDevices, type FmsInventoryFilters } from '@/api/fms/devices';
import { isFmsBootstrapPendingError } from '@/api/fms/errors';
import type { FmsDeviceStatus, FmsDeviceSummary, FmsInventoryMissingField, FmsPlatform } from '@/api/fms/types';
import { FirmwareCatalogStatus } from '@/components/ui/FirmwareCatalogStatus';
import { themeColors } from '@/theme';
import { formatEpochSeconds } from '@/utils/format';
import { DeviceTypeFilter } from './DeviceTypeFilter';
import { formatFirmwarePlatform } from './firmwareFormat';
import { UploadFirmwareModal } from './UploadFirmwareModal';

const PAGE_SIZE = 25;
const EMPTY_DEVICE_TYPES: string[] = [];
const MISSING_FIELDS: Record<FmsInventoryMissingField, string> = {
  deviceType: 'Device Type',
  platform: 'Platform',
  firmware: 'Firmware',
};
const STATUS_LABELS: Record<FmsDeviceStatus, string> = {
  connected: 'Connected',
  disconnected: 'Disconnected',
  unknown: 'Unknown',
};
const PLATFORMS: Record<FmsPlatform, string> = {
  ap: formatFirmwarePlatform('ap'),
  switch: formatFirmwarePlatform('switch'),
  olg: formatFirmwarePlatform('olg'),
};

interface InventorySelectProps<Value extends string> {
  label: string;
  options: Record<Value, string>;
  value?: Value;
  allLabel?: string;
  onChange: (value: Value | undefined) => void;
}

function InventorySelect<Value extends string>({ label, options, value, allLabel, onChange }: InventorySelectProps<Value>) {
  const values = Object.keys(options) as Value[];
  return (
    <Field.Root w={{ base: 'full', sm: 'auto' }}>
      <Field.Label>{label}</Field.Label>
      <NativeSelect.Root size="sm">
        <NativeSelect.Field
          value={value ?? ''}
          onChange={(event) => onChange(values.find((key) => key === event.target.value))}
        >
          {allLabel && <option value="">{allLabel}</option>}
          {values.map((key) => <option key={key} value={key}>{options[key]}</option>)}
        </NativeSelect.Field>
        <NativeSelect.Indicator />
      </NativeSelect.Root>
    </Field.Root>
  );
}

export const InventoryHealthTab = () => {
  const [filters, setFilters] = useState<FmsInventoryFilters>({ registered: true });
  const [cursors, setCursors] = useState<string[]>([]);
  const [uploadDevice, setUploadDevice] = useState<FmsDeviceSummary>();
  const hardwareCatalog = useMergedDeviceTypeCatalog();
  const { mergedCatalog } = hardwareCatalog;
  const page = useFmsInventoryDevices({ ...filters, limit: PAGE_SIZE, cursor: cursors.at(-1) });
  const bootstrapPending = isFmsBootstrapPendingError(page.error);
  const nextCursor = page.data?.hasMore ? page.data.nextCursor : undefined;

  const updateFilters = (changes: FmsInventoryFilters) => {
    setFilters((current) => ({ ...current, ...changes }));
    setCursors([]);
  };

  return (
    <Box bg={themeColors.panel.bg} border="1px solid" borderColor={themeColors.panel.border} borderRadius="8px">
      <Flex p={4} align="end" gap={4} wrap="wrap">
        <InventorySelect
          label="Registration"
          options={{ registered: 'Registered', unregistered: 'Unregistered' }}
          value={filters.registered ? 'registered' : 'unregistered'}
          onChange={(value) => updateFilters({ registered: value === 'registered' })}
        />
        <InventorySelect
          label="Missing Field"
          options={MISSING_FIELDS}
          value={filters.missingField}
          allLabel="Any field"
          onChange={(missingField) => updateFilters({ missingField })}
        />
        <InventorySelect
          label="Platform"
          options={PLATFORMS}
          value={filters.platform}
          allLabel="All platforms"
          onChange={(platform) => updateFilters({ platform })}
        />
        <InventorySelect
          label="Status"
          options={STATUS_LABELS}
          value={filters.status}
          allLabel="All statuses"
          onChange={(status) => updateFilters({ status })}
        />
        <DeviceTypeFilter
          allowExactValue
          deviceTypes={mergedCatalog?.deviceTypes ?? EMPTY_DEVICE_TYPES}
          value={filters.deviceType ?? ''}
          onChange={(deviceType) => updateFilters({ deviceType: deviceType || undefined })}
        />
        <Switch.Root
          checked={Boolean(filters.incompleteMetadata)}
          onCheckedChange={({ checked }) => updateFilters({ incompleteMetadata: checked || undefined })}
          colorPalette="blue"
          minH="36px"
        >
          <Switch.HiddenInput />
          <Switch.Control />
          <Switch.Label>Incomplete Metadata</Switch.Label>
        </Switch.Root>
      </Flex>

      {bootstrapPending ? (
        <Alert.Root status="info" role="status">
          <Alert.Indicator />
          <Alert.Description>Initial FMS inventory bootstrap in progress — retrying automatically…</Alert.Description>
        </Alert.Root>
      ) : (
        <>
          {hardwareCatalog.failures.length > 0 && (
            <Box px={4} pb={3}><FirmwareCatalogStatus {...hardwareCatalog} /></Box>
          )}
          {page.isPending && <Text role="status" p={4} fontSize="sm">Loading inventory health…</Text>}
          {page.isError && (
            <Alert.Root status="error">
              <Alert.Indicator />
              <Alert.Description>{getApiErrorMessage(page.error, 'Could not load inventory health.')}</Alert.Description>
              <Button size="xs" variant="outline" loading={page.isFetching} onClick={() => void page.refetch()}>
                Retry
              </Button>
            </Alert.Root>
          )}
        </>
      )}

      <Table.ScrollArea>
        <Table.Root size="sm" variant="line">
          <Table.Header bg={themeColors.canvas.bg}>
            <Table.Row>
              <Table.ColumnHeader>Serial Number</Table.ColumnHeader>
              <Table.ColumnHeader>Registration</Table.ColumnHeader>
              <Table.ColumnHeader>Device Type</Table.ColumnHeader>
              <Table.ColumnHeader>Platform</Table.ColumnHeader>
              <Table.ColumnHeader>Current Firmware</Table.ColumnHeader>
              <Table.ColumnHeader>Status</Table.ColumnHeader>
              <Table.ColumnHeader>Last Update</Table.ColumnHeader>
              <Table.ColumnHeader>Missing Fields</Table.ColumnHeader>
              <Table.ColumnHeader>Actions</Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {page.data?.devices.map((device) => (
              <Table.Row key={device.serialNumber}>
                <Table.Cell>
                  {device.registered ? (
                    <Link asChild color={themeColors.text.link}>
                      <RouterLink to={`/devices?serial=${encodeURIComponent(device.serialNumber)}`}>
                        {device.serialNumber}
                      </RouterLink>
                    </Link>
                  ) : device.serialNumber}
                </Table.Cell>
                <Table.Cell>
                  <Badge colorPalette={device.registered ? 'green' : 'gray'}>
                    {device.registered ? 'Registered' : 'Unregistered'}
                  </Badge>
                </Table.Cell>
                <Table.Cell>{device.deviceType || '—'}</Table.Cell>
                <Table.Cell>{formatFirmwarePlatform(device.platform)}</Table.Cell>
                <Table.Cell>{device.currFirmwareVersion || '—'}</Table.Cell>
                <Table.Cell>{STATUS_LABELS[device.status]}</Table.Cell>
                <Table.Cell>{formatEpochSeconds(device.lastUpdate, true)}</Table.Cell>
                <Table.Cell>
                  {device.missingFields.length ? (
                    <HStack gap={1} wrap="wrap">
                      {device.missingFields.map((field) => (
                        <Badge key={field} colorPalette="orange">{MISSING_FIELDS[field]}</Badge>
                      ))}
                    </HStack>
                  ) : '—'}
                </Table.Cell>
                <Table.Cell>
                  {device.deviceType && mergedCatalog?.missingDeviceTypes.has(device.deviceType) && (
                    <Button size="xs" variant="outline" onClick={() => setUploadDevice(device)}>
                      Upload Firmware
                    </Button>
                  )}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Root>
      </Table.ScrollArea>

      {!bootstrapPending && page.data?.devices.length === 0 && (
        <Text p={4} fontSize="sm" color={themeColors.text.secondary}>No devices match these filters.</Text>
      )}

      <Flex p={3} align="center" justify="space-between" wrap="wrap" gap={3} borderTop="1px solid" borderColor={themeColors.panel.border}>
        <Text aria-live="polite" fontSize="sm" color={themeColors.text.secondary}>Page {cursors.length + 1}</Text>
        <HStack gap={2}>
          <Button size="sm" variant="outline" disabled={!cursors.length} onClick={() => setCursors((history) => history.slice(0, -1))}>
            Previous
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!nextCursor || bootstrapPending}
            onClick={() => nextCursor && setCursors((history) => [...history, nextCursor])}
          >
            Next
          </Button>
        </HStack>
      </Flex>
      {uploadDevice && (
        <UploadFirmwareModal
          deviceType={uploadDevice.deviceType}
          platform={uploadDevice.platform}
          onClose={() => setUploadDevice(undefined)}
        />
      )}
    </Box>
  );
};
