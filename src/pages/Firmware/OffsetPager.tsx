import { Button, Flex, HStack, NativeSelect, Text } from '@chakra-ui/react';
import { themeColors } from '@/theme';

interface OffsetPagerProps {
  pageIndex: number;
  pageSize: number;
  total?: number;
  hasMore?: boolean;
  onPageChange: (pageIndex: number) => void;
  pageSizeSelector?: {
    sizes: readonly number[];
    onChange: (pageSize: number) => void;
  };
}

export function OffsetPager({
  pageIndex, pageSize, total, hasMore, onPageChange, pageSizeSelector,
}: OffsetPagerProps) {
  const totalPages = total === undefined ? undefined : Math.max(1, Math.ceil(total / pageSize));

  return (
    <Flex
      p={3}
      align="center"
      justify="space-between"
      wrap="wrap"
      gap={3}
      borderTop="1px solid"
      borderColor={themeColors.panel.border}
    >
      <HStack gap={3} fontSize="sm" color={themeColors.text.secondary}>
        <Text aria-live="polite">
          Page {pageIndex + 1}{totalPages === undefined ? '' : ` of ${totalPages}`}
        </Text>
        {pageSizeSelector && (
          <NativeSelect.Root size="sm" w="auto">
            <NativeSelect.Field
              aria-label="Firmware rows per page"
              value={pageSize}
              onChange={(event) => pageSizeSelector.onChange(Number(event.target.value))}
            >
              {pageSizeSelector.sizes.map((size) => <option key={size} value={size}>{size} per page</option>)}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        )}
      </HStack>
      <HStack gap={2}>
        <Button size="sm" variant="outline" disabled={pageIndex === 0} onClick={() => onPageChange(pageIndex - 1)}>
          Previous
        </Button>
        <Button size="sm" variant="outline" disabled={!hasMore} onClick={() => onPageChange(pageIndex + 1)}>
          Next
        </Button>
      </HStack>
    </Flex>
  );
}
