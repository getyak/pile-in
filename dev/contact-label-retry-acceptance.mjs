// The label retry reports progress for exactly as long as its read runs: no
// fixed timer, no second read while the first one is open, and no lost focus.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/contact-label-retry');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-contact-label-retry-cli', assistantManager: false, autoGroupNetwork: false });
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '标签重试验收', clientId: 'contact-label-retry' }) });
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));

// Holding the response keeps the read open, so initial loading cannot satisfy
// the progress check. The clock is installed for the same reason as in
// dev/friends-retry-acceptance.mjs: a fixed timer that clears the busy state
// early must be caught deterministically, without waiting in real time.
const save = Promise.withResolvers();
const laterSave = Promise.withResolvers();
let writes = 0;
const expectTarget = async button => {
  await expect(button).toBeVisible();
  const rect = await button.boundingBox();
  expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(44);
  expect(rect.x).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width).toBeLessThanOrEqual(page.viewportSize().width);
};
let reads = 0;
let hold = false;
let outcome = 'fail';
let release;
let nextRead;
const followUp = Promise.withResolvers();
const stale = Promise.withResolvers();
const held = new Promise(resolve => { release = resolve; });
await page.route(url => new URL(url).pathname === '/api/contact-labels', async route => {
  if (route.request().method() === 'POST') {
    writes++;
    if (writes === 1) return route.fulfill({ status: 503, json: { error: { code: 'retry', message: '稍后再试' } } });
    if (writes === 3) {
      await laterSave.promise;
      expect(route.request().postDataJSON()).toEqual({ action: 'rename', labelId: 'label-1', expectedRevision: 2, name: '后来' });
      return route.fulfill({ json: { revision: 3, labels: [{ id: 'label-1', name: '后来' }], assignments: {} } });
    }
    if (writes === 5) {
      expect(route.request().postDataJSON()).toEqual({ action: 'delete', labelId: 'many-0', expectedRevision: 5 });
      return route.fulfill({ status: 409, json: { error: { code: 'contact_label_changed', message: '标签已更新' } } });
    }
    if (writes === 4) {
      expect(route.request().postDataJSON()).toEqual({ action: 'delete', labelId: 'label-1', expectedRevision: 3 });
      return route.fulfill({ json: { revision: 4, labels: [], assignments: {} } });
    }
    await save.promise;
    expect(route.request().postDataJSON()).toEqual({ action: 'rename', labelId: 'label-1', expectedRevision: 1, name: '改名' });
    return route.fulfill({ json: { revision: 2, labels: [{ id: 'label-1', name: '改名' }], assignments: {} } });
  }
  reads++;
  if (writes >= 4) {
    const labels = Array.from({ length: 12 }, (_, index) => ({
      id: 'many-' + index, name: writes === 5 && !index ? '另一窗口改名' : '周六的徒步活动和摄影计划' + index,
    }));
    return route.fulfill({ json: { revision: writes + 1, labels, assignments: {} } });
  }
  const gate = nextRead;
  nextRead = undefined;
  if (hold) {
    await held;
    return route.fulfill({ json: { revision: 1, labels: [], assignments: {} } });
  }
  if (gate) await gate.promise;
  return route.fulfill(outcome === 'ok'
    ? { status: 200, contentType: 'application/json', body: JSON.stringify({ revision: 1, labels: [{ id: 'label-1', name: '同事' }], assignments: {} }) }
    : { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'labels_unavailable', message: '验收：标签读取失败' } }) });
});

try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-nav-contacts').click();
  await page.getByTestId('contact-label-filter-toggle').click();
  const retry = page.getByTestId('contact-label-retry');
  await expectTarget(retry);
  await expect(retry).not.toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('aria-disabled', 'true');
  const before = reads;

  await page.clock.install();
  hold = true;
  await retry.click();
  await expect.poll(() => reads).toBe(before + 1);
  const during = reads;
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await page.screenshot({ path: join(output, 'retry-pending.png') });

  // A fixed timer would report the retry as finished while the read is still
  // open, so advance past a plausible one and require the progress to still be there.
  await page.clock.fastForward(900);
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');

  // A second activation while the first read is open must not open another.
  await retry.click({ force: true });
  await retry.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  expect(reads).toBe(during);

  await page.getByTestId('im-nav-chats').click();
  await page.getByTestId('im-nav-contacts').click();
  await page.getByTestId('contact-label-filter-toggle').click();
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await retry.focus();
  // A change during an older read needs exactly one fresh read, not one per event.
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
  });
  expect(reads).toBe(during);

  // This older success cannot dismiss the focused notice while its follow-up is open.
  nextRead = followUp;
  hold = false;
  release();
  await page.clock.resume();
  await expect.poll(() => reads).toBe(during + 1);
  await expect(retry).toBeFocused();
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  followUp.resolve();
  await expect(retry).not.toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('aria-disabled', 'true');
  // The read failed again, so the notice stays and the keyboard user keeps their place.
  await expect(retry).toBeVisible();
  await expect(retry).toBeFocused();
  expect(reads).toBe(during + 1);

  outcome = 'ok';
  const afterFailure = reads;
  await retry.click();
  await expect.poll(() => reads).toBe(afterFailure + 1);
  await expect(retry).toHaveCount(0);
  await expect(page.getByTestId('contact-label-manage')).toBeVisible();
  await page.screenshot({ path: join(output, 'retry-recovered.png') });

  // A successful write supersedes a late failure from the preceding focus read.
  nextRead = stale;
  outcome = 'fail';
  const beforeWrite = reads;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => reads).toBe(beforeWrite + 1);
  const manage = page.getByTestId('contact-label-manage');
  const rename = page.getByTestId('contact-label-rename-label-1');
  const remove = page.getByTestId('contact-label-delete-label-1');
  const cancel = page.getByTestId('contact-label-cancel');
  const field = page.getByTestId('contact-label-new-name');
  const submit = page.getByTestId('contact-label-save-name');
  await manage.click();
  await rename.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('同事');
  await field.press('Escape');
  await expect(rename).toBeFocused();
  await expectTarget(rename);
  await expectTarget(remove);
  await page.setViewportSize({ width: 320, height: 640 });
  await remove.click();
  await expect(cancel).toBeFocused();
  await expectTarget(page.getByTestId('contact-label-confirm-delete'));
  await expectTarget(cancel);
  await page.screenshot({ path: join(output, 'delete-cancel.png') });
  await cancel.press('Enter');
  await expect(remove).toBeFocused();
  expect(writes).toBe(0);
  await rename.click();
  await expect(field).toBeFocused();
  await expectTarget(submit);
  await page.keyboard.type('改名');
  await expect(field).toHaveValue('改名');
  await field.press('Enter');
  await expect(page.getByTestId('contact-label-save-error')).toBeVisible();
  await expect(field).toHaveValue('改名');
  await submit.click();
  await expect.poll(() => writes).toBe(2);
  await expect(cancel).toBeDisabled();
  await expect(submit).toBeDisabled();
  await expect(field).not.toBeEditable();
  await page.screenshot({ path: join(output, 'rename-saving.png') });
  save.resolve();
  await expect(field).toHaveCount(0);
  await expect(rename).toBeFocused();
  expect(writes).toBe(2);
  const failed = page.waitForResponse(response => response.url() === base + '/api/contact-labels' && response.status() === 500);
  stale.resolve();
  await (await failed).finished();
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  expect(await retry.count()).toBe(0);
  // A later save cannot take focus away from a new task.
  await rename.click();
  await field.fill('后来');
  await submit.click();
  await expect.poll(() => writes).toBe(3);
  const search = page.getByTestId('im-search');
  await search.focus();
  laterSave.resolve();
  await expect(field).toHaveCount(0);
  await expect(search).toBeFocused();
  await remove.click();
  await page.getByTestId('contact-label-confirm-delete').click();
  await expect(manage).toHaveCount(0);
  await expect(page.getByTestId('contact-label-filter-toggle')).toBeFocused();
  expect(writes).toBe(4);

  // Never repeat a destructive operation against a newer snapshot. A long
  // filter selection must still leave the directory usable on compact screens.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const many = page.getByTestId('contact-label-delete-many-0');
  await expect(manage).toBeVisible();
  await expect(page.getByTestId('contact-label-filter-many-0')).toBeVisible();
  await manage.click();
  await many.click();
  const confirm = page.getByTestId('contact-label-confirm-delete');
  await confirm.click();
  await expect(confirm).toBeDisabled();
  await expect(page.getByTestId('contact-label-save-error')).toContainText('标签已更新');
  await cancel.click();
  await many.click();
  await expect(page.getByTestId('contact-label-delete-confirm')).toContainText('另一窗口改名');
  await cancel.click();
  await manage.click();
  for (let i = 0; i < 12; i++) await page.getByTestId('contact-label-filter-many-' + i).check();
  const results = page.getByTestId('im-list-scroll');
  await expect(results).toBeInViewport();
  expect((await results.boundingBox()).height).toBeGreaterThan(100);
  await page.screenshot({ path: join(output, 'active-labels-narrow.png') });
  const clear = page.getByTestId('contact-label-clear');
  await expect(clear).toBeInViewport({ ratio: 1 });
  await clear.click();
  await expect(clear).toHaveCount(0);
  await expect(page.getByTestId('contact-label-filter-toggle')).toBeFocused();
  expect(writes).toBe(5);
  expect(errors).toEqual([]);
  console.log('PASS contact label retry progress follows the read: ' + output);
} finally {
  laterSave.resolve();
  save.resolve();
  release();
  followUp.resolve();
  stale.resolve();
  await browser.close();
  await server.close();
}
