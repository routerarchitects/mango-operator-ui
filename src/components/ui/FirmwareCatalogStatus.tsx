import { Button, Flex, Text } from '@chakra-ui/react';
import type { useMergedDeviceTypeCatalog } from '@/api/devices';

type FirmwareCatalogStatusProps = Pick<
  ReturnType<typeof useMergedDeviceTypeCatalog>,
  'isLoading' | 'failures' | 'isFetching' | 'refetch'
>;

export const FirmwareCatalogStatus = ({
  isLoading,
  failures,
  isFetching,
  refetch,
}: FirmwareCatalogStatusProps) => {
  if (failures.length > 0) {
    return (
      <Flex role="alert" gap={3} align="center" wrap="wrap" p={3} bg="#fff7ed" borderRadius="8px">
        <Text fontSize="12px" color="#9a3412">
          Hardware catalog unavailable. Failed to load {failures.join(' and ').toLowerCase()} from FMS.
        </Text>
        <Button size="xs" variant="outline" disabled={isFetching} onClick={() => void refetch()}>
          {isFetching ? 'Retrying…' : 'Retry'}
        </Button>
      </Flex>
    );
  }

  return isLoading || isFetching ? (
    <Text role="status" fontSize="12px">
      {isLoading ? 'Loading hardware catalog…' : 'Refreshing hardware catalog…'}
    </Text>
  ) : null;
};
