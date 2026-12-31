import React, { useState, useMemo } from 'react';
import {
  Box,
  Button,
  Flex,
  Spinner,
  Text,
  VStack,
} from '@chakra-ui/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@/components/icons/Icon';
import { themeColors } from '@/theme';
import { getDeviceInventoryTag, useUpdateDeviceTag } from '@/api/devices';
import { getResourceErrorMessage, isTransientApiError } from '@/api/errors';
import { protectedEnabled, protectedRetry } from '@/api/protectedQueryPolicy';
import {
  getModularConfigurationById,
  isExclusiveDeviceConfiguration,
  updateModularConfiguration,
  type ModularConfigurationPayload,
} from '@/api/modularConfigurations';
import { toaster } from '@/components/ui/toaster';
import { ConfigurationSectionsCard } from '@/pages/Configuration/components/ConfigurationSectionsCard';
import type { ConfigurationSectionsState } from '@/pages/Configuration/components/ConfigurationSectionsCard/types';
import { compileStateToModularConfigurationElements } from '@/pages/Configuration/components/ConfigurationSectionsCard/utils';
import type { PlatformType } from '@/pages/Configuration/types/configuration';
import { normalizePlatformDeviceType, type InventoryTagApiResponse, type UnifiedFleetDevice } from '@/types/device';
import { RrmEditorField } from '../../../common/RrmEditorField';
import { normalizeRrmForSubmission } from '../../../common/rrmHelper';

export interface DeviceSpecificConfigSubTabProps {
  device: UnifiedFleetDevice;
}

type RulesDraft = {
  rrm?: string;
  firmwareUpgrade?: 'inherit' | 'yes' | 'no';
  firmwareRCOnly?: boolean;
};

export const DeviceSpecificConfigSubTab: React.FC<DeviceSpecificConfigSubTabProps> = ({ device }) => {
  // Determine platform type (olg, switch, ap)
  const platform: PlatformType = useMemo(() => {
    const t = (device.deviceGroup || device.deviceType || '').toLowerCase();
    const m = (device.model || '').toLowerCase();
    const c = (device.compatible || '').toLowerCase();
    if (t === 'olg' || t === 'gateway' || m.includes('olg') || c.includes('olg')) return 'olg';
    if (t === 'switch' || m.includes('switch') || m.includes('ecs') || c.includes('switch')) return 'switch';
    return 'ap';
  }, [device]);

  const activeConfigId = device.provTag?.deviceConfiguration ?? device.configId ?? '';
  const hasExistingConfig = Boolean(activeConfigId);

  // Query modular configuration if device has an existing configuration ID
  const {
    data: configData,
    isLoading: isConfigLoading,
    isError: isConfigError,
    error: configError,
    refetch: refetchConfig,
  } = useQuery({
    queryKey: ['modular-configuration-device', activeConfigId],
    queryFn: () => getModularConfigurationById(activeConfigId),
    enabled: protectedEnabled(Boolean(activeConfigId)),
    retry: protectedRetry(),
  });

  const storedRules = device.provTag?.deviceRules;
  const configRules = configData?.deviceRules;
  const rawRrm = configRules?.rrm || storedRules?.rrm || 'inherit';
  const initialRrm = typeof rawRrm === 'object' ? JSON.stringify(rawRrm) : rawRrm;
  const storedFirmwareUpgrade = (configRules?.firmwareUpgrade || storedRules?.firmwareUpgrade || 'no').toLowerCase();
  const initialFirmwareUpgrade =
    storedFirmwareUpgrade === 'on' || storedFirmwareUpgrade === 'yes' ? 'yes'
      : storedFirmwareUpgrade === 'inherit' ? 'inherit' : 'no';
  const storedRCOnly = configRules?.rcOnly || storedRules?.rcOnly;
  const initialFirmwareRCOnly = storedRCOnly === 'yes' || storedRCOnly === 'true';

  const [rulesDraft, setRulesDraft] = useState<{ configKey: string; rules: RulesDraft }>();
  const configKey = JSON.stringify([device.serialNumber, activeConfigId, configData?.modified]);
  const editedRules = rulesDraft?.configKey === configKey ? rulesDraft.rules : undefined;
  const rrm = editedRules?.rrm ?? initialRrm;
  const firmwareUpgrade = editedRules?.firmwareUpgrade ?? initialFirmwareUpgrade;
  const firmwareRCOnly = editedRules?.firmwareRCOnly ?? initialFirmwareRCOnly;

  const changeRules = (changes: RulesDraft) => {
    setRulesDraft((draft) => ({
      configKey,
      rules: { ...(draft?.configKey === configKey ? draft.rules : undefined), ...changes },
    }));
  };

  const [sectionsDraft, setSectionsDraft] = useState<{
    configKey: string;
    sections: ConfigurationSectionsState;
  }>();
  const latestSectionsState = sectionsDraft?.configKey === configKey ? sectionsDraft.sections : undefined;
  const [isSaving, setIsSaving] = useState(false);
  const waitingForConfiguration = hasExistingConfig && isConfigLoading;
  const queryClient = useQueryClient();
  const updateMutation = useUpdateDeviceTag();

  const initialJson = useMemo(
    () => JSON.stringify(configData?.configuration ?? device.configuration ?? {}),
    [configData?.configuration, device.configuration],
  );

  const handleStateChange = (sections: ConfigurationSectionsState) => {
    setSectionsDraft({ configKey, sections });
  };

  const handleDeleteConfig = async () => {
    if (!window.confirm('Are you sure you want to detach this device-specific configuration? The shared template and device rules will be preserved.')) {
      return;
    }
    try {
      setIsSaving(true);

      const authoritativeDevClass = device.provTag?.devClass || 'any';

      // Match OWPROV UI behavior: detach only the modular configuration. Device rules and
      // unrelated inventory metadata remain unchanged.
      await updateMutation.mutateAsync({
        serialNumber: device.serialNumber,
        payload: {
          name: device.name || device.serialNumber,
          devClass: authoritativeDevClass,
          deviceConfiguration: '',
        },
      });

      setSectionsDraft(undefined);
      setRulesDraft(undefined);
      if (activeConfigId) {
        queryClient.invalidateQueries({ queryKey: ['modular-configuration-device', activeConfigId] });
      }
      queryClient.invalidateQueries({ queryKey: ['single-device-overview', device.serialNumber] });
      queryClient.invalidateQueries({ queryKey: ['device-computed-config', device.serialNumber] });
      queryClient.invalidateQueries({ queryKey: ['paginated-fleet-devices'] });

      toaster.create({
        title: 'Configuration Detached',
        description: 'Device-specific configuration detached successfully.',
        type: 'success',
      });
    } catch (err: unknown) {
      toaster.create({
        title: 'Reset Failed',
        description: err instanceof Error ? err.message : 'Could not reset device configuration',
        type: 'error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const refreshAfterUnconfirmedSave = async (configId: string) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['modular-configuration-device', configId] }),
      queryClient.invalidateQueries({ queryKey: ['single-device-overview', device.serialNumber] }),
      queryClient.invalidateQueries({ queryKey: ['single-device-detail', device.serialNumber] }),
      queryClient.invalidateQueries({ queryKey: ['device-computed-config', device.serialNumber] }),
    ]);
  };

  const handleSave = async () => {
    try {
      setIsSaving(true);
      const tag = await getDeviceInventoryTag(device.serialNumber);
      if ((tag.deviceConfiguration ?? '') !== activeConfigId) {
        void queryClient.invalidateQueries({ queryKey: ['single-device-overview', device.serialNumber] });
        throw new Error('The attached configuration changed. Review the current configuration and save again.');
      }

      const existing = activeConfigId ? await getModularConfigurationById(activeConfigId) : undefined;
      if (existing && (!configData || existing.modified !== configData.modified)) {
        void refetchConfig();
        throw new Error('The configuration changed. Review the current configuration and save again.');
      }
      if (existing && !Array.isArray(existing.configuration)) {
        throw new Error('Existing configuration blocks are unavailable.');
      }

      const deviceGroup = normalizePlatformDeviceType(tag.platform, tag.deviceGroup, platform);
      const configuration = latestSectionsState
        ? compileStateToModularConfigurationElements(latestSectionsState)
        : existing?.configuration ?? [];
      const ruleChanges: NonNullable<InventoryTagApiResponse['deviceRules']> = {};
      if (rrm !== initialRrm) ruleChanges.rrm = normalizeRrmForSubmission(rrm);
      if (firmwareUpgrade !== initialFirmwareUpgrade) ruleChanges.firmwareUpgrade = firmwareUpgrade;
      if (firmwareRCOnly !== initialFirmwareRCOnly) ruleChanges.rcOnly = firmwareRCOnly ? 'yes' : 'no';

      const inventoryUpdate = {
        name: tag.name || device.serialNumber,
        devClass: tag.devClass || 'any',
        ...(Object.keys(ruleChanges).length > 0 && { deviceRules: { ...tag.deviceRules, ...ruleChanges } }),
      };
      let savedConfigId: string;
      if (existing && await isExclusiveDeviceConfiguration(existing, tag.id)) {
        try {
          await updateModularConfiguration(existing.id, {
            deviceGroup,
            configuration,
            ...(inventoryUpdate.deviceRules && { deviceRules: { ...existing.deviceRules, ...ruleChanges } }),
          });
        } catch (err: unknown) {
          if (isTransientApiError(err)) {
            // A lost response can leave the configuration committed in OWPROV.
            void queryClient.invalidateQueries({ queryKey: ['modular-configuration-device', existing.id] });
            void queryClient.invalidateQueries({ queryKey: ['device-computed-config', device.serialNumber] });
          }
          throw err;
        }

        savedConfigId = existing.id;
        if (inventoryUpdate.deviceRules) {
          try {
            await updateMutation.mutateAsync({ serialNumber: device.serialNumber, payload: inventoryUpdate });
          } catch (err: unknown) {
            setSectionsDraft(undefined);
            setRulesDraft(undefined);
            const reason = getResourceErrorMessage(err, 'OWPROV did not confirm the inventory update');
            toaster.create({
              title: 'Configuration Partially Saved',
              description: `The device-specific configuration was saved. The inventory rules update could not be confirmed (${reason}). Review the current rules in the Main tab and reapply any changes that are still needed.`,
              type: 'warning',
            });
            await refreshAfterUnconfirmedSave(existing.id);
            return;
          }
        }
      } else {
        const newConfiguration: ModularConfigurationPayload = {
          name: `device:${device.serialNumber}`,
          description: existing?.description || 'Device-specific configuration',
          deviceGroup,
          configuration,
          deviceTypes: tag.deviceType ? [tag.deviceType] : existing?.deviceTypes ?? ['*'],
          deviceRules: {
            ...existing?.deviceRules,
            rrm: normalizeRrmForSubmission(rrm),
            firmwareUpgrade,
            rcOnly: firmwareRCOnly ? 'yes' : 'no',
          },
          variables: existing?.variables,
          managementPolicy: existing?.managementPolicy,
          entity: tag.entity,
          venue: tag.venue,
          subscriber: tag.subscriber,
          subscriberOnly: Boolean(tag.subscriber && existing?.subscriber === tag.subscriber && existing.subscriberOnly),
        };

        // Inline creation attaches the config in the same OWPROV transaction.
        const savedTag = await updateMutation.mutateAsync({
          serialNumber: device.serialNumber,
          payload: {
            ...inventoryUpdate,
            platform: tag.platform || (deviceGroup === 'ap' ? undefined : deviceGroup),
            createObjects: { objects: [{ configuration: newConfiguration }] },
          },
        });
        if (!savedTag.deviceConfiguration) {
          throw new Error('OWPROV did not return the attached configuration ID.');
        }
        savedConfigId = savedTag.deviceConfiguration;
      }

      setSectionsDraft(undefined);
      setRulesDraft(undefined);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['modular-configuration-device', savedConfigId] }),
        queryClient.invalidateQueries({ queryKey: ['device-computed-config', device.serialNumber] }),
        ...(activeConfigId && activeConfigId !== savedConfigId
          ? [queryClient.invalidateQueries({ queryKey: ['modular-configuration-device', activeConfigId] })]
          : []),
      ]);

      toaster.create({
        title: 'Device Configuration Saved',
        description: `Device-specific configuration updated for ${device.serialNumber}`,
        type: 'success',
      });
    } catch (err: unknown) {
      toaster.create({
        title: 'Save Failed',
        description: getResourceErrorMessage(err, 'Could not save device configuration'),
        type: 'error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Box p={4}>
      <VStack align="stretch" gap={4}>
        {/* Base Information Card Header matching OWPROV */}
        <Box>
          <Flex justify="space-between" align="center" mb={3}>
            <Text fontSize="15px" fontWeight="700" color={themeColors.text.title}>
              Base Information
            </Text>
            <Button
              size="xs"
              minW="30px"
              w="30px"
              h="30px"
              p={0}
              borderRadius="6px"
              bg="#dc2626"
              color="#ffffff"
              display="grid"
              placeItems="center"
              cursor={updateMutation.isPending ? 'not-allowed' : 'pointer'}
              opacity={updateMutation.isPending ? 0.6 : 1}
              _hover={{ bg: '#b91c1c' }}
              _active={{ bg: '#991b1b' }}
              onClick={handleDeleteConfig}
              disabled={!hasExistingConfig || isSaving || updateMutation.isPending}
              title="Detach Device-Specific Configuration"
              aria-label="Detach Device-Specific Configuration"
            >
              <Icon name="trash" size={16} />
            </Button>
          </Flex>

          <Flex wrap="wrap" gap={8} align="flex-start">
            {/* RRM * */}
            <Box minW="150px">
              <RrmEditorField
                value={rrm}
                onChange={(value) => changeRules({ rrm: value })}
                required
                disabled={isSaving}
              />
            </Box>

            {/* Firmware Upgrade * */}
            <Box>
              <Text fontSize="12px" fontWeight="600" color="#475569" mb={1.5}>
                Firmware Upgrade <Text as="span" color="#ef4444">*</Text>
              </Text>
              <Box position="relative" width="120px">
                <select
                  value={firmwareUpgrade}
                  disabled={isSaving}
                  onChange={(e) => changeRules({ firmwareUpgrade: e.target.value as RulesDraft['firmwareUpgrade'] })}
                  style={{
                    width: '100%',
                    height: '34px',
                    padding: '4px 28px 4px 10px',
                    fontSize: '13px',
                    color: themeColors.text.title,
                    backgroundColor: '#ffffff',
                    border: '1px solid #cbd5e1',
                    borderRadius: '6px',
                    appearance: 'none',
                    cursor: 'pointer',
                    outline: 'none',
                  }}
                >
                  <option value="inherit">inherit</option>
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
                <Box
                  position="absolute"
                  right="8px"
                  top="50%"
                  transform="translateY(-50%)"
                  pointerEvents="none"
                  color="#64748b"
                >
                  <Icon name="chevronDown" size={14} />
                </Box>
              </Box>
            </Box>

            {/* Release Candidates Only */}
            <Box>
              <Text fontSize="12px" fontWeight="600" color="#475569" mb={1.5}>
                Release Candidates Only
              </Text>
              <Box
                w="38px"
                h="20px"
                borderRadius="10px"
                bg={firmwareRCOnly ? themeColors.brand.accent : '#cbd5e1'}
                position="relative"
                cursor="pointer"
                transition="all 0.2s ease"
                onClick={() => { if (!isSaving) changeRules({ firmwareRCOnly: !firmwareRCOnly }); }}
                title={firmwareRCOnly ? 'Enabled' : 'Disabled'}
              >
                <Box
                  w="16px"
                  h="16px"
                  borderRadius="50%"
                  bg="#ffffff"
                  position="absolute"
                  top="2px"
                  left={firmwareRCOnly ? '20px' : '2px'}
                  transition="all 0.2s ease"
                  boxShadow="0 1px 2px rgba(0,0,0,0.2)"
                />
              </Box>
            </Box>
          </Flex>
        </Box>

        {/* Modular Sections Card matching OWPROV */}
        {hasExistingConfig && isConfigLoading ? (
          <Flex
            p={8}
            borderRadius="8px"
            bg="#f8fafc"
            border="1px solid #e2e8f0"
            align="center"
            justify="center"
            direction="column"
            gap={3}
            minH="200px"
          >
            <Spinner size="md" color={themeColors.brand.primary} />
            <Text fontSize="13px" color="#64748b" fontWeight="500">
              Loading configuration template...
            </Text>
          </Flex>
        ) : hasExistingConfig && isConfigError ? (
          <Flex
            p={4}
            borderRadius="8px"
            bg="#fef2f2"
            border="1px solid #fecaca"
            align="center"
            justify="space-between"
            gap={3}
          >
            <Flex align="center" gap={2}>
              <Icon name="alertTriangle" size={18} color="#ef4444" />
              <Box>
                <Text fontSize="13px" color="#991b1b" fontWeight="600">
                  Failed to load configuration template
                </Text>
                <Text fontSize="12px" color="#b91c1c">
                  {configError instanceof Error
                    ? configError.message
                    : 'Network error fetching configuration. Saving is disabled to prevent data loss.'}
                </Text>
              </Box>
            </Flex>
            <Button
              size="xs"
              variant="outline"
              borderColor="#f87171"
              color="#b91c1c"
              _hover={{ bg: '#fee2e2' }}
              onClick={() => refetchConfig()}
            >
              Retry
            </Button>
          </Flex>
        ) : (
          <ConfigurationSectionsCard
            key={configKey}
            initialJson={initialJson}
            disabled={isSaving}
            onStateChange={handleStateChange}
            platform={platform}
          />
        )}

        {/* Save Bar */}
        <Flex justify="flex-end" pt={3} borderTop="1px solid" borderColor={themeColors.panel.divider}>
          <Button
            size="sm"
            bg={themeColors.brand.primary}
            color="#ffffff"
            _hover={{ bg: themeColors.brand.primaryHover }}
            onClick={handleSave}
            disabled={
              !device.provTag ||
              isSaving ||
              updateMutation.isPending ||
              waitingForConfiguration ||
              (hasExistingConfig && isConfigError)
            }
            gap={1.5}
            px={5}
          >
            {isSaving || updateMutation.isPending || waitingForConfiguration ? (
              <Spinner size="xs" />
            ) : (
              <Icon name="check" size={14} />
            )}
            {waitingForConfiguration ? 'Loading Configuration...' : 'Save Configuration'}
          </Button>
        </Flex>
      </VStack>
    </Box>
  );
};

export default DeviceSpecificConfigSubTab;
