import React from 'react';
import { Box, Button, Flex, Text } from '@chakra-ui/react';
import type { DashboardBusiestLocationItem } from '@/api';
import { Icon } from '@/components/icons/Icon';
import { themeColors } from '@/theme';
import { paginationQualityMessage, type PaginationQuality } from '../dashboardState';

const BAND_COLORS = {
  g2: '#0284c7',
  g5: '#16a34a',
  g6: '#7c3aed',
} as const;

export const BusiestLocations: React.FC<{
  items: DashboardBusiestLocationItem[];
  totalCount: number;
  remaining: number;
  unavailable: boolean;
  expandedRefreshedAt?: string | null;
  quality: PaginationQuality;
  loading: boolean;
  loadError?: string | null;
  onLoadMore: () => void;
  onOpenLocation: (item: DashboardBusiestLocationItem) => void;
}> = ({
  items,
  totalCount,
  remaining,
  unavailable,
  expandedRefreshedAt,
  quality,
  loading,
  loadError,
  onLoadMore,
  onOpenLocation,
}) => {
  const warning = paginationQualityMessage('Busiest locations list', quality);
  const reported = quality === 'partial' ? ' reported' : '';
  return (
    <Box bg="#fff" border="1px solid" borderColor={themeColors.panel.border} borderRadius="10px" overflow="hidden">
      <Flex
        px={4}
        py={3}
        align="center"
        justify="space-between"
        gap={3}
        wrap="wrap"
        borderBottom="1px solid"
        borderColor={themeColors.panel.divider}
      >
        <Box>
          <Flex align="center" gap={2}>
            <Icon name="radio" size={16} color="#4f46e5" />
            <Text fontSize="16px" fontWeight="700">Busiest Locations by Connected Clients</Text>
            <Box bg="#eef2ff" color="#4f46e5" borderRadius="10px" px={2} fontSize="10px" fontWeight="700">
              {unavailable ? '—' : `${totalCount.toLocaleString()}${reported}`}
            </Box>
          </Flex>
          <Text fontSize="11px" color={themeColors.text.muted}>
            Direct authorized locations ranked by live Wi-Fi client associations across online Devices.
          </Text>
        </Box>
        <Flex gap={3} align="center" fontSize="10px" color={themeColors.text.secondary}>
          {[
            ['2.4 GHz', BAND_COLORS.g2],
            ['5 GHz', BAND_COLORS.g5],
            ['6 GHz', BAND_COLORS.g6],
          ].map(([label, color]) => (
            <Flex key={label} align="center" gap={1}>
              <Box w="8px" h="8px" borderRadius="50%" bg={color} />
              <Text>{label}</Text>
            </Flex>
          ))}
        </Flex>
      </Flex>

      {items.length === 0 ? (
        <Flex minH="120px" align="center" justify="center">
          <Text fontSize="12px" color={themeColors.text.muted}>
            {unavailable ? 'Location client measurements are unavailable.' : 'No locations currently report connected clients.'}
          </Text>
        </Flex>
      ) : (
        <Box overflowX="auto">
          <Box as="table" width="100%" minW="720px" borderCollapse="collapse">
            <Box as="thead" bg="#f8fafc">
              <Box as="tr">
                {['Location', 'Online Devices', 'Total Clients', 'Band Distribution', 'Action'].map((header) => (
                  <Box as="th" key={header} px={4} py={2} textAlign="left" fontSize="10px" color={themeColors.text.secondary}>
                    {header}
                  </Box>
                ))}
              </Box>
            </Box>
            <Box as="tbody">
              {items.map((item) => {
                const total = Math.max(0, item.totalClients);
                const parentPath = item.visiblePath.slice(0, -1).join(' / ');
                return (
                  <Box
                    as="tr"
                    key={`${item.scopeType}-${item.scopeId}`}
                    borderTop="1px solid"
                    borderColor={themeColors.table.rowBorder}
                  >
                    <Box as="td" px={4} py={3}>
                      <Text fontSize="12px" fontWeight="700">{item.name}</Text>
                      <Text fontSize="10px" color={themeColors.text.muted}>
                        {parentPath || (item.scopeType === 'property' ? 'Property' : 'Venue')}
                      </Text>
                    </Box>
                    <Box as="td" px={4} py={3} fontSize="12px" fontWeight="600">
                      {item.onlineDevices.toLocaleString()} / {item.totalDevices.toLocaleString()}
                    </Box>
                    <Box as="td" px={4} py={3}>
                      <Text fontSize="13px" fontWeight="750" color="#4f46e5">
                        {item.totalClients.toLocaleString()}
                      </Text>
                    </Box>
                    <Box as="td" px={4} py={3} minW="220px">
                      <Flex h="7px" borderRadius="999px" overflow="hidden" bg="#e2e8f0" mb={1}>
                        {total > 0 && item.clients2G > 0 && (
                          <Box w={`${(item.clients2G * 100) / total}%`} bg={BAND_COLORS.g2} />
                        )}
                        {total > 0 && item.clients5G > 0 && (
                          <Box w={`${(item.clients5G * 100) / total}%`} bg={BAND_COLORS.g5} />
                        )}
                        {total > 0 && item.clients6G > 0 && (
                          <Box w={`${(item.clients6G * 100) / total}%`} bg={BAND_COLORS.g6} />
                        )}
                      </Flex>
                      <Text fontSize="10px" color={themeColors.text.muted}>
                        2.4G: {item.clients2G.toLocaleString()} · 5G: {item.clients5G.toLocaleString()} · 6G: {item.clients6G.toLocaleString()}
                      </Text>
                    </Box>
                    <Box as="td" px={4} py={3}>
                      <Button
                        size="xs"
                        variant="outline"
                        color={themeColors.brand.accent}
                        borderColor={themeColors.brand.accentBorder}
                        onClick={() => onOpenLocation(item)}
                      >
                        Open Location
                      </Button>
                    </Box>
                  </Box>
                );
              })}
            </Box>
          </Box>
        </Box>
      )}

      {(items.length > 0 || loadError || remaining > 0 || expandedRefreshedAt || warning) && (
        <Flex
          px={4}
          py={3}
          align="center"
          justify="space-between"
          gap={2}
          wrap="wrap"
          borderTop="1px solid"
          borderColor={themeColors.panel.divider}
        >
          <Box>
            <Text fontSize="11px" color={loadError ? '#b91c1c' : themeColors.text.muted}>
              {loadError || `Showing ${items.length.toLocaleString()} of ${totalCount.toLocaleString()}${reported} location${totalCount === 1 ? '' : 's'} with connected clients.`}
            </Text>
            {expandedRefreshedAt && (
              <Text fontSize="10px" color={themeColors.text.muted}>
                List snapshot: {new Date(expandedRefreshedAt).toLocaleString()}
              </Text>
            )}
            {warning && <Text fontSize="11px" color="#92400e" role="status">{warning}</Text>}
          </Box>
          {remaining > 0 && (
            <Button
              size="xs"
              variant="outline"
              loading={loading}
              disabled={loading}
              onClick={onLoadMore}
            >
              Load more locations ({remaining})
            </Button>
          )}
        </Flex>
      )}
    </Box>
  );
};
