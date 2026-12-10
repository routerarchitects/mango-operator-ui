import React from 'react';
import { Box, Flex, Text, VStack } from '@chakra-ui/react';
import { Icon } from '@/components/icons/Icon';
import { themeColors } from '@/theme';
import type { DashboardClients } from '@/api';

export const ClientBands: React.FC<{ clients?: DashboardClients }> = ({ clients }) => {
  const total = clients?.totalClients ?? 0;
  const bands = clients ? [
    { label: '2.4 GHz', count: clients.clients2G, color: '#0284c7' },
    { label: '5 GHz', count: clients.clients5G, color: '#16a34a' },
    { label: '6 GHz', count: clients.clients6G, color: '#7c3aed' },
  ] : [];

  return (
    <Box bg="#fff" border="1px solid" borderColor={themeColors.panel.border} borderRadius="10px" p={4} h="100%">
      <Flex align="center" justify="space-between" gap={2}>
        <Box>
          <Text fontSize="16px" fontWeight="700">Connected Wi-Fi Clients</Text>
          <Text fontSize="11px" color={themeColors.text.muted}>
            {clients ? `Live associations reported by ${clients.devicesWithData.toLocaleString()} online devices.` : 'Client measurements are unavailable.'}
          </Text>
        </Box>
        <Flex align="center" gap={2} px={3} py="6px" borderRadius="8px" bg="#eef2ff" color="#4f46e5">
          <Icon name="radio" size={15} />
          <Text fontSize="16px" fontWeight="750">{clients ? total.toLocaleString() : '—'}</Text>
        </Flex>
      </Flex>

      <Flex h="10px" borderRadius="999px" overflow="hidden" bg="#e2e8f0" mt={5} mb={5}>
        {total > 0 && bands.map((band) => (
          band.count > 0 ? (
            <Box
              key={band.label}
              w={`${(band.count * 100) / total}%`}
              bg={band.color}
              title={`${band.label}: ${band.count.toLocaleString()}`}
            />
          ) : null
        ))}
      </Flex>

      <VStack align="stretch" gap={3}>
        {bands.map((band) => {
          const share = total > 0 ? ((band.count * 100) / total).toFixed(1) : '—';
          return (
            <Flex key={band.label} align="center" gap={2}>
              <Box w="10px" h="10px" borderRadius="50%" bg={band.color} flex="0 0 auto" />
              <Text fontSize="12px" flex="1">{band.label}</Text>
              <Text fontSize="13px" fontWeight="700">{band.count.toLocaleString()}</Text>
              <Text fontSize="11px" color={themeColors.text.muted} w="48px" textAlign="right">
                {share === '—' ? '—' : `${share}%`}
              </Text>
            </Flex>
          );
        })}
      </VStack>
    </Box>
  );
};
