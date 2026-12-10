import React from 'react';
import { Box, Flex, Text, VStack } from '@chakra-ui/react';
import { themeColors } from '@/theme';
import type { DashboardSummaryMetrics } from '@/api';

export const DeviceConnectivity: React.FC<{
  summary: DashboardSummaryMetrics;
  availability: { inventory: boolean; connectivity: boolean };
  onSelectStatus: (status: 'online' | 'offline') => void;
}> = ({ summary, availability: { connectivity, inventory }, onSelectStatus }) => {
  const rows = [
    { label: 'Online', count: connectivity ? summary.onlineDevices : null, color: '#16a34a', status: 'online' },
    { label: 'Offline', count: connectivity ? summary.offlineDevices : null, color: '#ef4444', status: 'offline' },
    { label: 'Unknown', count: inventory ? summary.unknownDevices : null, color: '#94a3b8', status: undefined },
  ] as const;
  const chartTotal = inventory && connectivity ? summary.totalDevices : 0;
  return (
    <Box bg="#fff" border="1px solid" borderColor={themeColors.panel.border} borderRadius="10px" p={4} h="100%">
      <Text fontSize="16px" fontWeight="700">Device Connectivity</Text>
      {!connectivity && <Text fontSize="11px" color={themeColors.text.muted}>Connectivity measurements are unavailable.</Text>}
      <Flex aria-hidden="true" h="10px" bg="#e2e8f0" borderRadius="999px" overflow="hidden" my={5}>
        {chartTotal > 0 && rows.map(({ label, color, count }) => (
          <Box key={label} bg={color} w={`${((count ?? 0) * 100) / chartTotal}%`} />
        ))}
      </Flex>
      <VStack align="stretch" gap={2}>
        {rows.map(({ label, count, color, status }) => (
          <Flex
            key={label}
            as={status ? 'button' : 'div'}
            onClick={status ? () => onSelectStatus(status) : undefined}
            align="center"
            gap={2}
            px={2}
            py="5px"
            borderRadius="6px"
            textAlign="left"
            cursor={status ? 'pointer' : 'default'}
            _hover={status ? { bg: '#f8fafc' } : undefined}
          >
            <Box w="10px" h="10px" borderRadius="50%" bg={color} flex="0 0 auto" />
            <Text fontSize="12px" flex="1" fontWeight={status ? '600' : '400'}>{label}</Text>
            <Text fontSize="13px" fontWeight="700">{count?.toLocaleString() ?? '—'}</Text>
            <Text fontSize="11px" color={themeColors.text.muted} w="45px" textAlign="right">
              {inventory && summary.totalDevices > 0 && count !== null
                ? `${((count * 100) / summary.totalDevices).toFixed(1)}%` : '—'}
            </Text>
          </Flex>
        ))}
      </VStack>
    </Box>
  );
};
