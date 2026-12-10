import React, { useEffect, useState } from 'react';
import { Box, Button, Flex, Input, SimpleGrid, Spinner, Text, VStack, chakra } from '@chakra-ui/react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Icon } from '@/components/icons/Icon';
import { themeColors } from '@/theme';
import { isAuthorizationError, isNotFoundError, useScopedDevices, useScopeOverview, useDeviceEventsStream, type PropertyScopeType } from '@/api';
import { AvailabilityDot } from './ScopeStatus';
import { PropertyMetricCard } from './PropertyMetricCard';

const SCOPED_DEVICE_RECONCILIATION_INTERVAL = 15_000;

export const ScopeDevicesTab: React.FC<{ type: PropertyScopeType; id: string; venueOptions?: Array<{ id: string; name: string }> }> = ({ type, id, venueOptions = [] }) => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const availability = searchParams.get('availability') || '';
  const attentionParam = searchParams.get('attention');
  const attention: 'low-sanity' | 'sanity-unavailable' | '' = attentionParam === 'low-sanity' || attentionParam === 'sanity-unavailable' ? attentionParam : '';
  const [deviceType, setDeviceType] = useState('');
  const [venue, setVenue] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const pageSize = 25;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPageIndex(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setPageIndex(0);
  }, [availability, attention]);

  const { data, isLoading, isFetching, isPlaceholderData, isError, error: tableError, refetch } = useScopedDevices(type, id, {
    pageIndex,
    pageSize,
    search,
    venue: venue || undefined,
    availability: availability || undefined,
    attention: attention || undefined,
    type: deviceType || undefined,
  });
  // Keep whole-scope counters on an independently polled cache key. Routine
  // WebSocket patches update visible rows without resetting this timer.
  const {
    data: scopeOverview,
    isError: isOverviewError,
    error: overviewError,
    refetch: refetchScopeOverview,
  } = useScopeOverview(type, id);
  const overviewAuthorizationError = isOverviewError && isAuthorizationError(overviewError);
  const overviewNotFoundError = isOverviewError && isNotFoundError(overviewError);
  const tableAuthorizationError = isError && isAuthorizationError(tableError);
  const tableNotFoundError = isError && isNotFoundError(tableError);
  const overviewUnavailable = overviewAuthorizationError || overviewNotFoundError;
  const tableUnavailable = tableAuthorizationError || tableNotFoundError;
  const retainedOverview = overviewUnavailable ? undefined : scopeOverview;
  const retainedTableData = tableUnavailable ? undefined : data;
  const scopeSummary = retainedOverview?.summary ?? (!overviewUnavailable ? retainedTableData?.summary : undefined);
  const summaryDataQuality = retainedOverview?.dataQuality ?? (!overviewUnavailable ? retainedTableData?.dataQuality : undefined);
  const tableDataQuality = retainedTableData?.dataQuality;
  const summaryRefreshFailed = isOverviewError && !overviewUnavailable;
  const tableRefreshFailed = isError && !tableUnavailable && Boolean(retainedTableData);
  const refreshDevices = () => Promise.all([refetch(), refetchScopeOverview()]);

  // QueryObserver restarts its refetch interval when WebSocket patches write to
  // this query. Keep authoritative inventory reconciliation on an independent
  // timer so sustained visible-Device telemetry cannot postpone it forever.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void refetch({ cancelRefetch: false });
    }, SCOPED_DEVICE_RECONCILIATION_INTERVAL);
    return () => window.clearInterval(timer);
  }, [refetch]);

  useEffect(() => {
    if (isPlaceholderData || !retainedTableData) return;
    if (retainedTableData.totalPages > 0 && pageIndex >= retainedTableData.totalPages) {
      setPageIndex(Math.max(0, retainedTableData.totalPages - 1));
    }
  }, [retainedTableData?.totalPages, isPlaceholderData, pageIndex]);

  const currentSerials = React.useMemo(() => (retainedTableData?.devices || []).map((d) => d.serialNumber), [retainedTableData?.devices]);
  useDeviceEventsStream(currentSerials);

  const authoritativeEmpty = retainedTableData?.totalCount === 0;

  const applyDeviceFilter = (nextAvailability = '', nextAttention: typeof attention = '') => {
    setPageIndex(0);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (nextAvailability) next.set('availability', nextAvailability);
      else next.delete('availability');
      if (nextAttention) next.set('attention', nextAttention);
      else next.delete('attention');
      return next;
    }, { replace: true });
  };

  return (
    <VStack align="stretch" gap={4}>
      {overviewAuthorizationError && (
        <Flex p={3} bg="#fef2f2" border="1px solid #fecaca" borderRadius="6px" gap={2}>
          <Icon name="alertTriangle" size={17} color="#dc2626" />
          <Text fontSize="12px" color="#991b1b">Summary counters are unavailable because access was denied.</Text>
        </Flex>
      )}
      {overviewNotFoundError && (
        <Flex p={3} bg="#fef2f2" border="1px solid #fecaca" borderRadius="6px" gap={2}>
          <Icon name="alertTriangle" size={17} color="#dc2626" />
          <Text fontSize="12px" color="#991b1b">Summary counters are unavailable because this scope no longer exists.</Text>
        </Flex>
      )}
      {summaryRefreshFailed && (
        <Flex p={3} bg="#fffbeb" border="1px solid #fde68a" borderRadius="6px" gap={2} align="center">
          <Icon name="alertTriangle" size={17} color="#d97706" />
          <Text flex="1" fontSize="12px" color="#92400e">Summary refresh failed. {retainedOverview ? 'Showing last known counters.' : 'Showing counters from the Device snapshot when available.'}</Text>
          <Button size="xs" variant="outline" onClick={() => void refetchScopeOverview()}>Retry summary</Button>
        </Flex>
      )}
      {summaryDataQuality?.state === 'partial' && (
        <Flex p={3} bg={themeColors.status.pending.bg} border="1px solid" borderColor={themeColors.status.pending.border} borderRadius="6px" gap={2}>
          <Icon name="alertTriangle" size={17} color={themeColors.status.pending.text} />
          <Text fontSize="12px">Some summary statuses are unavailable. Unknown Devices are not counted as Offline.</Text>
        </Flex>
      )}
      {summaryDataQuality?.state === 'stale' && (
        <Flex p={3} bg="#fffbeb" border="1px solid" borderColor="#fde68a" borderRadius="6px" gap={2}>
          <Icon name="alertTriangle" size={17} color="#d97706" />
          <Text fontSize="12px" color="#92400e">Summary status was measured as of {summaryDataQuality.asOf || 'recently'} and may be stale.</Text>
        </Flex>
      )}
      <Flex justify="space-between" align="flex-end"><Box><Text fontSize="20px" fontWeight="700">Devices</Text><Text fontSize="11px" color={themeColors.text.muted}>Devices assigned anywhere in this scope.</Text></Box></Flex>
      {scopeSummary && <SimpleGrid columns={{ base: 1, sm: 2, xl: 4 }} gap={3}>
        <PropertyMetricCard label="Total Devices" value={scopeSummary.totalDevices.toLocaleString()} icon="device" tone="#4f46e5" onClick={() => applyDeviceFilter()} />
        <PropertyMetricCard label="Online" value={scopeSummary.onlineDevices.toLocaleString()} icon="wifi" tone="#16a34a" onClick={() => applyDeviceFilter('online')} />
        <PropertyMetricCard label="Offline" value={scopeSummary.offlineDevices.toLocaleString()} icon="power" tone="#dc2626" onClick={() => applyDeviceFilter('offline')} />
        <PropertyMetricCard label="Unknown" value={scopeSummary.unknownDevices.toLocaleString()} icon="info" tone="#64748b" onClick={() => applyDeviceFilter('unknown')} />
      </SimpleGrid>}
      <Flex gap={2} flexWrap="wrap" align="center">
        <Flex position="relative" align="center" flex="1" minW="230px">
          <Box position="absolute" left="10px" zIndex={1} color={themeColors.text.muted}><Icon name="search" size={16} /></Box>
          <Input value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Search Device name or serial" pl="34px" h="38px" fontSize="12px" />
        </Flex>
        <chakra.select value={deviceType} onChange={(e) => { setDeviceType(e.target.value); setPageIndex(0); }} h="38px" px={3} border="1px solid" borderColor={themeColors.input.border} borderRadius="5px" fontSize="12px" bg="#fff">
          <option value="">All device types</option>
          <option value="ap">Access Point (AP)</option>
          <option value="switch">Switch</option>
          <option value="olg">OpenLAN Gateway</option>
        </chakra.select>
        {venueOptions.length > 0 && <chakra.select value={venue} onChange={(e) => { setVenue(e.target.value); setPageIndex(0); }} h="38px" px={3} border="1px solid" borderColor={themeColors.input.border} borderRadius="5px" fontSize="12px" bg="#fff" aria-label="Filter Devices by Venue">
          <option value="">All authorized Venues</option>
          {venueOptions.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
        </chakra.select>}
        <chakra.select
          value={attention ? `attention:${attention}` : availability ? `availability:${availability}` : ''}
          onChange={(e) => {
            const [kind, value = ''] = e.target.value.split(':');
            if (kind === 'attention') applyDeviceFilter('', value as typeof attention);
            else applyDeviceFilter(value, '');
          }}
          h="38px" px={3} border="1px solid" borderColor={themeColors.input.border} borderRadius="5px" fontSize="12px" bg="#fff"
          aria-label="Filter Devices by availability or attention reason"
        >
          <option value="">All availability</option>
          <option value="availability:online">Online</option>
          <option value="availability:offline">Offline</option>
          <option value="availability:unknown">Unknown</option>
          <option value="attention:low-sanity">Low sanity</option>
          <option value="attention:sanity-unavailable">Sanity unavailable</option>
        </chakra.select>
        <Button h="38px" variant="outline" onClick={() => void refreshDevices()} aria-label="Refresh Devices"><Icon name="refresh" size={16} /></Button>
      </Flex>

      {tableAuthorizationError && (
        <Flex p={3} bg="#fef2f2" border="1px solid #fecaca" borderRadius="6px" gap={2}>
          <Icon name="alertTriangle" size={17} color="#dc2626" />
          <Text fontSize="12px" color="#991b1b">Device records are unavailable because access was denied.</Text>
        </Flex>
      )}
      {tableNotFoundError && (
        <Flex p={3} bg="#fef2f2" border="1px solid #fecaca" borderRadius="6px" gap={2}>
          <Icon name="alertTriangle" size={17} color="#dc2626" />
          <Text fontSize="12px" color="#991b1b">Device records are unavailable because this scope no longer exists.</Text>
        </Flex>
      )}
      {tableRefreshFailed && (
        <Flex p={3} bg="#fffbeb" border="1px solid #fde68a" borderRadius="6px" gap={2} align="center">
          <Icon name="alertTriangle" size={17} color="#d97706" />
          <Text flex="1" fontSize="12px" color="#92400e">Device refresh failed. Showing the last known rows.</Text>
          <Button size="xs" variant="outline" onClick={() => void refetch()}>Retry Devices</Button>
        </Flex>
      )}
      {tableDataQuality?.state === 'partial' && (
        <Flex p={3} bg={themeColors.status.pending.bg} border="1px solid" borderColor={themeColors.status.pending.border} borderRadius="6px" gap={2}>
          <Icon name="alertTriangle" size={17} color={themeColors.status.pending.text} />
          <Text fontSize="12px">Some Device-row statuses are unavailable. Unknown Devices are not counted as Offline.</Text>
        </Flex>
      )}
      {tableDataQuality?.state === 'stale' && (
        <Flex p={3} bg="#fffbeb" border="1px solid #fde68a" borderRadius="6px" gap={2}>
          <Icon name="alertTriangle" size={17} color="#d97706" />
          <Text fontSize="12px" color="#92400e">Device rows were measured as of {tableDataQuality.asOf || 'recently'} and may be stale.</Text>
        </Flex>
      )}

      <Box border="1px solid" borderColor={themeColors.panel.border} borderRadius="8px" overflow="hidden" bg="#fff">
        {isLoading ? (
          <Flex minH="260px" align="center" justify="center"><Spinner /></Flex>
        ) : tableAuthorizationError ? (
          <VStack py={14}><Icon name="alertTriangle" size={28} color="#dc2626" /><Text fontWeight="700">Access to scoped Devices was denied</Text></VStack>
        ) : tableNotFoundError ? (
          <VStack py={14}><Icon name="alertTriangle" size={28} color="#dc2626" /><Text fontWeight="700">This scope no longer exists</Text></VStack>
        ) : isError && !retainedTableData ? (
          <VStack py={14}><Text fontWeight="700">Could not load scoped Devices</Text><Button size="sm" onClick={() => refetch()}>Retry</Button></VStack>
        ) : !retainedTableData || retainedTableData.devices.length === 0 ? (
          <VStack py={14} gap={2}><Icon name="device" size={28} color={themeColors.text.muted} /><Text fontWeight="700">{authoritativeEmpty ? 'No Devices found' : 'No Device records loaded'}</Text><Text fontSize="12px" color={themeColors.text.muted}>{authoritativeEmpty ? 'Try changing the selected filters.' : 'Inventory is incomplete or unavailable, so this is not an authoritative empty result.'}</Text>{!authoritativeEmpty && <Button size="sm" variant="outline" onClick={() => refetch()}>Retry inventory</Button>}</VStack>
        ) : (
          <Box overflowX="auto">
            <Box as="table" w="100%" minW="900px" borderCollapse="collapse">
              <Box as="thead" bg={themeColors.canvas.bg}>
                <Box as="tr">
                  {['Device', 'Serial', 'Venue', 'Type', 'Availability', 'IP address'].map((header) => (
                    <Box as="th" key={header} px={3} py={2} textAlign="left" fontSize="10px" color={themeColors.text.muted}>{header}</Box>
                  ))}
                </Box>
              </Box>
              <Box as="tbody" opacity={isFetching ? 0.65 : 1}>
                {retainedTableData.devices.map((device) => (
                  <Box
                    as="tr"
                    key={device.serialNumber}
                    role="link"
                    tabIndex={isPlaceholderData ? -1 : 0}
                    aria-label={`Open Device ${device.name || device.serialNumber}`}
                    aria-disabled={isPlaceholderData || undefined}
                    borderTop="1px solid"
                    borderColor={themeColors.table.rowBorder}
                    cursor={isPlaceholderData ? 'wait' : 'pointer'}
                    _hover={isPlaceholderData ? undefined : { bg: themeColors.brand.accentLight }}
                    _focusVisible={{ outline: '2px solid #2563eb', outlineOffset: '-2px' }}
                    onClick={() => { if (!isPlaceholderData) navigate(`/devices?serial=${encodeURIComponent(device.serialNumber)}`); }}
                    onKeyDown={(event) => {
                      if (!isPlaceholderData && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault();
                        navigate(`/devices?serial=${encodeURIComponent(device.serialNumber)}`);
                      }
                    }}
                  >
                    <Box as="td" px={3} py={3}><Text fontSize="12px" fontWeight="700">{device.name}</Text><Text fontSize="10px" color={themeColors.text.muted}>{device.description}</Text></Box>
                    <Box as="td" px={3} py={3} fontSize="11px" fontFamily="mono">{device.serialNumber}</Box>
                    <Box as="td" px={3} py={3} fontSize="11px">{device.venueName || device.entityName || 'Direct Property assignment'}</Box>
                    <Box as="td" px={3} py={3} fontSize="11px">{device.deviceType || device.deviceGroup || '—'}</Box>
                    <Box as="td" px={3} py={3}><AvailabilityDot state={device.availability} /></Box>
                    <Box as="td" px={3} py={3} fontSize="11px">{device.ipAddress || '—'}</Box>
                  </Box>
                ))}
              </Box>
            </Box>
          </Box>
        )}
        {retainedTableData && (
          <Flex px={4} py={3} borderTop="1px solid" borderColor={themeColors.panel.divider} justify="space-between" align="center">
            <Text fontSize="11px" color={themeColors.text.muted}>{retainedTableData.totalCount.toLocaleString()} matching Device(s)</Text>
            <Flex align="center" gap={2}>
              <Button
                size="xs"
                variant="outline"
                disabled={isPlaceholderData || pageIndex === 0}
                onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
              >
                Previous
              </Button>
              <Text fontSize="11px">Page {pageIndex + 1} of {retainedTableData.totalPages}</Text>
              <Button
                size="xs"
                variant="outline"
                disabled={isPlaceholderData || pageIndex + 1 >= retainedTableData.totalPages}
                onClick={() => setPageIndex((p) => p + 1)}
              >
                Next
              </Button>
            </Flex>
          </Flex>
        )}
      </Box>
    </VStack>
  );
};
