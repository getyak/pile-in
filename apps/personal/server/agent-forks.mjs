import { APIError, digest, connectionIdentity } from './store.mjs';
import { shareableIdentityPaths } from './federated-agent-directory.mjs';
import { t } from './i18n.mjs';
import { CLI_AGENT_NAMES } from './local-agent-ids.mjs';

// Only local identifiers cross the utility boundary. Never include the provider URL or credentials.
export function forkRuntimes(store) {
  const cli = Object.entries(CLI_AGENT_NAMES).flatMap(([id, name]) => {
    const contact = store.get('contact', 'agent_' + id);
    return contact?.kind === 'agent' && contact.binding?.type === 'local' && contact.binding.localAgentId === id &&
      contact.availability === 'ready' && contact.profile?.agentId === id ? [{ id, name }] : [];
  });
  const profiles = store.list('dsh_profile');
  return cli.concat(profiles.map(({ id, model, provider }) => {
    const duplicate = profiles.some(item => item.id !== id && item.model === model && item.provider === provider);
    const label = model + ' · ' + provider;
    return { id, name: duplicate ? label + ' · ' + id.slice(-6) : label };
  }));
}

function unavailable() {
  throw new APIError(409, 'fork_changed', t('agentprofile.fork.changed'));
}

function snapshot(messenger, sourceId) {
  const { store, workspaces } = messenger;
  const source = store.require('contact', sourceId);
  if (source.kind !== 'agent' || source.systemRole || source.externalGuest || source.groupLegacy || source.added === false) unavailable();
  const local = source.binding?.type === 'local';
  const connection = source.binding?.type === 'connection' && store.get('connection', source.binding.connectionId);
  if (!local && connection?.type !== 'a2a') unavailable();
  const files = local ? workspaces.get(sourceId).files.filter(({ path }) =>
    shareableIdentityPaths.includes(path) || /^skills\/[a-zA-Z0-9_-]+\/SKILL\.md$/.test(path)) : [];
  const instructions = !files.some(file => file.path === 'SOUL.md') && source.instructions || '';
  const version = digest(JSON.stringify([source.id, source.version, source.binding, connection && connectionIdentity(connection),
    files.map(({ path, revision }) => [path, revision]), instructions]));
  return { source, version, files, instructions, linked: !local };
}

export function previewFork(messenger, sourceId) {
  const { source, version, files, instructions, linked } = snapshot(messenger, sourceId);
  return { version, name: source.name, linked, files, instructions,
    runtimes: linked ? [] : forkRuntimes(messenger.store) };
}

export function forkAgent(messenger, sourceId, body) {
  const { source, version, files, instructions, linked } = snapshot(messenger, sourceId);
  if (body.version !== version) unavailable();
  const { name, runtime, paths, includeInstructions } = body;
  if (Object.keys(body).some(k => !['clientId', 'version', 'name', 'runtime', 'paths', 'includeInstructions'].includes(k)) ||
      typeof name !== 'string' || !name.trim() || name.length > 80 || /[\u0000-\u001f\u007f]/u.test(name) ||
      typeof includeInstructions !== 'boolean' || !Array.isArray(paths) || paths.length !== new Set(paths).size ||
      paths.some(path => !files.some(file => file.path === path))) {
    throw new APIError(400, 'invalid_fork', t('agentprofile.fork.invalid'));
  }
  if (linked ? runtime !== 'linked' : !forkRuntimes(messenger.store).some(option => option.id === runtime)) unavailable();
  return messenger.createAgentFromTemplate({
    name, localAgentId: runtime, files: files.filter(file => paths.includes(file.path)),
    origin: { name: source.name, version, linked },
    appearance: { color: source.color, icon: source.icon, avatar: source.avatar, description: source.description },
    instructions: includeInstructions ? instructions : '', linkedBinding: linked ? source.binding : undefined,
  });
}
