// Button audit: enumerate every clickable control on every reachable screen of the personal
// Messenger UI, capture the controls and exercise only known navigation actions.
// Uses an isolated synthetic workspace; it never touches a real account.
import http from 'node:http';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';
import { installAuditHit } from './audit-hit.mjs';
import { measureFocusRings } from './focus-ring.mjs';
import { armFeedbackProbe, feedbackProbeSettled, installFeedbackProbe, readFeedbackProbe } from './feedback-probe.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const args = Object.fromEntries(process.argv.slice(2).map(arg => { const [key, value] = arg.replace(/^--/, '').split('='); return [key, value ?? true]; }));
const [viewportWidth, viewportHeight] = String(args.viewport || '1440x900').split('x').map(Number);
const maxStates = Number(args['max-states'] || 24);
const maxDepth = Number(args.depth || 2);
const maxClicksPerState = Number(args['max-clicks'] || 20);
const maxControls = Number(args['max-controls'] || 400);
const feedbackWindow = Number(args['feedback-window'] ?? 1000);
if (args['feedback-window'] === true || !Number.isInteger(feedbackWindow) || feedbackWindow < 1 || feedbackWindow > 2147483647) {
  throw new Error('--feedback-window must be a positive integer in milliseconds up to 2147483647');
}
const root = resolve(String(args.dir || process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/button-audit'));
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const shotsDir = join(output, 'controls');
await mkdir(shotsDir, { recursive: true });

const hash = value => createHash('sha1').update(String(value)).digest('hex').slice(0, 12);
const pad = value => String(value).padStart(2, '0');
const slug = value => String(value).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'state';

// Replay only reviewed navigation IDs. All other controls are observations.
const navigation = new Set([
  'im-profile', 'im-settings', 'im-nav-chats', 'im-nav-contacts', 'im-nav-agents',
  'im-nav-discover', 'im-nav-approvals', 'im-nav-library', 'im-nav-plugins', 'im-nav-plans',
  'personal-jump-agents', 'personal-jump-tools', 'personal-jump-mac', 'personal-jump-servers',
  'im-plugins-all', 'im-plugins-history', 'im-plugins-saved',
]);
// Reviewed controls that only read the isolated synthetic workspace or open a
// panel. A reviewed ID overrides the label heuristics below, because a name like
// "连接与设置" is safe to press even though it reads like a guarded action; a
// destructive name still wins.
const fixtureChats = new Set(['im-chat-thr_direct', 'im-chat-thr_group', 'im-chat-thr_friend']);
const reviewedIds = new Set([
  ...navigation, ...fixtureChats,
  ...['connections', 'web', 'language', 'directories', 'account', 'im', 'notifications', 'memory', 'about', 'testing'].map(id => 'personal-tab-' + id),
  ...['all', 'draft', 'active', 'blocked', 'idle', 'paused', 'completed'].map(id => 'im-plan-filter-' + id),
  ...['all', 'agent', 'human', 'group', 'pinned', 'attention', 'outgoing', 'history', 'people', 'groups', 'agents', 'operations', 'clear'].map(id => 'im-filter-' + id),
  'im-new', 'im-welcome-start', 'im-me-add-agent', 'im-agent-invitations',
  'im-owned-conversations-more', 'personal-add-mcp', 'im-plugins-add-custom',
]);
const reviewed = testid => reviewedIds.has(testid);
// Opening a conversation rewrites the URL and the read state, so the page can no
// longer be restored for the controls that follow. Press those last.
const stateChanging = testid => fixtureChats.has(testid) || testid === 'im-owned-conversations-more';
const BLOCKED = /(删除|移除|清空|撤销|退出|登出|注销|拉黑|屏蔽|发送|提交|确认|批准|拒绝|允许|同意|驳回|通过|执行|安装|授权|购买|支付|升级|重启|重置|delete|remove|revoke|log ?out|sign ?out|send|submit|confirm|approve|reject|install|authorize|pay|upgrade|restart|reset|leave|block|disconnect|unlink)/i;
const GUARDED = /(保存|新建|创建|添加|加入|邀请|连接|绑定|导入|采用|启用|开启|关闭|禁用|分享|共享|复制|save|create|new|add|join|invite|connect|bind|import|apply|enable|disable|share|copy|置顶|归档|archive|mute|静音)/i;

// ---------------------------------------------------------------- synthetic workspace
const remote = http.createServer(async (request, response) => {
  let body = ''; for await (const chunk of request) body += chunk;
  try {
    const rpc = JSON.parse(body); let result;
    if (rpc.method === 'notifications/initialized') { response.writeHead(202).end(); return; }
    if (rpc.method === 'initialize') result = { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'Synthetic audit tools', version: '1' } };
    else if (rpc.method === 'tools/list') result = { tools: [{ name: 'write_note', inputSchema: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } } }] };
    else if (rpc.method === 'tools/call') result = { content: [{ type: 'text', text: 'Synthetic result saved by the audit fixture.' }] };
    else throw new Error('Unsupported fixture request');
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result }));
  } catch { response.writeHead(400).end(); }
});
await new Promise(done => remote.listen(0, '127.0.0.1', done));

const server = await createPersonalServer({
  dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-button-audit-cli', assistantManager: false, autoGroupNetwork: false,
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in button audit'); },
  integrationFetch: async () => { throw new Error('Integration network disabled in button audit'); },
  mobileCompanion: null, playNetwork: { spawn: () => { throw new Error('Tunnels disabled in button audit'); } },
  executeLocalAgent: async () => ({ markdown: '合成回复：审计夹具不会调用真实模型。' }),
});
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
const store = server.store;
const at = new Date(Date.now() - 3600_000).toISOString();
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '审计员', clientId: 'button-audit' }) });
store.put('setting', { id: 'workspace-onboarding', completed: true });
store.put('contact', { id: 'self', kind: 'human', name: '审计员', handle: 'self', color: 'teal', version: 1, availability: 'self', added: true, discovered: false, description: '', instructions: '' });
const agent = (id, name, fields = {}) => store.put('contact', { id, kind: 'agent', name, handle: id.replace('agent_', ''), color: 'blue', description: '合成审计伙伴', instructions: '', version: 1,
  added: true, discovered: false, availability: 'ready', binding: { type: 'local', localAgentId: 'codex' }, ...fields });
agent('agent_codex', 'Codex');
agent('agent_pi', 'Pi', { color: 'violet', availability: 'busy' });
store.put('contact', { id: 'friend_lin', kind: 'human', name: '林晓', handle: 'lin', color: 'green', version: 1, added: true, discovered: false, description: '合成好友', instructions: '' });
store.put('connection', { id: 'synthetic_tools', type: 'mcp', name: '合成笔记工具', url: `http://127.0.0.1:${remote.address().port}/mcp` });
const message = (id, role, contactId, text, extra = {}) => ({ id, role, contactId, text, attachments: [], createdAt: at, ...extra });
const thread = (id, title, kind, memberIds, messages) => store.put('thread', { id, title, kind, memberIds, version: 1, status: 'completed', summary: '', createdAt: at, updatedAt: at,
  messages, runs: [], decisions: [], events: [], artifacts: [] });
const fence = '\x60\x60\x60';
thread('thr_direct', 'Codex', 'direct', ['self', 'agent_codex'], [
  message('m1', 'user', 'self', '帮我把周末计划整理成三条。'),
  message('m2', 'assistant', 'agent_codex', '## 周末计划\n\n1. 上午整理房间\n2. 下午去公园散步\n3. 晚上看一场电影\n\n| 时间 | 安排 |\n|---|---|\n| 上午 | 整理 |\n| 下午 | 散步 |'),
  message('m3', 'assistant', 'agent_codex', fence + 'js\nconst plan = ["整理", "散步", "电影"];\n' + fence),
  message('m4', 'assistant', 'agent_codex', '这是一条很长的回复，用来检查长文本在气泡里的换行与折叠表现。'.repeat(12)),
]);
thread('thr_group', '周末小队', 'group', ['self', 'agent_codex', 'agent_pi'], [
  message('g1', 'user', 'self', '@all 一起把计划分工一下。'),
  message('g2', 'assistant', 'agent_codex', '我负责路线。'),
  message('g3', 'assistant', 'agent_pi', '我负责预算。'),
]);
thread('thr_friend', '林晓', 'direct', ['self', 'friend_lin'], [
  message('f1', 'user', 'self', '周六一起吃饭吗？'),
  message('f2', 'assistant', 'friend_lin', '好呀，几点？'),
]);
try {
  const response = await fetch(base + '/api/threads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    text: '合成审计：保存这一份内容。', mode: 'connection', connectionId: 'synthetic_tools', clientId: 'button-audit',
    action: { toolName: 'write_note', arguments: { text: '审计夹具内容' } } }) });
  if (!response.ok) console.log('approval seed failed', response.status, await response.text());
} catch (error) { console.log('approval seed error', error.message); }

// ---------------------------------------------------------------- page helpers
const ENUMERATE = () => {
  const SELECTOR = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="switch"], [role="checkbox"], [role="radio"], [role="option"], [role="combobox"], [role="slider"], [role="treeitem"], [contenteditable="true"], [onclick]';
  const visible = element => {
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    const style = getComputedStyle(element);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) < 0.05) return false;
    if (element.closest('[hidden], [aria-hidden="true"], details:not([open]) > :not(summary)')) return false;
    return true;
  };
  const cssPath = element => {
    const parts = []; let node = element;
    while (node && node.nodeType === 1 && parts.length < 14) {
      const tag = node.tagName.toLowerCase(); const parent = node.parentElement;
      if (!parent) { parts.unshift(tag); break; }
      const index = [...parent.children].filter(child => child.tagName === node.tagName).indexOf(node) + 1;
      parts.unshift(tag + ':nth-of-type(' + index + ')');
      node = parent;
    }
    return parts.join(' > ');
  };
  const clean = value => (value || '').replace(/\s+/g, ' ').trim();
  const layers = [...document.querySelectorAll('dialog[open], [role="dialog"], [role="menu"], [role="listbox"], [aria-modal="true"], .im-menu, .im-popover')].filter(visible);
  const modal = layers.length ? layers[layers.length - 1] : null;
  const results = [];
  let background = 0;
  for (const element of document.querySelectorAll(SELECTOR)) {
    const target = ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName) ? (element.closest('label') || element) : element;
    if (!visible(element) || !visible(target)) continue;
    if (modal && !modal.contains(element)) { background += 1; continue; }
    const rect = target.getBoundingClientRect();
    const style = getComputedStyle(element);
    const labelledBy = element.getAttribute('aria-labelledby');
    const aria = clean(element.getAttribute('aria-label') || (labelledBy && document.getElementById(labelledBy)?.textContent));
    const text = clean(element.innerText).slice(0, 80);
    const title = clean(element.getAttribute('title'));
    const placeholder = clean(element.getAttribute('placeholder'));
    const alt = clean(element.querySelector('img[alt]')?.getAttribute('alt'));
    const value = typeof element.value === 'string' ? clean(element.value).slice(0, 40) : '';
    const labelText = element.labels && element.labels.length ? clean([...element.labels].map(label => label.innerText).join(' ')) : (element.closest('label') ? clean(element.closest('label').innerText) : '');
    const sources = [['aria', aria], ['label', labelText], ['text', text], ['alt', alt], ['title', title], ['placeholder', placeholder], ['value', value]];
    const [nameSource, accessibleName] = sources.find(([, candidate]) => candidate) || ['', ''];
    // A control its scroll container clips out of view is offscreen, not occluded.
    const hit = window.__auditHit(element).hit;
    const previous = document.activeElement;
    let focusable = false;
    try { element.focus({ preventScroll: true }); focusable = document.activeElement === element; } catch { /* not focusable */ }
    // The ring itself is measured from Node with CDP. A scripted focus() never matches
    // :focus-visible once the pointer has been used, so it cannot reveal the ring here.
    element.setAttribute('data-audit-id', String(results.length + 1));
    if (previous && previous !== document.body && previous.focus) { try { previous.focus({ preventScroll: true }); } catch { /* ignore */ } }
    else if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    const tag = element.tagName.toLowerCase();
    results.push({
      css: cssPath(element), tag, target: target.tagName.toLowerCase(), testid: element.dataset?.testid || '', className: typeof element.className === 'string' ? element.className : '',
      kind: tag === 'input' ? 'input:' + (element.getAttribute('type') || 'text') : tag === 'a' ? 'link' : tag === 'select' ? 'select' : tag === 'textarea' ? 'textarea' : tag === 'summary' ? 'summary' : (element.getAttribute('role') || tag),
      role: element.getAttribute('role') || '', accessibleName, nameSource, text, title, placeholder,
      href: element.getAttribute('href') || '', disabled: Boolean(element.disabled) || element.getAttribute('aria-disabled') === 'true',
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      hit, focusable, focusRing: null, tabIndex: element.tabIndex,
      iconOnly: !text && Boolean(element.querySelector('svg, img')),
      state: { pressed: element.getAttribute('aria-pressed'), expanded: element.getAttribute('aria-expanded'), checked: element.getAttribute('aria-checked') || (element.checked === true ? 'true' : null),
        selected: element.getAttribute('aria-selected'), current: element.getAttribute('aria-current'), disabled: element.getAttribute('aria-disabled') },
      cursor: style.cursor, pointerEvents: style.pointerEvents,
      inDialog: Boolean(element.closest('dialog[open], [role="dialog"], [role="menu"], [role="listbox"], .im-menu, .im-popover')),
      container: element.closest('[data-testid]')?.dataset?.testid || '',
    });
  }
  return { controls: results, modal: modal ? (modal.dataset?.testid || modal.className || modal.tagName) : '', background };
};

// Whether the element now on a recorded path is still the control the audit enumerated.
const SAME_CONTROL = (element, expected) => {
  const clean = value => (value || '').replace(/\s+/g, ' ').trim();
  const labelledBy = element.getAttribute('aria-labelledby');
  const sources = [
    clean(element.getAttribute('aria-label') || (labelledBy && document.getElementById(labelledBy)?.textContent)),
    element.labels && element.labels.length ? clean([...element.labels].map(label => label.innerText).join(' ')) : (element.closest('label') ? clean(element.closest('label').innerText) : ''),
    clean(element.innerText).slice(0, 80),
    clean(element.querySelector('img[alt]')?.getAttribute('alt')),
    clean(element.getAttribute('title')),
    clean(element.getAttribute('placeholder')),
    typeof element.value === 'string' ? clean(element.value).slice(0, 40) : '',
  ];
  return element.tagName.toLowerCase() === expected.tag && (sources.find(Boolean) || '') === expected.name;
};

const SNAPSHOT = () => {
  const visible = element => { const rect = element.getBoundingClientRect(); if (rect.width < 1 || rect.height < 1) return false; const style = getComputedStyle(element); return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) >= 0.05; };
  const dialogs = [...document.querySelectorAll('dialog[open], [role="dialog"], [role="menu"], [role="listbox"], .im-menu, .im-popover')].filter(visible)
    .map(element => element.dataset?.testid || element.className || element.tagName).slice(0, 12);
  const testids = [...document.querySelectorAll('[data-testid]')].filter(visible).map(element => element.dataset.testid).sort();
  const status = [...document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')].filter(visible).map(element => (element.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80)).filter(Boolean).slice(0, 8);
  const parts = [];
  for (const element of document.querySelectorAll('[data-testid], [role], button, a, input, select, textarea, details, summary')) {
    if (!visible(element)) continue;
    parts.push([element.tagName, element.className, element.getAttribute('aria-expanded'), element.getAttribute('aria-pressed'), element.getAttribute('aria-selected'), element.getAttribute('aria-checked'), element.getAttribute('aria-current'), element.open === true ? 'open' : '', element.disabled ? 'disabled' : '', element.value || ''].join('~'));
  }
  const joined = parts.join('|');
  let stateHash = 5381;
  for (let index = 0; index < joined.length; index += 1) stateHash = ((stateHash * 33) ^ joined.charCodeAt(index)) >>> 0;
  // The same dialog over a different page behind it is the same screen: scope a second
  // signature to the top-most layer so an already audited screen is not audited again.
  const layer = [...document.querySelectorAll('dialog[open], [role="dialog"], [role="menu"], [role="listbox"], .im-menu, .im-popover')].filter(visible).pop() || document;
  const layerParts = [];
  for (const element of layer.querySelectorAll('[data-testid], [role], button, a, input, select, textarea, details, summary')) {
    if (!visible(element)) continue;
    layerParts.push([element.tagName, element.className, element.getAttribute('aria-expanded'), element.getAttribute('aria-pressed'), element.getAttribute('aria-selected'), element.getAttribute('aria-checked'), element.getAttribute('aria-current'), element.open === true ? 'open' : '', element.disabled ? 'disabled' : '', element.value || ''].join('~'));
  }
  const layerJoined = layerParts.join('|');
  let layerHash = 5381;
  for (let index = 0; index < layerJoined.length; index += 1) layerHash = ((layerHash * 33) ^ layerJoined.charCodeAt(index)) >>> 0;
  const layerTestids = [...layer.querySelectorAll('[data-testid]')].filter(visible).map(element => element.dataset.testid).sort();
  const scrolls = ['window:' + Math.round(window.scrollY) + ',' + Math.round(window.scrollX)];
  for (const element of document.querySelectorAll('*')) {
    if (element.scrollTop || element.scrollLeft) scrolls.push((element.dataset?.testid || element.className || element.tagName) + ':' + Math.round(element.scrollTop) + ',' + Math.round(element.scrollLeft));
  }
  return { url: location.href, dialogs, testids, status, scrollKey: scrolls.join('|'), stateHash: stateHash + ':' + parts.length, layerTestids, layerHash: layerHash + ':' + layerParts.length, active: document.activeElement?.dataset?.testid || document.activeElement?.tagName || '', text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 600) };
};
const signature = snap => hash([snap.url, snap.testids.join(','), snap.dialogs.join(','), snap.stateHash].join('|'));
const screenSignature = snap => hash([snap.url, snap.layerTestids.join(','), snap.dialogs.join(','), snap.layerHash].join('|'));

const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: viewportWidth, height: viewportHeight }, locale: 'zh-CN' });
await context.route('**/*', route => {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== base || url.pathname === '/api/play-network') return route.abort();
  return route.continue();
});
await context.routeWebSocket('**/*', socket => socket.close());
const page = await context.newPage();
const pageErrors = [], consoleErrors = [], apiErrors = [];
let requestCount = 0;
page.on('request', () => { requestCount += 1; });
page.on('pageerror', error => pageErrors.push(error.message));
page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 200)); });
page.on('response', response => { if (response.status() >= 400) apiErrors.push({ url: response.url().replace(base, ''), status: response.status() }); });
await page.addInitScript(installFeedbackProbe);
await page.addInitScript(installAuditHit);

// Bound the observation window for transient animation and mutation timing.
const settle = () => page.waitForTimeout(280);
const snapshot = () => page.evaluate(SNAPSHOT);
// An ID can also appear on a submit button in another screen. Recheck
// the live control on both the first click and every replay.
const canActivate = async locator => {
  if (await locator.count() !== 1) return false;
  const label = await locator.evaluate(element => {
    if (!(element instanceof HTMLButtonElement) || element.type !== 'button' ||
        element.disabled || element.getAttribute('aria-disabled') === 'true') return null;
    return [element.getAttribute('aria-label'), element.title, element.innerText].join(' ');
  });
  return label !== null && !BLOCKED.test(label);
};
const enter = async state => {
  await page.goto(base + (state.path || '/'), { waitUntil: 'domcontentloaded' });
  await page.getByTestId('im-app').waitFor({ timeout: 20_000 });
  for (const step of state.steps) {
    if (!reviewed(step.testid)) return false;
    const target = page.getByTestId(step.testid);
    try {
      await target.waitFor({ state: 'visible', timeout: 4000 });
      if (!await canActivate(target)) return false;
      await target.click({ timeout: 4000 });
    } catch { return false; }
    await settle();
  }
  await settle();
  return true;
};
const ensure = async state => {
  const current = signature(await snapshot());
  if (current === state.sig) return true;
  if (!await enter(state)) return false;
  return signature(await snapshot()) === state.sig;
};

const annotate = async (controls, stateFile) => {
  await page.evaluate(items => {
    const layer = document.createElement('div');
    layer.id = '__audit_layer';
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    for (const item of items) {
      const box = document.createElement('div');
      box.style.cssText = 'position:absolute;border:1.5px solid #e5484d;border-radius:4px;left:' + item.rect.x + 'px;top:' + item.rect.y + 'px;width:' + item.rect.width + 'px;height:' + item.rect.height + 'px';
      const tag = document.createElement('span');
      tag.textContent = String(item.index);
      tag.style.cssText = 'position:absolute;left:-2px;top:-14px;font:600 10px/12px -apple-system,sans-serif;background:#e5484d;color:#fff;padding:0 3px;border-radius:3px';
      box.appendChild(tag); layer.appendChild(box);
    }
    document.body.appendChild(layer);
  }, controls);
  await page.screenshot({ path: join(output, 'state-' + stateFile + '-annotated.png') });
  await page.evaluate(() => document.getElementById('__audit_layer')?.remove());
};

const states = [], visited = new Set(), issues = [], duplicates = [], screens = new Map();
const queue = [{ id: 'root', label: '会话列表', steps: [], depth: 0 }];
let controlCount = 0;

const scoreControl = (control, clicked) => {
  const min = Math.min(control.rect.width, control.rect.height);
  const dims = {
    size: min >= 44 ? 5 : min >= 36 ? 4 : min >= 28 ? 3 : min >= 20 ? 2 : 1,
    // An offscreen control has no hit area to judge, so it is left unscored.
    ...(control.hit === 'offscreen' ? {} : { hit: control.hit === 'clear' || control.hit === 'hover-revealed' || control.hit === 'focus-revealed' ? 5 : control.hit === 'partial' ? 2 : 1 }),
    name: !control.accessibleName ? 1 : control.accessibleName.length < 2 ? 2 : control.iconOnly && control.nameSource === 'text' ? 3 : control.nameSource === 'aria' || control.nameSource === 'text' ? 5 : 4,
    ...(!control.focusable || control.focusRing != null ? { keyboard: !control.focusable ? 1 : control.focusRing ? 5 : 3 } : {}),
  };
  // A control that already declares itself current must not change anything when it is pressed again, so that click has no feedback to score.
  const expectedNoop = clicked && control.outcome === 'none' && control.noopExpected;
  if (clicked && !expectedNoop) dims.feedback = control.outcome === 'none' ? 1 : control.latency === null ? 3 : control.latency <= 120 ? 5 : control.latency <= 400 ? 4 : control.latency <= 1000 ? 3 : 2;
  const weights = { size: 0.2, hit: 0.2, name: 0.2, keyboard: 0.15, feedback: 0.25 };
  const total = Object.keys(dims).reduce((sum, key) => sum + dims[key] * weights[key], 0);
  const weight = Object.keys(dims).reduce((sum, key) => sum + weights[key], 0);
  return { dims, score: Math.round((total / weight) * 20) };
};

while (queue.length && states.length < maxStates && controlCount < maxControls) {
  const state = queue.shift();
  if (!await enter(state)) {
    issues.push({ severity: 2, kind: 'replay-failed', state: state.label, control: '', detail: '未能重新打开目标页面' });
    continue;
  }
  const snap = await snapshot();
  state.sig = signature(snap);
  if (visited.has(state.sig)) continue;
  visited.add(state.sig);
  const screenSig = screenSignature(snap);
  if (screens.has(screenSig)) {
    // Reached again over another page: the audited screen already covers these controls.
    duplicates.push({ label: state.label, depth: state.depth, steps: state.steps, sig: state.sig, screenSig, duplicateOf: screens.get(screenSig) });
    continue;
  }
  const stateIndex = states.length + 1;
  screens.set(screenSig, stateIndex);
  const stateFile = pad(stateIndex) + '-' + slug(state.label);
  const record = { index: stateIndex, label: state.label, depth: state.depth, steps: state.steps, sig: state.sig, snapshot: snap, controls: [], file: 'state-' + stateFile + '.png' };
  states.push(record);
  await page.screenshot({ path: join(output, record.file) });
  const enumerated = await page.evaluate(ENUMERATE);
  const controls = enumerated.controls;
  record.modal = enumerated.modal; record.backgroundControls = enumerated.background;
  controls.forEach((control, index) => { control.index = index + 1; control.stateFile = stateFile; });
  await measureFocusRings(page, controls);
  await annotate(controls, stateFile);
  let clicks = 0;
  // Keep all the other rows in the report even when only one chat can open.
  const last = controls.find(control => !control.disabled && fixtureChats.has(control.testid))
    ?? controls.find(control => !control.disabled && stateChanging(control.testid));
  const ordered = last ? [...controls.filter(control => control !== last), last] : controls;
  for (const control of ordered) {
    if (controlCount >= maxControls) break;
    controlCount += 1;
    const entry = { ...control, state: stateIndex };
    // A control the product does not expose to tests is still measured: it is located by the
    // structural path the audit recorded, so a control below the fold is scrolled into view
    // instead of being reported as offscreen from the position it had when the screen was
    // enumerated. The path is only trusted while the element on it is still the same kind of
    // control with the same accessible name, so a screen that turned into something else is
    // never measured as if it were the old control.
    const locator = control.testid ? page.getByTestId(control.testid) : page.locator(control.css);
    entry.present = await locator.count() === 1;
    if (entry.present && !control.testid) entry.present = await locator.evaluate(SAME_CONTROL, { tag: control.tag, name: control.accessibleName }).catch(() => false);
    if (entry.present) {
      // Measure a control where a user would see it: bring anything its scroll
      // container clips into view first, then read the position and the hit again.
      if (await locator.evaluate(element => window.__auditNeedsScroll(element)).catch(() => false)) {
        await locator.evaluate(element => element.scrollIntoView({ block: 'nearest' })).catch(() => {});
        await settle();
      }
      const rect = await locator.evaluate(element => { const r = window.__auditTarget(element).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }).catch(() => control.rect);
      entry.rect = rect;
      if (rect.width < 2 || rect.height < 2) { entry.collapsed = true; record.controls.push(entry); continue; }
      // A control revealed on hover is covered while the pointer rests elsewhere.
      // Move the pointer there and measure again.
      let hit = await locator.evaluate(element => window.__auditHit(element).hit).catch(() => control.hit);
      if (hit !== 'clear') {
        await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2).catch(() => {});
        await settle();
        const revealed = await locator.evaluate(element => window.__auditHit(element).hit).catch(() => null);
        if (revealed === 'clear') hit = 'hover-revealed';
        else if (revealed) hit = revealed;
      }
      // A control that only appears once it has keyboard focus — a skip link — is not
      // offscreen for the keyboard user who reaches it. Focus it, measure where it
      // actually lands and capture it there; a control focus does not reveal stays offscreen.
      let focusShot = false;
      if (hit !== 'clear' && hit !== 'hover-revealed') {
        const focused = await locator.evaluate(async element => {
          try { element.focus({ preventScroll: true }); } catch { return null; }
          if (document.activeElement !== element) return null;
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
          const r = window.__auditTarget(element).getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height, hit: window.__auditHit(element).hit };
        }).catch(() => null);
        if (focused?.hit === 'clear') {
          hit = 'focus-revealed';
          entry.rect = { x: focused.x, y: focused.y, width: focused.width, height: focused.height };
          const focusX = Math.max(0, entry.rect.x - 8), focusY = Math.max(0, entry.rect.y - 8);
          const focusClip = { x: focusX, y: focusY, width: Math.min(viewportWidth - focusX, entry.rect.width + 16), height: Math.min(viewportHeight - focusY, entry.rect.height + 16) };
          if (focusClip.width > 2 && focusClip.height > 2) {
            entry.crop = 'controls/' + stateFile + '-' + pad(control.index) + '.png';
            await page.screenshot({ path: join(output, entry.crop), clip: focusClip }).catch(() => { entry.crop = ''; });
            focusShot = true;
          }
        } else if (focused?.hit && focused.hit !== 'offscreen') hit = focused.hit;
        if (focused) await locator.evaluate(element => { if (document.activeElement === element) element.blur(); }).catch(() => {});
      }
      entry.hit = hit;
      const clipX = Math.max(0, rect.x - 8), clipY = Math.max(0, rect.y - 8);
      const clip = { x: clipX, y: clipY, width: Math.min(viewportWidth - clipX, rect.width + 16), height: Math.min(viewportHeight - clipY, rect.height + 16) };
      if (clip.width > 2 && clip.height > 2 && entry.hit !== 'offscreen' && !focusShot) {
        entry.crop = 'controls/' + stateFile + '-' + pad(control.index) + '.png';
        await page.screenshot({ path: join(output, entry.crop), clip }).catch(() => { entry.crop = ''; });
      }
    } else {
      entry.rect = control.rect;
      // A repeated ID is ineligible for activation. Recheck a covered hover target only
      // if exactly one element with that ID still occupies the sampled rectangle.
      if (locator && control.hit === 'covered') {
        const { x, y, width, height } = control.rect;
        await page.mouse.move(x + width / 2, y + height / 2);
        const hit = await locator.evaluateAll((elements, rect) => {
          const matches = elements.filter(element => {
            const box = window.__auditTarget(element).getBoundingClientRect();
            return ['x', 'y', 'width', 'height'].every(key => Math.abs(box[key] - rect[key]) < 1);
          });
          return matches.length === 1 ? window.__auditHit(matches[0]).hit : null;
        }, control.rect);
        if (hit === 'clear') entry.hit = 'hover-revealed';
      }
    }
    const label = [control.accessibleName, control.testid, control.text].filter(Boolean).join(' ');
    const isInput = control.tag === 'input' || control.tag === 'textarea' || control.tag === 'select' || control.kind === 'combobox';
    const external = Boolean(control.href);
    const candidate = entry.present && reviewed(control.testid) && control.tag === 'button'
      && (!stateChanging(control.testid) || control === last);
    entry.risk = control.disabled ? 'disabled' : external ? 'external' : isInput ? 'input' : BLOCKED.test(label) ? 'blocked' : candidate && await canActivate(locator) ? 'safe' : GUARDED.test(label) ? 'guarded' : 'observation';
    entry.clicked = false;
    if (entry.risk === 'safe') {
      if (clicks >= maxClicksPerState) entry.risk = 'budget';
      else {
        clicks += 1;
        const before = await snapshot();
        const apiBefore = apiErrors.length;
        const requestsBefore = requestCount;
        await page.evaluate(armFeedbackProbe, feedbackWindow);
        const started = Date.now();
        let clickError = '';
        try { await locator.click({ timeout: 4000 }); entry.clicked = true; } catch (error) { clickError = error.message.split('\n')[0]; }
        const duration = Date.now() - started;
        if (entry.clicked) {
          try { await page.waitForFunction(feedbackProbeSettled, null, { timeout: feedbackWindow }); }
          catch (error) { if (error.name !== 'TimeoutError') throw error; }
        }
        await settle();
        const after = await snapshot();
        if (fixtureChats.has(control.testid)) entry.openedThread = after.testids.includes('im-timeline');
        const timing = await page.evaluate(readFeedbackProbe);
        entry.duration = duration; entry.latency = timing.latency; entry.preClick = timing.preClick; entry.mutations = timing.mutations;
        entry.clickError = clickError;
        entry.requests = requestCount - requestsBefore;
        entry.outcome = clickError ? 'error' : after.dialogs.length > before.dialogs.length ? 'dialog' : after.url !== before.url ? 'route' : after.stateHash !== before.stateHash ? 'content' : after.text !== before.text ? 'text' : after.scrollKey !== before.scrollKey ? 'scroll' : entry.requests > 0 ? 'silent-network' : 'none';
        // Any aria-current token except "false" declares the control as the current item, not only "page".
        entry.noopExpected = Boolean(control.state.current) && control.state.current !== 'false' || control.state.pressed === 'true' || control.state.selected === 'true' || /\bselected\b/.test(control.className || '');
        entry.afterStatus = after.status.filter(value => !before.status.includes(value));
        entry.apiErrors = apiErrors.slice(apiBefore);
        if (entry.outcome !== 'none' && entry.outcome !== 'error') await page.screenshot({ path: join(output, 'controls/' + stateFile + '-' + pad(control.index) + '-after.png') }).catch(() => {});
        if (entry.outcome === 'dialog') {
          await page.keyboard.press('Escape'); await settle();
          const closed = await snapshot();
          entry.escapeClosed = closed.dialogs.length <= before.dialogs.length;
        }
        const nextSig = signature(after);
        if (entry.clicked && entry.outcome !== 'none' && entry.outcome !== 'error' && state.depth < maxDepth && !visited.has(nextSig) && !screens.has(screenSignature(after))) {
          queue.push({ id: state.id + '>' + (control.testid || control.accessibleName || control.index), label: (control.accessibleName || control.testid || '控件') + ' → ' + state.label,
            steps: [...state.steps, { testid: control.testid, name: control.accessibleName || control.testid }], depth: state.depth + 1, parent: stateIndex });
        }
        if (stateChanging(control.testid)) record.mutated = entry.clicked;
        else record.incomplete = !await ensure(state);
      }
    }
    const { dims, score } = scoreControl(entry, entry.clicked);
    entry.dims = dims; entry.score = score;
    record.controls.push(entry);
    if (entry.clicked && entry.outcome === 'silent-network' && !entry.noopExpected) issues.push({ severity: 2, kind: 'silent-network', state: stateIndex, control: entry.index, name: entry.accessibleName || entry.testid, detail: '发出了 ' + entry.requests + ' 个请求但界面没有任何可见变化' });
    if (entry.clicked && entry.outcome === 'none' && !entry.noopExpected) issues.push({ severity: 3, kind: 'dead-click', state: stateIndex, control: entry.index, name: entry.accessibleName || entry.testid, detail: '点击后界面没有任何可见变化' });
    if (entry.clickError) issues.push({ severity: 3, kind: 'click-error', state: stateIndex, control: entry.index, name: entry.accessibleName || entry.testid, detail: entry.clickError });
    if (entry.hit !== 'clear' && entry.hit !== 'hover-revealed' && entry.hit !== 'focus-revealed' && entry.hit !== 'offscreen' && entry.risk !== 'disabled') issues.push({ severity: entry.hit === 'covered' ? 3 : 2, kind: 'occluded', state: stateIndex, control: entry.index, name: entry.accessibleName || entry.testid, detail: '命中点被遮挡：' + entry.hit });
    if (entry.present && entry.hit === 'offscreen' && entry.risk !== 'disabled') issues.push({ severity: 2, kind: 'offscreen', state: stateIndex, control: entry.index, name: entry.accessibleName || entry.testid, detail: '滚动后仍不在任何可见区域内' });
    if (Math.min(entry.rect.width, entry.rect.height) < 24) issues.push({ severity: 2, kind: 'small-target', state: stateIndex, control: entry.index, name: entry.accessibleName || entry.testid, detail: Math.round(Math.min(entry.rect.width, entry.rect.height)) + 'px' });
    if (!entry.accessibleName && entry.risk !== 'disabled') issues.push({ severity: 2, kind: 'no-name', state: stateIndex, control: entry.index, name: entry.testid || entry.css, detail: '没有可读名称' });
    if (!entry.focusable && entry.risk !== 'disabled') issues.push({ severity: 2, kind: 'not-focusable', state: stateIndex, control: entry.index, name: entry.accessibleName || entry.testid, detail: '键盘无法聚焦' });
    if (entry.focusable && entry.focusRing === false) issues.push({ severity: 1, kind: 'no-focus-ring', state: stateIndex, control: entry.index, name: entry.accessibleName || entry.testid, detail: '聚焦时没有可见焦点环' });
    if (entry.clicked && entry.latency !== null && entry.latency > 400) issues.push({ severity: 2, kind: 'slow-feedback', state: stateIndex, control: entry.index, name: entry.accessibleName || entry.testid, detail: entry.latency + 'ms 后检测到首次 DOM 变化' });
    if (entry.apiErrors?.length) issues.push({ severity: 3, kind: 'api-error', state: stateIndex, control: entry.index, name: entry.accessibleName || entry.testid, detail: entry.apiErrors.map(item => item.status + ' ' + item.url).join('; ') });
    if (entry.outcome === 'dialog' && entry.escapeClosed === false) issues.push({ severity: 2, kind: 'escape-ignored', state: stateIndex, control: entry.index, name: entry.accessibleName || entry.testid, detail: '弹层不响应 Escape' });
    if (record.incomplete) {
      issues.push({ severity: 2, kind: 'replay-failed', state: stateIndex, control: entry.index, detail: '页面状态已经变化，停止本页操作' });
      break;
    }
    if (record.mutated) break;
  }
  record.controls.sort((a, b) => a.index - b.index);
}

await browser.close();
await server.close();
await new Promise(done => remote.close(done));

const all = states.flatMap(state => state.controls);
const clicked = all.filter(control => control.clicked);
const averageScore = items => {
  const scored = items.filter(control => Number.isFinite(control.score));
  return scored.length ? Math.round(scored.reduce((sum, item) => sum + item.score, 0) / scored.length) : 0;
};
const summary = {
  output, feedbackWindow, viewport: viewportWidth + 'x' + viewportHeight, states: states.length, duplicates: duplicates.length, controls: all.length, clicked: clicked.length,
  deadClicks: clicked.filter(control => control.outcome === 'none' && !control.noopExpected).length,
  expectedNoops: clicked.filter(control => control.outcome === 'none' && control.noopExpected).length,
  offscreen: all.filter(control => control.hit === 'offscreen').length,
  focusRevealed: all.filter(control => control.hit === 'focus-revealed').length,
  averageScore: averageScore(all),
  pageErrors, consoleErrors: [...new Set(consoleErrors)].slice(0, 20), apiErrors: [...new Set(apiErrors.map(item => item.status + ' ' + item.url))].slice(0, 20),
};
await writeFile(join(output, 'report.json'), JSON.stringify({ summary, states, duplicates, issues }, null, 2));

const markdown = [];
markdown.push('# 按钮审计报告', '', '生成时间：' + new Date().toISOString(), '', '视口：' + summary.viewport + ' · 界面 ' + summary.states + ' 个 · 控件 ' + summary.controls + ' 个 · 实际点击 ' + summary.clicked + ' 个 · 无反馈点击 ' + summary.deadClicks + ' 个 · 已是当前项的重复点击 ' + summary.expectedNoops + ' 个（不计入反馈评分） · 滚动后仍不可见 ' + summary.offscreen + ' 个 · 聚焦后才显现 ' + summary.focusRevealed + ' 个 · 平均分 ' + summary.averageScore + '/100', '');
markdown.push('| 界面 | 控件 | 点击 | 无反馈 | 平均分 |', '|---|---|---|---|---|');
for (const state of states) {
  const items = state.controls; const clickedItems = items.filter(control => control.clicked);
  const average = averageScore(items);
  markdown.push('| ' + state.index + ' ' + state.label + ' | ' + items.length + ' | ' + clickedItems.length + ' | ' + clickedItems.filter(control => control.outcome === 'none' && !control.noopExpected).length + ' | ' + average + ' |');
}
if (duplicates.length) {
  markdown.push('', '## 同一界面再次到达（未重复审计）', '', '| 界面 | 与哪一页相同 |', '|---|---|');
  for (const duplicate of duplicates) markdown.push('| ' + duplicate.label + ' | ' + duplicate.duplicateOf + ' |');
}
markdown.push('', '## 问题清单（按严重度）', '', '| 级别 | 类型 | 界面 | 控件 | 详情 |', '|---|---|---|---|---|');
for (const issue of issues.sort((a, b) => b.severity - a.severity)) markdown.push('| ' + issue.severity + ' | ' + issue.kind + ' | ' + issue.state + ' | ' + issue.name + ' | ' + issue.detail + ' |');
if (pageErrors.length) markdown.push('', '## 页面异常', '', ...pageErrors.map(error => '- ' + error));
await writeFile(join(output, 'report.md'), markdown.join('\n'));

const escapeHtml = value => String(value ?? '').replace(/[&<>"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[character]));
const html = ['<!doctype html><meta charset="utf-8"><title>按钮审计</title>', '<style>body{font:14px/1.5 -apple-system,"PingFang SC",sans-serif;margin:24px;color:#1c1c1e}img{max-width:100%;border:1px solid #d9d9de;border-radius:6px}table{border-collapse:collapse;width:100%;margin:8px 0 32px}td,th{border-bottom:1px solid #ececef;padding:6px 8px;vertical-align:top;text-align:left}th{background:#f7f7f9}.crop{max-height:56px;border:none}.bad{color:#c62f2f}.tag{display:inline-block;background:#eef;padding:0 6px;border-radius:4px;margin-right:4px}</style>'];
html.push('<h1>按钮审计报告</h1><p>视口 ' + summary.viewport + ' · 界面 ' + summary.states + ' · 控件 ' + summary.controls + ' · 点击 ' + summary.clicked + ' · 无反馈 ' + summary.deadClicks + ' · 平均分 ' + summary.averageScore + '/100</p>');
for (const state of states) {
  html.push('<h2>' + state.index + ' · ' + escapeHtml(state.label) + '</h2>');
  html.push('<img src="' + escapeHtml(state.file) + '" alt="' + escapeHtml(state.label) + '">');
  html.push('<table><tr><th>#</th><th>截图</th><th>名称</th><th>类型</th><th>尺寸</th><th>命中</th><th>键盘</th><th>反馈</th><th>分数</th></tr>');
  for (const control of state.controls) {
    const feedback = control.clicked ? (control.outcome === 'none' ? (control.noopExpected ? '已是当前项' : '<span class="bad">无变化</span>') : escapeHtml(control.outcome) + (control.latency === null ? '' : ' · 首次 DOM 变化 ' + control.latency + 'ms') + (control.preClick > 100 ? ' <small>（点击前等待 ' + control.preClick + 'ms）</small>' : '')) : '<span class="tag">' + escapeHtml(control.risk) + '</span>';
    html.push('<tr><td>' + control.index + '</td><td>' + (control.crop ? '<img class="crop" src="' + escapeHtml(control.crop) + '">' : '') + '</td><td>' + escapeHtml(control.accessibleName || control.testid || '(无名称)') + '<br><small>' + escapeHtml(control.testid) + '</small></td><td>' + escapeHtml(control.kind) + '</td><td>' + Math.round(control.rect.width) + '×' + Math.round(control.rect.height) + '</td><td>' + escapeHtml(control.hit) + '</td><td>' + (control.focusable ? (control.focusRing === false ? '<span class="bad">可聚焦·无焦点环</span>' : control.focusRing ? '可聚焦·有焦点环' : '可聚焦·未测量') : '<span class="bad">不可聚焦</span>') + '</td><td>' + feedback + '</td><td>' + (control.score ?? '') + '</td></tr>');
  }
  html.push('</table>');
}
await writeFile(join(output, 'index.html'), html.join('\n'));
console.log(JSON.stringify(summary, null, 2));
