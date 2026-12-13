import {
  Alert,
  Badge,
  Box,
  Button,
  Flex,
  Heading,
  HStack,
  SimpleGrid,
  Spinner,
  Table,
  Text,
  VStack,
} from '@chakra-ui/react';
import { isProvAvailable } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/errors';
import { getFmsCapabilities } from '@/api/fms/capabilities';
import { useDeviceReport } from '@/api/fms/devices';
import { getFmsErrorCode, hasFmsResponseStatus, isDeviceReportBootstrapPending } from '@/api/fms/errors';
import { normalizeFmsPlatform } from '@/api/fms/normalization';
import type { FmsReportCount } from '@/api/fms/types';
import { useGetEntities, useGetVenues } from '@/api/users';
import { Icon, type IconName } from '@/components/icons/Icon';
import { themeColors } from '@/theme';
import { formatFirmwarePlatform } from './firmwareFormat';

interface DistributionConfig {
  label: string;
  subtitle: string;
  icon: IconName;
  accentBg: string;
  accentColor: string;
  barColor: string;
  mono?: boolean;
  formatTag?: (tag: string) => string;
  rows: FmsReportCount[];
}

const totalCount = (counts: FmsReportCount[]): number =>
  counts.reduce((total, { value }) => total + value, 0);

const percentOf = (part: number, total: number): number =>
  total > 0 ? Math.min(100, Math.round((part / total) * 100)) : 0;

const getStatusBarColor = (tag: string, fallback: string): string => {
  const normalized = tag.trim().toLowerCase();
  if (normalized === 'connected' || normalized === 'online') return '#16a34a';
  if (normalized === 'disconnected' || normalized === 'offline' || normalized === 'not connected') return '#dc2626';
  if (normalized === 'unknown') return '#64748b';
  return fallback;
};

const cardProps = {
  bg: themeColors.panel.bg,
  border: '1px solid',
  borderColor: themeColors.panel.border,
  borderRadius: '10px',
  boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)',
  transition: 'border-color 0.15s ease, box-shadow 0.15s ease',
  _hover: {
    borderColor: themeColors.brand.accentBorder,
    boxShadow: '0 2px 6px rgba(0, 0, 0, 0.06)',
  },
};

export const FirmwareReportTab = () => {
  const { data, error, isError, isPending, isFetching, refetch } = useDeviceReport();
  const legacyReport = getFmsCapabilities().flavor === 'owfms';
  const venueRows = data?.venues ?? [];
  const canResolveVenues = venueRows.some(({ tag }) => tag !== 'unassigned') && isProvAvailable();
  const { data: venues = [] } = useGetVenues(canResolveVenues);
  const venuesById = new Map(venues.map((venue) => [venue.id, venue]));
  const venueNameCounts = new Map<string, number>();
  for (const { tag } of venueRows) {
    const name = venuesById.get(tag)?.name?.trim();
    if (name) venueNameCounts.set(name, (venueNameCounts.get(name) ?? 0) + 1);
  }
  const hasDuplicateVenueNames = [...venueNameCounts.values()].some((count) => count > 1);
  const { data: entities = [] } = useGetEntities(canResolveVenues && hasDuplicateVenueNames);
  const entitiesById = new Map(entities.map((entity) => [entity.id, entity]));

  const formatVenue = (tag: string) => {
    if (tag === 'unassigned') return 'Unassigned';
    const venue = venuesById.get(tag);
    const name = venue?.name?.trim();
    if (!name) return tag;
    const entityName = venue && entitiesById.get(venue.entity)?.name?.trim();
    return (venueNameCounts.get(name) ?? 0) > 1 && entityName ? `${name} · ${entityName}` : name;
  };

  if (!legacyReport && isDeviceReportBootstrapPending(error)) {
    return (
      <Alert.Root status="info">
        <Alert.Indicator />
        <Alert.Description>Initial FMS inventory bootstrap in progress. Retrying automatically…</Alert.Description>
      </Alert.Root>
    );
  }

  if (!legacyReport && hasFmsResponseStatus(error, 404)) {
    return (
      <Alert.Root status="info">
        <Alert.Indicator />
        <Alert.Description>Firmware Report is unavailable on this version of Mango FMS.</Alert.Description>
      </Alert.Root>
    );
  }

  if (isError) {
    let message = getApiErrorMessage(error, 'Could not load the firmware report.');
    if (!legacyReport && hasFmsResponseStatus(error, 429)) {
      message = 'The firmware report is busy. Try again shortly.';
    } else if (!legacyReport && hasFmsResponseStatus(error, 503)) {
      switch (getFmsErrorCode(error)) {
        case 'INVENTORY_UNAVAILABLE':
          message = 'Firmware inventory is unavailable.';
          break;
        case 'DEVICE_REPORT_TIMEOUT':
          message = 'The firmware report timed out. Try again shortly.';
          break;
        default:
          message = 'Mango FMS is temporarily unavailable. Try again shortly.';
      }
    }
    return (
      <Box p={6} bg="#fef2f2" border="1px solid #fecaca" borderRadius="10px" textAlign="center" role="alert">
        <VStack gap={3}>
          <Text fontSize="15px" fontWeight="700" color="#991b1b">
            Could not load the firmware report
          </Text>
          <Text fontSize="13px" color="#b91c1c">
            {message}
          </Text>
          <Button size="sm" colorPalette="red" variant="outline" loading={isFetching} onClick={() => void refetch()}>
            Retry
          </Button>
        </VStack>
      </Box>
    );
  }

  if (isPending) {
    return (
      <Flex justify="center" align="center" minH="260px" direction="column" gap={3}>
        <Spinner size="lg" color={themeColors.brand.accent} />
        <Text role="status" fontSize="13px" color={themeColors.text.muted}>
          Loading firmware report…
        </Text>
      </Flex>
    );
  }

  const snapshot = data.snapshot ? new Date(data.snapshot * 1_000) : undefined;
  const totalDevices = data.numberOfDevices;
  const latestCount = totalCount(data.usingLatest);
  const unknownCount = totalCount(data.unknownFirmwares);
  const olderKnownCount = Math.max(0, totalDevices - latestCount - unknownCount);
  const latestPct = percentOf(latestCount, totalDevices);
  const unknownPct = percentOf(unknownCount, totalDevices);
  const olderKnownPct = percentOf(olderKnownCount, totalDevices);
  const olderLabel = legacyReport ? 'Older / Unmatched Firmware' : 'Known Non-Latest Firmware';
  const olderSubtitle = legacyReport
    ? 'Older cataloged builds or device types without a catalog match'
    : 'Cataloged revisions that differ from the designated latest build';
  const registrationCounts = [
    { label: 'Registered Devices', value: data.numberOfRegisteredDevices, subtitle: 'Devices with an active registration' },
    { label: 'Unregistered Devices', value: data.numberOfUnregisteredDevices, subtitle: 'Gateway-observed devices without an active registration' },
    { label: 'Awaiting First Connection', value: data.numberOfRegisteredDevicesNeverConnected, subtitle: 'Registered devices with no recorded contact for their current registration' },
  ];

  const summary = [
    {
      label: 'Snapshot',
      value: snapshot ? <time dateTime={snapshot.toISOString()}>{snapshot.toLocaleString()}</time> : '—',
      subtitle: 'Latest fleet report timestamp',
      icon: 'clock' as const,
      iconBg: themeColors.brand.accentLight,
      iconColor: themeColors.brand.accent,
      isTimestamp: true,
    },
    {
      label: 'Total Devices',
      value: totalDevices.toLocaleString(),
      subtitle: 'Devices included in snapshot',
      icon: 'device' as const,
      iconBg: '#eff6ff',
      iconColor: '#1d4ed8',
    },
    {
      label: 'Using Latest Firmware',
      value: latestCount.toLocaleString(),
      subtitle: `${latestPct}% of reported fleet`,
      icon: 'check' as const,
      iconBg: '#f0fdf4',
      iconColor: '#16a34a',
    },
    {
      label: 'Unknown Firmware',
      value: unknownCount.toLocaleString(),
      subtitle: legacyReport ? `${unknownPct}% uncataloged revisions` : `${unknownPct}% without a firmware age comparison`,
      icon: 'alertTriangle' as const,
      iconBg: unknownCount > 0 ? '#fef3c7' : '#f8fafc',
      iconColor: unknownCount > 0 ? '#d97706' : '#64748b',
    },
    ...registrationCounts.flatMap(({ label, value, subtitle }) => value == null ? [] : [{
      label,
      value: value.toLocaleString(),
      subtitle,
      icon: 'device' as const,
      iconBg: '#eff6ff',
      iconColor: themeColors.brand.accent,
      isTimestamp: false,
    }]),
  ];

  const distributions: DistributionConfig[] = [
    {
      label: 'Revisions',
      subtitle: 'Firmware revisions running across the fleet',
      icon: 'code',
      accentBg: '#fef3c7',
      accentColor: '#b45309',
      barColor: '#d97706',
      mono: true,
      rows: data.revisions,
    },
    {
      label: 'Device Types',
      subtitle: 'Hardware target models in inventory',
      icon: 'layers',
      accentBg: '#eff6ff',
      accentColor: '#1d4ed8',
      barColor: themeColors.brand.accent,
      mono: true,
      rows: data.deviceTypes,
    },
    {
      label: 'Status',
      subtitle: 'Device connection state breakdown',
      icon: 'activity',
      accentBg: '#f0fdf4',
      accentColor: '#15803d',
      barColor: '#16a34a',
      rows: data.status,
    },
    {
      label: 'OUIs',
      subtitle: 'Hardware vendor prefixes (MAC OUI)',
      icon: 'barcode',
      accentBg: '#f0fdfa',
      accentColor: '#0f766e',
      barColor: '#0d9488',
      mono: true,
      rows: data.ouis,
    },
    {
      label: 'Endpoints',
      subtitle: 'Gateway endpoints serving devices',
      icon: 'network',
      accentBg: '#faf5ff',
      accentColor: '#7e22ce',
      barColor: '#7c3aed',
      mono: true,
      rows: data.endPoints,
    },
  ];
  if (data.venues) {
    distributions.push({
      label: 'Venues',
      subtitle: 'Devices by assigned Venue',
      icon: 'network',
      accentBg: '#eff6ff',
      accentColor: '#1d4ed8',
      barColor: themeColors.brand.accent,
      formatTag: formatVenue,
      rows: data.venues,
    });
  }
  if (data.platforms) {
    distributions.push({
      label: 'Platforms',
      subtitle: 'Devices by hardware category',
      icon: 'layers',
      accentBg: '#f0fdfa',
      accentColor: '#0f766e',
      barColor: '#0d9488',
      formatTag: (tag) => tag === 'unknown' ? 'Unknown' : formatFirmwarePlatform(normalizeFmsPlatform(tag)),
      rows: data.platforms,
    });
  }

  return (
    <VStack align="stretch" gap={5}>
      <Flex justify="space-between" align="center" wrap="wrap" gap={3}>
        <Box>
          <Text fontSize="14px" fontWeight="600" color={themeColors.text.title}>
            Fleet Firmware Overview
          </Text>
          <Text fontSize="12px" color={themeColors.text.muted}>
            Aggregated revision adoption, device hardware models, and connectivity telemetry.
          </Text>
        </Box>
        <Button size="sm" variant="outline" loading={isFetching} onClick={() => void refetch()}>
          <Icon name="refresh" size={14} />
          Refresh Report
        </Button>
      </Flex>

      <SimpleGrid as="dl" columns={{ base: 1, sm: 2, lg: 4 }} gap={4}>
        {summary.map(({ label, value, subtitle, icon, iconBg, iconColor, isTimestamp }) => (
          <Box key={label} p={5} {...cardProps}>
            <Flex justify="space-between" align="flex-start" gap={3}>
              <Box minW={0}>
                <Text as="dt" fontSize="13px" color={themeColors.text.muted} fontWeight="500">
                  {label}
                </Text>
                <Text
                  as="dd"
                  mt={1}
                  fontSize={isTimestamp ? '15px' : '26px'}
                  fontWeight={isTimestamp ? '700' : '800'}
                  color={themeColors.text.title}
                  lineHeight="1.25"
                >
                  {value}
                </Text>
              </Box>
              <Flex
                w="38px"
                h="38px"
                borderRadius="8px"
                bg={iconBg}
                color={iconColor}
                align="center"
                justify="center"
                flexShrink={0}
              >
                <Icon name={icon} size={19} />
              </Flex>
            </Flex>
            <Text fontSize="12px" color={themeColors.text.secondary} mt={2}>
              {subtitle}
            </Text>
          </Box>
        ))}
      </SimpleGrid>

      <SimpleGrid columns={{ base: 1, xl: 2 }} gap={5} alignItems="start">
        <Box minW={0} p={5} {...cardProps}>
          <Flex justify="space-between" align="flex-start" gap={3} mb={4}>
            <HStack gap={3} align="center">
              <Flex w="34px" h="34px" borderRadius="8px" bg="#f0fdf4" color="#16a34a" align="center" justify="center" flexShrink={0}>
                <Icon name="shield" size={17} />
              </Flex>
              <Box>
                <Heading as="h2" fontSize="15px" fontWeight="600" color={themeColors.text.title} lineHeight="1.2">
                  Firmware Compliance Breakdown
                </Heading>
                <Text fontSize="12px" color={themeColors.text.muted} mt={0.5}>
                  Share of devices by firmware adoption
                </Text>
              </Box>
            </HStack>
            <Badge colorPalette="green" borderRadius="full" px={2.5} fontSize="11px">
              {latestPct}% current
            </Badge>
          </Flex>

          <Box w="100%" h="10px" bg="#f1f5f9" borderRadius="full" overflow="hidden" display="flex" mb={4}>
            {latestPct > 0 && <Box w={`${latestPct}%`} h="100%" bg="#16a34a" title={`Using Latest: ${latestPct}%`} />}
            {olderKnownPct > 0 && <Box w={`${olderKnownPct}%`} h="100%" bg="#f59e0b" title={`${olderLabel}: ${olderKnownPct}%`} />}
            {unknownPct > 0 && <Box w={`${unknownPct}%`} h="100%" bg="#dc2626" title={`Unknown: ${unknownPct}%`} />}
          </Box>

          <VStack align="stretch" gap={2.5}>
            <Flex justify="space-between" align="center" p={3} border="1px solid #dcfce7" borderRadius="8px" bg="#f0fdf4">
              <HStack gap={2.5}>
                <Box w="10px" h="10px" borderRadius="full" bg="#16a34a" />
                <Box>
                  <Text fontSize="13px" fontWeight="700" color="#166534">Using Latest Firmware</Text>
                  <Text fontSize="11px" color="#15803d">Matched to latest Release Candidate in catalog</Text>
                </Box>
              </HStack>
              <Text fontSize="15px" fontWeight="800" fontFamily="monospace" color="#166534">
                {latestCount.toLocaleString()} ({latestPct}%)
              </Text>
            </Flex>

            <Flex justify="space-between" align="center" p={3} border="1px solid #fde68a" borderRadius="8px" bg="#fffbeb">
              <HStack gap={2.5}>
                <Box w="10px" h="10px" borderRadius="full" bg="#f59e0b" />
                <Box>
                  <Text fontSize="13px" fontWeight="700" color="#92400e">{olderLabel}</Text>
                  <Text fontSize="11px" color="#b45309">{olderSubtitle}</Text>
                </Box>
              </HStack>
              <Text fontSize="15px" fontWeight="800" fontFamily="monospace" color="#92400e">
                {olderKnownCount.toLocaleString()} ({olderKnownPct}%)
              </Text>
            </Flex>

            <Flex
              justify="space-between"
              align="center"
              p={3}
              border="1px solid"
              borderColor={unknownCount > 0 ? '#fecaca' : themeColors.panel.divider}
              borderRadius="8px"
              bg={unknownCount > 0 ? '#fff5f5' : themeColors.canvas.bg}
            >
              <HStack gap={2.5}>
                <Box w="10px" h="10px" borderRadius="full" bg={unknownCount > 0 ? '#dc2626' : '#94a3b8'} />
                <Box>
                  <Text fontSize="13px" fontWeight="700" color={unknownCount > 0 ? '#991b1b' : themeColors.text.primary}>
                    Unknown Firmware
                  </Text>
                  <Text fontSize="11px" color={unknownCount > 0 ? '#b91c1c' : themeColors.text.muted}>
                    {legacyReport ? 'Revisions not matched to catalog entries' : 'Firmware age comparison unavailable'}
                  </Text>
                </Box>
              </HStack>
              <Text fontSize="15px" fontWeight="800" fontFamily="monospace" color={unknownCount > 0 ? '#991b1b' : themeColors.text.secondary}>
                {unknownCount.toLocaleString()} ({unknownPct}%)
              </Text>
            </Flex>
          </VStack>
        </Box>

        {distributions.map(({ label, subtitle, icon, accentBg, accentColor, barColor, mono, formatTag, rows }) => {
          const sortedRows = [...rows].sort((a, b) => b.value - a.value);
          const distTotal = totalCount(sortedRows) || totalDevices;

          return (
            <Box key={label} minW={0} overflow="hidden" {...cardProps}>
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
                  {sortedRows.length} {sortedRows.length === 1 ? 'entry' : 'entries'}
                </Badge>
              </Flex>

              {sortedRows.length ? (
                <Table.ScrollArea>
                  <Table.Root size="sm" variant="line" aria-label={label}>
                    <Table.Header bg={themeColors.canvas.bg}>
                      <Table.Row>
                        <Table.ColumnHeader fontSize="11px" fontWeight="700" color={themeColors.text.secondary} textTransform="uppercase" letterSpacing="0.5px">
                          {label}
                        </Table.ColumnHeader>
                        <Table.ColumnHeader fontSize="11px" fontWeight="700" color={themeColors.text.secondary} textTransform="uppercase" letterSpacing="0.5px" w="160px">
                          Share
                        </Table.ColumnHeader>
                        <Table.ColumnHeader fontSize="11px" fontWeight="700" color={themeColors.text.secondary} textTransform="uppercase" letterSpacing="0.5px" textAlign="end">
                          Devices
                        </Table.ColumnHeader>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {sortedRows.map(({ tag, value }) => {
                        const pct = percentOf(value, distTotal);
                        const rowBarColor = label === 'Status' ? getStatusBarColor(tag, barColor) : barColor;
                        return (
                          <Table.Row key={tag} _hover={{ bg: '#f8fafc' }} transition="background 0.1s ease">
                            <Table.Cell
                              overflowWrap="anywhere"
                              fontFamily={mono ? 'monospace' : undefined}
                              fontSize="12px"
                              fontWeight="600"
                              color={themeColors.text.primary}
                            >
                              {(formatTag ? formatTag(tag) : tag) || '—'}
                            </Table.Cell>
                            <Table.Cell>
                              <HStack gap={2} align="center">
                                <Box flex="1" h="6px" bg="#f1f5f9" borderRadius="full" overflow="hidden" minW="60px">
                                  <Box w={`${pct}%`} h="100%" bg={rowBarColor} borderRadius="full" />
                                </Box>
                                <Text fontSize="11px" fontFamily="monospace" color={themeColors.text.muted} minW="32px" textAlign="end">
                                  {pct}%
                                </Text>
                              </HStack>
                            </Table.Cell>
                            <Table.Cell
                              textAlign="end"
                              fontFamily="monospace"
                              fontSize="12px"
                              fontWeight="600"
                              color={themeColors.text.primary}
                            >
                              {value.toLocaleString()}
                            </Table.Cell>
                          </Table.Row>
                        );
                      })}
                    </Table.Body>
                  </Table.Root>
                </Table.ScrollArea>
              ) : (
                <Text px={5} pb={5} fontSize="13px" color={themeColors.text.secondary}>
                  No data recorded.
                </Text>
              )}
            </Box>
          );
        })}
      </SimpleGrid>
    </VStack>
  );
};
