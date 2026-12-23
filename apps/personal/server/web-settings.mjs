// Owner settings are local to this workspace. No Agent tool or remote runner
// can select a credential, change the endpoint or write these settings.
import { APIError, now } from './store.mjs';
import { discoverModels } from './dsh.mjs';
import { validateBearerToken } from './vault.mjs';
import { isOfficialDeepSeek, webSettings, webChoices } from './web-tools.mjs';

const invalid = () => { throw new APIError(400, 'invalid_web_settings', '请检查联网服务和密钥设置。'); };
const conflict = () => { throw new APIError(409, 'version_conflict', '联网设置已更改，请刷新后重试。'); };

// The settings transaction retires old keys. Only unlink them after commit.
// A cleanup failure must not turn a successful save into a stale-version retry.
export function cleanRetiredWebKeys(store) {
  const active = webSettings(store).keyProfile?.credentialRef;
  for (const { id } of store.list('retired_web_key')) {
    if (id === active) continue;
    try {
      store.vault.remove(id);
      store.delete('retired_web_key', id);
    } catch { /* Retry on startup or the next save. */ }
  }
}

export function webSettingsView(store) {
  const { version, search, fetch, sourceId, keyProfile } = webSettings(store);
  return { version, search, fetch, sourceId, hasKey: Boolean(keyProfile), choices: webChoices,
    cleanupPending: store.list('retired_web_key').length > 0,
    profiles: store.list('dsh_profile').filter(isOfficialDeepSeek).map(({ id, model }) => ({ id, model })) };
}

export async function saveWebSettings(store, input, signal) {
  if (!input || Object.keys(input).some(k => !['clientId', 'version', 'search', 'fetch', 'sourceId', 'key', 'removeKey'].includes(k)) ||
      !webChoices.search.includes(input.search) || !webChoices.fetch.includes(input.fetch) ||
      (input.removeKey !== undefined && typeof input.removeKey !== 'boolean')) invalid();
  const previous = webSettings(store);
  if (previous.version !== input.version) conflict();
  const key = validateBearerToken(input.key);
  const sourceId = input.sourceId === undefined && !key ? previous.sourceId : input.sourceId ?? null;
  if (sourceId !== null && (typeof sourceId !== 'string' || key || !isOfficialDeepSeek(store.get('dsh_profile', sourceId)))) invalid();
  if ((key && input.removeKey) || (sourceId && previous.keyProfile && !input.removeKey)) invalid();
  if (key) {
    // Verify with a read-only account request. Do not run a paid search on save.
    await discoverModels(store, { provider: 'deepseek', key }, signal);
    signal.throwIfAborted();
    if (webSettings(store).version !== previous.version) conflict();
  }
  const next = { ...previous, search: input.search, fetch: input.fetch, sourceId, version: previous.version + 1 };
  if (input.removeKey || sourceId) delete next.keyProfile;
  if (key) {
    const profile = { id: 'web_search_key', type: 'web', provider: 'deepseek', url: 'https://api.deepseek.com/v1', verifiedAt: now() };
    profile.credentialRef = store.vault.create(key, profile);
    next.keyProfile = profile;
  }
  if (next.search === 'deepseek' && !sourceId && !next.keyProfile) invalid();
  const keyChanged = previous.keyProfile?.credentialRef !== next.keyProfile?.credentialRef;
  if (previous.search !== next.search || previous.sourceId !== sourceId || keyChanged) next.searchRevision = next.version;
  if (previous.fetch !== next.fetch) next.fetchRevision = next.version;
  try {
    store.transaction(() => {
      store.put('web_settings', next);
      if (previous.keyProfile && keyChanged) store.put('retired_web_key', { id: previous.keyProfile.credentialRef });
      // Close obsolete prompts so an Agent waiting for a decision can resume.
      // A claimed read is never repeated or relabelled as unsent.
      for (const thread of store.threadsWithPendingWebReads()) {
        let changed = false;
        for (const card of thread.decisions || []) {
          if (card.state !== 'pending') continue;
          const request = store.get('mcp_request', card.runId);
          if (!request?.web) continue;
          const field = card.payload.toolName.startsWith('web_search') ? 'searchRevision' : 'fetchRevision';
          if (next[field] === previous[field]) continue;
          const run = thread.runs.find(item => item.id === card.runId);
          if (run?.status !== 'needs_input' || store.get('decision_attempt', run.id)) continue;
          card.state = 'cancelled'; card.version++;
          store.interruptHostOperation(thread, run, 'cancelled');
          changed = true;
        }
        if (changed) { store.refreshThread(thread); store.put('thread', thread); }
      }
    });
  } catch (error) {
    if (key) store.vault.remove(next.keyProfile.credentialRef);
    throw error;
  }
  cleanRetiredWebKeys(store);
  return webSettingsView(store);
}
