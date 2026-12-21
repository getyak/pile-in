// Native-only composition over the same owner-scoped services as CLI Agents.
// Every lookup starts from the authenticated session, never from a model-supplied chat id.
import { runFailure } from './execution-failure.mjs';
import { publicGuideChapter, topics } from './support-skills.mjs';
import { ownerWorkspaceRun } from './agent-workspaces.mjs';
import { APIError } from './store.mjs';
import { validateArtifactInput } from './artifact-tools.mjs';

const text = { type: 'string', minLength: 1 };
const identifier = { ...text, maxLength: 200 };
const cursor = { type: 'integer', minimum: 0 };
const action = { contactId: identifier, text: { ...text, maxLength: 16000 } };
const tool = (name, description, properties = {}, required = Object.keys(properties)) => ({
  name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false },
});
const hostName = name => name === 'send_message' ? 'pile_send_message' : name === 'mcp_request' ? 'pile_mcp_call' : name;
const unavailable = () => { throw new APIError(403, 'operation_unavailable', 'This operation is unavailable in the current chat.'); };
const draftName = name => {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new APIError(400, 'invalid_name', 'Use a kebab-case name.');
  return name;
};

export function dshTools({ store, chat, mcp, catalog }) {
  const has = name => catalog.some(item => item.name === name);
  const tools = [
    tool('pile_capabilities', 'List chat tools and authorized service names. Discovery checks live availability.'),
    tool('pile_docs', 'Read one reviewed public Pile In manual chapter. Never accepts paths.', { topic: { type: 'string', enum: topics } }),
    tool('pile_diagnostics', 'Check this owner chat’s model connection and last failure code. No message bodies or credentials.'),
    tool('pile_context', 'Get current message, quote reference, Agent and audience IDs for this chat.'),
    tool('pile_connect', 'Show a button to choose services on this reply. Only the owner can grant access.'),
    ...(mcp ? [
      tool('pile_mcp_describe', 'Refresh one allowed MCP tool and return its schema and catalog fingerprint.', { connectionId: identifier, toolName: identifier }),
      tool('pile_operation_status', 'Check a current-turn MCP operation without redispatching.', { operationId: identifier }),
      tool('pile_read_result', 'Read JSON evidence from an approved operation in this turn. Continue with nextCursor until null.', { operationId: identifier, cursor }, ['operationId']),
      tool('pile_cite', 'Check a verbatim excerpt or source URL against returned text in this operation.', { operationId: identifier, quote: text }),
    ] : []),
    ...(has('send_direct_message') ? [
      tool('pile_share_preview', 'Check whether a direct message to another Agent can be proposed. Returns a preview only.', action),
      tool('pile_handoff', 'Request approval for an Agent-to-Agent message. Delivery does not start the recipient.', action),
      tool('pile_handoff_status', 'Check a handoff decision by ID in this chat. Delivery alone proves no work was done.', { decisionId: identifier }),
    ] : []),
    ...(has('reply_with_files') ? [
      tool('pile_skill_draft', 'Stage one reviewable Skill markdown file with this reply. Does not install it. Use a kebab-case name.', { name: identifier, description: text, instructions: text }),
      tool('pile_connector_draft', 'Stage an inert HTTPS connector proposal as JSON with this reply. No credentials or URL parameters. Never sends a request.', {
        name: identifier, method: { type: 'string', enum: ['GET', 'POST'] }, url: text, purpose: text,
      }),
    ] : []),
  ];
  const byName = new Map(tools.map(t => [t.name, t]));
  const validate = (context, name, args) => {
    validateArtifactInput(byName.get(name).inputSchema, args);
    return chat.context(context);
  };
  const call = async (context, name, args, callId) => {
    const { thread, run, audienceIds } = validate(context, name, args);
    switch (name) {
      case 'pile_capabilities':
        return {
          tools: [...catalog, ...tools].map(t => hostName(t.name)),
          webProviders: Object.fromEntries(catalog.filter(t => t.name === 'web_search' || t.name === 'web_fetch')
            .map(t => [t.name, t.inputSchema.properties.provider.enum])),
          services: mcp ? store.list('connection').filter(c => c.type === 'mcp' && mcp.allowed(c.id, thread.id, run.contactId))
            .map(({ id, name }) => ({ connectionId: id, name })) : [],
        };
      case 'pile_docs':
        return publicGuideChapter(args.topic) ?? { status: 'unavailable' };
      case 'pile_diagnostics': {
        if (!ownerWorkspaceRun(thread, run)) unavailable();
        const previous = thread.runs.findLast(item => item.contactId === run.contactId && item.id !== run.id && ['blocked', 'failed', 'unknown'].includes(item.status));
        const profile = store.get('dsh_profile', run.contactSnapshot.modelProfileId);
        return { harness: 'dsh', model: profile?.model, verifiedAt: profile?.verifiedAt, lastFailure: runFailure(previous) ??
          (previous?.failureCode === 'dsh_provider_error' ? 'dsh_provider_error' : previous?.status ?? null) };
      }
      case 'pile_context': {
        const message = thread.messages.find(m => m.id === run.messageId);
        return { chatId: thread.id, kind: thread.kind, agentId: run.contactId, messageId: run.messageId,
          quotedMessageId: message?.replyTo, audienceIds };
      }
      case 'pile_connect':
        return { status: 'owner_setup_required', granted: false, notice: 'Explain which service is needed. The owner can open chat tools under this reply.' };
      case 'pile_mcp_describe': {
        const found = await mcp.search(context, { connectionId: args.connectionId, query: args.toolName });
        return found.tools.find(t => t.name === args.toolName) ?? { status: 'unavailable', truncated: found.truncated };
      }
      case 'pile_operation_status':
      case 'pile_read_result':
      case 'pile_cite': {
        const child = thread.runs.find(r => r.id === args.operationId);
        if (!child || store.get('mcp_request', child.id)?.parentRunId !== run.id || !mcp.assertRequest(thread, child)) unavailable();
        const status = { operationId: child.id, status: child.status, delivery: child.deliveryState };
        const result = child.remoteReceipt?.result;
        if (name === 'pile_operation_status' || child.status !== 'completed' || result == null) return status;
        if (name === 'pile_cite') {
          const block = result.content?.findIndex?.(item => typeof item?.text === 'string' && item.text.includes(args.quote)) ?? -1;
          return block < 0 ? { ...status, matched: false } : { ...status, matched: true, block, quote: args.quote };
        }
        const source = JSON.stringify(result);
        const start = args.cursor ?? 0;
        if (start > source.length) unavailable();
        let end = Math.min(source.length, start + 16000);
        if (/[\uD800-\uDBFF]/.test(source[end - 1])) end--;
        return { ...status, text: source.slice(start, end), nextCursor: end < source.length ? end : null };
      }
      case 'pile_share_preview': {
        const { preview } = chat.prepare(chat.context(context), 'send_direct_message', args);
        return { preview: store.vault.redact(preview), sent: false };
      }
      case 'pile_handoff': return chat.call(context, 'send_direct_message', args, callId);
      case 'pile_handoff_status': {
        const decision = thread.decisions.find(d => d.id === args.decisionId && d.kind === 'chat_action');
        const record = store.get('chat_action', args.decisionId);
        if (!decision || record?.name !== 'send_direct_message' || !thread.runs.some(r => r.id === decision.runId &&
            r.contactId === run.contactId && r.contactSnapshot?.modelProfileId === run.contactSnapshot.modelProfileId)) unavailable();
        return { state: decision.state, delivery: decision.deliveryState, outcome: decision.actionState, recipientExecution: 'not_requested' };
      }
      case 'pile_skill_draft': {
        const markdown = `---\nname: ${draftName(args.name)}\ndescription: ${JSON.stringify(args.description)}\n---\n\n${args.instructions}\n`;
        return chat.stageReplyFiles(context, { files: [{ name: 'SKILL.md', text: markdown }] });
      }
      case 'pile_connector_draft': {
        const url = URL.parse(args.url);
        if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) {
          throw new APIError(400, 'invalid_endpoint', 'Provide a credential-free HTTPS URL without a query or fragment.');
        }
        const proposal = { draft: true, name: draftName(args.name), purpose: args.purpose, method: args.method, url: url.href };
        return chat.stageReplyFiles(context, { files: [{ name: proposal.name + '.json', text: JSON.stringify(proposal, null, 2) }] });
      }
      default: unavailable();
    }
  };
  return { tools, has: name => byName.has(name), validate, call };
}
