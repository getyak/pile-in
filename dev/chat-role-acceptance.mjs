import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { seedLegacyAgentContacts } from './legacy-agent-fixture.mjs';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = require('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/chat-roles');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'browser-'));
seedLegacyAgentContacts(join(output, 'synthetic'));
const app = await createPersonalServer({
  port: 0, dataDir: join(output, 'synthetic'),
  staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  discoverLocalAgents: async () => ({ agents: [] }),
});

let browser, page;
try {
  await app.listen();
  const origin = 'http://127.0.0.1:' + app.address().port;
  async function request(path, body) {
    const response = await fetch(origin + '/api' + path, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, clientId: crypto.randomUUID() }),
    });
    expect(response.ok, path).toBe(true);
    return response.json();
  }
  await request('/bootstrap');
  await request('/workspace/onboarding', { action: 'complete', name: 'Alex' });
  const human = await request('/contacts', { kind: 'human', name: '林岚', handle: 'lan' });
  const agent = app.store.require('contact', 'agent_codex');
  const group = await request('/chats', { kind: 'group', title: '设计评审', memberIds: [human.id, agent.id] });
  const at = offset => new Date(Date.now() - 10000 + offset * 1000).toISOString();
  app.store.updateThread(group.id, thread => {
    // Both incoming rows use the reply slot. Their sender identities differ.
    thread.messages.push(
      { id: 'question', contactId: 'self', role: 'user', createdAt: at(0), text: '周五评审的材料准备好了吗？' },
      { id: 'peer', contactId: human.id, role: 'assistant', createdAt: at(1), text: '我刚更新了原型，麻烦再核对一下清单。' },
      { id: 'reply', contactId: agent.id, role: 'assistant', runId: 'review', createdAt: at(2),
        text: '原型和会议记录都已更新。还差一份 **可用性报告**，需要我补上链接吗？' },
    );
    thread.runs.push({ id: 'review', messageId: 'question', contactId: agent.id, contactSnapshot: agent, status: 'completed',
      mode: 'codex', localAgentId: 'dsh', createdAt: at(1), finishedAt: at(2),
      toolReceipt: { calls: { read_file: { count: 2, last: 'returned' }, web_fetch: { count: 1, last: 'failed' } } } });
    thread.decisions.push({ id: 'review-request', runId: 'review', state: 'pending', version: 1,
      kind: 'provider_approval', requestType: 'choice', authority: 'provider', createdAt: at(3),
      title: '读取可用性报告', summary: '仅允许本次读取，文件保留在本机。', preview: '{"path":"reports/usability.md"}',
      choices: [{ key: 'approve', label: '允许一次' }, { key: 'reject', label: '拒绝' }] });
  });

  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ locale: 'zh-CN', reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const timeline = page.getByTestId('im-timeline');
  const rows = timeline.getByTestId('im-message');
  const trace = timeline.getByTestId('dsh-trace');
  const summary = trace.getByTestId('dsh-trace-summary');
  const decision = timeline.getByTestId('personal-decision');
  for (const [width, colorScheme] of [[1180, 'light'], [1180, 'dark'], [375, 'light'], [375, 'dark']]) {
    await page.setViewportSize({ width, height: width < 500 ? 1040 : 960 });
    await page.emulateMedia({ colorScheme });
    await page.goto(origin + '/?thread=' + group.id);
    await expect(rows).toHaveCount(3);
    for (const [index, author] of ['user', 'human', 'agent'].entries()) {
      await expect(rows.nth(index)).toHaveAttribute('data-author', author);
    }
    const styles = await rows.getByTestId('im-message-content').evaluateAll(nodes => nodes.map(node => {
      const { backgroundColor, borderTopWidth, backgroundImage, boxShadow } = getComputedStyle(node);
      return { backgroundColor, borderTopWidth, backgroundImage, boxShadow };
    }));
    expect(new Set(styles.map(style => style.backgroundColor)).size).toBe(3);
    expect(styles.map(style => style.borderTopWidth)).toEqual(['0px', '0px', '1px']);
    expect(styles.every(style => style.backgroundImage === 'none' && style.boxShadow === 'none')).toBe(true);
    await expect(trace).toHaveCSS('border-top-style', 'dashed');
    await expect(trace).toHaveJSProperty('open', false);
    await expect(summary).toContainText(/失败|Failed/);
    await expect(decision).toHaveAttribute('data-state', 'pending');
    await expect(decision).toHaveCSS('border-top-width', '1px');
    await expect(decision).toHaveCSS('border-top-style', 'solid');
    await expect(decision).toHaveCSS('box-shadow', 'none');
    await expect(decision.getByTestId('permission-actor')).toHaveText('Codex');
    await expect(decision).toContainText(/待你决定|Waiting for your decision/);
    await expect(decision.getByTestId('personal-decision-approve')).toBeVisible();
    await expect(decision.getByTestId('personal-decision-reject')).toBeVisible();
    await expect.poll(() => timeline.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await expect(rows.first()).toBeInViewport({ ratio: 0.95 });
    await timeline.screenshot({ path: join(output, width + '-' + colorScheme + '.png') });
    await summary.focus();
    await summary.press('Enter');
    await expect(trace).toHaveJSProperty('open', true);
    await expect(trace).toContainText('web_fetch');
    await decision.getByTestId('personal-decision-preview-open').click();
    await expect(decision.getByTestId('personal-decision-preview')).toContainText('reports/usability.md');
    await expect(decision).toHaveAttribute('data-state', 'pending');
    console.log('PASS chat roles, tool trace and approval preview', width, colorScheme);
  }
  expect(errors).toEqual([]);
} catch (error) {
  await page?.screenshot({ path: join(output, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  await app.close();
  console.log('Synthetic chat evidence:', output);
}
