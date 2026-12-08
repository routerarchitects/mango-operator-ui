import { useState } from 'react';
import { Alert, Box, Button, Flex, HStack, Link, Table, Text } from '@chakra-ui/react';
import { Link as RouterLink } from 'react-router-dom';
import { getApiErrorMessage } from '@/api/errors';
import { useFleetRevisions, type FmsFleetRevisionList } from '@/api/fms/devices';
import { themeColors } from '@/theme';
import { formatFirmwareDate } from './firmwareFormat';

const PAGE_SIZE = 25;
const REVISION_LISTS = [
  { value: 'currentList', label: 'Current Device Revisions' },
  { value: 'unknownList', label: 'Unknown Revisions' },
] as const;

export const FleetRevisionsTab = () => {
  const [list, setList] = useState<FmsFleetRevisionList>('currentList');
  const [pageIndex, setPageIndex] = useState(0);
  const page = useFleetRevisions(list, { limit: PAGE_SIZE, offset: pageIndex * PAGE_SIZE });
  const total = page.data?.total;
  const totalPages = total === undefined ? undefined : Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <Box bg={themeColors.panel.bg} border="1px solid" borderColor={themeColors.panel.border} borderRadius="8px">
      <HStack p={4} gap={2} wrap="wrap" role="group" aria-label="Revision list">
        {REVISION_LISTS.map(({ value, label }) => (
          <Button
            key={value}
            size="sm"
            variant={list === value ? 'solid' : 'outline'}
            aria-pressed={list === value}
            onClick={() => {
              if (list === value) return;
              setList(value);
              setPageIndex(0);
            }}
          >
            {label}
          </Button>
        ))}
      </HStack>

      <Table.ScrollArea>
        <Table.Root size="sm" variant="line">
          <Table.Header bg={themeColors.canvas.bg}>
            <Table.Row>
              <Table.ColumnHeader>Serial Number</Table.ColumnHeader>
              <Table.ColumnHeader>Revision</Table.ColumnHeader>
              <Table.ColumnHeader>Upgraded At</Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {page.data?.devices.map(({ serialNumber, revision, upgraded }) => (
              <Table.Row key={`${serialNumber}/${revision}`}>
                <Table.Cell>
                  <Link asChild color={themeColors.text.link}>
                    <RouterLink to={`/devices?serial=${encodeURIComponent(serialNumber)}&tab=firmware`}>
                      {serialNumber}
                    </RouterLink>
                  </Link>
                </Table.Cell>
                <Table.Cell>{revision || '—'}</Table.Cell>
                <Table.Cell>{formatFirmwareDate(upgraded, true)}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Root>
      </Table.ScrollArea>

      {page.isPending && <Text role="status" p={4} fontSize="sm">Loading fleet revisions…</Text>}
      {page.isError && (
        <Alert.Root status="error">
          <Alert.Indicator />
          <Alert.Description>{getApiErrorMessage(page.error, 'Could not load fleet revisions.')}</Alert.Description>
          <Button size="xs" variant="outline" loading={page.isFetching} onClick={() => void page.refetch()}>
            Retry
          </Button>
        </Alert.Root>
      )}
      {page.data?.devices.length === 0 && (
        <Text p={4} fontSize="sm" color={themeColors.text.secondary}>No devices in this revision list.</Text>
      )}

      <Flex p={3} align="center" justify="space-between" wrap="wrap" gap={3} borderTop="1px solid" borderColor={themeColors.panel.border}>
        <Text aria-live="polite" fontSize="sm" color={themeColors.text.secondary}>
          Page {pageIndex + 1}{totalPages === undefined ? '' : ` of ${totalPages}`}
        </Text>
        <HStack gap={2}>
          <Button size="sm" variant="outline" disabled={pageIndex === 0} onClick={() => setPageIndex(pageIndex - 1)}>
            Previous
          </Button>
          <Button size="sm" variant="outline" disabled={!page.data?.hasMore} onClick={() => setPageIndex(pageIndex + 1)}>
            Next
          </Button>
        </HStack>
      </Flex>
    </Box>
  );
};
