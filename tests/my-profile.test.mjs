import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { act, createElement as h } from 'react';
import { AxiosError } from 'axios';
import { Window } from 'happy-dom';
import { createSourceLoader } from './load-api-module.mjs';

const require = createRequire(import.meta.url);
const { ChakraProvider } = require('@chakra-ui/react');
const { MemoryRouter } = require('react-router-dom');

function setup(t, role, { runtimeEnv, buildEnv } = {}) {
  for (const key of ['localStorage', 'sessionStorage']) {
    if (globalThis[key]) continue;
    const values = new Map();
    globalThis[key] = {
      getItem: (name) => values.get(name) ?? null,
      setItem: (name, value) => { values.set(name, value); },
      removeItem: (name) => { values.delete(name); },
    };
    t.after(() => { delete globalThis[key]; });
  }
  const load = createSourceLoader({
    runtimeEnv: { VITE_UCENTRALSEC_URL: 'https://owsec.example.test', ...runtimeEnv },
    buildEnv,
  });
  const { axiosSec, setApiToken } = load('api/client');
  const { queryClient } = load('api/queryClient');
  const { useAuthStore } = load('stores/authStore');
  const user = { id: 'signed-in', email: 'operator@example.test', userRole: role, name: 'Operator' };
  const session = { user, token: 'test-token', isAuthenticated: true, isInitialized: true };
  useAuthStore.setState(session);
  setApiToken(session.token);
  t.after(() => queryClient.clear());
  return {
    axiosSec, queryClient, session, user, useAuthStore, load,
    profile: load('api/profile'), keys: load('api/profileApiKeys'), mfa: load('api/profileMfa'),
  };
}

for (const role of ['root', 'csr']) {
  test(`${role} updates only their own profile and applies the OWSEC PUT response`, async (t) => {
    const { axiosSec, user, useAuthStore, profile } = setup(t, role);
    const updated = { ...user, name: 'Updated name', description: 'Updated description' };
    const calls = [];
    axiosSec.defaults.adapter = async (config) => {
      assert.equal(config.headers.Authorization, 'Bearer test-token');
      calls.push([config.method, config.url, config.data && JSON.parse(config.data)]);
      return { status: 200, data: updated, config };
    };
    await profile.updateOwnProfile({
      name: updated.name, description: updated.description, id: 'another-id', userRole: 'admin', suspended: true,
    });
    assert.deepEqual(calls, [
      ['put', 'user/signed-in', { name: updated.name, description: updated.description }],
    ]);
    assert.deepEqual(useAuthStore.getState().user, updated);
  });
}

function deferred() {
  let resolve;
  const promise = new Promise((finish) => { resolve = finish; });
  return { promise, resolve };
}

async function mountProfileViews(t, load, children) {
  const window = new Window();
  const globals = {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    FormData: window.FormData,
    navigator: window.navigator,
    MutationObserver: window.MutationObserver,
    ResizeObserver: window.ResizeObserver,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = Object.fromEntries(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const { createRoot } = require('react-dom/client');
  const { system } = load('theme');
  const host = window.document.body.appendChild(window.document.createElement('div'));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => { root.unmount(); });
    await window.happyDOM.close();
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  await act(async () => {
    root.render(h(ChakraProvider, { value: system }, h(MemoryRouter, null, children)));
  });
  return window.document;
}

test('Profile Retry waits for a pending save and then shows the confirmed profile', async (t) => {
  const { axiosSec, user, load } = setup(t, 'admin');
  const { ProfilePage } = load('pages/Profile/ProfilePage');
  const { toaster } = load('components/ui/toaster');
  const notices = [];
  t.mock.method(toaster, 'success', ({ title }) => { notices.push(title); });
  const write = deferred();
  const retry = deferred();
  const updated = { ...user, name: 'Renamed operator', userTypeProprietaryInfo: { mfa: { enabled: true, method: 'email' } } };
  const requests = [];
  axiosSec.defaults.adapter = async (config) => {
    requests.push([config.method, config.url]);
    if (config.url === 'apiKey/signed-in') return { status: 200, data: { apiKeys: [] }, config };
    if (config.method === 'put') {
      assert.equal(config.url, 'user/signed-in');
      assert.deepEqual(JSON.parse(config.data), { name: updated.name, description: '' });
      await write.promise;
    } else {
      assert.equal(config.url, 'oauth2?me=true');
      if (requests.filter(([, url]) => url === 'oauth2?me=true').length === 1) {
        throw new AxiosError('Profile unavailable', AxiosError.ERR_BAD_RESPONSE, config, null, { status: 503, config });
      }
      await retry.promise;
    }
    return { status: 200, data: updated, config };
  };

  const document = await mountProfileViews(t, load, h(ProfilePage));
  const getRetry = () => [...document.querySelectorAll('button')].find((button) => button.textContent === 'Retry');
  await act(async () => { document.querySelector('button[aria-label="Edit personal information"]').click(); });
  const nameInput = document.querySelector('input[name="name"]');
  await act(async () => {
    nameInput.value = updated.name;
    nameInput.form.requestSubmit();
  });
  assert.equal(requests.filter(([method]) => method === 'put').length, 1);
  await act(async () => { getRetry().click(); });
  assert.equal(requests.filter(([, url]) => url === 'oauth2?me=true').length, 1);
  assert.match(document.querySelector('[role="status"]').textContent, /Loading profile/);

  await act(async () => { write.resolve(); });
  assert.equal(requests.filter(([, url]) => url === 'oauth2?me=true').length, 2);
  assert.match(document.querySelector('header').textContent, /Renamed operator/);
  assert.match(document.querySelector('[role="status"]').textContent, /Loading profile/);
  await act(async () => { retry.resolve(); });
  assert.equal(getRetry(), undefined);
  assert.match(document.querySelector('header').textContent, /Renamed operator/);
  assert.ok(document.querySelector('button[aria-label="Deactivate Email MFA"]'));
  assert.deepEqual(notices, ['Profile updated.']);
});

test('profile saves finish in order and a stale GET cannot roll back the header or MFA badge', async (t) => {
  const { axiosSec, user, useAuthStore, profile, mfa, load } = setup(t, 'admin');
  const { ProfilePage } = load('pages/Profile/ProfilePage');
  const oldReadStarted = deferred();
  const oldRead = deferred();
  const nameWriteStarted = deferred();
  const nameWrite = deferred();
  const disabled = { enabled: false, method: 'email' };
  const enabled = { enabled: true, method: 'email' };
  const oldProfile = { ...user, userTypeProprietaryInfo: { mfa: disabled, mobiles: [] } };
  const renamed = { ...oldProfile, name: 'Updated operator' };
  const latest = { ...renamed, userTypeProprietaryInfo: { mfa: enabled, mobiles: [] } };
  useAuthStore.setState({ user: oldProfile });
  const requests = [];
  let readCount = 0;
  axiosSec.defaults.adapter = async (config) => {
    if (config.url === 'apiKey/signed-in') return { status: 200, data: { apiKeys: [] }, config };
    requests.push([config.method, config.url]);
    if (config.method === 'get') {
      readCount++;
      if (readCount > 1) return { status: 200, data: latest, config };
      oldReadStarted.resolve();
      await oldRead.promise;
      return { status: 200, data: oldProfile, config };
    }
    const payload = JSON.parse(config.data);
    if (payload.name) {
      nameWriteStarted.resolve();
      await nameWrite.promise;
      return { status: 200, data: renamed, config };
    }
    assert.deepEqual(payload, { userTypeProprietaryInfo: { mfa: enabled } });
    return { status: 200, data: latest, config };
  };

  const refresh = useAuthStore.getState().fetchProfile();
  await oldReadStarted.promise;
  const document = await mountProfileViews(t, load, h(ProfilePage));
  assert.match(document.querySelector('[role="status"]').textContent, /Loading profile/);
  const nameSave = profile.updateOwnProfile({ name: renamed.name, description: '' });
  await nameWriteStarted.promise;
  const mfaSave = mfa.updateOwnMfa({ method: 'email' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(requests, [['get', 'oauth2?me=true'], ['put', 'user/signed-in']]);

  await act(async () => {
    nameWrite.resolve();
    assert.deepEqual(await nameSave, renamed);
    assert.deepEqual(await mfaSave, latest);
  });
  assert.deepEqual(requests, [
    ['get', 'oauth2?me=true'], ['put', 'user/signed-in'], ['put', 'user/signed-in'],
  ]);
  await act(async () => { assert.deepEqual(await useAuthStore.getState().fetchProfile(), latest); });
  assert.match(document.querySelector('header').textContent, /Updated operator/);
  await act(async () => {
    oldRead.resolve();
    assert.deepEqual(await refresh, latest);
  });
  assert.equal(readCount, 2);
  assert.match(document.querySelector('header').textContent, /Updated operator/);
  assert.ok(document.querySelector('button[aria-label="Deactivate Email MFA"]'));
  assert.doesNotMatch(document.body.textContent, /Could not load your latest profile|Loading profile/);
});

test('MFA confirmation checks the returned method, enabled state and primary SMS number', () => {
  const { isMfaChangeConfirmed } = createSourceLoader()('api/profileMfa');
  const profile = (enabled, method, ...numbers) => ({
    userTypeProprietaryInfo: { mfa: { enabled, method }, mobiles: numbers.map((number) => ({ number })) },
  });
  const phone = '+12025550123';
  const otherPhone = '+12025550124';
  for (const method of ['email', 'authenticator']) {
    assert.equal(isMfaChangeConfirmed({ method }, profile(true, method)), true);
    assert.equal(isMfaChangeConfirmed({ method }, profile(false, method)), false);
    assert.equal(isMfaChangeConfirmed({ method }, profile(true, 'sms', phone)), false);
  }
  assert.equal(isMfaChangeConfirmed({ method: 'sms', phone }, profile(true, 'sms', phone)), true);
  assert.equal(isMfaChangeConfirmed({ method: 'sms', phone }, profile(true, 'sms', otherPhone, phone)), false);
  assert.equal(isMfaChangeConfirmed({ method: 'sms', phone }, profile(true, 'sms')), false);
  assert.equal(isMfaChangeConfirmed({ method: 'sms', phone }, profile(false, 'sms', phone)), false);
  assert.equal(isMfaChangeConfirmed({ method: 'sms', phone }, profile(true, 'email', phone)), false);
  assert.equal(isMfaChangeConfirmed({ method: '' }, profile(false, 'email')), true);
  assert.equal(isMfaChangeConfirmed({ method: '' }, profile(true, 'email')), false);
  assert.equal(isMfaChangeConfirmed({ method: '' }, { userTypeProprietaryInfo: {} }), false);
  assert.equal(isMfaChangeConfirmed({ method: 'email' }, null), false);
});

for (const { scenario, disable, response, expected, error } of [
  { scenario: 'confirmed activation', response: { enabled: true, method: 'email' },
    expected: ['success', 'Email MFA enabled.'] },
  { scenario: 'mismatched activation', response: { enabled: true, method: 'authenticator' },
    expected: ['warning', 'MFA change could not be confirmed.'] },
  { scenario: 'missing user response', expected: ['warning', 'MFA change could not be confirmed.'] },
  { scenario: 'confirmed deactivation with the previous method', disable: true,
    response: { enabled: false, method: 'email' }, expected: ['success', 'Multi-factor authentication disabled.'] },
  { scenario: 'rejected change', error: 'Email MFA is not available.' },
]) {
  test(`MFA feedback for ${scenario} follows OWSEC's PUT response`, async (t) => {
    const { axiosSec, user, useAuthStore, load } = setup(t, 'admin');
    useAuthStore.setState({ user: { ...user, userTypeProprietaryInfo: { mfa: { enabled: Boolean(disable), method: 'email' } } } });
    const { ProfileMfaSettings } = load('pages/Profile/ProfileMfaSettings');
    const { toaster } = load('components/ui/toaster');
    const notifications = [];
    t.mock.method(toaster, 'success', ({ title }) => { notifications.push(['success', title]); });
    t.mock.method(toaster, 'warning', ({ title }) => { notifications.push(['warning', title]); });
    const requests = [];
    axiosSec.defaults.adapter = async (config) => {
      requests.push([config.method, config.url]);
      if (error) {
        throw new AxiosError('Request rejected', AxiosError.ERR_BAD_REQUEST, config, null, {
          status: 400, data: { ErrorDescription: error }, config,
        });
      }
      const data = response ? { ...user, userTypeProprietaryInfo: { mfa: response } } : undefined;
      return { status: 200, data, config };
    };

    function Settings() {
      const current = useAuthStore((state) => state.user);
      return h(ProfileMfaSettings, { user: current });
    }
    const document = await mountProfileViews(t, load, h(Settings));
    const action = document.querySelector(`button[aria-label="${disable ? 'Deactivate' : 'Activate'} Email MFA"]`);
    await act(async () => { action.click(); });
    const form = document.querySelector('[role="dialog"] form');
    assert.ok(form);
    await act(async () => { form.requestSubmit(); });

    assert.deepEqual(notifications, expected ? [expected] : []);
    assert.deepEqual(requests, [['put', 'user/signed-in']]);
    if (error) {
      assert.equal(document.querySelector('[role="alert"]').textContent, error);
      assert.ok(document.querySelector('[role="dialog"] form'));
    } else {
      assert.equal(document.querySelector('[role="dialog"] form'), null);
      if (response) assert.deepEqual(useAuthStore.getState().user.userTypeProprietaryInfo.mfa, response);
      if (response?.method === 'authenticator') {
        assert.ok(document.querySelector('button[aria-label="Deactivate Authenticator app MFA"]'));
        assert.ok(document.querySelector('button[aria-label="Activate Email MFA"]'));
      }
    }
  });
}

test('a refresh requested during a failed write waits for the next queued save', async (t) => {
  const { axiosSec, user, useAuthStore, profile } = setup(t, 'admin');
  const writeStarted = deferred();
  const firstWrite = deferred();
  const updated = { ...user, notes: [{ note: 'Next save', created: 42 }] };
  const methods = [];
  axiosSec.defaults.adapter = async (config) => {
    methods.push(config.method);
    if (config.method === 'put' && JSON.parse(config.data).name) {
      writeStarted.resolve();
      await firstWrite.promise;
      throw new AxiosError('Write rejected', AxiosError.ERR_BAD_REQUEST, config, null, {
        status: 400, data: { ErrorDescription: 'Write rejected.' }, config,
      });
    }
    return { status: 200, data: updated, config };
  };

  const failed = assert.rejects(profile.updateOwnProfile({ name: 'Rejected', description: '' }), /Write rejected/);
  await writeStarted.promise;
  const refresh = useAuthStore.getState().fetchProfile();
  const nextSave = profile.addOwnProfileNote('Next save');
  assert.deepEqual(methods, ['put']);
  firstWrite.resolve();
  await failed;
  assert.deepEqual(await nextSave, updated);
  assert.deepEqual(await refresh, updated);
  assert.deepEqual(methods, ['put', 'put', 'get']);
});

test('switching sessions drops a late response and prevents a queued write from being sent', async (t) => {
  const { axiosSec, session, user, useAuthStore, profile } = setup(t, 'admin');
  const writeStarted = deferred();
  const write = deferred();
  const requests = [];
  axiosSec.defaults.adapter = async (config) => {
    requests.push([config.url, config.headers.Authorization]);
    writeStarted.resolve();
    await write.promise;
    return { status: 200, data: { ...user, name: 'Old session update' }, config };
  };
  const active = profile.updateOwnProfile({ name: 'Old session update', description: '' });
  await writeStarted.promise;
  const queued = assert.rejects(profile.addOwnProfileNote('Old session note'), /Your session changed/);
  const newUser = { ...user, id: 'new-account', name: 'Other operator' };
  useAuthStore.setState({ ...session, token: 'new-token', user: newUser });
  write.resolve();
  assert.equal(await active, null);
  await queued;
  assert.deepEqual(requests, [['user/signed-in', 'Bearer test-token']]);
  assert.deepEqual(useAuthStore.getState().user, newUser);
});

for (const status of [200, 503]) {
  test(`logout blocks old profile work and a new login can save when the logout DELETE returns ${status}`, async (t) => {
    const { axiosSec, queryClient, user, useAuthStore, profile, keys, mfa } = setup(t, 'admin');
    const writeStarted = deferred();
    const write = deferred();
    const logoutStarted = deferred();
    const logoutDelete = deferred();
    const requests = [];
    localStorage.setItem('access_token', 'test-token');
    queryClient.setQueryData(['private-profile'], 'previous session data');

    axiosSec.defaults.adapter = async (config) => {
      requests.push([config.method, config.url, config.headers.Authorization]);
      const { method, url } = config;
      let data;
      if (method === 'put') {
        assert.equal(url, 'user/signed-in');
        const payload = JSON.parse(config.data);
        if (payload.name === 'Old session update') {
          writeStarted.resolve();
          await write.promise;
        } else {
          assert.equal(payload.name, 'New session update');
        }
        data = { ...user, ...payload };
      } else if (method === 'delete') {
        assert.equal(url, 'oauth2/test-token');
        logoutStarted.resolve();
        await logoutDelete.promise;
        if (status !== 200) {
          throw new AxiosError('Token deletion unavailable', AxiosError.ERR_BAD_RESPONSE, config, null, { status, config });
        }
        data = {};
      } else if (method === 'post' && url === 'oauth2') {
        data = { access_token: 'replacement-token' };
      } else if (url === 'oauth2?me=true') {
        data = user;
      } else {
        assert.equal(url, 'systemEndpoints');
        data = { endpoints: [] };
      }
      return { status: 200, data, config };
    };

    const active = profile.updateOwnProfile({ name: 'Old session update', description: '' });
    await writeStarted.promise;
    const waiting = assert.rejects(profile.addOwnProfileNote('Old session note'), /Your session changed/);
    const logout = useAuthStore.getState().logout();
    assert.equal(useAuthStore.getState().isLoggingOut, true);
    await logoutStarted.promise;
    await assert.rejects(profile.updateOwnProfile({ name: 'Save during logout', description: '' }), /Sign in again/);
    await assert.rejects(keys.listOwnApiKeys(), /Sign in again/);
    await assert.rejects(mfa.startAuthenticatorEnrollment(), /Sign in again/);
    assert.equal(await useAuthStore.getState().fetchProfile(), null);

    write.resolve();
    assert.equal(await active, null);
    await waiting;
    assert.deepEqual(useAuthStore.getState().user, user);
    assert.deepEqual(requests, [
      ['put', 'user/signed-in', 'Bearer test-token'],
      ['delete', 'oauth2/test-token', 'Bearer test-token'],
    ]);

    logoutDelete.resolve();
    await logout;
    assert.equal(useAuthStore.getState().isAuthenticated, false);
    assert.equal(useAuthStore.getState().isLoggingOut, false);
    assert.equal(useAuthStore.getState().token, null);
    assert.equal(useAuthStore.getState().user, null);
    assert.equal(localStorage.getItem('access_token'), null);
    assert.equal(axiosSec.defaults.headers.common.Authorization, undefined);
    assert.equal(queryClient.getQueryData(['private-profile']), undefined);

    assert.equal(await useAuthStore.getState().login({ userId: user.email, password: 'test-password' }), true);
    const saved = await profile.updateOwnProfile({ name: 'New session update', description: '' });
    assert.equal(saved.name, 'New session update');
    assert.equal(useAuthStore.getState().user.name, 'New session update');
    assert.deepEqual(requests.at(-1), ['put', 'user/signed-in', 'Bearer replacement-token']);
  });
}

test('password change submits only the replacement password and preserves OWSEC failures', async (t) => {
  const { axiosSec, useAuthStore, user, profile } = setup(t, 'admin');
  let accepted = false;
  let reads = 0;
  axiosSec.defaults.adapter = async (config) => {
    if (config.method === 'get') {
      reads++;
      return { status: 200, data: user, config };
    }
    assert.equal(config.url, 'user/signed-in');
    assert.deepEqual(JSON.parse(config.data), { currentPassword: 'Replacement1!' });
    if (!accepted) {
      throw new AxiosError('Password rejected', AxiosError.ERR_BAD_REQUEST, config, null, {
        status: 400, data: { ErrorDescription: 'Password rejected.' }, config,
      });
    }
    return { status: 200, data: user, config };
  };
  await assert.rejects(profile.changeOwnPassword('Replacement1!'), /Password rejected/);
  assert.equal(reads, 0);
  accepted = true;
  await profile.changeOwnPassword('Replacement1!');
  assert.equal(reads, 0);
  assert.equal(useAuthStore.getState().token, 'test-token');
});

test('avatar changes refresh the session and invalidate the avatar even when its marker stays unchanged', async (t) => {
  const { axiosSec, queryClient, useAuthStore, user, profile } = setup(t, 'csr');
  let marker = '1';
  let uploadError = 13;
  const key = ['avatar', user.id, marker];
  queryClient.setQueryData(key, 'cached-avatar');
  axiosSec.defaults.adapter = async (config) => {
    if (config.method === 'get') {
      assert.equal(config.url, 'oauth2?me=true');
      return { status: 200, data: { ...user, avatar: marker }, config };
    }
    assert.equal(config.url, 'avatar/signed-in');
    if (config.method === 'post') {
      assert.equal(config.data.get('file').name, 'avatar.png');
      return { status: 200, data: { errorCode: uploadError, errorText: 'Avatar upload could not complete.' }, config };
    }
    assert.equal(config.method, 'delete');
    marker = '';
    return { status: 200, data: {}, config };
  };
  const file = new File(['profile picture'], 'avatar.png', { type: 'image/png' });
  await assert.rejects(profile.uploadOwnAvatar(file), /Avatar upload could not complete/);
  assert.equal(queryClient.getQueryState(key).isInvalidated, false);
  uploadError = 0;
  await profile.uploadOwnAvatar(file);
  assert.equal(useAuthStore.getState().user.avatar, '1');
  assert.equal(queryClient.getQueryState(key).isInvalidated, true);
  await profile.removeOwnAvatar();
  assert.equal(useAuthStore.getState().user.avatar, '');
});

test('invalid avatar selections discard pending changes while picker cancellation preserves them', async (t) => {
  const { axiosSec, queryClient, user, load } = setup(t, 'csr');
  const { QueryClientProvider } = require('@tanstack/react-query');
  const { ProfilePictureDialog } = load('pages/Profile/ProfilePictureDialog');
  const requests = [];
  axiosSec.defaults.adapter = async (config) => {
    requests.push(config.method);
    return { status: 200, data: {}, config };
  };
  const key = ['avatar', user.id, '1'];
  queryClient.setQueryData(key, '/current-avatar.png');
  const avatarQuery = queryClient.getQueryCache().find({ queryKey: key });
  const document = await mountProfileViews(t, load, h(QueryClientProvider, { client: queryClient },
    h(ProfilePictureDialog, { user: { ...user, avatar: '1' }, onClose: () => {}, onSaved: () => {} })));
  t.after(() => avatarQuery.destroy());
  const input = document.querySelector('input[type="file"]');
  const getButton = (label) => [...document.querySelectorAll('button')].find((button) => button.textContent === label);
  const save = getButton('Save');
  const valid = new File(['image fixture'], 'picture.png', { type: 'image/png' });
  const wrongType = new File(['text fixture'], 'picture.txt', { type: 'text/plain' });
  const emptyImage = new File([], 'empty.png', { type: 'image/png' });
  const preview = () => document.querySelector('img[alt="Selected profile picture"]');
  const choose = (files) => act(async () => {
    input.files = files;
    input.dispatchEvent(new document.defaultView.Event('change', { bubbles: true }));
  });

  await choose([valid]);
  assert.equal(save.disabled, false);
  const initialPreview = preview().src;
  await choose([]);
  assert.equal(preview().src, initialPreview);
  assert.equal(save.disabled, false);

  await choose([wrongType]);
  assert.equal(preview(), null);
  assert.equal(save.disabled, true);
  assert.match(document.querySelector('[role="alert"]').textContent, /Choose an image file/);
  await act(async () => { save.click(); });

  await act(async () => { getButton('Remove profile picture').click(); });
  assert.equal(save.disabled, false);
  await choose([]);
  assert.equal(save.disabled, false);
  await choose([emptyImage]);
  assert.equal(save.disabled, true);
  assert.ok(getButton('Remove profile picture'));
  assert.match(document.querySelector('[role="alert"]').textContent, /Choose an image file/);
  await act(async () => { save.click(); });

  await choose([valid]);
  assert.ok(preview());
  assert.equal(save.disabled, false);
  assert.equal(document.querySelector('[role="alert"]'), null);
  assert.deepEqual(requests, []);
});

for (const { label, limit, runtimeEnv, buildEnv } of [
  { label: 'OWSEC default', limit: 2_000_000 },
  { label: 'build-time override', limit: 1_000_000, buildEnv: { VITE_OWSEC_AVATAR_MAXSIZE: '1000000' } },
  { label: 'runtime override', limit: 3_000_000, runtimeEnv: { VITE_OWSEC_AVATAR_MAXSIZE: '3000000' },
    buildEnv: { VITE_OWSEC_AVATAR_MAXSIZE: '1000000' } },
]) {
  test(`avatar preview enforces the exclusive ${label} size limit`, async (t) => {
    const { axiosSec, user, load } = setup(t, 'csr', { runtimeEnv, buildEnv });
    axiosSec.defaults.adapter = async () => assert.fail('Selecting a file must not send an OWSEC request');
    const createPreview = t.mock.method(URL, 'createObjectURL');
    const { ProfilePictureDialog } = load('pages/Profile/ProfilePictureDialog');
    const document = await mountProfileViews(t, load,
      h(ProfilePictureDialog, { user, onClose: () => {}, onSaved: () => {} }));
    const input = document.querySelector('input[type="file"]');
    const save = [...document.querySelectorAll('button')].find((button) => button.textContent === 'Save');
    const preview = () => document.querySelector('img[alt="Selected profile picture"]');
    const choose = (size) => act(async () => {
      input.files = [new File([new Uint8Array(size)], 'picture.png', { type: 'image/png' })];
      input.dispatchEvent(new document.defaultView.Event('change', { bubbles: true }));
    });

    await choose(limit - 1);
    assert.ok(preview());
    assert.equal(save.disabled, false);
    assert.equal(createPreview.mock.callCount(), 1);

    for (const size of [limit, limit + 1]) {
      await choose(size);
      assert.equal(preview(), null);
      assert.equal(save.disabled, true);
      assert.equal(createPreview.mock.callCount(), 1);
      assert.equal(document.querySelector('[role="alert"]').textContent,
        `Choose an image smaller than ${limit.toLocaleString()} bytes.`);
    }
  });
}

test('an unauthenticated write is blocked and an OWSEC denial does not refresh the profile', async (t) => {
  const { axiosSec, session, useAuthStore, profile } = setup(t, 'csr');
  let calls = 0;
  axiosSec.defaults.adapter = async (config) => {
    calls++;
    throw new AxiosError('Access denied', AxiosError.ERR_BAD_REQUEST, config, null, {
      status: 403, data: { ErrorCode: 7 }, config,
    });
  };
  useAuthStore.setState({ isAuthenticated: false });
  await assert.rejects(profile.updateOwnProfile({ name: 'New name', description: '' }), /Sign in again/);
  assert.equal(calls, 0);
  useAuthStore.setState(session);
  await assert.rejects(profile.updateOwnProfile({ name: 'New name', description: '' }), /Access denied/);
  assert.equal(calls, 1);
  assert.equal(useAuthStore.getState().user.name, 'Operator');
});

test('profile notes use the server author and date returned by the write', async (t) => {
  const { axiosSec, user, useAuthStore, profile } = setup(t, 'admin');
  const notes = [{ note: 'Updated deployment notes', created: 1760000000, createdBy: user.email }];
  const calls = [];
  axiosSec.defaults.adapter = async (config) => {
    calls.push([config.method, config.url, config.data && JSON.parse(config.data)]);
    return { config, status: 200, data: { ...user, notes } };
  };
  await profile.addOwnProfileNote(notes[0].note);
  assert.deepEqual(calls, [
    ['put', 'user/signed-in', { notes: [{ note: notes[0].note, created: 0 }] }],
  ]);
  assert.deepEqual(useAuthStore.getState().user.notes, notes);
});

test('API key listing returns the signed-in user’s keys and values without caching them', async (t) => {
  const { axiosSec, queryClient, keys, useAuthStore } = setup(t, 'csr');
  const entry = {
    id: 'test-key', userUuid: 'signed-in', name: 'deploy', description: 'Deployment key',
    expiresOn: 1900000000, lastUse: 0, apiKey: 'fixture-secret', salt: 'fixture-salt',
  };
  let requests = 0;
  axiosSec.defaults.adapter = async (config) => {
    requests++;
    assert.equal(config.method, 'get');
    assert.equal(config.url, 'apiKey/signed-in');
    return { config, status: 200, data: { apiKeys: [entry, { ...entry, userUuid: 'other-user' }] } };
  };
  const result = await keys.listOwnApiKeys();
  assert.deepEqual(result, [{
    id: entry.id, name: entry.name, description: entry.description, expiresOn: entry.expiresOn, lastUse: 0,
    apiKey: entry.apiKey,
  }]);
  assert.deepEqual(queryClient.getQueryCache().getAll(), []);
  useAuthStore.setState({ isAuthenticated: false });
  await assert.rejects(keys.listOwnApiKeys(), /Sign in again/);
  assert.equal(requests, 1);
});

test('API key create, description update, and revoke match the OWSEC contract', async (t) => {
  const { axiosSec, keys } = setup(t, 'admin');
  const calls = [];
  const expiresOn = 1900000000;
  axiosSec.defaults.adapter = async (config) => {
    assert.equal(config.url, 'apiKey/signed-in');
    calls.push([config.method, config.params, config.data && JSON.parse(config.data)]);
    return { config, status: 200, data: { id: 'test-key', name: 'deploy', apiKey: 'fixture-secret' } };
  };
  const created = await keys.createOwnApiKey({ name: 'Deploy', description: '', expiresOn, userUuid: 'other-user' });
  assert.deepEqual(created, { name: 'deploy', value: 'fixture-secret' });
  await keys.updateOwnApiKey('test-key', 'New description');
  await keys.revokeOwnApiKey('test-key');
  assert.deepEqual(calls, [
    ['post', undefined, { userUuid: 'signed-in', name: 'Deploy', description: '', expiresOn }],
    ['put', { keyUuid: 'test-key' }, { id: 'test-key', userUuid: 'signed-in', description: 'New description' }],
    ['delete', { keyUuid: 'test-key' }, undefined],
  ]);
});

for (const { method, label } of [
  { method: 'put', label: 'Edit description for Deploy' },
  { method: 'delete', label: 'Revoke API key Deploy' },
]) {
  for (const transition of ['logout', 'signing in again']) {
    test(`a pending API key ${method} cannot report success after ${transition}`, async (t) => {
      const { axiosSec, user, useAuthStore, load } = setup(t, 'admin');
      const { ProfileApiKeys } = load('pages/Profile/ProfileApiKeys');
      const { toaster } = load('components/ui/toaster');
      const success = t.mock.method(toaster, 'success', () => {});
      const pending = deferred();
      const requests = [];
      const entry = { id: 'test-key', userUuid: user.id, name: 'Deploy', description: 'Old description',
        expiresOn: 1_900_000_000, lastUse: 0, apiKey: 'fixture-secret' };
      axiosSec.defaults.adapter = async (config) => {
        requests.push([config.method, config.url, config.headers.Authorization]);
        if (config.method === 'get') return { config, status: 200, data: { apiKeys: [entry] } };
        assert.equal(config.method, method);
        assert.deepEqual(config.params, { keyUuid: entry.id });
        await pending.promise;
        return { config, status: 200, data: {} };
      };

      const document = await mountProfileViews(t, load, h(ProfileApiKeys));
      await act(async () => { document.querySelector(`button[aria-label="${label}"]`).click(); });
      const form = document.querySelector('[role="dialog"] form, [role="alertdialog"] form');
      assert.ok(form);
      if (method === 'put') form.elements.namedItem('description').value = 'Updated description';
      await act(async () => { form.requestSubmit(); });
      assert.equal(requests.length, 2);

      await act(async () => {
        useAuthStore.setState(transition === 'logout'
          ? { token: null, user: null, isAuthenticated: false }
          : { token: 'replacement-token' });
        pending.resolve();
      });

      assert.match(form.querySelector('[role="alert"]').textContent, /Your session changed/);
      assert.equal(success.mock.callCount(), 0);
      assert.deepEqual(requests, [
        ['get', 'apiKey/signed-in', 'Bearer test-token'],
        [method, 'apiKey/signed-in', 'Bearer test-token'],
      ]);
    });
  }
}

test('an API key list returning 404 after logout does not report an empty list for the old session', async (t) => {
  const { axiosSec, keys, useAuthStore } = setup(t, 'admin');
  const started = deferred();
  const pending = deferred();
  axiosSec.defaults.adapter = async (config) => {
    started.resolve();
    await pending.promise;
    throw new AxiosError('Not found', AxiosError.ERR_BAD_REQUEST, config, null, { status: 404, config });
  };
  const result = assert.rejects(keys.listOwnApiKeys(), /Your session changed/);
  await started.promise;
  useAuthStore.setState({ token: null, user: null, isAuthenticated: false });
  pending.resolve();
  await result;
});

for (const { method, label, notice } of [
  { method: 'post', label: 'Create API key', notice: 'API key created.' },
  { method: 'put', label: 'Edit description for Deploy', notice: 'API key description updated.' },
  { method: 'delete', label: 'Revoke API key Deploy', notice: 'API key revoked.' },
]) {
  test(`after API key ${label.toLowerCase()}, a failed list refresh is recoverable without repeating the write`, async (t) => {
    const { axiosSec, user, load } = setup(t, 'admin');
    const { ProfileApiKeys } = load('pages/Profile/ProfileApiKeys');
    const { toaster } = load('components/ui/toaster');
    const notifications = [];
    t.mock.method(toaster, 'success', ({ title }) => { notifications.push(title); });
    const listing = deferred();
    const existing = { id: 'old-key', userUuid: user.id, name: 'Deploy', description: 'Old description',
      expiresOn: 1_900_000_000, lastUse: 0, apiKey: 'old-fixture-value' };
    const created = { ...existing, id: 'new-key', name: 'Rollout', apiKey: 'new-fixture-value' };
    const updated = { ...existing, description: 'Updated description' };
    const listError = 'API key list is temporarily unavailable.';
    const methods = [];
    let readCount = 0;
    axiosSec.defaults.adapter = async (config) => {
      assert.equal(config.url, 'apiKey/signed-in');
      methods.push(config.method);
      if (config.method === 'get') {
        readCount++;
        if (readCount === 2) {
          await listing.promise;
          throw new AxiosError('List refresh failed', AxiosError.ERR_BAD_RESPONSE, config, null, {
            status: 503, data: { ErrorDescription: listError }, config,
          });
        }
        const apiKeys = readCount === 1 ? [existing]
          : method === 'post' ? [existing, created] : method === 'put' ? [updated] : [];
        return { config, status: 200, data: { apiKeys } };
      }
      assert.equal(config.method, method);
      return { config, status: 200, data: method === 'post' ? created : {} };
    };

    const document = await mountProfileViews(t, load, h(ProfileApiKeys));
    const refresh = document.querySelector('button[aria-label="Refresh API keys"]');
    await act(async () => { document.querySelector(`button[aria-label="${label}"]`).click(); });
    const form = document.querySelector('[role="dialog"] form, [role="alertdialog"] form');
    assert.ok(form);
    if (method === 'post') form.elements.namedItem('name').value = created.name;
    if (method === 'put') form.elements.namedItem('description').value = updated.description;
    await act(async () => { form.requestSubmit(); });
    assert.deepEqual(methods, ['get', method, 'get']);
    assert.deepEqual(notifications, [notice]);
    assert.equal(refresh.disabled, true);
    assert.match(document.querySelector('[role="status"]').textContent, /Loading API keys/);

    await act(async () => { listing.resolve(); });
    assert.equal(document.querySelector('[role="alert"]').textContent, listError);
    assert.equal(refresh.disabled, false);
    assert.deepEqual(notifications, [notice]);

    if (method === 'post') {
      const dialog = document.querySelector('[role="dialog"]');
      const copy = [...dialog.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Copy API key');
      const clipboard = t.mock.method(document.defaultView.navigator.clipboard, 'writeText', async () => {});
      assert.equal(dialog.querySelector('code').textContent, created.apiKey);
      await act(async () => { copy.click(); });
      assert.deepEqual(clipboard.mock.calls.map(({ arguments: args }) => args), [[created.apiKey]]);
      assert.deepEqual(methods, ['get', method, 'get']);
      const close = [...dialog.querySelectorAll('button')].find((button) => button.textContent === 'Close');
      await act(async () => { close.click(); });
    } else {
      assert.equal(document.querySelector('[role="dialog"] form, [role="alertdialog"] form'), null);
    }

    await act(async () => { refresh.click(); });
    assert.deepEqual(methods, ['get', method, 'get', 'get']);
    assert.equal(document.querySelector('[role="alert"]'), null);
    assert.match(document.body.textContent, method === 'post' ? /Rollout/
      : method === 'put' ? /Updated description/ : /No API keys found/);
  });
}

test('authenticator setup reads OWSEC’s QR and follows its verification stages before enabling MFA', async (t) => {
  const { axiosSec, mfa, user, useAuthStore } = setup(t, 'csr');
  const requests = [];
  const config = { enabled: true, method: 'authenticator' };
  axiosSec.defaults.adapter = async (request) => {
    requests.push([request.method, request.url, request.params]);
    const { url, method, params } = request;
    let data;
    if (url === 'totp' && method === 'get') {
      assert.equal(request.responseType, 'blob');
      data = new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], { type: 'image/svg+xml' });
    } else if (url === 'totp') {
      assert.deepEqual(JSON.parse(request.data), {});
      data = params.index === 1 ? { nextIndex: 2, moreCodes: true } : { nextIndex: 2, moreCodes: false };
    } else {
      assert.deepEqual(JSON.parse(request.data), { userTypeProprietaryInfo: { mfa: config } });
      data = { ...user, userTypeProprietaryInfo: { mfa: config, authenticatorSecret: 'test-only-secret' } };
    }
    return { config: request, status: 200, data };
  };
  assert.equal((await mfa.startAuthenticatorEnrollment()).type, 'image/svg+xml');
  assert.deepEqual(await mfa.verifyAuthenticatorCode(1, '012345'), { nextIndex: 2, moreCodes: true });
  assert.deepEqual(await mfa.verifyAuthenticatorCode(2, '654321'), { nextIndex: 2, moreCodes: false });
  const updated = await mfa.updateOwnMfa({ method: 'authenticator' });
  assert.deepEqual(requests, [
    ['get', 'totp', { reset: true }],
    ['put', 'totp', { index: 1, value: '012345' }],
    ['put', 'totp', { index: 2, value: '654321' }],
    ['put', 'user/signed-in', undefined],
  ]);
  assert.deepEqual(updated.userTypeProprietaryInfo.mfa, config);
  assert.equal(useAuthStore.getState().user.userTypeProprietaryInfo.authenticatorSecret, undefined);
});

test('SMS verification sends and checks the phone code, then SMS, email and deactivation send only MFA fields', async (t) => {
  const { axiosSec, mfa, user } = setup(t, 'admin');
  const requests = [];
  const phone = '+12025550123';
  axiosSec.defaults.adapter = async (request) => {
    requests.push([request.method, request.url, request.params, request.data && JSON.parse(request.data)]);
    return { config: request, status: 200, data: user };
  };
  await mfa.sendPhoneVerificationCode(phone);
  await mfa.verifyPhoneCode(phone, '000123');
  await mfa.updateOwnMfa({ method: 'sms', phone });
  await mfa.updateOwnMfa({ method: 'email' });
  await mfa.updateOwnMfa({ method: '' });
  assert.deepEqual(requests.filter(([method]) => method !== 'get'), [
    ['post', 'sms', { validateNumber: true }, { to: phone }],
    ['post', 'sms', { completeValidation: true, validationCode: '000123' }, { to: phone }],
    ['put', 'user/signed-in', undefined, {
      userTypeProprietaryInfo: { mfa: { enabled: true, method: 'sms' }, mobiles: [{ number: phone }] },
    }],
    ['put', 'user/signed-in', undefined, { userTypeProprietaryInfo: { mfa: { enabled: true, method: 'email' } } }],
    ['put', 'user/signed-in', undefined, { userTypeProprietaryInfo: { mfa: { enabled: false, method: '' } } }],
  ]);
});

test('SMS verification rejects an OWSEC error so the caller can retry without saving MFA', async (t) => {
  const { axiosSec, mfa } = setup(t, 'csr');
  const methods = [];
  axiosSec.defaults.adapter = async (request) => {
    methods.push(request.method);
    throw new AxiosError('Code and number could not be validated', AxiosError.ERR_BAD_REQUEST, request, null, {
      status: 400, data: { ErrorCode: 1057 }, config: request,
    });
  };
  await assert.rejects(mfa.verifyPhoneCode('+12025550123', '000123'), /could not be validated/);
  assert.deepEqual(methods, ['post']);
});

test('OWSEC SMS errors show the service description when details contain only the HTTP method', () => {
  const { getApiErrorMessage } = createSourceLoader()('api/errors');
  const error = new AxiosError('Bad request', AxiosError.ERR_BAD_REQUEST, undefined, null, {
    status: 400,
    data: {
      ErrorCode: 400,
      ErrorDescription: '1084: SMS is not enabled in the security service.',
      ErrorDetails: 'POST',
    },
  });
  assert.equal(getApiErrorMessage(error), 'SMS is not enabled in the security service.');
  error.response.data.ErrorDetails = 'SMS provider unavailable.';
  assert.equal(getApiErrorMessage(error), 'SMS provider unavailable.');
});
