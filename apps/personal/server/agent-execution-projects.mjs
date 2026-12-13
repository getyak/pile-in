import { t } from './i18n.mjs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { APIError, digest, terminal } from './store.mjs';

const ownerId = 'self';
const inherit = 'inherit';
const cliAgents = new Set(['codex', 'claude', 'pi']);
const unavailable = (message = t('servererrors.directory_unavailable')) => new APIError(409, 'working_directory_unavailable', message);
const bindingOf = contact => JSON.stringify(contact?.binding || null);
const registry = 'agent_execution_project';
const preferences = 'agent_execution_preference';
const invalid = () => new APIError(400, 'invalid_directory', t('servererrors.invalid_directory'));
const changed = () => new APIError(409, 'directory_conflict', t('servererrors.directory_conflict'));
const live = run => !terminal.includes(run.status) || run.requiresReconciliation || run.stopUnconfirmed;

async function exists(path) {
  try { await stat(path); return true; }
  catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return false;
    throw error;
  }
}

export class AgentExecutionProjects {
  constructor(store, projects, enabled) {
    this.store = store;
    this.projects = projects;
    this.enabled = enabled;
    this.ownerScope = () => undefined;
  }

  assertEnabled() {
    if (!this.enabled) throw new APIError(404, 'not_found', t('servererrors.directory_desktop_only'));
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
    if (!project) throw unavailable(t('servererrors.directory_register'));
    return project;
  }

  async register(path, assertCurrent) {
    this.assertEnabled();
    const checked = await this.projects.inspect(path);
    assertCurrent();
    return this.store.transaction(() => {
      const project = this.projects.save(checked);
      // Re-choosing the same folder must preserve its alias and grants.
      if (!this.store.get(registry, project.id)) this.store.put(registry, { id: project.id, registration: randomUUID() });
      return this.view(project);
    });
  }

  view({ id, name, root }) {
    const record = this.store.get(registry, id);
    return { id, name: record?.alias || name, root };
  }

  // Only the active owner/host pair may use an explicitly enabled folder.
  // The relay never receives its absolute path or the local project ID.
  sharedDirectories() {
    const scope = this.ownerScope();
    if (!this.enabled || !scope) return [];
    return this.store.list(registry).flatMap(record => {
      if (!record.grant || record.grant.scope !== scope) return [];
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
    if (!match) throw new APIError(403, 'directory_revoked', t('servererrors.directory_revoked'));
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
      const revision = digest(JSON.stringify([record, uses, busy, scope]));
      return [{ ...this.view(project), revision, busy, livePreferences: uses.map(use => use.id), shared: !!record.grant && record.grant.scope === scope,
        canShare: !!scope, uses: uses.map(({ id, name }) => (id.startsWith('contacts:') ? name + ' 默认' : name + ' 私聊')) }];
    });
  }

  async catalog() {
    const entries = this.inventory();
    return { projects: await Promise.all(entries.map(async ({ livePreferences: _local, ...entry }) => {
      const available = await this.projects.target(entry.id, '', true).then(() => true, () => false);
      return { ...entry, available };
    })) };
  }

  checkSharedName(projectId, name) {
    const shared = this.sharedDirectories().filter(item => item.projectId !== projectId);
    if (shared.length >= 64) throw unavailable(t('servererrors.directory_limit'));
    if (!name.trim() || name.length > 80 || /[\\/\p{Cc}\p{Cf}]/u.test(name) || shared.some(item => item.name === name)) {
      throw unavailable(t('servererrors.directory_name'));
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
        if (!scope || entry.shared) throw changed();
        this.checkSharedName(projectId, entry.name);
      }
      this.store.put(registry, { ...record, grant: action === 'enable' ? { scope, nonce: randomUUID() } : null });
    } else if (action === 'forget' || action === 'replace') {
      if (entry.busy) throw unavailable(t('servererrors.directory_busy'));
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
    const projects = new Map();
    for (const { id } of this.store.list(registry)) {
      const project = this.store.get('project_resource', id);
      if (project && !projects.has(project.root)) projects.set(project.root, this.view(project));
    }
    return [...projects.values()];
  }

  accept(thread, projectId) {
    const contact = this.peer(thread);
    if (projectId !== this.effective(thread.id, contact)) {
      throw new APIError(409, 'working_directory_changed', t('servererrors.working_directory_changed'));
    }
    return projectId === null ? null : this.snapshot(contact, projectId);
  }

  snapshot(contact, projectId) {
    return { projectId: this.project(projectId).id, binding: bindingOf(contact), registration: this.store.get(registry, projectId).registration };
  }

  authorize(thread, run) {
    const contact = this.peer(this.store.require('thread', thread.id));
    const project = this.project(run.workingProject.projectId);
    if (run.workingProject.registration !== this.store.get(registry, project.id).registration ||
        (run.workingProject.remoteKey && this.remoteSelection(thread, run.workingProject.remoteKey).projectId !== project.id)) throw changed();
    if (contact.id !== run.contactId || run.mode !== 'codex' || run.sharedGroup || run.agentSchedule || run.workspaceTrigger ||
        contact.binding.localAgentId !== run.localAgentId || bindingOf(contact) !== run.workingProject.binding) {
      throw unavailable(t('servererrors.directory_binding'));
    }
    return { project, contact };
  }

  async directory(thread, run) {
    const { project } = this.authorize(thread, run);
    const directory = await this.projects.target(project.id, '', true).catch(() => null);
    if (!directory || String(directory.info.dev) !== project.device || String(directory.info.ino) !== project.inode) {
      throw unavailable(t('servererrors.directory_moved'));
    }
    if (run.localAgentId === 'pi' && run.executionSnapshot?.runtime?.protocol !== 'acp') {
      // Pi migrates legacy project commands before it checks project trust.
      const [commands, prompts] = await Promise.all([
        exists(join(directory.path, '.pi', 'commands')),
        exists(join(directory.path, '.pi', 'prompts')),
      ]).catch(() => { throw unavailable(t('servererrors.directory_verify')); });
      if (commands && !prompts) throw unavailable(t('servererrors.directory_migrate'));
    }
    this.authorize(thread, run);
    return directory.path;
  }

  toolScope(thread, run) {
    const { project, contact } = this.authorize(thread, run);
    return { projectId: project.id, version: project.version, audienceIds: [ownerId, contact.id],
      audienceBindings: { [ownerId]: bindingOf(null), [contact.id]: bindingOf(contact) } };
  }
}
