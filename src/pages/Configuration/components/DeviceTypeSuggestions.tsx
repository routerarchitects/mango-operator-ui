import { useState } from 'react';
import { Button, HStack, Text } from '@chakra-ui/react';
import type { MergedDeviceTypeCatalog } from '@/api/devices';
import { MissingFirmwareBadge } from '@/components/ui/MissingFirmwareBadge';
import { themeColors } from '@/theme';
import type { PlatformType } from '../types/configuration';

interface DeviceTypeSuggestionsProps {
  catalog: MergedDeviceTypeCatalog;
  platform: PlatformType;
  selected: string[];
  search: string;
  onSelect: (deviceType: string) => void;
}

export const DeviceTypeSuggestions = ({
  catalog,
  platform,
  selected,
  search,
  onSelect,
}: DeviceTypeSuggestionsProps) => {
  const [visibleCount, setVisibleCount] = useState(5);
  const filter = search.trim().toLowerCase();
  const suggestions = ['*', ...(catalog.deviceTypesByClass[platform] ?? [])]
    .filter((type) => !selected.includes(type) && type.toLowerCase().includes(filter));

  if (suggestions.length === 0) return null;

  return (
    <HStack gap={1} wrap="wrap">
      <Text fontSize="11px" color={themeColors.text.muted}>Quick add models:</Text>
      {suggestions.slice(0, visibleCount).map((type) => (
        <Button
          key={type}
          size="xs"
          variant="outline"
          fontSize="10px"
          minH="20px"
          px={1.5}
          borderColor={themeColors.panel.border}
          color={themeColors.text.secondary}
          onClick={() => onSelect(type)}
        >
          {`+${type}`}
          {catalog.missingDeviceTypes.has(type) && <MissingFirmwareBadge size="xs" />}
        </Button>
      ))}
      {suggestions.length > visibleCount && (
        <Button size="xs" variant="ghost" onClick={() => setVisibleCount((count) => count + 15)}>
          Show more models
        </Button>
      )}
    </HStack>
  );
};
