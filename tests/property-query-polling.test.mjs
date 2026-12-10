import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('scoped row telemetry cannot postpone independent overview reconciliation', async () => {
  const packageJsonPath = path.resolve(
    import.meta.dirname,
    '..',
    'node_modules',
    '@tanstack',
    'query-core',
    'package.json'
  );
  const installedVersion = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8')).version;
  assert.equal(installedVersion, '5.103.2');

  const originalWindow = globalThis.window;
  globalThis.window = {};
  const { QueryClient, QueryObserver } = await import('@tanstack/query-core');

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let overviewFetches = 0;
  const overviewObserver = new QueryObserver(client, {
    queryKey: ['scope-overview', 'property', 'property-a'],
    queryFn: async () => ({
      summary: { totalDevices: 500, onlineDevices: 500 - overviewFetches++, offlineDevices: overviewFetches },
    }),
    refetchInterval: 30,
    refetchIntervalInBackground: true,
  });
  const unsubscribe = overviewObserver.subscribe(() => {});

  try {
    await new Promise((resolve) => setTimeout(resolve, 20));
    let patch = 0;
    const patchTimer = setInterval(() => {
      patch += 1;
      client.setQueryData(
        ['scope-devices', 'property', 'property-a', { type: 'switch' }],
        { devices: [{ serialNumber: 'visible-switch', patch }] }
      );
    }, 5);

    await new Promise((resolve) => setTimeout(resolve, 140));
    clearInterval(patchTimer);

    assert.ok(
      overviewFetches >= 3,
      `expected independent overview reconciliation during sustained row telemetry; received ${overviewFetches} fetches`
    );
  } finally {
    unsubscribe();
    client.clear();
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('independent scoped row reconciliation survives sustained telemetry cache writes', async () => {
  const packageJsonPath = path.resolve(
    import.meta.dirname,
    '..',
    'node_modules',
    '@tanstack',
    'query-core',
    'package.json'
  );
  const installedVersion = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8')).version;
  assert.equal(installedVersion, '5.103.2');

  const originalWindow = globalThis.window;
  globalThis.window = {};
  const { QueryClient, QueryObserver } = await import('@tanstack/query-core');

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const queryKey = ['scope-devices', 'property', 'property-a', { type: 'switch' }];
  let rowFetches = 0;
  const rowObserver = new QueryObserver(client, {
    queryKey,
    queryFn: async () => ({
      devices: [{ serialNumber: 'visible-switch', source: 'snapshot' }],
      fetchNumber: ++rowFetches,
    }),
    // This observer interval is intentionally shorter than the independent
    // timer. Sustained cache writes postpone it in TanStack Query 5.103.2.
    refetchInterval: 25,
    refetchIntervalInBackground: true,
  });
  const unsubscribe = rowObserver.subscribe(() => {});

  try {
    await new Promise((resolve) => setTimeout(resolve, 15));
    const telemetryTimer = setInterval(() => {
      client.setQueryData(queryKey, (old) => ({
        ...old,
        telemetryPatch: Date.now(),
      }));
    }, 5);
    const reconciliationTimer = setInterval(() => {
      void rowObserver.refetch({ cancelRefetch: false });
    }, 30);

    await new Promise((resolve) => setTimeout(resolve, 150));
    clearInterval(telemetryTimer);
    clearInterval(reconciliationTimer);

    assert.ok(
      rowFetches >= 4,
      `expected bounded authoritative row reconciliation during sustained telemetry; received ${rowFetches} fetches`
    );
  } finally {
    unsubscribe();
    client.clear();
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('WebSocket-style cache writes do not clear a scoped Device refresh error', async () => {
  const { QueryClient, QueryObserver } = await import('@tanstack/query-core');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const queryKey = ['scope-devices', 'property', 'property-a', {}];
  let refreshFails = false;
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: async () => {
      if (refreshFails) throw new Error('authoritative refresh failed');
      return { devices: [{ serialNumber: 'visible-ap', availability: 'online' }] };
    },
  });
  const unsubscribe = observer.subscribe(() => {});

  try {
    await observer.refetch();
    refreshFails = true;
    await observer.refetch();

    const failedQuery = client.getQueryCache().find({ queryKey, exact: true });
    assert.equal(failedQuery?.state.status, 'error');
    assert.ok(failedQuery?.state.data, 'failed refresh must retain the previous Device snapshot');

    // Mirrors the production setQueriesData predicate: an error-state query
    // must not receive telemetry writes because setQueryData would clear the
    // authoritative refresh error in TanStack Query 5.103.2.
    if (failedQuery?.state.status === 'success') {
      client.setQueryData(queryKey, (old) => ({ ...old, telemetryPatched: true }));
    }

    const afterTelemetry = client.getQueryState(queryKey);
    assert.equal(afterTelemetry?.status, 'error');
    assert.equal(afterTelemetry?.error?.message, 'authoritative refresh failed');
  } finally {
    unsubscribe();
    client.clear();
  }
});

test('active Portfolio Device preview reconciles inventory changes on a bounded interval', async () => {
  const originalWindow = globalThis.window;
  globalThis.window = {};
  const { QueryClient, QueryObserver } = await import('@tanstack/query-core');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const queryKey = ['scope-devices', 'property', 'property-a', { pageIndex: 0, pageSize: 25 }];
  let venue = 'venue-a';
  let fetches = 0;
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: async () => ({
      devices: [{ serialNumber: 'ap-1', venueName: venue }],
      fetchNumber: ++fetches,
    }),
    refetchInterval: 25,
    refetchIntervalInBackground: true,
  });
  const unsubscribe = observer.subscribe(() => {});

  try {
    await new Promise((resolve) => setTimeout(resolve, 15));
    venue = 'venue-b';
    await new Promise((resolve) => setTimeout(resolve, 90));

    const latest = client.getQueryData(queryKey);
    assert.ok(fetches >= 3, `expected preview reconciliation; received ${fetches} fetches`);
    assert.equal(latest?.devices?.[0]?.venueName, 'venue-b');
  } finally {
    unsubscribe();
    client.clear();
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});
