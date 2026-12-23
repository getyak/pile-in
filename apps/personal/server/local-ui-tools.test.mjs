import assert from 'node:assert/strict';
import test from 'node:test';
import { localUIAction, smartInspection } from './local-ui-tools.mjs';
import { servePublicRoute, staticDocument } from './local-ui-host.mjs';

test('browser steps only target exact public UI controls, never code or ambient sessions', () => {
  const url = 'https://example.com/';
  const button = { action: 'click', role: 'button', name: 'Continue' };
  const valid = { url, steps: [button] };
  assert.deepEqual(localUIAction('browser_use', valid).arguments, valid);
  for (const args of [{ ...valid, profile: 'default' }, { ...valid, script: 'test' },
    ...['file:///test', 'https://127.0.0.1/', 'http://example.com/', 'https://example.com/?token=synthetic',
      'https://user@example.com/', 'https://example.local/'].map(url => ({ ...valid, url })),
    ...[{}, { ...button, name: '' }, { ...button, action: 'evaluate' }, { ...button, role: 'password' },
      { ...button, text: 'x' }, { ...button, selector: '*' }].map(step => ({ url, steps: [step] }))]) {
    assert.throws(() => localUIAction('browser_use', args), { code: 'invalid_tool_arguments' });
  }
});

test('blocked requests never reach the network', async () => {
  for (const [url, method, type] of [['https://other.example/', 'GET', 'document'], ['https://example.com/', 'POST', 'fetch'],
    ['https://localhost/', 'GET', 'script'], ['https://example.com/', 'GET', 'websocket']]) {
    const route = { request: () => ({ url: () => url, method: () => method, resourceType: () => type }), abort: () => 'blocked' };
    assert.equal(await servePublicRoute(route, 'https://example.com', AbortSignal.abort()), 'blocked');
  }
});

test('Mac actions require one named window, scoped controls and no arbitrary keys', () => {
  const step = { action: 'fill', role: 'AXTextArea', text: 'Sample' };
  const args = { bundleId: 'com.apple.TextEdit', window: 'Sample', steps: [step] };
  assert.deepEqual(localUIAction('computer_use', args).arguments, args);
  for (const change of [{ window: '' }, { window: '*' , bundleId: 'any' }, { bundleId: '/Applications/App' },
    { steps: [] }, { steps: [{ ...step, role: 'AXSecureTextField' }] }, { steps: [{ action: 'press', role: 'AXButton' }] },
    { steps: [{ ...step, text: 'x'.repeat(4001) }] }, { executable: 'other' }]) {
    assert.throws(() => localUIAction('computer_use', { ...args, ...change }), { code: 'invalid_tool_arguments' });
  }
});

test('smart inspection covers only the owner URL and an entirely read-only plan', () => {
  const url = 'https://example.com/docs/example.html';
  const read = { action: 'read', role: 'heading', name: 'Hello' };
  const inspect = (address, steps = [], text = address) =>
    smartInspection({ toolName: 'browser_use', arguments: { url: address, steps } }, text);
  for (const text of ['Read ' + url + ' （仅标题）', 'Read\n' + url, '[Doc](' + url + ')', '<' + url + '>']) {
    assert(inspect(url, [read], text));
  }
  for (const text of [url + "(old)", url + "'extra", url + "（旧版）", '[Doc](' + url + '(old))', url + '，other']) {
    assert(!inspect(url, [read], text));
  }
  assert(inspect('https://example.com/', [], 'Read https://example.com'));
  for (const suffix of ['?q=value', '#token', '/more']) {
    assert(!inspect(url + suffix));
    assert(!inspect(url, [], url + suffix));
  }
  for (const path of ['logout.html', 'oauth/index.html', 'cancel-order.html', 'delete', 'confirm/invite.html', 'send.html']) {
    assert(!inspect('https://example.com/' + path));
  }
  assert(!inspect(url, [], 'https://example.com/elsewhere.html'));
  for (const name of ['Pay', 'Send', 'Sign in', 'Delete', 'Continue']) {
    assert(!inspect(url, [read, { action: 'click', role: 'button', name }]));
  }
  assert(!inspect(url, [{ action: 'fill', role: 'textbox', name: 'Draft', text: 'test' }]));
  assert(!smartInspection({ toolName: 'computer_use' }, url));
});

test('static browser cannot issue a second request, load a script, or switch targets', () => {
  const url = 'https://example.com/';
  const allow = staticDocument(url);
  const request = (type, address = url) => ({ url: () => address, method: () => 'GET', resourceType: () => type });
  assert(!allow(request('script')));
  assert(!allow(request('document', url + 'another.html')));
  assert(allow(request('document')));
  assert(!allow(request('document')));
});
