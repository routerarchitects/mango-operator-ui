import { useId, useState } from 'react';
import { Button, Field, Popover, Text } from '@chakra-ui/react';
import { ROOT_PROPERTY_ID, type PropertyTreeNode } from '@/api/properties';
import { Icon } from '@/components/icons/Icon';
import { PropertyHierarchy } from '@/pages/Properties/components/PropertyHierarchy';
import { themeColors } from '@/theme';

interface DeviceParentPickerProps {
  scopes: PropertyTreeNode[];
  selected?: PropertyTreeNode;
  isRoot: boolean;
  isUnassigned: boolean;
  isLoading: boolean;
  onSelect: (node?: PropertyTreeNode) => void;
}

export function DeviceParentPicker({
  scopes, selected, isRoot, isUnassigned, isLoading, onSelect,
}: DeviceParentPickerProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const label = selected ? selected.name || 'Unnamed scope'
    : isUnassigned ? 'None' : isLoading ? 'Loading scopes…' : 'Select a parent';

  const select = (node?: PropertyTreeNode) => {
    onSelect(node);
    setOpen(false);
  };

  return (
    <Popover.Root open={open} onOpenChange={({ open }) => setOpen(open)} lazyMount
      positioning={{ placement: 'bottom-start', strategy: 'fixed', hideWhenDetached: true }}>
      <Field.Root required={!isRoot}>
        <Field.Label htmlFor={id} id={`${id}-label`}>Parent</Field.Label>
        <Popover.Trigger asChild>
          <Button id={id} type="button" variant="outline" size="sm" w="full"
            justifyContent="space-between" fontWeight="normal" title={label}
            aria-labelledby={`${id}-label ${id}-value`}>
            <Text id={`${id}-value`} as="span" truncate>{label}</Text>
            <Icon name="chevronDown" size={16} color="black" />
          </Button>
        </Popover.Trigger>
      </Field.Root>
      <Popover.Positioner>
        <Popover.Content aria-label="Select device parent" w="min(320px, calc(100vw - 32px))"
          bg={themeColors.panel.bg} borderColor={themeColors.panel.border}>
          {isRoot && (
            <Button type="button" variant="ghost" size="sm" justifyContent="flex-start"
              aria-pressed={isUnassigned} onClick={() => select()}>
              None
            </Button>
          )}
          {isLoading ? <Text role="status" p={3}>Loading scopes…</Text> : (
            <PropertyHierarchy compact nodes={scopes} nonSelectableId={ROOT_PROPERTY_ID} selectedType={selected?.type}
              selectedId={selected?.id} onSelect={select} />
          )}
        </Popover.Content>
      </Popover.Positioner>
    </Popover.Root>
  );
}
