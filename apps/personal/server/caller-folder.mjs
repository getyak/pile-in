import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { APIError, digest } from './store.mjs';
import { t } from './i18n.mjs';

const denied = () => new APIError(403, 'folder_unavailable', t('serverconnect.callerfolder.unavailable'));
const conflict = () => new APIError(409, 'folder_changed', t('serverconnect.callerfolder.changed'));
const schema = (name, description, fields) => ({
  name, description, inputSchema: { type: 'object', additionalProperties: false, required: fields,
    properties: Object.fromEntries(fields.map(field => [field, { type: 'string' }])) },
});
export const callerFolderTools = [
  schema('folder_list', 'List the relative paths in the caller’s approved text snapshot.', []),
  schema('folder_search', 'Find a literal substring in the caller’s approved files. Returns paths and line numbers.', ['query']),
  schema('folder_read', 'Read an approved text file using its exact relative path.', ['path']),
  schema('folder_propose_edit', 'After folder_read, propose the full new text for that file. Only the caller can apply it.', ['path', 'text']),
];
const allowedText = (store, value) => typeof value === 'string' && value.isWellFormed() &&
  !/[\0\p{Bidi_Control}]|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:password|credential|secret|auth[_-]?token|access[_-]?token|refresh[_-]?token|api[_-]?key|private[_-]?key)["']?\s*[:=]|\b(?:sk-|ghp_|github_pat_|AKIA)[a-zA-Z0-9_-]{10,}/iu.test(value) &&
  store.vault.redactString(value) === value;

// Only locally enumerated regular files enter a short-lived snapshot. The remote
// peer cannot choose an OS path. Pin each parent by cwd and verify its identity.
function folderProcess() {
  const fs = require('node:fs');
  const path = require('node:path');
  const { randomUUID } = require('node:crypto');
  const { project, edit } = JSON.parse(fs.readFileSync(0, 'utf8'));
  const same = (info, item) => String(info.dev) === project.device && String(info.ino) === item.inode;
  const check = (item, name) => {
    const info = fs.lstatSync(name);
    if (!same(info, item) || !same(fs.statSync('.'), item) || !info.isDirectory() || fs.realpathSync('.') !== name) throw Error();
  };
  check(project, project.root);
  const files = [];
  let bytes = 0, visited = 0, truncated = false;
  const read = (name, inode) => {
    const fd = fs.openSync(name, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const info = fs.fstatSync(fd);
      if (!info.isFile() || !same(info, { inode }) || info.nlink !== 1 || info.size > 12288 || (info.mode & 0o7111)) throw Error();
      const data = Buffer.alloc(info.size + 1);
      if (fs.readSync(fd, data) !== info.size) throw Error();
      const text = new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(data.subarray(0, info.size));
      return { text, mode: info.mode & 0o777 };
    } finally { fs.closeSync(fd); }
  };
  function walk(item, dir, prefix, level) {
    if (level > 8) { truncated = true; return; }
    process.chdir(dir);
    check(item, dir);
    const stream = fs.opendirSync('.');
    try {
      let entry;
      while ((entry = stream.readSync())) {
        if (++visited > 3000 || files.length >= 256 || bytes >= 1024 * 1024) { truncated = true; break; }
        const name = entry.name;
        if (name.startsWith('.') || /[\\\p{Cc}\p{Cf}]/u.test(name) || prefix.length + name.length > 240 ||
          /^(?:node_modules|dist|vendor|library|build|target|coverage|out|__pycache__|private|config|keys?|auth|backups?)$|(?:secret|password|credential|token|id_rsa|id_ed25519|keychain)/i.test(name)) continue;
        let info;
        try { info = fs.lstatSync(name); } catch { continue; }
        if (String(info.dev) !== project.device || info.isSymbolicLink()) continue;
        const inode = String(info.ino);
        if (info.isDirectory()) {
          walk({ inode }, path.join(dir, name), prefix + name + '/', level + 1);
          process.chdir(dir);
          check(item, dir);
        } else if (info.isFile() && /\.(?:txt|md|mdx|ts|tsx|js|jsx|mjs|css|html|vue|svelte|py|go|rs|swift|java|kt|c|cpp|h|rb|sql|dart)$/i.test(name)) {
          try {
            const { text, mode } = read(name, inode);
            bytes += Buffer.byteLength(text);
            files.push({ path: prefix + name, text, mode, inode, parent: item.inode });
          } catch { /* Unsupported or changing files stay private. */ }
        }
      }
    } finally { stream.closeSync(); }
  }
  if (!edit) {
    walk(project, project.root, '', 0);
    process.stdout.write(JSON.stringify({ files, truncated }));
    return;
  }
  const dir = path.dirname(path.join(project.root, edit.path)), file = path.basename(edit.path);
  process.chdir(dir);
  const verify = () => {
    check({ inode: edit.parent }, dir);
    const info = fs.lstatSync(file);
    if (!info.isFile() || !same(info, edit) || info.nlink !== 1 || info.uid !== process.getuid() ||
        read(file, edit.inode).text !== edit.text || (info.mode & 0o7777) !== edit.mode) throw Error();
  };
  verify();
  const temp = '.pile-' + randomUUID();
  const fd = fs.openSync(temp, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, edit.after);
    fs.fsyncSync(fd);
    verify();
    if (fs.lstatSync(temp).ino !== fs.fstatSync(fd).ino || fs.fstatSync(fd).nlink !== 1) throw Error();
    fs.fchmodSync(fd, edit.mode);
    fs.renameSync(temp, file);
  } finally {
    fs.closeSync(fd);
    try { fs.unlinkSync(temp); } catch { /* already renamed */ }
  }
}

function run(project, edit) {
  if (process.platform === 'win32') throw denied();
  const result = spawnSync(process.execPath, ['-e', '(' + folderProcess.toString() + ')()'], {
    cwd: project.root, env: { ELECTRON_RUN_AS_NODE: '1' }, input: JSON.stringify({ project, edit }),
    stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: 7_000_000, timeout: 4500,
  });
  if (result.status !== 0) throw edit ? conflict() : denied();
  if (!edit) return JSON.parse(result.stdout);
}

export class CallerFolders {
  #offers = new Map();
  #grants = new Map();
  constructor(store, clock) { this.store = store; this.clock = clock; }

  #current(entry) {
    if (!entry || this.clock() >= entry.until) return false;
    const record = this.store.get('agent_execution_project', entry.project.id);
    return record && (record.registration ?? 'legacy') === entry.registration;
  }

  offer(projectId, owner, scopeKey, targetKey) {
    const project = this.store.get('project_resource', projectId);
    const record = this.store.get('agent_execution_project', projectId);
    const binding = this.store.get('caller_project_result_owner', projectId);
    if (!project || project.root === homedir() || !record || (binding && binding.callerMxid !== owner)) throw denied();
    const { files, truncated } = run(project);
    const safe = files.filter(file => allowedText(this.store, file.path) && allowedText(this.store, file.text));
    if (!safe.length) throw new APIError(400, 'folder_empty', t('serverconnect.callerfolder.noTextFiles'));
    const token = randomUUID();
    this.#offers.clear();
    this.#offers.set(token, { until: this.clock() + 120_000, project, registration: record.registration ?? 'legacy',
      scopeKey, targetKey, files: new Map(safe.map(file => [file.path, file])), truncated });
    setTimeout(() => this.#offers.delete(token), 120_000).unref();
    return { token, root: project.root, count: safe.length, truncated };
  }

  accept(token, call, targetKey) {
    const entry = this.#offers.get(token);
    if (!this.#current(entry) || entry.scopeKey !== call.scopeKey || entry.targetKey !== targetKey || this.#grants.size >= 100 ||
        [...this.#grants.values()].filter(grant => !grant.controller.signal.aborted).length >= 16) throw denied();
    this.#offers.delete(token);
    this.#grants.set(call.id, { ...entry, controller: new AbortController(), until: this.clock() + 900_000, read: new Set(), drafts: new Map(), replies: new Map(), budget: 32 });
    setTimeout(() => this.finish(call.id, false), 900_000).unref();
  }

  finish(callId, keepReview) {
    const entry = this.#grants.get(callId);
    if (!entry) return;
    entry.controller.abort();
    entry.files.clear();
    entry.replies.clear();
    if (!keepReview) this.#grants.delete(callId);
  }

  signal(callId) {
    return this.#grants.get(callId)?.controller.signal;
  }

  view(call) {
    const entry = this.#grants.get(call.id);
    if (!this.#current(entry)) return { active: false, drafts: [] };
    return { active: true, name: entry.project.name, count: entry.read.size, truncated: entry.truncated,
      drafts: [...entry.drafts.values()].map(({ id, path, text, after, applied }) => ({ id, path, before: text, after, applied })) };
  }

  review(call, choice, id) {
    const entry = this.#grants.get(call.id);
    if (choice === 'stop') { this.finish(call.id, false); return; }
    if (!this.#current(entry) || call.receipt?.state !== 'succeeded') throw denied();
    const edit = [...entry.drafts.values()].find(item => item.id === id);
    if (!edit || edit.applied) throw denied();
    if (choice === 'dismiss') entry.drafts.delete(edit.path);
    else if (choice === 'apply') { run(entry.project, edit); edit.applied = true; }
    else throw denied();
  }

  execute(call, event) {
    const entry = this.#grants.get(call.id);
    if (!this.#current(entry) || entry.controller.signal.aborted || (call.receipt && !['pending', 'allowed', 'running'].includes(call.receipt.state))) throw denied();
    const { name, args, nonce } = event;
    const signature = digest(JSON.stringify([name, args]));
    const previous = entry.replies.get(nonce);
    if (previous && previous.signature === signature) return previous.value;
    if (previous || --entry.budget < 0) throw denied();
    const definition = callerFolderTools.find(tool => tool.name === name);
    if (!definition || !args || typeof args !== 'object' || Array.isArray(args) ||
      Object.keys(args).length !== definition.inputSchema.required.length ||
      !definition.inputSchema.required.every(key => typeof args[key] === 'string')) throw denied();
    let value;
    if (name === 'folder_list') {
      const paths = [];
      for (const path of entry.files.keys()) {
        if (Buffer.byteLength(JSON.stringify(paths)) + Buffer.byteLength(path) > 11000) break;
        paths.push(path);
      }
      value = { paths, truncated: entry.truncated || paths.length !== entry.files.size };
    } else if (name === 'folder_search') {
      if (!args.query.trim() || args.query.length > 100) throw denied();
      const matches = [];
      for (const file of entry.files.values()) {
        const index = file.text.indexOf(args.query);
        if (index >= 0) matches.push({ path: file.path, line: file.text.slice(0, index).split('\n').length });
        if (matches.length >= 16) break;
      }
      value = { matches, truncated: entry.truncated || matches.length === 16 };
    } else {
      const file = entry.files.get(args.path);
      if (!file) throw denied();
      if (name === 'folder_read') {
        entry.read.add(file.path);
        value = { path: file.path, text: file.text };
      } else {
        if (!entry.read.has(file.path) || !args.text.trim() || args.text === file.text || !allowedText(this.store, args.text) ||
          Buffer.byteLength(args.text) > 12288 || entry.drafts.size >= 5 || entry.drafts.has(file.path)) throw denied();
        entry.drafts.set(file.path, { ...file, id: randomUUID(), after: args.text });
        value = { path: file.path, proposed: true, applied: false };
      }
    }
    if (Buffer.byteLength(JSON.stringify(value)) > 20000) throw denied();
    entry.replies.set(nonce, { signature, value });
    return value;
  }
}
