import assert from 'node:assert/strict';
import test from 'node:test';
import { MutationObserver, QueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { createApiLoader } from './load-api-module.mjs';

function setup(t) {
  const client = new QueryClient();
  for (const key of ['localStorage', 'sessionStorage']) {
    if (globalThis[key]) continue;
    globalThis[key] = { getItem: () => null };
    t.after(() => { delete globalThis[key]; });
  }
  t.after(() => client.clear());

  const load = createApiLoader({
    runtimeEnv: { VITE_UCENTRALSEC_URL: 'https://owsec.example.test' },
    moduleOverrides: {
      '@tanstack/react-query': {
        useQueryClient: () => client,
        useMutation: (options) => new MutationObserver(client, options),
      },
    },
  });
  const { axiosSec } = load('client');
  const { useUserSecurityAction } = load('users');
  return { client, axiosSec, mutation: useUserSecurityAction() };
}

test('admin security actions send the OWSEC PUT flags and refresh affected user data', async (t) => {
  const { client, axiosSec, mutation } = setup(t);
  const requests = [];
  axiosSec.defaults.adapter = async (config) => {
    const url = new URL(axiosSec.getUri(config));
    assert.equal(url.origin, 'https://owsec.example.test');
    assert.equal(url.pathname, '/api/v1/user/target');
    assert.equal(config.method, 'put');
    assert.deepEqual(JSON.parse(config.data), {});
    requests.push([...url.searchParams]);
    return { status: 200, config, data: {} };
  };

  const cases = [
    ['verify-email', 'email_verification', true],
    ['reset-mfa', 'resetMFA', true],
    ['reset-password', 'forgotPassword', false],
  ];
  for (const [action, flag, refreshUsers] of cases) {
    client.setQueryData(['users'], []);
    client.setQueryData(['users', 'target'], { id: 'target' });
    await mutation.mutate({ id: 'target', action });
    assert.deepEqual(requests.pop(), [[flag, 'true']]);
    assert.equal(client.getQueryState(['users']).isInvalidated, refreshUsers);
    assert.equal(client.getQueryState(['users', 'target']).isInvalidated, refreshUsers);
  }
});

test('OWSEC permission denial is returned without retrying or updating user data', async (t) => {
  const { client, axiosSec, mutation } = setup(t);
  let attempts = 0;
  axiosSec.defaults.adapter = async (config) => {
    attempts++;
    throw new AxiosError('Access denied', AxiosError.ERR_BAD_REQUEST, config, null, {
      status: 403,
      config,
      data: { ErrorCode: 7 },
    });
  };
  client.setQueryData(['users'], []);
  await assert.rejects(mutation.mutate({ id: 'target', action: 'reset-mfa' }), /Access denied/);
  assert.equal(attempts, 1);
  assert.equal(client.getQueryState(['users']).isInvalidated, false);
});
