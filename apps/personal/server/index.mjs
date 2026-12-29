import { copiedRuntimeFiles, bundledRuntimeFiles } from './runtime-manifest.mjs';
import { cleanRetiredWebKeys, saveWebSettings, webSettingsView } from './web-settings.mjs';
import { webApprovalPlugin } from './web-approval.mjs';
import { previewFork, forkAgent } from './agent-forks.mjs';
import { LocalAgentRegistration } from './local-agent-registration.mjs';
import { requestedTurn } from './agent-turn-control.mjs';
import { isOpenRunStatus, isProcessingRunStatus } from './run-phase.mjs';
import { CLI_AGENT_ID_PATTERN, KNOWN_CLI_AGENT_IDS, isBuiltInAgentId } from './local-agent-ids.mjs';
import { A2ADirectory } from './agent-directory-a2a.mjs';
import { A2APresence, probeA2APresence } from './a2a-presence.mjs';
import { notificationItems, UnreadMessages } from './unread.mjs';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { syncNativeServices, nativeSource } from './native-services.mjs';
import { readFile, stat, realpath } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { directoryContactName } from './desktop-directory.mjs';
import { isLoopbackHost } from './loopback.mjs';
import { APIError, PersonalStore, digest, id, matrixOwnAgentPurpose, now, terminal } from './store.mjs';
import { t, withRequestLocale } from './i18n.mjs';
import { controlCharacterCode, hasControlCharacters } from './message-control.mjs';
import { groupReplyBody } from './workspace-agent-chats.mjs';
import { bindChatAttachments, chatAttachmentLimit, chatMessageFileLimit, draftChatAttachment, readChatAttachment, removeDraftChatAttachment, stageChatAttachment } from './chat-attachments.mjs';
import { PersonalWorker, codexAvailable, validatedPlannedAction } from './runtime.mjs';
import { discoverMCP, initializeMCP, inspectMCPEndpoint, readMCPCatalog } from './mcp-sdk.mjs';
import { agentPair } from './agent-direct.mjs';
import { FriendOperations } from './friend-operations.mjs';
import { ChatTools } from './chat-tools.mjs';
import { currentTaskTeam, isOpenTaskTeamFor } from './task-identity.mjs';
import { MCPAccess, quickMCPBinding } from './mcp-access.mjs';
import { NangoConnections } from './nango.mjs';
import { MCPOAuth } from './mcp-oauth.mjs';
import { createModelProfile, deleteModelProfile, discoverModels, modelEndpoints, modelProfiles } from './dsh.mjs';
import { validateBearerToken } from './vault.mjs';
import { discoverLocalAgents, readLocalCodexUsage } from './local-agents.mjs';
import { publicAgentInfo } from './agent-info.mjs';
import { readCcSwitch, ccSwitchNotFound } from './cc-switch.mjs';
import { AssistantManager, AssistantManagerError, assistantEnvironment } from './assistant-manager.mjs';
import { AgentRegistry, assistantInventory } from './assistant-inventory.mjs';
import { TOOL_PRESETS, connectionPreview, inspectAgentCard, integrationURL, presetConnection } from './integrations.mjs';
import { Messenger } from './messenger.mjs';
import { changeContactLabels, readContactLabels } from './contact-labels.mjs';
import { AgentOnboarding } from './agent-onboarding.mjs';
import { WorkspaceGuide, guideContext } from './workspace-guide.mjs';
import { Roomie } from './roomie.mjs';
import { ProjectResources } from './project-resources.mjs';
import { AgentExecutionProjects } from './agent-execution-projects.mjs';
import { CreationService } from './creation-service.mjs';
import { ArtifactAPI } from './artifact-api.mjs';
import { MaterialAPI } from './material-api.mjs';
import { AgentScheduler } from './agent-scheduler.mjs';
import { RemoteNodes } from './remote-nodes.mjs';
import { DesktopSharing } from './desktop-sharing.mjs';
import { GroupSharing } from './group-sharing.mjs';
import { FriendsClient } from './friends-client.mjs';
import { LocalFirstStore } from './local-first-store.mjs';
import { directImageBodyLimit, directImagePath, isProfileScopedRequest } from './friends-service.mjs';
import { FriendsAgentHost } from './friends-agent-host.mjs';
import { AgentCardHost } from './agent-card-host.mjs';
import { localAgentCardActions } from './agent-card-sharing.mjs';
import { FederatedAgentHost } from './federated-agent-host.mjs';
import { MatrixOwnAgentRuns } from './matrix-own-agent.mjs';
import { nativeContactPhoto } from './native-agent-card-portrait.mjs';
import { contactPhoto, sharedAppearance } from './peer-avatars.mjs';
import { createMobileCompanion, readMobileCompanionConfig, verifyCompanionOwner } from './mobile-companion.mjs';
import { GroupTools } from './group-tools.mjs';
import { GroupArtifacts } from './group-artifacts.mjs';
import { createPlayExecutor, sweepGuestHomes } from './play-executor.mjs';
import { PlayNetwork } from './play-network.mjs';
import { collectHostDiscovery } from './host-discovery.mjs';
import { ProviderApprovals } from './provider-approvals.mjs';
import { decisionThread } from './decision-views.mjs';
import { appendOptions, withdrawSupplement } from './append-options.mjs';
import { readPiIdentity, resolveExecution, watchAgentProfiles } from './agent-profiles.mjs';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoDir = resolve(appDir, '../..');

function invalid(message) { throw new APIError(400, 'bad_request', message); }

function textValue(value, name, maximum, optional = false) {
  if (optional && value == null) return '';
  if (typeof value !== 'string' || value.length > maximum || (!optional && !value.trim())) invalid(t('servercore.validation.textLength', { name, maximum }));
  return value.trim();
}

const localIntegrationRoute = new RegExp('^/api/integrations/local/(' + CLI_AGENT_ID_PATTERN + ')$');
function validateInput(store, body, threadId) {
  // Refused before the trim, so a draft made only of a vertical tab or a form feed cannot arrive as an empty
  // string, and every personal, federated, group and mobile send shares one rule with the other composers.
  if (hasControlCharacters(body.text)) throw new APIError(400, controlCharacterCode, t('servercore.validation.messageControlCharacters'));
  const text = textValue(body.text, 'text', 30_000, true);
  const mode = body.mode || 'codex';
  if (!['codex', 'local', 'connection'].includes(mode)) invalid(t('servercore.validation.mode'));
  const localAgentId = body.localAgentId || store.get('setting', 'local-agent')?.agentId || 'codex';
  if (!isBuiltInAgentId(localAgentId) && store.get('contact', `agent_${localAgentId}`)?.profile?.runtime?.protocol !== 'acp') invalid(t('servercore.validation.localAgentReady'));
  if (mode === 'codex') store.assertExecutorReady(localAgentId);
  if (!Array.isArray(body.attachments ?? []) || (body.attachments?.length || 0) > 20) invalid(t('servercore.validation.attachmentCount'));
  const mediaIds = new Set();
  let mediaBytes = 0;
  const attachments = (body.attachments || []).map((item) => {
    if (item && Object.hasOwn(item, 'mediaId')) {
      if (!threadId || Object.keys(item).length !== 1 || mediaIds.has(item.mediaId)) invalid(t('servercore.validation.attachmentOrigin'));
      const attachment = draftChatAttachment(store, threadId, item.mediaId);
      mediaIds.add(item.mediaId);
      mediaBytes += attachment.size;
      if (mediaIds.size > chatMessageFileLimit || mediaBytes > chatAttachmentLimit) invalid(t('servercore.validation.attachmentSize', { max: chatMessageFileLimit }));
      return attachment;
    }
    if (hasControlCharacters(item?.name) || hasControlCharacters(item?.text)) throw new APIError(400, controlCharacterCode, t('servercore.validation.attachmentControlCharacters'));
    const name = textValue(item?.name, t('servercore.validation.attachmentNameField'), 200);
    if (typeof item.text !== 'string' || item.text.length > 500_000 || !item.text.trim()) invalid(t('servercore.validation.attachmentBody'));
    return { name, text: item.text };
  });
  if (!text && !attachments.length) invalid(t('servercore.validation.emptyMessage'));
  if (!Array.isArray(body.memoryIds ?? []) || (body.memoryIds?.length || 0) > 20) invalid(t('servercore.validation.memoryIds'));
  for (const memoryId of body.memoryIds || []) store.require('memory', memoryId);
  if (mode === 'connection') {
    store.require('connection', body.connectionId);
  }
  let action = null;
  if (body.action) {
    const validateCall = (call) => {
      if (!call || typeof call !== 'object') invalid(t('servercore.validation.toolCallObject'));
      const toolName = textValue(call.toolName, 'toolName', 200);
      if (!call.arguments || typeof call.arguments !== 'object' || Array.isArray(call.arguments) || JSON.stringify(call.arguments).length > 100_000) invalid(t('servercore.validation.toolArguments'));
      return { toolName, arguments: call.arguments };
    };
    action = validateCall(body.action);
    if (body.action.verification) {
      action.verification = validateCall(body.action.verification);
      if (body.action.verification.expected) {
        const { path, equals } = body.action.verification.expected;
        if (typeof path !== 'string' || (path !== '' && !path.startsWith('/')) || !Object.hasOwn(body.action.verification.expected, 'equals')) invalid(t('servercore.validation.verificationExpected'));
        action.verification.expected = { path, equals };
      }
    }
  }
  return { text, mode, attachments, connectionId: mode === 'connection' ? body.connectionId : null,
    memoryIds: body.memoryIds || [], action, localAgentId, clientId: body.clientId };
}

function endpointURL(value) {
  let parsed;
  try { parsed = new URL(value); } catch { invalid(t('servercore.validation.endpointUrl')); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) invalid(t('servercore.validation.connectionUrlPlain'));
  if (parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) invalid(t('servercore.validation.connectionUrlHttps'));
  return parsed.href;
}

async function readJSON(request, maximum = 2_000_000) {
  if (!request.headers['content-type']?.split(';')[0].trim().startsWith('application/json')) throw new APIError(415, 'unsupported_media_type', t('servercore.validation.contentType'));
  let size = 0, chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maximum) throw new APIError(413, 'request_too_large', t('servercore.validation.bodyTooLarge'));
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (!body || typeof body !== 'object' || Array.isArray(body)) invalid(t('servercore.validation.bodyObject'));
    return body;
  } catch (error) { if (error instanceof APIError) throw error; invalid(t('servercore.validation.bodyJson')); }
}

function sameA2ABinding(left, right) {
  if (!left || !right) return !left && !right;
  return left.protocolBinding === right.protocolBinding && left.protocolVersion === right.protocolVersion && left.tenant === right.tenant;
}

function connectionView(connection) {
  return { id: connection.id, name: connection.name, type: connection.type, url: connection.url, createdAt: connection.createdAt,
    ...(connection.nango ? { nango: { integrationId: connection.nango.integrationId, expiresAt: connection.nango.expiresAt } } : {}),
    ...(connection.node ? { node: connection.node } : {}),
    auth: { type: connection.credentialRef ? 'bearer' : 'none', configured: Boolean(connection.credentialRef), identityVerified: false },
    status: connection.checkedAt ? 'checked' : 'configured', checkedAt: connection.checkedAt || null, presetId: connection.presetId,
    capabilities: connection.type === 'a2a' ? ['message/send', 'tasks/get'] : ['tools/list', 'approved tools/call'] };
}

// The work list projects what one task card reads, never a whole chat history: pinned deliveries, group runs and pending decisions only.
// A card reads a decision's shape, not its payload: the owner already has the full record in the chat.
const decisionCardView = decision => ({ id: decision.id, state: decision.state, title: decision.title, createdAt: decision.createdAt });
const proposalCardView = decision => ({ ...decisionCardView(decision), decision: decision.decision ? { choice: decision.decision.choice } : null,
  ...(decision.taskTeamDraft ? { taskTeamDraft: { title: decision.taskTeamDraft.title,
    steps: (decision.taskTeamDraft.steps || []).map(step => ({ contactId: step.contactId, instruction: step.instruction })) } } : {}) });

function taskTeamWorkView(thread) {
  const pins = thread.taskTeam.deliveries || [];
  const pinnedArtifacts = new Set(pins.map(pin => pin.artifactId));
  const pinnedMessages = new Set(pins.map(pin => pin.messageId).filter(Boolean));
  const clip = (text, max) => (typeof text === 'string' && text.length > max ? text.slice(0, max) + '…' : text);
  return {
    id: thread.id, title: thread.title, updatedAt: thread.updatedAt,
    taskTeam: { sourceThreadId: thread.taskTeam.sourceThreadId, sourceMessageId: thread.taskTeam.sourceMessageId ?? null,
      // A team saved before runIds existed keeps that absence, so the list and the card filter its steps the same way.
      ...(Array.isArray(thread.taskTeam.runIds) ? { runIds: thread.taskTeam.runIds } : {}), ...(thread.taskTeam.finishedAt ? { finishedAt: thread.taskTeam.finishedAt } : {}),
      ...(thread.taskTeam.outcome ? { outcome: thread.taskTeam.outcome } : {}),
      deliveries: pins.map(pin => ({ runId: pin.runId, step: pin.step, artifactId: pin.artifactId, messageId: pin.messageId ?? null, at: pin.at })) },
    runs: thread.runs.filter(run => run.groupTask).map(run => ({ id: run.id, status: run.status, contactId: run.contactId,
      ...(run.contactSnapshot ? { contactSnapshot: { id: run.contactSnapshot.id, name: run.contactSnapshot.name } } : {}),
      groupTask: run.groupTask, ...(run.progress ? { progress: { phase: run.progress.phase, text: clip(run.progress.text, 200), updatedAt: run.progress.updatedAt } } : {}),
      ...(run.requiresReconciliation ? { requiresReconciliation: true } : {}), ...(run.stopUnconfirmed ? { stopUnconfirmed: true } : {}),
      ...(run.error ? { error: clip(run.error, 200) } : {}) })),
    messages: thread.messages.filter(message => pinnedMessages.has(message.id) || (message.artifactId && pinnedArtifacts.has(message.artifactId)))
      .map(message => ({ id: message.id, artifactId: message.artifactId, text: clip(message.text, 400),
        attachments: (message.attachments || []).map(attachment => ({ name: attachment.name })) })),
    artifacts: thread.artifacts.filter(artifact => pinnedArtifacts.has(artifact.id))
      .map(artifact => ({ id: artifact.id, title: artifact.title, createdAt: artifact.createdAt })),
    decisions: thread.decisions.filter(decision => decision.state === 'pending').map(decision => decisionCardView(decision)),
  };
}

export async function createPersonalServer(options = {}) {
  const build = { ref: String(options.buildRef || process.env.PERSONAL_BUILD_REF || 'development').slice(0, 200), serverFiles: {} };
  for (const filename of [...copiedRuntimeFiles, ...bundledRuntimeFiles]) {
    build.serverFiles[filename] = digest(await readFile(new URL(filename, import.meta.url), 'utf8'));
  }
  try { build.uiEntrySha256 = digest(await readFile(join(options.staticDir || join(appDir, 'dist'), 'index.html'), 'utf8')); }
  catch { build.uiEntrySha256 = null; }
  const dataDir = resolve(options.dataDir || process.env.PERSONAL_DATA_DIR || join(repoDir, '.local/personal'));
  const host = options.host || '127.0.0.1';
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) throw new Error('Personal workspace must bind to a loopback address');
  const port = options.port ?? Number(process.env.PERSONAL_PORT || 18740);
  let mobileConfig, mobileStatus = 'disabled';
  try {
    mobileConfig = options.mobileCompanion === undefined ? await readMobileCompanionConfig(dataDir) : options.mobileCompanion;
    if (mobileConfig) {
      mobileStatus = 'starting';
      if (options.workspaceDiscovery && mobileConfig.allowWebChats === undefined) mobileConfig = { ...mobileConfig, allowWebChats: true };
    }
  } catch { mobileStatus = 'invalid_configuration'; }
  const store = new PersonalStore(dataDir, { connectorFree: options.connectorFree });
  cleanRetiredWebKeys(store);
  const friendCardSetting = 'friend-profile-agent-source';
  const friendCardId = (source, contactId) => digest(JSON.stringify([source, contactId]));
  const canPublishFriendCard = contact => contact.kind === 'agent' && !contact.systemRole && !contact.externalGuest &&
    !contact.groupLegacy && (contact.added !== false || contact.availability !== 'not_installed');
  const localFriendState = result => {
    if (!Array.isArray(result.profileAgents)) return result;
    const { profileAgents, ...state } = result;
    const source = store.get('setting', friendCardSetting)?.source;
    const local = new Map(source ? store.list('contact').filter(canPublishFriendCard)
      .map(contact => [friendCardId(source, contact.id), contact.id]) : []);
    return { ...state, localProfileAgents: profileAgents.flatMap(agent => local.has(agent.id) ? [{ id: local.get(agent.id), name: agent.name }] : []),
      otherProfileAgents: profileAgents.filter(agent => !local.has(agent.id)) };
  };
  const friendWatch = new AbortController();
  const publicConnection = connection => {
    const authorization = store.get('mcp_oauth_connection', connection.id);
    return { ...connectionView({ ...connection, nango: store.get('nango_connection', connection.id) }),
      ...(nativeSource(store, connection) ? { nativeService: true } : {}),
      // A hand-added connection has no catalog row, so its own row is the only
      // place that can offer to authorize it again.
      ...(authorization ? { oauth: true } : {}),
      ...(authorization && authorization.status !== 'authorized' ? { authorization: authorization.status } : {}) };
  };
  const unread = new UnreadMessages(store);
  store.recover();
  try { await sweepGuestHomes(join(dataDir, 'workspaces'), /^run_[A-Za-z0-9_-]+$/); } catch (error) { store.close(); throw error; }
  // Adopt existing populated workspaces without interrupting their normal entry.
  if (!store.get('setting', 'workspace-onboarding') && (store.list('thread').length || store.list('connection').length || store.list('memory').length || store.list('contact').some(contact => contact.id !== 'self' && !contact.discovered))) {
    store.put('setting', { id: 'workspace-onboarding', completed: true, adoptedAt: now() });
  }
  let creation, guide, playrooms;
  const a2aPresence = new A2APresence({
    connections: () => store.list('connection').filter(connection => connection.type === 'a2a' && connection.agentCardURL && !connection.node && !nativeSource(store, connection)),
    probe: async (connection, signal) => probeA2APresence(connection, { signal,
      token: store.vault.authorization(connection).Authorization?.slice(7), fetch: options.integrationFetch }),
  });
  const messenger = new Messenger(store, { validateInput: (input, threadId) => validateInput(store, input, threadId), onGroupChanged: threadId => { creation?.reconcileMembership(threadId); playrooms?.reconcile(threadId); },
    onSync: detected => guide?.sync(detected), guideContext: () => guideContext(store), a2aPresence: connection => a2aPresence.state(connection) });
  guide = new WorkspaceGuide(store, messenger);
  const remoteNodes = new RemoteNodes(store, publicConnection);
  const clients = new Set();
  let mobileCompanion;
  // Recovery can notify synchronously before the server starts listening.
  let shuttingDown = false, switchPrepared = false;
  let scheduleRoomie = () => {};
  const notify = (event = {}) => {
    if (!event.progressOnly) {
      queueMicrotask(() => playrooms?.kick());
      scheduleRoomie();
      mobileCompanion?.changed(event.agentCardPending === true);
      if (event.threadId) mobileCompanion?.scheduleThreadIndex();
    }
    options.onChange?.(event);
    for (const response of clients) response.write(`event: invalidation\ndata: ${JSON.stringify(event)}\n\n`);
  };
  const commands = Object.fromEntries(KNOWN_CLI_AGENT_IDS.map(agent => [agent, process.env[`AGENTSTUDIO_${agent.toUpperCase()}_BIN`] || agent]));
  commands.codex = options.codexCommand || commands.codex;
  const localAgentDeps = {
    ...options.localAgentDeps,
    get env() {
      return options.localAgentDeps?.env ?? assistantEnvironment(process.env, options.localAgentDeps?.home ?? undefined);
    },
    commands: { ...commands, ...options.localAgentDeps?.commands }
  };
  Object.assign(messenger.workspaces.options, { deps: localAgentDeps, bindingIdentity: options.roomieBindingIdentity });
  const friends = new FriendsClient(store, {
    origin: options.friendsOrigin ?? process.env.AGENTROOM_FRIENDS_URL, fetch: options.friendsFetch,
    onSessionChanged: () => {
      agentCardHost.kick();
      friendsAgentHost.accountChanged();
      mobileCompanion?.recheckPairingSession();
      if (friends.session) {
        mobileCompanion?.publish();
        publishWorkspaceDiscovery();
      }
      notify({ agentCardInbox: true, friendsAccountChanged: true });
    },
  });
  const localFirst = new LocalFirstStore(store);
  const prepareContactPortrait = options.prepareContactPortrait ?? nativeContactPhoto;
  const friendsAgentHost = new FriendsAgentHost(store, friends, messenger, localAgentDeps, prepareContactPortrait);
  const agentCardHost = new AgentCardHost(store, friends, messenger, { deps: localAgentDeps, notify,
    ...(options.agentCardExecutor && { executor: options.agentCardExecutor, resolveBinding: options.agentCardBinding }) });
  const isolatedCatalog = Boolean(options.discoverLocalAgents || options.localAgentDeps?.spawn || process.env.AGENTROOM_AUTOMATION_MODE);
  const assistants = options.assistantManager === false ? null : options.assistantManager || (options.discoverLocalAgents ? null : new AssistantManager({ dataDir,
    knownVersions: store.list('local_agent_observation').flatMap(item => item.knownVersion || []), home: localAgentDeps.home, env: localAgentDeps.env, commands: localAgentDeps.commands,
    fetch: options.assistantFetch || (isolatedCatalog ? async () => { throw new Error('Synthetic catalog offline'); } : fetch), notify: () => notify({ kind: 'assistant_management' }) }));
  localAgentDeps.assistantManager = assistants;
  const a2aDirectory = new A2ADirectory({
    file: options.a2aDirectoryFile ?? (isolatedCatalog ? undefined : process.env.AGENTROOM_A2A_DIRECTORY_FILE),
    fetch: options.integrationFetch,
    notify: () => notify({ kind: 'assistant_management' })
  });
  const onboarding = new AgentOnboarding(store, messenger, { execute: options.executeLocalAgent, deps: localAgentDeps, notify });
  onboarding.recover();
  const roomie = new Roomie(store, messenger, { bindingIdentity: options.roomieBindingIdentity, execute: options.executeLocalAgent, deps: localAgentDeps, notify });
  const projects = new ProjectResources(store, { deps: localAgentDeps, bindingIdentity: options.roomieBindingIdentity });
  const executionProjects = new AgentExecutionProjects(store, projects, options.localExecutionProjects === true, options.executionDirectoryHelper);
  projects.options.executionProjects = executionProjects;
  roomie.recover();
  const worker = new PersonalWorker(store, { ...options, localAgentDeps, executeOnboarding: (thread, run, signal) => thread.roomieJobId ? roomie.execute(thread, run, signal) : onboarding.execute(thread, run, signal) }, notify);
  worker.options.agentWorkspaces = messenger.workspaces;
  worker.options.executionProjects = executionProjects;
  executionProjects.busy = run => worker.directoryBusy(run);
  const assertSharedAgentRun = (thread, run) => {
    if (worker.options.assertDeviceRun(thread, run) !== 'shared') throw new APIError(403, 'shared_agent_revoked', t('servercore.agent.sharedRevoked'));
  };
  creation = new CreationService(store, { ...options, localAgentDeps, notify, assertSharedAgentRun, cancelRun: (threadId, runId) => worker.cancel(threadId, runId) });
  worker.options.creationService = creation;
  messenger.options.prepareArtifactHandoff = (thread, input) => creation.prepareArtifactHandoff(thread, input);
  const federatedAgentHost = options.federatedAgentCalls && new FederatedAgentHost(store, worker, { ...options.federatedAgentCalls, messenger, localAgentDeps,
    artifacts: creation.artifacts, onChange: notify });
  worker.options.federatedAgentHost = federatedAgentHost;
  creation.options.projects = projects;
  creation.artifacts.recover(); creation.runtime.recover();
  const artifactAPI = new ArtifactAPI(creation, () => worker.kick());
  const materialAPI = new MaterialAPI(creation);
  const providerApprovals = new ProviderApprovals(store, messenger, notify, () => worker.kick(), options.providerApprovals);
  const decisions = worker.decisions;
  const presets = options.toolPresets || TOOL_PRESETS;
  const webPreset = presets.find(item => item.id === 'exa' && item.type === 'mcp' && item.auth === 'none');
  const mcpAccess = new MCPAccess(store, {
    webPreset, localUI: options.localUI,
    waitForUI: (context, childId) => worker.waitForDshOperation(context.threadId, context.runId, childId, context.signal),
    prepareWeb: (signal, check) => saveConnection(presetConnection('exa', presets), {
      presetId: 'exa', builtinWeb: true, signal, check,
    }),
    discover: async (connection, signal) => {
      let binding; const catalog = await discoverMCP(store, connection, signal, value => { binding = value; });
      return { ...catalog, binding };
    }, validateAction: validatedPlannedAction,
    notify, assertSharedAgentRun, kick: () => worker.kick(), canPublish: (threadId, runId) => creation.canPublishConversation(threadId, runId),
    authorizeFederated: (jobId, phase) => federatedAgentHost?.authorizeMCP(jobId, phase) });
  if (federatedAgentHost) federatedAgentHost.options.mcpAccess = mcpAccess;
  worker.options.mcpAccess = mcpAccess; creation.runtime.options.mcpAccess = mcpAccess;
  const webApproval = webApprovalPlugin(store, mcpAccess, decisions.clock, options.dshAutoReviewDefault);
  decisions.options.webApproval = webApproval;
  decisions.options.assertMCPRequest = (thread, run) => mcpAccess.assertRequest(thread, run, true);
  const chatTools = new ChatTools(store, messenger, { creation, notify, assertSharedAgentRun, mcpAccess });
  const friendOperations = new FriendOperations(chatTools, friends, notify);
  chatTools.options.friendOperations = friendOperations;
  Object.assign(roomie.options, { chatTools, kick: () => worker.kick(), canSchedule: () => !shuttingDown && !switchPrepared,
    cancelObservation: job => worker.cancel(job.threadId, store.require('thread', job.threadId).runs[0].id) });
  worker.options.chatTools = chatTools; creation.runtime.options.chatTools = chatTools; decisions.options.chatTools = chatTools; creation.options.chatTools = chatTools;
  const nango = new NangoConnections(store, { saveConnection, ...(options.nangoFetch ? { fetch: options.nangoFetch } : {}) });
  Object.assign(decisions.options, { provider: providerApprovals, messenger });
  // Injected aggregate providers already supply a snapshot. The native host
  // owns an incremental registry and never probes through a list read.
  const registry = options.discoverLocalAgents || (assistants && !assistants.registryEntries) ? null : new AgentRegistry({
    manager: assistants, deps: localAgentDeps, store, publish: detected => {
      if (shuttingDown || switchPrepared) return;
      messenger.sync(detected, { project: false });
      notify({ kind: 'agent_configuration' });
    },
  });
  const legacyCodex = registry ? null : codexAvailable(options.codexCommand);
  messenger.options.registry = registry;
  const codexQuotaBinding = () => registry ? registry.current('codex')?.quota?.binding : store.get('contact', 'agent_codex')?.quota?.binding;
  const localAgents = registry ? registry.check.bind(registry)
    : assistantInventory({ manager: assistants, deps: localAgentDeps, discover: options.discoverLocalAgents || discoverLocalAgents });
  let discoveryTask, discoveryTimer, discoveryMatrix;
  let discoveryQueued = false;
  const discoveryStop = new AbortController();
  function publishWorkspaceDiscovery() {
    const session = friends.session;
    if (!options.workspaceDiscovery || !session?.profileCode || discoveryStop.signal.aborted) return;
    const actorCode = session.profileCode;
    if (mobileConfig && actorCode !== mobileConfig.ownerCode) return;
    if (discoveryTask) { discoveryQueued = true; return; }
    const key = 'account-workspace-discovery';
    const previous = store.get('setting', key);
    if (previous && previous.owner !== actorCode) return;
    discoveryTask = (async () => {
      const state = await friends.state();
      if (!state.mobileSourceDiscovery || state.profile?.code !== actorCode || !state.auth?.signedIn ||
          friends.session?.credentialRef !== session.credentialRef) return;
      const detected = await localAgents();
      if (discoveryStop.signal.aborted || friends.session?.credentialRef !== session.credentialRef || switchPrepared) return;
      messenger.sync(detected, { project: false });
      const source = previous ?? { id: key, owner: actorCode, sourceId: 'mac-' + randomUUID() };
      if (!previous) store.put('setting', source);
      const sourceName = hostname().replace(/\.local$/i, '').slice(0, 80) || 'Mac';
      if (state.accountWorkspaceAccess === true) startAccountWorkspace(actorCode, sourceName, state.accountIMProtocol === 1, state.executionFailureProtocol === 1);
      const publishable = store.list('contact').filter(contact => canPublishFriendCard(contact) && contact.binding &&
        (contact.added !== false || contact.binding.type === 'local' && contact.availability === 'ready'));
      const agents = messenger.projectContacts(publishable)
        .filter(contact => /^[A-Za-z0-9_-]{1,128}$/.test(contact.id) && contact.name?.trim())
        .slice(0, 100)
        .map(contact => ({ id: contact.id, name: directoryContactName(store, contact) || 'Agent', description: '',
          status: (contact.availability || 'unknown').slice(0, 40),
          ...(state.avatarAppearances === true && { appearance: sharedAppearance(contact) }) }));
      const receipt = await friends.act({ action: 'mobile-source-discover', actorCode, sourceId: source.sourceId,
        sourceName, agents,
        ...(discoveryMatrix && { matrix: discoveryMatrix }) }, discoveryStop.signal);
      publishWorkspacePortraits(source.sourceId, agents, receipt?.missingPhotoAgentIds, actorCode);
    })().catch(() => {}).finally(() => {
      discoveryTask = null;
      if (discoveryQueued || friends.session && friends.session.credentialRef !== session.credentialRef) {
        discoveryQueued = false;
        publishWorkspaceDiscovery();
      }
    });
  }

  // Injected CLI inventories are synthetic; never supplement them with real account metadata.
  const ccSwitch = () => (options.discoverCcSwitch || (options.discoverLocalAgents && !localAgentDeps.home ? ccSwitchNotFound : readCcSwitch))({ home: localAgentDeps.home });
  roomie.options.discover = () => localAgents(true);
  let roomieMonitoring = false, roomieDebounce, roomieTask = Promise.resolve();
  const checkRoomie = (periodic = false) => {
    const settings = store.get('setting', 'roomie');
    if (shuttingDown || switchPrepared || roomieMonitoring || !(settings?.monitor || settings?.proactive)) return;
    // Progress/invalidation notifications must not force another CLI inventory while a model is working or cooling down.
    // The periodic check still refreshes environment metadata once per minute, including changes outside the application.
    if (!periodic && (!settings.proactive || settings.proactiveAttemptAt && Date.now() - settings.proactiveAttemptAt < 300000
      || store.list('roomie_job').some(job => ['queued', 'probing', 'analyzing'].includes(job.status)))) return;
    roomieMonitoring = true;
    roomieTask = localAgents(periodic).then(detected => { messenger.sync(detected, { project: false }); roomie.observe(detected); return roomie.recommend(detected); })
      .catch(error => { if (!shuttingDown && store.get('setting', 'roomie')?.proactive) roomie.save({ proactiveError: store.vault.redactString(error.message) }); })
      .finally(() => { roomieMonitoring = false; });
  };
  scheduleRoomie = () => {
    if (roomieDebounce || shuttingDown || switchPrepared) return;
    roomieDebounce = setTimeout(() => { roomieDebounce = null; checkRoomie(); }, 1000);
    roomieDebounce.unref();
  };
  const roomieTimer = setInterval(() => checkRoomie(true), options.roomieTickMs ?? 60000);
  roomieTimer.unref();
  const sharing = new DesktopSharing(store, messenger, { refresh: async () => {
    const detected = await localAgents();
    if (!shuttingDown && !switchPrepared) messenger.sync(detected, { project: false });
  }, validateInput: input => validateInput(store, input), kick: () => worker.kick(), notify, addresses: options.sharingAddresses, port: options.sharingPort });
  Object.assign(friendsAgentHost, { worker, validateInput: input => validateInput(store, input) });
  worker.options.friendsAgentCanDispatch = thread => friendsAgentHost.canDispatch(thread);
  worker.options.assertDeviceRun = (thread, run) => thread.friendAgentGrant ? friendsAgentHost.assertRun(thread, run) : sharing.assertRun(thread, run);
  worker.options.revalidateSharedAgentRun = (thread, run) => thread.friendAgentGrant ? friendsAgentHost.revalidate(thread, run) : sharing.assertRun(thread, run);
  const friendsReplyFiles = {
    tools: (threadId, runId) => friendsAgentHost.sourceReplyFileTools(threadId, runId),
    call: (threadId, runId, args, callId) => friendsAgentHost.stageSourceReplyFile(threadId, runId, args, callId),
  };
  worker.options.friendsReplyFiles = friendsReplyFiles;
  creation.runtime.options.friendsReplyFiles = friendsReplyFiles;
  const playExecutor = createPlayExecutor(store, { deps: localAgentDeps, authorize: job => {
    const room = store.require('play_room', job.roomId); playrooms.active(room);
    if (!room.participants.some(p => p.id === job.actorId && !p.removedAt)) throw new APIError(403, 'guest_removed', t('servercore.group.guestLeft'));
  } });
  const guestStaticDir = options.guestStaticDir || (options.staticDir?.endsWith(`${sep}personal`) ? resolve(options.staticDir, '..') : options.staticDir || join(appDir, 'dist'));
  playrooms = new GroupSharing(store, { messenger, creation, worker, chatTools, validateInput: input => validateInput(store, input), kick: () => worker.kick(), notify, staticDir: guestStaticDir, port: options.playPort });
  creation.options.groupSharing = playrooms;
  creation.options.groupTools = new GroupTools(playrooms);
  playrooms.artifacts = new GroupArtifacts(playrooms, creation); playrooms.artifacts.migrate();
  const playNetwork = new PlayNetwork(playrooms, { ...options.playNetwork, notify });
  playrooms.options.networkStatus = () => playNetwork.status();
  if (options.autoGroupNetwork !== false && process.env.AGENTROOM_AUTO_GROUP_NETWORK !== '0') playrooms.options.openNetwork = () => playNetwork.start();
  const scheduler = new AgentScheduler(store, messenger, { cancelChildren: (threadId, runId) => mcpAccess.cancelChildren(threadId, runId), clock: options.schedulerNow, validateInput: input => validateInput(store, input),
    refresh: async () => messenger.sync(await localAgents()), kick: () => worker.kick(), notify });
  worker.options.agentScheduler = scheduler;
  chatTools.options.scheduler = scheduler;
  mcpAccess.options.scheduler = scheduler;
  scheduler.recover();
  const acceptedLocalInput = (body, detected) => {
    if (Object.hasOwn(body, 'artifactHandoff')) throw new APIError(403, 'artifact_share_scope', t('servercore.artifact.shareScope'));
    const input = validateInput(store, body);
    const agent = detected?.agents.find(item => item.id === input.localAgentId);
    // Historical missing-CLI runs retain their blocked/recovery behavior. A
    // server-owned custom executor is used only by isolated test harnesses.
    if (input.mode !== 'codex' || !agent?.installed || (input.localAgentId === 'codex' && options.codexArgs)) return input;
    try { return { ...input, executionSnapshot: resolveExecution(agent.profile) }; }
    catch (error) { throw new APIError(400, 'configuration_required', error.message); }
  };
  const stopProfileWatch = options.discoverLocalAgents ? () => {} : watchAgentProfiles(() => {
    if (registry) registry.refresh();
    else notify({ kind: 'agent_configuration' });
  }, localAgentDeps);
  // A connection whose browser authorization needs to be renewed is still
  // present, so every surface that offers it reports the state instead of
  // letting a chat attach it and fail at call time.
  const authorizationState = connection => {
    const authorization = connection ? store.get('mcp_oauth_connection', connection.id) : null;
    return authorization && authorization.status !== 'authorized' ? authorization.status : null;
  };
  const withAuthorization = connection => {
    const authorization = authorizationState(connection);
    return authorization ? { ...connection, authorization } : connection;
  };
  const readToolPresets = () => {
    const connections = store.list('connection').filter(item => item.type === 'mcp');
    return presets.map(({ id, name, description, account, url, auth = 'none', website, category, registry }) => {
      // A hand-added connection stores the normalized address, which may differ
      // from the preset's literal one by a trailing slash.
      let endpoint = url;
      try { endpoint = integrationURL(url); } catch { /* an unusable preset address never matches */ }
      const connected = connections.find(item => item.url === endpoint && (auth !== 'token' || item.credentialRef));
      const authorization = authorizationState(connected);
      return { id, name, description, account, auth, ...(website ? { website } : {}),
        ...(category && { category }), ...(registry && { registry: { name: registry.name, version: registry.version } }),
        connectionId: connected?.id ?? null,
        ...(authorization ? { authorization } : {}) };
    });
  };
  const previews = connectionPreview({ fetch: options.integrationFetch, inspectMCP: (url, token, signal) => inspectMCPEndpoint(store, url, token, signal) });
  const mcpOAuth = new MCPOAuth(store, {
    saveConnection,
    verify: async connection => (await readMCPCatalog(store, connection, undefined, false)).connection,
    preset: presetId => {
      const preset = presets.find(item => item.id === presetId);
      return preset ? { url: preset.url, name: preset.name, presetId: preset.id } : null;
    },
    onSettled: () => notify(),
    ...(options.oauthFetch ? { fetch: options.oauthFetch } : {}),
  });
  store.mcpRefresh = (connection, signal) => mcpOAuth.ensureFresh(connection, signal);
  store.mcpUnauthorized = connection => mcpOAuth.markUnauthorized(connection);
  const integrationRequests = new Map();
  const agentInfoRequests = new Map();
  const usageRequests = new Map();
  const json = (response, status, body) => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(store.vault.redact(body)));
  };

  async function saveConnection(body, { check = () => {}, revalidate, verifyTools = false, builtinWeb = false, signal, mcpSession, checkedAt, presetId, agentInfo, agentCardURL, a2aTransport, a2aCard, avatarDataUrl, extendedUnavailable } = {}) {
    const name = textValue(body.name, t('servercore.validation.connectionNameField'), 100), urlValue = endpointURL(body.url);
    if (!['a2a', 'mcp'].includes(body.type)) invalid(t('servercore.connection.type'));
    if (body.headers !== undefined || body.authorization !== undefined || body.authHeader !== undefined) invalid(t('servercore.connection.authHeader'));
    const token = validateBearerToken(body.token);
    const fingerprint = token ? store.vault.fingerprint(token, body.type, urlValue) : null;
    const matching = () => store.list('connection').find(item => item.url === urlValue && item.type === body.type &&
      (token ? item.credentialFingerprint === fingerprint : !item.credentialRef));
    const project = connection => ({ ...publicConnection(connection),
      ...((mcpSession || presetId) && { quickBinding: quickMCPBinding(connection) }) });
    const existing = matching();
    // A preview opens its own discovery session. Reusing a saved connection
    // must preserve the session that its existing approvals bind to.
    if (existing && (mcpSession || presetId)) return project(existing);
    let candidate = existing || { id: id('con'), name, url: urlValue, type: body.type, createdAt: now(), credentialVersion: token ? 1 : 0 };
    try {
      if (!existing && token) candidate = { ...candidate, credentialRef: store.vault.create(token, candidate), credentialFingerprint: fingerprint };
      if (candidate.type === 'mcp') {
        if (mcpSession) candidate = { ...candidate, ...mcpSession };
        else {
          try {
            if (verifyTools) candidate = (await readMCPCatalog(store, candidate, undefined, false)).connection;
            else candidate = await initializeMCP(store, candidate, signal, false);
          } catch (error) {
            // A handshake the service refuses is not an unconfirmed result:
            // nothing was executed, and the owner can still authorize in a
            // browser instead of hunting for a token.
            if (![401, 403].includes(error?.upstreamStatus)) throw error;
            throw new APIError(401, token ? 'integration_auth_rejected' : 'integration_auth_required', token
              ? t('servercore.connection.tokenRejected')
              : t('servercore.connection.authRequired'), undefined, 'browser_authorization');
          }
          if (verifyTools) checkedAt = now();
        }
      }
      const make = () => {
        check();
        const current = matching();
        if (presetId && current) return current;
        // Accepted messages and approvals bind to this connection ID.
        if (current?.type === 'a2a' && !sameA2ABinding(current.a2aTransport, a2aTransport)) {
          throw new APIError(409, 'a2a_binding_conflict', t('servercore.connection.a2aBindingConflict'));
        }
        const retainProfile = extendedUnavailable && current?.a2aCard;
        return store.put('connection', { ...candidate, ...(current || {}),
          ...(candidate.type === 'mcp' ? { protocolVersion: candidate.protocolVersion, sessionId: candidate.sessionId, initializedAt: candidate.initializedAt } : {}),
          ...(!retainProfile && agentInfo ? { agentInfo } : {}), ...(agentCardURL ? { agentCardURL } : {}),
          ...(!retainProfile && a2aCard ? { a2aCard, avatarDataUrl } : {}),
          ...(!current && a2aTransport ? { a2aTransport } : {}),
          ...(builtinWeb && { builtinWeb: true }),
          ...(!retainProfile && checkedAt ? { checkedAt } : {}), ...(presetId ? { presetId } : {}) });
      };
      if (revalidate) await revalidate();
      const safeInput = token ? { ...body, token: undefined, authFingerprint: fingerprint } : body;
      const connection = body.clientId ? store.idempotent('connections:create', body.clientId, safeInput, make) : store.transaction(make);
      if (!existing && connection.id !== candidate.id) store.vault.removeForConnection(candidate.id);
      notify(); return project(connection);
    } catch (error) {
      if (!existing && !store.get('connection', candidate.id)) store.vault.removeForConnection(candidate.id);
      throw error;
    }
  }

  function saveDiscoveredAgent(card, cardURL, credentials, name = card.name) {
    return saveConnection({ name, type: 'a2a', url: card.url, ...credentials }, {
      checkedAt: card.discovery.checkedAt, agentInfo: card.agentInfo, agentCardURL: cardURL, a2aTransport: card.a2aTransport,
      a2aCard: card.a2aCard, avatarDataUrl: card.avatarDataUrl, extendedUnavailable: card.discovery.extendedUnavailable,
    });
  }

  let activeMutations = 0, switchGeneration = 0;
  const localRegistration = new LocalAgentRegistration({
    store, messenger, inventory: localAgents, deps: localAgentDeps,
    execute: options.executeLocalProbe || options.executeLocalAgent,
    changed: () => { mobileCompanion?.publish(); notify(); },
  });
  await localRegistration.reconcile();
  const matrixOwnAgent = federatedAgentHost && new MatrixOwnAgentRuns(store, worker, {
    isSuspended: () => switchPrepared || shuttingDown, deps: localAgentDeps, execute: options.executeLocalAgent,
  });
  worker.options.matrixOwnAgent = matrixOwnAgent;
  const blockingRuns = sameProfileUpdate => {
    const threads = store.list('thread');
    store.reconcileMatrixOwnAgentStops(threads);
    if (sameProfileUpdate) {
      // The same persistent store will reopen. An uncertain result, a queued
      // message behind it and an unanswered approval are durable, not live work.
      return Number(Boolean(assistants?.hasPendingOperations?.())) + worker.active.size + Number(Boolean(worker.next())) +
        threads.flatMap(thread => thread.runs || []).filter(run => isProcessingRunStatus(run.status) ||
          run.cancelPending || run.stopUnconfirmed).length + artifactAPI.blockers() +
        store.list('provider_answer').filter(answer => answer.state === 'sending').length +
        store.list('play_job').filter(job => ['queued', 'running', 'stopping'].includes(job.status)).length;
    }
    return (assistants?.hasPendingOperations?.() ? 1 : 0) + threads.flatMap(thread => thread.runs || []).filter(run =>
      isOpenRunStatus(run.status) || run.cancelPending || run.stopUnconfirmed || run.requiresReconciliation).length + artifactAPI.blockers() + threads.flatMap(thread => thread.decisions || []).filter(decision => decision.kind === 'provider_approval' && ['pending','sending','unknown'].includes(decision.state)).length + store.list('play_job').filter(j => ['queued', 'running', 'stopping', 'unknown'].includes(j.status)).length;
  };
  const workspaceBlockers = (sameProfileUpdate = false) => localRegistration.blockers + blockingRuns(sameProfileUpdate) + Number(Boolean(friendsAgentHost.running)) + Number(Boolean(agentCardHost.task));
  const cancelWorkspaceSwitch = () => {
    if (!switchPrepared || shuttingDown) return;
    sharing.suspended = false; playrooms.suspended = false; friendsAgentHost.suspended = false; agentCardHost.suspended = false;
    switchGeneration++;
    if (worker.suspended) {
      worker.suspended = false;
      providerApprovals.suspended = false;
      worker.kick();
    }
    switchPrepared = false; scheduler.closed = false; scheduler.start(options.schedulerTickMs ?? 30_000);
    if (federatedAgentHost) { federatedAgentHost.suspended = false; federatedAgentHost.authorityChanged(); }
  };
  function requestTurnStop(thread, run, dismissNote = false) {
    const localStopping = run.mode === 'codex' && isProcessingRunStatus(run.status);
    const conversation = run.mode === 'codex' && store.get('conversation_input', run.id);
    const uncertain = run.mode === 'connection' && ['sending', 'delivered', 'unknown'].includes(run.deliveryState);
    const conversationUncertain = !localStopping && Boolean(conversation && ['sending', 'result_received', 'unknown'].includes(conversation.state));
    const unconfirmed = uncertain || conversationUncertain;
    if (uncertain && store.interruptHostOperation(thread, run, 'cancelled')) return;
    run.status = 'cancelled'; run.finishedAt = now(); thread.status = 'cancelled';
    thread.summary = conversationUncertain ? `已请求停止；${t('servererrors.conversationReconcileRequired')}` : uncertain ? '已停止本机等待；远端执行未获取消确认，请在远端核查' : '任务已取消';
    run.requiresReconciliation = !dismissNote && unconfirmed;
    if (conversationUncertain && run.contextDispatch?.receiptState === 'sending') run.contextDispatch.receiptState = 'unknown';
    if (dismissNote) {
      run.tormieNoteDismissedAt = run.finishedAt;
      run.verificationState = 'not_provided';
      delete run.tormieNoteReview;
      thread.summary = '已结束等待；Tormie 原任务的保存结果仍未确认。';
    }
    if (localStopping) { run.cancelPending = true; thread.summary = '已请求停止，正在确认本机助手退出'; }
    if (unconfirmed || dismissNote) run.error = thread.summary;
    for (const decision of thread.decisions.filter((item) => item.runId === run.id && item.state === 'pending')) {
      decision.state = 'cancelled'; decision.version += 1;
    }
    store.event(thread, 'cancelled', thread.summary, { runId: run.id });
  }

  const appendChatMessage = (thread, body, acceptedOptions) => {
    const threadId = thread.id;
    const binary = Array.isArray(body.attachments) && body.attachments.some(item => item && Object.hasOwn(item, 'mediaId'));
    if (binary && (thread.purpose || playrooms.current(threadId)?.state === 'published')) {
      throw new APIError(409, 'attachment_chat_scope', t('servercore.attachment.textOnlyChat'));
    }
    // Offline relay messages can arrive days later and carry no proof of the original active turn.
    const target = !acceptedOptions?.deferredExecutionKey && !acceptedOptions?.resumeMessageId &&
      requestedTurn(thread, body, key => store.get('contact', key));
    if (target) {
      validateInput(store, { ...body, mode: 'local', localAgentId: 'codex', action: undefined }, threadId);
      const message = { id: id('msg'), role: 'user', contactId: 'self', text: body.text.trim(), createdAt: now() };
      thread.messages.push(message);
      requestTurnStop(thread, target);
      store.refreshThread(thread);
      thread.updatedAt = now();
      store.put('thread', thread);
      // The enclosing receipt or relay transaction may still roll back.
      queueMicrotask(() => {
        if (shuttingDown) return;
        const saved = store.get('thread', threadId);
        if (!saved?.messages.some(item => item.id === message.id)) return;
        worker.cancel(threadId, target.id);
        scheduler.afterRun(threadId, target.id);
      });
      return thread;
    }
    const result = messenger.appendMessage(thread, body, input => validateInput(store, input, threadId), 'self', acceptedOptions);
    if (binary) bindChatAttachments(store, threadId, result.messages.findLast(message => message.role === 'user'));
    return result;
  };
  const checkAttachmentScope = (thread, body) => {
    if (!Object.hasOwn(body, 'accountAttachment')) return;
    const expected = mobileCompanion?.localAttachmentScope(thread);
    if (!expected || !Object.entries(expected).every(([key, value]) => body.accountAttachment?.[key] === value)) {
      throw new APIError(409, 'attachment_audience_changed', t('composer.changed'));
    }
  };
  const projectTimeline = thread => {
    const accountAttachment = mobileCompanion?.localAttachmentScope(thread);
    const cards = creation.forThread(thread.id);
    return { ...(thread.agentDirect && !agentPair(thread, store) && { agentDirect: undefined }),
      ...(accountAttachment && { accountAttachment, accountAttachmentIds: mobileCompanion.localAttachmentIds(thread, accountAttachment) }),
      creation: cards, timelineOrder: store.conversationOrder.project(thread, cards) };
  };
  const localTextSendReceipt = 'local_text_send_receipt';
  const recordChatSend = (result, originalLength, clientId) => {
    const message = result.messages.slice(originalLength).find(item => item.role === 'user');
    if (message && typeof clientId === 'string') {
      const links = store.get(localTextSendReceipt, result.id)?.byMessage ?? {};
      store.put(localTextSendReceipt, { id: result.id, byMessage: { ...links, [message.id]: clientId } });
    }
    return message?.id;
  };
  const captureCompanionSession = ownerCode => {
    const current = friends.session;
    if (!current?.credentialRef || current.profileCode !== ownerCode) return null;
    return { id: current.credentialRef,
      current: () => friends.session?.credentialRef === current.credentialRef && friends.session.profileCode === current.profileCode };
  };
  const activePortraitPublications = new Set();
  function publishWorkspacePortraits(sourceId, agents, missingIDs, ownerCode) {
    const account = friends.session;
    const key = JSON.stringify([account?.credentialRef, sourceId]);
    if (!account || account.profileCode !== ownerCode || activePortraitPublications.has(key)) return;
    const missing = new Set(Array.isArray(missingIDs) ? missingIDs : []);
    const photos = agents.filter(agent => agent.appearance?.photo && missing.has(agent.id));
    if (!photos.length) return;
    activePortraitPublications.add(key);
    void (async () => {
      for (const agent of photos) {
        if (shuttingDown || switchPrepared || friends.session?.credentialRef !== account.credentialRef) return;
        const revision = agent.appearance.photo;
        const contact = store.get('contact', agent.id);
        if (!contact) continue;
        const info = messenger.publicContact(contact);
        if (sharedAppearance(info).photo !== revision) continue;
        const portraitPng = await prepareContactPortrait(contactPhoto(info));
        if (!portraitPng || shuttingDown || switchPrepared || friends.session?.credentialRef !== account.credentialRef) continue;
        try {
          await friends.act({ action: 'mobile-source-photo-publish', actorCode: ownerCode, sourceId, agentId: agent.id,
            revision, portraitPng });
        } catch {
          // The next directory publication retries photos the service has not accepted.
        }
      }
    })().catch(() => {}).finally(() => activePortraitPublications.delete(key));
  }

  function makeMobileCompanion(config, accountWorkspace) {
    const { ownerCode } = config ?? accountWorkspace;
    const captureSession = () => captureCompanionSession(ownerCode);
    return createMobileCompanion({
      config, accountWorkspace, store, messenger, decisions, chatTools, prepareContactPortrait,
      mcp: config && {
        catalog: readToolPresets,
        oauth: mcpOAuth,
        async connect(presetId, token, check, revalidate) {
          const preset = presetConnection(presetId, presets);
          if (preset.auth === 'oauth') throw new APIError(400, 'preset_requires_oauth', t('servercore.connection.browserAuthRequired'));
          const credential = validateBearerToken(token);
          if (preset.auth === 'token' && !credential) throw new APIError(401, 'integration_auth_required', t('servercore.connection.tokenRequired'));
          if (preset.auth !== 'token' && credential) invalid(t('servercore.connection.tokenNotNeeded'));
          await saveConnection({ ...preset, ...(credential && { token: credential }) }, { verifyTools: true, presetId, check, revalidate });
          return { presets: readToolPresets() };
        },
      },
      verifyOwner: config && ((proof, owner, sourceId) => verifyCompanionOwner(friends, proof, owner, config.publicOrigin, sourceId)),
      onPairingPrompt: config ? options.onMobilePairingPrompt : undefined,
      appendMessage: appendChatMessage, executionProjects,
      refreshAgents: async () => { const detected = await localAgents(); if (!switchPrepared && !shuttingDown) messenger.sync(detected, { project: false }); },
      onThreadChanged: (threadId, send) => { notify({ threadId }); if (send) worker.kick(); },
      afterDecision: () => { void providerApprovals.tick(); },
      guardRequest: () => {
        if (switchPrepared || shuttingDown) throw new APIError(409, 'workspace_switching', t('servercore.workspace.switching'));
      },
      beginMutation: () => { activeMutations++; return () => { activeMutations--; }; },
      canPublishCatalog: () => friends.session?.profileCode === ownerCode,
      async publishCatalog(catalog, ownerCode) {
        const result = await friends.actForProfile(state => ({
          action: 'mobile-source-publish', ...catalog,
          agents: state.avatarAppearances === true ? catalog.agents : catalog.agents.map(({ appearance, ...agent }) => agent),
        }), ownerCode);
        publishWorkspacePortraits(catalog.sourceId, catalog.agents, result?.missingPhotoAgentIds, ownerCode);
        return result;
      },
      publishDesktop: options.workspaceDiscovery ? (batch, actorCode) =>
        friends.act({ action: 'desktop-directory-publish', actorCode, ...batch }) : undefined,
      publishThreadIndex: (index, ownerCode) => friends.actForProfile({ action: 'mobile-source-thread-index', actorCode: ownerCode, ...index }, ownerCode),
      publishHistory: (batch, actorCode) => friends.act({ action: 'owned-history-append', actorCode, ...batch }),
      onThreadIndexChanged: () => notify({ workspaceIndexChanged: true }),
      ownedWorkspaceRelay: {
        captureSession,
        send: (input, signal) => friends.act({ ...input, actorCode: ownerCode }, signal),
      },
      activityRelay: config && {
        captureSession,
        send(input, session) {
          if (!session.current()) throw new APIError(409, 'friend_login_changed', t('servercore.friends.loginChanged'));
          return friends.liveActivity({ ...input, actorCode: ownerCode });
        },
      },
      publishNotice: (notice, ownerCode) => {
        if (friends.session?.profileCode !== ownerCode) throw new APIError(409, 'friend_login_changed', t('servercore.friends.loginChanged'));
        return friends.act({ action: 'mobile-push-event', ...notice });
      },
      groupSharing: friendsAgentHost,
      sharing: {
        create: (input, authorizeSource) => agentCardHost.create(input, authorizeSource),
        async list() {
          try { return await friends.act({ action: 'card-list', management: true }); }
          catch (error) {
            if (!(error instanceof APIError) || error.code !== 'invalid_input') throw error;
            return friends.act({ action: 'card-list' });
          }
        },
        inbox: () => friends.act({ action: 'card-inbox' }),
        async renew(input, mobileSource) {
          const result = await friends.act({ action: 'card-renew', ...input, mobileSource });
          notify({ agentCardInbox: true });
          return result;
        },
        async revoke(cardId, localAgentId, mobileSource) {
          await friends.act({ action: 'card-revoke', cardId, localAgentId, ...(mobileSource && { mobileSource }) });
          agentCardHost.kick();
          notify({ agentCardInbox: true });
        },
        async decide(input, mobileSource) {
          await friends.act({ action: 'card-decide', ...input, ...(mobileSource && { mobileSource }) });
          agentCardHost.kick();
          notify({ agentCardInbox: true });
        },
      },
    });
  }
  function startAccountWorkspace(ownerCode, sourceName, supported, failureDetails) {
    if (mobileCompanion || mobileStatus !== 'disabled') return;
    const key = 'account-owned-workspace';
    const prior = store.get('setting', key);
    if (prior && (prior.ownerCode !== ownerCode || prior.origin !== friends.origin)) return;
    // Fresh desktop workspaces contain only the generated welcome. Existing
    // local data requires a separate migration decision bound to this owner and origin.
    const guideId = store.get('setting', 'workspace-guide')?.threadId;
    const fresh = !prior && supported && options.accountIM === true && store.list('thread').every(thread =>
      !thread.kind || thread.id === guideId && thread.messages.length === 1 && thread.messages[0].role === 'assistant');
    const workspace = prior ?? store.put('setting', { id: key, sourceId: randomUUID(), ownerCode, origin: friends.origin,
      ...(fresh && { accountIM: true, syncHistory: true }) });
    mobileCompanion = makeMobileCompanion(null, { sourceId: workspace.sourceId, sourceName, ownerCode, failureDetails,
      accountIM: supported && workspace.accountIM === true,
      syncHistory: workspace.syncHistory === true && (!workspace.accountIM || supported) });
    void mobileCompanion.listen();
  }
  try {
    mobileCompanion = mobileConfig ? makeMobileCompanion(mobileConfig) : null;
  } catch { mobileStatus = 'invalid_configuration'; }
  executionProjects.ownerScope = () => {
    const source = mobileCompanion?.ownedSourceId();
    return source && friends.session?.profileCode ? JSON.stringify([friends.origin, friends.session.profileCode, source]) : undefined;
  };
  const configuredMobileCompanion = mobileCompanion;
  const ownedWorkspaceActions = new Set([
    'owned-agent-sources', 'owned-agent-thread-index', 'owned-history-read', 'owned-workspace-submit', 'owned-workspace-result',
    'owned-workspace-send-enqueue', 'owned-workspace-send-status', 'owned-workspace-send-cancel',
  ]);
  const server = http.createServer((request, response) => withRequestLocale(request.headers, async () => {
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(request.method) && request.url !== '/api/friends/watch';
    if (mutating) activeMutations++;
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      if (switchPrepared && mutating) throw new APIError(409, 'workspace_switching', t('servercore.workspace.switching'));
      const boundPort = server.address()?.port || port;
      const allowedHosts = new Set([`127.0.0.1:${boundPort}`, `localhost:${boundPort}`, `[::1]:${boundPort}`]);
      if (!allowedHosts.has(request.headers.host)) throw new APIError(403, 'forbidden_host', t('servercore.request.localOnly'));
      const origin = request.headers.origin;
      if (origin && ![`http://127.0.0.1:${boundPort}`, `http://localhost:${boundPort}`, `http://[::1]:${boundPort}`, 'http://127.0.0.1:18741', 'http://localhost:18741'].includes(origin)) {
        throw new APIError(403, 'forbidden_origin', t('servercore.request.originForbidden'));
      }
      if (request.headers['sec-fetch-site'] === 'cross-site') throw new APIError(403, 'forbidden_origin', t('servercore.request.crossSiteForbidden'));
      const url = new URL(request.url, `http://${request.headers.host}`);
      const path = url.pathname;
      const threadRoute = path.match(/^\/api\/(?:threads|chats)\/([^/]+)(?:\/|$)/);
      if (threadRoute && store.get('thread', threadRoute[1])?.purpose === matrixOwnAgentPurpose) throw new APIError(404, 'not_found', t('servercore.request.recordNotFound'));
      const method = request.method;
      let match;
      if (path === '/api/local-first/state' && method === 'GET') {
        return json(response, 200, localFirst.readState(friends));
      }
      if (path.startsWith('/api/local-first/')) {
        const activeIdentity = () => {
          const active = localFirst.activeAccount(friends);
          if (!active) throw new APIError(401, 'friend_login_required', t('servercore.friends.loginRequired'));
          return active;
        };
        const requireActive = body => {
          const active = activeIdentity();
          if (body.actorCode !== active.actorCode || body.origin !== active.origin) throw new APIError(409, 'friend_login_changed', t('contactprefs.prefs.loginChanged'));
          return active;
        };
        const invalidLocal = error => {
          if (error instanceof APIError) throw error;
          throw new APIError(400, 'bad_request', error instanceof Error ? error.message : 'Local-first request failed');
        };
        if (path === '/api/local-first/snapshot' && method === 'POST') {
          const body = await readJSON(request, 8_500_000);
          const active = requireActive(body);
          try {
            const result = localFirst.saveSnapshot({ origin: active.origin, actorCode: active.actorCode, state: body.state, serviceId: body.serviceId, revision: body.revision });
            return json(response, 200, result);
          } catch (error) { invalidLocal(error); }
        }
        if (path === '/api/local-first/intent' && method === 'POST') {
          const body = await readJSON(request);
          const active = requireActive(body);
          try {
            const intent = localFirst.enqueueIntent(active.scope, body);
            const account = localFirst.readAccount(active.scope);
            return json(response, 200, { intent, overlay: account?.overlay, intents: account?.intents ?? [] });
          } catch (error) { invalidLocal(error); }
        }
        if (path === '/api/local-first/intent-next' && method === 'POST') {
          const body = await readJSON(request);
          const active = requireActive(body);
          try { return json(response, 200, { intent: localFirst.claimNext(active.scope, body.owner, body.leaseMs) }); }
          catch (error) { invalidLocal(error); }
        }
        if (path === '/api/local-first/intent-resolve' && method === 'POST') {
          const body = await readJSON(request);
          const active = requireActive(body);
          try {
            const account = localFirst.resolveIntent(active.scope, body.id, { state: body.state, error: body.error });
            return json(response, 200, { overlay: account?.overlay, intents: account?.intents ?? [] });
          } catch (error) { invalidLocal(error); }
        }
        if (path === '/api/local-first/intent-requeue' && method === 'POST') {
          const body = await readJSON(request);
          const active = requireActive(body);
          try {
            const account = localFirst.requeueIntent(active.scope, body.id);
            return json(response, 200, { overlay: account?.overlay, intents: account?.intents ?? [] });
          } catch (error) { invalidLocal(error); }
        }
        if (path === '/api/local-first/ui' && method === 'POST') {
          const body = await readJSON(request);
          try {
            const active = localFirst.activeAccount(friends);
            if (body.accountScoped === true && !active) throw new APIError(401, 'friend_login_required', t('servercore.friends.loginRequired'));
            const scope = active && body.accountScoped !== false ? active.scope : 'device';
            return json(response, 200, { ui: localFirst.saveUi(scope, body.ui) });
          } catch (error) { invalidLocal(error); }
        }
        if (path === '/api/local-first/draft' && method === 'POST') {
          const body = await readJSON(request);
          const active = requireActive(body);
          try { return json(response, 200, { draft: localFirst.saveDraft(active.scope, body.key, body.draft) }); }
          catch (error) { invalidLocal(error); }
        }
        if (path === '/api/local-first/cache' && method === 'POST') {
          const body = await readJSON(request, 4_500_000);
          try { localFirst.saveCache(body.kind, body.value); return json(response, 200, { ok: true }); }
          catch (error) { invalidLocal(error); }
        }
        if (path === '/api/local-first/conversation' && method === 'POST') {
          const body = await readJSON(request);
          const active = requireActive(body);
          try {
            if (body.action === 'get') return json(response, 200, { conversation: localFirst.readConversation(active.scope, body.key) });
            if (body.action === 'save') return json(response, 200, localFirst.saveConversation(active.scope, body.key, body.value));
            if (body.action === 'clear') return json(response, 200, localFirst.clearConversation(active.scope, body.key));
            if (body.action === 'clear-all') return json(response, 200, localFirst.clearConversations(active.scope));
            throw new Error('invalid_conversation_action');
          } catch (error) { invalidLocal(error); }
        }
        throw new APIError(404, 'not_found', t('servercore.request.recordNotFound'));
      }
      if (path === '/api/friends') {
        if (method === 'GET') {
          const state = await friends.state();
          const localOwnedWorkspaceId = state.auth?.signedIn && state.profile?.code === friends.session?.profileCode ? mobileCompanion?.ownedSourceId() : undefined;
          const localHistorySync = localOwnedWorkspaceId && !configuredMobileCompanion && state.ownedHistoryProtocol === 1 ? mobileCompanion.historySync() : undefined;
          return json(response, 200, localFriendState({ ...state, localOwnedWorkspaceId, localHistorySync, localAccountIM: Boolean(localOwnedWorkspaceId && mobileCompanion.accountIM()),
            accountSyncFailed: !!localOwnedWorkspaceId && mobileCompanion.accountSyncFailed() }));
        }
        if (method === 'POST') {
          const { expectedProfileCode, ...body } = await readJSON(request);
          if (body.action === 'local-history-sync') {
            const workspace = store.get('setting', 'account-owned-workspace');
            if (!workspace || configuredMobileCompanion || !mobileCompanion || typeof body.enabled !== 'boolean' ||
                expectedProfileCode !== workspace.ownerCode || workspace.ownerCode !== friends.session?.profileCode ||
                body.sourceId !== workspace.sourceId || mobileCompanion.ownedSourceId() !== workspace.sourceId ||
                workspace.origin !== friends.origin || body.origin !== workspace.origin) invalid(t('servercore.friends.workspaceRequest'));
            const accountIM = body.enabled && body.accountIM === true;
            if (accountIM) {
              const current = await friends.state();
              if (current.accountIMProtocol !== 1 || current.profile?.code !== workspace.ownerCode ||
                  mobileCompanion?.ownedSourceId() !== workspace.sourceId) invalid(t('servercore.friends.workspaceRequest'));
            }
            store.put('setting', { ...workspace, syncHistory: body.enabled, accountIM });
            mobileCompanion.setHistorySync(body.enabled, accountIM);
            return json(response, 200, { enabled: body.enabled });
          }
          if (body.action === 'local-scout-retry') {
            const local = expectedProfileCode && expectedProfileCode === friends.session?.profileCode &&
              body.actorCode === expectedProfileCode && mobileCompanion?.localScoutRun(body.actorCode, body.outgoingClientId, body.runId);
            if (!local || typeof body.clientId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.clientId)) {
              throw new APIError(409, 'owned_workspace_retry_unavailable', t('servererrors.ownedWorkspaceRetryUnavailable'));
            }
            local.retry(body.clientId);
            return json(response, 200, { accepted: true });
          }
          if (ownedWorkspaceActions.has(body.action)) {
            if (expectedProfileCode !== undefined && body.actorCode !== expectedProfileCode) invalid(t('servercore.friends.workspaceRequest'));
            const result = await friends.act(body);
            if (body.action === 'owned-history-read' && body.sourceId === 'pile-in-account' &&
                body.actorCode === friends.session?.profileCode && result?.thread?.id === 'scout') {
              for (const message of result.thread.messages ?? []) {
                delete message.localRetry;
                if (!message.replyRetryRunId) continue;
                const local = mobileCompanion?.localScoutRun(body.actorCode, message.outgoingClientId, message.replyRetryRunId);
                if (local) {
                  message.localRetry = true;
                  if (local.failureCode) message.failureCode = local.failureCode;
                }
              }
            }
            return json(response, 200, result);
          }
          if (body.action === 'set-local-profile-agent' || body.action === 'hide-published-profile-agent') {
            if (!friends.session) throw new APIError(401, 'friend_login_required', t('servercore.friends.loginRequired'));
            if (expectedProfileCode === undefined && body.profileCode !== friends.session.profileCode) throw new APIError(409, 'friend_state_changed', t('servercore.friends.stateChanged'));
            const act = input => expectedProfileCode === undefined
              ? friends.act(input) : friends.actForProfile(input, expectedProfileCode);
            if (expectedProfileCode !== undefined && typeof expectedProfileCode !== 'string') invalid(t('servercore.friends.cardSettings'));
            if (body.action === 'hide-published-profile-agent') {
              if (Object.keys(body).some(key => !['action', 'agentId', 'profileCode'].includes(key))) invalid(t('servercore.friends.cardSettings'));
              const result = await act({ action: 'profile-agent-visibility', agentId: body.agentId, visible: false });
              return json(response, 200, localFriendState(result));
            }
            if (Object.keys(body).some(key => !['action', 'contactId', 'visible', 'profileCode'].includes(key)) ||
                typeof body.contactId !== 'string' || typeof body.visible !== 'boolean') invalid(t('servercore.friends.cardSettings'));
            const contact = store.require('contact', body.contactId);
            if (!canPublishFriendCard(contact)) invalid(t('servercore.friends.ownAgentOnly'));
            const setting = store.get('setting', friendCardSetting) ||
              store.put('setting', { id: friendCardSetting, source: id('profile') });
            const result = await act({
              action: 'profile-agent-visibility', agentId: friendCardId(setting.source, contact.id), visible: body.visible,
              ...(body.visible && { name: contact.name }),
            });
            return json(response, 200, localFriendState(result));
          }
          if (body.action === 'profile-agent-visibility') invalid(t('servercore.friends.visibilityFromLocal'));
          if (expectedProfileCode !== undefined && (typeof expectedProfileCode !== 'string' ||
              !isProfileScopedRequest(body.action, body.decision))) invalid(t('servercore.friends.accountRequest'));

          if (['desktop-directory-publish', 'watch', 'group-agent-add', 'group-agent-remove', 'group-agent-appearance', 'group-work', 'group-claim', 'group-finish', 'group-reply-status', 'group-dining-search', 'group-share-excerpt'].includes(body.action)) invalid(t('servercore.friends.groupLocalAuthorization'));
          if (body.action === 'group-answer' && body.decision === 'leave') friendsAgentHost.leaveGroup(body.groupId);
          const readsContactShares = body.action === 'card-owned-shares' && typeof body.recipientCode === 'string';
          if (String(body.action).startsWith('card-') && !readsContactShares && !localAgentCardActions.has(body.action)) invalid(t('servercore.friends.cardOnlyAction'));
          const result = body.action === 'card-create' ? await agentCardHost.create(body) : expectedProfileCode === undefined ? await friends.act(body) : await friends.actForProfile(body, expectedProfileCode);
          if (['card-decide', 'card-revoke'].includes(body.action)) {
            agentCardHost.kick();
            notify({ agentCardInbox: true });
          }
          if (body.action === 'card-renew') notify({ agentCardInbox: true });
          return json(response, 200, localFriendState(result));
        }
      }
      if (path === directImagePath && !url.search && method === 'POST') {
        const closed = new AbortController();
        response.once('close', () => closed.abort());
        const body = await readJSON(request, directImageBodyLimit);
        const result = await friends.directImage(body, AbortSignal.any([closed.signal, friendWatch.signal]));
        if (!response.destroyed) return json(response, 200, result);
        return;
      }
      if (path === '/api/friends/watch' && method === 'POST') {
        const body = await readJSON(request);
        if (Object.keys(body).some(key => key !== 'revision')) invalid(t('servercore.friends.watchRequest'));
        const closed = new AbortController();
        response.once('close', () => closed.abort());
        const state = await friends.act({ action: 'watch', revision: body.revision }, AbortSignal.any([closed.signal, friendWatch.signal]));
        if (!response.destroyed) return json(response, 200, state);
        return;
      }
      if (path === '/api/friends/group-codex' && method === 'POST') {
        return json(response, 200, await friendsAgentHost.act(await readJSON(request)));
      }
      if (path === '/api/play-network') {
        if (method === 'GET') return json(response, 200, playNetwork.status());
        if (method === 'POST') {
          const body = await readJSON(request);
          if (Object.keys(body).some(k => k !== 'action') || !['start', 'stop'].includes(body.action)) invalid(t('servercore.group.inviteToggle'));
          if (body.action === 'stop') await playNetwork.stop();
          else void playNetwork.start().catch(() => {});
          return json(response, 202, playNetwork.status());
        }
      }
      if ((match = path.match(/^\/api\/chats\/([A-Za-z0-9_-]+)\/artifacts$/))) {
        if (method === 'GET') return json(response, 200, { artifacts: playrooms.artifacts.list(match[1], 'self') });
        if (method === 'POST') {
          const { action, ...body } = await readJSON(request);
          const result = action === 'create' ? playrooms.artifacts.create(match[1], 'self', body) : action === 'edit' ? playrooms.artifacts.editNote(match[1], 'self', body) : action === 'act' ? playrooms.artifacts.act(match[1], 'self', body) : invalid(t('servercore.group.artifactAction'));
          return json(response, 200, result);
        }
      }
      if (path === '/api/group-rules') {
        if (method === 'GET') return json(response, 200, creation.options.groupTools.rules());
        if (method === 'POST') { const result = creation.options.groupTools.saveRules(await readJSON(request)); notify(); return json(response, 200, result); }
      }
      if ((match = path.match(/^\/api\/chats\/([A-Za-z0-9_-]+)\/sharing$/))) {
        if (method === 'GET') return json(response, 200, playrooms.info(match[1]));
        if (method === 'POST') {
          const { action, ...body } = await readJSON(request);
          const result = action === 'acknowledge-run' ? playrooms.acknowledgeRun(match[1], body) : action === 'prepare' ? playrooms.prepare(match[1], body) : action === 'publish' ? playrooms.publish(match[1], body) : action === 'close' || action === 'remove' ? playrooms.action(playrooms.info(match[1]).id, 'self', { ...body, type: action }) : invalid(t('servercore.group.sharingAction'));
          notify({ threadId: match[1] }); return json(response, 200, result);
        }
      }
      if (method === 'GET' && path === '/api/playrooms') return json(response, 200, { rooms: playrooms.list() });
      if (method === 'POST' && path === '/api/playrooms') {
        const body = await readJSON(request), replay = store.replay('play:create', body.clientId, body);
        if (replay.found) return json(response, 201, playrooms.owner(replay.value.id));
        const detected = await localAgents(); messenger.sync(detected, { project: false });
        const contact = store.require('contact', body.contactId), agent = detected.agents.find(a => a.id === contact.binding?.localAgentId);
        if (!options.playExecute && !agent?.installed) throw new APIError(409, 'agent_unavailable', t('servercore.group.localAgentRequired'));
        let executionSnapshot;
        if (agent?.profile) { try { executionSnapshot = resolveExecution(agent.profile, contact.configuration || {}); } catch (error) { throw new APIError(409, 'configuration_required', error.message); } }
        if (!options.playExecute && contact.binding?.localAgentId === 'codex' && (executionSnapshot?.provider !== 'openai' || agent?.profile?.guestCompatible === false)) throw new APIError(409, 'guest_configuration_unsupported', t('servercore.group.guestConfiguration'));
        return json(response, 201, playrooms.create(body, { ...contact, executionSnapshot }));
      }
      if ((match = path.match(/^\/api\/playrooms\/(pr_[A-Za-z0-9_-]+)(?:\/(invite|actions))?$/))) {
        if (method === 'GET' && !match[2]) return json(response, 200, playrooms.owner(match[1]));
        if (method === 'POST' && match[2] === 'actions') return json(response, 200, playrooms.action(match[1], 'self', await readJSON(request)));
        if (method === 'POST' && match[2] === 'invite') {
          const body = await readJSON(request); if (Object.keys(body).length) invalid(t('servercore.group.inviteFields'));
          await playrooms.listen();
          response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); response.end(JSON.stringify(playrooms.invitation(match[1]))); return;
        }
      }
      const materialResult = await materialAPI.route(method, path, () => readJSON(request, 8192));
      if (materialResult !== undefined) return json(response, 200, materialResult);
      const artifactResult = await artifactAPI.route(method, path, () => readJSON(request));
      if (artifactResult !== undefined) return json(response, 200, artifactResult);
      if (method === 'GET' && path === '/api/workspace/status') {
        await localRegistration.reconcile();
        return json(response, 200, { mobileCompanion: mobileStatus, blockingRuns: workspaceBlockers() });
      }
      if (method === 'POST' && path === '/api/workspace/onboarding') {
        const body = await readJSON(request);
        if (Object.keys(body).some(key => !['action', 'name', 'clientId'].includes(key)) || !['complete', 'restart'].includes(body.action)) invalid(t('servercore.workspace.onboardingAction'));
        const name = body.action === 'complete' ? textValue(body.name, t('servercore.validation.nameField'), 80) : null;
        const result = store.idempotent('workspace:onboarding', body.clientId, body, () => {
          if (name) {
            const owner = store.require('contact', 'self');
            store.put('contact', { ...owner, name, version: owner.version + 1, updatedAt: now() });
          }
          return store.put('setting', { id: 'workspace-onboarding', completed: body.action === 'complete', updatedAt: now() });
        });
        notify(); return json(response, 200, result);
      }
      if (method === 'GET' && path === '/api/health') return json(response, 200, { ok: true, service: 'agentstudio-personal', durableQueue: true, build });
      if (method === 'GET' && path === '/api/im/settings') return json(response, 200, messenger.settings());
      if (method === 'POST' && path === '/api/im/settings') {
        const body = await readJSON(request);
        const result = store.idempotent('im:settings', body.clientId, body, () => messenger.saveSettings(body));
        notify(); return json(response, 200, result);
      }
      if (method === 'POST' && (match = path.match(/^\/api\/threads\/([A-Za-z0-9_-]+)\/reactions$/))) {
        const body = await readJSON(request);
        const result = store.idempotent(`reaction:${match[1]}`, body.clientId, body, () => messenger.react(match[1], body));
        notify({ threadId: match[1] }); return json(response, 200, result);
      }
      if (method === 'POST' && (match = path.match(/^\/api\/threads\/([A-Za-z0-9_-]+)\/pins$/))) {
        const body = await readJSON(request);
        if (Object.keys(body).some(key => !['messageId', 'pinned', 'clientId'].includes(key))) invalid(t('servercore.message.pinFields'));
        const result = store.idempotent(`message-pin:${match[1]}`, body.clientId, body, () => messenger.pinMessage(match[1], body));
        notify({ threadId: match[1] }); return json(response, 200, result);
      }
      if (method === 'GET' && path === '/api/sharing') { messenger.sync(await localAgents(), { project: false }); return json(response, 200, sharing.status()); }
      if (method === 'POST' && path === '/api/sharing') return json(response, 200, await sharing.save(await readJSON(request)));
      if (method === 'POST' && path === '/api/sharing/invite') {
        const body = await readJSON(request);
        // Explicit, trusted local reveal: ordinary responses always redact secrets.
        const invitation = sharing.invitation(body);
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify(invitation)); return;
      }
      if (request.url === '/api/contact-labels') {
        if (method === 'GET') return json(response, 200, readContactLabels(store));
        if (method === 'POST') {
          const { state, changed } = changeContactLabels(store, await readJSON(request));
          if (changed) notify();
          return json(response, 200, state);
        }
      }
      if (path === '/api/web-settings') {
        if (method === 'GET') return json(response, 200, webSettingsView(store));
        if (method === 'POST') {
          const controller = new AbortController();
          response.once('close', () => controller.abort());
          const result = await saveWebSettings(store, await readJSON(request, 16384), controller.signal);
          notify(); worker.kick();
          return json(response, 200, result);
        }
      }
      if (method === 'POST' && path === '/api/model-profiles/discover') {
        const controller = new AbortController();
        response.once('close', () => controller.abort());
        return json(response, 200, await discoverModels(store, await readJSON(request), controller.signal));
      }
      if (path === '/api/model-profiles') {
        if (method === 'GET') return json(response, 200, { profiles: modelProfiles(store), endpoints: modelEndpoints });
        if (method === 'POST') {
          const controller = new AbortController();
          response.once('close', () => controller.abort());
          const input = await readJSON(request);
          const result = await createModelProfile(store, input, controller.signal);
          notify();
          return json(response, 201, result);
        }
      }
      if (method === 'DELETE' && (match = path.match(/^\/api\/model-profiles\/([a-zA-Z0-9_-]+)$/))) {
        deleteModelProfile(store, match[1]);
        notify();
        return json(response, 200, { removed: true });
      }
      if (method === 'GET' && path === '/api/contacts') {
        const contacts = messenger.sync(registry?.started ? { agents: [], connectionsOnly: true } : await localAgents());
        return json(response, 200, { contacts, ...(registry?.started && { inventoryRevision: registry.checkedAt }) });
      }
      if (method === 'GET' && (match = path.match(/^\/api\/contacts\/([A-Za-z0-9_-]+)\/workspace\/soul$/))) {
        return json(response, 200, { file: messenger.workspaces.readSoul(match[1]) });
      }
      if (method === 'POST' && (match = path.match(/^\/api\/contacts\/([A-Za-z0-9_-]+)\/workspace\/share-excerpt$/))) {
        return json(response, 200, await messenger.workspaces.shareExcerpt(match[1], await readJSON(request), friends));
      }
      if ((match = path.match(/^\/api\/contacts\/([A-Za-z0-9_-]+)\/workspace$/))) {
        const contactId = match[1];
        if (method === 'GET') return json(response, 200, messenger.workspaces.get(contactId));
        if (method === 'POST') {
          const body = await readJSON(request);
          if (Object.keys(body).some(key => !['clientId', 'path', 'text', 'expectedRevision'].includes(key))) invalid(t('servercore.workspace.editFields'));
          const result = store.idempotent(`contacts:${contactId}:workspace`, body.clientId, body, () => messenger.workspaces.save(contactId, body));
          notify({ contactId }); return json(response, 200, result);
        }
      }
      if (method === 'GET' && (match = path.match(/^\/api\/contacts\/([A-Za-z0-9_-]+)\/workspace\/proposals$/))) {
        return json(response, 200, { proposals: messenger.workspaces.proposals(match[1]) });
      }
      if (method === 'GET' && (match = path.match(/^\/api\/contacts\/([A-Za-z0-9_-]+)\/workspace\/index$/))) {
        return json(response, 200, { files: messenger.workspaces.index(match[1]) });
      }
      if ((match = path.match(/^\/api\/contacts\/([A-Za-z0-9_-]+)\/workspace\/(lifecycle|bootstrap|heartbeat)$/))) {
        const [, contactId, action] = match;
        if (method === 'GET' && action === 'lifecycle') return json(response, 200, messenger.workspaces.lifecycle(contactId));
        if (method === 'POST' && action !== 'lifecycle') {
          const body = await readJSON(request), fields = action === 'bootstrap' ? ['clientId'] : ['clientId', 'version', 'enabled', 'intervalMinutes'];
          if (Object.keys(body).some(key => !fields.includes(key))) invalid(t('servercore.workspace.scheduleFields'));
          const route = `contacts:${contactId}:workspace:${action}`, status = action === 'bootstrap' ? 202 : 200;
          const replay = store.replay(route, body.clientId, body);
          if (replay.found) return json(response, status, replay.value);
          let identity;
          if ((action === 'bootstrap' && !store.get('agent_workspace_bootstrap', contactId)) || (action === 'heartbeat' && body.enabled === true)) {
            messenger.sync(await localAgents(), { project: false });
            identity = await messenger.workspaces.lifecycleIdentity(contactId);
          }
          const result = store.idempotent(route, body.clientId, body, () => {
            if (action === 'bootstrap') return messenger.workspaces.bootstrap(contactId, (agentId, trigger) => messenger.appendWorkspaceRun(agentId, trigger, input => validateInput(store, input)), identity);
            messenger.workspaces.configureHeartbeat(contactId, body, scheduler.clock(), identity);
            return messenger.workspaces.lifecycle(contactId);
          });
          notify({ contactId }); worker.kick(); return json(response, status, result);
        }
      }
      if (method === 'POST' && (match = path.match(/^\/api\/contacts\/([A-Za-z0-9_-]+)\/workspace\/proposals\/([a-f0-9]{64})$/))) {
        const [, contactId, proposalId] = match, body = await readJSON(request);
        if (Object.keys(body).some(key => !['clientId', 'choice', 'version'].includes(key))) invalid(t('servercore.workspace.proposalFields'));
        const result = store.idempotent(`contacts:${contactId}:workspace:proposals:${proposalId}`, body.clientId, body, () => messenger.workspaces.decide(contactId, proposalId, body));
        notify({ contactId }); return json(response, 200, result);
      }
      if (method === 'GET' && (match = path.match(/^\/api\/contacts\/([A-Za-z0-9_-]+)\/usage$/))) {
        const contact = messenger.publicContact(store.require('contact', match[1]));
        const expectedBinding = codexQuotaBinding();
        if (!contact.localCodexAccount?.historyAvailable || !expectedBinding || contact.availability !== 'ready') {
          throw new APIError(404, 'agent_usage_unavailable', t('servercore.agent.usageUnavailable'));
        }
        if (!usageRequests.has(expectedBinding)) {
          const pending = readLocalCodexUsage({ deps: localAgentDeps, runtime: contact.profile?.runtime, expectedBinding })
            .finally(() => usageRequests.delete(expectedBinding));
          usageRequests.set(expectedBinding, pending);
        }
        const usage = await usageRequests.get(expectedBinding);
        const current = messenger.publicContact(store.require('contact', match[1]));
        if (!usage || !current.localCodexAccount?.historyAvailable || codexQuotaBinding() !== expectedBinding) {
          throw new APIError(409, 'agent_usage_unavailable', t('servercore.agent.usageRefresh'));
        }
        return json(response, 200, usage);
      }
      if (method === 'POST' && (match = path.match(/^\/api\/contacts\/([A-Za-z0-9_-]+)\/info$/))) {
        const body = await readJSON(request), contactId = match[1];
        if (Object.keys(body).length) invalid(t('servercore.agent.infoFields'));
        if (!agentInfoRequests.has(contactId)) agentInfoRequests.set(contactId, (async () => {
          const contact = store.require('contact', contactId);
          const connection = contact.binding?.type === 'connection' ? store.get('connection', contact.binding.connectionId) : null;
          if (contact.binding?.type === 'local' || connection?.type === 'mcp' && contact.chatBackend?.type === 'local') messenger.sync(await localAgents(true, true,
            [contact.binding?.localAgentId || contact.chatBackend?.localAgentId]), { project: false });
          else if (connection?.node) await remoteNodes.check(connection.node.id);
          else if (connection?.type === 'a2a' && !nativeSource(store, connection)) {
            const card = await inspectAgentCard(connection.agentCardURL || connection.url, { token: store.vault.authorization(connection).Authorization?.slice(7), ...(options.integrationFetch ? { fetch: options.integrationFetch } : {}) });
            if (!card || card.discovery.extendedUnavailable || card.url !== connection.url || (connection.a2aTransport && !sameA2ABinding(connection.a2aTransport, card.a2aTransport))) {
              throw new APIError(502, 'agent_info_unavailable', t('servercore.connection.infoUnavailable'));
            }
            // Never revive a removed/replaced connection after network I/O.
            const latest = store.get('connection', connection.id);
            if (!latest || latest.credentialRef !== connection.credentialRef) throw new APIError(409, 'connection_changed', t('servercore.connection.changed'));
            store.put('connection', { ...latest, agentInfo: card.agentInfo, a2aCard: card.a2aCard, avatarDataUrl: card.avatarDataUrl, checkedAt: card.discovery.checkedAt });
          }
          return messenger.publicContact(store.require('contact', contactId));
        })());
        try { return json(response, 200, await agentInfoRequests.get(contactId)); }
        finally { agentInfoRequests.delete(contactId); notify(); }
      }
      if (path === '/api/working-directories' && (method === 'GET' || method === 'POST')) {
        if (method === 'POST') {
          const body = await readJSON(request);
          store.idempotent(path, body.clientId, body, () => executionProjects.manage(body));
          notify();
        }
        return json(response, 200, await executionProjects.catalog());
      }
      if ((method === 'GET' || method === 'POST') &&
          (match = path.match(/^\/api\/(contacts|threads)\/([A-Za-z0-9_-]+)\/working-directory$/))) {
        const [, scope, id] = match;
        if (method === 'GET') return json(response, 200, await executionProjects.describe(scope, id));
        const body = await readJSON(request);
        if (!Object.hasOwn(body, 'selection') || Object.keys(body).some(key => !['selection', 'clientId'].includes(key))) {
          invalid(t('servercore.workspace.projectSelection'));
        }
        store.idempotent(path, body.clientId, body, () => executionProjects.preference(scope, id, body));
        notify(scope === 'threads' ? { threadId: id } : {});
        return json(response, 200, await executionProjects.describe(scope, id));
      }
      if (method === 'GET' && path === '/api/roomie') return json(response, 200, roomie.snapshot(await localAgents()));
      if (method === 'POST' && ['/api/roomie/projects', '/api/roomie/links'].includes(path)) {
        const body = await readJSON(request), project = path.endsWith('/projects');
        if (Object.keys(body).some(k => !(project ? ['clientId', 'path'] : ['clientId', 'url', 'label']).includes(k))) invalid(t('servercore.workspace.resourceOptions'));
        const replay = store.replay(path, body.clientId, body); if (replay.found) return json(response, 200, replay.value);
        const resource = project ? await projects.add(body.path) : null;
        const result = store.idempotent(path, body.clientId, body, () => {
          roomie.ensure();
          if (project) { roomie.bindProject(resource.id); return resource; }
          const link = projects.addLink(body); roomie.save({ linkIds: [...new Set([...(roomie.settings().linkIds || []), link.id])] }); return link;
        });
        notify({ roomie: true }); return json(response, 200, result);
      }
      if (method === 'POST' && ['/api/roomie/messages', '/api/roomie/actions'].includes(path)) {
        const body = await readJSON(request), detected = await localAgents();
        messenger.sync(detected, { project: false });
        roomie.ensure();
        const selectedAgentId = body.agentId || store.get('contact', roomie.contactId)?.binding?.localAgentId;
        const targetJob = body.jobId ? store.get('roomie_job', body.jobId) : store.get('setting', 'roomie')?.currentJobId ? store.get('roomie_job', store.get('setting', 'roomie').currentJobId) : null;
        const identityAgent = ['add_role', 'create_group', 'apply_project'].includes(body.action) ? targetJob?.agentId : ['add_local', 'prepare'].includes(body.action) ? selectedAgentId : null;
        const bindingFingerprint = identityAgent ? await roomie.identity(identityAgent) : null;
        const allowed = path.endsWith('/messages') ? ['clientId', 'text', 'agentId', 'configuration'] : ['clientId', 'action', 'recommendationId', 'jobId', 'enabled', 'agentId', 'configuration'];
        if (Object.keys(body).some(k => !allowed.includes(k))) invalid(t('servercore.workspace.guideOptions'));
        const result = store.idempotent(path, body.clientId, body, () => path.endsWith('/messages') ? roomie.message(body, detected, input => validateInput(store, input))
          : body.action === 'add_local' ? roomie.start({ agentId: body.agentId, configuration: body.configuration, autoAdd: true }, detected, bindingFingerprint)
          : body.action === 'cancel' ? roomie.cancel(body.jobId) : roomie.action(body, detected, bindingFingerprint));
        if (body.action === 'cancel') { const job = store.require('roomie_job', body.jobId); const thread = store.require('thread', job.threadId); worker.cancel(thread.id, thread.runs[0].id); }
        notify({ roomie: true }); worker.kick(); return json(response, 200, result);
      }
      if (method === 'GET' && path === '/api/host/discovery') {
        const detected = await localAgents();
        return json(response, 200, collectHostDiscovery({ contacts: messenger.sync(detected), integrations: store.list('connection'), localAgents: detected }));
      }
      if ((match = path.match(/^\/api\/contacts\/([A-Za-z0-9_-]+)\/fork$/))) {
        const sourceId = match[1];
        if (method === 'GET') return json(response, 200, previewFork(messenger, sourceId));
        if (method === 'POST') {
          const body = await readJSON(request);
          const result = store.idempotent('fork:' + sourceId, body.clientId, body, () => forkAgent(messenger, sourceId, body));
          notify({ contactId: result.contactId });
          mobileCompanion?.publish();
          return json(response, 201, result);
        }
      }
      if (method === 'POST' && path === '/api/contacts/local') {
        const body = await readJSON(request);
        if (Object.keys(body).some(key => !['agentIds', 'clientId', 'cancel', 'recheck'].includes(key))
          || ['cancel', 'recheck'].some(key => key in body && typeof body[key] !== 'boolean')) invalid(t('servercore.workspace.quickAddFields'));
        const result = await localRegistration.request(body);
        return json(response, result.pending ? 202 : 200, result);
      }
      if ((match = path.match(/^\/api\/contacts\/([A-Za-z0-9_-]+)\/(control|run)$/))) {
        const contactId = match[1], action = match[2];
        messenger.sync(await localAgents(), { project: false });
        if (method === 'GET' && action === 'control') return json(response, 200, scheduler.catalog(contactId));
        if (method === 'POST') {
          const body = await readJSON(request);
          if (Object.keys(body).some(key => !(action === 'control' ? ['version', 'clientId', 'goal', 'scheduler', 'planId'] : ['version', 'clientId', 'planId', 'preview']).includes(key))) invalid(t('servercore.workspace.goalScheduleOptions'));
          const result = store.idempotent(`contacts:${contactId}:${action}`, body.clientId, body, () => action === 'control' ? scheduler.save(contactId, body) : scheduler.runNow(contactId, body));
          notify({ contactId }); worker.kick(); return json(response, action === 'run' ? 202 : 200, result);
        }
      }
      if (method === 'GET' && (match = path.match(/^\/api\/contacts\/([A-Za-z0-9_-]+)$/))) return json(response, 200, messenger.publicContact(store.require('contact', match[1])));
      if (method === 'POST' && (path === '/api/contacts' || (match = path.match(/^\/api\/contacts\/([A-Za-z0-9_-]+)$/)))) {
        const contactId = match?.[1], body = await readJSON(request);
        const result = store.idempotent(`contacts:${contactId || 'create'}`, body.clientId, body, () => messenger.saveContact(body, contactId));
        if (contactId && (body.federatedVisibility !== undefined || body.binding !== undefined || body.configuration !== undefined)) {
          try { federatedAgentHost?.authorityChanged(); } catch { /* The saved settings still fence admission and publication. */ }
        }
        if (result.kind === 'agent') mobileCompanion?.publish();
        notify(); return json(response, contactId ? 200 : 201, result);
      }
      if (method === 'GET' && path === '/api/agent-onboarding/context') return json(response, 200, onboarding.context());
      if (method === 'GET' && path === '/api/agent-onboarding') return json(response, 200, { jobs: store.list('agent_onboarding').slice(0, 20).map(j => onboarding.get(j.id)) });
      if (method === 'POST' && path === '/api/agent-onboarding') {
        const body = await readJSON(request), detected = await localAgents();
        messenger.sync(detected, { project: false });
        const result = store.idempotent('agent-onboarding:create', body.clientId, body, () => onboarding.start(body, detected));
        notify({ onboardingId: result.id }); worker.kick(); return json(response, 202, onboarding.get(result.id));
      }
      if (method === 'GET' && (match = path.match(/^\/api\/agent-onboarding\/([A-Za-z0-9_-]+)$/))) return json(response, 200, onboarding.get(match[1]));
      if (method === 'POST' && (match = path.match(/^\/api\/agent-onboarding\/([A-Za-z0-9_-]+)\/(adopt|cancel)$/))) {
        const jobId = match[1], action = match[2], body = await readJSON(request);
        if (Object.keys(body).some(k => !['clientId', 'suggestionId'].includes(k))) invalid(t('servercore.workspace.roleActionOptions'));
        const result = store.idempotent(`agent-onboarding:${jobId}:${action}`, body.clientId, body, () => action === 'adopt' ? onboarding.adopt(jobId, body.suggestionId) : onboarding.cancel(jobId));
        if (action === 'cancel') { const job = onboarding.get(jobId), thread = store.require('thread', job.threadId); worker.cancel(thread.id, thread.runs[0].id); }
        if (action === 'adopt') mobileCompanion?.publish();
        notify({ onboardingId: jobId }); worker.kick(); return json(response, 200, result);
      }
      if (['GET', 'POST'].includes(method) && (match = path.match(/^\/api\/threads\/([^/]+)\/web-permissions$/))) {
        const threadId = match[1];
        if (method === 'GET') return json(response, 200, webApproval.read(threadId));
        const result = webApproval.update(threadId, await readJSON(request));
        notify({ threadId });
        return json(response, 200, result);
      }
      if ((match = path.match(/^\/api\/chats\/([A-Za-z0-9_-]+)\/friend-operations$/))) {
        if (method === 'GET') return json(response, 200, await friendOperations.list(match[1]));
        if (method === 'POST') return json(response, 200, await friendOperations.review(match[1], await readJSON(request)));
      }
      if (method === 'GET' && path === '/api/approvals') return json(response, 200, { approvals: decisions.read(), collaboration: creation.approvalInbox(), planDrafts: scheduler.pendingDrafts() });
      if (method === 'GET' && path === '/api/agent-plans') return json(response, 200, { plans: scheduler.overview() });
      if (method === 'GET' && path === '/api/agent-work') {
        const threads = store.list('thread');
        const teams = threads.filter(thread => thread.taskTeam && thread.memberIds?.includes('self'));
        const byTeam = new Map();
        const tasks = teams.map(thread => {
          const source = threads.find(item => item.id === thread.taskTeam.sourceThreadId);
          // Only a temporary task team decision is this task's origin; an ordinary chat action may also point at the team thread.
          const decision = source?.decisions.find(item => item.taskTeamDraft && item.result?.threadId === thread.id);
          const receipt = source?.messages.find(message => message.taskTeamReceipt?.threadId === thread.id);
          const task = { team: taskTeamWorkView(thread), decision: decision ? decisionCardView(decision) : undefined,
            origin: { threadId: thread.taskTeam.sourceThreadId, ...(decision ? { decisionId: decision.id, decisionPending: decision.state === 'pending' } : {}),
              ...(receipt ? { receiptMessageId: receipt.id } : {}) } };
          byTeam.set(thread.id, task);
          return task;
        });
        // A proposal that still waits for the owner has no team thread yet, but it is the same task.
        for (const thread of threads.filter(item => item.memberIds?.includes('self'))) {
          for (const decision of thread.decisions) {
            if (!decision.taskTeamDraft || decision.state !== 'pending' || decision.result?.threadId) continue;
            // The owner may already have built this team by hand while the proposal waited; then it is one task, not two.
            const twin = teams.find(team => isOpenTaskTeamFor(team, thread, decision.taskTeamDraft, decision.createdAt));
            const task = twin && byTeam.get(twin.id);
            if (task && !task.origin.supersededProposalId) { task.origin.supersededProposalId = decision.id; continue; }
            tasks.push({ team: null, decision: proposalCardView(decision), origin: { threadId: thread.id, decisionId: decision.id, decisionPending: true } });
          }
        }
        return json(response, 200, { tasks, seen: store.list('agent_work_seen').map(item => item.id) });
      }
      if (method === 'POST' && path === '/api/agent-work/seen') {
        const body = await readJSON(request);
        if (Object.keys(body).some(key => key !== 'artifactId')) invalid(t('servercore.workspace.agentWorkFields'));
        if (typeof body.artifactId !== 'string' || !body.artifactId) invalid(t('servercore.workspace.agentWorkIdRequired'));
        // Only a delivery the task pinned counts: an intermediate draft is not something the owner has been shown.
        const visible = store.list('thread').some(thread => thread.taskTeam && thread.memberIds?.includes('self') &&
          (thread.taskTeam.deliveries || []).some(pin => pin.artifactId === body.artifactId));
        if (!visible) throw new APIError(404, 'not_found', t('servercore.workspace.deliveryNotFound'));
        store.put('agent_work_seen', { id: body.artifactId, seenAt: now() });
        return json(response, 200, { seen: true });
      }
      if (method === 'POST' && (match = path.match(/^\/api\/chats\/([A-Za-z0-9_-]+)\/(task-team|finish-task-team|acknowledge-task-team-stop)$/))) {
        const [, threadId, action] = match, body = await readJSON(request);
        const start = action === 'task-team', acknowledge = action === 'acknowledge-task-team-stop';
        const fields = start ? ['clientId', 'title', 'text', 'steps', 'sourceMessageId', 'attachmentIds'] : acknowledge ? ['clientId', 'runId'] : ['clientId'];
        if (Object.keys(body).some(field => !fields.includes(field)) || (acknowledge && typeof body.runId !== 'string')) invalid(t('servercore.workspace.taskTeamOptions'));
        if (start) messenger.sync(await localAgents(), { project: false });
        const result = store.idempotent(`chats:${threadId}:${action}`, body.clientId, body, () => {
          if (start) return messenger.createTaskTeam(store.require('thread', threadId), body);
          if (acknowledge) return messenger.acknowledgeTaskTeamStop(threadId, body.runId);
          return messenger.finishTaskTeam(threadId);
        });
        notify({ threadId }); notify({ threadId: result.id }); worker.kick();
        return json(response, start ? 201 : 200, { ...result, ...projectTimeline(result) });
      }
      if (method === 'POST' && (path === '/api/chats' || (match = path.match(/^\/api\/chats\/([A-Za-z0-9_-]+)$/)))) {
        const threadId = match?.[1], body = await readJSON(request);
        const result = store.idempotent(`chats:${threadId || 'create'}`, body.clientId, body, () => threadId ? messenger.updateChat(threadId, body) : messenger.createChat(body));
        notify({ threadId: result.id }); return json(response, threadId ? 200 : 201, { ...result, ...projectTimeline(result) });
      }
      if ((method === 'GET' && path === '/api/assistants') || (method === 'POST' && path === '/api/assistants/refresh')) {
        if (method === 'POST') { const body = await readJSON(request); if (Object.keys(body).length) invalid(t('servercore.workspace.refreshFields')); }
        const refresh = method === 'POST';
        const [local, remote] = await Promise.all([
          assistants?.snapshot({ refresh }) ?? { checkedAt: new Date().toISOString(), source: { status: 'unavailable', checkedAt: null }, entries: [], operations: [] },
          a2aDirectory.snapshot({ refresh })
        ]);
        return json(response, 200, { ...local, remote });
      }
      if (method === 'GET' && (match = path.match(/^\/api\/assistants\/icons\/(acp_[a-z0-9][a-z0-9_-]{0,99})$/))) {
        const icon = await assistants?.catalogIcon?.(match[1]);
        return json(response, 200, { icon: icon || null });
      }
      if (method === 'POST' && path === '/api/assistants/install') {
        const body = await readJSON(request);
        if (Object.keys(body).some(key => !['agentId', 'action', 'clientId', 'expectedVersion'].includes(key))) invalid(t('servercore.workspace.installFields'));
        if (!assistants) throw new APIError(503, 'assistant_manager_unavailable', t('servercore.workspace.assistantInstallUnavailable'));
        if (typeof body.expectedVersion !== 'string' || !body.expectedVersion) invalid(t('servercore.workspace.versionRequired'));
        const result = await assistants.start(body);
        notify({ kind: 'assistant_management' });
        return json(response, 202, result);
      }
      if ((method === 'GET' && path === '/api/integrations') || (method === 'POST' && path === '/api/integrations/refresh')) {
        const action = method === 'POST' ? await readJSON(request) : null;
        const background = registry && action?.background === true;
        if (action?.retryAccountSync === true && mobileCompanion?.accountSyncFailed()) await mobileCompanion.retryAccountSync();
        if (background) registry.refresh(!action.changedOnly);
        const detected = registry?.started && (!action || background)
          ? registry.snapshot() : await localAgents(Boolean(action), !registry && Boolean(action));
        if (registry && action && !background) messenger.sync(detected, { project: false });
        const agents = detected.agents.map(({ quota, ...agent }) => ({ ...agent,
          ...(quota ? { quota: publicAgentInfo({ quota }).quota } : {}) }));
        return json(response, 200, { ...detected, agents, hostPlatform: process.platform,
          runnerSetupUrl: friends.origin && new URL('/app?view=agents&setup=runner', friends.origin).href, ccSwitch: await ccSwitch(), nodes: remoteNodes.list(), selectedLocalAgentId: store.get('setting', 'local-agent')?.agentId || 'codex',
          presets: readToolPresets() });
      }
      if (method === 'POST' && path === '/api/nodes/preview') return json(response, 200, await remoteNodes.preview(await readJSON(request, 20_000)));
      if (method === 'POST' && path === '/api/nodes/connect') {
        const result = await remoteNodes.connect(await readJSON(request));
        messenger.sync(await localAgents(), { project: false }); notify(); return json(response, 201, result);
      }
      if (method === 'POST' && (match = path.match(/^\/api\/nodes\/([A-Za-z0-9_-]+)\/check$/))) {
        await readJSON(request);
        try { return json(response, 200, await remoteNodes.check(match[1])); }
        finally { notify(); }
      }
      if (method === 'POST' && (match = path.match(localIntegrationRoute))) {
        await readJSON(request);
        const detected = await localAgents(true, false, [match[1]]), agent = detected.agents.find(item => item.id === match[1]);
        if (!agent?.installed || !agent.execution.supported) throw new APIError(409, 'local_agent_unavailable', t('servercore.agent.localUnavailable'));
        if (agent.auth.status !== 'configured') throw new APIError(409, 'local_agent_login_required', t('servercore.agent.localLoginRequired'));
        store.put('setting', { id: 'local-agent', agentId: agent.id, selectedAt: now() });
        notify(); return json(response, 200, { selectedLocalAgentId: agent.id });
      }
      if (method === 'POST' && path === '/api/integrations/preview') {
        const body = await readJSON(request, 20_000);
        if (Object.keys(body).some(key => !['url', 'token', 'expectedType'].includes(key)) || typeof body.url !== 'string'
          || body.expectedType !== undefined && body.expectedType !== 'a2a') invalid(t('servercore.connection.previewFields'));
        const token = validateBearerToken(body.token);
        const { info, previewKey } = await previews.inspect(body.url, token, body.expectedType);
        const { type, name, url: endpoint, skills, requiresAuth, paymentDeclared } = info;
        const candidates = store.list('connection').filter(connection => connection.type === type && connection.url === endpoint);
        const fingerprint = token && candidates.some(connection => connection.credentialFingerprint) && store.vault.keyExists()
          ? store.vault.fingerprint(token, type, endpoint) : null;
        const existing = candidates.find(connection => token ? fingerprint && connection.credentialFingerprint === fingerprint : !connection.credentialRef);
        if (existing?.type === 'a2a' && !sameA2ABinding(existing.a2aTransport, info.a2aTransport)) {
          throw new APIError(409, 'a2a_binding_conflict', t('servercore.connection.a2aBindingConflict'));
        }
        const description = info.a2aCard?.description;
        const { protocolBinding, protocolVersion, tenant } = info.a2aTransport || {};
        const routing = protocolBinding && { protocolBinding, protocolVersion, ...(tenant && { tenant }) };
        return json(response, 200, { type, name, url: endpoint, ...(description && { description }), skills, requiresAuth, paymentDeclared, previewKey,
          ...(routing && { routing }), ...(existing && { connectionId: existing.id,
            ...(type === 'mcp' && { quickBinding: quickMCPBinding(existing) }) }) });
      }
      if (method === 'POST' && path === '/api/integrations/connect') {
        const body = await readJSON(request);
        if (Object.keys(body).some(key => !['presetId', 'url', 'token', 'clientId', 'expectedType', 'name', 'previewKey'].includes(key))) invalid(t('servercore.connection.connectFields'));
        if (body.previewKey !== undefined && (body.presetId !== undefined || body.expectedType !== undefined || body.name !== undefined || typeof body.url !== 'string')) {
          invalid(t('servercore.connection.confirmPreviewFields'));
        }
        const typedA2A = body.expectedType === 'a2a';
        if (body.expectedType !== undefined && !typedA2A || body.name !== undefined && !typedA2A || typedA2A && body.presetId) invalid(t('servercore.connection.typeUnsupported'));
        const name = typedA2A && body.name !== undefined && body.name !== '' ? textValue(body.name, t('servercore.validation.nameField'), 100) : undefined;
        const token = validateBearerToken(body.token);
        const original = { ...body, token: undefined, ...(token ? { authFingerprint: store.vault.fingerprint(token, 'auto', String(body.url)) } : {}) };
        if (body.clientId) {
          const receipt = store.replay('integrations:create', body.clientId, original);
          if (receipt.found) return json(response, 201, receipt.value);
          const pending = integrationRequests.get(body.clientId);
          if (pending) {
            if (pending.fingerprint !== digest(JSON.stringify(original))) throw new APIError(409, 'idempotency_conflict', t('servercore.connection.idempotencyConflict'));
            return json(response, 201, await pending.promise);
          }
        }
        const promise = (async () => {
          let connection;
          if (body.previewKey !== undefined) {
            const { url, info } = await previews.verify(body.url, token, body.previewKey);
            const credentials = token ? { token } : {};
            connection = info.type === 'a2a' ? await saveDiscoveredAgent(info, url, credentials)
              : await saveConnection({ name: info.name, type: 'mcp', url: info.url, ...credentials }, { checkedAt: now(), mcpSession: info.session });
          } else if (body.presetId) {
            const preset = presetConnection(body.presetId, presets);
            if (preset.auth === 'oauth') throw new APIError(400, 'preset_requires_oauth', t('servercore.connection.browserAuthRequiredWithAction'));
            if (preset.auth === 'token' && !token) throw new APIError(401, 'integration_auth_required', t('servercore.connection.tokenRequired'));
            if (preset.auth !== 'token' && (body.url || body.token)) invalid(t('servercore.connection.presetExtraInput'));
            if (preset.auth === 'token' && body.url !== undefined) invalid(t('servercore.connection.tokenPresetUrl'));
            connection = await saveConnection({ ...preset, ...(token ? { token } : {}) }, { verifyTools: true, presetId: preset.presetId });
          } else {
            const urlValue = integrationURL(body.url);
            const card = await inspectAgentCard(urlValue, { token, ...(options.integrationFetch ? { fetch: options.integrationFetch } : {}) });
            const credentials = token ? { token } : {};
            if (card) {
              connection = await saveDiscoveredAgent(card, urlValue, credentials, name || card.name);
            } else if (typedA2A) {
              if (new URL(urlValue).pathname.endsWith('.json')) throw new APIError(400, 'agent_card_unavailable', t('servercore.connection.agentCardUnavailable'));
              connection = await saveConnection({ name: name || new URL(urlValue).hostname, type: 'a2a', url: urlValue, ...credentials });
            } else {
              const host = new URL(urlValue).hostname;
              connection = await saveConnection({ name: host === 'localhost' ? '本机工具' : `${host} 的工具`, type: 'mcp', url: urlValue, ...credentials }, { verifyTools: true });
            }
          }
          return body.clientId ? store.idempotent('integrations:create', body.clientId, original, () => connection) : connection;
        })();
        if (body.clientId) integrationRequests.set(body.clientId, { fingerprint: digest(JSON.stringify(original)), promise });
        try { return json(response, 201, await promise); }
        finally { if (body.clientId) integrationRequests.delete(body.clientId); }
      }
      const visibleThread = thread => !['agent_onboarding', 'device_request', matrixOwnAgentPurpose].includes(thread.purpose);
      const attentionFor = (thread, incoming = []) => notificationItems(thread, incoming, decisions.clock(), id => store.get('agent_control', id));
      if (method === 'GET' && path === '/api/workspace/notification-snapshot') {
        return json(response, 200, { threads: store.list('thread').filter(visibleThread)
          .map(thread => attentionFor(thread, unread.incoming(thread))).filter(thread => thread.attention.length || thread.results.length) });
      }
      if (method === 'GET' && path === '/api/bootstrap') {
        const onboardingCompleted = Boolean(store.get('setting', 'workspace-onboarding')?.completed);
        if (registry && url.search === '?discover=0') {
          if (!guide.state()) guide.sync({ agents: [] });
          if (!registry.started) registry.refresh();
        } else if (url.search !== '?discover=0' || !onboardingCompleted) messenger.sync(await localAgents(), { project: false });
        else if (!guide.state()) guide.sync({ agents: [] });
        const guideState = guide.state();
        const localCodex = registry?.current('codex');
        const permissionRevisions = new Map(store.list('web_policy').map(policy => [policy.id, policy.revision]));
        return json(response, 200, {
          webPermissions: true, webSettings: true,
          friendsAccountReady: Boolean(friends.session),
          workspace: { onboardingCompleted: Boolean(store.get('setting', 'workspace-onboarding')?.completed), displayName: store.get('contact', 'self')?.name || '你', guide: guideState, guideContactId: roomie.contactId,
            guideThreadId: store.get('setting', 'roomie')?.threadId ?? guideState?.threadId },
          threads: store.list('thread').filter(visibleThread).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(thread => { const { id: threadId, title, status, summary, updatedAt, kind, memberIds, version, groupAvatar, messages, decisions } = thread;
            const pair = agentPair(thread, store);
            const last = pair ? messages.findLast(message => message.chatActionReceipt?.threadId !== threadId) : messages.at(-1);
            return { ...(pair && { agentDirect: thread.agentDirect }), id: threadId, title, status, summary, updatedAt,
            webPermissionRevision: permissionRevisions.get(threadId),
            conversationPreferenceKey: mobileCompanion?.conversationPreferenceKey(thread),
            conversationPreferenceReady: mobileCompanion?.conversationPreferenceReady(threadId),
            ...(kind ? { kind, memberIds, version } : {}), ...(kind === 'group' ? { groupAvatar: groupAvatar ?? null } : {}), ...(thread.taskTeam ? { taskTeam: thread.taskTeam } : {}), lastMessage: last ? { createdAt: last.createdAt, mine: last.role === 'user', text: (last.text || (last.attachments || []).map(file => file.name).join('、')).slice(0, 160), contactId: last.contactId, ...(last.chatActionReceipt?.messageId && { actionTargetId: last.chatActionReceipt.threadId }) } : null,
            pendingApprovals: decisions.filter(d => d.state === 'pending').length, attentionKind: attentionFor(thread).attention[0]?.kind ?? null, ...unread.projection(thread) }; }),
          connections: store.list('connection').map(publicConnection), memories: store.list('memory'),
          settings: { im: messenger.settings(), defaultMode: 'codex', codexAvailable: legacyCodex?.available ?? Boolean(localCodex?.installed), codexVersion: legacyCodex?.version ?? localCodex?.version ?? null,
            localAgentId: store.get('setting', 'local-agent')?.agentId || 'codex' },
          runtime: { localOnly: true, database: 'SQLite WAL', queue: 'single-process', localMode: t('servercore.runtime.localMode'),
            codexBoundary: t('servercore.runtime.codexBoundary'),
            connectionBoundary: t('servercore.runtime.connectionBoundary') },
        });
      }
      if (method === 'GET' && path === '/api/events') {
        response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        response.write('retry: 2000\nevent: invalidation\ndata: {}\n\n');
        clients.add(response);
        const heartbeat = setInterval(() => response.write(': heartbeat\n\n'), 20_000);
        heartbeat.unref();
        request.on('close', () => { clearInterval(heartbeat); clients.delete(response); });
        return;
      }
      if (method === 'POST' && path === '/api/integrations/local/pi/identity') {
        await readJSON(request);
        return json(response, 200, await readPiIdentity(localAgentDeps));
      }
      if (method === 'POST' && path === '/api/threads') {
        const body = await readJSON(request);
        const detected = body.mode && body.mode !== 'codex' ? null : await localAgents();
        const thread = store.idempotent('threads:create', body.clientId, body, () => store.createThread(acceptedLocalInput(body, detected)));
        notify({ threadId: thread.id }); worker.kick();
        return json(response, 201, { ...thread, ...projectTimeline(thread) });
      }
      if (method === 'GET' && (match = path.match(/^\/api\/threads\/([^/]+)\/progress$/))) {
        const thread = store.require('thread', match[1]);
        response.setHeader('Cache-Control', 'no-store');
        return json(response, 200, { threadId: thread.id, runs: worker.liveProgress(thread) });
      }
      if (method === 'GET' && (match = path.match(/^\/api\/threads\/([^/]+)$/))) {
        const thread = store.require('thread', match[1]);
        const { attention } = attentionFor(thread);
        const links = store.get(localTextSendReceipt, thread.id)?.byMessage;
        const localTextSendClientIds = links && thread.messages.flatMap(message => links[message.id] ? [links[message.id]] : []);
        return json(response, 200, { ...decisionThread(store, thread, decisions.clock), ...unread.projection(thread),
          attentionKind: attention[0]?.kind ?? null, attentionTargets: attention, ...projectTimeline(thread),
          ...(localTextSendClientIds?.length && { localTextSendClientIds }) });
      }
      if (method === 'POST' && (match = path.match(/^\/api\/threads\/([^/]+)\/read$/))) {
        const body = await readJSON(request);
        const { changed, ...state } = unread.markRead(match[1], body.messageId);
        if (changed) notify({ threadId: match[1] });
        return json(response, 200, state);
      }
      if ((match = path.match(/^\/api\/threads\/([^/]+)\/attachments(?:\/([a-zA-Z0-9_-]{16,100}))?$/))) {
        const [, threadId, attachmentId] = match;
        const thread = store.require('thread', threadId);
        if (!thread.kind || thread.purpose || thread.federatedAgentScope || !thread.memberIds?.includes('self')) {
          throw new APIError(409, 'attachment_chat_scope', t('servercore.attachment.workspaceChatOnly'));
        }
        if (method === 'POST' && !attachmentId) {
          const body = await readJSON(request, Math.ceil(chatAttachmentLimit / 3) * 4 + 4096);
          checkAttachmentScope(store.require('thread', threadId), body);
          if (Object.keys(body).some(key => !['name', 'mime', 'data', 'uploadId', 'accountAttachment'].includes(key))) invalid(t('servercore.attachment.unsupportedFields'));
          if (playrooms.current(threadId)?.state === 'published') throw new APIError(409, 'attachment_chat_scope', t('servercore.attachment.publicGroupText'));
          return json(response, 201, stageChatAttachment(store, threadId, body));
        }
        if (method === 'GET' && attachmentId) {
          const { bytes, ...attachment } = readChatAttachment(store, threadId, attachmentId);
          return json(response, 200, { ...attachment, data: bytes.toString('base64') });
        }
        if (method === 'DELETE' && attachmentId) {
          removeDraftChatAttachment(store, threadId, attachmentId);
          return json(response, 200, { ok: true });
        }
      }
      if (method === 'POST' && (match = path.match(/^\/api\/threads\/([^/]+)\/messages$/))) {
        const threadId = match[1], body = await readJSON(request);
        if (store.require('thread', threadId).federatedAgentScope) throw new APIError(409, 'federated_call_thread', t('servercore.run.federatedCall'));
        if (store.require('thread', threadId).purpose === 'agent_onboarding') throw new APIError(409, 'onboarding_thread', t('servercore.agent.onboardingEntry'));
        const conversation = store.require('thread', threadId);
        const targets = conversation.kind && conversation.memberIds?.flatMap(id => {
          const contact = store.get('contact', id);
          const local = contact?.binding?.localAgentId || contact?.chatBackend?.localAgentId;
          return local ? [local] : [];
        });
        const detected = await localAgents(false, false, targets || undefined);
        if (conversation.kind) messenger.sync(detected, { project: false });
        const route = `threads:${threadId}:messages`;
        const current = store.require('thread', threadId);
        const managedOnce = body.managedOnce === true;
        if (Object.hasOwn(body, 'managedOnce') && (!managedOnce || !current.kind || !body.workingProjectId || body.artifactHandoff)) {
          invalid(t('servercore.workspace.projectSelection'));
        }
        if (current.kind && body.workingProjectId && !managedOnce &&
            !requestedTurn(current, body, key => store.get('contact', key))) {
          await executionProjects.preflight(current, body.workingProjectId, route, body);
        }
        const receipt = store.idempotent(route, body.clientId, body, () => {
          const thread = store.require('thread', threadId);
          checkAttachmentScope(thread, body);
          const originalLength = thread.messages.length;
          if (thread.kind) {
            const workingProject = Object.hasOwn(body, 'workingProjectId') ? executionProjects.accept(thread, body.workingProjectId) : null;
            const accountGroupReply = body.accountAttachment && thread.kind === 'group' && typeof body.text === 'string' ? groupReplyBody(body.text) : undefined;
            const accepted = appendChatMessage(thread, body, { accountGroupReply, workingProject: managedOnce ? null : workingProject, managedOnce, ownerArtifactHandoff: true });
            const next = accepted.runs.at(-1);
            if (typeof body.steerRunId === 'string' && accepted.kind === 'direct' && next?.status === 'queued' &&
                next.messageId === accepted.messages[originalLength]?.id && !body.workspaceFiles?.length &&
                accepted.runs.some(run => run.id === body.steerRunId && run.status === 'running' && run.localAgentId === 'codex')) {
              next.steerRunId = body.steerRunId;
              store.put('thread', accepted);
            }
            return { ownedMessageId: recordChatSend(accepted, originalLength, body.clientId) };
          }
          const input = acceptedLocalInput(body, detected);
          store.appendRun(thread, input);
          return { ownedMessageId: recordChatSend(store.put('thread', thread), originalLength, body.clientId) };
        });
        const thread = store.require('thread', threadId);
        if (typeof body.steerRunId === 'string' && thread.runs?.at(-1)?.steerRunId === body.steerRunId) worker.offerSteering(body.steerRunId);
        notify({ threadId }); worker.kick();
        return json(response, 200, { ...thread, ...projectTimeline(thread),
          ...(body.accountAttachment && { accountAttachmentMessageId: receipt.ownedMessageId }) });
      }
      if (method === 'GET' && (match = path.match(/^\/api\/threads\/([^/]+)\/append-options$/))) {
        const thread = store.require('thread', match[1]);
        if (!thread.memberIds?.includes('self')) throw new APIError(403, 'not_a_member', t('servercore.run.notMember'));
        return json(response, 200, appendOptions(store, thread));
      }
      if (method === 'POST' && (match = path.match(/^\/api\/threads\/([^/]+)\/withdraw$/))) {
        const threadId = match[1], body = await readJSON(request);
        if (Object.keys(body).some(key => !['clientId', 'messageId'].includes(key)) || typeof body.messageId !== 'string' || !body.messageId) invalid(t('servercore.workspace.withdrawFields'));
        const record = store.idempotent(`threads:${threadId}:withdraw`, body.clientId, body, () => {
          const thread = store.require('thread', threadId);
          if (!thread.memberIds?.includes('self')) throw new APIError(403, 'not_a_member', t('servercore.run.notMember'));
          // The same task the append options named: a supplement is always taken back from the task it belongs to.
          const team = currentTaskTeam(store, thread);
          if (!team) throw new APIError(404, 'not_found', t('servercore.run.noWithdrawTask'));
          return withdrawSupplement(store, team, body.messageId, now());
        });
        const thread = record.thread || record;
        notify({ threadId: thread.id || threadId });
        return json(response, 200, { ...thread, ...projectTimeline(thread), withdrawn: record.message });
      }
      if (method === 'POST' && (match = path.match(/^\/api\/threads\/([^/]+)\/(retry|reconcile|cancel)$/))) {
        const threadId = match[1], action = match[2], body = await readJSON(request);
        if (store.require('thread', threadId).federatedAgentScope) throw new APIError(409, 'federated_call_thread', t('servercore.run.federatedCallRun'));
        if (store.require('thread', threadId).purpose === 'agent_onboarding') throw new APIError(409, 'onboarding_thread', t('servercore.agent.onboardingEntry'));
        const route = `threads:${threadId}:${action}`;
        const redirect = Object.hasOwn(body, 'retryWorkingProjectId');
        if (redirect && (action !== 'retry' || !body.runId)) invalid(t('servercore.workspace.projectSelection'));
        if (redirect) {
          await executionProjects.preflight(store.require('thread', threadId), body.retryWorkingProjectId, route, body);
        }
        const record = store.idempotent(route, body.clientId, body, () => {
          const thread = store.require('thread', threadId);
          const run = body.runId ? thread.runs.find((item) => item.id === body.runId) : action === 'cancel'
            ? thread.runs.find((item) => isProcessingRunStatus(item.status)) || thread.runs.find((item) => item.status === 'needs_input') || thread.runs.find((item) => item.status === 'queued') || thread.runs.find((item) => store.unresolved(item)) || thread.runs.at(-1)
            : thread.runs.find((item) => store.unresolved(item)) || thread.runs.at(-1);
          if (!run) invalid(t('servercore.run.noRunRecord'));
          if (action === 'retry' && !redirect && run !== thread.runs.at(-1) && executionProjects.directoryFailure(run)) {
            throw new APIError(409, 'directory_conflict', t('servererrors.directoryConflict'));
          }
          const destination = redirect ? executionProjects.retryTarget(thread, run, body.retryWorkingProjectId) : undefined;
          if (action !== 'cancel' && run.status === 'completed' &&
              thread.messages.some(message => message.runId === run.id && message.tormieNoteSaved)) {
            return { thread, runId: run.id };
          }
          if (thread.taskTeam?.finishedAt) throw new APIError(409, 'task_team_finished', t('servercore.run.taskFinished'));
          if (thread.taskTeam && action === 'reconcile' && !store.unresolved(run) && !run.requiresReconciliation) {
            throw new APIError(409, 'task_team_run_resolved', t('servercore.run.stepResolved'));
          }
          if (action === 'retry' && run.tormieNoteDismissedAt) return { thread, runId: run.id };
          if (action === 'retry' && (run.sharedGroup || playrooms.current(threadId)?.state === 'published')) throw new APIError(409, 'shared_retry_message', t('servercore.run.publicRetry'));
          if (action === 'retry' && thread.taskTeam && run.groupTask) {
            if (!body.runId) invalid(t('servercore.run.chooseStep'));
            return { thread: messenger.retryTaskTeamStep(thread, run), runId: run.id };
          }
          if (action === 'retry' && run.groupTask) throw new APIError(409, 'group_task_retry_message', t('servercore.run.groupTaskRetry'));
          if (run.collaboration) throw new APIError(409, 'collaboration_control_required', t('servercore.run.collaborationControl'));
          if (action === 'cancel') {
            if (run.mode === 'codex' && (run.status === 'unknown' || run.stopUnconfirmed)) {
              run.status = 'unknown'; run.requiresReconciliation = true;
              thread.summary = '原执行结果或停止状态尚未确认；不会通过取消重新开放派工';
              store.refreshThread(thread); store.put('thread', thread); return { thread, runId: run.id };
            }
            const dismissNote = run.tormieNoteAction && run.externalTaskId && terminal.includes(run.status) && store.unresolved(run);
            if (!dismissNote && terminal.includes(run.status) && run.status !== 'unknown' && run.status !== 'blocked') return { thread, runId: run.id };
            requestTurnStop(thread, run, dismissNote);
          } else {
            if (!terminal.includes(run.status)) throw new APIError(409, 'active_run', t('servercore.run.active'));
            if (action === 'retry' && store.get('mcp_request', run.id)) throw new APIError(409, 'mcp_request_retry_requires_discovery', t('servercore.run.mcpRequestRetry'));
            if (run.agentSchedule && action === 'retry' && !run.externalTaskId) throw new APIError(409, 'goal_retry_policy', t('servercore.run.goalRetryPolicy'));
            if (run.workspaceTrigger && action === 'retry') throw new APIError(409, 'workspace_trigger_retry', t('servercore.run.workspaceTriggerRetry'));
            const conversation=store.get('conversation_input',run.id);
            if (['cancelled', 'closed_without_reply'].includes(conversation?.state)) throw new APIError(409,'conversation_cancelled',t('servercore.run.conversationCancelled'));
            if (body.continueWithoutReply === true) {
              const session = conversation && store.get('conversation_session', conversation.sessionId);
              if (action !== 'reconcile' || !body.runId || thread.kind !== 'direct' || thread.purpose || thread.sharedAgent ||
                  !['unknown', 'sending'].includes(conversation?.state) || session?.adapter.id !== 'codex' ||
                  session.pendingRunId !== run.id || run.status !== 'unknown' || run.cancelPending) {
                throw new APIError(409, 'codex_continue_unavailable', t('servercore.run.codexContinueUnavailable'));
              }
              run.continueWithoutReply = true;
            } else {
              delete run.continueWithoutReply;
            }
            if(conversation && !['prepared','not_sent'].includes(conversation.state)) {
              if (action !== 'reconcile' || (run.stopUnconfirmed && !run.continueWithoutReply) || run.cancelPending) throw new APIError(409,'conversation_reconcile_required',t('servercore.run.conversationReconcileRequired'));
              run.status='queued';run.phase='conversation_reconcile';delete run.error;delete run.finishedAt;thread.summary='已排队核查原会话，不会重新发送';
            } else if (run.mode === 'connection' && run.externalTaskId) {
              run.status = 'queued'; run.phase = 'reconcile'; delete run.error; delete run.finishedAt;
              thread.status = 'queued'; thread.summary = '已排队核查原远端任务，不会重新提交';
              store.event(thread, 'queued', thread.summary, { runId: run.id });
            } else {
              if (action === 'reconcile') throw new APIError(409, 'no_remote_task', t('servercore.run.noRemoteTask'));
              if (run.status === 'unknown' || (run.directoryDispatch && run.executionUnverified) || ['sending', 'delivered', 'unknown'].includes(run.deliveryState)) throw new APIError(409, 'unknown_execution', t('servercore.run.unknownExecution'));
              if (run.artifactHandoff) creation.assertArtifactHandoffRun(thread, run);
              const retry = messenger.retryMessageRun(thread, run, destination);
              if (redirect) retry.directoryRetryOf = run.id;
            }
          }
          store.refreshThread(thread);
          thread.updatedAt = now(); store.put('thread', thread);
          return { thread, runId: run.id };
        });
        // Older persisted idempotency records contained only the thread snapshot.
        const result = record.thread || record;
        if (action === 'cancel') worker.cancel(threadId, record.runId || result.runs.at(-1)?.id);
        if (action === 'cancel') scheduler.afterRun(threadId, record.runId || result.runs.at(-1)?.id);
        notify({ threadId }); worker.kick(); return json(response, 200, { ...result, ...projectTimeline(result) });
      }
      if (method === 'POST' && (match = path.match(/^\/api\/decisions\/([^/]+)$/))) {
        const decisionId = match[1], body = await readJSON(request);
        const result = decisions.respond(decisionId, body, { type: 'owner' });
        void providerApprovals.tick(); worker.kick(); return json(response, 200, result);
      }
      if (method === 'GET' && (match = path.match(/^\/api\/artifacts\/([^/]+)(\/download)?$/))) {
        const artifact = store.require('artifact', match[1]);
        if (digest(artifact.body) !== artifact.sha256) throw new APIError(500, 'artifact_corrupted', t('servercore.run.artifactCorrupted'));
        if (!match[2]) return json(response, 200, artifact);
        response.setHeader('Content-Type', 'text/markdown; charset=utf-8');
        response.setHeader('Content-Disposition', `attachment; filename="${artifact.id}.md"`);
        response.end(artifact.body); return;
      }
      if (method === 'GET' && path === '/api/memories') return json(response, 200, { memories: store.list('memory') });
      if (method === 'POST' && path === '/api/memories') {
        const body = await readJSON(request), text = textValue(body.text, t('servercore.validation.memoryField'), 5000);
        // Older receipts also contain the original text. Only the ID can
        // identify a still-present record after another window deletes it.
        const receipt = store.idempotent('memories:create', body.clientId, body, () => {
          const entry = store.put('memory', { id: id('mem'), text, createdAt: now(), source: 'explicit_user' });
          return { id: entry.id };
        });
        const memory = store.get('memory', receipt.id);
        if (!memory) throw new APIError(409, 'memory_removed', t('preferences.memoryRemoved'));
        notify(); return json(response, 201, memory);
      }
      if (method === 'DELETE' && (match = path.match(/^\/api\/memories\/([^/]+)$/))) {
        store.delete('memory', match[1]); notify(); return json(response, 200, { ok: true });
      }
      if (method === 'GET' && path === '/api/mcp/access') {
        const catalog = mcpAccess.read();
        return json(response, 200, { ...catalog, connections: catalog.connections.map(withAuthorization), presets: readToolPresets() });
      }
      if (method === 'GET' && path === '/api/integrations/nango/recovery') return json(response, 200, { records: nango.readRecovery() });
      if (method === 'POST' && (match = path.match(/^\/api\/integrations\/nango\/recovery\/([^/]+)\/retire$/))) {
        const result = await nango.retireRecovery(match[1], await readJSON(request)); notify(); return json(response, 200, result);
      }
      if (method === 'POST' && (match = path.match(/^\/api\/mcp\/access\/([^/]+)\/agent\/([^/]+)$/))) {
        return json(response, 200, mcpAccess.saveAgent(match[1], match[2], await readJSON(request)));
      }
      if (method === 'POST' && (match = path.match(/^\/api\/mcp\/access\/([^/]+)\/thread\/([^/]+)$/))) {
        return json(response, 200, mcpAccess.attachThread(match[1], match[2], await readJSON(request)));
      }
      if (method === 'POST' && (match = path.match(/^\/api\/mcp\/access\/([^/]+)$/))) {
        const body = await readJSON(request);
        const result = mcpAccess.save(match[1], body);
        return json(response, 200, result);
      }
      if (method === 'POST' && path === '/api/integrations/nango') {
        const result = await nango.connect(await readJSON(request)); notify(); return json(response, 201, result);
      }
      if (method === 'POST' && (match = path.match(/^\/api\/integrations\/nango\/([^/]+)\/renew$/))) {
        const result = await nango.renew(match[1], await readJSON(request)); notify(); return json(response, 200, result);
      }
      if (method === 'POST' && path === '/api/integrations/oauth/start') return json(response, 201, await mcpOAuth.start(await readJSON(request)));
      if (method === 'GET' && (match = path.match(/^\/api\/integrations\/oauth\/flows\/([A-Za-z0-9_-]+)$/))) return json(response, 200, mcpOAuth.status(match[1]));
      if (method === 'POST' && (match = path.match(/^\/api\/integrations\/oauth\/flows\/([A-Za-z0-9_-]+)\/cancel$/))) return json(response, 200, mcpOAuth.cancel(match[1]));
      if (method === 'GET' && path === '/api/connections') return json(response, 200, { connections: store.list('connection').map(publicConnection) });
      if (method === 'POST' && path === '/api/connections') return json(response, 201, await saveConnection(await readJSON(request)));
      if (method === 'DELETE' && (match = path.match(/^\/api\/connections\/([^/]+)$/))) {
        const connectionId = match[1];
        if (store.list('thread').some(thread => thread.decisions.some(decision => decision.kind === 'provider_approval' && decision.providerConnectionId === connectionId && ['pending','sending','unknown'].includes(decision.state))) || store.list('provider_answer').some(answer => answer.connectionId === connectionId && ['queued','sending','unknown'].includes(answer.state))) throw new APIError(409, 'connection_in_use', t('servercore.connection.inUseApprovals'));
        if (store.list('thread').some((thread) => thread.runs.some((run) => run.connectionId === connectionId &&
          (!['completed', 'failed', 'cancelled'].includes(run.status) || (run.status === 'cancelled' && !run.ownerConfirmedRemoteStopAt && ['sending', 'delivered', 'unknown'].includes(run.deliveryState) && !['canceled', 'cancelled'].includes(run.remoteStatus)))))) {
          throw new APIError(409, 'connection_in_use', t('servercore.connection.inUseRuns'));
        }
        remoteNodes.suppress(store.get('connection', connectionId));
        if (nango.activeConnections.has(connectionId)) throw new APIError(409, 'nango_connection_busy', t('servercore.connection.nangoBusy'));
        // Revocation runs while the saved credential still exists; the local
        // removal never waits for an unconfirmed remote answer.
        const oauthResult = await mcpOAuth.disconnect(connectionId);
        store.delete('connection', connectionId);
        const nangoResult = await nango.disconnect(connectionId);
        store.delete('mcp_access', connectionId);
        store.vault.removeForConnection(connectionId);
        notify(); return json(response, 200, { ok: true, ...nangoResult, ...oauthResult });
      }
      if (method === 'GET' && (match = path.match(/^\/api\/connections\/([^/]+)\/tools$/))) {
        const connection = store.require('connection', match[1]);
        if (connection.type !== 'mcp') invalid(t('servercore.connection.mcpToolsOnly'));
        return json(response, 200, await discoverMCP(store, connection));
      }
      if (path.startsWith('/api/')) throw new APIError(404, 'not_found', t('servercore.request.apiNotFound'));
      if (method !== 'GET' && method !== 'HEAD') throw new APIError(405, 'method_not_allowed', t('servercore.request.methodNotAllowed'));
      const distDir = options.staticDir || join(appDir, 'dist');
      let decoded;
      try { decoded = decodeURIComponent(path); } catch { invalid(t('servercore.request.pathEncoding')); }
      let filename = resolve(distDir, `.${decoded}`);
      if (filename !== distDir && !filename.startsWith(`${distDir}${sep}`)) throw new APIError(403, 'forbidden', t('servercore.request.pathForbidden'));
      if (options.staticAssetsDir && /^\/assets\/[A-Za-z0-9_.-]+$/.test(path)) {
        // Packaged HTML uses ../assets while the personal UI has a narrow root.
        // Map only flat resource names, never the renderer parent or its pages.
        try {
          const assets = await realpath(options.staticAssetsDir);
          filename = await realpath(join(assets, path.slice('/assets/'.length)));
          if (!filename.startsWith(`${assets}${sep}`) || !(await stat(filename)).isFile()) throw new Error();
        } catch { throw new APIError(404, 'asset_not_found', t('servercore.request.assetNotFound')); }
      } else {
        try { if (!(await stat(filename)).isFile()) filename = join(distDir, 'index.html'); }
        catch { filename = join(distDir, 'index.html'); }
      }
      let content;
      try { content = await readFile(filename); } catch { throw new APIError(503, 'ui_not_built', t('servercore.request.uiNotBuilt')); }
      const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
      response.setHeader('Content-Type', `${mime[extname(filename)] || 'application/octet-stream'}${['.html', '.js', '.css'].includes(extname(filename)) ? '; charset=utf-8' : ''}`);
      response.end(method === 'HEAD' ? undefined : content);
    } catch (error) {
      if (response.headersSent) { response.end(); return; }
      const expected = error instanceof APIError || error instanceof AssistantManagerError;
      json(response, expected ? error.status : 500, { error: {
        code: expected ? error.code : 'internal_error',
        message: expected ? error.message : t('servercore.error.localService'),
        ...(expected && error.requestId && { requestId: error.requestId }),
        ...(expected && error.rayId && { rayId: error.rayId }),
        ...(expected && error.serviceOrigin && { serviceOrigin: error.serviceOrigin }),
        ...(expected && error.hint && { hint: error.hint }),
      } });
    } finally { if (mutating) activeMutations--; }
  }));
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  remoteNodes.start(notify, options.nodePollMs);
  a2aPresence.start(notify, options.a2aPollMs);
  sharing.start();
  federatedAgentHost?.start();
  worker.start();
  providerApprovals.start();
  friendsAgentHost.start();
  agentCardHost.start();
  scheduler.start(options.schedulerTickMs ?? 30_000);
  return {
    server, store, worker, friendOperations, scheduler, executionProjects, creation, providerApprovals, sharing, playrooms, playNetwork, federatedAgentHost, matrixOwnAgent, mobileCompanion: configuredMobileCompanion, agentWorkspaces: messenger.workspaces,
    updateWorkspaceMatrixConnection(value) {
      const connection = value?.origin && value?.userId ? { origin: value.origin, userId: value.userId } : undefined;
      if (connection?.origin === discoveryMatrix?.origin && connection?.userId === discoveryMatrix?.userId) return;
      discoveryMatrix = connection;
      publishWorkspaceDiscovery();
    },
    registerExecutionProject: async (path, assertAccountCurrent = () => {}) => {
      const project = await executionProjects.register(path, () => {
        if (switchPrepared || shuttingDown) throw new APIError(409, 'workspace_switching', t('servercore.workspace.switchingReselect'));
        assertAccountCurrent();
      });
      notify();
      return project;
    },
    managedMatrixAccount: () => ({ accountKey: friends.managedMatrixAccount() }),
    openManagedMatrix: deviceId => friends.openManagedMatrix(deviceId),
    openReceivedAgentCard: input => {
      if (switchPrepared || shuttingDown) throw new APIError(409, 'workspace_switching', t('servercore.workspace.switching'));
      return friends.openReceivedCard(input);
    },
    createAgentFromTemplate: input => store.transaction(() => {
      const result = messenger.createAgentFromTemplate(input);
      if (input.workingProjectId) executionProjects.preference('contacts', result.contactId, { selection: input.workingProjectId });
      return result;
    }),
    registerNativeSource: (source) => providerApprovals.register(source),
    syncNativeServices: (snapshot) => { const catalog = syncNativeServices(store, snapshot, notify); worker.kick(); return catalog; },
    cancelWorkspaceSwitch,
    async prepareWorkspaceSwitch({ sameProfileUpdate = false, checkOnly = false } = {}) {
      await localRegistration.reconcile();
      if (switchPrepared || shuttingDown) throw new Error('Workspace is already switching');
      // Approval polling can outlive the desktop handshake. Retry when idle
      // instead of locking the renderer behind a slow connector request.
      if (sameProfileUpdate && providerApprovals.pending) return { blockingRuns: 1 };
      const currentBlockers = workspaceBlockers(sameProfileUpdate);
      if (checkOnly || currentBlockers) return { blockingRuns: currentBlockers };
      const generation = ++switchGeneration;
      const ensurePrepared = () => {
        if (generation !== switchGeneration || shuttingDown) throw new Error('Workspace switch was cancelled');
      };
      switchPrepared = true; sharing.suspended = true; playrooms.suspended = true; friendsAgentHost.suspended = true; agentCardHost.suspended = true;
      if (federatedAgentHost) federatedAgentHost.suspended = true;
      try {
        if (sameProfileUpdate) {
          worker.suspended = true;
          providerApprovals.suspended = true;
        }
        await roomieTask;
        ensurePrepared();
        await scheduler.close();
        ensurePrepared();
        const deadline = Date.now() + 5000;
        while (activeMutations) {
          if (Date.now() > deadline) throw new Error('Workspace still has pending requests');
          await new Promise(resolveWait => setTimeout(resolveWait, 10));
          ensurePrepared();
        }
        const count = workspaceBlockers(sameProfileUpdate);
        if (count) cancelWorkspaceSwitch();
        return { blockingRuns: count };
      } catch (error) {
        if (generation === switchGeneration) cancelWorkspaceSwitch();
        throw error;
      }
    },
    async listen() {
      const address = await new Promise((resolveListen, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => { server.removeListener('error', reject); resolveListen(server.address()); });
      });
      if (options.workspaceDiscovery && !discoveryTimer) {
        publishWorkspaceDiscovery();
        discoveryTimer = setInterval(publishWorkspaceDiscovery, 45_000);
        discoveryTimer.unref();
      }
      if (configuredMobileCompanion) {
        try {
          await configuredMobileCompanion.listen();
          mobileStatus = 'listening';
        } catch { mobileStatus = 'listener_unavailable'; }
      }
      return address;
    },
    address: () => server.address(),
    async close() {
      if (shuttingDown) return;
      shuttingDown = true;
      agentCardHost.suspended = true;
      if (federatedAgentHost) federatedAgentHost.suspended = true;
      friendWatch.abort();
      discoveryStop.abort();
      clearInterval(discoveryTimer);
      clearInterval(roomieTimer);
      clearTimeout(roomieDebounce);
      for (const client of clients) {
        clients.delete(client);
        client.end();
      }
      const stopped = server.listening ? new Promise((resolveClose) => server.close(resolveClose)) : Promise.resolve();
      server.closeIdleConnections();
      await localRegistration.close();
      await registry?.close();
      await mobileCompanion?.close();
      await discoveryTask;
      await roomieTask;
      await playNetwork.stop(); await playrooms.close(); await playExecutor.close(); await friendsAgentHost.close(); await agentCardHost.close();
      await sharing.close(); await remoteNodes.close(); await a2aPresence.close();
      stopProfileWatch();
      await a2aDirectory.close();
      let assistantStopError;
      try { await assistants?.close(); } catch (error) { assistantStopError = error; }
      await providerApprovals.close(); await scheduler.close(); await worker.close(); await federatedAgentHost?.close(); await roomie.close(); await creation.close(); await mcpAccess.close(); await chatTools.close(); await mcpOAuth.close(); artifactAPI.close(); await stopped; store.close();
      if (assistantStopError) throw assistantStopError;
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const app = await createPersonalServer();
  try {
    const address = await app.listen();
    console.log(`Pile In personal: http://127.0.0.1:${address.port}`);
  } catch (error) { await app.close(); throw error; }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await app.close(); process.exit(0); });
}
