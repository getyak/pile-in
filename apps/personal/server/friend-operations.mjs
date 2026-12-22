import { randomUUID } from 'node:crypto';
import { APIError, digest } from './store.mjs';
import { validateArtifactInput } from './artifact-tools.mjs';
import { isManagedMatrixUserId } from './friends-managed-matrix.mjs';
import { hasControlCharacters } from './message-control.mjs';

const kind = 'friend_operation';
const denied = () => { throw new APIError(409, 'friend_operation_changed', 'Reopen the conversation and check the account and sharing permissions.'); };
const tool = (name, description, fields) => ({ name, description, inputSchema: {
  type: 'object', additionalProperties: false, required: fields,
  properties: Object.fromEntries(fields.map(key => [key, { type: 'string', minLength: 1, maxLength: key === 'question' ? 2000 : 512 }])),
} });

export const friendTools = [
  tool('resolve_person', 'Resolve an exact Matrix user ID, matrix.to user link, Pile In contact or invitation link, or AR friend code. Never guess an ID.', ['reference']),
  tool('request_friend', 'Prepare a friend request for owner review. After acceptance the original chat shows the shared directory. Never report pending as accepted.', ['reference']),
  tool('list_friend_agents', 'List only what a friend shares. Names and callable cards may overlap. Never infer private totals. Use agentRef, never a name, to act.', ['reference']),
  tool('open_agent_chat', 'Show a button for the owner to chat directly. Does not send a message.', ['reference', 'agentRef']),
  tool('delegate_to_agent', 'Propose one exact question to a friend’s supported Agent. Both owners must approve. Never include private context without consent.', ['reference', 'agentRef', 'question']),
  tool('get_operation', 'Check a friend request or delegated question from this private chat. Answers are private until shared by the owner.', ['operationId']),
  tool('cancel_operation', 'Dismiss a proposal or stop local follow-up. Cannot retract a sent invitation or dispatched job.', ['operationId']),
];

const hash = (...parts) => digest(JSON.stringify(parts));
const active = op => op.state !== 'cancelled';
const pendingVersion = op => op.version + (op.alreadyPending ? 0 : 1);
const mxid = /^@[^:\s/]+:[a-z0-9.-]+(?::\d+)?$/i;
const code = /^AR(?:-[0-9A-F]{4}){3}$/;
// The official Web and installed desktop share a directory. Only a public
// contact code can cross these aliases. Invitation tokens stay origin-bound.
const officialOrigins = ['https://app.pilein.im', 'https://agentroom-friends.roamorrow.com'];
function address(value, origin) {
  let peer = value.trim();
  try {
    if (peer.startsWith('https://matrix.to/#/')) peer = decodeURIComponent(peer.slice('https://matrix.to/#/'.length));
    else if (origin) {
      const origins = officialOrigins.includes(origin) ? officialOrigins : [origin];
      const prefix = origins.map(host => host + '/friends#contact=').find(start => peer.startsWith(start));
      if (prefix) {
        const candidate = decodeURIComponent(peer.slice(prefix.length)).toUpperCase();
        if (code.test(candidate)) return { network: 'friends', peer: candidate };
      }
    }
  } catch { return denied(); }
  if (hasControlCharacters(peer)) return denied();
  if (mxid.test(peer)) return { network: 'matrix', peer };
  if (code.test(peer.toUpperCase())) return { network: 'friends', peer: peer.toUpperCase() };
  throw new APIError(400, 'friend_reference_required', 'Ask for the full Matrix ID or AR friend code.');
}

export class FriendOperations {
  constructor(chat, friends, notify) {
    this.chat = chat;
    this.store = chat.store;
    this.friends = friends;
    this.notify = notify;
  }

  bindMatrix(matrix) { this.matrix = matrix; }

  eligible({ thread, contact, run }) {
    return thread.kind === 'direct' && !thread.purpose && !thread.sharedAgent && !thread.federatedAgentScope &&
      thread.memberIds.length === 2 && thread.memberIds.includes('self') && thread.memberIds.includes(contact.id) &&
      this.chat.adopted(contact) && run.mode === 'codex' && !run.sharedGroup && !run.agentSchedule && !run.collaboration &&
      !run.workspaceTrigger && thread.messages.some(m => m.id === run.messageId && m.role === 'user' && m.contactId === 'self');
  }

  // Capture capabilities when the broker issues the session. An earlier run
  // cannot start operating on an account connected after that point.
  session(ctx) {
    if (!this.eligible(ctx)) return;
    const bindings = new Map();
    for (const network of ['friends', 'matrix']) {
      try { bindings.set(network, this.account(network).binding); } catch { /* Offline or signed out. */ }
    }
    if (!bindings.size) return;
    const { thread, run } = ctx;
    const check = network => {
      const account = this.account(network);
      if (account.binding !== bindings.get(network)) return denied();
      return account;
    };
    return {
      tools: friendTools,
      call: (context, name, args, callId) => {
        if (context.runId !== run.id || context.threadId !== thread.id) return denied();
        return this.#call(context, name, args, callId, check);
      },
    };
  }

  account(network) {
    if (network === 'matrix') {
      const owner = this.matrix?.identity();
      if (!owner) return denied();
      return { actor: owner.ownerMxid, device: owner.sourceDeviceId, binding: hash(owner.ownerMxid, owner.sourceDeviceId, owner.sourceGeneration) };
    }
    const session = this.friends.session;
    if (!session?.profileCode || !session.credentialRef) return denied();
    return { actor: session.profileCode, binding: hash(this.friends.origin, session.profileCode, session.credentialRef) };
  }

  current(op) {
    const thread = this.store.require('thread', op.threadId);
    const run = thread.runs.find(item => item.id === op.runId);
    const contact = this.store.require('contact', op.contactId);
    if (op.friendsBinding && this.account('friends').binding !== op.friendsBinding) return denied();
    if (!run || ['cancelled', 'canceled', 'failed', 'blocked'].includes(run.status) || run.contactId !== contact.id ||
        !this.eligible({ thread, contact, run }) || this.chat.identity(contact.id) !== op.identity ||
        this.account(op.network).binding !== op.binding) return denied();
    this.chat.assertSnapshot(op.source);
    this.chat.assertReads(run.chatToolReads);
  }

  // Only the local owner sees launch credentials. No history, URL or device keys enter a tool result.
  async lookup(target, directory = true, snapshot) {
    const { peer, network, actor, binding } = target;
    if (actor === peer) return denied();
    if (network === 'matrix') {
      const edge = this.matrix.lookup(peer);
      if (!edge) return { status: 'unconfirmed' };
      const cards = edge.cards.map(card => ({
        name: card.name, availability: card.availability, agentRef: hash(binding, edge.key, card.publicationId, card.publicationVersion, card.targetKey),
        chat: card.availability === 'ready', delegate: card.availability === 'ready' && Boolean(card.delegation),
        target: { name: card.name, roomId: edge.scope.roomId, publicationId: card.publicationId, targetKey: card.targetKey, avatar: card.avatar ?? null },
      }));
      return { status: 'accepted', relation: edge.key, names: edge.names, cards, edge };
    }
    const act = async input => {
      if (this.account(network).binding !== binding) return denied();
      const result = await this.friends.act(input);
      if (this.account(network).binding !== binding) return denied();
      return result;
    };
    const saved = snapshot?.relationships?.find(row => row.person.code === peer);
    const { person, relationship, managedMatrixId } = snapshot
      ? { person: saved?.person ?? { code: peer }, relationship: saved }
      : await act({ action: 'lookup', code: peer });
    if (person?.code !== peer) return denied();
    const info = { name: person.name, managedMatrixId, version: relationship?.version ?? 0, status: relationship?.state ?? 'none', direction: relationship?.direction };
    if (info.status !== 'accepted' || !directory) return info;
    const { agents } = await act({ action: 'profile-agents', code: peer });
    const cards = [];
    let before;
    do {
      const page = await act({ action: 'card-received', actorCode: actor, ownerCode: peer, ...(before && { before }) });
      for (const item of page.invitations) {
        if (item.owner.code !== peer || item.shareExpired || item.status === 'declined') continue;
        const chat = Boolean(item.conversationId && item.url && item.status === 'accepted');
        cards.push({ name: item.agent.name, availability: item.status, chat, delegate: false,
          agentRef: hash(binding, peer, info.version, item.id, item.conversationId),
          ...(chat && { received: { actorCode: actor, conversationId: item.conversationId, url: item.url } }) });
      }
      before = page.nextCursor;
    } while (before);
    return { ...info, names: agents.map(item => item.name), cards, relation: String(info.version) };
  }

  describe(info) {
    return { status: info.status, name: info.name, direction: info.direction, ...(info.status === 'accepted' && info.cards && {
      synced: info.names !== undefined, displayNames: info.names,
      agents: info.cards.map(({ target, received, ...safe }) => safe),
    }) };
  }

  save(op) {
    this.store.put(kind, op);
    this.notify({ threadId: op.threadId });
    return op;
  }

  async #call(context, name, args, callId, check) {
    const initial = this.chat.context(context);
    if (!this.eligible(initial)) return denied();
    const spec = friendTools.find(item => item.name === name);
    if (!spec) return denied();
    validateArtifactInput(spec.inputSchema, args);
    const { thread, contact, run } = initial;
    if (args.operationId) {
      const op = this.store.require(kind, args.operationId);
      if (op.threadId !== thread.id || op.contactId !== contact.id) return denied();
      check(op.network);
      if (op.friendsBinding) check('friends');
      this.current(op);
      if (name === 'cancel_operation') return this.cancel(op);
      const view = await this.view(op);
      this.chat.context(context);
      check(op.network);
      const { answer, ...safe } = view;
      return safe;
    }
    let recipient;
    const invitation = this.friends.origin && args.reference.trim().startsWith(this.friends.origin + '/friends#invite=') &&
      args.reference.trim().slice((this.friends.origin + '/friends#invite=').length);
    if (invitation) {
      const message = thread.messages.find(item => item.id === run.messageId);
      if (!message?.text?.includes(args.reference.trim()) || !/^[A-Za-z0-9_-]{43}$/.test(invitation)) return denied();
      check('friends');
      const { person } = await this.friends.act({ action: 'preview', token: invitation });
      check('friends');
      if (!code.test(person?.code)) return denied();
      recipient = { peer: person.code, network: 'friends' };
    } else recipient = address(args.reference, this.friends.origin);
    let target = { ...recipient, ...check(recipient.network) };
    let info = await this.lookup(target, name !== 'resolve_person');
    // Match the desktop's managed lookup only when this session proves BOTH
    // sides of the local account mapping. Preserve explicit invitation routes.
    if (!invitation && info.status === 'none' && isManagedMatrixUserId(info.managedMatrixId) && this.matrix) {
      const state = await this.friends.state();
      check('friends');
      if (state.profile?.code !== target.actor) return denied();
      if (state.managedMatrix && state.communityUserId && this.matrix.identity()?.ownerMxid === state.communityUserId) {
        target = { peer: info.managedMatrixId, network: 'matrix', ...check('matrix'), friendsBinding: target.binding };
        info = await this.lookup(target, name !== 'resolve_person');
      }
    }
    if (context.signal?.aborted) return denied();
    this.chat.context(context);
    check(target.network);
    if (target.friendsBinding) check('friends');
    if (name === 'resolve_person') return { reference: target.peer, ...this.describe(info) };
    const card = args.agentRef && info.cards?.find(item => item.agentRef === args.agentRef);
    if ((args.agentRef && !card?.chat) || (args.question && !card?.delegate)) return denied();
    if (name === 'list_friend_agents' && info.status !== 'accepted') return this.describe(info);
    const question = args.question?.trim();
    if (args.question && (!question || hasControlCharacters(question))) return denied();
    const action = args.question ? 'delegate' : args.agentRef ? 'open' : info.status === 'accepted' ? 'directory' : 'friend';
    const previous = this.store.list(kind).find(item => item.threadId === thread.id && item.identity === this.chat.identity(contact.id) &&
      item.peer === target.peer && item.binding === target.binding && active(item) &&
      ((item.runId === run.id && item.callId === callId) ||
        (action === 'directory' && (item.action === 'directory' || item.action === 'friend') && item.relation === info.relation) ||
        action === 'friend' && item.action === action &&
        ['review', 'waiting', 'uncertain'].includes(item.state) && (target.network === 'matrix' ||
          (info.status === 'pending' ? pendingVersion(item) : item.version) === info.version)));
    if (previous) {
      this.current(previous);
      if (previous.question !== question || previous.agentRef !== args.agentRef) return denied();
      return { ...this.describe(info), operationId: previous.id, status: previous.state === 'review' ? 'pending_approval' : previous.state };
    }
    const op = this.save({ id: randomUUID(), ...target, threadId: thread.id, runId: run.id, contactId: contact.id,
      identity: this.chat.identity(contact.id), source: this.chat.snapshot(thread), callId, action,
      ...(invitation && action === 'friend' && { invitationHash: digest(invitation) }),
      name: info.name, alreadyPending: info.status === 'pending', version: info.version, relation: info.relation, agentRef: args.agentRef, agentName: card?.name, question,
      state: action === 'delegate' || action === 'friend' && info.status !== 'pending' ? 'review' : action === 'friend' ? 'waiting' : 'ready' });
    return { ...this.describe(info), operationId: op.id, status: op.state === 'review' ? 'pending_approval' : op.state };
  }

  cancel(op) {
    if (!active(op)) return { status: op.state };
    this.save({ ...op, state: 'cancelled' });
    return { status: 'cancelled', localOnly: true };
  }

  async view(op, lookups = new Map(), snapshot) {
    this.current(op);
    const base = { operationId: op.id, peer: op.peer, name: op.name, actor: op.actor, action: op.action, agentName: op.agentName,
      status: op.state, question: op.question, agentRef: op.agentRef };
    if (!active(op) || op.state === 'review') return base;
    const key = hash(op.binding, op.peer);
    if (!lookups.has(key)) lookups.set(key, this.lookup(op, true, snapshot));
    const info = await lookups.get(key);
    this.current(op);
    if (this.store.get(kind, op.id)?.state !== op.state) return denied();
    // A later request for the same contact must not supply this one's outcome.
    if (op.network === 'friends' && info.status === 'pending' && (op.relation || info.version !== pendingVersion(op))) {
      return { ...base, status: 'changed' };
    }
    if (info.status === 'pending' && info.direction === 'incoming') return { ...base, status: 'incoming' };
    const decisionVersion = pendingVersion(op) + 1;
    if (op.network === 'friends' && op.action === 'friend' && !op.relation && info.direction === 'outgoing' &&
      info.version === decisionVersion && ['declined', 'withdrawn'].includes(info.status)) return { ...base, status: info.status };
    if (info.status !== 'accepted') return { ...base, status: op.relation ? 'changed' :
      ['unconfirmed', 'none'].includes(info.status) ? op.state : info.status === 'pending' ? 'waiting' : 'changed' };
    if (op.relation && op.relation !== info.relation) return { ...base, status: 'changed' };
    if (!op.relation) {
      if (op.network === 'friends' && info.version !== decisionVersion) return { ...base, status: 'changed' };
      this.save({ ...op, relation: info.relation, state: 'ready' });
    }
    const card = info.cards?.find(item => item.agentRef === op.agentRef);
    if (op.action === 'delegate') {
      const call = info.edge?.outgoing(op.id);
      return { ...base, status: call?.receipt?.state ?? (Date.now() - op.approvedAt >= 86_400_000 ? 'expired' : card?.delegate ? op.state : 'changed'),
        answer: call?.receipt?.result ?? call?.receivedResult };
    }
    if (op.agentRef && !card?.chat) return { ...base, status: 'changed' };
    return { ...base, ...this.describe(info), status: info.names === undefined ? 'syncing' : 'ready' };
  }

  async review(threadId, input) {
    const op = this.store.require(kind, input?.operationId);
    if (op.threadId !== threadId || !active(op)) return denied();
    this.current(op);
    if (input.action === 'sent' && op.action === 'friend' && op.network === 'matrix' && op.state === 'uncertain') {
      this.save({ ...op, state: 'waiting' });
      return {};
    }
    if (input.action === 'dismiss') return this.cancel(op);
    const info = await this.lookup(op);
    this.current(op);
    if (this.store.require(kind, op.id).state !== op.state) return denied();
    if (input.action === 'open') {
      const card = info.cards?.find(item => item.agentRef === input.agentRef);
      if (!card?.chat || op.relation !== info.relation || op.agentRef && op.agentRef !== card.agentRef) return denied();
      return { target: card.target, received: card.received };
    }
    const retry = input.action === 'retry' && op.action === 'friend' && op.state === 'uncertain';
    if (!retry && (input.action !== 'approve' || op.state !== 'review')) return denied();
    if (op.action === 'delegate') {
      if (op.relation !== info.relation || !info.cards?.some(card => card.agentRef === op.agentRef && card.delegate)) return denied();
      this.save({ ...op, state: 'queued', approvedAt: Date.now() });
      return {};
    }
    if (op.action !== 'friend') return denied();
    if (info.status === 'accepted') {
      this.save({ ...op, relation: info.relation, state: 'ready' });
      return {};
    }
    if (info.status === 'pending') {
      this.save({ ...op, version: info.version, alreadyPending: true, state: 'waiting' });
      return {};
    }
    if (info.version !== op.version || info.name !== op.name) return denied();
    // Keep invitation credentials in the original owner message, never in the operation or tool output.
    let invitation;
    if (op.invitationHash) {
      const thread = this.store.require('thread', op.threadId);
      const run = thread.runs.find(item => item.id === op.runId);
      const message = thread.messages.find(item => item.id === run.messageId);
      invitation = message.text.split(this.friends.origin + '/friends#invite=').slice(1)
        .map(part => part.slice(0, 43)).find(value => digest(value) === op.invitationHash);
      if (!invitation) return denied();
    }
    this.save({ ...op, state: 'uncertain' });
    if (op.network === 'matrix') return { request: { action: 'friend-request', mxid: op.peer, expectedAccount: op.actor, expectedDeviceId: op.device } };
    const receipt = await this.friends.act({ ...(invitation ? { action: 'join', token: invitation } : { action: 'request', code: op.peer }),
      actorCode: op.actor, version: op.version });
    this.current(op);
    if (receipt.relationship?.person.code !== op.peer || this.store.require(kind, op.id).state !== 'uncertain') return denied();
    this.save({ ...op, state: 'waiting' });
    return {};
  }

  async list(threadId) {
    const entries = this.store.list(kind).filter(op => op.threadId === threadId && active(op));
    const lookups = new Map(), operations = [], directories = new Set();
    let retry = false, snapshot;
    for (const op of entries) {
      try {
        const key = hash(op.binding, op.peer);
        const directory = op.action === 'directory' || op.action === 'friend';
        if (directory && directories.has(key)) continue;
        if (op.network === 'friends' && op.state !== 'review') {
          this.current(op);
          snapshot ??= this.friends.state();
          const state = await snapshot;
          if (state.profile?.code !== op.actor) return denied();
        }
        const view = await this.view(op, lookups, op.network === 'friends' ? await snapshot : undefined);
        if (directory && ['syncing', 'ready'].includes(view.status)) directories.add(key);
        operations.push({ op, view });
      } catch (error) {
        if (error.code !== 'friend_operation_changed') {
          retry = true;
          operations.push({ op, view: { operationId: op.id, actor: op.actor, peer: op.peer, action: op.action, status: 'unavailable' } });
        }
      }
    }
    return { operations: operations.flatMap(({ op, view }) => {
      try {
        this.current(op);
        return active(this.store.require(kind, op.id)) ? [view] : [];
      } catch { return []; }
    }), ...(retry && { retry }) };
  }

  deliveries(prepare) {
    const packets = [];
    for (const op of this.store.list(kind)) {
      if (op.action !== 'delegate' || op.state !== 'queued' || Date.now() - op.approvedAt >= 86_400_000) continue;
      try {
        this.current(op);
        const edge = this.matrix.lookup(op.peer);
        if (!edge || edge.key !== op.relation) continue;
        const card = edge.cards.find(item => item.delegation && item.availability === 'ready' &&
          hash(op.binding, edge.key, item.publicationId, item.publicationVersion, item.targetKey) === op.agentRef);
        if (!card) continue;
        const packet = prepare(edge.scope, { requestId: op.id, publicationId: card.publicationId, targetKey: card.targetKey,
          purpose: op.question, delegated: true, ownerReadable: true });
        if (packet) packets.push(packet);
      } catch { /* Re-evaluate only under live authority. */ }
    }
    return packets;
  }
}
