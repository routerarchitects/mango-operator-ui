import { Button, Flex, Text, VStack } from '@chakra-ui/react';
import { getResourceErrorMessage, scopeAccessFailure } from '@/api/errors';
import { Icon } from '@/components/icons/Icon';
import { themeColors } from '@/theme';

export function ResourceErrorState({
  error, onReturn, returnLabel, onRetry,
}: {
  error?: unknown;
  onReturn: () => void;
  returnLabel: string;
  onRetry?: () => void;
}) {
  const failure = scopeAccessFailure(error);
  const title = failure === 'denied' ? 'Access denied'
    : failure === 'missing' || !error ? 'Resource unavailable' : 'Request failed';
  const message = getResourceErrorMessage(error, !error ? 'This resource is not in your authorized list.' : '');

  return (
    <VStack minH="400px" justify="center" gap={4} p={6} textAlign="center">
      <Icon name="alertTriangle" size={34} color={themeColors.status.error.text} />
      <VStack gap={1} role="alert" maxW="550px">
        <Text fontWeight="700" color={themeColors.text.title}>{title}</Text>
        {message && <Text color={themeColors.text.secondary} whiteSpace="pre-wrap" overflowWrap="anywhere">{message}</Text>}
      </VStack>
      <Flex gap={2} wrap="wrap" justify="center">
        <Button onClick={onReturn}>{returnLabel}</Button>
        {onRetry && !failure && <Button variant="outline" onClick={onRetry}>Retry</Button>}
      </Flex>
    </VStack>
  );
}
