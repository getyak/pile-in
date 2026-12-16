import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { syntheticLocalProbe } from './local-reply.mjs';

// This fixture only implements one-shot exec, never a resumable app-server.
export async function nativeCodexFixture(directory, { model, reply, expectedText, guest = false }, base = process.env) {
  // Guest execution pins a specific read-only CLI. For a direct message use
  // the same single-turn version as the local registration fixture.
  const version = guest ? '0.163.0' : '1.2.3';
  const home = join(directory, 'codex-home');
  const command = join(directory, 'synthetic-codex.mjs');
  await mkdir(home, { mode: 0o700 });
  await writeFile(join(home, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'synthetic-local-only' }), { mode: 0o600 });
  await writeFile(join(home, 'config.toml'), `model=${JSON.stringify(model)}
model_provider="openai"
model_reasoning_effort="medium"
`, { mode: 0o600 });
  await writeFile(command, `#!${process.execPath}
const args = process.argv.slice(2);
const out = value => console.log(JSON.stringify(value));
if (args.includes('--version')) console.log('codex ${version}-synthetic');
else if (args.includes('--help')) console.log('--ignore-user-config --ignore-rules');
else if (args[0] === 'login') console.log('Logged in');
else if (args[0] === 'features') console.log('apps browser_use browser_use_external computer_use view_image shell_tool unified_exec multi_agent plugins remote_plugin in_app_browser memories hooks skill_search skip_host_skill_discovery');
else if (args[0] === 'mcp') out([]);
else if (args.includes('exec')) {
  let prompt = '';
  for await (const chunk of process.stdin) prompt += chunk;
  const probe = prompt.startsWith('Pile In text reply check.');
  if (!probe && !prompt.includes(${JSON.stringify(expectedText)})) process.exit(1);
  const text = probe
    ? (await (${syntheticLocalProbe})({ prompt })).markdown
    : ${JSON.stringify(reply)};
  out({ type: 'item.completed', item: { type: 'agent_message', text } });
  out({ type: 'turn.completed' });
} else process.exitCode = 1;
`, { mode: 0o700 });
  // Keep the test process and real CLI mode untouched. The child must not
  // inherit an account or route that conflicts with the synthetic file login.
  const env = { ...base };
  for (const key of Object.keys(env)) {
    if (/^(CODEX|OPENAI|CHATGPT|ANTHROPIC|CLAUDE|GEMINI|OPENCODE|PI)_/.test(key)) delete env[key];
  }
  for (const agent of ['PI', 'CLAUDE', 'GEMINI', 'OPENCODE']) {
    env[`AGENTSTUDIO_${agent}_BIN`] = join(directory, `unavailable-${agent}`);
  }
  return { ...env, AGENTSTUDIO_CODEX_BIN: command, CODEX_HOME: home,
    CLAUDE_CONFIG_DIR: join(directory, 'claude'), PI_CODING_AGENT_DIR: join(directory, 'pi') };
}
