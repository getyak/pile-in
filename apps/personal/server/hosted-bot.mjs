// In-memory DSH session per official Web turn. No desktop worker, file system,
// tools, credentials from the owner, or implicit provider retries on this path.
import { randomUUID } from 'node:crypto';
import { Context } from '@deepseek-ai/cordis';
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm';

const plugins = await Promise.all([
  import('@deepseek-ai/dsh-session-data-persisted'), import('@deepseek-ai/dsh-session-projection'),
  import('@deepseek-ai/dsh-session-store'), import('@deepseek-ai/dsh-llm'), import('@deepseek-ai/dsh-system-prompt'),
  import('@deepseek-ai/dsh-tools'), import('@deepseek-ai/dsh-tool-registry-native'),
  import('@deepseek-ai/dsh-agent'), import('@deepseek-ai/dsh-agent-loop'),
]);

export async function runHostedBot(model, messages, dispatch) {
  const ctx = new Context();
  let handle, result, dispatched = false;
  class HostedAdapter extends LlmAdapter {
    async *stream(options) {
      // A ledger reservation covers exactly one HTTP call. The parent owns the
      // reviewed system prompt, prior turns, budget, redaction and processor.
      if (dispatched) throw new Error('Replay requires a new reservation');
      const current = options.messages.at(-1);
      if (current.role !== 'user') throw new Error('Expected an owner message');
      const content = current.content.filter(part => part.type === 'text').map(part => part.text).join('');
      if (content !== messages.at(-1).content) throw new Error('Unexpected message projection');
      dispatched = true;
      result = await dispatch([...messages.slice(0, -1), { role: 'user', content }]);
      if (result.status === 'completed') {
        yield { type: 'block-start', index: 0, blockType: 'text' };
        yield { type: 'text-delta', index: 0, text: result.reply };
        yield { type: 'block-end', index: 0, block: { type: 'text', text: result.reply } };
      }
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }
  try {
    for (const plugin of plugins) {
      const registration = await ctx.plugin(plugin.default ?? plugin, {});
      if (registration?.error) throw registration.error;
    }
    ctx.llm.registerAdapter(['pile-hosted'], new HostedAdapter());
    handle = await ctx.agents.create({ sessionId: randomUUID(), agentOptions: { provider: 'pile-hosted', model } });
    handle.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: messages.at(-1).content }] }));
    await handle.agent.whenIdle();
    if (result && result.status !== 'completed') return result;
    const log = handle.agent.session.surface.log;
    const last = log.findLast(event => event.type === 'assistant/message')?.data.message;
    if (!result || last?.content[0]?.text !== result.reply) throw new Error('Missing DSH response');
    return { ...result, reply: last.content[0].text };
  } finally {
    try { await handle?.dispose(); } finally { await ctx.fiber.dispose(); }
  }
}
