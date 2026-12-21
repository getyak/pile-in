// The account history boundary carries categories only. Never forward
// process output, provider error bodies, model configuration or credentials.
const codes = new Set(['provider_limit', 'provider_quota', 'provider_rate', 'provider_authentication_failed',
  'provider_unreachable', 'model_unavailable', 'authentication_required', 'timeout', 'unsupported_cli_version',
  'spawn_failed', 'execution_failed', 'model_mismatch', 'reply_missing']);
export const publicFailure = value => codes.has(value) ? value : undefined;

export function runFailure(run) {
  // Older installations persisted only the localized diagnostic.
  return publicFailure(run?.failureCode) ||
    (run?.error === '当前助手的提供商额度或速率限制阻止了执行；没有切换提供商。' ? 'provider_limit' : undefined);
}
