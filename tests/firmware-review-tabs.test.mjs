import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { AxiosError } from 'axios';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createSourceLoader } from './load-api-module.mjs';

const require = createRequire(import.meta.url);
const { ChakraProvider } = require('@chakra-ui/react');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const { MemoryRouter } = require('react-router-dom');

const stripStyleElements = (markup) => {
  let out = '';
  let inStyle = false;
  for (let i = 0; i < markup.length; i += 1) {
    if (markup[i] === '<') {
      const close = markup.indexOf('>', i);
      if (close === -1) break;
      const tag = markup.slice(i + 1, close).trim().toLowerCase();
      if (tag === 'style' || tag.startsWith('style ') || tag.startsWith('style\t')) {
        inStyle = true;
      } else if (tag === '/style') {
        inStyle = false;
      } else if (!inStyle) {
        out += markup.slice(i, close + 1);
      }
      i = close;
    } else if (!inStyle) {
      out += markup[i];
    }
  }
  return out;
};

function setup(t, flavor, url, respond, respondProv) {
  const load = createSourceLoader({ runtimeEnv: {
    VITE_FMS_FLAVOR: flavor,
    VITE_UCENTRALFMS_URL: 'https://fms.example.test',
    ...(respondProv && { VITE_UCENTRALPROV_URL: 'https://prov.example.test' }),
  } });
  const { axiosFms, axiosProv } = load('api/client');
  const mockApi = (client, respondWith) => {
    client.defaults.headers.common.Authorization = 'Bearer test-token';
    client.defaults.adapter = async (config) => {
      const { data, status = 200, headers = {} } = respondWith(config, new URL(client.getUri(config)));
      const response = { config, data, status, headers };
      if (status >= 400) throw new AxiosError(`Status ${status}`, undefined, config, undefined, response);
      return response;
    };
  };
  mockApi(axiosFms, respond);
  if (respondProv) mockApi(axiosProv, respondProv);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, gcTime: Infinity } } });
  t.after(() => client.clear());
  const { system } = load('theme');
  const { FirmwarePage } = load('pages/Firmware/FirmwarePage');
  const render = () => stripStyleElements(renderToStaticMarkup(
    h(ChakraProvider, { value: system }, h(QueryClientProvider, { client },
      h(MemoryRouter, { initialEntries: [url] }, h(FirmwarePage)))),
  ));
  const loadQueries = async () => {
    render();
    await Promise.allSettled(client.getQueryCache().getAll()
      .filter((query) => query.state.status === 'pending' && query.options.enabled !== false)
      .map((query) => query.fetch()));
  };
  return { client, render, loadQueries };
}

test('Firmware Report opens from a Mango FMS deep link and shows the fleet counts', async (t) => {
  const requests = [];
  const { render, loadQueries } = setup(t, 'mango-fms', '/firmware?tab=report', ({ url, headers }) => {
    requests.push({ url, authorization: headers.get('Authorization') });
    return { data: {
      snapshot: 1735000000,
      numberOfDevices: 5,
      numberOfRegisteredDevices: 4,
      numberOfUnregisteredDevices: 1,
      numberOfRegisteredDevicesNeverConnected: 0,
      venues: [{ tag: 'unassigned', value: 2 }, { tag: 'venue-east', value: 3 }],
      platforms: [{ tag: 'ap', value: 3 }, { tag: 'olg', value: 1 }, { tag: 'unknown', value: 1 }],
      usingLatest: [{ tag: 'r3', value: 2 }],
      unknownFirmwares: [{ tag: 'r1-mystery', value: 1 }],
      status: [{ tag: 'not connected', value: 2 }, { tag: 'connected', value: 3 }],
    } };
  });
  await loadQueries();

  const markup = render();
  assert.match(markup, /<button[^>]*aria-selected="true"[^>]*>Firmware Report<\/button>/);
  assert.deepEqual(requests, [{ url: 'deviceReport', authorization: 'Bearer test-token' }]);
  assert.match(markup, /Registered<\/dt><dd[^>]*>4</);
  assert.match(markup, /Unregistered<\/dt><dd[^>]*>1</);
  assert.match(markup, /Awaiting First Connection<\/dt><dd[^>]*>0</);
  assert.match(markup, /Connected Devices<\/dt><dd[^>]*>3</);
  assert.match(markup, /Known Non-Latest Firmware/);
  assert.doesNotMatch(markup, /Cataloged builds eligible for upgrade/);
  assert.match(markup, /<table[^>]+aria-label="Venues"[^]*?>Unassigned<\/span>/);
  assert.match(markup, /<table[^>]+aria-label="Platforms"[^]*?>OLG<\/span>/);
});

test('Firmware Report retries during Mango FMS bootstrap and renders results after readiness', async (t) => {
  let inventoryReady = false;
  const { client, render, loadQueries } = setup(t, 'mango-fms', '/firmware?tab=report', () => inventoryReady
    ? { data: { snapshot: 1735000000, numberOfDevices: 0 } }
    : { status: 503, data: { code: 'INVENTORY_BOOTSTRAP_PENDING' } });
  await loadQueries();

  assert.match(render(), /Initial FMS inventory bootstrap in progress/);
  assert.doesNotMatch(render(), /Could not load the firmware report/);
  const query = client.getQueryCache().find({ queryKey: ['fms', 'device-report'] });
  assert.equal(query.options.refetchInterval(query), 5_000);

  inventoryReady = true;
  await query.fetch();
  assert.match(render(), /Total Devices<\/dt><dd[^>]*>0</);
  assert.doesNotMatch(render(), /bootstrap in progress|Known Non-Latest Firmware: 100%/);
  assert.equal(query.options.refetchInterval(query), false);
});

test('Firmware Report gives a bounded retry on overload without starting bootstrap polling', async (t) => {
  let requests = 0;
  const { client, render, loadQueries } = setup(t, 'mango-fms', '/firmware?tab=report', () => {
    requests++;
    return { status: 429, headers: { 'retry-after': '0' }, data: { code: 'DEVICE_REPORT_BUSY' } };
  });
  await loadQueries();

  assert.equal(requests, 2);
  assert.match(render(), /The firmware report is busy/);
  const query = client.getQueryCache().find({ queryKey: ['fms', 'device-report'] });
  assert.equal(query.options.refetchInterval(query), false);
  query.state.error.response.headers['retry-after'] = '7';
  assert.equal(query.options.retryDelay(0, query.state.error), 7_000);
});

test('Firmware Report distinguishes other 503 responses from bootstrap', async (t) => {
  for (const [flavor, code, message, retries] of [
    ['mango-fms', 'DATABASE_UNAVAILABLE', /Mango FMS is temporarily unavailable/, true],
    ['mango-fms', 'INVENTORY_UNAVAILABLE', /Firmware inventory is unavailable/, false],
    ['mango-fms', 'DEVICE_REPORT_TIMEOUT', /The firmware report timed out/, true],
    ['mango-fms', undefined, /Mango FMS is temporarily unavailable/, true],
    ['owfms', undefined, /Could not load the firmware report/, true],
  ]) {
    const { client, render } = setup(t, flavor, '/firmware?tab=report', () => ({
      status: 503,
      data: { code, ErrorDescription: 'Unavailable' },
    }));
    render();
    const query = client.getQueryCache().find({ queryKey: ['fms', 'device-report'] });
    await assert.rejects(query.fetch({ ...query.options, retryDelay: 0 }));
    assert.match(render(), message);
    assert.doesNotMatch(render(), /bootstrap in progress/);
    assert.equal(query.options.refetchInterval(query), false);
    assert.equal(query.options.retry(0, query.state.error), retries);
    assert.equal(query.options.retry(2, query.state.error), false);
  }
});

test('Firmware Report shows Venue names, distinguishes duplicates, and keeps unresolved IDs', async (t) => {
  const lookups = [];
  const { render, loadQueries } = setup(t, 'mango-fms', '/firmware?tab=report', () => ({
    data: {
      snapshot: 1735000000,
      numberOfDevices: 11,
      venues: [
        { tag: 'venue-lounge', value: 5 },
        { tag: 'venue-east', value: 1 },
        { tag: 'venue-west', value: 1 },
        { tag: 'venue-missing', value: 3 },
        { tag: 'unassigned', value: 1 },
      ],
    },
  }), ({ url }) => {
    lookups.push(url);
    if (url === 'venue') {
      return { data: { venues: [
        { id: 'venue-lounge', name: 'Guest Lounge', entity: 'east' },
        { id: 'venue-east', name: 'Main Lobby', entity: 'east' },
        { id: 'venue-west', name: 'Main Lobby', entity: 'west' },
      ] } };
    }
    assert.equal(url, 'entity');
    return { data: { entities: [
      { id: 'east', name: 'Riverside Hotel' },
      { id: 'west', name: 'Airport Hotel' },
    ] } };
  });
  await loadQueries();
  await loadQueries();
  await loadQueries();

  const table = render().match(/<table[^>]+aria-label="Venues"[^]*?<\/table>/)?.[0];
  assert.ok(table);
  assert.match(table, />Guest Lounge · Riverside Hotel<\/span>/);
  assert.match(table, /title="Riverside Hotel \/ Guest Lounge \(venue-lounge\)"/);
  assert.match(table, />Main Lobby · Riverside Hotel<\/span>/);
  assert.match(table, />Main Lobby · Airport Hotel<\/span>/);
  assert.match(table, />venue-missing<\/span>[^]*?>3<\/td>/);
  assert.match(table, />Unassigned<\/span>/);
  assert.doesNotMatch(table, />venue-(lounge|east|west)<\/span>/);
  assert.deepEqual(lookups, ['venue', 'entity']);
});

test('Firmware Report explains when an older Mango FMS backend returns 404', async (t) => {
  const { client, render, loadQueries } = setup(t, 'mango-fms', '/firmware?tab=report', () => ({
    status: 404,
    data: {},
  }));
  await loadQueries();

  assert.match(render(), /Firmware Report is unavailable on this version of Mango FMS/);
  const query = client.getQueryCache().find({ queryKey: ['fms', 'device-report'] });
  assert.equal(query.options.refetchInterval(query), false);
});

test('Firmware Report summarizes the snapshot and its distributions in owfms', async (t) => {
  {
    const { render, loadQueries } = setup(t, 'owfms', '/firmware?tab=report', ({ url }) => {
      assert.equal(url, 'deviceReport');
      return { data: {
        snapshot: 1735000000,
        numberOfDevices: 12,
        usingLatest: [{ tag: 'ap', value: 2 }, { tag: 'switch', value: 3 }],
        unknownFirmwares: { tagList: [{ tag: 'ap', value: 4 }] },
        revisions: [{ tag: 'fixture-r1', value: 7 }],
        deviceTypes: [{ tag: 'fixture_ap', value: 9 }],
        status: [{ tag: 'connected', value: 6 }],
        ouis: [{ tag: '01:02:03', value: 10 }],
        endPoints: [{ tag: 'wss://gateway.example.test', value: 11 }],
      } };
    });
    await loadQueries();

    const markup = render();
    assert.match(markup, /<time[^>]*datetime="2024-12-24T00:26:40\.000Z"/i);
    assert.match(markup, /Total Devices<\/dt><dd[^>]*>12</);
    assert.match(markup, /Using Latest Firmware<\/dt><dd[^>]*>5</);
    assert.match(markup, /Unknown Firmware<\/dt><dd[^>]*>4</);
    assert.doesNotMatch(markup, /Registered Devices|Awaiting First Connection|aria-label="(Venues|Platforms)"/);
    for (const [label, tag, count] of [
      ['Revisions', 'fixture-r1', 7],
      ['Device Types', 'fixture_ap', 9],
      ['Status', 'Connected', 6],
      ['OUIs', '01:02:03', 10],
      ['Endpoints', 'wss://gateway.example.test', 11],
    ]) {
      const table = markup.match(new RegExp(`<table[^>]+aria-label="${label}"[^]*?</table>`))?.[0];
      assert.ok(table?.includes(`>${tag}</span>`));
      assert.ok(table?.includes(`>${count}</td>`));
    }
  }
});

test('Fleet Revisions starts with the current list and links to the device Firmware tab', async (t) => {
  const requests = [];
  const { render, loadQueries } = setup(t, 'mango-fms', '/firmware?tab=revisions', ({ url, params }) => {
    requests.push({ url, params });
    return { data: {
      devices: [{ serialNumber: '001122aabbcc', revision: 'fixture-r1', upgraded: 1735000000 }],
      offset: 0, limit: 25, total: 30, hasMore: true,
    } };
  });
  await loadQueries();

  const markup = render();
  assert.match(markup, /Current Device Revisions/);
  assert.match(markup, /Unknown Revisions/);
  assert.match(markup, /href="\/devices\?serial=001122aabbcc&amp;tab=firmware"[^>]*>001122aabbcc<\/a>/);
  assert.match(markup, />fixture-r1<\/td>/);
  assert.match(markup, /Page 1 of 2/);
  assert.match(markup, /<button[^>]*disabled=""[^>]*>Previous<\/button>/);
  assert.match(markup, /<button(?:(?!disabled)[^>])*>Next<\/button>/);
  assert.deepEqual(requests, [{
    url: 'revisionHistory/000000000000', params: { currentList: true, limit: 25, offset: 0 },
  }]);
});

test('Inventory Health shows an automatic retry notice for bootstrap and clears it after recovery', async (t) => {
  let ready = false;
  const requests = [];
  const { client, render, loadQueries } = setup(t, 'mango-fms', '/firmware?tab=inventory', ({ url }, requestUrl) => {
    if (url === 'firmwares?deviceSet=true') {
      return { data: { deviceTypes: [], deviceClasses: [], deviceTypesByClass: {} } };
    }
    requests.push(requestUrl.pathname + requestUrl.search);
    return ready ? { data: { devices: [], hasMore: false, limit: 25 } } : { status: 503 };
  });
  await loadQueries();

  const pending = render();
  assert.match(pending, /role="status"[^]*?>Initial FMS inventory bootstrap in progress — retrying automatically…/);
  assert.doesNotMatch(pending, /role="alert"/);
  assert.equal(requests.length, 1);
  const request = new URL(requests[0], 'https://fms.example.test');
  assert.equal(request.pathname, '/api/v1/devices');
  assert.deepEqual(Object.fromEntries(request.searchParams), { limit: '25', registered: 'true' });

  ready = true;
  await client.refetchQueries({ predicate: ({ state }) => state.status === 'error' });
  assert.doesNotMatch(render(), /bootstrap in progress/);
  assert.match(render(), /No devices match these filters/);
  assert.equal(requests.length, 2);
});

test('Inventory Health links registered devices and offers upload for a Device Type without firmware', async (t) => {
  const { render, loadQueries } = setup(t, 'mango-fms', '/firmware?tab=inventory', ({ url }) => {
    if (url === 'firmwares?deviceSet=true') {
      return { data: {
        deviceTypes: ['fixture_switch'],
        deviceClasses: ['switch'],
        deviceTypesByClass: { switch: ['fixture_switch'] },
        missingDeviceSet: { deviceTypes: ['fixture_ap'], deviceClasses: ['ap'], deviceTypesByClass: { ap: ['fixture_ap'] } },
      } };
    }
    assert.equal(url, 'devices');
    return { data: {
      devices: [{
        serialNumber: '001122aabbcc', deviceType: 'fixture_ap', registered: true, platform: 'ap',
        lastUpdate: 1735000000, status: 'connected', missingFields: ['firmware'],
      }, {
        serialNumber: '001122aabbee', deviceType: 'fixture_switch', registered: true, platform: 'switch',
        currFirmwareVersion: 'fixture-r1', lastUpdate: 1735000000, status: 'disconnected', missingFields: [],
      }],
      nextCursor: 'opaque-next', limit: 25, hasMore: true,
    } };
  });
  await loadQueries();

  const markup = render();
  for (const label of ['Registration', 'Missing Field', 'Platform', 'Status', 'Device Type']) {
    assert.ok(markup.includes(`>${label}</label>`), `Missing filter label ${label}`);
  }
  assert.match(markup, /<label[^>]*>(?:(?!<\/label>)[^])*type="checkbox"(?:(?!<\/label>)[^])*>Incomplete Metadata</);
  assert.match(markup, /href="\/devices\?serial=001122aabbcc"[^>]*>001122aabbcc<\/a>/);
  const missingRow = markup.match(/<tr[^>]*>(?:(?!<\/tr>)[^])*001122aabbcc<\/a>[^]*?<\/tr>/)?.[0];
  assert.ok(missingRow?.includes('>Firmware</span>'));
  assert.ok(missingRow?.includes('>Upload Firmware</button>'));
  assert.match(markup, />fixture-r1<\/td>/);
  assert.equal(markup.match(/>Upload Firmware<\/button>/g)?.length, 1);
  assert.match(markup, /<button[^>]*disabled=""[^>]*>Previous<\/button>/);
  assert.match(markup, /<button(?:(?!disabled)[^>])*>Next<\/button>/);
});

test('Inventory Health can filter by an exact Device Type absent from the catalog', () => {
  const catalogType = 'fixture_catalog_ap';
  const customType = 'Fixture_Unregistered-Only';
  const filters = [];
  const hooks = {
    useMemo: (factory) => factory(),
    useState: (initial) => {
      const index = hooks.index++;
      const state = hooks.state;
      if (!(index in state)) state[index] = initial;
      return [state[index], (next) => {
        state[index] = typeof next === 'function' ? next(state[index]) : next;
      }];
    },
  };
  function renderComponent(Component, props, state) {
    hooks.state = state;
    hooks.index = 0;
    return Component(props);
  }
  function find(node, type) {
    if (node?.type === type) return node;
    const children = node?.props?.children;
    return (Array.isArray(children) ? children.flat(Infinity) : [children])
      .filter(Boolean).map((child) => find(child, type)).find(Boolean);
  }
  const load = createSourceLoader({ moduleOverrides: {
    react: hooks,
    '@tanstack/react-query': { useQuery: ({ queryKey }) => {
      if (queryKey[0] === 'firmware-device-catalog') {
        return { data: { deviceTypes: [catalogType], missingDeviceTypes: new Set() } };
      }
      filters.push(queryKey.at(-1));
      return {};
    } },
  } });
  const { InventoryHealthTab } = load('pages/Firmware/InventoryHealthTab');
  const { DeviceTypeFilter } = load('pages/Firmware/DeviceTypeFilter');
  const inventoryState = [];
  const filterState = [];
  const renderInventory = () => renderComponent(InventoryHealthTab, {}, inventoryState);
  const renderFilter = () => renderComponent(
    DeviceTypeFilter, find(renderInventory(), DeviceTypeFilter).props, filterState,
  );

  let combobox = renderFilter();
  assert.deepEqual(combobox.props.collection.items, [catalogType]);
  combobox.props.onInputValueChange({ inputValue: ` ${customType} `, reason: 'input-change' });
  combobox = renderFilter();
  assert.deepEqual(combobox.props.collection.items, [customType]);
  combobox.props.onValueChange({ value: [customType] });
  renderInventory();
  assert.equal(filters.at(-1).deviceType, customType);
  assert.equal(renderFilter().props.inputValue, customType);
});

test('Firmware Report avoids labeling uncataloged device types as confirmed outdated on legacy OWFMS', async (t) => {
  const { render, loadQueries } = setup(t, 'owfms', '/firmware?tab=report', (config, url) => {
    if (url.pathname.endsWith('/firmwares') && url.searchParams.get('deviceSet') === 'true') {
      return { data: { deviceTypes: ['cataloged_ap'], deviceClasses: ['ap'], deviceTypesByClass: { ap: ['cataloged_ap'] } } };
    }
    if (url.pathname.endsWith('/deviceReport')) {
      return { data: {
        snapshot: 1735000000,
        numberOfDevices: 5,
        usingLatest: [{ tag: 'r2', value: 2 }],
        unknownFirmwares: [{ tag: 'bad', value: 1 }],
        deviceTypes: [{ tag: 'cataloged_ap', value: 3 }, { tag: 'uncataloged_ap', value: 2 }],
        revisions: [{ tag: 'r2', value: 2 }, { tag: 'bad', value: 1 }, { tag: 'custom-1', value: 2 }],
        status: [],
        endPoints: [],
        ouis: [],
        totalSecondsOld: [],
      } };
    }
    return { data: { firmwares: [] } };
  });
  await loadQueries();
  const markup = render();
  assert.match(markup, /Older \/ Unmatched Firmware/);
  assert.doesNotMatch(markup, /Older Known Firmware/);
});

test('Fleet Revisions tab shows bootstrap-pending notice instead of an error on 503', async (t) => {
  const { render, loadQueries } = setup(t, 'mango-fms', '/firmware?tab=revisions', (config, url) => {
    if (url.pathname.endsWith('/firmwares') && url.searchParams.get('deviceSet') === 'true') {
      return { data: { deviceTypes: ['fixture_ap'], deviceClasses: ['ap'], deviceTypesByClass: { ap: ['fixture_ap'] } } };
    }
    if (url.pathname.endsWith('/revisionHistory/000000000000')) {
      return { status: 503, data: { errorCode: 'INVENTORY_BOOTSTRAP_PENDING' } };
    }
    return { data: { firmwares: [] } };
  });
  await loadQueries();
  const markup = render();
  assert.match(markup, /Initial FMS inventory bootstrap in progress/);
  assert.doesNotMatch(markup, /Could not load fleet revisions/);
});

test('Firmware Report balances KPI rows, normalizes statuses, labels missing tags, and formats long revisions', async (t) => {
  const longRev = 'OpenWrt 21.02-SNAPSHOT r16399+120-c67509efd7 / TIP-v2.5.0-36b5478';
  const { render, loadQueries } = setup(t, 'mango-fms', '/firmware?tab=report', () => ({
    data: {
      snapshot: Math.floor(Date.now() / 1_000) - 10,
      numberOfDevices: 3,
      numberOfRegisteredDevices: 3,
      numberOfUnregisteredDevices: 0,
      numberOfRegisteredDevicesNeverConnected: 1,
      usingLatest: [{ tag: 'r1', value: 1 }],
      unknownFirmwares: [{ tag: 'u1', value: 1 }],
      revisions: [
        { tag: longRev, value: 2 },
        { tag: '   ', value: 1 },
      ],
      endPoints: [
        { tag: '', value: 1 },
        { tag: 'wss://gw-1.example.test', value: 2 },
      ],
      status: [
        { tag: 'not connected', value: 1 },
        { tag: 'offline', value: 1 },
        { tag: '   ', value: 1 },
      ],
      deviceTypes: [{ tag: 'ap-1', value: 3 }],
      ouis: [{ tag: '00:11:22', value: 3 }],
    },
  }));
  await loadQueries();
  const markup = render();

  assert.match(markup, /Total Devices<\/dt><dd[^>]*>3</);
  assert.match(markup, /Registered<\/dt><dd[^>]*>3</);
  assert.match(markup, /Unregistered<\/dt><dd[^>]*>0</);
  assert.match(markup, /Awaiting First Connection<\/dt><dd[^>]*>1</);
  assert.match(markup, /Using Latest Firmware<\/dt><dd[^>]*>1</);
  assert.match(markup, /Known Non-Latest Firmware<\/dt><dd[^>]*>1</);
  assert.match(markup, /Unknown Firmware<\/dt><dd[^>]*>1</);
  assert.match(markup, /Connected Devices<\/dt><dd[^>]*>0</);
  assert.match(markup, /Refresh Report \(\d+s\)/);

  const statusTable = markup.match(/<table[^>]+aria-label="Status"[^]*?<\/table>/)?.[0];
  assert.match(statusTable, />Disconnected<\/span>[^]*?>67%<\/p>[^]*?>2<\/td>/);
  assert.match(statusTable, />Unknown<\/span>[^]*?>33%<\/p>[^]*?>1<\/td>/);
  assert.doesNotMatch(statusTable, /not connected|offline/);

  const revTable = markup.match(/<table[^>]+aria-label="Revisions"[^]*?<\/table>/)?.[0];
  assert.match(revTable, new RegExp(`title="${longRev.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>TIP-v2\\.5\\.0-36b5478</span>`));
  assert.match(revTable, />Unknown Revision<\/span>[^]*?>33%<\/p>[^]*?>1<\/td>/);

  const epTable = markup.match(/<table[^>]+aria-label="Endpoints"[^]*?<\/table>/)?.[0];
  assert.match(epTable, />No Gateway Recorded<\/span>[^]*?>33%<\/p>[^]*?>1<\/td>/);
});

test('Firmware Report resolves sub-venue inherited parent paths and bounds large distributions with View All', async (t) => {
  const venueRows = Array.from({ length: 10_000 }, (_, i) => ({
    tag: `venue-${String(i).padStart(5, '0')}`,
    value: i === 9_999 ? 25 : 1,
  }));
  const venues = [
    { id: 'venue-00000', name: 'Main Lobby', entity: 'ent-child' },
    { id: 'venue-00001', name: 'Sub Lobby', entity: '', parent: 'venue-00000' },
  ];
  const entities = [
    { id: 'ent-root', name: 'Acme Corp' },
    { id: 'ent-child', name: 'West Wing', parent: 'ent-root' },
  ];

  const { render, loadQueries } = setup(t, 'mango-fms', '/firmware?tab=report', () => ({
    data: {
      snapshot: 1735000000,
      numberOfDevices: 10_024,
      venues: venueRows,
      revisions: Array.from({ length: 10 }, (_, i) => ({ tag: `rev-${i}`, value: i + 1 })),
      deviceTypes: Array.from({ length: 11 }, (_, i) => ({ tag: `dt-${i}`, value: i + 1 })),
      status: [{ tag: 'connected', value: 10_024 }],
      ouis: [],
      endPoints: [],
      usingLatest: [],
      unknownFirmwares: [],
      totalSecondsOld: [],
    },
  }), ({ url }) => url === 'venue' ? { data: { venues } } : { data: { entities } });
  await loadQueries();
  await loadQueries();
  await loadQueries();

  const markup = render();
  const venuesSection = markup.match(/<table[^>]+aria-label="Venues"[^]*?<\/table>/)?.[0];
  assert.equal((venuesSection.match(/<tr\b/g)?.length ?? 0) - 1, 10);
  assert.match(markup, /10,000 entries/);
  assert.match(markup, /Showing top 10 of 10,000/);

  const revCard = markup.split('aria-label="Revisions"')[1]?.split('aria-label="Device Types"')[0];
  assert.doesNotMatch(revCard, /View All/);
  const dtCard = markup.split('aria-label="Device Types"')[1]?.split('aria-label="Status"')[0];
  assert.match(dtCard, /View All/);

  const loadHelpers = createSourceLoader({ runtimeEnv: { VITE_FMS_FLAVOR: 'mango-fms' } });
  const helpers = loadHelpers('pages/Firmware/firmwareReportHelpers');
  assert.equal(helpers.getRefreshCooldownSeconds(1735000000, undefined, 1735000000 * 1_000 + 61_000), 0);
  assert.equal(helpers.getRefreshCooldownSeconds(1000, undefined, 1000 * 1_000 + 15_000), 45);
  assert.equal(helpers.getRefreshCooldownSeconds(9999999999, undefined, 1_000_000), 60);

  const subVenue = helpers.formatVenueDisplay(
    'venue-00001',
    new Map(venues.map((v) => [v.id, v])),
    new Map(entities.map((e) => [e.id, e])),
  );
  assert.equal(subVenue.label, 'Sub Lobby · Main Lobby');
  assert.equal(subVenue.tooltip, 'Acme Corp / West Wing / Main Lobby / Sub Lobby (venue-00001)');

  const derived1k = helpers.buildDistributionRows({
    kind: 'venues',
    rawRows: [
      ...Array.from({ length: 975 }, (_, i) => ({ tag: `v-${i}`, value: 1 })),
      { tag: 'v-target', value: 25 },
    ],
    totalDevices: 1000,
    barColor: '#2563eb',
  });
  const sorted = helpers.sortDistributionRows(derived1k, 'count', 'desc');
  const filtered = helpers.filterDistributionRows(sorted, 'v-target');
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].pct, 3);
  assert.equal(helpers.clampPageIndex(10, filtered.length, 25), 0);
});
