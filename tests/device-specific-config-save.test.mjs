import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { act, createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window } from 'happy-dom';
import { AxiosError } from 'axios';
import { createSourceLoader } from './load-api-module.mjs';

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider, useQuery } = require('@tanstack/react-query');
const serialNumber = '7c273c921dcd';
const configId = 'existing-config';
const inventoryId = 'inventory-tag';
const inventoryPath = `inventory/${serialNumber}`;
const configPath = `configuration/${configId}`;
const configuration = [{ name: 'Unit', weight: 10, configuration: { unit: { name: 'AP' } } }];

function setup({
  config, attachedId = config?.id ?? '', liveConfig = config, scopes = {}, writeError, onWrite, refreshInventory = false,
} = {}) {
  const writes = [];
  const notifications = [];
  const reads = [];
  const tag = {
    id: inventoryId,
    name: 'AP',
    serialNumber,
    platform: 'AP',
    deviceType: 'example-ap',
    entity: 'entity-id',
    deviceConfiguration: attachedId,
    deviceRules: { rrm: 'inherit', firmwareUpgrade: 'no' },
  };
  const axiosProv = {
    async get(path) {
      reads.push(path);
      if (path === inventoryPath) return { data: structuredClone(tag) };
      if (path === `${configPath}?withExtendedInfo=true`) {
        if (liveConfig instanceof Error) throw liveConfig;
        return { data: structuredClone(liveConfig) };
      }
      assert.ok(Object.hasOwn(scopes, path), `Unexpected OWPROV read ${path}`);
      if (scopes[path] instanceof Error) throw scopes[path];
      return { data: scopes[path] };
    },
    async put(path, payload) {
      writes.push([path, payload]);
      if (writeError) throw writeError;
      if (onWrite) return { data: structuredClone(onWrite(path, payload, tag, liveConfig)) };
      return { data: path === inventoryPath ? { ...tag, deviceConfiguration: 'new-config' } : config };
    },
  };

  let clickSave;
  let editRrm;
  let editSections;
  const load = createSourceLoader({
    moduleOverrides: {
      './client': { axiosProv },
      '@/api/protectedQueryPolicy': { protectedEnabled: (enabled) => enabled, protectedRetry: () => false },
      '@/components/ui/toaster': { toaster: { create: (notification) => notifications.push(notification) } },
      '@/components/icons/Icon': { Icon: () => null },
      '@/pages/Configuration/components/ConfigurationSectionsCard': {
        ConfigurationSectionsCard: ({ initialJson, onStateChange }) => {
          editSections = onStateChange;
          return h('output', { 'data-configuration-sections': '' }, initialJson);
        },
      },
      '../../../common/RrmEditorField': { RrmEditorField: ({ onChange }) => { editRrm = onChange; return null; } },
      '@chakra-ui/react': {
        Box: ({ children }) => children,
        Flex: ({ children }) => children,
        Text: ({ children }) => children,
        VStack: ({ children }) => children,
        Spinner: () => null,
        Button: ({ children, onClick, disabled }) => {
          if (Array.isArray(children) && children.includes('Save Configuration')) clickSave = onClick;
          return h('button', { onClick, disabled }, children);
        },
      },
      '@/theme': { themeColors: { text: {}, brand: {}, panel: {} } },
    },
  });
  const { DeviceSpecificConfigSubTab } = load(
    'pages/Devices/components/DeviceWorkspace/tabs/ConfigurationTab/DeviceSpecificConfigSubTab',
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  if (config) queryClient.setQueryData(['modular-configuration-device', config.id], config);
  const initialTag = { ...tag, deviceConfiguration: config?.id ?? '' };
  const { getDeviceInventoryTag } = load('api/devices');
  function DeviceWithInventory() {
    // Keep the editor mounted while its parent refreshes the inventory after a save.
    const { data: currentTag } = useQuery({
      queryKey: ['single-device-overview', serialNumber],
      queryFn: () => getDeviceInventoryTag(serialNumber),
      initialData: initialTag,
    });
    return h(DeviceSpecificConfigSubTab, { device: { ...currentTag, provTag: currentTag } });
  }
  const view = h(QueryClientProvider, { client: queryClient }, refreshInventory
    ? h(DeviceWithInventory)
    : h(DeviceSpecificConfigSubTab, { device: { ...initialTag, provTag: initialTag } }));
  const { parseUCentralJsonToSectionsState } = load('pages/Configuration/components/ConfigurationSectionsCard/utils');
  return {
    reads, writes, notifications, queryClient, view,
    save: () => clickSave(),
    editRrm: (value) => editRrm(value),
    editUnit: (name) => editSections(parseUCentralJsonToSectionsState({ unit: { name } })),
    readInventory: () => getDeviceInventoryTag(serialNumber),
  };
}

function render(options) {
  const editor = setup(options);
  renderToStaticMarkup(editor.view);
  return editor;
}

const exclusive = { id: configId, modified: 10, inUse: [`inv:${inventoryId}`], configuration };

test('saving an exclusive attached config updates its existing ID', async () => {
  const { writes, notifications, save } = render({
    config: { ...exclusive, entity: 'entity-id', deviceRules: { firmwareUpgrade: 'yes' } },
    scopes: { 'entity/entity-id': { configurations: [] } },
  });
  await save();
  assert.deepEqual(writes, [[configPath, { deviceGroup: 'ap', configuration }]]);
  assert.equal(notifications.at(-1).type, 'success');
});

test('first save creates and attaches a config in one inventory update', async () => {
  const { writes, notifications, save } = render();
  await save();
  assert.equal(writes.length, 1);
  const [[path, payload]] = writes;
  assert.equal(path, inventoryPath);
  assert.equal(payload.deviceConfiguration, undefined);
  assert.equal(payload.createObjects.objects[0].configuration.name, `device:${serialNumber}`);
  assert.equal(notifications.at(-1).type, 'success');
});

for (const [label, config, scopes] of [
  ['it is shared with another device', { ...exclusive, inUse: [...exclusive.inUse, 'inv:other-device'] }],
  ['it is inherited by the entity', { ...exclusive, entity: 'entity-id' }, { 'entity/entity-id': { configurations: [configId] } }],
  ['it is inherited by the venue', { ...exclusive, venue: 'venue-id' }, { 'venue/venue-id': { configurations: [configId] } }],
  ['usage is unavailable', { ...exclusive, inUse: undefined }],
]) {
  test(`save creates a device-specific copy when ${label}`, async () => {
    const { writes, notifications, save } = render({
      config: { ...config, variables: ['variable-id'], deviceRules: { customVendorRule: 'keep' } },
      scopes,
    });
    await save();
    assert.equal(writes.length, 1);
    const [[path, payload]] = writes;
    assert.equal(path, inventoryPath);
    assert.equal(payload.deviceRules, undefined);
    assert.deepEqual(payload.createObjects.objects[0].configuration.configuration, configuration);
    assert.deepEqual(payload.createObjects.objects[0].configuration.variables, ['variable-id']);
    assert.equal(payload.createObjects.objects[0].configuration.deviceRules.customVendorRule, 'keep');
    assert.equal(notifications.at(-1).type, 'success');
  });
}

for (const scope of ['entity', 'venue']) {
  test(`save stops without writing when the ${scope} read is denied`, async () => {
    const scopeId = `${scope}-id`;
    const scopePath = `${scope}/${scopeId}`;
    const denied = Object.assign(new Error('Scope read forbidden'), { response: { status: 403 } });
    const editor = render({
      config: { ...exclusive, [scope]: scopeId },
      scopes: { [scopePath]: denied },
    });
    await editor.save();
    assert.ok(editor.reads.includes(scopePath));
    assert.deepEqual(editor.writes, []);
    assert.equal((await editor.readInventory()).deviceConfiguration, configId);
    assert.deepEqual(editor.notifications.at(-1), {
      title: 'Save Failed',
      description: 'Scope read forbidden',
      type: 'error',
    });
  });
}

test('a changed inventory attachment is caught before saving', async () => {
  const { writes, notifications, save } = render({ config: exclusive, attachedId: 'replaced-config' });
  await save();
  assert.deepEqual(writes, []);
  assert.match(notifications.at(-1).description, /attached configuration changed/);
});

for (const [liveConfig, message] of [
  [{ ...exclusive, modified: 11 }, /configuration changed/],
  [{ ...exclusive, configuration: undefined }, /configuration blocks are unavailable/],
  [new Error('Configuration read failed'), /Configuration read failed/],
]) {
  test(`save performs no writes when the server reports ${message.source}`, async () => {
    const { writes, notifications, save } = render({ config: exclusive, liveConfig });
    await save();
    assert.deepEqual(writes, []);
    assert.match(notifications.at(-1).description, message);
  });
}

test('inline creation failure reports an error without issuing another write', async () => {
  const { writes, notifications, save } = render({ writeError: new Error('Inline configuration rejected') });
  await save();
  assert.equal(writes.length, 1);
  assert.equal(notifications.at(-1).type, 'error');
});

async function mountEditor(t, options) {
  const browser = new Window();
  const previousGlobals = new Map();
  for (const [key, value] of Object.entries({
    window: browser, document: browser.document, navigator: browser.navigator, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previousGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }

  const { createRoot } = require('react-dom/client');
  const editor = setup(options);
  const host = browser.document.body.appendChild(browser.document.createElement('div'));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => { root.unmount(); });
    editor.queryClient.clear();
    await browser.happyDOM.close();
    for (const [key, descriptor] of previousGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  await act(async () => { root.render(editor.view); });
  return { ...editor, host };
}

test('successive saves reuse the config created by the first save', async (t) => {
  const editor = await mountEditor(t, {
    refreshInventory: true,
    liveConfig: {},
    scopes: { 'entity/entity-id': { configurations: [] } },
    onWrite(path, payload, tag, liveConfig) {
      if (path === inventoryPath) {
        assert.equal(tag.deviceConfiguration, '');
        Object.assign(liveConfig, payload.createObjects.objects[0].configuration, {
          id: configId,
          modified: 1,
          inUse: [`inv:${inventoryId}`],
        });
        tag.deviceConfiguration = liveConfig.id;
        return tag;
      }
      assert.equal(path, configPath);
      Object.assign(liveConfig, payload, { modified: liveConfig.modified + 1 });
      return liveConfig;
    },
  });

  const names = ['First save', 'Second save', 'Third save'];
  for (const name of names) {
    await act(async () => { editor.editUnit(name); });
    await act(editor.save);
    assert.equal(editor.notifications.at(-1).title, 'Device Configuration Saved');
    assert.equal((await editor.readInventory()).deviceConfiguration, configId);
    // Wait for the mounted editor to render the saved version through its queries.
    const loaded = () => editor.host.querySelector('[data-configuration-sections]')?.textContent.includes(name);
    for (let attempt = 0; attempt < 20 && !loaded(); attempt += 1) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
    }
    assert.ok(loaded(), `Editor did not load the saved configuration for ${name}`);
  }

  assert.deepEqual(editor.writes.map(([path]) => path), [inventoryPath, configPath, configPath]);
  const [creation, ...updates] = editor.writes.map(([, payload]) => payload);
  assert.ok(updates.every((payload) => !payload.createObjects));
  const savedBlocks = [creation.createObjects.objects[0].configuration, ...updates];
  assert.deepEqual(savedBlocks.map(({ configuration }) => {
    assert.equal(configuration.length, 1);
    return JSON.parse(configuration[0].configuration).unit.name;
  }), names);
});

test('a timed-out configuration update refreshes the config without writing inventory rules', async (t) => {
  const editor = await mountEditor(t, {
    config: exclusive,
    liveConfig: { ...exclusive },
    onWrite(path, payload, tag, liveConfig) {
      assert.equal(path, configPath);
      Object.assign(liveConfig, payload, { modified: liveConfig.modified + 1 });
      throw new AxiosError('timeout of 1000ms exceeded', 'ECONNABORTED');
    },
  });
  await act(async () => { editor.editRrm('no'); });
  await act(editor.save);

  assert.deepEqual(editor.writes.map(([path]) => path), [configPath]);
  assert.deepEqual(editor.notifications, [{
    title: 'Save Failed',
    description: 'Request timed out',
    type: 'error',
  }]);
  assert.equal(editor.queryClient.getQueryData(['modular-configuration-device', configId]).modified, 11);
});

for (const committedBeforeTimeout of [false, true]) {
  test(`an inventory error leaves the configuration saved and the editor usable (committed=${committedBeforeTimeout})`, async (t) => {
    const inventoryError = committedBeforeTimeout
      ? new AxiosError('timeout of 1000ms exceeded', 'ECONNABORTED')
      : new AxiosError('Request failed with status code 400', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 400,
        data: { ErrorDescription: 'Invalid inventory rules' },
      });
    const editor = await mountEditor(t, {
      config: exclusive,
      liveConfig: { ...exclusive },
      refreshInventory: true,
      onWrite(path, payload, tag, liveConfig) {
        if (path === configPath) {
          Object.assign(liveConfig, payload, { modified: liveConfig.modified + 1 });
          return liveConfig;
        }
        if (committedBeforeTimeout) tag.deviceRules = payload.deviceRules;
        throw inventoryError;
      },
    });
    await act(async () => { editor.editRrm('no'); });
    const inventoryReads = editor.reads.filter((path) => path === inventoryPath).length;
    await act(editor.save);

    assert.deepEqual(editor.writes.map(([path]) => path), [configPath, inventoryPath]);
    assert.equal(editor.notifications.length, 1);
    assert.equal(editor.notifications[0].title, 'Configuration Partially Saved');
    assert.equal(editor.notifications[0].type, 'warning');
    assert.match(editor.notifications[0].description, /Main tab/);
    assert.match(editor.notifications[0].description,
      committedBeforeTimeout ? /Request timed out/ : /Invalid inventory rules/);
    assert.equal(editor.queryClient.getQueryData(['modular-configuration-device', configId]).deviceRules.rrm, 'no');
    assert.equal(editor.queryClient.getQueryData(['single-device-overview', serialNumber]).deviceRules.rrm,
      committedBeforeTimeout ? 'no' : 'inherit');
    assert.ok(editor.reads.filter((path) => path === inventoryPath).length >= inventoryReads + 2);
    const buttons = [...editor.host.querySelectorAll('button')];
    assert.equal(buttons.find((button) => button.textContent === 'Save Configuration')?.disabled, false);
    assert.ok(buttons.every((button) => !/retry|discard/i.test(button.textContent)));
  });
}

test('saving configuration and inventory rule changes shows one success message', async (t) => {
  const editor = await mountEditor(t, { config: exclusive });
  await act(async () => { editor.editRrm('no'); });
  await act(editor.save);

  assert.deepEqual(editor.writes.map(([path]) => path), [configPath, inventoryPath]);
  assert.equal(editor.notifications.length, 1);
  assert.equal(editor.notifications[0].title, 'Device Configuration Saved');
});
