import { t } from './i18n.mjs';
import { randomBytes, randomUUID, createCipheriv, createDecipheriv, createHmac } from 'node:crypto';
import { mkdirSync, chmodSync, lstatSync, readFileSync, readdirSync, openSync, writeFileSync, fsyncSync, closeSync, linkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { APIError } from './store.mjs';

const unavailable = () => new APIError(503, 'credential_vault_unavailable', t('servererrors.credentialVaultUnavailable'));
const bindingFor = (connection) => ({ connectionId: connection.id, type: connection.type, url: connection.url, version: connection.credentialVersion || 1 });

export function validateBearerToken(token) {
  if (token === undefined || token === '') return null;
  if (typeof token !== 'string' || token.length < 8 || token.length > 8000 || !/^[\x21-\x7e]+$/.test(token)) {
    throw new APIError(400, 'invalid_bearer_token', t('servererrors.invalidBearerToken'));
  }
  return token;
}

function syncDirectory(path) {
  // Directory fsync is a POSIX durability step. Windows cannot open a directory
  // handle for fsync (EPERM), and the immutable hard-link creation below is what
  // prevents an existing key or credential from being overwritten.
  if (process.platform === 'win32') return;
  const fd = openSync(path, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

// Immutable creation through an exclusive hard link: no existing key/credential
// can be overwritten, including when fsync or creation fails midway.
function durableCreate(directory, filename, bytes) {
  const temporary = join(directory, `.new-${randomUUID()}`), target = join(directory, filename);
  let fd;
  try {
    fd = openSync(temporary, 'wx', 0o600); writeFileSync(fd, bytes); fsyncSync(fd); closeSync(fd); fd = undefined;
    linkSync(temporary, target); syncDirectory(directory);
  } finally {
    if (fd !== undefined) closeSync(fd);
    try { unlinkSync(temporary); syncDirectory(directory); } catch { /* keep the original durable file on cleanup failure */ }
  }
}

export class CredentialVault {
  constructor(dataDir) {
    this.directory = join(dataDir, 'vault'); this.recordsDirectory = join(this.directory, 'credentials');
    this.keyPath = join(this.directory, 'master.key'); this.secrets = new Set(); this.blocked = false;
    for (const directory of [this.directory, this.recordsDirectory]) {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const info = lstatSync(directory);
      if (!info.isDirectory() || info.isSymbolicLink()) throw unavailable();
      chmodSync(directory, 0o700);
    }
    const records = this.recordNames();
    try {
      if (records.length) for (const name of records) this.decrypt(this.readRecord(name.slice(0, -5)));
      else if (this.keyExists()) this.loadKey();
    } catch { this.blocked = true; }
  }

  recordNames() { return readdirSync(this.recordsDirectory).filter((name) => /^cred_[a-f0-9-]+\.json$/.test(name)); }

  keyExists() {
    try { lstatSync(this.keyPath); return true; }
    catch (error) { if (error.code === 'ENOENT') return false; throw unavailable(); }
  }

  assertPrivateLocation() {
    const root = spawnSync('git', ['-C', this.directory, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', timeout: 3000 });
    if (root.error) throw new APIError(503, 'vault_location_unverified', t('servererrors.vaultLocationUnverified'));
    if (root.status !== 0) return;
    const ignored = spawnSync('git', ['-C', root.stdout.trim(), 'check-ignore', '--quiet', '--', this.keyPath], { encoding: 'utf8', timeout: 3000 });
    if (ignored.status !== 0) throw new APIError(400, 'unsafe_vault_location', t('servererrors.unsafeVaultLocation'));
  }

  loadKey(create = false) {
    if (this.blocked) throw unavailable();
    if (!this.keyExists()) {
      if (!create || this.recordNames().length) throw unavailable();
      this.assertPrivateLocation();
      durableCreate(this.directory, 'master.key', randomBytes(32));
    }
    try {
      const info = lstatSync(this.keyPath);
      if (!info.isFile() || info.isSymbolicLink() || info.size !== 32) throw unavailable();
      chmodSync(this.keyPath, 0o600);
      const key = readFileSync(this.keyPath);
      if (key.length !== 32) throw unavailable();
      return key;
    } catch { throw unavailable(); }
  }

  fingerprint(token, type, url) { return createHmac('sha256', this.loadKey(true)).update(JSON.stringify({ token, type, url })).digest('hex'); }

  recordPath(ref) {
    if (!/^cred_[a-f0-9-]+$/.test(ref)) throw unavailable();
    return join(this.recordsDirectory, `${ref}.json`);
  }

  readRecord(ref) {
    try {
      const path = this.recordPath(ref), info = lstatSync(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 24_000) throw unavailable();
      chmodSync(path, 0o600);
      const record = JSON.parse(readFileSync(path, 'utf8'));
      if (record.format !== 1 || record.ref !== ref || !record.binding) throw unavailable();
      return record;
    } catch { throw unavailable(); }
  }

  openLocalRecord(record, binding) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.loadKey(), Buffer.from(record.iv, 'base64'));
      decipher.setAAD(Buffer.from(JSON.stringify(binding))); decipher.setAuthTag(Buffer.from(record.tag, 'base64'));
      return JSON.parse(Buffer.concat([decipher.update(Buffer.from(record.ciphertext, 'base64')), decipher.final()]).toString());
    } catch { throw unavailable(); }
  }

  sealLocalRecord(value, binding) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.loadKey(true), iv);
    cipher.setAAD(Buffer.from(JSON.stringify(binding)));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
  }

  decrypt(record) {
    try {
      const clear = this.openLocalRecord(record, record.binding);
      const token = validateBearerToken(clear.token);
      if (!token) throw unavailable();
      this.secrets.add(token); return token;
    } catch { throw unavailable(); }
  }

  create(token, connection) {
    const ref = `cred_${randomUUID()}`, binding = bindingFor(connection);
    const record = { format: 1, ref, binding, ...this.sealLocalRecord({ token }, binding) };
    durableCreate(this.recordsDirectory, `${ref}.json`, JSON.stringify(record));
    this.secrets.add(token); return ref;
  }

  authorization(connection) {
    if (!connection.credentialRef) return {};
    const record = this.readRecord(connection.credentialRef);
    if (JSON.stringify(record.binding) !== JSON.stringify(bindingFor(connection))) throw new APIError(409, 'credential_binding_changed', t('servererrors.credentialBindingChanged'));
    return { Authorization: `Bearer ${this.decrypt(record)}` };
  }

  redactString(value, extraToken) {
    return redactText(value, this.redactionTokens(extraToken));
  }

  redactionTokens(extraToken) {
    const tokens = [...this.secrets];
    if (extraToken) tokens.push(extraToken);
    return tokens.sort((a, b) => b.length - a.length);
  }

  redact(value, extraToken) {
    // The same response can contain thousands of field names. Take a new
    // snapshot on every call, not on every key and string in that response.
    return redactCopy(value, this.redactionTokens(extraToken));
  }

  remove(ref) {
    try { unlinkSync(this.recordPath(ref)); syncDirectory(this.recordsDirectory); }
    catch (error) { if (error.code !== 'ENOENT') throw new APIError(503, 'credential_cleanup_pending', t('servererrors.credentialCleanupPending')); }
  }

  removeForConnection(connectionId) {
    for (const name of this.recordNames()) {
      const ref = name.slice(0, -5), record = this.readRecord(ref);
      if (record.binding.connectionId === connectionId) this.remove(ref);
    }
  }

  close() { this.secrets.clear(); }
}

function redactText(value, tokens) {
  for (const token of tokens) {
    if (value.includes(token)) value = value.replaceAll(token, '[REDACTED]');
  }
  return value;
}

function redactCopy(value, tokens) {
  if (typeof value === 'string') return redactText(value, tokens);
  if (Array.isArray(value)) return value.map(entry => redactCopy(entry, tokens));
  if (!value || typeof value !== 'object') return value;
  const copy = {};
  for (const key of Object.keys(value)) {
    const name = redactText(key, tokens);
    const item = redactCopy(value[key], tokens);
    // Keep the own-property semantics of Object.fromEntries for arbitrary JSON.
    if (name === '__proto__') Object.defineProperty(copy, name, { value: item, enumerable: true, writable: true, configurable: true });
    else copy[name] = item;
  }
  return copy;
}
