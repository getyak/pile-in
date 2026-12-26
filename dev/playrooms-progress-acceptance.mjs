// Owner play-room controls report progress for exactly as long as their request runs.
// Playrooms.tsx is not mounted by the current owner shell (GroupCollaboration replaced
// that modal), so this check builds a small Vite fixture from the repository source and
// serves it through the real personal server; API calls are routed per test.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/playrooms-progress');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const personal = resolve('apps/personal');
const fixtureSource = await mkdtemp(join(personal, '.playrooms-progress-'));
const fixtureDist = join(output, 'fixture-dist');
let browser, server, gate = null;

const room = {
  id: 'pr_room', template: 'travel', title: '周末海风', brief: '公开背景', agentName: '旅行助手', hostName: '验收主人',
  expiresAt: new Date(Date.now() + 86400000).toISOString(), closed: false, version: 1, remainingTurns: 6,
  me: { id: 'self', name: '验收主人', isOwner: true },
  participants: [{ id: 'self', name: '验收主人', isOwner: true }, { id: 'p_guest', name: '访客小岚', isOwner: false }],
  messages: [],
  jobs: [{ id: 'job_unknown', actorId: 'agent_1', status: 'unknown', error: '等待确认是否终止' }],
  board: { choices: [], tasks: [{ id: 'task_1', label: '准备行程', done: false }], notes: '', notesVersion: 1 },
};
const rooms = [{ id: 'pr_room', template: 'travel', title: '周末海风', closed: false, participantCount: 2 }];
const network = { state: 'online', url: 'https://play.example.test', error: null };
const invitation = { roomId: 'pr_room', url: 'https://play.example.test/invite', localUrl: 'http://127.0.0.1:9/invite' };
const json = value => ({ status: 200, json: value });
const failure = message => ({ status: 503, json: { error: { code: 'acceptance_failure', message } } });

try {
  await symlink(join(personal, 'node_modules'), join(fixtureSource, 'node_modules'), 'dir');
  await writeFile(join(fixtureSource, 'index.html'), '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Playrooms progress acceptance</title></head><body><div id="root"></div><script type="module" src="./fixture.tsx"></script></body></html>');
  await writeFile(join(fixtureSource, 'fixture.tsx'), "import { createRoot } from 'react-dom/client';\nimport { Playrooms } from '../src/Playrooms';\ncreateRoot(document.getElementById('root')!).render(<Playrooms contacts={[]} owner=\"验收主人\" thread={null} onClose={() => {}} />);\n");
  await writeFile(join(fixtureSource, 'vite.config.mjs'), "import react from '@vitejs/plugin-react';\nimport { defineConfig } from 'vite';\nconst dir = import.meta.dirname;\nexport default defineConfig({ plugins: [react()], root: dir, build: { outDir: process.env.PLAYROOMS_FIXTURE_OUT, emptyOutDir: true } });\n");
  execFileSync(process.execPath, [join(personal, 'node_modules/vite/bin/vite.js'), 'build', '--config', join(fixtureSource, 'vite.config.mjs')], {
    cwd: personal, env: { ...process.env, PLAYROOMS_FIXTURE_OUT: fixtureDist }, stdio: 'pipe',
  });

  server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: fixtureDist,
    assistantManager: false, autoGroupNetwork: false, discoverLocalAgents: async () => ({ agents: [] }) });
  await server.listen();
  const base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
  const errors = [];
  let dialogs = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', async dialog => { dialogs++; await dialog.accept(); });

  const arm = (match, message) => {
    let release;
    const wait = new Promise(resolve => { release = resolve; });
    const held = { match, wait, hits: 0, response: failure(message), release: () => release() };
    gate = held;
    return held;
  };
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    let body = null;
    if (method === 'POST') { try { body = request.postDataJSON(); } catch {} }
    const held = gate;
    if (held && held.match({ method, path, body, request })) {
      held.hits++;
      await held.wait;
      return route.fulfill(held.response);
    }
    if (method === 'GET' && path === '/api/playrooms') return route.fulfill(json({ rooms }));
    if (method === 'GET' && path === '/api/playrooms/pr_room') return route.fulfill(json(room));
    if (method === 'POST' && path === '/api/playrooms/pr_room/invite') return route.fulfill(json(invitation));
    if (method === 'GET' && path === '/api/play-network') return route.fulfill(json(network));
    return route.fulfill({ status: 404, json: { error: { code: 'unexpected_request', message: `unexpected ${method} ${path}` } } });
  });
  const errorAlert = message => page.locator('.play-shell [role="alert"]').filter({ hasText: message });

  const verifyControl = async ({ name, testId, match, failureMessage }) => {
    const message = failureMessage;
    const button = page.getByTestId(testId);
    await expect(button).toBeVisible();
    await expect(button).not.toHaveAttribute('aria-busy', 'true');
    await expect(button).not.toHaveAttribute('aria-disabled', 'true');
    for (let attempt = 1; attempt <= 2; attempt++) {
      const held = arm(match, message);
      await button.click();
      await expect.poll(() => held.hits).toBe(1);
      await expect(button).toHaveCount(1);
      await expect(button).toHaveAttribute('aria-busy', 'true');
      await expect(button).toHaveAttribute('aria-disabled', 'true');
      await expect(errorAlert(message)).toHaveCount(0);
      if (attempt === 1) {
        await page.screenshot({ path: join(output, `${name}-pending.png`) });
        // A fixed timer shorter than the room polling cadence would clear progress here.
        await page.clock.fastForward(13000);
        await expect(button).toHaveCount(1);
        await expect(button).toHaveAttribute('aria-busy', 'true');
        await expect(button).toHaveAttribute('aria-disabled', 'true');
        const during = held.hits;
        const dialogsWhilePending = dialogs;
        await button.click({ force: true });
        await button.focus();
        await page.keyboard.press('Enter');
        await page.keyboard.press('Space');
        expect(held.hits).toBe(during);
        expect(dialogs).toBe(dialogsWhilePending);
        await expect(button).toHaveAttribute('aria-busy', 'true');
      }
      held.release();
      if (attempt === 1) await page.clock.resume();
      await expect(button).not.toHaveAttribute('aria-busy', 'true');
      await expect(button).not.toHaveAttribute('aria-disabled', 'true');
      await expect(button).toHaveCount(1);
      await expect(button).toBeVisible();
      await expect(button).toBeFocused();
      await expect(errorAlert(message)).toHaveCount(1);
      await page.screenshot({ path: join(output, `${name}-failed-${attempt}.png`) });
      gate = null;
    }
    // The failed control stays retryable: another activation starts one fresh request.
    const retry = arm(match, message);
    await button.click();
    await expect.poll(() => retry.hits).toBe(1);
    await expect(button).toHaveAttribute('aria-busy', 'true');
    retry.release();
    await expect(button).not.toHaveAttribute('aria-busy', 'true');
    await expect(button).toBeVisible();
    await expect(errorAlert(message)).toHaveCount(1);
    gate = null;
    console.log('PASS ' + name);
  };

  await page.clock.install();
  await page.goto(base);
  await expect(page.getByTestId('play-gallery')).toBeVisible();
  await expect(page.getByTestId('play-open-pr_room')).toBeVisible();

  await verifyControl({ name: 'play-open-pr_room', testId: 'play-open-pr_room', failureMessage: '验收失败 打开房间', match: ({ method, path }) => method === 'GET' && path === '/api/playrooms/pr_room' });
  await page.getByTestId('play-open-pr_room').click();
  await expect(page.getByTestId('play-room')).toBeVisible();
  await expect(page.getByTestId('play-remove-p_guest')).toBeVisible();
  await expect(page.getByTestId('play-reconcile-job_unknown')).toBeVisible();
  console.log('PASS play-open-pr_room opens the room after a retry');

  await verifyControl({ name: 'play-network-stop', testId: 'play-network-stop', failureMessage: '验收失败 停止邀请', match: ({ method, path, body }) => method === 'POST' && path === '/api/play-network' && body?.action === 'stop' });
  await verifyControl({ name: 'play-close-room', testId: 'play-close-room', failureMessage: '验收失败 关闭房间', match: ({ method, path, body }) => method === 'POST' && path === '/api/playrooms/pr_room/actions' && body?.type === 'close' });
  const dialogsBeforeReconcile = dialogs;
  await verifyControl({ name: 'play-reconcile-job_unknown', testId: 'play-reconcile-job_unknown', failureMessage: '验收失败 核销任务', match: ({ method, path, body }) => method === 'POST' && path === '/api/playrooms/pr_room/actions' && body?.type === 'acknowledge' && body?.jobId === 'job_unknown' });
  expect(dialogs).toBe(dialogsBeforeReconcile + 3);
  await verifyControl({ name: 'play-remove-p_guest', testId: 'play-remove-p_guest', failureMessage: '验收失败 移除成员', match: ({ method, path, body }) => method === 'POST' && path === '/api/playrooms/pr_room/actions' && body?.type === 'remove' && body?.participantId === 'p_guest' });
  await verifyControl({ name: 'play-back', testId: 'play-back', failureMessage: '验收失败 返回列表', match: ({ method, path }) => method === 'GET' && path === '/api/playrooms' });
  await page.getByTestId('play-back').click();
  await expect(page.getByTestId('play-gallery')).toBeVisible();
  await expect(page.getByTestId('play-room')).toHaveCount(0);
  console.log('PASS play-back returns to the room list after a retry');

  expect(errors).toEqual([]);
  console.log('PASS playrooms progress buttons: ' + output);
} catch (error) {
  process.exitCode = 1;
  console.error('FAIL', error?.stack || error);
  if (browser) for (const page of browser.contexts().flatMap(context => context.pages())) await page.screenshot({ path: join(output, 'failure.png') }).catch(() => {});
} finally {
  gate?.release?.();
  gate = null;
  await browser?.close();
  await server?.close();
  await rm(fixtureSource, { recursive: true, force: true });
}
