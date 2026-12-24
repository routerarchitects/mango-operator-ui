import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

test('manual Device refresh actions reconcile rows and independent scope counters', () => {
  const page = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'PropertiesPage.tsx'),
    'utf-8'
  );
  const devicesTab = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ScopeDevicesTab.tsx'),
    'utf-8'
  );
  const portfolio = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'PropertyPortfolio.tsx'),
    'utf-8'
  );
  const propertiesApi = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'api', 'properties.ts'),
    'utf-8'
  );

  assert.match(
    page,
    /activeTab === 'devices'[\s\S]*?invalidateQueries\(\{ queryKey: \['scope-overview', selected\.type, selected\.id\] \}\)[\s\S]*?invalidateQueries\(\{ queryKey: \['scope-devices', selected\.type, selected\.id\] \}\)/,
    'Refresh Scope must invalidate both the Overview counters and filtered Device-list queries'
  );
  assert.ok(
    devicesTab.includes('refetch: refetchScopeOverview') &&
      devicesTab.includes('Promise.all([refetch(), refetchScopeOverview()])') &&
      devicesTab.includes('onClick={() => void refreshDevices()}'),
    'Refresh Devices must refetch both the visible Device rows and independent scope counters'
  );
  assert.ok(
    devicesTab.includes('SCOPED_DEVICE_RECONCILIATION_INTERVAL = 15_000') &&
      devicesTab.includes('window.setInterval') &&
      devicesTab.includes("document.visibilityState === 'hidden'") &&
      devicesTab.includes('refetch({ cancelRefetch: false })'),
    'scoped Device rows must reconcile independently of WebSocket cache writes while the tab is visible'
  );
  assert.ok(
    devicesTab.includes('const summaryDataQuality =') &&
      devicesTab.includes('const tableDataQuality =') &&
      devicesTab.includes('summaryRefreshFailed') &&
      devicesTab.includes('tableRefreshFailed') &&
      devicesTab.includes('overviewAuthorizationError') &&
      devicesTab.includes('tableAuthorizationError') &&
      devicesTab.includes('overviewNotFoundError') &&
      devicesTab.includes('tableNotFoundError'),
    'summary cards and Device rows must expose independent quality, refresh-failure, and authorization states'
  );
  assert.equal(
    devicesTab.includes('scopeOverview?.dataQuality ?? data?.dataQuality'),
    false,
    'Overview quality must not mask the independent Device-list quality state'
  );
  assert.ok(
    devicesTab.includes('{retainedTableData && (') &&
      devicesTab.includes('retainedTableData.totalCount.toLocaleString()') &&
      devicesTab.includes('retainedTableData.totalPages'),
    'authorization and not-found failures must hide cached pagination metadata together with rows'
  );
  assert.ok(
    propertiesApi.includes('options: { enabled?: boolean; refetchInterval?: number | false } = {}') &&
      propertiesApi.includes('enabled: (query) => Boolean(type && id) && options.enabled !== false && !isAuthorizationError(query.state.error)') &&
      propertiesApi.includes('refetchInterval: options.refetchInterval ?? false'),
    'scoped Device consumers must be able to opt into bounded polling without restoring global duplicate polling'
  );
  assert.ok(
    portfolio.includes("{ enabled: tab === 'devices', refetchInterval: 15_000 }") &&
      portfolio.includes("queryKey: ['scope-devices', currentSelected.type, currentSelected.id]") &&
      portfolio.includes("refetchType: 'active'"),
    'the selected Portfolio preview must poll only while its Devices tab is active and join manual Portfolio refresh'
  );
});
