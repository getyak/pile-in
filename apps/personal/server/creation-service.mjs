import { agentPair } from './agent-direct.mjs';
import { isDeepStrictEqual } from 'node:util';
import { APIError, id, now, digest } from './store.mjs';
import { ArtifactStore } from './artifact-store.mjs';
import { artifactTools, validateArtifactInput } from './artifact-tools.mjs';
import { CollaborationRuntime, collaborationHaltMessage } from './collaboration-runtime.mjs';
import { resolveExecution } from './agent-profiles.mjs';
import { projectTools } from './project-resources.mjs';
import { materialPromotionVisible, ownerMaterialThread } from './library-material-index.mjs';
import { libraryVisibleAfterFederatedReview } from './federated-agent-artifacts.mjs';
import { t } from './i18n.mjs';

const fail = (status, code, message) => { throw new APIError(status, code, message); };
const matches = (paths, path) => path === undefined || paths.some(pattern => pattern === '**' || pattern === path || (pattern.endsWith('/**') && path.startsWith(`${pattern.slice(0, -3)}/`)));
const sortedJSON = (_, value) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value;
export function creationPaths(paths = ['**']) {
  if (!Array.isArray(paths) || !paths.length || paths.length > 32 || paths.some(path => typeof path !== 'string' || path.length > 240 || !path || path.includes('\\') || path.includes('\0') || path.startsWith('/') || path.includes(':') || path.split('/').some(part => ['.', '..', ''].includes(part)) || (path.includes('*') && path !== '**' && !/^[^*]+\/\*\*$/.test(path)))) fail(400, 'invalid_path', t('serverrun.creation.path.invalid'));
  return [...new Set(paths.map(path => path.normalize('NFC')))];
}

/** Owner decisions and the single artifact-tool policy kernel. */
function matchesParticipant(contact, participant) {
  if (!participant || contact?.binding?.type !== 'local' || contact.binding.localAgentId !== participant.localAgentId) return false;
  return participant.localAgentId !== 'dsh' ||
    contact.binding.modelProfileId === (participant.contactSnapshot?.modelProfileId ?? participant.modelProfileId);
}

export class CreationService {
  constructor(store, options = {}) {
    this.store = store; this.options = options; this.clock = options.clock || Date.now; this.notify = options.notify || (() => {});
    this.artifacts = new ArtifactStore(store, { authorize: (...args) => this.authorize(...args) });
    this.runtime = new CollaborationRuntime(this, options);
  }
  context(threadId, runId, { allowYielded = false } = {}) {
    const thread = this.store.require('thread', threadId), run = thread.runs.find(item => item.id === runId);
    if (thread.taskTeam) fail(403, 'task_team_scope', t('serverrun.creation.taskTeam.scope'));
    if (!run?.contactId || !['running', 'verifying'].includes(run.status) || !thread.memberIds?.includes(run.contactId)) fail(403, 'grant_revoked', t('serverrun.creation.run.stopped'));
    if (thread.sharedAgent) this.options.assertSharedAgentRun(thread, run);
    if (this.options.groupSharing && !this.options.groupSharing.canUseTools(thread, run)) fail(403, 'group_changed', t('serverrun.creation.group.changed'));
    const contact = this.store.require('contact', run.contactId);
    if (!matchesParticipant(contact, run) || !['codex', 'pi', 'dsh'].includes(run.localAgentId)) fail(403, 'binding_changed', t('serverrun.creation.binding.changed'));
    const message = thread.messages.find(item => item.id === run.messageId);
    if (run.artifactHandoff) this.assertArtifactHandoffRun(thread, run);
    const context = { threadId, runId, messageId: run.messageId, contactId: run.contactId, localAgentId: run.localAgentId,
      ...(run.sharedGroup ? { sharedGroup: run.sharedGroup } : {}), ...(run.artifactHandoff && { artifactHandoff: run.artifactHandoff }), mode: run.collaboration ? 'work' : 'conversation', audienceIds: [...(message?.recipientIds || run.participantSnapshot?.map(peer => peer.id) || thread.memberIds)].filter(contactId => thread.memberIds.includes(contactId)) };
    if (run.collaboration) {
      const work = this.store.require('collaboration', run.collaboration.workId), step = work.steps.find(item => item.id === run.collaboration.stepId);
      if (!step || step.contactId !== run.contactId || !(['running', 'verifying'].includes(step.status) || (allowYielded && step.status === 'waiting_dependency' && step.activeRunId === runId)) || ['cancelled', 'unknown'].includes(work.status)) fail(403, 'grant_revoked', t('serverrun.creation.step.stopped'));
      Object.assign(context, { workId: work.id, stepId: step.id, grantId: work.grantId, stageId: step.stageId, mandatoryPaths: step.mandatoryPaths || [], audienceIds: work.audienceIds, deferMaterialization: work.kind === 'website' });
      this.grant(context);
    }
    return context;
  }
  grant(context) {
    const grant = this.store.require('capability_grant', context.grantId), thread = this.store.require('thread', grant.threadId);
    const work = grant.workId ? this.store.get('collaboration', grant.workId) : null;
    if (work?.chatToolReads?.length && !this.options.chatTools?.canReadMessage({ chatToolReads: work.chatToolReads }, grant.audienceIds)) fail(403, 'grant_revoked', t('serverrun.creation.chatSource.withdrawn'));
    if (grant.state !== 'active' || grant.expiresAt <= this.clock() || grant.revokedContacts.includes(context.contactId) || !thread.memberIds.includes(context.contactId)) fail(403, 'grant_revoked', t('serverrun.creation.grant.expired'));
    const participant = grant.participants.find(item => item.contactId === context.contactId), contact = this.store.require('contact', context.contactId);
    if (!matchesParticipant(contact, participant)) fail(403, 'binding_changed', t('serverrun.creation.participant.bindingChanged'));
    return grant;
  }
  audienceBindings(ids) { return Object.fromEntries(ids.map(contactId => [contactId, JSON.stringify(this.store.require('contact', contactId).binding || null)])); }
  linkAllows(link, artifactId, revisionId) {
    let revision = this.store.get('artifact_revision', revisionId);
    if (!revision || revision.artifactId !== artifactId || revision.state !== 'committed') return false;
    if (revisionId === link.revisionId) return true;
    if (!link.follow || !revision.deliveredAt) return false;
    const seen = new Set();
    while (revision?.parentRevisionId && !seen.has(revision.id)) {
      seen.add(revision.id); revision = this.store.get('artifact_revision', revision.parentRevisionId);
      if (!revision || revision.artifactId !== artifactId || revision.state !== 'committed') return false;
      if (revision.id === link.revisionId) return true;
    }
    return false;
  }
  readDependenciesAllowed(threadId, reads, audienceIds, depth = 0) {
    if (depth > 20) return false;
    const context = { mode: 'conversation', threadId, audienceIds };
    return (reads || []).every(read => read.kind === 'group_artifact' ? Boolean(this.options.groupSharing?.artifacts?.permits(read, audienceIds, depth + 1)) : read.kind === 'project' ? Boolean(this.options.projects?.permits(read, audienceIds)) : read.kind === 'metadata' ? this.canRead(context, read.artifactId, read.revisionId) : (read.kind === undefined || read.kind === 'files') && Array.isArray(read.paths) && read.paths.length > 0 && read.paths.every(path => this.canRead(context, read.artifactId, read.revisionId, path)));
  }
  canReadMessage(threadId, run, message) {
    const thread = this.store.require('thread', threadId), source = thread.messages.find(item => item.id === run.messageId);
    const audience = (source?.recipientIds || run.participantSnapshot?.map(peer => peer.id) || thread.memberIds).filter(contactId => thread.memberIds.includes(contactId));
    return this.readDependenciesAllowed(threadId, message.artifactReads, audience);
  }
  captureContextReads(threadId, runId, messages) {
    const reads = messages.flatMap(message => message.artifactReads || []); if (!reads.length) return;
    this.store.updateThread(threadId, thread => { const run = thread.runs.find(item => item.id === runId); run.artifactReads = [...new Map([...(run.artifactReads || []), ...reads].map(read => [JSON.stringify(read), read])).values()]; });
  }
  recordRead(context, read) {
    this.store.updateThread(context.threadId, thread => { const run = thread.runs.find(item => item.id === context.runId); run.artifactReads = [...new Map([...(run.artifactReads || []), read].map(item => [JSON.stringify(item), item])).values()]; });
  }
  contributorRun(proposal, contributor, thread) {
    return contributor.runId || (thread ?? this.store.require('thread', proposal.threadId)).runs.find(run =>
      run.messageId === proposal.messageId && run.contactId === contributor.contactId && !run.collaboration)?.id;
  }
  cardAllowed(threadId, runId, audienceIds, snapshot) {
    if (!runId) return false;
    const thread = snapshot ?? this.store.require('thread', threadId);
    const run = thread.runs.find(item => item.id === runId), source = thread.messages.find(item => item.id === run?.messageId);
    if (!this.handoffCurrent(thread, run)) return false;
    const accepted = source?.recipientIds || run?.participantSnapshot?.map(peer => peer.id) || [];
    return Boolean(run && audienceIds.every(contactId => accepted.includes(contactId)) && this.readDependenciesAllowed(threadId, run.artifactReads, audienceIds)
      && (!run.chatToolReads?.length || this.options.chatTools?.canReadMessage({ chatToolReads: run.chatToolReads }, audienceIds)));
  }
  canRead(context, artifactId, revisionId, path) {
    if (context.owner) return true;
    if (context.mode === 'work') {
      const grant = this.grant(context);
      if (grant.artifactId !== artifactId) return grant.extraReads.some(read => read.artifactId === artifactId && read.revisionId === revisionId && matches(read.paths, path));
      if (!matches(grant.readPaths, path)) return false;
      if (revisionId === null || grant.baseRevisionId === revisionId || grant.producedRevisionIds.includes(revisionId)) return true;
      const revision = this.store.get('artifact_revision', revisionId);
      return revision?.state === 'candidate' && revision.artifactId === artifactId && revision.contributionIds.every(contributionId => this.store.require('artifact_contribution', contributionId).runId === context.runId);
    }
    const thread = this.store.require('thread', context.threadId);
    const links = this.store.listForThread('artifact_link', thread.id, null).filter(link => link.artifactId === artifactId && link.state === 'active');
    return this.#conversationLinkAllowed(thread, context.audienceIds, links, artifactId, revisionId, path);
  }
  #conversationLinkAllowed(thread, audience, links, artifactId, revisionId, path) {
    return audience.every(contactId => {
      if (contactId === 'self') return true;
      if (!thread.memberIds.includes(contactId)) return false;
      return links.some(link => link.audienceIds.includes(contactId)
        && link.audienceBindings?.[contactId] === JSON.stringify(this.store.require('contact', contactId).binding || null)
        && matches(link.paths, path) && this.linkAllows(link, artifactId, revisionId));
    });
  }
  authorize(context, capability, artifactId, path, revisionId) {
    if (typeof path === 'string') path = path.normalize('NFC');
    if (context?.owner && (capability !== 'create' || context.groupArtifact === true || context.libraryImport === true)) return;
    if (!context) fail(403, 'permission_required', t('serverrun.creation.permission.missing'));
    if (capability === 'read') { if (!this.canRead(context, artifactId, revisionId, path)) fail(403, 'permission_required', t('serverrun.creation.version.notShared')); return; }
    const grant = this.grant(context);
    if (capability === 'create') { if (grant.artifactId) fail(409, 'artifact_exists', t('serverrun.creation.plan.hasArtifact')); return; }
    if (grant.artifactId !== artifactId) fail(403, 'permission_required', t('serverrun.creation.grant.notIncludeArtifact'));
    if (capability === 'merge') {
      const artifact = this.store.require('workspace_artifact', artifactId);
      if (!this.canRead(context, artifactId, artifact.headRevisionId)) fail(403, 'permission_required', t('serverrun.creation.artifact.unsharedUpdate'));
      return;
    }
    const participant = grant.participants.find(item => item.contactId === context.contactId);
    if (!participant || !matches(participant.writePaths, path)) fail(403, 'permission_required', t('serverrun.creation.path.notApproved'));
  }
  visibleArtifacts(context) {
    if (context.mode === 'work') {
      const grant = this.grant(context); if (!grant.artifactId) return [];
      const artifact = this.store.require('workspace_artifact', grant.artifactId);
      return [{ id: artifact.id, title: artifact.title, kind: artifact.kind, revisionId: grant.producedRevisionIds.at(-1) || grant.baseRevisionId }];
    }
    return this.store.list('artifact_link').filter(link => link.threadId === context.threadId && link.state === 'active').flatMap(link => {
      const artifact = this.store.get('workspace_artifact', link.artifactId), revisionId = link.follow ? artifact?.deliveredRevisionId || link.revisionId : link.revisionId;
      return artifact && this.canRead(context, artifact.id, revisionId) ? [{ id: artifact.id, title: artifact.title, kind: artifact.kind, revisionId }] : [];
    });
  }
  tools(context) {
    const groups = this.options.groupTools?.tools(context) || [];
    const sharedArtifacts = this.options.groupSharing?.artifacts?.tools(context) || [];
    let projects = [];
    if (!context.sharedGroup && this.options.projects) { try { this.options.projects.scope(context); projects = projectTools; } catch { /* No project grant for this audience. */ } }
    return context.sharedGroup ? [...groups, ...sharedArtifacts] : [...artifactTools(context.mode), ...groups, ...sharedArtifacts, ...projects];
  }
  async readProject(context, name, args) {
    const tool = projectTools.find(item => item.name === name);
    if (!tool || !this.options.projects || context.signal?.aborted) fail(403, 'project_scope', t('serverrun.creation.project.scope'));
    validateArtifactInput(tool.inputSchema, args);
    const snapshot = this.options.projects.scope(context);
    const result = await this.options.projects.call(context, name, args);
    if (context.signal?.aborted) fail(403, 'grant_revoked', t('serverrun.creation.toolSession.revoked'));
    this.recordRead(context, { kind: 'project', ...snapshot });
    return result;
  }
  call(original, name, args, callId) {
    if (original.signal?.aborted) fail(403, 'grant_revoked', t('serverrun.creation.toolSession.revoked'));
    const context = this.context(original.threadId, original.runId), tool = this.tools(context).find(item => item.name === name);
    if (name.startsWith('project_')) {
      if (!tool) fail(403, 'project_scope', t('serverrun.creation.project.scope'));
      return this.readProject({ ...context, signal: original.signal }, name, args);
    }
    if (name.startsWith('group_artifact_')) return this.options.groupSharing.artifacts.call(context, name, args, callId);
    if (name.startsWith('group_')) return this.options.groupTools.call(context, name, args, callId);
    if (!tool) fail(403, 'tool_unavailable', t('serverrun.creation.tool.unavailable'));
    validateArtifactInput(tool.inputSchema, args);
    if (context.mode === 'conversation' && ['creation_propose', 'creation_update', 'permission_request'].includes(name) && !this.canPublishConversation(context.threadId, context.runId)) fail(403, 'permission_required', t('serverrun.creation.publish.scopeChanged'));
    const operationId = `tool_${digest(`${context.runId}:${callId}`).slice(0, 40)}`, hash = digest(JSON.stringify({ name, args })), previous = this.store.get('artifact_tool_operation', operationId);
    if (previous) {
      if (previous.hash !== hash) fail(409, 'idempotency_conflict', t('serverrun.creation.idempotency.conflict'));
      if (previous.state === 'pending') fail(409, 'operation_unknown', t('serverrun.creation.operation.unverified'));
      if (!previous.ok) fail(previous.error.status, previous.error.code, previous.error.message);
      if (name === 'artifact_read') for (const file of previous.result.files || []) this.authorize(context, 'read', previous.artifactId, file.path, previous.revisionId);
      if (name === 'artifact_list') for (const artifact of previous.result.artifacts) this.authorize(context, 'read', artifact.id, undefined, artifact.revisionId);
      return name === 'artifact_read' ? this.artifacts.replayRead(previous.result, context) : previous.result;
    }
    this.store.transaction(() => {
      if (context.mode === 'work') { const grant = this.grant(context); if (grant.calls >= 200) fail(429, 'budget_exceeded', t('serverrun.creation.budget.exhausted')); grant.calls++; this.store.put('capability_grant', grant); }
      const operation = { id: operationId, ...context, name, hash, state: 'pending', createdAt: now() }; this.store.put('artifact_tool_operation', operation); this.receipt(operation);
    });
    try {
      let result;
      if (name === 'artifact_list') { result = { artifacts: this.visibleArtifacts(context) }; for (const artifact of result.artifacts) this.recordRead(context, { kind: 'metadata', artifactId: artifact.id, revisionId: artifact.revisionId }); }
      else if (name === 'creation_propose') result = this.propose(context, args);
      else if (name === 'creation_update') result = this.update(context, args);
      else if (name === 'permission_request') result = this.requestPermission(context, args);
      else if (name === 'artifact_read') result = this.read(context, args);
      else if (name === 'collaboration_status' && context.mode === 'conversation') result = { proposals: this.forThread(context.threadId).proposals.filter(proposal => proposal.messageId === context.messageId).map(proposal => ({ id: proposal.id, title: proposal.title, kind: proposal.kind, goal: proposal.goal, version: proposal.version, state: proposal.state, contributors: proposal.contributors })) };
      else result = this.runtime.tool(context, name, args);
      if (name === 'artifact_read' && result.files.reduce((size, file) => size + Buffer.byteLength(file.text || ''), 0) > 1_500_000) result = { ...result, contentOmitted: true, notice: t('serverrun.creation.read.budgetNotice') };
      const saved = name === 'artifact_read' ? this.artifacts.captureRead(result) : result;
      this.store.transaction(() => {
        const operation = this.store.put('artifact_tool_operation', { ...this.store.require('artifact_tool_operation', operationId), state: 'completed', ok: true, result: saved,
          ...(name === 'artifact_read' ? { artifactId: result.artifactId, revisionId: result.revisionId } : {}), finishedAt: now() }); this.receipt(operation);
        this.runtime.recordToolOutcome(context);
      });
      if (name === 'artifact_read' && result.contentOmitted) result = saved;
      this.notify({ threadId: context.threadId }); return result;
    } catch (error) {
      const safe = { status: error.status || 500, code: error.code || 'tool_failed', message: error.status ? error.message : t('serverrun.creation.tool.failed') };
      const stop = this.store.transaction(() => {
        const operation = this.store.put('artifact_tool_operation', { ...this.store.require('artifact_tool_operation', operationId), state: 'completed', ok: false, error: safe, finishedAt: now() }); this.receipt(operation);
        return this.runtime.recordToolOutcome(context, digest(JSON.stringify({ name, args }, sortedJSON)), safe);
      });
      if (stop) this.runtime.stopExecution(context.runId);
      this.notify({ threadId: context.threadId }); throw new APIError(safe.status, safe.code, safe.message);
    }
  }
  receipt({ id, threadId, contactId, name, state, ok, createdAt }) { this.store.put('artifact_tool_receipt', { id, threadId, contactId, name, state, ok, createdAt }); }
  validateSessionCall(threadId, runId, name, args, callId) {
    const operation = this.store.get('artifact_tool_operation', `tool_${digest(`${runId}:${callId}`).slice(0, 40)}`);
    const context = this.context(threadId, runId, { allowYielded: name === 'task_yield' && operation?.ok === true });
    if (name.startsWith('project_')) { this.options.projects.scope(context); const tool = this.tools(context).find(item => item.name === name); if (!tool) fail(403, 'project_scope', t('serverrun.creation.project.scope')); validateArtifactInput(tool.inputSchema, args); return context; }
    if (name.startsWith('group_')) {
      if (name.startsWith('group_artifact_')) this.options.groupSharing.artifacts.validate(context, name, args);
      else this.options.groupTools.validate(context, name, args, callId);
      return context;
    }
    if (context.mode === 'conversation' && ['creation_propose', 'creation_update', 'permission_request'].includes(name) && !this.canPublishConversation(threadId, runId)) fail(403, 'permission_required', t('serverrun.creation.read.scopeChanged'));
    if (name === 'artifact_list' && operation?.ok) for (const artifact of operation.result.artifacts) this.authorize(context, 'read', artifact.id, undefined, artifact.revisionId);
    if (name === 'artifact_read' && operation?.ok) for (const file of operation.result.files || []) this.authorize(context, 'read', operation.artifactId, file.path, operation.revisionId);
    return context;
  }
  read(context, args) {
    if (context.mode === 'work' && !args.artifactId) {
      const grant = this.grant(context), read = this.artifacts.readStage(context.stageId, context, args.paths);
      return { artifactId: grant.artifactId, revisionId: read.baseRevisionId, files: read.files };
    }
    const visible = this.visibleArtifacts(context).find(artifact => artifact.id === args.artifactId);
    const revisionId = args.revisionId || visible?.revisionId;
    if (!args.artifactId || !revisionId) fail(403, 'permission_required', t('serverrun.creation.version.select'));
    const read = this.artifacts.read(args.artifactId, revisionId, context.mode === 'work' && this.grant(context).artifactId !== args.artifactId ? { ...context, stageId: undefined } : context, args.paths);
    this.recordRead(context, { artifactId: args.artifactId, revisionId, paths: read.files.map(file => file.path), ...(!read.files.length ? { kind: 'metadata' } : {}) });
    return { artifactId: args.artifactId, revisionId, files: read.files };
  }
  sourceParticipants(thread, messageId) {
    return thread.runs.filter(run => !run.collaboration && run.mode !== 'connection' && run.messageId === messageId && run.contactId && ['codex', 'pi', 'dsh'].includes(run.localAgentId)).map(run => ({ contactId: run.contactId, localAgentId: run.localAgentId, contactSnapshot: run.contactSnapshot, executionSnapshot: run.executionSnapshot }));
  }
  propose(context, input) {
    const thread = this.store.require('thread', context.threadId), proposalId = `creation_${digest(`${thread.id}:${context.messageId}`).slice(0, 32)}`;
    let proposal = this.store.get('creation_proposal', proposalId);
    if (context.artifactHandoff && input.artifactId !== context.artifactHandoff.artifactId) {
      fail(409, 'artifact_handoff_target', t('serverrun.creation.handoff.target'));
    }
    if (proposal && !['draft', 'ready', 'needs_input'].includes(proposal.state)) fail(409, 'proposal_sealed', t('serverrun.creation.proposal.sealed'));
    const writePaths = creationPaths(input.writePaths), participants = this.sourceParticipants(thread, context.messageId);
    if ((input.dependsOnContacts || []).some(contactId => contactId === context.contactId || !participants.some(participant => participant.contactId === contactId))) fail(400, 'invalid_dependency', t('serverrun.creation.dependency.invalid'));
    if (!proposal) {
      const visible = input.artifactId && this.visibleArtifacts(context).find(item => item.id === input.artifactId);
      if (input.artifactId && !visible) fail(403, 'permission_required', t('serverrun.creation.artifact.notShared'));
      proposal = { id: proposalId, threadId: thread.id, messageId: context.messageId, title: visible?.title || input.title, kind: visible?.kind || input.kind,
        goal: input.goal, artifactId: visible?.id || null, baseRevisionId: visible?.revisionId || null, participants, audienceIds: context.audienceIds,
        readPaths: ['**'], publishPaths: ['**'], inputs: this.inputReferences(thread, context.messageId), audienceBindings: this.audienceBindings(context.audienceIds),
        contributors: [], version: 0, state: 'draft', createdAt: now(), sourceNames: (thread.messages.find(message => message.id === context.messageId)?.attachments || []).map(item => item.name) };
    }
    if ((input.artifactId || null) !== proposal.artifactId || input.kind !== proposal.kind) fail(409, 'proposal_direction_conflict', t('serverrun.creation.proposal.directionConflict', { kind: proposal.kind, artifactId: proposal.artifactId || t('serverrun.creation.proposal.newArtifactId'), proposalId: proposal.id, version: proposal.version }));
    const contribution = { contactId: context.contactId, runId: context.runId, task: input.task, notes: input.notes || '', writePaths, dependsOnContacts: input.dependsOnContacts || [] };
    proposal.contributors = [...proposal.contributors.filter(item => item.contactId !== context.contactId), contribution];
    proposal.state = 'draft'; proposal.version++; proposal.updatedAt = now(); this.store.put('creation_proposal', proposal);
    return { proposalId, state: proposal.state, version: proposal.version, contributors: proposal.contributors.map(item => ({ contactId: item.contactId, task: item.task })), notice: t('serverrun.creation.proposal.joined') };
  }
  update(context, input) {
    const proposal = this.store.require('creation_proposal', input.proposalId), own = proposal.contributors.find(item => item.contactId === context.contactId);
    if (proposal.threadId !== context.threadId || proposal.messageId !== context.messageId || proposal.version !== input.version) fail(409, 'version_conflict', t('serverrun.creation.proposal.outdated'));
    if (!own && !input.task) fail(400, 'invalid_request', t('serverrun.creation.proposal.taskRequired'));
    return this.propose(context, { ...own, ...input, title: proposal.title, kind: proposal.kind, goal: proposal.goal, ...(proposal.artifactId ? { artifactId: proposal.artifactId } : {}) });
  }
  seal(threadId, messageId, force = false) {
    const proposal = this.store.list('creation_proposal').find(item => item.threadId === threadId && item.messageId === messageId && ['draft', 'needs_input'].includes(item.state));
    if (!proposal) return;
    const thread = this.store.require('thread', threadId), runs = thread.runs.filter(run => run.messageId === messageId && !run.collaboration);
    if (!force && runs.some(run => ['queued', 'running', 'verifying'].includes(run.status))) return;
    const ids = new Set(proposal.contributors.map(item => item.contactId)), visiting = new Set(), visited = new Set();
    const visit = contactId => {
      if (visiting.has(contactId)) fail(400, 'dependency_cycle', t('serverrun.creation.dependency.cycle'));
      if (visited.has(contactId)) return;
      visiting.add(contactId);
      for (const dependency of proposal.contributors.find(item => item.contactId === contactId).dependsOnContacts) { if (!ids.has(dependency)) fail(400, 'missing_participant', t('serverrun.creation.dependency.missingParticipant')); visit(dependency); }
      visiting.delete(contactId); visited.add(contactId);
    };
    try {
      if (runs.some(run => !this.handoffCurrent(thread, run))) fail(409, 'artifact_handoff_changed', t('serverrun.creation.handoff.changed'));
      for (const contactId of ids) visit(contactId);
      proposal.state = 'ready'; delete proposal.error;
    }
    catch (error) { proposal.state = 'needs_input'; proposal.error = error.message; }
    proposal.planHash = digest(JSON.stringify({ title: proposal.title, kind: proposal.kind, goal: proposal.goal, artifactId: proposal.artifactId, baseRevisionId: proposal.baseRevisionId, audienceIds: proposal.audienceIds, audienceBindings: proposal.audienceBindings, inputs: proposal.inputs, readPaths: proposal.readPaths, publishPaths: proposal.publishPaths, contributors: proposal.contributors }));
    proposal.publishedAt ||= now();
    proposal.version++; this.store.put('creation_proposal', proposal); this.notify({ threadId }); return proposal;
  }
  decide(proposalId, body) {
    const result = this.store.idempotent(`creation:${proposalId}`, body.clientId, body, () => {
      const proposal = this.store.require('creation_proposal', proposalId);
      if (body.version !== proposal.version) fail(409, 'version_conflict', t('serverrun.creation.proposal.changed'));
      const allowedStates = body.choice === 'reject' ? ['ready', 'needs_input'] : ['ready'];
      if (!allowedStates.includes(proposal.state) || !['approve', 'reject'].includes(body.choice)) fail(409, 'inactive_proposal', t('serverrun.creation.proposal.inactive'));
      if (body.choice === 'reject') { proposal.state = 'rejected'; proposal.version++; proposal.decidedAt = now(); this.store.put('creation_proposal', proposal); return { proposal, collaboration: null }; }
      const thread = this.store.require('thread', proposal.threadId);
      if (thread.taskTeam) fail(409, 'task_team_scope', t('serverrun.creation.taskTeam.scope'));
      if (thread.sharedAgent) for (const contributor of proposal.contributors) {
        this.options.assertSharedAgentRun(thread, thread.runs.find(run => run.id === this.contributorRun(proposal, contributor)));
      }
      this.workInput(proposal);
      if (!proposal.contributors.every(item => this.cardAllowed(thread.id, this.contributorRun(proposal, item), thread.memberIds))) fail(403, 'permission_required', t('serverrun.creation.proposal.sourceWithdrawn'));
      for (const contribution of proposal.contributors) {
        const participant = proposal.participants.find(item => item.contactId === contribution.contactId), contact = this.store.require('contact', contribution.contactId);
        if (!thread.memberIds.includes(contact.id) || !matchesParticipant(contact, participant)) fail(409, 'binding_changed', t('serverrun.creation.proposal.participantChanged'));
      }
      if (proposal.artifactId && this.store.require('workspace_artifact', proposal.artifactId).headRevisionId !== proposal.baseRevisionId) fail(409, 'version_conflict', t('serverrun.creation.proposal.artifactUpdated'));
      const collaboration = this.runtime.create(proposal);
      proposal.state = 'approved'; proposal.version++; proposal.workId = collaboration.id; proposal.decidedAt = now(); this.store.put('creation_proposal', proposal);
      return { proposal, collaboration };
    });
    if (result.collaboration) this.runtime.enqueueNext(result.collaboration.id);
    this.notify({ threadId: result.proposal.threadId }); return result;
  }
  ownerUpdate(proposalId, body) {
    const result = this.store.idempotent(`creation-change:${proposalId}`, body.clientId, body, () => {
      const proposal = this.store.require('creation_proposal', proposalId);
      if (!['ready', 'needs_input'].includes(proposal.state) || proposal.version !== body.version) fail(409, 'version_conflict', t('serverrun.creation.proposal.reopen'));
      if (typeof body.goal !== 'string' || !body.goal.trim() || body.goal.length > 4000) fail(400, 'invalid_request', t('serverrun.creation.goal.invalid'));
      for (const values of [body.tasks, body.paths, body.dependencies]) if (values && (typeof values !== 'object' || Array.isArray(values) || Object.keys(values).some(contactId => !proposal.contributors.some(item => item.contactId === contactId)))) fail(400, 'invalid_request', t('serverrun.creation.participants.restricted'));
      for (const contribution of proposal.contributors) {
        if (body.tasks?.[contribution.contactId] !== undefined) { const task = body.tasks[contribution.contactId]; if (typeof task !== 'string' || !task.trim() || task.length > 3000) fail(400, 'invalid_request', t('serverrun.creation.task.invalid')); contribution.task = task; }
        if (body.paths?.[contribution.contactId]) contribution.writePaths = creationPaths(body.paths[contribution.contactId]);
        if (body.dependencies?.[contribution.contactId]) { const values = body.dependencies[contribution.contactId]; if (!Array.isArray(values) || values.some(contactId => contactId === contribution.contactId || !proposal.contributors.some(item => item.contactId === contactId))) fail(400, 'invalid_dependency', t('serverrun.creation.dependency.selectPeer')); contribution.dependsOnContacts = [...new Set(values)]; }
      }
      proposal.goal = body.goal.trim(); proposal.state = 'draft'; this.store.put('creation_proposal', proposal);
      return this.seal(proposal.threadId, proposal.messageId, true);
    });
    this.notify({ threadId: result.threadId }); return result;
  }
  assertHandoffAgent(thread, expected) {
    if (!expected || typeof expected.id !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(expected.id) ||
        !Number.isSafeInteger(expected.version) || Object.keys(expected).some(key => !['id', 'version'].includes(key))) {
      fail(400, 'bad_request', t('serverrun.creation.agent.versionRequired'));
    }
    const contact = this.store.get('contact', expected.id), binding = contact?.binding;
    if (!thread.memberIds.includes(expected.id) || contact?.kind !== 'agent' || contact.version !== expected.version ||
        contact.externalGuest || contact.systemRole || contact.groupLegacy || contact.added === false ||
        binding?.type !== 'local' || !['codex', 'pi', 'dsh'].includes(binding.localAgentId)) {
      fail(409, 'handoff_agent_changed', t('serverrun.creation.agent.identityChanged'));
    }
    const base = binding.localAgentId === 'dsh' ? contact : this.store.get('contact', `agent_${binding.localAgentId}`);
    if (base?.availability !== 'ready' || base.profile?.runtime?.protocol === 'acp' || this.options.codexArgs ||
        (thread.kind === 'group' && thread.responsePolicies?.[expected.id] === 'manual')) {
      fail(409, 'handoff_agent_changed', t('serverrun.creation.agent.unavailable'));
    }
    try { if (base.profile) resolveExecution(base.profile, contact.configuration || {}); }
    catch { fail(409, 'handoff_agent_changed', t('serverrun.creation.agent.configChanged')); }
  }
  assertOwnedHandoffThread(thread) {
    if (!['direct', 'group'].includes(thread.kind) || !ownerMaterialThread(thread) || thread.taskTeam ||
        this.options.groupSharing?.current(thread.id)?.state === 'published') {
      fail(403, 'artifact_share_scope', t('serverrun.creation.share.scope'));
    }
  }
  handoffApprovalId(linkId, agentId) { return digest(`${linkId}:${agentId}`); }
  saveHandoffApproval(thread, link, agent) {
    if (!agent) return;
    this.store.put('artifact_handoff_approval', { id: this.handoffApprovalId(link.id, agent.id), agentVersion: agent.version,
      threadVersion: thread.version, linkVersion: link.version });
  }
  artifactHandoffLink(thread, input) {
    this.assertOwnedHandoffThread(thread);
    const link = this.store.list('artifact_link').find(entry => entry.threadId === thread.id && entry.artifactId === input.artifactId);
    const artifact = this.store.get('workspace_artifact', input.artifactId);
    const revision = this.store.get('artifact_revision', input.revisionId);
    if (!artifact || artifact.ownerId !== 'self' || !materialPromotionVisible(this.store, artifact) ||
        !libraryVisibleAfterFederatedReview(this.store, [artifact]).length || revision?.state !== 'committed' || revision.artifactId !== artifact.id ||
        link?.state !== 'active' || link.follow !== false || link.revisionId !== input.revisionId || !link.paths?.includes('**') ||
        !isDeepStrictEqual(new Set(link.audienceIds), new Set(thread.memberIds)) ||
        !isDeepStrictEqual(link.audienceBindings, this.audienceBindings(thread.memberIds))) {
      fail(409, 'artifact_handoff_changed', t('serverrun.creation.handoff.changed'));
    }
    return link;
  }
  prepareArtifactHandoff(thread, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).length !== 3 || !['artifactId', 'revisionId', 'agentId'].every(key =>
          typeof input[key] === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(input[key]))) {
      fail(400, 'bad_request', t('serverrun.creation.handoff.selectionRequired'));
    }
    const link = this.artifactHandoffLink(thread, input);
    const approval = this.store.get('artifact_handoff_approval', this.handoffApprovalId(link.id, input.agentId));
    if (!approval || approval.linkVersion !== link.version || approval.threadVersion !== thread.version) {
      fail(409, 'artifact_handoff_changed', t('serverrun.creation.handoff.agentChanged'));
    }
    this.assertHandoffAgent(thread, { id: input.agentId, version: approval.agentVersion });
    return { ...input, linkId: link.id, linkVersion: link.version, threadVersion: thread.version, agentVersion: approval.agentVersion };
  }
  assertArtifactHandoffRun(thread, run) {
    const handoff = run.artifactHandoff;
    const link = this.artifactHandoffLink(thread, handoff);
    if (run.contactId !== handoff.agentId || handoff.linkId !== link.id || handoff.linkVersion !== link.version || handoff.threadVersion !== thread.version) {
      fail(409, 'artifact_handoff_changed', t('serverrun.creation.handoff.changed'));
    }
    this.assertHandoffAgent(thread, { id: handoff.agentId, version: handoff.agentVersion });
  }
  handoffCurrent(thread, run) {
    if (!run?.artifactHandoff) return true;
    try {
      this.assertArtifactHandoffRun(thread, run);
      return true;
    } catch (error) {
      if (!(error instanceof APIError)) throw error;
      return false;
    }
  }
  share(artifactId, { threadId, revisionId, follow = false, paths = ['**'], revoke = false, expectedVersion, expectedThreadVersion, handoffAgent }) {
    const artifact = this.store.require('workspace_artifact', artifactId), thread = this.store.require('thread', threadId);
    if (expectedThreadVersion !== undefined) {
      if (artifact.ownerId !== 'self' || !materialPromotionVisible(this.store, artifact) ||
          !libraryVisibleAfterFederatedReview(this.store, [artifact]).length) fail(404, 'not_found', t('servercore.request.recordNotFound'));
      this.assertOwnedHandoffThread(thread);
      if (!Number.isSafeInteger(expectedThreadVersion) || thread.version !== expectedThreadVersion) {
        fail(409, 'group_changed', t('serverrun.creation.thread.changed'));
      }
    }
    if (handoffAgent !== undefined) {
      if (expectedThreadVersion === undefined) fail(400, 'bad_request', t('serverrun.creation.thread.versionRequired'));
      this.assertHandoffAgent(thread, handoffAgent);
    }
    const existing = this.store.list('artifact_link').find(link => link.artifactId === artifactId && link.threadId === threadId);
    const activeWork = () => this.store.list('collaboration').filter(item =>
      item.threadId === threadId && item.artifactId === artifactId && !['completed', 'cancelled'].includes(item.status));
    const assertChangeAvailable = work => {
      if (expectedThreadVersion === undefined) return;
      const activeHandoff = thread.runs.some(run => run.artifactHandoff?.artifactId === artifactId &&
        (['queued', 'running', 'verifying'].includes(run.status) || this.store.unresolved(run) || run.requiresReconciliation));
      if (work.length || activeHandoff) fail(409, 'artifact_share_in_use', t('serverrun.creation.share.inUse'));
    };
    if (revoke) {
      if (!existing || (existing.version || 1) !== expectedVersion) fail(409, 'version_conflict', t('serverrun.creation.share.revokeConflict'));
      const work = activeWork();
      assertChangeAvailable(work);
      const link = this.store.put('artifact_link', { ...existing, state: 'revoked', version: (existing.version || 1) + 1 });
      for (const entry of work) this.store.put('collaboration', { ...entry, publishRevoked: true });
      this.revokeSource(threadId, artifactId); this.notify({ threadId }); return link;
    }
    if (this.artifacts.revision(artifactId, revisionId).state !== 'committed') fail(400, 'invalid_revision', t('serverrun.creation.share.revisionOnly'));
    const version = (existing?.version || 0) + 1;
    const link = { id: existing?.id || `link_${digest(`${artifactId}:${threadId}`).slice(0, 32)}`, artifactId: artifact.id, threadId, revisionId, follow: follow === true,
      paths: creationPaths(paths), audienceIds: [...thread.memberIds], audienceBindings: this.audienceBindings(thread.memberIds), version, publicationVersion: version, state: 'active', createdAt: now() };
    if (expectedThreadVersion !== undefined && existing?.state === 'active' && existing.revisionId === revisionId && existing.follow === link.follow &&
        isDeepStrictEqual(new Set(existing.paths), new Set(link.paths)) &&
        isDeepStrictEqual(new Set(existing.audienceIds), new Set(link.audienceIds)) &&
        isDeepStrictEqual(existing.audienceBindings, link.audienceBindings)) {
      this.saveHandoffApproval(thread, existing, handoffAgent);
      return existing;
    }
    const work = activeWork();
    assertChangeAvailable(work);
    this.store.put('artifact_link', link);
    this.saveHandoffApproval(thread, link, handoffAgent);
    for (const entry of work) this.store.put('collaboration', { ...entry, publishRevoked: true });
    this.notify({ threadId }); return link;
  }
  assertParticipantScope(thread, contactId) {
    if (agentPair(thread, this.store) && !thread.memberIds.includes(contactId)) {
      fail(409, 'agent_direct_private', t('serveractions.membership'));
    }
  }
  requestPermission(context, input) {
    if (input.capability !== 'artifact_read' && !input.paths?.length) fail(400, 'invalid_request', t('serverrun.creation.permission.pathRequired'));
    if (input.capability === 'participant' && !input.contactId) fail(400, 'invalid_request', t('serverrun.creation.permission.peerRequired'));
    if (input.capability === 'participant') this.assertParticipantScope(this.store.require('thread', context.threadId), input.contactId);
    const artifactId = input.artifactId || (context.grantId ? this.grant(context).artifactId : null);
    const target = this.store.get('contact', input.contactId || context.contactId);
    const request = { id: id('permission'), threadId: context.threadId, runId: context.runId, workId: context.workId || null, requestedBy: context.contactId,
      stepId: context.stepId || null, capability: input.capability, artifactId, revisionId: input.revisionId || (artifactId ? this.store.get('workspace_artifact', artifactId)?.headRevisionId || null : null), paths: creationPaths(input.paths), contactId: input.contactId || context.contactId,
      targetBinding: target?.binding?.type === 'local' ? { localAgentId: target.binding.localAgentId, version: target.version } : null,
      reason: input.reason, state: 'pending', version: 1, audienceIds: context.mode === 'work' ? [...new Set(['self', ...this.store.require('collaboration', context.workId).participants.map(item => item.contactId)])] : context.audienceIds, createdAt: now() };
    const previous = this.store.list('capability_request').find(item => item.state === 'pending' && item.threadId === request.threadId && item.workId === request.workId && item.capability === request.capability && item.artifactId === request.artifactId && item.contactId === request.contactId && JSON.stringify(item.paths) === JSON.stringify(request.paths));
    if (previous) return { requestId: previous.id, state: 'pending', notice: t('serverrun.creation.permission.duplicate') };
    this.store.put('capability_request', request); return { requestId: request.id, state: request.state, notice: t('serverrun.creation.permission.requested') };
  }
  decidePermission(requestId, body) {
    const result = this.store.idempotent(`permission:${requestId}`, body.clientId, body, () => {
      const request = this.store.require('capability_request', requestId);
      if (request.version !== body.version || request.state !== 'pending' || !['approve', 'reject'].includes(body.choice)) fail(409, 'version_conflict', t('serverrun.creation.permission.updated'));
      if (body.choice === 'approve') {
        const thread = this.store.require('thread', request.threadId);
        if (thread.taskTeam) fail(409, 'task_team_scope', t('serverrun.creation.taskTeam.scope'));
        if (thread.sharedAgent) this.options.assertSharedAgentRun(thread, thread.runs.find(run => run.id === request.runId));
        const work = request.workId ? this.store.require('collaboration', request.workId) : null;
        const grant = work ? this.store.require('capability_grant', work.grantId) : null;
        if (grant && (grant.state !== 'active' || grant.expiresAt <= this.clock())) fail(409, 'grant_revoked', t('serverrun.creation.permission.grantExpired'));
        if (request.capability === 'artifact_read') {
          if (!request.artifactId || !request.revisionId) fail(400, 'invalid_request', t('serverrun.creation.permission.versionRequired'));
          if (grant) {
            const participants = [...new Set(['self', ...work.participants.map(item => item.contactId)])];
            if (JSON.stringify([...participants].sort()) !== JSON.stringify([...request.audienceIds].sort())) fail(409, 'source_review_required', t('serverrun.creation.permission.participantsChanged'));
            grant.extraReads.push({ permissionId: request.id, artifactId: request.artifactId, revisionId: request.revisionId, paths: request.paths });
            grant.audienceIds = participants; work.audienceIds = participants; work.audienceBindings = this.audienceBindings(participants); work.privateSources = true;
            this.store.put('capability_grant', grant); this.store.put('collaboration', work);
            const outputLink = this.store.list('artifact_link').find(link => link.threadId === work.threadId && link.artifactId === work.artifactId);
            if (outputLink) this.store.put('artifact_link', { ...outputLink, audienceIds: outputLink.audienceIds.filter(id => participants.includes(id)),
              publicationVersion: outputLink.publicationVersion ?? outputLink.version ?? 1, version: (outputLink.version || 1) + 1 });
          } else {
            const link = this.share(request.artifactId, { threadId: request.threadId, revisionId: request.revisionId, paths: request.paths }); link.audienceIds = request.audienceIds; this.store.put('artifact_link', link);
          }
        } else if (request.capability === 'artifact_write') {
          const participant = grant?.participants.find(item => item.contactId === request.contactId), step = work?.steps.find(item => item.id === request.stepId);
          if (!participant || request.artifactId !== grant.artifactId || !step || step.contactId !== request.contactId) fail(400, 'invalid_request', t('serverrun.creation.permission.writeScope'));
          participant.writePaths = [...new Set([...participant.writePaths, ...request.paths])];
          step.writePaths = [...new Set([...step.writePaths, ...request.paths])];
          this.store.put('capability_grant', grant); this.store.put('collaboration', work);
        } else {
          if (!grant || !work) fail(400, 'invalid_request', t('serverrun.creation.permission.planRequired'));
          if (grant.extraReads.length || work.inputs?.sources?.length) fail(409, 'source_review_required', t('serverrun.creation.permission.extraSourcesUsed'));
          const contact = this.store.require('contact', request.contactId), thread = this.store.require('thread', work.threadId);
          this.assertParticipantScope(thread, contact.id);
          if (contact.kind !== 'agent' || !['codex', 'pi', 'dsh'].includes(contact.binding?.localAgentId) || contact.version !== request.targetBinding?.version || contact.binding.localAgentId !== request.targetBinding?.localAgentId) fail(409, 'binding_changed', t('serverrun.creation.permission.bindingChanged'));
          const base = contact.binding.localAgentId === 'dsh' ? contact : this.store.require('contact', `agent_${contact.binding.localAgentId}`);
          const participant = { contactId: contact.id, localAgentId: contact.binding.localAgentId, contactSnapshot: { id: contact.id, name: contact.name, handle: contact.handle, description: contact.description, instructions: contact.instructions, version: contact.version, modelProfileId: contact.binding.modelProfileId },
            executionSnapshot: contact.binding.localAgentId === 'dsh' ? undefined : resolveExecution(base.profile, contact.configuration || {}), writePaths: request.paths };
          if (!thread.memberIds.includes(contact.id)) { thread.memberIds.push(contact.id); thread.members.push({ contactId: contact.id, visibleAfterMessageId: thread.messages.at(-1)?.id || null }); thread.version++; this.store.put('thread', thread); }
          if (!grant.participants.some(item => item.contactId === contact.id)) grant.participants.push({ contactId: contact.id, localAgentId: participant.localAgentId, modelProfileId: contact.binding.modelProfileId, writePaths: request.paths });
          if (!work.participants.some(item => item.contactId === contact.id)) work.participants.push(participant);
          grant.audienceIds = [...new Set([...grant.audienceIds, contact.id])]; work.audienceIds = grant.audienceIds;
          work.audienceBindings = { ...work.audienceBindings, [contact.id]: JSON.stringify(contact.binding) };
          this.store.put('capability_grant', grant); this.store.put('collaboration', work); this.runtime.updateLink(work);
        }
      }
      request.state = body.choice === 'approve' ? 'approved' : 'rejected'; request.version++; request.decidedAt = now(); this.store.put('capability_request', request); return request;
    });
    if (['approved', 'rejected'].includes(result.state) && result.workId && !this.store.require('thread', result.threadId).taskTeam) {
      const work = this.store.require('collaboration', result.workId), step = work.steps.find(item => item.id === result.stepId);
      if (step?.status === 'waiting_permission') { work.messages.push({ id: id('handoff'), fromContactId: 'self', toContactId: step.contactId, text: result.state === 'approved' ? '用户已批准这次额外范围，请读取当前授权后继续。' : '用户拒绝了这次额外范围；请在原授权范围内完成替代方案，不要重复申请相同范围。', createdAt: now() }); step.status = 'queued'; step.resumeStageId = step.stageId; if (!work.haltReason) work.status = 'queued'; this.store.put('collaboration', work); this.runtime.enqueueNext(work.id); }
    }
    this.notify({ threadId: result.threadId }); return result;
  }
  canPublishConversation(threadId, runId) {
    const thread = this.store.require('thread', threadId), run = thread.runs.find(item => item.id === runId);
    if (!run || !this.handoffCurrent(thread, run)) return false;
    if (this.options.groupSharing && !this.options.groupSharing.canUseTools(thread, run)) return false;
    const source = thread.messages.find(message => message.id === run.messageId);
    const audience = (source?.recipientIds || run.participantSnapshot?.map(peer => peer.id) || thread.memberIds || []).filter(contactId => !thread.memberIds || thread.memberIds.includes(contactId));
    if (run.chatToolReads?.length && !this.options.chatTools?.canReadMessage({ chatToolReads: run.chatToolReads }, audience)) return false;
    if (!run.artifactReads?.length) return true;
    try { return this.readDependenciesAllowed(threadId, run.artifactReads, audience); } catch { return false; }
  }
  inputReferences(thread, messageId) {
    const message = thread.messages.find(item => item.id === messageId);
    return { threadId: thread.id, messageId, requestHash: digest(message.text), sources: (message.attachments || []).map(source => ({ id: source.id, name: source.name, sha256: digest(source.text) })) };
  }
  workInput(work) {
    const refs = work.inputs; if (!refs) return { request: '', sources: [] };
    const message = this.store.require('thread', refs.threadId).messages.find(item => item.id === refs.messageId);
    if (!message || digest(message.text) !== refs.requestHash) fail(409, 'input_changed', t('serverrun.creation.input.changed'));
    const sources = refs.sources.map(ref => { const source = message.attachments?.find(item => item.id === ref.id); if (!source || source.name !== ref.name || digest(source.text) !== ref.sha256) fail(409, 'input_changed', t('serverrun.creation.attachment.changed')); return { ...ref, text: source.text }; });
    return { request: message.text, sources };
  }
  revokeSource(threadId, artifactId) {
    for (const work of this.store.list('collaboration').filter(item => item.threadId === threadId && !['completed', 'cancelled'].includes(item.status))) {
      const grant = this.store.require('capability_grant', work.grantId);
      if (work.artifactId === artifactId || grant.extraReads.some(read => read.artifactId === artifactId)) this.runtime.revokeWork(work.id, '来源共享已撤回');
    }
  }
  revokePermission(requestId, body) {
    const request = this.store.idempotent(`permission-revoke:${requestId}`, body.clientId, body, () => {
      const request = this.store.require('capability_request', requestId);
      if (request.version !== body.version || request.state !== 'approved' || !request.workId) fail(409, 'version_conflict', t('serverrun.creation.revoke.changed'));
      this.runtime.revokeWork(request.workId, '所有者撤回这次额外权限'); request.state = 'revoked'; request.version++; request.revokedAt = now(); this.store.put('capability_request', request); return request;
    }); this.notify({ threadId: request.threadId }); return request;
  }
  reconcileMembership(threadId) {
    const thread = this.store.require('thread', threadId);
    for (const link of this.store.list('artifact_link').filter(item => item.threadId === threadId && item.state === 'active')) {
      const audienceIds = link.audienceIds.filter(contactId => thread.memberIds.includes(contactId) && link.audienceBindings?.[contactId] === JSON.stringify(this.store.get('contact', contactId)?.binding || null));
      if (audienceIds.length !== link.audienceIds.length) this.store.put('artifact_link', { ...link, audienceIds,
        publicationVersion: link.publicationVersion ?? link.version ?? 1, version: (link.version || 1) + 1 });
    }
    for (const work of this.store.list('collaboration').filter(item => item.threadId === threadId && !['completed', 'cancelled'].includes(item.status))) {
      const grant = this.store.require('capability_grant', work.grantId);
      work.audienceIds = work.audienceIds.filter(contactId => thread.memberIds.includes(contactId) && work.audienceBindings?.[contactId] === JSON.stringify(this.store.get('contact', contactId)?.binding || null)); grant.audienceIds = work.audienceIds;
      for (const participant of grant.participants) {
        const contact = this.store.get('contact', participant.contactId);
        if (thread.memberIds.includes(participant.contactId) && matchesParticipant(contact, participant)) continue;
        if (!grant.revokedContacts.includes(participant.contactId)) grant.revokedContacts.push(participant.contactId);
        for (const step of work.steps.filter(item => item.contactId === participant.contactId && item.status !== 'completed')) {
          step.status = 'cancelled'; step.error = '参与者已移除或绑定改变';
          for (const runId of step.runIds) this.options.cancelRun?.(threadId, runId);
        }
        for (const contribution of this.store.list('artifact_contribution').filter(item => item.contactId === participant.contactId && item.state === 'submitted' && work.steps.some(step => step.runIds.includes(item.runId)))) this.store.put('artifact_contribution', { ...contribution, state: 'quarantined' });
      }
      this.store.put('capability_grant', grant); this.store.put('collaboration', work);
    }
    this.notify({ threadId });
  }
  #proposalCard(thread, proposal) {
    const threadId = thread.id;
    const base = { id: proposal.id, messageId: proposal.messageId, version: proposal.version, createdAt: proposal.createdAt, publishedAt: proposal.publishedAt };
    if (!proposal.contributors.every(item => this.cardAllowed(threadId, this.contributorRun(proposal, item, thread), thread.memberIds, thread))) return { ...base, title: t('serverrun.creation.card.withdrawn'), goal: t('serverrun.creation.card.scopeChanged'), state: 'restricted', kind: 'document', artifactId: null, baseRevisionId: null, audienceIds: [], sourceNames: [], readPaths: [], publishPaths: [], participants: [], contributors: [] };
    return { ...base, title: proposal.title, kind: proposal.kind, goal: proposal.goal, artifactId: proposal.artifactId, baseRevisionId: proposal.baseRevisionId, state: proposal.state, error: proposal.error, workId: proposal.workId, audienceIds: proposal.audienceIds, sourceNames: proposal.sourceNames, readPaths: proposal.readPaths, publishPaths: proposal.publishPaths,
      participants: proposal.participants.map(({ contactId, localAgentId, contactSnapshot, executionSnapshot }) => ({ contactId, localAgentId, contactSnapshot: { id: contactId, name: contactSnapshot.name }, executionSnapshot })), contributors: proposal.contributors.map(({ runId: _runId, ...contribution }) => contribution) };
  }

  approvalInbox() {
    const groups = new Map();
    const group = threadId => {
      const thread = this.store.get('thread', threadId);
      if (!thread) return null;
      if (!groups.has(threadId)) groups.set(threadId, { threadId, title: thread.title, proposals: [], permissionRequests: [] });
      return { thread, row: groups.get(threadId) };
    };
    for (const proposal of this.store.list('creation_proposal')) {
      const resolved = ['approved', 'rejected'].includes(proposal.state);
      if (!resolved && !['ready', 'needs_input'].includes(proposal.state)) continue;
      const listing = group(proposal.threadId);
      if (!listing) continue;
      const card = this.#proposalCard(listing.thread, proposal);
      if (card.state !== 'restricted' || resolved) listing.row.proposals.push({ ...card,
        state: proposal.state, createdAt: proposal.createdAt, decidedAt: proposal.decidedAt,
        ...(card.state === 'restricted' && { contentRestricted: true }) });
    }
    for (const { id, threadId, state, requestedBy, createdAt, decidedAt, revokedAt } of this.store.list('capability_request')) {
      if (['pending', 'approved', 'rejected', 'revoked'].includes(state)) {
        group(threadId)?.row.permissionRequests.push({ id, requestedBy, state, createdAt, decidedAt, revokedAt });
      }
    }
    return [...groups.values()].filter(row => row.proposals.length || row.permissionRequests.length);
  }

  forThread(threadId) {
    const thread = this.store.require('thread', threadId);
    const links = this.store.listForThread('artifact_link', threadId, null).filter(link => link.state === 'active');
    const linksByArtifact = new Map();
    for (const link of links) {
      const related = linksByArtifact.get(link.artifactId);
      if (related) related.push(link);
      else linksByArtifact.set(link.artifactId, [link]);
    }
    const canView = (artifactId, revisionId) =>
      this.#conversationLinkAllowed(thread, thread.memberIds ?? ['self'], linksByArtifact.get(artifactId) || [], artifactId, revisionId);

    const runSources = new Map((thread.runs ?? []).map(run => [run.id, run.messageId]));
    return { proposals: this.store.listForThread('creation_proposal', threadId, null).map(proposal => this.#proposalCard(thread, proposal)),
      collaborations: this.store.listForThread('collaboration', threadId, null).map(work => {
        const visible = work.status === 'completed' && work.artifactId && work.finalRevisionId && canView(work.artifactId, work.finalRevisionId);
        return { id: work.id, threadId, messageId: work.messageId, createdAt: work.createdAt,
          finishedAt: work.finishedAt || (work.status === 'completed' && this.store.get('artifact_revision', work.finalRevisionId)?.deliveredAt) || undefined,
          title: visible ? this.store.require('workspace_artifact', work.artifactId).title : t('creation.scope.artifact'), artifactId: visible ? work.artifactId : null,
          status: work.status, error: work.status === 'blocked' ? collaborationHaltMessage(work.haltReason) : undefined,
          finalRevisionId: visible ? work.finalRevisionId : undefined,
          steps: work.steps.map(step => ({ id: step.id, contactId: step.contactId, status: step.status, submittedRevisionId: step.submittedRevisionId ? 'saved' : undefined, task: t('serverrun.creation.collaboration.defaultTask') })),
          finalChecks: work.finalChecks ? { passed: work.finalChecks.passed, errors: [], scope: work.finalChecks.scope } : undefined,
          previewChecks: work.previewChecks ? { passed: work.previewChecks.passed, errors: [] } : undefined };
      }),
      links: links.filter(item => canView(item.artifactId, item.revisionId)),
      permissionRequests: this.store.listForThread('capability_request', threadId, null).map(({ id, capability, state, version, requestedBy, contactId, workId, runId, createdAt }) =>
        ({ id, capability, state, version, requestedBy, contactId, workId, createdAt, messageId: runSources.get(runId), reason: '', paths: [], audienceIds: [] })),
      toolActivity: this.store.listForThread('artifact_tool_receipt', threadId, 100) };
  }
  async close() { await this.runtime.close(); }
}
