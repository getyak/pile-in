import test from 'node:test';
import assert from 'node:assert/strict';
import { webAction } from './web-tools.mjs';

test('web research maps only validated public inputs to the two fixed Exa operations', () => {
  assert.deepEqual(webAction('web_search', { query: '  coffee  ' }), {
    toolName: 'web_search_exa', arguments: { query: 'coffee', objective: 'coffee', numResults: 5 },
  });
  assert.deepEqual(webAction('web_fetch', { url: 'https://example.com/page?q=1#private', offset: 1000 }), {
    toolName: 'web_fetch_exa', arguments: { urls: ['https://example.com/page?q=1'], offset: 1000 },
  });
  for (const args of [{ query: ' ' }, { query: 'ok', numResults: 0 }, { query: 'ok', numResults: 11 }, { query: 'ok', toolName: 'other' }]) {
    assert.throws(() => webAction('web_search', args), { code: 'invalid_tool_input' });
  }
  for (const url of ['file:///tmp/file', 'http://localhost', 'http://example.local', 'https://[::1]', 'http://127.1',
    'https://user:pass@example.com', 'https://example.com/?access_token=x', 'https://example.com/?X-Amz-Signature=x']) {
    assert.throws(() => webAction('web_fetch', { url }), { code: 'invalid_web_url' });
  }
  assert.throws(() => webAction('web_fetch', { url: 'https://example.com/', headers: {} }), { code: 'invalid_tool_input' });
});

const { searchWeb, fetchPage, publicAddress } = await import(process.env.DSH_TEST_DESKTOP === '1'
  ? '../../desktop/out/main/personal/web-providers.mjs' : './web-providers.mjs');

test('DSH Search sends only approved fields and this profile’s authorization to the fixed DeepSeek endpoint', async t => {
  const profile = { provider: 'deepseek', url: 'https://api.deepseek.com/v1', verifiedAt: 'test', credentialRef: 'fixture' };
  const vault = { authorization(current) { assert.equal(current, profile); return { Authorization: 'Bearer synthetic' }; } };
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options });
    return Response.json({ results: [{ title: 'Example', url: 'https://example.com/', snippet: 'Synthetic result', date: null }] });
  });
  await assert.rejects(searchWeb({ ...profile, provider: 'custom' }, vault, 'topic', 3));
  await assert.rejects(searchWeb({ ...profile, url: 'https://example.com' }, vault, 'topic', 3));
  const response = await searchWeb(profile, vault, 'topic', 3);
  assert.equal(requests.length, 1);
  const [{ url, options }] = requests;
  assert.equal(url, 'https://api.deepseek.com/v1/tools/search');
  assert.equal(options.headers.Authorization, 'Bearer synthetic');
  assert.equal(options.redirect, 'error');
  assert.deepEqual(JSON.parse(options.body), { query: 'topic', count: 3, need_content: false });
  assert.match(response.content[0].text, /Synthetic result/);
  assert.doesNotMatch(JSON.stringify(response), /Bearer/);
});

test('local web requests reject non-public addresses, new origins and non-text bodies', async () => {
  for (const ip of ['127.0.0.1', '0.0.0.0', '10.0.0.1', '192.168.0.1', '169.254.1.1', '100.64.0.1', '198.18.0.1',
    '::1', 'fc00::1', '2001:db8::1', '::ffff:127.0.0.1', '64:ff9b::1', 'fe80::1']) assert.equal(publicAddress(ip), false, ip);
  assert.ok(publicAddress('8.8.8.8') && publicAddress('2606:4700:4700::1111'));
  const signal = new AbortController().signal;
  const page = 'https://example.com/';
  const stub = (statusCode, headers) => async () => ({ statusCode, headers, destroy() {} });
  await assert.rejects(fetchPage(page, 0, signal, stub(302, { location: 'https://other.example/' })), /origin/);
  await assert.rejects(fetchPage(page, 0, signal, stub(302, { location: '/?token=private' })), /Invalid web target/);
  await assert.rejects(fetchPage(page, 0, signal, stub(200, { 'content-type': 'image/png' })), /Unsupported/);
  await assert.rejects(fetchPage(page, 0, AbortSignal.abort(), stub(200, {})), { name: 'AbortError' });
});
