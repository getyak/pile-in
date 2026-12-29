// Single source of truth for the personal server modules shipped by the
// desktop build and fingerprinted by GET /api/health at runtime.
// copiedRuntimeFiles are copied as-is; bundledRuntimeFiles are bundled by
// electron.vite.config.ts because they import shared workspace packages or
// need build-time transforms. runtime-manifest.mjs includes itself so the
// packaged manifest is part of the health digest set as well.
export const copiedRuntimeFiles = Object.freeze([
  'a2a-presence.mjs', 'a2a-transport.mjs', 'account-im.mjs', 'acp-client.mjs',
  'acp-launch.mjs', 'acp-runtime.mjs', 'agent-avatar.mjs', 'agent-binding-identity.mjs',
  'agent-call-permissions.mjs', 'agent-card-host.mjs', 'agent-card-profile.mjs', 'agent-card-sharing.mjs',
  'agent-direct.mjs', 'agent-directory-a2a.mjs', 'agent-execution-projects.mjs', 'agent-forks.mjs',
  'agent-info.mjs', 'agent-onboarding.mjs', 'agent-profiles.mjs', 'agent-scheduler.mjs',
  'agent-turn-control.mjs', 'agent-work.mjs', 'agent-workspaces.mjs', 'agentroom-pi-receipt.mjs', 'agentroom-pi-tools.mjs',
  'agentroom-tool-proxy.mjs', 'append-options.mjs', 'artifact-api.mjs', 'artifact-store.mjs',
  'artifact-tools.mjs', 'assistant-install.mjs', 'assistant-inventory.mjs', 'assistant-manager.mjs', 'bot-template.mjs',
  'caller-folder.mjs', 'caller-project-result.mjs', 'cc-switch.mjs', 'chat-attachments.mjs',
  'chat-reply.mjs', 'chat-steering.mjs', 'chat-tool-transport.mjs', 'chat-tools.mjs',
  'cloud-agents.mjs', 'codex-isolation.mjs', 'collaboration-runtime.mjs', 'contact-label-name.mjs',
  'contact-labels.mjs', 'contact-names.mjs', 'conversation-codex.mjs', 'conversation-order.mjs',
  'conversation-pi.mjs', 'conversation-sessions.mjs', 'creation-service.mjs', 'decision-views.mjs',
  'decisions.mjs', 'desktop-directory.mjs', 'desktop-sharing.mjs', 'device-network.mjs',
  'dialog-list.mjs', 'agent-media.mjs', 'dsh-tools.mjs', 'dsh.mjs', 'execution-directory-host.mjs', 'execution-failure.mjs',
  'federated-agent-artifacts.mjs', 'federated-agent-directory.mjs', 'federated-agent-host.mjs', 'federated-agent-utility.mjs',
  'federated-workspace-edits.mjs', 'friend-agent-roster.mjs', 'friend-operations.mjs', 'friends-account.mjs', 'friends-agent-host.mjs',
  'friends-client.mjs', 'friends-dining.mjs', 'friends-drafts.mjs', 'friends-groups.mjs',
  'friends-live-activities.mjs', 'friends-login-device.mjs', 'friends-managed-matrix.mjs', 'friends-managed-web-reservations.mjs',
  'friends-message-content.mjs', 'friends-message-media.mjs', 'friends-mobile-push.mjs', 'friends-mobile-sources.mjs',
  'friends-provider.mjs', 'friends-service.mjs', 'friends-welcome-matrix.mjs', 'group-artifacts.mjs',
  'group-avatar.mjs', 'group-routing.mjs', 'group-sharing.mjs', 'group-tools.mjs',
  'guide-name.mjs', 'host-discovery.mjs', 'im-participation.mjs', 'index.mjs',
  'integrations.mjs', 'library-material-index.mjs', 'local-agent-ids.mjs', 'local-agent-registration.mjs', 'local-agents.mjs', 'local-first-store.mjs', 'local-harness.mjs', 'local-ui-host.mjs', 'local-ui-tools.mjs', 'loopback.mjs',
  'material-api.mjs', 'matrix-own-agent.mjs', 'mcp-access.mjs', 'mcp-oauth.mjs',
  'mcp-sdk.mjs', 'message-control.mjs', 'messenger.mjs', 'mobile-companion.mjs',
  'mobile-run-live-activity.mjs', 'nango.mjs', 'native-agent-card-portrait.mjs', 'native-services.mjs',
  'native-workspace.mjs', 'official-feedback.mjs', 'official-openai.mjs', 'owned-workspace-approval.mjs', 'owned-workspace-relay.mjs',
  'owned-workspace-send-queue.mjs', 'owned-workspace-worker.mjs', 'paired-runner-service.mjs', 'peer-avatars.mjs',
  'pi-isolation.mjs', 'play-executor.mjs', 'play-network.mjs', 'playrooms.mjs',
  'project-resources.mjs', 'provider-approvals.mjs', 'remote-nodes.mjs', 'reply-preview.mjs', 'roomie-context.mjs',
  'roomie-executor.mjs', 'roomie.mjs', 'run-phase.mjs', 'runtime-manifest.mjs', 'runtime.mjs',
  'store.mjs', 'support-issues.mjs', 'support-skills.mjs', 'task-identity.mjs',
  'tool-sessions.mjs', 'unread.mjs', 'vault.mjs', 'web-approval.mjs',
  'web-settings.mjs', 'web-tools.mjs', 'web-url.mjs', 'workspace-agent-chats.mjs',
  'workspace-guide.mjs'
]);

export const bundledRuntimeFiles = Object.freeze([
  'agent-card-portrait.mjs', 'dsh-worker.mjs', 'i18n.mjs', 'integration-sdks.mjs',
  'web-providers.mjs'
]);
