import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { AxiosError } from 'axios';
import { Window } from 'happy-dom';
import { build } from 'vite';

const rootDir = path.resolve(import.meta.dirname, '..');
const buildDir = await mkdtemp(path.join(rootDir, 'node_modules', '.account-ui-test-'));
const window = new Window({ url: 'http://localhost/#/login' });
for (const key of [
  'document', 'HTMLElement', 'Element', 'ShadowRoot', 'Node', 'Event', 'CustomEvent', 'FormData',
  'MutationObserver', 'ResizeObserver', 'getComputedStyle',
  'localStorage', 'sessionStorage', 'navigator',
]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: window[key] });
}
globalThis.window = window;
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
process.env.NODE_ENV = 'test';

after(async () => {
  await window.happyDOM.close();
  await rm(buildDir, { recursive: true, force: true });
});

// Bundle the real components with the app's JSX and aliases, as in the Dashboard UI tests.
const { output } = await build({
  root: rootDir,
  mode: 'test',
  logLevel: 'error',
  build: { ssr: path.join(import.meta.dirname, 'fixtures', 'account-ui-test-entry.ts'), write: false },
});
const entry = output.find((chunk) => chunk.type === 'chunk' && chunk.isEntry);
const bundlePath = path.join(buildDir, entry.fileName);
await writeFile(bundlePath, entry.code);
const { LoginPage, UsersPage, Toaster, toaster, axiosSec, setApiToken, queryClient, useAuthStore, useUsersUiStore, system } =
  await import(pathToFileURL(bundlePath));
const { act, createElement: h } = await import('react');
const { createRoot } = await import('react-dom/client');
const { ChakraProvider } = await import('@chakra-ui/react');
const { QueryClientProvider } = await import('@tanstack/react-query');
const { MemoryRouter } = await import('react-router-dom');

const operator = { id: 'operator', name: 'Operator', email: 'operator@example.test', userRole: 'admin' };
const managedUser = {
  id: 'managed', name: 'Managed User', email: 'managed@example.test', userRole: 'csr',
  createdBy: operator.id, suspended: false, validated: true,
  userTypeProprietaryInfo: { mfa: { enabled: true, method: 'authenticator' } },
};
const originalPassword = 'Temporary1!';
const replacement = 'Replacement2!';

async function until(verify) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      return verify();
    } catch (error) {
      if (attempt === 99) throw error;
      await act(async () => { await delay(10); });
    }
  }
}

async function mount(t, Page, respond, { actor = null, target } = {}) {
  const host = window.document.body.appendChild(window.document.createElement('div'));
  const root = createRoot(host);
  const requests = [];
  const adapter = axiosSec.defaults.adapter;
  const defaults = queryClient.getDefaultOptions();
  const removedQueries = new Set();
  const unsubscribe = queryClient.getQueryCache().subscribe(({ type, query }) => {
    if (type === 'removed') removedQueries.add(query);
  });
  queryClient.setDefaultOptions({
    ...defaults,
    queries: { ...defaults.queries, retryDelay: 0, gcTime: Infinity },
    mutations: { ...defaults.mutations, gcTime: Infinity },
  });
  useAuthStore.setState({ user: actor, isAuthenticated: Boolean(actor) });
  useUsersUiStore.setState({ selectedUserId: target?.id ?? null });
  axiosSec.defaults.adapter = async (config) => {
    const request = {
      url: config.url,
      method: config.method,
      params: config.params,
      body: typeof config.data === 'string' ? JSON.parse(config.data) : config.data,
    };
    requests.push(request);
    const { status = 200, data } = await respond(request);
    const response = { status, data, config, headers: {} };
    if (status >= 400) throw new AxiosError('Request rejected', AxiosError.ERR_BAD_REQUEST, config, null, response);
    return response;
  };

  t.after(async () => {
    await act(async () => {
      toaster.remove();
      root.unmount();
    });
    host.remove();
    queryClient.clear();
    unsubscribe();
    // A 403 can remove a query before the component unmounts. Clear its GC timer
    // again after the corresponding observer has detached.
    for (const query of removedQueries) query.destroy();
    queryClient.setDefaultOptions(defaults);
    axiosSec.defaults.adapter = adapter;
    setApiToken(null);
    useAuthStore.setState(useAuthStore.getInitialState(), true);
    useUsersUiStore.getState().resetUsersUiState();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  await act(async () => {
    root.render(h(ChakraProvider, { value: system },
      h(QueryClientProvider, { client: queryClient },
        h(MemoryRouter, { initialEntries: [actor ? '/users' : '/login'] }, h(Page), h(Toaster)))));
  });
  return { host, requests };
}

const button = (label, scope = window.document) => [...scope.querySelectorAll('button')]
  .find((element) => (element.getAttribute('aria-label') || element.textContent.trim()) === label);
const getButton = (label, scope) => {
  const element = button(label, scope);
  assert.ok(element, `Expected button: ${label}`);
  return element;
};
const click = async (label, scope) => {
  const element = getButton(label, scope);
  assert.equal(element.disabled, false, `Expected enabled button: ${label}`);
  await act(async () => { element.click(); });
};
const enter = async (input, value) => {
  assert.ok(input);
  await act(async () => {
    // Drive the controlled input through React's change listener.
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
};
const dialog = () => window.document.querySelector('[role=alertdialog][data-state=open]');
const alertText = (host) => [...host.querySelectorAll('[role=alert]')].map((element) => element.textContent).join(' ');

async function startLogin(host, { revealPassword = false, password = originalPassword } = {}) {
  await enter(host.querySelector('input[type=text]'), operator.email);
  await enter(host.querySelector('input[type=password]'), password);
  if (revealPassword) await click('Show', host);
  await click('Sign In', host);
}

async function submitReplacement(host, newPassword = replacement) {
  await until(() => assert.equal(getButton('Change password', host).disabled, false));
  const [password, confirmation] = host.querySelectorAll('input[autocomplete=new-password]');
  await enter(password, newPassword);
  await enter(confirmation, newPassword);
  await click('Change password', host);
}

const mfaCodeInput = (host) => host.querySelector('input[placeholder="123456"]');

async function submitMfaCode(host, code = '123456') {
  await until(() => assert.equal(getButton('Verify & Continue', host).disabled, false));
  await enter(mfaCodeInput(host), code);
  await click('Verify & Continue', host);
}

function assertCleanSignIn(host) {
  assert.equal(getButton('Sign In', host).disabled, false);
  const password = host.querySelector('input[name=password]');
  assert.ok(password);
  assert.equal(password.value, '');
  assert.equal(password.type, 'password');
  assert.ok(button('Show', host));
  assert.equal(mfaCodeInput(host), null);
  assert.equal(button('Verify & Continue', host), undefined);
}

test('required password change renders validation and OWSEC rejection messages', async (t) => {
  const { host, requests } = await mount(t, LoginPage, ({ url, body }) => {
    if (url === 'oauth2?requirements=true') return { data: { passwordPattern: '^.{12,}$' } };
    assert.equal(url, 'oauth2');
    if (!body.newPassword) {
      assert.deepEqual(body, { userId: operator.email, password: originalPassword });
      return { status: 403, data: { ErrorCode: 1, ErrorDetails: 'POST', ErrorDescription: '1: Password change required.' } };
    }
    return { status: 403, data: { ErrorCode: 3, ErrorDetails: 'POST', ErrorDescription: '3: Password already used.' } };
  });

  await startLogin(host);
  await until(() => assert.equal(getButton('Change password', host).disabled, false));
  assert.match(host.querySelector('h1').textContent, /Change your password/);
  const [password, confirmation] = host.querySelectorAll('input[autocomplete=new-password]');
  await enter(password, 'Short1!');
  await enter(confirmation, 'Short1!');
  await click('Change password', host);
  assert.match(alertText(host), /meets the password policy/);
  await enter(password, replacement);
  await click('Change password', host);
  assert.match(alertText(host), /Passwords must match/);
  assert.equal(requests.filter(({ url }) => url === 'oauth2').length, 1);

  await enter(confirmation, replacement);
  await click('Change password', host);
  await until(() => assert.match(alertText(host), /Password already used\./));
  assert.ok(button('Change password', host));
  assert.deepEqual(requests.filter(({ url }) => url === 'oauth2').at(-1).body, {
    userId: operator.email, password: originalPassword, newPassword: replacement,
  });

  await click('Back to sign in', host);
  assert.equal(host.querySelector('input[type=password]').value, '');
  assert.ok(button('Sign In', host));
  assert.equal(alertText(host), '');
});

test('pending email verification renders its sign-in guidance', async (t) => {
  const { host } = await mount(t, LoginPage, () => ({
    status: 403,
    data: { ErrorCode: 4, ErrorDetails: 'POST', ErrorDescription: '4: Username pending verification.' },
  }));
  await startLogin(host);
  await until(() => assert.match(alertText(host), /Verify your email before signing in/));
  assert.ok(button('Sign In', host));
  assert.equal(button('Change password', host), undefined);
});

test('retrying an unavailable password policy restores client-side validation', async (t) => {
  let policyAvailable = false;
  const { host, requests } = await mount(t, LoginPage, ({ url }) => {
    if (url === 'oauth2?requirements=true') {
      return policyAvailable
        ? { data: { passwordPattern: '^.{16,}$' } }
        : { status: 503, data: { ErrorDescription: 'Policy service unavailable.' } };
    }
    assert.equal(url, 'oauth2');
    return { status: 403, data: { ErrorCode: 1, ErrorDescription: '1: Password change required.' } };
  });

  await startLogin(host);
  await until(() => assert.match(host.querySelector('[role=status]')?.textContent ?? '', /Password policy is unavailable/));
  const policyRequests = () => requests.filter(({ url }) => url === 'oauth2?requirements=true').length;
  const requestsBeforeRetry = policyRequests();
  assert.ok(requestsBeforeRetry > 0);
  policyAvailable = true;
  await click('Retry', host);
  await until(() => {
    assert.ok([...host.querySelectorAll('a')].some((link) => link.textContent === 'Password policy'));
    assert.equal(button('Retry', host), undefined);
  });
  assert.equal(policyRequests(), requestsBeforeRetry + 1);

  const [password, confirmation] = host.querySelectorAll('input[autocomplete=new-password]');
  await enter(password, replacement);
  await enter(confirmation, replacement);
  await click('Change password', host);
  assert.match(alertText(host), /meets the password policy/);
  assert.equal(requests.filter(({ url }) => url === 'oauth2').length, 1);
});

test('a password change timeout returns to sign-in and explains how to recover', async (t) => {
  const { host, requests } = await mount(t, LoginPage, ({ url, body }) => {
    if (url === 'oauth2?requirements=true') return { data: { passwordPattern: '^.{12,}$' } };
    assert.equal(url, 'oauth2');
    if (body.newPassword) throw new AxiosError('Request timed out', AxiosError.ECONNABORTED);
    return { status: 403, data: { ErrorCode: 1, ErrorDescription: '1: Password change required.' } };
  });

  await startLogin(host, { revealPassword: true });
  await submitReplacement(host);
  await until(() => {
    assert.equal(getButton('Sign In', host).disabled, false);
    assert.match(alertText(host), /Unable to confirm whether your password was changed/);
    assert.match(alertText(host), /signing in with your new password; if that fails, sign in with your previous password/);
  });
  assert.equal(button('Change password', host), undefined);
  assert.equal(host.querySelector('input[type=text]').value, operator.email);
  assertCleanSignIn(host);
  assert.equal(requests.filter(({ body }) => body?.newPassword).length, 1);
});

test('a wrong MFA code allows retry on the same challenge and Back to sign in clears credentials', async (t) => {
  const { host, requests } = await mount(t, LoginPage, ({ url }) => {
    if (url === 'oauth2') return { data: { uuid: 'challenge', method: 'authenticator' } };
    assert.equal(url, 'oauth2?completeMFAChallenge=true');
    return { status: 403, data: { ErrorCode: 12, ErrorDetails: 'POST', ErrorDescription: '12: MFA failure.' } };
  });

  await startLogin(host, { revealPassword: true });
  await submitMfaCode(host, '000000');
  await until(() => assert.match(alertText(host), /Access denied/));
  await submitMfaCode(host, '000001');
  await until(() => assert.match(alertText(host), /Access denied/));
  assert.deepEqual(requests.filter(({ url }) => url === 'oauth2?completeMFAChallenge=true').map(({ body }) => body), [
    { uuid: 'challenge', answer: '000000' },
    { uuid: 'challenge', answer: '000001' },
  ]);
  await click('Back to sign in', host);
  assertCleanSignIn(host);
  assert.equal(alertText(host), '');
});

const passwordChangeRequired = {
  status: 403,
  data: { ErrorCode: 1, ErrorDescription: '1: Password change required.' },
};

for (const { description, revealPassword, outcome, message } of [
  { description: 'a profile failure with Show enabled', revealPassword: true, outcome: 'profile', message: /Profile service unavailable/ },
  { description: 'a profile failure with the password masked', revealPassword: false, outcome: 'profile', message: /Profile service unavailable/ },
  { description: 'an MFA timeout', revealPassword: true, outcome: 'timeout', message: /Request timed out/ },
  { description: 'cancelling MFA', revealPassword: true, outcome: 'cancel', message: /^$/ },
]) {
  test(`password change followed by ${description} returns to a clean sign-in`, async (t) => {
    const { host, requests } = await mount(t, LoginPage, ({ url, body }) => {
      if (url === 'oauth2?requirements=true') return { data: { passwordPattern: '^.{12,}$' } };
      if (url === 'oauth2') {
        if (body.newPassword) {
          assert.deepEqual(body, { userId: operator.email, password: originalPassword, newPassword: replacement });
          return { data: { uuid: 'after-change', method: 'authenticator' } };
        }
        if (body.password === replacement) return { data: { uuid: 'fresh-challenge', method: 'authenticator' } };
        return passwordChangeRequired;
      }
      if (url === 'oauth2?completeMFAChallenge=true') {
        assert.deepEqual(body, { uuid: 'after-change', answer: '123456' });
        if (outcome === 'timeout') throw new AxiosError('Request timed out', AxiosError.ECONNABORTED);
        assert.equal(outcome, 'profile');
        return { data: { access_token: 'test-token' } };
      }
      if (url === 'systemEndpoints') return { data: { endpoints: [] } };
      assert.equal(url, 'oauth2?me=true');
      return { status: 503, data: { ErrorDescription: 'Profile service unavailable.' } };
    });

    await startLogin(host, { revealPassword });
    await submitReplacement(host);
    await until(() => assert.ok(mfaCodeInput(host)));
    if (outcome === 'cancel') {
      await enter(mfaCodeInput(host), '123456');
      await click('Back to sign in', host);
    } else {
      await submitMfaCode(host);
    }
    await until(() => assert.ok(button('Sign In', host)));
    assertCleanSignIn(host);
    assert.match(alertText(host), message);
    assert.equal(requests.filter(({ url }) => url === 'oauth2?me=true').length, outcome === 'profile' ? 1 : 0);
    assert.equal(requests.filter(({ url }) => url === 'oauth2?completeMFAChallenge=true').length, outcome === 'cancel' ? 0 : 1);

    await startLogin(host, { password: replacement });
    await until(() => assert.ok(button('Verify & Continue', host)));
    assert.equal(mfaCodeInput(host).value, '');
    assert.equal(alertText(host), '');
  });
}

test('a password change required during MFA can use the current credential and start a fresh challenge', async (t) => {
  const secondReplacement = 'Replacement3!';
  let changes = 0;
  const { host, requests } = await mount(t, LoginPage, ({ url, body }) => {
    if (url === 'oauth2?requirements=true') return { data: { passwordPattern: '^.{12,}$' } };
    if (url === 'oauth2') {
      if (body.newPassword) changes++;
      return { data: { uuid: `challenge-${changes}`, method: 'authenticator' } };
    }
    assert.equal(url, 'oauth2?completeMFAChallenge=true');
    assert.deepEqual(body, { uuid: `challenge-${changes}`, answer: '123456' });
    return passwordChangeRequired;
  });

  await startLogin(host, { revealPassword: true });
  await submitMfaCode(host);
  await submitReplacement(host);
  await until(() => assert.ok(button('Verify & Continue', host)));
  assert.equal(mfaCodeInput(host).value, '');
  await submitMfaCode(host);
  await submitReplacement(host, secondReplacement);
  await until(() => assert.ok(button('Verify & Continue', host)));
  assert.equal(mfaCodeInput(host).value, '');
  assert.deepEqual(requests.filter(({ body }) => body?.newPassword).map(({ body }) => body), [
    { userId: operator.email, password: originalPassword, newPassword: replacement },
    { userId: operator.email, password: replacement, newPassword: secondReplacement },
  ]);
});

async function mountUsers(t, actor, target = managedUser, respondToWrite) {
  const app = await mount(t, UsersPage, (request) => {
    if (request.url.startsWith('users?')) return { data: { users: [target] } };
    if (request.url === 'oauth2?requirements=true') return { data: { passwordPattern: '^.{12,}$' } };
    assert.ok(respondToWrite, `Unexpected OWSEC request: ${request.method} ${request.url}`);
    return respondToWrite(request);
  }, { actor, target });
  await until(() => assert.ok(app.host.textContent.includes(
    actor.id === target.id ? 'No users in directory' : target.email,
  )));
  return app;
}

for (const { description, actor, target, visible } of [
  { description: 'ROOT managing another account', actor: { ...operator, userRole: 'root' }, visible: true },
  { description: 'ADMIN managing a non-ROOT account they created', actor: operator, visible: true },
  { description: 'ADMIN viewing someone else’s account', actor: operator, target: { ...managedUser, createdBy: 'other-admin' }, visible: false },
  { description: 'ADMIN viewing an account with no recorded creator', actor: operator, target: { ...managedUser, createdBy: undefined }, visible: false },
  { description: 'ADMIN viewing a ROOT account', actor: operator, target: { ...managedUser, userRole: 'root' }, visible: false },
  { description: 'CSR viewing an account', actor: { ...operator, userRole: 'csr' }, visible: false },
  { description: 'ROOT viewing their own account', actor: { ...operator, userRole: 'root' }, target: { ...operator, userRole: 'root' }, visible: false },
]) {
  test(`user actions visibility for ${description}`, async (t) => {
    const { host } = await mountUsers(t, actor, target);
    assert.equal(Boolean(button('User actions', host)), visible);
  });
}

async function openUserActions() {
  await click('User actions');
  return until(() => {
    const menu = window.document.querySelector('[role=menu][data-state=open]');
    assert.ok(menu, 'Expected the user actions menu to open');
    return menu;
  });
}

async function getResetMfaItem() {
  const menu = await openUserActions();
  const item = [...menu.querySelectorAll('[role=menuitem]')].find((node) => node.textContent.trim() === 'Reset MFA');
  assert.ok(item, 'Expected Reset MFA in the open menu');
  return item;
}

async function openResetMfa() {
  const item = await getResetMfaItem();
  assert.notEqual(item.getAttribute('aria-disabled'), 'true');
  await act(async () => {
    item.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
  });
  await until(() => assert.ok(item.hasAttribute('data-highlighted'), 'Expected Reset MFA to be selected'));
  await act(async () => { item.click(); });
  return until(() => {
    const activeDialog = dialog();
    assert.ok(activeDialog, 'Expected Reset MFA confirmation');
    return activeDialog;
  });
}

for (const { description, info, enabled } of [
  { description: 'no MFA data', info: undefined, enabled: false },
  { description: 'MFA off, no method or mobiles', info: { mfa: { enabled: false, method: '' }, mobiles: [] }, enabled: false },
  { description: 'a registered mobile with MFA off', info: { mfa: { enabled: false }, mobiles: [{ number: '+12025550123' }] }, enabled: true },
  { description: 'a configured method with MFA off', info: { mfa: { enabled: false, method: 'email' } }, enabled: true },
]) {
  test(`Reset MFA eligibility for ${description}`, async (t) => {
    const { requests } = await mountUsers(t, operator, { ...managedUser, userTypeProprietaryInfo: info });
    const item = await getResetMfaItem();
    assert.equal(item.getAttribute('aria-disabled') === 'true', !enabled);
    if (!enabled) {
      await act(async () => { item.click(); });
      assert.equal(dialog(), null);
      assert.equal(requests.filter(({ method }) => method === 'put').length, 0);
    }
  });
}

for (const { state, flags, label } of [
  { state: 'pending verification', flags: { waitingForEmailCheck: true }, label: 'Resend verification email' },
  { state: 'unverified without a pending flag', flags: { validated: false }, label: 'Resend verification email' },
  { state: 'verified', flags: { validated: true }, label: 'Re-validate email' },
  { state: 'unknown', flags: { validated: undefined }, label: 'Send verification email' },
]) {
  test(`the email verification action matches the ${state} state`, async (t) => {
    await mountUsers(t, operator, { ...managedUser, ...flags });
    const menu = await openUserActions();
    const emailActions = [...menu.querySelectorAll('[role=menuitem]')]
      .map((item) => item.textContent.trim())
      .filter((text) => ['Resend verification email', 'Re-validate email', 'Send verification email'].includes(text));
    assert.deepEqual(emailActions, [label]);
  });
}

test('cancelling Reset MFA closes the confirmation without a write', async (t) => {
  const { requests } = await mountUsers(t, operator);
  const confirmation = await openResetMfa();
  assert.match(confirmation.textContent, /remove all registered mobile numbers/);
  await click('Cancel', confirmation);
  await until(() => assert.equal(dialog(), null));
  assert.equal(requests.filter(({ method }) => method === 'put').length, 0);
});

test('Escape cancels Reset MFA and restores focus to the actions button', async (t) => {
  const { host, requests } = await mountUsers(t, operator);
  const trigger = getButton('User actions', host);
  const confirmation = await openResetMfa();
  const cancel = getButton('Cancel', confirmation);
  await until(() => assert.equal(window.document.activeElement, cancel));
  await act(async () => {
    cancel.dispatchEvent(new window.KeyboardEvent('keydown', {
      key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
    }));
  });
  await until(() => {
    assert.equal(dialog(), null);
    assert.equal(window.document.activeElement, trigger);
  });
  assert.equal(requests.filter(({ method }) => method === 'put').length, 0);
});

test('successful Reset MFA refreshes the user directory and disables another reset', async (t) => {
  let target = {
    ...managedUser,
    userTypeProprietaryInfo: { ...managedUser.userTypeProprietaryInfo, mobiles: [{ number: '+12025550123' }] },
  };
  const { host, requests } = await mount(t, UsersPage, ({ url, method }) => {
    if (method === 'get' && url.startsWith('users?')) return { data: { users: [target] } };
    assert.equal(method, 'put');
    assert.equal(url, 'user/managed');
    target = { ...target, userTypeProprietaryInfo: { mfa: { enabled: false }, mobiles: [] } };
    return { data: target };
  }, { actor: operator, target });
  const mfaCount = () => [...host.querySelectorAll('p')].find((node) => node.textContent === 'MFA Enabled')
    ?.nextElementSibling?.textContent;

  await until(() => assert.equal(mfaCount(), '1 of 1'));
  const confirmation = await openResetMfa();
  await click('Reset MFA', confirmation);
  await until(() => {
    assert.equal(dialog(), null);
    assert.match(window.document.body.textContent, /MFA reset\./);
    assert.equal(mfaCount(), '0 of 1');
  });
  assert.deepEqual(requests.filter(({ method }) => method === 'put'), [{
    url: 'user/managed', method: 'put', params: { resetMFA: true }, body: {},
  }]);
  const writeIndex = requests.findIndex(({ method }) => method === 'put');
  assert.ok(requests.slice(writeIndex + 1).some(({ method, url }) => method === 'get' && url.startsWith('users?')));
  assert.equal((await getResetMfaItem()).getAttribute('aria-disabled'), 'true');
});

test('Reset MFA blocks a second confirmation while the request is pending and shows a denial', async (t) => {
  let respondToReset;
  const resetResponse = new Promise((resolve) => { respondToReset = resolve; });
  const { requests } = await mountUsers(t, operator, managedUser, () => resetResponse);
  const confirmation = await openResetMfa();
  const submit = getButton('Reset MFA', confirmation);
  await act(async () => { submit.click(); });
  await until(() => assert.equal(submit.disabled, true));
  await act(async () => { submit.click(); });
  assert.deepEqual(requests.filter(({ method }) => method === 'put'), [{
    url: 'user/managed', method: 'put', params: { resetMFA: true }, body: {},
  }]);

  await act(async () => {
    respondToReset({ status: 403, data: { ErrorCode: 7, ErrorDescription: 'Access denied.' } });
  });
  await until(() => {
    assert.match(window.document.body.textContent, /User action failed/);
    assert.match(window.document.body.textContent, /Access denied/);
  });
  assert.equal(requests.filter(({ method }) => method === 'put').length, 1);
});
