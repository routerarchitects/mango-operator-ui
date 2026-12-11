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

function setup(t, flavor, url, respond) {
  const load = createSourceLoader({ runtimeEnv: {
    VITE_FMS_FLAVOR: flavor,
    VITE_UCENTRALFMS_URL: 'https://fms.example.test',
  } });
  const { axiosFms } = load('api/client');
  axiosFms.defaults.headers.common.Authorization = 'Bearer test-token';
  axiosFms.defaults.adapter = async (config) => {
    const { data, status = 200 } = respond(config, new URL(axiosFms.getUri(config)));
    const response = { config, data, status, headers: {} };
    if (status >= 400) throw new AxiosError(`Status ${status}`, undefined, config, undefined, response);
    return response;
  };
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

test('Firmware Report tab is hidden in mango-fms mode and falls back to Catalog', async (t) => {
  const requests = [];
  const { render, loadQueries } = setup(t, 'mango-fms', '/firmware?tab=report', ({ url }) => {
    requests.push(url);
    return { data: {} };
  });
  await loadQueries();

  const markup = render();
  assert.doesNotMatch(markup, /Firmware Report/);
  assert.deepEqual(requests.filter((url) => url === 'deviceReport'), []);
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
    for (const [label, tag, count] of [
      ['Revisions', 'fixture-r1', 7],
      ['Device Types', 'fixture_ap', 9],
      ['Status', 'connected', 6],
      ['OUIs', '01:02:03', 10],
      ['Endpoints', 'wss://gateway.example.test', 11],
    ]) {
      const table = markup.match(new RegExp(`<table[^>]+aria-label="${label}"[^]*?</table>`))?.[0];
      assert.ok(table?.includes(`>${tag}</td>`));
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
