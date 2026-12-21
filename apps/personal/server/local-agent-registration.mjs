import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { ownedACPProcessGroupAlive } from './acp-client.mjs';
import { ownedACPChildrenAlive } from './acp-runtime.mjs';
import { executeLocalAgent } from './local-agents.mjs';
import { APIError, digest, now } from './store.mjs';
import { t } from './i18n.mjs';

const processRecord = 'local_reply_process';
const route = 'contacts:local:add';
const started = 'contacts:local:started';
const problem = reason => new APIError(409, 'local_check_' + reason, t('localagents.check.' + reason));

function assertReady(store, agentId) {
  try { store.assertExecutorReady(agentId); }
  catch (error) {
    if (error.code === 'local_agent_stop_unconfirmed') throw problem('stop');
    throw error;
  }
}

function probeError(error) {
  switch (error?.code) {
    case 'gemini_license_required': return problem('geminiLicense');
    case 'gemini_consumer_access_ended': return problem('gemini');
    case 'authentication_required': case 'authentication_unknown': return problem('login');
    case 'provider_authentication_failed': return problem('credentials');
    case 'provider_unreachable': return problem('network');
    case 'provider_rate': return problem('rate');
    case 'provider_quota': return problem('quota');
    case 'provider_limit': return problem('limit');
    case 'timeout': case 'acp_setup_timeout': return problem('timeout');
    case 'stop_unconfirmed': return problem('stop');
    case 'cancelled': return problem('cancelled');
    case 'model_unavailable': case 'model_mismatch': return problem('model');
    case 'unsupported_cli_version': case 'local_check_setup': return problem('setup');
    case 'local_check_invalid': return problem('invalid');
    default: return problem('failed');
  }
}

// Only the server generates the request. A model can select an example, never
// write UI copy, declare permissions or supply an executable or a tool name.
export async function probeLocalReply({ store, deps, execute = executeLocalAgent, agentId, execution, signal }) {
  if (execute === executeLocalAgent && !execution) throw problem('setup');
  const challenge = randomUUID();
  const prompt = 'Pile In text reply check. Use no tools, files or prior conversations. ' +
    'Return only a JSON object. Copy the challenge into "challenge". In "example", choose one task you can help with in text: code, writing, planning or explain.\nchallenge: ' + challenge;
  const directory = await mkdtemp(join(store.dataDir, 'reply-check-'));
  const evidence = { id: basename(directory), agentId, pids: [] };
  let uncertain = false;
  try {
    const workspace = join(directory, 'work');
    await mkdir(workspace, { mode: 0o700 });
    signal.throwIfAborted();
    assertReady(store, agentId);
    const acp = execution?.runtime?.protocol === 'acp';
    // Keep the challenge workspace empty and ordinary conversations untouched.
    const replyInstructions = agentId === 'codex' && !acp ? join(directory, 'reply-instructions.txt') : undefined;
    if (replyInstructions) await writeFile(replyInstructions,
      'Perform the requested text-only verification. Do not call tools or read files. Return exactly the requested JSON object.',
      { mode: 0o600, flag: 'wx' });
    const result = await execute({
      id: agentId, prompt, workspace, executionSnapshot: execution, signal, deps,
      onProcess({ pid }) {
        if (!Number.isSafeInteger(pid) || pid < 2) return;
        evidence.pids.push(pid);
        store.put(processRecord, evidence);
      },
      ...(agentId === 'codex' && !acp ? { deviceAccess: 'chat', replyInstructions } : {}),
      ...(acp ? { conversationSession: {
        session: { id: randomUUID(), directory, adapter: { id: 'acp' } }, replyProbe: true,
        redact: value => store.vault.redactString(value), redactRecord: value => store.vault.redact(value),
      } } : {}),
    });
    signal.throwIfAborted();
    const text = result?.markdown?.trim() || '';
    let proof;
    try { proof = JSON.parse(text.replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1')); } catch { /* invalid proof */ }
    if (proof?.challenge !== challenge || result.verification?.permissionsDenied ||
        (result.identity?.agentId && result.identity.agentId !== agentId)) throw problem('invalid');
    const example = ['code', 'writing', 'planning', 'explain'].includes(proof.example) ? proof.example : 'explain';
    return { testedAt: now(), example };
  } catch (error) {
    uncertain = error?.code === 'stop_unconfirmed' || error?.stopUnconfirmed === true;
    if (uncertain) {
      store.put(processRecord, { ...evidence, uncertain: true });
      throw problem('stop');
    }
    throw error;
  } finally {
    if (!uncertain) {
      await rm(directory, { recursive: true, force: true });
      if (evidence.pids.length) store.delete(processRecord, evidence.id);
    }
  }
}

// Keep the model call outside SQLite transactions. A repeated POST waits for
// the same check, even after a transport timeout. A restart never re-sends it.
export class LocalAgentRegistration {
  active = new Map();
  constructor({ store, messenger, inventory, execute, deps, changed }) {
    Object.assign(this, { store, messenger, inventory, execute, deps, changed });
    for (const record of store.list(processRecord)) store.put(processRecord, { ...record, uncertain: true });
  }

  // Interrupted launches retain the launcher and the ACP child's separate
  // process group. Never signal a PID recovered from a previous session.
  async reconcile() {
    for (const record of this.store.list(processRecord)) {
      if ([...this.active.values()].some(task => task.running === record.agentId)) continue;
      // If startup stopped before reporting a launcher, the independent ACP
      // child receipt is still authoritative. An unreadable receipt blocks.
      if (!/^reply-check-[a-z0-9]+$/i.test(record.id) || !Array.isArray(record.pids)) continue;
      const directory = join(this.store.dataDir, record.id);
      if ((await Promise.all(record.pids.map(ownedACPProcessGroupAlive))).some(Boolean)
        || await ownedACPChildrenAlive(directory)) continue;
      await rm(directory, { recursive: true, force: true });
      this.store.delete(processRecord, record.id);
    }
  }

  get blockers() {
    return this.active.size + this.store.list(processRecord).filter(record =>
      ![...this.active.values()].some(task => task.running === record.agentId)).length;
  }

  async request(body) {
    const { cancel, ...input } = body;
    const key = input.clientId;
    const receipt = this.store.replay(route, key, input);
    if (receipt.found) return this.read(receipt.value);
    const reserved = this.store.replay(started, key, input);
    let task = this.active.get(key);
    if (reserved.found && !task) throw problem('interrupted');
    if (cancel) {
      if (!task) {
        // Cancellation can overtake the initial POST. Settle this key before a
        // delayed request can launch an assistant or consume model quota.
        this.messenger.localAgentIds(input);
        const { code, message, status } = problem('cancelled');
        return this.read(this.store.idempotent(route, key, input, () => ({ failure: { code, message, status } })));
      }
      task.controller.abort();
    }
    if (!task) {
      const ids = this.messenger.localAgentIds(input);
      if ([...this.active.values()].some(entry => ids.some(id => entry.ids.includes(id)))) throw problem('busy');
      const controller = new AbortController();
      this.store.idempotent(started, key, input, () => ({ startedAt: now() }));
      const done = this.verify(input, ids, controller.signal)
        .catch(error => {
          const failure = error instanceof APIError ? error : problem('failed');
          return this.store.idempotent(route, key, input, () => ({ failure: {
            code: failure.code, message: failure.message, status: failure.status,
          } }));
        }).finally(() => this.active.delete(key));
      task = { controller, done, ids };
      this.active.set(key, task);
    }
    let timer;
    try {
      const pending = new Promise(resolve => { timer = setTimeout(() => resolve({ pending: true }), 3000); });
      return this.read(await Promise.race([task.done, pending]));
    } finally { clearTimeout(timer); }
  }

  read(value) {
    if (value.failure) throw new APIError(value.failure.status, value.failure.code, value.failure.message);
    if (value.pending) return value;
    // A receipt proves adoption, never the current account. Older releases
    // persisted projections, so replay just their IDs through today's scope.
    const ids = value.contactIds || value.contacts.map(contact => contact.id);
    return { contacts: ids.map(id => this.messenger.publicContact(this.store.require('contact', id))) };
  }

  async verify(input, ids, signal) {
    const { store, messenger } = this;
    const snapshot = async () => {
      const detected = await this.inventory(true, false, ids);
      if (signal.aborted) throw problem('cancelled');
      messenger.sync(detected, { project: false });
      messenger.validateLocalAgents(ids, detected);
      const candidates = ids.map(agentId => {
        const contact = messenger.publicContact(store.require('contact', 'agent_' + agentId));
        if (contact.availability === 'login_required') throw problem('login');
        if (contact.availability !== 'ready' || contact.configurationError) throw problem('setup');
        assertReady(store, agentId);
        return { agentId, execution: contact.execution, check: contact.added === false || input.recheck === true };
      });
      return { detected, candidates };
    };
    await this.reconcile();
    if (this.store.list(processRecord).some(record => ids.includes(record.agentId))) throw problem('stop');
    const { detected, candidates } = await snapshot();
    const checks = new Map();
    for (const candidate of candidates.filter(item => item.check)) {
      const { agentId, execution } = candidate;
      this.active.get(input.clientId).running = agentId;
      try {
        const proof = await probeLocalReply({ store, deps: this.deps, execute: this.execute, agentId, execution, signal });
        checks.set(agentId, { ...proof, fingerprint: digest(JSON.stringify(execution)) });
      } catch (error) {
        if (error?.code === 'local_check_stop') throw error;
        if (signal.aborted) throw problem('cancelled');
        const failure = probeError(error);
        const contact = store.require('contact', 'agent_' + agentId);
        // A late failure must not replace evidence for a newer configuration.
        const fingerprint = digest(JSON.stringify(execution));
        const current = messenger.publicContact(contact);
        if (failure.code !== 'local_check_cancelled' && digest(JSON.stringify(current.execution)) === fingerprint) {
          store.put('contact', { ...contact, localReplyCheck: {
            failed: true, reason: failure.code.slice('local_check_'.length), testedAt: now(), fingerprint,
            ...(current.lastReplyAt && { lastSuccessAt: current.lastReplyAt }),
          } });
          this.changed();
        }
        throw failure;
      }
    }
    const fresh = checks.size ? await snapshot() : { detected, candidates };
    if (JSON.stringify(fresh.candidates) !== JSON.stringify(candidates)) throw problem('changed');
    if (signal.aborted) throw problem('cancelled');
    const receipt = store.idempotent(route, input.clientId, input, () => ({
      contactIds: messenger.addLocalAgents(input, fresh.detected, checks).map(contact => contact.id),
    }));
    this.changed();
    return receipt;
  }

  async close() {
    const tasks = [...this.active.values()];
    for (const task of tasks) task.controller.abort();
    await Promise.allSettled(tasks.map(task => task.done));
  }
}
