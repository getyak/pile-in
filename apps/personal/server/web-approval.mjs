// Host-side approval plugin. A DSH worker lives for just one turn and must
// never have a model-callable way to edit its own authorization rules.
import { smartInspection } from './local-ui-tools.mjs';
import { APIError, digest, id, now } from './store.mjs';
import { canonical } from './decisions.mjs';
import { t } from './i18n.mjs';

const invalid = () => { throw new APIError(400, 'invalid_grant', t('serverchat.decisions.invalidGrantScope')); };
const changed = () => { throw new APIError(409, 'version_conflict', t('serverchat.decisions.versionConflict')); };
const fingerprint = value => digest(canonical(value));
const modes = ['standard', 'ask', 'auto'];

export function webApprovalPlugin(store, access, clock, reviewDefault = false) {
  function policyFor(thread) {
    const contactId = thread.memberIds?.find(value => value !== 'self');
    const contact = contactId && store.get('contact', contactId);
    if (!access.canRememberWeb(thread, contact)) return null;
    const scope = fingerprint({ thread: thread.id, contactId, binding: contact.binding,
      members: thread.members?.map(({ contactId, membershipId }) => [contactId, membershipId]).sort() });
    const saved = store.get('web_policy', thread.id);
    const policy = saved?.scope === scope ? saved :
      { id: thread.id, scope, mode: 'standard', revision: fingerprint([scope, saved?.revision]), rules: [] };
    // Preserve an existing always-ask choice on upgrade. Other web settings
    // (including automatic search) never grant desktop access.
    policy.uiMode ??= (saved?.uiMode ?? saved?.mode) === 'ask' ? 'ask' : 'smart';
    policy.rules = policy.rules.filter(rule => rule.expiresAt === null || rule.expiresAt > clock());
    return policy;
  }

  function save(policy) {
    policy.revision = id('revision');
    store.put('web_policy', policy);
  }

  function view(policy, thread) {
    if (!policy) return null;
    const contactId = thread.memberIds.find(value => value !== 'self');
    const ui = access.uiTools(thread, { contactId, mode: 'codex' }).length > 0;
    const dsh = store.get('contact', contactId)?.binding?.localAgentId === 'dsh';
    return { ...(ui && dsh && { autoReview: policy.autoReview ?? (reviewDefault === true) }),
      mode: policy.mode, ...(ui && { uiMode: policy.uiMode }), revision: policy.revision,
      rules: policy.rules.map(({ id, tool, expiresAt }) => ({ id, tool, expiresAt })) };
  }

  function update(threadId, command) {
    return store.idempotent('web-policy:' + threadId, command.clientId, command, () => {
      const thread = store.require('thread', threadId);
      const policy = policyFor(thread);
      if (!policy || command.revision !== policy.revision) changed();
      if (command.autoReview !== undefined) {
        if (typeof command.autoReview !== 'boolean' || command.mode !== undefined || command.revoke !== undefined ||
            command.uiMode !== undefined || view(policy, thread).autoReview === undefined) invalid();
        policy.autoReview = command.autoReview;
      } else if (command.uiMode !== undefined) {
        if (!['smart', 'ask'].includes(command.uiMode) || command.mode !== undefined || command.revoke !== undefined ||
            !view(policy, thread).uiMode) invalid();
        policy.uiMode = command.uiMode;
        policy.uiModeId = id('uiMode');
      } else if (modes.includes(command.mode) && command.revoke === undefined) {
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
      return view(policy, thread);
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

  function uiPolicy(thread, run, spec) {
    const request = store.get('mcp_request', run.id);
    if (!request?.uiTarget || request.web || request.sharingIdentity || request.federatedCallId ||
        request.threadId !== thread.id || request.contactId !== run.contactId || !spec.schemaFingerprint ||
        request.actionHash !== fingerprint(spec.payload) || spec.operationType !== 'mcp' ||
        canonical(request.localBinding) !== canonical(store.get('contact', run.contactId)?.binding)) return;
    const parent = thread.runs.find(item => item.id === request.parentRunId);
    if (!parent || parent.status !== 'running' || parent.contactId !== run.contactId ||
        !access.uiTools(thread, parent).some(tool => tool.name === spec.payload.toolName)) return;
    const policy = policyFor(thread);
    if (!policy || policy.uiMode !== 'smart') return;
    const message = thread.messages.find(item => item.id === parent.messageId && item.role === 'user');
    if (!smartInspection(spec.payload, message?.text)) return { smart: true };
    const key = fingerprint([policy.scope, policy.uiModeId, parent.id, message.id, request.actionHash, spec.schemaFingerprint]);
    return { smart: true, authorization: { basis: 'ui_smart', id: key } };
  }

  function guard(thread, run, decision, authorization) {
    const current = (authorization.basis === 'ui_smart' ? uiPolicy : request)(thread, run, decision)?.authorization;
    if (!current || current.id !== authorization.id || current.basis !== authorization.basis) {
      throw new APIError(409, 'grant_revoked', t('serverchat.decisions.grantRevoked'));
    }
  }

  function read(threadId) {
    const thread = store.require('thread', threadId);
    return view(policyFor(thread), thread);
  }
  return { name: 'web', request, uiPolicy, remember, guard, read, update };
}
