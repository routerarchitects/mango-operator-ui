import { useState, type ReactNode } from 'react';
import { Box, Button, Flex, Heading, SimpleGrid, Table, Text, VStack } from '@chakra-ui/react';
import {
  normalizeFmsSerial,
  useConnectedDevice,
  useDeviceInformation,
  useDeviceRevisionHistory,
  useFleetFirmwareAge,
} from '@/api/fms/devices';
import {
  hasFmsResponseStatus,
  isFmsBootstrapPendingError,
  isFmsEndpointMissing,
  isFmsUnsupportedEndpointError,
} from '@/api/fms/errors';
import { themeColors } from '@/theme';
import type { UnifiedFleetDevice } from '@/types/device';
import { getRevision } from '../../DeviceFleetTable/deviceTableHelpers';
import { FirmwareAgeBadge } from '../../common/FirmwareAgeBadge';
import { DeviceFirmwareUpgradeModal } from '../modals/DeviceFirmwareUpgradeModal';

const HISTORY_PAGE_SIZE = 25;

function formatDate(timestamp?: number, includeTime = false): string {
  if (!timestamp) return '—';
  const date = new Date(timestamp * 1000);
  return includeTime ? date.toLocaleString() : date.toLocaleDateString();
}

function FirmwareCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box as="section" bg={themeColors.panel.bg} border="1px solid" borderColor={themeColors.panel.border} borderRadius="8px" p={5}>
      <Heading as="h2" fontSize="16px" color={themeColors.text.title} mb={4}>{title}</Heading>
      {children}
    </Box>
  );
}

function FirmwareField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box minW={0}>
      <Text as="dt" color={themeColors.text.secondary} fontSize="12px">{label}</Text>
      <Text as="dd" color={themeColors.text.title} fontSize="13px" overflowWrap="anywhere">{children}</Text>
    </Box>
  );
}

function BootstrapNotice() {
  return (
    <Text role="status" bg="#eff6ff" color="#1e40af" borderRadius="6px" p={3} fontSize="13px">
      Initial FMS inventory bootstrap in progress. Retrying automatically…
    </Text>
  );
}

function FmsDeviceSummary({ serialNumber }: { serialNumber: string }) {
  const information = useDeviceInformation(serialNumber);
  const connection = useConnectedDevice(serialNumber);
  const unsupported = [information.error, connection.error].some(isFmsUnsupportedEndpointError);
  const failed = [information.error, connection.error].some((error) => error && !hasFmsResponseStatus(error, 404));
  const loading = information.isLoading || connection.isLoading;
  const info = information.data;
  const connected = connection.data;

  return (
    <FirmwareCard title="FMS Device Information & Connection">
      <VStack align="stretch" gap={3}>
        {loading && <Text fontSize="13px" role="status">Loading FMS device information…</Text>}
        {unsupported && <Text fontSize="13px" color={themeColors.text.secondary}>Not yet supported by this FMS backend</Text>}
        {failed && <Text fontSize="13px" role="alert">Could not load FMS device information and connection status.</Text>}
        {info || connected ? (
          <SimpleGrid as="dl" columns={{ base: 1, md: 2 }} gap={3}>
            <FirmwareField label="Status">{connected?.status ?? info?.status ?? 'Unknown'}</FirmwareField>
            <FirmwareField label="Endpoint">{connected?.endPoint || '—'}</FirmwareField>
            <FirmwareField label="Last update">{formatDate(connected?.lastUpdate, true)}</FirmwareField>
            <FirmwareField label="Current firmware date">{formatDate(info?.currentFirmwareDate)}</FirmwareField>
            <FirmwareField label="Latest firmware date">{formatDate(info?.latestFirmwareDate)}</FirmwareField>
          </SimpleGrid>
        ) : !loading && !unsupported && !failed && (
          <Text fontSize="13px" color={themeColors.text.secondary}>No FMS device information recorded.</Text>
        )}
      </VStack>
    </FirmwareCard>
  );
}

function DeviceRevisionHistory({ serialNumber }: { serialNumber: string }) {
  const [page, setPage] = useState(0);
  const history = useDeviceRevisionHistory(serialNumber, { offset: page * HISTORY_PAGE_SIZE, limit: HISTORY_PAGE_SIZE });
  const rows = history.data?.history ?? [];
  const bootstrapPending = isFmsBootstrapPendingError(history.error);

  return (
    <FirmwareCard title="Revision History">
      {bootstrapPending ? (
        <BootstrapNotice />
      ) : history.isError ? (
        <Flex align="center" gap={3}>
          <Text role="alert" fontSize="13px">Could not load revision history.</Text>
          <Button size="xs" variant="outline" disabled={history.isFetching} onClick={() => void history.refetch()}>
            Retry
          </Button>
        </Flex>
      ) : history.isLoading ? (
        <Text role="status" fontSize="13px">Loading revision history…</Text>
      ) : rows.length === 0 ? (
        <Text fontSize="13px" color={themeColors.text.secondary}>No firmware transitions recorded</Text>
      ) : (
        <Box overflowX="auto">
          <Table.Root size="sm" aria-label="Revision History">
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeader>Upgraded At</Table.ColumnHeader>
                <Table.ColumnHeader>From Release</Table.ColumnHeader>
                <Table.ColumnHeader>To Release</Table.ColumnHeader>
                <Table.ColumnHeader>Command UUID</Table.ColumnHeader>
                <Table.ColumnHeader>Revision ID</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {rows.map((transition) => (
                <Table.Row key={transition.id}>
                  <Table.Cell>{formatDate(transition.upgraded, true)}</Table.Cell>
                  <Table.Cell>{transition.fromRelease || '—'}</Table.Cell>
                  <Table.Cell>{transition.toRelease || '—'}</Table.Cell>
                  <Table.Cell>{transition.commandUUID || '—'}</Table.Cell>
                  <Table.Cell>{transition.revisionId || '—'}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        </Box>
      )}
      {(page > 0 || history.data?.hasMore) && (
        <Flex justify="flex-end" align="center" gap={3} mt={4}>
          <Button size="xs" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <Text fontSize="12px" color={themeColors.text.secondary}>Page {page + 1}</Text>
          <Button size="xs" variant="outline" disabled={!history.data?.hasMore} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </Flex>
      )}
    </FirmwareCard>
  );
}

export function DeviceFirmwareTab({ device }: { device: UnifiedFleetDevice }) {
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const serialNumber = normalizeFmsSerial(device.serialNumber);
  const ageQuery = useFleetFirmwareAge([serialNumber]);
  const age = ageQuery.data?.[serialNumber];

  if (isFmsEndpointMissing()) {
    return (
      <FirmwareCard title="Firmware">
        <Text fontSize="13px" color={themeColors.text.secondary}>Firmware Management Service endpoint is not configured.</Text>
      </FirmwareCard>
    );
  }

  return (
    <VStack align="stretch" gap={4}>
      <SimpleGrid columns={{ base: 1, lg: 2 }} gap={4}>
        <FirmwareCard title="Firmware Age">
          <VStack align="stretch" gap={4}>
            <Flex justify="space-between" align="center" flexWrap="wrap" gap={3}>
              <FirmwareAgeBadge age={age} />
              <Button size="sm" colorPalette="blue" onClick={() => setUpgradeOpen(true)}>Upgrade Firmware</Button>
            </Flex>
            {isFmsBootstrapPendingError(ageQuery.error) ? (
              <BootstrapNotice />
            ) : ageQuery.isError ? (
              <Text role="alert" fontSize="13px">Could not load firmware age.</Text>
            ) : ageQuery.isLoading && (
              <Text role="status" fontSize="13px">Loading firmware age…</Text>
            )}
            <SimpleGrid as="dl" columns={{ base: 1, md: 2 }} gap={3}>
              <FirmwareField label="Running revision">{device.firmware ? getRevision(device.firmware) : '—'}</FirmwareField>
              <FirmwareField label="Latest revision">{age?.latestRevision || '—'}</FirmwareField>
              <FirmwareField label="Latest build date">{formatDate(age?.latestImageDate)}</FirmwareField>
            </SimpleGrid>
          </VStack>
        </FirmwareCard>
        <FmsDeviceSummary serialNumber={serialNumber} />
      </SimpleGrid>
      <DeviceRevisionHistory serialNumber={serialNumber} />
      {upgradeOpen && <DeviceFirmwareUpgradeModal isOpen onClose={() => setUpgradeOpen(false)} device={device} />}
    </VStack>
  );
}
