// Bundled only in the owner utility. No renderer, model or remote runner chooses
// headers, a dispatcher, a credential source, or a Search endpoint.
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import ipaddr from 'ipaddr.js';
import { DeepSeekSearchApiProvider, DEEPSEEK_SEARCH_REQUESTS_PER_SECOND } from '@deepseek-ai/dsh-web-deepseek-api';
import { formatFetchOutput, formatSearchOutput } from '@deepseek-ai/dsh-tool-web';

const result = text => ({ content: [{ type: 'text', text }] });
const sources = new WeakMap();
export async function searchWeb(profile, vault, query, count, signal) {
  // Follow the active profile only. Do not consult ambient account credentials,
  // the user's original message or another Agent's key.
  if (profile?.provider !== 'deepseek' || profile.url !== 'https://api.deepseek.com/v1' ||
      !profile.verifiedAt || !profile.credentialRef) throw new Error('DeepSeek profile unavailable');
  let providers = sources.get(vault);
  if (!providers) sources.set(vault, providers = new Map());
  let provider = providers.get(profile.credentialRef);
  if (!provider) {
    provider = new DeepSeekSearchApiProvider(() => ({
      auth: { sources: [{ kind: 'api-key', resolve: async () => ({
        kind: 'api-key', endpoint: 'https://api.deepseek.com/v1/tools/search', headers: vault.authorization(profile),
      }) }] },
      guidance: { subject: 'Search', plugin: 'Pile In', custom: false },
      count: 10, requestsPerSecond: DEEPSEEK_SEARCH_REQUESTS_PER_SECOND,
    }));
    providers.set(profile.credentialRef, provider);
  }
  const response = await provider.search({ query, maxResults: count }, signal);
  return result(formatSearchOutput(response).slice(0, 32000));
}

export function publicAddress(address) {
  if (!ipaddr.isValid(address)) return false;
  const ip = ipaddr.parse(address);
  if (ip.range() !== 'unicast') return false;
  if (ip.kind() === 'ipv4') return !ip.match(ipaddr.parse('192.0.0.0'), 24);
  return ip.match(ipaddr.parse('2000::'), 3) && !ip.match(ipaddr.parse('2001::'), 23) &&
    !ip.match(ipaddr.parse('3fff::'), 20);
}

// This callback supplies the socket's actual addresses. There is no second
// DNS lookup, connection reuse, proxy, cookie jar, or automatic redirect.
export function publicLookup(host, options, done) {
  lookup(host, { all: true }).then(records => {
    if (!records.length || !records.every(item => publicAddress(item.address))) {
      return done(new Error('Non-public address'));
    }
    if (options.all) return done(null, records);
    const selected = records.find(item => !options.family || item.family === options.family);
    if (!selected) return done(new Error('No public address'));
    done(null, selected.address, selected.family);
  }, done);
}

function getPage(url, signal) {
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    client.get(url, { agent: false, lookup: publicLookup, signal,
      headers: { 'user-agent': 'Pile-In/1.0', accept: 'text/html, text/plain, text/markdown, application/json' },
    }, resolve).once('error', reject);
  });
}

export async function fetchPage(address, offset, signal, request = getPage) {
  let url = new URL(address);
  for (let hop = 0; ; hop++) {
    signal.throwIfAborted();
    if (!['https:', 'http:'].includes(url.protocol) || url.port || url.username || url.password ||
        !url.hostname.includes('.') || ipaddr.isValid(url.hostname)) throw new Error('Invalid web target');
    const response = await request(url, signal);
    try {
      const statusCode = response.statusCode;
      if ([301, 302, 303, 307, 308].includes(statusCode)) {
        if (hop >= 5 || !response.headers.location) throw new Error('Redirect limit');
        const next = new URL(response.headers.location, url);
        if (next.origin !== url.origin) throw new Error('New origin requires separate approval');
        url = next;
        continue;
      }
      if (statusCode < 200 || statusCode >= 300) throw new Error('Page unavailable');
      const type = response.headers['content-type'] || '';
      const mime = type.split(';')[0].toLowerCase().trim();
      if (!(mime.startsWith('text/') || ['application/json', 'application/xhtml+xml'].includes(mime))) throw new Error('Unsupported content');
      const chunks = [];
      let size = 0;
      for await (const chunk of response) {
        size += chunk.length;
        if (size > 2_000_000) throw new Error('Response too large');
        chunks.push(chunk);
      }
      const charset = /charset=["']?([^;"'\s]+)/i.exec(type)?.[1] || 'utf-8';
      const content = new TextDecoder(charset).decode(Buffer.concat(chunks));
      const kind = ['text/html', 'application/xhtml+xml'].includes(mime) ? 'html' : 'text';
      const page = formatFetchOutput({ url: url.href, statusCode, body: { kind, content }, truncated: false }, 200000);
      if (!content.trim() || offset >= page.length) throw new Error('Empty page or invalid offset');
      let end = Math.min(offset + 24000, page.length);
      if (/[\uD800-\uDBFF]/.test(page[end - 1])) end--;
      return { ...result(page.slice(offset, end)), url: url.href, nextOffset: end < page.length ? end : null };
    } finally { response.destroy(); }
  }
}
