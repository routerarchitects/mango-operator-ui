import React, { useMemo, useState } from 'react';
import { Box, Button, Flex, Input, Text, VStack } from '@chakra-ui/react';
import { Icon } from '@/components/icons/Icon';
import { themeColors } from '@/theme';
import type { PropertyScopeType, PropertyTreeNode } from '@/api';
import { flattenTree } from '../propertyUtils';

interface Props {
  nodes: PropertyTreeNode[];
  selectedType?: PropertyScopeType;
  selectedId?: string;
  onSelect: (node: PropertyTreeNode) => void;
  compact?: boolean;
  nonSelectableId?: string;
}

const TreeRow: React.FC<{
  node: PropertyTreeNode;
  depth: number;
  selectedType?: PropertyScopeType;
  selectedId?: string;
  expanded: Set<string>;
  toggle: (id: string) => void;
  onSelect: (node: PropertyTreeNode) => void;
  nonSelectableId?: string;
}> = ({ node, depth, selectedType, selectedId, expanded, toggle, onSelect, nonSelectableId }) => {
  const hasChildren = node.children.length > 0;
  const isOpen = expanded.has(node.id);
  const isSelected = node.id === selectedId && node.type === selectedType;
  return (
    <Box role={hasChildren ? 'group' : undefined} aria-label={hasChildren ? node.name : undefined}>
      <Flex
        align="center"
        gap={1}
        minH="38px"
        pl={`${8 + depth * 18}px`}
        pr={2}
        borderLeft={isSelected ? `3px solid ${themeColors.brand.accent}` : '3px solid transparent'}
        bg={isSelected ? themeColors.brand.accentLight : 'transparent'}
        _hover={{ bg: isSelected ? themeColors.brand.accentLight : themeColors.canvas.bg }}
      >
        <Button
          type="button"
          aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${node.name || 'scope'}`}
          aria-expanded={hasChildren ? isOpen : undefined}
          visibility={hasChildren ? 'visible' : 'hidden'}
          minW="24px"
          w="24px"
          h="24px"
          p={0}
          bg="transparent"
          onClick={() => toggle(node.id)}
        >
          <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={14} color="black" />
        </Button>
        <Button
          type="button"
          aria-pressed={isSelected}
          disabled={node.id === nonSelectableId}
          flex="1"
          justifyContent="flex-start"
          h="34px"
          px={1}
          bg="transparent"
          color={themeColors.text.primary}
          fontSize="12px"
          fontWeight={isSelected ? '700' : '500'}
          overflow="hidden"
          onClick={() => onSelect(node)}
        >
          <Flex align="center" gap={2} minW={0}>
            <Icon name={node.type === 'property' ? 'building' : 'landmark'} size={15} />
            <Text truncate>{node.name || 'Unnamed scope'}</Text>
          </Flex>
        </Button>
      </Flex>
      {hasChildren && isOpen && node.children.map((child) => (
        <TreeRow
          key={`${child.type}-${child.id}`}
          node={child}
          depth={depth + 1}
          selectedType={selectedType}
          selectedId={selectedId}
          expanded={expanded}
          toggle={toggle}
          onSelect={onSelect}
          nonSelectableId={nonSelectableId}
        />
      ))}
    </Box>
  );
};

const filterTree = (nodes: PropertyTreeNode[], search: string): PropertyTreeNode[] => {
  if (!search.trim()) return nodes;
  const query = search.toLowerCase();
  return nodes.flatMap((node) => {
    const children = filterTree(node.children, search);
    if (node.name.toLowerCase().includes(query) || children.length > 0) {
      return [{ ...node, children }];
    }
    return [];
  });
};

export const PropertyHierarchy: React.FC<Props> = ({
  nodes, selectedType, selectedId, onSelect, compact = false, nonSelectableId,
}) => {
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(nodes.map((n) => n.id)));
  const filtered = useMemo(() => filterTree(nodes, search), [nodes, search]);

  const toggle = (id: string) => setExpanded((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  return (
    <Box
      w={compact ? 'full' : { base: '100%', lg: '300px' }}
      minW={compact ? 0 : { lg: '300px' }}
      border={compact ? '0' : '1px solid'}
      borderColor={themeColors.panel.border}
      borderRadius="8px"
      bg={themeColors.panel.bg}
      overflow="hidden"
    >
      <Box p={3} borderBottom="1px solid" borderColor={themeColors.panel.divider}>
        {!compact && <Text fontSize="13px" fontWeight="700" mb={2}>Property hierarchy</Text>}
        <Flex position="relative" align="center">
          <Box position="absolute" left="10px" color={themeColors.text.muted} zIndex={1}>
            <Icon name="search" size={15} />
          </Box>
          <Input
            aria-label="Search properties or venues"
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault();
            }}
            value={search}
            onChange={(event) => {
              const value = event.target.value;
              setSearch(value);
              if (value.trim()) {
                const matches = flattenTree(filterTree(nodes, value));
                setExpanded((current) => new Set([...current, ...matches.map((node) => node.id)]));
              }
            }}
            placeholder="Search properties or venues"
            pl="32px"
            h="36px"
            fontSize="12px"
          />
        </Flex>
      </Box>
      <VStack align="stretch" gap={0} py={1} maxH={compact ? 'min(240px, 40vh)' : { base: '280px', lg: 'calc(100vh - 230px)' }} overflowY="auto">
        {filtered.length === 0 ? (
          <Text px={4} py={6} textAlign="center" fontSize="12px" color={themeColors.text.muted}>
            No matching authorized scope.
          </Text>
        ) : filtered.map((node) => (
          <TreeRow
            key={`${node.type}-${node.id}`}
            node={node}
            depth={0}
            selectedType={selectedType}
            selectedId={selectedId}
            expanded={expanded}
            toggle={toggle}
            onSelect={onSelect}
            nonSelectableId={nonSelectableId}
          />
        ))}
      </VStack>
    </Box>
  );
};
