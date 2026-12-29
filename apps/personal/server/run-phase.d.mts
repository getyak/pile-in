export declare const RUN_STATUSES: readonly ['queued', 'running', 'verifying', 'needs_input', 'unknown', 'completed', 'failed', 'blocked', 'cancelled'];
export declare const TERMINAL_RUN_PHASES: readonly ['completed', 'failed', 'blocked', 'cancelled'];
export declare const RUN_ACTIVITY_PHASES: readonly ['queued', 'running', 'waiting_for_input', 'verifying', 'stopping', 'unknown', 'completed', 'failed', 'blocked', 'cancelled'];
export declare const RUN_PROCESSING_STATUSES: readonly ['running', 'verifying'];
export declare const RUN_ACTIVE_STATUSES: readonly ['queued', 'running', 'verifying', 'needs_input'];
export declare const RUN_LIVE_STATUSES: readonly ['queued', 'running', 'verifying'];
export declare const RUN_OPEN_STATUSES: readonly ['queued', 'running', 'verifying', 'needs_input', 'unknown'];
export declare function isRunStatus(value: unknown): boolean;
export declare function isTerminalRunPhase(value: unknown): boolean;
export declare function isRunActivityPhase(value: unknown): boolean;
export declare function isProcessingRunStatus(value: unknown): boolean;
export declare function isActiveRunStatus(value: unknown): boolean;
export declare function isLiveRunStatus(value: unknown): boolean;
export declare function isOpenRunStatus(value: unknown): boolean;
type RunState = { status: string; cancelPending?: boolean; requiresReconciliation?: boolean };
export declare function isRunUnresolved(run: RunState): boolean | undefined;
export declare function blocksTaskTeamFinish(run: RunState): boolean;

export type RunUsage = {
  source: import('./local-agent-ids.mjs').CliAgentId;
  scope: 'run';
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  model?: string;
  partial?: true;
};
export declare function runUsage(source: unknown, fields: unknown): RunUsage | undefined;
