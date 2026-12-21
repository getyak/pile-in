import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { resolve } from 'node:path';
import vm from 'node:vm';

const repo = resolve(import.meta.dirname, '..');

class StubRequestError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function loadWatch({ api }) {
  const source = readFileSync(resolve(repo, 'apps/personal/src/friends-account-live.ts'), 'utf8');
  const stripped = stripTypeScriptTypes(source);
  const body = stripped.split('\n').filter(line => !/^\s*import\s/.test(line)).join('\n')
    .replace(/^export\s+/gm, '');
  const docListeners = new Map();
  const document = {
    hidden: false,
    addEventListener(type, listener) { if (!docListeners.has(type)) docListeners.set(type, new Set()); docListeners.get(type).add(listener); },
    removeEventListener(type, listener) { docListeners.get(type)?.delete(listener); },
  };
  const context = {
    activeLocale: () => 'zh-Hans',
    api,
    RequestError: StubRequestError,
    subscribeBrowserFriendsAuth: () => () => {},
    document,
    window: { setTimeout, clearTimeout },
    AbortController,
    AbortSignal,
    console,
  };
  vm.runInNewContext(`${body}\n;globalThis.__loaded = { startFriendsRevisionWatch, startBrowserFriendsWatch };`, context,
    { filename: 'friends-account-live.ts' });
  return {
    ...context.__loaded,
    document,
    emit(type, event = {}) { for (const listener of docListeners.get(type) ?? []) listener(event); },
  };
}

function makeAccount(initial, onRefresh) {
  let state = initial;
  const listeners = new Set();
  const refreshes = [];
  return {
    getSnapshot: () => ({ state }),
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async refresh(options = {}) {
      refreshes.push(options);
      if (onRefresh) state = await onRefresh(options, state) ?? state;
      return state;
    },
    setState(next) {
      state = next;
      for (const listener of listeners) listener();
    },
    refreshes,
  };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const plain = value => JSON.parse(JSON.stringify(value));
const signedIn = (code, revision, serviceId = 'svc-one') => ({
  enabled: true, origin: 'https://friends.example.test', auth: { signedIn: true },
  profile: { code }, revision, serviceId, relationships: [],
});

test('a revision change triggers one fresh account read and continues from the new revision', async () => {
  const calls = [];
  const pending = [];
  const watch = loadWatch({
    api: (path, body, method, signal) => {
      calls.push({ path, body, method, signal });
      if (calls.length === 1) return Promise.resolve({ revision: 6, serviceId: 'svc-one' });
      return new Promise(() => {});
    },
  });
  const account = makeAccount(signedIn('A', 5), () => signedIn('A', 6));
  const stop = watch.startFriendsRevisionWatch(account);
  await tick(); await tick();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].path, '/friends/watch');
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(plain(calls[0].body), { revision: 5 });
  assert.equal(account.refreshes.length, 1);
  assert.deepEqual(plain(account.refreshes[0]), { fresh: true });
  assert.deepEqual(plain(calls[1].body), { revision: 6 });
  stop();
  assert.equal(calls[1].signal.aborted, true);
});

test('a heartbeat at the same revision does not re-read the account', async () => {
  const calls = [];
  const watch = loadWatch({
    api: (path, body) => {
      calls.push(body);
      return calls.length === 1 ? Promise.resolve({ revision: 5, serviceId: 'svc-one' }) : new Promise(() => {});
    },
  });
  const account = makeAccount(signedIn('A', 5));
  const stop = watch.startFriendsRevisionWatch(account);
  await tick(); await tick();
  assert.equal(calls.length, 1);
  assert.equal(account.refreshes.length, 0);
  stop();
});

test('a rebuilt service with the same revision forces a fresh snapshot', async () => {
  const calls = [];
  const watch = loadWatch({
    api: (path, body) => {
      calls.push(body);
      return calls.length === 1 ? Promise.resolve({ revision: 5, serviceId: 'svc-two' }) : new Promise(() => {});
    },
  });
  const account = makeAccount(signedIn('A', 5, 'svc-one'), (_options, state) => ({ ...state, serviceId: 'svc-two' }));
  const stop = watch.startFriendsRevisionWatch(account);
  await tick(); await tick();
  assert.equal(account.refreshes.length, 1);
  assert.equal(account.getSnapshot().state.serviceId, 'svc-two');
  assert.equal(calls.length, 2);
  stop();
});

test('hiding the window aborts the watch; showing it refreshes once and starts one watch', async () => {
  const signals = [];
  const calls = [];
  const watch = loadWatch({
    api: (path, body, method, signal) => {
      signals.push(signal); calls.push(body);
      return new Promise(() => {});
    },
  });
  const account = makeAccount(signedIn('A', 5));
  const stop = watch.startFriendsRevisionWatch(account);
  await tick();
  assert.equal(calls.length, 1);
  watch.document.hidden = true;
  watch.emit('visibilitychange');
  assert.equal(signals[0].aborted, true);
  const refreshesAfterHide = account.refreshes.length;
  watch.document.hidden = false;
  watch.emit('visibilitychange');
  await tick();
  assert.equal(account.refreshes.length, refreshesAfterHide + 1);
  assert.deepEqual(plain(account.refreshes.at(-1)), { fresh: true });
  assert.equal(calls.length, 2);
  stop();
  assert.equal(signals[1].aborted, true);
});

test('switching the signed-in account cancels the previous watch and starts one for the new account', async () => {
  const calls = [];
  const signals = [];
  const watch = loadWatch({
    api: (path, body, method, signal) => {
      calls.push(body); signals.push(signal);
      return new Promise(() => {});
    },
  });
  const account = makeAccount(signedIn('A', 5));
  const stop = watch.startFriendsRevisionWatch(account);
  await tick();
  account.setState(signedIn('B', 9));
  await tick();
  assert.equal(signals[0].aborted, true);
  assert.equal(calls.length, 2);
  assert.deepEqual(plain(calls[1]), { revision: 9 });
  stop();
  assert.equal(signals[1].aborted, true);
});
