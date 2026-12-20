// Single source for the built-in local agent ID vocabularies used by the
// personal server, desktop and renderer.
//
// - CLI agents: the three native chat CLIs run by the local CLI adapters.
// - Built-in agents: CLI agents plus the in-app API harness (`dsh`); ACP
//   adapters are validated separately through their runtime protocol.
// - Known CLI products: every local CLI installation Pile In can inventory or
//   show configuration for; gemini/opencode are listed but not executed by the
//   native CLI adapters.
export const CLI_AGENT_IDS = Object.freeze(['codex', 'claude', 'pi']);
export const CLI_AGENT_NAMES = Object.freeze({ codex: 'Codex', claude: 'Claude Code', pi: 'Pi' });
export const BUILT_IN_AGENT_IDS = Object.freeze([...CLI_AGENT_IDS, 'dsh']);
export const KNOWN_CLI_AGENT_IDS = Object.freeze([...CLI_AGENT_IDS, 'gemini', 'opencode']);
export const KNOWN_CLI_AGENT_NAMES = Object.freeze({ ...CLI_AGENT_NAMES, gemini: 'Gemini CLI', opencode: 'OpenCode' });
// Regex alternation for routes and manifest paths that match a CLI agent id.
export const CLI_AGENT_ID_PATTERN = CLI_AGENT_IDS.join('|');
const cliAgents = new Set(CLI_AGENT_IDS);
const builtInAgents = new Set(BUILT_IN_AGENT_IDS);
const knownCliAgents = new Set(KNOWN_CLI_AGENT_IDS);

export function isCliAgentId(value) {
  return typeof value === 'string' && cliAgents.has(value);
}

export function isBuiltInAgentId(value) {
  return typeof value === 'string' && builtInAgents.has(value);
}

export function isKnownCliAgentId(value) {
  return typeof value === 'string' && knownCliAgents.has(value);
}
