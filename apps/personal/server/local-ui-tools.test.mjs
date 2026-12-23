import assert from 'node:assert/strict';
import test from 'node:test';
import { localUIAction } from './local-ui-tools.mjs';
import { servePublicRoute } from './local-ui-host.mjs';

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
