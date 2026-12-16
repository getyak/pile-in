import { cloudCardDevice as device } from './agent-card-sharing.mjs';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APIError } from './store.mjs';
import { t } from './i18n.mjs';

export const cloudActions = {
  'cloud-request-renewal': ['actorCode', 'cardId'],
  'cloud-list': ['actorCode'],
  'cloud-models': ['actorCode', 'apiKey', 'connectionId', 'baseUrl'],
  'cloud-create': ['actorCode', 'apiKey', 'connectionId', 'baseUrl', 'model', 'name', 'instructions', 'clientId'],
  'cloud-chat': ['actorCode', 'agentId'],
  'cloud-send': ['actorCode', 'agentId', 'text', 'clientId'],
  'cloud-share': ['actorCode', 'agentId', 'recipient', 'shareDuration', 'clientId'],
  'cloud-renew': ['actorCode', 'agentId', 'cardId', 'expectedExpiresAt', 'shareDuration', 'clientId'],
  'cloud-revoke': ['actorCode', 'agentId', 'cardId'],
  'cloud-delete': ['actorCode', 'agentId'],
};
const openAI = 'https://api.openai.com/v1';
const invalid = () => new APIError(400, 'invalid_input', t('serverfriends.service.invalidInput'));
const busy = () => new APIError(409, 'web_agent_busy', t('servererrors.webAgentBusy'));
const unavailable = () => new APIError(502, 'cloud_provider', t('servererrors.webAgentUnavailable'));
const field = (value, max = 128) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) throw invalid();
  return value.trim();
};
const modelPattern = /^[a-zA-Z0-9][-a-zA-Z0-9._:/]{0,127}$/;
function masterKey(dir) {
  const path = join(dir, 'cloud-agents.key');
  try { writeFileSync(path, randomBytes(32), { mode: 0o600, flag: 'wx' }); }
  catch (err) { if (err.code !== 'EEXIST') throw err; }
  const key = readFileSync(path);
  if (key.length !== 32) throw unavailable();
  return key;
}

export class CloudAgents {
  constructor(cards, dir, { fetch: request = fetch, endpoints = [] } = {}) {
    this.cards = cards;
    this.db = cards.db;
    this.dir = dir;
    this.request = request;
    this.urls = [openAI, ...endpoints.filter(site => {
      const url = new URL(site);
      return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
    })];
    this.allowedEndpoints = new Set(this.urls);
    this.active = new Map();
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS cloud_connections(
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, url TEXT NOT NULL, secret BLOB NOT NULL, hint TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cloud_agents(
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, connection TEXT NOT NULL REFERENCES cloud_connections(id),
        name TEXT NOT NULL, model TEXT NOT NULL, instructions TEXT NOT NULL, client TEXT NOT NULL, UNIQUE(owner,client));
      CREATE TABLE IF NOT EXISTS cloud_turns(
        agent TEXT NOT NULL REFERENCES cloud_agents(id) ON DELETE CASCADE, client TEXT NOT NULL,
        question TEXT NOT NULL, answer TEXT, PRIMARY KEY(agent,client));
      UPDATE cloud_turns SET answer='' WHERE answer IS NULL;
      CREATE INDEX IF NOT EXISTS cloud_agents_owner ON cloud_agents(owner);
      UPDATE agent_card_jobs SET status='failed' WHERE status='running' AND conversation_id IN
        (SELECT c.id FROM agent_card_conversations c JOIN agent_cards a ON a.id=c.card_id WHERE a.device='${device}');
      UPDATE agent_card_messages SET status='failed' WHERE status='running' AND id IN
        (SELECT id FROM agent_card_jobs WHERE status='failed');
    `);
    this.kick();
  }

  seal(owner, id, url, key) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', masterKey(this.dir), iv);
    cipher.setAAD(Buffer.from(JSON.stringify([owner, id, url])));
    return Buffer.concat([iv, cipher.update(key), cipher.final(), cipher.getAuthTag()]);
  }

  connection(owner, input) {
    if (!input.connectionId) {
      const url = input.baseUrl ?? openAI;
      const key = field(input.apiKey, 1024);
      if (!this.allowedEndpoints.has(url) || !/^[!-~]+$/.test(key)) throw invalid();
      return { url, key, id: randomUUID() };
    }
    if (input.apiKey || input.baseUrl) throw invalid();
    const row = this.db.prepare('SELECT * FROM cloud_connections WHERE owner=? AND id=?').get(owner, field(input.connectionId));
    if (!row || !this.allowedEndpoints.has(row.url)) throw invalid();
    const { secret, id, url } = row;
    const cipher = createDecipheriv('aes-256-gcm', masterKey(this.dir), secret.slice(0, 12));
    cipher.setAAD(Buffer.from(JSON.stringify([owner, id, url])));
    cipher.setAuthTag(secret.slice(-16));
    return { id, url, key: Buffer.concat([cipher.update(secret.slice(12, -16)), cipher.final()]).toString() };
  }

  async provider({ url, key }, body) {
    try {
      const response = await this.request(url + (body ? '/responses' : '/models'), {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(body ? 90000 : 6500),
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        ...(body && { body: JSON.stringify(body) }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (!body) {
          const code = [401, 403].includes(response.status) ? 'model_auth' :
            response.status === 404 ? 'model_path' : response.status === 429 ? 'model_rate' : 'model_list';
          throw new APIError(502, code, t('servererrors.webAgentUnavailable'));
        }
        throw unavailable();
      }
      return await response.json();
    } catch (error) {
      if (error instanceof APIError) throw error;
      throw unavailable();
    }
  }

  list(owner, origin) {
    const connections = this.db.prepare('SELECT id,url,hint FROM cloud_connections WHERE owner=?').all(owner);
    const agents = this.db.prepare('SELECT id,name,model,connection FROM cloud_agents WHERE owner=? ORDER BY rowid DESC').all(owner);
    const shares = this.cards.cards({ code: owner, device }, origin, true)
      .map(({ id, localAgentId, recipient, expiresAt, renewable }) => ({ id, agentId: localAgentId, recipient, expiresAt, renewable,
        requested: this.cards.renewalRequested(id) }));
    return { agents, connections, shares, endpoints: this.urls };
  }

  agent(owner, id) {
    const row = this.db.prepare('SELECT * FROM cloud_agents WHERE owner=? AND id=?').get(owner, field(id));
    if (!row) throw invalid();
    return row;
  }

  async act(input, session, origin, recheck) {
    const { action, clientId, agentId } = input;
    const owner = session.code;
    const source = { code: owner, device };
    if (action === 'cloud-request-renewal') return this.cards.requestCloudRenewal(session, input.cardId);
    if (action === 'cloud-list') return this.list(owner, origin);
    if (action === 'cloud-models' || action === 'cloud-create') {
      const connection = this.connection(owner, input);
      const { data } = await this.provider(connection);
      recheck();
      if (!Array.isArray(data)) throw unavailable();
      const models = [...new Set(data.map(item => item?.id).filter(id => typeof id === 'string' && modelPattern.test(id) && id !== connection.key))].sort();
      if (action === 'cloud-models') return { models };
      const name = field(input.name, 80);
      const instructions = input.instructions ? field(input.instructions, 3000) : '';
      const model = field(input.model);
      if (!models.includes(model)) throw invalid();
      const id = this.cards.directory.transaction(() => {
        const old = this.db.prepare('SELECT * FROM cloud_agents WHERE owner=? AND client=?').get(owner, field(clientId));
        if (old) {
          if (this.connection(owner, { connectionId: old.connection }).url !== connection.url || old.name !== name || old.model !== model || old.instructions !== instructions ||
            (input.connectionId && input.connectionId !== old.connection) ||
            this.connection(owner, { connectionId: old.connection }).key !== connection.key) throw invalid();
          return old.id;
        }
        if (this.db.prepare('SELECT count(*) n FROM cloud_agents WHERE owner=?').get(owner).n >= 64) throw invalid();
        const { id, url, key } = connection;
        if (!input.connectionId) this.db.prepare('INSERT INTO cloud_connections VALUES(?,?,?,?,?)')
          .run(id, owner, url, this.seal(owner, id, url, key), key.length > 12 ? key.slice(-4) : '••••');
        const created = randomUUID();
        this.db.prepare('INSERT INTO cloud_agents VALUES(?,?,?,?,?,?,?)').run(created, owner, id, name, model, instructions, clientId);
        return created;
      });
      return { ...this.list(owner, origin), created: id };
    }
    const agent = this.agent(owner, agentId);
    if (action === 'cloud-send' || action === 'cloud-chat') {
      if (action === 'cloud-send') {
        const question = field(input.text, 8000);
        const old = this.db.prepare('SELECT question FROM cloud_turns WHERE agent=? AND client=?').get(agentId, field(clientId));
        if (old && old.question !== question) throw invalid();
        if (!old) {
          if (this.db.prepare('SELECT 1 FROM cloud_turns WHERE agent=? AND answer IS NULL').get(agentId)) throw busy();
          this.db.prepare('INSERT INTO cloud_turns VALUES(?,?,?,NULL)').run(agentId, clientId, question);
          this.kick();
        }
      }
      return { turns: this.db.prepare('SELECT client,question,answer FROM cloud_turns WHERE agent=? ORDER BY rowid DESC LIMIT 30').all(agentId).reverse() };
    }
    if (action === 'cloud-share') {
      const duplicate = this.db.prepare(`SELECT 1 FROM agent_cards a WHERE owner=? AND device=? AND local_agent_id=?
        AND recipient=? AND revoked=0 AND client_id<>? AND (share_open_until IS NULL OR share_open_until>?)
        AND NOT EXISTS (SELECT 1 FROM agent_card_declines d WHERE d.card_id=a.id)`)
        .get(owner, device, agentId, field(input.recipient), field(clientId), this.cards.clock());
      if (duplicate) throw invalid();
      this.cards.create({ ...input, localAgentId: agentId, name: agent.name, audience: 'friend' }, source, origin);
    } else if (action === 'cloud-renew') {
      this.cards.renew({ ...input, localAgentId: agentId }, source);
    } else if (action === 'cloud-revoke') {
      this.cards.revoke({ ...input, localAgentId: agentId }, source);
    } else if (action === 'cloud-delete') {
      for (const share of this.list(owner, origin).shares.filter(s => s.agentId === agentId)) {
        this.cards.revoke({ cardId: share.id, localAgentId: agentId }, source);
      }
      this.db.prepare('DELETE FROM cloud_agents WHERE id=?').run(agentId);
      this.db.prepare('DELETE FROM cloud_connections WHERE id=? AND NOT EXISTS (SELECT 1 FROM cloud_agents WHERE connection=?)')
        .run(agent.connection, agent.connection);
    } else throw invalid();
    return this.list(owner, origin);
  }

  async reply(agent, history, question) {
    const connection = this.connection(agent.owner, { connectionId: agent.connection });
    const result = await this.provider(connection, {
      model: agent.model, store: false, max_output_tokens: 3000,
      ...(agent.instructions && { instructions: agent.instructions }),
      input: [...history, { role: 'user', content: question }],
    });
    const text = result.output?.flatMap(item => item.type === 'message' ? item.content : [])
      .filter(part => part.type === 'output_text').map(part => part.text).join('\n').trim();
    if (!text || text.includes(connection.key)) throw unavailable();
    return text.slice(0, 12000);
  }

  kick() {
    if (this.closed || this.scheduled) return;
    this.scheduled = setImmediate(() => {
      this.scheduled = null;
      if (this.closed) return;
      const owners = this.db.prepare(`SELECT DISTINCT a.owner FROM cloud_agents a JOIN cloud_turns t ON t.agent=a.id WHERE t.answer IS NULL
        UNION SELECT a.owner FROM agent_card_jobs j JOIN agent_card_conversations c ON c.id=j.conversation_id
        JOIN agent_cards a ON a.id=c.card_id WHERE a.device=? AND j.status='queued' AND j.deadline>?`).all(device, this.cards.clock());
      for (const { owner } of owners) {
        const source = { code: owner, device };
        const turns = this.db.prepare(`SELECT a.*,t.question,t.client AS turn FROM cloud_agents a JOIN cloud_turns t
          ON t.agent=a.id WHERE a.owner=? AND t.answer IS NULL`).all(owner);
        for (const agent of turns) this.run(owner, agent.id, () => this.ownerReply(agent));
        for (const job of this.cards.work(source).jobs) this.run(owner, job.id, () => this.friendReply(source, job));
      }
    });
  }

  run(owner, id, task) {
    if (this.active.has(id) || this.active.size >= 16 || [...this.active.values()].filter(entry => entry.owner === owner).length >= 3) return;
    const promise = task().catch(() => {
      // A failed authorization or a malformed provider reply must never replay a paid request.
      this.db.prepare("UPDATE agent_card_jobs SET status='failed' WHERE id=? AND status IN ('queued','running')").run(id);
      this.db.prepare("UPDATE agent_card_messages SET status='failed' WHERE id=? AND status IN ('queued','running')").run(id);
    }).finally(() => {
      this.active.delete(id);
      this.kick();
    });
    this.active.set(id, { promise, owner });
  }

  async friendReply(source, job) {
    const input = { jobId: job.id, claim: randomBytes(32).toString('base64url') };
    const { context } = this.cards.claim(input, source);
    let result;
    try {
      const history = context.history.map(m => ({ role: m.role === 'agent' ? 'assistant' : 'user', content: m.text }));
      result = { text: await this.reply(this.agent(source.code, job.localAgentId), history, context.request) };
    } catch { result = { failed: true }; }
    // finish revalidates the audience, friendship and expiry after the network call.
    this.cards.finish({ ...input, ...result }, source);
  }

  async ownerReply(agent) {
    let answer = '';
    try {
      const rows = this.db.prepare("SELECT question,answer FROM cloud_turns WHERE agent=? AND answer<>'' ORDER BY rowid DESC LIMIT 10").all(agent.id);
      answer = await this.reply(agent, rows.reverse().flatMap(row => [
        { role: 'user', content: row.question }, { role: 'assistant', content: row.answer },
      ]), agent.question);
    } catch { /* Never expose provider error bodies. */ }
    this.db.prepare('UPDATE cloud_turns SET answer=? WHERE agent=? AND client=?').run(answer, agent.id, agent.turn);
  }

  async close() {
    this.closed = true;
    clearImmediate(this.scheduled);
    await Promise.all([...this.active.values()].map(entry => entry.promise));
  }
}
