// Group collaboration progress belongs to the request itself: controls keep
// their mount and keyboard focus, report aria-busy/aria-disabled while a request
// is open, start nothing on a second activation, and stay usable after failure.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/group-collab-progress');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const errors = [], checks = [];
let status = 'failed';
const check = name => { checks.push(name); console.log('PASS ' + name); };
const expectNativeEnabled = async locator => {
  expect(await locator.evaluate(button => ({ disabled: button.disabled, attribute: button.hasAttribute('disabled') }))).toEqual({ disabled: false, attribute: false });
};
const server = await createPersonalServer({
  dataDir: join(output, 'data'), port: 0,
  staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-group-collab-progress-cli',
  assistantManager: false, autoGroupNetwork: false,
});
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (path, body) => {
  const response = await fetch(`${base}/api/${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(value)}`);
  return value;
};
await api('workspace/onboarding', { action: 'complete', name: '群协作进度验收', clientId: 'group-collab-progress-onboarding' });
for (const [id, name, handle] of [['agent_planner', '路线搭子', 'planner_helper'], ['agent_budget', '预算搭子', 'budget_helper']]) {
  server.store.put('contact', { id, kind: 'agent', name, handle, availability: 'ready', binding: { type: 'local', localAgentId: 'codex' } });
}
const thread = server.playrooms.messenger.createChat({ kind: 'group', title: '把周末交给海风', memberIds: ['agent_planner', 'agent_budget'] });
const prepared = await api(`chats/${thread.id}/sharing`, {
  action: 'prepare', brief: '周末去海边，不赶路，人均 800。', hostName: '群主人', agents: [], clientId: 'group-collab-progress-prepare',
});
expect(prepared.share.state).toBe('draft');

const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
page.on('pageerror', error => errors.push(error.message));

// One gate per endpoint; a held request stays open until the test releases it.
const control = message => ({ requests: 0, hold: false, fail: false, gate: null, message });
const holdNext = (item, { fail = false, message = '' } = {}) => {
  item.gate = null; item.hold = true; item.fail = fail; item.message = message;
};
const releaseHeld = item => {
  const gate = item.gate;
  item.hold = false; item.fail = false; item.gate = null;
  gate.release();
};
const publish = control('验收：发布暂时失败'), rules = control('验收：保存规则暂时失败');
await page.route(`**/api/chats/${thread.id}/sharing`, async route => {
  const request = route.request();
  if (request.method() !== 'POST' || request.postDataJSON()?.action !== 'publish') return route.continue();
  publish.requests++;
  if (!publish.hold) return route.continue();
  const fail = publish.fail, message = publish.message;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  publish.gate = { release };
  await pending;
  if (fail) return route.fulfill({ status: 503, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'synthetic_publish_failed', message } }) }).catch(() => {});
  return route.continue().catch(() => {});
});
await page.route('**/api/group-rules', async route => {
  const request = route.request();
  if (request.method() !== 'POST') return route.continue();
  rules.requests++;
  if (!rules.hold) return route.continue();
  const fail = rules.fail, message = rules.message;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  rules.gate = { release };
  await pending;
  if (fail) return route.fulfill({ status: 503, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'synthetic_rules_failed', message } }) }).catch(() => {});
  return route.continue().catch(() => {});
});

let publishNode, saveNode;
try {
  await page.clock.install();
  await page.goto(`${base}/?thread=${thread.id}`);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await expect(page.getByTestId('im-message-input')).toBeVisible();
  await page.getByTestId('im-group-more').click();
  await page.getByTestId('group-sharing-open').click();
  await expect(page.getByTestId('group-collaboration')).toBeVisible();
  await page.getByTestId('group-tab-invite').click();
  const publishButton = page.getByTestId('group-publish');
  await expect(publishButton).toBeVisible();
  // Freeze the clock after loading so a held request cannot hit the 15s client
  // timeout unless the test explicitly advances time.
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1000);

  // A publish request stays open. Two same-task activations must open exactly one request.
  await expect(publishButton).toBeEnabled();
  await expect(publishButton).not.toHaveAttribute('aria-busy', 'true');
  await expect(publishButton).not.toHaveAttribute('aria-disabled', 'true');
  await publishButton.focus();
  holdNext(publish, { fail: true, message: '验收：发布暂时失败' });
  await publishButton.evaluate(button => { button.click(); button.click(); });
  await expect.poll(() => publish.requests).toBe(1);
  await expect.poll(() => Boolean(publish.gate)).toBe(true);
  publishNode = await publishButton.elementHandle();
  await expect(publishButton).toHaveAttribute('aria-busy', 'true');
  await expect(publishButton).toHaveAttribute('aria-disabled', 'true');
  await expectNativeEnabled(publishButton);
  expect(await publishNode.evaluate(node => node.isConnected)).toBe(true);
  expect(await publishNode.evaluate(node => node === document.activeElement)).toBe(true);
  await page.screenshot({ path: join(output, 'publish-pending.png') });
  check('group-publish stays mounted with aria-busy and aria-disabled while publishing, and starts one request for same-task activation');

  // Thirteen seconds of clock time does not clear progress; it is bound to the request.
  await page.clock.fastForward(13000);
  await expect(publishButton).toHaveAttribute('aria-busy', 'true');
  await expect(publishButton).toHaveAttribute('aria-disabled', 'true');
  await expectNativeEnabled(publishButton);
  expect(await publishNode.evaluate(node => node.isConnected)).toBe(true);
  check('group-publish is still busy after the clock advances 13 seconds');

  // Click, Enter and Space during the open request must not start another request.
  await publishButton.click({ force: true });
  await publishButton.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  expect(publish.requests).toBe(1);
  expect(await publishNode.evaluate(node => node === document.activeElement)).toBe(true);
  check('group-publish ignores click, Enter and Space while the request is pending');

  // The failed response clears progress, keeps the error and control, and retains focus.
  releaseHeld(publish);
  await expect(publishButton).not.toHaveAttribute('aria-busy', 'true');
  await expect(publishButton).not.toHaveAttribute('aria-disabled', 'true');
  await expect(publishButton).toBeFocused();
  await expect(page.getByTestId('group-collab-error')).toContainText('验收：发布暂时失败');
  await expect(publishButton).toBeVisible();
  await expect(publishButton).toBeEnabled();
  expect(await publishNode.evaluate(node => node.isConnected)).toBe(true);
  await page.screenshot({ path: join(output, 'publish-failed.png') });
  check('a failed publish clears progress, keeps the error and focused button, and can be retried');

  // Retrying publishes the invitation.
  await page.keyboard.press('Enter');
  await expect.poll(() => publish.requests).toBe(2);
  await expect(page.getByTestId('group-publish')).toHaveCount(0);
  await expect(page.getByTestId('group-copy-invite')).toBeVisible();
  await expect(page.getByTestId('group-copy-local')).toBeFocused();
  await expect(page.getByTestId('group-collab-error')).toHaveCount(0);
  check('retrying publish succeeds after the failed attempt');

  // Rules save uses the same request-bound progress and focus behavior.
  await page.getByTestId('group-tab-rules').click();
  const saveButton = page.getByTestId('group-rules-save');
  await expect(saveButton).toBeVisible();
  await expect(saveButton).toBeEnabled();
  await expect(saveButton).not.toHaveAttribute('aria-busy', 'true');
  await expect(saveButton).not.toHaveAttribute('aria-disabled', 'true');
  await saveButton.focus();
  holdNext(rules);
  await saveButton.evaluate(button => { button.click(); button.click(); });
  await expect.poll(() => rules.requests).toBe(1);
  await expect.poll(() => Boolean(rules.gate)).toBe(true);
  saveNode = await saveButton.elementHandle();
  await expect(saveButton).toHaveAttribute('aria-busy', 'true');
  await expect(saveButton).toHaveAttribute('aria-disabled', 'true');
  await expectNativeEnabled(saveButton);
  expect(await saveNode.evaluate(node => node.isConnected)).toBe(true);
  expect(await saveNode.evaluate(node => node === document.activeElement)).toBe(true);
  await page.screenshot({ path: join(output, 'rules-pending.png') });
  check('group-rules-save stays mounted with aria-busy and aria-disabled while saving, and starts one request for same-task activation');

  await page.clock.fastForward(13000);
  await expect(saveButton).toHaveAttribute('aria-busy', 'true');
  await expect(saveButton).toHaveAttribute('aria-disabled', 'true');
  await expectNativeEnabled(saveButton);
  expect(await saveNode.evaluate(node => node.isConnected)).toBe(true);
  check('group-rules-save is still busy after the clock advances 13 seconds');

  await saveButton.click({ force: true });
  await saveButton.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  expect(rules.requests).toBe(1);
  check('group-rules-save ignores click, Enter and Space while the request is pending');

  // Later edits belong to the next save, even if the first receipt is late.
  const createGroups = page.getByTestId('group-rules-create');
  const saved = await createGroups.isChecked();
  await createGroups.click();
  await saveButton.focus();
  releaseHeld(rules);
  await expect(saveButton).not.toHaveAttribute('aria-busy', 'true');
  await expect(saveButton).not.toHaveAttribute('aria-disabled', 'true');
  await expect(saveButton).toBeFocused();
  await expect(saveButton).toBeVisible();
  await expect(saveButton).toBeEnabled();
  expect(await saveNode.evaluate(node => node.isConnected)).toBe(true);
  expect((await api('group-rules')).createGroups).toBe(saved);
  await expect(createGroups).toBeChecked({ checked: !saved });
  check('a successful rules save clears progress while keeping focus on the button');

  // Failure keeps the control and shows the error; a later retry succeeds.
  holdNext(rules, { fail: true, message: '验收：保存规则暂时失败' });
  await page.keyboard.press('Enter');
  await expect.poll(() => rules.requests).toBe(2);
  await expect.poll(() => Boolean(rules.gate)).toBe(true);
  await expect(saveButton).toHaveAttribute('aria-busy', 'true');
  await expect(saveButton).toHaveAttribute('aria-disabled', 'true');
  releaseHeld(rules);
  await expect(saveButton).not.toHaveAttribute('aria-busy', 'true');
  await expect(saveButton).not.toHaveAttribute('aria-disabled', 'true');
  await expect(saveButton).toBeFocused();
  await expect(saveButton).toBeVisible();
  await expect(page.getByTestId('group-collab-error')).toContainText('验收：保存规则暂时失败');
  await page.screenshot({ path: join(output, 'rules-failed.png') });
  await page.keyboard.press('Enter');
  await expect.poll(() => rules.requests).toBe(3);
  await expect(saveButton).not.toHaveAttribute('aria-busy', 'true');
  await expect(saveButton).not.toHaveAttribute('aria-disabled', 'true');
  await expect(saveButton).toBeFocused();
  await expect(page.getByTestId('group-collab-error')).toHaveCount(0);
  expect((await api('group-rules')).createGroups).toBe(!saved);
  check('a failed rules save keeps the error and focused button, and a later retry succeeds');

  expect(errors).toEqual([]);
  status = 'passed';
  console.log('PASS group collaboration progress: ' + output);
} finally {
  for (const item of [publish, rules]) if (item.gate) item.gate.release();
  await writeFile(join(output, 'result.json'), JSON.stringify({ status, checks, errors }, null, 2)).catch(() => {});
  await browser.close();
  await server.close();
}
if (status !== 'passed') process.exitCode = 1;
