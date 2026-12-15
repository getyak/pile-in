import { t, withRequestLocale } from './i18n.mjs';
import { stat } from 'node:fs/promises';
import { basename, join, relative, sep, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { APIError, digest, id, now, terminal } from './store.mjs';
import { ExecutionDirectoryHost, directoryError } from './execution-directory-host.mjs';

const locations = 'execution_location';
const ownerId = 'self';
const inherit = 'inherit';
const cliAgents = new Set(['codex', 'claude', 'pi']);
const unavailable = (message = t('servererrors.directoryUnavailable')) => new APIError(409, 'working_directory_unavailable', message);
const bindingOf = contact => JSON.stringify(contact?.binding || null);
const registry = 'agent_execution_project';
const preferences = 'agent_execution_preference';
const invalid = () => new APIError(400, 'invalid_directory', t('servererrors.invalidDirectory'));
const changed = () => new APIError(409, 'directory_conflict', t('servererrors.directoryConflict'));
const live = run => !terminal.includes(run.status) || run.requiresReconciliation || run.stopUnconfirmed;

async function exists(path) {
  try { await stat(path); return true; }
  catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return false;
    throw error;
  }
}

export class AgentExecutionProjects {
  constructor(store, projects, enabled, helper) {
    this.host = new ExecutionDirectoryHost(helper);
    this.store = store;
    this.projects = projects;
    this.enabled = enabled;
    this.ownerScope = () => undefined;
    this.busy = () => false;
  }

  assertEnabled() {
    if (!this.enabled) throw new APIError(404, 'not_found', t('servererrors.directoryDesktopOnly'));
  }

  contact(contactId) {
    this.assertEnabled();
    const contact = this.store.get('contact', contactId);
    if (contact?.kind !== 'agent' || contact.binding?.type !== 'local' ||
        contact.added === false || contact.systemRole || contact.externalGuest || contact.groupLegacy) throw unavailable();
    const backendId = contact.binding.localAgentId;
    const backend = this.store.get('contact', `agent_${backendId}`);
    if (!cliAgents.has(backendId) && backend?.profile?.runtime?.protocol !== 'acp') throw unavailable();
    return contact;
  }

  peer(thread) {
    if (thread.kind !== 'direct' || thread.purpose || thread.sharedAgent || thread.federatedAgentScope || thread.taskTeam ||
        thread.memberIds?.length !== 2 || !thread.memberIds.includes(ownerId)) throw unavailable();
    return this.contact(thread.memberIds.find(id => id !== ownerId));
  }

  project(projectId) {
    const permitted = typeof projectId === 'string' && this.store.get('agent_execution_project', projectId);
    const project = permitted && this.store.get('project_resource', projectId);
    if (!project) throw unavailable(t('servererrors.directoryRegister'));
    return project;
  }

  async register(path, assertCurrent) {
    this.assertEnabled();
    const inspected = await this.projects.inspect(path);
    const { root } = inspected;
    const { current, identity } = await this.host.probe(root);
    if (current.device !== inspected.device || current.inode !== inspected.inode) throw directoryError('changed');
    assertCurrent();
    return this.store.transaction(() => {
      const existing = this.store.list(locations).find(item => this.host.same(item.identity, identity) &&
        this.store.get(registry, item.id));
      if (existing) return this.view(this.recordLocation(this.project(existing.id), current, existing));
      // Never attach a newly selected folder to a legacy ID or another
      // independent project grant, even if every component of its path matches.
      const project = this.store.put('project_resource', { id: id('project'), root,
        device: current.device, inode: current.inode, name: basename(root), version: 1,
        executionOnly: true, createdAt: now(), mode: 'read_only' });
      this.store.put(registry, { id: project.id, registration: randomUUID() });
      return this.view(this.recordLocation(project, current, { id: project.id, identity, revision: 0 }));
    });
  }

  recordLocation(project, current, previous) {
    if (previous.revision && current.root === project.root && current.device === project.device) return project;
    const revision = previous.revision + 1;
    const at = now();
    this.store.put(locations, { ...previous, revision, at });
    this.store.put('execution_location_history', { id: project.id + ':' + revision, root: current.root, at });
    return this.store.put('project_resource', { ...project, root: current.root, device: current.device });
  }

  async resolve(projectId) {
    const project = this.project(projectId);
    const saved = this.store.get(locations, projectId);
    if (!saved || !project.executionOnly) throw directoryError('legacy');
    const { current } = await this.host.probe(project.root, saved.identity);
    return this.store.transaction(() => {
      const latest = this.project(projectId);
      const location = this.store.get(locations, projectId);
      if (location?.revision !== saved.revision && (latest.root !== current.root || latest.device !== current.device)) {
        throw directoryError('changed');
      }
      return this.recordLocation(latest, current, location);
    });
  }

  async status(projectId) {
    try {
      await this.resolve(projectId);
      return { available: true, state: 'ready', checkedAt: now() };
    } catch (error) {
      if (!error.directoryStatus && error.code !== 'working_directory_unavailable') throw error;
      return { ...(error.directoryStatus || directoryError('changed').directoryStatus), checkedAt: now() };
    }
  }

  directoryFailure(run) {
    if (!run?.workingProject || run.workingProject.remoteKey || run.directoryDispatch || run.status !== 'blocked' ||
        run.deliveryState !== 'not_sent' || run.requiresReconciliation || run.stopUnconfirmed || run.cancelPending) return false;
    // Older clients persisted this specific pre-launch failure without a code.
    const legacy = run.workingProject.locationRevision === undefined &&
      run.error === withRequestLocale({}, () => t('servererrors.directoryMoved'));
    if (!run.directoryBlocked && !legacy) return false;
    const receipt = this.store.get('conversation_input', run.id);
    return !receipt || ['prepared', 'not_sent'].includes(receipt.state);
  }

  recoverable(thread, run) {
    if (!this.directoryFailure(run) || run !== thread.runs.at(-1) || run.mode !== 'codex' || run.sharedGroup || run.workspaceTrigger || run.agentSchedule) return false;
    const contact = this.peer(thread);
    return Boolean(run.contactId === contact.id &&
      bindingOf(contact) === run.workingProject.binding && contact.binding.localAgentId === run.localAgentId);
  }

  retryTarget(thread, run, projectId) {
    if (!this.recoverable(thread, run)) throw changed();
    return this.accept(thread, projectId);
  }

  async describe(scope, key) {
    const selected = this.preference(scope, key).effectiveProject;
    const status = selected && await this.status(selected.id);
    const result = this.preference(scope, key);
    if (result.effectiveProject?.id !== selected?.id) throw changed();
    const thread = scope === 'threads' && this.store.require('thread', key);
    const latest = thread && thread.runs.at(-1);
    if (thread) {
      // History is display-only. Only retryRunId can authorize an explicit continuation.
      result.directoryFailureIds = thread.runs.filter(run => this.directoryFailure(run)).map(run => run.id);
      if (this.recoverable(thread, latest)) result.retryRunId = latest.id;
    }
    if (selected) Object.assign(result.effectiveProject, status);
    return result;
  }

  // Probe before acceptance, then compare the original choice again inside
  // the message transaction. The worker independently rechecks at dispatch.
  async preflight(thread, projectId, route, body) {
    const replayed = () => this.store.replay(route, body.clientId, body).found;
    if (replayed()) return;
    try {
      const selection = this.accept(thread, projectId);
      if (selection) await this.resolve(projectId);
    } catch (error) {
      // Another copy of this exact request may have committed during the probe.
      // Never report a definite rejection for a durable receipt.
      if (!replayed()) throw error;
    }
  }

  conflicts(left, right) {
    if (!left || !right) return false;
    if (left.projectId === right.projectId) return true;
    const a = this.store.get('project_resource', left.projectId)?.root;
    const b = this.store.get('project_resource', right.projectId)?.root;
    if (!a || !b) return false;
    const inside = path => !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep);
    return inside(relative(a, b)) || inside(relative(b, a));
  }

  view({ id, name, root }) {
    const record = this.store.get(registry, id);
    const location = this.store.get(locations, id);
    return { id, name: record?.alias || name, root, locationRevision: location?.revision || 0,
      locatedAt: location?.at };
  }

  // Only the active owner/host pair may use an explicitly enabled folder.
  // The relay never receives its absolute path or the local project ID.
  currentRegistration(id) {
    return this.host.currentRegistration(this.store.get(locations, id)?.identity);
  }

  sharedDirectories() {
    const scope = this.ownerScope();
    if (!this.enabled || !scope) return [];
    return this.store.list(registry).flatMap(record => {
      if (!record.grant || record.grant.scope !== scope || !this.currentRegistration(record.id)) return [];
      const project = this.store.get('project_resource', record.id);
      if (!project) return [];
      const name = this.view(project).name;
      if (!name || name.length > 80 || /[\\/\p{Cc}\p{Cf}]/u.test(name)) return [];
      return [{ name, tag: digest(JSON.stringify([record.grant.nonce, name])), projectId: project.id }];
    }).slice(0, 64);
  }

  remoteChoices(thread) {
    let contact;
    try { contact = this.peer(thread); } catch { return []; }
    return this.sharedDirectories().map(item => ({
      ...item, key: digest(JSON.stringify([item.tag, thread.id, contact.id, bindingOf(contact)])),
    }));
  }

  remoteSelection(thread, key) {
    const match = this.remoteChoices(thread).find(item => item.key === key);
    if (!match) throw new APIError(403, 'directory_revoked', t('servererrors.directoryRevoked'));
    return { ...this.snapshot(this.peer(thread), match.projectId), remoteKey: key };
  }

  inventory() {
    this.assertEnabled();
    const scope = this.ownerScope();
    const records = new Map(this.store.list(registry).map(record => [record.id, { record, uses: [], busy: false }]));
    for (const pref of this.store.list(preferences)) {
      const entry = records.get(pref.selection);
      if (!entry) continue;
      const [kind, id] = pref.id.split(':');
      try {
        const thread = kind === 'threads' && this.store.require('thread', id);
        const contact = thread ? this.peer(thread) : this.contact(id);
        if (bindingOf(contact) === pref.binding) entry.uses.push({ id: pref.id, name: contact.name, binding: pref.binding });
      } catch { /* Removed or rebound contacts no longer inherit this preference. */ }
    }
    // Do not deserialize the owner's conversation history to show a folder list.
    if (records.size) for (const run of this.store.db.prepare(`
      SELECT json_extract(r.value,'$.workingProject.projectId') AS projectId,
        json_extract(r.value,'$.status') AS status, json_extract(r.value,'$.requiresReconciliation') AS requiresReconciliation,
        json_extract(r.value,'$.stopUnconfirmed') AS stopUnconfirmed, json_extract(r.value,'$.cancelPending') AS cancelPending
      FROM documents d, json_each(d.body, '$.runs') r
      WHERE d.kind='thread' AND json_type(r.value,'$.workingProject')='object'`).iterate()) {
      const entry = records.get(run.projectId);
      if (entry && (live(run) || this.store.unresolved(run))) entry.busy = true;
    }
    return [...records.values()].flatMap(({ record, uses, busy }) => {
      const project = this.store.get('project_resource', record.id);
      if (!project) return [];
      const revision = digest(JSON.stringify([record, uses, busy, scope, this.store.get(locations, record.id)?.revision]));
      return [{ ...this.view(project), revision, busy, livePreferences: uses.map(use => use.id), shared: !!record.grant && record.grant.scope === scope && this.currentRegistration(record.id),
        canShare: !!scope, uses: uses.map(({ id, name }) => (id.startsWith('contacts:') ? name + ' 默认' : name + ' 私聊')) }];
    });
  }

  async catalog() {
    this.assertEnabled();
    const checks = new Map();
    for (const record of this.store.list(registry)) checks.set(record.id, await this.status(record.id));
    return { projects: this.inventory().map(({ livePreferences: _local, ...entry }) => ({
      ...entry, ...checks.get(entry.id),
    })) };
  }

  checkSharedName(projectId, name) {
    const shared = this.sharedDirectories().filter(item => item.projectId !== projectId);
    if (shared.length >= 64) throw unavailable(t('servererrors.directoryLimit'));
    if (!name.trim() || name.length > 80 || /[\\/\p{Cc}\p{Cf}]/u.test(name) || shared.some(item => item.name === name)) {
      throw unavailable(t('servererrors.directoryName'));
    }
  }

  manage(body) {
    this.assertEnabled();
    const { projectId, revision, action, name, replacementId } = body;
    const fields = ['clientId', 'projectId', 'revision', 'action'];
    if (action === 'rename') fields.push('name');
    if (action === 'replace') fields.push('replacementId');
    if (typeof projectId !== 'string' || typeof revision !== 'string' ||
        Object.keys(body).some(key => !fields.includes(key))) throw invalid();
    const entry = this.inventory().find(item => item.id === projectId);
    if (!entry || entry.revision !== revision) throw changed();
    const record = this.store.require(registry, projectId);
    if (action === 'rename') {
      if (typeof name !== 'string' || name.length > 80 || /[\\/\p{Cc}\p{Cf}]/u.test(name)) throw invalid();
      const next = name.trim() || this.project(projectId).name;
      if (entry.shared && next !== entry.name) this.checkSharedName(projectId, next);
      this.store.put(registry, { ...record, alias: name.trim() });
    } else if (action === 'enable' || action === 'disable') {
      const scope = this.ownerScope();
      if (action === 'enable') {
        if (!scope || entry.shared || !this.currentRegistration(projectId)) throw changed();
        this.checkSharedName(projectId, entry.name);
      }
      this.store.put(registry, { ...record, grant: action === 'enable' ? { scope, nonce: randomUUID() } : null });
    } else if (action === 'forget' || action === 'replace') {
      if (entry.busy) throw unavailable(t('servererrors.directoryBusy'));
      if (action === 'replace') {
        if (projectId === replacementId) throw invalid();
        this.project(replacementId);
      }
      for (const pref of this.store.list(preferences).filter(item => item.selection === projectId)) {
        if (action === 'replace' && entry.livePreferences.includes(pref.id)) this.store.put(preferences, { ...pref, selection: replacementId });
        else this.store.delete(preferences, pref.id);
      }
      // Leave files, historical runs and other independent project grants alone.
      this.store.delete(registry, projectId);
      this.store.delete(locations, projectId);
    } else throw invalid();
    return { ok: true };
  }

  selection(scope, id, contact) {
    const saved = this.store.get('agent_execution_preference', `${scope}:${id}`);
    if (saved?.binding === bindingOf(contact)) return saved.selection;
    return scope === 'threads' ? inherit : null;
  }

  effective(threadId, contact) {
    const selection = this.selection('threads', threadId, contact);
    return selection === inherit ? this.selection('contacts', contact.id, contact) : selection;
  }

  preference(scope, id, body) {
    const contact = scope === 'threads' ? this.peer(this.store.require('thread', id)) : this.contact(id);
    if (body !== undefined) {
      const { selection } = body;
      if (selection !== null && (selection !== inherit || scope !== 'threads')) this.project(selection);
      this.store.put('agent_execution_preference', { id: `${scope}:${id}`, binding: bindingOf(contact), selection });
    }
    const selection = this.selection(scope, id, contact);
    const effectiveId = scope === 'threads' ? this.effective(id, contact) : selection;
    const defaultId = this.selection('contacts', contact.id, contact);
    return { selection, effectiveProject: effectiveId ? this.view(this.project(effectiveId)) : null,
      defaultProject: defaultId ? this.view(this.project(defaultId)) : null,
      projects: this.choices() };
  }

  choices() {
    return this.store.list(registry).flatMap(({ id }) => {
      const project = this.store.get('project_resource', id);
      return project ? [this.view(project)] : [];
    }).sort((a, b) => Number(!a.locationRevision) - Number(!b.locationRevision));
  }

  accept(thread, projectId) {
    const contact = this.peer(thread);
    if (projectId !== this.effective(thread.id, contact)) {
      throw new APIError(409, 'working_directory_changed', t('servererrors.workingDirectoryChanged'));
    }
    return projectId === null ? null : { ...this.snapshot(contact, projectId),
      source: this.selection('threads', thread.id, contact) === inherit ? 'agent' : 'thread' };
  }

  snapshot(contact, projectId) {
    return { projectId: this.project(projectId).id, locationRevision: this.store.get(locations, projectId)?.revision || 0, binding: bindingOf(contact), registration: this.store.get(registry, projectId).registration };
  }

  authorize(thread, run) {
    const contact = this.peer(this.store.require('thread', thread.id));
    const project = this.project(run.workingProject.projectId);
    if (run.workingProject.registration !== this.store.get(registry, project.id).registration ||
        (run.workingProject.remoteKey && this.remoteSelection(thread, run.workingProject.remoteKey).projectId !== project.id)) throw changed();
    if (contact.id !== run.contactId || run.mode !== 'codex' || run.sharedGroup || run.agentSchedule || run.workspaceTrigger ||
        contact.binding.localAgentId !== run.localAgentId || bindingOf(contact) !== run.workingProject.binding) {
      throw unavailable(t('servererrors.directoryBinding'));
    }
    return { project, contact };
  }

  async directory(thread, run, expected) {
    const { project } = this.authorize(thread, run);
    const current = await this.resolve(project.id);
    const directory = { path: current.root };
    if (run.directorySessionRevision && this.store.require(locations, project.id).revision !== run.directorySessionRevision) {
      throw directoryError('changed');
    }
    if (expected && expected !== current.root) throw directoryError('changed');
    if (run.localAgentId === 'pi' && run.executionSnapshot?.runtime?.protocol !== 'acp') {
      // Pi migrates legacy project commands before it checks project trust.
      const [commands, prompts] = await Promise.all([
        exists(join(directory.path, '.pi', 'commands')),
        exists(join(directory.path, '.pi', 'prompts')),
      ]).catch(() => { throw unavailable(t('servererrors.directoryVerify')); });
      if (commands && !prompts) throw unavailable(t('servererrors.directoryMigrate'));
    }
    this.authorize(thread, run);
    return directory.path;
  }

  dispatch(thread, run, workspace) {
    return this.store.transaction(() => {
      const { project } = this.authorize(thread, run);
      const location = this.store.require(locations, project.id);
      if (project.root !== workspace) throw directoryError('changed');
      // A queued folder may have moved under another active root since scheduling.
      if (this.busy(run)) throw new APIError(409, 'working_directory_busy', t('servererrors.directoryBusy'));
      const launcher = this.host.launcher(workspace, location.identity);
      this.store.updateThread(thread.id, item => {
        const selected = item.runs.find(entry => entry.id === run.id);
        if (selected?.status !== 'running' || selected.cancelPending || selected.directoryDispatch) throw changed();
        selected.directoryDispatch = { at: now(), revision: location.revision, name: this.view(project).name };
      });
      return launcher;
    });
  }

  toolScope(thread, run) {
    const { project, contact } = this.authorize(thread, run);
    if (run.directoryDispatch?.revision !== this.store.get(locations, project.id)?.revision) throw changed();
    return { projectId: project.id, version: project.version, audienceIds: [ownerId, contact.id],
      audienceBindings: { [ownerId]: bindingOf(null), [contact.id]: bindingOf(contact) } };
  }
}
