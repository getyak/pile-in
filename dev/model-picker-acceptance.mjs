// Isolated personal workspace, real local model discovery and DSH verification. No provider account.
import { checkTargets } from './control-targets.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence);
await mkdir(evidence, { recursive: true });
const dataDir = await mkdtemp(join(tmpdir(), 'pile-model-picker-'));
const key = randomUUID();
let browser, personal, probes = 0, latest = false, offline = false;
const received = [];
const respond = async (req, res) => {
  if (req.headers.authorization !== 'Bearer ' + key) return res.writeHead(401).end();
  if (req.url === '/v1/models') {
    const ids = ['aura-mini', 'atlas', 'atlas-pro', 'nova', 'nova-plus', 'orchid', 'river', 'atlas', 'bad id'];
    if (offline) return res.writeHead(429).end();
    const data = ids.map(id => ({ id }));
    if (latest) data.push({ id: 'zen-chat', created: 1746057600 }, { id: 'lyra', created: 1735689600 }, { id: 'zeta-next' }, { id: 'nov' });
    return res.end(JSON.stringify({ data }));
  }
  if (req.url !== '/v1/chat/completions') return res.writeHead(404).end();
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const { model, messages, tools } = JSON.parse(raw);
  const last = messages.at(-1);
  probes++;
  received.push({ port: req.socket.localPort, raw });
  const delta = !tools?.some(tool => tool.function.name === 'verify_connection') ? { content: 'Synthetic response.' } : last.role === 'tool' ? { content: last.content } :
    { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'verify_connection', arguments: '{}' } }] };
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [content, finish] of [[{ role: 'assistant', ...delta }, null], [{}, delta.tool_calls ? 'tool_calls' : 'stop']]) {
    res.write('data: ' + JSON.stringify({ id: 'test', object: 'chat.completion.chunk', model, created: 1,
      choices: [{ index: 0, delta: content, finish_reason: finish }] }) + '\n\n');
  }
  res.end('data: [DONE]\n\n');
};
const provider = createServer(respond), separate = createServer(respond);
try {
  await new Promise(resolve => separate.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  personal = await createPersonalServer({ dataDir, port: 0, staticDir: resolve('apps/personal/dist'),
    discoverLocalAgents: async () => ({ agents: [{ id: 'codex', name: 'Codex', installed: true,
      auth: { status: 'configured' }, execution: { supported: true } }] }) });
  await personal.listen();
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const page = await browser.newPage({ viewport: { width: 1210, height: 772 } });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.name));
  const ui = id => page.getByTestId(id);
  const shot = async name => {
    const modal = ui('personal-modal');
    assert.ok(await modal.evaluate(node => node.scrollWidth <= node.clientWidth && node.clientHeight <= window.innerHeight));
    await modal.screenshot({ path: join(evidence, name + '.png') });
  };
  await page.goto('http://127.0.0.1:' + personal.address().port);
  assert.equal(await page.title(), 'Pile In');
  await ui('im-new').click();
  await shot('shortcuts');
  await ui('im-new-api').click();
  await expect(ui('im-local-picker')).toHaveCount(0);
  await expect(ui('dsh-endpoint')).toHaveValue('https://api.openai.com/v1');
  await expect(ui('dsh-name')).toBeHidden();
  await shot('api');
  await ui('dsh-key').fill('discard-on-host-change');
  await ui('dsh-endpoint').fill('http://127.0.0.1:' + provider.address().port + '/v1/');
  await expect(ui('dsh-key')).toHaveValue('');
  // Pasting a key can auto-select the only model. Enter in a text field
  // must not implicitly authorize a billable check.
  await page.route('**/api/model-profiles/discover', route => route.fulfill({
    json: { models: ['only-result'] },
  }), { times: 1 });
  await ui('dsh-key').fill(key);
  await expect(ui('dsh-model')).toHaveText('only-result');
  await ui('dsh-key').press('Enter');
  assert.ok(await ui('dsh-save').isEnabled(), 'Enter in the key field submitted the form');
  await ui('dsh-key').fill('invalid-key');
  await expect(ui('dsh-load-error')).toContainText('API Key');
  let releaseModels;
  const gate = new Promise(resolve => { releaseModels = resolve; });
  await page.route('**/api/model-profiles/discover', async route => {
    await gate;
    await route.continue();
  }, { times: 1 });
  try {
    await ui('dsh-key').fill(key);
    await expect(ui('dsh-load')).toHaveAttribute('aria-busy', 'true');
    await ui('dsh-key').focus();
  } finally { releaseModels(); }
  await expect(ui('dsh-option-atlas')).toHaveCount(1);
  await expect(ui('dsh-key')).toBeFocused();
  await shot('models');
  await ui('dsh-manual').click();
  await expect(ui('dsh-reload')).toHaveCount(0);
  await ui('dsh-manual').click();
  await ui('dsh-search').fill('atlas-pro');
  await ui('dsh-option-atlas-pro').click();
  // A preferred model is promoted in the short list. Enter must select the
  // first visible match, even when the provider returned a different order.
  await ui('dsh-model').click();
  await ui('dsh-search').press('Enter');
  await expect(ui('dsh-model')).toHaveText('atlas-pro');
  await expect(ui('dsh-model')).toBeFocused();
  await ui('dsh-model').press('ArrowDown');
  await expect(ui('dsh-search')).toBeFocused();
  await ui('dsh-search').fill('nova');
  await ui('dsh-search').press('ArrowDown');
  await expect(ui('dsh-option-nova')).toBeFocused();
  await ui('dsh-option-nova').press('ArrowUp');
  await expect(ui('dsh-search')).toBeFocused();
  await ui('dsh-search').press('Escape');
  await expect(ui('dsh-model')).toBeFocused();
  await expect(ui('dsh-model')).toHaveText('atlas-pro');
  await ui('dsh-model').press('Enter');
  await expect(ui('dsh-search')).toHaveValue('');
  await checkTargets(page, 'dsh-model', 'dsh-reload', 'dsh-manual', 'dsh-option-atlas-pro');
  await ui('dsh-more').press('Enter');
  await expect(ui('dsh-option-nova-plus')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(ui('dsh-model')).toBeFocused();
  await ui('dsh-reload').press('Enter');
  await expect(ui('dsh-search')).toBeFocused();
  await expect(ui('dsh-model')).toHaveText('atlas-pro');
  await ui('dsh-search').press('Enter');
  await expect(ui('dsh-model')).toHaveText('atlas-pro');
  await page.route('**/api/model-profiles/discover', route => route.fulfill({
    status: 503, json: { error: 'unavailable' },
  }), { times: 1 });
  await ui('dsh-reload').press('Enter');
  await expect(ui('dsh-load-error')).toBeVisible();
  await expect(ui('dsh-save')).toHaveCount(0);
  await ui('dsh-load').press('Enter');
  await expect(ui('dsh-search')).toBeFocused();
  await expect(ui('dsh-model')).toHaveText('atlas-pro');
  await page.keyboard.press('Shift+Tab');
  await expect(ui('dsh-reload')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(ui('dsh-model')).toBeFocused();
  await expect(ui('dsh-search')).toHaveCount(0);
  await expect(ui('dsh-save')).toBeEnabled();
  await ui('dsh-key').fill(key + 'x');
  await expect(ui('dsh-save')).toHaveCount(0);
  await expect(ui('dsh-model')).toHaveCount(0);
  await ui('dsh-key').fill(key);
  await expect(ui('dsh-search')).toBeVisible();
  await ui('dsh-option-atlas-pro').click();
  assert.equal(probes, 0);
  assert.equal(personal.store.list('dsh_profile').length, 0);
  await shot('selected');
  await ui('dsh-save').click();
  await expect(ui('dsh-switch')).toContainText('atlas-pro', { timeout: 15000 });
  assert.equal(probes, 2);
  await ui('im-new').click();
  await ui('im-new-agent').click();
  await expect(ui('im-local-picker')).toBeVisible();
  await expect(ui('cloud-directory')).toHaveCount(0);
  await shot('directory');
  await ui('dsh-new').click();
  await expect(ui('dsh-key')).toHaveCount(0);
  await expect(ui('dsh-save')).toBeEnabled();
  await shot('reuse');
  await ui('dsh-reuse').click();
  await expect(ui('dsh-key')).toHaveCount(0);
  await ui('dsh-option-nova').click();
  await expect(ui('dsh-save')).toBeEnabled();
  await ui('dsh-saved').click();
  await ui('dsh-add-model').click();
  await page.setViewportSize({ width: 390, height: 620 });
  await ui('dsh-manual').click();
  await ui('dsh-model').fill('manual-id');
  await shot('narrow');
  await ui('dsh-provider').selectOption('deepseek');
  await expect(ui('dsh-model')).toHaveCount(0);
  await expect(ui('dsh-key')).toHaveValue('');
  assert.equal(probes, 2);
  await ui('personal-modal-close').click();
  await page.setViewportSize({ width: 1210, height: 772 });
  const first = personal.store.list('dsh_profile')[0];
  const other = async model => {
    const response = await page.request.post(new URL('/api/model-profiles', page.url()).href, { data: { sourceId: first.id, model } });
    assert.equal(response.status(), 201);
    return response.json();
  };
  const second = await other('nova');
  const third = await other('river');
  const beforeSwitch = probes;
  const threadBefore = new URL(page.url()).searchParams.get('thread');
  const owner = personal.store.list('contact').find(c => c.binding?.modelProfileId === first.id);
  await ui('dsh-switch').click();
  await expect(ui('dsh-key')).toHaveCount(0);
  await expect(ui('dsh-quick-option-atlas')).toBeVisible();
  latest = true;
  await ui('dsh-quick-reload').click();
  await expect(ui('dsh-quick-option-zen-chat')).toContainText('2025-05-01');
  await expect(ui('dsh-quick-new')).toBeVisible();
  await expect(ui('dsh-quick-option-zeta-next')).toBeInViewport();
  await checkTargets(page, 'dsh-quick-reload', 'dsh-quick-option-zen-chat', 'dsh-quick-saved-nova', 'dsh-manage');
  await shot('model-switch');
  await page.setViewportSize({ width: 320, height: 568 });
  await checkTargets(page, 'dsh-quick-reload', 'dsh-quick-option-zen-chat', 'dsh-manage');
  await page.setViewportSize({ width: 1210, height: 772 });
  await ui('dsh-quick-search').fill('a');
  await ui('dsh-quick-search').press('ArrowDown');
  await expect(ui('dsh-quick-saved-nova')).toBeFocused();
  await ui('dsh-quick-saved-nova').press('ArrowUp');
  await expect(ui('dsh-quick-search')).toBeFocused();
  await ui('dsh-quick-search').fill('at');
  await ui('dsh-quick-search').press('Enter');
  await expect(ui('dsh-quick-option-zen-chat')).toHaveAttribute('aria-pressed', 'true');
  await ui('dsh-quick-apply').press('Escape');
  await expect(ui('dsh-quick-apply')).toHaveCount(0);
  // An exact provider ID wins over a previously verified substring match.
  await ui('dsh-quick-search').fill('nov');
  await ui('dsh-quick-search').press('Enter');
  await expect(ui('dsh-quick-option-nov')).toHaveAttribute('aria-pressed', 'true');
  await expect(ui('dsh-quick-apply')).toBeFocused();
  await ui('dsh-quick-search').fill('zen');
  await page.keyboard.down('Enter');
  await expect(ui('dsh-quick-apply')).toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  assert.ok(await ui('dsh-quick-apply').isEnabled(), 'Held Enter started verification');
  await page.setViewportSize({ width: 390, height: 620 });
  await checkTargets(page, 'dsh-quick-apply', 'dsh-manage');
  await shot('model-switch-narrow');
  assert.equal(probes, beforeSwitch);
  // A busy contact can reject an update after the new model was verified.
  // Retrying must reuse the successful check and preserve the original thread.
  await page.route('**/api/contacts/' + owner.id, route => route.fulfill({
    status: 409, json: { error: { code: 'model_busy', message: 'Busy' } },
  }), { times: 1 });
  await ui('dsh-quick-apply').click();
  await expect(ui('dsh-error')).toContainText('Busy', { timeout: 15000 });
  assert.equal(personal.store.require('contact', owner.id).binding.modelProfileId, first.id);
  await ui('dsh-quick-saved-zen-chat').click();
  await expect(ui('dsh-switch')).toContainText('zen-chat', { timeout: 15000 });
  await expect(ui('personal-modal')).toHaveCount(0);
  assert.equal(probes, beforeSwitch + 2);
  const updated = personal.store.require('contact', owner.id);
  assert.equal(updated.name, owner.name);
  assert.equal(personal.store.require('dsh_profile', updated.binding.modelProfileId).connectionId, first.id);
  assert.equal(new URL(page.url()).searchParams.get('thread'), threadBefore);
  await page.setViewportSize({ width: 1210, height: 772 });
  offline = true;
  await ui('dsh-switch').click();
  await expect(ui('dsh-quick-error')).toBeVisible();
  await ui('dsh-quick-search').fill('nov');
  await ui('dsh-quick-search').press('Enter');
  await expect(ui('dsh-quick-manual')).toHaveAttribute('aria-pressed', 'true');
  await expect(ui('dsh-quick-apply')).toBeFocused();
  await ui('dsh-quick-search').fill('not-listed');
  await ui('dsh-quick-manual').click();
  await expect(ui('dsh-quick-apply')).toBeVisible();
  await page.route('**/api/model-profiles', route => route.fulfill({
    status: 422, json: { error: { code: 'tool_check_failed', message: 'No tool support' } },
  }), { times: 1 });
  await ui('dsh-quick-apply').click();
  await expect(ui('dsh-error')).toContainText('No tool support');
  await ui('personal-modal-close').click();
  await expect(ui('dsh-switch')).toContainText('zen-chat');
  await ui('dsh-switch').click();
  await ui('dsh-quick-saved-nova').click();
  await expect(ui('dsh-switch')).toContainText('nova');
  await expect(ui('personal-modal')).toHaveCount(0);
  assert.equal(probes, beforeSwitch + 2);
  assert.equal(new URL(page.url()).searchParams.get('thread'), threadBefore);
  offline = false;
  await ui('dsh-switch').click();
  await ui('dsh-manage').click();
  await ui('dsh-choose-' + third.id).click();
  page.once('dialog', dialog => dialog.accept());
  await ui('dsh-remove-' + third.id).click();
  await expect(ui('dsh-choose-' + second.id)).toHaveAttribute('aria-pressed', 'true');
  await ui('personal-modal-close').click();
  const original = personal.store.list('contact').find(c => c.binding?.modelProfileId === second.id);
  const send = async (marker, recipient) => {
    // The header can update while the picker is still committing its selection.
    // Never type into the composer behind it or credit a reply in another chat.
    await expect(ui('personal-modal')).toHaveCount(0);
    const threadId = new URL(page.url()).searchParams.get('thread');
    assert.ok(threadId);
    assert.ok(personal.store.require('thread', threadId).memberIds.includes(recipient.id));
    const composer = ui('im-message-input');
    await composer.fill(marker);
    await expect(composer).toHaveValue(marker);
    await expect(ui('im-send')).toBeEnabled();
    await ui('im-send').click();
    await expect.poll(() => {
      const thread = personal.store.require('thread', threadId);
      return thread.messages.some(m => m.text === marker) && thread.runs.some(r => r.status === 'completed' &&
        thread.messages.some(m => m.id === r.messageId && m.text === marker));
    }, { timeout: 15000 }).toBe(true);
  };
  await send('OLD_PRIVATE_MARKER', original);
  const otherURL = 'http://127.0.0.1:' + separate.address().port + '/v1';
  const response = await page.request.post(new URL('/api/model-profiles', page.url()).href, { data: {
    provider: 'custom', protocol: 'openai-completions', key, url: otherURL, model: 'orchid',
  } });
  assert.equal(response.status(), 201);
  const isolated = await response.json();
  const alternate = await page.request.post(new URL('/api/model-profiles', page.url()).href, {
    data: { sourceId: isolated.id, model: 'river' },
  });
  assert.equal(alternate.status(), 201);
  const alternateId = (await alternate.json()).id;
  await ui('dsh-switch').click();
  await expect(ui('dsh-quick-option-orchid')).toBeVisible();
  await expect(ui('dsh-quick-new')).toHaveCount(0);
  await expect(ui('dsh-quick-saved-orchid')).toHaveCount(0);
  await ui('dsh-manage').click();
  await ui('dsh-choose-' + isolated.id).click();
  await expect(ui('dsh-boundary')).toContainText(otherURL);
  await expect(ui('dsh-continue')).not.toBeChecked();
  await shot('separate');
  await ui('dsh-continue').check();
  await ui('dsh-choose-' + second.id).click();
  await ui('dsh-choose-' + isolated.id).click();
  await expect(ui('dsh-continue')).not.toBeChecked();
  await ui('personal-modal-close').click();
  await expect(ui('dsh-switch')).toContainText('nova');
  await ui('dsh-switch').click();
  await ui('dsh-manage').click();
  await ui('dsh-choose-' + isolated.id).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('separate-narrow');
  // Fail chat opening after the contact was saved. Retry the first profile
  // after the same failure on a different profile, without creating it twice.
  const failChat = route => route.request().method() === 'POST' ? route.abort('failed') : route.continue();
  await page.route('**/api/chats', failChat);
  await ui('dsh-save').click();
  await expect(ui('dsh-error')).toBeVisible();
  await ui('dsh-choose-' + alternateId).click();
  await ui('dsh-save').click();
  await expect(ui('dsh-error')).toBeVisible();
  await page.unroute('**/api/chats', failChat);
  await ui('dsh-choose-' + isolated.id).click();
  await ui('dsh-save').click();
  await expect(ui('dsh-switch')).toContainText('orchid');
  await expect(ui('dsh-switch')).toHaveAccessibleName('模型 · orchid');
  await page.setViewportSize({ width: 320, height: 568 });
  for (const id of ['im-chat-info', 'dsh-switch', 'im-direct-more', 'chat-history-open']) {
    await expect(ui(id)).toBeInViewport({ ratio: 1 });
    const rect = await ui(id).boundingBox();
    assert.ok(rect && rect.width >= 44 && rect.height >= 44, id);
  }
  await page.screenshot({ path: join(evidence, 'model-header-320.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(personal.store.list('contact').filter(c => c.binding?.modelProfileId === isolated.id).length, 1);
  assert.equal(personal.store.require('contact', original.id).binding.modelProfileId, second.id);
  const fresh = personal.store.list('contact').find(c => c.binding?.modelProfileId === isolated.id);
  await send('NEW_CHAT_MARKER', fresh);
  const delivered = received.filter(item => item.port === separate.address().port);
  assert.ok(delivered.some(item => item.raw.includes('NEW_CHAT_MARKER')));
  assert.ok(delivered.every(item => !item.raw.includes('OLD_PRIVATE_MARKER')));
  await ui('dsh-switch').click();
  await ui('dsh-manage').click();
  await ui('dsh-choose-' + second.id).click();
  await ui('dsh-continue').check();
  await ui('dsh-save').click();
  await expect(ui('dsh-switch')).toContainText('nova');
  await send('OPTED_IN_MARKER', fresh);
  assert.ok(received.some(item => item.port === provider.address().port && item.raw.includes('OPTED_IN_MARKER') &&
    item.raw.includes('NEW_CHAT_MARKER') && !item.raw.includes('OLD_PRIVATE_MARKER')));
  assert.deepEqual(pageErrors, []);
  console.log('Auto discovery, latest model, manual fallback and verified switching passed.');
  console.log('Fresh connection, cancellation, same-route reuse and explicit continuity verified at both local endpoints.');
  console.log('Model listing, auth errors, invalidation, verification, chat, saved profile and narrow manual flow passed.');
} finally {
  await browser?.close();
  await personal?.close();
  separate.closeAllConnections();
  separate.close();
  provider.closeAllConnections();
  provider.close();
  await rm(dataDir, { recursive: true, force: true });
}
