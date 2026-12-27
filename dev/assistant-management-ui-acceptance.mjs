// Isolated UI contracts. All install/version endpoints are synthetic; no packages or models run.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { syntheticLocalProbe } from './fixtures/local-reply.mjs';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = require('@playwright/test');
const output = resolve(process.env.AGENTROOM_ASSISTANT_UI_EVIDENCE_DIR || 'output/playwright/assistant-management');
await mkdir(output, { recursive: true });
const now = new Date().toISOString();
const profile = { agentId: 'codex', defaults: { provider: 'synthetic', model: 'synthetic-model', thinking: 'high' }, models: [], providers: ['synthetic'], thinkingLevels: ['low', 'high'], modelThinkingLevels: {}, source: 'synthetic fixture', version: 'fixture-1', description: '' };
const inventory = { checkedAt: now, agents: [{ id: 'codex', name: 'Codex', installed: true, version: '1.0.0', auth: { status: 'configured' }, execution: { supported: true }, profile }] };
const antigravityId = 'acp_antigravity-acp';
inventory.agents.push({
  id: antigravityId, name: 'Google Antigravity', installed: true, version: '1.5.25',
  auth: { status: 'unknown' }, execution: { supported: true, protocol: 'acp' },
  profile: { ...profile, agentId: antigravityId, protocol: 'acp' },
});
const entry = (id, name, fields = {}) => ({ id, localAgentId: id, name, description: '合成助手，仅验证管理界面。', kind: 'native', installed: false, installedVersion: null, latestVersion: '2.0.0', updateAvailable: false, installSupported: true, source: null, path: null, repository: 'https://example.invalid/synthetic', ...fields });
const remoteOrigin = 'https://directory-agent.example';
const remoteCard = remoteOrigin + '/agent-card.json';
const remoteToken = 'fixture-directory-access-key';
const remote = {
  source: { status: 'fresh', checkedAt: now },
  entries: [{ id: 'a2a_research', kind: 'a2a', name: '远端研究助手 · InterdisciplinaryResearchAssistant', description: '汇总公开资料和出处。', featured: true,
    url: remoteCard, requiresAuth: true, skills: [{ name: '论文摘要', description: '归纳要点并列出出处。' }] }],
};
const catalog = { remote, checkedAt: now, source: { status: 'fresh', checkedAt: now }, entries: [
  entry('codex', 'Codex', { installed: true, installedVersion: '1.0.0', latestVersion: '1.1.0', updateAvailable: true, source: 'system', path: '/synthetic/codex' }),
  entry('gemini', 'Gemini CLI'),
  entry('acp_gemini', 'Gemini CLI', { kind: 'acp', firstSeenAt: now }),
  entry(antigravityId, 'Google Antigravity', {
    kind: 'acp', installed: true, installedVersion: '1.5.25', latestVersion: '1.5.2', source: 'managed',
  }),
  entry('acp_fixture', '研究伙伴', { kind: 'acp', latestVersion: '3.0.0', hasIcon: true, authors: ['Fixture Team'], license: 'Apache-2.0', firstSeenAt: now }),
  entry('acp_needs_uv', '缺少 uv 的伙伴', { kind: 'acp', installSupported: false, runtimeRequired: 'uv', reason: '需要 uv。' }),
  entry('acp_unsupported', '需要其他运行环境的伙伴', { kind: 'acp', installSupported: false, reason: '当前系统暂不支持这种安装方式。' }),
], operations: [{ id: 'historical-result', agentId: 'acp_fixture', action: 'install', version: '2.0.0', state: 'succeeded', progress: '旧版本安装记录', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }] };
const remoteReads = [];
// The browser evidence directory is uploaded by CI. Keep the disposable
// workspace (including local credential storage) out of the report.
const dataDir = await mkdtemp(join(tmpdir(), 'pile-assistant-discovery-'));
let browser, page, host;
const bodies = [], errors = [], checks = [];
const check = name => { checks.push(name); console.log(`PASS ${name}`); };
let pollFailure = false;
let status = 'failed', concealFirstReceipt = true, lostJob, refreshFailure = false, versionConflict = true, catalogReads = 0;
try {
  host = await createPersonalServer({ executeLocalProbe: syntheticLocalProbe, dataDir, port: 0,
    staticDir: resolve(process.env.AGENTROOM_PERSONAL_UI_DIST || 'apps/personal/dist'), autoGroupNetwork: false, discoverLocalAgents: async () => inventory,
    integrationFetch: async (href, init) => {
      if (href !== remoteCard) throw new Error('Unexpected fixture route');
      const auth = new Headers(init.headers).get('authorization');
      remoteReads.push(auth === 'Bearer ' + remoteToken);
      if (auth !== 'Bearer ' + remoteToken) return new Response(null, { status: 401 });
      return Response.json({ name: '远端研究助手', description: '汇总公开资料和出处。', url: remoteOrigin + '/rpc',
        protocolVersion: '0.3', skills: remote.entries[0].skills,
        securitySchemes: { bearer: { type: 'http', scheme: 'Bearer' } }, security: [{ bearer: [] }] });
    } });
  host.store.put('setting', { id: 'workspace-onboarding', completed: true });
  await host.listen();
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
  page.on('pageerror', error => errors.push(error.message));
  const fulfill = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/assistants', route => {
    catalogReads++;
    if (pollFailure) return fulfill(route, { error: { code: 'fixture_offline', message: '合成轮询失败' } }, 503);
    return fulfill(route, catalogReads === 1 ? { ...catalog, source: { ...catalog.source, refreshing: true }, entries: catalog.entries.slice(0, 1) } : catalog);
  });
  await page.route('**/api/assistants/icons/acp_fixture', route => fulfill(route, {
    icon: 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="blue"/></svg>').toString('base64')
  }));
  await page.route('**/api/assistants/refresh', route => refreshFailure ? fulfill(route, { error: { code: 'fixture_offline', message: '合成网络暂不可用' } }, 503) : fulfill(route, catalog));
  await page.route('**/api/assistants/install', route => {
    const body = route.request().postDataJSON(); bodies.push(body);
    if (body.agentId === 'acp_fixture') {
      if (!lostJob) lostJob = { id: 'fixture-install', agentId: body.agentId, action: body.action, version: body.expectedVersion, state: 'running', progress: '正在安装已选择的版本…', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      if (concealFirstReceipt) { concealFirstReceipt = false; return fulfill(route, { error: { code: 'receipt_lost', message: '合成安装回执丢失' } }, 503); }
      catalog.operations = [lostJob, ...catalog.operations.filter(operation => operation.id !== lostJob.id)];
      return fulfill(route, lostJob);
    }
    if (body.agentId === 'gemini' && versionConflict) {
      versionConflict = false; catalog.entries.find(item => item.id === 'gemini').latestVersion = '2.0.1';
      return fulfill(route, { error: { code: 'version_changed', message: '版本已变化' } }, 409);
    }
    const operation = { id: `job-${bodies.length}`, agentId: body.agentId, action: body.action, version: body.expectedVersion, state: 'running', progress: '等待合成安装完成', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    catalog.operations = [operation, ...catalog.operations]; return fulfill(route, operation);
  });
  await page.goto(`http://127.0.0.1:${host.address().port}`);
  await expect(page.getByTestId('im-pinned')).toContainText('Pile In Bot');
  const addedContactIds = () => host.store.list('contact')
    .filter(contact => contact.added === true && contact.id !== 'self').map(contact => contact.id).sort();
  const contactsBeforeInstall = addedContactIds();
  async function expectActionTarget(testid) {
    const target = page.getByTestId(testid);
    await expect(target).toBeVisible();
    const { width, height } = await target.boundingBox();
    assert.ok(Math.min(width, height) >= 44, testid + ' has a ' + width + ' by ' + height + ' target');
  }
  const open = async () => { await page.getByTestId('im-new').click(); await page.getByTestId('im-new-agent').click(); await expect(page.getByTestId('im-local-picker')).toBeVisible(); };
  await open();
  await expect(page.getByTestId('im-local-action-codex')).toContainText('验证并添加');
  const antigravityAvatar = page.getByTestId(`im-local-candidate-${antigravityId}`).getByTestId('im-avatar');
  await expect(antigravityAvatar).toHaveAttribute('data-avatar-source', antigravityId);
  const antigravityImage = await antigravityAvatar.getByTestId('im-avatar-image').getAttribute('src');
  await expect.poll(() => antigravityAvatar.getByTestId('im-avatar-image').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByTestId('im-assistant-update-codex')).toContainText('1.1.0');
  assert.equal(bodies.length, 0);
  await page.getByTestId('im-local-tab-local').focus(); await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('im-local-tab-discover')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('im-assistant-entry-acp_fixture')).toContainText('ACP 适配器');
  const newlyFeatured = page.getByTestId('im-directory-featured').getByTestId('im-assistant-entry-acp_fixture');
  await expect(newlyFeatured.getByTestId('im-avatar')).toHaveAttribute('data-avatar-source', 'registry');
  await expect.poll(() => newlyFeatured.getByTestId('im-avatar-image').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await newlyFeatured.getByTestId('im-assistant-details-acp_fixture').click();
  await expect(newlyFeatured).toContainText('Fixture Team');
  await expect(newlyFeatured).toContainText('Apache-2.0');
  await newlyFeatured.getByTestId('im-assistant-details-acp_fixture').click();
  const searchField = page.getByTestId('im-local-search');
  const changeSource = page.getByTestId('im-directory-show-matches');
  const clearQuery = page.getByTestId('im-directory-clear-search');
  await page.getByTestId('im-directory-filter-remote').click();
  await expect(page.getByTestId('im-assistant-entry-acp_fixture')).toHaveCount(0);
  await searchField.fill('Gemini CLI');
  await expect(changeSource).toContainText('本机');
  await expect(clearQuery).toHaveCount(0);
  await changeSource.focus();
  await page.keyboard.press('Enter');
  await expect(searchField).toBeFocused();
  await expect(searchField).toHaveValue('Gemini CLI');
  await expect(page.getByTestId('im-directory-filter-local')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('im-assistant-entry-gemini')).toBeVisible();
  await searchField.fill('论文摘要');
  await expect(changeSource).toContainText('远端');
  await changeSource.click();
  await expect(searchField).toBeFocused();
  await expect(searchField).toHaveValue('论文摘要');
  await expect(page.getByTestId('im-directory-filter-remote')).toHaveAttribute('aria-pressed', 'true');
  await expect(changeSource).toHaveCount(0);
  await expect(page.getByTestId('im-assistant-entry-a2a_research')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 640 });
  const remoteCardEntry = page.getByTestId('im-assistant-entry-a2a_research');
  await expectActionTarget('im-directory-remote-a2a_research');
  assert.ok(await remoteCardEntry.evaluate(card => card.scrollWidth <= card.clientWidth + 1));
  await page.screenshot({ path: join(output, '01-discover-long-name.png') });
  await page.setViewportSize({ width: 1200, height: 850 });
  await searchField.fill('不存在的伙伴');
  await expect(changeSource).toHaveCount(0);
  await clearQuery.click();
  await expect(searchField).toBeFocused();
  await expect(searchField).toHaveValue('');
  await expect(page.getByTestId('im-directory-filter-remote')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('im-assistant-entry-a2a_research')).toBeVisible();
  assert.equal(bodies.length, 0);
  check('cross-source recovery keeps the query, clearing a miss keeps the source, and neither starts an installation');
  await page.getByTestId('im-directory-filter-all').click();
  assert.deepEqual(remoteReads, [], 'Showing directory cards must not verify, connect or dispatch to a service');
  const antigravityCatalogAvatar = page.getByTestId(`im-assistant-entry-${antigravityId}`).getByTestId('im-avatar');
  await expect(antigravityCatalogAvatar).toHaveAttribute('data-avatar-source', antigravityId);
  await expect(antigravityCatalogAvatar.getByTestId('im-avatar-image')).toHaveAttribute('src', antigravityImage);
  assert.ok(catalogReads >= 2, 'A refreshing catalog is observed automatically without a manual refresh');
  await page.getByTestId('im-local-search').fill('不存在的伙伴');
  await expect(page.getByTestId('im-assistant-catalog-empty')).toContainText('没有找到');
  await page.getByTestId('im-local-search-clear').click();
  await expect(page.getByTestId('im-assistant-entry-gemini')).toHaveCount(0);
  await expect(page.getByTestId('im-assistant-entry-acp_gemini')).toHaveCount(0);
  await page.getByTestId('im-local-search').fill('反重力');
  await expect(page.getByTestId(`im-assistant-entry-${antigravityId}`)).toBeVisible();
  await page.getByTestId('im-local-search').fill('Gemini');
  await expect(page.getByTestId(`im-assistant-entry-${antigravityId}`)).toBeVisible();
  await expect(page.getByTestId('im-assistant-entry-acp_gemini')).toHaveCount(0);
  await expect(page.getByTestId('im-assistant-entry-gemini')).toContainText('API 密钥');
  await expect(page.getByTestId('im-assistant-install-action-gemini')).toBeEnabled();
  await page.getByTestId('im-local-search-clear').click();
  await expect(page.getByTestId('im-assistant-install-action-acp_unsupported')).toHaveCount(0);
  await expect(page.getByTestId('im-assistant-setup-acp_unsupported')).toHaveAttribute('href', 'https://example.invalid/synthetic');
  await expect(page.getByTestId('im-assistant-setup-acp_needs_uv')).toHaveAttribute('href', 'https://docs.astral.sh/uv/getting-started/installation/');
  await page.screenshot({ path: join(output, '01-discover-desktop.png') });
  check('local/discover tabs, keyboard navigation and search expose a catalog without installing');

  await expectActionTarget('im-assistant-install-action-acp_fixture');
  await page.getByTestId('im-assistant-install-action-acp_fixture').click();
  await expect(page.getByTestId('im-assistant-retry-acp_fixture')).toHaveText('核对原请求');
  catalog.entries.find(item => item.id === 'acp_fixture').latestVersion = '4.0.0';
  await page.getByTestId('personal-modal-close').click(); await open();
  await page.getByTestId('im-local-tab-discover').click();
  await expect(page.getByTestId('im-assistant-retry-acp_fixture')).toHaveText('核对原请求');
  await page.getByTestId('im-assistant-retry-acp_fixture').click();
  await expect(page.getByTestId('im-assistant-progress-acp_fixture')).toBeVisible();
  assert.deepEqual(bodies[1], bodies[0]);
  assert.equal(bodies[1].expectedVersion, '3.0.0');
  lostJob.state = 'succeeded'; lostJob.updatedAt = new Date().toISOString(); lostJob.progress = '安装完成';
  Object.assign(catalog.entries.find(item => item.id === 'acp_fixture'), { installed: true, installedVersion: '3.0.0', source: 'managed', path: '/synthetic/managed/3.0.0/assistant', updateAvailable: true });
  inventory.agents.push({ id: 'acp_fixture', name: '研究伙伴', installed: true, version: '3.0.0', auth: { status: 'unknown' }, execution: { supported: true, protocol: 'acp' }, profile: { ...profile, agentId: 'acp_fixture', defaults: { provider: null, model: null, thinking: null }, protocol: 'acp' } });
  await expect(page.getByTestId('im-assistant-update-acp_fixture')).toContainText('4.0.0');
  await page.getByTestId('im-local-tab-local').click();
  await expect(page.getByTestId('im-local-candidate-acp_fixture')).toBeVisible();
  assert.deepEqual(addedContactIds(), contactsBeforeInstall, 'Installing a catalog item must not adopt a contact automatically');
  check('ambiguous install reuses its original version/clientId despite refresh; success refreshes local discovery');

  const freshSource = catalog.source;
  catalog.source = { status: 'unavailable', error: '暂时无法更新官方目录，已保留本机助手和缓存' };
  await page.getByTestId('im-assistant-catalog-refresh').click();
  await expect(page.getByTestId('im-assistant-catalog-status')).toContainText('仍可验证本机助手');
  await expect(page.getByTestId('im-assistant-catalog-error')).toHaveCount(0);
  await expect(page.getByTestId('im-local-action-codex')).toBeEnabled();
  check('offline catalog shows one notice and does not block local verification');
  catalog.source = freshSource;
  refreshFailure = true;
  await page.getByTestId('im-assistant-catalog-refresh').click();
  await expect(page.getByTestId('im-assistant-catalog-error')).toContainText('合成网络');
  await expect(page.getByTestId('im-local-action-codex')).toBeEnabled();
  await page.getByTestId('im-local-tab-discover').click();
  await page.getByTestId('im-directory-filter-remote').click();
  await searchField.fill('Gemini CLI');
  await expect(page.getByTestId('im-assistant-catalog-error')).toContainText('合成网络');
  await expect(changeSource).toContainText('本机');
  await changeSource.click();
  await expect(searchField).toBeFocused();
  await expect(searchField).toHaveValue('Gemini CLI');
  await expect(page.getByTestId('im-assistant-install-action-gemini')).toBeVisible();
  await searchField.fill('不存在的伙伴');
  await clearQuery.click();
  await expect(searchField).toHaveValue('');
  await expect(page.getByTestId('im-assistant-catalog-error')).toContainText('合成网络');
  check('failed refresh preserves cached matches, source recovery and clearing alongside the error');
  refreshFailure = false;
  pollFailure = true;
  catalog.source = { ...freshSource, refreshing: true };
  await page.getByTestId('im-assistant-catalog-refresh').click();
  await page.getByTestId('im-directory-filter-remote').click();
  await searchField.fill('Gemini CLI');
  await expect(page.getByTestId('im-assistant-catalog-error')).toContainText('合成轮询失败');
  await expect(changeSource).toContainText('本机');
  await changeSource.click();
  await expect(searchField).toBeFocused();
  pollFailure = false;
  catalog.source = freshSource;
  const retryRefresh = page.getByTestId('im-assistant-catalog-refresh');
  await retryRefresh.click();
  await expect(retryRefresh).toBeEnabled();
  await expect(page.getByTestId('im-assistant-catalog-error')).toHaveCount(0);
  await expect(searchField).toHaveValue('Gemini CLI');
  check('a failed background poll releases cached search and a manual retry clears the error');
  await page.getByTestId('im-assistant-install-action-gemini').click();
  await expect(page.getByTestId('im-assistant-error-gemini')).toContainText('版本已变化');
  await expect(page.getByTestId('im-assistant-install-action-gemini')).toContainText('2.0.1');
  const conflictBody = bodies.at(-1);
  await page.getByTestId('im-assistant-install-action-gemini').click();
  await expect(page.getByTestId('im-assistant-progress-gemini')).toBeVisible();
  assert.notEqual(bodies.at(-1).clientId, conflictBody.clientId);
  assert.equal(bodies.at(-1).expectedVersion, '2.0.1');
  check('offline catalog leaves local chat available; version conflicts refresh and require a new explicit action');

  for (const [width, height, mode] of [[1200, 850, 'dark'], [560, 720, 'light'], [390, 680, 'light'], [820, 480, 'light']]) {
    await page.setViewportSize({ width, height }); await page.emulateMedia({ colorScheme: mode, reducedMotion: 'reduce' });
    await expect(page.getByTestId('im-local-search')).toBeInViewport();
    await expect(page.getByTestId('im-local-connect')).toBeInViewport();
    assert.ok(await page.getByTestId('im-local-picker').evaluate(element => element.scrollWidth <= element.clientWidth + 1));
    await page.screenshot({ path: join(output, `02-layout-${width}-${height}-${mode}.png`) });
  }
  const match = page.getByTestId('im-assistant-entry-gemini');
  await expect(match).toBeInViewport({ ratio: 0.4 });
  const details = page.getByTestId('im-assistant-details-gemini');
  await details.focus();
  await expect(details).toBeInViewport({ ratio: 0.95 });
  await page.setViewportSize({ width: 390, height: 360 });
  const settings = page.getByTestId('im-local-connect');
  await settings.focus();
  await expect(settings).toBeInViewport({ ratio: 0.95 });
  await page.getByTestId('im-local-search').focus();
  await expect(page.getByTestId('im-local-search')).toBeInViewport({ ratio: 0.95 });
  check('keyboard focus can move between connection settings and search in a short window');
  const count = bodies.length;
  await page.getByTestId('personal-modal-close').click();
  await page.setViewportSize({ width: 1200, height: 850 }); await open();
  await page.getByTestId('im-local-tab-discover').click();
  await expect(page.getByTestId('im-assistant-progress-gemini')).toBeVisible();
  assert.equal(bodies.length, count);
  check('responsive/dark layouts keep search and footer visible; reopening observes existing jobs without restarting them');

  await page.getByTestId('personal-modal-close').click();
  let cachedInventory = structuredClone(inventory), forcedInventoryReads = 0;
  await page.route('**/api/integrations', route => fulfill(route, cachedInventory));
  await page.route('**/api/integrations/refresh', route => {
    forcedInventoryReads++; cachedInventory = structuredClone(inventory); return fulfill(route, cachedInventory);
  });
  const geminiJob = catalog.operations.find(operation => operation.agentId === 'gemini');
  geminiJob.state = 'succeeded'; geminiJob.progress = '在弹窗关闭期间完成'; geminiJob.updatedAt = new Date().toISOString();
  Object.assign(catalog.entries.find(item => item.id === 'gemini'), { installed: true, installedVersion: '2.0.1', source: 'managed', path: '/synthetic/managed/gemini/2.0.1', updateAvailable: false });
  inventory.agents.push({ id: 'gemini', name: 'Gemini CLI', installed: true, version: '2.0.1', auth: { status: 'unknown' }, execution: { supported: true, protocol: 'acp' }, profile: { ...profile, agentId: 'gemini', defaults: { provider: null, model: null, thinking: null }, protocol: 'acp' } });
  await open();
  await expect(page.getByTestId('im-local-candidate-gemini')).toBeVisible();
  assert.equal(forcedInventoryReads, 1, 'An unseen completion refreshes the inventory once even in the first snapshot');
  await page.getByTestId('personal-modal-close').click(); await open();
  await expect(page.getByTestId('im-local-candidate-gemini')).toBeVisible();
  await expect(page.getByTestId('im-assistant-catalog-status')).toContainText('目录每天自动检查');
  await expect(page.getByTestId('im-local-action-codex')).toBeEnabled();
  assert.equal(forcedInventoryReads, 1, 'An observed completion must not trigger refreshes on every reopening');
  assert.equal(bodies.length, count, 'Reconciliation does not submit another installation');
  check('a job completed while closed refreshes stale local inventory once and stays reconciled across reopening');
  await page.getByTestId('im-local-antigravity-gemini').click();
  await expect(page.getByTestId(`im-assistant-entry-${antigravityId}`)).toBeVisible();
  await expect(page.getByTestId('im-assistant-entry-gemini')).toHaveCount(0);
  await page.getByTestId('im-local-tab-local').click();
  await page.getByTestId('im-local-search-clear').click();
  await expectActionTarget('im-local-action-gemini');
  await page.getByTestId('im-local-action-gemini').click();
  await expect(page.getByTestId('im-chat-info')).toContainText('Gemini CLI');
  await page.getByTestId('im-chat-info').click();
  await expect(page.getByTestId('im-agent-antigravity')).toContainText('原聊天保留');
  await page.getByTestId('personal-modal').screenshot({ path: join(output, 'gemini-profile.png') });
  await page.getByTestId('im-agent-antigravity').click();
  await expect(page.getByTestId('im-local-search')).toHaveValue('Antigravity');
  await expect(page.getByTestId(`im-assistant-open-${antigravityId}`)).toBeEnabled();
  assert.equal(bodies.length, count, 'Viewing the successor never installs an agent');
  assert.equal(host.store.require('contact', 'agent_gemini').binding.localAgentId, 'gemini');
  assert.equal(host.store.require('contact', 'agent_' + antigravityId).added, false);
  await expectActionTarget(`im-assistant-open-${antigravityId}`);
  await page.getByTestId(`im-assistant-open-${antigravityId}`).click();
  check('Gemini keeps its binding while personal users choose Antigravity explicitly');
  const antigravityChat = page.getByTestId('im-chat-info').getByTestId('im-avatar');
  await expect(antigravityChat).toHaveAttribute('data-avatar-source', antigravityId);
  await expect(antigravityChat.getByTestId('im-avatar-image')).toHaveAttribute('src', antigravityImage);
  check('Antigravity uses the same official avatar in discovery, the local picker, and the adopted chat');
  cachedInventory.agents.find(item => item.id === 'gemini').auth = { status: 'configured' };
  await page.getByTestId('im-settings').click();
  await page.getByTestId('personal-tab-connections').click();
  await expect(page.getByTestId('personal-local-view-gemini')).toBeVisible();
  await expect(page.getByTestId('personal-local-use-gemini')).toHaveCount(0);
  await page.getByTestId('personal-local-view-gemini').click();
  await expect(page.getByTestId('im-local-search')).toHaveValue('Gemini CLI');
  await expect(page.getByTestId('im-local-action-gemini')).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('im-local-picker')).toHaveCount(0);
  await page.getByTestId('personal-modal-close').click();
  check('supported Gemini users open their existing assistant instead of an unsupported default switch');
  await open();
  await page.getByTestId('im-local-tab-discover').click();
  await page.getByTestId('im-directory-add-address').click();
  await page.getByTestId('im-directory-connect-url').fill('https://first-service.example');
  await page.getByTestId('im-directory-connect-token').fill('synthetic-token-for-first-host');
  await page.getByTestId('im-directory-connect-url').fill('https://other-service.example');
  await expect(page.getByTestId('im-directory-connect-token')).toHaveValue('');
  await page.getByTestId('im-directory-connect-close').click();
  await expectActionTarget('im-directory-remote-a2a_research');
  await page.getByTestId('im-directory-remote-a2a_research').click();
  await expect(page.getByTestId('im-directory-connect-url')).toHaveValue(remoteCard);
  await page.getByTestId('im-directory-connect-token').fill(remoteToken);
  await page.getByTestId('im-directory-connect-submit').click();
  await expect(page.getByTestId('im-directory-preview')).toContainText('directory-agent.example');
  assert.equal(host.store.list('connection').filter(item => item.url === remoteOrigin + '/rpc').length, 0);
  await page.getByTestId('im-directory-connect-submit').click();
  await expect(page.getByTestId('im-chat-info')).toContainText('远端研究助手');
  const connection = host.store.list('connection').find(item => item.url === remoteOrigin + '/rpc');
  assert.ok(connection?.credentialRef);
  assert.ok(remoteReads.length >= 2 && remoteReads.every(Boolean));
  await open();
  await expect(page.getByTestId('im-directory-connected')).toContainText('远端研究助手');
  await page.getByTestId(`im-directory-schedule-connection_${connection.id}`).click();
  await expect(page.getByTestId('im-agent-schedule-enabled')).toBeVisible();
  check('a directory A2A Agent is previewed, confirmed, opened in chat and managed alongside installed ACP assistants');
  assert.deepEqual(errors, []); status = 'passed';
} catch (error) { await page?.screenshot({ path: join(output, 'failure.png') }).catch(() => {}); throw error; }
finally {
  try {
    await writeFile(join(output, 'receipt.json'), JSON.stringify({ status, checks, errors, installRequests: bodies.length, synthetic: true }, null, 2));
  } finally {
    try { await browser?.close(); }
    finally {
      try { await host?.close(); }
      finally { await rm(dataDir, { recursive: true, force: true }); }
    }
  }
}
