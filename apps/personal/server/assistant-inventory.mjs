import { randomUUID } from 'node:crypto';
import { discoverLocalAgents, LOCAL_AGENT_IDS, localAgentScope } from './local-agents.mjs';
import { isKnownCliAgentId } from './local-agent-ids.mjs';
import { digest } from './store.mjs';

/** Join native inventory with installed server-owned catalog coordinates; never auto-add contacts. */
export function assistantInventory({ manager, deps = {}, discover = discoverLocalAgents }) {
  return async (force = false, forceQuota = false) => {
    if (!manager) return discover({ deps, force, forceQuota });
    const catalog = await manager.snapshot({ background: false });
    const launches = new Map();
    for (const entry of catalog.entries.filter(entry => entry.installed)) {
      const runtime = await manager.launch(entry.localAgentId);
      if (runtime) launches.set(entry.localAgentId, runtime);
    }
    const overrides = Object.fromEntries([...launches].filter(([id]) => isKnownCliAgentId(id)).map(([id, runtime]) => [id, runtime.command]));
    const found = await discover({ deps: { ...deps, commands: { ...deps.commands, ...overrides } }, force, forceQuota });
    return joinInventory(found, launches, catalog.entries);
  };
}

function joinInventory(found, launches, entries) {
  const profile = (id, runtime) => ({ agentId: id, agentManaged: true, defaults: { provider: null, model: null, thinking: null }, models: [], providers: [], thinkingLevels: [], modelThinkingLevels: {}, source: '沿用原助手的账号与模型配置', description: '通过 ACP 连接的本机助手', runtime, version: digest(JSON.stringify(runtime)).slice(0, 24) });
  const agents = found.agents.map(agent => {
    const runtime = launches.get(agent.id);
    if (!runtime) return agent;
    if (runtime.protocol !== 'acp') return { ...agent, profile: agent.profile ? { ...agent.profile, runtime } : agent.profile };
    const auth = ['configured', 'required'].includes(agent.auth?.status) ? agent.auth : { status: 'unknown' };
    return { ...agent, installed: true, version: runtime.version || agent.version, auth, execution: { supported: true, protocol: 'acp' }, profile: profile(agent.id, runtime) };
  });
  for (const entry of entries.filter(entry => entry.kind === 'acp' && entry.installed)) {
    const runtime = launches.get(entry.localAgentId);
    if (!runtime || runtime.protocol !== 'acp' || agents.some(agent => agent.id === entry.localAgentId)) continue;
    agents.push({ id: entry.localAgentId, name: entry.name, installed: true, version: entry.installedVersion, auth: { status: 'unknown' }, execution: { supported: true, protocol: 'acp' }, profile: profile(entry.localAgentId, runtime), setupUrl: entry.repository || '', loginCommandId: null });
  }
  return { ...found, agents };
}

// Each workspace owns one registry. Reads never schedule probes. Discovery
// publishes each adapter as soon as it finishes, then reconciles removals
// and the guide once, against the complete ordered snapshot.
export class AgentRegistry {
  rows = new Map();
  pending = new Map();
  confirmed = new Set();
  batches = new Set();
  started = false;
  closed = false;
  checkedAt = null;

  constructor({ store, manager, deps = {}, publish, scope = localAgentScope, discover = discoverLocalAgents }) {
    Object.assign(this, { store, manager, deps, publish, scope, discover });
    for (const { agent, checkedAt } of store.list('local_agent_observation')) {
      if (!agent) continue;
      this.rows.set(agent.id, agent);
      if (checkedAt > (this.checkedAt || '')) this.checkedAt = checkedAt;
    }
  }

  current(id) {
    return this.confirmed.has(id) ? this.rows.get(id) : undefined;
  }

  snapshot(ids) {
    const order = ids || [...LOCAL_AGENT_IDS, ...[...this.rows.keys()].filter(id => !LOCAL_AGENT_IDS.includes(id)).sort()];
    const agents = order.flatMap(id => {
      const row = this.rows.get(id);
      if (!row) return [];
      if (this.confirmed.has(id)) return row;
      const { quota, ...local } = row;
      return local;
    });
    return { checkedAt: this.checkedAt || new Date().toISOString(), agents,
      ...(ids ? { partial: true, removedIds: ids.filter(id => id.startsWith('acp_') && !this.rows.has(id)) } : {}), refreshing: this.batches.size > 0, ...(this.failed && { refreshFailed: true }) };
  }

  async read(id, entry, options) {
    const native = LOCAL_AGENT_IDS.includes(id);
    const plan = native && await this.manager?.nativeRuntime?.(id);
    const launch = plan ? plan.launch : await this.manager?.launch(id);
    if (!native && !launch) return;
    const command = plan?.command || launch?.command;
    const deps = command ? { ...this.deps, commands: { ...this.deps.commands, [id]: command } } : this.deps;
    const [runtime, found] = await Promise.all([launch, native ? this.discover({
      ...options, ids: [id], deps, includeQuota: options.forceQuota,
      versions: command ? new Map([[id, null]]) : undefined,
    }) : { agents: [] }]);
    if (runtime && found.agents[0]) found.agents[0].version = runtime.version;
    const launches = new Map(runtime ? [[id, runtime]] : []);
    const entries = entry && runtime ? [{ ...entry, kind: 'acp', installed: true, installedVersion: runtime.version, localAgentId: id }] : [];
    return joinInventory(found, launches, entries).agents[0];
  }

  async observe(id, entry, options) {
    const kind = 'local_agent_observation';
    const previous = this.store.get(kind, id);
    let before, agent;
    do {
      this.confirmed.delete(id);
      before = await this.scope(id, this.deps);
      if (this.closed) return;
      if (previous?.scope === before.key) this.confirmed.add(id);
      agent = await this.read(id, entry, options);
      if (this.closed) return;
      // A change during discovery invalidates the observation, even when
      // another caller joined the same in-flight task.
    } while (before.key !== (await this.scope(id, this.deps)).key);
    if (this.closed) return;
    if (!agent) {
      this.confirmed.delete(id);
      this.rows.delete(id);
      if (previous) {
        this.store.delete(kind, id);
        this.publish(this.snapshot([id]));
      }
      return;
    }
    // A random generation prevents A -> B -> A from reviving an old success.
    // Only this host stores the account hash. The execution sees an opaque version.
    const newBinding = previous ? previous.account !== before.account : Boolean(before.account);
    const generation = newBinding ? randomUUID() : previous?.generation;
    if (generation && agent.profile) {
      agent = { ...agent, profile: { ...agent.profile, version: digest(JSON.stringify([agent.profile.version, generation])).slice(0, 24) } };
    }
    const prior = this.rows.get(id);
    if (prior && previous?.scope === before.key && JSON.stringify(prior) === JSON.stringify(agent) && !options.force) {
      this.confirmed.add(id);
      return;
    }
    const checkedAt = this.checkedAt = new Date().toISOString();
    const { quota, ...durable } = agent;
    const knownVersion = this.manager?.knownVersion?.(agent.profile?.runtime?.command);
    this.store.put(kind, { id, scope: before.key, account: before.account, generation, agent: durable, checkedAt, knownVersion });
    this.rows.set(id, agent);
    this.confirmed.add(id);
    this.publish({ agents: [agent], checkedAt, partial: true });
  }

  ensure(id, entry, options) {
    const current = this.pending.get(id);
    // A foreground account request can follow a cheaper in-flight check.
    // Serialize instead of letting stale login or quota results race.
    if (current) {
      if ((options.forceQuota && !current.forceQuota) || (options.force && !current.force)) {
        return current.done.then(() => this.ensure(id, entry, options));
      }
      return current.done;
    }
    if (this.closed) return;
    const done = this.observe(id, entry, options).catch(error => {
      this.confirmed.delete(id);
      throw error;
    }).finally(() => this.pending.delete(id));
    this.pending.set(id, { ...options, done });
    return done;
  }

  async check(force = false, forceQuota = false, ids) {
    const catalog = ids?.every(id => LOCAL_AGENT_IDS.includes(id)) ? [] : await this.manager?.registryEntries() || [];
    const entries = new Map(catalog.map(entry => [entry.id, entry]));
    const selected = new Set(ids || [...LOCAL_AGENT_IDS, ...entries.keys(), ...this.rows.keys()]);
    const results = await Promise.allSettled([...selected].map(id => this.ensure(id, entries.get(id), {
      force, forceQuota, unchanged: !force,
    })));
    const failure = results.find(item => item.status === 'rejected');
    if (failure) throw failure.reason;
    return this.snapshot(ids);
  }

  refresh(force = false) {
    if (this.closed) return;
    this.started = true;
    // No cached proof or balance can cross the cheap local scope check.
    this.confirmed.clear();
    this.failed = false;
    const task = this.check(force).then(snapshot => {
      if (!this.closed) this.publish(snapshot);
    }).catch(() => { this.failed = true; }).finally(() => this.batches.delete(task));
    this.batches.add(task);
  }

  async close() {
    this.closed = true;
    await Promise.allSettled([...this.batches, ...Array.from(this.pending.values(), item => item.done)]);
  }
}
