// The last controls the audit flagged below 24 CSS pixels must reach a 24px hit
// area, and a disclosure that grows must keep its marker.
import http from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/hit-area-followup');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));

let toolCalls = 0;
const remote = http.createServer(async (request, response) => {
  let body = ''; for await (const chunk of request) body += chunk;
  try {
    const rpc = JSON.parse(body); let result;
    if (rpc.method === 'notifications/initialized') { response.writeHead(202).end(); return; }
    if (rpc.method === 'initialize') result = { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'Synthetic hit area', version: '1' } };
    else if (rpc.method === 'tools/list') result = { tools: [{ name: 'write_note', inputSchema: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } } }] };
    else if (rpc.method === 'tools/call') { toolCalls++; result = { content: [{ type: 'text', text: 'Synthetic result.' }] }; }
    else throw new Error('Unsupported fixture request');
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result }));
  } catch { response.writeHead(400).end(); }
});
await new Promise(done => remote.listen(0, '127.0.0.1', done));

const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-hit-area-followup-cli', assistantManager: false, autoGroupNetwork: false });
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '命中面积', clientId: 'hit-area-followup' }) });
server.store.put('setting', { id: 'workspace-onboarding', completed: true });
server.store.put('contact', { id: 'agent_codex', kind: 'agent', name: 'Codex', handle: 'codex', color: 'blue', description: '', instructions: '', version: 1,
  added: true, discovered: false, availability: 'ready', binding: { type: 'local', localAgentId: 'codex' } });
server.store.put('connection', { id: 'synthetic_tools', type: 'mcp', name: '合成笔记工具', url: `http://127.0.0.1:${remote.address().port}/mcp` });
const created = await fetch(base + '/api/threads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
  text: '命中面积验收。', mode: 'connection', connectionId: 'synthetic_tools', clientId: 'hit-area-followup',
  action: { toolName: 'write_note', arguments: { text: 'hit area' } } }) });

expect(created.ok).toBe(true);
const { id } = await created.json();
const loadThread = async () => (await fetch(base + '/api/threads/' + id)).json();
await expect.poll(async () => (await loadThread()).status).toBe('needs_input');
const decisionId = (await loadThread()).decisions[0].id;

const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const expectAtLeast = async (label, locator) => {
  await expect(locator).toBeVisible();
  const value = await locator.evaluate(node => {
    const { width, height } = node.getBoundingClientRect();
    return width > 1 ? Math.min(width, height) : Infinity;
  });
  expect(Number.isFinite(value), label).toBe(true);
  expect(value, label).toBeGreaterThanOrEqual(24);
  console.log('PASS ' + label + ' ' + Math.round(value) + 'px');
};

try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();

  await page.getByTestId('im-nav-more').click();
  await page.getByTestId('im-more-plans').click();
  await expectAtLeast('plan search field', page.getByTestId('im-plan-search'));
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('personal-modal')).toHaveCount(0);

  await page.getByTestId('im-nav-approvals').click();
  await page.getByTestId(`im-approval-${decisionId}`).click();
  await expectAtLeast('approval source chat link', page.getByTestId('im-approval-source-chat'));

  // A taller disclosure must keep its marker, so it stays a list item.
  const reuse = page.getByTestId('personal-decision-reuse-summary');
  await expectAtLeast('decision reuse disclosure', reuse);
  await expect(reuse).toHaveCSS('display', 'list-item');
  await expect(reuse).not.toHaveCSS('list-style-type', 'none');

  await reuse.click();
  await expect(page.getByTestId('personal-decision-approve-conversation')).toBeVisible();
  expect((await loadThread()).status).toBe('needs_input');
  expect(toolCalls).toBe(0);
  expect(errors).toEqual([]);
  console.log('PASS minimum hit area follow-up: ' + output);
} finally {
  await browser.close();
  await server.close();
  await new Promise(done => remote.close(done));
}
