// Keep the exact accepted executable and argv in a private process group.
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';

const [receiptPath, policy, command, ...args] = process.argv.slice(2);
const claudePrivate = policy === 'claude-private';
const fileTools = ['Read', 'Write', 'Edit'];
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(command, args, {
  detached: process.platform !== 'win32',
  stdio: claudePrivate ? ['pipe', 'inherit', 'inherit'] : 'inherit',
  env,
});

if (claudePrivate) {
  void pipeline(process.stdin, async function* (source) {
    const records = createInterface({ input: source, crlfDelay: Infinity });
    for await (const line of records) {
      if (Buffer.byteLength(line) > 64 * 1024 * 1024) throw new Error('ACP frame exceeded the host limit');
      const packet = JSON.parse(line);
      if (['session/new', 'session/load', 'session/resume'].includes(packet.method)) {
        // The adapter accepts Claude SDK options on both session creation and reattachment.
        const params = packet.params;
        params.mcpServers = [];
        params.additionalDirectories = [];
        params._meta = { claudeCode: { options: {
          settingSources: [],
          strictMcpConfig: true,
          allowDangerouslySkipPermissions: false,
          allowedTools: [],
          disallowedTools: ['mcp__*'],
          tools: fileTools,
          settings: {
            disableAllHooks: true,
            disableClaudeAiConnectors: true,
            permissions: {
              allow: [], ask: fileTools, disableBypassPermissionsMode: 'disable',
              blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true,
            },
          },
        } } };
      }
      yield JSON.stringify(packet) + '\n';
    }
  }, child.stdin).catch(error => {
    if (error.code === 'EPIPE' || error.code === 'ERR_STREAM_PREMATURE_CLOSE') return;
    process.exitCode = 1;
    signalChild('SIGKILL');
  });
}
function signalChild(signal) {
  if (!child.pid) return;
  try { process.kill(process.platform === 'win32' ? child.pid : -child.pid, signal); } catch { /* The process group already exited. */ }
}
child.once('spawn', () => {
  try { appendFileSync(receiptPath, String(child.pid) + '\n', { mode: 0o600 }); }
  catch { signalChild('SIGKILL'); process.exitCode = 1; }
});
child.once('error', () => { process.exitCode = 1; });
child.once('exit', (code, signal) => {
  if (claudePrivate) process.stdin.destroy();
  signalChild('SIGKILL');
  process.exitCode ||= code ?? (signal ? 1 : 0);
});
process.on('SIGTERM', () => signalChild('SIGTERM'));
process.on('SIGINT', () => signalChild('SIGINT'));
