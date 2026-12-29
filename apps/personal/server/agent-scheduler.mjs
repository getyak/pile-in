import { Cron } from './integration-sdks.mjs';
import { t } from './i18n.mjs';
import { APIError, connectionIdentity, digest, id } from './store.mjs';
import { controlCharacterCode, hasControlCharacters, stripControlCharacters } from './message-control.mjs';
import { isActiveRunStatus } from './run-phase.mjs';
import { isBuiltInAgentId } from './local-agent-ids.mjs';

const MINUTE = 60_000;
const fail = (message, code = 'bad_request', status = 400) => { throw new APIError(status, code, message); };
const defaults = () => ({ enabled: false, mode: 'interval', intervalMinutes: 60, time: '09:00', timeZone: 'Asia/Shanghai', maxRunsPerDay: 4, allowTools: false, maintainDocument: false });
const formatters = new Map();
function localParts(date, zone) {
  if (!formatters.has(zone)) formatters.set(zone, new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  const parts = Object.fromEntries(formatters.get(zone).formatToParts(date).map(part => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** At most one slot per local day, including a repeated DST hour. A nonexistent time skips that day. */
export function nextDailyRun(after, time, timeZone) {
  return calendarTime(after, time, timeZone, '*');
}
function calendarTime(after, time, zone, days) {
  const [hour, minute] = time.split(':').map(Number);
  const parsed = Cron.parse([minute, hour, '*', '*', days].join(' '), zone);
  const next = parsed.kind === 'accepted' && parsed.rule.next(+after);
  if (!next) fail(t('serveractions.nextRun'));
  return next;
}
const calendar = mode => ['daily', 'weekdays'].includes(mode);
const validPlanId = value => typeof value === 'string' && /^plan_[a-zA-Z0-9_-]{1,80}$/.test(value);
const planKey = (contactId, planId = 'default') => {
  if (planId === 'default') return contactId;
  if (!validPlanId(planId)) fail('Invalid plan ID');
  return contactId + ':' + planId;
};
const slotId = (key, version, slot) => digest(`${key}:${version}:${slot}`);

export function hasTimerReceipt(store, thread, run) {
  const schedule = run.agentSchedule;
  if (schedule?.trigger !== 'timer' || schedule.contactId !== run.contactId || !privateOwnerChat(thread, run) ||
      thread.friendAgentGrant || !Number.isFinite(Date.parse(schedule.slot))) return false;
  if (schedule.planId !== undefined && schedule.planId !== 'default' && !validPlanId(schedule.planId)) return false;
  const key = planKey(run.contactId, schedule.planId);
  const receipt = store.get('schedule_slot', slotId(key, schedule.version, schedule.slot));
  return receipt?.threadId === thread.id && receipt.runId === run.id;
}

const matches = (run, record) => run.agentSchedule &&
  (run.agentSchedule.planId ?? 'default') === (record.planId ?? 'default');
function nextDay(after, timeZone) {
  const day = localParts(after, timeZone).day;
  for (let at = Math.floor(+after / MINUTE) * MINUTE + MINUTE; at <= +after + 27 * 60 * MINUTE; at += MINUTE) {
    if (localParts(new Date(at), timeZone).day > day) return new Date(at).toISOString();
  }
  fail(t('serveractions.nextQuota'));
}
function nextTime(date, scheduler) {
  if (scheduler.mode === 'weekdays') return calendarTime(date, scheduler.time, scheduler.timeZone, '1-5');
  if (scheduler.mode === 'once') return scheduler.at;
  return scheduler.mode === 'daily' ? nextDailyRun(date, scheduler.time, scheduler.timeZone) : new Date(+date + scheduler.intervalMinutes * MINUTE).toISOString();
}

export function parseGoalDecision(output) {
  let value;
  try { value = JSON.parse(output); } catch { /* Never interpret prose as a scheduling command. */ }
  const invalid = () => fail(t('serveractions.goalInvalid'), 'invalid_goal_decision', 502);
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['reply', 'goalStatus', 'nextRunMinutes', 'reason'].includes(key)) ||
      typeof value.reply !== 'string' || !value.reply.trim() || value.reply.length > 200_000 ||
      typeof value.reason !== 'string' || !value.reason.trim() || value.reason.length > 1000 || !['continue', 'completed', 'needs_input'].includes(value.goalStatus)) invalid();
  if (value.goalStatus === 'continue' ? !Number.isInteger(value.nextRunMinutes) || value.nextRunMinutes < 15 || value.nextRunMinutes > 1440 : value.nextRunMinutes !== null) invalid();
  return { reply: value.reply.trim(), goalStatus: value.goalStatus, nextRunMinutes: value.nextRunMinutes, reason: value.reason.trim() };
}

const tool = (name, description, properties, required = []) => ({
  name, description, inputSchema: { type: 'object', additionalProperties: false, properties, required },
});
const string = { type: 'string' };
const planFields = {
  title: { ...string, maxLength: 80, description: 'Short action title in the owner’s language, without the schedule. Example: 整理阅读笔记' },
  goal: { ...string, description: 'What to do and how to tell when it is complete.' },
  mode: { ...string, enum: ['once', 'interval', 'daily', 'weekdays', 'autonomous'] },
  at: { ...string, description: 'For once, an ISO instant including UTC offset.' },
  time: { ...string, description: 'For daily or weekdays, local HH:mm.' },
  timeZone: { ...string, description: 'IANA zone for local times.' },
  intervalMinutes: { type: 'integer', minimum: 15, description: 'For interval or the first autonomous check.' },
};
const management = [
  tool('schedule_propose', 'Draft a future follow-up for this Agent when the owner wants one. Include a short title. The owner can confirm the card directly in chat. Use schedule_update for revisions. Never promise it is active.', planFields, ['goal', 'mode']),
  tool('schedule_list', 'Get the host time, local time zone and plans for this Agent in this private chat.', {}),
  tool('schedule_get', 'Read one of your plans.', { planId: string }, ['planId']),
  tool('schedule_update', 'Revise an unapproved draft only. Owner controls active plans.', { ...planFields, planId: string, version: { type: 'integer' } }, ['planId','version','goal','mode']),
];
const checkpointTool = tool('schedule_checkpoint', 'Record the outcome of this check. Applies only after successful completion. Then reply normally.', {
  goalStatus: { ...string, enum: ['continue', 'completed', 'needs_input'] },
  nextRunMinutes: { type: 'integer', minimum: 15, maximum: 1440, description: 'Only for continue.' },
  reason: string,
}, ['goalStatus', 'reason']);
function privateOwnerChat(thread, run) {
  return thread.kind === 'direct' && thread.memberIds?.length === 2 && thread.memberIds.includes('self') &&
    thread.memberIds.includes(run.contactId) && !thread.sharedAgent && !thread.purpose && !thread.taskTeam &&
    !thread.federatedAgentScope && !run.sharedGroup && !run.collaboration && !run.workspaceTrigger &&
    !run.groupTask && run.mode === 'codex';
}

// The plan owns a stable document ID. Its head references an immutable, verified
// reply in the original chat. Never persist a second copy in schedule receipts.
function verifiedDocumentBody(store, thread, run, metadata) {
  if (!metadata?.verifiedAt || metadata.threadId !== thread.id || metadata.runId !== run.id ||
      run.verificationState !== 'verified' || run.verification?.artifactId !== metadata.id ||
      run.verification.sha256 !== metadata.sha256) return null;
  const artifact = store.get('artifact', metadata.id);
  if (!artifact?.verifiedAt || artifact.threadId !== thread.id || artifact.runId !== run.id ||
      artifact.id !== metadata.id || artifact.sha256 !== metadata.sha256 ||
      typeof artifact.body !== 'string' || !artifact.body.trim() || digest(artifact.body) !== metadata.sha256) return null;
  return artifact.body;
}

function nextDocument(store, thread, run, record) {
  const verification = run.verification;
  const artifact = thread.artifacts?.find(item => item.id === verification?.artifactId);
  if (!privateOwnerChat(thread, run) || (record.document?.revision ?? 0) !== run.agentSchedule.documentRevision ||
      !verifiedDocumentBody(store, thread, run, artifact)) return null;
  return { id: record.id, revision: run.agentSchedule.documentRevision + 1, artifact };
}

export function taskDocumentContext(store, thread, run, readable) {
  const { documentRevision: revision, documentArtifactId } = run.agentSchedule;
  const unavailable = () => fail(t('serverrun.scheduler.documentUnavailable'), 'plan_document_unavailable', 409);
  if (!privateOwnerChat(thread, run)) unavailable();
  if (!revision) return { revision: 0, markdown: '' };
  const artifact = thread.artifacts?.find(item => item.id === documentArtifactId);
  const previous = thread.runs.find(item => item.id === artifact?.runId);
  // Use the normal conversation visibility and dependency checks. A pointer
  // alone cannot grant access to a withdrawn message or to another plan.
  if (previous?.contactId !== run.contactId || !matches(previous, run.agentSchedule) ||
      previous.agentSchedule.documentRevision !== revision - 1 ||
      !readable.some(message => message.role === 'assistant' && message.runId === previous.id && message.artifactId === documentArtifactId)) unavailable();
  const markdown = verifiedDocumentBody(store, thread, previous, artifact);
  if (!markdown) unavailable();
  return { revision, markdown };
}

/** Versioned plans per contact, with old records retained as the default plan; all actual work stays in the existing single worker. */
export class AgentScheduler {
  constructor(store, messenger, options = {}) {
    this.store = store; this.messenger = messenger; this.options = options;
    this.clock = options.clock || (() => new Date()); this.closed = false;
  }
  capability(contactId) {
    const contact = this.messenger.publicContact(this.store.require('contact', contactId));
    const connection = contact.binding?.type === 'connection' ? this.store.get('connection', contact.binding.connectionId) : null;
    const local = contact.binding?.type === 'local';
    const supportsACP = local && contact.execution?.runtime?.protocol === 'acp';
    const autonomousSupported = contact.kind === 'agent' && local && (supportsACP ||
      isBuiltInAgentId(contact.binding.localAgentId));
    const supported = contact.kind === 'agent' && (autonomousSupported || connection?.type === 'a2a');
    return { contact, supported, autonomousSupported,
      unsupportedReason: supported ? '' : contact.kind === 'human' ? t('serverrun.scheduler.humanUnsupported') : t('serverrun.scheduler.toolConnectionUnsupported') };
  }
  record(contactId, planId = 'default') {
    const key = planKey(contactId, planId);
    return this.store.get('agent_control', key) || { id: key, planId, contactId, version: 0, goal: { text: '', status: 'paused' }, scheduler: defaults(), nextRunAt: null, state: 'idle' };
  }
  managementTools({ thread, run, contact }) {
    if (!privateOwnerChat(thread, run) || run.agentSchedule || contact.binding?.type !== 'local' ||
        contact.externalGuest || contact.added === false || contact.groupLegacy ||
        thread.messages.find(item => item.id === run.messageId)?.contactId !== 'self') return [];
    return management;
  }
  manage(chat, context, name, input, callId) {
    const active = chat.context(context);
    const descriptor = this.managementTools(active).find(tool => tool.name === name);
    if (!descriptor || !input || Object.keys(input).some(key => !Object.hasOwn(descriptor.inputSchema.properties, key)) ||
        descriptor.inputSchema.required.some(key => !Object.hasOwn(input, key))) fail('Invalid schedule request');
    const { contact, run } = active;
    const summary = ({ planId, version, goal, state, draft, scheduler, nextRunAt }) =>
      ({ planId, version, goal, state, draft, scheduler, nextRunAt });
    if (name === 'schedule_list') {
      const primary = this.catalog(contact.id);
      return { now: this.clock().toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, plans: [primary, ...primary.plans].filter(item => item.version).map(summary) };
    }
    if (name === 'schedule_get') {
      const plan = this.get(contact.id, input.planId);
      if (!plan.version) fail('Unknown plan');
      return summary(plan);
    }
    return this.store.idempotent('schedule-draft:' + run.id, digest(callId), { name, input }, () => {
      const updating = name === 'schedule_update';
      const planId = updating ? input.planId : id('plan');
      const previous = this.record(contact.id, planId);
      if (updating && (!previous.draft || previous.version !== input.version)) fail('Only the current draft can be changed');
      const { title, goal, mode, time, timeZone, at, intervalMinutes } = input;
      if (typeof goal !== 'string' || !goal.trim() || (title !== undefined && (typeof title !== 'string' || this.store.vault.redactString(title) !== title)) || this.store.vault.redactString(goal) !== goal ||
          (calendar(mode) && (!time || !timeZone)) || (mode === 'once' && !/(Z|[+-]\d\d:\d\d)$/.test(at)) ||
          (['interval','autonomous'].includes(mode) && !intervalMinutes)) fail('Specify a goal and an explicit schedule');
      const scheduler = { ...defaults(), mode, time: time ?? '09:00', timeZone: timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
        at, intervalMinutes: intervalMinutes ?? 60 };
      const draft = this.save(contact.id, { planId, version: previous.version, goal: { title: title ?? previous.goal.title, text: goal, status: 'paused' }, scheduler }, true);
      this.store.updateThread(context.threadId, thread => {
        const ownerRun = thread.runs.find(item => item.id === run.id);
        ownerRun.scheduleDraftId = planId;
        ownerRun.scheduleDraftIds = [...new Set([...(ownerRun.scheduleDraftIds || []), planId])];
      });
      this.options.notify?.({ threadId: context.threadId });
      return { ...summary(draft), status: 'pending_approval', notice: 'Saved as a draft. The owner can review and enable this draft in the chat card.' };
    });
  }
  toolsAllowed(thread, run) {
    if (!run?.agentSchedule?.allowTools || !privateOwnerChat(thread, run)) return false;
    const record = this.record(run.contactId, run.agentSchedule.planId);
    if (record.version !== run.agentSchedule.version || !record.scheduler.allowTools || record.goal.status !== 'active') return false;
    this.assertPolicy(record.id, this.capability(run.contactId).contact);
    return true;
  }
  checkpointTool = checkpointTool;
  checkpoint(context, args) {
    const thread = this.store.require('thread', context.threadId);
    const run = thread.runs.find(item => item.id === context.runId);
    if (!this.toolsAllowed(thread, run) || run.status !== 'running' || run.agentSchedule.mode !== 'autonomous' ||
        Object.hasOwn(args, 'reply')) fail('Inactive schedule');
    const { reply, ...decision } = parseGoalDecision(JSON.stringify({ reply: 'pending', nextRunMinutes: null, ...args }));
    this.store.updateThread(thread.id, item => { item.runs.find(entry => entry.id === run.id).scheduleCheckpoint = decision; });
    return { status: 'staged', ...decision };
  }
  runs(contactId) {
    return this.store.list('thread').flatMap(thread => thread.runs.filter(run => run.contactId === contactId).map(run => ({ ...run, threadId: thread.id })));
  }
  countToday(contactId, scheduler, runs = this.runs(contactId), preview = false) {
    const day = localParts(this.clock(), scheduler.timeZone).day;
    // Previews have their own allowance so they cannot consume a scheduled slot.
    return runs.filter(run => run.agentSchedule && (run.agentSchedule.trigger === 'preview') === preview && localParts(new Date(run.agentSchedule.reservedAt || run.agentSchedule.acceptedAt), scheduler.timeZone).day === day).length;
  }
  pendingDrafts() {
    // Drafts have never run. No need to scan conversation history on every inbox refresh.
    return this.store.list('agent_control')
      .filter(record => record.draft && this.store.get('contact', record.contactId))
      .map(record => ({ ...this.get(record.contactId, record.planId, []), updatedAt: record.updatedAt }));
  }
  overview() {
    const byContact = new Map();
    for (const record of this.store.list('agent_control')) {
      const contactId = record.contactId ?? record.id;
      if (!record.goal.text || !this.store.get('contact', contactId)) continue;
      if (!byContact.has(contactId)) byContact.set(contactId, { plans: [], runs: [] });
      byContact.get(contactId).plans.push(record.planId ?? 'default');
    }
    if (!byContact.size) return [];
    for (const thread of this.store.list('thread')) {
      for (const run of thread.runs) if (run.agentSchedule) byContact.get(run.contactId)?.runs.push({ ...run, threadId: thread.id });
    }
    return [...byContact].flatMap(([id, { plans, runs }]) => {
      const capability = this.capability(id);
      if (capability.contact.externalGuest || capability.contact.groupLegacy || capability.contact.kind !== 'agent') return [];
      return plans.map(planId => this.get(id, planId, runs, capability));
    });
  }
  catalog(contactId) {
    const runs = this.runs(contactId), capability = this.capability(contactId);
    const primary = this.get(contactId, 'default', runs, capability);
    const plans = this.store.list('agent_control')
      .filter(item => item.contactId === contactId && item.planId && item.planId !== 'default')
      .map(item => this.get(contactId, item.planId, runs, capability));
    return { ...primary, plans };
  }
  get(contactId, planId = 'default', runs = this.runs(contactId), capability = this.capability(contactId)) {
    const { supported, autonomousSupported, unsupportedReason } = capability, record = this.record(contactId, planId);
    const recent = runs.filter(run => matches(run, record)).sort((a, b) => b.agentSchedule.acceptedAt.localeCompare(a.agentSchedule.acceptedAt));
    const pending = recent.find(run => isActiveRunStatus(run.status) && run.agentSchedule.version === record.version);
    return { contactId, planId, ...(record.document && { document: record.document }), draft: Boolean(record.draft), version: record.version, goal: record.goal, scheduler: record.scheduler, supported, autonomousSupported, unsupportedReason,
      state: pending ? pending.status === 'queued' ? 'queued' : 'running' : record.state, nextRunAt: record.nextRunAt,
      ...(record.draft ? { firstRunAt: nextTime(this.clock(), record.scheduler) } : {}),
      ...(record.lastRunAt ? { lastRunAt: record.lastRunAt } : {}), ...(record.lastReason ? { lastReason: record.lastReason } : {}),
      runsToday: this.countToday(contactId, record.scheduler, runs), recentRuns: recent.slice(0, 10).map(run => ({ runId: run.id, trigger: run.agentSchedule.trigger, threadId: run.threadId, status: run.status, createdAt: run.createdAt, ...(run.error ? { error: run.error } : {}) })) };
  }
  save(contactId, body, draft = false) {
    const planId = body.planId ?? 'default';
    const previous = this.record(contactId, planId), capability = this.capability(contactId);
    if (body.version !== previous.version) fail(t('serveractions.goalSave'), 'version_conflict', 409);
    const goal = body.goal, scheduler = body.scheduler;
    if (!goal || typeof goal.text !== 'string' || goal.text.length > 12000 || !['active', 'paused', 'completed'].includes(goal.status)) fail(t('serveractions.goalRequired'));
    // A scheduled run sends this text as a message, so it is refused here rather than when the timer fires.
    if (goal.title !== undefined && (typeof goal.title !== 'string' || goal.title.length > 80 ||
        /[\r\n]/.test(goal.title) || hasControlCharacters(goal.title))) fail(t('serveractions.goalRequired'));
    if (hasControlCharacters(goal.text)) fail(t('serveractions.goalControl'), controlCharacterCode);
    if (!scheduler || typeof scheduler.enabled !== 'boolean' || !['interval', 'daily', 'weekdays', 'once', 'autonomous'].includes(scheduler.mode) ||
        !Number.isInteger(scheduler.intervalMinutes) || scheduler.intervalMinutes < 15 || scheduler.intervalMinutes > (scheduler.mode === 'autonomous' ? 1440 : 10080) ||
        typeof scheduler.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(scheduler.time) ||
        typeof scheduler.timeZone !== 'string' || scheduler.timeZone.length > 100 || !Number.isInteger(scheduler.maxRunsPerDay) || scheduler.maxRunsPerDay < 1 || scheduler.maxRunsPerDay > 24) fail(t('serveractions.scheduleRange'));
    try { localParts(this.clock(), scheduler.timeZone); } catch { fail(t('serveractions.timeZone')); }
    if (scheduler.allowTools !== undefined && typeof scheduler.allowTools !== 'boolean') fail(t('serveractions.scheduleRange'));
    if (scheduler.maintainDocument !== undefined && typeof scheduler.maintainDocument !== 'boolean') fail(t('serveractions.scheduleRange'));
    if (scheduler.maintainDocument && !capability.autonomousSupported && (scheduler.enabled || goal.status === 'active')) fail(t('serveractions.scheduleMode'));
    if (scheduler.allowTools && !capability.autonomousSupported && (scheduler.enabled || goal.status === 'active')) fail(t('serveractions.scheduleMode'));
    if (scheduler.mode === 'once' && (typeof scheduler.at !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(scheduler.at) || !Number.isFinite(Date.parse(scheduler.at)) ||
        ((scheduler.enabled || draft) && Date.parse(scheduler.at) <= +this.clock()))) fail(t('agentprofile.schedule.future'));
    if (scheduler.enabled && !capability.supported) fail(capability.unsupportedReason);
    if (scheduler.enabled && scheduler.mode === 'autonomous' && !capability.autonomousSupported) fail(t('serveractions.scheduleMode'));
    if (scheduler.enabled && (!goal.text.trim() || goal.status !== 'active')) fail(t('serveractions.goalFirst'));
    if (scheduler.enabled && this.runs(contactId).some(run => this.store.unresolved(run) || run.requiresReconciliation)) fail(t('serveractions.verifyTask'), 'unknown_execution', 409);
    if (scheduler.enabled && capability.contact.availability !== 'ready') fail(t('serveractions.scheduleLogin'), 'agent_unavailable', 409);
    const normalized = Object.fromEntries(Object.keys(defaults()).map(key => [key, scheduler[key] ?? defaults()[key]]));
    if (!capability.autonomousSupported) {
      normalized.allowTools = false;
      normalized.maintainDocument = false;
    }
    if (scheduler.mode === 'once') normalized.at = new Date(scheduler.at).toISOString();
    const nextGoal = { ...(goal.title?.trim() ? { title: goal.title.trim() } : {}), text: goal.text.trim(), status: goal.status };
    // Renaming must never reschedule, unblock, or authorize a changed execution identity.
    if (previous.version && Boolean(previous.draft) === draft && previous.goal.title !== nextGoal.title &&
        previous.goal.text === nextGoal.text && previous.goal.status === nextGoal.status &&
        Object.keys(normalized).every(key => normalized[key] === (previous.scheduler[key] ?? defaults()[key]))) {
      if (this.runs(contactId).some(run => matches(run, previous) && isActiveRunStatus(run.status))) {
        fail(t('serveractions.goalBusy'), 'agent_busy', 409);
      }
      this.store.put('agent_control', { ...previous, goal: nextGoal, version: previous.version + 1, updatedAt: this.clock().toISOString() });
      return this.get(contactId, planId);
    }
    const record = { ...previous, contactId, planId, draft, version: previous.version + 1, goal: nextGoal, scheduler: normalized,
      nextRunAt: normalized.enabled ? nextTime(this.clock(), normalized) : null,
      state: goal.status === 'completed' ? 'completed' : goal.status === 'paused' ? 'paused' : normalized.enabled ? 'scheduled' : 'idle', lastReason: '', updatedAt: this.clock().toISOString() };
    this.store.put('agent_control', record);
    this.bindPolicy(record.id, capability.contact);
    if (previous.scheduler.allowTools) {
      for (const run of this.runs(contactId)) {
        if (matches(run, previous) && isActiveRunStatus(run.status) && run.agentSchedule.version === previous.version) {
          this.options.cancelChildren?.(run.threadId, run.id);
        }
      }
    }
    return this.get(contactId, planId);
  }
  bindPolicy(contactId, contact) {
    const connection = contact.binding?.type === 'connection' ? this.store.require('connection', contact.binding.connectionId) : null;
    // Private server-owned identity; never exposed in the renderer or prompt.
    this.store.put('schedule_identity', { id: contactId, contactVersion: contact.version, binding: contact.binding || null, connection: connection ? connectionIdentity(connection) : null });
  }
  assertPolicy(contactId, contact) {
    const previous = this.store.get('schedule_identity', contactId);
    const connection = contact.binding?.type === 'connection' ? this.store.require('connection', contact.binding.connectionId) : null;
    if (!previous || JSON.stringify(previous.binding) !== JSON.stringify(contact.binding) || JSON.stringify(previous.connection) !== JSON.stringify(connection ? connectionIdentity(connection) : null)) fail(t('serveractions.scheduleBinding'), 'schedule_identity_changed', 409);
  }
  busy(contactId) {
    return this.runs(contactId).some(run => isActiveRunStatus(run.status) || this.store.unresolved(run) || run.requiresReconciliation);
  }
  enqueue(contactId, trigger, planId = 'default') {
    const record = this.record(contactId, planId), { contact, supported } = this.capability(contactId);
    if (!supported || contact.availability !== 'ready') fail(t('serveractions.goalUnsent'), 'agent_unavailable', 409);
    if (!record.goal.text || record.goal.status !== 'active') fail(t('serveractions.goalActive'));
    this.assertPolicy(record.id, contact);
    if (this.busy(contactId)) fail(t('serveractions.goalBusy'), 'agent_busy', 409);
    const preview = trigger === 'preview';
    if (preview && !this.capability(contactId).autonomousSupported) fail(t('serveractions.scheduleMode'));
    if (this.countToday(contactId, record.scheduler, undefined, preview) >= record.scheduler.maxRunsPerDay) fail(t('serveractions.dailyLimit'), 'daily_limit', 409);
    const acceptedAt = this.clock().toISOString();
    const slot = trigger === 'timer' ? record.nextRunAt : `${trigger}:${acceptedAt}`;
    const receiptId = slotId(record.id, record.version, slot);
    const previous = this.store.get('schedule_slot', receiptId);
    if (previous) return { ...previous, control: this.get(contactId, planId) };
    const thread = this.messenger.createChat({ kind: 'direct', memberIds: [contactId] });
    // A goal saved before the rule existed still runs: the timer strips what a new save now refuses.
    const goalText = stripControlCharacters(record.goal.text);
    const result = this.messenger.appendMessage(thread, { text: `按自己的目标继续本次工作：\n${goalText}`, attachments: [], memoryIds: [] }, this.options.validateInput, 'self', { goalSchedule: true });
    const run = result.runs.at(-1), message = result.messages.find(item => item.id === run.messageId);
    run.agentSchedule = { contactId, planId, allowTools: !preview && record.scheduler.allowTools === true, version: record.version, trigger, slot, acceptedAt, goal: structuredClone(record.goal), mode: preview ? 'once' : record.scheduler.mode, timeZone: record.scheduler.timeZone, maxRunsPerDay: record.scheduler.maxRunsPerDay };
    if (record.scheduler.maintainDocument) {
      run.agentSchedule.documentRevision = record.document?.revision ?? 0;
      if (record.document) run.agentSchedule.documentArtifactId = record.document.artifact.id;
    }
    Object.assign(message, { role: 'system', contactId: null, trigger: 'agent_schedule', text: `${preview ? '试运行' : trigger === 'timer' ? '调度器' : '手动运行目标'} · ${contact.name}\n${goalText}` });
    this.store.put('thread', result);
    if (!preview) this.store.put('agent_control', { ...record, state: 'queued', lastAcceptedRunId: run.id, lastRunAt: acceptedAt, nextRunAt: null, lastReason: '' });
    const receipt = { id: receiptId, threadId: thread.id, runId: run.id };
    this.store.put('schedule_slot', receipt);
    return { threadId: thread.id, runId: run.id, control: this.get(contactId, planId) };
  }
  runNow(contactId, body) {
    if (body.version !== this.record(contactId, body.planId).version) fail(t('serveractions.goalRun'), 'version_conflict', 409);
    if (body.preview !== undefined && typeof body.preview !== 'boolean') fail(t('serveractions.scheduleMode'));
    return this.enqueue(contactId, body.preview ? 'preview' : 'manual', body.planId);
  }
  beforeRun(thread, run) {
    if (!run.agentSchedule) return true;
    if (run.phase === 'reconcile') return true; // Read back the original task after a policy was paused.
    const snapshot = run.agentSchedule, record = this.record(run.contactId, run.agentSchedule.planId);
    let reason = '';
    if (snapshot.version !== record.version || record.goal.status !== 'active' || (snapshot.trigger === 'timer' && !record.scheduler.enabled)) reason = '目标或调度已调整，旧的排队运行已取消';
    else {
      try { this.assertPolicy(record.id, this.capability(run.contactId).contact); }
      catch (error) { reason = error.message; }
      if (this.runs(run.contactId).some(item => item.id !== run.id && (this.store.unresolved(item) || item.requiresReconciliation))) reason = '这个 Agent 的原任务尚未核查，目标运行已取消';
    }
    if (!reason) {
      const today = localParts(this.clock(), record.scheduler.timeZone).day;
      const existingDay = localParts(new Date(snapshot.reservedAt || snapshot.acceptedAt), record.scheduler.timeZone).day;
      if (existingDay !== today && this.countToday(run.contactId, record.scheduler, undefined, snapshot.trigger === 'preview') >= record.scheduler.maxRunsPerDay) reason = '今天的运行次数已用完，本次等待中的目标运行已取消';
      else {
        this.store.updateThread(thread.id, item => { item.runs.find(entry => entry.id === run.id).agentSchedule.reservedAt = this.clock().toISOString(); });
        return true;
      }
    }
    this.store.updateThread(thread.id, item => {
      const selected = item.runs.find(entry => entry.id === run.id);
      selected.status = 'cancelled'; selected.error = reason; selected.finishedAt = this.clock().toISOString();
      this.store.event(item, 'cancelled', reason, { runId: run.id });
    });
    this.afterRun(thread.id, run.id); this.options.notify?.({ threadId: thread.id }); return false;
  }
  afterRun(threadId, runId) {
    const thread = this.store.require('thread', threadId);
    const run = thread.runs.find(item => item.id === runId);
    if (!run?.agentSchedule || run.agentSchedule.trigger === 'preview' || isActiveRunStatus(run.status)) return;
    const record = this.record(run.contactId, run.agentSchedule.planId);
    if (record.version !== run.agentSchedule.version || record.lastProcessedRunId === runId ||
        (record.lastAcceptedRunId && record.lastAcceptedRunId !== runId)) return;
    const updated = { ...record, lastProcessedRunId: runId, state: 'idle', nextRunAt: null, lastReason: '' };
    const writing = run.agentSchedule.documentRevision !== undefined && run.status === 'completed' &&
      (run.agentSchedule.mode !== 'autonomous' || ['completed', 'continue'].includes(run.goalDecision?.goalStatus));
    const document = writing && nextDocument(this.store, thread, run, record);
    if (document) updated.document = document;
    if (writing && !document) { updated.state = 'blocked'; updated.lastReason = t('serverrun.scheduler.documentUnavailable'); }
    else if (run.status !== 'completed') { updated.state = 'blocked'; updated.lastReason = run.error || '上次运行未完成，已停止自动调度'; }
    else if (run.agentSchedule.mode === 'once') {
      updated.goal = { ...record.goal, status: 'completed' };
      updated.scheduler = { ...record.scheduler, enabled: false };
      updated.version += 1;
      updated.state = 'completed';
    } else if (run.agentSchedule.mode === 'autonomous') {
      const decision = run.goalDecision;
      if (!decision || decision.goalStatus === 'needs_input') { updated.state = 'blocked'; updated.lastReason = decision?.reason || '缺少有效的目标进度，自动续跑已停止'; }
      else if (decision.goalStatus === 'completed') { updated.goal = { ...record.goal, status: 'completed' }; updated.scheduler = { ...record.scheduler, enabled: false }; updated.version += 1; updated.state = 'completed'; updated.lastReason = decision.reason; }
      else if (record.scheduler.enabled) { updated.nextRunAt = new Date(+this.clock() + decision.nextRunMinutes * MINUTE).toISOString(); updated.state = 'scheduled'; updated.lastReason = decision.reason; }
    } else if (record.scheduler.enabled) {
      const executionDay = localParts(new Date(run.agentSchedule.reservedAt || run.agentSchedule.acceptedAt), record.scheduler.timeZone).day;
      const after = this.clock();
      updated.nextRunAt = nextTime(after, record.scheduler);
      // Overnight queueing and repeated DST hours cannot create a second slot on the execution day.
      if (calendar(record.scheduler.mode) && localParts(new Date(updated.nextRunAt), record.scheduler.timeZone).day <= executionDay) {
        updated.nextRunAt = nextTime(new Date(+new Date(nextDay(after, record.scheduler.timeZone)) - MINUTE), record.scheduler);
      }
      updated.state = 'scheduled';
    }
    if (updated.nextRunAt && this.countToday(run.contactId, record.scheduler) >= record.scheduler.maxRunsPerDay) {
      if (!calendar(record.scheduler.mode)) updated.nextRunAt = [updated.nextRunAt, nextDay(this.clock(), record.scheduler.timeZone)].sort().at(-1);
      updated.lastReason = '今天的运行次数已用完，下一天继续';
    }
    this.store.put('agent_control', updated); this.options.notify?.({ contactId: run.contactId });
  }
  recover() {
    for (const record of this.store.list('agent_control')) {
      const latest = this.runs(record.contactId ?? record.id).filter(run => matches(run, record) && run.agentSchedule.trigger !== 'preview' && (!record.lastAcceptedRunId || run.id === record.lastAcceptedRunId) && run.agentSchedule.version === record.version).sort((a, b) => b.agentSchedule.acceptedAt.localeCompare(a.agentSchedule.acceptedAt))[0];
      if (latest) this.afterRun(latest.threadId, latest.id);
    }
  }
  async tick() {
    if (this.closed || this.ticking) return;
    this.ticking = true;
    try {
      const due = this.store.list('agent_control').filter(record => record.scheduler.enabled && record.goal.status === 'active' && record.nextRunAt && +new Date(record.nextRunAt) <= +this.clock());
      const dates = this.clock(), workspace = this.messenger.workspaces;
      const heartbeatDue = Boolean(workspace?.dueHeartbeats(dates).length);
      if (!due.length && !heartbeatDue) return;
      await this.options.refresh?.();
      if (this.closed) return;
      if (heartbeatDue) await workspace.tickHeartbeats(dates, (agentId, trigger) => this.messenger.appendWorkspaceRun(agentId, trigger, this.options.validateInput), () => !this.closed);
      for (const candidate of due) {
        if (this.closed) return;
        const contactId = candidate.contactId ?? candidate.id;
        const record = this.record(contactId, candidate.planId);
        if (record.version !== candidate.version || record.nextRunAt !== candidate.nextRunAt) continue;
        if (this.busy(contactId)) continue;
        if (this.countToday(contactId, record.scheduler) >= record.scheduler.maxRunsPerDay) {
          this.store.put('agent_control', { ...record, nextRunAt: calendar(record.scheduler.mode) ? nextTime(this.clock(), record.scheduler) : nextDay(this.clock(), record.scheduler.timeZone), lastReason: '今天的运行次数已用完，下一天继续' }); continue;
        }
        try { this.store.transaction(() => this.enqueue(contactId, 'timer', record.planId)); }
        catch (error) { this.store.put('agent_control', { ...record, state: 'blocked', nextRunAt: null, lastReason: error.message }); }
      }
      this.options.notify?.({ kind: 'agent_schedule' }); this.options.kick?.();
    } finally { this.ticking = false; }
  }
  start(interval = 30_000) {
    if (!interval) return;
    this.timer = setInterval(() => { this.tick().catch(() => this.options.notify?.({ kind: 'agent_schedule' })); }, interval);
    this.timer.unref();
    this.tick().catch(() => this.options.notify?.({ kind: 'agent_schedule' }));
  }
  async close() { this.closed = true; clearInterval(this.timer); while (this.ticking) await new Promise(resolve => setTimeout(resolve, 10)); }
}
