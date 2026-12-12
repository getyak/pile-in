import { t } from '@agentstudio/i18n';

export function localIntegrationGroup(agent) {
  if (!agent.installed) return 'install';
  if (!agent.execution?.supported) return 'unsupported';
  return agent.auth?.status === 'configured' ? 'configured' : 'setup';
}

/** The status wording of a choice as a message id, so the picker can compare it without matching text. */
const statusIds = {
  unsupported: 'localagents.status.unsupported',
  configuration: 'localagents.status.configuration',
  signIn: 'contacts.availability.login_required',
  acpManaged: 'localagents.status.acpManaged',
  authUnknown: 'localagents.status.authUnknown',
  configured: 'localagents.status.configured',
  recheck: 'localagents.status.recheck',
};

/** Project inventory facts without probing providers or ranking model intelligence. */
export function localAgentChoices(inventory, contacts, recentContactIds = []) {
  return (inventory?.agents || []).filter(agent => agent.installed).map(agent => {
    const contact = contacts.find(person => person.id === `agent_${agent.id}` && person.binding?.type === 'local' && person.binding.localAgentId === agent.id);
    const supported = agent.execution?.supported === true;
    const acp = agent.execution?.protocol === 'acp';
    const ready = supported && (agent.auth?.status === 'configured' || acp && agent.auth?.status === 'unknown') && contact?.availability === 'ready' && !contact.configurationError;
    const state = !supported ? 'unsupported' : ready ? 'ready' : 'setup';
    const statusId = !supported ? statusIds.unsupported
      : contact?.configurationError || contact?.availability === 'configuration_required' ? statusIds.configuration
      : agent.auth?.status === 'required' ? statusIds.signIn
      : acp && agent.auth?.status === 'unknown' ? statusIds.acpManaged
      : agent.auth?.status !== 'configured' ? statusIds.authUnknown
      : ready ? statusIds.configured : statusIds.recheck;
    const recent = contact ? recentContactIds.indexOf(contact.id) : -1;
    return { agent, contact, state, status: t(statusId), statusId, added: Boolean(contact && contact.added !== false), reason: ready && recent >= 0 ? t('localagents.reason.recent') : '', recent };
  }).sort((a, b) => {
    const rank = { ready: 0, setup: 1, unsupported: 2 };
    return rank[a.state] - rank[b.state]
      || (a.state === 'ready' ? Number(b.added) - Number(a.added) : 0)
      || (a.recent < 0 ? Infinity : a.recent) - (b.recent < 0 ? Infinity : b.recent)
      || a.agent.name.localeCompare(b.agent.name, 'zh-CN') || a.agent.id.localeCompare(b.agent.id);
  });
}
