// Single source for the local harnesses supported by Pile In's shared-agent
// runtime: agent cards and sharing, groups and playrooms, federated access,
// artifacts, paired runners, binding identity and workspace lifecycle hooks.
// The broader local chat catalog lives in local-agents.mjs.
export const SHARED_AGENT_HARNESSES = Object.freeze(['codex', 'pi']);
// Agents that receive scoped project, artifact and creation tools: the shared
// harnesses plus the in-app DSH API adapter. Claude stays outside this scoped project/creation tool set.
export const SCOPED_TOOL_AGENT_IDS = Object.freeze([...SHARED_AGENT_HARNESSES, 'dsh']);
const sharedAgentHarnesses = new Set(SHARED_AGENT_HARNESSES);
const scopedToolAgents = new Set(SCOPED_TOOL_AGENT_IDS);

export function isSharedAgentHarness(id) {
  return typeof id === 'string' && sharedAgentHarnesses.has(id);
}

export function isScopedToolAgent(id) {
  return typeof id === 'string' && scopedToolAgents.has(id);
}
