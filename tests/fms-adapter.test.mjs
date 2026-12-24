import test from 'node:test';
import assert from 'node:assert/strict';
import { AxiosError } from 'axios';
import { MutationObserver, QueryClient, QueryObserver } from '@tanstack/query-core';
import { createApiLoader } from './load-api-module.mjs';

function loadFms(flavor, respond, queryHooks) {
  const load = createApiLoader({
    moduleOverrides: { '@tanstack/react-query': queryHooks },
    runtimeEnv: {
      VITE_FMS_FLAVOR: flavor,
      VITE_UCENTRALFMS_URL: 'https://fms.example.test',
    },
  });
  const { axiosFms } = load('client');
  axiosFms.defaults.headers.common.Authorization = 'Bearer test-token';
  axiosFms.defaults.adapter = async (config) => {
    const { status = 200, data } = await respond(config);
    const response = { status, data, headers: {}, config };
    if (status >= 400) throw new AxiosError('FMS request failed', undefined, config, undefined, response);
    return response;
  };
  return load;
}

test('mango catalog pages use backend filters, flags, and pagination', async () => {
  const firmware = {
    id: 'one', deviceType: 'edgecore_eap101', deviceClass: 'AP', revision: '1.0', uri: '/one.bin', isRC: true,
  };
  const load = loadFms('mango-fms', ({ method, url, params }) => {
    assert.equal(method, 'get');
    assert.equal(url, 'firmwares');
    assert.deepEqual(params, { deviceType: 'edgecore_eap101', rcOnly: true, limit: 1, offset: 2 });
    return { data: { firmwares: [firmware], total: 3, limit: 1, offset: 2, hasMore: false } };
  });
  const { getFirmwaresPage } = load('fms/catalog');
  const page = await getFirmwaresPage({ deviceType: 'edgecore_eap101', rcOnly: true, limit: 1, offset: 2 });
  assert.equal(page.items[0].platform, 'ap');
  assert.equal(page.items[0].deviceType, 'edgecore_eap101');
  assert.equal(page.items[0].deviceClass, undefined);
  assert.equal(page.items[0].isRC, true);
  assert.deepEqual([page.offset, page.limit, page.total, page.hasMore], [2, 1, 3, false]);
});

test('legacy RC-only catalog pages skip stable rows and use a candidate lookahead', async () => {
  const deviceType = 'edgecore_eap101';
  const firmwares = [
    'OpenWrt / TIP-v1 / unexpected', 'OpenWrt / tip-v2',
    'OpenWrt /  TIP-v3 ', 'OpenWrt / TIP-v4',
    'TIP-v5', 'OpenWrt / TIP-v6',
    'OpenWrt / TIP-v7', 'OpenWrt / stable',
  ].map((revision, i) => ({ id: String(i + 1), deviceType, deviceClass: 'AP', revision }));
  for (const filter of [undefined, deviceType]) {
    const offsets = [];
    const load = loadFms('owfms', ({ url, params }) => {
      assert.equal(url, 'firmwares');
      const { offset, limit } = params;
      assert.equal(params.rcOnly, undefined);
      assert.equal(params.deviceType, filter);
      offsets.push(offset);
      const items = firmwares.slice(offset, offset + limit);
      if (!items.length && filter) return { status: 404 };
      return { data: { firmwares: items } };
    });
    const { getFirmwaresPage } = load('fms/catalog');
    const first = await getFirmwaresPage({ deviceType: filter, rcOnly: true, limit: 2 });
    assert.deepEqual(first.items.map(({ id, isRC }) => [id, isRC]), [['3', true], ['4', true]]);
    assert.deepEqual([first.offset, first.limit, first.total, first.hasMore], [0, 2, undefined, true]);
    assert.deepEqual(offsets, [0]);

    const last = await getFirmwaresPage({ deviceType: filter, rcOnly: true, limit: 2, offset: 2 });
    assert.deepEqual(last.items.map(({ id, platform }) => [id, platform]), [['6', 'ap'], ['7', 'ap']]);
    assert.deepEqual([last.offset, last.limit, last.hasMore], [2, 2, false]);
    assert.deepEqual(offsets, [0]);

    const unfiltered = await getFirmwaresPage({ deviceType: filter, limit: 2, offset: 2 });
    assert.deepEqual(unfiltered.items.map(({ isRC }) => isRC), [true, true]);
    assert.equal(unfiltered.hasMore, true);
  }
});

test('multipart upload sends metadata before the binary with time for a large file', async () => {
  const load = loadFms('mango-fms', ({ method, url, headers, timeout, data }) => {
    assert.equal(method, 'post');
    assert.equal(url, 'firmware');
    assert.ok(headers.getContentType() !== 'application/json');
    assert.ok(timeout > load('client').axiosFms.defaults.timeout);
    assert.ok(data instanceof FormData);
    assert.deepEqual([...data.keys()], [
      'deviceType', 'platform', 'revision', 'isRC', 'release', 'description', 'imageDate',
      'firmwareHash', 'notes', 'firmware',
    ]);
    assert.equal(data.get('isRC'), 'false');
    assert.equal(data.get('description'), '');
    assert.equal(data.get('imageDate'), '1735000000');
    assert.deepEqual(JSON.parse(data.get('notes')), [{ note: 'Release notes' }]);
    assert.equal(data.get('firmware').name, 'firmware.bin');
    return { status: 201, data: { id: 'published', deviceClass: 'switch' } };
  });
  const { uploadFirmwareMultipart } = load('fms/catalog');
  const published = await uploadFirmwareMultipart({
    deviceType: 'edgecore_ecs4100_12ph', platform: 'switch', revision: '1.0', isRC: false,
    release: '1.0.0', description: '', imageDate: 1735000000, firmwareHash: 'checksum',
    notes: [{ note: 'Release notes' }], firmware: new File(['payload'], 'firmware.bin'),
  });
  assert.equal(published.id, 'published');
  assert.equal(published.platform, 'switch');
});

test('firmware age batches deduplicate serials, split requests, and use flavor-specific knownness', async () => {
  for (const flavor of ['owfms', 'mango-fms']) {
    const selected = [];
    const load = loadFms(flavor, ({ url, params }) => {
      assert.equal(url, 'firmwareAge');
      const serials = params.select.split(',');
      selected.push(serials);
      return { data: { ages: serials.slice(0, 5).map((serialNumber, index) => ({
        serialNumber,
        ...[
          { latest: true, age: 0, ageKnown: true, revision: 'current', imageDate: 100 },
          { latest: false, age: 0, ageKnown: true, revision: 'same-date', uri: '/latest.bin' },
          flavor === 'owfms' ? {} : { latest: false, age: 0, ageKnown: false },
          { latest: false, age: 3600 },
          { latest: true, age: 0, ageKnown: 'true' },
        ][index],
      })) } };
    });
    const serials = Array.from({ length: 201 }, (_, i) => (0xfa0 + i).toString(16).padStart(12, '0'));
    const { getFirmwareAgeBatch } = load('fms/devices');
    const ages = await getFirmwareAgeBatch([serials[0].toUpperCase(), ...serials, '', '  ']);
    assert.deepEqual(selected.map((chunk) => chunk.length), [200, 1]);
    assert.deepEqual(selected.flat(), serials);
    assert.equal(ages[serials[0]].status, 'latest');
    assert.equal(ages[serials[0]].latestImageDate, 100);
    assert.equal(ages[serials[1]].status, flavor === 'owfms' ? 'unknown' : 'outdated');
    assert.equal(ages[serials[1]].latestUri, '/latest.bin');
    assert.equal(ages[serials[2]].ageKnown, false);
    assert.equal(ages[serials[2]].status, 'unknown');
    assert.equal(ages[serials[3]].ageKnown, flavor === 'owfms');
    assert.equal(ages[serials[3]].status, flavor === 'owfms' ? 'outdated' : 'unknown');
    assert.equal(ages[serials[4]].ageKnown, flavor === 'owfms');
    assert.equal(ages[serials[4]].status, flavor === 'owfms' ? 'latest' : 'unknown');
    assert.equal(ages[serials[5]].status, 'unknown');
    assert.deepEqual(await getFirmwareAgeBatch([]), {});
    assert.equal(selected.length, 2);
  }
});

test('device revision history resolves a 404 as an empty page and keeps other errors', async () => {
  const load = loadFms('owfms', ({ url, params }) => {
    assert.equal(url, 'revisionHistory/001122aabbcc');
    return { status: params.offset === 5 ? 404 : 503 };
  });
  const { getDeviceRevisionHistory } = load('fms/devices');
  assert.deepEqual(
    await getDeviceRevisionHistory('00:11:22:AA:BB:CC', { offset: 5, limit: 10 }),
    { history: [], total: 0, offset: 5, limit: 10, hasMore: false },
  );
  await assert.rejects(getDeviceRevisionHistory('001122aabbcc'), { status: 503 });
});

test('report normalizes legacy count arrays and documented tagList envelopes', async () => {
  const load = loadFms('owfms', ({ url }) => {
    assert.equal(url, 'deviceReport');
    return { data: {
      numberOfDevices: 8, snapshot: 1735000000,
      usingLatest: [{ tag: 'edgecore_eap101', value: 5 }],
      unknownFirmwares: { tagList: [{ tag: 'edgecore_eap101', value: 3 }] },
      revisions: [{ tag: '1.0', value: 5 }, { tag: 'unknown', value: 3 }],
    } };
  });
  const summary = await load('fms/devices').getDeviceReport();
  assert.equal(summary.numberOfDevices, 8);
  assert.equal(summary.snapshot, 1735000000);
  assert.deepEqual(summary.usingLatest, [{ tag: 'edgecore_eap101', value: 5 }]);
  assert.deepEqual(summary.unknownFirmwares, [{ tag: 'edgecore_eap101', value: 3 }]);
  assert.deepEqual(summary.revisions, [{ tag: '1.0', value: 5 }, { tag: 'unknown', value: 3 }]);
  assert.deepEqual(summary.endPoints, []);
});

test('inventory preserves cursor pagination, filters, and missing metadata', async () => {
  const load = loadFms('mango-fms', ({ url, params }) => {
    assert.equal(url, 'devices');
    assert.deepEqual(params, {
      registered: false, incompleteMetadata: true, missingField: 'firmware', deviceType: 'edgecore_eap101',
      platform: 'ap', status: 'connected', cursor: 'opaque-previous', limit: 10,
    });
    return { data: {
      devices: [{
        serialNumber: '001122aabbcc', registered: false, deviceType: 'edgecore_eap101',
        platform: 'AP', status: 'connected', lastUpdate: 1735000000, missingFields: ['firmware'],
      }],
      nextCursor: 'opaque-next', limit: 10, hasMore: true,
    } };
  });
  const result = await load('fms/devices').getFmsInventoryDevices({
    registered: false, incompleteMetadata: true, missingField: 'firmware', deviceType: 'edgecore_eap101',
    platform: 'ap', status: 'connected', cursor: 'opaque-previous', limit: 10,
  });
  assert.equal(result.nextCursor, 'opaque-next');
  assert.equal(result.hasMore, true);
  assert.equal(result.limit, 10);
  assert.equal(result.devices[0].platform, 'ap');
  assert.equal(result.devices[0].registered, false);
  assert.deepEqual(result.devices[0].missingFields, ['firmware']);
});

test('FMS error helpers classify 503 bootstrap pending and missing FMS endpoint', async () => {
  for (const flavor of ['owfms', 'mango-fms']) {
    const load = loadFms(flavor, ({ url }) => ({ status: url === 'devices' ? 503 : 404 }));
    const devices = load('fms/devices');
    const errors = load('fms/errors');
    await assert.rejects(devices.getFmsInventoryDevices(), errors.isFmsBootstrapPendingError);
    assert.equal(errors.isFmsEndpointMissing(), false);
    load('client').axiosFms.defaults.baseURL = undefined;
    assert.equal(errors.isFmsEndpointMissing(), true);
  }
});

test('single firmware age and fleet revisions use their dedicated query parameters', async () => {
  const load = loadFms('mango-fms', ({ url, params }) => {
    if (url === 'firmwareAge') {
      assert.deepEqual(params, { deviceType: 'eap101', revision: 'old' });
      return { data: { latest: false, ageKnown: true, age: 86400, revision: 'new', uri: '/new.bin' } };
    }
    assert.equal(url, 'revisionHistory/000000000000');
    assert.deepEqual(params, { currentList: true, limit: 10, offset: 20 });
    return { data: {
      devices: [{ serialNumber: '001122aabbcc', revision: 'new', upgraded: 1735000000 }],
      total: 21, limit: 10, offset: 20, hasMore: false,
    } };
  });
  const { getFirmwareAgeSingle, getFleetRevisions } = load('fms/devices');
  const age = await getFirmwareAgeSingle(' eap101 ', ' old ');
  assert.equal(age.status, 'outdated');
  assert.equal(age.ageSeconds, 86400);
  assert.equal(age.latestRevision, 'new');
  assert.equal(age.latestUri, '/new.bin');
  const fleet = await getFleetRevisions('currentList', { limit: 10, offset: 20 });
  assert.equal(fleet.devices[0].revision, 'new');
  assert.equal(fleet.total, 21);
  assert.equal(fleet.hasMore, false);
});

test('metadata edits replace description and notes, while S3 sync sends the legacy update flag', async () => {
  const requests = [];
  const respond = ({ method, url, data }) => {
    requests.push({ method, url, data });
    return { data: { id: 'edited', description: '' } };
  };
  const mangoCatalog = loadFms('mango-fms', respond)('fms/catalog');
  await mangoCatalog.updateFirmwareMetadata({ id: 'edited', description: '', notes: [] });
  const legacyCatalog = loadFms('owfms', respond)('fms/catalog');
  await legacyCatalog.syncS3Catalog();
  assert.deepEqual(requests, [
    { method: 'put', url: 'firmware/edited', data: '{"description":"","notes":[]}' },
    { method: 'put', url: 'firmwares?update=true', data: undefined },
  ]);
});

test('an accepted S3 sync refreshes the catalog only after the legacy update timestamp changes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const calls = [];
  let complete = false;
  let observeCompletion;
  let mutation;
  const polling = [];
  const load = loadFms('owfms', ({ method, url }) => {
    calls.push([method, url]);
    if (url === 'firmwares?updateTimeOnly=true') {
      polling.shift()?.();
      return { data: { lastUpdateTime: complete ? 1735000001 : 1735000000 } };
    }
    return { data: {} };
  }, {
    useQueryClient: () => client,
    useMutation: (options) => {
      mutation ??= new MutationObserver(client, options);
      return mutation.getCurrentResult();
    },
    useQuery: (options) => {
      observeCompletion ??= new QueryObserver(client, options);
      observeCompletion.setOptions(options);
      return observeCompletion.getCurrentResult();
    },
  });
  const key = ['available-firmware', 'page'];
  client.setQueryData(key, { items: [] });
  t.after(() => client.clear());

  const { useSyncS3Catalog } = load('fms/catalog');
  useSyncS3Catalog();
  await mutation.mutate();
  const accepted = useSyncS3Catalog();
  assert.equal(accepted.isSuccess, true);
  assert.equal(accepted.catalogUpdated, undefined);
  assert.deepEqual(calls, [
    ['get', 'firmwares?updateTimeOnly=true'],
    ['put', 'firmwares?update=true'],
  ]);
  assert.equal(client.getQueryState(key).isInvalidated, false);

  const unsubscribe = observeCompletion.subscribe(() => {});
  try {
    const firstPoll = new Promise((resolve) => polling.push(resolve));
    t.mock.timers.tick(2_000);
    await firstPoll;
    await new Promise(setImmediate);
    assert.equal(client.getQueryState(key).isInvalidated, false);

    complete = true;
    const secondPoll = new Promise((resolve) => polling.push(resolve));
    t.mock.timers.tick(2_000);
    await secondPoll;
    await observeCompletion.refetch({ cancelRefetch: false });
    assert.equal(useSyncS3Catalog().catalogUpdated, true);
    assert.equal(client.getQueryState(key).isInvalidated, true);
  } finally {
    unsubscribe();
  }
});

test('firmware upgrade dispatch uses MDU and preserves the gateway command body', async () => {
  const load = loadFms('mango-fms', () => assert.fail('Do not send upgrades to FMS'));
  const { axiosMdu } = load('client');
  axiosMdu.defaults.headers.common.Authorization = 'Bearer test-token';
  axiosMdu.defaults.adapter = async (config) => {
    assert.equal(config.method, 'post');
    assert.equal(config.url, 'devices/001122aabbcc/upgrade');
    assert.deepEqual(JSON.parse(config.data), {
      serialNumber: '001122aabbcc', when: 0, keepRedirector: false, uri: '/firmware.bin',
    });
    return { status: 200, data: { UUID: 17 }, headers: {}, config };
  };
  const reply = await load('fms/devices').dispatchDeviceFirmwareUpgrade({
    serialNumber: '00:11:22:AA:BB:CC', keepRedirector: false, uri: '/firmware.bin',
  });
  assert.deepEqual(reply, { UUID: 17 });
});

test('inventory hook exposes bootstrap pending and recovers without changing filters', async () => {
  let isReady = false;
  let query;
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const load = loadFms('mango-fms', ({ params }) => {
    assert.deepEqual(params, { registered: false });
    return isReady
      ? { data: { devices: [], limit: 100, nextCursor: '', hasMore: false } }
      : { status: 503 };
  }, {
    useQuery: (options) => {
      query = options;
      return new QueryObserver(client, options);
    },
  });
  try {
    const observer = load('fms/devices').useFmsInventoryDevices({ registered: false });
    const initial = await observer.refetch();
    assert.equal(initial.isError, true);
    assert.equal(load('fms/errors').isFmsBootstrapPendingError(initial.error), true);
    const cacheEntry = client.getQueryCache().find({ queryKey: query.queryKey });
    assert.ok(query.refetchInterval(cacheEntry) > 0);
    isReady = true;
    const next = await observer.refetch();
    assert.deepEqual(next.data.devices, []);
    assert.equal(query.refetchInterval(cacheEntry), false);
  } finally {
    client.clear();
  }
});

test('firmware age skips retries on authorization failures and keeps bootstrap recovery', async () => {
  let status = 403;
  let requests = 0;
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retryDelay: 0 } } });
  const load = loadFms('mango-fms', ({ url }) => {
    assert.equal(url, 'firmwareAge');
    requests++;
    return { status, data: status === 200 ? { ages: [] } : undefined };
  }, { useQuery: (options) => new QueryObserver(client, options) });

  try {
    const observer = load('fms/devices').useFleetFirmwareAge(['aabbccddeeff']);
    const query = observer.getCurrentQuery();
    const result = await observer.refetch();
    assert.equal(result.error?.response?.status, 403);
    assert.equal(requests, 1);
    assert.equal(observer.options.refetchInterval(query), false);
    const unauthorized = new AxiosError('Unauthorized', undefined, undefined, undefined, { status: 401 });
    assert.equal(observer.options.retry(0, unauthorized), false);

    status = 503;
    const pending = await observer.refetch();
    assert.equal(pending.error?.response?.status, 503);
    assert.equal(requests, 2);
    assert.equal(observer.options.refetchInterval(query), 5_000);

    status = 200;
    assert.equal((await observer.refetch()).isSuccess, true);
    assert.equal(observer.options.refetchInterval(query), false);
  } finally {
    client.clear();
  }
});

test('successful metadata mutation invalidates the catalog page and detail observed by hooks', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const load = loadFms('mango-fms', ({ method, url }) => {
    const firmware = { id: 'one', deviceType: 'eap101', revision: '1.0', uri: '/one.bin' };
    return { data: method === 'get' && url === 'firmwares' ? { firmwares: [firmware] } : firmware };
  }, {
    useQuery: (options) => new QueryObserver(client, options),
    useQueryClient: () => client,
    useMutation: (options) => client.getMutationCache().build(client, options),
  });
  try {
    const catalog = load('fms/catalog');
    const page = catalog.useGetFirmwaresPage();
    const detail = catalog.useGetFirmwareById('one');
    await page.refetch();
    await detail.refetch();
    await catalog.useUpdateFirmwareMetadata().execute({ id: 'one', description: 'new', notes: [] });
    assert.equal(page.getCurrentQuery().state.isInvalidated, true);
    assert.equal(detail.getCurrentQuery().state.isInvalidated, true);
  } finally {
    client.clear();
  }
});

test('legacy available-firmware lookup finishes pagination and propagates failed pages', async () => {
  const offsets = [];
  let fail = false;
  const load = loadFms('owfms', ({ url }) => {
    const [path, query] = url.split('?');
    const parameters = new URLSearchParams(query);
    assert.equal(path, 'firmwares');
    assert.equal(parameters.get('deviceType'), 'edgecore_eap101');
    const offset = Number(parameters.get('offset'));
    offsets.push(offset);
    if (offset === 500 && fail) return { status: 503 };
    const length = offset === 0 ? 500 : 3;
    const firmwares = Array.from({ length }, (_, i) => ({ id: String(offset + i) }));
    return { data: { firmwares } };
  });
  const { getAvailableFirmwares } = load('fms/catalog');
  const result = await getAvailableFirmwares(' edgecore_eap101 ');
  assert.deepEqual(offsets, [0, 500]);
  assert.equal(result.length, 503);
  assert.equal(result[502].id, '502');
  fail = true;
  await assert.rejects(getAvailableFirmwares('edgecore_eap101'), { status: 503 });
});

test('S3 catalog sync falls back to catalog invalidation when initial timestamp fails or confirmation times out', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  t.after(() => client.clear());

  let failInitialTimestamp = true;
  let observeCompletion;
  let mutation;
  const polling = [];
  const load = loadFms('owfms', ({ method, url }) => {
    if (method === 'get' && url === 'firmwares?updateTimeOnly=true') {
      polling.shift()?.();
      if (failInitialTimestamp) return { status: 503 };
      return { data: { lastUpdateTime: 100 } };
    }
    if (method === 'put' && url === 'firmwares?update=true') return { data: {} };
    throw new Error(`Unexpected request: ${method} ${url}`);
  }, {
    useQueryClient: () => client,
    useMutation: (options) => {
      mutation ??= new MutationObserver(client, options);
      return mutation.getCurrentResult();
    },
    useQuery: (options) => {
      observeCompletion ??= new QueryObserver(client, options);
      observeCompletion.setOptions(options);
      return observeCompletion.getCurrentResult();
    },
  });

  const key = ['available-firmware', 'page'];
  client.setQueryData(key, { items: [] });

  const { useSyncS3Catalog } = load('fms/catalog');
  useSyncS3Catalog();
  await mutation.mutate();
  const missingInitial = useSyncS3Catalog();
  assert.equal(missingInitial.isSuccess, true);
  assert.equal(missingInitial.catalogUpdated, false);
  assert.equal(client.getQueryState(key).isInvalidated, true);

  // Reset invalidation and test confirmation timeout
  client.setQueryData(key, { items: [] });
  assert.equal(client.getQueryState(key).isInvalidated, false);
  failInitialTimestamp = false;
  await mutation.mutate();
  useSyncS3Catalog();
  const unsubscribe = observeCompletion.subscribe(() => {});
  try {
    await new Promise(setImmediate);
    for (let i = 0; i < 30; i += 1) {
      t.mock.timers.tick(2_000);
      await Promise.resolve();
      await new Promise(setImmediate);
    }
    assert.equal(useSyncS3Catalog().catalogUpdated, false);
    assert.equal(client.getQueryState(key).isInvalidated, true);
  } finally {
    unsubscribe();
  }
});

test('fleet revisions hook exposes bootstrap pending and recovers automatically', async () => {
  let isReady = false;
  let query;
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const load = loadFms('mango-fms', () => (
    isReady
      ? { data: { devices: [{ serialNumber: '001122aabbcc', revision: 'r1', upgraded: 1735000000 }], total: 1, limit: 25, offset: 0, hasMore: false } }
      : { status: 503 }
  ), {
    useQuery: (options) => {
      query = options;
      return new QueryObserver(client, options);
    },
  });
  try {
    const observer = load('fms/devices').useFleetRevisions('currentList', { limit: 25, offset: 0 });
    const initial = await observer.refetch();
    assert.equal(initial.isError, true);
    assert.equal(load('fms/errors').isFmsBootstrapPendingError(initial.error), true);
    const cacheEntry = client.getQueryCache().find({ queryKey: query.queryKey });
    assert.ok(query.refetchInterval(cacheEntry) > 0);
    isReady = true;
    const next = await observer.refetch();
    assert.equal(next.data.devices.length, 1);
    assert.equal(query.refetchInterval(cacheEntry), false);
  } finally {
    client.clear();
  }
});

test('uploading a newer firmware invalidates firmware-age and device-report queries', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const load = loadFms('mango-fms', ({ method }) => (
    method === 'post' ? { data: { id: 'fw-new', deviceType: 'eap101', revision: '2.0' } } : { data: {} }
  ), {
    useQueryClient: () => client,
    useMutation: (options) => client.getMutationCache().build(client, options),
  });
  try {
    const ageKey = ['fms', 'firmware-age', 'fleet', ['001122aabbcc']];
    const reportKey = ['fms', 'device-report'];
    client.setQueryData(ageKey, { '001122aabbcc': { status: 'latest', ageKnown: true } });
    client.setQueryData(reportKey, { numberOfDevices: 1 });
    await load('fms/catalog').useUploadFirmware().execute({ deviceType: 'eap101', revision: '2.0' });
    assert.equal(client.getQueryState(ageKey).isInvalidated, true);
    assert.equal(client.getQueryState(reportKey).isInvalidated, true);
  } finally {
    client.clear();
  }
});

test('legacy RC pagination scans in large batches and reuses cached cursor across pages', async () => {
  const requests = [];
  const totalRecords = 1200;
  const load = loadFms('owfms', ({ params }) => {
    requests.push({ limit: params.limit, offset: params.offset });
    const batch = [];
    for (let i = params.offset; i < Math.min(totalRecords, params.offset + params.limit); i += 1) {
      // Sparse RCs: every 30th record is an RC (40 RCs total across 1200 records)
      const isRc = i % 30 === 0;
      batch.push({
        id: `fw-${i}`,
        deviceType: 'eap101',
        revision: isRc ? `openwrt/TIP-v${i}` : `openwrt/rel-${i}`,
        platform: 'ap',
      });
    }
    return { data: { firmwares: batch } };
  });

  const { getFirmwaresPage } = load('fms/catalog');
  const page1 = await getFirmwaresPage({ rcOnly: true, limit: 25, offset: 0 });
  assert.equal(page1.items.length, 25);
  assert.equal(page1.hasMore, true);
  assert.deepEqual(requests, [
    { limit: 500, offset: 0 },
    { limit: 500, offset: 500 },
  ]);

  const page2 = await getFirmwaresPage({ rcOnly: true, limit: 25, offset: 25 });
  assert.equal(page2.items.length, 15);
  assert.equal(page2.hasMore, false);
  // Resumed from offset 1000 without restarting from offset 0
  assert.deepEqual(requests, [
    { limit: 500, offset: 0 },
    { limit: 500, offset: 500 },
    { limit: 500, offset: 1000 },
  ]);
});
