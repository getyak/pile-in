import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { join, extname, sep } from 'node:path';
import { APIError, digest, id } from './store.mjs';
import { controlCharacterCode, hasControlCharacters } from './message-control.mjs';
import { t, withRequestLocale } from './i18n.mjs';
import { isSharedAgentHarness } from './local-harness.mjs';

const fail = (status, code, message) => { throw new APIError(status, code, message); };
const text = (value, max, label, empty = false) => {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) fail(400, 'invalid_input', t('serverchat.playrooms.fieldRequired', { label, max }));
  return value.trim();
};
// Text a person typed is refused before it is trimmed, so a draft made only of a vertical tab or a form feed
// cannot arrive as an empty string. An assistant reply is not a draft and keeps its own handling.
const draft = (value, max, label, empty = false) => {
  if (hasControlCharacters(value)) fail(400, controlCharacterCode, t('serverchat.playrooms.controlCharacters', { label }));
  return text(value, max, label, empty);
};
const fields = (body, allowed) => {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !allowed.includes(k))) fail(400, 'invalid_input', t('serverchat.playrooms.unsupportedFields'));
};
const integer = (value, fallback, max) => { const n = value ?? fallback; if (!Number.isInteger(n) || n < 1 || n > max) fail(400, 'invalid_input', t('serverchat.playrooms.countOutOfRange')); return n; };
const cookieName = room => `ar_play_${room.replaceAll('-', '')}`;
const choices = ['山间走走', '海边放空', '城市漫游'];
const tasks = { twin: ['打个招呼', '交换一个新点子', '留下一句想说的话'], travel: ['一起选个方向', '补充预算和忌口', '确定时间与分工'], project: ['定下我们要做什么', '完成第一份草稿', '一起看成品'] };

export class Playrooms {
  constructor(store, options = {}) {
    this.store = store; this.options = options; this.clock = options.now || Date.now; this.running = new Map(); this.rate = new Map();
    this.server = createServer((req, res) => { void withRequestLocale(req.headers, () => this.handle(req, res)); });
    this.server.requestTimeout = 15000; this.server.headersTimeout = 10000;
    for (const job of store.list('play_job')) if (['running', 'queued', 'stopping'].includes(job.status)) store.put('play_job', { ...job, status: job.status === 'queued' ? 'failed' : 'unknown', error: '服务曾中断，这次请求没有自动重发。', finishedAt: this.stamp() });
  }
  stamp() { return new Date(this.clock()).toISOString(); }
  active(room) {
    if (this.closed || this.suspended) fail(503, 'host_unavailable', t('serverchat.playrooms.hostOffline'));
    if (room.closedAt || Date.parse(room.expiresAt) <= this.clock()) fail(410, 'room_closed', t('serverchat.playrooms.roomClosed'));
  }
  create(body, contact) {
    fields(body, ['clientId', 'template', 'title', 'brief', 'persona', 'hostName', 'maxGuests', 'maxTurns', 'ttlHours', 'contactId']);
    if (!Object.hasOwn(tasks, body.template)) fail(400, 'invalid_input', t('serverchat.playrooms.templateRequired'));
    if (contact?.kind !== 'agent' || contact.binding?.type !== 'local' || !isSharedAgentHarness(contact.binding.localAgentId)) fail(400, 'unsupported_agent', t('serverchat.playrooms.localAgentOnly'));
    if (this.store.list('play_room').filter(r => !r.closedAt && Date.parse(r.expiresAt) > this.clock()).length >= 30) fail(429, 'room_limit', t('serverchat.playrooms.roomLimit'));
    const title = draft(body.title, 80, t('serverchat.playrooms.labelRoomName')), brief = draft(body.brief, 6000, t('serverchat.playrooms.labelSharedBackground')), persona = draft(body.persona, 1500, t('serverchat.playrooms.labelPersona'));
    const hostName = draft(body.hostName || this.store.get('contact', 'self')?.name || '主人', 40, t('serverchat.playrooms.labelHostName'));
    const maxGuests = integer(body.maxGuests, 5, 10), maxTurns = integer(body.maxTurns, 30, 30), ttlHours = integer(body.ttlHours, 24, 72);
    const room = this.store.idempotent('play:create', body.clientId, body, () => {
      const roomId = id('pr'), token = randomBytes(32).toString('base64url');
      const credential = { id: roomId, type: 'play-invite', url: `https://agentroom.invalid/${roomId}`, credentialVersion: 1 };
      credential.credentialRef = this.store.vault.create(token, credential);
      const agentName = body.template === 'twin' ? `${hostName}的分身` : body.template === 'travel' ? `${hostName}的旅行搭子` : '共创搭子';
      return this.store.put('play_room', { id: roomId, template: body.template, title, brief, persona, hostName, agentName,
        backend: contact.binding.localAgentId, configuration: contact.configuration || {}, executionSnapshot: contact.executionSnapshot, inviteHash: digest(token), credential,
        maxGuests, maxTurns, turns: 0, createdAt: this.stamp(), expiresAt: new Date(this.clock() + ttlHours * 3600_000).toISOString(), version: 1,
        participants: [{ id: 'self', name: hostName, isOwner: true, joinedAt: this.stamp() }], messages: [],
        board: { choices: body.template === 'travel' ? choices.map((label, i) => ({ id: `choice_${i}`, label, votes: [] })) : [], tasks: tasks[body.template].map((label, i) => ({ id: `task_${i}`, label, done: false })), notes: '', notesVersion: 1 } });
    });
    this.changed(); return this.owner(room.id);
  }
  changed() { this.options.notify?.({ kind: 'playrooms' }); }
  list() { return this.store.list('play_room').map(r => ({ id: r.id, template: r.template, title: r.title, expiresAt: r.expiresAt, closed: Boolean(r.closedAt) || Date.parse(r.expiresAt) <= this.clock(), participantCount: r.participants.filter(p => !p.removedAt).length })); }
  invitation(roomId) {
    const room = this.store.require('play_room', roomId); this.active(room);
    const token = this.store.vault.authorization(room.credential).Authorization.slice(7);
    return { roomId, token, invitationVersion: room.credential.credentialVersion,
      localUrl: `http://127.0.0.1:${this.server.address()?.port}/g/${room.id}#${token}`, url: this.publicOrigin ? `${this.publicOrigin}/g/${room.id}#${token}` : null };
  }
  project(room, actorId) {
    const participants = room.participants.filter(p => !p.removedAt).map(({ id, name, isOwner }) => ({ id, name, isOwner: Boolean(isOwner) }));
    return { id: room.id, template: room.template, title: room.title, brief: room.brief, agentName: room.agentName, hostName: room.hostName,
      expiresAt: room.expiresAt, closed: Boolean(room.closedAt) || Date.parse(room.expiresAt) <= this.clock(), version: room.version,
      participants, me: participants.find(p => p.id === actorId), messages: room.messages, board: room.board,
      remainingTurns: Math.max(0, room.maxTurns - room.turns),
      jobs: this.store.list('play_job').filter(j => j.roomId === room.id).map(j => ({ id: j.id, actorId: j.actorId, status: j.status, error: j.error })) };
  }
  owner(roomId) { return this.project(this.store.require('play_room', roomId), 'self'); }
  byInvite(token) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) fail(404, 'invitation_missing', t('serverchat.playrooms.invitationNotFound'));
    const room = this.store.list('play_room').find(r => r.inviteHash === digest(token));
    if (!room) fail(404, 'invitation_missing', t('serverchat.playrooms.invitationMissing'));
    this.active(room); return room;
  }
  join(body) {
    fields(body, ['invite', 'nickname', 'clientId']);
    const room = this.byInvite(body.invite), name = draft(body.nickname, 32, t('serverchat.playrooms.labelNickname'));
    const accepted = this.store.idempotent(`play:join:${room.id}`, body.clientId, { nickname: name }, () => {
      const current = this.store.require('play_room', room.id); this.active(current);
      if (current.participants.filter(p => !p.isOwner && !p.removedAt).length >= current.maxGuests) fail(429, 'guest_limit', t('serverchat.playrooms.guestLimit'));
      const participant = { id: id('guest'), name, joinedAt: this.stamp() };
      current.participants.push(participant); current.version++; this.store.put('play_room', current);
      return { actorId: participant.id };
    });
    const current = this.store.require('play_room', room.id);
    if (!current.participants.some(p => p.id === accepted.actorId && !p.removedAt)) fail(401, 'guest_removed', t('serverchat.playrooms.guestRemoved'));
    const secret = randomBytes(32).toString('base64url');
    this.store.put('play_session', { id: digest(`${room.id}:${body.clientId}`), hash: digest(secret), roomId: room.id, actorId: accepted.actorId, expiresAt: room.expiresAt });
    this.changed(); return { secret, room: this.project(current, accepted.actorId) };
  }
  authenticate(roomId, cookie = '') {
    const room = this.store.require('play_room', roomId); this.active(room);
    const secret = cookie.split(';').map(x => x.trim()).find(x => x.startsWith(`${cookieName(roomId)}=`))?.split('=')[1];
    const session = secret && this.store.list('play_session').find(s => s.roomId === roomId && s.hash === digest(secret));
    if (!session || Date.parse(session.expiresAt) <= this.clock() || !room.participants.some(p => p.id === session.actorId && !p.removedAt)) fail(401, 'guest_session_missing', t('serverchat.playrooms.inviteLinkRequired'));
    return session.actorId;
  }
  action(roomId, actorId, body) {
    const room = this.store.require('play_room', roomId);
    const acknowledging = actorId === 'self' && body?.type === 'acknowledge';
    if (!acknowledging) this.active(room);
    const actor = room.participants.find(p => p.id === actorId && !p.removedAt);
    if (!actor) fail(401, 'guest_removed', t('serverchat.playrooms.alreadyLeft'));
    const allowed = { message: ['text'], vote: ['choiceId'], task: ['taskId', 'done'], notes: ['text', 'version'], close: [], remove: ['participantId'], acknowledge: ['jobId', 'confirmedStopped'] };
    if (!Object.hasOwn(allowed, body?.type)) fail(400, 'invalid_input', t('serverchat.playrooms.unsupportedAction'));
    if (['close', 'remove', 'acknowledge'].includes(body.type) && actorId !== 'self') fail(403, 'owner_required', t('serverchat.playrooms.ownerOnly'));
    fields(body, ['type', 'clientId', ...allowed[body.type]]);
    this.store.idempotent(`play:action:${roomId}:${actorId}`, body.clientId, body, () => {
      const current = this.store.require('play_room', roomId); if (!acknowledging) this.active(current);
      if (body.type === 'message') {
        const message = draft(body.text, 4000, t('serverchat.playrooms.labelMessage'));
        this.store.assertExecutorReady(current.backend);
        const jobs = this.store.list('play_job');
        if (jobs.some(j => j.backend === current.backend && j.status === 'unknown')) fail(409, 'execution_unknown', t('serverchat.playrooms.executionUnknown'));
        if (jobs.some(j => j.roomId === roomId && j.actorId === actorId && ['queued', 'running'].includes(j.status))) fail(409, 'reply_pending', t('serverchat.playrooms.replyPending'));
        if (current.turns >= current.maxTurns || current.messages.length >= 120) fail(429, 'turn_limit', t('serverchat.playrooms.turnLimit'));
        if (jobs.filter(j => ['queued', 'running'].includes(j.status)).length >= 20) fail(429, 'queue_full', t('serverchat.playrooms.queueFull'));
        current.messages.push({ id: id('pm'), actorId, name: actor.name, role: 'user', text: message, createdAt: this.stamp() }); current.turns++;
        this.store.put('play_job', { id: id('pj'), roomId, actorId, backend: current.backend, configuration: current.configuration, executionSnapshot: current.executionSnapshot, status: 'queued', createdAt: this.stamp(),
          context: { title: current.title, brief: current.brief, persona: current.persona, agentName: current.agentName, messages: structuredClone(current.messages.slice(-24)), board: structuredClone(current.board) } });
      } else if (body.type === 'vote') {
        if (!current.board.choices.some(c => c.id === body.choiceId)) fail(400, 'invalid_choice', t('serverchat.playrooms.choiceRequired'));
        for (const choice of current.board.choices) choice.votes = choice.votes.filter(id => id !== actorId);
        current.board.choices.find(c => c.id === body.choiceId).votes.push(actorId);
      } else if (body.type === 'task') {
        const task = current.board.tasks.find(t => t.id === body.taskId);
        if (!task || typeof body.done !== 'boolean') fail(400, 'invalid_task', t('serverchat.playrooms.taskRequired'));
        Object.assign(task, { done: body.done, updatedBy: actorId });
      } else if (body.type === 'notes') {
        if (body.version !== current.board.notesVersion) fail(409, 'notes_conflict', t('serverchat.playrooms.notesConflict'));
        current.board.notes = draft(body.text, 12000, t('serverchat.playrooms.labelSharedNotes'), true); current.board.notesVersion++;
      } else if (body.type === 'close') {
        current.closedAt = this.stamp(); this.cancel(roomId);
      } else if (body.type === 'remove') {
        const participant = current.participants.find(p => p.id === body.participantId && !p.isOwner && !p.removedAt);
        if (!participant) fail(400, 'invalid_guest', t('serverchat.playrooms.guestInRoomRequired'));
        participant.removedAt = this.stamp(); this.cancel(roomId, participant.id);
        // Anonymous display names are not durable identities. Retire the old
        // invitation as well so it cannot immediately mint a replacement actor.
        const token = randomBytes(32).toString('base64url');
        current.credential = { ...current.credential, credentialVersion: current.credential.credentialVersion + 1 };
        current.credential.credentialRef = this.store.vault.create(token, current.credential); current.inviteHash = digest(token);
      } else if (body.type === 'acknowledge') {
        const job = this.store.require('play_job', body.jobId);
        if (job.roomId !== roomId || job.status !== 'unknown' || body.confirmedStopped !== true) fail(409, 'review_required', t('serverchat.playrooms.reviewRequired'));
        this.store.put('play_job', { ...job, status: 'failed', error: '主人已核查原执行结束，没有重发。' });
      }
      current.version++; this.store.put('play_room', current); return { accepted: true };
    });
    this.changed(); this.kick(); return this.project(this.store.require('play_room', roomId), actorId);
  }
  cancel(roomId, actorId) {
    for (const job of this.store.list('play_job')) if (job.roomId === roomId && (!actorId || job.actorId === actorId) && ['queued', 'running'].includes(job.status)) {
      this.store.put('play_job', { ...job, status: job.status === 'running' ? 'stopping' : 'cancelled', finishedAt: this.stamp() }); this.running.get(job.id)?.abort();
    }
  }
  kick() {
    if (this.pumping || this.closed || this.suspended || !this.options.execute) return;
    this.pumping = this.pump().finally(() => { this.pumping = null; });
  }
  async pump() {
    while (!this.closed && !this.suspended) {
      const jobs = this.store.list('play_job');
      const job = jobs.reverse().find(j => { if (j.status !== 'queued') return false; try { this.store.assertExecutorReady(j.backend); return true; } catch { return false; } }); if (!job) return;
      const controller = new AbortController(); this.running.set(job.id, controller);
      try {
        const room = this.store.require('play_room', job.roomId); this.active(room);
        this.store.put('play_job', { ...job, status: 'running' }); this.changed();
        const result = await this.options.execute(structuredClone(job.context), controller.signal, job);
        const current = this.store.require('play_room', job.roomId); this.active(current);
        if (controller.signal.aborted || this.store.require('play_job', job.id).status !== 'running' || !current.participants.some(p => p.id === job.actorId && !p.removedAt)) { if (this.store.require('play_job', job.id).status === 'stopping') this.store.put('play_job', { ...job, status: 'cancelled', finishedAt: this.stamp() }); continue; }
        const reply = text(typeof result === 'string' ? result : result?.markdown, 12000, t('serverchat.playrooms.labelAssistantReply'));
        current.messages.push({ id: id('pm'), actorId: 'agent', role: 'assistant', name: current.agentName, text: this.store.vault.redactString(reply), createdAt: this.stamp() }); current.version++;
        this.store.put('play_room', current); this.store.put('play_job', { ...job, status: 'completed', finishedAt: this.stamp() });
      } catch (error) {
        const status = this.store.require('play_job', job.id).status;
        if (error.code === 'stop_unconfirmed' || ['running', 'queued', 'stopping'].includes(status)) this.store.put('play_job', { ...job, status: error.code === 'stop_unconfirmed' ? 'unknown' : controller.signal.aborted ? 'cancelled' : 'failed', error: error.code === 'stop_unconfirmed' ? '原执行的停止还未确认，请主人核查后继续。' : '这次没有收到可用回复。内容已保存，稍后可以再问。', finishedAt: this.stamp() });
      } finally { this.running.delete(job.id); this.changed(); }
    }
  }
  async listen() {
    if (this.server.listening) return this.server.address();
    if (this.closed) fail(503, 'host_unavailable', t('serverchat.playrooms.serviceStopped'));
    await new Promise((resolve, reject) => { this.server.once('error', reject); this.server.listen(this.options.port ?? 0, '127.0.0.1', () => { this.server.off('error', reject); resolve(); }); });
    return this.server.address();
  }
  async body(request) {
    if (request.headers['content-type'] !== 'application/json') fail(415, 'json_required', t('serverchat.playrooms.jsonRequired'));
    const chunks = []; let size = 0;
    for await (const chunk of request) { size += chunk.length; if (size > 80000) fail(413, 'input_limit', t('serverchat.playrooms.inputTooLong')); chunks.push(chunk); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(400, 'invalid_input', t('serverchat.playrooms.bodyInvalid')); }
  }
  async handle(request, response) {
    const json = (status, value) => { response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); response.end(JSON.stringify(value)); };
    response.setHeader('Cache-Control', 'no-store'); response.setHeader('Referrer-Policy', 'no-referrer'); response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const local = `http://127.0.0.1:${this.server.address()?.port}`, hosts = new Set([new URL(local).host, `localhost:${this.server.address()?.port}`, ...(this.publicOrigin ? [new URL(this.publicOrigin).host] : [])]);
      if (!hosts.has(request.headers.host)) fail(403, 'invalid_host', t('serverchat.playrooms.hostMismatch'));
      if (request.headers.origin && ![local, `http://localhost:${this.server.address()?.port}`, this.publicOrigin].includes(request.headers.origin)) fail(403, 'invalid_origin', t('serverchat.playrooms.originMismatch'));
      if (request.headers['sec-fetch-site'] === 'cross-site' && request.method !== 'GET') fail(403, 'invalid_origin', t('serverchat.playrooms.crossSiteBlocked'));
      const path = new URL(request.url, local).pathname; let match;
      const scoped = path.match(/^\/g-api\/(pr_[A-Za-z0-9_-]+)(?:\/actions)?$/);
      const rateActor = scoped ? `${scoped[1]}:${this.authenticate(scoped[1], request.headers.cookie)}` : `entry:${request.socket.remoteAddress}`;
      const bucket = Math.floor(this.clock() / 60000), rateKey = `${rateActor}:${bucket}`;
      for (const key of this.rate.keys()) if (!key.endsWith(`:${bucket}`)) this.rate.delete(key);
      const count = (this.rate.get(rateKey) || 0) + 1; this.rate.set(rateKey, count);
      if (count > 600) fail(429, 'rate_limit', t('serverchat.playrooms.rateLimited'));
      if (request.method === 'POST' && path === '/g-api/preview') {
        const body = await this.body(request); fields(body, ['invite']); const room = this.byInvite(body.invite);
        return json(200, { id: room.id, template: room.template, title: room.title, brief: room.brief, hostName: room.hostName, agentName: room.agentName, expiresAt: room.expiresAt, participantCount: room.participants.filter(p => !p.removedAt).length });
      }
      if (request.method === 'POST' && path === '/g-api/join') {
        const result = this.join(await this.body(request));
        const secure = this.publicOrigin && (request.headers.host === new URL(this.publicOrigin).host || request.headers.origin === this.publicOrigin);
        response.setHeader('Set-Cookie', `${cookieName(result.room.id)}=${result.secret}; Path=/g-api; HttpOnly; SameSite=Strict; Max-Age=${Math.max(1, Math.floor((Date.parse(result.room.expiresAt) - this.clock()) / 1000))}${secure ? '; Secure' : ''}`);
        return json(201, result.room);
      }
      if ((match = path.match(/^\/g-api\/(pr_[A-Za-z0-9_-]+)(\/actions)?$/))) {
        const actor = this.authenticate(match[1], request.headers.cookie);
        if (request.method === 'GET' && !match[2]) return json(200, this.project(this.store.require('play_room', match[1]), actor));
        if (request.method === 'POST' && match[2]) return json(200, this.action(match[1], actor, await this.body(request)));
      }
      if (request.method === 'GET' && (path === '/' || /^\/g\/pr_[A-Za-z0-9_-]+$/.test(path) || /^\/assets\/[A-Za-z0-9_.-]+$/.test(path))) {
        if (!this.options.staticDir) fail(404, 'web_unavailable', t('serverchat.playrooms.webUnavailable'));
        const root = await realpath(this.options.staticDir);
        let target;
        if (path.startsWith('/assets/')) target = join(root, path);
        else {
          for (const candidate of ['guest.html', 'guest/index.html']) { try { target = await realpath(join(root, candidate)); break; } catch {} }
        }
        const full = target && await realpath(target);
        if (!full || !full.startsWith(root + sep)) fail(404, 'not_found', t('serverchat.playrooms.notFound'));
        let bytes = await readFile(full);
        const extension = extname(full), types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml' };
        if (!types[extension]) fail(404, 'not_found', t('serverchat.playrooms.notFound'));
        if (extension === '.html') bytes = Buffer.from(bytes.toString().replace(/(?:\.\.\/|\.\/)+assets\//g, '/assets/'));
        response.writeHead(200, { 'Content-Type': types[extension] }); response.end(bytes); return;
      }
      fail(404, 'not_found', t('serverchat.playrooms.invitedRoomsOnly'));
    } catch (error) { if (!response.headersSent) json(error.status || 500, { error: { code: error.code || 'room_unavailable', message: error.status ? error.message : t('serverchat.playrooms.temporarilyUnavailable') } }); else response.end(); }
  }
  async close() {
    this.closed = true; for (const controller of this.running.values()) controller.abort();
    this.server.closeIdleConnections();
    await Promise.all([this.pumping, this.server.listening ? new Promise(r => this.server.close(r)) : null]);
  }
}
