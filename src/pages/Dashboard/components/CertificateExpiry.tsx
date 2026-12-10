import React from 'react';
import { Box, Button, Flex, SimpleGrid, Text } from '@chakra-ui/react';
import type { DashboardCertificateItem, DashboardCertificateStatus, DashboardCertificates } from '@/api';
import { Icon } from '@/components/icons/Icon';
import { themeColors } from '@/theme';
import { paginationQualityMessage, type PaginationQuality } from '../dashboardState';

const relativeExpiry = (expiresAt: string): string => {
  const timestamp = Date.parse(expiresAt);
  if (!Number.isFinite(timestamp)) return 'Invalid date';
  const delta = timestamp - Date.now();
  const days = Math.floor(Math.abs(delta) / 86_400_000);
  const duration = days === 0 ? 'less than a day' : `${days} day${days === 1 ? '' : 's'}`;
  return delta <= 0 ? `Expired ${duration} ago` : `Expires in ${duration}`;
};

const CertificateRows: React.FC<{
  items: DashboardCertificateItem[];
  expired: boolean;
  onOpenDevice: (serialNumber: string) => void;
}> = ({ items, expired, onOpenDevice }) => items.map((item) => (
  <Box as="tr" key={`${expired ? 'expired' : 'upcoming'}-${item.serialNumber}`} borderTop="1px solid" borderColor={themeColors.table.rowBorder}>
    <Box as="td" px={4} py={3}>
      <Text fontSize="12px" fontWeight="700">{item.name}</Text>
      <Text fontSize="10px" color={themeColors.text.muted}>{item.serialNumber}</Text>
    </Box>
    <Box as="td" px={4} py={3}>
      <Text fontSize="11px" fontWeight="600">{item.locationName}</Text>
      <Text fontSize="10px" color={themeColors.text.muted}>{item.scopeType === 'property' ? 'Property' : 'Venue'}</Text>
    </Box>
    <Box as="td" px={4} py={3}>
      <Text fontSize="11px" fontWeight="650" color={expired ? '#b91c1c' : themeColors.text.primary}>{relativeExpiry(item.expiresAt)}</Text>
      <Text fontSize="10px" color={themeColors.text.muted}>{new Date(item.expiresAt).toLocaleString()}</Text>
    </Box>
    <Box as="td" px={4} py={3}>
      <Button size="xs" variant="outline" onClick={() => onOpenDevice(item.serialNumber)}>Open Device</Button>
    </Box>
  </Box>
));

export const CertificateExpiry: React.FC<{
  certificates?: DashboardCertificates;
  expiredItems: DashboardCertificateItem[];
  upcomingItems: DashboardCertificateItem[];
  expiredTotalCount: number;
  upcomingTotalCount: number;
  remainingExpired: number;
  remainingUpcoming: number;
  expiredRefreshedAt: string | null;
  upcomingRefreshedAt: string | null;
  expiredQuality: PaginationQuality;
  upcomingQuality: PaginationQuality;
  loadingStatus?: DashboardCertificateStatus | null;
  loadError?: string | null;
  onLoadMore: (status: DashboardCertificateStatus) => void;
  onOpenDevice: (serialNumber: string) => void;
}> = ({
  certificates,
  expiredItems,
  upcomingItems,
  expiredTotalCount,
  upcomingTotalCount,
  remainingExpired,
  remainingUpcoming,
  expiredRefreshedAt,
  upcomingRefreshedAt,
  expiredQuality,
  upcomingQuality,
  loadingStatus,
  loadError,
  onLoadMore,
  onOpenDevice,
}) => {
  const hasRows = expiredItems.length > 0 || upcomingItems.length > 0;
  const expiredWarning = paginationQualityMessage('Expired list', expiredQuality);
  const upcomingWarning = paginationQualityMessage('Upcoming list', upcomingQuality);
  const expiredLabel = expiredQuality === 'partial' ? 'reported expired' : 'expired';
  const upcomingLabel = upcomingQuality === 'partial' ? 'reported upcoming' : 'upcoming';

  return (
    <Box bg="#fff" border="1px solid" borderColor={themeColors.panel.border} borderRadius="10px" overflow="hidden">
      <Flex px={4} py={3} align="center" justify="space-between" gap={3} borderBottom="1px solid" borderColor={themeColors.panel.divider}>
        <Box>
          <Flex align="center" gap={2}><Icon name="lock" size={17} /><Text fontSize="16px" fontWeight="700">Device Certificate Expiry</Text></Flex>
          <Text fontSize="11px" color={themeColors.text.muted}>Live summary counts for X.509 expiry dates reported by OWGW.</Text>
        </Box>
        <SimpleGrid columns={3} gap={2} minW={{ base: 'auto', md: '310px' }}>
          {[
            { label: 'Known', value: certificates?.knownExpiryDevices, color: '#1d4ed8' },
            { label: 'Expired', value: certificates?.expiredDevices, color: '#b91c1c' },
            { label: 'Unavailable', value: certificates?.unknownExpiryDevices, color: '#64748b' },
          ].map(({ label, value, color }) => (
            <Box key={label} px={3} py={2} bg="#f8fafc" borderRadius="7px" textAlign="center">
              <Text fontSize="15px" fontWeight="750" color={color}>{value?.toLocaleString() ?? '—'}</Text>
              <Text fontSize="9px" color={themeColors.text.muted}>{label}</Text>
            </Box>
          ))}
        </SimpleGrid>
      </Flex>
      {!hasRows ? (
        <Flex minH="120px" align="center" justify="center"><Text fontSize="12px" color={themeColors.text.muted}>No certificate expiry dates are currently available.</Text></Flex>
      ) : (
        <Box overflowX="auto">
          <Box as="table" width="100%" minW="680px" borderCollapse="collapse">
            <Box as="thead" bg="#f8fafc"><Box as="tr">{['Device', 'Location', 'Certificate expiry', 'Action'].map((header) => <Box as="th" key={header} px={4} py={2} textAlign="left" fontSize="10px" color={themeColors.text.secondary}>{header}</Box>)}</Box></Box>
            <Box as="tbody">
              <CertificateRows items={expiredItems} expired onOpenDevice={onOpenDevice} />
              <CertificateRows items={upcomingItems} expired={false} onOpenDevice={onOpenDevice} />
            </Box>
          </Box>
        </Box>
      )}
      {(loadError || remainingExpired > 0 || remainingUpcoming > 0 || expiredRefreshedAt || upcomingRefreshedAt || expiredWarning || upcomingWarning) && (
        <Flex px={4} py={3} align="center" justify="space-between" gap={2} wrap="wrap" borderTop="1px solid" borderColor={themeColors.panel.divider}>
          <Box>
            <Text fontSize="11px" color={loadError ? '#b91c1c' : themeColors.text.muted}>
              {loadError || (certificates || (expiredRefreshedAt && upcomingRefreshedAt)
                ? `Showing ${expiredItems.length} of ${expiredTotalCount} ${expiredLabel} and ${upcomingItems.length} of ${upcomingTotalCount} ${upcomingLabel}.`
                : 'Some live certificate counts are unavailable.')}
            </Text>
            {expiredRefreshedAt && (
              <Text fontSize="10px" color={themeColors.text.muted}>
                Expired list snapshot: {new Date(expiredRefreshedAt).toLocaleString()}
              </Text>
            )}
            {upcomingRefreshedAt && (
              <Text fontSize="10px" color={themeColors.text.muted}>
                Upcoming list snapshot: {new Date(upcomingRefreshedAt).toLocaleString()}
              </Text>
            )}
            {expiredWarning && <Text fontSize="11px" color="#92400e" role="status">{expiredWarning}</Text>}
            {upcomingWarning && <Text fontSize="11px" color="#92400e" role="status">{upcomingWarning}</Text>}
          </Box>
          <Flex gap={2} wrap="wrap">
            {remainingExpired > 0 && (
              <Button
                size="xs"
                variant="outline"
                loading={loadingStatus === 'expired'}
                disabled={loadingStatus !== null && loadingStatus !== undefined}
                onClick={() => onLoadMore('expired')}
              >
                Load more expired ({remainingExpired})
              </Button>
            )}
            {remainingUpcoming > 0 && (
              <Button
                size="xs"
                variant="outline"
                loading={loadingStatus === 'upcoming'}
                disabled={loadingStatus !== null && loadingStatus !== undefined}
                onClick={() => onLoadMore('upcoming')}
              >
                Load more upcoming ({remainingUpcoming})
              </Button>
            )}
          </Flex>
        </Flex>
      )}
    </Box>
  );
};
