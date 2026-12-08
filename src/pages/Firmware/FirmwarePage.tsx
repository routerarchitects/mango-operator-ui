import { useEffect } from 'react';
import { Box, Button, Tabs, Text, VStack } from '@chakra-ui/react';
import { useSearchParams } from 'react-router-dom';
import { isFmsAvailable, useEndpointsStore } from '@/api/endpoints';
import { getFmsCapabilities, type FmsCapabilities } from '@/api/fms/capabilities';
import { useFirmwareUiStore, type FirmwareTab } from '@/stores/firmwareUiStore';
import { Header } from '@/layout/Header';
import { themeColors } from '@/theme';
import { CatalogTab } from './CatalogTab';
import { FirmwareReportTab } from './FirmwareReportTab';
import { FleetRevisionsTab } from './FleetRevisionsTab';
import { InventoryHealthTab } from './InventoryHealthTab';

const FIRMWARE_TABS: { id: FirmwareTab; label: string; capability?: keyof FmsCapabilities }[] = [
  { id: 'catalog', label: 'Catalog' },
  { id: 'report', label: 'Firmware Report', capability: 'supportsDeviceReport' },
  { id: 'revisions', label: 'Fleet Revisions', capability: 'supportsFleetRevisions' },
  { id: 'inventory', label: 'Inventory Health', capability: 'supportsInventoryHealth' },
];

export const FirmwarePage = () => {
  const { isLoading, error, fetchEndpoints } = useEndpointsStore();

  const [searchParams, setSearchParams] = useSearchParams();
  const setActiveTab = useFirmwareUiStore((state) => state.setActiveTab);
  const capabilities = getFmsCapabilities();
  const tabs = FIRMWARE_TABS.filter(({ capability }) => !capability || capabilities[capability]);
  const requestedTab = searchParams.get('tab');
  const activeTab = tabs.find(({ id }) => id === requestedTab)?.id ?? 'catalog';

  // The URL is authoritative for deep links and browser Back and Forward.
  useEffect(() => {
    setActiveTab(activeTab);
    if (requestedTab !== null && activeTab !== requestedTab) {
      const params = new URLSearchParams(searchParams);
      params.set('tab', activeTab);
      setSearchParams(params, { replace: true });
    }
  }, [activeTab, requestedTab, searchParams, setActiveTab, setSearchParams]);

  return (
    <Box p={6}>
      <Header title="Firmware" subtitle="Browse firmware builds and track firmware across the fleet." />
      {!isFmsAvailable() ? (
        <VStack
          align="start"
          gap={3}
          p={5}
          bg={themeColors.panel.bg}
          border="1px solid"
          borderColor={themeColors.panel.border}
          borderRadius="8px"
        >
          <Text fontWeight="semibold">Firmware service unavailable</Text>
          <Text fontSize="sm" color={themeColors.text.secondary}>
            The Firmware Management Service endpoint is not configured or registered in OWSEC systemEndpoints.
          </Text>
          {error && <Text role="alert" color={themeColors.status.error.text} fontSize="sm">{error}</Text>}
          <Button size="sm" variant="outline" loading={isLoading} onClick={() => void fetchEndpoints().catch(() => {})}>
            Retry discovery
          </Button>
        </VStack>
      ) : (
        <Tabs.Root
          value={activeTab}
          onValueChange={({ value }) => {
            const params = new URLSearchParams(searchParams);
            params.set('tab', value);
            setSearchParams(params);
          }}
          lazyMount
          unmountOnExit
        >
          <Tabs.List aria-label="Firmware" gap={6} flexWrap="wrap" borderColor={themeColors.panel.divider}>
            {tabs.map(({ id, label }) => (
              <Tabs.Trigger
                key={id}
                value={id}
                px={0}
                color={themeColors.text.secondary}
                _selected={{ color: themeColors.brand.accent, borderColor: themeColors.brand.accent, fontWeight: '700' }}
                _hover={{ color: themeColors.brand.accent }}
              >
                {label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <Tabs.Content value="catalog">
            <CatalogTab capabilities={capabilities} />
          </Tabs.Content>
          {capabilities.supportsDeviceReport && (
            <Tabs.Content value="report">
              <FirmwareReportTab />
            </Tabs.Content>
          )}
          {capabilities.supportsFleetRevisions && (
            <Tabs.Content value="revisions">
              <FleetRevisionsTab />
            </Tabs.Content>
          )}
          {capabilities.supportsInventoryHealth && (
            <Tabs.Content value="inventory">
              <InventoryHealthTab />
            </Tabs.Content>
          )}
        </Tabs.Root>
      )}
    </Box>
  );
};
