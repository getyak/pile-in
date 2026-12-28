import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';
import { checkArtifactTargets } from './artifact-targets.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium } = createRequire(require.resolve('@playwright/test'))('playwright');
const { expect } = require('@playwright/test');
const output = resolve(process.env.AGENTROOM_LIBRARY_EVIDENCE_DIR || 'output/playwright/material-library');
await mkdir(output, { recursive: true });
const dataDir = await mkdtemp(join(output, 'isolated-'));
const checks = [], errors = [];
const title = '旅行预算表.md';
const original = '# 旅行预算\n初始估算：交通与住宿，合成验收编号木棉。';
const updated = `# 旅行预算
> 第二版已加入应急交通。出发前请确认同行人数，并在群聊中同步最新预算。

## 行程安排

- 周五出发，先入住车站附近，方便第二天转车。
- 周六安排主行程，晚餐前在群聊确认次日的集合时间。
- 周日留出半天机动时间，下午返程。

## 费用估算

| 项目 | 预计费用 |
| --- | ---: |
| 往返交通 | 500 元 |
| 两晚住宿 | 800 元 |
| 应急交通 | 200 元 |
`;
let browser, proposalRevision;
const app = await createPersonalServer({
  dataDir, port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'), codexCommand: process.execPath,
  discoverLocalAgents: async () => ({ agents: [{ id: 'codex', name: 'Codex', installed: true, auth: { status: 'configured' }, execution: { supported: true } }] }),
  executeLocalAgent: async ({ prompt, toolSession }) => {
    const context = JSON.parse(prompt.split('<untrusted_thread_context>\n')[1].split('\n</untrusted_thread_context>')[0]);
    const request = context.messages.find(message => message.id === context.currentMessageId)?.text || '';
    const tool = async (name, args) => {
      const result = await fetch(toolSession.endpoint, { method: 'POST', headers: {
        authorization: 'Bearer ' + toolSession.token, 'content-type': 'application/json',
      }, body: JSON.stringify({ name, arguments: args, callId: name }) });
      expect(result.status).toBe(200);
      return (await result.json()).result;
    };
    if (request === '发一份预算文件') {
      await tool('reply_with_files', { files: [{ name: title, text: original }, { name: '费用明细.csv', text: '类型,金额\n机票,500' }] });
      return { markdown: '预算文件和费用明细整理好了。' };
    }
    if (request.includes('加入一条应急联系人')) {
      const { artifacts } = await tool('artifact_list', {});
      const work = artifacts.find(artifact => artifact.title.includes('旅行预算表'));
      expect(work).toBeTruthy();
      const { files } = await tool('artifact_read', { artifactId: work.id });
      expect(files[0].text).toBe(updated);
      await tool('creation_propose', { artifactId: work.id, title: work.title, kind: 'document', goal: '加入应急联系人',
        task: '更新预算文档中的应急信息', writePaths: [files[0].path] });
      proposalRevision = work.revisionId;
      return { markdown: JSON.stringify({ action: 'reply', text: '修改方案已准备好。' }) };
    }
    return { markdown: '嗨，有什么想聊的？' };
  },
});

try {
  await app.listen();
  const base = `http://127.0.0.1:${app.address().port}`;
  const call = async (path, body, addId = false) => {
    const response = await fetch(`${base}/api${path}`, body === undefined ? {} : { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(addId ? { ...body, clientId: crypto.randomUUID() } : body) });
    const result = await response.json();
    expect(response.ok, JSON.stringify(result)).toBe(true);
    return result;
  };
  await call('/contacts');
  await call('/workspace/onboarding', { action: 'complete', name: '合成验收' }, true);
  const agent = await call('/contacts', { kind: 'agent', name: '旅行规划 Agent', handle: 'travel', binding: { type: 'local', localAgentId: 'codex' } }, true);
  const chat = await call('/chats', { kind: 'direct', memberIds: [agent.id] }, true);
  const partner = await call('/contacts', { kind: 'human', name: '旅行伙伴', handle: 'partner' }, true);
  const group = await call('/chats', { kind: 'group', title: '旅行筹备群', memberIds: [agent.id, partner.id] }, true);
  await call(`/threads/${chat.id}/attachments`, { name: '未发送.txt', mime: 'text/plain', data: Buffer.from('Only draft').toString('base64'), uploadId: crypto.randomUUID() });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const page = await browser.newPage({ viewport: { width: 1320, height: 860 } });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/?thread=${chat.id}`);
  await expect(page.getByTestId('im-app')).toBeVisible();
  const composer = page.getByTestId('im-message-input');
  for (const [message, reply] of [['嗨', '嗨，有什么想聊的？'], ['发一份预算文件', '预算文件和费用明细整理好了。']]) {
    await composer.fill(message);
    await page.getByTestId('im-send').click();
    await expect(page.getByTestId('im-timeline')).toContainText(reply);
  }
  const result = page.getByTestId('artifact-library');
  const search = page.getByTestId('im-search');
  const resultRow = result.getByTestId(/^library-material-file:/).filter({ hasText: title });
  await page.getByTestId('im-message-attachment').filter({ hasText: title }).click();
  await expect(page.getByTestId('im-attachment-text')).toContainText('合成验收编号木棉');
  const star = page.getByTestId('library-preview-favorite');
  await expect(star).toHaveAttribute('aria-pressed', 'false');
  await checkArtifactTargets(page, 'library-preview-favorite', 'library-preview-promote');
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('personal-modal-close').click();
  await page.getByTestId('im-nav-library').click();
  await expect(result.getByTestId(/^library-material-file:/)).toHaveCount(2);
  await expect(result).not.toContainText(/助手的结果|未发送\.txt/);
  checks.push('ordinary replies and unsent drafts stay out; sent items are listed and can be saved from the message');
  await page.setViewportSize({ width: 900, height: 320 });
  await page.getByTestId('library-source-filter').selectOption(chat.id);
  await page.getByTestId('library-date-filter').selectOption('custom');
  await expect(page.getByTestId('library-date-start')).toBeVisible();
  await resultRow.focus();
  await expect(resultRow).toBeFocused();
  await page.screenshot({ path: join(output, 'library-short-window.png') });
  await expect(resultRow).toBeInViewport({ ratio: 0.95 });
  await page.getByTestId('library-date-filter').selectOption('');
  await page.getByTestId('library-source-filter').selectOption('');
  await page.setViewportSize({ width: 1320, height: 860 });
  checks.push('custom dates and a source filter leave results reachable in a short window');
  await page.getByTestId('library-scope-favorites').click();
  await expect(resultRow).toBeVisible();
  await expect(result).not.toContainText('费用明细.csv');
  await search.fill('找今天我收藏过的木棉');
  await expect(page.getByTestId('library-inferred-date')).toBeVisible();
  await expect(resultRow).toBeVisible();
  await expect(result).not.toContainText('费用明细.csv');
  await resultRow.click();
  await expect(page.getByTestId('library-material-preview')).toContainText('合成验收编号木棉');
  await page.screenshot({ path: join(output, 'library-search-and-preview.png') });
  await page.reload();
  await expect(page.getByTestId('library-preview-favorite')).toHaveAttribute('aria-pressed', 'true');
  await checkArtifactTargets(page, 'library-preview-source', 'library-preview-favorite', 'library-preview-promote');
  await page.getByTestId('library-preview-source').click();
  const originalMessage = page.getByTestId('im-message').filter({ hasText: '预算文件和费用明细整理好了。' });
  await expect(originalMessage).toBeFocused();
  checks.push('search finds a content-only term using a visible date filter and returns to the source message');
  await page.getByTestId('im-message-attachment').filter({ hasText: title }).click();
  await page.getByTestId('library-preview-promote').click();
  await expect(page.getByTestId('artifact-workspace')).toContainText('合成验收编号木棉');
  const artifactId = new URL(page.url()).searchParams.get('artifact');
  expect(artifactId).toBeTruthy();
  const before = await call(`/library/artifacts/${artifactId}`);
  await page.getByTestId('artifact-tab-files').click();
  await checkArtifactTargets(page, 'artifact-edit');
  await page.getByTestId('artifact-edit').click();
  await page.getByTestId('artifact-editor').fill(updated);
  await checkArtifactTargets(page, 'artifact-edit-save');
  await page.getByTestId('artifact-edit-save').click();
  await expect(page.getByTestId('artifact-file-content')).toContainText('第二版已加入应急交通');
  const after = await call(`/library/artifacts/${artifactId}`);
  expect(after.revisions).toHaveLength(2);
  const first = await call(`/library/artifacts/${artifactId}/files`, { revisionId: before.artifact.headRevisionId });
  expect(first.files[0].text).toBe(original);
  checks.push('saving a file creates v1; the next human edit is a separate version');
  const revisionPicker = page.getByTestId('artifact-revision-select');
  const preview = page.getByTestId('artifact-document-preview');
  await page.getByTestId('artifact-tab-preview').click();
  await revisionPicker.selectOption(before.artifact.headRevisionId);
  await expect(preview).toContainText('初始估算');
  const share = page.getByTestId('artifact-share');
  await share.click();
  await expect(page.getByTestId('artifact-share-form')).toContainText('共享版本 1');
  await page.keyboard.press('Escape');
  await expect(share).toBeFocused();
  await share.click();
  await page.getByTestId('artifact-share-thread').selectOption(group.id);
  await expect(page.getByTestId('artifact-share-form')).toContainText('旅行规划 Agent');
  await expect(page.getByTestId('artifact-share-follow')).not.toBeChecked();
  const shareControls = ['artifact-share-thread', 'artifact-share-paths', 'artifact-share-follow-label', 'artifact-share-confirm'];
  await checkArtifactTargets(page, ...shareControls);
  await page.screenshot({ path: join(output, 'library-share-version.png') });
  await page.getByTestId('artifact-share-confirm').click();
  await expect(page.getByTestId('artifact-share-notice')).toContainText('固定为版本 1');
  const { links } = await call(`/library/artifacts/${artifactId}`);
  expect(links.find(link => link.threadId === group.id)).toMatchObject({
    follow: false, revisionId: before.artifact.headRevisionId, state: 'active',
  });
  await page.getByTestId('artifact-tab-permissions').click();
  await expect(page.getByTestId('artifact-share-revoke')).toBeVisible();
  await checkArtifactTargets(page, 'artifact-share-revoke');
  checks.push('sharing a historical version keeps it pinned and exposes the group permission controls');
  await revisionPicker.selectOption(after.artifact.headRevisionId);
  await page.getByTestId('artifact-tab-preview').click();
  await expect(preview).toContainText('第二版已加入应急交通');
  await page.getByTestId('im-nav-library').click();
  await page.getByTestId('library-scope-all').click();
  await page.getByTestId(`library-artifact-${artifactId}`).click();
  await expect(preview).toContainText('第二版已加入应急交通');
  await page.screenshot({ path: join(output, 'library-work-desktop.png') });
  await page.getByTestId('artifact-agent-handoff').click();
  const beforeDraft = (await call(`/threads/${chat.id}`)).messages.length;
  await page.getByTestId('artifact-agent-instruction').fill('加入一条应急联系人');
  await checkArtifactTargets(page, 'artifact-agent-prepare');
  await page.getByTestId('artifact-agent-prepare').click();
  await expect(composer).toHaveValue(/加入一条应急联系人/);
  await expect(page.getByTestId('im-artifact-handoff-draft')).toContainText('版本 2');
  const discussion = new URL(page.url()).searchParams.get('thread');
  expect(discussion).toBe(chat.id);
  expect((await call(`/threads/${discussion}`)).messages).toHaveLength(beforeDraft);
  const stale = await fetch(`${base}/api/threads/${discussion}/messages`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientId: crypto.randomUUID(), text: '尝试提交过期版本',
      artifactHandoff: { artifactId, revisionId: before.artifact.headRevisionId, agentId: agent.id } }) });
  expect(stale.status).toBe(409);
  expect((await call(`/threads/${discussion}`)).messages).toHaveLength(beforeDraft);
  await page.reload();
  await expect(page.getByTestId('im-artifact-handoff-draft')).toContainText('版本 2');
  await page.getByTestId('im-send').click();
  await expect(page.getByTestId('creation-card')).toBeVisible();
  expect(proposalRevision).toBe(after.artifact.headRevisionId);
  checks.push('Agent reads the selected published version after the user sends the prepared draft');
  await page.getByTestId('im-nav-library').click();
  await page.getByTestId('library-scope-works').click();
  await expect(page.getByTestId(`library-artifact-${artifactId}`)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId(`library-artifact-${artifactId}`).click();
  const workspace = page.getByTestId('artifact-workspace');
  await expect(workspace).toBeVisible();
  await expect(preview).toContainText('第二版已加入应急交通');
  expect(await workspace.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  const budgetTable = preview.getByTestId('markdown-table-scroll');
  await expect(budgetTable).toBeVisible();
  expect(await budgetTable.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await expect(budgetTable).not.toHaveAttribute('tabindex', '0');
  await expect(budgetTable).not.toHaveAttribute('role', 'region');
  checks.push('a two-column table fits the narrow reader without a redundant scrolling region');
  await page.screenshot({ path: join(output, 'library-work-narrow.png') });
  const views = ['preview', 'files', 'history', 'activity', 'permissions'].map(id => 'artifact-tab-' + id);
  for (const [width, height] of [[320, 568], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await checkArtifactTargets(page, 'artifact-origin', 'artifact-agent-handoff', 'artifact-share', 'artifact-revision-select', ...views);
    await expect(page.getByTestId('artifact-origin')).toHaveAccessibleName(/旅行规划 Agent.*原消息/);
    expect(await page.getByTestId('artifact-origin').evaluate(button =>
      button.lastElementChild.scrollWidth <= button.lastElementChild.clientWidth)).toBe(true);
    expect(await workspace.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await expect(preview).toBeInViewport();
    if (width === 320) await page.screenshot({ path: join(output, 'library-work-320.png') });
  }
  checks.push('the preview and version picker stay reachable beside full-size tabs on narrow screens');
  await page.getByTestId('artifact-tab-activity').click();
  await expect(page.getByTestId('artifact-tab-activity')).toHaveAttribute('aria-current', 'page');
  await share.click();
  await checkArtifactTargets(page, ...shareControls);
  await page.getByTestId('artifact-share-follow-label').click();
  await expect(page.getByTestId('artifact-share-follow')).toBeChecked();
  const form = await page.getByTestId('artifact-share-form').boundingBox();
  const close = await page.getByTestId('personal-modal-close').boundingBox();
  const belowForm = page.viewportSize().height - form.y - form.height;
  expect(Math.abs(close.y - belowForm)).toBeLessThan(24);
  await page.screenshot({ path: join(output, 'library-share-narrow.png') });
  await page.setViewportSize({ width: 900, height: 320 });
  for (const control of shareControls) {
    await page.getByTestId(control).scrollIntoViewIfNeeded();
    await checkArtifactTargets(page, control, 'personal-modal-close');
  }
  await page.screenshot({ path: join(output, 'library-share-short.png') });
  await page.keyboard.press('Escape');
  checks.push('work detail and sharing fit a 390px viewport');
  expect(errors).toEqual([]);
  await writeFile(join(output, 'report.json'), JSON.stringify({ synthetic: true, checks, pageErrors: errors }, null, 2));
  console.log(JSON.stringify({ checks, output }));
} finally {
  await browser?.close();
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
}
