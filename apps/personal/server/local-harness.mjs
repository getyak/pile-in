// Single source for the local harnesses supported by Pile In's shared-agent
// runtime: agent cards and sharing, groups and playrooms, federated access,
// artifacts, paired runners, binding identity and workspace lifecycle hooks.
// The broader local chat catalog lives in local-agents.mjs.
export const SHARED_AGENT_HARNESSES = Object.freeze(['codex', 'pi']);
const sharedAgentHarnesses = new Set(SHARED_AGENT_HARNESSES);

export function isSharedAgentHarness(id) {
  return typeof id === 'string' && sharedAgentHarnesses.has(id);
}
