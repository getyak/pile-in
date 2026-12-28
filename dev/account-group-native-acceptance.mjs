// Browser clicks bypass the native window drag region. Check the actual
// Electron renderer and open the group through its signed-in account row.
import { nativeCodexFixture } from './fixtures/native-codex.mjs';
import { transferFiles } from './composer-transfer.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';
import { launchDesktopTest } from './desktop-test-env.mjs';
import { seedLegacyAgentContacts } from './legacy-agent-fixture.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { expect, _electron } = require('@playwright/test');
const root = await mkdtemp(join(tmpdir(), 'pile-in-group-'));
let service, app, code;
try {
  service = await openFriendsService({ dataDir: join(root, 'friends'), sendCode: async (_, value) => { code = value; } });
  const profile = join(root, 'profile');
  seedLegacyAgentContacts(join(profile, 'personal'));
  const packaged = process.env.AGENTSTUDIO_PACKAGED_APP;
  const env = { ...await nativeCodexFixture(root, { model: 'test-model', expectedText: 'Meeting notes', reply: 'Notes received.' }), AGENTSTUDIO_USER_DATA_DIR: profile, AGENTSTUDIO_MOCK_KEYCHAIN: '1',
    AGENTROOM_FRIENDS_URL: service.origin, AGENTSTUDIO_WORKSPACE: 'personal', TMPDIR: root };
  app = await launchDesktopTest(_electron, {
    args: packaged ? [] : [resolve('apps/desktop')],
    executablePath: packaged ? join(packaged, 'Contents/MacOS/AgentRoom') : require('electron'), env,
  });
  const page = await app.firstWindow();
  await expect(page.getByTestId('im-app')).toBeVisible({ timeout: 20000 });
  const api = async (path, body) => {
    const result = await page.evaluate(command => window.agentStudioPersonal.request(command), {
      path: '/api/' + path, method: body ? 'POST' : 'GET', ...(body && { body }),
    });
    assert.ok(result.status >= 200 && result.status < 300, path + ' ' + (result.body?.error?.code || result.status));
    return result.body;
  };
  const { challengeId } = await api('friends', { action: 'auth-start', email: 'group@example.test' });
  const { profile: owner } = await api('friends', { action: 'auth-verify', challengeId, code, name: 'Owner' });
  await expect.poll(async () => (await api('friends')).localOwnedWorkspaceId, { timeout: 20000 }).toBeTruthy();
  const sourceId = (await api('friends')).localOwnedWorkspaceId;
  await api('friends', { action: 'local-history-sync', expectedProfileCode: owner.code, origin: service.origin, sourceId, enabled: true, accountIM: true });
  const { id } = await api('chats', { kind: 'group', title: 'Team', memberIds: ['agent_codex', 'agent_claude'], clientId: randomUUID() });
  const row = page.getByTestId('im-owned-chat-' + sourceId + '-' + id);
  await expect(row).toBeVisible({ timeout: 30000 });
  await row.click();
  await expect(row.getByTestId('im-group-member-avatar')).toHaveCount(3);
  await expect(page.getByTestId('im-chat-info').getByTestId('im-group-member-avatar')).toHaveCount(3);
  const editor = page.getByTestId('web-owned-chat-input');
  const send = page.getByTestId('web-owned-chat-send');
  await expect(page.getByTestId('im-attach')).toBeEnabled();
  await expect(page.getByTestId('im-attach-image')).toBeEnabled();
  await expect(page.getByTestId('im-record')).toBeVisible();
  const image = { name: 'Screenshot.png', mimeType: 'image/png',
    buffer: await page.screenshot() };
  const note = { name: 'Notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Meeting notes') };
  const file = { name: 'Review.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7') };
  await editor.fill('看一下这几份资料');
  await transferFiles(editor, [image]);
  await expect(page.getByTestId('im-draft-files').getByTestId('chat-inline-image')).toBeVisible();
  await expect(editor).toHaveValue('看一下这几份资料');
  await transferFiles(editor, [file, note], 'drop');
  await expect(page.getByTestId('im-draft-file')).toHaveCount(3);
  await transferFiles(editor, [image, image, image]);
  await expect(page.getByTestId('im-file-error')).toBeVisible();
  await expect(page.getByTestId('im-draft-file')).toHaveCount(3);
  await page.getByTestId('im-draft-remove-2').click();
  await expect(editor).toBeFocused();
  await page.getByTestId('im-attach').setInputFiles(note);
  await expect(page.getByTestId('im-draft-file')).toHaveCount(3);
  assert.equal((await api('threads/' + id)).messages.filter(m => m.role === 'user').length, 0);
  const windowSize = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const initial = { bounds: win.getBounds(), minimum: win.getMinimumSize(), zoom: win.webContents.getZoomFactor() };
    win.setMinimumSize(0, 0);
    win.setBounds({ width: 640, height: 780 });
    win.webContents.setZoomFactor(2);
    return initial;
  });
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(320);
  await editor.fill('看一下这几份资料\n第一份是截图\n还有两份文件');
  for (const control of ['im-attach-image', 'im-attach', 'im-record', 'im-composer-emoji', 'web-owned-chat-send']) {
    await expect(page.getByTestId(control)).toBeInViewport({ ratio: 1 });
  }
  await page.getByTestId('im-draft-remove-2').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('im-draft-remove-2')).toBeInViewport({ ratio: 1 });
  await app.evaluate(({ BrowserWindow }, initial) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.webContents.setZoomFactor(initial.zoom);
    win.setBounds(initial.bounds);
    win.setMinimumSize(...initial.minimum);
  }, windowSize);
  await editor.fill('看一下这几份资料');
  if (process.env.AGENTROOM_STATUS_EVIDENCE_DIR) await page.screenshot({ path: join(process.env.AGENTROOM_STATUS_EVIDENCE_DIR, 'composer-draft.png') });
  await send.click();
  await expect(page.getByTestId('im-draft-file')).toHaveCount(0);
  await expect(editor).toHaveValue('');
  await expect(page.getByTestId('im-message-attachment')).toHaveCount(3, { timeout: 20000 });
  const first = (await api('threads/' + id)).messages.filter(m => m.role === 'user');
  assert.equal(first.length, 1);
  assert.equal(first[0].text, '看一下这几份资料');
  assert.deepEqual(first[0].attachments.map(a => a.name), [image.name, file.name, note.name]);
  assert.equal(first[0].attachments[2].text, 'Meeting notes');
  await page.getByTestId('im-attach-image').setInputFiles(image);
  await expect(send).toBeEnabled();
  await editor.press('Enter');
  await expect(page.getByTestId('im-message-attachment')).toHaveCount(4, { timeout: 20000 });
  // A large screenshot must align with the trailing edge of the bubble.
  // Its intrinsic width can otherwise leave hundreds of pixels of blank space.
  const standalone = page.getByTestId('web-owned-chat-message').filter({ has: page.getByTestId('im-message-attachment') }).last();
  const shot = standalone.getByTestId('chat-inline-image');
  await expect(shot).toBeInViewport({ ratio: 0.99 });
  await expect.poll(async () => {
    const [imageBox, bubble] = await Promise.all([shot.boundingBox(), standalone.boundingBox()]);
    return imageBox && bubble ? Math.abs(imageBox.x + imageBox.width - bubble.x - bubble.width) : Infinity;
  }).toBeLessThan(2);
  const last = (await api('threads/' + id)).messages.filter(m => m.role === 'user');
  assert.equal(last.length, 2);
  assert.equal(last[1].text, '');
  assert.equal(last[1].attachments[0].media.kind, 'image');
  await expect(row.getByTestId('im-chat-preview')).toContainText(/附件|Attachment|添付ファイル/, { timeout: 15000 });
  if (process.env.AGENTROOM_STATUS_EVIDENCE_DIR) await page.screenshot({ path: join(process.env.AGENTROOM_STATUS_EVIDENCE_DIR, 'composer-sent.png') });
  console.log('PASS signed-in Mac composer pasted an image, dropped files, validated, removed, and sent a captioned batch and a standalone image');
  const { id: agent } = await api('chats', { kind: 'direct', memberIds: ['agent_codex'], clientId: randomUUID() });
  const agentRow = page.getByTestId('im-owned-chat-' + sourceId + '-' + agent);
  await expect(agentRow).toBeVisible({ timeout: 20000 });
  await agentRow.click();
  await expect(page.getByTestId('im-attach-image')).toBeEnabled();
  await transferFiles(editor, [note]);
  await expect(page.getByTestId('im-draft-file')).toHaveCount(1);
  await row.click();
  await expect(page.getByTestId('im-draft-file')).toHaveCount(0);
  await expect(page.getByTestId('im-message-attachment')).toHaveCount(4);
  await agentRow.click();
  await expect(page.getByTestId('im-draft-file')).toContainText('Notes.txt');
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByTestId('im-message-attachment')).toHaveCount(1, { timeout: 20000 });
  await expect.poll(async () => (await api('threads/' + agent)).messages.some(m => m.role === 'assistant' && m.text === 'Notes received.'),
    { timeout: 20000 }).toBe(true);
  const scout = page.getByTestId('im-owned-chat-pile-in-account-scout');
  await scout.click();
  await expect(page.getByTestId('im-attach-image')).toBeEnabled();
  await transferFiles(editor, [image]);
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByTestId('im-message-attachment')).toHaveCount(1, { timeout: 20000 });
  await row.click();
  await expect(page.getByTestId('im-message-attachment')).toHaveCount(4);
  console.log('PASS attachment drafts follow their original chat, a synthetic Agent read a standalone file and Scout resolved a local image');
  // Same-name screenshots, a voice message and a caption remain one ordered
  // batch. Use an in-memory stream in this isolated renderer, never a mic.
  const pictures = await page.evaluate(() => ['#506de5', '#029273', '#9347be'].map((color, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = i === 1 ? 390 : 720;
    canvas.height = i === 1 ? 844 : 420;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 84px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('0' + (i + 1), canvas.width / 2, canvas.height / 2 + 28);
    return canvas.toDataURL().split(',')[1];
  }));
  await transferFiles(editor, pictures.map(data => ({ ...image, buffer: Buffer.from(data, 'base64') })));
  await expect(page.getByTestId('im-draft-file')).toHaveCount(3);
  await page.evaluate(async () => {
    const context = new AudioContext();
    await context.resume();
    const destination = context.createMediaStreamDestination();
    const source = context.createOscillator();
    source.connect(destination);
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true, value: async () => {
        source.start();
        source.stop(context.currentTime + 1.2);
        source.onended = () => { window.testAudioReady = true; };
        return destination.stream;
      },
    });
    window.endTestAudio = () => {
      delete navigator.mediaDevices.getUserMedia;
      return context.close();
    };
  });
  await page.getByTestId('im-record').click();
  await expect(page.getByTestId('im-record-stop')).toBeVisible();
  await page.waitForFunction(() => window.testAudioReady);
  await page.getByTestId('im-record-stop').click();
  await expect(page.getByTestId('im-draft-file')).toHaveCount(4);
  await page.evaluate(() => window.endTestAudio());
  await editor.fill('三个版本和一条语音');
  await expect(send).toBeEnabled();
  await send.click();
  const album = page.getByTestId('chat-album');
  await expect(album.getByTestId('chat-inline-image')).toHaveCount(3, { timeout: 20000 });
  const audio = page.getByTestId('chat-inline-audio');
  await expect(audio).toBeVisible();
  await audio.evaluate(async player => { player.muted = true; await player.play(); });
  await expect.poll(() => audio.evaluate(player => player.currentTime)).toBeGreaterThan(0);
  await audio.evaluate(player => player.pause());
  const batch = (await api('threads/' + id)).messages.filter(m => m.role === 'user');
  assert.equal(batch.length, 3);
  assert.deepEqual(batch[2].attachments.map(item => item.media.kind), ['image', 'image', 'image', 'audio']);
  console.log('Voice format', batch[2].attachments[3].media.mime);
  await expect.poll(() => album.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  if (process.env.AGENTROOM_STATUS_EVIDENCE_DIR) await page.screenshot({ path: join(process.env.AGENTROOM_STATUS_EVIDENCE_DIR, 'group-album.png') });
  await album.getByTestId('im-message-attachment').nth(1).click();
  await expect.poll(() => page.getByTestId('im-attachment-image').evaluate(node => node.naturalHeight)).toBe(844);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('im-attachment-image')).toHaveCount(0);
  console.log('PASS group album, same-name originals, generated recording, muted playback and caption');
  const menu = page.getByTestId('web-chat-organization-menu');
  await expect(menu).toHaveCSS('-webkit-app-region', 'no-drag');
  await menu.click();
  await page.getByTestId('im-account-group-manage').click();
  await expect(page.getByTestId('im-group-name')).toHaveValue('Team');
  await page.getByTestId('personal-modal-close').click();
  await menu.click();
  await page.getByTestId('im-execution-thread').click();
  await expect(page.getByTestId('im-message-input')).toBeVisible();
  const local = page.getByTestId('im-group-more');
  await expect(local).toHaveCSS('-webkit-app-region', 'no-drag');
  await local.click();
  await expect(page.getByTestId('group-sharing-open')).toBeVisible();
  await page.getByTestId('im-account-group-manage').click();
  await expect(page.getByTestId('im-group-name')).toHaveValue('Team');
  console.log('PASS Electron account group portraits, non-draggable menu, group editor and local thread');
  await page.getByTestId('personal-modal-close').click();
  await page.getByTestId('im-profile').click();
  await expect(page.getByTestId('friends-my-code')).toHaveValue(owner.code);
  await page.getByTestId('im-me-account-settings').click();
  await page.getByTestId('friends-account-logout').click();
  await page.getByTestId('im-me-confirm-sign-out').click();
  await expect(page.getByTestId('im-me-sign-in')).toBeFocused({ timeout: 15000 });
  console.log('PASS native sign-out restores focus after the account snapshot reloads');
} finally {
  await app?.close();
  await service?.close();
  await rm(root, { recursive: true, force: true });
}
