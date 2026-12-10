import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

test('properties.ts accepts only complete scoped Device inventory responses', () => {
  const propertiesApiPath = path.join(ROOT_DIR, 'src', 'api', 'properties.ts');
  const content = fs.readFileSync(propertiesApiPath, 'utf-8');

  assert.ok(
    content.includes('totalCount: number;') &&
      content.includes('pageIndex: number;') &&
      content.includes('totalPages: number;'),
    'ScopedDevicesResponse must require authoritative numeric pagination'
  );
  assert.ok(
    content.includes('requireCompleteScopedDevicesResponse'),
    'the scoped Device adapter must validate complete inventory responses'
  );
  assert.ok(
    content.includes("throw new Error('Complete scoped Device inventory is unavailable')"),
    'incomplete inventory must become an unavailable query state'
  );
});

test('properties.ts declares factual numeric availability counts in ScopeSummary', () => {
  const propertiesApiPath = path.join(ROOT_DIR, 'src', 'api', 'properties.ts');
  const content = fs.readFileSync(propertiesApiPath, 'utf-8');

  assert.ok(
    content.includes('totalDevices: number;'),
    'ScopeSummary must declare totalDevices as a number'
  );
  assert.ok(
    content.includes('onlineDevices: number;'),
    'ScopeSummary must declare onlineDevices as a number'
  );
  assert.ok(
    content.includes('offlineDevices: number;') && content.includes('unknownDevices: number;'),
    'ScopeSummary must declare Offline and Unknown as numbers'
  );
});

test('OWGW-only partial status keeps Property inventory totals authoritative', () => {
  const propertiesApiPath = path.join(ROOT_DIR, 'src', 'api', 'properties.ts');
  const portfolioPath = path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'PropertyPortfolio.tsx');
  const apiContent = fs.readFileSync(propertiesApiPath, 'utf-8');
  const portfolioContent = fs.readFileSync(portfolioPath, 'utf-8');

  assert.ok(
    apiContent.includes("errors.some((error) => error.source !== 'owgw')") &&
      apiContent.includes("errors.length > 0 && errors.every((error) => error.source === 'owgw')"),
    'partial responses containing only OWGW status errors must retain authoritative inventory'
  );
  assert.ok(
    apiContent.includes("quality.state === 'complete' || quality.state === 'stale'"),
    'complete and retained stale inventory snapshots must remain usable'
  );
  assert.equal(
    apiContent.includes('authoritativeCounts'),
    false,
    'the UI contract must not require metadata that MDU does not emit'
  );
  assert.ok(
    portfolioContent.includes('!mapInventoryAuthoritative') &&
      !portfolioContent.includes('authoritativeCounts'),
    'Map inventory completeness must use the shared MDU contract helper'
  );
});

test('PropertyPortfolio.tsx decouples structural tree loading from portfolio operational stats', () => {
  const portfolioPath = path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'PropertyPortfolio.tsx');
  const content = fs.readFileSync(portfolioPath, 'utf-8');
  const apiContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'properties.ts'), 'utf-8');

  assert.ok(
    content.includes('usePropertyTree()') && content.includes('usePropertyPortfolio('),
    'PropertyPortfolio must invoke both usePropertyTree and usePropertyPortfolio'
  );
  assert.ok(
    content.includes('usePropertyPortfolio(!treeLoading && !treeError)'),
    'operational portfolio aggregation must start only after the structural hierarchy request settles successfully'
  );
  assert.ok(
    content.includes('countScopes'),
    'PropertyPortfolio must compute structural counts so cards render without waiting for portfolio'
  );
  assert.ok(
    content.includes('mergeTreeWithSummaries'),
    'PropertyPortfolio must merge operational summaries onto the fast structural tree'
  );
  assert.ok(
    content.includes('mergeTreeWithSummaries(treeNodes, portfolioInventoryUsable ? portfolio?.nodes : undefined)') &&
      !content.includes('return portfolio.nodes'),
    'Portfolio operational nodes must enrich rather than replace the authorized structural tree'
  );
  assert.ok(
    content.includes("portfolioQuality?.state === 'partial'"),
    'PropertyPortfolio must render partial status warning'
  );
  assert.ok(
    apiContent.includes('propertyPollingInterval(query, 30_000)'),
    'Property Portfolio must use bounded polling with backoff and jitter for stale recovery'
  );
  assert.ok(
    !content.includes('ALL_DEVICES_WILDCARD') && !content.includes('useDeviceEventsStream('),
    'Property Portfolio must not subscribe the browser to fleet-wide raw Device telemetry'
  );
});

test('Property refresh and scope mutations keep all dependent views synchronized', () => {
  const portfolioContent = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'PropertyPortfolio.tsx'),
    'utf-8'
  );
  const apiContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'properties.ts'), 'utf-8');

  assert.ok(
    portfolioContent.includes('refetch: refetchMap') &&
      /const handleRefresh = \(\) => \{[\s\S]*?refetchTree\(\);[\s\S]*?refetchPortfolio\(\);[\s\S]*?refetchMap\(\);[\s\S]*?\};/.test(portfolioContent),
    'the main Property refresh action must refresh Tree, Portfolio, and Map queries'
  );
  assert.match(apiContent, /const PROPERTY_DEPENDENT_QUERY_KEYS = \[[\s\S]*?\['property-tree'\][\s\S]*?\['property-portfolio'\][\s\S]*?\['property-map'\][\s\S]*?\['scope-overview'\][\s\S]*?\['scope-details'\][\s\S]*?\['scope-devices'\][\s\S]*?\['entities'\][\s\S]*?\['venues'\][\s\S]*?\] as const;/);
  assert.match(apiContent, /queryClient\.invalidateQueries\(\{ queryKey, refetchType: 'active' \}\)/);

  const mutationInvalidations = apiContent.match(/onSuccess: \(\) => invalidatePropertyScopeQueries\(queryClient\)/g) || [];
  assert.equal(mutationInvalidations.length, 2, 'create and update must use shared Property invalidation');
  assert.match(
    apiContent,
    /onSuccess: \(_, variables\) => \{[\s\S]*?queryClient\.removeQueries\([\s\S]*?return invalidatePropertyScopeQueries\(queryClient\);[\s\S]*?\},/,
    'delete must remove the deleted scope cache before invalidating dependent views'
  );
});

test('Property operational queries use bounded polling and fast stale recovery', () => {
  const apiContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'properties.ts'), 'utf-8');
  const portfolioContent = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'PropertyPortfolio.tsx'),
    'utf-8'
  );
  assert.ok(
    apiContent.includes('refetchInterval: (query) => propertyPollingInterval(query, 30_000)'),
    'Portfolio must refresh normally every 30s and use bounded stale recovery'
  );
  assert.ok(
    apiContent.includes('refetchInterval: (query) => propertyPollingInterval(query, 60_000)'),
    'Map must refresh normally every 60s and use bounded stale recovery'
  );
  assert.ok(
    (apiContent.match(/refetchIntervalInBackground: false/g) || []).length >= 4,
    'Property polling must pause while the browser tab is in the background'
  );
  assert.ok(
    (apiContent.match(/refetchInterval: \(query\) => propertyPollingInterval\(query, 15_000\)/g) || []).length >= 1,
    'scope Overview must poll every 15s and use bounded stale recovery'
  );
  assert.ok(
    apiContent.includes('PROPERTY_STALE_RECOVERY_INTERVAL = 2_500') &&
      apiContent.includes('PROPERTY_MAX_RECOVERY_INTERVAL = 30_000') &&
      apiContent.includes('new WeakMap<object, PropertyRecoveryProgress>()') &&
      apiContent.includes('previous.dataUpdatedAt !== query.state.dataUpdatedAt') &&
      apiContent.includes('previous.errorUpdateCount !== query.state.errorUpdateCount') &&
      apiContent.includes('consecutiveDegradedResults - 1') &&
      apiContent.includes('Math.random()'),
    'stale recovery must accumulate successful stale results and failed cycles with bounded jitter'
  );
  assert.equal(
    portfolioContent.includes("portfolio?.dataQuality?.state === 'stale'") && portfolioContent.includes('setTimeout('),
    false,
    'PropertyPortfolio must not duplicate the query hook stale-refresh timer'
  );
});

test('single-page scoped Device filters still reconcile whole-scope counters', () => {
  const apiContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'properties.ts'), 'utf-8');
  const devicesContent = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ScopeDevicesTab.tsx'),
    'utf-8'
  );

  assert.ok(
    devicesContent.includes('SCOPED_DEVICE_RECONCILIATION_INTERVAL = 15_000') &&
      devicesContent.includes('window.setInterval') &&
      apiContent.includes('refetchInterval: options.refetchInterval ?? false') &&
      !apiContent.match(/export const useScopedDevices[\s\S]*?export const useScopeDetails/)?.[0].includes(
        'propertyPollingInterval(query, 15_000)'
      ),
    'the main Devices workspace must own its independent timer while other consumers can explicitly opt into polling'
  );
  assert.ok(
    devicesContent.includes('useDeviceEventsStream(currentSerials)'),
    'live subscriptions must remain bounded to currently visible Device serials'
  );
  assert.ok(
    devicesContent.includes('data: scopeOverview') &&
      devicesContent.includes('const scopeSummary = retainedOverview?.summary') &&
      devicesContent.includes('scopeSummary.onlineDevices.toLocaleString()'),
    'whole-scope metric cards must use the independently polled Overview cache rather than WebSocket-mutated rows'
  );
});

test('Property structural tree reconciles changes made by other operators', () => {
  const apiContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'properties.ts'), 'utf-8');
  const propertyTreeHook = apiContent.match(/export const usePropertyTree[\s\S]*?export const usePropertyPortfolio/)?.[0] || '';

  assert.ok(propertyTreeHook.includes('refetchInterval: 60_000'));
  assert.ok(propertyTreeHook.includes('refetchIntervalInBackground: false'));
});

test('property tree normalization removes embedded Device identity collections', () => {
  const propertiesApiPath = path.join(ROOT_DIR, 'src', 'api', 'properties.ts');
  const content = fs.readFileSync(propertiesApiPath, 'utf-8');

  const treeInterface = content.match(/export interface PropertyTreeNode \{([\s\S]*?)\n\}/)?.[1] || '';
  assert.strictEqual(
    treeInterface.includes('devices:'),
    false,
    'PropertyTreeNode must remain structural and exclude Device serial arrays'
  );
  assert.ok(
    content.includes('const normalizeTreeNode') && content.includes('return normalizeTree(data.nodes)'),
    'tree responses must be normalized before entering the query cache'
  );
});

test('ScopeDevicesTab.tsx uses authoritative pagination and tri-state availability', () => {
  const devicesTabPath = path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ScopeDevicesTab.tsx');
  const content = fs.readFileSync(devicesTabPath, 'utf-8');

  assert.ok(
    content.includes("<option value=\"availability:unknown\">Unknown</option>"),
    'ScopeDevicesTab must allow filtering Unknown availability'
  );
  assert.ok(
    content.includes('<AvailabilityDot state={device.availability} />'),
    'ScopeDevicesTab must render tri-state availability rather than Boolean connected state'
  );
  assert.ok(
    !content.includes('retrievedCount') && !content.includes('Inventory enumeration is incomplete'),
    'ScopeDevicesTab must not render a partial inventory subset'
  );
  assert.ok(
    content.includes('deviceType'),
    'ScopeDevicesTab must provide Device Type filtering'
  );
});

test('Property Details editing state is isolated by selected scope', () => {
  const pagePath = path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'PropertiesPage.tsx');
  const content = fs.readFileSync(pagePath, 'utf-8');

  assert.match(
    content,
    /<ScopeDetailsTab key=\{`\$\{selected\.type\}-\$\{selected\.id\}`\}/,
    'ScopeDetailsTab must remount when the selected scope changes'
  );
});

test('Venue Contact and Location association recovery survives modal closure without duplicate creation', () => {
  const apiContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'properties.ts'), 'utf-8');
  const contactContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ContactEditorModal.tsx'), 'utf-8');
  const locationContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'LocationEditorModal.tsx'), 'utf-8');
  const recoveryStoreContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'stores', 'propertyAssociationRecoveryStore.ts'), 'utf-8');
  const authStoreContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'stores', 'authStore.ts'), 'utf-8');

  assert.ok(apiContent.includes('CreatedResourceAssociationError'));
  assert.ok(apiContent.includes('createdContactId') && apiContent.includes('createdLocationId'));
  assert.ok(!apiContent.includes('existingContactIds'));
  assert.match(
    apiContent,
    /useSaveContact[\s\S]*?if \(scopeType === 'venue' && data\.id\) \{\s*try \{\s*const response = await axiosProv\.get<ScopeDetails>\(/
  );
  assert.ok(apiContent.includes('currentContactIds.includes(data.id)'));
  assert.ok(apiContent.includes('response.data.location === data.id'));
  assert.ok(apiContent.match(/onError: \(error, variables\) =>/g)?.length === 2);

  assert.ok(recoveryStoreContent.includes('pendingAssociationKey'));
  assert.ok(recoveryStoreContent.includes('resourceId: string'));
  assert.ok(!recoveryStoreContent.includes('primaryEmail') && !recoveryStoreContent.includes('accessPIN'));
  assert.ok(contactContent.includes("rememberAssociation({\n          resourceType: 'contact'"));
  assert.ok(locationContent.includes("rememberAssociation({\n          resourceType: 'location'"));
  assert.ok(contactContent.includes("clearAssociation('contact', scopeId, ownerPropertyId)"));
  assert.ok(locationContent.includes("clearAssociation('location', scopeId, ownerPropertyId)"));
  assert.ok(contactContent.includes('disabled={saveContact.isPending}') && contactContent.includes('window.confirm('));
  assert.ok(locationContent.includes('disabled={saveLocation.isPending}') && locationContent.includes('window.confirm('));
  assert.ok(authStoreContent.includes('clearPropertyAssociationRecovery();'));
  assert.ok(contactContent.includes('A second Contact will not be created.'));
  assert.ok(locationContent.includes('A second Location will not be created.'));
});

test('Refresh Scope invalidates the active scope query instead of only the structural tree', () => {
  const pageContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'PropertiesPage.tsx'), 'utf-8');

  assert.ok(pageContent.includes('refreshSelectedScope'));
  assert.ok(pageContent.includes("['scope-overview', selected.type, selected.id]"));
  assert.ok(pageContent.includes("['scope-devices', selected.type, selected.id]"));
  assert.ok(pageContent.includes("['scope-configurations']"));
  assert.ok(pageContent.includes("['scope-details', selected.type, selected.id]"));
});

test('Scoped Device placeholder rows are inert and Device filters follow the URL', () => {
  const devicesContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ScopeDevicesTab.tsx'), 'utf-8');

  assert.ok(devicesContent.includes('isPlaceholderData'));
  assert.ok(devicesContent.includes("tabIndex={isPlaceholderData ? -1 : 0}"));
  assert.ok(devicesContent.includes('disabled={isPlaceholderData || pageIndex === 0}'));
  assert.ok(devicesContent.includes("const availability = searchParams.get('availability') || ''"));
  assert.ok(!devicesContent.includes('setAvailability('));
  assert.ok(!devicesContent.includes('setAttention('));
});

test('Scoped Device rows support keyboard navigation', () => {
  const devicesContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ScopeDevicesTab.tsx'), 'utf-8');

  assert.ok(devicesContent.includes('role="link"'));
  assert.ok(devicesContent.includes('onKeyDown={(event)'));
  assert.ok(devicesContent.includes("event.key === 'Enter' || event.key === ' '"));
  assert.ok(devicesContent.includes('_focusVisible'));
});

test('Property realtime updates availability and refreshes factual aggregates', () => {
  const devicesApi = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'devices.ts'), 'utf-8');
  const propertiesApi = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'properties.ts'), 'utf-8');
  assert.ok(devicesApi.includes("availability: patch.connected ? 'online' as const : 'offline' as const"));
  assert.ok(devicesApi.includes("{ queryKey: ['scope-devices'], refetchType: 'active' }"));
  assert.ok(!propertiesApi.includes('HealthState'), 'Property schemas must not invent health classifications');
  const summaryInterface = propertiesApi.match(/export interface ScopeSummary \{([\s\S]*?)\n\}/)?.[1] || '';
  assert.ok(!summaryInterface.includes('sanity'), 'scope summaries must not invent a sanity or health score');
});

test('ScopeConfigurationsTab.tsx distinguishes direct from descendant assignments (PVT-061)', () => {
  const configTabPath = path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ScopeConfigurationsTab.tsx');
  const content = fs.readFileSync(configTabPath, 'utf-8');

  assert.ok(
    content.includes('selectedId'),
    'ScopeConfigurationsTab must accept selectedId'
  );
  assert.ok(
    content.includes('Direct') && content.includes('Descendant'),
    'ScopeConfigurationsTab must label Direct and Descendant assignments'
  );
  assert.ok(
    content.includes('Descendant assignments affect') || content.includes('descendant venues'),
    'ScopeConfigurationsTab must explain that descendant assignments are not effective at the parent scope'
  );
});

test('scoped Configuration pagination exposes incomplete list state instead of a false total', () => {
  const propertiesApiPath = path.join(ROOT_DIR, 'src', 'api', 'properties.ts');
  const configTabPath = path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ScopeConfigurationsTab.tsx');
  const apiContent = fs.readFileSync(propertiesApiPath, 'utf-8');
  const tabContent = fs.readFileSync(configTabPath, 'utf-8');

  assert.ok(apiContent.includes('complete: boolean;'));
  assert.ok(apiContent.includes('getModularConfigurationsBatch'));
  assert.ok(tabContent.includes('!data.complete'));
  assert.ok(tabContent.includes('not an authoritative empty result'));
});

test('scope edits preserve unknown OWPROV deviceRules', () => {
  const detailsPath = path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ScopeDetailsTab.tsx');
  const content = fs.readFileSync(detailsPath, 'utf-8');
  assert.ok(
    content.includes("...(data.deviceRules || {})"),
    'visible behavior controls must merge into rather than replace deviceRules'
  );
});

test('Venue Location changes remain draft until the Venue form is saved', () => {
  const detailsContent = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ScopeDetailsTab.tsx'),
    'utf-8'
  );
  const locationEditorContent = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'LocationEditorModal.tsx'),
    'utf-8'
  );

  assert.ok(detailsContent.includes('const [draftLocation, setDraftLocation]'));
  assert.ok(detailsContent.includes("setDraftLocation(locationId)"));
  assert.ok(detailsContent.includes("draftLocation !== undefined ? { location: draftLocation } : {}"));
  assert.ok(detailsContent.includes('onClick={cancelEditing}'));
  assert.ok(
    !detailsContent.includes("update.mutateAsync({ type: 'venue', id, changes: { location: locationId } })"),
    'selecting an existing Location must not persist before Save changes is clicked'
  );
  assert.ok(locationEditorContent.includes('onSaved?.()'));
  assert.ok(detailsContent.includes("if (type === 'venue') setDraftLocation(undefined)"));
});

test('client.ts clears query cache on session teardown and logout (PVT-059)', () => {
  const clientPath = path.join(ROOT_DIR, 'src', 'api', 'client.ts');
  const content = fs.readFileSync(clientPath, 'utf-8');

  assert.ok(
    content.includes('clearAuthenticatedQueryCache()'),
    'teardownSessionAndReload must call clearAuthenticatedQueryCache()'
  );
});

test('PropertyPortfolio.tsx renders factual availability without scope health', () => {
  const portfolioPath = path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'PropertyPortfolio.tsx');
  const content = fs.readFileSync(portfolioPath, 'utf-8');

  assert.ok(!content.includes('ScopeHealthDiagnostics'));
  assert.ok(!content.includes('Overall Health'));
  assert.ok(content.includes("['Online', summary?.onlineDevices]"));
  assert.ok(content.includes("['Offline', summary?.offlineDevices]"));
  assert.ok(content.includes("['Unknown', summary?.unknownDevices]"));
  assert.ok(
    content.includes("navigate(`/devices?serial=${encodeURIComponent(device.serialNumber)}`)"),
    'selection drawer devices subtab must navigate to the Device workspace page when a device is clicked'
  );
});

test('devices.ts and DeviceWorkspace broadcast real-time events to single-device and scoped queries', () => {
  const devicesApiPath = path.join(ROOT_DIR, 'src', 'api', 'devices.ts');
  const workspacePath = path.join(ROOT_DIR, 'src', 'pages', 'Devices', 'components', 'DeviceWorkspace', 'DeviceWorkspace.tsx');
  const apiContent = fs.readFileSync(devicesApiPath, 'utf-8');
  const wsContent = fs.readFileSync(workspacePath, 'utf-8');

  assert.ok(
    apiContent.includes("query.queryKey[0] === 'single-device-overview'") &&
      apiContent.includes("queryKey[0] === 'scope-devices'"),
    'useDeviceEventsStream must update single-device-overview and scope-devices queries on incoming events'
  );
  assert.ok(
    wsContent.includes('useDeviceEventsStream'),
    'DeviceWorkspace must mount useDeviceEventsStream for real-time telemetry updates'
  );
});

test('Property lifecycle controls follow OWPROV Root, Operator-linked, and normal Entity rules', () => {
  const apiContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'properties.ts'), 'utf-8');
  const headerContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ScopeHeader.tsx'), 'utf-8');
  const detailsContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ScopeDetailsTab.tsx'), 'utf-8');
  const editorContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ScopeEditorModal.tsx'), 'utf-8');

  assert.ok(apiContent.includes("ROOT_PROPERTY_ID = '0000-0000-0000'"));
  assert.ok(apiContent.includes('Child Properties can only be created under Root or an Operator-linked Property'));
  assert.ok(apiContent.includes('Venues cannot be created directly under Root'));
  assert.ok(apiContent.includes('Operator-linked Properties must be deleted through Operator administration'));
  assert.ok(headerContent.includes('canCreateProperty') && headerContent.includes('canCreateVenue') && headerContent.includes('canDelete'));
  assert.ok(detailsContent.includes('{canDelete && <Button'));
  assert.ok(editorContent.includes("? ['property', 'venue']") && editorContent.includes("return ['venue']"));
});

test('Property map loads direct Device nodes through MDU without inventing Device health', () => {
  const apiContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'properties.ts'), 'utf-8');
  const mapContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'PropertyTreeMap.tsx'), 'utf-8');

  assert.ok(apiContent.includes("axiosMdu.get<PropertyMapResponse>('properties/map')"));
  assert.ok(mapContent.includes('usePropertyMap(true)'));
  assert.ok(mapContent.includes("type: 'device'") && mapContent.includes('device.serialNumber'));
  assert.ok(mapContent.includes("navigate(`/devices?serial=${encodeURIComponent(n.serialNumber)}`)"));
  assert.ok(!mapContent.includes('axiosGw'));
  assert.ok(!mapContent.includes('sanity'));
  assert.ok(!mapContent.includes("name=\"heart\""));
});

test('Property overview lists factual offline and low-sanity Devices needing attention', () => {
  const propertiesApi = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'properties.ts'), 'utf-8');
  const portfolio = fs.readFileSync(path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'PropertyPortfolio.tsx'), 'utf-8');
  const devicesApi = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'devices.ts'), 'utf-8');

  assert.ok(propertiesApi.includes('sanity?: number;'));
  assert.ok(portfolio.includes("if (device.availability === 'offline') return 'offline'"));
  assert.ok(portfolio.includes("if (typeof device.sanity !== 'number') return 'sanity-unavailable'"));
  assert.ok(portfolio.includes("if (device.sanity < 90) return 'low-sanity'"));
  assert.ok(portfolio.includes('Devices needing attention'));
  assert.ok(portfolio.includes('Needs attention ·'));
  assert.ok(portfolio.includes('Sanity unavailable'));
  assert.ok(portfolio.includes("navigate(`/devices?serial=${encodeURIComponent(device.serialNumber)}`)"));
  assert.ok(devicesApi.includes("queryClient.setQueryData<PropertyMapResponse>(['property-map']"));
  assert.ok(devicesApi.includes("next.sanity = typeof event.sanity === 'number' ? event.sanity : undefined"));
});

test('Property WebSocket and Map rendering remain bounded at fleet scale (Finding 14)', () => {
  const devicesApi = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'devices.ts'), 'utf-8');
  const mapContent = fs.readFileSync(path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'PropertyTreeMap.tsx'), 'utf-8');
  const portfolio = fs.readFileSync(path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'PropertyPortfolio.tsx'), 'utf-8');

  assert.ok(devicesApi.includes('DEVICE_EVENT_FLUSH_INTERVAL_MS = 500'));
  assert.ok(devicesApi.includes('MAX_PENDING_DEVICE_PATCHES'));
  assert.ok(devicesApi.includes('pendingPatches.set('));
  assert.ok(devicesApi.includes('updatePropertyMapNodes'));
  assert.ok(devicesApi.includes('{ cancelRefetch: false }'));
  assert.ok(mapContent.includes('MAX_MAP_DEVICE_NODES'));
  assert.ok(mapContent.includes('MAX_MAP_DEVICES_PER_SCOPE'));
  assert.ok(mapContent.includes('graphNodeById.get(parentId)'));
  assert.ok(!mapContent.includes('flatNodeList.find((fn) => fn.id === parentId)'));
  assert.ok(portfolio.includes('group.slice(0, MAX_ATTENTION_ROWS_PER_GROUP)'));
});

test('ScopeDevicesTab uses currentSerials with filtered/paginated polling and keeps filtered caches consistent', () => {
  const devicesTab = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ScopeDevicesTab.tsx'),
    'utf-8'
  );
  const overviewTab = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ScopeOverviewTab.tsx'),
    'utf-8'
  );
  const devicesApi = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'devices.ts'), 'utf-8');

  assert.ok(
    devicesTab.includes('useDeviceEventsStream(currentSerials)'),
    'ScopeDevicesTab must subscribe only to current page serials to stay safe up to 50k devices'
  );
  assert.ok(
    !devicesTab.includes('ALL_DEVICES_WILDCARD') && !overviewTab.includes('ALL_DEVICES_WILDCARD'),
    'ScopeDevicesTab and ScopeOverviewTab must not subscribe with wildcard * across 50k devices'
  );
  assert.ok(
    /!filters\?\.availability\s*&&\s*!filters\?\.attention/.test(devicesApi),
    'WebSocket cache patching must skip availability/attention-filtered scope-devices caches so membership and pagination stay consistent'
  );
  assert.ok(
    devicesApi.includes("query.state.status === 'success'"),
    'WebSocket cache patching must not clear authoritative scoped Device refresh errors'
  );
  assert.ok(
    devicesApi.includes('scheduleAttentionDevicesRefresh'),
    'healthcheck events must trigger refresh for attention-filtered scope-devices queries'
  );
});

test('Map and portfolio preserve unknown counts, data quality, affected-Device states, and search completeness (Finding 9)', () => {
  const propertiesApi = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'properties.ts'), 'utf-8');
  const mapContent = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'PropertyTreeMap.tsx'),
    'utf-8'
  );
  const portfolioContent = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'PropertyPortfolio.tsx'),
    'utf-8'
  );

  // MDU returns an error when OWPROV inventory cannot be resolved. Its partial
  // successful responses contain only OWGW status errors, so structural totals
  // remain authoritative while availability is explicitly partial.
  assert.ok(propertiesApi.includes('export const isInventoryAuthoritative'));
  assert.ok(propertiesApi.includes("error.source !== 'owgw'"));
  assert.ok(propertiesApi.includes("errors.every((error) => error.source === 'owgw')"));
  assert.ok(propertiesApi.includes("quality.state === 'complete' || quality.state === 'stale'"));

  // Map never computes fallback counts from partial devices or ?? 0, and synthetic root never sums child counts.
  assert.ok(mapContent.includes('deviceCount: number | null;'));
  assert.ok(!mapContent.includes('countDevices('));
  assert.ok(!mapContent.includes('pNode.summary?.totalDevices ?? 0'));
  assert.ok(!mapContent.includes('children.reduce((total, child) => total + child.deviceCount'));
  assert.ok(mapContent.includes("n.deviceCount ?? '—'"));
  assert.ok(mapContent.includes('syntheticRootDeviceCount'));

  // Map and portfolio handle retained cached data consistently on refresh failure, and never retain cached protected data on auth failure.
  assert.ok(mapContent.includes('isAuthorizationError(mapErrorObj)'));
  assert.ok(portfolioContent.includes('isAuthorizationError(mapErrorObj)'));
  assert.ok(portfolioContent.includes('mapHasRetainedData'));
  assert.ok(portfolioContent.includes('(mapError && !mapHasRetainedData)'));

  // Map surfaces partial, stale, unavailable, and HTTP error + retry while keeping hierarchy usable.
  assert.ok(mapContent.includes("mapQuality?.state === 'partial'"));
  assert.ok(mapContent.includes("mapQuality?.state === 'stale'"));
  assert.ok(mapContent.includes("mapQuality?.state === 'unavailable'"));
  assert.ok(mapContent.includes('refetchMap()'));

  // Affected-Device panel distinguishes loading, unavailable, complete empty, and independent partial + stale conditions.
  assert.ok(portfolioContent.includes('attentionIsPartial'));
  assert.ok(portfolioContent.includes('attentionIsStale'));
  assert.ok(portfolioContent.includes('No Devices needing attention.'));
  assert.ok(portfolioContent.includes('Additional Devices may require attention.'));
  assert.ok(portfolioContent.includes('in the last snapshot'));
  assert.ok(portfolioContent.includes('Unable to determine affected Devices.'));

  // Device search discloses incomplete, stale (with snapshot timestamp & retry), unavailable, loading, and complete-empty states.
  assert.ok(portfolioContent.includes('No matching Devices'));
  assert.ok(portfolioContent.includes('No matches in loaded Devices. Results may be incomplete.'));
  assert.ok(portfolioContent.includes('matches in loaded Devices'));
  assert.ok(portfolioContent.includes('Searching Device inventory from the last available snapshot'));
  assert.ok(portfolioContent.includes('Results may be outdated.'));
  assert.ok(portfolioContent.includes('Device search is temporarily unavailable'));
  assert.ok(portfolioContent.includes('Loading searchable Device inventory'));
});

test('Portfolio metrics distinguish complete, partial, stale, unavailable, and retained refresh data (Finding 13)', () => {
  const portfolioContent = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'PropertyPortfolio.tsx'),
    'utf-8'
  );

  assert.ok(portfolioContent.includes('portfolioUnavailable'));
  assert.ok(portfolioContent.includes('portfolioRefreshFailed'));
  assert.ok(portfolioContent.includes('portfolioIsStale'));
  assert.ok(portfolioContent.includes('portfolioIsPartial'));
  assert.ok(portfolioContent.includes("? 'Unavailable'"));
  assert.ok(portfolioContent.includes("? 'Last known'"));
  assert.ok(portfolioContent.includes("? 'Partial data'"));
  assert.ok(portfolioContent.includes("? 'Loading'"));
  assert.ok(portfolioContent.includes('Showing the last known operational snapshot'));
  assert.ok(portfolioContent.includes('Operational information is unavailable. Property hierarchy remains accessible.'));
  assert.ok(portfolioContent.includes('structuralCounts.properties.toLocaleString()'));
  assert.ok(portfolioContent.includes('countScopes(treeNodes)'));
  assert.ok(portfolioContent.includes('portfolioInventoryUsable ? portfolio?.nodes : undefined'));
  assert.ok(portfolioContent.includes('summaryHelper={portfolioMetricHelper}'));
  assert.ok(
    portfolioContent.includes('const portfolioInventoryUsable = Boolean(portfolio) && isInventoryAuthoritative(portfolioQuality);'),
    'a stale refresh must not promote previously incomplete inventory into an authoritative total'
  );
  assert.ok(
    portfolioContent.includes('collect(portfolioTree || []);') &&
      portfolioContent.includes('summary: summaryMap.get(`${node.type}-${node.id}`)') &&
      !portfolioContent.includes('summary: summaryMap.get(`${node.type}-${node.id}`) || node.summary'),
    'operational summaries must come only from the usable portfolio response'
  );
});

test('WebSocket handshake reconciles active property-map queries on connect and reconnect (Finding 6)', () => {
  const devicesApi = fs.readFileSync(path.join(ROOT_DIR, 'src', 'api', 'devices.ts'), 'utf-8');
  const handshakeMatch = devicesApi.match(/if \(data\.success\) \{[\s\S]*?return;\s*\}/);

  assert.ok(handshakeMatch, 'Expected WebSocket welcome handshake handler');
  const handshakeBody = handshakeMatch[0];
  assert.ok(handshakeBody.includes("queryKey: ['property-portfolio']"));
  assert.ok(handshakeBody.includes("queryKey: ['scope-overview']"));
  assert.ok(handshakeBody.includes("queryKey: ['scope-devices']"));
  assert.match(
    handshakeBody,
    /invalidateQueries\(\s*\{\s*queryKey:\s*\['property-map'\],\s*refetchType:\s*'active'\s*\},\s*\{\s*cancelRefetch:\s*false\s*\}\s*\)/
  );
});
