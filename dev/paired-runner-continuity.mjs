import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';
import { PairedRunnerService } from '../apps/personal/server/paired-runner-service.mjs';
import { createPairedRunnerClient } from '../apps/personal/server/paired-runner-worker.mjs';

// Two real browser sessions, a private Friends service and a synthetic worker.
// Use the real paired CLI separately for model and physical-device acceptance.
const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Set AGENTROOM_EVIDENCE_DIR to an isolated evidence directory');
await mkdir(evidence, { recursive: true, mode: 0o700 });
const dataDir = await mkdtemp(join(evidence, 'continuity-db-'));
const staticDir = resolve(process.env.AGENTROOM_AGENT_CARD_STATIC_DIR || 'apps/personal/dist');
const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
let service, browser, loginCode;
let clockOffset = -61_000;
const email = 'runner-owner@example.test';
try {
  service = await openFriendsService({
    dataDir, staticDir, clock: () => Date.now() + clockOffset,
    sendCode: async (_recipient, code) => { loginCode = code; },
  });
  const { origin } = service;
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const a = await browser.newPage({ viewport: { width: 1080, height: 860 } });
  const b = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  for (const page of [a, b]) page.on('pageerror', error => errors.push(error.name));
  async function request(page, action, data) {
    const api = action.startsWith('auth-') ? '/api/friends' : '/api/agent-runner';
    const result = await page.request.post(origin + api, { headers: { Origin: origin }, data: { action, ...data } });
    assert.equal(result.status(), 200, action);
    return result.json();
  }
  async function login(page, email) {
    const { challengeId } = await request(page, 'auth-start', { email });
    const verified = await request(page, 'auth-verify', { challengeId, code: loginCode, name: 'Runner owner' });
    return verified.profile.code;
  }
  const actorCode = await login(a, email);
  clockOffset = 0; // Only advance the first login cooldown. All runner times use the real clock.
  assert.equal(await login(b, email), actorCode);
  const { sessions } = await request(a, 'auth-sessions', { actorCode });
  assert.equal(sessions.length, 2);
  const { code } = await request(a, 'start-pair', { actorCode, platform: 'linux', harness: 'codex' });
  const { token, runner } = await createPairedRunnerClient(origin).act('pair', { code, name: 'Workshop', harness: 'codex', platform: 'linux' });
  const worker = createPairedRunnerClient(origin, token);
  const scoped = { actorCode, runnerId: runner.id };
  const url = origin + '/app?runner=' + runner.id;
  const endpoint = origin + '/api/agent-runner';
  await worker.act('poll');
  const finish = async (jobId, text) => {
    const lease = { jobId, claim: randomBytes(32).toString('base64url') };
    await worker.act('claim', lease);
    await worker.act('finish', { ...lease, text });
  };

  // A submits a message and types the next draft before its receipt arrives.
  // Lose only the following chat read, leaving the acknowledged job in storage.
  const first = Promise.withResolvers();
  const release = Promise.withResolvers();
  let reading = false;
  const interrupt = async route => {
    const action = route.request().postDataJSON()?.action;
    if (action === 'chat' && reading) return route.abort('connectionreset');
    if (action !== 'send') return route.continue();
    const response = await route.fetch();
    first.resolve(await response.json());
    await release.promise;
    reading = true;
    return route.fulfill({ response });
  };
  await a.goto(url);
  await expect(a.getByTestId('runner-chat')).toBeVisible();
  await a.route(endpoint, interrupt);
  const draft = 'Preserve my next draft';
  await a.getByTestId('runner-message').fill('Task one');
  await a.getByTestId('runner-send').click();
  await expect(a.getByTestId('runner-pending-message')).toBeVisible();
  await a.getByTestId('runner-message').fill(draft);
  const { jobId } = await first.promise;
  assert.ok(jobId);
  release.resolve();
  await expect(a.getByTestId('runner-error')).toBeVisible();
  await a.goto(origin + '/app?view=settings');
  await a.unroute(endpoint, interrupt);
  await finish(jobId, 'Original delivery');

  await b.goto(url);
  await expect(b.getByTestId('runner-reply-' + jobId)).toHaveText('Original delivery');
  await expect(b.getByTestId('runner-message')).toHaveValue('');
  await b.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await b.getByTestId('im-reply-message').last().press('Shift+F10');
  await b.getByTestId('runner-copy-task-' + jobId + '-reply').click();
  await expect(b.getByTestId('runner-task-copied')).toBeVisible();
  const link = await b.evaluate(() => navigator.clipboard.readText());
  assert.equal(link, url + '&job=' + jobId);
  await b.goto(origin + '/app?view=settings');

  // B sends over HTTP. Run the bulk fixture worker in-process so 62 synthetic
  // claim/finish pairs do not exhaust the shared IP rate limit.
  const advanceWindow = async start => {
    const db = new DatabaseSync(join(dataDir, 'friends.sqlite'));
    try {
      const local = new PairedRunnerService(db);
      const auth = { authorization: 'Runner ' + token };
      for (let i = start; i < start + 31; i++) {
        const sent = await request(b, 'send', { ...scoped, clientId: randomUUID(), text: 'Follow-up ' + i });
        const lease = { jobId: sent.jobId, claim: randomBytes(32).toString('base64url') };
        local.act({ action: 'claim', ...lease }, auth);
        local.act({ action: 'finish', ...lease, text: 'Delivery ' + i }, auth);
      }
    } finally { db.close(); }
  };
  await advanceWindow(1);
  await a.goto(url);
  await expect(a.getByTestId('web-runner-conversation').getByTestId('web-conversation-state')).toBeVisible();
  await expect(a.getByTestId('web-runner-conversation').getByTestId('web-conversation-time')).toBeVisible();
  await expect(a.getByTestId('runner-message')).toHaveValue(draft);
  await expect(a.getByTestId('runner-send')).toBeEnabled();
  await expect(a.getByTestId('runner-pending-message')).toHaveCount(0);
  await expect(a.getByTestId('runner-recovered-task')).toHaveAttribute('href', link.slice(origin.length));
  await expect(a.getByTestId('runner-reply-' + jobId)).toHaveCount(0);
  await a.getByTestId('runner-load-older').click();
  await expect(a.getByTestId('runner-reply-' + jobId)).toHaveCount(1);
  await expect(a.getByTestId('runner-recovered-task')).toHaveCount(0);
  // A has paged all the way back. A poll sees its queued turn while the send
  // response is in transit. B then moves the entire latest page past that turn.
  const accepted = Promise.withResolvers();
  const resume = Promise.withResolvers();
  let paused = false;
  const delay = async route => {
    const action = route.request().postDataJSON()?.action;
    if (action === 'send') {
      const response = await route.fetch();
      accepted.resolve(await response.json());
      await resume.promise;
      return route.fulfill({ response });
    }
    if (action === 'chat' && paused) await resume.promise;
    return route.continue();
  };
  await a.route(endpoint, delay);
  await a.getByTestId('runner-message').fill('Task from A');
  await a.getByTestId('runner-send').click();
  const { jobId: queuedId } = await accepted.promise;
  try {
    await a.getByTestId('runner-message').fill(draft);
    await a.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(a.getByTestId('runner-pending-message')).toHaveCount(0);
    await expect(a.getByTestId('runner-messages')).toContainText('Task from A');
    await expect(a.getByTestId('runner-reply-' + jobId)).toHaveCount(1);
    paused = true;
    await finish(queuedId, 'Completed while away');
    await advanceWindow(32);
  } finally {
    resume.resolve();
  }
  await expect(a.getByTestId('runner-messages')).toContainText('Delivery 62');
  await a.unroute(endpoint, delay);
  await expect(a.getByTestId('runner-message')).toHaveValue(draft);
  await expect(a.getByTestId('runner-recovered-task')).toHaveAttribute('href', '/app?runner=' + runner.id + '&job=' + queuedId);
  await expect(a.getByTestId('runner-messages')).not.toContainText('Task from A');
  await a.getByTestId('runner-load-older').click();
  await expect(a.getByTestId('runner-reply-' + queuedId)).toHaveText('Completed while away');
  await expect(a.getByTestId('runner-messages')).toContainText('Delivery 32');
  await expect(a.getByTestId('runner-recovered-task')).toHaveCount(0);
  await a.getByTestId('runner-load-older').click();
  await expect(a.getByTestId('runner-reply-' + jobId)).toHaveCount(1);
  await expect(a.getByTestId(/^runner-reply-/)).toHaveCount(64);
  await b.goto(link);
  const detail = b.getByTestId('runner-task');
  await expect(detail.getByTestId('runner-reply-' + jobId)).toHaveText('Original delivery');
  await expect(b.getByTestId('runner-send')).toHaveCount(0);
  assert.ok(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await b.screenshot({ path: join(evidence, 'runner-task-narrow.png') });
  await b.reload();
  await expect(detail.getByTestId('runner-reply-' + jobId)).toHaveText('Original delivery');
  await detail.getByTestId('runner-task-latest').click();
  await expect(b).toHaveURL(url);
  await expect(b.getByTestId('runner-messages')).toContainText('Delivery 62');
  await b.goto(url + '&job=' + randomUUID());
  await expect(b.getByTestId('runner-task-missing')).toBeVisible();
  await expect(b.getByTestId('runner-send')).toHaveCount(0);
  await b.goto(link + '&job=invalid');
  await expect(b.getByTestId('web-conversation-unavailable')).toBeVisible();
  assert.equal((await request(a, 'chat', scoped)).turns.length, 64);
  assert.equal((await worker.act('poll')).job, null);

  // An unavailable model produces a terminal receipt, never a second dispatch
  // or a misleading request to pair the device again.
  const failed = await request(a, 'send', { ...scoped, clientId: randomUUID(), text: 'Check unavailable model' });
  const lease = { jobId: failed.jobId, claim: randomBytes(32).toString('base64url') };
  await worker.act('claim', lease);
  await worker.act('finish', { ...lease, failed: true, reason: 'model_unavailable' });
  await b.goto(url + '&job=' + failed.jobId);
  await expect(detail.getByTestId('runner-messages')).toContainText('doctor');
  await detail.getByTestId('runner-task-latest').click();
  await expect(b.getByTestId('runner-messages')).toContainText('doctor');
  await b.getByTestId('runner-message').fill('Cannot dispatch after a terminal model failure');
  await expect(b.getByTestId('runner-send')).toBeDisabled();
  assert.equal((await request(a, 'chat', scoped)).turns.length, 65);

  // Revoking the worker retains owner history. Revoking B's login immediately
  // denies its next read. A different account cannot reuse B's link.
  await request(a, 'revoke', scoped);
  await assert.rejects(worker.act('poll'), { status: 401 });
  // Seed retired devices in this isolated fixture. The original device now falls
  // outside the catalog, but its owner still has access to its delivery receipt.
  const db = new DatabaseSync(join(dataDir, 'friends.sqlite'));
  try {
    const seed = db.prepare(`INSERT INTO paired_runners (id,owner,token_hash,name,harness,platform,created_at,last_seen,revoked_at)
      VALUES (?,?,?,'Retired','codex','linux',?,0,?)`);
    const now = Date.now();
    for (let i = 0; i < 100; i++) seed.run(randomUUID(), actorCode, randomBytes(32).toString('hex'), now, now);
  } finally { db.close(); }
  const { runners } = await request(a, 'state', { actorCode });
  assert.equal(runners.length, 100);
  assert.equal(runners.some(item => item.id === runner.id), false);
  await a.goto(url);
  await expect(a.getByTestId('web-conversation-unavailable')).toBeVisible();
  await b.goto(link);
  await expect(b.getByTestId('web-runner-conversation').first()).toBeAttached();
  await expect(detail.getByTestId('runner-reply-' + jobId)).toHaveText('Original delivery');
  await expect(detail.getByTestId('runner-task-latest')).toHaveCount(0);
  await request(a, 'auth-revoke-session', { actorCode, sessionId: sessions[1].id, expectedCurrentSessionId: sessions[0].id });
  await expect(b.getByTestId('web-sign-in')).toBeVisible({ timeout: 15000 });
  await expect(detail).toHaveCount(0);
  assert.notEqual(await login(b, 'runner-other@example.test'), actorCode);
  await b.goto(link);
  await expect(b.getByTestId('web-conversation-unavailable')).toBeVisible();
  await expect(b.getByTestId('runner-reply-' + jobId)).toHaveCount(0);
  await a.goto(link);
  await expect(a.getByTestId('runner-reply-' + jobId)).toHaveText('Original delivery');
  assert.deepEqual(errors, []);
  console.log('PASS two independent browser sessions, hidden receipt, disjoint pages, retired catalog entry, draft recovery, exact task link, no resend, model failure, both revocations and account switch');
} finally {
  await browser?.close();
  await service?.close();
  await rm(dataDir, { recursive: true, force: true });
}
