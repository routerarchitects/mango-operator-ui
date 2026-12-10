import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
const readDashboard = (...parts) => read('src', 'pages', 'Dashboard', ...parts);
const { outputText } = ts.transpileModule(readDashboard('dashboardState.ts'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 },
});
const {
  attentionPageIndex, dashboardMetricAvailability, flattenScopes, hasScopeRemoval,
  limitDashboardSearch, remainingResults,
} = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

test('dashboard uses the dedicated scoped API and foreground polling', () => {
  const api = read('src', 'api', 'dashboard.ts');
  const page = readDashboard('DashboardPage.tsx');
  const endpoints = ['dashboard/summary', 'dashboard/certificates', 'dashboard/busiest-locations'];

  for (const endpoint of endpoints) assert.ok(api.includes(`'${endpoint}'`));
  assert.ok(api.includes("['dashboard-summary', principalKey, filters, revision]"));
  assert.ok(api.includes('propertyPollingInterval(query, 15_000)'));
  assert.ok(api.includes('refetchIntervalInBackground: false'));
  assert.ok(page.includes('usePropertyTree({ principalKey'));
  assert.ok(page.includes('<DashboardSession key={principalKey}'));
  for (const unsupported of ['usePropertyMap', 'usePropertyPortfolio', 'useDeviceEventsStream', 'ALL_DEVICES_WILDCARD', 'Recent Activity', 'Unstable Devices', 'ResourcePressure']) {
    assert.ok(!page.includes(unsupported));
  }
});

test('authorization reconciliation detects direct and descendant removal and changes of parent', () => {
  const node = (type, id, children = []) => ({ type, id, name: id, children });
  const venue = node('venue', 'floor-1');
  const property = node('property', 'building', [venue]);
  const previous = flattenScopes([property]);

  assert.equal(hasScopeRemoval(previous, []), true);
  assert.equal(hasScopeRemoval(previous, flattenScopes([node('property', 'building')])), true);
  assert.equal(hasScopeRemoval(previous, flattenScopes([property, node('property', 'another')])), false);
  assert.equal(hasScopeRemoval(previous, flattenScopes([node('property', 'building'), venue])), true);
  assert.equal(hasScopeRemoval(previous, flattenScopes([{ ...property, name: 'Renamed' }])), false);
});

test('attention recovers from shrinking pages and accepts at most 128 Unicode code points', () => {
  assert.equal(attentionPageIndex(2, 4, 31), 2);
  assert.equal(attentionPageIndex(3, 2, 14), 1);
  assert.equal(attentionPageIndex(3, 0, 0), 0);
  assert.equal(limitDashboardSearch('🏠'.repeat(130)), '🏠'.repeat(128));
});

test('inventory, status, client reporting and certificates remain independent', () => {
  const noStatus = { totalDevices: 10, statusMeasuredFor: 0, onlineDevices: 0 };
  const quality = { state: 'partial', inventoryAuthoritative: true };
  const noClients = { totalClients: 0, devicesWithData: 0 };
  const noLocations = { totalCount: 0, items: [] };
  const certificates = { knownExpiryDevices: 2, unknownExpiryDevices: 8 };

  assert.deepEqual(dashboardMetricAvailability(noStatus, quality, noClients, noLocations, certificates), {
    inventory: true, connectivity: false, clients: false, busiestLocations: false, certificates: true,
  });
  assert.deepEqual(dashboardMetricAvailability({ ...noStatus, statusMeasuredFor: 10, onlineDevices: 6 },
    { ...quality, inventoryAuthoritative: false }, { totalClients: 0, devicesWithData: 6 }), {
    inventory: false, connectivity: true, clients: true, busiestLocations: false, certificates: false,
  });
  assert.equal(dashboardMetricAvailability(noStatus, quality, undefined, undefined,
    { knownExpiryDevices: 0, unknownExpiryDevices: 0 }).certificates, false);
  assert.deepEqual(dashboardMetricAvailability({ ...noStatus, totalDevices: 0 }, quality, noClients, noLocations,
    { knownExpiryDevices: 0, unknownExpiryDevices: 0 }), {
    inventory: true, connectivity: true, clients: true, busiestLocations: true, certificates: true,
  });
});

test('load more uses the server offset to count remaining rows, including after deduplication', () => {
  assert.equal(remainingResults(40, 25), 15);
  assert.equal(remainingResults(40, null), 0);
  assert.equal(remainingResults(15, 25), 0);
});

test('dashboard retains the existing drill-down destinations and factual labels', () => {
  const page = readDashboard('DashboardPage.tsx');
  const metrics = readDashboard('components', 'DashboardMetrics.tsx');
  const certificates = readDashboard('components', 'CertificateExpiry.tsx');
  const clients = readDashboard('components', 'ClientBands.tsx');

  assert.ok(page.includes("issue === 'all' ? item.primaryReason : issue"));
  assert.ok(page.includes("navigate('/devices')"));
  assert.ok(page.includes('navigate(`/devices?serial='));
  assert.ok(metrics.includes("label: 'Total Devices'"));
  for (const label of ['2.4 GHz', '5 GHz', '6 GHz']) assert.ok(clients.includes(label));
  assert.ok(certificates.includes('new Date(item.expiresAt).toLocaleString()'));
  assert.ok(certificates.includes('Expired list snapshot:'));
  assert.ok(certificates.includes('Upcoming list snapshot:'));
  for (const threshold of ['30 days', '90 days']) assert.ok(!certificates.includes(threshold));
});
