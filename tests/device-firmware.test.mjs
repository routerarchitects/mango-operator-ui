import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';
import { AxiosError } from 'axios';
import { createSourceLoader } from './load-api-module.mjs';

const require = createRequire(import.meta.url);
const chakra = require('@chakra-ui/react');
const { ChakraProvider } = chakra;
const { MemoryRouter } = require('react-router-dom');
const { QueryClient, QueryClientProvider, QueryObserver, onlineManager, useQuery } = require('@tanstack/react-query');

const components = 'pages/Devices/components';

function setup(t, flavor, { fms, mdu, configured = true, observeUpgrade = false }) {
  for (const key of ['sessionStorage', 'localStorage']) {
    if (typeof globalThis[key] !== 'undefined') continue;
    globalThis[key] = { getItem: () => null };
    t.after(() => { delete globalThis[key]; });
  }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, retryOnMount: false, gcTime: Infinity, staleTime: 30_000 } },
  });
  let catalogObserver;
  let unsubscribe;
  const upgradeButtons = [];
  if (observeUpgrade) client.mount();
  t.after(() => {
    unsubscribe?.();
    if (observeUpgrade) client.unmount();
    client.clear();
  });
  const load = createSourceLoader({
    runtimeEnv: {
      VITE_FMS_FLAVOR: flavor,
      VITE_UCENTRALFMS_URL: configured ? 'https://fms.example.test' : undefined,
      VITE_MANGO_MDU_URL: 'https://mdu.example.test',
    },
    moduleOverrides: observeUpgrade ? {
      '@tanstack/react-query': {
        // Keep the upgrade query mounted across static renders, like an open dialog in the browser.
        useQuery(options) {
          if (options.queryKey[0] !== 'available-firmware') return useQuery(options);
          if (catalogObserver) {
            catalogObserver.setOptions(options);
          } else {
            catalogObserver = new QueryObserver(client, options);
            unsubscribe = catalogObserver.subscribe(() => {});
          }
          return catalogObserver.getCurrentResult();
        },
      },
      '@chakra-ui/react': {
        ...chakra,
        Button(props) {
          if (props.children === 'Upgrade' || props.children === 'Current Firmware') upgradeButtons.push(props);
          return h(chakra.Button, props);
        },
      },
    } : {},
  });
  const { axiosFms, axiosMdu } = load('api/client');
  const attach = (client, respond, service) => {
    client.defaults.headers.common.Authorization = 'Bearer test-token';
    client.defaults.adapter = async (config) => {
      assert.ok(respond, `Unexpected request to ${service}: ${config.url}`);
      const { status = 200, data } = await respond(config);
      const response = { status, data, headers: {}, config };
      if (status >= 400) throw new AxiosError(`Status ${status}`, undefined, config, undefined, response);
      return response;
    };
  };
  attach(axiosFms, fms, 'FMS');
  attach(axiosMdu, mdu, 'MDU');

  const { system } = load('theme');
  const render = (Component, props) => {
    upgradeButtons.length = 0;
    return renderToStaticMarkup(
      h(QueryClientProvider, { client }, h(ChakraProvider, { value: system }, h(MemoryRouter, null, h(Component, props)))),
    );
  };
  // Server rendering discovers the real component queries. Resolve them through
  // Axios before rendering a second time to observe the loaded UI.
  const loadQueries = async () => {
    await Promise.allSettled(client.getQueryCache().getAll()
      .filter((query) => query.state.status === 'pending' && query.options.enabled !== false)
      .map((query) => query.fetch()));
  };
  return { client, load, loadQueries, render, upgradeButtons };
}

const serials = Array.from({ length: 105 }, (_, i) => i.toString(16).padStart(12, '0'));
const fleetPage = (first, last) => ({
  data: {
    devices: serials.slice(first, last).map((serialNumber) => ({ serialNumber, deviceType: 'edgecore_eap101' })),
    totalCount: serials.length,
    totalPages: 11,
  },
});

for (const flavor of ['mango-fms', 'owfms']) {
  test(`${flavor} fleet renders known and unknown firmware ages with one request for the visible page`, async (t) => {
    const selections = [];
    const { load, loadQueries, render } = setup(t, flavor, {
      mdu: ({ params }) => {
        assert.equal(params.pageIndex, 0);
        assert.equal(params.pageSize, 10);
        return fleetPage(0, 10);
      },
      fms: ({ url, params }) => {
        assert.equal(url, 'firmwareAge');
        const selection = params.select.split(',');
        selections.push(selection);
        const [latest, outdated, unknown] = selection;
        return { data: { ages: [
          { serialNumber: latest, age: 0, latest: true, ...(flavor === 'mango-fms' && { ageKnown: true }) },
          { serialNumber: outdated, age: 86_400, latest: false, revision: 'v3.0', ...(flavor === 'mango-fms' && { ageKnown: true }) },
          { serialNumber: unknown, ...(flavor === 'mango-fms' && { age: 0, latest: false, ageKnown: false }) },
        ] } };
      },
    });
    const { DeviceFleetTable } = load(`${components}/DeviceFleetTable`);
    render(DeviceFleetTable);
    await loadQueries();
    render(DeviceFleetTable);
    await loadQueries();
    const page = render(DeviceFleetTable);
    assert.ok(page.includes('>Firmware Age<'), 'Shows a Firmware Age column');
    assert.doesNotMatch(page, /&lt;&gt;/);
    assert.ok(page.includes('>Latest<'), 'Shows the Latest badge');
    assert.ok(/title="Latest revision: v3\.0"[^>]*>Outdated \(1d\)</.test(page), 'Shows the age and latest revision');
    const unknownRow = page.split(`>${serials[2]}<`)[1]?.split(`>${serials[3]}<`)[0];
    assert.ok(unknownRow?.includes('>Unknown<'), 'Shows an Unknown badge for the missing comparison');
    assert.deepEqual(selections, [serials.slice(0, 10)]);
    assert.ok(selections.every((selection) => selection.length <= 200));
  });
}

for (const flavor of ['mango-fms', 'owfms']) {
  test(`${flavor} upgrade shows release candidates by default and disables the running revision`, async (t) => {
    const running = 'OpenWrt SNAPSHOT / TIP-v4.2.4';
    const candidate = 'OpenWrt SNAPSHOT / TIP-v4.2.5';
    const devRevision = 'Regular-looking unapproved build';
    const firmwares = [
      { revision: running, isRC: true },
      { revision: candidate, isRC: true },
      { revision: devRevision, isRC: false },
    ].map(({ revision, isRC }, i) => ({
      id: String(i),
      deviceType: 'edgecore_eap101',
      revision,
      uri: `https://firmware.example.test/${i}.bin`,
      ...(flavor === 'mango-fms' && { isRC }),
      ...(i === 0 && (flavor === 'mango-fms' ? { platform: 'ap' } : { deviceClass: 'ap' })),
    }));
    const { load, loadQueries, render } = setup(t, flavor, {
      observeUpgrade: true,
      fms: ({ url }) => {
        const request = new URL(url, 'https://fms.example.test/');
        assert.equal(request.pathname, '/firmwares');
        assert.equal(request.searchParams.get('deviceType'), 'edgecore_eap101');
        return { data: { firmwares } };
      },
    });
    const { DeviceFirmwareUpgradeModal } = load(`${components}/DeviceWorkspace/modals/DeviceFirmwareUpgradeModal`);
    const props = {
      isOpen: true,
      onClose: () => {},
      device: {
        serialNumber: serials[1],
        compatible: 'edgecore_eap101',
        firmware: flavor === 'mango-fms' ? running : 'TIP-v4.2.4',
      },
    };
    render(DeviceFirmwareUpgradeModal, props);
    await loadQueries();

    const page = render(DeviceFirmwareUpgradeModal, props);
    const rows = page.match(/<tr\b[^]*?<\/tr>/g);
    assert.ok(rows, page.slice(-1800));
    const currentRow = rows.find((row) => row.includes(running));
    const availableRow = rows.find((row) => row.includes(candidate));
    assert.match(currentRow, /<button[^>]*disabled=""[^>]*>Current Firmware<\/button>/);
    assert.match(currentRow, /title="Device Type"[^>]*>edgecore_eap101<\/span>/);
    assert.match(currentRow, /title="Platform"[^>]*>AP<\/span>/);
    assert.match(currentRow, /title="Release Candidate"[^>]*>RC<\/span>/);
    assert.match(availableRow, />Unknown platform<\/span>/);
    assert.match(availableRow, /<button[^>]*>Upgrade<\/button>/);
    assert.doesNotMatch(availableRow, /<button[^>]*disabled/);
    assert.ok(!page.includes(devRevision));
    assert.match(page, /Keep Redirector Configuration/);
  });
}

test('upgrade revalidates cached catalog entries on reopen and blocks dispatch until verified', async (t) => {
  const model = 'edgecore_eap101';
  const removed = { id: 'old', revision: 'Removed build', uri: 'https://firmware.example.test/old.bin' };
  const available = { id: 'new', revision: 'Available build', uri: 'https://firmware.example.test/new.bin' };
  const catalog = (...entries) => ({ data: {
    firmwares: entries.map((entry) => ({ ...entry, deviceType: model, isRC: true })),
  } });
  let fmsCalls = 0;
  const dispatches = [];
  let response = catalog(removed, available);
  const { client, load, render, upgradeButtons } = setup(t, 'mango-fms', {
    observeUpgrade: true,
    fms: () => { fmsCalls++; return response; },
    mdu: ({ url, data }) => {
      dispatches.push({ url, body: JSON.parse(data) });
      return { data: {} };
    },
  });
  const { DeviceFirmwareUpgradeModal } = load(`${components}/DeviceWorkspace/modals/DeviceFirmwareUpgradeModal`);
  const device = { serialNumber: serials[1], compatible: model, firmware: 'Current build' };
  const draw = (isOpen = true) => render(DeviceFirmwareUpgradeModal, { device, isOpen, onClose() {} });
  const getQuery = () => client.getQueryCache().find({ queryKey: ['available-firmware', model] });
  const checkDispatchBlocked = async () => {
    assert.ok(upgradeButtons.length > 0);
    for (const button of upgradeButtons) {
      assert.equal(button.disabled, true);
      button.onClick();
    }
    await new Promise(setImmediate);
    assert.deepEqual(dispatches, []);
  };

  draw();
  await getQuery().promise;
  assert.equal(fmsCalls, 1);
  draw(false);
  assert.ok(Date.now() - getQuery().state.dataUpdatedAt < 30_000);

  const refresh = Promise.withResolvers();
  response = refresh.promise;
  const cached = draw();
  assert.match(cached, /Removed build/);
  assert.match(cached, /Refreshing firmware catalog/);
  await checkDispatchBlocked();
  assert.equal(fmsCalls, 2);

  refresh.resolve(catalog(available));
  await getQuery().promise;
  const refreshed = draw();
  assert.doesNotMatch(refreshed, /Removed build/);
  assert.match(refreshed, /Available build/);
  assert.equal(upgradeButtons.length, 1);
  assert.equal(upgradeButtons[0].disabled, false);

  draw(false);
  const wasOnline = onlineManager.isOnline();
  t.after(() => onlineManager.setOnline(wasOnline));
  onlineManager.setOnline(false);
  response = { status: 503 };
  assert.match(draw(), /Waiting for a connection/);
  await checkDispatchBlocked();
  assert.equal(fmsCalls, 2);

  onlineManager.setOnline(true);
  await assert.rejects(getQuery().promise, /Status 503/);
  assert.match(draw(), /Failed to Load Firmware Catalog/);
  assert.equal(upgradeButtons.length, 0);
  assert.equal(fmsCalls, 3);

  response = catalog(available);
  await getQuery().fetch();
  draw();
  assert.equal(upgradeButtons[0].disabled, false);
  upgradeButtons[0].onClick();
  await new Promise(setImmediate);
  assert.equal(dispatches.length, 1);
  assert.equal(dispatches[0].body.uri, available.uri);
});

test('owfms upgrade blocks both spaced and compact running revisions without collapsing distinct builds', async (t) => {
  for (const runningCatalogRevision of ['OpenWrt / TIP-v4.2.4', 'OpenWrt/TIP-v4.2.4']) {
    const dispatches = [];
    const firmwares = [
      { id: 'current', deviceType: 'edgecore_eap101', revision: runningCatalogRevision, uri: 'https://firmware.example.test/cur.bin' },
      { id: 'suffix', deviceType: 'edgecore_eap101', revision: 'OpenWrt/TIP-v4.2.4-rc1', uri: 'https://firmware.example.test/rc1.bin' },
      { id: 'next', deviceType: 'edgecore_eap101', revision: 'OpenWrt/TIP-v4.2.5', uri: 'https://firmware.example.test/next.bin' },
    ];
    const { load, loadQueries, render, upgradeButtons } = setup(t, 'owfms', {
      observeUpgrade: true,
      fms: () => ({ data: { firmwares } }),
      mdu: ({ data }) => {
        dispatches.push(JSON.parse(data));
        return { data: {} };
      },
    });
    const { DeviceFirmwareUpgradeModal } = load(`${components}/DeviceWorkspace/modals/DeviceFirmwareUpgradeModal`);
    const props = {
      isOpen: true,
      onClose: () => {},
      device: { serialNumber: serials[1], compatible: 'edgecore_eap101', firmware: 'TIP-v4.2.4' },
    };
    render(DeviceFirmwareUpgradeModal, props);
    await loadQueries();
    const page = render(DeviceFirmwareUpgradeModal, props);
    const rows = page.match(/<tr\b[^]*?<\/tr>/g);
    const currentRow = rows.find((row) => row.includes(runningCatalogRevision));
    const suffixRow = rows.find((row) => row.includes('OpenWrt/TIP-v4.2.4-rc1'));
    const nextRow = rows.find((row) => row.includes('OpenWrt/TIP-v4.2.5'));

    assert.match(currentRow, /<button[^>]*disabled=""[^>]*>Current Firmware<\/button>/);
    assert.doesNotMatch(suffixRow, /<button[^>]*disabled/);
    assert.doesNotMatch(nextRow, /<button[^>]*disabled/);

    const currentBtn = upgradeButtons.find((btn) => btn.children === 'Current Firmware');
    assert.equal(currentBtn.disabled, true);
    currentBtn.onClick();
    await new Promise(setImmediate);
    assert.equal(dispatches.length, 0);

    const nextBtns = upgradeButtons.filter((btn) => btn.children === 'Upgrade');
    assert.equal(nextBtns.length, 2);
    assert.equal(nextBtns.every((btn) => btn.disabled === false), true);
  }
});

test('isMatchingFirmwareRevision keeps exact matching for mango-fms and preserves distinct owfms full builds', (t) => {
  const { load } = setup(t, 'owfms', {});
  const { isMatchingFirmwareRevision } = load('api/fms/catalog');
  assert.equal(isMatchingFirmwareRevision('OpenWrt / TIP-v4.2.4', 'TIP-v4.2.4', true), true);
  assert.equal(isMatchingFirmwareRevision('OpenWrt/TIP-v4.2.4', 'TIP-v4.2.4', true), true);
  assert.equal(isMatchingFirmwareRevision('OpenWrt/TIP-v4.2.4', 'OpenWrt / TIP-v4.2.4', true), true);
  assert.equal(isMatchingFirmwareRevision('OtherOS / TIP-v4.2.4', 'OpenWrt / TIP-v4.2.4', true), false);
  assert.equal(isMatchingFirmwareRevision('OpenWrt/TIP-v4.2.4-r2', 'TIP-v4.2.4', true), false);
  assert.equal(isMatchingFirmwareRevision('OpenWrt/TIP-v4.2.4', 'TIP-v4.2.4', false), false);
  assert.equal(isMatchingFirmwareRevision('OpenWrt / TIP-v4.2.4', 'OpenWrt / TIP-v4.2.4', false), true);
});

test('workspace Firmware shows an empty history and keeps the upgrade action available on mango-fms 404s', async (t) => {
  const serialNumber = serials[1];
  const requests = [];
  const { load, loadQueries, render } = setup(t, 'mango-fms', {
    fms: ({ url, params }) => {
      requests.push(url);
      if (url === 'firmwareAge') {
        assert.deepEqual(params, { select: serialNumber });
        return { data: { ages: [{ serialNumber, age: 3600, latest: false, ageKnown: true, revision: 'v3.1', imageDate: 1736000000 }] } };
      }
      if (url.startsWith('firmwares?')) {
        return { data: { firmwares: [{ id: 'fw-30', deviceType: 'eap101', revision: 'v3.0', imageDate: 1735000000 }] } };
      }
      if (url.startsWith('revisionHistory/')) assert.deepEqual(params, { limit: 25, offset: 0 });
      return { status: 404 };
    },
  });
  const { DeviceFirmwareTab } = load(`${components}/DeviceWorkspace/tabs/FirmwareTab`);
  const props = { device: { serialNumber, deviceType: 'eap101', firmware: 'v3.0' } };
  render(DeviceFirmwareTab, props);
  await loadQueries();
  const page = render(DeviceFirmwareTab, props);
  assert.ok(page.includes('Firmware Status &amp; Age'));
  assert.ok(page.includes('Current firmware date'));
  assert.ok(page.includes('Latest firmware date'));
  assert.ok(!page.includes('Latest build date'));
  assert.ok(page.includes('No firmware transitions recorded'));
  assert.ok(!page.includes('FMS Device Information &amp; Connection'));
  assert.ok(page.includes('>Upgrade Firmware<'));
  assert.ok(page.includes('>v3.0<'));
  assert.ok(page.includes('>v3.1<'));
  assert.ok(page.includes('>Outdated (1h)<'));
  assert.deepEqual(requests.sort(), [
    'firmwareAge',
    'firmwares',
    `revisionHistory/${serialNumber}`,
  ]);
});

test('workspace revision history reports a bootstrap delay and renders transitions after recovery', async (t) => {
  const serialNumber = serials[1];
  let ready = false;
  const { client, load, loadQueries, render } = setup(t, 'mango-fms', {
    fms: ({ url }) => {
      if (url === 'firmwareAge') return { data: { ages: [] } };
      if (url !== `revisionHistory/${serialNumber}`) return { status: 404 };
      if (!ready) return { status: 503 };
      return { data: {
        history: [{
          id: 'transition', upgraded: 1735000000, fromRelease: 'v3.0',
          toRelease: 'v3.1', commandUUID: 'upgrade-command', revisionId: 'latest-build',
        }],
        total: 30, offset: 0, limit: 25, hasMore: true,
      } };
    },
  });
  const { DeviceFirmwareTab } = load(`${components}/DeviceWorkspace/tabs/FirmwareTab`);
  const props = { device: { serialNumber } };
  render(DeviceFirmwareTab, props);
  await loadQueries();
  assert.ok(render(DeviceFirmwareTab, props).includes('Retrying automatically'));

  const history = client.getQueryCache().getAll().find((query) => query.options.refetchInterval?.(query) === 5_000);
  assert.ok(history, 'React Query polls the bootstrap-pending request');
  ready = true;
  await history.fetch();
  const page = render(DeviceFirmwareTab, props);
  assert.ok(!page.includes('Retrying automatically'));
  assert.ok(page.includes('>upgrade-command<'));
  assert.ok(page.includes('>latest-build<'));
  assert.ok(page.includes('>Next<'));
  assert.equal(history.options.refetchInterval(history), false);
});

test('device firmware views stay usable without a configured FMS endpoint', async (t) => {
  let requests = 0;
  const { load, loadQueries, render } = setup(t, 'owfms', {
    configured: false,
    fms: () => { requests++; return { data: {} }; },
  });
  const { DeviceFirmwareTab } = load(`${components}/DeviceWorkspace/tabs/FirmwareTab`);
  const { DeviceFirmwareUpgradeModal } = load(`${components}/DeviceWorkspace/modals/DeviceFirmwareUpgradeModal`);
  const device = { serialNumber: serials[1], deviceType: 'edgecore_eap101' };
  const unavailable = 'Firmware Management Service endpoint is not configured.';
  assert.ok(render(DeviceFirmwareTab, { device }).includes(unavailable));
  assert.ok(render(DeviceFirmwareUpgradeModal, { device, isOpen: true, onClose() {} }).includes(unavailable));
  await loadQueries();
  assert.equal(requests, 0);
});
