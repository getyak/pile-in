// Single source for the run status and run-activity phase vocabularies used by
// the personal server, the phone companion API, Friends live activities and the
// iOS Live Activity extension (AgentRunPhase in AgentRunActivityAttributes.swift).
export const RUN_STATUSES = Object.freeze(['queued', 'running', 'verifying', 'needs_input', 'unknown',
  'completed', 'failed', 'blocked', 'cancelled']);
export const TERMINAL_RUN_PHASES = Object.freeze(['completed', 'failed', 'blocked', 'cancelled']);
export const RUN_ACTIVITY_PHASES = Object.freeze(['queued', 'running', 'waiting_for_input', 'verifying', 'stopping', 'unknown',
  ...TERMINAL_RUN_PHASES]);
const runStatuses = new Set(RUN_STATUSES);
const terminalRunPhases = new Set(TERMINAL_RUN_PHASES);
const runActivityPhases = new Set(RUN_ACTIVITY_PHASES);

export function isRunStatus(value) {
  return typeof value === 'string' && runStatuses.has(value);
}

export function isTerminalRunPhase(value) {
  return typeof value === 'string' && terminalRunPhases.has(value);
}

export function isRunActivityPhase(value) {
  return typeof value === 'string' && runActivityPhases.has(value);
}
