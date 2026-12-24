import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { AxiosError } from 'axios';
import { QueryClient, QueryObserver, environmentManager } from '@tanstack/query-core';
import { createApiLoader } from './load-api-module.mjs';

const loadFirmwareCatalogModule = ({
  axiosFms,
  queryClient,
  useQueryImpl = (options) => options,
  useMutationImpl = (options) => options,
  flavor = 'mango-fms',
}) => {
  const load = createApiLoader({
    runtimeEnv: {
      VITE_FMS_FLAVOR: flavor,
      VITE_UCENTRALFMS_URL: 'https://fms.example.test',
    },
    moduleOverrides: {
      '@tanstack/react-query': {
        useQueryClient: () => queryClient,
        useQuery: useQueryImpl,
        useMutation: useMutationImpl,
      },
    },
  });
  Object.assign(load('client').axiosFms, axiosFms);
  return load('fms/catalog');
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

const makeDeviceSetPayload = (byClass = {}, extraTypes = []) => ({
  deviceTypes: Array.from(new Set([...Object.values(byClass).flat(), ...extraTypes])),
  deviceClasses: Object.keys(byClass),
  deviceTypesByClass: byClass,
});

const makeUnifiedCatalogResponse = (availableByClass = {}, missingByClass = {}, unclassifiedMissing = []) => ({
  ...makeDeviceSetPayload(availableByClass),
  missingDeviceSet: makeDeviceSetPayload(missingByClass, unclassifiedMissing),
});

const makeMergedCatalog = (availableByClass = {}, missingByClass = {}, unclassifiedMissing = []) => {
  const deviceTypesByClass = {};
  const classes = new Set([...Object.keys(availableByClass), ...Object.keys(missingByClass)]);
  for (const cls of classes) {
    deviceTypesByClass[cls] = Array.from(new Set([
      ...(availableByClass[cls] ?? []),
      ...(missingByClass[cls] ?? []),
    ]));
  }
  const availableTypes = new Set(Object.values(availableByClass).flat());
  const missingDeviceTypes = new Set([
    ...Object.values(missingByClass).flat().filter((t) => !availableTypes.has(t)),
    ...unclassifiedMissing.filter((t) => !availableTypes.has(t)),
  ]);
  return {
    deviceClasses: Array.from(classes),
    deviceTypes: Array.from(new Set([...availableTypes, ...missingDeviceTypes])),
    deviceTypesByClass,
    missingDeviceTypes,
  };
};

const createTestClient = () => new QueryClient({
  defaultOptions: { queries: { retry: false, gcTime: Infinity } },
});

const observeCatalog = (axiosFms, client = createTestClient(), flavor) => {
  let options;
  let observer;
  const mod = loadFirmwareCatalogModule({
    axiosFms,
    queryClient: client,
    flavor,
    useQueryImpl: (queryOptions) => {
      options = queryOptions;
      return observer?.getCurrentResult() ?? {};
    },
  });
  mod.useMergedDeviceTypeCatalog();
  observer = new QueryObserver(client, options);
  return { mod, observer, options, client };
};

test('catalog query fetches unified FMS deviceSet=true with additive missingDeviceSet and bounded freshness', async () => {
  const calls = [];
  const { mod, observer, options, client } = observeCatalog({
    get: async (url) => {
      calls.push(url);
      return {
        data: makeUnifiedCatalogResponse({ ap: ['ap_available'] }, { ap: ['ap_discovered'] }),
      };
    },
  });
  try {
    assert.equal(options.staleTime, mod.FIRMWARE_CATALOG_STALE_TIME_MS);
    assert.equal(options.refetchInterval, mod.FIRMWARE_CATALOG_STALE_TIME_MS);
    assert.equal(options.enabled(observer.getCurrentQuery()), true);

    await observer.refetch();
    assert.deepEqual(calls, ['firmwares?deviceSet=true']);
    const { mergedCatalog, failures } = mod.useMergedDeviceTypeCatalog();
    assert.deepEqual(failures, []);
    assert.deepEqual(mergedCatalog.deviceTypesByClass.ap, ['ap_available', 'ap_discovered']);
    assert.deepEqual([...mergedCatalog.missingDeviceTypes], ['ap_discovered']);
    assert.equal(mod.useMergedDeviceTypeCatalog(false).mergedCatalog, undefined);
  } finally {
    client.clear();
  }
});

test('older FMS deviceSet=true response without missingDeviceSet succeeds cleanly', async () => {
  const calls = [];
  const { mod, observer, client } = observeCatalog({
    get: async (url) => {
      calls.push(url);
      return { data: makeDeviceSetPayload({ ap: ['legacy_ap'] }) };
    },
  });
  try {
    await observer.refetch();
    assert.deepEqual(calls, ['firmwares?deviceSet=true']);
    const { mergedCatalog, failures } = mod.useMergedDeviceTypeCatalog();
    assert.deepEqual(failures, []);
    assert.deepEqual(mergedCatalog.deviceTypes, ['legacy_ap']);
    assert.equal(mergedCatalog.missingDeviceTypes.size, 0);
  } finally {
    client.clear();
  }
});

test('owfms ignores missingDeviceSet even when the response includes it', async () => {
  const available = makeDeviceSetPayload({ ap: ['legacy_ap'] });
  const missing = makeDeviceSetPayload({ switch: ['missing_switch'] });
  for (const missingDeviceSet of [missing, 'malformed']) {
    const { mod, observer, client } = observeCatalog({
      get: async () => ({ data: { ...available, missingDeviceSet } }),
    }, createTestClient(), 'owfms');
    try {
      await observer.refetch();
      const { mergedCatalog, failures } = mod.useMergedDeviceTypeCatalog();
      assert.deepEqual(failures, []);
      assert.deepEqual(mergedCatalog.deviceTypesByClass, { ap: ['legacy_ap'] });
      assert.deepEqual(mergedCatalog.deviceTypes, ['legacy_ap']);
      assert.equal(mergedCatalog.missingDeviceTypes.size, 0);
    } finally {
      client.clear();
    }
  }
});

test('legacy firmware-list or malformed responses fail without extra calls and preserve prior catalog', async () => {
  const invalidPayloads = [
    { firmwares: [] },
    [],
    { deviceTypes: 'not-an-array' },
    { ...makeDeviceSetPayload({ ap: ['ok'] }), missingDeviceSet: 'bad' },
  ];

  for (const payload of invalidPayloads) {
    let returnValid = true;
    const calls = [];
    const { mod, observer, client } = observeCatalog({
      get: async (url) => {
        calls.push(url);
        if (returnValid) {
          return { data: makeUnifiedCatalogResponse({ ap: ['ap_ok'] }, { ap: ['ap_missing'] }) };
        }
        return { data: payload };
      },
    });
    try {
      await observer.refetch();
      assert.deepEqual(mod.useMergedDeviceTypeCatalog().mergedCatalog.deviceTypes, ['ap_ok', 'ap_missing']);

      returnValid = false;
      await observer.refetch();
      assert.deepEqual(calls, ['firmwares?deviceSet=true', 'firmwares?deviceSet=true']);
      const failed = mod.useMergedDeviceTypeCatalog();
      assert.deepEqual(failed.failures, ['device-type catalog']);
      assert.deepEqual(failed.mergedCatalog.deviceTypes, ['ap_ok', 'ap_missing']);
      assert.deepEqual([...failed.mergedCatalog.missingDeviceTypes], ['ap_missing']);
    } finally {
      client.clear();
    }
  }
});

test('HTTP 503 preserves prior catalog and recovers on retry', async () => {
  let failWith503 = false;
  const calls = [];
  const { mod, observer, client } = observeCatalog({
    get: async (url) => {
      calls.push(url);
      if (failWith503) {
        const err = new Error('Service Unavailable');
        err.response = { status: 503 };
        throw err;
      }
      return { data: makeUnifiedCatalogResponse({ ap: ['ap_cached'] }, { switch: ['sw_missing'] }) };
    },
  });
  try {
    await observer.refetch();
    assert.deepEqual(mod.useMergedDeviceTypeCatalog().mergedCatalog.deviceTypes, ['ap_cached', 'sw_missing']);

    failWith503 = true;
    await observer.refetch();
    assert.deepEqual(calls, ['firmwares?deviceSet=true', 'firmwares?deviceSet=true']);
    const failed = mod.useMergedDeviceTypeCatalog();
    assert.deepEqual(failed.failures, ['device-type catalog']);
    assert.deepEqual(failed.mergedCatalog.deviceTypes, ['ap_cached', 'sw_missing']);

    failWith503 = false;
    await failed.refetch();
    assert.deepEqual(calls, [
      'firmwares?deviceSet=true',
      'firmwares?deviceSet=true',
      'firmwares?deviceSet=true',
    ]);
    assert.deepEqual(mod.useMergedDeviceTypeCatalog().failures, []);
  } finally {
    client.clear();
  }
});

test('query cancellation does not trigger extra requests and preserves prior catalog', async () => {
  const client = createTestClient();
  const calls = [];
  let mode = 'initial';
  const { mod, observer } = observeCatalog({
    get: async (url, { signal }) => {
      calls.push({ url, signal });
      if (mode === 'initial') {
        return { data: makeUnifiedCatalogResponse({ ap: ['ap_initial'] }) };
      }
      if (mode === 'hang-until-abort') {
        return new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            const err = new Error('canceled');
            err.name = 'CanceledError';
            err.code = 'ERR_CANCELED';
            reject(err);
          }, { once: true });
        });
      }
      return { data: makeUnifiedCatalogResponse({ ap: ['ap_after'] }) };
    },
  }, client);
  const unsubscribe = observer.subscribe(() => {});
  try {
    await observer.refetch();
    assert.deepEqual(mod.useMergedDeviceTypeCatalog().mergedCatalog.deviceTypes, ['ap_initial']);

    mode = 'hang-until-abort';
    const pending = observer.refetch({ cancelRefetch: true });
    await Promise.resolve();
    await client.cancelQueries({ queryKey: ['firmware-device-catalog'] });
    await pending;

    assert.deepEqual(calls.map((c) => c.url), ['firmwares?deviceSet=true', 'firmwares?deviceSet=true']);
    assert.equal(calls[1].signal.aborted, true);
    assert.deepEqual(mod.useMergedDeviceTypeCatalog().mergedCatalog.deviceTypes, ['ap_initial']);

    mode = 'recover';
    await observer.refetch();
    assert.deepEqual(mod.useMergedDeviceTypeCatalog().mergedCatalog.deviceTypes, ['ap_after']);
  } finally {
    unsubscribe();
    client.clear();
  }
});

test('firmware upload and delete mutations invalidate catalog queries', async () => {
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
    ['fms', 'firmware-age'],
    ['fms', 'device-report'],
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
    ['fms', 'firmware-age'],
    ['fms', 'device-report'],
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
  device, availableByClass = {}, missingByClass = {}, unclassifiedMissing = [], onSaveMutate, onToast,
}) => {
  const queryResult = {
    data: makeMergedCatalog(availableByClass, missingByClass, unclassifiedMissing),
    isError: false,
  };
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

test('MainConfigSubTab lists missing-firmware device types, renders No firmware uploaded badge, and allows saving', async () => {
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
    availableByClass: { ap: ['ap_available'] },
    missingByClass: { ap: ['ap_discovered'], switch: ['sw_discovered'] },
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
  assert.ok(groupOptions.includes('switch'), 'Device Group must include class from discovered devices');

  const typeSelect = selects[1];
  const typeOptions = findNodes(typeSelect, (n) => n.type === 'option');
  assert.deepEqual(
    typeOptions.map((o) => o.props.value),
    ['ap_available', 'ap_discovered']
  );
  assert.match(textOf(typeOptions[1]), /No firmware uploaded/);

  const badgesBefore = findNodes(tree, (n) => n.type === 'Badge');
  assert.equal(
    badgesBefore.some((b) => textOf(b).includes('No firmware uploaded')),
    false
  );

  typeSelect.props.onChange({ target: { value: 'ap_discovered' } });
  tree = render();

  const badgesAfter = findNodes(tree, (n) => n.type === 'Badge');
  assert.equal(
    badgesAfter.some((b) => textOf(b).includes('No firmware uploaded')),
    true,
    'Selecting a discovered deviceType lacking AVAILABLE firmware must render No firmware uploaded badge'
  );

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
    const queryResult = { isPending: true, isError: false };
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
    queryResult.data = makeMergedCatalog(
      { ap: ['ap_available'], switch: ['sw_available'] },
      { ap: ['ap_discovered'], switch: ['sw_discovered'] }
    );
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

    // Refresh error preserves the last known good catalog while showing retry alert
    const refetched = [];
    queryResult.isError = true;
    queryResult.refetch = async (options) => { refetched.push(options); };
    tree = render();
    assert.match(textOf(tree), /Failed to load\s+device-type catalog/);
    assert.ok(getButton(tree, '+sw_available'), 'Previous catalog must remain usable during refresh error');
    await getButton(tree, 'Retry').props.onClick();
    assert.deepEqual(refetched, [{ cancelRefetch: false }]);
  });
}

test('a continuously observed catalog polls the unified endpoint atomically', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  environmentManager.setIsServer(() => false);
  const client = createTestClient();
  const calls = [];
  let releaseRefresh;
  const pendingRefresh = new Promise((resolve) => { releaseRefresh = resolve; });
  const { mod, observer } = observeCatalog({
    get: async (url) => {
      calls.push(url);
      if (calls.length === 1) {
        return { data: makeUnifiedCatalogResponse({ ap: ['moving_ap'] }) };
      }
      return pendingRefresh;
    },
  }, client);
  const unsubscribe = observer.subscribe(() => {});
  try {
    await observer.refetch({ cancelRefetch: false });
    assert.equal(calls.length, 1);

    t.mock.timers.tick(mod.FIRMWARE_CATALOG_STALE_TIME_MS);
    assert.deepEqual(calls.slice(1), ['firmwares?deviceSet=true']);
    await Promise.resolve();
    const refreshing = mod.useMergedDeviceTypeCatalog();
    assert.equal(refreshing.isFetching, true);
    assert.deepEqual(refreshing.mergedCatalog.deviceTypes, ['moving_ap']);
    assert.equal(refreshing.mergedCatalog.missingDeviceTypes.size, 0);

    releaseRefresh({ data: makeUnifiedCatalogResponse({}, { ap: ['moving_ap'] }) });
    await observer.refetch({ cancelRefetch: false });
    assert.equal(calls.length, 2);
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

test('the hardware catalog pauses polling after denial and resumes after a manual retry', async (t) => {
  const pollingTimers = new Map();
  const setInterval = globalThis.setInterval;
  const clearInterval = globalThis.clearInterval;
  let nextTimer = -1;
  t.mock.method(globalThis, 'setInterval', (callback, interval, ...args) => {
    if (interval !== 30_000) return setInterval(callback, interval, ...args);
    const timer = nextTimer--;
    pollingTimers.set(timer, callback);
    return timer;
  });
  t.mock.method(globalThis, 'clearInterval', (timer) => {
    if (!pollingTimers.delete(timer)) clearInterval(timer);
  });
  environmentManager.setIsServer(() => false);

  const client = createTestClient();
  let fetches = 0;
  let denied = false;
  const { mod, observer } = observeCatalog({
    get: async () => {
      fetches++;
      if (denied) throw new AxiosError('Access denied', undefined, undefined, undefined, { status: 403 });
      return { data: makeUnifiedCatalogResponse({ ap: ['allowed_ap'] }) };
    },
  }, client);
  const unsubscribe = observer.subscribe(() => {});
  try {
    await mod.useMergedDeviceTypeCatalog().refetch();
    assert.equal(fetches, 1);
    assert.equal(pollingTimers.size, 1);

    denied = true;
    pollingTimers.values().next().value();
    const failed = await mod.useMergedDeviceTypeCatalog().refetch();
    assert.equal(failed.isError, true);
    assert.equal(fetches, 2);
    assert.equal(mod.useMergedDeviceTypeCatalog().mergedCatalog, undefined);
    assert.equal(pollingTimers.size, 0);

    denied = false;
    const recovered = await mod.useMergedDeviceTypeCatalog().refetch();
    assert.equal(recovered.isSuccess, true);
    assert.equal(fetches, 3);
    assert.equal(pollingTimers.size, 1);
  } finally {
    unsubscribe();
    client.clear();
    environmentManager.setIsServer(() => typeof window === 'undefined');
  }
});

test('device configuration keeps unsaved metadata and blocks save on initial failure, then succeeds after recovery', async () => {
  const saved = [];
  const toasts = [];
  const { render, queryResult } = renderMainConfigSubTab({
    device: {
      serialNumber: 'SN-DRAFT',
      name: 'Original',
      provTag: { platform: 'AP', deviceType: 'old_ap' },
    },
    availableByClass: { ap: ['old_ap'] },
    missingByClass: { switch: ['discovered_switch'] },
    onSaveMutate: async (request) => { saved.push(request); },
    onToast: (toast) => { toasts.push(toast); },
  });

  let tree = render();
  const [group] = findNodes(tree, (node) => node.type === 'select');
  const [name] = findNodes(tree, (node) => node.type === 'Input' && node.props.value === 'Original');
  name.props.onChange({ target: { value: 'Unsaved name' } });
  group.props.onChange({ target: { value: 'switch' } });

  queryResult.data = undefined;
  queryResult.isError = true;
  tree = render();
  let [draftGroup, draftType] = findNodes(tree, (node) => node.type === 'select');
  assert.equal(draftGroup.props.value, 'switch');
  assert.equal(draftType.props.value, 'discovered_switch');
  assert.equal(draftType.props.disabled, true);
  assert.match(textOf(tree), /Hardware catalog unavailable/);
  await findNodes(tree, (node) => node.type === 'Button' && textOf(node).includes('Save'))[0].props.onClick();
  assert.equal(saved.length, 0);
  assert.equal(toasts.at(-1).type, 'error');

  queryResult.isError = false;
  queryResult.data = makeMergedCatalog({ ap: ['old_ap'], switch: ['discovered_switch'] });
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
    availableByClass: { ap: ['old_ap'], switch: [] },
    unclassifiedMissing: ['unclassified_board'],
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
  const queryResult = { isPending: true, isError: false };
  const render = reopenModularProfile(['saved_switch'], queryResult);
  let tree = render();
  findNodes(tree, (node) => node.props.title === 'Switch to Edit mode')[0].props.onClick();
  assert.match(textOf(render()), /Loading hardware catalog/);

  queryResult.isPending = false;
  queryResult.data = makeMergedCatalog({ ap: ['ap_model'], switch: ['saved_switch', 'another_switch'] });
  tree = render();
  const group = (tree) => findNodes(tree, (node) => node.props.placeholder === 'Select device group')[0];
  assert.equal(group(tree).props.value, 'switch');
  assert.match(textOf(tree), /\+another_switch/);
  assert.doesNotMatch(textOf(tree), /\+ap_model/);

  queryResult.isError = true;
  assert.equal(group(render()).props.value, 'switch');
});

test('a reopened Modular profile with ambiguous model types waits for a platform selection', () => {
  const data = makeMergedCatalog({ ap: ['shared', 'ap_model'], olg: ['shared', 'olg_model'] });
  for (const savedTypes of [['shared'], ['*'], ['unknown_model']]) {
    const render = reopenModularProfile(savedTypes, { data, isError: false });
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
    data: makeMergedCatalog(
      { ap: ['ap1', 'ap2', 'ap3', 'ap4', 'ap5', 'ap6'] },
      { ap: ['discovered_ap'] }
    ),
    isError: false,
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
  const client = createTestClient();
  const calls = [];
  const { mod, observer } = observeCatalog({
    get: async (url, { signal }) => {
      calls.push({ url, signal });
      if (calls.length === 1) {
        return new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Refresh cancelled')), { once: true });
        });
      }
      return { data: makeUnifiedCatalogResponse({}, { ap: ['after_delete'] }) };
    },
  }, client);
  const unsubscribe = observer.subscribe(() => {});
  try {
    assert.equal(calls.length, 1);
    mod.invalidateFirmwareCatalogQueries(client);
    await observer.refetch({ cancelRefetch: false });
    assert.deepEqual(calls.map(({ signal }) => signal.aborted), [true, false]);
    assert.deepEqual([...mod.useMergedDeviceTypeCatalog().mergedCatalog.missingDeviceTypes], ['after_delete']);
  } finally {
    unsubscribe();
    client.clear();
  }
});
