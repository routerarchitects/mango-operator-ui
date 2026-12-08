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
  assert.doesNotMatch(legacy, /Upload Firmware|Edit Metadata|Delete Firmware/);

  window._env_.VITE_FMS_FLAVOR = 'mango-fms';
  const mango = await renderFirmwarePage('/firmware?tab=catalog', firmwares);
  assert.doesNotMatch(mango, /Read-only catalog|Sync S3 Catalog/);
  assert.match(mango, /<button[^>]*>Upload Firmware<\/button>/);
  assert.match(mango, /<button[^>]*aria-label="Edit Metadata for fixture_ap fixture-r1"/);
  assert.match(mango, /<button[^>]*aria-label="Delete Firmware for fixture_ap fixture-r1"/);
  assert.match(mango, /Release Candidates Only/);
  assert.match(mango, /Search device types/);
});

test('Catalog renders firmware metadata columns and row actions', async () => {
  const { applyDiscoveredEndpoints } = await server.ssrLoadModule('/src/api/endpoints.ts');
  applyDiscoveredEndpoints([{ type: 'owfms', uri: 'https://fms.example' }]);

  const markup = await renderFirmwarePage('/firmware?tab=catalog');
  const columns = [...markup.matchAll(/<th\b[^>]*>([^<]+)<\/th>/g)].map((match) => match[1]);
  assert.deepEqual(columns, [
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
