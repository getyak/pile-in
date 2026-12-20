// Every control the audit flagged below 24 CSS pixels must reach a 24px hit area.
import http from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/hit-area');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));

const remote = http.createServer(async (request, response) => {
  let body = ''; for await (const chunk of request) body += chunk;
  try {
    const rpc = JSON.parse(body); let result;
    if (rpc.method === 'notifications/initialized') { response.writeHead(202).end(); return; }
    if (rpc.method === 'initialize') result = { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'Synthetic hit area', version: '1' } };
    else if (rpc.method === 'tools/list') result = { tools: [{ name: 'write_note', inputSchema: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } } }] };
    else if (rpc.method === 'tools/call') result = { content: [{ type: 'text', text: 'Synthetic result.' }] };
    else throw new Error('Unsupported fixture request');
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result }));
  } catch { response.writeHead(400).end(); }
});
await new Promise(done => remote.listen(0, '127.0.0.1', done));

const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-hit-area-cli', assistantManager: false, autoGroupNetwork: false });
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '命中面积', clientId: 'hit-area' }) });
server.store.put('setting', { id: 'workspace-onboarding', completed: true });
server.store.put('contact', { id: 'agent_codex', kind: 'agent', name: 'Codex', handle: 'codex', color: 'blue', description: '', instructions: '', version: 1,
  added: true, discovered: false, availability: 'ready', binding: { type: 'local', localAgentId: 'codex' } });
server.store.put('connection', { id: 'synthetic_tools', type: 'mcp', name: '合成笔记工具', url: `http://127.0.0.1:${remote.address().port}/mcp` });
await fetch(base + '/api/threads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
  text: '命中面积验收。', mode: 'connection', connectionId: 'synthetic_tools', clientId: 'hit-area',
  action: { toolName: 'write_note', arguments: { text: 'hit area' } } }) });

const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const smallest = selector => page.evaluate(target => {
  const nodes = [...document.querySelectorAll(target)].filter(node => node.getBoundingClientRect().width > 1);
  if (!nodes.length) return null;
  return Math.min(...nodes.map(node => Math.min(node.getBoundingClientRect().width, node.getBoundingClientRect().height)));
}, selector);
// A summary only draws its disclosure marker while it stays a list item.
const expectMarker = async selector => {
  const kept = await page.evaluate(target => {
    const nodes = [...document.querySelectorAll(target)];
    return nodes.length > 0 && nodes.every(node => { const style = getComputedStyle(node); return style.display === 'list-item' && style.listStyleType !== 'none'; });
  }, selector);
  if (!kept) throw new Error(selector + ' no longer draws a disclosure marker');
  console.log('PASS disclosure marker ' + selector);
};
const expectAtLeast = async (label, selector) => {
  const value = await smallest(selector);
  if (value === null) throw new Error('no visible element for ' + selector);
  if (value < 24) throw new Error(label + ' is ' + Math.round(value) + 'px, below 24px');
  console.log('PASS ' + label + ' ' + Math.round(value) + 'px');
};
try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();

  await page.getByTestId('im-profile').click();
  await expect(page.locator('.im-my-visibility').first()).toBeVisible();
  await expectAtLeast('profile visibility switch', '.im-my-visibility');
  await page.keyboard.press('Escape');

  await page.getByTestId('im-nav-discover').click();
  await expect(page.locator('.discovery-section-heading a').first()).toBeVisible();
  await expectAtLeast('discover directory link', '.discovery-section-heading a');
  await expectAtLeast('discover more methods', '.discovery-more summary');
  await expectMarker('.discovery-more summary');

  await page.getByTestId('im-nav-plugins').click();
  await expect(page.locator('.plugin-site').first()).toBeVisible();
  await expectAtLeast('integration site link', '.plugin-site');
  await expectAtLeast('integration group action', '.directory-label button');

  await page.getByTestId('im-nav-approvals').click();
  await expect(page.getByTestId('personal-decision-preview-open')).toBeVisible();
  await expectAtLeast('approval preview toggle', '.decision-preview-toggle');
  await expectMarker('.decision-preview-toggle');

  // The switch knob has to leave the same gap at both ends of its travel, in both directions.
  await page.getByTestId('im-profile').click();
  await expect(page.locator('.im-my-visibility').first()).toBeVisible();
  const gaps = () => page.evaluate(() => {
    const element = document.querySelector('.im-my-visibility');
    const before = getComputedStyle(element, '::before');
    const style = getComputedStyle(element);
    const inner = element.getBoundingClientRect().width - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
    const start = parseFloat(style.direction === 'rtl' ? before.right : before.left);
    return { start, end: inner - parseFloat(before.width) - start };
  });
  const setChecked = value => page.evaluate(checked => document.querySelector('.im-my-visibility').setAttribute('aria-checked', String(checked)), value);
  for (const direction of ['ltr', 'rtl']) {
    await page.evaluate(dir => { document.documentElement.dir = dir; }, direction);
    await setChecked(false);
    const off = await gaps();
    await setChecked(true);
    const on = await gaps();
    if (off.start !== on.end || off.end !== on.start) throw new Error(direction + ' knob travel is not symmetric: off ' + JSON.stringify(off) + ', on ' + JSON.stringify(on));
    console.log('PASS knob travel ' + direction + ' ' + JSON.stringify(off) + ' -> ' + JSON.stringify(on));
  }
  await page.evaluate(() => { document.documentElement.dir = ''; });
  await page.keyboard.press('Escape');

  expect(errors).toEqual([]);
  console.log('PASS minimum hit area: ' + output);
} finally {
  await browser.close();
  await server.close();
  await new Promise(done => remote.close(done));
}
