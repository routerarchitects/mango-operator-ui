import { useId, useState, type FormEvent } from 'react';
import {
  Button, Dialog, Field, HStack, IconButton, Input, NativeSelect, Portal,
  SimpleGrid, Text, VStack,
} from '@chakra-ui/react';
import { useCreateInventoryDevice } from '@/api/devices';
import { getResourceErrorMessage } from '@/api/errors';
import { useMergedDeviceTypeCatalog } from '@/api/fms/catalog';
import { ROOT_PROPERTY_ID, usePropertyTree, type PropertyTreeNode } from '@/api/properties';
import { Icon } from '@/components/icons/Icon';
import { toaster } from '@/components/ui/toaster';
import { ConfigurationSectionsCard } from '@/pages/Configuration/components/ConfigurationSectionsCard';
import type { ConfigurationSectionsState } from '@/pages/Configuration/components/ConfigurationSectionsCard/types';
import { compileStateToModularConfigurationElements } from '@/pages/Configuration/components/ConfigurationSectionsCard/utils';
import { findTreeNode } from '@/pages/Properties/propertyUtils';
import { themeColors } from '@/theme';
import { RrmEditorField } from '../DeviceWorkspace/tabs/ConfigurationTab/RrmEditorField';
import { DeviceParentPicker } from './DeviceParentPicker';

const inheritOptions = { inherit: 'Inherit', yes: 'Yes', no: 'No' };
const deviceClasses = { any: 'any', entity: 'entity', venue: 'venue', subscriber: 'subscriber' };
const initialRules = { rrm: 'inherit', firmwareUpgrade: 'inherit', rcOnly: 'inherit' };
const initialConfigurationRules = { rrm: 'inherit', firmwareUpgrade: 'no', rcOnly: 'no' };
const serialPattern = '([0-9A-Fa-f]{12}|([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}|([0-9A-Fa-f]{2}-){5}[0-9A-Fa-f]{2})';

function RuleSelect({
  label, value, options, onChange,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  onChange: (value: string) => void;
}) {
  return (
    <Field.Root required>
      <Field.Label>{label}</Field.Label>
      <NativeSelect.Root size="sm">
        <NativeSelect.Field value={value} onChange={(event) => onChange(event.target.value)}>
          {Object.entries(options).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </NativeSelect.Field>
        <NativeSelect.Indicator />
      </NativeSelect.Root>
    </Field.Root>
  );
}

export function CreateDeviceDialog({ isRoot, onClose }: { isRoot: boolean; onClose: () => void }) {
  const formId = useId();
  const create = useCreateInventoryDevice();
  const catalog = useMergedDeviceTypeCatalog();
  const tree = usePropertyTree();
  const [serial, setSerial] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [note, setNote] = useState('');
  const [group, setGroup] = useState('');
  const [model, setModel] = useState('');
  const [parentSelection, setParentSelection] = useState<Pick<PropertyTreeNode, 'id' | 'type'>>();
  const [devClass, setDevClass] = useState('any');
  const [ignoreOverrides, setIgnoreOverrides] = useState(false);
  const [rules, setRules] = useState(initialRules);
  const [includeConfiguration, setIncludeConfiguration] = useState(false);
  const [configRules, setConfigRules] = useState(initialConfigurationRules);
  const [sections, setSections] = useState<ConfigurationSectionsState>();

  const groups = catalog.mergedCatalog?.deviceClasses ?? [];
  const deviceGroup = group || (groups.includes('ap') ? 'ap' : groups[0]) || '';
  const models = catalog.mergedCatalog?.deviceTypesByClass[deviceGroup] ?? [];
  const deviceType = model || models[0] || '';
  const platform = deviceGroup === 'ap' || deviceGroup === 'switch' || deviceGroup === 'olg' ? deviceGroup : undefined;
  const scopes = tree.isError ? [] : tree.data ?? [];
  const parent = parentSelection && parentSelection.id !== ROOT_PROPERTY_ID
    ? findTreeNode(scopes, parentSelection.type, parentSelection.id) : undefined;
  const isUnassigned = isRoot && !parentSelection;
  const canSave = serial.trim() && name.trim() && groups.includes(deviceGroup) && models.includes(deviceType)
    && (parent || isUnassigned) && (!includeConfiguration || platform);

  const resetConfiguration = () => {
    setIncludeConfiguration(false);
    setConfigRules(initialConfigurationRules);
    setSections(undefined);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSave || create.isPending) return;
    const serialNumber = serial.trim().replace(/[:-]/g, '').toLowerCase();
    try {
      const device = await create.mutateAsync({
        serialNumber, name: name.trim(), deviceGroup, deviceType, devClass,
        entity: parent?.type === 'property' ? parent.id : undefined,
        venue: parent?.type === 'venue' ? parent.id : undefined,
        description: description.trim() || undefined,
        notes: note.trim() ? [{ note: note.trim() }] : undefined,
        deviceRules: rules,
        doNotAllowOverrides: ignoreOverrides,
        createObjects: includeConfiguration ? {
          objects: [{ configuration: {
            name: `device:${serialNumber}`,
            deviceGroup,
            deviceTypes: [deviceType],
            deviceRules: configRules,
            configuration: sections ? compileStateToModularConfigurationElements(sections) : [],
          } }],
        } : undefined,
      });
      if (includeConfiguration && !device?.deviceConfiguration) {
        toaster.warning({ title: 'Device created', description: 'OWPROV did not return an attached configuration.' });
      } else {
        toaster.success({ title: 'Device created' });
      }
      onClose();
    } catch {
      // Render the rejected mutation's response in the dialog so the operator can correct it.
    }
  };

  return (
    <Dialog.Root open size="xl" placement="center" scrollBehavior="inside"
      closeOnEscape={!create.isPending} closeOnInteractOutside={false}
      onOpenChange={({ open }) => { if (!open && !create.isPending) onClose(); }}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content maxW="min(95vw, 1250px)">
            <Dialog.Header bg={themeColors.panel.bg} borderBottom="1px solid" borderColor={themeColors.panel.divider}>
              <HStack justify="space-between" w="full">
                <Dialog.Title>Create Device</Dialog.Title>
                <HStack gap={2}>
                  <IconButton aria-label="Save device" title="Save device" type="submit" form={formId} size="sm"
                    bg={themeColors.brand.primary} color="white" _hover={{ bg: themeColors.brand.primaryHover }}
                    loading={create.isPending} disabled={!canSave || create.isPending}>
                    <Icon name="save" size={16} />
                  </IconButton>
                  <Dialog.CloseTrigger asChild position="static">
                    <IconButton aria-label="Close" size="sm" variant="outline" disabled={create.isPending}>
                      <Icon name="x" size={16} />
                    </IconButton>
                  </Dialog.CloseTrigger>
                </HStack>
              </HStack>
            </Dialog.Header>
            <Dialog.Body>
              <VStack align="stretch" gap={4}>
                {create.error && <Text role="alert" color={themeColors.status.error.text} whiteSpace="pre-wrap">
                  {getResourceErrorMessage(create.error, 'Could not create the device.')}
                </Text>}
                {catalog.isLoading && <Text role="status">Loading device models…</Text>}
                {Boolean(catalog.error) && <HStack>
                  <Text role="alert">{getResourceErrorMessage(catalog.error, 'Could not load device models.')}</Text>
                  <Button size="xs" variant="outline" onClick={catalog.refetch}>Retry</Button>
                </HStack>}
                {Boolean(tree.error) && <HStack>
                  <Text role="alert">{getResourceErrorMessage(tree.error, 'Could not load parent scopes.')}</Text>
                  <Button size="xs" variant="outline" onClick={() => tree.refetch()}>Retry</Button>
                </HStack>}
                <form id={formId} onSubmit={submit}>
                  <fieldset disabled={create.isPending}>
                    <SimpleGrid columns={{ base: 1, sm: 2, lg: 4, xl: 6 }} gap={4} alignItems="start">
                      <Field.Root required>
                        <Field.Label>Serial Number</Field.Label>
                        <Input size="sm" required pattern={serialPattern} value={serial}
                          onChange={(event) => setSerial(event.target.value)} />
                        <Field.HelperText>12 hexadecimal digits</Field.HelperText>
                      </Field.Root>
                      <Field.Root required><Field.Label>Name</Field.Label>
                        <Input size="sm" required value={name} onChange={(event) => setName(event.target.value)} />
                      </Field.Root>
                      <RuleSelect label="Device Group" value={deviceGroup}
                        options={Object.fromEntries(groups.map((value) => [value, value]))}
                        onChange={(value) => { setGroup(value); setModel(''); resetConfiguration(); }} />
                      <RuleSelect label="Device Type" value={deviceType}
                        options={Object.fromEntries(models.map((value) => [value, value]))}
                        onChange={setModel} />
                      <DeviceParentPicker scopes={scopes} selected={parent} isRoot={isRoot}
                        isUnassigned={isUnassigned} isLoading={tree.isLoading}
                        onSelect={(node) => setParentSelection(node && { id: node.id, type: node.type })} />
                      <RuleSelect label="Release Candidates Only" value={rules.rcOnly} options={inheritOptions}
                        onChange={(rcOnly) => setRules((current) => ({ ...current, rcOnly }))} />
                      <RrmEditorField value={rules.rrm} onChange={(rrm) => setRules((current) => ({ ...current, rrm }))} />
                      <RuleSelect label="Firmware Upgrade" value={rules.firmwareUpgrade} options={inheritOptions}
                        onChange={(firmwareUpgrade) => setRules((current) => ({ ...current, firmwareUpgrade }))} />
                      <RuleSelect label="Device Class" value={devClass} options={deviceClasses} onChange={setDevClass} />
                      <Field.Root>
                        <Field.Label as="label">
                          <input type="checkbox" checked={ignoreOverrides}
                            onChange={(event) => setIgnoreOverrides(event.target.checked)} />
                          Ignore Configuration Overrides
                        </Field.Label>
                      </Field.Root>
                      <Field.Root><Field.Label>Description</Field.Label>
                        <Input size="sm" value={description} onChange={(event) => setDescription(event.target.value)} />
                      </Field.Root>
                      <Field.Root><Field.Label>Note</Field.Label>
                        <Input size="sm" value={note} onChange={(event) => setNote(event.target.value)} />
                      </Field.Root>
                    </SimpleGrid>
                  </fieldset>
                </form>
                {platform && models.includes(deviceType) && (includeConfiguration ? (
                  <VStack align="stretch" gap={3}>
                    <HStack justify="space-between">
                      <Text fontWeight="700">Device Configuration</Text>
                      <IconButton aria-label="Remove device configuration" variant="outline" size="sm"
                        disabled={create.isPending} onClick={resetConfiguration}>
                        <Icon name="trash" size={15} />
                      </IconButton>
                    </HStack>
                    <fieldset disabled={create.isPending}>
                      <SimpleGrid columns={{ base: 1, sm: 3 }} maxW="650px" gap={4}>
                        <RrmEditorField value={configRules.rrm} required
                          onChange={(rrm) => setConfigRules((current) => ({ ...current, rrm }))} />
                        <RuleSelect label="Firmware Upgrade" value={configRules.firmwareUpgrade} options={inheritOptions}
                          onChange={(firmwareUpgrade) => setConfigRules((current) => ({ ...current, firmwareUpgrade }))} />
                        <Field.Root>
                          <Field.Label as="label">
                            <input type="checkbox" checked={configRules.rcOnly === 'yes'}
                              onChange={(event) => setConfigRules((current) => ({ ...current, rcOnly: event.target.checked ? 'yes' : 'no' }))} />
                            Release Candidates Only
                          </Field.Label>
                        </Field.Root>
                      </SimpleGrid>
                    </fieldset>
                    <ConfigurationSectionsCard platform={platform} onStateChange={setSections} disabled={create.isPending} />
                  </VStack>
                ) : (
                  <Button alignSelf="center" size="sm" variant="outline" onClick={() => setIncludeConfiguration(true)}
                    disabled={create.isPending}>Create configuration for this device</Button>
                ))}
              </VStack>
            </Dialog.Body>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
