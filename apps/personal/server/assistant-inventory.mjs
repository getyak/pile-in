import { claudePrivateProvider, discoverLocalAgents } from './local-agents.mjs';
import { digest } from './store.mjs';
import { CLAUDE_ACP_ID } from './assistant-manager.mjs';

/** Join native inventory with installed server-owned catalog coordinates; never auto-add contacts. */
export function assistantInventory({ manager, deps = {}, discover = discoverLocalAgents }) {
  return async (force = false, forceQuota = false) => {
    if (!manager) return discover({ deps, force, forceQuota });
    const catalog = await manager.snapshot({ background: false });
    const launches = new Map();
    for (const entry of catalog.entries.filter(entry => entry.installed)) {
      const launchId = entry.id === CLAUDE_ACP_ID ? entry.id : entry.localAgentId;
      const runtime = await manager.launch(launchId);
      if (runtime) launches.set(launchId, runtime);
    }
    const overrides = Object.fromEntries([...launches].filter(([id]) => ['codex', 'claude', 'pi', 'gemini', 'opencode'].includes(id)).map(([id, runtime]) => [id, runtime.command]));
    const found = await discover({ deps: { ...deps, commands: { ...deps.commands, ...overrides } }, force, forceQuota });
    const profile = (id, runtime) => ({ agentId: id, agentManaged: true, defaults: { provider: null, model: null, thinking: null }, models: [], providers: [], thinkingLevels: [], modelThinkingLevels: {}, source: '沿用原助手的账号与模型配置', description: '通过 ACP 连接的本机助手', runtime, version: digest(JSON.stringify(runtime)).slice(0, 24) });
    const claudeEntry = catalog.entries.find(entry => entry.id === CLAUDE_ACP_ID);
    const candidate = claudeEntry?.source === 'managed' ? launches.get(CLAUDE_ACP_ID) : null;
    const claudeACP = candidate?.privateChatValidated ? candidate : null;
    const claudeProvider = claudeACP?.protocol === 'acp' ? await claudePrivateProvider(deps).catch(() => null) : null;
    const agents = found.agents.map(agent => {
      if (agent.id === 'claude' && claudeACP?.protocol === 'acp') {
        agent = { ...agent, privateChatRuntime: { ...claudeACP, providerFingerprint: claudeProvider?.fingerprint || null } };
      }
      const runtime = launches.get(agent.id);
      if (!runtime) return agent;
      if (runtime.protocol !== 'acp') return { ...agent, profile: agent.profile ? { ...agent.profile, runtime } : agent.profile };
      const auth = ['configured', 'required'].includes(agent.auth?.status) ? agent.auth : { status: 'unknown' };
      return { ...agent, installed: true, version: runtime.version || agent.version, auth, execution: { supported: true, protocol: 'acp' }, profile: profile(agent.id, runtime) };
    });
    for (const entry of catalog.entries.filter(entry => entry.kind === 'acp' && entry.installed)) {
      const legacyClaude = entry.id === CLAUDE_ACP_ID;
      const id = legacyClaude ? entry.id : entry.localAgentId;
      const runtime = launches.get(id);
      if (!runtime || runtime.protocol !== 'acp' || agents.some(agent => agent.id === id)) continue;
      agents.push({ id, name: entry.name, installed: true, version: entry.installedVersion, auth: { status: 'unknown' },
        execution: { supported: true, protocol: 'acp' }, profile: profile(id, runtime), setupUrl: entry.repository || '',
        loginCommandId: null, ...(legacyClaude ? { existingOnly: true } : {}) });
    }
    return { ...found, agents };
  };
}
