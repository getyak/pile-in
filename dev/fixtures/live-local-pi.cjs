const mode = process.env.FIXTURE_MODE;
const trace = require('node:path').join(__dirname, 'trace.json');
const fs = require('node:fs');
const args = process.argv.slice(2);
const write = (x) => process.stdout.write(JSON.stringify(x) + '\n');
if (args.includes('--version')) console.log('pi 0.85.1');
else if (args.includes('rpc')) {
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (line) => {
    const c = JSON.parse(line);
    write({
      id: c.id,
      success: true,
      data: {
        models: [
          'model-a',
          'model-b',
          ...(mode === 'catalog' ? Array.from({ length: 500 }, (_, i) => 'catalog-' + i) : []),
        ].map((id) => ({
          provider: 'fixture',
          id,
          reasoning: true,
          headers: { Authorization: 'SYNTHETIC_SECRET' },
          transportPadding: 'x'.repeat(mode === 'catalog' ? 500 : 0),
          thinkingLevelMap: { minimal: null, xhigh: 'high' },
        })),
      },
    });
  });
} else {
  let prompt = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (x) => (prompt += x));
  process.stdin.on('end', () => {
    fs.writeFileSync(trace, JSON.stringify({ args, prompt }));
    if (mode === 'lifecycle-noise')
      for (let n = 0; n < 100; n++)
        write({
          type: 'turn_end',
          message: {
            role: 'toolResult',
            content: [{ type: 'text', text: 'PRIVATE_TOOL_RESULT'.repeat(1700) }],
          },
        });
    write({ type: 'agent_start' });
    write({ type: 'message_start', message: { role: 'assistant' } });
    const bytes = Buffer.from(
      JSON.stringify({
        type: 'message_update',
        assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'hello 🌿' },
      }) + '\n',
    );
    const at = bytes.indexOf(Buffer.from('🌿')) + 1;
    process.stdout.write(bytes.subarray(0, at));
    setTimeout(() => {
      process.stdout.write(bytes.subarray(at));
      write({
        type: 'message_update',
        assistantMessageEvent: { type: 'thinking_delta', delta: 'PRIVATE_REASONING_NOT_FOR_UI' },
      });
    }, 20);
    setTimeout(() => {
      write({
        type: 'message_end',
        message: {
          role: 'assistant',
          provider: 'fixture',
          model: 'model-a',
          stopReason: ['error', 'auth'].includes(mode) ? 'error' : 'stop',
          errorMessage: mode === 'auth' ? '401 Invalid API Key SYNTHETIC_PRIVATE_VALUE' : '',
          content: [
            {
              type: 'text',
              text: mode === 'oversized-final' ? 'x'.repeat(10000) : 'authoritative final reply',
            },
          ],
        },
      });
      write({ type: 'agent_end' });
      write({ type: 'agent_settled' });
    }, 90);
  });
}
