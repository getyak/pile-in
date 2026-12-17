// Host-side approval plugin. A DSH worker lives for just one turn and must
// never have a model-callable way to edit its own authorization rules.
import { APIError, digest, id, now } from './store.mjs';
import { canonical } from './decisions.mjs';
import { t } from './i18n.mjs';

const invalid = () => { throw new APIError(400, 'invalid_grant', t('serverchat.decisions.invalidGrantScope')); };
const changed = () => { throw new APIError(409, 'version_conflict', t('serverchat.decisions.versionConflict')); };
const fingerprint = value => digest(canonical(value));
const modes = ['standard', 'ask', 'auto'];

export function webApprovalPlugin(store, access, clock) {
  function policyFor(thread) {
    const contactId = thread.memberIds?.find(value => value !== 'self');
    const contact = contactId && store.get('contact', contactId);
    if (!access.canRememberWeb(thread, contact)) return null;
    const scope = fingerprint({ thread: thread.id, contactId, binding: contact.binding,
      members: thread.members?.map(({ contactId, membershipId }) => [contactId, membershipId]).sort() });
    const saved = store.get('web_policy', thread.id);
    const policy = saved?.scope === scope ? saved :
      { id: thread.id, scope, mode: 'standard', revision: fingerprint([scope, saved?.revision]), rules: [] };
    policy.rules = policy.rules.filter(rule => rule.expiresAt === null || rule.expiresAt > clock());
    return policy;
  }

  function save(policy) {
    policy.revision = id('revision');
    store.put('web_policy', policy);
  }

  function view(policy) {
    if (!policy) return null;
    return { mode: policy.mode, revision: policy.revision,
      rules: policy.rules.map(({ id, tool, expiresAt }) => ({ id, tool, expiresAt })) };
  }

  function update(threadId, command) {
    return store.idempotent('web-policy:' + threadId, command.clientId, command, () => {
      const thread = store.require('thread', threadId);
      const policy = policyFor(thread);
      if (!policy || command.revision !== policy.revision) changed();
      if (modes.includes(command.mode) && command.revoke === undefined) {
        policy.mode = command.mode;
        policy.modeId = id('mode');
      } else if (command.mode === undefined && policy.rules.some(rule => rule.id === command.revoke)) {
        policy.rules = policy.rules.filter(rule => rule.id !== command.revoke);
        // Revocation must also stop a broader automatic grant.
        if (policy.mode === 'auto') {
          policy.mode = 'standard';
          policy.modeId = id('mode');
        }
      } else invalid();
      save(policy);
      let changedCard = false;
      for (const card of thread.decisions) {
        if (card.state !== 'pending' || !card.webPermission) continue;
        const canRemember = policy.mode === 'standard';
        if (card.webPermission.canRemember !== canRemember) {
          card.webPermission.canRemember = canRemember;
          card.version++;
          changedCard = true;
        }
      }
      if (changedCard) store.put('thread', thread);
      return view(policy);
    });
  }

  function match(thread, run, spec) {
    const request = store.get('mcp_request', run.id);
    if (!request?.web || request.federatedCallId || request.sharingIdentity || !spec.schemaFingerprint) return;
    const tool = spec.payload?.toolName;
    const builtin = request.webTarget && spec.operationType === 'web';
    if (builtin ? !['web_fetch', 'web_search'].includes(tool) :
        spec.operationType !== 'mcp' || !['web_fetch_exa', 'web_search_exa'].includes(tool)) return;
    const policy = policyFor(thread);
    if (!policy || !thread.memberIds.includes(run.contactId) || request.contactId !== run.contactId ||
        request.actionHash !== fingerprint(spec.payload) || request.threadId !== thread.id ||
        canonical(request.localBinding) !== canonical(store.get('contact', run.contactId)?.binding)) return;
    // A different public URL is another argument of the same anonymous reader.
    // Never discard the target on the actual decision or its dispatch claim.
    const binding = tool === 'web_fetch' ? { ...request.binding, url: null } : request.binding;
    const key = fingerprint({ scope: policy.scope, tool, binding, access: request.accessVersion, schema: spec.schemaFingerprint });
    return { policy, tool, key };
  }

  function request(thread, run, spec) {
    const matchInfo = match(thread, run, spec);
    if (!matchInfo) return;
    const { policy, key, tool } = matchInfo;
    const rule = policy.rules.find(item => item.key === key);
    const authorization = policy.mode === 'auto' ? { basis: 'web_auto', id: policy.modeId } :
      policy.mode === 'standard' && rule ? { basis: rule.expiresAt === null ? 'web_always' : 'web_hour', id: rule.id } : null;
    return { tool, canRemember: policy.mode === 'standard', authorization };
  }

  function remember(thread, run, decision, duration) {
    const info = match(thread, run, decision);
    if (!info || info.policy.mode !== 'standard' || !decision.webPermission?.canRemember) invalid();
    const { policy, key, tool } = info;
    const rule = { id: id('rule'), key, tool, createdAt: now(), expiresAt: duration === 'web_hour' ? clock() + 3600000 : null };
    policy.rules = [...policy.rules.filter(item => item.tool !== tool), rule];
    save(policy);
    return { id: rule.id, basis: duration };
  }

  function guard(thread, run, decision, authorization) {
    const current = request(thread, run, decision)?.authorization;
    if (!current || current.id !== authorization.id || current.basis !== authorization.basis) {
      throw new APIError(409, 'grant_revoked', t('serverchat.decisions.grantRevoked'));
    }
  }

  return { name: 'web', request, remember, guard, read: threadId => view(policyFor(store.require('thread', threadId))), update };
}
