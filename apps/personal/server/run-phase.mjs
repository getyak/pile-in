import { isCliAgentId } from './local-agent-ids.mjs';

// Single source for the run status and run-activity phase vocabularies used by
// the personal server, the phone companion API, Friends live activities and the
// iOS Live Activity extension (AgentRunPhase in AgentRunActivityAttributes.swift).
export const RUN_STATUSES = Object.freeze(['queued', 'running', 'verifying', 'needs_input', 'unknown',
  'completed', 'failed', 'blocked', 'cancelled']);
export const TERMINAL_RUN_PHASES = Object.freeze(['completed', 'failed', 'blocked', 'cancelled']);
export const RUN_ACTIVITY_PHASES = Object.freeze(['queued', 'running', 'waiting_for_input', 'verifying', 'stopping', 'unknown',
  ...TERMINAL_RUN_PHASES]);
// A run an executor is processing right now: not queued, parked for owner input, or unconfirmed.
export const RUN_PROCESSING_STATUSES = Object.freeze(['running', 'verifying']);
// A run that still occupies the owner's queue: processing, or parked for owner input.
export const RUN_ACTIVE_STATUSES = Object.freeze(['queued', ...RUN_PROCESSING_STATUSES, 'needs_input']);
// A run an executor currently holds. needs_input is parked and unknown is unconfirmed.
export const RUN_LIVE_STATUSES = Object.freeze(['queued', ...RUN_PROCESSING_STATUSES]);
// Every status that is not a settled terminal phase, including an unconfirmed `unknown` run.
// store.mjs `terminal` separately treats `unknown` as settled for cancel/dismiss operations.
export const RUN_OPEN_STATUSES = Object.freeze([...RUN_ACTIVE_STATUSES, 'unknown']);
const runStatuses = new Set(RUN_STATUSES);
const terminalRunPhases = new Set(TERMINAL_RUN_PHASES);
const runActivityPhases = new Set(RUN_ACTIVITY_PHASES);
const processingRunStatuses = new Set(RUN_PROCESSING_STATUSES);
const activeRunStatuses = new Set(RUN_ACTIVE_STATUSES);
const liveRunStatuses = new Set(RUN_LIVE_STATUSES);
const openRunStatuses = new Set(RUN_OPEN_STATUSES);

export function isRunStatus(value) {
  return typeof value === 'string' && runStatuses.has(value);
}

export function isTerminalRunPhase(value) {
  return typeof value === 'string' && terminalRunPhases.has(value);
}

export function isRunActivityPhase(value) {
  return typeof value === 'string' && runActivityPhases.has(value);
}

export function isProcessingRunStatus(value) {
  return typeof value === 'string' && processingRunStatuses.has(value);
}

export function isActiveRunStatus(value) {
  return typeof value === 'string' && activeRunStatuses.has(value);
}

export function isLiveRunStatus(value) {
  return typeof value === 'string' && liveRunStatuses.has(value);
}

export function isOpenRunStatus(value) {
  return typeof value === 'string' && openRunStatuses.has(value);
}

// A queued or executing receipt check can still settle on its own.
// Pending cancellation must remain unresolved even while the executor is live.
export function isRunUnresolved(run) {
  return run.status === 'unknown' || run.cancelPending || (run.requiresReconciliation && !isLiveRunStatus(run.status));
}

// Every run in the thread, including a follow-up outside the original plan,
// must settle before the owner can finish a task team.
export function blocksTaskTeamFinish(run) {
  return isOpenRunStatus(run.status) || Boolean(run.cancelPending || run.requiresReconciliation);
}

// Only expose measurements from a single execution. Cached input is already
// included in inputTokens. No absent value represents a zero or a price.
export function runUsage(source, fields) {
  if (!isCliAgentId(source) || !fields || typeof fields !== 'object' || Array.isArray(fields) ||
      (fields.scope !== undefined && fields.scope !== 'run') || (fields.source !== undefined && fields.source !== source)) return;
  const usage = { source, scope: 'run' };
  const count = value => Number.isSafeInteger(value) && value >= 0;
  if (count(fields.inputTokens)) usage.inputTokens = fields.inputTokens;
  if (count(fields.outputTokens)) usage.outputTokens = fields.outputTokens;
  if (count(fields.cachedInputTokens) && fields.cachedInputTokens <= usage.inputTokens) usage.cachedInputTokens = fields.cachedInputTokens;
  if (Number.isFinite(fields.costUsd) && fields.costUsd >= 0 && fields.costUsd <= Number.MAX_SAFE_INTEGER) usage.costUsd = fields.costUsd;
  if (usage.inputTokens === undefined && usage.outputTokens === undefined && usage.costUsd === undefined) return;
  if (fields.partial === true || usage.inputTokens === undefined || usage.outputTokens === undefined) usage.partial = true;
  if (typeof fields.model === 'string' && fields.model.length <= 128 &&
      /^[a-z0-9][\w.:-]*(?:\/[a-z0-9][\w.:-]*)?$/i.test(fields.model) && !/(?:^|\/)(?:sk-|rk-|gh[pousr]_|github_pat_|bearer|https?:)/i.test(fields.model)) {
    usage.model = fields.model;
  }
  return usage;
}
