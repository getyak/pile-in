import { createRequire } from 'node:module';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = require('@playwright/test');
const evidenceDir = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/timeline-order');
await mkdir(evidenceDir, { recursive: true });
const output = await mkdtemp(join(evidenceDir, 'browser-'));
const app = await createPersonalServer({
  dataDir: join(output, 'synthetic-workspace'),
  port: 0,
  staticDir: resolve(process.env.AGENTROOM_TIMELINE_STATIC_DIR || 'apps/personal/dist'),
  discoverLocalAgents: async () => ({ agents: [] }),
  codexCommand: '/agentroom-synthetic-missing-timeline-codex',
});

const checks = [], errors = [];
const pass = check => { checks.push(check); console.log(`PASS ${check}`); };
let browser, page;
try {
  await app.listen();
  const origin = `http://127.0.0.1:${app.address().port}`;
  async function request(path, body) {
    const response = await fetch(origin + '/api' + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify({ ...body, clientId: crypto.randomUUID() }) : undefined,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(result.error)}`);
    return result;
  }
  const snapshot = threadId => request(`/threads/${threadId}`);
  const send = (threadId, text) => request(`/threads/${threadId}/messages`, { text });
  await request('/bootstrap');
  const peer = await request('/contacts', { kind: 'human', name: '测试联系人', handle: 'timeline-peer' });
  const peerTwo = await request('/contacts', { kind: 'human', name: '第二位测试联系人', handle: 'timeline-peer-two' });
  const direct = await request('/chats', { kind: 'direct', memberIds: [peer.id] });
  const group = await request('/chats', { kind: 'group', title: '时间线测试群', memberIds: [peer.id, peerTwo.id] });
  const prompt = (await send(direct.id, '请先交付一份测试文件')).messages.at(-1);
  const artifactId = 'artifact_timeline_fixture';
  const workId = 'collaboration_timeline_fixture';
  const linkId = 'link_timeline_fixture';
  const firstRevision = 'rev_timeline_first';
  const secondRevision = 'rev_timeline_second';
  const deliveryAt = new Date(Date.parse(prompt.createdAt) + 1).toISOString();
  const work = { id: workId, threadId: direct.id, messageId: prompt.id, artifactId, createdAt: prompt.createdAt,
    steps: [{ id: 'step_timeline_fixture', contactId: peer.id, status: 'completed' }] };
  const link = { id: linkId, threadId: direct.id, artifactId, state: 'active', follow: false,
    audienceIds: direct.memberIds, audienceBindings: { [peer.id]: 'null' }, paths: ['**'] };
  app.store.transaction(() => {
    app.store.put('workspace_artifact', { id: artifactId, title: '顺序测试文件', kind: 'document', status: 'active', deliveredRevisionId: firstRevision });
    app.store.put('artifact_revision', { id: firstRevision, artifactId, state: 'committed', deliveredAt: deliveryAt });
    app.store.put('artifact_link', { ...link, revisionId: firstRevision, version: 1, sourceWorkId: workId, createdAt: deliveryAt });
    app.store.put('collaboration', {
      ...work, status: 'completed', finalRevisionId: firstRevision, finishedAt: deliveryAt,
      finalChecks: { passed: true, scope: 'synthetic' },
    });
    app.store.put('artifact_tool_receipt', { id: 'tool_timeline_fixture', threadId: direct.id, contactId: peer.id,
      workId, name: 'timeline-fixture', state: 'completed', ok: true, createdAt: deliveryAt });
  });
  await send(direct.id, '你好，文件已经交付');
  expect((await snapshot(direct.id)).creation.collaborations[0].finalRevisionId).toBe(firstRevision);

  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
  page.on('pageerror', error => errors.push(error.message));
  const enter = threadId => page.goto(`${origin}/?thread=${threadId}`);
  const timeline = page.getByTestId('im-timeline');
  const message = text => timeline.getByTestId('im-message').filter({ hasText: text });
  const messageById = id => timeline.locator(`[data-testid="im-message"][data-message-id="${id}"]`);
  const result = timeline.getByTestId('artifact-result-card');
  const contentRows = timeline.locator('[data-testid="im-message"], [data-testid="artifact-result-card"]');
  const revisionInLocation = () => new URL(page.url()).searchParams.get('revision');

  await enter(direct.id);
  const deliveryOrder = ['请先交付一份测试文件', '顺序测试文件', '你好，文件已经交付'];
  await expect(contentRows).toContainText(deliveryOrder);
  await expect(timeline.getByTestId('artifact-linked')).toHaveCount(0);
  await expect(timeline.getByTestId('artifact-tool-activity')).toHaveCount(0);
  await page.reload();
  await expect(contentRows).toContainText(deliveryOrder);
  pass('earlier delivery stays above the later hello on load and reload, with no extra copy or tool log in the transcript');
  await page.screenshot({ path: join(output, 'delivery-order.png') });

  app.store.put('artifact_revision', { id: secondRevision, artifactId, state: 'committed', deliveredAt: new Date().toISOString() });
  app.store.put('workspace_artifact', { ...app.store.require('workspace_artifact', artifactId), deliveredRevisionId: secondRevision });
  await result.getByTestId('artifact-open').click();
  await expect.poll(revisionInLocation).toBe(firstRevision);
  await enter(direct.id);
  app.store.updateThread(direct.id, thread => {
    const at = new Date().toISOString();
    thread.decisions.push({
      id: 'timeline_provider_choice', kind: 'provider_approval', requestType: 'choice', authority: 'provider',
      state: 'decided', choiceLabel: '继续', version: 1, choices: [], deliveryState: 'delivered', createdAt: at,
      title: '文件交付之后的审批回执', summary: '合成审批回执', preview: '{}',
      decision: { choice: 'continue', decidedAt: at },
    });
  });
  app.store.put('artifact_link', { ...link, revisionId: secondRevision, version: 2, createdAt: new Date().toISOString() });
  await send(direct.id, '这条消息在重新共享之后');
  const reshared = (await snapshot(direct.id)).creation;
  expect(reshared.links[0].revisionId).toBe(secondRevision);
  expect(reshared.collaborations[0].artifactId).toBeNull();
  await page.reload();
  const shareRows = timeline.locator('[data-testid="im-message"], [data-testid="im-inline-decision"], [data-testid="artifact-linked"]');
  await expect(shareRows).toContainText(['你好，文件已经交付', '文件交付之后的审批回执', '已共享作品', '这条消息在重新共享之后']);
  await expect(result.getByTestId('artifact-open')).toHaveCount(0);
  await timeline.getByTestId('artifact-linked').click();
  await expect.poll(revisionInLocation).toBe(secondRevision);
  pass('approval and v2 re-share publish in order, and delivery opens only its originally authorized revision');

  app.store.updateThread(direct.id, thread => { thread.messages[0].role = 'system'; });
  await enter(direct.id);
  await timeline.getByTestId('im-timeline-source').first().click();
  const systemSource = timeline.getByTestId('im-schedule-event').locator('..');
  await expect(systemSource).toBeFocused();
  pass('delivery source navigation also focuses schedule events that have no message bubble');

  const earlier = (await send(group.id, '这是最初的问题')).messages.at(-1);
  const firstQuestion = messageById(earlier.id);
  const runId = 'run_delayed_timeline_fixture';
  const running = {
    id: runId, messageId: earlier.id, status: 'running', mode: 'codex', contactId: peer.id, createdAt: earlier.createdAt,
    startedAt: earlier.createdAt,
    progress: { phase: 'writing', text: '这段进度仍在运行', updatedAt: earlier.createdAt },
  };
  app.store.updateThread(group.id, thread => { thread.runs.push(running); });
  app.store.updateThread(group.id, thread => {
    thread.messages.push(...Array.from({ length: 200 }, (_, index) => ({
      id: `timeline_history_${index}`, role: 'user', contactId: 'self',
      text: `历史消息 ${index + 1}。`, createdAt: earlier.createdAt,
    })));
  });
  await send(group.id, '这是发送在回复之前的追问');
  await enter(group.id);
  await expect(message('这是发送在回复之前的追问')).toBeVisible();
  await expect(firstQuestion).toHaveCount(0);
  async function loadOriginalQuestion() {
    for (let pageIndex = 0; pageIndex < 4 && !(await firstQuestion.count()); pageIndex++) {
      await timeline.getByTestId('im-load-more').click();
    }
    await expect(firstQuestion).toBeVisible();
  }
  await timeline.getByTestId('im-load-more').scrollIntoViewIfNeeded();
  const firstCurrentMessageId = await timeline.getByTestId('im-message').first().getAttribute('data-message-id');
  const anchor = messageById(firstCurrentMessageId);
  const anchorTop = () => anchor.evaluate(node => node.getBoundingClientRect().top - node.closest('[data-testid="im-timeline"]').getBoundingClientRect().top);
  const anchoredAt = await anchorTop();
  await loadOriginalQuestion();
  await expect.poll(async () => Math.abs(await anchorTop() - anchoredAt)).toBeLessThan(3);
  const preview = timeline.getByTestId(`im-response-${runId}`).getByTestId('im-streaming-message');
  await expect(preview).toContainText('这段进度仍在运行');
  await timeline.evaluate(node => { node.scrollTop = 0; node.dispatchEvent(new Event('scroll')); });
  const newMessages = page.getByTestId('im-new-results');
  await expect(newMessages).toHaveCount(0);
  app.store.updateThread(group.id, thread => {
    thread.runs.find(run => run.id === runId).progress = {
      ...running.progress, text: '这是同一条运行的最新进度', updatedAt: new Date().toISOString(),
    };
  });
  app.worker.notify({ threadId: group.id, progressOnly: true });
  await expect(preview).toContainText('这是同一条运行的最新进度');
  await expect(newMessages).toHaveCount(0);
  pass('updates to a running preview do not announce a new message while reading history');

  const replyText = '这是后来完成的回复';
  app.store.updateThread(group.id, thread => {
    const run = thread.runs.find(item => item.id === runId);
    const finishedAt = new Date().toISOString();
    run.status = 'completed';
    run.finishedAt = finishedAt;
    delete run.progress;
    thread.messages.push({ id: 'late_reply_timeline_fixture', role: 'assistant', contactId: peer.id,
      runId, text: replyText, createdAt: finishedAt });
  });
  app.worker.notify({ threadId: group.id });
  await expect(newMessages).toBeVisible();
  await newMessages.click();
  await expect(message(replyText)).toBeInViewport();
  await page.reload();
  await expect(timeline.getByTestId('im-message').last()).toContainText(replyText);
  await expect(firstQuestion).toHaveCount(0);
  await expect(timeline.getByTestId('im-message').filter({
    hasText: /这是发送在回复之前的追问|这是后来完成的回复/,
  })).toContainText(['这是发送在回复之前的追问', replyText]);
  await message(replyText).getByTestId('im-reply-quote').click();
  await expect(firstQuestion).toBeFocused();
  await expect(timeline.getByTestId('im-message').last()).toContainText(replyText);
  pass('a late reply publishes after the follow-up and links back to its original question outside the latest window');
  expect(errors).toEqual([]);
} catch (error) {
  await page?.screenshot({ path: join(output, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await writeFile(join(output, 'receipt.json'), JSON.stringify({ synthetic: true, checks, errors }, null, 2));
  await browser?.close();
  await app.close();
  console.log(`Timeline browser evidence: ${output}`);
}
