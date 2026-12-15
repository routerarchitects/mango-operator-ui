import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ChakraProvider } from '@chakra-ui/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { middlewareMode: true, ws: false },
});
after(() => server.close());

globalThis.window = { _env_: { VITE_FMS_FLAVOR: 'owfms' } };
const { default: theme } = await server.ssrLoadModule('/src/theme/index.ts');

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

const renderFirmwarePage = async (url, firmwares = []) => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(
    ['available-firmware', 'page', { limit: 25, offset: 0 }],
    { items: firmwares, hasMore: false, total: firmwares.length },
  );
  const { FirmwarePage } = await server.ssrLoadModule('/src/pages/Firmware/FirmwarePage.tsx');
  return renderToStaticMarkup(
    createElement(ChakraProvider, { value: theme },
      createElement(QueryClientProvider, { client: queryClient },
        createElement(MemoryRouter, { initialEntries: [url] },
          createElement(FirmwarePage)))),
  );
};

test('Firmware shows discovery retry when the FMS endpoint is unavailable', async () => {
  const markup = await renderFirmwarePage('/firmware');

  assert.match(markup, /Firmware Management Service endpoint is not configured/);
  assert.match(markup, /<button[^>]*>Retry discovery<\/button>/);
  assert.doesNotMatch(markup, /Sync S3 Catalog/);
});

test('Firmware honors supported deep links and falls back to Catalog for a restricted deep link', async () => {
  const { applyDiscoveredEndpoints } = await server.ssrLoadModule('/src/api/endpoints.ts');
  applyDiscoveredEndpoints([{ type: 'owfms', uri: 'https://fms.example' }]);

  window._env_.VITE_FMS_FLAVOR = 'mango-fms';
  const mango = await renderFirmwarePage('/firmware?tab=revisions');
  assert.match(mango, /<button[^>]*aria-selected="true"[^>]*>Fleet Revisions<\/button>/);
  assert.match(mango, /Inventory Health/);
  assert.match(mango, /Firmware Report/);

  window._env_.VITE_FMS_FLAVOR = 'owfms';
  const legacy = await renderFirmwarePage('/firmware?tab=revisions');
  assert.match(legacy, /<button[^>]*aria-selected="true"[^>]*>Catalog<\/button>/);
  assert.match(legacy, /Firmware Report/);
  assert.doesNotMatch(legacy, /Fleet Revisions|Inventory Health/);
});

test('Catalog exposes the legacy sync action and keeps catalog filters in both flavors', async () => {
  const { applyDiscoveredEndpoints } = await server.ssrLoadModule('/src/api/endpoints.ts');
  applyDiscoveredEndpoints([{ type: 'owfms', uri: 'https://fms.example' }]);

  const firmwares = [{ id: 'firmware-1', deviceType: 'fixture_ap', revision: 'fixture-r1', platform: 'ap' }];
  window._env_.VITE_FMS_FLAVOR = 'owfms';
  const legacy = await renderFirmwarePage('/firmware', firmwares);
  assert.match(legacy, /Read-only catalog \(S3-managed\)/);
  assert.match(legacy, /Sync S3 Catalog/);
  assert.match(legacy, /Release Candidates Only/);
  assert.match(legacy, /Search device types/);
  assert.match(legacy, /fixture-r1/);
  assert.doesNotMatch(legacy, /Upload Firmware|Edit Metadata|Delete Firmware|View Details/);

  window._env_.VITE_FMS_FLAVOR = 'mango-fms';
  const mango = await renderFirmwarePage('/firmware?tab=catalog', firmwares);
  assert.doesNotMatch(mango, /Read-only catalog|Sync S3 Catalog|View Details/);
  assert.match(mango, /<button[^>]*>Upload Firmware<\/button>/);
  assert.match(mango, /<button[^>]*aria-label="Edit Metadata for fixture_ap fixture-r1"[^>]*><svg/);
  assert.match(mango, /<button[^>]*aria-label="Delete Firmware for fixture_ap fixture-r1"[^>]*><svg/);
  assert.doesNotMatch(mango, /<button[^>]*>Edit Metadata<\/button>/);
  assert.doesNotMatch(mango, /<button[^>]*>Delete Firmware<\/button>/);
  assert.match(mango, /Release Candidates Only/);
  assert.match(mango, /Search device types/);
});

test('Catalog rows open firmware details on click while action icons stop propagation and highlight metadata', async () => {
  const { applyDiscoveredEndpoints } = await server.ssrLoadModule('/src/api/endpoints.ts');
  applyDiscoveredEndpoints([{ type: 'owfms', uri: 'https://fms.example' }]);
  window._env_.VITE_FMS_FLAVOR = 'mango-fms';

  const firmwares = [{
    id: 'firmware-1',
    deviceType: 'fixture_ap',
    revision: 'fixture-r1',
    platform: 'ap',
    isRC: true,
    latest: true,
  }];
  const markup = stripStyleElements(await renderFirmwarePage('/firmware?tab=catalog', firmwares));
  assert.match(markup, /<tr[^>]*tabindex="0"[^>]*>/);
  assert.match(markup, /<span[^>]*title="fixture-r1"[^>]*>fixture-r1<\/span>/);
  assert.doesNotMatch(markup, /&lt;&gt;/);
  assert.match(markup, />AP<\/span>/);
  assert.match(markup, />Release Candidate<\/span>/);
  assert.match(markup, />Latest<\/span>/);

  const { createSourceLoader } = await import('./load-api-module.mjs');
  const selected = [];
  const load = createSourceLoader({
    runtimeEnv: { VITE_FMS_FLAVOR: 'mango-fms' },
    moduleOverrides: {
      react: {
        useState: (initial) => [initial, () => {}],
      },
      '@/api/fms/catalog': {
        useGetFirmwaresPage: () => ({ data: { items: firmwares, total: 1, hasMore: false } }),
        useMergedDeviceTypeCatalog: () => ({ mergedCatalog: { deviceTypes: ['fixture_ap'], missingDeviceTypes: new Set() }, isLoading: false, failures: [] }),
        useSyncS3Catalog: () => ({ isPending: false, checkingCatalog: false, isError: false, isSuccess: false, mutate: () => {} }),
      },
      '@/stores/firmwareUiStore': {
        useFirmwareUiStore: () => ({
          deviceType: '',
          rcOnly: false,
          pageSize: 25,
          pageIndex: 0,
          selectedFirmwareId: null,
          setDeviceType: () => {},
          setRcOnly: () => {},
          setPageSize: () => {},
          setPageIndex: () => {},
          selectFirmware: (id) => selected.push(id),
        }),
      },
    },
  });
  const { CatalogTab } = load('pages/Firmware/CatalogTab');
  const { getFmsCapabilities } = load('api/fms/capabilities');
  const findAll = (node, predicate, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (predicate(node)) out.push(node);
    const children = node.props?.children;
    for (const child of (Array.isArray(children) ? children.flat(Infinity) : [children])) {
      findAll(child, predicate, out);
    }
    return out;
  };

  const tree = CatalogTab({ capabilities: getFmsCapabilities('mango-fms') });
  const clickableRows = findAll(tree, (node) => typeof node.props?.onClick === 'function' && node.props?.tabIndex === 0);
  assert.equal(clickableRows.length, 1);

  clickableRows[0].props.onClick();
  assert.deepEqual(selected, ['firmware-1']);

  clickableRows[0].props.onKeyDown({
    key: 'Enter',
    target: clickableRows[0],
    currentTarget: clickableRows[0],
    preventDefault: () => {},
  });
  assert.deepEqual(selected, ['firmware-1', 'firmware-1']);

  let stopped = false;
  const actionClickables = findAll(clickableRows[0], (node) => typeof node.props?.onClick === 'function' && node !== clickableRows[0]);
  assert.equal(actionClickables.length, 3);
  actionClickables[0].props.onClick({ stopPropagation: () => { stopped = true; } });
  assert.equal(stopped, true);
  actionClickables[1].props.onClick();
  actionClickables[2].props.onClick();
  assert.deepEqual(selected, ['firmware-1', 'firmware-1']);
});

test('Catalog renders firmware metadata columns and row actions only when mutations are supported', async () => {
  const { applyDiscoveredEndpoints } = await server.ssrLoadModule('/src/api/endpoints.ts');
  applyDiscoveredEndpoints([{ type: 'owfms', uri: 'https://fms.example' }]);

  window._env_.VITE_FMS_FLAVOR = 'owfms';
  const legacyMarkup = await renderFirmwarePage('/firmware?tab=catalog');
  const legacyColumns = [...legacyMarkup.matchAll(/<th\b[^>]*>([^<]+)<\/th>/g)].map((match) => match[1]);
  assert.deepEqual(legacyColumns, [
    'Device Type', 'Platform', 'Revision', 'Release', 'Channel / Latest', 'Image Date', 'Size',
  ]);

  window._env_.VITE_FMS_FLAVOR = 'mango-fms';
  const mangoMarkup = await renderFirmwarePage('/firmware?tab=catalog');
  const mangoColumns = [...mangoMarkup.matchAll(/<th\b[^>]*>([^<]+)<\/th>/g)].map((match) => match[1]);
  assert.deepEqual(mangoColumns, [
    'Device Type', 'Platform', 'Revision', 'Release', 'Channel / Latest', 'Image Date', 'Size', 'Actions',
  ]);
});

test('Changing a catalog filter or page size returns the operator to the first page', async () => {
  const { useFirmwareUiStore } = await server.ssrLoadModule('/src/stores/firmwareUiStore.ts');
  const { setDeviceType, setRcOnly, setPageSize, setPageIndex } = useFirmwareUiStore.getState();

  setPageIndex(2);
  setDeviceType('edgecore_eap101');
  assert.equal(useFirmwareUiStore.getState().deviceType, 'edgecore_eap101');
  assert.equal(useFirmwareUiStore.getState().pageIndex, 0);

  setPageIndex(2);
  setRcOnly(true);
  assert.equal(useFirmwareUiStore.getState().rcOnly, true);
  assert.equal(useFirmwareUiStore.getState().pageIndex, 0);

  setPageIndex(2);
  setPageSize(50);
  assert.equal(useFirmwareUiStore.getState().pageSize, 50);
  assert.equal(useFirmwareUiStore.getState().pageIndex, 0);
});
