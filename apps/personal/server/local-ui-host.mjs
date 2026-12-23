import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { get } from 'node:https';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { publicWebURL } from './web-url.mjs';
import { localUIAction } from './local-ui-tools.mjs';

const asset = file => fileURLToPath(new URL(file, import.meta.url));
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const helper = asset('./window-tools');

export function desktopUITools() {
  if (process.platform !== 'darwin') return {};
  return {
    ...(existsSync(chrome) && { browser_use: runBrowser }),
    ...(existsSync(helper) && { computer_use: runComputer }),
  };
}

export function runComputer(input, signal, { verifyFill = false } = {}) {
  const { arguments: args } = localUIAction('computer_use', input);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = execFile(helper, [], { signal, timeout: 30000, maxBuffer: 256000, env: {} }, (error, stdout) => {
      if (error) {
        const reason = stdout?.trim();
        const code = ['permission', 'application', 'window', 'element', 'changed', 'read', 'press', 'fill', 'mismatch', 'too_large'].includes(reason) ? reason : 'unavailable';
        reject(new Error(code)); return;
      }
      try { resolve(JSON.parse(stdout)); } catch { reject(new Error('unavailable')); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ ...args, verifyFill }));
  });
}

// Never continue a page request through Chromium's network stack. Pin DNS at
// socket creation, drop cookies and referrers, and validate every redirect.
export async function servePublicRoute(route, origin, signal, staticOnly = false) {
  const request = route.request();
  const url = publicWebURL(request.url());
  if (!url || url.origin !== origin || request.method() !== 'GET' ||
      !['document', 'stylesheet', 'script', 'fetch', 'xhr'].includes(request.resourceType())) return route.abort();
  const { publicLookup } = await import('./web-providers.mjs');
  const response = await new Promise((resolve, reject) => {
    get(url, { agent: false, lookup: publicLookup, signal, headers: { 'user-agent': 'Pile-In/1.0' } }, resolve).once('error', reject);
  });
  try {
    const status = response.statusCode;
    // Playwright intercepts only the first URL of some redirect chains.
    if (status < 200 || status >= 300) return route.abort();
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response) {
      bytes += chunk.length;
      if (bytes > 4_000_000) return route.abort();
      chunks.push(chunk);
    }
    const headers = {};
    for (const key of ['content-type', 'content-security-policy', 'x-content-type-options', 'content-encoding']) {
      if (response.headers[key]) headers[key] = response.headers[key];
    }
    if (staticOnly) {
      if (!/^text\/(?:html|plain|markdown)(?:;|$)/i.test(headers['content-type'] || '')) return route.abort();
      headers['content-security-policy'] = "default-src 'none'; base-uri 'none'; form-action 'none'; sandbox";
    }
    await route.fulfill({ status, headers, body: Buffer.concat(chunks) });
  } finally { response.destroy(); }
}

// An automatic inspection can spend exactly one anonymous request on the
// reviewed document. Even same-site scripts, frames and refreshes are blocked.
export function staticDocument(url) {
  let sent = false;
  return request => {
    if (sent || request.method() !== 'GET' || request.resourceType() !== 'document' || request.url() !== url) return false;
    sent = true;
    return true;
  };
}

export async function runBrowser(input, signal, { staticOnly = false } = {}) {
  const { arguments: args } = localUIAction('browser_use', input);
  if (staticOnly && args.steps.some(step => step.action !== 'read')) throw new Error('interactive');
  const allow = staticOnly && staticDocument(args.url);
  const { origin } = new URL(args.url);
  const packaged = asset('./playwright-core/index.js');
  const { chromium } = createRequire(import.meta.url)(existsSync(packaged) ? packaged : '../../desktop/node_modules/playwright-core');
  signal.throwIfAborted();
  const browser = await chromium.launch({ executablePath: chrome, chromiumSandbox: true, headless: true,
    env: { HOME: process.env.HOME, PATH: '/usr/bin:/bin' },
    args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
    proxy: { server: 'http://127.0.0.1:1', bypass: '<-loopback>' } });
  const abort = () => { void browser.close().catch(() => {}); };
  const controller = new AbortController();
  const active = AbortSignal.any([controller.signal, signal]);
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false, javaScriptEnabled: !staticOnly });
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.route('**/*', route => {
      if (allow && !allow(route.request())) return route.abort();
      return servePublicRoute(route, origin, active, staticOnly).catch(() => route.abort().catch(() => {}));
    });
    const page = await context.newPage();
    context.on('page', popup => { if (popup !== page) void popup.close().catch(() => {}); });
    page.setDefaultTimeout(40000);
    page.setDefaultNavigationTimeout(45000);
    // A slow resource need not block an already actionable target. Locators
    // wait for the exact control. Snapshot-only calls wait for the DOM.
    await page.goto(args.url, { waitUntil: args.steps.length ? 'commit' : 'domcontentloaded' });
    const observations = [];
    const check = () => {
      signal.throwIfAborted();
      if (publicWebURL(page.url())?.origin !== origin) throw new Error('origin');
    };
    for (const step of args.steps) {
      check();
      const locator = page.getByRole(step.role, { name: step.name, exact: true });
      if (step.action === 'click') await locator.click();
      if (step.action === 'fill') await locator.fill(step.text);
      if (step.action === 'read') observations.push((await locator.ariaSnapshot()).slice(0, 2000));
    }
    const snapshot = await page.locator('body').ariaSnapshot();
    check();
    return { ...(staticOnly && { staticOnly: true }), completedSteps: args.steps.length, url: page.url(), observations, snapshot: snapshot.slice(0, 12000), truncated: snapshot.length > 12000 };
  } finally {
    controller.abort();
    signal.removeEventListener('abort', abort);
    await browser.close();
  }
}
