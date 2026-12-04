import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const devicesApiSource = fs.readFileSync(new URL('../src/api/devices.ts', import.meta.url), 'utf8');

const loadFirmwareCatalogModule = ({ axiosFms, queryClient, useQueryImpl, useMutationImpl }) => {
  const start = devicesApiSource.indexOf('export const FIRMWARE_CATALOG_STALE_TIME_MS');
  const end = devicesApiSource.indexOf('export interface DeviceCommandAuthRequest');
  assert.notEqual(start, -1, 'FIRMWARE_CATALOG_STALE_TIME_MS must be exported from src/api/devices.ts');
  assert.notEqual(end, -1, 'DeviceCommandAuthRequest marker must exist in src/api/devices.ts');

  const slice = devicesApiSource.slice(start, end);
  const compiled = ts.transpileModule(slice, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2023,
      esModuleInterop: true,
    },
  }).outputText;

  const exports = {};
  const fn = new Function(
    'exports',
    'axiosFms',
    'useQueryClient',
    'useQuery',
    'useMutation',
    'useMemo',
    compiled
  );
  fn(
    exports,
    axiosFms,
    () => queryClient,
    useQueryImpl ?? ((opts) => opts),
    useMutationImpl ?? ((opts) => opts),
    (factory) => factory()
  );
  return exports;
};

const loadMissingFirmwareBadge = () => {
  const source = fs.readFileSync(
    new URL('../src/components/ui/MissingFirmwareBadge.tsx', import.meta.url),
    'utf8'
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2023,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const jsx = (type, props) => (typeof type === 'function' ? type(props) : { type, props });
  const exports = {};
  const require = (name) => {
    if (name === 'react') return { default: { createElement: jsx } };
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    return new Proxy({}, { get: (_, key) => String(key) });
  };
  new Function('require', 'exports', compiled)(require, exports);
  return exports.MissingFirmwareBadge;
};

test('firmware catalog queries use bounded staleTime and query missingDeviceSet=true', async () => {
  const calls = [];
  const axiosFms = {
    get: async (url) => {
      calls.push(url);
      if (url === 'firmwares?deviceSet=true') {
        return { data: { deviceTypes: ['ap_available'], deviceClasses: ['ap'], deviceTypesByClass: { ap: ['ap_available'] } } };
      }
      if (url === 'firmwares?missingDeviceSet=true') {
        return { data: { deviceTypes: ['ap_discovered'], deviceClasses: ['ap'], deviceTypesByClass: { ap: ['ap_discovered'] } } };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  };

  const mod = loadFirmwareCatalogModule({ axiosFms, queryClient: { invalidateQueries: () => {} } });

  assert.equal(Number.isFinite(mod.FIRMWARE_CATALOG_STALE_TIME_MS), true);
  assert.ok(mod.FIRMWARE_CATALOG_STALE_TIME_MS > 0, 'FIRMWARE_CATALOG_STALE_TIME_MS must be positive');

  const deviceTypeQuery = mod.useGetDeviceTypeInfo();
  assert.equal(deviceTypeQuery.staleTime, mod.FIRMWARE_CATALOG_STALE_TIME_MS);
  assert.notEqual(deviceTypeQuery.staleTime, Infinity);

  const missingQuery = mod.useGetMissingDeviceTypeInfo();
  assert.deepEqual(missingQuery.queryKey, ['get-missing-device-type-info']);
  assert.equal(missingQuery.staleTime, mod.FIRMWARE_CATALOG_STALE_TIME_MS);

  const available = await mod.getDeviceTypeInfo();
  const missing = await mod.getMissingDeviceTypeInfo();
  assert.deepEqual(calls, ['firmwares?deviceSet=true', 'firmwares?missingDeviceSet=true']);
  assert.deepEqual(available.deviceTypes, ['ap_available']);
  assert.deepEqual(missing.deviceTypes, ['ap_discovered']);
});

test('firmware upload and delete mutations invalidate catalog, missing-device-set, and available-firmware queries', async () => {
  const requests = [];
  const invalidated = [];
  const axiosFms = {
    post: async (url, payload) => {
      requests.push({ method: 'POST', url, payload });
      return { data: { id: 'fw-123' } };
    },
    delete: async (url) => {
      requests.push({ method: 'DELETE', url });
      return { data: {} };
    },
  };
  const queryClient = {
    invalidateQueries: async (opts) => {
      invalidated.push(opts.queryKey);
    },
  };

  const mod = loadFirmwareCatalogModule({ axiosFms, queryClient });

  const uploadMutation = mod.useUploadFirmware();
  await uploadMutation.mutationFn({ deviceType: 'ap_discovered', revision: '1.0.0' });
  await uploadMutation.onSuccess();

  assert.deepEqual(requests[0], {
    method: 'POST',
    url: 'firmware',
    payload: { deviceType: 'ap_discovered', revision: '1.0.0' },
  });
  assert.deepEqual(invalidated, [
    ['get-device-type-info'],
    ['get-missing-device-type-info'],
    ['available-firmware'],
  ]);

  invalidated.length = 0;
  const deleteMutation = mod.useDeleteFirmware();
  await deleteMutation.mutationFn('fw/123');
  await deleteMutation.onSuccess();

  assert.deepEqual(requests[1], {
    method: 'DELETE',
    url: 'firmware/fw%2F123',
  });
  assert.deepEqual(invalidated, [
    ['get-device-type-info'],
    ['get-missing-device-type-info'],
    ['available-firmware'],
  ]);
});

const mainConfigSource = fs.readFileSync(
  new URL('../src/pages/Devices/components/DeviceWorkspace/tabs/ConfigurationTab/MainConfigSubTab.tsx', import.meta.url),
  'utf8'
);

const renderMainConfigSubTab = ({
  device,
  deviceTypeInfo,
  missingDeviceTypeInfo,
  onSaveMutate,
  onToast,
}) => {
  const compiled = ts.transpileModule(mainConfigSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2023,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;

  const stateValues = [];
  let stateIndex = 0;
  const setState = (idx) => (val) => {
    stateValues[idx] = typeof val === 'function' ? val(stateValues[idx]) : val;
  };

  const jsx = (type, props) => (typeof type === 'function' ? type(props) : { type, props });
  const exports = {};
  const MissingFirmwareBadge = loadMissingFirmwareBadge();

  const mergeDeviceTypeCatalogs = (available, missing) => {
    const deviceClasses = Array.from(
      new Set([...(available?.deviceClasses || []), ...(missing?.deviceClasses || [])])
    );
    const deviceTypesByClass = {};
    const allClasses = new Set([
      ...Object.keys(available?.deviceTypesByClass || {}),
      ...Object.keys(missing?.deviceTypesByClass || {}),
    ]);
    for (const cls of allClasses) {
      deviceTypesByClass[cls] = Array.from(
        new Set([
          ...(available?.deviceTypesByClass?.[cls] || []),
          ...(missing?.deviceTypesByClass?.[cls] || []),
        ])
      );
    }
    const availableTypes = new Set(available?.deviceTypes || []);
    for (const types of Object.values(available?.deviceTypesByClass || {})) {
      for (const t of types || []) availableTypes.add(t);
    }
    const missingDeviceTypes = new Set();
    for (const t of missing?.deviceTypes || []) {
      if (!availableTypes.has(t)) missingDeviceTypes.add(t);
    }
    for (const types of Object.values(missing?.deviceTypesByClass || {})) {
      for (const t of types || []) {
        if (!availableTypes.has(t)) missingDeviceTypes.add(t);
      }
    }
    return {
      deviceClasses,
      deviceTypes: Array.from(new Set([...availableTypes, ...missingDeviceTypes])),
      deviceTypesByClass,
      missingDeviceTypes,
    };
  };

  const require = (name) => {
    if (name === 'react') {
      return {
        default: { createElement: jsx },
        useState: (initial) => {
          const idx = stateIndex++;
          if (!(idx in stateValues)) {
            stateValues[idx] = typeof initial === 'function' ? initial() : initial;
          }
          return [stateValues[idx], setState(idx)];
        },
        useEffect: () => {},
        useMemo: (fn) => fn(),
      };
    }
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name === '@/api/devices') {
      return {
        useGetDeviceTypeInfo: () => ({
          data: deviceTypeInfo,
          isLoading: false,
          isError: false,
          error: null,
          refetch: async () => {},
        }),
        useGetMissingDeviceTypeInfo: () => ({
          data: missingDeviceTypeInfo,
          isLoading: false,
          isError: false,
        }),
        useUpdateDeviceTag: () => ({
          mutateAsync: onSaveMutate || (async () => {}),
          isPending: false,
        }),
        mergeDeviceTypeCatalogs,
        useMergedDeviceTypeCatalog: () => ({
          mergedCatalog: mergeDeviceTypeCatalogs(deviceTypeInfo, missingDeviceTypeInfo),
          ...mergeDeviceTypeCatalogs(deviceTypeInfo, missingDeviceTypeInfo),
          isLoading: false,
          isError: false,
          error: null,
          refetch: async () => {},
        }),
      };
    }
    if (name === '@/components/ui/MissingFirmwareBadge') {
      return { MissingFirmwareBadge };
    }
    if (name === '@/api/users') {
      return {
        useGetEntities: () => ({ data: [] }),
        useGetVenues: () => ({ data: [] }),
      };
    }
    if (name === '@/components/ui/toaster') {
      return { toaster: { create: onToast || (() => {}) } };
    }
    if (name === '@/theme') {
      return {
        themeColors: {
          input: { border: '#cbd5e1' },
          panel: { divider: '#e2e8f0', border: '#cbd5e1' },
          text: { primary: '#0f172a', muted: '#64748b' },
          brand: { primary: '#2563eb' },
        },
      };
    }
    if (name === './RrmEditorField') return { RrmEditorField: () => null };
    if (name === './rrmHelper') return { normalizeRrmForSubmission: (v) => v };
    return new Proxy({}, { get: (_, key) => String(key) });
  };

  new Function('require', 'exports', compiled)(require, exports);
  const render = () => {
    stateIndex = 0;
    return exports.MainConfigSubTab({ device });
  };
  return { render };
};

const findNodes = (node, predicate, acc = []) => {
  if (!node || typeof node !== 'object') return acc;
  if (Array.isArray(node)) {
    for (const child of node) findNodes(child, predicate, acc);
    return acc;
  }
  if (predicate(node)) acc.push(node);
  if (node.props?.children !== undefined) findNodes(node.props.children, predicate, acc);
  return acc;
};

const textOf = (node) => {
  if (node == null || typeof node === 'boolean') return '';
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (typeof node === 'object') return textOf(node.props?.children);
  return String(node);
};

test('MainConfigSubTab lists missingDeviceSet=true device types, renders No firmware uploaded badge, and allows saving', async () => {
  const savedCalls = [];
  const toastCalls = [];

  const { render } = renderMainConfigSubTab({
    device: {
      serialNumber: 'SN-DISC-1',
      name: 'Discovered AP',
      deviceGroup: 'ap',
      deviceType: 'ap_available',
      provTag: {
        serialNumber: 'SN-DISC-1',
        deviceGroup: 'ap',
        platform: 'AP',
        deviceType: 'ap_available',
      },
    },
    deviceTypeInfo: {
      deviceClasses: ['ap'],
      deviceTypes: ['ap_available'],
      deviceTypesByClass: { ap: ['ap_available'] },
    },
    missingDeviceTypeInfo: {
      deviceClasses: ['ap', 'switch'],
      deviceTypes: ['ap_discovered', 'sw_discovered'],
      deviceTypesByClass: { ap: ['ap_discovered'], switch: ['sw_discovered'] },
    },
    onSaveMutate: async (payload) => {
      savedCalls.push(payload);
    },
    onToast: (t) => toastCalls.push(t),
  });

  let tree = render();
  const selects = findNodes(tree, (n) => n.type === 'select');
  assert.ok(selects.length >= 2, 'Expected Device Group and Device Type selects');

  const groupOptions = findNodes(selects[0], (n) => n.type === 'option').map((o) => o.props.value);
  assert.ok(groupOptions.includes('ap'));
  assert.ok(groupOptions.includes('switch'), 'Device Group must include class from missingDeviceSet=true');

  const typeSelect = selects[1];
  const typeOptions = findNodes(typeSelect, (n) => n.type === 'option');
  assert.deepEqual(
    typeOptions.map((o) => o.props.value),
    ['ap_available', 'ap_discovered']
  );
  assert.match(textOf(typeOptions[1]), /No firmware uploaded/);

  // Currently selected is ap_available -> no warning badge outside select options
  const badgesBefore = findNodes(tree, (n) => n.type === 'Badge');
  assert.equal(
    badgesBefore.some((b) => textOf(b).includes('No firmware uploaded')),
    false
  );

  // Select discovered deviceType lacking AVAILABLE firmware
  typeSelect.props.onChange({ target: { value: 'ap_discovered' } });
  tree = render();

  const badgesAfter = findNodes(tree, (n) => n.type === 'Badge');
  assert.equal(
    badgesAfter.some((b) => textOf(b).includes('No firmware uploaded')),
    true,
    'Selecting a discovered deviceType lacking AVAILABLE firmware must render No firmware uploaded badge'
  );

  // Save must succeed rather than blocking edits before firmware upload
  const saveButton = findNodes(
    tree,
    (n) => n.type === 'Button' && textOf(n).includes('Save')
  )[0];
  assert.ok(saveButton, 'Save button must be rendered');
  await saveButton.props.onClick();

  assert.equal(savedCalls.length, 1);
  assert.equal(savedCalls[0].payload.deviceType, 'ap_discovered');
  assert.equal(toastCalls.some((t) => t.type === 'error'), false);
});

const renderConfigModal = (relativePath, initialConfig, missingDeviceTypeInfo) => {
  const source = fs.readFileSync(new URL(relativePath, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2023,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;

  const stateValues = [];
  let stateIndex = 0;
  const setState = (idx) => (val) => {
    stateValues[idx] = typeof val === 'function' ? val(stateValues[idx]) : val;
  };
  const jsx = (type, props) => (typeof type === 'function' ? type(props) : { type, props });
  const exports = {};
  const MissingFirmwareBadge = loadMissingFirmwareBadge();

  const require = (name) => {
    if (name === 'react') {
      return {
        default: { createElement: jsx },
        useState: (initial) => {
          const idx = stateIndex++;
          if (!(idx in stateValues)) {
            stateValues[idx] = typeof initial === 'function' ? initial() : initial;
          }
          return [stateValues[idx], setState(idx)];
        },
        useEffect: () => {},
        useMemo: (fn) => fn(),
      };
    }
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name === '@/api/devices') {
      return {
        useGetDeviceTypeInfo: () => ({ data: { deviceTypes: ['ap_available'], deviceClasses: ['ap'], deviceTypesByClass: { ap: ['ap_available'] } } }),
        useGetMissingDeviceTypeInfo: () => ({ data: missingDeviceTypeInfo }),
        mergeDeviceTypeCatalogs: (available, missing) => {
          const availableSet = new Set(available?.deviceTypes || []);
          const missingSet = new Set((missing?.deviceTypes || []).filter((t) => !availableSet.has(t)));
          return { missingDeviceTypes: missingSet, deviceTypes: [...availableSet, ...missingSet], deviceClasses: ['ap'], deviceTypesByClass: {} };
        },
        useMergedDeviceTypeCatalog: () => {
          const availableSet = new Set(['ap_available']);
          const missingSet = new Set((missingDeviceTypeInfo?.deviceTypes || []).filter((t) => !availableSet.has(t)));
          const mergedCatalog = {
            missingDeviceTypes: missingSet,
            deviceTypes: [...availableSet, ...missingSet],
            deviceClasses: ['ap'],
            deviceTypesByClass: {},
          };
          return {
            mergedCatalog,
            ...mergedCatalog,
            isLoading: false,
            isError: false,
            error: null,
            refetch: async () => {},
          };
        },
      };
    }
    if (name === '@/components/ui/MissingFirmwareBadge') {
      return { MissingFirmwareBadge };
    }
    if (name === '@/api') {
      return {
        useGetEntities: () => ({ data: [] }),
        useGetVenues: () => ({ data: [] }),
        useGetVenue: () => ({ data: null }),
        useGetEntity: () => ({ data: null }),
        useGetVariableBlocksSelect: () => ({ data: [] }),
        parseApiError: (e) => ({ message: String(e) }),
      };
    }
    if (name === '@/theme') {
      return {
        themeColors: {
          panel: { border: '#cbd5e1', bg: '#ffffff', divider: '#e2e8f0' },
          text: { title: '#0f172a', primary: '#0f172a', secondary: '#334155', muted: '#64748b' },
          brand: { primary: '#2563eb' },
        },
      };
    }
    return new Proxy(() => null, {
      get: (_, key) => {
        if (key === '__esModule') return true;
        return String(key);
      },
    });
  };

  new Function('require', 'exports', compiled)(require, exports);
  const Component = exports.DefaultConfigModal || exports.ModularConfigModal;
  return Component({
    isOpen: true,
    onClose: () => {},
    onSave: () => {},
    initialConfig,
  });
};

test('DefaultConfigModal and ModularConfigModal render No firmware uploaded badge for missingDeviceSet=true deviceTypes', () => {
  const missingInfo = {
    deviceClasses: ['ap'],
    deviceTypes: ['ap_discovered'],
    deviceTypesByClass: { ap: ['ap_discovered'] },
  };
  const initialConfig = {
    id: 'cfg-1',
    name: 'Test Config',
    platform: 'ap',
    devicetypes: ['ap_discovered'],
    deviceTypes: ['ap_discovered'],
    rawConfigurationJson: '{}',
    configuration: [],
  };

  const defaultTree = renderConfigModal(
    '../src/pages/Configuration/components/DefaultConfigModal.tsx',
    initialConfig,
    missingInfo
  );
  assert.match(textOf(defaultTree), /No firmware uploaded/);

  const modularTree = renderConfigModal(
    '../src/pages/Configuration/components/ModularConfigModal.tsx',
    initialConfig,
    missingInfo
  );
  assert.match(textOf(modularTree), /No firmware uploaded/);
});

test('useMergedDeviceTypeCatalog merges deviceSet and missingDeviceSet queries', () => {
  const mod = loadFirmwareCatalogModule({
    axiosFms: {},
    queryClient: { invalidateQueries: () => {} },
    useQueryImpl: ({ queryKey }) => {
      if (queryKey[0] === 'get-device-type-info') {
        return {
          data: {
            deviceClasses: ['ap'],
            deviceTypes: ['ap_available'],
            deviceTypesByClass: { ap: ['ap_available'] },
          },
          isLoading: false,
          isError: false,
          error: null,
          refetch: async () => {},
        };
      }
      if (queryKey[0] === 'get-missing-device-type-info') {
        return {
          data: {
            deviceClasses: ['ap', 'switch'],
            deviceTypes: ['ap_discovered', 'sw_discovered'],
            deviceTypesByClass: { ap: ['ap_discovered'], switch: ['sw_discovered'] },
          },
        };
      }
      throw new Error(`Unexpected queryKey: ${queryKey}`);
    },
  });

  const result = mod.useMergedDeviceTypeCatalog();
  assert.deepEqual(result.deviceClasses, ['ap', 'switch']);
  assert.deepEqual(result.deviceTypes, ['ap_available', 'ap_discovered', 'sw_discovered']);
  assert.equal(result.missingDeviceTypes.has('ap_discovered'), true);
  assert.equal(result.missingDeviceTypes.has('ap_available'), false);
  assert.equal(result.mergedCatalog.missingDeviceTypes.has('sw_discovered'), true);
  assert.equal(result.isLoading, false);
  assert.equal(result.isError, false);
});

