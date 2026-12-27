// Build @agentstudio/personal first. Use real storage and dispatch, with a synthetic picker and Agent.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = await realpath(await mkdtemp(join(tmpdir(), 'pile-in-recovery-')));
const calls = [];
let app, browser;
try {
  app = await createPersonalServer({
    dataDir: join(root, 'profile'), port: 0, localExecutionProjects: true, autoGroupNetwork: false,
    discoverLocalAgents: async () => ({ agents: [{ id: 'codex', name: 'Codex', installed: true,
      auth: { status: 'configured' }, execution: { supported: true }, profile: { agentId: 'codex',
        defaults: { provider: 'openai', model: 'fixture', thinking: 'low' }, providers: ['openai'],
        models: [], thinkingLevels: ['low'], version: 'fixture' } }] }),
    executeLocalAgent: async request => { calls.push(request.workspace); return { markdown: 'ok' }; },
  });
  await app.listen();
  const origin = 'http://127.0.0.1:' + app.address().port;
  const api = async (path, body) => {
    const response = await fetch(origin + '/api' + path, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, clientId: randomUUID() }),
    });
    assert.ok(response.ok, path);
    return response.json();
  };
  await api('/contacts');
  const contact = await api('/contacts', { kind: 'agent', name: 'Codex', handle: 'projectagent',
    binding: { type: 'local', localAgentId: 'codex' } });
  const thread = await api('/chats', { kind: 'direct', memberIds: [contact.id] });
  const path = '/threads/' + thread.id;
  const latest = () => app.store.require('thread', thread.id);
  const project = async name => {
    const folder = join(root, name);
    await mkdir(folder);
    return app.registerExecutionProject(folder);
  };
  const first = await project('first');
  const second = await project('second');
  const third = await project('third');
  await api(path + '/working-directory', { selection: first.id });
  const kick = app.worker.kick;
  app.worker.kick = () => {};
  await api(path + '/messages', { text: 'First message', workingProjectId: first.id });
  app.store.updateThread(thread.id, chat => {
    const run = chat.runs.at(-1);
    run.status = 'blocked';
    run.error = '工作目录已移动、替换或暂时不可访问，请重新选择';
    delete run.workingProject.locationRevision;
  });
  app.store.delete('execution_location', first.id);
  app.worker.kick = kick;

  browser = await chromium.launch();
  const page = await browser.newPage({ locale: 'zh-CN' });
  await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  let choose = () => ({ cancelled: true });
  await page.exposeFunction('chooseFixture', () => choose());
  await page.addInitScript(() => {
    const listeners = new Set();
    window.agentStudioPersonal = {
      platform: 'darwin', testMode: true, chooseExecutionProject: () => window.chooseFixture(),
      onChanged(fn) { listeners.add(fn); return () => listeners.delete(fn); }, onCommand: () => () => {},
      async request({ path, method, body }) {
        const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const result = await response.json();
        if (body && /\/(messages|retry)$/.test(path)) listeners.forEach(fn => fn({}));
        return { status: response.status, body: result };
      },
    };
  });
  await page.goto(origin);
  const ui = id => page.getByTestId('im-' + id);
  const button = ui('directory-choose');
  await ui('chat-' + thread.id).click();
  await expect(ui('run-status').getByTestId('im-directory-choose')).toBeEnabled();
  await expect(button).toHaveCount(1);
  await button.click();
  await expect(button).toBeEnabled();
  assert.equal((await api(path + '/working-directory')).selection, first.id);
  assert.deepEqual(calls, []);

  // Opening Friends covers the local chat but leaves its thread selected. Delay the save response
  // until then, so a stale click cannot submit the message in the background.
  const saved = Promise.withResolvers(), release = Promise.withResolvers();
  const directoryUrl = origin + '/api' + path + '/working-directory';
  await page.route(directoryUrl, async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    saved.resolve();
    await release.promise;
    await route.fulfill({ response });
  });
  choose = () => ({ projectId: second.id });
  await button.click();
  await saved.promise;
  await ui('new').click();
  await ui('new-contact').click();
  await expect(page.getByTestId('personal-modal')).toBeVisible();
  await expect(button).toHaveCount(0);
  const delivered = page.waitForResponse(directoryUrl);
  release.resolve();
  await delivered;
  await page.unroute(directoryUrl);
  await page.keyboard.press('Escape');
  await expect(ui('directory-resend')).toBeEnabled();
  assert.equal(latest().runs.length, 1);
  assert.deepEqual(calls, []);

  // A double click must open one chooser. Continuing must not send the newer draft.
  const selection = Promise.withResolvers();
  let opens = 0;
  choose = () => { opens++; return selection.promise; };
  await ui('message-input').fill('Separate draft');
  await button.dblclick();
  await expect(button).toBeDisabled();
  selection.resolve({ projectId: second.id });
  await expect.poll(() => latest().runs.at(-1).status).toBe('completed');
  assert.equal(opens, 1);
  assert.deepEqual(calls, [second.root]);
  assert.equal(latest().runs.length, 2);
  assert.equal(latest().runs[0].messageId, latest().runs[1].messageId);
  await expect(ui('directory-recovery')).toHaveCount(0);
  await expect(ui('run-status')).toHaveCount(0);
  await expect(ui('directory-history')).toHaveCount(0);
  await expect(ui('message-input')).toHaveValue('Separate draft');

  // A 409 before acceptance has no run. Ordinary menu changes must not resubmit it.
  app.store.delete('execution_location', second.id);
  await ui('send').click();
  await expect(ui('pending-chat-send')).toBeVisible();
  await expect(button).toBeEnabled();
  await ui('chat-working-directory').click();
  await ui('chat-working-directory-' + third.id).click();
  await expect(ui('directory-resend')).toBeEnabled();
  assert.deepEqual(calls, [second.root]);
  choose = () => ({ projectId: third.id });
  await button.click();
  await expect.poll(() => calls.length).toBe(2);
  await expect.poll(() => latest().runs.at(-1).status).toBe('completed');
  await expect(ui('directory-recovery')).toHaveCount(0);
  assert.deepEqual(calls, [second.root, third.root]);
  assert.deepEqual(latest().messages.filter(m => m.role === 'user').map(m => m.text), ['First message', 'Separate draft']);
  // A cached chat can reconnect before its execution directory finishes loading.
  const workspace = Promise.withResolvers(), directory = Promise.withResolvers();
  const holdWorkspace = async route => { await workspace.promise; await route.continue(); };
  const holdDirectory = async route => {
    await directory.promise;
    await route.fulfill({ status: 503, json: { error: { message: 'Directory temporarily unavailable' } } });
  };
  await page.route('**/api/bootstrap*', holdWorkspace);
  await page.route(directoryUrl, holdDirectory);
  const editor = ui('message-input'), hint = ui('composer-reconnect');
  try {
    await page.reload();
    await expect(editor).toBeVisible();
    await editor.fill('Wait for the directory');
    await editor.press('Enter');
    await expect(hint).toContainText('未发送');
    workspace.resolve();
    await expect(hint).toContainText('工作目录');
    await expect(ui('send')).toBeDisabled();
    await editor.press('Enter');
    await expect(hint).toContainText('工作目录');
  } finally {
    workspace.resolve();
    directory.resolve();
    await page.unroute('**/api/bootstrap*', holdWorkspace);
    await page.unroute(directoryUrl, holdDirectory);
  }
  await expect(hint).toContainText('无法检查工作目录');
  await expect(ui('send')).toBeDisabled();
  await editor.press('Enter');
  await expect(hint).toContainText('未发送');
  await ui('composer-directory-retry').click();
  await expect(editor).toBeFocused();
  await expect(ui('send')).toBeEnabled();
  await expect(hint).toContainText('已连接');
  await expect(editor).toHaveValue('Wait for the directory');
  await page.setViewportSize({ width: 390, height: 720 });
  await ui('back').click();
  await ui('chat-' + thread.id).click();
  await expect(hint).toHaveCount(0);
  await expect(editor).toHaveValue('Wait for the directory');
  assert.deepEqual(calls, [second.root, third.root]);
  console.log('PASS reconnect waits for the directory without replaying Enter');
  console.log('PASS inline working directory recovery');
} finally {
  await browser?.close();
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
