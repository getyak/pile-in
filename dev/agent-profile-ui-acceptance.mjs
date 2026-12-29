// Isolated renderer acceptance: synthetic contacts and API responses, no model or account calls.
// Build personal first. AGENTSTUDIO_AGENT_PROFILE_EVIDENCE_DIR can point to a guarded artifact directory.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import http from 'node:http';

const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium } = createRequire(requireDesktop.resolve('@playwright/test'))('playwright');
const { expect } = requireDesktop('@playwright/test');
const staticDir = resolve(process.env.AGENTSTUDIO_AGENT_PROFILE_DIST_DIR || 'apps/personal/dist');
const output = resolve(process.env.AGENTSTUDIO_AGENT_PROFILE_EVIDENCE_DIR || 'output/playwright/agent-profile-ui');
await mkdir(output, { recursive: true });
const checks = [], errors = [], mutations = [];
let holdCatalog;
let friendsSession = 'signed-in';
let holdProfileSave;
let savedCard = { bio: '示例简介', presencePreference: 'online',
  agents: [{ id: 'featured', name: '读书助手', description: '整理笔记', sample: '按主题整理' }] };
const profileSaves = [];
let friendIdentity = { code: 'AR-1111-2222-3333', name: '测试账号' };
let onboardingComplete = true;
let publishedInvite = null;
const check = name => { checks.push(name); console.log(`PASS ${name}`); };

async function expectPlanToggleExposed(page) {
  const toggle = page.getByTestId('im-agent-runs-open');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => toggle.evaluate(button => {
    const { x, y, width, height } = button.getBoundingClientRect();
    return [4, height / 2, height - 4].every(offset =>
      button.contains(document.elementFromPoint(x + width / 2, y + offset)));
  }), { message: 'The profile header must leave the entire plan toggle reachable' }).toBe(true);
}

async function importSoulMarkdown(page) {
  const editor = page.getByTestId('im-agent-soul-text');
  await page.evaluate(() => {
    const readText = File.prototype.text;
    const requestFrame = window.requestAnimationFrame;
    const { promise, resolve } = Promise.withResolvers();
    File.prototype.text = function () { return promise.then(() => readText.call(this)); };
    window.requestAnimationFrame = () => 0;
    window.finishSoulRead = resolve;
    window.restoreSoulBrowserApis = () => {
      resolve();
      File.prototype.text = readText;
      window.requestAnimationFrame = requestFrame;
      delete window.finishSoulRead;
      delete window.restoreSoulBrowserApis;
    };
  });
  try {
    await page.getByTestId('im-agent-soul-file').setInputFiles({
      name: 'SOUL.md', mimeType: 'text/markdown', buffer: Buffer.from('# 研究搭档\n先核对来源。'),
    });
    await expect(editor).toBeDisabled();
    await expect(editor).not.toBeFocused();
    await page.evaluate(() => window.finishSoulRead());
    await expect(editor).toHaveValue('# 研究搭档\n先核对来源。');
    await expect(editor).toBeEnabled();
    assert.equal(await editor.evaluate(node => node === document.activeElement), true,
      'SOUL.md import must restore editor focus even when animation frames are withheld');
  } finally {
    await page.evaluate(() => window.restoreSoulBrowserApis());
  }
}

const now = new Date().toISOString();
const profile = { agentId: 'codex', defaults: { provider: 'synthetic', model: 'synthetic-model', thinking: 'medium' }, models: [], providers: ['synthetic'], thinkingLevels: ['low', 'medium', 'high'], modelThinkingLevels: {}, source: '合成配置', version: '1', description: '' };
const person = (id, fields = {}) => ({ id, name: id, kind: 'agent', handle: id, description: '', instructions: '', color: 'blue', version: 1, availability: 'ready', binding: { type: 'local', localAgentId: 'codex' }, configuration: { modelMode: 'follow', thinking: 'follow' }, execution: { agentId: 'codex', provider: 'synthetic', model: 'synthetic-model', thinking: 'medium' }, profile, providerName: 'Synthetic Codex', ...fields });
let contacts = [person('agent_codex', { name: '本机助手', discovered: true }), person('researcher', { name: '研究伙伴', presence: { state: 'online', deviceName: '这台 Mac' } }), person('remote', { name: '远端伙伴', binding: { type: 'connection', connectionId: 'con_remote' }, profile: null }), person('unavailable', { name: '未连接助手', availability: 'disconnected' }), person('tool', { name: '合成工具联系人', discovered: true, availability: 'configuration_required', binding: { type: 'connection', connectionId: 'con_tool' }, connectionType: 'mcp', chatBackend: null, execution: null, profile: null, providerName: 'Synthetic Tool' }), person('human', { name: '本地联系人', kind: 'human', availability: 'local_only', binding: null }), person('self', { name: '你', kind: 'human', availability: 'self', binding: null })];
const thread = (id, kind, memberIds) => ({ id, kind, memberIds, title: kind === 'group' ? '合成讨论室' : '研究伙伴', status: 'completed', summary: '', version: 1, createdAt: now, updatedAt: now, lastMessage: null, messages: Array.from({ length: 30 }, (_, index) => ({ id: `msg_${id}_${index}`, role: index % 2 ? 'assistant' : 'user', text: `合成消息 ${index + 1}。\n\n这段内容只用于验证打开设置后保留阅读位置和未发送草稿。`, createdAt: now, contactId: index % 2 ? 'researcher' : 'self' })), runs: [], artifacts: [], decisions: [], events: [] });
const threads = { thr_direct: thread('thr_direct', 'direct', ['self', 'researcher']), thr_group: thread('thr_group', 'group', ['self', 'researcher', 'remote', 'unavailable', 'tool', 'human']) };
const controls = Object.fromEntries(contacts.filter(contact => contact.kind === 'agent').map(contact => [contact.id, { contactId: contact.id, version: 1, goal: { text: '', status: 'paused' }, scheduler: { enabled: false, mode: 'interval', intervalMinutes: 60, time: '09:00', timeZone: 'Asia/Shanghai', maxRunsPerDay: 4 }, supported: !['unavailable', 'tool'].includes(contact.id), autonomousSupported: !['remote', 'unavailable', 'tool'].includes(contact.id), unsupportedReason: contact.id === 'unavailable' ? '连接已移除，目标仍可保存在本机。' : contact.id === 'tool' ? '工具操作需要逐项确认，暂不支持自动调度。' : '', state: 'idle', nextRunAt: null, runsToday: 0, recentRuns: [] }]));
const planId = 'plan_review';
const receipts = new Map();
const souls = new Map();
const localProfileAgents = new Map();
let otherProfileAgents = [{ id: "other-device", name: "另一台 Mac 的助手" }];
let conflictNextSave = false, dropNextSave = false;
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const file = resolve(staticDir, `.${url.pathname === '/' ? '/index.html' : url.pathname}`);
    if (!file.startsWith(`${staticDir}${sep}`)) { res.writeHead(403).end(); return; }
    const content = await readFile(file);
    res.setHeader('Content-Type', { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' }[extname(file)] || 'application/octet-stream');
    res.end(content);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await context.addInitScript(() => { window.EventSource = class { addEventListener() {} close() {} }; });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname.slice(4);
    const body = request.postDataJSON();
    const fulfill = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (request.method() === 'POST') mutations.push({ path, body });
    // This stub speaks only the older direct API, so local-first stays disabled.
    if (path.startsWith('/local-first/')) return fulfill({ error: { code: 'not_found', message: 'Not found' } }, 404);
    if (path === '/artifacts/fixture_checklist') return fulfill({ body: '# 已核对行程' });
    if (path === '/bootstrap') return fulfill({ threads: Object.values(threads), connections: [], memories: [], settings: { defaultMode: 'local', codexAvailable: true },
      workspace: { displayName: '你', onboardingCompleted: onboardingComplete } });
    if (path === '/workspace/onboarding' && body?.action === 'complete') {
      onboardingComplete = true;
      return fulfill({});
    }
    if (path === '/contacts') return fulfill({ contacts });
    if (path === '/contact-labels' && request.method() === 'GET') return fulfill({ revision: 0, labels: [], assignments: {} });
    if (path === '/approvals') return fulfill({
      planDrafts: controls.researcher.plans?.filter(plan => plan.draft) || [], approvals: ['researcher', 'remote'].map(id => ({
      id: `decision_${id}`, title: `测试审批 ${id}`, state: 'pending', preview: '{}',
      choices: [{ key: 'approve', label: '确认' }], threadId: 'thr_group', threadTitle: '合成讨论室',
      contact: contacts.find(person => person.id === id),
    })) });
    // The Agent work view reads its own list as soon as the approvals panel opens.
    if (path === '/agent-plans') return fulfill({ plans: Object.values(controls).flatMap(({ plans = [], ...root }) =>
      [root, ...plans]).filter(plan => plan.goal.text) });
    if (path === '/agent-work') return fulfill({ tasks: [], seen: [] });
    if (path === '/friends') {
      if (body?.action === 'auth-start') return fulfill({ challengeId: 'synthetic-challenge' });
      if (body?.action === 'auth-verify') {
        assert.equal(body.code, '728014');
        friendsSession = 'signed-in';
      }
      if (body?.action === 'profile-update') {
        assert.equal(body.actorCode, friendIdentity.code);
        if (holdProfileSave) await holdProfileSave.promise;
        savedCard = { bio: body.bio, presencePreference: body.presence, agents: body.agents };
        profileSaves.push(savedCard);
      }
      if (body?.action === 'auth-logout') friendsSession = 'expired';
      if (body?.action === 'invite') {
        assert.equal(body.expectedProfileCode, 'AR-1111-2222-3333');
        publishedInvite = { id: body.clientId, url: 'https://friends.example.test/friends#invite=example', expiresAt: now };
        return fulfill({ link: publishedInvite });
      }
      if (body?.action === 'revoke') {
        assert.equal(body.expectedProfileCode, 'AR-1111-2222-3333');
        assert.equal(body.inviteId, publishedInvite?.id);
        publishedInvite = null;
        return fulfill({});
      }
      if (body?.action === 'set-local-profile-agent') {
        assert.equal(body.profileCode, 'AR-1111-2222-3333');
        if (body.visible) localProfileAgents.set(body.contactId, { id: body.contactId, name: contacts.find(contact => contact.id === body.contactId).name });
        else localProfileAgents.delete(body.contactId);
        return fulfill({ localProfileAgents: [...localProfileAgents.values()], otherProfileAgents });
      }
      if (body?.action === 'hide-published-profile-agent') {
        assert.equal(body.profileCode, 'AR-1111-2222-3333');
        otherProfileAgents = otherProfileAgents.filter(agent => agent.id !== body.agentId);
        return fulfill({ localProfileAgents: [...localProfileAgents.values()], otherProfileAgents });
      }
      if (friendsSession === 'expired') return fulfill({ enabled: true, profile: null, relationships: [], invitation: null, sessionExpired: true,
        auth: { required: true, available: true, signedIn: false } });
      if (friendsSession === 'offline') return fulfill({ error: { code: 'friends_unreachable', message: '好友服务暂时无法连接' } }, 503);
      return fulfill({ enabled: true, profile: friendIdentity, relationships: [],
        invitation: publishedInvite && { ...publishedInvite, claims: 0 }, auth: { required: true, available: true, signedIn: true },
        profileNameEditing: true,
        socialProfile: { person: friendIdentity, ...savedCard,
          counts: { following: 0, followers: 0 }, following: false, followsYou: false, canMessage: false },
        localProfileAgents: [...localProfileAgents.values()], otherProfileAgents });
    }
    if (path === '/library/artifacts' && request.method() === 'GET') return fulfill({ artifacts: [] });
    // The composer asks what an append would do as soon as a conversation is open.
    if (path.endsWith('/append-options')) return fulfill({ target: null, queue: { available: false, reason: '' }, amend: { available: false, reason: '' }, stopRedo: { available: false }, original: { available: false }, withdraw: [] });
    if (path.startsWith('/threads/')) return fulfill(threads[path.split('/')[2]]);
    const soulMatch = path.match(/^\/contacts\/([^/]+)\/workspace(?:\/soul)?$/);
    if (soulMatch && path.endsWith('/soul')) return fulfill({ file: souls.get(soulMatch[1]) || null });
    if (soulMatch && body) {
      const id = soulMatch[1];
      const revision = souls.get(id)?.revision || 0;
      if (body.expectedRevision !== revision) return fulfill({ error: { code: 'workspace_revision_conflict', message: '资料已更新' } }, 409);
      const file = { path: body.path, text: body.text, revision: revision + 1, updatedAt: now };
      souls.set(id, file);
      return fulfill(file);
    }
    const controlMatch = path.match(/^\/contacts\/([^/]+)\/(control|run)$/);
    if (controlMatch) {
      const [, id, action] = controlMatch;
      const primary = controls[id];
      if (request.method() === 'GET') {
        if (holdCatalog) await holdCatalog.promise;
        return fulfill(primary);
      }
      let control = primary;
      if (body.planId && body.planId !== 'default') {
        primary.plans ||= [];
        control = primary.plans.find(plan => plan.planId === body.planId);
        if (!control) {
          const { plans, ...defaults } = primary;
          control = { ...defaults, planId: body.planId, version: 0, recentRuns: [] };
          primary.plans.push(control);
        }
      }
      if (receipts.has(body.clientId)) return fulfill(receipts.get(body.clientId));
      if (action === 'control' && conflictNextSave) {
        conflictNextSave = false; control.version += 1;
        return fulfill({ error: { code: 'conflict', message: '设置已在另一处更新，当前编辑尚未保存。' } }, 409);
      }
      assert.equal(body.version, control.version);
      if (action === 'control' && body.scheduler.enabled) assert.equal(body.goal.status, 'active');
      if (action === 'run') {
        const runId = 'run_synthetic';
        if (body.preview) {
          control.recentRuns.unshift({ runId: 'run_test', threadId: 'thr_direct', status: 'completed', trigger: 'preview', createdAt: now });
          return fulfill({ control, threadId: 'thr_direct', runId: 'run_test' });
        }
        Object.assign(control, { state: 'queued', nextRunAt: null, runsToday: control.runsToday + 1, recentRuns: [{ runId, threadId: 'thr_direct', status: 'queued', createdAt: now }] });
        const result = { control: structuredClone(control), threadId: 'thr_direct', runId };
        receipts.set(body.clientId, result); return fulfill(result);
      }
      Object.assign(control, { draft: false, version: control.version + 1, goal: body.goal, scheduler: body.scheduler, state: body.goal.status === 'paused' ? 'paused' : body.scheduler.enabled ? 'scheduled' : 'idle', nextRunAt: body.scheduler.enabled && body.goal.status === 'active' ? new Date(Date.now() + 3600000).toISOString() : null });
      if (control.scheduler.maintainDocument) control.document = { id: 'fixture_plan', revision: 2,
        artifact: { id: 'fixture_checklist', title: '行程记录', runId: 'run_synthetic', mimeType: 'text/markdown',
          sha256: 'a'.repeat(64), size: 17, createdAt: now, verifiedAt: now } };
      receipts.set(body.clientId, structuredClone(control));
      if (dropNextSave) { dropNextSave = false; return route.abort('failed'); }
      return fulfill(control);
    }
    const contactMatch = path.match(/^\/contacts\/([^/]+)$/);
    if (contactMatch && body) {
      const id = contactMatch[1];
      contacts = contacts.map(contact => contact.id === id ? { ...contact, ...body, version: contact.version + 1 } : contact);
      return fulfill(contacts.find(contact => contact.id === id));
    }
    errors.push(`Unexpected API request: ${request.method()} ${path}`);
    return fulfill({ error: { message: 'Unexpected test request' } }, 404);
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/?thread=thr_direct`);
  await expect(page.getByTestId('im-chat-info')).toContainText('研究伙伴');
  await expect(page.getByTestId('im-header-status')).toHaveText('在线');
  await expect(page.getByTestId('im-chat-info').getByTestId('im-presence-dot')).toHaveAttribute('data-status', 'online');
  await expect(page.getByTestId('im-chat-info')).not.toContainText('synthetic-model');
  await page.getByTestId('im-message-input').fill('尚未发送的聊天草稿');
  await page.getByTestId('im-timeline').evaluate(node => { node.scrollTop = 120; node.dispatchEvent(new Event('scroll')); });
  const scrollTop = await page.getByTestId('im-timeline').evaluate(node => node.scrollTop);
  await page.getByTestId('im-chat-info').click();
  await expect(page.getByTestId('im-agent-profile').getByTestId('im-contact-presence')).toHaveAttribute('data-status', 'online');
  await expect(page.getByTestId('im-agent-soul-open')).toHaveAttribute('data-state', 'empty');
  await expect(page.getByTestId('im-agent-control')).toBeHidden();
  await page.screenshot({ path: join(output, 'soul-empty.png') });
  await page.getByTestId('im-agent-soul-open').click();
  await expect(page.getByTestId('im-agent-soul-text')).toBeFocused();
  await expect(page.getByTestId('im-agent-soul-save')).toBeDisabled();
  await page.getByTestId('im-agent-soul-example').click();
  await expect(page.getByTestId('im-agent-soul-text')).toHaveValue(/先给结论/);
  await importSoulMarkdown(page);
  await page.screenshot({ path: join(output, 'soul-editor.png') });
  await page.getByTestId('im-agent-soul-save').click();
  await expect(page.getByTestId('im-agent-soul-preview')).toHaveText('研究搭档 先核对来源。');
  await expect(page.getByTestId('im-agent-soul-open')).toBeFocused();
  await page.screenshot({ path: join(output, 'soul-configured.png') });
  assert.equal(souls.get('researcher')?.text, '# 研究搭档\n先核对来源。');
  check('an optional Soul opens blank, accepts a starter and Markdown import, and restores focus after save');
  await page.getByTestId('im-agent-runs-open').click();
  await expect(page.getByTestId('im-agent-control')).toBeVisible();
  await expect(page.getByTestId('im-agent-schedule-enabled')).not.toBeChecked();
  check('quiet chat header opens contextual settings with scheduling off by default');

  Object.assign(threads.thr_direct.messages.at(-1), { runId: 'draft_run', text: '我已拟好每周的阅读回顾，确认后就会开始。' });
  threads.thr_direct.runs.push({ id: 'draft_run', mode: 'codex', localAgentId: 'codex', contactId: 'researcher',
    messageId: threads.thr_direct.messages.at(-2).id, status: 'completed', scheduleDraftId: planId, createdAt: now, finishedAt: now });
  await page.getByTestId('im-agent-goal').fill('每次整理一项项目待办，并记录结果。');
  await page.getByTestId('im-agent-schedule-enabled').check();
  await page.getByTestId('im-agent-schedule-mode').selectOption('daily');
  await page.getByTestId('im-agent-schedule-time').fill('10:30');
  await page.getByTestId('im-agent-schedule-timezone').fill('Asia/Shanghai');
  await page.getByTestId('im-agent-schedule-mode').selectOption('autonomous');
  await page.getByTestId('im-agent-schedule-interval').fill('30');
  await page.getByTestId('im-agent-save').click();
  await expect(page.getByTestId('im-agent-notice')).toContainText('已保存');
  assert.equal(controls.researcher.scheduler.mode, 'autonomous');
  assert.equal(controls.researcher.scheduler.intervalMinutes, 30);
  await expect(page.getByTestId('im-agent-next-run')).not.toContainText('尚无安排');
  check('explicit save persists per-agent goal, schedule mode, limits and next run');

  await page.getByTestId('im-agent-goal').fill('修改中的目标草稿');
  await page.getByTestId('im-agent-basic').click();
  await page.getByTestId('im-contact-advanced').click();
  await expect(page.getByTestId('im-model-select')).toBeVisible();
  await page.getByTestId('im-contact-name').fill('研究伙伴已改名');
  await page.getByTestId('im-contact-save').click();
  await expect(page.getByTestId('im-contact-editor')).toHaveCount(0);
  await expect(page.getByTestId('im-agent-goal')).toHaveValue('修改中的目标草稿');
  await page.getByTestId('im-agent-save').click();
  await expect(page.getByTestId('im-agent-notice')).toContainText('已保存');
  await page.getByTestId('personal-modal-close').last().click();
  await expect(page.getByTestId('im-message-input')).toHaveValue('尚未发送的聊天草稿');
  assert.equal(await page.getByTestId('im-timeline').evaluate(node => node.scrollTop), scrollTop);
  assert.equal(new URL(page.url()).searchParams.get('thread'), 'thr_direct');
  check('identity/model editing returns to goal draft and preserves chat draft, route and scroll');

  await page.getByTestId('im-chat-info').click();
  await page.getByTestId('im-agent-runs-open').click();
  await page.getByTestId('im-agent-pause').click();
  await expect(page.getByTestId('im-agent-state')).toHaveText('已暂停');
  await expect(page.getByTestId('im-agent-schedule-enabled')).not.toBeChecked();
  await page.getByTestId('im-agent-goal-status').selectOption('active');
  await page.getByTestId('im-agent-schedule-enabled').uncheck();
  await page.getByTestId('im-agent-save').click();
  await expect(page.getByTestId('im-agent-run-now')).toBeEnabled();
  await page.getByTestId('im-agent-run-now').click();
  await expect(page.getByTestId('im-agent-history')).toContainText('已排队');
  assert.equal(mutations.filter(item => item.path.endsWith('/run')).length, 1);
  assert.equal(new URL(page.url()).searchParams.get('thread'), 'thr_direct');
  check('pause and run now act only on this agent and manual execution keeps the current chat');

  conflictNextSave = true;
  await page.getByTestId('im-agent-goal').fill('冲突时保留的目标编辑');
  await page.getByTestId('im-agent-save').click();
  await expect(page.getByTestId('im-agent-error')).toContainText('另一处更新');
  await expect(page.getByTestId('im-agent-goal')).toHaveValue('冲突时保留的目标编辑');
  await page.getByTestId('im-agent-reload').click();
  await expect(page.getByTestId('im-agent-goal')).toHaveValue('修改中的目标草稿');
  await page.getByTestId('im-agent-goal').fill('网络重试仍为同一次保存');
  dropNextSave = true;
  await page.getByTestId('im-agent-save').click();
  await expect(page.getByTestId('im-agent-error')).toBeVisible();
  await expect(page.getByTestId('im-agent-goal')).toHaveValue('网络重试仍为同一次保存');
  await page.getByTestId('im-agent-save').click();
  await expect(page.getByTestId('im-agent-notice')).toContainText('已保存');
  const retry = mutations.filter(item => item.path === '/contacts/researcher/control').slice(-2);
  assert.equal(retry[0].body.clientId, retry[1].body.clientId);
  check('conflicts preserve edits and ambiguous save failures reuse the original request id');
  const originalGoal = controls.researcher.goal.text;
  await page.getByTestId('im-plan-add').click();
  await page.getByTestId('im-plan-title').fill('检查行程冲突');
  await page.getByTestId('im-agent-goal').fill('周一至周五整理当天行程，标出冲突的安排。');
  await page.getByTestId('im-agent-schedule-enabled').check();
  await page.getByTestId('im-agent-schedule-mode').selectOption('once');
  await page.getByTestId('im-plan-at').fill('2035-01-02T10:30');
  await page.getByTestId('im-agent-schedule-mode').selectOption('weekdays');
  await expect(page.getByTestId('im-plan-document')).not.toBeChecked();
  await page.getByTestId('im-plan-document').check();
  await page.getByTestId('im-plan-tools').check();
  await page.getByTestId('im-agent-save').click();
  await expect(page.getByTestId('im-agent-notice')).toContainText('已保存');
  assert.equal(controls.researcher.plans[0].scheduler.allowTools, true);
  assert.equal(controls.researcher.plans[0].scheduler.maintainDocument, true);
  await expect(page.getByTestId('im-plan-document-open')).toContainText('2');
  await page.getByTestId('im-plan-document-open').click();
  await expect(page.getByTestId('personal-reader')).toContainText('已核对行程');
  await page.getByTestId('personal-modal-close').last().click();
  check('the selected plan opens the pinned task document in the Markdown reader');
  await page.getByTestId('im-agent-runs-open').evaluate(el => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: join(output, 'plans.png') });
  await expectPlanToggleExposed(page);
  await page.getByTestId('im-plan-default').click();
  await expect(page.getByTestId('im-agent-goal')).toHaveValue(originalGoal);
  await expect(page.getByTestId('im-plan-document-open')).toHaveCount(0);
  check('independent plan selection keeps time and background permissions separate');
  await page.getByTestId('personal-modal-close').last().click();

  const draft = { ...controls.researcher.plans[0], planId, draft: true, state: 'paused', nextRunAt: null,
    goal: { text: '每周整理本周的阅读笔记，列出还没解决的问题。', status: 'paused' },
    scheduler: { ...controls.researcher.scheduler, mode: 'interval', intervalMinutes: 10080, enabled: false, allowTools: false } };
  const morning = { ...draft, planId: 'plan_morning', goal: { title: '整理阅读笔记', text: '整理昨天的阅读笔记，列出两个还没有解决的问题。', status: 'paused' },
    scheduler: { ...draft.scheduler, mode: 'daily', time: '08:30' }, firstRunAt: '2035-01-02T00:30:00Z' };
  controls.researcher.plans.push(draft, morning);
  draft.goal.title = '每周阅读回顾';
  threads.thr_direct.runs.find(run => run.id === 'draft_run').scheduleDraftIds = [planId, 'plan_morning'];
  holdCatalog = Promise.withResolvers();
  try {
    await page.reload();
    await expect(page.getByTestId('im-plan-card')).toHaveCount(2);
  } finally {
    holdCatalog.resolve();
    holdCatalog = undefined;
  }
  await expect(page.getByTestId('im-plan-chat-enable').last()).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('im-nav-plans')).toHaveCount(0);
  await page.getByTestId('im-nav-more').click();
  await page.screenshot({ path: join(output, 'rail-options.png') });
  await page.getByTestId('im-pin-nav-plans').check();
  await page.reload();
  await expect(page.getByTestId('im-nav-plans')).toBeVisible();
  await page.getByTestId('im-nav-more').click();
  await page.getByTestId('im-pin-nav-plans').uncheck();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('im-nav-plans')).toHaveCount(0);
  await page.getByTestId('im-nav-approvals').click();
  await page.getByTestId('im-approval-plan-plan_morning').click();
  await expect(page.getByTestId('im-plan-chat-enable')).toBeVisible();
  await page.getByTestId('im-nav-chats').click();
  await expect(page.getByTestId('im-plan-chat-enable').last()).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: join(output, 'chat-plans.png') });
  await page.getByTestId('im-plan-chat-enable').last().click();
  await expect(page.getByTestId('im-plan-card').last()).toContainText('已启用');
  assert.equal(morning.scheduler.enabled, true);
  assert.equal(draft.draft, true);
  await expect(page.getByTestId('im-agent-profile')).toHaveCount(0);
  check('a single turn can propose two plans and inline approval activates exactly one');
  const previousRemote = structuredClone(controls.remote);
  controls.remote.goal = { title: '晚间总结', text: '整理项目进度', status: 'active' };
  controls.remote.scheduler = { ...controls.remote.scheduler, enabled: true, mode: 'daily', time: '21:00' };
  controls.remote.state = 'scheduled';
  await page.getByTestId('im-nav-more').click();
  await page.getByTestId('im-more-plans').click();
  await expect(page.getByTestId('im-plan-open-remote-default')).toContainText('远端伙伴');
  await expect(page.getByTestId('im-plan-center')).toContainText('检查行程冲突');
  await page.screenshot({ path: join(output, 'plan-center.png') });
  const originalSize = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 780 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.screenshot({ path: join(output, 'plan-center-small.png') });
  assert(await page.getByTestId('im-plan-center').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.setViewportSize(originalSize);
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
  await page.getByTestId('im-plan-filter-draft').click();
  await expect(page.getByTestId('im-plan-open-researcher-plan_morning')).toHaveCount(0);
  await page.getByTestId('im-plan-filter-all').click();
  await page.getByTestId('im-plan-search').fill('整理阅读笔记');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByTestId('im-plan-open-researcher-plan_morning').click();
  await expect(page.getByTestId('im-plan-title')).toHaveValue('整理阅读笔记');
  await page.screenshot({ path: join(output, 'review-plan-narrow.png') });
  await expectPlanToggleExposed(page);
  await page.setViewportSize(originalSize);
  const slot = morning.nextRunAt;
  await page.getByTestId('im-plan-preview').click();
  await expect(page.getByTestId('im-agent-history')).toContainText('试运行');
  assert.equal(morning.nextRunAt, slot);
  assert.equal(mutations.filter(item => item.path.endsWith('/run')).at(-1).body.preview, true);
  await page.getByTestId('personal-modal-close').last().click();
  await page.getByTestId('personal-modal-close').last().click();
  controls.remote = previousRemote;
  check('plan center filters, opens the exact plan and previews it without moving the slot');
  await page.getByTestId('im-plan-review').first().click();
  await expect(page.getByTestId('im-agent-runs-open')).toContainText('1 份待确认');
  await expect(page.getByTestId('im-agent-goal')).toHaveValue(draft.goal.text);
  await expectPlanToggleExposed(page);
  await expect(page.getByTestId('im-plan-tools')).not.toBeChecked();
  await page.getByTestId('im-agent-goal').fill('每周整理阅读笔记，附上原文链接。');
  await page.getByTestId('im-plan-enable').click();
  await expect(page.getByTestId('im-agent-notice')).toContainText('已保存');
  assert.equal(draft.scheduler.enabled, true);
  assert.equal(draft.goal.text, '每周整理阅读笔记，附上原文链接。');
  await page.getByTestId('personal-modal-close').last().click();
  check('review from a chat opens the exact draft for editing and explicit activation');
  threads.thr_direct.runs.push({ id: 'run_result', contactId: 'researcher', mode: 'codex', status: 'completed',
    agentSchedule: { planId: morning.planId, goal: morning.goal, trigger: 'preview' }, createdAt: now, finishedAt: now });
  threads.thr_direct.messages.push({ id: 'result', role: 'assistant', runId: 'run_result', contactId: 'researcher', text: '今天的两个问题', createdAt: now });
  await page.reload();
  await expect(page.getByTestId('im-plan-source')).toContainText('试运行');
  await page.getByTestId('im-plan-source').click();
  await expect(page.getByTestId('im-plan-title')).toHaveValue(morning.goal.title);
  await page.getByTestId('personal-modal-close').last().click();
  check('result links back to the original plan with its trigger');
  threads.thr_direct.messages.push({ id: 'silent-input', role: 'user', contactId: 'self', text: '再加一个晚间提醒', createdAt: now });
  threads.thr_direct.runs.push({ id: 'no-answer', messageId: 'silent-input', contactId: 'researcher', mode: 'codex',
    status: 'completed', scheduleDraftId: 'plan_silent', createdAt: now, finishedAt: now });
  controls.researcher.plans.push({ ...morning, draft: true, planId: 'plan_silent', state: 'paused',
    scheduler: { ...morning.scheduler, time: '21:00', enabled: false }, goal: { title: '写读书心得', text: '提醒我写一句读书心得', status: 'paused' } });
  await page.reload();
  await expect(page.getByTestId('im-plan-chat-enable')).toHaveCount(1);
  threads.thr_direct.runs.find(run => run.id === 'no-answer').status = 'failed';
  await page.reload();
  await expect(page.getByTestId('im-plan-chat-enable')).toHaveCount(1);
  check('a persisted proposal survives a failed final reply');
  await page.getByTestId('im-plan-chat-decline').click();
  await expect(page.getByTestId('im-plan-chat-enable')).toHaveCount(0);
  check('a silent proposal stays actionable beneath its original user message');

  await page.getByTestId('im-chat-thr_group').click();
  await page.getByTestId('im-message-input').fill('群聊中的未发送草稿');
  await page.getByTestId('im-chat-info').click();
  await page.getByTestId('im-group-name').fill('尚未保存的群名称');
  const membership = [...threads.thr_group.memberIds];
  await page.getByTestId('im-member-profile-remote').click();
  await expect(page.getByTestId('im-agent-soul-open')).toHaveAttribute('data-state', 'empty');
  await page.getByTestId('im-agent-soul-open').click();
  await page.getByTestId('im-agent-soul-text').fill('远端角色设定');
  await page.getByTestId('im-agent-soul-save').click();
  await expect(page.getByTestId('im-agent-soul-preview')).toHaveText('远端角色设定');
  assert.equal(contacts.find(contact => contact.id === 'remote').instructions, '远端角色设定');
  await page.getByTestId('im-agent-runs-open').click();
  await expect(page.getByTestId('im-agent-goal')).toHaveValue('');
  await page.getByTestId('im-agent-schedule-enabled').check();
  assert.equal(await page.getByTestId('im-agent-schedule-mode').evaluate(node => Array.from(node.options).find(option => option.value === 'autonomous').disabled), true);
  await page.getByTestId('personal-modal-close').last().click();
  await expect(page.getByTestId('im-group-name')).toHaveValue('尚未保存的群名称');
  await page.getByTestId('im-member-profile-unavailable').click();
  await page.getByTestId('im-agent-runs-open').click();
  await expect(page.getByTestId('im-agent-unsupported')).toContainText('连接已移除');
  await expect(page.getByTestId('im-agent-schedule-enabled')).toBeDisabled();
  await expect(page.getByTestId('im-agent-run-now')).toBeDisabled();
  await page.getByTestId('im-agent-goal').fill('暂未连接时先记下目标');
  await page.getByTestId('im-agent-save').click();
  await expect(page.getByTestId('im-agent-notice')).toContainText('已保存');
  await page.getByTestId('personal-modal-close').last().click();
  await page.getByTestId('im-member-profile-human').click();
  await expect(page.getByTestId('im-agent-basic')).toBeVisible();
  await expect(page.getByTestId('im-agent-control')).toHaveCount(0);
  await page.getByTestId('personal-modal-close').last().click();
  await expect(page.getByTestId('im-member-researcher')).toBeChecked();
  assert.deepEqual(threads.thr_group.memberIds, membership);
  assert.equal(mutations.filter(item => item.path.startsWith('/chats/')).length, 0);
  await page.getByTestId('personal-modal-close').last().click();
  await expect(page.getByTestId('im-message-input')).toHaveValue('群聊中的未发送草稿');
  check('group inspection preserves group edits and membership, with truthful remote, unsupported and human capabilities');

  await page.getByTestId('im-chat-info').click();
  await page.getByTestId('im-member-profile-tool').click();
  await page.getByTestId('im-agent-basic').click();
  await expect(page.getByTestId('im-contact-chat-backend')).toHaveValue('');
  await expect(page.getByTestId('im-contact-chat-backend-hint')).toContainText('才能发送新消息');
  await expect(page.getByTestId('im-agent-options')).toHaveCount(0);
  const toolBinding = { type: 'connection', connectionId: 'con_tool' };
  const chosenChatBackend = { type: 'local', localAgentId: 'codex' };
  await expect(page.getByTestId('im-contact-backend')).toHaveValue(JSON.stringify(toolBinding));
  await page.getByTestId('im-contact-chat-backend').selectOption(JSON.stringify(chosenChatBackend));
  await page.getByTestId('im-contact-advanced').click();
  await expect(page.getByTestId('im-model-select').locator('option:checked')).toHaveText('默认 · synthetic-model');
  await expect(page.getByTestId('im-model-select')).toHaveValue('follow');
  await page.getByTestId('im-contact-save').click();
  await expect(page.getByTestId('im-contact-editor')).toHaveCount(0);
  const savedTool = mutations.filter(item => item.path === '/contacts/tool').at(-1)?.body;
  assert.deepEqual(savedTool.binding, toolBinding);
  assert.deepEqual(savedTool.chatBackend, chosenChatBackend);
  assert.deepEqual(savedTool.configuration, { modelMode: 'follow', thinking: 'follow' });
  await page.getByTestId('im-agent-basic').click();
  await expect(page.getByTestId('im-contact-chat-backend')).toHaveValue(JSON.stringify(chosenChatBackend));
  await page.getByTestId('im-contact-advanced').click();
  await expect(page.getByTestId('im-model-select').locator('option:checked')).toHaveText('默认 · synthetic-model');
  await page.getByTestId('personal-modal-close').last().click();
  await page.getByTestId('personal-modal-close').last().click();
  await page.getByTestId('personal-modal-close').last().click();
  await expect(page.getByTestId('im-message-input')).toHaveValue('群聊中的未发送草稿');
  check('MCP tool contacts require an explicit chat assistant choice and preserve tool binding with its selected backend model options');

  await page.getByTestId('im-chat-info').click();
  await page.getByTestId('im-member-profile-researcher').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('im-agent-soul-preview')).toHaveText('研究搭档 先核对来源。');
  assert.equal(await page.getByTestId('im-agent-profile').evaluate(node => node.scrollWidth <= node.clientWidth), true);
  await page.screenshot({ path: join(output, 'narrow-profile.png') });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.screenshot({ path: join(output, 'dark-profile.png') });
  await page.getByTestId('im-agent-soul-open').click();
  await expect(page.getByTestId('im-agent-soul-text')).toBeVisible();
  await page.screenshot({ path: join(output, 'narrow-dark-soul-editor.png') });
  await page.getByTestId('im-agent-soul-clear').click();
  await page.getByTestId('im-agent-soul-save').click();
  await expect(page.getByTestId('im-agent-soul-open')).toHaveAttribute('data-state', 'empty');
  assert.equal(souls.get('researcher')?.text, '');
  assert.equal(contacts.find(contact => contact.id === 'remote').instructions, '远端角色设定');
  check('clearing one Agent’s Soul keeps the connected Agent’s configuration separate');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('im-agent-profile')).toHaveCount(0);
  await expect(page.getByTestId('im-group-editor')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('im-group-editor')).toHaveCount(0);
  check('narrow, dark and reduced-motion views fit and Escape returns through the dialog stack');
  contacts.push(person('discovered_only', { name: '未添加助手', discovered: true, added: false }));
  contacts.push(person('not_installed', { name: '未安装助手', discovered: true, added: false, availability: 'not_installed' }));
  contacts.push(person('missing_model', { name: 'Codex', providerName: 'Codex', availability: 'configuration_required',
    execution: null, configurationError: '无法确认本机默认模型，请为联系人单独选择模型后再发送',
    presence: { state: 'attention', deviceName: '这台 Mac' } }));
  await page.reload();
  await page.getByTestId('im-back').click();
  await page.getByTestId('im-profile').click();
  await expect(page.getByTestId('im-me')).toBeVisible();
  assert.ok(await page.getByTestId('im-me').evaluate(node => node.scrollWidth <= node.clientWidth));
  await expect(page.getByTestId('friends-account-signed-in')).toContainText('已登录');
  await expect(page.getByTestId('im-me-identity')).toContainText('测试账号');
  const friendCode = page.getByTestId('friends-my-code');
  await expect(friendCode).toHaveValue('AR-1111-2222-3333');
  const profileSize = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 568 });
  const backToCard = page.getByTestId('im-me-home');
  for (const id of ['friends-my-code', 'friends-my-code-copy', 'im-me-account-settings', 'im-me-share',
    'im-me-add-friend', 'im-me-preview-open', 'friends-profile-edit']) {
    const box = await page.getByTestId(id).boundingBox();
    assert.ok(box && box.height >= 44 && box.width >= 44, `${id} needs a 44px target`);
  }
  assert.ok(await page.getByTestId('im-me').evaluate(node => node.scrollWidth <= node.clientWidth));
  for (const id of ['im-me-account-settings', 'im-me-preview-open', 'im-me-share', 'friends-profile-edit']) {
    const entry = page.getByTestId(id);
    await entry.press('Enter');
    await expect(backToCard).toBeFocused();
    await expect(backToCard).toBeInViewport();
    assert.ok((await backToCard.boundingBox()).height >= 44);
    await backToCard.press('Enter');
    await expect(entry).toBeFocused();
    await expect(entry).toBeInViewport();
  }
  check('The narrow profile keeps account actions reachable and returns keyboard focus to each opener');
  await page.setViewportSize(profileSize);
  await friendCode.click();
  await expect(page.getByTestId('friends-notice')).toContainText('已复制');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'AR-1111-2222-3333');
  await page.getByTestId('im-me-preview-open').click();
  await expect(page.getByTestId('im-me-preview')).toContainText('读书助手');
  await expect(page.getByTestId('im-me-preview')).not.toContainText(otherProfileAgents[0].name);
  await page.getByTestId('im-me-preview-friend').click();
  await expect(page.getByTestId('im-me-preview')).toContainText(otherProfileAgents[0].name);
  await page.getByTestId('im-me-home').click();
  await page.getByTestId('im-me-share').click();
  await page.getByTestId('friends-create-invite').click();
  await expect(page.getByTestId('friends-invite-url')).toHaveValue(publishedInvite.url);
  await page.getByTestId('friends-revoke-invite').click();
  await expect(page.getByTestId('friends-invite-url')).toHaveCount(0);
  await page.getByTestId('im-me-home').click();
  await page.getByTestId('im-me-add-friend').click();
  await expect(page.getByTestId('friends-search')).toBeFocused();
  await page.getByTestId('personal-modal-close').last().click();
  check('Me previews separate visitor and friend audiences, manages an invite, and focuses Add Friend');

  await page.getByTestId('im-profile').click();
  await page.getByTestId('im-me-account-settings').click();
  await page.getByTestId('friends-account-logout').click();
  await page.getByTestId('im-me-confirm-sign-out').click();
  await expect(page.getByTestId('im-me-sign-in')).toBeFocused();
  await expect(page.getByTestId('im-me-account')).toHaveAttribute('data-status', 'expired');
  await page.getByTestId('im-me-add-friend').click();
  await expect(page.getByTestId('friends-account-email')).toBeFocused();
  await page.getByTestId('friends-account-email').fill('example@example.test');
  await page.getByTestId('friends-account-start').click();
  await page.getByTestId('friends-account-code').fill('728014');
  await page.getByTestId('friends-account-verify').click();
  await expect(page.getByTestId('friends-search')).toBeFocused();
  await page.getByTestId('personal-modal-close').last().click();
  friendsSession = 'offline';
  await page.getByTestId('im-profile').click();
  await expect(page.getByTestId('im-me-account')).toHaveAttribute('data-status', 'offline');
  await expect(page.getByTestId('im-me-share')).toHaveCount(0);
  await expect(page.getByTestId('friends-error')).toHaveCount(0);
  await expect(page.getByTestId('im-me-account').getByTestId('friends-copy-diagnostic')).toBeVisible();
  friendsSession = 'signed-in';
  await page.getByTestId('im-me-account-retry').click();
  await expect(page.getByTestId('im-me-account')).toHaveAttribute('data-status', 'signed-in');
  check('Expired login resumes Add Friend and an outage stays recoverable without hiding local Agents');
  const missingModel = page.getByTestId('im-me-agent-missing_model');
  await expect(missingModel).toContainText('待配置');
  await expect(missingModel.getByTestId('im-presence-dot')).toHaveCount(0);
  await expect(page.getByTestId('im-me-agent-discovered_only')).toBeVisible();
  await expect(page.getByTestId('im-me-agent-not_installed')).toHaveCount(0);
  const visibility = page.getByTestId('im-me-agent-visibility-discovered_only');
  await expect(visibility).toHaveAttribute('aria-checked', 'false');
  await visibility.click();
  await expect(visibility).toHaveAttribute('aria-checked', 'true');
  await visibility.click();
  await expect(visibility).toHaveAttribute('aria-checked', 'false');
  const elsewhere = page.getByTestId('im-me-agent-visibility-other-other-device');
  await expect(elsewhere).toHaveAttribute('aria-checked', 'true');
  await elsewhere.click();
  await expect(elsewhere).toHaveCount(0);
  await page.getByTestId('im-me-agent-researcher').click();
  await expect(page.getByTestId('im-agent-profile')).toHaveAttribute('data-contact-id', 'researcher');
  await expect(page.getByTestId('im-agent-approvals')).toContainText('1 项待处理');
  await page.getByTestId('im-agent-approvals').click();
  await expect(page.getByTestId('im-approval-agent-scope')).toContainText('研究伙伴');
  await expect(page.getByTestId('im-approval-decision_researcher')).toBeVisible();
  await expect(page.getByTestId('im-approval-decision_remote')).toHaveCount(0);
  await page.getByTestId('im-approval-clear-agent').click();
  await expect(page.getByTestId('im-approval-decision_remote')).toBeVisible();
  check('Me shows the signed-in identity and opens approvals for the chosen Agent only');

  await page.getByTestId('im-profile').click();
  await page.getByTestId('friends-profile-edit').click();
  holdProfileSave = Promise.withResolvers();
  const saveButton = page.getByTestId('friends-profile-save');
  const profileBio = page.getByTestId('friends-profile-bio');
  const presence = page.getByTestId('friends-profile-presence-choice');
  await expect(presence).toHaveValue('online');
  await presence.selectOption('hidden');
  await page.getByTestId('friends-featured-remove').click();
  await profileBio.fill('保存第一版');
  await saveButton.click();
  await expect(saveButton).toBeDisabled();
  await expect(profileBio).toBeDisabled();
  await backToCard.click();
  await page.getByTestId('friends-profile-edit').click();
  await profileBio.fill('新打开的草稿');
  holdProfileSave.resolve();
  holdProfileSave = undefined;
  await expect(saveButton).toBeEnabled();
  await expect(profileBio).toHaveValue('新打开的草稿');
  await expect(profileBio).toBeFocused();
  check('A delayed profile save cannot dismiss or refocus a newer editor');
  await saveButton.click();
  await expect(page.getByTestId('friends-profile-edit')).toBeFocused();
  assert.deepEqual(profileSaves, [
    { bio: '保存第一版', presencePreference: 'hidden', agents: [] },
    { bio: '新打开的草稿', presencePreference: 'hidden', agents: [] },
  ]);
  await page.getByTestId('friends-profile-edit').click();
  await expect(presence).toHaveValue('hidden');
  await expect(page.getByTestId('friends-featured-description')).toHaveCount(0);
  await expect(profileBio).toHaveValue('新打开的草稿');
  check('A second save preserves the hidden presence and removed Agent from the first save');
  await page.getByTestId('friends-profile-name').fill('旧账号未保存草稿');
  friendIdentity = { code: 'AR-AAAA-BBBB-CCCC', name: '切换后的账号' };
  await expect(page.getByTestId('im-me-identity')).toContainText(friendIdentity.name, { timeout: 9000 });
  await page.getByTestId('friends-profile-edit').click();
  await expect(page.getByTestId('friends-profile-name')).toHaveValue(friendIdentity.name);
  check('Switching accounts discards the previous account’s unsaved profile editor state');

  onboardingComplete = false;
  friendsSession = 'expired';
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await expect(page.getByTestId('workspace-welcome-account')).toHaveAttribute('data-status', 'expired');
  await expect(page.getByTestId('workspace-welcome-sign-in')).toBeEnabled();
  await page.getByTestId('im-welcome-start').click();
  await expect(page.getByTestId('workspace-welcome')).toHaveCount(0);
  await expect(page.getByTestId('im-profile')).toBeVisible();
  assert.equal(mutations.filter(({ body }) => body?.action === 'auth-start').length, 1);
  check('First-run account setup offers sign-in and leaves the workspace open when skipped');

  assert.deepEqual(errors, []);
  await writeFile(join(output, 'result.json'), JSON.stringify({ checks, errors, synthetic: true }, null, 2));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
