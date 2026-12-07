import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { QueryClient, QueryObserver, environmentManager } from '@tanstack/query-core';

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

const completeDeviceSet = (deviceTypesByClass = {}, extraTypes = []) => ({
  deviceTypes: [...new Set([...Object.values(deviceTypesByClass).flat(), ...extraTypes])],
  deviceClasses: Object.keys(deviceTypesByClass),
  deviceTypesByClass,
});

const observeCatalog = (axiosFms, client = new QueryClient()) => {
  let options;
  let observer;
  const mod = loadFirmwareCatalogModule({
    axiosFms,
    queryClient: client,
    useQueryImpl: (queryOptions) => {
      options = queryOptions;
      return observer?.getCurrentResult() ?? {};
    },
  });
  mod.useMergedDeviceTypeCatalog();
  observer = new QueryObserver(client, options);
  return { mod, observer, options };
};

test('catalog query fetches both FMS device sets with bounded freshness', async () => {
  const calls = [];
  const { mod, observer, options } = observeCatalog({
    get: async (url) => {
      calls.push(url);
      const model = url === 'firmwares?deviceSet=true' ? 'ap_available' : 'ap_discovered';
      return { data: completeDeviceSet({ ap: [model] }) };
    },
  });

  assert.equal(options.staleTime, mod.FIRMWARE_CATALOG_STALE_TIME_MS);
  assert.equal(options.refetchInterval, mod.FIRMWARE_CATALOG_STALE_TIME_MS);
  assert.equal(options.enabled, true);

  await observer.refetch();
  assert.deepEqual(calls, ['firmwares?deviceSet=true', 'firmwares?missingDeviceSet=true']);
  const { mergedCatalog } = mod.useMergedDeviceTypeCatalog();
  assert.deepEqual(mergedCatalog.deviceTypesByClass.ap, ['ap_available', 'ap_discovered']);
  assert.deepEqual([...mergedCatalog.missingDeviceTypes], ['ap_discovered']);
  assert.equal(mod.useMergedDeviceTypeCatalog(false).mergedCatalog, undefined);
});

test('a regular firmware-list response cannot masquerade as a valid device set', async () => {
  const { mod, observer } = observeCatalog({ get: async () => ({ data: { firmwares: [] } }) });
  await observer.refetch();
  assert.deepEqual(mod.useMergedDeviceTypeCatalog().failures, [
    'Available firmware', 'Discovered devices without firmware',
  ]);
  assert.equal(mod.useMergedDeviceTypeCatalog().mergedCatalog, undefined);
});

test('firmware upload and delete mutations invalidate both catalog sources through the shared query', async () => {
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
    cancelQueries: async () => {},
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
    ['firmware-device-catalog'],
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
    ['firmware-device-catalog'],
    ['available-firmware'],
  ]);
});

const loadComponent = (relativePath, modules) => {
  const source = fs.readFileSync(new URL(relativePath, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2023,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const exports = {};
  const require = (name) => modules[name] ?? new Proxy(() => null, {
    get: (_, key) => key === '__esModule' ? true : String(key),
  });
  new Function('require', 'exports', compiled)(require, exports);
  return exports;
};

const renderConfigComponent = (relativePath, name, props, queryResult, overrides = {}) => {
  const state = [];
  const effects = [];
  let pendingEffects = [];
  let stateIndex;
  let effectIndex;
  let needsRender;
  const jsx = (type, props) => typeof type === 'function' ? type(props) : { type, props };
  const modules = {
    react: {
      default: { createElement: jsx },
      useState: (initial) => {
        const index = stateIndex++;
        if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [state[index], (next) => {
          const value = typeof next === 'function' ? next(state[index]) : next;
          if (!Object.is(value, state[index])) needsRender = true;
          state[index] = value;
        }];
      },
      useEffect: (effect, deps) => {
        const index = effectIndex++;
        const previous = effects[index];
        if (!previous || deps.some((dep, i) => !Object.is(dep, previous.deps[i]))) {
          pendingEffects.push(() => {
            previous?.cleanup?.();
            effects[index] = { deps, cleanup: effect() };
          });
        }
      },
      useMemo: (factory) => factory(),
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '@/api/devices': {
      ...loadFirmwareCatalogModule({ useQueryImpl: () => queryResult }),
      useUpdateDeviceTag: () => ({ mutateAsync: async () => {}, isPending: false }),
    },
    '@/api/users': {
      useGetEntities: () => ({ data: [] }),
      useGetVenues: () => ({ data: [] }),
    },
    '@/api': {
      useGetEntities: () => ({ data: [] }),
      useGetVenues: () => ({ data: [] }),
      useGetVenue: () => ({ data: null }),
      useGetEntity: () => ({ data: null }),
      useGetVariableBlocksSelect: () => ({ data: [] }),
    },
    '@/api/modularConfigurations': { getConfigurationAffectedDevices: async () => [] },
    '@/components/ui/toaster': { toaster: { create: () => {} } },
    '@/components/ui/MissingFirmwareBadge': { MissingFirmwareBadge: loadMissingFirmwareBadge() },
    '@/theme': {
      themeColors: {
        input: {},
        panel: {},
        text: {},
        brand: {},
      },
    },
    './RrmEditorField': { RrmEditorField: () => null },
    './rrmHelper': { normalizeRrmForSubmission: (value) => value },
    ...overrides,
  };
  Object.assign(modules, {
    '@/components/ui/FirmwareCatalogStatus': loadComponent('../src/components/ui/FirmwareCatalogStatus.tsx', modules),
    './DeviceTypeSuggestions': loadComponent('../src/pages/Configuration/components/DeviceTypeSuggestions.tsx', modules),
  });
  const component = loadComponent(relativePath, modules)[name];

  return () => {
    let tree;
    for (let renderCount = 0; renderCount < 10; renderCount += 1) {
      stateIndex = 0;
      effectIndex = 0;
      needsRender = false;
      pendingEffects = [];
      tree = component(props);
      for (const effect of pendingEffects) effect();
      if (!needsRender) return tree;
    }
    throw new Error('Configuration component did not settle');
  };
};

const renderMainConfigSubTab = ({
  device, deviceTypeInfo, missingDeviceTypeInfo, onSaveMutate, onToast,
}) => {
  const queryResult = { data: { available: deviceTypeInfo, missing: missingDeviceTypeInfo, failures: [] } };
  return {
    queryResult,
    render: renderConfigComponent(
      '../src/pages/Devices/components/DeviceWorkspace/tabs/ConfigurationTab/MainConfigSubTab.tsx',
      'MainConfigSubTab',
      { device },
      queryResult,
      {
        '@/components/ui/toaster': { toaster: { create: onToast ?? (() => {}) } },
        '@/api/devices': {
          ...loadFirmwareCatalogModule({ useQueryImpl: () => queryResult }),
          useUpdateDeviceTag: () => ({ mutateAsync: onSaveMutate ?? (async () => {}), isPending: false }),
        },
      }
    ),
  };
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

for (const name of ['DefaultConfigModal', 'ModularConfigModal']) {
  test(`${name} offers live models for the selected platform and keeps edits through refresh`, async () => {
    const available = completeDeviceSet({ ap: ['ap_available'], switch: ['sw_available'] });
    const missing = completeDeviceSet({ ap: ['ap_discovered'], switch: ['sw_discovered'] });
    const queryResult = { isPending: true };
    const render = renderConfigComponent(
      `../src/pages/Configuration/components/${name}.tsx`,
      name,
      { isOpen: true, onClose: () => {}, onSave: () => {} },
      queryResult
    );
    const getButton = (tree, label) => findNodes(tree, (n) => n.type === 'Button' && textOf(n).includes(label))[0];
    let tree = render();
    assert.match(textOf(tree), /Loading hardware catalog/);
    assert.equal(getButton(tree, '+ap_available'), undefined);
    const nameInput = findNodes(tree, (node) => node.type === 'Input' && node.props.placeholder?.startsWith('e.g.'))[0];
    nameInput.props.onChange({ target: { value: 'Unsaved profile' } });

    queryResult.isPending = false;
    queryResult.data = { available, missing, failures: [] };
    tree = render();
    assert.ok(getButton(tree, '+ap_available'));
    assert.equal(getButton(tree, '+sw_available'), undefined);
    assert.match(textOf(getButton(tree, '+ap_discovered')), /No firmware uploaded/);
    getButton(tree, '+ap_discovered').props.onClick();

    tree = render();
    assert.equal(getButton(tree, '+ap_discovered'), undefined);
    assert.ok(findNodes(tree, (node) => node.type === 'Badge'
      && textOf(node).includes('No firmware uploaded')).length);
    assert.ok(findNodes(tree, (node) => node.type === 'Input' && node.props.value === 'Unsaved profile').length);

    const platform = findNodes(tree, (node) => node.type === 'SelectDropdown' && node.props.value === 'ap')[0];
    platform.props.onChange('switch');
    tree = render();
    assert.ok(getButton(tree, '+sw_available'));
    assert.match(textOf(getButton(tree, '+sw_discovered')), /No firmware uploaded/);
    assert.equal(getButton(tree, '+ap_available'), undefined);
    assert.equal(getButton(tree, '+*'), undefined);

    const refetched = [];
    queryResult.data = { available, failures: ['Discovered devices without firmware'] };
    queryResult.refetch = async (options) => { refetched.push(options); };
    tree = render();
    assert.match(textOf(tree), /Failed to load\s+discovered devices without firmware/);
    await getButton(tree, 'Retry').props.onClick();
    assert.deepEqual(refetched, [{ cancelRefetch: false }]);
    assert.equal(getButton(tree, '+sw_available'), undefined);
    assert.doesNotMatch(textOf(tree), /No firmware uploaded/);
  });
}

test('a continuously observed catalog polls both sources and publishes one complete refresh', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  environmentManager.setIsServer(() => false);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const calls = [];
  let releaseMissing;
  const refreshedMissing = new Promise((resolve) => { releaseMissing = resolve; });
  const { mod, observer } = observeCatalog({
    get: async (url) => {
      calls.push(url);
      if (url === 'firmwares?deviceSet=true') {
        return { data: completeDeviceSet(calls.length === 1 ? { ap: ['moving_ap'] } : {}) };
      }
      if (calls.length === 2) return { data: completeDeviceSet() };
      return refreshedMissing;
    },
  }, client);
  const unsubscribe = observer.subscribe(() => {});
  try {
    await observer.refetch({ cancelRefetch: false });
    assert.equal(calls.length, 2);

    t.mock.timers.tick(mod.FIRMWARE_CATALOG_STALE_TIME_MS);
    assert.deepEqual(calls.slice(2), ['firmwares?deviceSet=true', 'firmwares?missingDeviceSet=true']);
    // The available-firmware response arrives first, after the model's firmware was deleted.
    await Promise.resolve();
    await Promise.resolve();
    const refreshing = mod.useMergedDeviceTypeCatalog();
    assert.equal(refreshing.isFetching, true);
    assert.deepEqual(refreshing.mergedCatalog.deviceTypes, ['moving_ap']);
    assert.equal(refreshing.mergedCatalog.missingDeviceTypes.size, 0);

    releaseMissing({ data: completeDeviceSet({ ap: ['moving_ap'] }) });
    await observer.refetch({ cancelRefetch: false });
    assert.equal(calls.length, 4);
    const refreshed = mod.useMergedDeviceTypeCatalog();
    assert.equal(refreshed.isFetching, false);
    assert.deepEqual(refreshed.mergedCatalog.deviceTypes, ['moving_ap']);
    assert.deepEqual([...refreshed.mergedCatalog.missingDeviceTypes], ['moving_ap']);
  } finally {
    unsubscribe();
    client.clear();
    environmentManager.setIsServer(() => typeof window === 'undefined');
  }
});

for (const [failedUrl, label] of [
  ['firmwares?deviceSet=true', 'Available firmware'],
  ['firmwares?missingDeviceSet=true', 'Discovered devices without firmware'],
]) {
  test(`the catalog fails visibly and retries when ${label.toLowerCase()} fails`, async () => {
    let shouldFail = true;
    const calls = [];
    const { mod, observer } = observeCatalog({
      get: async (url) => {
        calls.push(url);
        if (url === failedUrl && shouldFail) throw new Error('FMS unavailable');
        return { data: completeDeviceSet() };
      },
    });

    assert.equal(mod.useMergedDeviceTypeCatalog().isLoading, true);
    await observer.refetch();
    const failed = mod.useMergedDeviceTypeCatalog();
    assert.deepEqual(failed.failures, [label]);
    assert.equal(failed.mergedCatalog, undefined);
    shouldFail = false;
    await failed.refetch();
    assert.deepEqual(calls, Array.from({ length: 2 }, () => [
      'firmwares?deviceSet=true', 'firmwares?missingDeviceSet=true',
    ]).flat());
    assert.deepEqual(mod.useMergedDeviceTypeCatalog().failures, []);
    assert.ok(mod.useMergedDeviceTypeCatalog().mergedCatalog);
  });
}

test('device configuration keeps unsaved metadata and hardware through refresh and blocks a stale hardware save', async () => {
  const saved = [];
  const toasts = [];
  const available = { deviceTypesByClass: { ap: ['old_ap'] } };
  const discovered = { deviceTypes: ['discovered_switch'], deviceTypesByClass: { switch: ['discovered_switch'] } };
  const { render, queryResult } = renderMainConfigSubTab({
    device: {
      serialNumber: 'SN-DRAFT',
      name: 'Original',
      provTag: { platform: 'AP', deviceType: 'old_ap' },
    },
    deviceTypeInfo: available,
    missingDeviceTypeInfo: discovered,
    onSaveMutate: async (request) => { saved.push(request); },
    onToast: (toast) => { toasts.push(toast); },
  });

  let tree = render();
  const [group] = findNodes(tree, (node) => node.type === 'select');
  const [name] = findNodes(tree, (node) => node.type === 'Input' && node.props.value === 'Original');
  name.props.onChange({ target: { value: 'Unsaved name' } });
  group.props.onChange({ target: { value: 'switch' } });

  queryResult.data = { available, failures: ['Discovered devices without firmware'] };
  tree = render();
  let [draftGroup, draftType] = findNodes(tree, (node) => node.type === 'select');
  assert.equal(draftGroup.props.value, 'switch');
  assert.equal(draftType.props.value, 'discovered_switch');
  assert.equal(draftType.props.disabled, true);
  assert.match(textOf(tree), /Hardware catalog unavailable/);
  await findNodes(tree, (node) => node.type === 'Button' && textOf(node).includes('Save'))[0].props.onClick();
  assert.equal(saved.length, 0);
  assert.equal(toasts.at(-1).type, 'error');

  queryResult.data = {
    available: completeDeviceSet({ ...available.deviceTypesByClass, switch: ['discovered_switch'] }),
    missing: completeDeviceSet(),
    failures: [],
  };
  tree = render();
  [draftGroup, draftType] = findNodes(tree, (node) => node.type === 'select');
  assert.equal(draftGroup.props.value, 'switch');
  assert.equal(draftType.props.value, 'discovered_switch');
  assert.equal(draftType.props.disabled, false);
  assert.doesNotMatch(textOf(tree), /No firmware uploaded/);
  await findNodes(tree, (node) => node.type === 'Button' && textOf(node).includes('Save'))[0].props.onClick();
  assert.equal(saved[0].payload.name, 'Unsaved name');
  assert.equal(saved[0].payload.deviceType, 'discovered_switch');
});

test('a group change cannot auto-select an unclassified device type', async () => {
  const saved = [];
  const { render } = renderMainConfigSubTab({
    device: {
      serialNumber: 'SN-CLASS',
      provTag: { platform: 'AP', deviceType: 'old_ap' },
    },
    deviceTypeInfo: completeDeviceSet({ ap: ['old_ap'], switch: [] }),
    missingDeviceTypeInfo: completeDeviceSet({}, ['unclassified_board']),
    onSaveMutate: async (request) => { saved.push(request); },
  });
  let tree = render();
  findNodes(tree, (node) => node.type === 'select')[0].props.onChange({ target: { value: 'switch' } });
  tree = render();
  const [, type] = findNodes(tree, (node) => node.type === 'select');
  assert.equal(type.props.value, '');
  assert.ok(findNodes(type, (node) => node.type === 'option' && node.props.value === 'unclassified_board').length);
  const save = (tree) => findNodes(tree, (node) => node.type === 'Button' && textOf(node).includes('Save'))[0].props.onClick();
  await save(tree);
  assert.equal(saved.length, 0);

  type.props.onChange({ target: { value: 'unclassified_board' } });
  await save(render());
  assert.equal(saved[0].payload.platform, 'SWITCH');
  assert.equal(saved[0].payload.deviceType, 'unclassified_board');
});

const reopenModularProfile = (devicetypes, queryResult) => renderConfigComponent(
  '../src/pages/Configuration/components/ModularConfigModal.tsx',
  'ModularConfigModal',
  {
    isOpen: true,
    onClose: () => {},
    onSave: () => {},
    initialConfig: { id: 'config-from-owprov', name: 'Saved profile', devicetypes },
  },
  queryResult
);

test('a reopened Modular profile infers its saved platform and preserves it across catalog failures', () => {
  const queryResult = { isPending: true };
  const render = reopenModularProfile(['saved_switch'], queryResult);
  let tree = render();
  findNodes(tree, (node) => node.props.title === 'Switch to Edit mode')[0].props.onClick();
  assert.match(textOf(render()), /Loading hardware catalog/);

  const available = completeDeviceSet({ ap: ['ap_model'], switch: ['saved_switch', 'another_switch'] });
  queryResult.isPending = false;
  queryResult.data = { available, missing: completeDeviceSet(), failures: [] };
  tree = render();
  const group = (tree) => findNodes(tree, (node) => node.props.placeholder === 'Select device group')[0];
  assert.equal(group(tree).props.value, 'switch');
  assert.match(textOf(tree), /\+another_switch/);
  assert.doesNotMatch(textOf(tree), /\+ap_model/);

  queryResult.data = { available, failures: ['Discovered devices without firmware'] };
  assert.equal(group(render()).props.value, 'switch');
});

test('a reopened Modular profile with ambiguous model types waits for a platform selection', () => {
  const data = {
    available: completeDeviceSet({ ap: ['shared', 'ap_model'], olg: ['shared', 'olg_model'] }),
    missing: completeDeviceSet(),
    failures: [],
  };
  for (const savedTypes of [['shared'], ['*'], ['unknown_model']]) {
    const render = reopenModularProfile(savedTypes, { data });
    findNodes(render(), (node) => node.props.title === 'Switch to Edit mode')[0].props.onClick();
    const tree = render();
    const [platform] = findNodes(tree, (node) => node.props.placeholder === 'Select device group');
    assert.equal(platform.props.value, '');
    assert.doesNotMatch(textOf(tree), /Quick add models/);
    platform.props.onChange('olg');
    assert.match(textOf(render()), /\+olg_model/);
  }
});

test('quick-add can browse discovered models after the first five available models', () => {
  const queryResult = {
    data: {
      available: completeDeviceSet({ ap: ['ap1', 'ap2', 'ap3', 'ap4', 'ap5', 'ap6'] }),
      missing: completeDeviceSet({ ap: ['discovered_ap'] }),
      failures: [],
    },
  };
  const render = renderConfigComponent(
    '../src/pages/Configuration/components/DefaultConfigModal.tsx',
    'DefaultConfigModal',
    { isOpen: true, onClose: () => {}, onSave: () => {} },
    queryResult
  );
  let tree = render();
  assert.doesNotMatch(textOf(tree), /discovered_ap/);
  findNodes(tree, (node) => node.type === 'Button' && textOf(node) === 'Show more models')[0].props.onClick();
  tree = render();
  const [model] = findNodes(tree, (node) => node.type === 'Button' && textOf(node).includes('+discovered_ap'));
  assert.match(textOf(model), /No firmware uploaded/);
  model.props.onClick();
  tree = render();
  assert.match(textOf(tree), /discovered_ap\s+No firmware uploaded/);
  assert.doesNotMatch(textOf(tree), /\+discovered_ap/);
});

test('firmware mutation invalidation replaces an in-flight catalog refresh', async () => {
  const client = new QueryClient();
  const calls = [];
  const { mod, observer } = observeCatalog({
    get: async (url, { signal }) => {
      calls.push({ url, signal });
      if (calls.length <= 2) {
        return new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Refresh cancelled')), { once: true });
        });
      }
      return { data: completeDeviceSet(url.includes('missingDeviceSet') ? { ap: ['after_delete'] } : {}) };
    },
  }, client);
  const unsubscribe = observer.subscribe(() => {});
  try {
    assert.equal(calls.length, 2);
    mod.invalidateFirmwareCatalogQueries(client);
    await observer.refetch({ cancelRefetch: false });
    assert.deepEqual(calls.map(({ signal }) => signal.aborted), [true, true, false, false]);
    assert.deepEqual([...mod.useMergedDeviceTypeCatalog().mergedCatalog.missingDeviceTypes], ['after_delete']);
  } finally {
    unsubscribe();
    client.clear();
  }
});
