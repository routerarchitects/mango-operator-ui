import React, { useEffect, useMemo, useState } from 'react';
import { Box, Button, Flex, Input, SimpleGrid, Spinner, Text, VStack, chakra } from '@chakra-ui/react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Header } from '@/layout/Header';
import { Icon } from '@/components/icons/Icon';
import { themeColors } from '@/theme';
import { isAuthorizationError, isInventoryAuthoritative, usePropertyMap, usePropertyPortfolio, usePropertyTree, useScopeDetails, useScopedDevices, type PropertyMapDevice, type PropertyMapNode, type PropertyScopeType, type PropertyTreeNode, type ScopeSummary } from '@/api';
import { DeviceHealthBadge } from '@/pages/Devices/components/common/DeviceHealthBadge';
import { AvailabilityDot } from './ScopeStatus';
import { PropertyMetricCard } from './PropertyMetricCard';
import { ScopeEditorModal } from './ScopeEditorModal';
import { PropertyTreeMap } from './PropertyTreeMap';
import { findTreeNode, formatTimestamp } from '../propertyUtils';

const countScopes = (nodes: PropertyTreeNode[], parentType = ''): { properties: number; venues: number; nested: number } => {
  let properties = 0;
  let venues = 0;
  let nested = 0;
  for (const node of nodes) {
    if (node.type === 'property') properties++;
    else {
      venues++;
      if (parentType === 'venue') nested++;
    }
    const c = countScopes(node.children || [], node.type);
    properties += c.properties;
    venues += c.venues;
    nested += c.nested;
  }
  return { properties, venues, nested };
};

const mergeTreeWithSummaries = (tree: PropertyTreeNode[], portfolioTree?: PropertyTreeNode[]): PropertyTreeNode[] => {
  const summaryMap = new Map<string, ScopeSummary>();
  const collect = (nodes: PropertyTreeNode[]) => {
    for (const node of nodes) {
      if (node.summary) {
        summaryMap.set(`${node.type}-${node.id}`, node.summary);
      }
      collect(node.children || []);
    }
  };
  collect(portfolioTree || []);

  const apply = (nodes: PropertyTreeNode[]): PropertyTreeNode[] =>
    nodes.map((node) => ({
      ...node,
      summary: summaryMap.get(`${node.type}-${node.id}`),
      children: apply(node.children || []),
    }));

  return apply(tree);
};

type AttentionDataStatus = 'loading' | 'complete' | 'partial' | 'stale' | 'unavailable';

interface AttentionDevice extends PropertyMapDevice {
  scopeId: string;
  scopeName: string;
  scopeType: PropertyScopeType;
}

type AttentionReason = 'offline' | 'low-sanity' | 'sanity-unavailable';
const MAX_ATTENTION_ROWS_PER_GROUP = 10;

interface DeviceSearchMatch {
  device: PropertyMapDevice;
  scope: PropertyMapNode;
  path: PropertyMapNode[];
}

const getAttentionReason = (device: PropertyMapDevice): AttentionReason | undefined => {
  if (device.availability === 'offline') return 'offline';
  if (typeof device.sanity !== 'number') return 'sanity-unavailable';
  if (device.sanity < 90) return 'low-sanity';
  return undefined;
};

const deviceNeedsAttention = (device: PropertyMapDevice) =>
  getAttentionReason(device) !== undefined;

const buildAttentionIndex = (nodes: PropertyMapNode[]) => {
  const byScope = new Map<string, AttentionDevice[]>();
  const visit = (node: PropertyMapNode): AttentionDevice[] => {
    const direct = node.devices.filter(deviceNeedsAttention).map((device) => ({
      ...device,
      scopeId: node.id,
      scopeName: node.name,
      scopeType: node.type,
    }));
    const affected = [...direct, ...node.children.flatMap(visit)];
    byScope.set(`${node.type}-${node.id}`, affected);
    return affected;
  };
  nodes.forEach(visit);
  return byScope;
};

const collectDeviceMatches = (nodes: PropertyMapNode[], query: string): DeviceSearchMatch[] => {
  if (!query) return [];
  const matches: DeviceSearchMatch[] = [];
  const visit = (node: PropertyMapNode, parents: PropertyMapNode[]) => {
    const path = [...parents, node];
    for (const device of node.devices) {
      if (`${device.name || ''} ${device.serialNumber}`.toLowerCase().includes(query)) {
        matches.push({ device, scope: node, path });
      }
    }
    node.children.forEach((child) => visit(child, path));
  };
  nodes.forEach((node) => visit(node, []));
  return matches;
};

const collectCollapsibleKeys = (nodes: PropertyTreeNode[]): Set<string> => {
  const keys = new Set<string>();
  const visit = (items: PropertyTreeNode[]) => items.forEach((node) => {
    if (node.children.length > 0) keys.add(`${node.type}-${node.id}`);
    visit(node.children || []);
  });
  visit(nodes);
  return keys;
};

const filterNodes = (nodes: PropertyTreeNode[], query: string, type: string, deviceScopeKeys: Set<string>): PropertyTreeNode[] => nodes.flatMap((node) => {
  const children = filterNodes(node.children || [], query, type, deviceScopeKeys);
  const devicePathMatch = deviceScopeKeys.has(`${node.type}-${node.id}`);
  const matches = (!query || `${node.name} ${node.id}`.toLowerCase().includes(query))
    && (!type || node.type === type);
  return devicePathMatch || matches || children.length ? [{ ...node, children }] : [];
});

const PortfolioRow: React.FC<{
  node: PropertyTreeNode;
  depth: number;
  selected?: PropertyTreeNode;
  attentionByScope: Map<string, AttentionDevice[]>;
  attentionAvailable: boolean;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  onSelect: (node: PropertyTreeNode) => void;
  onOpen: (node: PropertyTreeNode) => void;
}> = ({ node, depth, selected, attentionByScope, attentionAvailable, expanded, onToggle, onSelect, onOpen }) => {
  const key = `${node.type}-${node.id}`;
  const open = !expanded.has(key);
  const summary = node.summary;
  const attentionCount = attentionAvailable ? (attentionByScope.get(key)?.length || 0) : 0;
  return (
    <>
      <Box id={`property-row-${encodeURIComponent(key)}`} as="tr" bg={selected?.id === node.id && selected.type === node.type ? '#eaf3ff' : '#fff'} borderTop="1px solid" borderColor={themeColors.table.rowBorder} _hover={{ bg: '#f8fbff' }} onClick={() => onSelect(node)} cursor="pointer">
        <Box as="td" px={3} py="10px">
          <Flex align="center" gap={2} pl={`${depth * 28}px`}>
            <Button aria-label={open ? 'Collapse' : 'Expand'} visibility={node.children.length ? 'visible' : 'hidden'} size="xs" minW="20px" w="20px" h="20px" p={0} bg="transparent" color={themeColors.text.primary} _hover={{ bg: '#e2e8f0', color: '#0f172a' }} onClick={(event) => { event.stopPropagation(); onToggle(key); }}>
              <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
            </Button>
            <Box color={node.type === 'property' ? '#2563eb' : depth > 1 ? '#16a34a' : '#0d9488'}><Icon name={node.type === 'property' ? 'building' : 'landmark'} size={21} /></Box>
            <Box><Flex align="center" gap={2}><Text fontSize="12px" fontWeight="700">{node.name}</Text>{attentionCount > 0 && <Text as="span" px={2} py={0.5} borderRadius="full" bg="#fff7ed" color="#c2410c" border="1px solid #fdba74" fontSize="9px" fontWeight="700">Needs attention · {attentionCount}</Text>}</Flex><Text fontSize="10px" color={themeColors.text.muted}>{node.type === 'property' ? 'Property' : depth > 1 ? 'Nested Venue' : 'Venue'} · {node.id}</Text></Box>
          </Flex>
        </Box>
        <Box as="td" px={3} py={3} fontSize="12px" fontWeight="600">{summary?.totalDevices ?? '—'}</Box>
        <Box as="td" px={3} py={3} fontSize="12px">{summary?.onlineDevices ?? '—'}</Box>
        <Box as="td" px={3} py={3} fontSize="12px">{summary?.offlineDevices ?? '—'}</Box>
        <Box as="td" px={3} py={3} fontSize="12px">{summary?.unknownDevices ?? '—'}</Box>
        <Box as="td" px={3} py={3} textAlign="right"><Button size="xs" bg="transparent" onClick={(event) => { event.stopPropagation(); onOpen(node); }} aria-label={`Open ${node.name}`}><Icon name="more" size={17} /></Button></Box>
      </Box>
      {open && node.children.map((child) => <PortfolioRow key={`${child.type}-${child.id}`} node={child} depth={depth + 1} selected={selected} attentionByScope={attentionByScope} attentionAvailable={attentionAvailable} expanded={expanded} onToggle={onToggle} onSelect={onSelect} onOpen={onOpen} />)}
    </>
  );
};

const SelectionPanel: React.FC<{
  node: PropertyTreeNode;
  attentionDevices: AttentionDevice[];
  attentionStatus: AttentionDataStatus;
  attentionIsPartial?: boolean;
  attentionIsStale?: boolean;
  attentionRefreshFailed?: boolean;
  attentionAsOf?: string;
  summaryHelper?: string;
  onRetryAttention?: () => void;
  onClose: () => void;
  onOpen: () => void;
}> = ({
  node,
  attentionDevices,
  attentionStatus,
  attentionIsPartial = attentionStatus === 'partial',
  attentionIsStale = attentionStatus === 'stale',
  attentionRefreshFailed = false,
  attentionAsOf,
  summaryHelper,
  onRetryAttention,
  onClose,
  onOpen,
}) => {
  const navigate = useNavigate();
  const { data: details } = useScopeDetails(node.type, node.id);
  const [tab, setTab] = useState<'overview' | 'scopes' | 'devices' | 'details'>('overview');
  const { data: devices, isLoading: devicesLoading, isError: devicesError, refetch: refetchDevices } = useScopedDevices(
    node.type,
    node.id,
    { pageIndex: 0, pageSize: 25 },
    { enabled: tab === 'devices', refetchInterval: 15_000 }
  );
  const summary = node.summary;
  const childProperties = node.children.filter((child) => child.type === 'property');
  const childVenues = node.children.filter((child) => child.type === 'venue');
  const attentionGroups = useMemo(() => ({
    offline: attentionDevices.filter((device) => getAttentionReason(device) === 'offline'),
    'low-sanity': attentionDevices.filter((device) => getAttentionReason(device) === 'low-sanity'),
    'sanity-unavailable': attentionDevices.filter((device) => getAttentionReason(device) === 'sanity-unavailable'),
  }), [attentionDevices]);
  const openDevices = (reason?: AttentionReason | 'online' | 'unknown') => {
    const params = new URLSearchParams();
    if (reason === 'offline' || reason === 'online' || reason === 'unknown') params.set('availability', reason);
    if (reason === 'low-sanity' || reason === 'sanity-unavailable') params.set('attention', reason);
    navigate(`/properties/${node.type}/${encodeURIComponent(node.id)}/devices${params.size ? `?${params.toString()}` : ''}`);
  };
  const tabs: Array<{ id: typeof tab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'scopes', label: node.type === 'property' ? `Scopes (${node.children.length})` : `Venues (${node.children.length})` },
    { id: 'devices', label: `Devices (${summary?.totalDevices ?? '—'})` },
    { id: 'details', label: 'Details' },
  ];
  return (
    <Box bg="#fff" border="1px solid" borderColor={themeColors.panel.border} borderRadius="10px" overflow="hidden" position={{ xl: 'sticky' }} top="16px">
      <Flex p={4} gap={3} align="center" borderBottom="1px solid" borderColor={themeColors.panel.divider}>
        <Flex w="58px" h="58px" borderRadius="9px" bg="#eaf3ff" color="#2563eb" align="center" justify="center"><Icon name={node.type === 'property' ? 'building' : 'landmark'} size={31} /></Flex>
        <Box flex="1" minW={0}><Text fontSize="18px" fontWeight="750" truncate>{node.name}</Text><Text fontSize="11px" color={themeColors.text.muted}>{node.type === 'property' ? 'Property' : 'Venue'} · {node.id}</Text></Box>
        <Button aria-label="Close details" bg="transparent" size="xs" onClick={onClose}><Icon name="x" size={18} /></Button>
      </Flex>
      <Flex px={3} borderBottom="1px solid" borderColor={themeColors.panel.divider} overflowX="auto">{tabs.map((item) => <Button key={item.id} bg="transparent" border="none" borderRadius={0} borderBottomWidth="3px" borderBottomStyle="solid" borderBottomColor={tab === item.id ? '#2563eb' : 'transparent'} outline="none" boxShadow="none" _focusVisible={{ outline: 'none', boxShadow: 'none' }} color={tab === item.id ? '#2563eb' : themeColors.text.primary} h="42px" px={2} fontSize="10px" onClick={() => setTab(item.id)}>{item.label}</Button>)}</Flex>
      {tab === 'overview' && (
        <>
          {summaryHelper && <Text px={3} pt={3} fontSize="10px" color={themeColors.text.muted}>{summaryHelper}</Text>}
          <SimpleGrid columns={3} gap={2} p={3}>
            {[['Properties', childProperties.length], ['Venues', childVenues.length], ['Devices', summary?.totalDevices], ['Online', summary?.onlineDevices], ['Offline', summary?.offlineDevices], ['Unknown', summary?.unknownDevices]].map(([label, value]) => {
              const deviceFilter = label === 'Devices' ? undefined : String(label).toLowerCase() as AttentionReason | 'online' | 'unknown';
              const isDeviceMetric = ['Devices', 'Online', 'Offline', 'Unknown'].includes(String(label));
              return <Box as={isDeviceMetric ? 'button' : 'div'} key={String(label)} border="1px solid" borderColor={themeColors.panel.border} borderRadius="7px" py={3} textAlign="center" cursor={isDeviceMetric ? 'pointer' : 'default'} _hover={isDeviceMetric ? { borderColor: themeColors.brand.primary, bg: themeColors.brand.accentLight } : undefined} onClick={isDeviceMetric ? () => openDevices(deviceFilter) : undefined}>
                <Text fontSize="15px" fontWeight="700">{value ?? '—'}</Text>
                <Text fontSize="9px" color={themeColors.text.muted}>{label}</Text>
              </Box>;
            })}
          </SimpleGrid>
          <Box mx={4} mb={3} p={3} border="1px solid" borderColor={themeColors.panel.border} borderRadius="7px">
            <Text fontSize="12px" fontWeight="700" mb={2}>Summary</Text>
            <Flex justify="space-between" py={1}><Text fontSize="11px" color={themeColors.text.muted}>Type</Text><Text fontSize="11px">{node.type === 'property' ? 'Property' : 'Venue'}</Text></Flex>
            <Flex justify="space-between" py={1}><Text fontSize="11px" color={themeColors.text.muted}>Online / Offline</Text><Text fontSize="11px">{summary?.onlineDevices ?? '—'} / {summary?.offlineDevices ?? '—'}</Text></Flex>
            <Flex justify="space-between" py={1}><Text fontSize="11px" color={themeColors.text.muted}>Unknown status</Text><Text fontSize="11px">{summary?.unknownDevices ?? '—'}</Text></Flex>
          </Box>
          <Box mx={4} mb={3} border="1px solid" borderColor={attentionStatus === 'unavailable' ? '#fecdd3' : attentionDevices.length > 0 || attentionIsPartial || attentionIsStale ? '#fdba74' : themeColors.panel.border} borderRadius="7px" overflow="hidden">
            <Flex px={3} py={2.5} bg={attentionStatus === 'unavailable' ? '#fff1f2' : attentionDevices.length > 0 || attentionIsPartial || attentionIsStale ? '#fff7ed' : themeColors.canvas.bg} justify="space-between" align="center">
              <Text fontSize="12px" fontWeight="700" color={attentionStatus === 'unavailable' ? '#9f1239' : attentionDevices.length > 0 || attentionIsPartial || attentionIsStale ? '#9a3412' : themeColors.text.primary}>Devices needing attention</Text>
              <Text fontSize="11px" fontWeight="700" color={attentionStatus === 'unavailable' ? '#9f1239' : attentionDevices.length > 0 || attentionIsPartial || attentionIsStale ? '#c2410c' : themeColors.text.muted}>
                {attentionStatus === 'loading' || attentionStatus === 'unavailable' ? '—' : attentionDevices.length}
              </Text>
            </Flex>
            {attentionStatus === 'loading' ? (
              <Flex px={3} py={2.5} align="center" gap={2} borderTop="1px solid" borderColor={themeColors.panel.divider}>
                <Spinner size="xs" />
                <Text fontSize="11px" color={themeColors.text.muted}>Checking affected Devices...</Text>
              </Flex>
            ) : attentionStatus === 'unavailable' ? (
              <Flex px={3} py={2.5} justify="space-between" align="center" gap={2} borderTop="1px solid #fecdd3">
                <Text fontSize="11px" color="#9f1239">Unable to determine affected Devices.</Text>
                {onRetryAttention && <Button size="xs" variant="outline" borderColor="#fda4af" color="#9f1239" onClick={onRetryAttention}>Retry</Button>}
              </Flex>
            ) : (
              <>
                {attentionIsPartial && (
                  <Box px={3} py={2} bg="#fffbeb" borderTop="1px solid #fed7aa">
                    <Text fontSize="11px" color="#9a3412">
                      {attentionDevices.length} affected {attentionDevices.length === 1 ? 'Device' : 'Devices'} identified. Additional Devices may require attention.
                    </Text>
                  </Box>
                )}
                {attentionIsStale && (
                  <Flex px={3} py={2} bg="#fffbeb" borderTop="1px solid #fde68a" justify="space-between" align="center" gap={2}>
                    <Text fontSize="11px" color="#92400e">
                      {attentionRefreshFailed ? 'Refresh failed. ' : ''}
                      {attentionDevices.length} affected {attentionDevices.length === 1 ? 'Device' : 'Devices'} in the last snapshot{attentionAsOf ? ` (${formatTimestamp(attentionAsOf)})` : ''}.
                    </Text>
                    {onRetryAttention && <Button size="xs" variant="outline" borderColor="#fcd34d" color="#92400e" onClick={onRetryAttention}>Retry</Button>}
                  </Flex>
                )}
                {!attentionIsPartial && !attentionIsStale && attentionDevices.length === 0 && (
                  <Box px={3} py={2.5} borderTop="1px solid" borderColor={themeColors.panel.divider}>
                    <Text fontSize="11px" color={themeColors.text.muted}>No Devices needing attention.</Text>
                  </Box>
                )}
                {attentionDevices.length > 0 && (
                  <VStack align="stretch" gap={0} maxH="320px" overflowY="auto">
                    {([
                      ['offline', 'Offline', attentionGroups.offline],
                      ['low-sanity', 'Low sanity', attentionGroups['low-sanity']],
                      ['sanity-unavailable', 'Sanity unavailable', attentionGroups['sanity-unavailable']],
                    ] as Array<[AttentionReason, string, AttentionDevice[]]>).filter(([, , group]) => group.length > 0).map(([reason, label, group]) => <React.Fragment key={reason}>
                      <Flex px={3} py={2} bg="#fffbeb" borderTop="1px solid #fed7aa" align="center" justify="space-between">
                        <Text fontSize="10px" fontWeight="750" color="#9a3412">{label} · {group.length}</Text>
                        <Button size="xs" h="22px" variant="outline" borderColor="#fdba74" color="#9a3412" onClick={() => openDevices(reason)}>View all</Button>
                      </Flex>
                      {group.slice(0, MAX_ATTENTION_ROWS_PER_GROUP).map((device) => (
                      <Flex key={`${device.scopeType}-${device.scopeId}-${device.serialNumber}`} px={3} py={2.5} borderTop="1px solid #fed7aa" align="center" gap={2} cursor="pointer" _hover={{ bg: '#fffaf5' }} onClick={() => navigate(`/devices?serial=${encodeURIComponent(device.serialNumber)}`)}>
                        <Box flex="1" minW={0}>
                          <Text fontSize="11px" fontWeight="700" truncate>{device.name || device.serialNumber}</Text>
                          {device.name && <Text fontSize="9px" color={themeColors.text.muted} truncate>{device.serialNumber}</Text>}
                          <Text fontSize="9px" color={themeColors.text.muted} truncate>{device.scopeName} · {device.scopeType === 'property' ? 'Property' : 'Venue'}</Text>
                        </Box>
                        <Flex gap={1.5} align="center" flexShrink={0}>
                          {device.availability === 'offline' && <Text px={2} py={0.5} borderRadius="md" bg="#fef2f2" color="#dc2626" border="1px solid #fee2e2" fontSize="10px" fontWeight="700">Offline</Text>}
                          {device.availability === 'unknown' && <Text px={2} py={0.5} borderRadius="md" bg="#f8fafc" color="#475569" border="1px solid #cbd5e1" fontSize="10px" fontWeight="700">Status unknown</Text>}
                          {typeof device.sanity === 'number' && device.sanity < 90 && <DeviceHealthBadge sanity={device.sanity} connected={device.availability === 'online'} size="sm" />}
                          {typeof device.sanity !== 'number' && <Text px={2} py={0.5} borderRadius="md" bg="#f8fafc" color="#475569" border="1px solid #cbd5e1" fontSize="10px" fontWeight="700">Sanity unavailable</Text>}
                          <Icon name="chevronRight" size={14} color={themeColors.text.muted} />
                        </Flex>
                      </Flex>
                      ))}
                      {group.length > MAX_ATTENTION_ROWS_PER_GROUP && (
                        <Button
                          size="xs"
                          borderRadius={0}
                          borderTop="1px solid #fed7aa"
                          variant="ghost"
                          color="#9a3412"
                          onClick={() => openDevices(reason)}
                        >
                          View {group.length - MAX_ATTENTION_ROWS_PER_GROUP} more
                        </Button>
                      )}
                    </React.Fragment>)}
                  </VStack>
                )}
              </>
            )}
          </Box>
        </>
      )}
      {tab === 'scopes' && (
        <Box p={3}>
          {node.children.length === 0 ? (
            <Text py={10} textAlign="center" fontSize="11px" color={themeColors.text.muted}>No direct child scopes.</Text>
          ) : (
            <VStack align="stretch" gap={1.5}>
              {node.children.map((child) => (
                <Flex
                  key={`${child.type}-${child.id}`}
                  py={2}
                  px={2.5}
                  borderRadius="7px"
                  border="1px solid"
                  borderColor={themeColors.panel.border}
                  align="center"
                  gap={2}
                  cursor="pointer"
                  transition="all 0.15s ease"
                  _hover={{ bg: themeColors.brand.accentLight, borderColor: themeColors.brand.primary }}
                  onClick={() => navigate(`/properties/${child.type}/${encodeURIComponent(child.id)}/overview`)}
                >
                  <Icon name={child.type === 'property' ? 'building' : 'landmark'} size={16} />
                  <Box flex="1" minW={0}>
                    <Text fontSize="11px" fontWeight="750" truncate>{child.name}</Text>
                    <Text fontSize="9px" color={themeColors.text.muted} truncate>
                      {child.type === 'property' ? 'Property' : 'Venue'} · {child.summary?.totalDevices ?? '—'} Devices
                    </Text>
                  </Box>
                  <Text fontSize="10px" color={themeColors.text.muted}>{child.summary?.onlineDevices ?? '—'} online · {child.summary?.offlineDevices ?? '—'} offline</Text>
                  <Icon name="chevronRight" size={15} color={themeColors.text.muted} />
                </Flex>
              ))}
            </VStack>
          )}
        </Box>
      )}
      {tab === 'devices' && (
        <Box p={3}>
          {devicesLoading ? (
            <Flex py={12} justify="center"><Spinner size="sm" /></Flex>
          ) : devicesError ? (
            <VStack py={10}>
              <Text fontSize="11px" fontWeight="700">Device inventory is unavailable.</Text>
              <Button size="xs" variant="outline" onClick={() => refetchDevices()}>Retry</Button>
            </VStack>
          ) : !devices?.devices.length ? (
            <Box py={10} textAlign="center">
              <Text fontSize="11px" color={themeColors.text.muted}>No Devices in this scope.</Text>
            </Box>
          ) : (
            <VStack align="stretch" gap={1.5}>
              <Text fontSize="10px" color={themeColors.text.muted} mb={1}>
                {devices.devices.length} {devices.devices.length === 1 ? 'device' : 'devices'} in scope · Click to open device
              </Text>
              {devices.devices.map((device) => (
                <Flex
                  key={device.serialNumber}
                  py={2.5}
                  px={3}
                  borderRadius="7px"
                  border="1px solid"
                  borderColor={themeColors.panel.border}
                  justify="space-between"
                  align="center"
                  gap={3}
                  cursor="pointer"
                  transition="all 0.15s ease"
                  _hover={{ bg: themeColors.brand.accentLight, borderColor: themeColors.brand.primary }}
                  onClick={() => navigate(`/devices?serial=${encodeURIComponent(device.serialNumber)}`)}
                  role="button"
                  aria-label={`Open device ${device.name || device.serialNumber}`}
                >
                  <Box flex="1" minW={0}>
                    <Flex align="center" gap={2} mb={0.5}>
                      <Text fontSize="12px" fontWeight="700" truncate color={themeColors.text.primary}>
                        {device.name || device.serialNumber}
                      </Text>
                    </Flex>
                    <Text fontSize="10px" color={themeColors.text.muted} truncate>
                      {device.serialNumber} · {device.venueName || device.entityName || 'Direct assignment'}
                    </Text>
                  </Box>
                  <Flex align="center" gap={3} flexShrink={0}>
                    <AvailabilityDot state={device.availability} />
                    <Icon name="chevronRight" size={16} color={themeColors.text.muted} />
                  </Flex>
                </Flex>
              ))}

              <Button
                mt={2}
                w="100%"
                size="xs"
                variant="outline"
                onClick={() => navigate(`/properties/${node.type}/${encodeURIComponent(node.id)}/devices`)}
              >
                Open Scope Devices Tab
              </Button>
            </VStack>
          )}
        </Box>
      )}
      {tab === 'details' && <Box p={4}><Flex justify="space-between" py={1}><Text fontSize="11px" color={themeColors.text.muted}>Type</Text><Text fontSize="11px">{node.type === 'property' ? 'Property' : 'Venue'}</Text></Flex><Flex justify="space-between" py={1}><Text fontSize="11px" color={themeColors.text.muted}>ID</Text><Text fontSize="10px" maxW="65%" textAlign="right" overflowWrap="anywhere">{node.id}</Text></Flex><Flex justify="space-between" py={1}><Text fontSize="11px" color={themeColors.text.muted}>Parent</Text><Text fontSize="10px">{details?.parent || details?.entity || '—'}</Text></Flex><Flex justify="space-between" py={1}><Text fontSize="11px" color={themeColors.text.muted}>Location</Text><Text fontSize="10px">{details?.location || '—'}</Text></Flex><Flex justify="space-between" py={1}><Text fontSize="11px" color={themeColors.text.muted}>Created</Text><Text fontSize="10px">{formatTimestamp(details?.created)}</Text></Flex><Flex justify="space-between" py={1}><Text fontSize="11px" color={themeColors.text.muted}>Last updated</Text><Text fontSize="10px">{formatTimestamp(details?.modified)}</Text></Flex><Box mt={3}><Text fontSize="10px" color={themeColors.text.muted}>Description</Text><Text fontSize="11px" mt={1}>{details?.description || 'Not provided'}</Text></Box></Box>}
      <Box px={4} pb={4}><Button w="100%" bg={themeColors.brand.primary} color="#fff" size="sm" onClick={onOpen}>Open {node.type === 'property' ? 'Property' : 'Venue'}</Button></Box>
    </Box>
  );
};

export const PropertyPortfolio: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: treeNodes = [], isLoading: treeLoading, isError: treeError, error: treeErrorObj, refetch: refetchTree } = usePropertyTree();
  const { data: rawPortfolio, isLoading: portfolioLoading, isError: portfolioError, error: portfolioErrorObj, refetch: refetchPortfolio } = usePropertyPortfolio(!treeLoading && !treeError);
  const { data: propertyMap, isLoading: mapLoading, isError: mapError, error: mapErrorObj, refetch: refetchMap } = usePropertyMap(!treeLoading && !treeError);
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [selected, setSelected] = useState<PropertyTreeNode>();
  const [panelOpen, setPanelOpen] = useState(true);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [createTarget, setCreateTarget] = useState<PropertyTreeNode>();
  const [viewMode, setViewMode] = useState<'tree' | 'map'>('tree');

  const portfolioAuthError = portfolioError && isAuthorizationError(portfolioErrorObj);
  const portfolioQuality = rawPortfolio?.dataQuality;
  const portfolioUnavailable =
    portfolioAuthError ||
    (portfolioError && !rawPortfolio) ||
    portfolioQuality?.state === 'unavailable';
  const portfolioRefreshFailed = portfolioError && Boolean(rawPortfolio) && !portfolioUnavailable;
  const portfolioIsStale =
    !portfolioUnavailable &&
    (portfolioRefreshFailed || portfolioQuality?.state === 'stale');
  const portfolioIsPartial =
    !portfolioUnavailable &&
    (portfolioQuality?.state === 'partial' || Boolean(portfolioQuality?.partial));
  const portfolioAsOf = portfolioQuality?.asOf || portfolioQuality?.generatedAt;
  const portfolio = portfolioUnavailable ? undefined : rawPortfolio;
  // MDU fails closed when OWPROV inventory cannot be resolved. Partial
  // successful responses describe OWGW status gaps, so inventory totals can
  // remain usable while availability retains its partial warning.
  const portfolioInventoryUsable = Boolean(portfolio) && isInventoryAuthoritative(portfolioQuality);
  const portfolioMetricHelper = portfolioUnavailable
    ? 'Unavailable'
    : portfolioIsStale
    ? 'Last known'
    : portfolioIsPartial
    ? 'Partial data'
    : portfolioLoading
    ? 'Loading'
    : undefined;

  // The hierarchy endpoint is the structural source of truth. Portfolio data
  // can enrich matching nodes with operational summaries but must never
  // replace the independently loaded authorized tree.
  const nodes = useMemo(
    () => mergeTreeWithSummaries(treeNodes, portfolioInventoryUsable ? portfolio?.nodes : undefined),
    [treeNodes, portfolioInventoryUsable, portfolio?.nodes]
  );
  const mapQuality = propertyMap?.dataQuality;
  const mapAuthError = mapError && isAuthorizationError(mapErrorObj);
  const mapHasRetainedData = Boolean(propertyMap) && !mapAuthError && mapQuality?.state !== 'unavailable';
  const mapUnavailable =
    (mapError && !mapHasRetainedData) ||
    mapQuality?.state === 'unavailable';
  const mapRefreshFailed = mapError && mapHasRetainedData;
  const mapIsStale = mapRefreshFailed || mapQuality?.state === 'stale';
  const mapInventoryAuthoritative =
    !mapUnavailable && Boolean(propertyMap) && isInventoryAuthoritative(mapQuality);
  const mapSearchPartial =
    !mapUnavailable && Boolean(propertyMap) && !mapInventoryAuthoritative;
  const attentionIsPartial = !mapUnavailable && (
    mapSearchPartial ||
    mapQuality?.state === 'partial' ||
    portfolio?.dataQuality?.state === 'partial'
  );
  const attentionIsStale = !mapUnavailable && (mapIsStale || portfolio?.dataQuality?.state === 'stale');
  const attentionStatus: AttentionDataStatus = mapLoading && !propertyMap
    ? 'loading'
    : mapUnavailable
    ? 'unavailable'
    : attentionIsPartial
    ? 'partial'
    : attentionIsStale
    ? 'stale'
    : 'complete';
  const attentionAvailable = !(mapLoading && !propertyMap) && !mapUnavailable;
  const attentionAsOf = mapQuality?.asOf || mapQuality?.generatedAt || portfolio?.dataQuality?.asOf || portfolio?.dataQuality?.generatedAt;
  const attentionByScope = useMemo(
    () => (mapHasRetainedData ? buildAttentionIndex(propertyMap?.nodes || []) : new Map<string, AttentionDevice[]>()),
    [mapHasRetainedData, propertyMap?.nodes]
  );
  const normalizedQuery = query.trim().toLowerCase();
  const deviceMatches = useMemo(() => (
    mapUnavailable || !mapHasRetainedData ? [] : collectDeviceMatches(propertyMap?.nodes || [], normalizedQuery)
  ), [mapUnavailable, mapHasRetainedData, propertyMap?.nodes, normalizedQuery]);
  const deviceScopeKeys = useMemo(() => {
    const keys = new Set<string>();
    deviceMatches.forEach((match) => match.path.forEach((scope) => keys.add(`${scope.type}-${scope.id}`)));
    return keys;
  }, [deviceMatches]);
  const collapsibleKeys = useMemo(() => collectCollapsibleKeys(nodes), [nodes]);
  const allCollapsed = collapsibleKeys.size > 0 && [...collapsibleKeys].every((key) => expanded.has(key));

  const structuralCounts = useMemo(() => countScopes(treeNodes), [treeNodes]);
  // Never replace an explicitly selected scope with the first hierarchy node.
  // A disappearing selection must become unavailable rather than silently
  // changing the target of an in-progress action.
  const currentSelected = selected ? findTreeNode(nodes, selected.type, selected.id) : nodes[0];
  const createTargetAvailable = Boolean(createTarget && findTreeNode(nodes, createTarget.type, createTarget.id));
  const panelSelection = panelOpen ? currentSelected : undefined;
  const visible = useMemo(() => filterNodes(nodes, normalizedQuery, type, deviceScopeKeys), [nodes, normalizedQuery, type, deviceScopeKeys]);
  const effectiveCollapsed = normalizedQuery ? new Set<string>() : expanded;
  const openNode = (node: PropertyTreeNode) => navigate(`/properties/${node.type}/${encodeURIComponent(node.id)}/overview`);

  useEffect(() => {
    if (viewMode !== 'tree' || !selected) return;
    const row = document.getElementById(`property-row-${encodeURIComponent(`${selected.type}-${selected.id}`)}`);
    row?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [selected, viewMode]);

  const handleRefresh = () => {
    refetchTree();
    refetchPortfolio();
    refetchMap();
    if (currentSelected) {
      void queryClient.invalidateQueries({
        queryKey: ['scope-devices', currentSelected.type, currentSelected.id],
        refetchType: 'active',
      });
    }
  };

  const isInitialLoading = treeLoading && nodes.length === 0;
  const hasFatalError = treeError && nodes.length === 0;

  return <Box>
    <Text fontSize="11px" color={themeColors.text.muted} mb={1}>Properties&nbsp;&nbsp;/&nbsp;&nbsp;All Scopes</Text>
    <Header
      title="Properties"
      subtitle="Explore Properties, Venues, nested Venues, and Devices in a hierarchical view."
      onRefresh={handleRefresh}
      primaryAction={{ label: 'Create', onClick: () => currentSelected && setCreateTarget({ ...currentSelected }) }}
    />
    {isInitialLoading ? <Flex minH="430px" align="center" justify="center"><Spinner /></Flex> : hasFatalError ? <VStack minH="430px" justify="center"><Icon name="alertTriangle" size={30} /><Text fontWeight="700">Could not load Properties</Text><Text fontSize="11px">{treeErrorObj instanceof Error ? treeErrorObj.message : 'Hierarchy unavailable'}</Text><Button onClick={handleRefresh}>Retry</Button></VStack> : <>
      {portfolioUnavailable && nodes.length > 0 && (
        <Flex mb={3} p={3} bg="#fff1f2" border="1px solid" borderColor="#fecdd3" borderRadius="7px" justify="space-between" align="center">
          <Flex gap={2} align="center">
            <Icon name="alertTriangle" size={17} color="#e11d48" />
            <Text fontSize="11px" color="#9f1239">Operational information is unavailable. Property hierarchy remains accessible.</Text>
          </Flex>
          <Button size="xs" variant="outline" onClick={() => refetchPortfolio()}>Retry Status</Button>
        </Flex>
      )}
      {portfolioIsStale && (
        <Flex mb={3} p={3} bg="#fffbeb" border="1px solid" borderColor="#fde68a" borderRadius="7px" justify="space-between" align="center" gap={2}>
          <Flex gap={2} align="center">
            <Icon name="alertTriangle" size={17} color="#d97706" />
            <Text fontSize="11px" color="#92400e">
              {portfolioRefreshFailed ? 'Refresh failed. ' : ''}
              Showing the last known operational snapshot{portfolioAsOf ? ` (${formatTimestamp(portfolioAsOf)})` : ''}. Status may be outdated.
            </Text>
          </Flex>
          <Button size="xs" variant="outline" borderColor="#fcd34d" color="#92400e" onClick={() => refetchPortfolio()}>Retry Status</Button>
        </Flex>
      )}
      {portfolioIsPartial && (
        <Flex mb={3} p={3} bg={themeColors.status.pending.bg} border="1px solid" borderColor={themeColors.status.pending.border} borderRadius="7px" gap={2}>
          <Icon name="alertTriangle" size={17} color={themeColors.status.pending.text} />
          <Text fontSize="11px">Some live status batches or inventory records are unavailable. Unknown Devices are not counted as Offline.</Text>
        </Flex>
      )}
      <SimpleGrid columns={{ base: 1, sm: 2, xl: 7 }} gap={3} mb={4}>
        <PropertyMetricCard label="Properties" value={structuralCounts.properties.toLocaleString()} icon="building" />
        <PropertyMetricCard label="Total Venues" value={structuralCounts.venues.toLocaleString()} icon="landmark" tone="#0d9488" />
        <PropertyMetricCard label="Nested Venues" value={structuralCounts.nested.toLocaleString()} icon="layers" tone="#0284c7" />
        <PropertyMetricCard
          label="Total Devices"
          value={portfolio?.summary?.totalDevices != null && portfolioInventoryUsable ? portfolio.summary.totalDevices.toLocaleString() : '—'}
          helper={portfolioMetricHelper}
          icon="device"
          tone="#4f46e5"
        />
        <PropertyMetricCard label="Online" value={portfolio?.summary?.onlineDevices?.toLocaleString() ?? '—'} helper={portfolioMetricHelper} icon="wifi" tone="#16a34a" />
        <PropertyMetricCard label="Offline" value={portfolio?.summary?.offlineDevices?.toLocaleString() ?? '—'} helper={portfolioMetricHelper} icon="power" tone="#dc2626" />
        <PropertyMetricCard label="Unknown" value={portfolio?.summary?.unknownDevices?.toLocaleString() ?? '—'} helper={portfolioMetricHelper} icon="info" tone="#64748b" />
      </SimpleGrid>
      <Flex gap={2} mb={normalizedQuery ? 2 : 4} flexWrap="wrap" align="center">
        <Flex flex="1" minW="260px" position="relative" align="center"><Box position="absolute" left="11px"><Icon name="search" size={16} /></Box><Input h="40px" pl="36px" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search scope name, ID, Device name, or serial" bg="#fff" /></Flex>
        <chakra.select value={type} onChange={(event) => setType(event.target.value)} h="40px" px={3} bg="#fff" border="1px solid" borderColor={themeColors.input.border} borderRadius="5px"><option value="">Type: All</option><option value="property">Property</option><option value="venue">Venue</option></chakra.select>
        <Flex ml={{ base: 0, xl: 'auto' }} border="1px solid" borderColor={themeColors.input.border} borderRadius="7px" overflow="hidden" bg="#fff"><Button aria-label="Hierarchy view" minW="46px" h="38px" borderRadius={0} bg={viewMode === 'tree' ? '#1267e5' : '#fff'} color={viewMode === 'tree' ? '#fff' : themeColors.text.primary} onClick={() => setViewMode('tree')}><Icon name="network" size={18} /></Button><Button aria-label="Map view" minW="46px" h="38px" borderRadius={0} bg={viewMode === 'map' ? '#1267e5' : '#fff'} color={viewMode === 'map' ? '#fff' : themeColors.text.primary} onClick={() => setViewMode('map')}><Icon name="globe" size={18} /></Button></Flex>
      </Flex>
      {normalizedQuery && <Box mb={4} border="1px solid" borderColor={mapUnavailable ? '#fecdd3' : (mapSearchPartial || mapIsStale) && !mapLoading ? '#fdba74' : themeColors.panel.border} borderRadius="8px" bg="#fff" overflow="hidden">
        <Flex px={3} py={2} bg={mapUnavailable ? '#fff1f2' : (mapSearchPartial || mapIsStale) && !mapLoading ? '#fff7ed' : themeColors.canvas.bg} justify="space-between" align="center">
          <Text fontSize="11px" fontWeight="700" color={mapUnavailable ? '#9f1239' : themeColors.text.primary}>
            {mapLoading && !propertyMap
              ? 'Loading searchable Device inventory'
              : mapUnavailable
              ? 'Device search is temporarily unavailable'
              : mapSearchPartial
              ? (deviceMatches.length > 0 ? `${deviceMatches.length} ${deviceMatches.length === 1 ? 'match' : 'matches'} in loaded Devices` : 'Matching Devices')
              : mapIsStale
              ? (deviceMatches.length > 0 ? `${deviceMatches.length} ${deviceMatches.length === 1 ? 'match' : 'matches'} in last snapshot` : 'Matching Devices (last snapshot)')
              : 'Matching Devices'}
          </Text>
          <Text fontSize="10px" color={themeColors.text.muted}>
            {(mapLoading && !propertyMap) || mapUnavailable ? '—' : deviceMatches.length}
          </Text>
        </Flex>
        {mapLoading && !propertyMap ? (
          <Flex px={3} py={2.5} align="center" gap={2} borderTop="1px solid" borderColor={themeColors.table.rowBorder}>
            <Spinner size="xs" />
            <Text fontSize="11px" color={themeColors.text.muted}>Loading searchable Device inventory...</Text>
          </Flex>
        ) : mapUnavailable ? (
          <Flex px={3} py={2.5} justify="space-between" align="center" gap={2} borderTop="1px solid #fecdd3">
            <Text fontSize="11px" color="#9f1239">Device search is temporarily unavailable. Property and Venue name search remains active.</Text>
            {mapError && <Button size="xs" variant="outline" borderColor="#fda4af" color="#9f1239" onClick={() => refetchMap()}>Retry</Button>}
          </Flex>
        ) : (
          <>
            {mapIsStale && (
              <Flex px={3} py={1.5} bg="#fffbeb" borderTop="1px solid #fde68a" justify="space-between" align="center" gap={2}>
                <Text fontSize="10px" color="#92400e">
                  {mapRefreshFailed ? 'Refresh failed. ' : ''}
                  Searching Device inventory from the last available snapshot{attentionAsOf ? ` (${formatTimestamp(attentionAsOf)})` : ''}. Results may be outdated.
                </Text>
                {mapError && <Button size="xs" variant="outline" borderColor="#fcd34d" color="#92400e" onClick={() => refetchMap()}>Retry</Button>}
              </Flex>
            )}
            {deviceMatches.length === 0 ? (
              <Box px={3} py={2.5} borderTop="1px solid" borderColor={mapSearchPartial ? '#fed7aa' : themeColors.table.rowBorder} bg={mapSearchPartial ? '#fffbeb' : undefined}>
                <Text fontSize="11px" color={mapSearchPartial ? '#9a3412' : themeColors.text.muted}>
                  {mapSearchPartial
                    ? 'No matches in loaded Devices. Results may be incomplete.'
                    : mapIsStale
                    ? 'No matching Devices in the last snapshot.'
                    : 'No matching Devices'}
                </Text>
              </Box>
            ) : (
              <>
                {mapSearchPartial && (
                  <Box px={3} py={1.5} bg="#fffbeb" borderTop="1px solid #fed7aa">
                    <Text fontSize="10px" color="#9a3412">Loaded Device inventory is partial. Additional matching Devices may exist.</Text>
                  </Box>
                )}
                <VStack align="stretch" gap={0} maxH="210px" overflowY="auto">
                  {deviceMatches.map(({ device, path, scope }) => <Flex key={`${scope.type}-${scope.id}-${device.serialNumber}`} px={3} py={2.5} borderTop="1px solid" borderColor={themeColors.table.rowBorder} align="center" gap={3} cursor="pointer" _hover={{ bg: themeColors.brand.accentLight }} onClick={() => navigate(`/devices?serial=${encodeURIComponent(device.serialNumber)}`)}>
                    <Icon name="device" size={17} color="#4f46e5" />
                    <Box flex="1" minW={0}><Text fontSize="11px" fontWeight="700" truncate>{device.name || device.serialNumber}</Text><Text fontSize="9px" color={themeColors.text.muted} truncate>{device.name ? `${device.serialNumber} · ` : ''}{path.map((entry) => entry.name).join(' / ')}</Text></Box>
                    <AvailabilityDot state={device.availability} />
                    <Icon name="chevronRight" size={14} color={themeColors.text.muted} />
                  </Flex>)}
                </VStack>
              </>
            )}
          </>
        )}
      </Box>}
      {viewMode === 'tree' ? <SimpleGrid columns={{ base: 1, xl: panelSelection ? 3 : 1 }} gap={4} alignItems="start">
        <Box gridColumn={{ xl: panelSelection ? 'span 2' : 'span 1' }} border="1px solid" borderColor={themeColors.panel.border} borderRadius="10px" overflow="hidden" bg="#fff">
          <Box overflowX="auto"><Box as="table" w="100%" minW="720px" borderCollapse="collapse"><Box as="thead" bg={themeColors.canvas.bg}><Box as="tr">{['Scope / Name', 'Devices', 'Online', 'Offline', 'Unknown', ''].map((label) => <Box as="th" key={label} px={3} py={label === 'Scope / Name' ? 1.5 : 3} textAlign="left" fontSize="10px" color={themeColors.text.muted}>{label === 'Scope / Name' ? <Flex align="center" gap={2}><Button aria-label={allCollapsed ? 'Expand all scopes' : 'Collapse all scopes'} title={normalizedQuery ? 'Clear search to change expansion' : allCollapsed ? 'Expand all scopes' : 'Collapse all scopes'} size="xs" minW="28px" w="28px" h="28px" p={0} variant="outline" disabled={Boolean(normalizedQuery) || collapsibleKeys.size === 0} onClick={() => setExpanded(allCollapsed ? new Set() : new Set(collapsibleKeys))}><Box transform={allCollapsed ? 'rotate(90deg)' : 'rotate(-90deg)'} transition="transform 0.15s ease"><Icon name="chevronsRight" size={14} /></Box></Button><Text as="span" fontSize="10px">{label}</Text></Flex> : label}</Box>)}</Box></Box><Box as="tbody">{visible.map((node) => <PortfolioRow key={`${node.type}-${node.id}`} node={node} depth={0} selected={currentSelected} attentionByScope={attentionByScope} attentionAvailable={attentionAvailable} expanded={effectiveCollapsed} onToggle={(key) => setExpanded((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; })} onSelect={(node) => { setSelected(node); setPanelOpen(true); }} onOpen={openNode} />)}</Box></Box></Box>
          {visible.length === 0 && <Text py={12} textAlign="center" fontSize="12px" color={themeColors.text.muted}>No matching scopes.</Text>}
        </Box>
        {panelSelection && <SelectionPanel key={`${panelSelection.type}-${panelSelection.id}`} node={panelSelection} attentionDevices={attentionAvailable ? (attentionByScope.get(`${panelSelection.type}-${panelSelection.id}`) || []) : []} attentionStatus={attentionStatus} attentionIsPartial={attentionIsPartial} attentionIsStale={attentionIsStale} attentionRefreshFailed={mapRefreshFailed} attentionAsOf={attentionAsOf} summaryHelper={portfolioMetricHelper} onRetryAttention={mapError ? () => refetchMap() : undefined} onClose={() => setPanelOpen(false)} onOpen={() => openNode(panelSelection)} />}
      </SimpleGrid> : <SimpleGrid columns={{ base: 1, xl: panelSelection ? 3 : 1 }} gap={4} alignItems="start">
        <Box gridColumn={{ xl: panelSelection ? 'span 2' : 'span 1' }} borderRadius="10px" overflow="hidden">
          <PropertyTreeMap
            nodes={nodes}
            portfolioTotalDevices={portfolio?.summary?.totalDevices ?? null}
            portfolioDataQuality={portfolio?.dataQuality}
            portfolioError={portfolioUnavailable || portfolioRefreshFailed}
            selected={currentSelected}
            onSelect={(node) => {
              setSelected(node);
              setPanelOpen(true);
            }}
            onOpen={openNode}
          />
        </Box>
        {panelSelection && <SelectionPanel key={`${panelSelection.type}-${panelSelection.id}-map`} node={panelSelection} attentionDevices={attentionAvailable ? (attentionByScope.get(`${panelSelection.type}-${panelSelection.id}`) || []) : []} attentionStatus={attentionStatus} attentionIsPartial={attentionIsPartial} attentionIsStale={attentionIsStale} attentionRefreshFailed={mapRefreshFailed} attentionAsOf={attentionAsOf} summaryHelper={portfolioMetricHelper} onRetryAttention={mapError ? () => refetchMap() : undefined} onClose={() => setPanelOpen(false)} onOpen={() => openNode(panelSelection)} />}
      </SimpleGrid>}
    </>}
    {createTarget && <ScopeEditorModal selected={createTarget} parentAvailable={createTargetAvailable} onClose={() => setCreateTarget(undefined)} onCreated={(createdType: PropertyScopeType, id: string) => { setCreateTarget(undefined); navigate(`/properties/${createdType}/${encodeURIComponent(id)}/details`); }} />}
  </Box>;
};
