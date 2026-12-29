import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { serverNamespaces } from '@agentstudio/i18n';

const root = new URL('../../../', import.meta.url);
const prefix = 'agentroom-runner/';
const entry = 'paired-runner-cli.mjs';
export const pairedRunnerRuntimeFiles = Object.freeze([
  'acp-client.mjs', 'agent-binding-identity.mjs', 'agent-info.mjs', 'agent-profiles.mjs', 'agent-workspaces.mjs',
  'agentroom-pi-receipt.mjs', 'agentroom-pi-tools.mjs', 'agentroom-tool-proxy.mjs', 'artifact-store.mjs', 'artifact-tools.mjs',
  'codex-isolation.mjs', 'conversation-codex.mjs', 'conversation-pi.mjs', 'conversation-order.mjs', 'decision-views.mjs', 'decisions.mjs',
  'chat-attachments.mjs', 'federated-agent-artifacts.mjs', 'federated-workspace-edits.mjs', 'library-material-index.mjs', 'local-agent-ids.mjs', 'local-agents.mjs', 'local-harness.mjs', 'local-ui-tools.mjs', 'loopback.mjs', 'mcp-access.mjs', 'web-tools.mjs', 'web-url.mjs', entry,
  'friends-message-media.mjs', 'paired-runner-worker.mjs', 'pi-isolation.mjs', 'play-executor.mjs', 'run-phase.mjs', 'native-workspace.mjs', 'store.mjs', 'task-identity.mjs', 'tool-sessions.mjs', 'chat-tool-transport.mjs', 'vault.mjs',
]);
const compress = promisify(gzip);
const blockSize = 512;
let archive;

// The downloadable package contains only fixed regular-file paths from this checkout.
function tarMember(name, contents, mode) {
  const header = Buffer.alloc(blockSize);
  const octal = (offset, width, value) => header.write(value.toString(8).padStart(width - 1, '0') + '\0', offset, width, 'ascii');
  header.write(prefix + name, 0, 100, 'ascii');
  octal(100, 8, mode);
  octal(108, 8, 0);
  octal(116, 8, 0);
  octal(124, 12, contents.length);
  octal(136, 12, 0);
  header.fill(32, 148, 156);
  header.write('0', 156, 1, 'ascii');
  header.write('ustar\0' + '00', 257, 8, 'ascii');
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return [header, contents, Buffer.alloc((blockSize - contents.length % blockSize) % blockSize)];
}

// The archive carries no workspace package, so it ships a translator of its own: the server's shipped
// language, with no request scope and no other language to fall back to. Every message the archived
// modules render has to live in a server namespace, or the runner would answer with a raw id.
function runnerTranslator(files) {
  const catalogs = Object.fromEntries(Object.entries(serverNamespaces).map(([name, catalog]) => [name, catalog['zh-Hans']]));
  for (const { name, contents } of files) {
    for (const match of contents.toString('utf8').matchAll(/\bt\(\s*['"]([a-z][a-z0-9]*)\.[A-Za-z0-9.]+['"]/g)) {
      if (!Object.hasOwn(catalogs, match[1])) throw new Error(`${name} renders a ${match[1]} message, which the runner's translator does not carry`);
    }
  }
  const json = JSON.stringify(catalogs).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `// Generated for the downloadable runner; the workspace package is not part of the archive.
const catalogs = ${json};
const interpolate = (text, params) => (params ? text.replace(/\\{(\\w+)\\}/g, (whole, name) => (params[name] === undefined ? whole : String(params[name]))) : text);
export function activeServerLocale() { return 'zh-Hans'; }
export function t(id, params) {
  const separator = id.indexOf('.');
  const message = separator > 0 ? catalogs[id.slice(0, separator)]?.[id.slice(separator + 1)] : undefined;
  if (message === undefined) return id;
  return interpolate(typeof message === 'object' && message !== null ? message.other : message, params);
}
export function withRequestLocale(_headers, run) { return run(); }
`;
}

async function buildArchive() {
  const files = await Promise.all(pairedRunnerRuntimeFiles.map(async name => ({ name, contents: await readFile(new URL(name, import.meta.url)) })));
  const sources = await Promise.all([
    ...files.map(({ name, contents }) => tarMember(name, contents, 0o644)),
    tarMember('i18n.mjs', Buffer.from(runnerTranslator(files)), 0o644),
    readFile(new URL('LICENSE', root)).then(contents => tarMember('LICENSE', contents, 0o644)),
    readFile(new URL('docs/personal/paired-runner.md', root)).then(contents => tarMember('README.md', contents, 0o644)),
  ]);
  const launcher = tarMember('runner.mjs', Buffer.from(`#!/usr/bin/env node\nimport './${entry}';\n`), 0o755);
  const codeRevision = createHash('sha256').update(Buffer.concat(sources.flat())).digest('hex');
  const version = tarMember('VERSION', Buffer.from(`AgentRoom Runner protocol 1\nSource SHA-256: ${codeRevision}\n`), 0o644);
  const body = await compress(Buffer.concat([...launcher, ...version, ...sources.flat(), Buffer.alloc(2 * blockSize)]));
  return { body, etag: `"${createHash('sha256').update(body).digest('hex')}"` };
}

export async function pairedRunnerArchive() {
  archive ??= buildArchive().catch(error => { archive = undefined; throw error; });
  return archive;
}
