// A pinned conversation tile must show focus separately from selection: both draw the same
// outline, so focus has to add something the selected tile does not already have.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = require('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/pin-focus');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0,
  staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-pin-focus-cli',
  assistantManager: false, autoGroupNetwork: false });
await server.listen();
const base = 'http://127.0.0.1:' + server.address().port;
const store = server.store;
const at = new Date(Date.now() - 3600_000).toISOString();
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '置顶验收', clientId: 'pin-focus' }) });
store.put('setting', { id: 'workspace-onboarding', completed: true });
store.put('contact', { id: 'self', kind: 'human', name: '置顶验收', handle: 'self', color: 'teal', version: 1, availability: 'self', added: true, discovered: false, description: '', instructions: '' });
for (const [id, name, color] of [['agent_codex', 'Codex', 'blue'], ['agent_pi', 'Pi', 'violet']]) {
  store.put('contact', { id, kind: 'agent', name, handle: id.replace('agent_', ''), color, description: '', instructions: '', version: 1,
    added: true, discovered: false, availability: 'ready', binding: { type: 'local', localAgentId: 'codex' } });
  store.put('thread', { id: 'thr_' + id, title: name, kind: 'direct', memberIds: ['self', id], version: 1, status: 'completed', summary: '',
    createdAt: at, updatedAt: at, runs: [], decisions: [], events: [], artifacts: [],
    messages: [{ id: 'm_' + id, role: 'assistant', contactId: id, text: '合成回复。', attachments: [], createdAt: at }] });
}
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const tileIds = ['im-chat-thr_agent_codex', 'im-chat-thr_agent_pi'];
const grid = page.getByTestId('im-pinned');
const tiles = grid.getByTestId(/^im-chat-thr_agent_(codex|pi)$/);
const readTiles = () => tiles.evaluateAll(nodes => nodes.map(element => {
  const style = getComputedStyle(element);
  return { selected: element.classList.contains('selected'), focused: element === document.activeElement,
    outline: style.outlineStyle === 'none' ? 'none' : style.outlineStyle + ' ' + style.outlineWidth, shadow: style.boxShadow };
}));
try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  for (const id of tileIds) {
    await page.getByTestId(id).click({ button: 'right' });
    await page.getByTestId('im-menu-pin').click();
    await expect(page.getByTestId('im-conversation-menu')).toHaveCount(0);
  }
  await expect(page.getByTestId('im-pinned')).toBeVisible();
  // The workspace also pins its own guide conversation, so only require the two we pinned.
  await expect(tiles).toHaveCount(2);

  // Select one tile with the pointer, which is how a user reaches this state.
  await grid.getByTestId(tileIds[0]).click();
  const selected = (await readTiles()).filter(tile => tile.selected);
  expect(selected).toHaveLength(1);
  expect(selected[0].shadow).toBe('none');

  // Tab to a pinned tile with the keyboard.
  let reached = false;
  for (let step = 0; step < 80 && !reached; step += 1) {
    await page.keyboard.press('Tab');
    reached = (await readTiles()).some(tile => tile.focused);
  }
  expect(reached).toBe(true);
  const results = await readTiles();
  const focused = results.filter(tile => tile.focused);
  expect(focused).toHaveLength(1);
  // Focus adds a halo the selected tile does not already have.
  expect(focused[0].shadow).not.toBe('none');
  for (const tile of results.filter(item => !item.focused)) expect(tile.shadow).toBe('none');
  await page.screenshot({ path: join(output, 'pin-focus.png') });
  expect(errors).toEqual([]);
  console.log('PASS pin focus: ' + output);
} finally {
  await browser.close();
  await server.close();
}
