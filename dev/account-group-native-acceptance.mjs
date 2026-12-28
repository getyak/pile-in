// Browser clicks bypass the native window drag region. Check the actual
// Electron renderer and open the group through its signed-in account row.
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
  const env = { ...process.env, AGENTSTUDIO_USER_DATA_DIR: profile, AGENTSTUDIO_MOCK_KEYCHAIN: '1',
    AGENTROOM_FRIENDS_URL: service.origin, AGENTSTUDIO_WORKSPACE: 'personal', TMPDIR: root };
  for (const agent of ['CODEX', 'CLAUDE', 'PI', 'GEMINI', 'OPENCODE']) env['AGENTSTUDIO_' + agent + '_BIN'] = join(root, 'missing-' + agent);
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
