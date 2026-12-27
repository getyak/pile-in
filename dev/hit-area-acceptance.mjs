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
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-hit-area-cli', assistantManager: false, autoGroupNetwork: false });
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '命中面积', clientId: 'hit-area' }) });
server.store.put('setting', { id: 'workspace-onboarding', completed: true });
server.store.put('contact', { id: 'agent_codex', kind: 'agent', name: 'Codex', handle: 'codex', color: 'blue', description: '', instructions: '', version: 1,
  added: true, discovered: false, availability: 'ready', binding: { type: 'local', localAgentId: 'codex' } });
server.store.put('connection', { id: 'synthetic_tools', type: 'mcp', name: '合成笔记工具', url: `http://127.0.0.1:${remote.address().port}/mcp` });
const chat = await fetch(base + '/api/threads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
  text: '命中面积验收。', mode: 'connection', connectionId: 'synthetic_tools', clientId: 'hit-area',
  action: { toolName: 'write_note', arguments: { text: 'hit area' } } }) }).then(response => response.json());

const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const expectAtLeast = async (label, testId, minimum = 24) => {
  const controls = page.getByTestId(testId);
  await expect(controls.first()).toBeVisible();
  const value = await controls.evaluateAll(nodes => Math.min(...nodes.map(node => {
    const { width, height } = node.getBoundingClientRect();
    return width > 1 ? Math.min(width, height) : Infinity;
  })));
  expect(Number.isFinite(value)).toBe(true);
  expect(value, label).toBeGreaterThanOrEqual(minimum);
  console.log('PASS ' + label + ' ' + Math.round(value) + 'px');
};
try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();

  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    for (const id of ['im-nav-chats', 'im-filter-toggle', 'im-new', 'im-search']) {
      await expectAtLeast(id, id, 44);
    }
    const panel = page.getByTestId('im-list-panel');
    expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  }

  await page.getByTestId('im-chat-' + chat.id).hover();
  await page.getByTestId('im-pin-' + chat.id).click();
  await expect(page.getByTestId('im-pinned').getByTestId('im-pin-' + chat.id)).toHaveAttribute('aria-pressed', 'true');
  await expectAtLeast('pinned conversation toggle', 'im-pin-' + chat.id);

  await page.getByTestId('im-profile').click();
  await expectAtLeast('profile visibility switch', /^im-me-agent-visibility-/, 44);
  await expectAtLeast('close profile', 'personal-modal-close', 44);
  const notice = page.getByTestId('friends-unconfigured');
  await expect(notice.getByTestId('friends-retry')).toHaveText('刷新状态');
  await expectAtLeast('refresh configuration', 'friends-retry', 44);
  // The switch knob has to leave the same gap at both ends of its travel, in both directions.
  const toggle = page.getByTestId('im-me-agent-visibility-agent_codex');
  const gaps = () => toggle.evaluate(element => {
    const before = getComputedStyle(element, '::before');
    const style = getComputedStyle(element);
    const inner = element.getBoundingClientRect().width - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
    const start = parseFloat(style.direction === 'rtl' ? before.right : before.left);
    return { start, end: inner - parseFloat(before.width) - start };
  });
  const setChecked = value => toggle.evaluate((element, checked) => element.setAttribute('aria-checked', String(checked)), value);
  for (const direction of ['ltr', 'rtl']) {
    await page.evaluate(dir => { document.documentElement.dir = dir; }, direction);
    await expect(toggle).toHaveCSS('direction', direction);
    await setChecked(false);
    const off = await gaps();
    await setChecked(true);
    const on = await gaps();
    expect(off.start).toBe(2);
    expect(on.start).toBeGreaterThan(off.start);
    if (off.start !== on.end || off.end !== on.start) throw new Error(direction + ' knob travel is not symmetric: off ' + JSON.stringify(off) + ', on ' + JSON.stringify(on));
    console.log('PASS knob travel ' + direction + ' ' + JSON.stringify(off) + ' -> ' + JSON.stringify(on));
  }
  await page.evaluate(() => { document.documentElement.dir = ''; });
  await page.keyboard.press('Escape');

  await page.getByTestId('im-nav-more').click();
  await page.getByTestId('im-more-discover').click();
  await expectAtLeast('discover directory link', 'discovery-public-directory');
  await expectAtLeast('discover more methods', 'discovery-more-methods');
  await expect(page.getByTestId('discovery-more-methods')).toHaveCSS('display', 'list-item');
  await expect(page.getByTestId('discovery-more-methods')).not.toHaveCSS('list-style-type', 'none');

  await page.getByTestId('im-nav-more').click();
  await page.getByTestId('im-more-plugins').click();
  await expectAtLeast('integration site link', /^personal-preset-website-/);
  await expectAtLeast('integration group action', /^im-plugins-(more-|add-custom)/);

  await page.getByTestId('im-nav-approvals').click();
  await expectAtLeast('pending approvals', 'im-approval-pending', 44);
  await expectAtLeast('approval preview toggle', 'personal-decision-preview-open');
  await expect(page.getByTestId('personal-decision-preview-open')).toHaveCSS('display', 'list-item');
  await expect(page.getByTestId('personal-decision-preview-open')).not.toHaveCSS('list-style-type', 'none');
  expect(errors).toEqual([]);
  console.log('PASS minimum hit area: ' + output);
} finally {
  await browser.close();
  await server.close();
  await new Promise(done => remote.close(done));
}
