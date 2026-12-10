import React from 'react';
import { Box, Button, Flex, Spinner, Text } from '@chakra-ui/react';
import { Icon } from '@/components/icons/Icon';
import { themeColors } from '@/theme';
import type { DashboardAttentionItem, DashboardDataQuality, DashboardIssue, DashboardSummaryResponse } from '@/api';

const chipStyles: Record<string, { bg: string; color: string; label: string }> = {
  offline: { bg: '#fee2e2', color: '#b91c1c', label: 'Offline' },
  unknown: { bg: '#e2e8f0', color: '#475569', label: 'Unknown' },
};

export const AttentionLocations: React.FC<{
  attention?: DashboardSummaryResponse['attention'];
  dataQuality?: DashboardDataQuality;
  issue: DashboardIssue;
  loading: boolean;
  error: boolean;
  onPage: (page: number) => void;
  onInvestigate: (item: DashboardAttentionItem) => void;
}> = ({ attention, dataQuality, issue, loading, error, onPage, onInvestigate }) => {
  const { items, totalCount, pageIndex, totalPages } = attention ?? { items: [], totalCount: 0, pageIndex: 0, totalPages: 0 };
  const unavailable = dataQuality?.state === 'unavailable' || dataQuality?.inventoryAuthoritative === false;
  const stale = dataQuality?.state === 'stale';
  const incomplete = dataQuality?.state === 'partial' || dataQuality?.partial === true ||
    (issue === 'offline' && (dataQuality?.unknownDeviceCount ?? 0) > 0);
  const warning = unavailable ? 'Unable to establish current attention results.' : [
    stale ? 'Attention results are stale.' : '',
    incomplete ? 'Attention results may be incomplete.' : '',
  ].filter(Boolean).join(' ');

  return (
    <Box bg="#fff" border="1px solid" borderColor={themeColors.panel.border} borderRadius="10px" overflow="hidden">
      <Flex px={4} py={3} align="center" justify="space-between" borderBottom="1px solid" borderColor={themeColors.panel.divider}>
        <Box>
          <Flex align="center" gap={2}>
            <Text fontSize="16px" fontWeight="700">Locations Requiring Attention</Text>
            {attention && !unavailable && (
              <Box bg={warning ? '#fef3c7' : '#ef4444'} color={warning ? '#92400e' : '#fff'} borderRadius="10px" px={2} fontSize="10px" fontWeight="700">
                {totalCount}{warning ? ' reported' : ''}
              </Box>
            )}
          </Flex>
          <Text fontSize="11px" color={themeColors.text.muted}>Direct authorized assignments with current operational issues.</Text>
        </Box>
        {loading && <Spinner size="sm" />}
      </Flex>
      {!attention ? (
        <Flex minH="190px" align="center" justify="center"><Text fontSize="13px" role="status">{error ? 'Attention results could not be loaded. Retry using Refresh.' : 'Loading attention results…'}</Text></Flex>
      ) : items.length === 0 ? (
        <Flex minH="190px" align="center" justify="center" direction="column" textAlign="center" gap={2} px={4} role="status">
          <Icon name={warning ? 'alertTriangle' : 'check'} size={25} color={warning ? '#92400e' : '#16a34a'} />
          <Text fontSize="13px" fontWeight="600">
            {unavailable ? 'Attention results unavailable' : warning ? 'No reported matching locations' : 'No locations match the active issue filter'}
          </Text>
          {warning && <Text fontSize="11px" color="#92400e">{warning}</Text>}
        </Flex>
      ) : (
        <Box overflowX="auto">
          {warning && <Text px={4} py={2} fontSize="11px" color="#92400e" role="status">{warning}</Text>}
          <Box as="table" width="100%" minW="680px" borderCollapse="collapse">
            <Box as="thead" bg="#f8fafc"><Box as="tr">{['Location', 'Issues', 'Affected', 'Action'].map((header) => <Box as="th" key={header} px={4} py={2} textAlign="left" fontSize="10px" color={themeColors.text.secondary}>{header}</Box>)}</Box></Box>
            <Box as="tbody">
              {items.map((item) => {
                const issueChips = [
                  item.offlineDevices > 0 && ['offline', item.offlineDevices],
                  item.unknownDevices > 0 && ['unknown', item.unknownDevices],
                ].filter(Boolean) as Array<[string, number]>;
                return <Box as="tr" key={`${item.scopeType}-${item.scopeId}`} borderTop="1px solid" borderColor={themeColors.table.rowBorder}>
                  <Box as="td" px={4} py={3}><Text fontSize="12px" fontWeight="700">{item.name}</Text><Text fontSize="10px" color={themeColors.text.muted}>{item.visiblePath.slice(0, -1).join(' / ') || (item.scopeType === 'property' ? 'Property' : 'Venue')}</Text></Box>
                  <Box as="td" px={4} py={3}><Flex gap={1} wrap="wrap">{issueChips.map(([key, count]) => <Box key={key} px={2} py="3px" borderRadius="7px" bg={chipStyles[key].bg} color={chipStyles[key].color} fontSize="10px" fontWeight="600">{chipStyles[key].label} · {count}</Box>)}</Flex></Box>
                  <Box as="td" px={4} py={3} fontSize="12px" fontWeight="650">{item.affectedDevices} / {item.totalDevices}</Box>
                  <Box as="td" px={4} py={3}><Button size="xs" variant="outline" color={themeColors.brand.accent} borderColor={themeColors.brand.accentBorder} onClick={() => onInvestigate(item)}>Investigate</Button></Box>
                </Box>;
              })}
            </Box>
          </Box>
        </Box>
      )}
      {totalCount > 0 && <Flex px={4} py={3} justify="flex-end" align="center" gap={2} borderTop="1px solid" borderColor={themeColors.panel.divider}><Button size="xs" variant="outline" aria-label="Previous attention page" disabled={pageIndex === 0} onClick={() => onPage(pageIndex - 1)}><Icon name="chevronLeft" size={14} /></Button><Text fontSize="11px">Page {pageIndex + 1} of {totalPages}</Text><Button size="xs" variant="outline" aria-label="Next attention page" disabled={pageIndex + 1 >= totalPages} onClick={() => onPage(pageIndex + 1)}><Icon name="chevronRight" size={14} /></Button></Flex>}
    </Box>
  );
};
