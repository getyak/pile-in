import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';
import { createPairedRunnerClient, runPairedRunner } from '../apps/personal/server/paired-runner-worker.mjs';

const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Set AGENTROOM_EVIDENCE_DIR to an isolated evidence directory');
await mkdir(evidence, { recursive: true, mode: 0o700 });
const dataDir = await mkdtemp(join(evidence, 'runner-db-'));
const staticDir = resolve(process.env.AGENTROOM_AGENT_CARD_STATIC_DIR || 'apps/personal/dist');
const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');

const email = 'runner-owner@example.test';
const prompt = '请帮我整理三个周末计划。';
const reply = '去公园散步、在家烤面包、读一本短篇集。';
const errors = [];
const finishedJobs = new Set();
const stop = new AbortController();
let service, browser, run, loginCode;
let executions = 0;
const jobs = [];
let gate = null;
let pausedPolls = null;
let expectedPrompt;

try {
  service = await openFriendsService({
    dataDir, staticDir,
    sendCode: async (recipient, code) => {
      assert.equal(recipient, email);
      loginCode = code;
    },
  });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const context = await browser.newContext({ viewport: { width: 820, height: 920 } });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  const setupUrl = service.origin + '/app?view=agents&setup=runner';
  await page.goto(setupUrl);
  await expect(page.getByTestId('runner-setup')).toHaveCount(0);
  await page.getByTestId('friends-account-email').fill(email);
  await page.getByTestId('friends-account-start').click();
  await expect(page.getByTestId('friends-account-code')).toBeVisible();
  await page.getByTestId('friends-account-code').fill(loginCode);
  await page.getByTestId('friends-account-verify').click();

  const panel = page.getByTestId('runner-panel');
  await expect(page).toHaveURL(setupUrl);
  await expect(panel.getByTestId('runner-setup')).toBeVisible();
  await expect(panel.getByTestId('runner-empty')).toBeVisible();
  await expect(panel.getByTestId('runner-platform')).toContainText('macOS');
  await expect(panel.getByTestId('runner-platform')).toContainText('Windows');
  await expect(panel.getByTestId('runner-platform')).toContainText('Linux');
  await expect(panel.getByTestId('runner-install-command')).toHaveCount(0);
  await page.screenshot({ path: join(evidence, 'runner-platforms.png') });

  await page.setViewportSize({ width: 390, height: 844 });
  await panel.getByTestId('runner-platform-wsl2').check();
  await expect(panel.getByTestId('runner-wsl-help')).toContainText('wsl --list --verbose');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await panel.getByTestId('runner-setup').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(evidence, 'runner-platform-windows-narrow.png') });
  await panel.getByTestId('runner-harness').selectOption('pi');
  await panel.getByTestId('runner-pair-start').click();
  const pairCommand = panel.getByTestId('runner-pair-command');
  await expect(pairCommand).toHaveValue(/--harness pi$/);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: service.origin });
  await panel.getByTestId('runner-pair-command-copy').click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await pairCommand.inputValue());
  await page.setViewportSize({ width: 820, height: 920 });

  await page.goto(service.origin + '/friends');
  await expect(panel).toBeVisible();
  await panel.evaluate(details => { details.open = true; });
  await panel.getByTestId('runner-setup-open').click();
  await expect(panel.getByTestId('runner-pair-code')).toHaveCount(0);
  const mac = panel.getByTestId('runner-platform-darwin');
  await mac.press('Space');
  await expect(mac).toBeChecked();
  await expect(panel.getByTestId('runner-wsl-help')).toHaveCount(0);
  await mac.press('ArrowRight');
  await expect(panel.getByTestId('runner-platform-wsl2')).toBeChecked();
  await expect(panel.getByTestId('runner-wsl-help')).toContainText('wsl --list --verbose');
  await panel.getByTestId('runner-pair-start').click();
  const windowsCode = await panel.getByTestId('runner-pair-code').inputValue();
  await assert.rejects(createPairedRunnerClient(service.origin).act('pair', {
    code: windowsCode, name: 'Wrong platform', harness: 'codex', platform: 'linux',
  }), { status: 409, code: 'runner_pair_target_mismatch' });
  await panel.getByTestId('runner-platform-linux').check();
  await expect(panel.getByTestId('runner-wsl-help')).toHaveCount(0);
  await expect(panel.getByTestId('runner-pair-code')).toHaveCount(0);
  await panel.getByTestId('runner-pair-start').click();
  await expect(panel.getByTestId('runner-pair-code')).toBeVisible();
  await expect(panel.getByTestId('runner-pair-command')).toHaveValue(/runner\.mjs pair .* --harness codex$/);
  await expect(panel.getByTestId('runner-install-command')).toHaveValue(/\/downloads\/pile-in-runner/);
  await expect(panel.getByTestId('runner-download')).toHaveAttribute('href', '/downloads/pile-in-runner');
  const code = await panel.getByTestId('runner-pair-code').inputValue();
  const pair = await createPairedRunnerClient(service.origin).act('pair', { code, name: '书房运行器', harness: 'codex', platform: 'linux' });
  const workerClient = createPairedRunnerClient(service.origin, pair.token);
  run = runPairedRunner({
    client: {
      async act(action, fields, signal) {
        // Holding the poll back stops the heartbeat that keeps the runner online.
        if (action === 'poll' && pausedPolls) await pausedPolls.promise;
        const result = await workerClient.act(action, fields, signal);
        if (action === 'finish') finishedJobs.add(fields.jobId);
        return result;
      },
    },
    signal: stop.signal, pollMs: 250,
    execute: async (job, signal) => {
      signal.throwIfAborted();
      executions++;
      jobs.push(job);
      assert.equal(job.messages.at(-1)?.text, expectedPrompt ?? prompt, 'the runner receives the submitted turn last');
      expectedPrompt = undefined;
      if (gate) await gate.promise;
      signal.throwIfAborted();
      return `**${reply}**`;
    },
  }).then(() => null, error => error);
  const runner = panel.getByTestId(`runner-open-${pair.runner.id}`);
  await expect(runner).toContainText('Linux · Codex · 在线', { timeout: 12_000 });
  await expect(panel.getByTestId('runner-empty')).toHaveCount(0);
  await runner.click();
  const chat = panel.getByTestId('runner-chat');
  await chat.getByTestId('runner-message').fill(prompt);
  await page.reload();
  await expect(panel).toBeVisible();
  await panel.evaluate(details => { details.open = true; });
  await runner.click();
  await expect(chat.getByTestId('runner-message')).toHaveValue(prompt);
  const held = Promise.withResolvers();
  const seen = Promise.withResolvers();
  const endpoint = service.origin + '/api/agent-runner';
  const hold = async route => {
    if (route.request().method() !== 'POST' || route.request().postDataJSON()?.action !== 'send') return route.fallback();
    seen.resolve();
    await held.promise;
    await route.continue();
  };
  await page.route(endpoint, hold);
  const receipt = page.waitForResponse(response => response.url() === endpoint &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.action === 'send');
  try {
    await chat.getByTestId('runner-message').press('Enter');
    await seen.promise;
    await expect(chat.getByTestId('runner-message')).toHaveValue('');
    await expect(chat.getByTestId('runner-pending-message')).toContainText(prompt);
    await chat.getByTestId('runner-message').fill('留给下一条消息的草稿');
  } finally {
    held.resolve();
  }
  const sent = await receipt;
  await page.unroute(endpoint, hold);
  assert.equal(sent.status(), 200);
  const { jobId } = await sent.json();
  assert.ok(jobId);
  await expect.poll(() => finishedJobs.has(jobId), { timeout: 12_000, message: 'Runner acknowledges the submitted job' }).toBe(true);
  // The browser may need another four-second polling cycle after the server records the reply.
  await expect(chat.getByTestId(`runner-reply-${jobId}`)).toHaveText(reply, { timeout: 10_000 });
  await expect(chat.getByTestId('runner-pending-message')).toHaveCount(0);
  await chat.getByTestId(`runner-reply-${jobId}`).hover();
  await chat.getByTestId(`im-react-${jobId}/reply`).click();
  await page.getByTestId(`im-react-choice-${jobId}/reply-👍`).click();
  const reacted = chat.getByTestId(`im-reaction-${jobId}/reply-👍`);
  await expect(reacted).toHaveAttribute('aria-pressed', 'true');
  await reacted.click();
  await expect(reacted).toHaveCount(0);
  await expect(chat.getByTestId('runner-message')).toHaveValue('留给下一条消息的草稿');
  assert.equal(executions, 1);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: join(evidence, 'runner-conversation.png'), mask: [panel.getByTestId('runner-pair-code')] });

  // A second round in the same thread receives the earlier turn as context.
  const second = '第二轮：请引用第一轮的「公园散步」。';
  expectedPrompt = second;
  const secondReceipt = page.waitForResponse(response => response.url() === endpoint &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.action === 'send');
  await chat.getByTestId('runner-message').fill(second);
  await chat.getByTestId('runner-send').click();
  const { jobId: secondJobId } = await (await secondReceipt).json();
  await expect.poll(() => finishedJobs.has(secondJobId), { timeout: 12_000, message: 'Runner acknowledges the second job' }).toBe(true);
  await expect(chat.getByTestId(`runner-reply-${secondJobId}`)).toHaveText(reply, { timeout: 10_000 });
  assert.equal(executions, 2);
  assert.ok(jobs[1].messages.some(message => message.role === 'user' && message.text === prompt),
    'second job carries the first user turn: ' + JSON.stringify(jobs[1].messages));
  assert.ok(jobs[1].messages.some(message => message.role === 'assistant' && message.text === `**${reply}**`),
    'second job carries the first reply: ' + JSON.stringify(jobs[1].messages));

  // A refresh while a turn runs reads the same turn back and still executes it once.
  let release;
  gate = { promise: new Promise(resolve => { release = resolve; }) };
  const third = '第三轮：运行中刷新。';
  expectedPrompt = third;
  const thirdReceipt = page.waitForResponse(response => response.url() === endpoint &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.action === 'send');
  await chat.getByTestId('runner-message').fill(third);
  await chat.getByTestId('runner-send').click();
  const { jobId: thirdJobId } = await (await thirdReceipt).json();
  await expect(chat.getByTestId('runner-messages')).toContainText(third, { timeout: 10_000 });
  await expect.poll(() => executions, { timeout: 12_000, message: 'the runner claims the third turn' }).toBe(3);
  await page.reload();
  await expect(panel).toBeVisible();
  await panel.evaluate(details => { details.open = true; });
  await runner.click();
  await expect(chat.getByTestId('runner-messages')).toContainText(third, { timeout: 10_000 });
  assert.equal(executions, 3, 'a refresh must not start a second execution');
  release(); gate = null;
  await expect.poll(() => finishedJobs.has(thirdJobId), { timeout: 12_000, message: 'Runner acknowledges the refreshed job' }).toBe(true);
  await expect(chat.getByTestId(`runner-reply-${thirdJobId}`)).toHaveText(reply, { timeout: 10_000 });
  assert.equal(executions, 3);

  // A lost receipt keeps the request identity: the retry does not execute the turn twice.
  const fourth = '第四轮：回执丢失后重提。';
  expectedPrompt = fourth;
  let dropped = false;
  const drop = async route => {
    if (dropped || route.request().method() !== 'POST' || route.request().postDataJSON()?.action !== 'send') return route.fallback();
    dropped = true;
    await route.fetch();
    return route.abort('connectionreset');
  };
  await page.route(endpoint, drop);
  await chat.getByTestId('runner-message').fill(fourth);
  await chat.getByTestId('runner-send').click();
  await expect(chat.getByTestId('runner-pending-message')).toContainText('发送尚未确认', { timeout: 10_000 });
  await expect(panel.getByTestId('runner-error')).toBeVisible();
  await page.unroute(endpoint, drop);
  await expect(chat.getByTestId('runner-send')).toHaveText('重试发送');
  await chat.getByTestId('runner-send').click();
  await expect(chat.getByTestId('runner-pending-message')).toHaveCount(0, { timeout: 12_000 });
  await expect.poll(() => jobs.filter(job => job.messages.at(-1)?.text === fourth).length,
    { timeout: 12_000, message: 'the retried request executes once' }).toBe(1);

  // Abandoning an unconfirmed send keeps the request identity, so retyping the same text cannot run it twice.
  const seventh = '第七轮：放弃后重打相同内容。';
  expectedPrompt = seventh;
  const sentIds = [];
  let droppedSeventh = false;
  const dropSeventh = async route => {
    if (route.request().method() !== 'POST' || route.request().postDataJSON()?.action !== 'send') return route.fallback();
    sentIds.push(route.request().postDataJSON().clientId);
    if (droppedSeventh) return route.fallback();
    droppedSeventh = true;
    return route.abort('connectionreset');
  };
  await page.route(endpoint, dropSeventh);
  await chat.getByTestId('runner-message').fill(seventh);
  await chat.getByTestId('runner-send').click();
  await expect(chat.getByTestId('runner-pending-message')).toContainText('发送尚未确认', { timeout: 10_000 });
  await chat.getByTestId('runner-pending-discard').click();
  await expect(chat.getByTestId('runner-pending-message')).toHaveCount(0);
  await expect(chat.getByTestId('runner-abandoned-note')).toBeVisible();
  await expect(chat.getByTestId('runner-abandoned-message')).toContainText(seventh);
  await expect(chat.getByTestId('runner-messages').getByTestId('runner-abandoned-message')).toHaveCount(1);
  await chat.getByTestId('runner-message').fill('第七轮：放弃后改动的内容。');
  await expect(chat.getByTestId('runner-abandoned-changed')).toBeVisible();
  await chat.getByTestId('runner-message').fill(seventh);
  await expect(chat.getByTestId('runner-abandoned-changed')).toHaveCount(0);
  const seventhReceipt = page.waitForResponse(response => response.url() === endpoint &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.action === 'send');
  await chat.getByTestId('runner-message').fill(seventh);
  await chat.getByTestId('runner-send').click();
  await (await seventhReceipt).json();
  await page.unroute(endpoint, dropSeventh);
  assert.equal(sentIds.length, 2);
  assert.equal(sentIds[0], sentIds[1], 'an identical retry after abandoning reuses the client id');
  await expect.poll(() => jobs.filter(job => job.messages.at(-1)?.text === seventh).length,
    { timeout: 12_000, message: 'the abandoned request executes once' }).toBe(1);
  await expect(chat.getByTestId('runner-abandoned-note')).toHaveCount(0);
  await expect(chat.getByTestId('runner-abandoned-message')).toHaveCount(0);
  console.log('PASS abandoning an unconfirmed runner send keeps its client id for an identical retry');

  // A user stop waits for the execution side to confirm and publishes no reply.
  let releaseStop;
  gate = { promise: new Promise(resolve => { releaseStop = resolve; }) };
  const fifth = '第五轮：主动停止。';
  expectedPrompt = fifth;
  const stopReceipt = page.waitForResponse(response => response.url() === endpoint &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.action === 'send');
  await chat.getByTestId('runner-message').fill(fifth);
  await chat.getByTestId('runner-send').click();
  const { jobId: stopJobId } = await (await stopReceipt).json();
  await expect(chat.getByTestId(`runner-cancel-${stopJobId}`)).toHaveCount(0);
  await expect.poll(() => jobs.filter(job => job.messages.at(-1)?.text === fifth).length,
    { timeout: 12_000, message: 'the runner claims the stopped turn' }).toBe(1);
  const followUp = chat.getByTestId('runner-message');
  await followUp.fill('普通消息保留为草稿');
  await chat.getByTestId('runner-send').click();
  await expect(panel.getByTestId('runner-error')).toBeVisible();
  await expect(followUp).toHaveValue('普通消息保留为草稿');
  await expect(chat.getByTestId('runner-pending-message')).toHaveCount(0);
  await followUp.fill('/stop');
  await chat.getByTestId('runner-send').click();
  await expect(chat.getByTestId('runner-messages')).toContainText('正在等待本机确认停止', { timeout: 10_000 });
  releaseStop(); gate = null;
  await expect(chat.getByTestId('runner-messages')).toContainText('已取消', { timeout: 15_000 });
  await expect(chat.getByTestId(`runner-reply-${stopJobId}`)).toHaveCount(0);
  assert.equal(jobs.filter(job => job.messages.at(-1)?.text === fifth).length, 1);

  // The execution machine going offline explains itself, blocks a new send and recovers without re-running a turn.
  const sixth = '第六轮：设备离线后恢复。';
  expectedPrompt = sixth;
  pausedPolls = Promise.withResolvers();
  await chat.getByTestId('runner-message').fill(sixth);
  await expect(chat.getByTestId('runner-status-note')).toHaveAttribute('data-status', 'offline', { timeout: 45_000 });
  assert.match(await chat.getByTestId('runner-status-note').innerText(), /离线/);
  await expect(chat.getByTestId('runner-send')).toBeDisabled();
  await expect(chat.getByTestId('runner-message')).toHaveValue(sixth);
  pausedPolls.resolve();
  pausedPolls = null;
  await expect(chat.getByTestId('runner-status-note')).toHaveCount(0, { timeout: 15_000 });
  const sixthReceipt = page.waitForResponse(response => response.url() === endpoint &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.action === 'send');
  await chat.getByTestId('runner-send').click();
  const { jobId: sixthJobId } = await (await sixthReceipt).json();
  await expect.poll(() => finishedJobs.has(sixthJobId), { timeout: 12_000, message: 'Runner acknowledges the recovered job' }).toBe(true);
  await expect(chat.getByTestId(`runner-reply-${sixthJobId}`)).toHaveText(reply, { timeout: 10_000 });
  assert.equal(jobs.filter(job => job.messages.at(-1)?.text === sixth).length, 1);

  // A browser network outage names the lost connection and reads the same thread back without re-running a turn.
  const executionsBeforeOutage = executions;
  await page.context().setOffline(true);
  await expect(panel.getByTestId('runner-error')).toBeVisible({ timeout: 15_000 });
  await page.context().setOffline(false);
  await expect(panel.getByTestId('runner-error')).toHaveCount(0, { timeout: 20_000 });
  await expect(chat.getByTestId(`runner-reply-${sixthJobId}`)).toHaveText(reply);
  assert.equal(executions, executionsBeforeOutage, 'a reconnect must not re-run a finished turn');

  const mobile = await context.newPage();
  try {
    await mobile.setViewportSize({ width: 390, height: 844 });
    await mobile.goto(service.origin + '/app?runner=' + encodeURIComponent(pair.runner.id));
    const mobileChat = mobile.getByTestId('web-runner-chat');
    await expect(mobileChat.getByTestId(`runner-reply-${sixthJobId}`)).toHaveText(reply);
    await expect(mobileChat.getByTestId('runner-message')).toBeInViewport({ ratio: 1 });
    await expect(mobileChat.getByTestId('runner-send')).toBeInViewport({ ratio: 1 });
    await mobile.screenshot({ path: join(evidence, 'runner-conversation-narrow.png') });
  } finally {
    await mobile.close();
  }

  // The evidence names every request, the device that took it and the committed result, without message text.
  const history = await page.request.post(service.origin + '/api/agent-runner', {
    headers: { Origin: service.origin }, data: { action: 'chat', runnerId: pair.runner.id, limit: 30 },
  });
  const committed = (await history.json()).turns.map(turn => ({
    jobId: turn.id, clientId: turn.outgoingClientId, status: turn.status, replied: Boolean(turn.reply),
  }));
  await writeFile(join(evidence, 'receipt.json'), JSON.stringify({
    runner: { id: pair.runner.id, name: pair.runner.name, platform: pair.runner.platform, harness: pair.runner.harness },
    executions, turns: committed,
  }, null, 2));

  // Each text message exposes Reply, reactions, selection and Copy between revoke and the composer.
  await chat.getByTestId('runner-message').focus();
  const copies = chat.getByTestId('im-message-copy');
  const replies = chat.getByTestId("im-reply-message");
  const count = await copies.count();
  await expect(replies).toHaveCount(count);
  assert.ok(count > 0);
  const editor = chat.getByTestId('runner-message');
  const retained = await editor.inputValue();
  await replies.last().press('Enter');
  await expect(editor).toBeFocused();
  await editor.fill('保留草稿，取消引用');
  await expect(chat.getByTestId('im-reply-preview')).toBeVisible();
  await chat.getByTestId('im-cancel-reply').press('Enter');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue('保留草稿，取消引用');
  await editor.fill(retained);
  for (let index = count - 1; index >= 0; index--) {
    await page.keyboard.press('Shift+Tab');
    await expect(chat.getByTestId(/^im-react-/).nth(index)).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(replies.nth(index)).toBeFocused();
    await replies.nth(index).press('Shift+F10');
    await expect(chat.getByTestId("message-select").nth(index)).toBeVisible();
    await expect(copies.nth(index)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(replies.nth(index)).toBeFocused();
  }
  await page.keyboard.press('Shift+Tab');
  if (await page.evaluate(() => document.activeElement?.getAttribute('data-testid')) === 'runner-messages') {
    await page.keyboard.press('Shift+Tab');
  }
  const focusables = await chat.evaluate(node => [...node.querySelectorAll('button, a[href], textarea, input, select, summary, [tabindex]')]
    .map(element => element.getAttribute('data-testid') || element.textContent?.trim().slice(0, 12)));
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'runner-ask-revoke',
    'keyboard order before the composer: ' + JSON.stringify(focusables));
  await page.keyboard.press('Enter');
  await chat.getByTestId('runner-revoke').click();
  await expect(chat).toContainText('已撤销');
  await expect(chat.getByTestId('runner-status-note')).toHaveAttribute('data-status', 'revoked');
  await expect(chat.getByTestId('runner-send')).toHaveCount(0);
  assert.equal((await run)?.status, 401);
  assert.deepEqual(errors, []);
  console.log('PASS verified Friends browser sign-in, pairing, online state, harness reply, offline recovery, reconnect and revocation');
} finally {
  stop.abort();
  await run;
  await browser?.close();
  await service?.close();
  await rm(dataDir, { recursive: true, force: true });
}
