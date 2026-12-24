import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { AxiosError } from 'axios';
import { Window } from 'happy-dom';
import { build } from 'vite';

const rootDir = path.resolve(import.meta.dirname, '..');
const buildDir = await mkdtemp(path.join(rootDir, 'node_modules', '.device-resource-ui-test-'));
const window = new Window({ url: 'http://localhost/' });
for (const key of [
  'document', 'HTMLElement', 'Element', 'ShadowRoot', 'Node', 'Event', 'CustomEvent',
  'MutationObserver', 'ResizeObserver', 'getComputedStyle', 'localStorage', 'sessionStorage', 'navigator',
]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: window[key] });
}
globalThis.window = window;
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
process.env.NODE_ENV = 'test';

after(async () => {
  await window.happyDOM.close();
  await rm(buildDir, { recursive: true, force: true });
});

const { output } = await build({
  root: rootDir,
  mode: 'test',
  logLevel: 'error',
  build: { ssr: path.join(import.meta.dirname, 'fixtures', 'device-resources-test-entry.ts'), write: false },
});
const entry = output.find((chunk) => chunk.type === 'chunk' && chunk.isEntry);
const bundlePath = path.join(buildDir, entry.fileName);
await writeFile(bundlePath, entry.code);
const { DeviceWorkspace, CreateDeviceDialog, DeviceFleetTable, PropertiesPage, ScopeDevicesTab, axiosProv, axiosMdu, axiosFms, queryClient,
  clearAuthenticatedQueryCache, system, setApiToken, useOwprovRawTree, usePropertyPortfolio, usePropertyMap } =
  await import(pathToFileURL(bundlePath));
const { act, createElement: h } = await import('react');
const { createRoot } = await import('react-dom/client');
const { ChakraProvider } = await import('@chakra-ui/react');
const { QueryClientProvider, useQuery } = await import('@tanstack/react-query');
const { MemoryRouter, Route, Routes } = await import('react-router-dom');

const serial = 'aabbccddeeff';
const deviceType = 'test-model';
const scopeTree = {
  nodes: [{ id: 'site', type: 'property', name: 'Site', children: [
    { id: 'floor', type: 'venue', name: 'Floor', children: [] },
  ] }],
};
const modelCatalog = {
  deviceClasses: ['ap'], deviceTypes: [deviceType], deviceTypesByClass: { ap: [deviceType] },
};
const button = (label) => [...window.document.querySelectorAll('button')]
  .find((element) => (element.getAttribute('aria-label') || element.textContent.trim()) === label);
const parentPicker = () => window.document.querySelector('button[aria-haspopup="dialog"]');

async function openParentPicker() {
  await until(() => assert.equal(parentPicker()?.disabled, false));
  await act(async () => { parentPicker().click(); });
  await until(() => assert.equal(parentPicker().getAttribute('aria-expanded'), 'true'));
}

async function until(assertion) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      return assertion();
    } catch (error) {
      if (attempt === 99) throw error;
      await act(async () => { await delay(10); });
    }
  }
}

async function mount(t, component, respond, route = '/') {
  const host = window.document.body.appendChild(window.document.createElement('div'));
  const root = createRoot(host);
  const defaults = queryClient.getDefaultOptions();
  const requests = [];
  const removed = new Set();
  const unsubscribe = queryClient.getQueryCache().subscribe(({ type, query }) => {
    if (type === 'removed') removed.add(query);
  });
  queryClient.setDefaultOptions({
    ...defaults,
    queries: { ...defaults.queries, retryDelay: 0, gcTime: Infinity },
    mutations: { ...defaults.mutations, gcTime: Infinity },
  });
  const clients = { prov: axiosProv, mdu: axiosMdu, fms: axiosFms };
  const restore = Object.entries(clients).map(([service, client]) => {
    const previous = client.defaults.adapter;
    client.defaults.adapter = async (config) => {
      const request = { service, method: config.method, url: config.url, signal: config.signal, params: config.params,
        body: typeof config.data === 'string' ? JSON.parse(config.data) : config.data,
        authorization: config.headers.Authorization };
      requests.push(request);
      const { status = 200, data } = await respond(request);
      const response = { status, data, config, headers: {} };
      if (status >= 400) throw new AxiosError('Request rejected', AxiosError.ERR_BAD_REQUEST, config, null, response);
      return response;
    };
    return () => { client.defaults.adapter = previous; };
  });
  setApiToken('test-operator-token');
  t.after(async () => {
    await act(async () => { root.unmount(); });
    host.remove();
    queryClient.clear();
    unsubscribe();
    for (const query of removed) query.destroy();
    for (const reset of restore) reset();
    queryClient.setDefaultOptions(defaults);
    setApiToken(null);
  });
  await act(async () => {
    root.render(h(ChakraProvider, { value: system },
      h(QueryClientProvider, { client: queryClient },
        h(MemoryRouter, { initialEntries: [route] }, component))));
  });
  return { requests };
}

function deferredResponse() {
  let resolve;
  const promise = new Promise((finish) => { resolve = finish; });
  return { promise, resolve };
}

function ObservedResource({ name, client, refetchOnMount = true }) {
  const { data, error } = useQuery({
    queryKey: [name],
    queryFn: ({ signal }) => client.get(name, { signal })
      .then((response) => response.data),
    retry: false,
    refetchOnMount,
  });
  return h('section', { 'aria-label': name },
    error ? h('p', { role: 'alert' }, error.response?.data?.message ?? error.message)
      : data ?? h('p', { role: 'status' }, 'Loading'));
}

const resourceView = (name) => window.document.querySelector(`section[aria-label="${name}"]`);

test('a resource denial discards pending and previously cached reads before revalidation', async (t) => {
  const denial = deferredResponse();
  const pending = deferredResponse();
  const pendingRevalidation = deferredResponse();
  const staleRefetch = deferredResponse();
  const revalidation = deferredResponse();
  queryClient.setQueryData(['denied'], 'Previously authorized denied resource');
  queryClient.setQueryData(['warm'], 'Previously authorized data');
  queryClient.setQueryData(['inactive'], 'Previously authorized inactive data');
  let pendingRequests = 0;
  let warmRequests = 0;
  const { requests } = await mount(t, h('div', null,
    h(ObservedResource, { name: 'denied', client: axiosProv, refetchOnMount: 'always' }),
    h(ObservedResource, { name: 'pending', client: axiosMdu }),
    h(ObservedResource, { name: 'warm', client: axiosMdu, refetchOnMount: 'always' })),
  ({ url }) => {
    if (url === 'denied') return denial.promise;
    if (url === 'pending') return ++pendingRequests === 1 ? pending.promise : pendingRevalidation.promise;
    assert.equal(url, 'warm');
    return ++warmRequests === 1 ? staleRefetch.promise : revalidation.promise;
  });

  await until(() => assert.equal(requests.length, 3));
  const pendingQuery = queryClient.getQueryCache().find({ queryKey: ['pending'] });
  assert.match(resourceView('warm').textContent, /Previously authorized data/);
  await act(async () => { denial.resolve({ status: 403, data: { message: 'Inventory denied' } }); });
  await until(() => assert.match(resourceView('denied').querySelector('[role=alert]')?.textContent ?? '', /Inventory denied/));
  assert.equal(requests.find(({ url }) => url === 'pending').signal.aborted, true);
  assert.equal(requests.find(({ url }) => url === 'warm').signal.aborted, true);
  assert.equal(queryClient.getQueryCache().find({ queryKey: ['pending'] }), pendingQuery);
  assert.equal(queryClient.getQueryData(['denied']), undefined);
  assert.equal(queryClient.getQueryData(['inactive']), undefined);
  assert.equal(queryClient.getQueryData(['warm']), undefined);
  assert.equal(resourceView('warm').textContent, 'Loading');

  await act(async () => {
    pending.resolve({ data: 'Outdated first-load result' });
    staleRefetch.resolve({ data: 'Outdated background result' });
  });
  assert.equal(queryClient.getQueryData(['pending']), undefined);
  assert.equal(queryClient.getQueryData(['warm']), undefined);
  assert.equal(resourceView('pending').textContent, 'Loading');

  await act(async () => {
    pendingRevalidation.resolve({ data: 'Fresh device result' });
    revalidation.resolve({ data: 'Revalidated data' });
  });
  await until(() => {
    assert.equal(resourceView('pending').textContent, 'Fresh device result');
    assert.equal(resourceView('warm').textContent, 'Revalidated data');
  });
  assert.equal(pendingRequests, 2);
  assert.equal(warmRequests, 2);
});

test('a denial during revalidation preserves both errors without starting another pass', async (t) => {
  const first = deferredResponse();
  const second = deferredResponse();
  const secondRevalidation = deferredResponse();
  let secondRequests = 0;
  const { requests } = await mount(t, h('div', null,
    h(ObservedResource, { name: 'first', client: axiosProv }),
    h(ObservedResource, { name: 'second', client: axiosMdu }),
    h(ObservedResource, { name: 'allowed', client: axiosMdu })),
  ({ url }) => {
    if (url === 'first') return first.promise;
    if (url === 'second') return ++secondRequests === 1 ? second.promise : secondRevalidation.promise;
    return { data: 'Still authorized' };
  });

  await until(() => assert.equal(resourceView('allowed').textContent, 'Still authorized'));
  await act(async () => { first.resolve({ status: 403, data: { message: 'Device access denied' } }); });
  await until(() => {
    assert.equal(requests.length, 5);
    assert.equal(resourceView('allowed').textContent, 'Still authorized');
  });
  await act(async () => {
    second.resolve({ status: 403, data: { message: 'Scope access denied' } });
    secondRevalidation.resolve({ status: 403, data: { message: 'Scope access denied' } });
  });
  await until(() => {
    assert.equal(resourceView('first').querySelector('[role=alert]')?.textContent, 'Device access denied');
    assert.equal(resourceView('second').querySelector('[role=alert]')?.textContent, 'Scope access denied');
  });
  assert.equal(queryClient.getQueryState(['first']).status, 'error');
  assert.equal(queryClient.getQueryState(['second']).status, 'error');
  assert.equal(requests.length, 5);
});

test('a denial from a removed query cannot clear the replacement query or another cache entry', (t) => {
  t.after(() => queryClient.clear());
  const key = ['scoped'];
  queryClient.setQueryData(key, 'Old session data');
  const cache = queryClient.getQueryCache();
  const original = cache.find({ queryKey: key });
  queryClient.removeQueries({ queryKey: key });
  queryClient.setQueryData(key, 'Replacement data');
  queryClient.setQueryData(['unrelated'], 'Other data');
  const config = { headers: {} };
  const error = new AxiosError('Access denied', AxiosError.ERR_BAD_REQUEST, config, null, { status: 403, config });
  cache.config.onError(error, original);
  assert.equal(queryClient.getQueryData(key), 'Replacement data');
  assert.equal(queryClient.getQueryData(['unrelated']), 'Other data');
});

test('device workspace renders the backend denial without waiting for gateway telemetry', async (t) => {
  let cancelTelemetry;
  const { requests } = await mount(t, h(DeviceWorkspace, { serialNumber: serial }), ({ service, signal }) => {
    if (service === 'prov') {
      return { status: 403, data: { ErrorDescription: '7: Access denied.', ErrorDetails: 'Inventory scope is outside your assignment.' } };
    }
    return new Promise((resolve) => {
      cancelTelemetry = signal;
      signal.addEventListener('abort', () => resolve({ data: {} }), { once: true });
    });
  }, `/devices?serial=${serial}`);
  await until(() => {
    const alert = window.document.querySelector('[role=alert]');
    assert.match(alert?.textContent ?? '', /Inventory scope is outside your assignment/);
    assert.match(alert.textContent, /Access denied/);
  });
  assert.ok(cancelTelemetry?.aborted);
  assert.equal(requests.filter(({ service }) => service === 'prov').length, 1);
  await act(async () => { button('Back to Device Fleet').click(); });
});

test('a denied device configuration stays visible after the workspace reloads and can be retried manually', async (t) => {
  const inventoryUrl = `inventory/${serial}?withExtendedInfo=true`;
  const configUrl = 'configuration/config-id?withExtendedInfo=true';
  const inventory = { serialNumber: serial, name: 'Lobby AP', deviceConfiguration: 'config-id' };
  const overviewRevalidation = deferredResponse();
  let inventoryRequests = 0;
  let configurationRequests = 0;
  await mount(t, h(DeviceWorkspace, { serialNumber: serial }), ({ url }) => {
    if (url === inventoryUrl) {
      return ++inventoryRequests === 1 ? { data: inventory } : overviewRevalidation.promise;
    }
    if (url === configUrl) {
      return ++configurationRequests === 1
        ? { status: 403, data: { ErrorDescription: 'Access denied' } }
        : { data: { id: 'config-id', configuration: [] } };
    }
    return { data: {} };
  }, `/devices?serial=${serial}`);

  await until(() => assert.ok(button('Configuration')));
  await act(async () => { button('Configuration').click(); });
  await until(() => assert.ok(button('Device-Specific Configuration')));
  await act(async () => { button('Device-Specific Configuration').click(); });
  await until(() => {
    assert.equal(inventoryRequests, 2);
    assert.match(window.document.body.textContent, /Loading device .* telemetry/);
    assert.equal(button('Device-Specific Configuration'), undefined);
  });
  await act(async () => { overviewRevalidation.resolve({ data: inventory }); });
  await until(() => {
    assert.match(window.document.body.textContent, /Failed to load configuration template/);
    assert.ok(button('Retry'));
  });
  assert.equal(configurationRequests, 1);
  assert.equal(inventoryRequests, 2);

  await act(async () => { button('Retry').click(); });
  await until(() => {
    assert.equal(configurationRequests, 2);
    assert.equal(queryClient.getQueryState(['modular-configuration-device', 'config-id'])?.status, 'success');
    assert.doesNotMatch(window.document.body.textContent, /Failed to load configuration template/);
  });
  assert.equal(inventoryRequests, 2);
});

for (const [scope, resource] of [['property', 'entity'], ['venue', 'venue']]) {
  test(`direct ${scope} links display the OWPROV denial without loading the scope workspace`, async (t) => {
    const { requests } = await mount(t, h(Routes, null,
      h(Route, { path: '/properties/:scopeType/:scopeId/:tab', element: h(PropertiesPage) }),
      h(Route, { path: '/properties', element: h('h1', null, 'Authorized properties') })),
      ({ service, url }) => {
        if (service === 'mdu' && url === 'properties/tree') return { data: scopeTree };
        assert.equal(url, `${resource}/outside?withExtendedInfo=true`);
        return { status: 403, data: { ErrorDescription: '7: Access denied.', ErrorDetails: 'The requested scope is not assigned.' } };
      }, `/properties/${scope}/outside/overview`);
    await until(() => assert.match(window.document.querySelector('[role=alert]')?.textContent ?? '', /scope is not assigned/));
    assert.equal(requests.filter(({ service }) => service === 'prov').length, 1);
    assert.equal(requests.some(({ service }) => service === 'mdu'), false);
    await act(async () => { button('All Properties').click(); });
    assert.match(window.document.body.textContent, /Authorized properties/);
  });
}

test('a denied property hierarchy renders its backend response without retrying the denial', async (t) => {
  const { requests } = await mount(t, h(Routes, null,
    h(Route, { path: '/properties/:scopeType/:scopeId/:tab', element: h(PropertiesPage) })),
    ({ service, url }) => {
      if (service === 'prov') return { data: { id: 'site', name: 'Site' } };
      assert.equal(url, 'properties/tree');
      return { status: 403, data: { message: 'The property hierarchy is no longer available to this account.' } };
    }, '/properties/property/site/overview');
  await until(() => assert.match(window.document.querySelector('[role=alert]')?.textContent ?? '', /hierarchy is no longer available/));
  await act(async () => { await delay(50); });
  assert.equal(requests.filter(({ url }) => url === 'properties/tree').length, 1);
});

test('a denied scope overview waits for explicit Retry after the property workspace reloads', async (t) => {
  const detailsUrl = 'entity/site?withExtendedInfo=true';
  const treeUrl = 'properties/tree';
  const overviewUrl = 'properties/site/overview';
  const overviewDenied = deferredResponse();
  const parentRevalidation = deferredResponse();
  const requests = new Map();
  const count = (url) => requests.get(url) ?? 0;
  await mount(t, h(Routes, null,
    h(Route, { path: '/properties/:scopeType/:scopeId/:tab', element: h(PropertiesPage) })),
  ({ url }) => {
    requests.set(url, count(url) + 1);
    if (url === overviewUrl) {
      if (count(overviewUrl) === 1) return overviewDenied.promise;
      return { data: {
        children: [],
        summary: { totalDevices: 2, onlineDevices: 1, offlineDevices: 0, unknownDevices: 1 },
        dataQuality: { state: 'partial' },
      } };
    }
    assert.ok(url === detailsUrl || url === treeUrl, url);
    const data = url === detailsUrl ? { id: 'site', name: 'Site' } : scopeTree;
    return count(url) === 1 ? { data } : parentRevalidation.promise.then(() => ({ data }));
  }, '/properties/property/site/overview');

  await until(() => {
    assert.equal(count(overviewUrl), 1);
    assert.ok(button('Refresh scope'));
  });
  await act(async () => {
    overviewDenied.resolve({ status: 403, data: { message: 'Scope inventory access denied' } });
  });
  await until(() => {
    assert.equal(count(detailsUrl), 2);
    assert.equal(count(treeUrl), 2);
    assert.equal(button('Refresh scope'), undefined);
  });
  await act(async () => { parentRevalidation.resolve(); });
  await until(() => {
    assert.ok(button('Refresh scope'));
    assert.match(window.document.body.textContent, /Could not load this scope overview/);
  });
  assert.equal(count(overviewUrl), 1);

  await act(async () => { button('Retry').click(); });
  await until(() => {
    assert.equal(count(overviewUrl), 2);
    assert.match(window.document.body.textContent, /Some current Device statuses are unavailable/);
    assert.doesNotMatch(window.document.body.textContent, /Could not load this scope overview/);
  });
  assert.equal(count(detailsUrl), 2);
  assert.equal(count(treeUrl), 2);
});

for (const scenario of [
  {
    tab: 'devices',
    url: 'properties/site/devices',
    denial: /Device records are unavailable because access was denied/,
    retry: 'Refresh Devices',
    recovered: /No Devices found/,
  },
  {
    tab: 'configurations',
    url: 'configuration?withExtendedInfo=true&limit=500&offset=0',
    denial: /Could not load Configurations/,
    retry: 'Retry',
    recovered: /No scoped Configurations/,
  },
]) {
  test(`denied scoped ${scenario.tab} wait for manual recovery after the workspace reloads`, async (t) => {
    const reconciliationTimers = new Map();
    if (scenario.tab === 'devices') {
      const setInterval = window.setInterval.bind(window);
      const clearInterval = window.clearInterval.bind(window);
      let nextTimer = -1;
      t.mock.method(window, 'setInterval', (callback, interval, ...args) => {
        if (interval !== 15_000) return setInterval(callback, interval, ...args);
        const timer = nextTimer--;
        reconciliationTimers.set(timer, callback);
        return timer;
      });
      t.mock.method(window, 'clearInterval', (timer) => {
        if (!reconciliationTimers.delete(timer)) clearInterval(timer);
      });
    }

    const detailsUrl = 'entity/site?withExtendedInfo=true';
    const treeUrl = 'properties/tree';
    const overviewUrl = 'properties/site/overview';
    const initialDenial = deferredResponse();
    const parentRevalidation = deferredResponse();
    const requests = new Map();
    const count = (url) => requests.get(url) ?? 0;
    const summary = { totalDevices: 0, onlineDevices: 0, offlineDevices: 0, unknownDevices: 0, statusMeasuredFor: 0 };
    const dataQuality = { state: 'complete' };
    const response = scenario.tab === 'devices'
      ? { devices: [], totalCount: 0, pageIndex: 0, pageSize: 25, totalPages: 1, summary, dataQuality }
      : { configurations: [] };
    await mount(t, h(Routes, null,
      h(Route, { path: '/properties/:scopeType/:scopeId/:tab', element: h(PropertiesPage) })),
    ({ url }) => {
      requests.set(url, count(url) + 1);
      if (url === scenario.url) return count(url) === 1 ? initialDenial.promise : { data: response };
      if (url === overviewUrl) return { data: { children: [], summary, dataQuality } };
      assert.ok(url === detailsUrl || url === treeUrl, url);
      const data = url === detailsUrl ? { id: 'site', name: 'Site' } : scopeTree;
      return count(url) === 1 ? { data } : parentRevalidation.promise.then(() => ({ data }));
    }, `/properties/property/site/${scenario.tab}`);

    await until(() => {
      assert.equal(count(scenario.url), 1);
      assert.ok(button('Refresh scope'));
      if (scenario.tab === 'devices') assert.equal(reconciliationTimers.size, 1);
    });
    await act(async () => { initialDenial.resolve({ status: 403, data: { message: 'Access denied' } }); });
    await until(() => {
      assert.equal(count(detailsUrl), 2);
      assert.equal(count(treeUrl), 2);
      assert.equal(button('Refresh scope'), undefined);
    });
    await act(async () => { parentRevalidation.resolve(); });
    await until(() => {
      assert.ok(button('Refresh scope'));
      assert.match(window.document.body.textContent, scenario.denial);
    });
    assert.equal(count(scenario.url), 1);
    assert.equal(reconciliationTimers.size, 0);

    await act(async () => { button(scenario.retry).click(); });
    await until(() => {
      assert.equal(count(scenario.url), 2);
      assert.match(window.document.body.textContent, scenario.recovered);
      assert.doesNotMatch(window.document.body.textContent, scenario.denial);
      if (scenario.tab === 'devices') assert.equal(reconciliationTimers.size, 1);
    });
  });
}

for (const [name, scope, id, resource, details, retry, result, label] of [
  ['contacts', 'property', 'site', 'contact', { contacts: ['contact-id'] }, 'Retry contacts',
    { contacts: [{ id: 'contact-id', name: 'Support Contact' }] }, 'Support Contact'],
  ['locations', 'property', 'site', 'location', { locations: ['location-id'] }, 'Retry locations',
    { locations: [{ id: 'location-id', name: 'Main Office' }] }, 'Main Office'],
  ['venue location options', 'venue', 'floor', 'venue', {}, 'Retry location options',
    { locations: [{ uuid: 'location-id', name: 'Main Office' }] }, 'Main Office'],
]) {
  test(`denied ${name} wait for manual Retry after the details workspace reloads`, async (t) => {
    const detailsUrl = `${scope === 'property' ? 'entity' : 'venue'}/${id}?withExtendedInfo=true`;
    const initialDenial = deferredResponse();
    const parentRevalidation = deferredResponse();
    const counts = new Map();
    const count = (url) => counts.get(url) ?? 0;
    await mount(t, h(Routes, null,
      h(Route, { path: '/properties/:scopeType/:scopeId/:tab', element: h(PropertiesPage) })),
    ({ url }) => {
      counts.set(url, count(url) + 1);
      if (url === resource) return count(url) === 1 ? initialDenial.promise : { data: result };
      assert.ok(url === detailsUrl || url === 'properties/tree', url);
      const data = url === detailsUrl ? { id, name: id === 'site' ? 'Site' : 'Floor', ...details } : scopeTree;
      return count(url) === 1 ? { data } : parentRevalidation.promise.then(() => ({ data }));
    }, `/properties/${scope}/${id}/details`);

    await until(() => assert.equal(count(resource), 1));
    await act(async () => { initialDenial.resolve({ status: 403, data: { message: 'Access denied' } }); });
    await until(() => {
      assert.equal(count(detailsUrl), 2);
      assert.equal(button('Refresh scope'), undefined);
    });
    await act(async () => { parentRevalidation.resolve(); });
    await until(() => {
      assert.ok(button('Refresh scope'));
      assert.ok(button(retry));
    });
    assert.equal(count(resource), 1);
    await act(async () => { button(retry).click(); });
    await until(() => {
      assert.equal(count(resource), 2);
      assert.ok(window.document.body.textContent.includes(label));
      assert.equal(button(retry), undefined);
    });
  });
}

test('contextual venue creation preserves its draft through a location denial and blocks a removed location', async (t) => {
  const detailsUrl = 'venue/floor?withExtendedInfo=true';
  const locationDenial = deferredResponse();
  const parentRevalidation = deferredResponse();
  const counts = new Map();
  const count = (url) => counts.get(url) ?? 0;
  const summary = { totalDevices: 0, onlineDevices: 0, offlineDevices: 0, unknownDevices: 0 };
  const { requests } = await mount(t, h(Routes, null,
    h(Route, { path: '/properties/:scopeType/:scopeId/:tab', element: h(PropertiesPage) })),
  ({ url }) => {
    counts.set(url, count(url) + 1);
    if (url === 'venue') {
      if (count(url) === 2) return locationDenial.promise;
      return { data: { locations: count(url) === 1 ? [{ uuid: 'old-location', name: 'Old Location' }] : [] } };
    }
    if (url === 'venues/floor/overview') return { data: { children: [], summary } };
    if (url === 'venue/0' || url === 'venue/new-venue?withExtendedInfo=true') {
      return { data: { id: 'new-venue', name: 'Lab' } };
    }
    assert.ok(url === detailsUrl || url === 'properties/tree', url);
    const data = url === detailsUrl ? { id: 'floor', name: 'Floor', entity: 'site' } : scopeTree;
    return count(url) === 2 ? parentRevalidation.promise.then(() => ({ data })) : { data };
  }, '/properties/venue/floor/overview');

  await until(() => assert.ok(button('Venue')));
  await act(async () => { button('Venue').click(); });
  const name = window.document.querySelector('input[maxlength="128"]');
  const description = window.document.querySelector('textarea');
  const location = window.document.querySelector('select[aria-label="Location"]');
  await until(() => assert.ok(location.querySelector('option[value="old-location"]')));
  await act(async () => {
    for (const [field, value] of [[name, 'Lab'], [description, 'Draft description']]) {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value);
      field.dispatchEvent(new window.Event('input', { bubbles: true }));
    }
    location.value = 'old-location';
    location.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  assert.equal(button('Save').disabled, false);

  await act(async () => {
    void queryClient.invalidateQueries({ queryKey: ['available-venue-locations', 'floor'] });
  });
  await until(() => assert.equal(count('venue'), 2));
  await act(async () => { locationDenial.resolve({ status: 403, data: { message: 'Location access denied' } }); });
  await until(() => {
    assert.equal(count(detailsUrl), 2);
    assert.equal(button('Refresh scope'), undefined);
    assert.equal(button('Save').disabled, true);
    assert.equal(window.document.querySelector('input[maxlength="128"]'), name);
    assert.equal(name.value, 'Lab');
    assert.equal(description.value, 'Draft description');
  });
  await act(async () => { parentRevalidation.resolve(); });
  await until(() => {
    assert.ok(button('Refresh scope'));
    assert.ok(button('Retry location options'));
  });
  assert.equal(count('venue'), 2);
  assert.equal(button('Save').disabled, true);

  await act(async () => { button('Retry location options').click(); });
  await until(() => assert.equal(button('Retry location options'), undefined));
  assert.equal(location.value, 'old-location');
  assert.equal(location.selectedOptions[0].disabled, true);
  assert.equal(button('Save').disabled, true);
  assert.equal(requests.some(({ method }) => method === 'post'), false);

  await act(async () => {
    location.value = '';
    location.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  assert.equal(button('Save').disabled, false);
  await act(async () => { button('Save').click(); });
  const create = requests.find(({ method }) => method === 'post');
  assert.equal(create?.url, 'venue/0');
  assert.equal(create?.body.parent, 'floor');
  assert.equal(create?.body.location, '');
  assert.equal(create?.body.name, 'Lab');
  assert.equal(create?.body.description, 'Draft description');
});

async function enterText(label, value) {
  const field = [...window.document.querySelectorAll('label')].find((element) => element.textContent === label);
  const input = window.document.getElementById(field.htmlFor);
  assert.ok(input, `Expected input: ${label}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}

function formResponse(request, onCreate) {
  if (request.service === 'fms') return { data: modelCatalog };
  if (request.service === 'mdu') return { data: scopeTree };
  assert.equal(request.method, 'post');
  return onCreate(request);
}

test('ROOT can create unassigned inventory with configuration in one authenticated OWPROV request', async (t) => {
  let closed = false;
  const createdDeviceKeys = [
    ['single-device-overview', serial],
    ['single-device-detail', serial.toUpperCase()],
    ['device-record', 'AA:BB:CC:DD:EE:FF'],
    ['device-computed-config', 'AA-BB-CC-DD-EE-FF'],
  ];
  const otherDeviceKey = ['single-device-overview', 'aabbccddee00'];
  for (const key of [...createdDeviceKeys, otherDeviceKey]) {
    queryClient.setQueryData(key, { beforeCreate: true });
  }
  const rootTree = { nodes: [{
    id: '0000-0000-0000', type: 'property', name: 'Top Entity', children: scopeTree.nodes,
  }] };
  const { requests } = await mount(t, h(CreateDeviceDialog, { isRoot: true, onClose: () => { closed = true; } }),
    (request) => request.url === 'properties/tree' ? { data: rootTree }
      : formResponse(request, ({ body }) => ({ data: { ...body, deviceConfiguration: 'config-id' } })));
  await until(() => assert.ok(button('Create configuration for this device')));
  await enterText('Serial Number', 'AA:BB:CC:DD:EE:FF');
  await enterText('Name', 'Lobby AP');
  await openParentPicker();
  await until(() => assert.ok(button('Site')));
  assert.equal(button('Top Entity')?.disabled, true);
  await act(async () => { button('Collapse Top Entity').click(); });
  assert.equal(button('Site'), undefined);
  await act(async () => { button('Expand Top Entity').click(); });
  await act(async () => { button('Site').click(); });
  assert.equal(parentPicker().textContent.trim(), 'Site');
  await openParentPicker();
  await until(() => assert.ok(button('None')));
  await act(async () => { button('None').click(); });
  assert.equal(parentPicker().textContent.trim(), 'None');
  await act(async () => { button('Create configuration for this device').click(); });
  await act(async () => { button('Add Subsection').click(); });
  await act(async () => { button('Globals').click(); });
  const save = button('Save device');
  assert.equal(save.disabled, false);
  await act(async () => { window.document.getElementById(save.getAttribute('form')).requestSubmit(); });
  await until(() => assert.equal(closed, true));
  const [request] = requests.filter(({ method }) => method === 'post');
  assert.equal(requests.filter(({ method }) => method === 'post').length, 1);
  assert.equal(request.service, 'prov');
  assert.equal(request.url, `inventory/${serial}`);
  assert.equal(request.authorization, 'Bearer test-operator-token');
  assert.equal(request.body.entity, undefined);
  assert.equal(request.body.venue, undefined);
  assert.equal(request.body.deviceType, deviceType);
  const [{ configuration }] = request.body.createObjects.objects;
  assert.equal(configuration.name, `device:${serial}`);
  assert.deepEqual(configuration.deviceTypes, [deviceType]);
  assert.ok(configuration.configuration.some(({ name }) => name === 'Globals'));
  for (const key of createdDeviceKeys) {
    assert.equal(queryClient.getQueryState(key)?.isInvalidated, true);
  }
  assert.equal(queryClient.getQueryState(otherDeviceKey)?.isInvalidated, false);
});

test('a denied device creation keeps the dialog open and revalidates the mounted fleet query', async (t) => {
  const fleetRevalidation = deferredResponse();
  let fleetRequests = 0;
  const duplicateVenues = { nodes: [...scopeTree.nodes, {
    id: 'other-site', type: 'property', name: 'Other Site',
    children: [{ id: 'other-floor', type: 'venue', name: 'Floor', children: [] }],
  }] };
  queryClient.setQueryData(['unrelated'], 'Unrelated cached data');
  queryClient.setQueryData(['scope-devices', 'venue', 'floor'], 'Previously authorized venue devices');
  const { requests } = await mount(t, h('div', null,
    h(ObservedResource, { name: 'fleet-devices', client: axiosMdu }),
    h(CreateDeviceDialog, { isRoot: false, onClose: () => assert.fail('Closed on denial') })),
    (request) => {
      if (request.url === 'fleet-devices') {
        return ++fleetRequests === 1 ? { data: 'Previously authorized fleet' } : fleetRevalidation.promise;
      }
      if (request.url === 'properties/tree') return { data: duplicateVenues };
      return formResponse(request, () => ({
        status: 403, data: { ErrorDescription: '7: Access denied.', ErrorDetails: 'Inventory creation is not granted in this venue.' },
      }));
    });
  await until(() => assert.equal(parentPicker()?.textContent.trim(), 'Select a parent'));
  await until(() => assert.equal(resourceView('fleet-devices').textContent, 'Previously authorized fleet'));
  const fleet = queryClient.getQueryCache().find({ queryKey: ['fleet-devices'] });
  await enterText('Serial Number', serial);
  await enterText('Name', 'Lobby AP');
  const save = button('Save device');
  assert.equal(save.disabled, true);
  assert.equal(requests.some(({ method }) => method === 'post'), false);
  await openParentPicker();
  await until(() => assert.ok(button('Collapse Other Site')));
  assert.equal(button('None'), undefined);
  const otherSite = window.document.querySelector('[role="group"][aria-label="Other Site"]');
  const venue = () => [...otherSite.querySelectorAll('button')].find((item) => item.textContent.trim() === 'Floor');
  await act(async () => { button('Collapse Other Site').click(); });
  assert.equal(venue(), undefined);
  await act(async () => { button('Expand Other Site').click(); });
  await act(async () => {
    venue().click();
  });
  assert.equal(parentPicker().textContent.trim(), 'Floor');
  assert.equal(save.disabled, false);
  await act(async () => { window.document.getElementById(save.getAttribute('form')).requestSubmit(); });
  await until(() => assert.match(window.document.querySelector('[role=alert]')?.textContent ?? '', /Inventory creation is not granted/));
  assert.equal(save.disabled, false);
  assert.equal(queryClient.getQueryCache().find({ queryKey: ['fleet-devices'] }), fleet);
  assert.equal(resourceView('fleet-devices').textContent, 'Loading');
  assert.equal(queryClient.getQueryData(['fleet-devices']), undefined);
  assert.equal(queryClient.getQueryData(['scope-devices', 'venue', 'floor']), undefined);
  assert.equal(queryClient.getQueryData(['unrelated']), 'Unrelated cached data');
  await act(async () => { fleetRevalidation.resolve({ data: 'Fresh authorized fleet' }); });
  await until(() => assert.equal(resourceView('fleet-devices').textContent, 'Fresh authorized fleet'));
  assert.equal(fleetRequests, 2);
  const refreshedRead = requests.filter(({ url }) => url === 'fleet-devices').at(-1);
  assert.equal(refreshedRead.authorization, 'Bearer test-operator-token');
  assert.equal(requests.filter(({ method }) => method === 'post').length, 1);
  assert.equal(queryClient.getMutationCache().getAll().at(-1).state.status, 'error');
  assert.match(window.document.querySelector('[role=alert]')?.textContent ?? '', /Inventory creation is not granted/);
  const [request] = requests.filter(({ method }) => method === 'post');
  assert.equal(request.body.venue, 'other-floor');
  assert.equal(request.body.entity, undefined);
  assert.equal(request.body.createObjects, undefined);
});

test('Fleet polling pauses after access is denied and resumes after Retry succeeds', async (t) => {
  const pollingTimers = new Map();
  const setInterval = globalThis.setInterval;
  const clearInterval = globalThis.clearInterval;
  let nextTimer = -1;
  t.mock.method(globalThis, 'setInterval', (callback, interval, ...args) => {
    if (interval !== 15_000) return setInterval(callback, interval, ...args);
    const timer = nextTimer--;
    pollingTimers.set(timer, callback);
    return timer;
  });
  t.mock.method(globalThis, 'clearInterval', (timer) => {
    if (!pollingTimers.delete(timer)) clearInterval(timer);
  });
  const fleetData = { devices: [], totalCount: 0, totalPages: 1, pageIndex: 0, pageSize: 10 };
  let accessDenied = false;
  let fleetRequests = 0;
  await mount(t, h(DeviceFleetTable), ({ url }) => {
    assert.equal(url, 'devices');
    fleetRequests++;
    return accessDenied ? { status: 403, data: { message: 'Fleet access denied' } } : { data: fleetData };
  }, '/devices');

  await until(() => assert.equal(queryClient.getQueryState(['paginated-fleet-devices', 0, 10, false])?.status, 'success'));
  assert.equal(pollingTimers.size, 1);
  accessDenied = true;
  await act(async () => { pollingTimers.values().next().value(); });
  await until(() => assert.ok(button('Retry')));
  assert.equal(fleetRequests, 2);
  assert.equal(pollingTimers.size, 0);

  accessDenied = false;
  await act(async () => { button('Retry').click(); });
  await until(() => assert.equal(button('Retry'), undefined));
  assert.equal(fleetRequests, 3);
  assert.equal(pollingTimers.size, 1);
  await act(async () => { pollingTimers.values().next().value(); });
  await until(() => assert.equal(fleetRequests, 4));
});

for (const list of ['Fleet', 'Scoped Devices']) {
  test(`${list} hides prior rows and subscriptions while a page is revalidated after denial`, async (t) => {
    const scoped = list === 'Scoped Devices';
    const url = scoped ? 'properties/site/devices' : 'devices';
    const denial = deferredResponse();
    const oldPage = deferredResponse();
    const freshPage = deferredResponse();
    const filteredPage = deferredResponse();
    const previousSerial = 'aabbccddee01';
    const cancelledSerial = 'aabbccddee02';
    const currentSerial = 'aabbccddee03';
    const socketDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
    const baseUrl = axiosMdu.defaults.baseURL;
    const subscriptions = [];
    let socket;
    class TestSocket {
      static OPEN = 1;
      readyState = TestSocket.OPEN;
      constructor() { socket = this; }
      send(message) {
        if (message.startsWith('{')) subscriptions.push(JSON.parse(message).serials);
      }
      close() {}
    }
    Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: TestSocket });
    axiosMdu.defaults.baseURL = 'https://mdu.test/api/v1';
    sessionStorage.setItem('access_token', 'test-operator-token');
    t.after(() => {
      if (socketDescriptor) Object.defineProperty(globalThis, 'WebSocket', socketDescriptor);
      else delete globalThis.WebSocket;
      axiosMdu.defaults.baseURL = baseUrl;
      sessionStorage.removeItem('access_token');
    });

    const summary = (totalDevices) => ({ totalDevices, onlineDevices: 0, offlineDevices: totalDevices, unknownDevices: 0 });
    const page = (pageIndex, serialNumber, totalCount) => ({ data: {
      devices: [{ serialNumber, name: serialNumber, connected: false, availability: 'offline' }],
      totalCount, totalPages: 2, pageIndex, pageSize: scoped ? 25 : 10,
      summary: summary(totalCount), dataQuality: { state: 'complete' },
    } });
    let pageTwoRequests = 0;
    let accessDenied = false;
    const { requests } = await mount(t, h('div', null,
      scoped ? h(ScopeDevicesTab, { type: 'property', id: 'site' }) : h(DeviceFleetTable),
      h(ObservedResource, { name: 'separate-protected-read', client: axiosProv })),
    (request) => {
      if (request.url === 'separate-protected-read') return denial.promise;
      if (request.url === 'properties/site/overview') {
        return { data: { summary: summary(accessDenied ? 2 : 47), dataQuality: { state: 'complete' } } };
      }
      if (request.url !== url) return { data: {} };
      if (request.params.availability === 'online') return filteredPage.promise;
      if (request.params.pageIndex === 0) return page(0, previousSerial, 47);
      if (++pageTwoRequests === 1) return oldPage.promise;
      return pageTwoRequests === 2 ? freshPage.promise : page(1, currentSerial, 2);
    }, scoped ? '/properties/property/site/devices' : '/devices');

    const text = () => window.document.body.textContent;
    const oldCounter = scoped ? /47 matching Device/ : /47 Devices/;
    await until(() => {
      assert.ok(text().includes(previousSerial));
      assert.match(text(), oldCounter);
      assert.ok(socket);
    });
    await act(async () => { socket.onmessage({ data: '{"success":true}' }); });
    await until(() => assert.deepEqual(subscriptions.at(-1), [previousSerial]));
    const next = scoped ? button('Next') : window.document.querySelector('button[title="Next page"]');
    await act(async () => { next.click(); });
    await until(() => {
      assert.equal(pageTwoRequests, 1);
      assert.ok(!text().includes(previousSerial));
      assert.doesNotMatch(text(), oldCounter);
      assert.deepEqual(subscriptions.at(-1), []);
    });

    accessDenied = true;
    await act(async () => { denial.resolve({ status: 403, data: { message: 'Access denied' } }); });
    await until(() => assert.equal(pageTwoRequests, 2));
    assert.ok(!text().includes(previousSerial));
    assert.doesNotMatch(text(), oldCounter);
    assert.deepEqual(subscriptions.at(-1), []);
    await act(async () => { oldPage.resolve(page(1, cancelledSerial, 47)); });
    assert.ok(!text().includes(cancelledSerial));
    assert.deepEqual(subscriptions.at(-1), []);

    if (scoped) {
      await act(async () => { freshPage.resolve({ status: 403, data: { message: 'Scope access denied' } }); });
      await until(() => assert.match(text(), /Access to scoped Devices was denied/));
      assert.deepEqual(subscriptions.at(-1), []);
      await act(async () => { button('Refresh Devices').click(); });
    } else {
      await act(async () => { freshPage.resolve(page(1, currentSerial, 2)); });
    }
    await until(() => {
      assert.ok(text().includes(currentSerial));
      assert.ok(!text().includes(previousSerial));
      assert.deepEqual(subscriptions.at(-1), [currentSerial]);
    });

    if (scoped) {
      const availability = window.document.querySelector('select[aria-label="Filter Devices by availability or attention reason"]');
      await act(async () => {
        availability.value = 'availability:online';
        availability.dispatchEvent(new window.Event('change', { bubbles: true }));
      });
      await until(() => assert.ok(requests.some(({ url: requestUrl, params }) =>
        requestUrl === url && params.pageIndex === 0 && params.availability === 'online')));
      assert.ok(!text().includes(currentSerial));
      assert.deepEqual(subscriptions.at(-1), []);
      await act(async () => { filteredPage.resolve({ data: {
        devices: [], totalCount: 0, totalPages: 1, pageIndex: 0, pageSize: 25,
        summary: summary(0), dataQuality: { state: 'complete' },
      } }); });
    }
  });
}

for (const [name, url, useResource, interval] of [
  ['Raw hierarchy', 'entity?getTree=true', useOwprovRawTree, 0],
  ['Property Portfolio', 'properties/portfolio', usePropertyPortfolio, 30_000],
  ['Property Map', 'properties/map', usePropertyMap, 60_000],
]) {
  test(`${name} skips automatic retries after authorization denial and allows manual recovery`, async (t) => {
    const pollingTimers = new Map();
    if (interval) {
      const setInterval = globalThis.setInterval;
      const clearInterval = globalThis.clearInterval;
      let nextTimer = -1;
      t.mock.method(globalThis, 'setInterval', (callback, delay, ...args) => {
        if (delay !== interval) return setInterval(callback, delay, ...args);
        const timer = nextTimer--;
        pollingTimers.set(timer, callback);
        return timer;
      });
      t.mock.method(globalThis, 'clearInterval', (timer) => {
        if (!pollingTimers.delete(timer)) clearInterval(timer);
      });
    }
    let status = 403;
    let fetches = 0;
    function PropertyQueryView() {
      const result = useResource();
      return result.isError ? h('button', { onClick: () => result.refetch() }, 'Retry property data')
        : h('p', null, result.isSuccess ? 'Property data loaded' : 'Loading property data');
    }
    await mount(t, h(PropertyQueryView), (request) => {
      assert.equal(request.url, url);
      fetches++;
      if (status === 403) return { status, data: { message: 'Access denied' } };
      if (fetches === 2) return { status: 503, data: { message: 'Temporarily unavailable' } };
      return { data: scopeTree };
    });
    await until(() => assert.ok(button('Retry property data')));
    assert.equal(fetches, 1);
    assert.equal(pollingTimers.size, 0);

    status = 200;
    await act(async () => { button('Retry property data').click(); });
    await until(() => assert.match(window.document.body.textContent, /Property data loaded/));
    assert.equal(fetches, 3);
    if (interval) {
      assert.equal(pollingTimers.size, 1);
      await act(async () => { pollingTimers.values().next().value(); });
      await until(() => assert.equal(fetches, 4));
    }
  });
}

test('session teardown still clears protected queries and mutations', (t) => {
  t.after(() => queryClient.clear());
  queryClient.setQueryData(['fleet-devices'], 'Previous session fleet');
  queryClient.getMutationCache().build(queryClient, { gcTime: Infinity });
  clearAuthenticatedQueryCache();
  assert.equal(queryClient.getQueryCache().getAll().length, 0);
  assert.equal(queryClient.getMutationCache().getAll().length, 0);
});
