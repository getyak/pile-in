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
