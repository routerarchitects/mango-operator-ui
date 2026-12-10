import React from 'react';
import { Box, Flex, SimpleGrid, Text } from '@chakra-ui/react';
import { Icon, type IconName } from '@/components/icons/Icon';
import { themeColors } from '@/theme';
import type { DashboardIssue, DashboardSummaryMetrics } from '@/api';

type Metric = {
  label: string;
  value: number | null;
  percent?: number | null;
  icon: IconName;
  tone: string;
  background: string;
  issue?: DashboardIssue;
};

export const DashboardMetrics: React.FC<{
  summary: DashboardSummaryMetrics;
  availability: { inventory: boolean; connectivity: boolean };
  activeIssue: DashboardIssue;
  onIssue: (issue: DashboardIssue) => void;
}> = ({ summary, availability, activeIssue, onIssue }) => {
  const { inventory, connectivity } = availability;
  const percentage = (value: number) => inventory && summary.totalDevices > 0
    ? Math.round((value * 1000) / summary.totalDevices) / 10
    : null;
  const metrics: Metric[] = [
    { label: 'Total Devices', value: inventory ? summary.totalDevices : null, icon: 'building', tone: '#4f46e5', background: '#eef2ff', issue: 'all' },
    { label: 'Online', value: connectivity ? summary.onlineDevices : null, percent: connectivity && inventory ? summary.onlinePercent : null, icon: 'wifi', tone: '#16a34a', background: '#ecfdf3' },
    { label: 'Offline', value: connectivity ? summary.offlineDevices : null, percent: connectivity ? percentage(summary.offlineDevices) : null, icon: 'power', tone: '#dc2626', background: '#fff1f2', issue: 'offline' },
    { label: 'Unknown', value: inventory ? summary.unknownDevices : null, percent: percentage(summary.unknownDevices), icon: 'info', tone: '#64748b', background: '#f1f5f9', issue: 'unknown' },
    { label: 'Affected Locations', value: inventory ? summary.affectedLocations : null, icon: 'layers', tone: '#4f46e5', background: '#eef2ff' },
  ];

  return (
    <SimpleGrid columns={{ base: 1, sm: 2, lg: 3, xl: 5 }} gap={3}>
      {metrics.map((metric) => {
        const interactive = Boolean(metric.issue);
        const selected = interactive && activeIssue === metric.issue;
        return (
          <Flex
            key={metric.label}
            as={interactive ? 'button' : 'div'}
            aria-pressed={interactive ? selected : undefined}
            onClick={interactive ? () => onIssue(metric.issue!) : undefined}
            textAlign="left"
            align="center"
            gap={3}
            p={4}
            minH="92px"
            bg={themeColors.panel.bg}
            border="1px solid"
            borderColor={selected ? themeColors.brand.accent : themeColors.panel.border}
            boxShadow={selected ? `0 0 0 1px ${themeColors.brand.accent}` : 'none'}
            borderRadius="10px"
            cursor={interactive ? 'pointer' : 'default'}
            _hover={interactive ? { borderColor: themeColors.brand.accentBorder } : undefined}
          >
            <Flex w="46px" h="46px" flex="0 0 auto" borderRadius="50%" bg={metric.background} color={metric.tone} align="center" justify="center">
              <Icon name={metric.icon} size={23} />
            </Flex>
            <Box minW={0}>
              <Text fontSize="11px" color={themeColors.text.secondary}>{metric.label}</Text>
              <Text fontSize="24px" lineHeight="1.15" fontWeight="750" color={themeColors.text.primary}>{metric.value?.toLocaleString() ?? '—'}</Text>
              {metric.percent != null && <Text fontSize="11px" fontWeight="700" color={metric.tone}>{metric.percent.toFixed(1)}%</Text>}
            </Box>
          </Flex>
        );
      })}
    </SimpleGrid>
  );
};
