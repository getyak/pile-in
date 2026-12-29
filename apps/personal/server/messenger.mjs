import { botFiles, botIdentity } from './bot-template.mjs';
import { agentPair } from './agent-direct.mjs';
import { isSharedAgentHarness, isScopedToolAgent } from './local-harness.mjs';
import { isDeepStrictEqual } from 'node:util';
import { defaultAgentAvatar, normalizeAgentAvatar, agentAvatarActivity, avatarChoices } from './agent-avatar.mjs';
import { agentCardAvatar, agentCardDetails } from './agent-card-profile.mjs';
import { nodePresence } from './remote-nodes.mjs';
import { validateConfiguration, resolveExecution } from './agent-profiles.mjs';
import { APIError, connectionIdentity, digest, groupTaskMissingResult, id, now } from './store.mjs';
import { imSettings, addReaction, REACTIONS } from './im-participation.mjs';
import { validateGroupAvatar } from './group-avatar.mjs';
import { nativeSource } from './native-services.mjs';
import { discoveredContactName } from './contact-names.mjs';
import { localAgentInfo, publicAgentInfo } from './agent-info.mjs';
import { AgentWorkspaces } from './agent-workspaces.mjs';
import { contactIcons, peerAvatarId } from './peer-avatars.mjs';
import { hasTormieNoteActions, isTormieNoteCommand, parseTormieNoteCommand, tormieOwnerChat } from './a2a-transport.mjs';
import { directGroupRecipient, explicitGroupPlan, followupGroupReply, mentionedHandles } from './group-routing.mjs';
import { activeServerLocale, t } from './i18n.mjs';
import { taskPlanRunIds } from './task-identity.mjs';
import { blocksTaskTeamFinish, isActiveRunStatus, isProcessingRunStatus } from './run-phase.mjs';
import { KNOWN_CLI_AGENT_NAMES, isCliAgentId } from './local-agent-ids.mjs';

const SELF = 'self';
const currentDevice = process.platform === 'darwin' ? '这台 Mac' : '本机';
const policies = ['auto', 'mention', 'always', 'manual'];
const remoteMaterialLimit = 8 * 1024;
const remoteMaterialsLimit = 16 * 1024;
const remoteMaterialsJSONLimit = 24 * 1024;

const fail = (message, status = 400, code = 'bad_request') => { throw new APIError(status, code, message); };
const text = (value, max, fallback = '') => {
  if (value == null) return fallback;
  if (typeof value !== 'string' || value.length > max) fail(t('serverchat.text.tooLong', { max }));
  return value.trim();
};
const identity = contact => ({ id: contact.id, kind: contact.kind, name: contact.name, handle: contact.handle, discovered: Boolean(contact.discovered),
  ...(contact.systemRole === 'guide' ? { systemRole: 'guide' } : {}),
  description: contact.description, instructions: contact.instructions, color: contact.color, icon: contact.icon || 'auto', ...(contact.kind === 'agent' ? { avatar: contact.avatar === undefined ? (!contact.discovered && !contact.avatarDataUrl && !contact.avatarService && (!contact.icon || contact.icon === 'auto') ? defaultAgentAvatar(contact) : null) : contact.avatar } : {}), avatarAgent: contact.avatarAgent || (contact.binding?.type === 'local' ? contact.binding.localAgentId : null), version: contact.version });

/** Personal, single-owner address book. Discovery updates capability facts, never a user's identity. */
export class Messenger {
  constructor(store, options = {}) {
    this.store = store; this.options = options;
    this.workspaces = new AgentWorkspaces(store, options.workspaceOptions);
    if (!store.get('contact', SELF)) store.put('contact', { id: SELF, kind: 'human', name: '你', handle: 'you',
      description: currentDevice + '的使用者', instructions: '', color: 'blue', version: 1, availability: 'self', createdAt: now() });
  }

  sync(detected, { project = true } = {}) {
    for (const agent of detected.agents) {
      const contactId = `agent_${agent.id}`, previous = this.store.get('contact', contactId);
      const handle = agent.id.length <= 32 ? agent.id : `acp-${digest(agent.id).slice(0, 24)}`;
      const naming = discoveredContactName(previous, agent.name, agent.name, handle);
      this.putDiscovered({ id: contactId, kind: 'agent', name: agent.name, handle,
        description: currentDevice + '上的助手', instructions: '', color: agent.id === 'codex' ? 'blue' : 'violet',
        createdAt: now(), ...previous, ...naming, version: (previous?.version || 1) + (previous && previous.name !== naming.name ? 1 : 0), added: previous ? previous.added !== false : false, discovered: true, binding: { type: 'local', localAgentId: agent.id },
        availability: !agent.installed ? 'not_installed' : !agent.execution.supported ? 'unsupported' : agent.auth.status === 'configured' || agent.execution.protocol === 'acp' && agent.auth.status === 'unknown' ? 'ready' : 'login_required',
        localAuth: agent.auth.status, profile: agent.profile || null, quota: this.options.registry ? null : agent.quota || null, profileCheckedAt: detected.checkedAt || now(), availabilityReason: agent.execution.reason || '', providerName: agent.name });
    }
    // A partial observation may retire only the exact ACP launch it checked.
    const observedIds = new Set(detected.agents.map(agent => agent.id));
    const candidates = detected.connectionsOnly ? [] : detected.partial
      ? (detected.removedIds || []).map(id => this.store.get('contact', 'agent_' + id)).filter(Boolean)
      : this.store.list('contact');
    for (const contact of candidates) {
      const agentId = contact.binding?.type === 'local' ? contact.binding.localAgentId : null;
      if (contact.discovered && agentId?.startsWith('acp_') && !observedIds.has(agentId)) this.putDiscovered({
        ...contact, profile: null, quota: null, availability: 'not_installed', availabilityReason: t('serverchat.availability.acpNotFound'),
      });
    }
    if (detected.partial) return project ? this.contacts() : undefined;
    for (const connection of this.store.list('connection')) {
      const contactId = `connection_${connection.id}`, previous = this.store.get('contact', contactId);
      const handle = `remote-${connection.id.replace(/[^a-z0-9]/gi, '').slice(-12).toLowerCase()}`;
      const service = nativeSource(this.store, connection)?.service;
      const fallback = { grokbot: 'Grok Bot', muse: 'Muse', dots: 'ChatGPT Dots', cue: 'Cue', openclaw: 'OpenClaw', hermes: 'Hermes Agent' }[service] || (connection.type === 'mcp' ? '工具助手' : '个人助手');
      const naming = discoveredContactName(previous, connection.name, fallback, handle);
      this.putDiscovered({ id: contactId, kind: 'agent', name: connection.name, handle,
        description: connection.node ? `${connection.node.name} 上的助手` : connection.type === 'mcp' ? '已连接的工具助手' : '已连接的个人 Agent', instructions: '', color: 'teal',
        createdAt: now(), ...previous, ...naming, version: (previous?.version || 1) + (previous && previous.name !== naming.name ? 1 : 0), discovered: true,
        binding: { type: 'connection', connectionId: connection.id }, availability: 'ready', providerName: connection.name });
    }
    if (!detected.connectionsOnly) this.options.onSync?.(detected);
    return project ? this.contacts() : undefined;
  }

  putDiscovered(value) { const previous = this.store.get('contact', value.id); if (JSON.stringify(previous) !== JSON.stringify(value)) this.store.put('contact', value); }

  activityThreads() {
    return this.store.list('thread').filter(thread => thread.purpose !== 'matrix_dm_agent');
  }

  publicContact(contact, activityThreads) {
    if (['roomie', 'guide'].includes(contact.systemRole) && !contact.binding) return { ...contact, availability: 'configuration_required', providerName: t('serverchat.provider.setupGuide'), profile: null, execution: null, configurationError: '' };
    const binding = contact.binding;
    const connection = binding?.type === 'connection' ? this.store.get('connection', binding.connectionId) : null;
    const native = connection && nativeSource(this.store, connection);
    const chatBinding = connection?.type === 'mcp' ? contact.chatBackend : binding;
    const modelProfile = chatBinding?.type === 'local' && chatBinding.localAgentId === 'dsh' && chatBinding.modelProfileId
      ? this.store.get('dsh_profile', chatBinding.modelProfileId) : null;
    const base = modelProfile ? { availability: 'ready', providerName: modelProfile.model } : chatBinding?.type === 'local' ? this.store.get('contact', `agent_${chatBinding.localAgentId}`) : null;
    let execution = null, configurationError = '';
    const profile = base?.profile || (contact.discovered ? contact.profile : null);
    if (connection?.type === 'mcp' && !chatBinding) configurationError = t('serverchat.contact.mcpChatAssistantRequired');
    if (contact.kind === 'agent' && chatBinding?.type === 'local' && profile) { try { execution = resolveExecution(profile, contact.configuration || {}); } catch (error) { configurationError = error.message; } }
    const node = connection?.node ? this.store.get('remote_node', connection.node.id) : null;
    const observed = node?.agents.find(agent => agent.id === connection.node.agentId);
    const displayConfiguration = modelProfile ? { model: modelProfile.model, provider: modelProfile.provider } : execution || { ...profile?.defaults,
      ...(contact.configuration?.modelMode === 'fixed' ? { provider: contact.configuration.provider, model: contact.configuration.model } : {}),
      ...(contact.configuration?.thinking && contact.configuration.thinking !== 'follow' ? { thinking: contact.configuration.thinking } : {}) };
    const registry = this.options.registry;
    const observedLocal = registry?.current(chatBinding?.localAgentId);
    const localQuota = registry ? observedLocal?.quota : base?.quota || contact.quota;
    const agentOrigin = contact.kind !== 'agent' ? null : contact.externalGuest ? 'friend'
      : node ? 'remote-device' : chatBinding?.type === 'local' || native ? 'local' : connection ? 'service' : null;
    const agentInfo = chatBinding?.type === 'local'
      ? localAgentInfo(profile, displayConfiguration, localQuota, base?.profileCheckedAt || contact.profileCheckedAt)
      : publicAgentInfo(node ? observed?.agentInfo : connection?.agentInfo, { source: node ? t('serverchat.agentSource.nodeAssistant', { name: node.name }) : t('serverchat.agentSource.connectedService'), checkedAt: node?.lastSeenAt || connection?.checkedAt });
    const threads = activityThreads ?? this.activityThreads();
    const runs = threads.flatMap(thread => thread.runs).filter(run => run.contactId === contact.id);
    let presence = contact.kind !== 'agent' ? null : node ? { ...nodePresence(node), ...(observed?.activity || {}), deviceAccess: observed?.deviceAccess }
      : chatBinding?.type === 'local' ? { state: !configurationError && (base?.availability || contact.availability) === 'ready' ? 'online' : 'attention', deviceName: currentDevice,
        ...(configurationError ? { reason: configurationError } : {}),
        running: runs.filter(run => isProcessingRunStatus(run.status)).length, waiting: runs.filter(run => run.status === 'needs_input').length, lastSeenAt: null }
      : native ? { state: native.status === 'ready' ? 'online' : native.status === 'reconnecting' ? 'reconnecting' : native.status === 'starting' ? 'unknown' : 'attention',
        deviceName: currentDevice, reason: native.status === 'starting' ? t('serverchat.presence.connectingService') : native.status === 'ready' ? '' : t('serverchat.presence.serviceUnrestored'), lastSeenAt: null }
      : { state: connection ? this.options.a2aPresence?.(connection) || 'unknown' : 'offline', deviceName: '', lastSeenAt: null };
    const { localReplyCheck, localAuth, quota: _storedQuota, ...publicContact } = contact;
    if (registry && !observedLocal && chatBinding?.type === 'local' && presence) {
      if (presence.state === 'online') presence.state = 'unknown';
    } else if (contact.discovered && chatBinding?.type === 'local' && presence) {
      const fingerprint = digest(JSON.stringify(execution));
      const verified = localReplyCheck?.fingerprint === fingerprint ? localReplyCheck : null;
      // A failure changes readiness but does not erase the date of the last
      // successful reply. Never borrow evidence from a different execution.
      let success = verified?.failed ? verified.lastSuccessAt : verified?.testedAt;
      let last;
      for (const run of runs) {
        if (!run.finishedAt || run.localAgentId !== chatBinding.localAgentId ||
            !['completed', 'blocked', 'failed', 'unknown'].includes(run.status)) continue;
        const newer = run.finishedAt > (last?.finishedAt || verified?.testedAt || '');
        const replied = run.status === 'completed' && run.finishedAt > (success || '');
        if ((!newer && !replied) || digest(JSON.stringify(run.executionSnapshot ?? null)) !== fingerprint) continue;
        if (newer) last = run;
        if (replied) success = run.finishedAt;
      }
      if (success) publicContact.lastReplyAt = success;
      if (last ? last.status !== 'completed' : verified?.failed) presence.state = 'attention';
      else if (!verified && !last && presence.state === 'online') presence.state = 'unknown';
      if (!last && verified?.failed && verified.reason) {
        publicContact.replyIssue = t('localagents.check.' + verified.reason);
      }
      if (verified && !verified.failed && presence.state === 'online') publicContact.replyCheck = { testedAt: verified.testedAt, example: verified.example };
      // ACP can show an actual historical check without claiming a current login.
      if (localAuth === 'unknown' && presence.state === 'online') presence.state = 'unknown';
    }
    let remoteAvailability = null;
    if (node) {
      if (!observed) remoteAvailability = 'disconnected';
      else if (presence.state !== 'online') remoteAvailability = 'disconnected';
      else if (observed.availability === 'login_required') remoteAvailability = 'login_required';
      else if (observed.availability === 'not_installed') remoteAvailability = 'not_installed';
      else if (observed.availability !== 'configured') remoteAvailability = 'unsupported';
      if (remoteAvailability && presence.state === 'online') presence = { ...presence, state: 'attention', reason: !observed ? t('serverchat.presence.sourceStoppedSharing') : observed.availability === 'unsupported' ? (observed.deviceAccess === 'source' ? t('serverchat.presence.useFromSourceOrTrustedDevice') : t('serverchat.presence.sourceDeviceOnly')) : t('serverchat.presence.checkLoginOnSource') };
    }
    const avatarActivity = contact.kind === 'agent' ? agentAvatarActivity(runs,
      threads.flatMap(t => t.decisions.filter(d => d.runId ? runs.some(r => r.id === d.runId) : binding?.type === 'connection' && d.providerConnectionId === binding.connectionId && t.memberIds?.includes(contact.id))),
      node && presence.state === 'online' ? observed?.activity : undefined) : undefined;
    const shared = contact.discovered && observed?.appearance;
    let appearance = {};
    if (shared) {
      const { photo, ...visual } = shared;
      const cached = photo && this.store.get('remote_avatar', peerAvatarId(node.id, observed.id));
      const localStyle = contact.avatar || (contact.icon && contact.icon !== 'auto');
      appearance = { ...(localStyle ? {} : visual), followsDeviceAvatar: !localStyle,
        ...(cached ? { avatarDataUrl: cached.avatarDataUrl } : {}) };
    }
    const localCodexAccount = agentOrigin === 'local' && chatBinding?.localAgentId === 'codex' && agentInfo.provider === 'openai'
      && localQuota?.source === 'Codex 账户用量' ? { plan: localQuota.plan || null, historyAvailable: Boolean(localQuota.binding) } : null;
    const a2aCard = connection?.type === 'a2a' && connection.a2aCard;
    const taskTeamIdentity = contact.kind === 'agent' && binding ? digest(JSON.stringify([
      contact.id, contact.version, binding, execution, connection ? connectionIdentity(connection) : null,
    ])) : undefined;
    const card = contact.kind === 'agent' && binding?.type === 'local' && isSharedAgentHarness(binding.localAgentId) &&
      !contact.systemRole && !contact.externalGuest && !contact.groupLegacy && contact.added !== false
      ? { ...agentCardDetails(contact, binding.localAgentId), avatar: agentCardAvatar(contact) } : undefined;
    return { ...publicContact, ...appearance, ...(card && { card }), taskTeamIdentity, agentInfo, agentOrigin, localCodexAccount, avatarActivity, presence,
      ...(binding?.type === 'connection' ? { acceptsChatFiles: connection?.type === 'a2a' && !connection.node && !native } : {}),
      ...(a2aCard ? { a2aCard, ...(connection.avatarDataUrl ? { avatarDataUrl: connection.avatarDataUrl } : {}) } : {}), ...(native?.service ? { avatarService: native.service } : {}), ...(native?.avatarDataUrl ? { avatarDataUrl: native.avatarDataUrl } : {}), connectionType: connection?.type || null, profile, execution, configurationError, ...(contact.kind === 'human' ? { availability: contact.id === SELF ? 'self' : 'local_only' }
      : configurationError ? { availability: 'configuration_required', providerName: connection?.name || base?.providerName || '' }
      : chatBinding?.type === 'local' ? { availability: base?.availability || 'not_installed', providerName: connection?.name || base?.providerName || chatBinding.localAgentId }
        : { availability: remoteAvailability || (native && native.status !== 'ready' ? native.status === 'needs_login' ? 'login_required' : 'disconnected' : connection ? 'ready' : 'disconnected'), providerName: connection?.name || t('serverchat.provider.connectionRemoved') }) };
  }
  projectContacts(contacts) {
    // Keep this synchronous snapshot local to the request. A new refresh must see new approvals.
    if (!contacts.length) return [];
    const threads = this.activityThreads();
    return contacts.map(contact => this.publicContact(contact, threads));
  }

  contacts() {
    return this.projectContacts(this.store.list('contact')).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  }

  localAgentIds(body) {
    if (!Array.isArray(body.agentIds) || !body.agentIds.length || body.agentIds.length > 5
      || body.agentIds.some(value => typeof value !== 'string' || !/^[a-z][a-z0-9_-]{0,159}$/.test(value))) fail(t('serverchat.agents.selectChatCapable'));
    return [...new Set(body.agentIds)];
  }

  validateLocalAgents(agentIds, detected) {
    // Validate the entire fresh inventory before changing any relationship.
    for (const agentId of agentIds) {
      const agent = detected.agents.find(item => item.id === agentId);
      if (!agent?.installed || agent.execution?.supported !== true) fail(t('serverchat.agents.notInstalled'), 409, 'local_agent_unavailable');
    }
  }

  addLocalAgents(body, detected, checks = new Map()) {
    const agentIds = this.localAgentIds(body);
    this.validateLocalAgents(agentIds, detected);
    return agentIds.map(agentId => {
      const contact = this.store.require('contact', `agent_${agentId}`);
      const check = checks.get(agentId);
      if (contact.added === false && !check?.testedAt) fail(t('localagents.check.untested'), 409, 'local_check_required');
      if (contact.added === false || check) this.store.put('contact', { ...contact, added: true,
        addedAt: contact.addedAt || now(), ...(check && { localReplyCheck: check }) });
      return this.publicContact(this.store.require('contact', contact.id));
    });
  }

  saveContact(body, contactId) {
    if (!contactId && body.template === 'pile-in-bot') {
      // Explicitly supplied owner connection. Do not resolve the guide or read its workspace.
      if (body.binding?.type !== 'local' || body.binding.localAgentId !== 'dsh') fail('请选择已验证的模型连接');
      return this.store.transaction(() => {
        const agent = this.saveContact({ kind: 'agent', name: body.name, handle: body.handle,
          binding: body.binding, instructions: body.instructions ?? botIdentity });
        for (const file of botFiles) this.workspaces.save(agent.id, { ...file, expectedRevision: 0 });
        return agent;
      });
    }
    const previous = contactId ? this.store.require('contact', contactId) : null;
    if (previous?.systemRole === 'roomie') fail(t('serverchat.contacts.roomieEditBlocked'));
    if (contactId === SELF) fail(t('serverchat.contacts.selfEditBlocked'));
    if (previous && body.version !== previous.version) fail(t('serverchat.contacts.updated'), 409, 'version_conflict');
    const kind = body.kind ?? previous?.kind;
    if (!['agent', 'human'].includes(kind) || (previous && kind !== previous.kind)) fail(t('serverchat.contacts.kindFixed'));
    const name = text(body.name ?? previous?.name, 80), handle = text(body.handle ?? previous?.handle, 32).toLowerCase();
    if (!name) fail(t('serverchat.contacts.nameRequired'));
    if (!/^[a-z][a-z0-9_-]{1,31}$/.test(handle) || ['all', 'you', 'self'].includes(handle)) fail(t('serverchat.contacts.handleFormat'));
    if (this.store.list('contact').some(c => c.id !== contactId && c.handle === handle)) fail(t('serverchat.contacts.handleTaken'), 409, 'handle_taken');
    let binding = body.binding ?? previous?.binding ?? null;
    if (kind === 'agent') {
      if (binding?.type === 'local' && binding.localAgentId === 'dsh') {
        if (typeof binding.modelProfileId !== 'string' || !this.store.get('dsh_profile', binding.modelProfileId)) fail('请选择已验证的模型连接');
        binding = { type: 'local', localAgentId: 'dsh', modelProfileId: binding.modelProfileId };
      } else if (binding?.type === 'local') {
        if (!this.store.get('contact', `agent_${binding.localAgentId}`)) fail(t('serverchat.contacts.localAgentNotFound'));
        binding = { type: 'local', localAgentId: binding.localAgentId };
      } else if (binding?.type === 'connection') {
        this.store.require('connection', binding.connectionId);
        binding = { type: 'connection', connectionId: binding.connectionId };
      } else fail(t('serverchat.contacts.agentBackendRequired'));
      if (previous?.discovered && JSON.stringify(binding) !== JSON.stringify(previous.binding)) fail(t('serverchat.contacts.discoveredBindingLocked'));
    } else if (binding) fail(t('serverchat.contacts.humanCannotBindAgent'));
    const color = body.color ?? previous?.color ?? 'blue';
    if (!avatarChoices.palette.includes(color)) fail(t('serverchat.contacts.avatarColorRequired'));
    let configuration, previousConfiguration;
    try { configuration = validateConfiguration(body.configuration ?? previous?.configuration ?? {}); } catch (error) { fail(error.message); }
    try { previousConfiguration = validateConfiguration(previous?.configuration ?? {}); } catch { previousConfiguration = previous.configuration; }
    // A model may disappear between opening the picker and saving. Leave the
    // previous settings and version intact so the same editor can recover.
    if (previous?.discovered && binding?.type === 'local' && body.configuration !== undefined && previous.profile) {
      try { resolveExecution(previous.profile, configuration); }
      catch (error) { fail(error.message, 400, 'invalid_local_configuration'); }
    }
    const bindingChanged = previous?.kind === 'agent' && (!isDeepStrictEqual(previous.binding, binding) ||
      !isDeepStrictEqual(previousConfiguration, configuration));
    // A running turn may have handed control to a tool or be waiting for consent.
    // Keep its provider identity stable until both sides have settled.
    if (bindingChanged && previous.binding?.localAgentId === 'dsh' &&
        this.store.list('thread').some(thread => thread.runs.some(run => run.contactId === contactId &&
          (isActiveRunStatus(run.status) || run.cancelPending)))) {
      fail('这个 Agent 还有进行中的任务，请在完成或停止后更换模型。', 409, 'model_busy');
    }
    const toolConnection = binding?.type === 'connection' && this.store.require('connection', binding.connectionId).type === 'mcp';
    let chatBackend = body.chatBackend === undefined ? previous?.chatBackend || null : body.chatBackend;
    if (chatBackend) {
      if (!toolConnection || chatBackend.type !== 'local' || !isCliAgentId(chatBackend.localAgentId) || !this.store.get('contact', `agent_${chatBackend.localAgentId}`)) fail(t('serverchat.contacts.chatBackendRequired'));
      chatBackend = { type: 'local', localAgentId: chatBackend.localAgentId };
    }
    if (kind === 'agent' && binding?.type === 'connection' && !chatBackend && (configuration.modelMode !== 'follow' || configuration.thinking !== 'follow')) fail(t('serverchat.contacts.serviceManagedModel'));
    let federatedVisibility;
    if (body.federatedVisibility !== undefined) {
      if (kind !== 'agent' || binding?.type !== 'local' || !isSharedAgentHarness(binding.localAgentId) || previous?.systemRole ||
          previous?.externalGuest || previous?.groupLegacy || !['shareable', 'private'].includes(body.federatedVisibility)) fail(t('serverchat.contacts.visibilityOnlyLocal'));
      const changed = body.federatedVisibility !== (previous?.federatedVisibility ?? 'shareable');
      federatedVisibility = { federatedVisibility: body.federatedVisibility, federatedVisibilityVersion: (previous?.federatedVisibilityVersion ?? 1) + Number(changed) };
    }
    const icon = body.icon ?? previous?.icon ?? 'auto';
    if (!contactIcons.includes(icon)) fail(t('serverchat.contacts.iconRequired'));
    const savedId = contactId || id('contact');
    let avatar = previous?.avatar || null;
    if (body.avatar !== undefined) {
      if (kind !== 'agent' && body.avatar !== null) fail(t('serverchat.contacts.robotAvatarOnly'));
      try { avatar = body.avatar === null ? null : normalizeAgentAvatar(body.avatar); } catch { fail(t('serverrun.avatar.unsupportedAppearance')); }
    } else if (!previous && kind === 'agent') avatar = defaultAgentAvatar({ id: savedId, name, color });
    const contact = this.store.put('contact', { ...previous, id: savedId, kind, name, handle, nameSource: body.name !== undefined || !previous ? 'custom' : previous.nameSource,
      description: text(body.description ?? previous?.description, 300), instructions: kind === 'agent' ? text(body.instructions ?? previous?.instructions, 3000) : '',
      ...(federatedVisibility || {}), ...(bindingChanged ? { federatedBindingRevision: (previous.federatedBindingRevision ?? 0) + 1 } : {}),
      binding, color, icon, avatar, ...(kind === 'agent' ? { configuration, chatBackend: toolConnection ? chatBackend : null } : {}), version: (previous?.version || 0) + 1, createdAt: previous?.createdAt || now(), updatedAt: now() });
    if (previous && JSON.stringify(previous.binding) !== JSON.stringify(contact.binding)) for (const thread of this.store.list('thread').filter(item => item.memberIds?.includes(contact.id))) this.options.onGroupChanged?.(thread.id);
    return this.publicContact(contact);
  }

  createAgentFromTemplate({ name, localAgentId, files, origin, appearance, instructions, linkedBinding }) {
    return this.store.transaction(() => {
      const binding = linkedBinding ?? (localAgentId.startsWith('model_')
        ? { type: 'local', localAgentId: 'dsh', modelProfileId: localAgentId } : { type: 'local', localAgentId });
      const contact = this.saveContact({ kind: 'agent', name, handle: id('fork').slice(0, 29), binding, ...appearance, instructions,
        ...(isSharedAgentHarness(localAgentId) ? { federatedVisibility: 'private' } : {}) });
      if (origin) this.store.put('contact', { ...this.store.require('contact', contact.id), forkOrigin: origin });
      for (const { path, text } of files) this.workspaces.save(contact.id, { path, text, expectedRevision: 0 });
      return { contactId: contact.id, name: contact.name };
    });
  }

  members(values, thread) {
    if (!Array.isArray(values) || values.length < 1 || values.length > 30 || values.some(v => typeof v !== 'string')) fail(t('serverchat.group.memberCount'));
    const ids = [...new Set([SELF, ...values])];
    for (const memberId of ids) {
      // A missing historical ID can stay in its own roster. Never admit it as a new member.
      const existing = memberId !== SELF && thread?.memberIds.includes(memberId);
      const contact = existing ? this.store.get('contact', memberId) : this.store.require('contact', memberId);
      if (contact?.externalGuest && (!thread || contact.groupId !== thread.id)) fail(t('serverchat.group.guestScope'), 403, 'guest_scope');
    }
    if (ids.length < 2) fail(t('serverchat.group.needOtherContact'));
    return ids;
  }
  rosterContacts(thread, { actorId, publication, taskPlan } = {}) {
    // Keep historical IDs in the editor, never in new delivery or execution snapshots.
    const editableGroup = thread.kind === 'group' && !thread.purpose && !thread.taskTeam &&
      !thread.agentDirect && !thread.sharedAgent && !thread.federatedAgentScope && !taskPlan;
    return thread.memberIds.flatMap(memberId => {
      if (!editableGroup || memberId === SELF || memberId === actorId || this.options.groupSharing?.inScope(publication, memberId)) {
        return [this.store.require('contact', memberId)];
      }
      return this.store.get('contact', memberId) ?? [];
    });
  }
  senderPortrait(contactId, name) {
    const { id, kind, color, icon, avatar, avatarAgent, discovered } = identity(this.store.require('contact', contactId));
    return { id, name, kind, color, icon, avatar, avatarAgent, discovered };
  }

  createAgentDirect(fromContactId, toContactId) {
    const peers = [fromContactId, toContactId].sort();
    const title = peers.map(id => this.store.require('contact', id).name).join(' ↔ ');
    return this.createChat({ kind: 'group', title, memberIds: peers }, { agentDirect: { fromContactId, toContactId } });
  }

  createChat(body, { legacyRoomId, agentDirect } = {}) {
    if (body.allowSilence !== undefined && body.allowSilence !== null && typeof body.allowSilence !== 'boolean') fail(t('serverchat.settings.allowSilenceSwitch'));
    if (!['direct', 'group'].includes(body.kind)) fail(t('serverchat.group.kindRequired'));
    if (body.kind !== 'group' && body.groupAvatar !== undefined) fail(t('serverchat.group.avatarOnlyGroup'));
    const groupAvatar = body.kind === 'group' ? validateGroupAvatar(body.groupAvatar) : null;
    // A mixed group starts private. Invitees become members only after joining.
    const preparing = body.kind === 'group' && body.prepareInvites === true;
    const memberIds = preparing && Array.isArray(body.memberIds) && !body.memberIds.length
      ? [SELF] : this.members(body.memberIds);
    const legacyRoom = legacyRoomId ? this.store.get('play_room', legacyRoomId) : null;
    if (body.kind === 'group' && memberIds.length < 3 && !preparing && !(legacyRoom && !legacyRoom.threadId)) fail(t('serverchat.group.minMembers'), 400, 'group_min_members');
    if (body.kind === 'direct' && memberIds.length !== 2) fail(t('serverchat.group.directMembers'));
    if (body.kind === 'direct') {
      const peer = this.store.require('contact', memberIds.find(x => x !== SELF));
      if (peer.systemRole === 'roomie') {
        const original = this.store.list('thread').find(t => t.purpose === 'roomie');
        if (original) return original;
      }
      // Opening an empty DM does not prove the local assistant can answer.
      if (peer.added === false && peer.binding?.type !== 'local') this.store.put('contact', { ...peer, added: true, addedAt: now() });
      const existing = this.store.list('thread').find(t => !t.purpose && t.kind === 'direct' && t.memberIds.includes(memberIds.find(x => x !== SELF)));
      if (existing) return existing;
    }
    const title = body.kind === 'direct' ? this.store.require('contact', memberIds.find(x => x !== SELF)).name : text(body.title, 80);
    if (!title) fail(t('serverchat.group.nameRequired'));
    const thread = { id: id('thr'), kind: body.kind, title, memberIds, version: 1, ...(agentDirect && { agentDirect }), ...(body.kind === 'group' ? { groupAvatar } : {}),
      members: memberIds.map(contactId => ({ contactId, membershipId: id('membership'), visibleAfterMessageId: null })), responsePolicies: {}, allowSilence: body.allowSilence ?? null,
      status: 'completed', summary: '', createdAt: now(), updatedAt: now(), messages: [], runs: [], artifacts: [], decisions: [], events: [], memoryIds: [] };
    return this.store.put('thread', thread);
  }

  taskTeamPlan(source, body, { requireIdentity = true } = {}) {
    if (source.kind !== 'direct' || source.purpose || source.sharedAgent || !source.memberIds.includes(SELF)) {
      fail(t('serverchat.team.sourceDirect'), 409, 'task_team_source');
    }
    const title = text(body.title, 80), summary = text(body.text, 8000);
    if (!title || !summary || !Array.isArray(body.steps) || body.steps.length < 2 || body.steps.length > 4) {
      fail(t('serverchat.team.planFieldsRequired'), 400, 'invalid_task_team');
    }
    const steps = body.steps.map((step, index) => {
      if (!step || typeof step.contactId !== 'string' || Object.keys(step).some(key => !['contactId', 'instruction', 'sharePrevious', 'shareAttachments', 'expectedIdentity'].includes(key))
        || [step.sharePrevious, step.shareAttachments].some(value => value !== undefined && typeof value !== 'boolean')) {
        fail(t('serverchat.team.stepFieldsRequired'), 400, 'invalid_task_team');
      }
      const contact = this.publicContact(this.store.require('contact', step.contactId));
      const connection = contact.binding?.type === 'connection' && this.store.get('connection', contact.binding.connectionId);
      if (contact.kind !== 'agent' || contact.added === false || contact.externalGuest || contact.availability !== 'ready'
        || (contact.binding?.type !== 'local' && (connection?.type !== 'a2a' || nativeSource(this.store, connection)))) {
        fail(t('serverchat.team.agentUnavailable', { name: contact.name }), 409, 'task_team_agent_unavailable');
      }
      if (requireIdentity && (!contact.taskTeamIdentity || step.expectedIdentity !== contact.taskTeamIdentity)) {
        fail(t('serverchat.team.agentChanged', { name: contact.name }), 409, 'task_team_agent_changed');
      }
      const instruction = text(step.instruction, 2000);
      if (!instruction) fail(t('serverchat.team.stepInstructionRequired'), 400, 'invalid_task_team');
      return { contactIds: [contact.id], instruction, expectedIdentity: contact.taskTeamIdentity, sharePrevious: Boolean(connection && index && step.sharePrevious),
        shareAttachments: Boolean(connection && step.shareAttachments) };
    });
    const memberIds = [...new Set(steps.flatMap(step => step.contactIds))];
    if (memberIds.length < 2 || memberIds.length > 3) fail(t('serverchat.team.agentCount'), 400, 'invalid_task_team');
    const sourceMessage = body.sourceMessageId ? source.messages.find(message => message.id === body.sourceMessageId) : null;
    if (body.sourceMessageId && !sourceMessage) fail(t('serverchat.team.sourceMessageUnavailable'), 409, 'task_team_source');
    const ids = body.attachmentIds ?? [];
    if (!Array.isArray(ids) || ids.length > 5 || new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string')) {
      fail(t('serverchat.team.attachmentLimit'), 400, 'invalid_task_team');
    }
    const attachments = ids.map(id => {
      const attachment = sourceMessage?.role === 'user' && sourceMessage.attachments?.find(item => item.id === id);
      if (!attachment?.text || attachment.media) fail(t('serverchat.team.textAttachmentsOnly'), 400, 'invalid_task_team');
      return { name: attachment.name, text: attachment.text };
    });
    if (attachments.reduce((size, item) => size + Buffer.byteLength(item.text), 0) > 64 * 1024) {
      fail(t('serverchat.team.materialLimit'), 400, 'invalid_task_team');
    }
    return { title, summary, memberIds, attachments, steps, sourceMessageId: sourceMessage?.id ?? null };
  }

  createTaskTeam(source, body, origin) {
    const plan = this.taskTeamPlan(source, body);
    const thread = this.createChat({ kind: 'group', title: plan.title, memberIds: plan.memberIds });
    thread.responsePolicies = Object.fromEntries(plan.memberIds.map(id => [id, 'mention']));
    thread.taskTeam = { sourceThreadId: source.id, sourceMessageId: plan.sourceMessageId, runIds: [] };
    const queued = this.appendAcceptedMessage(thread, { text: plan.summary, attachments: plan.attachments },
      input => this.options.validateInput(input, thread.id), SELF, { taskPlan: { stages: plan.steps, total: plan.steps.length } });
    queued.taskTeam.runIds = queued.runs.map(run => run.id);
    if (origin) {
      const message = queued.messages[0];
      Object.assign(message, { ...(plan.memberIds.includes(origin.actorId) ? { role: 'assistant', contactId: origin.actorId } : {}), chatActionId: origin.id,
        originRunId: origin.sourceRunId, artifactReads: origin.artifactReads,
        chatToolReads: origin.reads.map(dep => ({ ...dep, shareActionId: origin.id })) });
    }
    return this.store.put('thread', queued);
  }

  acknowledgeTaskTeamStop(threadId, runId) {
    const thread = this.store.require('thread', threadId);
    const run = thread.runs.find(item => item.id === runId);
    if (!thread.taskTeam || thread.taskTeam.finishedAt || run?.mode !== 'connection' || (run.externalTaskId && run.phase !== 'reconcile') || !this.store.unresolved(run)) {
      fail(t('serverchat.team.noStopState'), 409, 'task_team_run_resolved');
    }
    Object.assign(run, { status: 'cancelled', stopUnconfirmed: false, requiresReconciliation: false, cancelPending: false, finishedAt: now(), ownerConfirmedRemoteStopAt: now(),
      error: '你确认原服务的任务已停止或不存在。' });
    this.store.event(thread, 'cancelled', run.error, { runId });
    this.store.refreshThread(thread);
    thread.updatedAt = now();
    return this.store.put('thread', thread);
  }

  retryTaskTeamStep(thread, run) {
    const error = t('serverchat.team.retryUnavailable');
    if (!thread.taskTeam.runIds?.includes(run.id) || run.mode !== 'connection' ||
        !run.groupTask || !this.isUnsentTeamStep(thread, run) || run.taskTeamBlock ||
        (run.taskTeamRetries ?? 0) >= 2 || this.store.groupTaskState(thread, run) !== 'ready') {
      fail(error, 409, 'task_team_retry_unavailable');
    }
    const contact = this.store.get('contact', run.contactId);
    const connection = this.store.get('connection', run.connectionId);
    const binding = this.store.get('message_identity', run.id);
    if (contact?.binding?.type !== 'connection' || contact.binding.connectionId !== run.connectionId ||
        contact.version !== run.contactSnapshot?.version || connection?.type !== 'a2a' || nativeSource(this.store, connection) ||
        !binding || Object.entries(connectionIdentity(connection)).some(([key, value]) => binding[key] !== value)) {
      fail(t('serverchat.team.identityChanged'), 409, 'approval_identity_changed');
    }
    const dependents = thread.taskTeam.runIds.map(id => thread.runs.find(item => item.id === id)).filter(next => {
      if (!next?.groupTask?.prerequisiteRunIds.includes(run.id) || !this.isUnsentTeamStep(thread, next)) return false;
      if (next.taskTeamBlock) return next.taskTeamBlock === 'missing_result';
      // Older snapshots stored a blocked step without a machine-readable cause.
      return !next.startedAt && next.error === groupTaskMissingResult;
    });
    this.queueTeamStep(thread, run, '继续原步骤。此前未发送，已完成的交付继续保留。');
    run.taskTeamRetries = (run.taskTeamRetries ?? 0) + 1;
    for (const next of dependents) {
      const state = this.store.groupTaskState(thread, next);
      if (state === 'waiting' || state === 'ready') this.queueTeamStep(thread, next, '原前置步骤已恢复，继续等待交付。');
    }
    this.store.refreshThread(thread);
    thread.updatedAt = now();
    return this.store.put('thread', thread);
  }

  isUnsentTeamStep(thread, run) {
    return run.status === 'blocked' && run.phase === 'prepare' && run.deliveryState === 'not_sent' &&
      run.actionState === 'not_started' && !run.dispatchMessageId && !run.externalTaskId && !run.remoteToolRound &&
      !run.requiresReconciliation && !run.stopUnconfirmed && !run.cancelPending &&
      !thread.decisions.some(decision => decision.runId === run.id) &&
      !thread.messages.some(message => message.runId === run.id && message.role === 'assistant') &&
      !thread.artifacts.some(artifact => artifact.runId === run.id);
  }

  queueTeamStep(thread, run, message) {
    run.status = 'queued';
    delete run.startedAt;
    delete run.finishedAt;
    delete run.error;
    delete run.progress;
    delete run.taskTeamBlock;
    this.store.event(thread, 'queued', message, { runId: run.id });
  }

  finishTaskTeam(threadId) {
    const thread = this.store.require('thread', threadId);
    if (!thread.taskTeam) fail(t('serverchat.team.notATeam'), 409, 'task_team_required');
    if (thread.taskTeam.finishedAt) return thread;
    if (thread.runs.some(blocksTaskTeamFinish) || thread.decisions.some(decision => decision.state === 'pending')) {
      fail(t('serverchat.team.pendingSteps'), 409, 'task_team_pending');
    }
    const source = this.store.require('thread', thread.taskTeam.sourceThreadId);
    const plan = taskPlanRunIds(thread);
    const completed = plan.length > 0 && plan.every(id => thread.runs.some(run => run.id === id && run.status === 'completed')
      && thread.messages.some(message => message.runId === id && message.artifactId && message.text.trim()));
    const result = thread.messages.findLast(message => message.artifactId && plan.includes(message.runId) && thread.runs.some(run => run.id === message.runId && run.status === 'completed'));
    const finishedAt = now();
    Object.assign(thread.taskTeam, { finishedAt, outcome: completed ? 'completed' : 'partial' });
    thread.updatedAt = finishedAt;
    thread.version++;
    source.messages.push({ id: id('msg'), role: 'assistant', text: completed ? `「${thread.title}」已完成` : `「${thread.title}」已结束，部分步骤未完成`,
      createdAt: finishedAt, attachments: [], recipientIds: [SELF], taskTeamReceipt: { threadId: thread.id, title: thread.title,
        messageId: result?.id ?? null, ...(result?.artifactId ? { artifactId: result.artifactId } : {}) } });
    source.updatedAt = finishedAt;
    this.store.put('thread', source);
    return this.store.put('thread', thread);
  }

  updateChat(threadId, body) {
    const thread = this.store.require('thread', threadId);
    if (thread.kind !== 'group' || agentPair(thread, this.store)) fail(t('serverchat.group.membersOnly'));
    if (thread.taskTeam?.finishedAt || (thread.taskTeam && body.memberIds && !isDeepStrictEqual(this.members(body.memberIds, thread).sort(), [...thread.memberIds].sort()))) {
      fail(t('serverchat.team.membersLocked'), 409, 'task_team_scope');
    }
    if (body.version !== thread.version) fail(t('serverchat.group.updated'), 409, 'version_conflict');
    const memberIds = body.memberIds === undefined ? thread.memberIds : this.members(body.memberIds, thread);
    // Ordinary accepted replies retain snapshots; artifact grants are rechecked below.
    const members = memberIds.flatMap(contactId => {
      const prior = thread.members.find(member => member.contactId === contactId);
      if (prior) return [prior];
      if (thread.memberIds.includes(contactId) && !this.store.get('contact', contactId)) return [];
      return [{ contactId, membershipId: id('membership'), visibleAfterMessageId: thread.messages.at(-1)?.id || null }];
    });
    const responsePolicies = { ...thread.responsePolicies };
    // Keep established preferences for known Agents when they leave and rejoin.
    for (const prior of thread.memberIds) {
      if (!memberIds.includes(prior) && !this.store.get('contact', prior)) delete responsePolicies[prior];
    }
    if (body.responsePolicies !== undefined) {
      if (!body.responsePolicies || typeof body.responsePolicies !== 'object' || Array.isArray(body.responsePolicies)) fail(t('serverchat.group.responsePoliciesObject'));
      for (const [contactId, policy] of Object.entries(body.responsePolicies)) {
        if (!memberIds.includes(contactId) || !policies.includes(policy)) fail(t('serverchat.group.responsePoliciesScope'));
        const contact = this.store.get('contact', contactId);
        if (!contact && responsePolicies[contactId] === policy) continue;
        if (contact?.kind !== 'agent') fail(t('serverchat.group.responsePoliciesScope'));
        responsePolicies[contactId] = policy;
      }
    }
    if (body.allowSilence !== undefined && body.allowSilence !== null && typeof body.allowSilence !== 'boolean') fail(t('serverchat.settings.allowSilenceSwitch'));
    const allowSilence = body.allowSilence === undefined ? thread.allowSilence ?? null : body.allowSilence;
    const groupAvatar = body.groupAvatar === undefined ? thread.groupAvatar ?? null : validateGroupAvatar(body.groupAvatar);
    const title = body.title === undefined ? thread.title : text(body.title, 80);
    if (!title) fail(t('serverchat.group.nameRequired'));
    for (const member of members) {
      if (thread.memberIds.includes(member.contactId) || member.contactId === SELF) continue;
      (thread.joins ??= []).push({ id: member.membershipId, name: this.store.require('contact', member.contactId).name,
        contactId: member.contactId, createdAt: Date.now(), afterId: thread.messages.at(-1)?.id ?? null });
    }
    Object.assign(thread, { title, memberIds, members, responsePolicies, allowSilence, groupAvatar, version: thread.version + 1, updatedAt: now() });
    this.store.refreshThread(thread);
    const saved = this.store.put('thread', thread);
    this.options.onGroupChanged?.(threadId);
    return saved;
  }

  appendMessage(thread, body, validateInput, actorId = SELF, acceptedOptions = {}) {
    return this.store.transaction(() => this.appendAcceptedMessage(thread, body, validateInput, actorId, acceptedOptions));
  }

  retryMessageRun(thread, run, workingProject = run.workingProject) {
    const message = thread.messages.find(item => item.id === run.messageId);
    if (!message) fail(t('serverchat.message.sourceMissing'), 404, 'not_found');
    const retry = this.store.appendRun(thread, { ...message, mode: run.mode, localAgentId: run.localAgentId || 'codex',
      connectionId: run.connectionId, action: run.action, memoryIds: run.memoryIds, reuseMessageId: message.id, executionSnapshot: run.executionSnapshot,
      workingProject, managedOnce: run.managedOnce || (run.workingProject && workingProject === null), contactId: run.contactId, contactSnapshot: run.contactSnapshot, participantSnapshot: run.participantSnapshot,
      conversationSnapshot: run.conversationSnapshot, visibleAfterMessageId: run.visibleAfterMessageId, responsePolicy: run.responsePolicy,
      imPolicy: run.imPolicy, participantMemberships: run.participantMemberships, connectionIdentityId: run.id });
    if (run.artifactHandoff) retry.artifactHandoff = run.artifactHandoff;
    this.workspaces.copySnapshot(thread, run, retry);
    return retry;
  }

  appendWorkspaceRun(agentId, trigger, validateInput) {
    const contact = this.publicContact(this.workspaces.ownerAgent(agentId));
    if (!isCliAgentId(contact.binding.localAgentId) || contact.execution?.runtime?.protocol === 'acp') {
      fail(t('serverchat.workspace.lifecycleUnsupported'), 409, 'workspace_lifecycle_unsupported');
    }
    const thread = this.createChat({ kind: 'direct', memberIds: [agentId] });
    const text = trigger.kind === 'bootstrap' ? '执行这位 Agent 的首次初始化清单，并在私聊报告结果。' : '执行这位 Agent 的心跳清单，并在私聊报告结果。';
    const accepted = this.appendMessage(thread, { text }, validateInput, SELF, { workspaceTrigger: trigger });
    return { threadId: accepted.id, runId: accepted.runs.at(-1).id };
  }

  appendAcceptedMessage(thread, body, validateInput, actorId, { workspaceTrigger, goalSchedule, taskPlan, workingProject, managedOnce, ownerArtifactHandoff,
    deferredExecutionKey, resumeMessageId, scoutHistory, accountGroupReply }) {
    if (thread.taskTeam?.finishedAt) fail(t('serverchat.task.finished'), 409, 'task_team_finished');
    if (thread.purpose === 'roomie') fail(t('serverchat.config.openFromGuide'), 409, 'roomie_route');
    if (!thread.memberIds.includes(actorId)) fail(t('serverchat.group.notAMember'), 403, 'membership_required');
    if (resumeMessageId && !thread.messages.some(message => message.id === resumeMessageId &&
        message.role === 'user' && message.contactId === actorId && message.ownedWorkspaceExecution === 'pending')) {
      fail(t('serverchat.message.pendingMissing'), 404, 'not_found');
    }
    let artifactHandoff;
    if (Object.hasOwn(body, 'artifactHandoff')) {
      if (!ownerArtifactHandoff || actorId !== SELF || workspaceTrigger || goalSchedule || taskPlan || workingProject) {
        fail(t('serverchat.artifact.fromOwnChat'), 403, 'artifact_share_scope');
      }
      artifactHandoff = this.options.prepareArtifactHandoff(thread, body.artifactHandoff);
    }
    const publication = this.options.groupSharing?.prepareMessage(thread, body, actorId);
    const basic = validateInput({ ...body, mode: 'local', localAgentId: 'codex', action: undefined });
    if (isTormieNoteCommand(basic.text)) {
      const peerId = thread.memberIds.find(memberId => memberId !== SELF);
      const contact = peerId && this.store.get('contact', peerId);
      const connection = contact?.binding?.type === 'connection' && this.store.get('connection', contact.binding.connectionId);
      if (actorId !== SELF || !tormieOwnerChat(thread) || !hasTormieNoteActions(connection)) {
        fail(t('serverchat.tormie.authorizedChatOnly'), 409, 'tormie_note_action_scope');
      }
      if (!parseTormieNoteCommand(basic.text)) {
        fail(t('serverchat.tormie.commandFormat'), 400, 'tormie_note_action_command');
      }
      if (basic.attachments.length || body.replyTo || body.workspaceFiles?.length) {
        fail(t('serverchat.tormie.bodyOnly'), 400, 'tormie_note_action_material');
      }
    }
    const explicitReply = body.replyTo ? thread.messages.find(m => m.id === body.replyTo) : null;
    if (body.replyTo && !explicitReply) fail(t('serverchat.message.replyGone'));
    // Only the trusted account adapter supplies this option. Quoted handles
    // belong to the earlier turn, including @all and other Agents' names.
    const addressedText = accountGroupReply ?? basic.text;
    const mentions = mentionedHandles(addressedText);
    const participants = this.rosterContacts(thread, { actorId, publication, taskPlan });
    const recipientIds = participants.map(member => member.id);
    const agents = participants.filter(member => member.id !== SELF)
      .map(member => this.publicContact(member))
      .filter(contact => contact.kind === 'agent' && (!this.options.groupSharing || this.options.groupSharing.agentAllowed(thread, contact.id)));
    const personalGroup = thread.kind === 'group' && !thread.purpose && !publication && actorId === SELF;
    const plan = taskPlan || (!artifactHandoff && personalGroup && !explicitReply ? explicitGroupPlan(basic.text, agents) : null);
    if (plan?.error) fail(plan.error, 400, 'invalid_group_task');
    const reply = explicitReply || (personalGroup && !mentions.size && !plan ? followupGroupReply(basic.text, thread, agents) : null);
    const focus = personalGroup && !plan ? (directGroupRecipient(addressedText, mentions, agents) ||
      (!mentions.size && reply?.role === 'assistant' ? agents.find(contact => contact.id === reply.contactId) : null)) : null;
    const targets = agents.filter(contact => {
      if (artifactHandoff) return contact.id === artifactHandoff.agentId;
      if (thread.kind === 'direct') return true;
      const policy = thread.responsePolicies[contact.id] || 'auto';
      if (focus) return policy !== 'manual' && contact.id === focus.id;
      return policy !== 'manual' && (policy === 'auto' || policy === 'always' || mentions.has('all') || mentions.has(contact.handle) || reply?.contactId === contact.id);
    });
    if (artifactHandoff && targets.length !== 1) fail(t('serverchat.artifact.agentChanged'), 409, 'handoff_agent_changed');
    const assignments = plan ? plan.stages.flatMap(({ contactIds, instruction, sharePrevious, shareAttachments }, stage) =>
      contactIds.map(contactId => ({ contact: agents.find(agent => agent.id === contactId), instruction, stage, sharePrevious, shareAttachments }))) : targets.map(contact => ({ contact }));
    const skippedContacts = [];
    const inputs = (deferredExecutionKey ? [] : assignments).flatMap(({ contact, instruction, stage, sharePrevious, shareAttachments }, index) => {
      if (plan && ((!taskPlan && contact.binding.type !== 'local') || thread.responsePolicies[contact.id] === 'manual')) {
        fail(t('serverchat.group.localPartnerRequired', { name: contact.name }), 409, 'group_task_unavailable');
      }
      const uncertain = thread.runs.some(run => run.contactId === contact.id && (this.store.unresolved(run) || run.requiresReconciliation));
      if (contact.availability !== 'ready' || uncertain) {
        const reason = uncertain ? t('serverchat.run.resultUnverified') : contact.configurationError || contact.availabilityReason || t('serverchat.run.connectionUnavailable');
        if (artifactHandoff || plan || thread.kind === 'direct' || mentions.has(contact.handle) || reply?.contactId === contact.id) fail(t('serverchat.agent.cannotReply', { name: contact.name, reason }), 409, 'agent_unavailable');
        skippedContacts.push({ id: contact.id, name: contact.name, reason });
        return [];
      }
      const binding = contact.binding;
      if (binding.type !== 'local' && basic.attachments.length) {
        const connection = this.store.require('connection', binding.connectionId);
        if (basic.attachments.some(attachment => attachment.media) &&
            (connection.type !== 'a2a' || connection.node || nativeSource(this.store, connection))) {
          fail(t('serverchat.attachment.textOnly', { name: contact.name }), 409, 'attachment_provider_unsupported');
        }
        if (connection.type === 'a2a' && actorId === SELF && thread.kind === 'direct' &&
            !thread.purpose && !thread.sharedAgent && !thread.federatedAgentScope && !thread.taskTeam) {
          const sources = basic.attachments.filter(attachment => !attachment.media);
          const sizes = sources.map(source => Buffer.byteLength(source.text));
          if (sizes.some(size => size > remoteMaterialLimit) ||
              sizes.reduce((total, size) => total + size, 0) > remoteMaterialsLimit ||
              Buffer.byteLength(JSON.stringify(sources)) > remoteMaterialsJSONLimit) {
            fail(t('serverchat.attachment.remoteMaterialLimit'), 413, 'remote_project_material_limit');
          }
        }
      }
      const input = validateInput({ ...body, mode: binding.type === 'local' ? 'codex' : 'connection',
        localAgentId: binding.localAgentId || contact.chatBackend?.localAgentId || 'codex', connectionId: binding.connectionId, action: undefined });
      const deviceRequest = thread.purpose === 'device_request';
      const contactSnapshot = identity(contact);
      if (binding.localAgentId === 'dsh') contactSnapshot.modelProfileId = binding.modelProfileId;
      if (thread.kind === 'direct' && !thread.purpose && !thread.sharedAgent && !publication && actorId === SELF &&
          binding.type === 'local' && !contact.systemRole) {
        const soul = this.workspaces.soulForRun(contact.id);
        // Owner chat receives the document as workspace context. Goal runs get only the persona.
        if (soul) contactSnapshot.instructions = goalSchedule ? soul : '';
      }
      const prepared = { ...input, resourceLinksSnapshot: deviceRequest ? [] : (thread.resourceLinkIds || (thread.kind === 'direct' ? contact.resourceLinkIds : []) || []).slice(0,20).map(id => this.store.get('workspace_link', id)).filter(Boolean).map(({ id, label, url }) => ({ id, label, url })), ...(contact.execution ? { executionSnapshot: structuredClone(contact.execution) } : {}), contactId: contact.id, contactSnapshot,
        ...(workingProject ? { workingProject } : {}),
        ...(managedOnce && { managedOnce: true }),
        ...((!managedOnce && !workingProject && isScopedToolAgent(input.localAgentId) && binding.type === 'local' && !deviceRequest && !publication && !workspaceTrigger && !goalSchedule && (thread.projectGrant || (thread.kind === 'direct' && contact.projectGrant))) ? { projectSnapshot: structuredClone(thread.projectGrant || contact.projectGrant) } : {}),
        imPolicy: { allowSilence: !artifactHandoff && !plan && (thread.responsePolicies[contact.id] !== 'always') && (thread.allowSilence ?? imSettings(this.store).allowSilence), allowReactions: !artifactHandoff && !plan },
        ...(plan ? { groupStage: stage, groupTask: { instruction, step: index + 1, total: plan.total,
          ...(taskPlan ? { sharePrevious, shareAttachments } : {}) }, preservePending: true } : {}),
        participantMemberships: structuredClone(thread.members.filter(m => recipientIds.includes(m.contactId))),
        participantSnapshot: participants.map(member => { const { instructions: _instructions, ...peer } = identity(member); return peer; }),
        conversationSnapshot: { kind: thread.kind, title: thread.title, version: thread.version,
          ...(agentPair(thread, this.store) && { agentDirect: { ownerVisible: true, fixedMembership: true } }),
          ...(!deviceRequest && thread.kind === 'direct' && contact.systemRole === 'guide' ? { guide: this.options.guideContext?.(),
            ...(scoutHistory?.length && { accountHistory: [...scoutHistory].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)) }) } : {}),
          attention: { addressedContactIds: participants.filter(member => member.kind === 'agent' &&
            (artifactHandoff || plan ? member.id === contact.id : mentions.has('all') || mentions.has(member.handle))
          ).map(member => member.id), replyToContactId: reply?.contactId || null,
          explicitlyAddressed: Boolean(artifactHandoff || plan) || thread.kind === 'direct' || mentions.has('all') || mentions.has(contact.handle) || reply?.contactId === contact.id } },
        visibleAfterMessageId: thread.members.find(m => m.contactId === contact.id)?.visibleAfterMessageId || null,
        responsePolicy: thread.kind === 'direct' ? 'direct' : thread.responsePolicies[contact.id] || 'auto' };
      return [this.options.groupSharing?.prepareRun(thread, prepared, body, actorId) || prepared];
    });
    if (resumeMessageId && !inputs.length) fail(t('serverchat.message.cannotResume'), 409, 'agent_unavailable');
    this.options.groupSharing?.validateDispatch(thread, inputs);
    let messageId = resumeMessageId;
    const stageRuns = new Map();
    for (const { groupStage, ...input } of inputs) {
      if (input.groupTask) input.groupTask.prerequisiteRunIds = Array.from({ length: groupStage }, (_, stage) => stageRuns.get(stage)).flat();
      const run = this.store.appendRun(thread, { ...input, ...(messageId ? { reuseMessageId: messageId } : {}) });
      if (artifactHandoff) run.artifactHandoff = artifactHandoff;
      if (workspaceTrigger) run.workspaceTrigger = { kind: workspaceTrigger.kind, version: workspaceTrigger.version };
      if (!goalSchedule) this.workspaces.capture(thread, run, actorId, body.workspaceFiles, publication, workspaceTrigger?.identity);
      messageId = run.messageId;
      if (input.groupTask) stageRuns.set(groupStage, [...(stageRuns.get(groupStage) || []), run.id]);
    }
    if (!inputs.length) {
      messageId = id('msg');
      thread.messages.push({ id: messageId, role: 'user', text: basic.text, attachments: basic.attachments.map(a => ({ ...a, id: id('att'), size: a.media?.size ?? Buffer.byteLength(a.text) })), createdAt: now(),
        ...(deferredExecutionKey && { ownedWorkspaceExecution: 'pending', ownedWorkspaceExecutionKey: deferredExecutionKey }) });
    }
    const message = thread.messages.find(m => m.id === messageId);
    if (actorId === SELF && basic.attachments.some(item => item.media?.kind === 'audio')) message.speechLocale = activeServerLocale();
    Object.assign(message, { contactId: actorId, recipientIds, replyTo: reply?.id || null, ...(publication ? { groupShareId: publication.id } : {}), ...(skippedContacts.length ? { skippedContacts } : {}), deliveryState: publication ? 'saved' : participants.some(member => member.id !== SELF && member.kind === 'human') ? 'local_only' : 'saved' });
    if (workspaceTrigger) Object.assign(message, { role: 'system', contactId: null, trigger: `agent_workspace_${workspaceTrigger.kind}` });
    this.options.groupSharing?.acceptedMessage(publication, inputs.length);
    if (!inputs.length) thread.summary = basic.text.slice(0, 120);
    thread.updatedAt = now();
    return this.store.put('thread', thread);
  }

  settings() { return imSettings(this.store); }
  saveSettings(body) {
    const previous = this.settings();
    if (body.version !== previous.version) fail(t('serverchat.settings.updated'), 409, 'version_conflict');
    if (typeof body.allowSilence !== 'boolean') fail(t('serverchat.settings.allowSilenceToggle'));
    return this.store.put('setting', { id: 'im', version: previous.version + 1, allowSilence: body.allowSilence, updatedAt: now() });
  }
  pinMessage(threadId, body) {
    const thread = this.store.require('thread', threadId);
    if (thread.kind !== 'group' || !thread.memberIds?.includes(SELF)) fail(t('serverchat.group.pinOnly'), 403, 'membership_required');
    if (typeof body.pinned !== 'boolean') fail(t('serverchat.group.pinChoice'));
    const message = thread.messages.find(item => item.id === body.messageId && item.role !== 'system');
    if (!message) fail(t('serverchat.message.chatMessageMissing'), 404, 'not_found');
    const previous = thread.pinnedMessageIds || [];
    if (previous.includes(message.id) === body.pinned) return { pinnedMessageIds: previous };
    if (body.pinned && previous.length >= 50) fail(t('serverchat.group.pinLimit'), 409, 'pin_limit');
    thread.pinnedMessageIds = body.pinned ? [message.id, ...previous] : previous.filter(id => id !== message.id);
    this.store.put('thread', thread);
    return { pinnedMessageIds: thread.pinnedMessageIds };
  }

  react(threadId, body) {
    const thread = this.store.require('thread', threadId);
    if (!thread.kind || !REACTIONS.includes(body.emoji) || typeof body.active !== 'boolean') fail(t('serverchat.message.reactionChoice'));
    const message = thread.messages.find(item => item.id === body.messageId && item.role !== 'system');
    if (!message) fail(t('serverchat.message.chatMessageMissing'), 404, 'not_found');
    if (body.active) addReaction(message, { emoji: body.emoji, contactId: SELF, contactSnapshot: identity(this.store.require('contact', SELF)), createdAt: now(), recipientIds: [...thread.memberIds] });
    else message.reactions = (message.reactions || []).filter(reaction => reaction.contactId !== SELF || reaction.emoji !== body.emoji);
    thread.updatedAt = now(); return this.store.put('thread', thread);
  }

  approvals() {
    return this.store.list('thread').flatMap(thread => thread.decisions.map(decision => {
      const run = thread.runs.find(r => r.id === decision.runId);
      const connectionId = decision.providerConnectionId || run?.connectionId;
      const connection = connectionId ? this.store.get('connection', connectionId) : null;
      const native = connectionId ? this.store.get('native_approval_source', connectionId) : null;
      const linkedContact = decision.providerConnectionId ? this.store.get('contact', `connection_${decision.providerConnectionId}`) : null;
      const federatedCallId = run && this.store.get('mcp_request', run.id)?.federatedCallId;
      const federatedJob = federatedCallId && this.store.get('federated_call_job', federatedCallId);
      const matrixOrigin = federatedJob && this.store.get('agent_call_request', federatedJob.requestKey)?.scope;
      const localName = run?.localAgentId ? ({ ...KNOWN_CLI_AGENT_NAMES, acp_gemini: 'Gemini CLI', 'acp_antigravity-acp': 'Google Antigravity' }[run.localAgentId] || run.localAgentId) : null;
      // A label the client must not read as a name: this source could not be confirmed.
      const unverified = !native && !connection && (run?.mode === 'connection' || Boolean(decision.providerConnectionId) || !localName);
      const source = {
        label: native ? 'Grok Bot' : connection ? connection.type === 'mcp' ? t('serverchat.approval.sourceMcpTool') : t('serverchat.approval.sourceRemoteAgent') : unverified ? t('serverchat.approval.sourceUnverified') : localName,
        unverified,
        name: connection?.name || decision.identity?.label || null,
        connectionId: connectionId || null,
        botId: native?.instanceId || null,
        requestText: thread.messages.find(message => message.id === run?.messageId && message.role === 'user')?.text || null,
        threadKind: matrixOrigin ? matrixOrigin.group ? 'group' : 'direct' : thread.kind || 'task',
        ...(matrixOrigin ? { matrix: { roomId: matrixOrigin.roomId, requesterMxid: matrixOrigin.callerMxid } } : {}),
      };
      return { ...decision, threadId: thread.id, threadTitle: thread.title, contact: run?.contactSnapshot || (linkedContact ? this.publicContact(linkedContact) : null), source };
    })).sort((a, b) => (a.state === 'pending' ? 0 : 1) - (b.state === 'pending' ? 0 : 1) || String(b.createdAt).localeCompare(String(a.createdAt)));
  }
}
