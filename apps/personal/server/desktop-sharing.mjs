import { publicAgentInfo } from './agent-info.mjs';
import http from 'node:http';
import { hostname } from 'node:os';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { APIError, connectionIdentity, digest, id, now } from './store.mjs';
import { isTailnetIP, tailnetAddresses } from './device-network.mjs';
import { nativeSource } from './native-services.mjs';
import { contactPhoto, sharedAppearance } from './peer-avatars.mjs';
import { t, withRequestLocale } from './i18n.mjs';
import { isLiveRunStatus, isOpenRunStatus, isProcessingRunStatus } from './run-phase.mjs';
import { isCliAgentId } from './local-agent-ids.mjs';

const opaque = /^[A-Za-z0-9_-]{1,160}$/;
const fail = (status, code, message) => { throw new APIError(status, code, message); };
const matchesToken = (hash, expected) => timingSafeEqual(Buffer.from(hash), Buffer.from(expected || digest('')));

function dispatchContext(parts) {
  const content = parts.map(part => part.text).join('\n\n');
  let payload;
  if (parts.length === 1) {
    try { payload = JSON.parse(content); } catch { /* Direct A2A callers can use a plain text part. */ }
  }
  if (typeof payload?.request !== 'string' || !payload.request.trim()) return { request: content, content: '' };
  // Older receivers can send a fresh ID when interpreting a result as an A2A tool round.
  if (payload.agentroomTools && (payload.toolResults?.length || payload.omittedToolResults > 0)) {
    fail(409, 'device_tool_round_unsupported', t('serverrun.run.deviceToolRoundUnsupported'));
  }
  const messages = payload.context?.messages;
  const references = Array.isArray(messages) && messages.length ? { messages } : { sources: payload.sources };
  return { request: payload.request, content: JSON.stringify(references), legacyToolRounds: Boolean(payload.agentroomTools) };
}

function legacyDeviceReply(text) {
  try {
    const result = JSON.parse(text);
    if (result?.action === 'tool_call') return ['```json', JSON.stringify(result, null, 2), '```'].join('\n');
  } catch { /* Forward ordinary Markdown unchanged. */ }
  return text;
}

/** A narrow device protocol. The personal HTTP API is never network-exposed. */
export class DesktopSharing {
  constructor(store, messenger, { refresh, validateInput, kick, notify, addresses = tailnetAddresses, port = 18750 }) {
    Object.assign(this, { store, messenger, refresh, validateInput, kick, notify, addresses, port });
    this.identity = store.get('setting', 'sharing-identity') || store.put('setting', { id: 'sharing-identity', nodeId: id('node') });
    this.server = null; this.closed = false; this.error = ''; this.operation = Promise.resolve();
  }
  config() { return this.store.get('setting', 'device-sharing'); }
  url(config) { return this.server?.listening && config ? `http://${config.host}:${this.server.address().port}` : null; }
  shareable(contact) {
    return contact?.kind === 'agent' && !contact.externalGuest && !contact.groupLegacy && contact.binding &&
      !(contact.binding.type === 'connection' && this.store.get('connection', contact.binding.connectionId)?.node);
  }
  contacts() {
    return this.messenger.contacts().filter(contact => this.shareable(contact));
  }
  refreshContacts() {
    this.pendingRefresh ||= Promise.resolve().then(() => this.refresh()).finally(() => { this.pendingRefresh = null; });
    return this.pendingRefresh;
  }
  async refreshForDirectory() {
    const timeout = new AbortController();
    try {
      await Promise.race([this.refreshContacts().catch(() => {}), delay(1000, undefined, { signal: timeout.signal, ref: false })]);
    } finally { timeout.abort(); }
  }
  access(contact, trusted) {
    const binding = contact.binding;
    if (binding.type === 'local') {
      if (trusted) return 'tools';
      return isCliAgentId(binding.localAgentId) && contact.execution?.runtime?.protocol !== 'acp' ? 'chat' : 'source';
    }
    const connection = this.store.get('connection', binding.connectionId);
    return trusted && connection && (connection.type === 'a2a' || connection.type === 'mcp' && contact.chatBackend) ? 'tools' : 'source';
  }
  nativeDirect(contact) {
    if (!contact?.discovered || contact.binding?.type !== 'connection') return false;
    const connection = this.store.get('connection', contact.binding.connectionId);
    return Boolean(connection && nativeSource(this.store, connection));
  }
  shareIdentity(contact) {
    if (!this.shareable(contact) || this.access(contact, true) !== 'tools') return undefined;
    const binding = contact.binding;
    if (binding.type === 'local') return digest(JSON.stringify(binding));
    const connection = this.store.get('connection', binding.connectionId);
    // Native connectors reuse the owner's provider conversation. A device
    // invite has no authority over messages from that prior session.
    if (!connection || nativeSource(this.store, connection)) return undefined;
    return digest(JSON.stringify([binding, connection.type, connectionIdentity(connection), contact.chatBackend || null]));
  }
  scopeFor(grant, contact) {
    if (!grant || !contact) return undefined;
    const scope = grant.scopes.find(scope => scope.contactId === contact.id);
    return scope?.identity === this.shareIdentity(contact) ? scope : undefined;
  }
  sharedWorkParent(thread, run) {
    if (!run.collaboration || run.mode !== 'codex') return undefined;
    const work = this.store.get('collaboration', run.collaboration.workId);
    if (work?.threadId !== thread.id || work.messageId !== run.messageId) return undefined;
    const step = work.steps.find(item => item.id === run.collaboration.stepId && item.contactId === run.contactId);
    if (!step?.runIds.includes(run.id)) return undefined;
    return thread.runs.find(item => item.messageId === work.messageId && item.contactId === run.contactId &&
      item.mode === run.mode && item.localAgentId === run.localAgentId && item.deviceToolGrant?.grantId);
  }
  sharedToolParent(thread, run) {
    const request = this.store.get('mcp_request', run.id);
    if (request?.threadId !== thread.id || request.contactId !== run.contactId) return undefined;
    const parent = thread.runs.find(item => item.id === request.parentRunId && item.contactId === run.contactId);
    return parent && (parent.deviceToolGrant?.grantId || this.sharedWorkParent(thread, parent)) ? parent : undefined;
  }
  assertRun(thread, run) {
    if (thread.purpose !== 'device_request') return undefined;
    if (thread.sharedAgent && !run.deviceToolGrant) {
      const parent = this.sharedWorkParent(thread, run) || this.sharedToolParent(thread, run);
      if (parent) return this.assertRun(thread, parent);
      fail(403, 'device_tools_required', t('serverconnect.sharing.toolsRequired'));
    }
    if (!run.deviceToolGrant) {
      if (run.mode === 'codex' && isCliAgentId(run.localAgentId) && run.executionSnapshot?.runtime?.protocol !== 'acp') return 'chat';
      fail(403, 'device_tools_required', t('serverconnect.sharing.toolsRequired'));
    }
    const config = this.config(), grant = run.deviceToolGrant;
    const contact = this.store.get('contact', run.contactId);
    const binding = contact?.binding;
    const sameBinding = binding?.type === 'local' ? run.mode === 'codex' && binding.localAgentId === run.localAgentId
      : binding?.type === 'connection' && run.mode === 'connection' && binding.connectionId === run.connectionId &&
        !this.store.get('connection', binding.connectionId)?.node;
    if (grant.grantId) {
      const invitation = this.store.get('device_share_grant', grant.grantId);
      const scope = this.scopeFor(invitation, contact);
      if (this.closed || this.suspended || !config?.enabled || !thread.sharedAgent || !sameBinding ||
          invitation?.recipientAddress !== grant.address || !scope || scope.version !== grant.version) {
        fail(403, 'device_tools_revoked', t('serverconnect.sharing.toolsRevoked'));
      }
      return 'shared';
    }
    if (this.closed || this.suspended || !config?.enabled || config.toolGrantVersion !== grant.version ||
        !config.trustedPeerAddresses?.includes(grant.address) || !config.contactIds.includes(run.contactId) ||
        !sameBinding || contact.externalGuest || contact.groupLegacy) {
      fail(403, 'device_tools_revoked', t('serverconnect.sharing.toolsRevoked'));
    }
    return 'tools';
  }
  status() {
    const config = this.config(), selected = new Set(config?.contactIds || []);
    return { enabled: Boolean(config?.enabled), trustedPeerAddresses: config?.trustedPeerAddresses || [], name: config?.name || hostname().replace(/\.local$/, ''), addresses: this.addresses(),
      host: config?.host || this.addresses()[0] || '', url: this.url(config),
      state: this.server?.listening ? 'online' : config?.enabled ? 'unavailable' : 'disabled', error: this.error,
      contacts: this.contacts().map(c => ({ id: c.id, name: c.name, selected: selected.has(c.id), canChat: this.access(c, false) === 'chat', canUseTools: this.access(c, true) === 'tools', canShare: Boolean(this.shareIdentity(c)), availability: c.availability })),
      grants: this.store.list('device_share_grant').map(grant => ({ id: grant.id, recipientAddress: grant.recipientAddress, contactIds: grant.scopes.map(scope => scope.contactId) })),
      requests: this.store.list('shared_task').slice(0, 30).map(task => ({ id: task.id, contactName: task.contactName, threadId: task.threadId, createdAt: task.createdAt, state: this.taskView(task).status.state })) };
  }
  save(body) {
    const work = () => this.apply(body);
    const pending = this.operation.then(work, work); this.operation = pending.catch(() => {}); return pending;
  }
  async apply(body) {
    if (this.closed) fail(503, 'sharing_closed', t('serverconnect.sharing.closed'));
    if (!body || typeof body.enabled !== 'boolean' || Object.keys(body).some(k => !['enabled', 'host', 'name', 'contactIds', 'trustedPeerAddresses'].includes(k))) fail(400, 'invalid_sharing', t('serverconnect.sharing.invalidSettings'));
    const previous = this.config();
    if (!body.enabled) {
      if (previous) this.store.put('setting', { ...previous, enabled: false, toolGrantVersion: id('tools') });
      await this.stopListener(); this.error = ''; this.notify(); return this.status();
    }
    await this.refreshContacts();
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const contacts = this.contacts();
    if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name) || !this.addresses().includes(body.host) ||
      !Array.isArray(body.contactIds) || body.contactIds.length > 100 || body.contactIds.some(value => !contacts.some(c => c.id === value))) {
      fail(400, 'invalid_sharing', t('serverconnect.sharing.selectHost'));
    }
    const existingPeers = previous?.trustedPeerAddresses || [];
    const addresses = Object.hasOwn(body, 'trustedPeerAddresses') ? body.trustedPeerAddresses : existingPeers;
    if (!Array.isArray(addresses) || addresses.length > 20 ||
        addresses.some(address => !isTailnetIP(address) && !(body.host === '127.0.0.1' && address === '127.0.0.1'))) {
      fail(400, 'invalid_trusted_peers', t('serverconnect.sharing.invalidTrustedPeers'));
    }
    const trustedPeerAddresses = [...new Set(addresses)].sort();
    const contactIds = [...new Set(body.contactIds)];
    const sameGrant = previous?.host === body.host && JSON.stringify(trustedPeerAddresses) === JSON.stringify(existingPeers) &&
      previous.contactIds.length === contactIds.length && contactIds.every(contactId => previous.contactIds.includes(contactId));
    const config = { id: 'device-sharing', type: 'sharing', url: 'agentroom:device-sharing', credentialVersion: 1,
      name, host: body.host, contactIds, enabled: true, trustedPeerAddresses,
      toolGrantVersion: (sameGrant && previous.toolGrantVersion) || id('tools') };
    if (previous?.credentialRef) Object.assign(config, { generation: previous.generation, credentialRef: previous.credentialRef, tokenHash: previous.tokenHash });
    else {
      const token = randomBytes(32).toString('base64url');
      Object.assign(config, { generation: id('generation'), tokenHash: digest(token), credentialRef: this.store.vault.create(token, config) });
    }
    await this.stopListener();
    this.store.put('setting', config);
    await this.listen(); this.notify(); return this.status();
  }
  invitation(body = {}) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'invalid_invitation', t('serverconnect.sharing.invalidInvitation'));
    const keys = Object.keys(body);
    const hasGrantId = typeof body.grantId === 'string' && opaque.test(body.grantId);
    const config = this.config();
    if (this.closed || this.suspended) fail(503, 'sharing_paused', t('serverconnect.sharing.paused'));
    if (keys.length === 2 && hasGrantId && body.revoke === true) {
      const grant = this.store.get('device_share_grant', body.grantId);
      if (grant) {
        this.store.delete('device_share_grant', grant.id);
        this.store.vault.remove(grant.credentialRef);
        this.notify();
      }
      return { revoked: true };
    }
    if (!config?.enabled || !this.server?.listening) fail(409, 'sharing_unavailable', t('serverconnect.sharing.unavailable'));
    if (!keys.length) return { url: this.url(config), token: this.store.vault.authorization(config).Authorization.slice(7) };
    let grant;
    if (keys.length === 1 && hasGrantId) {
      grant = this.store.get('device_share_grant', body.grantId);
      if (!grant) fail(404, 'invitation_not_found', t('serverconnect.sharing.invitationRevoked'));
    } else if (keys.length === 2 && Object.hasOwn(body, 'recipientAddress') && Object.hasOwn(body, 'contactIds')) {
      grant = this.shareWith(config, body);
    } else fail(400, 'invalid_invitation', t('serverconnect.sharing.invalidInvitation'));
    return { url: this.url(config), token: this.store.vault.authorization(grant).Authorization.slice(7), grantId: grant.id };
  }
  shareWith(config, { recipientAddress, contactIds }) {
    if (!isTailnetIP(recipientAddress) && !(config.host === '127.0.0.1' && recipientAddress === '127.0.0.1')) {
      fail(400, 'invalid_invitation_recipient', t('serverconnect.sharing.invalidRecipient'));
    }
    if (!Array.isArray(contactIds) || contactIds.length === 0 || contactIds.length > 100) fail(400, 'invalid_invitation_contacts', t('serverconnect.sharing.invalidInvitationContacts'));
    const contacts = new Map(this.contacts().map(contact => [contact.id, contact]));
    const grants = this.store.list('device_share_grant');
    const previous = grants.find(grant => grant.recipientAddress === recipientAddress);
    if (!previous && grants.length >= 20) fail(409, 'invitation_limit', t('serverconnect.sharing.invitationLimit'));
    const scopes = [...new Set(contactIds)].map(contactId => {
      const contact = contacts.get(contactId);
      const identity = this.shareIdentity(contact);
      if (!identity) fail(400, 'invalid_invitation_contacts', t('serverconnect.sharing.independentSessionRequired'));
      return this.scopeFor(previous, contact) || { contactId, identity, version: id('scope') };
    });
    const grant = previous ? { ...previous, scopes }
      : { id: id('device_grant'), type: 'sharing', url: 'agentroom:device-invitation', credentialVersion: 1, recipientAddress, scopes };
    if (!previous) {
      const token = randomBytes(32).toString('base64url');
      Object.assign(grant, { tokenHash: digest(token), credentialRef: this.store.vault.create(token, grant) });
    }
    try { this.store.put('device_share_grant', grant); }
    catch (error) { if (!previous) this.store.vault.remove(grant.credentialRef); throw error; }
    this.notify();
    return grant;
  }
  async listen() {
    if (this.binding) return this.binding;
    const config = this.config();
    if (this.closed || !config?.enabled || this.server?.listening) return;
    if (!this.addresses().includes(config.host)) { this.error = t('serverconnect.sharing.hostAddressMissing'); return; }
    const server = http.createServer((request, response) => { void withRequestLocale(request.headers, () => this.handle(request, response)); });
    server.requestTimeout = 15_000; server.headersTimeout = 10_000;
    server.maxConnections = 32;
    this.server = server;
    const binding = new Promise((resolve, reject) => { server.once('error', reject); server.listen(this.port, config.host, resolve); });
    this.binding = binding;
    try {
      await binding;
      if (this.port === 0) this.port = server.address().port;
      if (this.closed || this.server !== server || !this.config()?.enabled) {
        if (server.listening) await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
        return;
      }
      this.error = '';
    }
    catch { this.server = null; this.error = t('serverconnect.sharing.portUnavailable'); }
    finally { if (this.binding === binding) this.binding = null; }
    server.on('error', () => { this.error = t('serverconnect.sharing.connectionInterrupted'); this.notify(); });
  }
  start() {
    void this.saveStartup();
    this.timer = setInterval(() => { if (!this.closed) this.operation = this.operation.then(() => this.listen()).catch(() => {}); }, 15_000);
    this.timer.unref();
  }
  async saveStartup() { this.operation = this.operation.then(() => this.listen()); await this.operation; }
  async stopListener() {
    const server = this.server; this.server = null;
    await this.binding?.catch(() => {});
    if (server?.listening) await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  }
  async close() { this.closed = true; clearInterval(this.timer); await this.operation; await this.stopListener(); }
  sharedTaskProgress(thread, run) {
    const linked = thread.runs.slice(1).flatMap(child => {
      const parent = this.sharedToolParent(thread, child);
      return parent && (parent === run || this.sharedWorkParent(thread, parent) === run) ? [{ child, parent }] : [];
    });
    const proposal = this.store.listForThread('creation_proposal', thread.id).find(item => item.messageId === run.messageId &&
      item.contributors.some(contributor => contributor.contactId === run.contactId && contributor.runId === run.id));
    const candidate = proposal?.workId && this.store.get('collaboration', proposal.workId);
    const work = candidate && candidate.threadId === thread.id && candidate.messageId === run.messageId && candidate.proposalId === proposal.id ? candidate : null;
    const permissions = this.store.listForThread('capability_request', thread.id).filter(item => item.requestedBy === run.contactId &&
      (item.runId === run.id || work && item.workId === work.id));
    const children = linked.filter(item => item.parent === run).map(item => item.child);
    if (work?.status === 'unknown' || linked.some(({ child }) => this.store.unresolved(child))) return { state: 'unknown', children };
    if (['ready', 'needs_input'].includes(proposal?.state) || ['waiting_permission', 'waiting_local_changes'].includes(work?.status) ||
        permissions.some(item => item.state === 'pending') || linked.some(({ child }) => child.status === 'needs_input')) return { state: 'input-required', children };
    if (proposal?.state === 'draft' || ['queued', 'running', 'waiting_preview', 'cancelling'].includes(work?.status) ||
        linked.some(({ child }) => isLiveRunStatus(child.status))) return { state: 'working', children };
    let workReply = '';
    if (work?.status === 'completed') workReply = t('serverconnect.sharing.workCompleted');
    else if (proposal?.state === 'rejected') workReply = t('serverconnect.sharing.workRejected');
    else if (['blocked', 'failed', 'cancelled'].includes(work?.status)) workReply = t('serverconnect.sharing.workIncomplete');
    return { children, workReply };
  }
  taskView(task) {
    const thread = this.store.get('thread', task.threadId), run = thread?.runs[0];
    const awaitingProvider = run?.status === 'blocked' && run.requiresReconciliation && ['input-required', 'auth-required'].includes(run.remoteStatus);
    const parentState = awaitingProvider ? run.remoteStatus : ({ queued: 'submitted', running: 'working', verifying: 'working', needs_input: 'input-required', blocked: 'failed', cancelled: 'canceled' })[run?.status] || run?.status || 'unknown';
    const progress = task.deviceShareVersion && thread?.sharedAgent && run && ['working', 'completed'].includes(parentState)
      ? this.sharedTaskProgress(thread, run) : { children: [] };
    const state = progress.state || parentState;
    const visibleReply = item => {
      const artifact = thread.artifacts.find(entry => entry.runId === item.id);
      return thread.messages.filter(message => message.role === 'assistant' && message.runId === item.id).map(message => message.text).join('\n\n') ||
        (artifact && this.store.get('artifact', artifact.id)?.body) || '';
    };
    const reply = state === 'completed' ? [visibleReply(run), ...progress.children.map(child => visibleReply(child) ||
      (child.status !== 'completed' ? t('serverconnect.sharing.toolRequestIncomplete') : '')), progress.workReply].filter(Boolean).join('\n\n') : '';
    const statusMessage = run?.error || (state === 'input-required' ? t('serverconnect.sharing.approvalPending') : '');
    return { kind: 'task', id: task.messageId, status: { state, timestamp: run?.finishedAt || thread?.updatedAt || task.createdAt,
      ...(statusMessage ? { message: { kind: 'message', role: 'agent', messageId: `${task.messageId}_status`, parts: [{ kind: 'text', text: statusMessage }] } } : {}) },
      metadata: { nodeId: this.identity.nodeId, uncertain: state === 'unknown', externalEffectsVerified: false },
      ...(reply ? { artifacts: [{ artifactId: `${task.messageId}_result`, parts: [{ kind: 'text', text: task.legacyToolRounds ? legacyDeviceReply(reply) : reply }] }] } : {}) };
  }
  async handle(request, response) {
    let rpcId = null;
    const send = (status, body) => { response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); response.end(JSON.stringify(this.store.vault.redact(body))); };
    try {
      const config = this.config(), token = request.headers.authorization?.startsWith('Bearer ') ? request.headers.authorization.slice(7) : '';
      const address = request.socket.remoteAddress?.replace(/^::ffff:/, ''), tokenHash = digest(token);
      const legacy = matchesToken(tokenHash, config?.tokenHash);
      const grant = !legacy && this.store.list('device_share_grant').find(value => value.recipientAddress === address && matchesToken(tokenHash, value.tokenHash));
      if (!config?.enabled || !token || (!legacy && !grant)) fail(401, 'unauthorized', t('serverconnect.sharing.tokenInvalid'));
      if (this.closed || this.suspended) fail(503, 'sharing_paused', t('serverconnect.sharing.paused'));
      if (request.headers.origin || request.headers['sec-fetch-site'] === 'cross-site') fail(403, 'browser_forbidden', t('serverconnect.sharing.browserForbidden'));
      if (!isTailnetIP(address) && !(config.host === '127.0.0.1' && address === '127.0.0.1')) fail(403, 'tailnet_required', t('serverconnect.sharing.tailnetRequired'));
      const publicURL = this.url(config);
      if (!publicURL || request.headers.host !== new URL(publicURL).host) fail(403, 'host_forbidden', t('serverconnect.sharing.hostMismatch'));
      const generation = grant ? grant.id : config.generation;
      const current = () => {
        const configNow = this.config(), grantNow = grant && this.store.get('device_share_grant', grant.id);
        if (this.closed || this.suspended || !configNow?.enabled || configNow.generation !== config.generation ||
            grant && (!grantNow || grantNow.recipientAddress !== address || !matchesToken(tokenHash, grantNow.tokenHash))) fail(401, 'sharing_revoked', t('serverconnect.sharing.revoked'));
        return { config: configNow, grant: grantNow };
      };
      const visible = (current, contact) => current.grant ? Boolean(this.scopeFor(current.grant, contact)) : current.config.contactIds.includes(contact.id);
      const trusted = config => config.trustedPeerAddresses?.includes(address) === true;
      const assertTask = (task, { config, grant }) => {
        const scope = this.scopeFor(grant, this.store.get('contact', contactId));
        const scoped = scope && task?.deviceShareVersion === scope.version;
        if (!task || task.contactId !== contactId || (grant ? !scoped : task.devicePeer && (task.devicePeer !== address || !trusted(config)))) {
          fail(404, 'task_not_found', t('serverconnect.sharing.taskNotFound'));
        }
      };
      if (request.method === 'GET' && request.url === '/.well-known/agentroom-node.json') {
        await this.refreshForDirectory(); const latest = current(), origin = this.url(latest.config);
        const includeAppearance = request.headers['agentroom-appearance'] === '1';
        const contacts = this.contacts().filter(c => visible(latest, c));
        const runsByContact = new Map();
        for (const thread of contacts.length ? this.store.list('thread') : []) {
          if (thread.purpose === 'matrix_dm_agent') continue;
          for (const run of thread.runs) {
            if (!runsByContact.has(run.contactId)) runsByContact.set(run.contactId, []);
            runsByContact.get(run.contactId).push(run);
          }
        }
        return send(200, { protocol: 'agentroom-node/1', kind: 'desktop', id: this.identity.nodeId, name: latest.config.name, ...(grant ? { scopedInvitation: true } : {}),
          agents: contacts.map(c => {
            const runs = runsByContact.get(c.id) ?? [];
            const deviceAccess = this.access(c, Boolean(grant) || trusted(latest.config));
            return { id: c.id, name: c.name, description: c.description, agentInfo: publicAgentInfo(c.agentInfo), ...(includeAppearance ? { appearance: sharedAppearance(c) } : {}),
              url: `${origin}/agents/${c.id}`, taskIdScheme: 'messageId',
              ...(deviceAccess === 'tools' && !grant && this.nativeDirect(c) ? { nativeDirectText: true } : {}),
              deviceAccess, availability: deviceAccess === 'source' ? 'unsupported' : c.availability === 'ready' ? 'configured' : c.availability,
              activity: { running: runs.filter(r => isProcessingRunStatus(r.status)).length, waiting: runs.filter(r => r.status === 'needs_input').length } };
          }) });
      }
      const avatarMatch = request.method === 'GET' && request.url?.match(/^\/agents\/([A-Za-z0-9_-]{1,160})\/avatar$/);
      if (avatarMatch) {
        const latest = current();
        const contact = this.store.get('contact', avatarMatch[1]);
        const photo = this.shareable(contact) && visible(latest, contact) && contactPhoto(this.messenger.publicContact(contact));
        if (!photo) fail(404, 'avatar_not_found', t('serverconnect.sharing.avatarNotFound'));
        response.writeHead(200, { 'content-type': 'image/png', 'content-length': photo.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        response.end(photo);
        return;
      }
      const match = request.url?.match(/^\/agents\/([A-Za-z0-9_-]{1,160})$/);
      if (request.method !== 'POST' || !match) fail(404, 'not_found', t('serverconnect.sharing.unknownEndpoint'));
      if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') fail(415, 'content_type', t('serverconnect.sharing.contentTypeRequired'));
      let size = 0; const chunks = [];
      for await (const chunk of request) { size += chunk.length; if (size > 2_000_000) fail(413, 'request_too_large', t('serverconnect.sharing.messageTooLarge')); chunks.push(chunk); }
      let rpc;
      try { rpc = JSON.parse(Buffer.concat(chunks)); } catch { fail(400, 'invalid_json', t('serverconnect.sharing.invalidJSON')); }
      if (rpc?.jsonrpc !== '2.0' || !['number', 'string'].includes(typeof rpc.id)) fail(400, 'invalid_rpc', t('serverconnect.sharing.invalidRPC'));
      rpcId = rpc.id;
      const contactId = match[1];
      if (rpc.method === 'tasks/get') {
        if (!opaque.test(rpc.params?.id || '')) fail(400, 'invalid_task', t('serverconnect.sharing.invalidTaskId'));
        const task = this.store.get('shared_task', `${generation}_${rpc.params.id}`);
        assertTask(task, current());
        return send(200, { jsonrpc: '2.0', id: rpcId, result: this.taskView(task) });
      }
      if (rpc.method !== 'message/send') fail(400, 'method_not_found', t('serverconnect.sharing.methodNotFound'));
      const message = rpc.params?.message;
      if (message?.kind !== 'message' || message.role !== 'user' || typeof message.messageId !== 'string' || message.messageId.length < 8 || !opaque.test(message.messageId) ||
        !Array.isArray(message.parts) || !message.parts.length || message.parts.length > 20 || message.parts.some(p => p?.kind !== 'text' || typeof p.text !== 'string' || !p.text.trim())) fail(400, 'invalid_message', t('serverconnect.sharing.invalidMessage'));
      const taskId = `${generation}_${message.messageId}`, fingerprint = digest(JSON.stringify({ contactId, message }));
      const previous = this.store.get('shared_task', taskId);
      if (previous) {
        assertTask(previous, current());
        if (previous.fingerprint !== fingerprint) fail(409, 'idempotency_conflict', t('serverconnect.sharing.idempotencyConflict'));
        return send(200, { jsonrpc: '2.0', id: rpcId, result: this.taskView(previous) });
      }
      await this.refreshContacts(); const latest = current();
      const contact = this.contacts().find(c => c.id === contactId && visible(latest, c));
      const scope = this.scopeFor(latest.grant, contact);
      const access = contact ? this.access(contact, Boolean(scope) || trusted(latest.config)) : 'source';
      if (access === 'source') fail(409, 'contact_unavailable', t('serverconnect.sharing.contactUnavailable'));
      // The marker is outside the text so a pasted JSON example remains literal.
      const nativeDirectText = message.metadata?.nativeDirectText === true;
      if (nativeDirectText && (latest.grant || access !== 'tools' || !this.nativeDirect(contact) || message.parts.length !== 1)) {
        fail(409, 'contact_unavailable', t('serverconnect.sharing.contactUnavailable'));
      }
      const plain = message.parts[0].text;
      if (nativeDirectText && plain.length > 100_000) fail(413, 'request_too_large', t('serverconnect.sharing.messageTooLarge'));
      // The composer trims text and accepts up to 30k characters. Use one text
      // attachment when that would alter a formatted turn or reject it.
      const { request: userRequest, content, legacyToolRounds } = nativeDirectText
        ? (plain.length <= 30_000 && plain.trim() === plain ? { request: plain, content: '' } : { request: '', content: plain })
        : access === 'tools' ? dispatchContext(message.parts)
        : { request: '请以你的 Agent 身份回复对方提供的对话。只使用所附内容，不读取这台机器的其他聊天或记忆。', content: message.parts.map(p => p.text).join('\n\n') };
      const task = this.store.transaction(() => {
        // Discovery yielded: a duplicate may already have committed.
        const existing = this.store.get('shared_task', taskId);
        if (existing) {
          assertTask(existing, latest);
          if (existing.fingerprint !== fingerprint) fail(409, 'idempotency_conflict', t('serverconnect.sharing.idempotencyConflict'));
          return existing;
        }
        if (this.store.list('shared_task').filter(t => isOpenRunStatus(this.store.get('thread', t.threadId)?.runs[0]?.status)).length >= 100) fail(429, 'queue_full', t('serverconnect.sharing.queueFull'));
        const stamp = now(), thread = { id: id('thr'), purpose: 'device_request', title: `设备消息 · ${contact.name}`, kind: 'direct', memberIds: ['self', contact.id],
          members: [{ contactId: 'self', membershipId: id('membership'), visibleAfterMessageId: null }, { contactId: contact.id, membershipId: id('membership'), visibleAfterMessageId: null }], responsePolicies: {}, allowSilence: false, version: 1,
          createdAt: stamp, updatedAt: stamp, status: 'queued', summary: '', messages: [], runs: [], artifacts: [], decisions: [], events: [], memoryIds: [], ...(scope ? { sharedAgent: true } : {}) };
        const attachments = [];
        for (let offset = 0; offset < content.length; offset += 450_000) attachments.push({ name: `对方提供的对话-${attachments.length + 1}.txt`, text: content.slice(offset, offset + 450_000) });
        this.store.put('thread', thread);
        const accepted = this.messenger.appendMessage(thread, { text: userRequest, attachments }, this.validateInput);
        if (access === 'tools') {
          accepted.runs[0].deviceToolGrant = scope ? { grantId: latest.grant.id, version: scope.version, address } : { version: latest.config.toolGrantVersion, address, ...(nativeDirectText ? { nativeDirectText } : {}) };
          this.store.put('thread', accepted);
        }
        return this.store.put('shared_task', { id: taskId, messageId: message.messageId, generation, contactId, contactName: contact.name, fingerprint,
          threadId: thread.id, createdAt: stamp, ...(scope ? { deviceShareVersion: scope.version } : {}),
          ...(access === 'tools' ? { devicePeer: address, ...(legacyToolRounds ? { legacyToolRounds } : {}) } : {}) });
      });
      this.kick(); this.notify(); return send(200, { jsonrpc: '2.0', id: rpcId, result: this.taskView(task) });
    } catch (error) {
      if (!response.headersSent && !response.destroyed) send(error.status || 500, { jsonrpc: '2.0', id: rpcId, error: { code: -32000, message: error.status ? error.message : t('serverconnect.sharing.requestIncomplete') } });
    }
  }
}
