import { t } from './i18n.mjs';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APIError } from './store.mjs';

const queuedLifetime = 7 * 24 * 60 * 60_000;
const receiptLifetime = 30 * 24 * 60 * 60_000;
const authorizationWindow = 4_000;
const maximumPendingSends = 24;
const maximumReceipts = 10_000;
const stoppedState = "CASE WHEN claim_hash IS NULL THEN 'unavailable' ELSE 'unknown' END";
const busy = () => new APIError(429, 'owned_workspace_busy', t('servererrors.ownedWorkspaceBusy'));
const unavailable = () => new APIError(404, 'owned_workspace_unavailable', t('servererrors.ownedWorkspaceUnavailable'));
const conflicted = () => new APIError(409, 'owned_workspace_changed', t('servererrors.ownedWorkspaceChanged'));

export class OwnedWorkspaceSendQueue {
  constructor(db, dataDir, onChange = null) {
    this.db = db;
    this.onChange = onChange;
    this.keyPath = join(dataDir, 'owned-workspace-send.key');
    db.exec(`
      CREATE TABLE IF NOT EXISTS owned_workspace_sends (
        owner TEXT NOT NULL,
        source_id TEXT NOT NULL,
        client_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        sender_session TEXT REFERENCES friend_login_sessions(token_hash) ON DELETE SET NULL,
        request_hash TEXT,
        payload TEXT,
        state TEXT NOT NULL CHECK(state IN ('queued','delivered','canceled','unavailable','unknown')),
        message_id TEXT,
        claim_hash TEXT,
        claim_epoch INTEGER,
        claim_expires_at INTEGER,
        expires_at INTEGER NOT NULL,
        prior_activity INTEGER,
        PRIMARY KEY(owner,source_id,client_id),
        FOREIGN KEY(owner,source_id) REFERENCES mobile_sources(owner,source_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS owned_workspace_send_expiry ON owned_workspace_sends(expires_at);
      CREATE INDEX IF NOT EXISTS owned_workspace_send_pending ON owned_workspace_sends(owner,source_id)
        WHERE state='queued';
      CREATE TRIGGER IF NOT EXISTS owned_workspace_send_agent_removed
      AFTER UPDATE OF agents ON mobile_sources WHEN OLD.agents != NEW.agents
      BEGIN
        UPDATE owned_workspace_sends SET state=${stoppedState},payload=NULL,sender_session=NULL
          WHERE owner=NEW.owner AND source_id=NEW.source_id AND state='queued'
            AND agent_id NOT IN (SELECT json_extract(value,'$.id') FROM json_each(NEW.agents));
      END;
    `);
    const columns = db.prepare('PRAGMA table_info(owned_workspace_sends)').all();
    if (!columns.some(column => column.name === 'prior_activity')) {
      db.exec('ALTER TABLE owned_workspace_sends ADD COLUMN prior_activity INTEGER');
    }
  }

  key() {
    let stat = lstatSync(this.keyPath, { throwIfNoEntry: false });
    if (!stat) {
      if (this.db.prepare('SELECT 1 FROM owned_workspace_sends WHERE payload IS NOT NULL OR request_hash IS NOT NULL LIMIT 1').get()) {
        throw new Error('Missing workspace send encryption key');
      }
      try { writeFileSync(this.keyPath, randomBytes(32), { flag: 'wx', mode: 0o600 }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      stat = lstatSync(this.keyPath);
    }
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size !== 32) throw new Error('Invalid workspace send encryption key');
    const key = readFileSync(this.keyPath);
    if (key.length !== 32) throw new Error('Invalid workspace send encryption key');
    return key;
  }

  binding(source, target) {
    return JSON.stringify([source.owner, source.source_id, target.clientId, target.agentId, target.threadId]);
  }

  seal(binding, text) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    cipher.setAAD(Buffer.from(binding));
    const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
  }

  unseal(binding, payload) {
    const bytes = Buffer.from(payload, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', this.key(), bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(binding));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
  }

  expire(now) {
    const stopped = this.db.prepare(`SELECT owner,source_id,client_id FROM owned_workspace_sends
      WHERE state='queued' AND (expires_at<=? OR NOT EXISTS (
        SELECT 1 FROM friend_login_sessions s WHERE s.token_hash=sender_session AND s.expires_at>?
      ))`).all(now, now);
    // Keep outcome metadata longer than the pending text so a late retry can still resolve the same send.
    this.db.prepare(`UPDATE owned_workspace_sends SET state=${stoppedState},payload=NULL,sender_session=NULL,expires_at=?
      WHERE state='queued' AND (expires_at<=? OR NOT EXISTS (
        SELECT 1 FROM friend_login_sessions s WHERE s.token_hash=sender_session AND s.expires_at>?
      ))`).run(now + receiptLifetime, now, now);
    this.db.prepare("DELETE FROM owned_workspace_sends WHERE state!='queued' AND expires_at<=?").run(now);
    this.notifyStopped(stopped);
  }

  // The account_im_send_state trigger updates or removes the accepted account
  // message in the same transaction. Those rows belong to the account history,
  // so the account revision must advance with them.
  notifyStopped(rows) {
    if (!this.onChange || !rows?.length) return;
    const event = this.db.prepare(`SELECT 1 FROM account_im_events
      WHERE owner=? AND executor=? AND client_id=? AND local_id IS NULL LIMIT 1`);
    const owners = new Set();
    for (const row of rows) {
      if (event.get(row.owner, row.source_id, row.client_id)) owners.add(row.owner);
    }
    for (const owner of owners) this.onChange(owner);
  }

  find(source, target) {
    const row = this.db.prepare('SELECT * FROM owned_workspace_sends WHERE owner=? AND source_id=? AND client_id=?')
      .get(source.owner, source.source_id, target.clientId);
    if (row && (row.agent_id !== target.agentId || row.thread_id !== target.threadId)) throw conflicted();
    return row;
  }

  project(row, sourceOnline) {
    if (row.state === 'queued') return { state: row.claim_hash ? 'delivering' : 'queued', sourceOnline };
    if (row.state === 'delivered') return { state: row.state, messageId: row.message_id };
    return { state: row.state };
  }

  checkReceiptCapacity(source) {
    const count = this.db.prepare('SELECT count(*) AS count FROM owned_workspace_sends WHERE owner=?').get(source.owner);
    if (count.count >= maximumReceipts) throw busy();
  }

  enqueue(source, target, text, row, sessionHash, sourceOnline, now) {
    const binding = this.binding(source, target);
    if (row?.state === 'canceled' && !row.request_hash) return this.project(row, sourceOnline);
    const content = JSON.stringify(text);
    const fingerprint = createHmac('sha256', this.key()).update(binding).update(content).digest('hex');
    if (row) {
      if (row.request_hash !== fingerprint) throw conflicted();
      return this.project(row, sourceOnline);
    }
    this.checkReceiptCapacity(source);
    const queued = this.db.prepare("SELECT count(*) AS count FROM owned_workspace_sends WHERE owner=? AND state='queued'").get(source.owner);
    if (queued.count >= maximumPendingSends) throw busy();
    const payload = this.seal(binding, content);
    this.db.prepare(`INSERT INTO owned_workspace_sends
      (owner,source_id,client_id,agent_id,thread_id,sender_session,request_hash,payload,state,expires_at)
      VALUES (?,?,?,?,?,?,?,?,'queued',?)`).run(source.owner, source.source_id, target.clientId, target.agentId,
      target.threadId, sessionHash, fingerprint, payload, now + queuedLifetime);
    return { state: 'queued', sourceOnline };
  }

  rememberActivity(source, target, at) {
    if (!Number.isFinite(at) || at < 0) return;
    this.db.prepare('UPDATE owned_workspace_sends SET prior_activity=? WHERE owner=? AND source_id=? AND client_id=?')
      .run(at, source.owner, source.source_id, target.clientId);
  }

  // A queued send returns to the activity the thread had before the earliest
  // still-pending send accepted, so canceling a chain restores one baseline.
  baselineActivity(source, target) {
    const row = this.db.prepare(`SELECT min(prior_activity) AS prior FROM owned_workspace_sends
      WHERE owner=? AND source_id=? AND agent_id=? AND thread_id=? AND state='queued' AND prior_activity IS NOT NULL`)
      .get(source.owner, source.source_id, target.agentId, target.threadId);
    return Number.isFinite(row?.prior) ? row.prior : null;
  }

  cancel(source, target, row, sourceOnline, now) {
    if (row) {
      // A source may have saved the original message and lost its acknowledgement.
      if (row.state !== 'queued' || row.claim_hash) return this.project(row, sourceOnline);
      this.settle(row, 'canceled', null, now);
    } else {
      // Reserve this identifier even when cancel won a race with the original enqueue.
      this.checkReceiptCapacity(source);
      this.db.prepare(`INSERT INTO owned_workspace_sends
        (owner,source_id,client_id,agent_id,thread_id,state,expires_at) VALUES (?,?,?,?,?,'canceled',?)`)
        .run(source.owner, source.source_id, target.clientId, target.agentId, target.threadId, now + receiptLifetime);
    }
    return { state: 'canceled' };
  }

  claimable(source, epoch, proof, now) {
    const first = this.db.prepare(`SELECT q.rowid,q.claim_epoch,q.claim_hash,q.claim_expires_at,
      q.expires_at AS payload_expires_at,s.expires_at AS sender_expires_at FROM owned_workspace_sends q
      JOIN friend_login_sessions s ON s.token_hash=q.sender_session AND s.expires_at>?
      WHERE q.owner=? AND q.source_id=? AND q.state='queued' AND q.expires_at>?
      ORDER BY q.rowid LIMIT 1`).get(now, source.owner, source.source_id, now);
    if (first && (first.claim_epoch !== epoch || first.claim_hash === proof || first.claim_expires_at <= now)) return first;
  }

  claim(source, agents, epoch, proof, now, claimLifetime, publisherDeadline, supportsDirectories) {
    const next = this.claimable(source, epoch, proof, now);
    if (!next) return { request: null };
    const claimExpiry = now + claimLifetime;
    const validForMs = Math.floor(Math.min(now + authorizationWindow, claimExpiry, publisherDeadline,
      next.sender_expires_at, next.payload_expires_at) - now);
    if (validForMs < 1) return { request: null };
    const row = this.db.prepare('SELECT * FROM owned_workspace_sends WHERE rowid=?').get(next.rowid);
    if (!agents.has(row.agent_id)) {
      this.settle(row, row.claim_hash ? 'unknown' : 'unavailable', null, now);
      this.notifyStopped([row]);
      return { request: null };
    }
    const target = { clientId: row.client_id, agentId: row.agent_id, threadId: row.thread_id };
    const payload = JSON.parse(this.unseal(this.binding(source, target), row.payload));
    // Legacy publishers cannot be allowed to ignore a requested execution target.
    if (typeof payload !== 'string' && !supportsDirectories) {
      this.settle(row, row.claim_hash ? 'unknown' : 'unavailable', null, now);
      this.notifyStopped([row]);
      return { request: null };
    }
    const content = typeof payload === 'string' ? { text: payload } : payload;
    this.db.prepare('UPDATE owned_workspace_sends SET claim_hash=?,claim_epoch=?,claim_expires_at=? WHERE rowid=?')
      .run(proof, epoch, claimExpiry, next.rowid);
    return { request: { ...target, ...content }, validForMs };
  }

  settle(row, state, messageId, now) {
    this.db.prepare(`UPDATE owned_workspace_sends SET state=?,message_id=?,payload=NULL,sender_session=NULL,expires_at=?
      WHERE owner=? AND source_id=? AND client_id=?`)
      .run(state, messageId, now + receiptLifetime, row.owner, row.source_id, row.client_id);
  }

  finish(source, target, proof, epoch, state, messageId, now) {
    const row = this.find(source, target);
    if (!row || row.claim_hash !== proof || row.claim_epoch !== epoch) throw unavailable();
    if (row.state === 'unknown') {
      if (row.claim_expires_at <= now) throw unavailable();
      // An authenticated positive receipt can resolve an ambiguous commit without dispatching again.
      if (state === 'delivered') this.settle(row, state, messageId, now);
    } else if (row.state !== 'queued') {
      if (row.state !== state || row.message_id !== messageId) throw conflicted();
    } else {
      if (row.claim_expires_at <= now) throw unavailable();
      this.settle(row, state, messageId, now);
      if (state !== 'delivered') this.notifyStopped([row]);
    }
    return { ok: true };
  }

  withdraw(source, now) {
    this.db.prepare(`UPDATE owned_workspace_sends SET state=${stoppedState},payload=NULL,sender_session=NULL,expires_at=?
      WHERE owner=? AND source_id=? AND state='queued'`).run(now + receiptLifetime, source.owner, source.source_id);
  }
}
