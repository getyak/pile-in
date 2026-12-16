// Opt-in billable smoke test. Only synthetic chat content and one public Exa query.
// Build the desktop first. Never print model text, credentials or MCP arguments.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { cleanDesktopTestEnv, launchDesktopTest } from './desktop-test-env.mjs';

const key = process.env.DSH_ACCEPTANCE_KEY;
if (!key) throw new Error('Set DSH_ACCEPTANCE_KEY to a DeepSeek test key for this opt-in test');
const root = resolve(import.meta.dirname, '..');
const require = createRequire(join(root, 'apps/desktop/package.json'));
const { _electron, expect } = require('@playwright/test');
const profile = await mkdtemp(join(tmpdir(), 'pile-dsh-qa-'));
const env = cleanDesktopTestEnv({ ...process.env, AGENTSTUDIO_USER_DATA_DIR: join(profile, 'profile'),
  AGENTSTUDIO_MOCK_KEYCHAIN: '1', CODEX_HOME: join(profile, 'codex'), AGENTSTUDIO_WORKSPACE: 'personal',
  AGENTSTUDIO_CODEX_BIN: join(profile, 'missing'), AGENTSTUDIO_CLAUDE_BIN: join(profile, 'missing'),
  AGENTSTUDIO_PI_BIN: join(profile, 'missing') });
for (const name of Object.keys(env)) if (/KEY|TOKEN|SECRET|PASSWORD|AGENTROOM_AUTOMATION_VISIBLE/.test(name) && name !== 'AGENTSTUDIO_MOCK_KEYCHAIN') delete env[name];
let app;
try {
  app = await launchDesktopTest(_electron, { executablePath: require('electron'), args: [join(root, 'apps/desktop')], env });
  const page = await app.firstWindow();
  const item = name => page.getByTestId(name);
  const click = name => item(name).click({ timeout: 15000 });
  const api = (path, body) => page.evaluate(async args => {
    const response = await window.agentStudioPersonal.request(args);
    if (response.status >= 300) throw new Error('IPC ' + response.status + ' ' + response.body?.error?.code);
    return response.body;
  }, { path: '/api' + path, method: body ? 'POST' : 'GET', ...(body && { body: { ...body, clientId: randomUUID() } }) });
  const trace = step => console.log('PASS', step);
  const waitForModel = async () => {
    await item('dsh-switch').or(item('dsh-error')).first().waitFor({ timeout: 90000 });
    if (await item('dsh-error').isVisible()) throw new Error('Model setup did not pass verification');
    await item('dsh-form').waitFor({ state: 'hidden', timeout: 90000 });
  };
  await expect(item('im-app')).toBeVisible({ timeout: 30000 });
  await click('im-new'); await click('im-new-api'); await click('dsh-options');
  await item('dsh-name').fill('Research QA');
  await item('dsh-provider').selectOption('deepseek');
  await item('dsh-research').check();
  const fillKey = () => item('dsh-key').fill(key).catch(() => { throw new Error('Key input unavailable'); });
  await fillKey(); await click('dsh-load'); await click('dsh-option-deepseek-flash'); await click('dsh-save'); await waitForModel();
  const agent = (await api('/contacts')).contacts.find(c => c.binding?.localAgentId === 'dsh');
  assert.equal(agent?.availability, 'ready');
  const chat = await api('/chats', { kind: 'direct', memberIds: [agent.id] });
  const read = () => api('/threads/' + chat.id);
  const service = await api('/connections', { name: 'Exa', type: 'mcp', url: 'https://mcp.exa.ai/mcp' });
  const grant = { contactIds: [agent.id], threadIds: [chat.id], toolNames: ['web_search_exa'] };
  const access = await api('/mcp/access/' + service.id, { ...grant, enabled: true, version: 0 });
  trace('verified model, created Agent and scoped Exa to the direct chat');
  const send = async text => { await item('im-message-input').fill(text); await click('im-send'); };
  await send('Load skill pile-sources, call list_contacts, then use Exa once to research cubxxw. Use exactly cubxxw as query. Send no personal data. Return one short line with a URL from the search.');
  await item('personal-decision-approve').first().waitFor({ timeout: 120000 });
  const pending = await read();
  const decision = pending.decisions.find(d => d.state === 'pending');
  assert.equal(decision.operationType, 'mcp');
  const action = pending.runs.find(r => r.id === decision.runId)?.action || decision.payload;
  assert.equal(action.toolName, 'web_search_exa');
  assert.equal(action.arguments.query.toLowerCase(), 'cubxxw');
  assert.ok(!JSON.stringify(action).includes(key));
  await click('personal-decision-approve');
  await expect.poll(async () => {
    const thread = await read();
    return thread.runs.find(run => run.mode === 'codex')?.status;
  }, { timeout: 120000 }).toBe('completed');
  await item('dsh-trace').first().waitFor({ timeout: 15000 });
  await expect(item('dsh-evidence')).toBeVisible();
  await expect(item('im-continue-with-result')).toHaveCount(0);
  await expect(item('dsh-evidence')).toHaveJSProperty('open', false);
  const result = await read();
  const parent = result.runs.find(r => r.localAgentId === 'dsh' && r.mode === 'codex');
  assert.equal(parent.status, 'completed');
  for (const name of ['skill', 'list_contacts', 'mcp_search', 'mcp_request']) assert.equal(parent.toolReceipt.calls[name]?.last, 'returned');
  const reply = result.messages.find(m => m.runId === parent.id && m.role === 'assistant');
  const proof = result.runs.find(r => r.id === decision.runId);
  assert.equal(proof.status, 'completed');
  const links = reply.text.match(/https?:\/\/[^\s)\]>，。]+/g) || [];
  assert.ok(links.some(link => JSON.stringify(proof.remoteReceipt?.result ?? '').includes(link.replace(/[.,]+$/, ''))));
  trace('loaded Skill, called chat tool, approved Exa, verified response citation against receipt');
  await api('/mcp/access/' + service.id, { ...grant, enabled: false, version: access.version });
  await click('dsh-switch'); await click('dsh-add-model');
  await item('dsh-provider').selectOption('deepseek');
  await fillKey(); await click('dsh-load'); await click('dsh-option-deepseek-v4-pro'); await item('dsh-continue').check(); await click('dsh-save');
  await waitForModel();
  await expect(item('dsh-switch')).toContainText('deepseek-v4-pro');
  await send('Use mcp_search for Exa. If no tools are available, just reply NO_ACCESS. Do not use other sources.');
  await expect.poll(async () => {
    const latest = await read();
    return latest.runs.find(r => r.id !== parent.id && r.mode === 'codex')?.status;
  }, { timeout: 120000 }).toBe('completed');
  const after = await read();
  assert.equal(after.runs.filter(r => r.mode === 'connection').length, 1);
  assert.ok(after.runs.some(r => r.id !== parent.id && r.toolReceipt?.calls?.mcp_search));
  assert.equal(after.id, chat.id);
  assert.ok(!JSON.stringify([after, await api('/model-profiles')]).includes(key));
  trace('changed models in the same chat and verified revocation with no second remote dispatch');
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true });
}
