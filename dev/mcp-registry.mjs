// Maintainer tool only. The app ships the reviewed snapshot and never executes
// packages, prompts, headers or addresses supplied by a Registry response.
import { TOOL_PRESETS } from '../apps/personal/server/integrations.mjs';
import { MCPOAuth } from '../apps/personal/server/mcp-oauth.mjs';
import { inspectMCPEndpoint } from '../apps/personal/server/mcp-sdk.mjs';

export function candidates(rows) {
  return rows.flatMap(({ server, _meta }) => {
    const meta = _meta?.['io.modelcontextprotocol.registry/official'];
    if (meta?.status !== 'active' || meta.isLatest !== true || !server?.name || !server.version || !Array.isArray(server.remotes)) return [];
    return server.remotes.flatMap(remote => {
      if (remote?.type !== 'streamable-http' || typeof remote.url !== 'string' || /[{}?#\\\s]/.test(remote.url) ||
        (remote.headers && (!Array.isArray(remote.headers) || remote.headers.some(h => !h?.name || (h.isRequired && h.name.toLowerCase() !== 'authorization'))))) return [];
      const url = URL.parse(remote.url);
      if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return [];
      return [{ name: server.name, version: server.version, url: url.href, requiresAuth: remote.headers?.some(h => h.isRequired) || false }];
    });
  });
}

async function registry(search) {
  const params = new URLSearchParams({ version: 'latest', limit: '100', search });
  const res = await fetch('https://registry.modelcontextprotocol.io/v0.1/servers?' + params,
    { signal: AbortSignal.timeout(20000), redirect: 'error' });
  if (!res.ok) throw new Error(`Registry returned ${res.status}`);
  return candidates((await res.json()).servers);
}

export function reviewed(rows, preset) {
  return rows.some(row => row.name === preset.registry.name && row.version === preset.registry.version && row.url === preset.url && (!row.requiresAuth || preset.auth === 'oauth'));
}

async function verify(preset) {
  const rows = await registry(preset.registry.name);
  if (!reviewed(rows, preset)) throw new Error('Listing changed or unavailable. Review latest version and endpoint before updating.');
  // Probe the pinned address only. No DCR, token exchange, or tool calls.
  if (preset.auth === 'oauth') {
    const auth = new MCPOAuth({ list: () => [] });
    const info = await auth.discover(preset.url);
    return { oauth: true, revocation: Boolean(info.revocationEndpoint) };
  }
  if (preset.auth !== 'none') throw new Error('Unsupported authentication');
  const store = { vault: { redact: value => value, redactString: value => value } };
  const result = await inspectMCPEndpoint(store, preset.url);
  if (!result.tools.length) throw new Error('Empty catalog');
  return { tools: result.tools.length };
}

if (process.argv[1] === import.meta.filename) {
  if (process.argv[2] === '--search' && process.argv[3]) {
    console.log(JSON.stringify(await registry(process.argv[3]), null, 2));
  } else {
    const queue = TOOL_PRESETS.filter(item => item.registry);
    async function worker() {
      while (queue.length) {
        const item = queue.shift();
        try { console.log(item.id, await verify(item)); }
        catch (error) { console.error(item.id, error.code || error.message); process.exitCode = 1; }
      }
    }
    await Promise.all([worker(), worker(), worker()]);
  }
}
