// Isolated personal workspace. No provider, account, or existing profile is used.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const desktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = desktop('@playwright/test');
const output = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/agent-work');
const dataDir = await mkdtemp(join(tmpdir(), 'pile-agent-work-'));
await mkdir(output, { recursive: true });
const server = await createPersonalServer({ dataDir, port: 0, autoGroupNetwork: false,
  discoverLocalAgents: async () => ({ agents: [] }),
  staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist') });

function seed(id, title, states, results, finished = false, owners = [1, 2, 3]) {
  const stamp = new Date(Date.now() - ({ thr_launch: 60000, thr_study: 30000, thr_site: 15000 }[id] || 0)).toISOString();
  const members = ['self', 'agent_scout', 'agent_edit', 'agent_research'];
  const team = { id, title, version: 1, kind: 'group', status: "completed", members: members.map(contactId => ({ contactId, membershipId: contactId })), responsePolicies: {}, memberIds: members, createdAt: stamp, updatedAt: stamp,
    messages: [], decisions: [], artifacts: [], events: [], runs: [], taskTeam: { sourceThreadId: 'thr_origin', runIds: [], deliveries: [] } };
  if (finished) Object.assign(team.taskTeam, { finishedAt: stamp, outcome: 'completed' });
  states.forEach((status, index) => {
    const runId = 'run_' + id + index;
    const owner = owners[index];
    const contactId = members[owner];
    const contactSnapshot = { id: contactId, name: ['Scout', 'Mira', 'Atlas'][owner - 1] };
    const groupTask = { step: index + 1, total: states.length, prerequisiteRunIds: team.taskTeam.runIds.slice() };
    team.taskTeam.runIds.push(runId);
    team.runs.push({ id: runId, status, participantMemberships: team.members, contactId, contactSnapshot, groupTask, createdAt: stamp, updatedAt: stamp,
      ...(status === 'running' ? { progress: { text: '正在核对采访记录', phase: 'thinking', updatedAt: stamp } } : {}) });
    if (id === 'thr_review' && index < 3) {
      const source = index === 1 ? 'codex' : 'claude';
      Object.assign(team.runs.at(-1), { mode: 'codex', localAgentId: source, usage: { scope: 'run', source,
        inputTokens: 800, cachedInputTokens: 300, outputTokens: 200, ...(source === 'claude' && { costUsd: 0.025 }) } });
    }
    if (!results[index]) return;
    const [name, text] = results[index];
    const artifact = server.store.saveArtifact(id, runId, name, text, 'codex');
    team.artifacts.push(artifact);
    const messageId = 'msg_' + runId;
    team.messages.push({ id: messageId, role: 'assistant', contactId, contactSnapshot, runId, artifactId: artifact.id,
      recipientIds: members, text, attachments: [], createdAt: stamp });
    team.taskTeam.deliveries.push({ step: index + 1, runId, artifactId: artifact.id, messageId, at: stamp });
  });
  server.store.put('thread', team);
  return team;
}

let browser;
try {
  await server.listen();
  const stamp = new Date().toISOString();
  server.store.put('thread', { id: 'thr_origin', title: '筹备会', kind: 'direct', memberIds: ['self', 'agent_scout'],
    messages: [], runs: [], artifacts: [], decisions: [], events: [], status: 'completed', createdAt: stamp, updatedAt: stamp });
  const done = seed('thr_launch', '春季发布计划', ['completed', 'completed'], [
    ['发布日程', '首日邀请内测用户，第三天开放公开体验。'], ['上线清单', '确认下载入口、帮助文档和反馈渠道。'],
  ], true);
  seed('thr_study', '用户访谈分析', ['completed', 'running', 'queued'], [
    ['访谈提纲', '围绕首次使用、任务分配和结果验收展开。'],
  ]);
  seed('thr_site', '产品页文案校对', ['failed', 'blocked'], []);
  const guide = seed('thr_guide', '新成员上手指南', ['completed', 'completed'], [
    ['入门手册', '连接第一位助手，试着把讨论变成一份任务。'], ['编辑审校记录', '统一了四处产品用语，补充了一条离线操作说明。'],
  ]);
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const page = await browser.newPage({ viewport: { width: 1200, height: 780 }, colorScheme: 'light', locale: 'zh-CN' });
  page.setDefaultTimeout(12_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const byId = id => page.getByTestId(id);
  const shot = name => page.screenshot({ path: join(output, name + '.png'), animations: 'disabled' });
  await page.goto('http://127.0.0.1:' + server.address().port);
  await byId('im-nav-work').click();
  await expect(byId('im-agent-work-row')).toHaveCount(4);
  await shot('01-work');
  const detail = byId('im-agent-work-detail');
  const select = byId('im-agent-work-select');
  await expect(byId('im-work-count')).toHaveText('2');
  await expect(byId('im-agent-work-group-running').getByTestId('im-agent-work-row')).toHaveCount(1);
  await expect(detail).toHaveAttribute('data-phase', 'ready');
  await expect(byId('im-agent-work-delivery')).toHaveCount(2);
  await byId('im-search').press('ArrowDown');
  await expect(select.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(detail).toHaveAttribute('data-phase', 'blocked');
  await expect(byId('im-agent-work-recovery')).toContainText('失败原因');
  await shot('02-blocked');
  await byId('im-search').fill('Atlas');
  await expect(select).toHaveCount(1);
  await expect(detail).toHaveAttribute('data-phase', 'running');
  await expect(byId('im-agent-work-step').nth(1)).toHaveAttribute('aria-current', 'step');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('03-running-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await byId('im-nav-work').click();
  await byId('im-search').fill('入门手册');
  await expect(detail).toHaveAttribute('data-phase', 'ready');
  await page.setViewportSize({ width: 390, height: 844 });
  await select.click();
  await expect(detail).toBeVisible();
  expect(await detail.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await shot('04-compact');
  await byId('im-agent-work-delivery').nth(1).click();
  await expect(byId('personal-reader')).toContainText('统一了四处产品用语');
  await expect.poll(() => server.store.list('agent_work_seen').map(item => item.id)).toEqual([guide.artifacts[1].id]);
  await shot('05-delivery');
  await byId('personal-modal-close').click();
  await byId('im-back').click();
  await expect(select).toBeFocused();
  await expect(byId('im-search')).toHaveValue('入门手册');
  await byId('im-search').fill('');
  await page.setViewportSize({ width: 1200, height: 780 });
  await byId('im-nav-approvals').click();
  await byId('im-approval-work').click();
  await expect(byId('im-agent-work-group-new-delivery')).toContainText('Scout');
  // Withdraw the clicked delivery between render and fresh lookup, leaving a second unread one.
  await page.route('**/api/agent-work', async route => {
    const fresh = server.store.get('thread', done.id);
    fresh.taskTeam.deliveries.shift();
    server.store.put('thread', fresh);
    await route.continue();
  }, { times: 1 });
  await byId('im-agent-work-read').click();
  await expect(byId('im-error')).toBeVisible();
  await expect(byId('personal-reader')).toHaveCount(0);
  expect(server.store.list('agent_work_seen').map(item => item.id)).toEqual([guide.artifacts[1].id]);
  await expect(byId('im-agent-work-group-new-delivery')).toContainText('Mira');
  await byId('im-dismiss-error').click();
  await byId('im-search').fill('新成员');
  await byId('im-agent-work-action').click();
  await expect(byId('im-task-team-progress')).toHaveAttribute('data-phase', 'ready');
  // Seed before the finish refresh so the test never depends on a background poll.
  // Repeated owners keep separate plan steps. Browsing all steps must not read any delivery.
  seed('thr_review', '研究报告复核', Array(4).fill('completed'), [
    ['访谈摘要', '提取主题'], ['问题归类', '整理线索'], ['核对引文', '复核表述'], ['复核清单', '补充遗漏'],
  ], true, [1, 2, 1, 2]);
  await byId('im-task-team-finish').click();
  await expect(byId('im-task-card')).toHaveAttribute('data-phase', 'finished');
  expect(server.store.get('thread', 'thr_origin').messages.at(-1).taskTeamReceipt.threadId).toBe(guide.id);
  await expect(byId('im-work-count')).toHaveText('1');
  await shot('06-finish');
  await byId('im-nav-work').click();
  await expect(byId('im-work-count')).toHaveText('1');
  await expect(byId('im-agent-work-group-running').getByTestId('im-agent-work-row')).toHaveCount(1);
  await byId('im-search').fill('研究报告复核');
  await expect(select).toHaveCount(1);
  await select.click();
  const steps = byId('im-agent-work-step');
  await expect(steps).toHaveCount(4);
  await expect(steps).toContainText(['Scout', 'Mira', 'Scout', 'Mira']);
  await expect(byId('im-agent-work-delivery')).toHaveCount(4);
  expect(server.store.list('agent_work_seen').map(item => item.id)).toEqual([guide.artifacts[1].id]);
  await shot('07-four-steps');
  const usage = byId('im-agent-work-usage');
  await expect(usage).toContainText('3,000');
  await expect(usage).toContainText('2 / 4 步有费用记录');
  await expect(usage).toContainText('用量不完整');
  await byId('im-agent-work-usage-toggle').press('Enter');
  const groups = byId('im-agent-work-usage-group');
  await expect(groups).toHaveCount(2);
  await expect(groups.first()).toContainText('0.05');
  await expect(groups.first()).toContainText('66.7%');
  await expect(groups.last()).toContainText('未报告费用');
  await shot('07-usage');
  await byId('im-agent-work-usage-toggle').press('Space');
  await expect(groups.first()).toBeHidden();

  await byId('im-search').fill('产品页文案');
  await expect(detail).toHaveAttribute('data-phase', 'blocked');
  await byId('im-agent-work-records').click();
  await expect(byId('im-execution-record')).toHaveCount(2);
  await expect(byId('im-execution-record').first()).toContainText('Scout');
  await expect(byId('im-execution-record').first()).toBeFocused();
  await expect(byId('im-execution-record').first()).toBeInViewport();
  await shot('08-records');
  await page.keyboard.press('Escape');
  await expect(byId('im-conversation-details')).toHaveCount(0);

  // Restore the real restart shape without dispatching an external task.
  const updateRun = async status => {
    const thread = server.store.get('thread', 'thr_site');
    Object.assign(thread.runs[0], { mode: 'connection', phase: 'reconcile', externalTaskId: 'fixture-task',
      requiresReconciliation: true, status });
    server.store.put('thread', thread);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  };
  const checkStop = byId('im-task-team-check-stop');
  const confirmStop = byId('im-task-team-confirm-stop');
  await updateRun('unknown');
  await checkStop.click();
  await expect(confirmStop).toBeVisible();
  await updateRun('queued');
  await expect(checkStop).toHaveCount(0);
  await expect(confirmStop).toHaveCount(0);
  await expect(byId('im-task-team-retry')).toHaveCount(0);
  await expect(byId('im-task-team-finish')).toBeDisabled();
  await updateRun('unknown');
  await expect(checkStop).toBeVisible();
  await expect(confirmStop).toHaveCount(0);
  expect(server.store.get('thread', 'thr_site').runs[0].ownerConfirmedRemoteStopAt).toBeUndefined();
  await byId('im-nav-work').click();
  await byId('im-search').fill('产品页文案');
  await expect(byId('im-agent-work-recovery')).toContainText('可能已经执行');
  await shot('09-needs-check');

  // Hold the response until the user has changed context. A list poll might already be
  // in flight, so wait for the user action to become busy before changing the filter.
  const delayRecords = async (endpoint, leave) => {
    let release;
    const resume = new Promise(resolve => { release = resolve; });
    const pause = async route => { await resume; await route.continue(); };
    await page.route(endpoint, pause);
    try {
      const [request] = await Promise.all([page.waitForRequest(endpoint), byId('im-agent-work-records').click()]);
      await leave();
      release();
      await (await request.response()).finished();
    } finally {
      release();
      await page.unroute(endpoint, pause);
    }
  };
  await delayRecords('**/api/agent-work', async () => {
    await expect(byId('im-agent-work')).toHaveAttribute('aria-busy', 'true');
    await byId('im-search').fill('用户访谈分析');
  });
  await expect(byId('im-agent-work')).toHaveAttribute('aria-busy', 'false');
  await expect(detail).toHaveAttribute('data-phase', 'running');

  // A blocked second step must focus its own record, not simply the first run.
  const second = seed('thr_second', '核对报价', ['completed', 'failed'], []);
  second.runs[1].error = '报价文件无法读取';
  server.store.put('thread', second);
  await byId('im-agent-work-action').click();
  await expect(byId('im-task-team-progress')).toHaveAttribute('data-phase', 'running');
  await byId('im-nav-work').click();
  await byId('im-search').fill('核对报价');
  await byId('im-agent-work-records').click();
  await expect(byId('im-execution-record').nth(1)).toBeFocused();
  await expect(byId('im-execution-record').nth(1)).toContainText('报价文件无法读取');
  await shot('10-second-record');
  await page.keyboard.press('Escape');

  // Each target differs from the selected conversation, so a background refresh
  // of that conversation cannot satisfy the wait for the navigation request.
  for (const [id, title, leave] of [['thr_site', '产品页文案', 'back'], ['thr_second', '核对报价', 'search'], ['thr_site', '产品页文案', 'agents']]) {
    await page.setViewportSize({ width: 1200, height: 780 });
    await byId('im-nav-work').click();
    await byId('im-search').fill(title);
    await expect(select).toHaveCount(1);
    if (leave !== 'agents') {
      await page.setViewportSize({ width: 390, height: 844 });
      await select.click();
    }
    await delayRecords('**/api/threads/' + id, async () => {
      await expect(byId('im-nav-chats')).toHaveAttribute('aria-current', 'page');
      if (leave === 'agents') await byId('im-nav-agents').click();
      else if (leave === 'search') await page.keyboard.press('Control+k');
      else await byId('im-back').click();
      await expect(byId('im-list-panel')).toBeVisible();
    });
    await expect(byId('im-nav-' + (leave === 'agents' ? 'agents' : 'chats'))).toHaveAttribute('aria-current', 'page');
    await expect(byId('im-conversation-details')).toHaveCount(0);
  }
  // Read deliveries stay searchable without contributing to the action badge.
  await byId('im-nav-work').click();
  await byId('im-search').fill('春季发布计划');
  const delivered = byId('im-agent-work-delivery');
  await expect(delivered).toHaveCount(1);
  await delivered.click();
  await expect(byId('personal-reader')).toContainText('确认下载入口');
  await byId('personal-modal-close').click();
  const reviewed = byId('im-agent-work-group-reviewed');
  await expect(reviewed).toContainText('春季发布计划');
  await byId('im-search').fill('');
  await expect(byId('im-agent-work-reviewed')).toHaveAttribute('aria-expanded', 'false');
  await expect(reviewed.getByTestId('im-agent-work-row')).toHaveCount(0);
  await byId('im-agent-work-reviewed').click();
  await reviewed.getByTestId('im-agent-work-select').filter({ hasText: '春季发布计划' }).click();
  await delivered.click();
  await expect(byId('personal-reader')).toContainText('确认下载入口');
  await shot('11-reviewed');
  await byId('personal-modal-close').click();
  expect(errors).toEqual([]);
  console.log('PASS Work queue, keyboard, search, compact navigation, exact delivery, withdrawal, finish, original receipt, four steps, records, recovery and navigation during pending reads');
} finally {
  await browser?.close();
  await server.close();
  await rm(dataDir, { recursive: true, force: true });
}
