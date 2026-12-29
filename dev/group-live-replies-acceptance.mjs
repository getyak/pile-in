// Only synthetic, gated adapters. No personal workspace or external model.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const parent = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/group-live-replies');
await mkdir(parent, { recursive: true });
const output = await mkdtemp(join(parent, 'live-'));
const dataDir = join(output, 'workspace');
const profile = { agentId: 'codex', defaults: { provider: 'openai', model: 'test-model', thinking: 'low' },
  models: [], providers: ['openai'], thinkingLevels: ['low'], version: 'fixture-1' };
const actors = ['route', 'weather', 'quiet'];
const gates = Object.fromEntries(actors.map(name => [name, Promise.withResolvers()]));
const streams = new Map();
const server = await createPersonalServer({
  port: 0, dataDir, assistantManager: false, codexCommand: process.execPath,
  staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  discoverLocalAgents: async () => ({ agents: [{ id: 'codex', name: 'Codex', installed: true,
    auth: { status: 'configured' }, execution: { supported: true }, profile }] }),
  executeLocalAgent: async ({ prompt, onEvent }) => {
    const context = JSON.parse(prompt.split('<untrusted_thread_context>\n')[1].split('\n</untrusted_thread_context>')[0]);
    const handle = context.agentIdentity.handle;
    streams.set(handle, text => onEvent({ type: 'progress', phase: 'writing', text }));
    onEvent({ type: 'progress', phase: 'thinking' });
    return { markdown: JSON.stringify(await gates[handle].promise), identity: { agentId: 'codex' } };
  },
});
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.address().port;
  const api = async (path, body) => {
    const response = await fetch(origin + '/api' + path, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, clientId: crypto.randomUUID() }),
    });
    assert.ok(response.ok, path);
    return response.json();
  };
  await api('/workspace/onboarding', { action: 'complete', name: '林屿' });
  await api('/contacts');
  const memberIds = [];
  for (const [index, handle] of actors.entries()) {
    const contact = await api('/contacts', { kind: 'agent', name: ['行程助手', '天气助手', '小记'][index],
      handle, binding: { type: 'local', localAgentId: 'codex' } });
    memberIds.push(contact.id);
  }
  const room = await api('/chats', { kind: 'group', title: '周末徒步计划', memberIds });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' && { channel: 'chrome' }) });
  const page = await browser.newPage({ viewport: { width: 1180, height: 760 }, locale: 'zh-CN' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  const sendURL = origin + '/api/threads/' + room.id + '/messages';
  let expectConflict = false;
  page.on('console', event => {
    if (expectConflict && event.location().url === sendURL && event.text().includes('409')) return;
    if (['warning', 'error'].includes(event.type())) errors.push(event.type());
  });
  let progressReads = 0, bootstrapReads = 0;
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/progress')) progressReads++;
    if (path === '/api/bootstrap') bootstrapReads++;
  });
  const direct = await api('/chats', { kind: 'direct', memberIds: [memberIds[1]] });
  await page.goto(origin + '/?thread=' + room.id);
  const timeline = page.getByTestId('im-timeline'), input = page.getByTestId('im-message-input');
  await expect(input).toBeVisible();
  assert.equal(new URL(page.url()).searchParams.get('thread'), room.id);
  assert.ok(await page.title());
  // Pin the target by membership, preserve both drafts, and never send on transfer.
  await page.getByTestId('im-chat-' + direct.id).click();
  await input.fill('原有的私聊草稿');
  await page.getByTestId('im-chat-' + room.id).click();
  await input.fill('周六要带雨衣吗？');
  await page.getByTestId('im-mention-open').click();
  await page.getByTestId('im-mention-' + memberIds[1]).click();
  const audience = page.getByTestId('im-group-audience');
  await expect(input).toHaveValue('周六要带雨衣吗？ @weather ');
  await page.getByTestId('im-group-targets').click();
  for (const name of ['行程助手', '天气助手', '小记']) await expect(audience).toContainText(name);
  await page.screenshot({ path: join(output, 'group-targets.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('im-group-focus-agent')).toBeInViewport();
  assert.ok(await audience.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await page.screenshot({ path: join(output, 'group-targets-narrow.png') });
  await page.setViewportSize({ width: 1180, height: 760 });
  await page.getByTestId('im-group-focus-agent').click();
  await expect(input).toHaveValue('@weather 周六要带雨衣吗？');
  await expect(audience).not.toContainText('行程助手');
  await expect(audience).toContainText('天气助手');
  await expect(input).toBeFocused();
  await page.screenshot({ path: join(output, 'group-focused.png') });
  await page.getByTestId('im-group-private').click();
  await expect(page.getByTestId('message-forward-review')).toContainText('周六要带雨衣吗？');
  await expect(input).toHaveValue('原有的私聊草稿');
  await page.screenshot({ path: join(output, 'private-review.png') });
  await page.getByTestId('message-forward-add').click();
  await expect(input).toHaveValue('原有的私聊草稿\n\n周六要带雨衣吗？');
  await page.getByTestId('im-chat-' + room.id).click();
  await expect(input).toHaveValue('@weather 周六要带雨衣吗？');
  assert.equal((await api('/threads/' + direct.id)).messages.length, 0);
  assert.equal((await api('/threads/' + room.id)).messages.length, 0);

  await input.fill('@all 周六想去湖边走走。怎么安排行程，要带什么？');
  await input.press('Enter');
  await expect.poll(() => streams.size).toBe(3);
  await expect(timeline.getByTestId('im-group-activity')).toContainText('天气助手');
  await expect(timeline.getByTestId('im-streaming-message')).toHaveCount(0);
  const { runs } = await api('/threads/' + room.id);
  const slot = index => timeline.getByTestId('im-response-' + runs.find(run => run.contactId === memberIds[index]).id);
  const write = (name, text) => streams.get(name)(JSON.stringify({ action: 'reply', text }).slice(0, -2));
  const route = '从东门进，沿湖向北走。半小时后到木栈道，那里适合停下来拍照。';
  const weather = '上午多云，午后有阵雨。带一件轻薄雨衣，穿防滑的鞋。';
  streams.get('quiet')('{"action":"silence","reason":"PRIVATE_REASON');
  write('weather', weather.slice(0, 5));
  write('route', route.slice(0, 7));
  await expect(slot(0)).toContainText(route.slice(0, 7));
  await expect(slot(1)).toContainText(weather.slice(0, 5));
  const first = await slot(0).elementHandle();
  const reads = progressReads;
  await input.fill('还想带上相机');
  for (let i = 8; i <= route.length; i++) {
    write('route', route.slice(0, i));
    write('weather', weather.slice(0, i));
  }
  await expect(slot(0)).toContainText(route);
  await expect(slot(1)).toContainText(weather);
  assert.ok(progressReads > reads);
  await expect(timeline.getByTestId('im-streaming-message')).toHaveCount(2);
  await expect(slot(0)).not.toContainText(weather);
  await expect(timeline).not.toContainText(/PRIVATE_REASON|"action"/);
  assert.equal(await first.evaluate(node => node.isConnected), true);
  assert.equal(await page.evaluate(key => localStorage.getItem(key)?.includes('东门进') ?? false,
    'agentstudio.messenger.thread.' + room.id), false);
  await page.screenshot({ path: join(output, 'parallel.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await expect(slot(1)).toBeInViewport();
  assert.ok(await timeline.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await page.screenshot({ path: join(output, 'narrow.png') });
  // A full invalidation can reflect a membership change. Old drafts must
  // disappear before the next authorized read, even if its response stalls.
  const resumeRead = Promise.withResolvers();
  let reading = false;
  const progressPath = '**/api/threads/' + room.id + '/progress';
  await page.route(progressPath, async request => {
    reading = true;
    await resumeRead.promise;
    await request.continue();
  });
  try {
    server.worker.notify({ threadId: room.id });
    await expect.poll(() => reading).toBe(true);
    await expect(timeline.getByTestId('im-streaming-message')).toHaveCount(0);
    await expect(slot(0).getByTestId('im-run-status')).toBeVisible();
    await expect(timeline).not.toContainText(route);
    await expect(timeline).not.toContainText(weather);
    assert.equal(await first.evaluate(node => node.isConnected), true);
    await expect(input).toHaveValue('还想带上相机');
  } finally { resumeRead.resolve(); }
  await expect(slot(0)).toContainText(route);
  await expect(slot(1)).toContainText(weather);
  assert.equal(await first.evaluate(node => node.isConnected), true);
  await page.unroute(progressPath);
  gates.weather.resolve({ action: 'reply', text: weather });
  gates.quiet.resolve({ action: 'silence', reason: '无需补充' });
  await expect(timeline.getByTestId('im-message').filter({ hasText: weather })).toHaveCount(1);
  await expect(timeline.getByTestId('im-streaming-message')).toHaveCount(1);
  await expect(slot(0)).toContainText(route);
  await expect(timeline.getByTestId('im-group-activity')).toHaveCount(0);
  gates.route.resolve({ action: 'reply', text: route });
  await expect(timeline.getByTestId('im-streaming-message')).toHaveCount(0);
  await expect(timeline.getByTestId('im-message')).toHaveCount(3);
  await expect(timeline.getByTestId('im-message').last()).toContainText(route);
  await expect(input).toHaveValue('还想带上相机');
  // The preview must survive a policy change between pressing Send and acceptance.
  await page.setViewportSize({ width: 1180, height: 760 });
  const original = await api('/threads/' + room.id);
  const changed = Promise.withResolvers();
  await page.route(sendURL, async intercepted => {
    const result = await api('/chats/' + room.id, { version: original.version,
      responsePolicies: Object.fromEntries(memberIds.map(id => [id, 'mention'])) });
    changed.resolve(result.groupScope);
    await intercepted.continue();
  }, { times: 1 });
  expectConflict = true;
  const rejection = page.waitForResponse(response => response.url() === sendURL);
  await input.press('Enter');
  const blocked = await rejection;
  assert.deepEqual(blocked.request().postDataJSON().expectedGroupScope, original.groupScope);
  assert.equal(blocked.status(), 409);
  await expect(input).toHaveValue('还想带上相机');
  await expect(page.getByTestId('im-group-targets')).toHaveCount(0);
  assert.equal((await api('/threads/' + room.id)).messages.length, original.messages.length);
  await page.screenshot({ path: join(output, 'group-scope-changed.png') });
  expectConflict = false;
  const retry = page.waitForResponse(response => response.url() === sendURL);
  await input.press('Enter');
  const sent = await retry;
  assert.deepEqual(sent.request().postDataJSON().expectedGroupScope, await changed.promise);
  assert.equal(sent.status(), 200);
  const updated = await api('/threads/' + room.id);
  assert.equal(updated.messages.filter(row => row.text === '还想带上相机').length, 1);
  assert.equal(updated.runs.length, original.runs.length);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ origin, title: await page.title(), progressReads, bootstrapReads, errors, output }));
} finally {
  for (const gate of Object.values(gates)) gate.resolve({ action: 'silence', reason: '结束' });
  await browser?.close();
  await server.close();
  await rm(dataDir, { recursive: true, force: true });
}
