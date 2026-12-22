import { useMemo, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Dialog,
  Flex,
  Heading,
  HStack,
  Input,
  NativeSelect,
  Portal,
  Table,
  Text,
} from '@chakra-ui/react';
import { Icon, type IconName } from '@/components/icons/Icon';
import { themeColors } from '@/theme';
import {
  REPORT_PREVIEW_LIMIT,
  clampPageIndex,
  filterDistributionRows,
  sortDistributionRows,
  type DistributionRow,
  type DistributionSortDirection,
  type DistributionSortField,
} from './firmwareReportHelpers';
import { OffsetPager } from './OffsetPager';

export interface FirmwareDistributionCardProps {
  label: string;
  subtitle: string;
  icon: IconName;
  accentBg: string;
  accentColor: string;
  mono?: boolean;
  rows: DistributionRow[];
  cardProps: Record<string, unknown>;
}

const DEFAULT_MODAL_PAGE_SIZE = 25;
const MODAL_PAGE_SIZES = [25, 50, 100] as const;

const TooltipLabel = ({
  text,
  tooltip,
  mono,
}: {
  text: string;
  tooltip?: string;
  mono?: boolean;
}) => {
  if (!tooltip) {
    return (
      <Text as="span" fontFamily={mono ? 'monospace' : undefined}>
        {text}
      </Text>
    );
  }
  return (
    <Text
      as="span"
      tabIndex={0}
      title={tooltip}
      fontFamily={mono ? 'monospace' : undefined}
      borderBottom="1px dotted"
      borderColor="#94a3b8"
      cursor="help"
      _focusVisible={{ outline: '2px solid', outlineColor: themeColors.brand.accent, outlineOffset: '2px' }}
    >
      {text}
    </Text>
  );
};

const DistributionTable = ({
  ariaLabel,
  rows,
  mono,
  useModalLabels,
}: {
  ariaLabel: string;
  rows: DistributionRow[];
  mono?: boolean;
  useModalLabels?: boolean;
}) => (
  <Table.ScrollArea>
    <Table.Root size="sm" variant="line" aria-label={ariaLabel} tableLayout="fixed" w="full">
      <Table.Header bg={themeColors.canvas.bg}>
        <Table.Row>
          <Table.ColumnHeader
            fontSize="11px"
            fontWeight="700"
            color={themeColors.text.secondary}
            textTransform="uppercase"
            letterSpacing="0.5px"
          >
            {ariaLabel}
          </Table.ColumnHeader>
          <Table.ColumnHeader
            fontSize="11px"
            fontWeight="700"
            color={themeColors.text.secondary}
            textTransform="uppercase"
            letterSpacing="0.5px"
            w="140px"
          >
            Share
          </Table.ColumnHeader>
          <Table.ColumnHeader
            fontSize="11px"
            fontWeight="700"
            color={themeColors.text.secondary}
            textTransform="uppercase"
            letterSpacing="0.5px"
            w="84px"
            textAlign="end"
          >
            Devices
          </Table.ColumnHeader>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {rows.map((row) => {
          const displayText = useModalLabels && row.modalLabel ? row.modalLabel : row.label;
          const displayTooltip = useModalLabels && row.modalLabel ? undefined : row.tooltip;
          const useMono = Boolean(mono && !row.isBadge && !row.isMuted);
          return (
            <Table.Row key={row.key} _hover={{ bg: '#f8fafc' }} transition="background 0.1s ease">
              <Table.Cell
                whiteSpace="normal"
                overflowWrap="anywhere"
                fontSize="12px"
                fontWeight={row.isMuted ? '500' : '600'}
                color={row.isMuted ? themeColors.text.muted : themeColors.text.primary}
              >
                {row.isBadge ? (
                  <Badge size="sm" variant="subtle" colorPalette="gray">
                    {displayText}
                  </Badge>
                ) : row.statusDotColor ? (
                  <HStack gap={2} align="center">
                    <Box w="8px" h="8px" borderRadius="full" bg={row.statusDotColor} flexShrink={0} />
                    <Text as="span">{displayText}</Text>
                  </HStack>
                ) : (
                  <TooltipLabel text={displayText} tooltip={displayTooltip} mono={useMono} />
                )}
              </Table.Cell>
              <Table.Cell>
                <HStack gap={2} align="center">
                  <Box flex="1" h="6px" bg="#f1f5f9" borderRadius="full" overflow="hidden" minW="60px">
                    <Box w={`${row.pct}%`} h="100%" bg={row.barColor} borderRadius="full" />
                  </Box>
                  <Text
                    fontSize="11px"
                    fontFamily="monospace"
                    color={themeColors.text.muted}
                    minW="32px"
                    textAlign="end"
                  >
                    {row.pct}%
                  </Text>
                </HStack>
              </Table.Cell>
              <Table.Cell
                textAlign="end"
                whiteSpace="nowrap"
                fontFamily="monospace"
                fontSize="12px"
                fontWeight="600"
                color={themeColors.text.primary}
              >
                {row.value.toLocaleString()}
              </Table.Cell>
            </Table.Row>
          );
        })}
      </Table.Body>
    </Table.Root>
  </Table.ScrollArea>
);

export const FirmwareDistributionCard = ({
  label,
  subtitle,
  icon,
  accentBg,
  accentColor,
  mono,
  rows,
  cardProps,
}: FirmwareDistributionCardProps) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<DistributionSortField>('count');
  const [sortDirection, setSortDirection] = useState<DistributionSortDirection>('desc');
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(DEFAULT_MODAL_PAGE_SIZE);

  const defaultSortedRows = useMemo(
    () => sortDistributionRows(rows, 'count', 'desc'),
    [rows],
  );
  const previewRows = useMemo(
    () => defaultSortedRows.slice(0, REPORT_PREVIEW_LIMIT),
    [defaultSortedRows],
  );
  const hasMoreThanPreview = defaultSortedRows.length > REPORT_PREVIEW_LIMIT;

  const modalRows = useMemo(() => {
    if (!isModalOpen) return [];
    const filtered = filterDistributionRows(rows, search);
    return sortDistributionRows(filtered, sortField, sortDirection);
  }, [isModalOpen, rows, search, sortDirection, sortField]);

  const safePageIndex = clampPageIndex(pageIndex, modalRows.length, pageSize);
  const pagedModalRows = useMemo(() => {
    if (!isModalOpen) return [];
    const start = safePageIndex * pageSize;
    return modalRows.slice(start, start + pageSize);
  }, [isModalOpen, modalRows, pageSize, safePageIndex]);

  const handleSearchChange = (value: string) => {
    setSearch(value);
    setPageIndex(0);
  };

  const handleSortFieldChange = (nextField: DistributionSortField) => {
    setSortField(nextField);
    setSortDirection(nextField === 'count' ? 'desc' : 'asc');
    setPageIndex(0);
  };

  return (
    <Box minW={0} overflow="hidden" {...cardProps}>
      <Flex justify="space-between" align="flex-start" gap={3} p={5} pb={3}>
        <HStack gap={3} align="center" minW={0}>
          <Flex
            w="34px"
            h="34px"
            borderRadius="8px"
            bg={accentBg}
            color={accentColor}
            align="center"
            justify="center"
            flexShrink={0}
          >
            <Icon name={icon} size={17} />
          </Flex>
          <Box minW={0}>
            <Heading as="h2" fontSize="15px" fontWeight="600" color={themeColors.text.title} lineHeight="1.2">
              {label}
            </Heading>
            <Text fontSize="12px" color={themeColors.text.muted} mt={0.5}>
              {subtitle}
            </Text>
          </Box>
        </HStack>
        <Badge variant="subtle" borderRadius="full" px={2.5} fontSize="11px" flexShrink={0}>
          {defaultSortedRows.length.toLocaleString()} {defaultSortedRows.length === 1 ? 'entry' : 'entries'}
        </Badge>
      </Flex>

      {previewRows.length ? (
        <>
          <DistributionTable ariaLabel={label} rows={previewRows} mono={mono} />
          {hasMoreThanPreview && (
            <Flex
              px={5}
              py={3}
              align="center"
              justify="space-between"
              gap={3}
              borderTop="1px solid"
              borderColor={themeColors.panel.divider}
              bg={themeColors.canvas.bg}
            >
              <Text fontSize="12px" color={themeColors.text.muted}>
                Showing top {previewRows.length} of {defaultSortedRows.length.toLocaleString()}
              </Text>
              <Button size="xs" variant="outline" onClick={() => setIsModalOpen(true)}>
                View All
              </Button>
            </Flex>
          )}
        </>
      ) : (
        <Text px={5} pb={5} fontSize="13px" color={themeColors.text.secondary}>
          No data recorded.
        </Text>
      )}

      <Dialog.Root
        open={isModalOpen}
        onOpenChange={({ open }) => setIsModalOpen(open)}
        scrollBehavior="inside"
        size="xl"
        lazyMount
        unmountOnExit
      >
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content>
              <Dialog.Header>
                <Flex justify="space-between" align="center" gap={3} wrap="wrap" w="full" pr={6}>
                  <Box>
                    <Dialog.Title>{label}</Dialog.Title>
                    <Text fontSize="12px" color={themeColors.text.muted}>
                      {modalRows.length.toLocaleString()} of {defaultSortedRows.length.toLocaleString()}{' '}
                      {defaultSortedRows.length === 1 ? 'entry' : 'entries'}
                    </Text>
                  </Box>
                </Flex>
              </Dialog.Header>
              <Dialog.Body>
                <Flex gap={3} mb={4} wrap="wrap" align="center">
                  <Input
                    size="sm"
                    flex="1"
                    minW="220px"
                    aria-label={`Search ${label}`}
                    placeholder={`Search ${label.toLowerCase()} or ID…`}
                    value={search}
                    onChange={(event) => handleSearchChange(event.target.value)}
                  />
                  <HStack gap={2}>
                    <NativeSelect.Root size="sm" w="auto">
                      <NativeSelect.Field
                        aria-label={`Sort ${label} by`}
                        value={sortField}
                        onChange={(event) => handleSortFieldChange(event.target.value as DistributionSortField)}
                      >
                        <option value="count">Sort by Devices</option>
                        <option value="label">Sort by Name</option>
                      </NativeSelect.Field>
                      <NativeSelect.Indicator />
                    </NativeSelect.Root>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSortDirection((dir) => (dir === 'asc' ? 'desc' : 'asc'));
                        setPageIndex(0);
                      }}
                    >
                      {sortDirection === 'asc' ? 'Ascending' : 'Descending'}
                    </Button>
                  </HStack>
                </Flex>

                {pagedModalRows.length ? (
                  <DistributionTable
                    ariaLabel={`${label} (All entries)`}
                    rows={pagedModalRows}
                    mono={mono}
                    useModalLabels
                  />
                ) : (
                  <Text py={8} textAlign="center" fontSize="13px" color={themeColors.text.secondary}>
                    No {label.toLowerCase()} match “{search.trim()}”.
                  </Text>
                )}
              </Dialog.Body>
              <Box>
                <OffsetPager
                  pageIndex={safePageIndex}
                  pageSize={pageSize}
                  total={modalRows.length}
                  hasMore={(safePageIndex + 1) * pageSize < modalRows.length}
                  onPageChange={setPageIndex}
                  pageSizeSelector={{
                    sizes: MODAL_PAGE_SIZES,
                    onChange: (nextSize) => {
                      setPageSize(nextSize);
                      setPageIndex(0);
                    },
                  }}
                />
                <Flex justify="flex-end" px={4} pb={3}>
                  <Dialog.ActionTrigger asChild>
                    <Button size="sm" variant="outline">Close</Button>
                  </Dialog.ActionTrigger>
                </Flex>
              </Box>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>
    </Box>
  );
};
