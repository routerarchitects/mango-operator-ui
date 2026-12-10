import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { Window } from 'happy-dom';
import { build } from 'vite';
import { dashboardSummary, deferred, endpoints, location, mockDashboardMdu, pageTimes } from './fixtures/dashboard-mdu.mjs';

const rootDir = path.resolve(import.meta.dirname, '..');
const buildDir = await mkdtemp(path.join(rootDir, 'node_modules', '.dashboard-test-'));
const window = new Window({ url: 'http://localhost/' });
for (const key of [
  'document', 'HTMLElement', 'Node', 'Event', 'CustomEvent', 'MutationObserver', 'getComputedStyle',
  'localStorage', 'sessionStorage', 'navigator',
]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: window[key] });
}
globalThis.window = window;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
process.env.NODE_ENV = 'test';

after(async () => {
  await window.happyDOM.close();
  await rm(buildDir, { recursive: true, force: true });
});

// Load the real page and shared API client using the same alias and JSX config
// as the app. A server build leaves React and React Query shared with the test.
const { output } = await build({
  root: rootDir,
  mode: 'test',
  logLevel: 'error',
  build: {
    ssr: path.join(import.meta.dirname, 'fixtures', 'dashboard-test-entry.ts'),
    write: false,
  },
});
const entry = output.find((chunk) => chunk.type === 'chunk' && chunk.isEntry);
const bundlePath = path.join(buildDir, entry.fileName);
await writeFile(bundlePath, entry.code);
const { DashboardPage, axiosMdu, queryClient, useAuthStore, system } = await import(pathToFileURL(bundlePath));
const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const { ChakraProvider } = await import('@chakra-ui/react');
const { QueryClientProvider } = await import('@tanstack/react-query');
const { MemoryRouter } = await import('react-router-dom');

const treeKey = ['dashboard-property-tree', 'operator-a'];
const summaryKey = ['dashboard-summary', 'operator-a'];
const controls = {
  [endpoints.certificates]: 'Load more expired',
  [endpoints.busiest]: 'Load more locations',
};

async function until(verify) {
  for (let attempt = 0; attempt < 200; attempt++) {
    try {
      return verify();
    } catch (error) {
      if (attempt === 199) throw error;
      await act(async () => { await delay(5); });
    }
  }
}

async function mountDashboard(t) {
  const api = mockDashboardMdu();
  const originalAdapter = axiosMdu.defaults.adapter;
  const defaultOptions = queryClient.getDefaultOptions();
  const originalUser = useAuthStore.getState().user;
  axiosMdu.defaults.adapter = api.adapter;
  queryClient.setDefaultOptions({
    ...defaultOptions,
    queries: { ...defaultOptions.queries, retryDelay: 0, gcTime: Infinity },
  });
  useAuthStore.setState({ user: { id: 'operator-a', name: 'Operator A' } });
  const host = window.document.createElement('div');
  window.document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => { root.unmount(); });
    host.remove();
    queryClient.clear();
    queryClient.setDefaultOptions(defaultOptions);
    axiosMdu.defaults.adapter = originalAdapter;
    useAuthStore.setState({ user: originalUser });
  });

  const text = () => host.textContent;
  const click = async (label) => {
    const button = Array.from(host.querySelectorAll('button')).find(
      (item) => item.textContent.trim().startsWith(label) || item.getAttribute('aria-label') === label
    );
    assert.ok(button && !button.disabled, `Expected enabled button: ${label}`);
    await act(async () => { button.click(); });
  };
  const refresh = async (key) => {
    await act(async () => { await queryClient.refetchQueries({ queryKey: key, type: 'active' }); });
  };
  const chooseScope = async (value) => {
    const selector = host.querySelector('select[aria-label="Dashboard scope"]');
    assert.ok(selector);
    await act(async () => {
      selector.value = value;
      selector.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
  };

  await act(async () => {
    root.render(createElement(ChakraProvider, { value: system },
      createElement(QueryClientProvider, { client: queryClient },
        createElement(MemoryRouter, null, createElement(DashboardPage)))));
  });
  await until(() => assert.match(text(), /Total Devices40/));
  return { ...api, text, click, refresh, chooseScope };
}

function assertCleared(app) {
  assert.match(app.text(), /Dashboard data is unavailable/);
  assert.doesNotMatch(app.text(), /Total Devices|Expanded expired|Expanded upcoming|Expanded busiest|Test Venue/);
  for (const key of [treeKey, summaryKey]) {
    assert.ok(queryClient.getQueriesData({ queryKey: key }).every(([, data]) => data === undefined),
      `Expected retained data for ${key[0]} to be evicted`);
  }
}

async function expandPanels(app) {
  await app.click('Load more expired');
  await app.click('Load more locations');
  await until(() => {
    assert.match(app.text(), /Expanded expired/);
    assert.match(app.text(), /Expanded busiest/);
  });
}

async function request(app, endpoint) {
  if (endpoint === endpoints.tree) await app.refresh(treeKey);
  else if (endpoint === endpoints.summary) await app.refresh(summaryKey);
  else await app.click(controls[endpoint]);
}

for (const endpoint of Object.values(endpoints)) {
  for (const status of [401, 403, 404]) {
    test(`${endpoint} ${status} evicts retained Dashboard data and requires a successful Retry`, async (t) => {
      const app = await mountDashboard(t);
      await expandPanels(app);
      const cachedSummary = queryClient.getQueriesData({ queryKey: summaryKey }).find(([, data]) => data)[0];
      queryClient.setQueryData([...summaryKey, { scopeType: 'venue', scopeId: 'venue-a' }, 0], dashboardSummary(false, true));
      app.failures.set(endpoint, status);
      const startingCalls = app.calls.length;
      await request(app, endpoint);
      await until(() => assertCleared(app));
      assert.equal(queryClient.getQueryData(cachedSummary), undefined);
      assert.equal(app.calls.slice(startingCalls).filter(({ url }) => url === endpoint).length, 1);

      app.failures.delete(endpoint);
      await app.click('Retry');
      await until(() => assert.match(app.text(), /Total Devices40/));
      assert.doesNotMatch(app.text(), /Expanded expired|Expanded busiest/);
      assert.deepEqual(app.calls.slice(-2).map(({ url }) => url), [endpoints.tree, endpoints.summary]);
    });
  }

  for (const failure of [503, 'timeout']) {
    test(`${endpoint} ${failure} preserves the authorized snapshot and warns the user`, async (t) => {
      const app = await mountDashboard(t);
      await expandPanels(app);
      app.failures.set(endpoint, failure);
      const startingCalls = app.calls.length;
      await request(app, endpoint);
      const warning = endpoint === endpoints.tree ? /Locations could not be refreshed/
        : endpoint === endpoints.summary ? /Refresh failed/
        : /Unable to load additional/;
      await until(() => assert.match(app.text(), warning));
      assert.match(app.text(), /Total Devices40/);
      assert.match(app.text(), /Expanded expired/);
      assert.match(app.text(), /Expanded busiest/);
      assert.equal(app.calls.slice(startingCalls).filter(({ url }) => url === endpoint).length,
        controls[endpoint] ? 1 : 2);
    });
  }
}

for (const scope of ['all', 'property:property-a']) {
  test(`descendant revocation under ${scope} clears old data and aborts pending pagination`, async (t) => {
    const app = await mountDashboard(t);
    await app.chooseScope(scope);
    await until(() => assert.match(app.text(), /Total Devices40/));
    await expandPanels(app);

    const latePage = deferred();
    app.pending.set(endpoints.busiest, latePage);
    await app.click('Load more locations');
    const requestSignal = app.calls.at(-1).signal;
    assert.equal(requestSignal.aborted, false);

    const revalidation = deferred();
    app.pending.set(endpoints.summary, revalidation);
    app.state.hasVenue = false;
    try {
      await app.refresh(treeKey);
      await until(() => assert.equal(requestSignal.aborted, true));
      assert.doesNotMatch(app.text(), /Total Devices|Expanded expired|Expanded busiest|Test Venue/);
      assert.ok(queryClient.getQueriesData({ queryKey: summaryKey }).every(([, data]) => data === undefined));
      await act(async () => { latePage.resolve({ items: [location('Revoked late row')] }); });
      assert.doesNotMatch(app.text(), /Revoked late row/);
    } finally {
      latePage.resolve({ items: [] });
      revalidation.resolve(dashboardSummary(true, false));
    }
    await until(() => assert.match(app.text(), /Total Devices47/));
    assert.doesNotMatch(app.text(), /Revoked late row|Expanded expired|Expanded busiest|Test Venue/);
    assert.equal(app.calls.at(-1).params.scopeType, scope === 'all' ? 'all' : 'property');
  });
}

test('a denial also aborts pagination from another endpoint', async (t) => {
  const app = await mountDashboard(t);
  await expandPanels(app);
  const latePage = deferred();
  app.pending.set(endpoints.busiest, latePage);
  await app.click('Load more locations');
  const requestSignal = app.calls.at(-1).signal;
  app.failures.set(endpoints.certificates, 403);
  try {
    await app.click('Load more expired');
    await until(() => assertCleared(app));
    assert.equal(requestSignal.aborted, true);
  } finally {
    await act(async () => { latePage.resolve({ items: [location('Revoked late row')] }); });
  }
  assertCleared(app);
  app.failures.clear();
  await app.click('Retry');
  await until(() => assert.match(app.text(), /Total Devices40/));
  assert.doesNotMatch(app.text(), /Revoked late row/);
});

test('a failed Retry after denial cannot use an older authorized snapshot', async (t) => {
  const app = await mountDashboard(t);
  await expandPanels(app);
  app.failures.set(endpoints.summary, 403);
  await app.refresh(summaryKey);
  await until(() => assertCleared(app));

  app.failures.delete(endpoints.summary);
  app.failures.set(endpoints.tree, 503);
  const startingCalls = app.calls.length;
  await app.click('Retry');
  await until(() => {
    assert.deepEqual(app.calls.slice(startingCalls).map(({ url }) => url), [endpoints.tree, endpoints.tree]);
    assertCleared(app);
  });
  app.failures.clear();
  await app.click('Retry');
  await until(() => assert.match(app.text(), /Total Devices40/));
  assert.doesNotMatch(app.text(), /Expanded expired|Expanded busiest/);
});

test('removing the selected venue requires the operator to choose another scope', async (t) => {
  const app = await mountDashboard(t);
  await app.chooseScope('venue:venue-a');
  await until(() => {
    assert.equal(app.calls.at(-1).params.scopeId, 'venue-a');
    assert.match(app.text(), /Total Devices40/);
  });
  await expandPanels(app);
  app.state.hasVenue = false;
  const startingCalls = app.calls.length;
  await app.refresh(treeKey);
  await until(() => assert.match(app.text(), /Select another authorized location/));
  assert.doesNotMatch(app.text(), /Total Devices|Expanded expired|Expanded busiest|Test Venue/);
  assert.deepEqual(app.calls.slice(startingCalls).map(({ url }) => url), [endpoints.tree]);
  await app.chooseScope('all');
  await until(() => assert.match(app.text(), /Total Devices40/));
  assert.equal(app.calls.at(-1).params.scopeType, 'all');
});

test('switching principal hides old data while an independently keyed summary is pending', async (t) => {
  const app = await mountDashboard(t);
  await expandPanels(app);
  const newSummary = deferred();
  app.pending.set(endpoints.summary, newSummary);
  try {
    await act(async () => { useAuthStore.setState({ user: { id: 'operator-b', name: 'Operator B' } }); });
    await until(() => assert.ok(queryClient.isFetching({ queryKey: ['dashboard-summary', 'operator-b'] })));
    assert.doesNotMatch(app.text(), /Total Devices40|Expanded expired|Expanded busiest/);
  } finally {
    await act(async () => { newSummary.resolve(dashboardSummary(true, true)); });
  }
  await until(() => assert.match(app.text(), /Total Devices47/));
  assert.doesNotMatch(app.text(), /Expanded expired|Expanded busiest/);
});

test('a background summary refresh preserves each expanded list and its pagination metadata', async (t) => {
  const app = await mountDashboard(t);
  await expandPanels(app);
  await app.click('Load more upcoming');
  await until(() => assert.match(app.text(), /Expanded upcoming/));
  app.state.updated = true;
  await app.refresh(summaryKey);
  await until(() => assert.match(app.text(), /Total Devices47/));

  assert.match(app.text(), /19Expired/);
  assert.match(app.text(), /Expanded expired/);
  assert.match(app.text(), /Expanded upcoming/);
  assert.match(app.text(), /Expanded busiest/);
  for (const [label, time] of [
    ['Expired list snapshot', pageTimes.expired],
    ['Upcoming list snapshot', pageTimes.upcoming],
    ['List snapshot', pageTimes.busiest],
  ]) {
    assert.ok(app.text().includes(`${label}: ${new Date(time).toLocaleString()}`));
  }
  for (const label of ['Load more expired (7)', 'Load more upcoming (9)', 'Load more locations (10)']) {
    assert.ok(app.text().includes(label));
  }
  assert.doesNotMatch(app.text(), /New expired preview|New upcoming preview|New busiest preview/);
  for (const [label, offset] of [['Load more expired', 5], ['Load more upcoming', 6], ['Load more locations', 7]]) {
    await app.click(label);
    assert.equal(app.calls.at(-1).params.offset, offset);
  }
});

test('expanded lists retain their own quality warnings until reset', async (t) => {
  const app = await mountDashboard(t);
  app.pageQuality.set('expired', 'partial');
  app.pageQuality.set('busiest', 'partial');
  await expandPanels(app);
  assert.match(app.text(), /Expired list contains partial data/);
  assert.match(app.text(), /Busiest locations list contains partial data/);
  assert.doesNotMatch(app.text(), /Upcoming list contains/);
  assert.match(app.text(), /of 12 reported expired/);
  assert.match(app.text(), /of 17 reported locations/);

  app.pageQuality.set('upcoming', 'stale');
  await app.click('Load more upcoming');
  await until(() => assert.match(app.text(), /Upcoming list contains stale data/));
  assert.match(app.text(), /Expanded upcoming/);

  app.pageQuality.clear();
  await app.click('Load more expired');
  assert.equal(app.calls.at(-1).params.offset, 5);
  app.state.updated = true;
  await app.refresh(summaryKey);
  await until(() => assert.match(app.text(), /Total Devices47/));
  assert.match(app.text(), /Expired list contains partial data/);
  assert.match(app.text(), /Upcoming list contains stale data/);
  assert.match(app.text(), /Busiest locations list contains partial data/);

  await app.click('Refresh data');
  await until(() => assert.doesNotMatch(app.text(), /list contains (partial|stale) data/));
  assert.doesNotMatch(app.text(), /Expanded expired|Expanded upcoming|Expanded busiest/);
});

for (const state of ['partial', 'stale']) {
  test(`expanded lists retain the quality of their original ${state} previews`, async (t) => {
    const app = await mountDashboard(t);
    const summary = dashboardSummary(false, true);
    const reply = deferred();
    app.pending.set(endpoints.summary, reply);
    reply.resolve({ ...summary, dataQuality: { ...summary.dataQuality, state } });
    await app.refresh(summaryKey);
    await until(() => assert.match(app.text(), state === 'partial'
      ? /Some dashboard measurements are unavailable/ : /Showing the last usable operational snapshot/));

    await expandPanels(app);
    await app.click('Load more upcoming');
    await until(() => assert.match(app.text(), /Expanded upcoming/));
    app.state.updated = true;
    await app.refresh(summaryKey);
    await until(() => assert.match(app.text(), /Total Devices47/));

    for (const label of ['Expired', 'Upcoming', 'Busiest locations']) {
      assert.ok(app.text().includes(`${label} list contains ${state} data`));
    }
    assert.doesNotMatch(app.text(), /Some dashboard measurements are unavailable|Showing the last usable operational snapshot/);
  });
}

test('later summary quality does not change the quality of lists that are already expanded', async (t) => {
  const app = await mountDashboard(t);
  await expandPanels(app);
  const summary = dashboardSummary(true, true);
  const reply = deferred();
  app.pending.set(endpoints.summary, reply);
  reply.resolve({ ...summary, dataQuality: { ...summary.dataQuality, state: 'partial' } });
  await app.refresh(summaryKey);
  await until(() => assert.match(app.text(), /Some dashboard measurements are unavailable/));
  await app.click('Load more expired');
  await app.click('Load more locations');
  assert.doesNotMatch(app.text(), /(?:Expired|Busiest locations) list contains partial data/);
});

test('certificate expiry labels use completed days and keep exact timestamps', async (t) => {
  const app = await mountDashboard(t);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const summary = dashboardSummary(false, true);
  const cases = [
    { minutes: -5, label: 'Expired less than a day ago' },
    { minutes: -12 * 60, label: 'Expired less than a day ago' },
    { minutes: -25 * 60, label: 'Expired 1 day ago' },
    { minutes: 5 * 60, label: 'Expires in less than a day' },
    { minutes: 49 * 60, label: 'Expires in 2 days' },
  ].map((entry) => ({ ...entry, timestamp: new Date(now + entry.minutes * 60_000) }));
  const rows = (expired) => cases.filter(({ minutes }) => (minutes < 0) === expired).map(({ minutes, timestamp }) => ({
    ...summary.certificates.expired[0], serialNumber: `test-${minutes}`, expiresAt: timestamp.toISOString(),
  }));
  const reply = deferred();
  app.pending.set(endpoints.summary, reply);
  reply.resolve({
    ...summary,
    certificates: { ...summary.certificates, expired: rows(true), nextExpirations: rows(false) },
  });
  await app.refresh(summaryKey);
  await until(() => {
    for (const { label, timestamp } of cases) {
      assert.ok(app.text().includes(`${label}${timestamp.toLocaleString()}`), label);
    }
  });
});

for (const [endpoint, label, offset] of [
  [endpoints.certificates, 'Load more expired', 5],
  [endpoints.busiest, 'Load more locations', 7],
]) {
  test(`${endpoint} keeps its retained rows and retry offset after an unavailable page`, async (t) => {
    const app = await mountDashboard(t);
    await expandPanels(app);
    const unavailablePage = deferred();
    app.pending.set(endpoint, unavailablePage);
    await app.click(label);
    await act(async () => {
      unavailablePage.resolve({ items: [], totalCount: 0, dataQuality: { state: 'unavailable' } });
    });
    await until(() => assert.match(app.text(), /Unable to load additional/));
    assert.match(app.text(), /Expanded expired/);
    assert.match(app.text(), /Expanded busiest/);

    await app.click(label);
    assert.equal(app.calls.at(-1).params.offset, offset);
  });
}

for (const { name, quality, message, badge, warning } of [
  { name: 'complete', quality: {}, message: 'No locations match the active issue filter', badge: '0' },
  {
    name: 'partial', quality: { state: 'partial' }, message: 'No reported matching locations',
    badge: '0 reported', warning: 'Attention results may be incomplete.',
  },
  {
    name: 'unavailable', quality: { state: 'unavailable' }, message: 'Attention results unavailable',
    warning: 'Unable to establish current attention results.',
  },
  {
    name: 'unverified inventory', quality: { inventoryAuthoritative: false }, message: 'Attention results unavailable',
    warning: 'Unable to establish current attention results.',
  },
  {
    name: 'stale', quality: { state: 'stale' }, message: 'No reported matching locations',
    badge: '0 reported', warning: 'Attention results are stale.',
  },
]) {
  test(`a ${name} empty attention response shows the corresponding empty state`, async (t) => {
    const app = await mountDashboard(t);
    const summary = dashboardSummary(false, true);
    const metrics = name === 'complete' ? {
      ...summary.summary, onlineDevices: 40, offlineDevices: 0, unknownDevices: 0,
      statusMeasuredFor: 40, affectedLocations: 0, onlinePercent: 100, statusCoveragePercent: 100,
    } : summary.summary;
    const reply = deferred();
    app.pending.set(endpoints.summary, reply);
    reply.resolve({
      ...summary,
      summary: metrics,
      attention: { ...summary.attention, items: [], totalCount: 0 },
      dataQuality: { ...summary.dataQuality, unknownDeviceCount: metrics.unknownDevices, ...quality },
    });
    await app.refresh(summaryKey);
    await until(() => assert.ok(app.text().includes(message)));
    assert.ok(app.text().includes(`Locations Requiring Attention${badge ?? ''}Direct authorized assignments`));
    if (warning) {
      assert.ok(app.text().includes(warning));
      assert.doesNotMatch(app.text(), /No locations match the active issue filter/);
    }
  });
}

for (const [state, warning] of [
  ['partial', 'Attention results may be incomplete.'],
  ['stale', 'Attention results are stale.'],
]) {
  test(`${state} attention retains the reported rows and Unknown issue badges`, async (t) => {
    const app = await mountDashboard(t);
    const summary = dashboardSummary(false, true);
    const reply = deferred();
    app.pending.set(endpoints.summary, reply);
    reply.resolve({ ...summary, dataQuality: { ...summary.dataQuality, state, unknownDeviceCount: 4 } });
    await app.refresh(summaryKey);
    await until(() => assert.ok(app.text().includes(warning)));
    assert.match(app.text(), /Locations Requiring Attention1 reported/);
    assert.match(app.text(), /Unknown · 1/);
    assert.match(app.text(), /Investigate/);
  });
}

test('attention uses the filtered response quality even when a newer response supplies KPIs', async (t) => {
  const app = await mountDashboard(t);
  const [[key, summary]] = queryClient.getQueriesData({ queryKey: summaryKey });
  const [, , filters, revision] = key;
  const { dataUpdatedAt } = queryClient.getQueryState(key);
  queryClient.setQueryData([...summaryKey, { ...filters, issue: 'offline' }, revision], {
    ...summary,
    summary: { ...summary.summary, totalDevices: 99 },
    attention: { ...summary.attention, items: [], totalCount: 0 },
    dataQuality: { ...summary.dataQuality, partial: true },
  }, { updatedAt: dataUpdatedAt - 1 });
  await app.click('Offline');
  await until(() => assert.match(app.text(), /No reported matching locations/));
  assert.match(app.text(), /Attention results may be incomplete/);
  assert.match(app.text(), /Total Devices40/);
  assert.doesNotMatch(app.text(), /Total Devices99/);
});

test('unknown connectivity qualifies an Offline result and remains a factual Unknown result', async (t) => {
  const app = await mountDashboard(t);
  const summary = dashboardSummary(false, true);
  const dataQuality = { ...summary.dataQuality, unknownDeviceCount: 4 };
  const offline = deferred();
  app.pending.set(endpoints.summary, offline);
  await app.click('Offline');
  await act(async () => { offline.resolve({
    ...summary, attention: { ...summary.attention, items: [], totalCount: 0 }, dataQuality,
  }); });
  await until(() => assert.match(app.text(), /Locations Requiring Attention0 reported/));

  const unknown = deferred();
  app.pending.set(endpoints.summary, unknown);
  await app.click('Unknown');
  const items = summary.attention.items.map((item) => ({ ...item, offlineDevices: 0, affectedDevices: 1, primaryReason: 'unknown' }));
  await act(async () => { unknown.resolve({ ...summary, attention: { ...summary.attention, items }, dataQuality }); });
  await until(() => assert.match(app.text(), /Unknown · 1/));
  assert.match(app.text(), /Locations Requiring Attention1Direct authorized assignments/);
  assert.doesNotMatch(app.text(), /Attention results may be incomplete/);
});
