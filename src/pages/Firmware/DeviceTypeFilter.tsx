import { useMemo, useState } from 'react';
import { Combobox, Portal, createListCollection } from '@chakra-ui/react';
import { MissingFirmwareBadge } from '@/components/ui/MissingFirmwareBadge';
import { themeColors } from '@/theme';

interface DeviceTypeFilterProps {
  deviceTypes: string[];
  allowExactValue?: boolean;
  missingDeviceTypes?: ReadonlySet<string>;
  value: string;
  onChange: (value: string) => void;
}

export const DeviceTypeFilter = ({
  deviceTypes, allowExactValue, missingDeviceTypes, value, onChange,
}: DeviceTypeFilterProps) => {
  const [search, setSearch] = useState<string | null>(null);
  const exactValue = search?.trim() ?? value;
  const customType = allowExactValue && exactValue && !deviceTypes.includes(exactValue) ? exactValue : undefined;
  const collection = useMemo(() => {
    const query = search?.trim().toLowerCase() ?? '';
    const matches = deviceTypes
      .filter((type) => type.toLowerCase().includes(query))
      .sort((a, b) => a.localeCompare(b));
    return createListCollection({ items: customType ? [customType, ...matches] : matches });
  }, [deviceTypes, search, customType]);

  return (
    <Combobox.Root
      collection={collection}
      value={value ? [value] : []}
      inputValue={search ?? value}
      openOnClick
      inputBehavior={allowExactValue ? 'autohighlight' : undefined}
      onInputValueChange={({ inputValue, reason }) => {
        if (reason === 'input-change') setSearch(inputValue);
      }}
      onValueChange={({ value: selected }) => {
        onChange(selected[0] ?? '');
        setSearch(null);
      }}
      onOpenChange={({ open }) => {
        if (!open) setSearch(null);
      }}
      size="sm"
      w={{ base: 'full', sm: '300px' }}
    >
      <Combobox.Label display="flex" alignItems="center" gap={2}>
        Device Type
        {missingDeviceTypes?.has(value) && <MissingFirmwareBadge />}
      </Combobox.Label>
      <Combobox.Control>
        <Combobox.Input
          placeholder="Search device types"
          borderColor={themeColors.panel.border}
          bg={themeColors.panel.bg}
        />
        <Combobox.IndicatorGroup>
          <Combobox.ClearTrigger aria-label="Clear Device Type filter" />
          <Combobox.Trigger aria-label="Show device types" />
        </Combobox.IndicatorGroup>
      </Combobox.Control>
      <Portal>
        <Combobox.Positioner>
          <Combobox.Content maxH="320px">
            <Combobox.Empty>No matching device types.</Combobox.Empty>
            {collection.items.map((type) => (
              <Combobox.Item key={type} item={type} gap={2}>
                <Combobox.ItemText flex="1">
                  {type === customType ? `Use “${type}”` : type}
                </Combobox.ItemText>
                {missingDeviceTypes?.has(type) && <MissingFirmwareBadge />}
                <Combobox.ItemIndicator />
              </Combobox.Item>
            ))}
          </Combobox.Content>
        </Combobox.Positioner>
      </Portal>
    </Combobox.Root>
  );
};
