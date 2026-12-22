import { useEffect, useMemo, useState } from 'react';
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
  Text,
  VStack,
} from '@chakra-ui/react';
import { isProvAvailable } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/errors';
import { getFmsCapabilities } from '@/api/fms/capabilities';
import { useDeviceReport } from '@/api/fms/devices';
import { getFmsErrorCode, hasFmsResponseStatus, isDeviceReportBootstrapPending } from '@/api/fms/errors';
import type { FmsReportCount } from '@/api/fms/types';
import type { EntityInfo, VenueInfo } from '@/types/managementRole';
import { useGetEntities, useGetVenues } from '@/api/users';
import { Icon, type IconName } from '@/components/icons/Icon';
import { themeColors } from '@/theme';
import { FirmwareDistributionCard } from './FirmwareDistributionCard';
import {
  aggregateStatusCounts,
  buildDistributionRows,
  getRefreshCooldownSeconds,
  percentOf,
  totalCount,
  type DistributionKind,
  type DistributionRow,
} from './firmwareReportHelpers';

interface MetricCardItem {
  label: string;
  value: string;
  subtitle: string;
  icon: IconName;
  iconBg: string;
  iconColor: string;
}

interface DistributionSection {
  kind: DistributionKind;
  label: string;
  subtitle: string;
  icon: IconName;
  accentBg: string;
  accentColor: string;
  mono?: boolean;
  rows: DistributionRow[];
}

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

const MetricGrid = ({ items, lgColumns = 4 }: { items: MetricCardItem[]; lgColumns?: number }) => (
  <SimpleGrid as="dl" columns={{ base: 1, sm: 2, lg: lgColumns }} gap={4}>
    {items.map(({ label, value, subtitle, icon, iconBg, iconColor }) => (
      <Box key={label} p={5} {...cardProps}>
        <Flex justify="space-between" align="flex-start" gap={3}>
          <Box minW={0}>
            <Text as="dt" fontSize="13px" color={themeColors.text.muted} fontWeight="500">
              {label}
            </Text>
            <Text
              as="dd"
              mt={1}
              fontSize="26px"
              fontWeight="800"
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
);

const EMPTY_COUNTS: FmsReportCount[] = [];
const EMPTY_VENUES: VenueInfo[] = [];
const EMPTY_ENTITIES: EntityInfo[] = [];

export const FirmwareReportTab = () => {
  const { data, error, isError, isPending, isFetching, refetch } = useDeviceReport();
  const legacyReport = getFmsCapabilities().flavor === 'owfms';
  const [lastRefreshRequestAt, setLastRefreshRequestAt] = useState<number>();
  const [nowMs, setNowMs] = useState(() => Date.now());

  const venueRows = data?.venues ?? EMPTY_COUNTS;
  const canResolveVenues = venueRows.some(({ tag }) => tag !== 'unassigned') && isProvAvailable();
  const { data: venues = EMPTY_VENUES } = useGetVenues(canResolveVenues);
  const { data: entities = EMPTY_ENTITIES } = useGetEntities(canResolveVenues);

  const venuesById = useMemo(
    () => new Map(venues.map((venue) => [venue.id, venue])),
    [venues],
  );
  const entitiesById = useMemo(
    () => new Map(entities.map((entity) => [entity.id, entity])),
    [entities],
  );

  const cooldownSeconds = getRefreshCooldownSeconds(data?.snapshot, lastRefreshRequestAt, nowMs);
  const isCoolingDown = cooldownSeconds > 0;

  useEffect(() => {
    if (!isCoolingDown) return undefined;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [isCoolingDown]);

  const totalDevices = data?.numberOfDevices ?? 0;
  const statusRows = data?.status ?? EMPTY_COUNTS;
  const revisionsRows = data?.revisions ?? EMPTY_COUNTS;
  const deviceTypeRows = data?.deviceTypes ?? EMPTY_COUNTS;
  const ouiRows = data?.ouis ?? EMPTY_COUNTS;
  const endPointRows = data?.endPoints ?? EMPTY_COUNTS;
  const platformRows = data?.platforms;

  const { connectedCount } = useMemo(
    () => aggregateStatusCounts(statusRows),
    [statusRows],
  );

  const derivedRevisions = useMemo(
    () => buildDistributionRows({ kind: 'revisions', rawRows: revisionsRows, totalDevices, barColor: '#d97706' }),
    [revisionsRows, totalDevices],
  );
  const derivedDeviceTypes = useMemo(
    () => buildDistributionRows({ kind: 'deviceTypes', rawRows: deviceTypeRows, totalDevices, barColor: themeColors.brand.accent }),
    [deviceTypeRows, totalDevices],
  );
  const derivedStatuses = useMemo(
    () => buildDistributionRows({ kind: 'status', rawRows: statusRows, totalDevices, barColor: '#16a34a' }),
    [statusRows, totalDevices],
  );
  const derivedOuis = useMemo(
    () => buildDistributionRows({ kind: 'ouis', rawRows: ouiRows, totalDevices, barColor: '#0d9488' }),
    [ouiRows, totalDevices],
  );
  const derivedEndPoints = useMemo(
    () => buildDistributionRows({ kind: 'endPoints', rawRows: endPointRows, totalDevices, barColor: '#7c3aed' }),
    [endPointRows, totalDevices],
  );
  const derivedVenues = useMemo(
    () => data?.venues
      ? buildDistributionRows({
          kind: 'venues',
          rawRows: venueRows,
          totalDevices,
          barColor: themeColors.brand.accent,
          venuesById,
          entitiesById,
        })
      : undefined,
    [data?.venues, entitiesById, totalDevices, venueRows, venuesById],
  );
  const derivedPlatforms = useMemo(
    () => platformRows
      ? buildDistributionRows({ kind: 'platforms', rawRows: platformRows, totalDevices, barColor: '#0d9488' })
      : undefined,
    [platformRows, totalDevices],
  );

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
  const latestCount = totalCount(data.usingLatest);
  const unknownCount = totalCount(data.unknownFirmwares);
  const olderKnownCount = Math.max(0, totalDevices - latestCount - unknownCount);
  const latestPct = percentOf(latestCount, totalDevices);
  const unknownPct = percentOf(unknownCount, totalDevices);
  const olderKnownPct = percentOf(olderKnownCount, totalDevices);
  const statusTotal = totalCount(statusRows) || totalDevices;
  const connectedPct = percentOf(connectedCount, statusTotal);

  const olderLabel = legacyReport ? 'Older / Unmatched Firmware' : 'Known Non-Latest Firmware';
  const olderSubtitle = legacyReport
    ? 'Older cataloged builds or device types without a catalog match'
    : 'Cataloged revisions that differ from the designated latest build';

  const totalDevicesCard: MetricCardItem = {
    label: 'Total Devices',
    value: totalDevices.toLocaleString(),
    subtitle: 'Devices included in snapshot',
    icon: 'device',
    iconBg: '#eff6ff',
    iconColor: '#1d4ed8',
  };

  const optionalRegistrationCards: MetricCardItem[] = [
    ...(data.numberOfRegisteredDevices == null ? [] : [{
      label: 'Registered',
      value: data.numberOfRegisteredDevices.toLocaleString(),
      subtitle: 'Devices with an active registration',
      icon: 'device' as const,
      iconBg: '#eff6ff',
      iconColor: themeColors.brand.accent,
    }]),
    ...(data.numberOfUnregisteredDevices == null ? [] : [{
      label: 'Unregistered',
      value: data.numberOfUnregisteredDevices.toLocaleString(),
      subtitle: 'Gateway-observed devices without an active registration',
      icon: 'device' as const,
      iconBg: '#f8fafc',
      iconColor: '#64748b',
    }]),
    ...(data.numberOfRegisteredDevicesNeverConnected == null ? [] : [{
      label: 'Awaiting First Connection',
      value: data.numberOfRegisteredDevicesNeverConnected.toLocaleString(),
      subtitle: 'Registered devices with no recorded contact yet',
      icon: 'clock' as const,
      iconBg: '#fef3c7',
      iconColor: '#d97706',
    }]),
  ];

  const firmwareAndConnectivityCards: MetricCardItem[] = [
    {
      label: 'Using Latest Firmware',
      value: latestCount.toLocaleString(),
      subtitle: `${latestPct}% of reported fleet`,
      icon: 'check',
      iconBg: '#f0fdf4',
      iconColor: '#16a34a',
    },
    {
      label: olderLabel,
      value: olderKnownCount.toLocaleString(),
      subtitle: `${olderKnownPct}% of reported fleet`,
      icon: 'layers',
      iconBg: '#fffbeb',
      iconColor: '#d97706',
    },
    {
      label: 'Unknown Firmware',
      value: unknownCount.toLocaleString(),
      subtitle: legacyReport ? `${unknownPct}% uncataloged revisions` : `${unknownPct}% without a firmware age comparison`,
      icon: 'alertTriangle',
      iconBg: unknownCount > 0 ? '#fef3c7' : '#f8fafc',
      iconColor: unknownCount > 0 ? '#d97706' : '#64748b',
    },
    {
      label: 'Connected Devices',
      value: connectedCount.toLocaleString(),
      subtitle: `${connectedPct}% currently connected`,
      icon: 'activity',
      iconBg: '#f0fdf4',
      iconColor: '#16a34a',
    },
  ];

  const hasRegistrationRow = optionalRegistrationCards.length > 0;
  const inventoryRow = [totalDevicesCard, ...optionalRegistrationCards];

  const distributions: DistributionSection[] = [
    {
      kind: 'revisions',
      label: 'Revisions',
      subtitle: 'Firmware revisions running across the fleet',
      icon: 'code',
      accentBg: '#fef3c7',
      accentColor: '#b45309',
      mono: true,
      rows: derivedRevisions,
    },
    {
      kind: 'deviceTypes',
      label: 'Device Types',
      subtitle: 'Hardware target models in inventory',
      icon: 'layers',
      accentBg: '#eff6ff',
      accentColor: '#1d4ed8',
      mono: true,
      rows: derivedDeviceTypes,
    },
    {
      kind: 'status',
      label: 'Status',
      subtitle: 'Device connection state breakdown',
      icon: 'activity',
      accentBg: '#f0fdf4',
      accentColor: '#15803d',
      rows: derivedStatuses,
    },
    {
      kind: 'ouis',
      label: 'OUIs',
      subtitle: 'Hardware vendor prefixes (MAC OUI)',
      icon: 'barcode',
      accentBg: '#f0fdfa',
      accentColor: '#0f766e',
      mono: true,
      rows: derivedOuis,
    },
    {
      kind: 'endPoints',
      label: 'Endpoints',
      subtitle: 'Gateway endpoints serving devices',
      icon: 'network',
      accentBg: '#faf5ff',
      accentColor: '#7e22ce',
      mono: true,
      rows: derivedEndPoints,
    },
  ];
  if (derivedVenues) {
    distributions.push({
      kind: 'venues',
      label: 'Venues',
      subtitle: 'Devices by assigned Venue',
      icon: 'network',
      accentBg: '#eff6ff',
      accentColor: '#1d4ed8',
      rows: derivedVenues,
    });
  }
  if (derivedPlatforms) {
    distributions.push({
      kind: 'platforms',
      label: 'Platforms',
      subtitle: 'Devices by hardware category',
      icon: 'layers',
      accentBg: '#f0fdfa',
      accentColor: '#0f766e',
      rows: derivedPlatforms,
    });
  }

  const handleRefresh = () => {
    if (cooldownSeconds > 0 || isFetching) return;
    const now = Date.now();
    setLastRefreshRequestAt(now);
    setNowMs(now);
    void refetch();
  };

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
        <HStack gap={3} wrap="wrap">
          <HStack gap={1.5} fontSize="12px" color={themeColors.text.muted}>
            <Icon name="clock" size={14} />
            <Text as="span">Snapshot:</Text>
            <Text as="span" fontWeight="600" color={themeColors.text.secondary}>
              {snapshot ? <time dateTime={snapshot.toISOString()}>{snapshot.toLocaleString()}</time> : '—'}
            </Text>
          </HStack>
          <Button
            size="sm"
            variant="outline"
            loading={isFetching}
            disabled={cooldownSeconds > 0 || isFetching}
            onClick={handleRefresh}
          >
            <Icon name="refresh" size={14} />
            {cooldownSeconds > 0 ? `Refresh Report (${cooldownSeconds}s)` : 'Refresh Report'}
          </Button>
        </HStack>
      </Flex>

      {hasRegistrationRow ? (
        <VStack align="stretch" gap={4}>
          <Box>
            <Text fontSize="11px" fontWeight="700" textTransform="uppercase" letterSpacing="0.5px" color={themeColors.text.muted} mb={2}>
              Inventory
            </Text>
            <MetricGrid items={inventoryRow} lgColumns={Math.min(4, inventoryRow.length)} />
          </Box>
          <Box>
            <Text fontSize="11px" fontWeight="700" textTransform="uppercase" letterSpacing="0.5px" color={themeColors.text.muted} mb={2}>
              Firmware &amp; Connectivity
            </Text>
            <MetricGrid items={firmwareAndConnectivityCards} lgColumns={4} />
          </Box>
        </VStack>
      ) : (
        <MetricGrid items={[totalDevicesCard, ...firmwareAndConnectivityCards]} lgColumns={5} />
      )}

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

        {distributions.map(({ kind, ...dist }) => (
          <FirmwareDistributionCard key={kind} {...dist} cardProps={cardProps} />
        ))}
      </SimpleGrid>
    </VStack>
  );
};
