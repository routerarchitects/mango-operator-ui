import { Alert, Box, Heading, SimpleGrid, Table, Text, VStack } from '@chakra-ui/react';
import { getApiErrorMessage } from '@/api/errors';
import { useDeviceReport } from '@/api/fms/devices';
import { isFmsUnsupportedEndpointError } from '@/api/fms/errors';
import type { FmsReportCount } from '@/api/fms/types';
import { themeColors } from '@/theme';

const totalCount = (counts: FmsReportCount[]): number =>
  counts.reduce((total, { value }) => total + value, 0);

export const FirmwareReportTab = () => {
  const { data, error, isError, isPending } = useDeviceReport();

  if (isFmsUnsupportedEndpointError(error)) {
    return (
      <Alert.Root status="info" role="status">
        <Alert.Indicator />
        <Alert.Description>Firmware Report is not yet supported by this FMS backend.</Alert.Description>
      </Alert.Root>
    );
  }

  if (isError) {
    return (
      <Alert.Root status="error">
        <Alert.Indicator />
        <Alert.Description>{getApiErrorMessage(error, 'Could not load the firmware report.')}</Alert.Description>
      </Alert.Root>
    );
  }

  if (isPending) {
    return <Text role="status" p={4} fontSize="sm">Loading firmware report…</Text>;
  }

  const snapshot = data.snapshot ? new Date(data.snapshot * 1_000) : undefined;
  const summary = [
    {
      label: 'Snapshot',
      value: snapshot ? <time dateTime={snapshot.toISOString()}>{snapshot.toLocaleString()}</time> : '—',
    },
    { label: 'Total Devices', value: data.numberOfDevices.toLocaleString() },
    { label: 'Using Latest Firmware', value: totalCount(data.usingLatest).toLocaleString() },
    { label: 'Unknown Firmware', value: totalCount(data.unknownFirmwares).toLocaleString() },
  ];
  const distributions = [
    { label: 'Revisions', rows: data.revisions },
    { label: 'Device Types', rows: data.deviceTypes },
    { label: 'Status', rows: data.status },
    { label: 'OUIs', rows: data.ouis },
    { label: 'Endpoints', rows: data.endPoints },
  ];

  return (
    <VStack align="stretch" gap={4}>
      <SimpleGrid as="dl" columns={{ base: 1, sm: 2, lg: 4 }} gap={4}>
        {summary.map(({ label, value }) => (
          <Box
            key={label}
            p={4}
            bg={themeColors.panel.bg}
            border="1px solid"
            borderColor={themeColors.panel.border}
            borderRadius="8px"
          >
            <Text as="dt" color={themeColors.text.secondary} fontSize="sm">{label}</Text>
            <Text as="dd" mt={1} fontWeight="semibold">{value}</Text>
          </Box>
        ))}
      </SimpleGrid>
      <SimpleGrid columns={{ base: 1, xl: 2 }} gap={4} alignItems="start">
        {distributions.map(({ label, rows }) => (
          <Box
            key={label}
            minW={0}
            bg={themeColors.panel.bg}
            border="1px solid"
            borderColor={themeColors.panel.border}
            borderRadius="8px"
          >
            <Heading as="h2" size="sm" p={4}>{label}</Heading>
            {rows.length ? (
              <Table.ScrollArea>
                <Table.Root size="sm" variant="line" aria-label={label}>
                  <Table.Header bg={themeColors.canvas.bg}>
                    <Table.Row>
                      <Table.ColumnHeader>{label}</Table.ColumnHeader>
                      <Table.ColumnHeader textAlign="end">Devices</Table.ColumnHeader>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {rows.map(({ tag, value }) => (
                      <Table.Row key={tag}>
                        <Table.Cell overflowWrap="anywhere">{tag || '—'}</Table.Cell>
                        <Table.Cell textAlign="end">{value.toLocaleString()}</Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Root>
              </Table.ScrollArea>
            ) : (
              <Text px={4} pb={4} fontSize="sm" color={themeColors.text.secondary}>No data recorded.</Text>
            )}
          </Box>
        ))}
      </SimpleGrid>
    </VStack>
  );
};
