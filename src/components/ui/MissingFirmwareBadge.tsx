import React from 'react';
import { Badge, type BadgeProps } from '@chakra-ui/react';
import { Icon } from '@/components/icons/Icon';

const SIZE_STYLES = {
  xs: { fontSize: '9px', px: 1.5, py: 0, iconSize: 9 },
  sm: { fontSize: '10px', px: 1.5, py: 0, iconSize: 10 },
  md: { fontSize: '11px', px: 2, py: 0.5, iconSize: 12 },
} as const;

export interface MissingFirmwareBadgeProps extends Omit<BadgeProps, 'size'> {
  size?: keyof typeof SIZE_STYLES;
}

/**
 * Amber warning badge indicating a discovered device type currently has no
 * AVAILABLE firmware uploaded in FMS.
 */
export const MissingFirmwareBadge: React.FC<MissingFirmwareBadgeProps> = ({
  size = 'sm',
  ...badgeProps
}) => {
  const { fontSize, px, py, iconSize } = SIZE_STYLES[size];

  return (
    <Badge
      bg="#fef3c7"
      color="#92400e"
      border="1px solid #fde68a"
      borderRadius="full"
      fontSize={fontSize}
      fontWeight="600"
      px={px}
      py={py}
      display="inline-flex"
      alignItems="center"
      gap={1}
      fontFamily="sans-serif"
      {...badgeProps}
    >
      <Icon name="alertTriangle" size={iconSize} color="#b45309" />
      No firmware uploaded
    </Badge>
  );
};
