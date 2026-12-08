import { Box } from '@chakra-ui/react';
import type { FirmwareAgeStatus } from '@/api/fms/types';

const colors = {
  latest: { bg: '#dcfce7', color: '#166534' },
  outdated: { bg: '#fef3c7', color: '#92400e' },
  unknown: { bg: '#f1f5f9', color: '#475569' },
};

function formatAge(seconds: number): string {
  if (seconds >= 86_400) return `${Math.floor(seconds / 86_400)}d`;
  if (seconds >= 3_600) return `${Math.floor(seconds / 3_600)}h`;
  if (seconds >= 60) return `${Math.floor(seconds / 60)}m`;
  return `${Math.floor(seconds)}s`;
}

export function FirmwareAgeBadge({ age }: { age?: FirmwareAgeStatus }) {
  const status = age?.ageKnown ? age.status : 'unknown';
  const label = {
    latest: 'Latest',
    outdated: `Outdated (${formatAge(age?.ageSeconds ?? 0)})`,
    unknown: 'Unknown',
  }[status];

  return (
    <Box
      as="span"
      display="inline-block"
      px={2.5}
      py={0.5}
      borderRadius="full"
      fontSize="11px"
      fontWeight="600"
      whiteSpace="nowrap"
      title={status === 'outdated' && age?.latestRevision ? `Latest revision: ${age.latestRevision}` : undefined}
      {...colors[status]}
    >
      {label}
    </Box>
  );
}
