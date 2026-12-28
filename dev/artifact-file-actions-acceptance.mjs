// A desktop file action keeps its menu open and reports progress until the
// desktop settles, starts nothing on a second activation, and closes with the
// result, the cancellation or the failure. This exercises a renderer stub.
// Desktop unit tests exercise the file helper separately.
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';
import { checkArtifactTargets } from './artifact-targets.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/artifact-file-actions');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const events = new EventEmitter();
let toolCalls = 0;
const profile = { agentId: 'codex', defaults: { provider: 'synthetic', model: 'test', thinking: 'off' }, providers: ['synthetic'], models: [], thinkingLevels: ['off'], version: 'fixture' };
const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [{ id: 'codex', name: 'Codex', installed: true, auth: { status: 'configured' }, execution: { supported: true }, profile }] }),
  executeLocalAgent: async input => {
    const call = async (name, args = {}) => {
      const response = await fetch(input.toolSession.endpoint, { method: 'POST', headers: { authorization: `Bearer ${input.toolSession.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ name, arguments: args, callId: `file-action-${++toolCalls}` }) });
      const value = await response.json();
      if (!response.ok) throw new Error(`${name}: ${JSON.stringify(value)}`);
      return value.result;
    };
    if (input.toolSession.toolNames.includes('creation_propose')) {
      await call('creation_propose', { title: '文件操作验收', kind: 'document', goal: '交付一份可导出的文档', task: '写正文', writePaths: ['plan.md'] });
      return { markdown: JSON.stringify({ action: 'reply', text: '建议做一个清晰的页面。' }), identity: { id: 'codex' } };
    }
    await call('artifact_read');
    await call('artifact_write', { path: 'plan.md', text: '# 行程\n\n第一天到达。', expectedHash: null });
    await call('artifact_submit', { summary: '正文', entryPath: 'plan.md' });
    await call('task_complete', { summary: '完成' });
    return { markdown: '完成', identity: { id: 'codex' } };
  }, assistantManager: false, autoGroupNetwork: false, onChange: () => events.emit('change') });
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
const request = async (path, body) => {
  const response = await fetch(base + '/api' + path, { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const value = await response.json();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(value)}`);
  return value;
};
await request('/workspace/onboarding', { action: 'complete', name: '文件操作验收', clientId: 'artifact-file-actions-onboarding' });
server.store.put('contact', { id: 'group_peer', kind: 'human', name: '讨论伙伴', handle: 'group-peer', version: 1 });
await request('/contacts');
const chat = await request('/chats', { kind: 'group', title: '文件操作验收群', memberIds: ['agent_codex', 'group_peer'], clientId: 'artifact-file-actions-chat' });
await request(`/threads/${chat.id}/messages`, { text: '做一个静态网页', clientId: 'artifact-file-actions-message' });
await expect.poll(() => server.store.require('thread', chat.id).runs.every(run => run.status === 'completed'), { timeout: 20000 }).toBe(true);
const proposal = server.store.list('creation_proposal')[0];
await request(`/creation-proposals/${proposal.id}/decision`, { choice: 'approve', version: proposal.version, clientId: 'artifact-file-actions-approve' });
await expect.poll(() => server.store.list('collaboration')[0]?.status, { timeout: 20000 }).toBe('completed');
const artifactId = server.store.list('collaboration')[0].artifactId;

const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [], checks = [];
page.on('pageerror', error => errors.push(error.message));
const check = name => { checks.push(name); console.log(`PASS ${name}`); };
const report = { output, artifactId, checks, errors, status: 'running' };
const openMenu = async () => { await page.getByTestId('artifact-file-actions').click(); await expect(page.getByTestId('artifact-export')).toBeVisible(); };
const settle = (result, failure) => page.evaluate(({ result, failure }) => {
  const record = window.__fileActions.pending;
  window.__fileActions.pending = null;
  if (failure) record.reject(new Error(failure)); else record.resolve(result);
}, { result, failure });
const callCount = () => page.evaluate(() => window.__fileActions.calls.length);

try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-nav-library').click();
  await page.getByTestId(`library-artifact-${artifactId}`).click();
  await expect(page.getByTestId('artifact-workspace')).toBeVisible();
  // The web build has no desktop bridge; the stub stands in for the preload.
  await page.evaluate(() => {
    window.__fileActions = { calls: [], pending: null };
    window.agentStudioPersonal = {
      onChanged: () => () => {},
      request: async ({ path, method, body }) => {
        const response = await fetch(path, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
        return { status: response.status, body: response.status === 204 ? null : await response.json() };
      },
      artifactAction: input => {
        const record = { input };
        record.promise = new Promise((resolve, reject) => { record.resolve = resolve; record.reject = reject; });
        window.__fileActions.calls.push(record);
        window.__fileActions.pending = record;
        return record.promise;
      },
    };
  });
  await page.getByTestId('artifact-tab-files').click();
  const revisionId = await page.getByTestId('artifact-revision-select').inputValue();
  expect(revisionId).toBeTruthy();
  const trigger = page.getByTestId('artifact-file-actions');
  const reveal = page.getByTestId('artifact-reveal'), exportItem = page.getByTestId('artifact-export'), status = page.getByTestId('artifact-file-action-status');
  await expect(trigger).toBeVisible();
  check('the desktop file menu appears once the bridge exists');

  // Export: the menu stays open, the running item is busy, the other one is unavailable.
  await openMenu();
  await checkArtifactTargets(page, 'artifact-file-actions', 'artifact-export', 'artifact-reveal');
  // The progress region is mounted before any action, so its text is announced when it arrives.
  await expect(status).toHaveText('');
  await exportItem.click();
  await expect(exportItem).toBeVisible();
  await expect(exportItem).toHaveAttribute('aria-busy', 'true');
  await expect(reveal).toHaveAttribute('aria-disabled', 'true');
  await expect(status).toBeVisible();
  await expect(status).toContainText('正在导出');
  // A busy container may suppress announcements inside it, so the progress text must stay outside every busy control.
  expect(await status.evaluate(element => Boolean(element.closest('[aria-busy="true"]')))).toBe(false);
  expect(await callCount()).toBe(1);
  await page.screenshot({ path: join(output, 'export-pending.png') });
  // The running item keeps its own ink instead of the unavailable dimming, and the unavailable one shows no hover wash.
  const menuStyles = await page.evaluate(() => {
    const read = id => { const style = getComputedStyle(document.querySelector(`[data-testid="${id}"]`)); return { opacity: style.opacity, background: style.backgroundColor }; };
    return { running: read('artifact-export'), other: read('artifact-reveal') };
  });
  expect(menuStyles.running.opacity).toBe('1');
  expect(Number(menuStyles.other.opacity)).toBeLessThan(1);
  // The wash arrives through a 140ms transition, so the settled value has to be polled rather than read once.
  await reveal.hover({ force: true });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="artifact-reveal"]')).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  check('the running item stays legible and the unavailable one does not look clickable');
  // A second activation while the export runs starts nothing, and the menu cannot be dismissed mid-run.
  await exportItem.click({ force: true });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await page.keyboard.press('Escape');
  // The other item and a press outside the menu are the same question: nothing else may run or close it.
  await reveal.click({ force: true });
  await page.getByTestId('artifact-workspace-title').click();
  await expect(exportItem).toBeVisible();
  await expect(status).toContainText('正在导出');
  expect(await callCount()).toBe(1);
  check('an export keeps its menu open, reports progress and ignores a second activation');

  await settle({ cancelled: false, path: '/tmp/Pile-In-aw_file-actions-1234abcd' });
  await expect(exportItem).toBeHidden();
  await expect(page.getByTestId('artifact-share-notice')).toContainText('已导出到 /tmp/Pile-In-aw_file-actions-1234abcd');
  // The press outside landed on a heading that cannot hold focus, so the document keeps it: settling must not take the focus back to the trigger.
  report.focusAfterOutsidePress = await page.evaluate(() => document.activeElement?.tagName ?? null);
  expect(report.focusAfterOutsidePress).toBe('BODY');
  await expect(trigger).not.toBeFocused();
  check('a finished export closes the menu, names the destination and leaves the focus where the press outside put it');

  // Reveal: the desktop answers without a path, so the click still has to end in a result.
  await openMenu();
  await reveal.click();
  await expect(reveal).toHaveAttribute('aria-busy', 'true');
  await expect(status).toContainText('正在打开 Finder');
  expect(await status.evaluate(element => Boolean(element.closest('[aria-busy="true"]')))).toBe(false);
  const history = page.getByTestId('artifact-tab-history');
  await history.click();
  await expect(reveal).toBeVisible();
  await expect(history).toBeFocused();
  await settle({ cancelled: false });
  await expect(reveal).toBeHidden();
  await expect(history).toBeFocused();
  await expect(page.getByTestId('artifact-share-notice')).toContainText('已请求在 Finder 中显示本地文件夹');
  check('the reveal receipt acknowledges the request without moving focus back from another tab');

  // A cancelled directory chooser is the person's own decision: close quietly.
  await openMenu();
  await exportItem.click();
  await expect(status).toBeVisible();
  await settle({ cancelled: true });
  await expect(exportItem).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.getByTestId('artifact-share-notice')).toBeHidden();
  check('a cancelled export closes the menu without an invented result and returns focus');

  // A failed export must not leave the menu open over its own alert.
  await openMenu();
  await exportItem.click();
  await expect(status).toBeVisible();
  await settle(null, '验收：导出失败');
  await expect(exportItem).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.getByTestId('artifact-workspace-error')).toContainText('验收：导出失败');
  check('a failed export closes the menu, shows the failure and returns focus');

  // The menu still works after a failure.
  await openMenu();
  await reveal.click();
  await expect(reveal).toHaveAttribute('aria-busy', 'true');
  await settle({ cancelled: false });
  await expect(page.getByTestId('artifact-share-notice')).toContainText('已请求在 Finder 中显示本地文件夹');
  const calls = await page.evaluate(() => window.__fileActions.calls.map(record => record.input));
  expect(calls).toEqual(['export', 'reveal', 'export', 'export', 'reveal'].map(kind => ({ kind, artifactId, revisionId })));
  check('the next file action works after a failure');

  expect(errors).toEqual([]);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error.message;
  process.exitCode = 1;
  await page.screenshot({ path: join(output, 'failure.png') }).catch(() => {});
} finally {
  await browser.close();
  await server.close();
  await writeFile(join(output, 'acceptance.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ output, status: report.status, checks, error: report.error }));
}
