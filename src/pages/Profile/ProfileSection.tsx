import type { ReactNode } from 'react';
import { Box, Flex, Heading } from '@chakra-ui/react';
import { themeColors } from '@/theme';

export function ProfileSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Box
      as="section"
      minW={0}
      bg={themeColors.panel.bg}
      border="1px solid"
      borderColor={themeColors.panel.border}
      borderRadius="8px"
    >
      <Flex
        align="center"
        justify="space-between"
        gap={3}
        minH="56px"
        px={5}
        borderBottom="1px solid"
        borderColor={themeColors.panel.divider}
      >
        <Heading as="h2" fontSize="15px" fontWeight="700" color={themeColors.panel.header}>{title}</Heading>
        {action}
      </Flex>
      <Box p={5}>{children}</Box>
    </Box>
  );
}
