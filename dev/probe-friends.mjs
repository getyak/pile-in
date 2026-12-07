import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

function publicOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Provide an HTTPS origin without credentials, a path, a query, or a fragment.');
  }
  return url.origin;
}

async function probe(origin, route, check) {
  const start = performance.now();
  let status, ray;
  try {
    const response = await fetch(origin + route, { signal: AbortSignal.timeout(12_000), redirect: 'error' });
    status = response.status;
    const header = response.headers.get('cf-ray');
    if (header && /^[a-f0-9]{16,32}-[A-Z]{3}$/i.test(header)) ray = header;
    if (status !== 200) {
      await response.body?.cancel();
      throw new Error('unexpected_http_status');
    }
    const problem = await check(response);
    return { route, ok: !problem, status, ms: Math.round(performance.now() - start), ray, problem };
  } catch (error) {
    const problem = error.message === 'unexpected_http_status' ? error.message : error.name;
    return { route, ok: false, status, ms: Math.round(performance.now() - start), ray, problem };
  }
}

// Vite emits same-origin scripts, styles and module preloads under /assets/.
function shellAssets(html) {
  const scripts = new Set();
  const styles = new Set();
  const preloads = new Set();
  for (const [, tag, attributes] of html.matchAll(/<(script|link)(?=[\s>])([^>]*)>/gi)) {
    const { type, src, rel, href } = Object.fromEntries(Array.from(
      attributes.matchAll(/\s([\w:-]+)\s*=\s*(["'])(.*?)\2/gs),
      ([, name, , value]) => [name.toLowerCase(), value],
    ));
    if (tag.toLowerCase() === 'script' && type?.toLowerCase() === 'module' && /^\/assets\/[\w.-]+\.js$/.test(src)) {
      scripts.add(src);
    } else if (tag.toLowerCase() === 'link' && rel?.toLowerCase() === 'stylesheet' && /^\/assets\/[\w.-]+\.css$/.test(href)) {
      styles.add(href);
    } else if (tag.toLowerCase() === 'link' && rel?.toLowerCase() === 'modulepreload' && /^\/assets\/[\w.-]+\.js$/.test(href)) {
      preloads.add(href);
    }
  }
  return scripts.size && styles.size ? [...new Set([...scripts, ...styles, ...preloads])] : [];
}

try {
  const [target = 'https://app.pilein.im', buildDir] = process.argv.slice(2);
  const origin = publicOrigin(target);
  const expectedShell = buildDir && await readFile(join(buildDir, 'web.html'));
  let assets = [];
  const pages = ['/app', '/friends'].map(route => probe(origin, route, async response => {
    const body = Buffer.from(await response.arrayBuffer());
    const html = body.toString('utf8').replace(/<!--[\s\S]*?(?:-->|$)/g, '');
    if (!response.headers.get('content-type')?.includes('text/html') || !/<div\s+id=["']root["']/.test(html)) {
      return 'invalid_web_shell';
    }
    if (!response.headers.get('cache-control')?.match(/\bno-store\b/i)) return 'invalid_web_shell_cache';
    if (route !== '/app') return;
    assets = shellAssets(html);
    if (!assets.length) return 'missing_web_asset_references';
    if (expectedShell && !body.equals(expectedShell)) return 'web_shell_build_mismatch';
  }));
  const api = probe(origin, '/api/friends', async response => {
    if (!response.headers.get('content-type')?.includes('application/json')) {
      await response.body?.cancel();
      return 'invalid_content_type';
    }
    const state = await response.json();
    if (state?.enabled !== true) return 'friends_disabled';
    if (!Array.isArray(state.relationships) || state.profile !== null) return 'invalid_account_state';
    if (state.auth?.required !== true || state.auth.signedIn !== false ||
        !(state.auth.available || state.auth.providers?.length)) return 'sign_in_unavailable';
  });
  const results = await Promise.all([...pages, api]);
  const shellMatches = results[0].ok;
  while (assets.length) {
    // Bound concurrency on small self-hosted origins.
    const batch = assets.splice(0, 6).map(route => probe(origin, route, async response => {
      const body = Buffer.from(await response.arrayBuffer());
      const type = response.headers.get('content-type')?.split(';', 1)[0];
      const correctType = route.endsWith('.css') ? type === 'text/css' : /^(?:application|text)\/javascript$/.test(type);
      if (!body.length || !correctType) return 'invalid_web_asset';
      if (/-[\w-]{8}\.(?:css|js)$/.test(route) && !response.headers.get('cache-control')?.match(/\bimmutable\b/i)) {
        return 'invalid_web_asset_cache';
      }
      if (expectedShell && shellMatches) {
        const expected = await readFile(join(buildDir, route.slice(1))).catch(() => null);
        if (!expected || !body.equals(expected)) return 'web_asset_build_mismatch';
      }
    }));
    results.push(...await Promise.all(batch));
  }
  console.log(JSON.stringify({ origin, time: new Date().toISOString(), checks: results }));
  if (results.some(result => !result.ok)) process.exitCode = 1;
} catch (error) {
  console.error('Usage: node dev/probe-friends.mjs [https://friends.example.org] [/path/to/vite-build]');
  process.exitCode = 1;
}
