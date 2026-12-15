export const syntheticLocalProbe = async ({ prompt }) => ({
  markdown: JSON.stringify({ challenge: prompt.split('\nchallenge: ')[1], example: 'code' }),
});

// Standalone CLI for native acceptance. It cannot execute a chat turn.
export const syntheticCodex = `#!${process.execPath}
const command = process.argv[2];
if (command === '--version') console.log('codex 1.2.3');
else if (command === 'login') console.log('Logged in');
else if (command === 'features') console.log('apps browser_use browser_use_external computer_use view_image shell_tool unified_exec multi_agent plugins remote_plugin in_app_browser memories hooks skill_search');
else if (command === 'mcp') console.log('[]');
else if (command === 'exec') {
  let prompt = '';
  process.stdin.on('data', data => { prompt += data; });
  process.stdin.on('end', async () => {
    if (!prompt.startsWith('Pile In text reply check.')) process.exit(1);
    const result = await (${syntheticLocalProbe})({ prompt });
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: result.markdown } }));
    console.log(JSON.stringify({ type: 'turn.completed' }));
  });
} else process.exitCode = 1;
`;
