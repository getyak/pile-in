import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { stat, realpath, access, constants } from 'node:fs/promises';
import { isAbsolute, parse } from 'node:path';
import { randomUUID } from 'node:crypto';
import { APIError } from './store.mjs';
import { t } from './i18n.mjs';

const exec = promisify(execFile);
const session = randomUUID();
const states = { 10: 'offline', 11: 'denied', 12: 'missing', 13: 'ambiguous', 14: 'unsupported',
  ENOENT: 'missing', ENOTDIR: 'missing', EPERM: 'denied', EACCES: 'denied' };

export function directoryError(reason) {
  const state = ['offline', 'denied'].includes(reason) ? reason : 'needs_confirmation';
  return Object.assign(new APIError(409, 'working_directory_unavailable', t('servererrors.directoryMoved')),
    { directoryStatus: { state, reason, available: false } });
}

async function inspect(root) {
  if (!isAbsolute(root) || root === parse(root).root || root.split('/').some(part => ['.Trash', '.Trashes'].includes(part))) {
    throw directoryError('unsafe');
  }
  const info = await stat(root, { bigint: true });
  if (!info.isDirectory() || await realpath(root) !== root) throw directoryError('changed');
  await access(root, constants.R_OK | constants.X_OK);
  return { root, inode: String(info.ino), device: String(info.dev), birth: String(info.birthtimeNs) };
}

// Only the owning utility can supply the packaged, signed helper. Never use a
// command, path or filesystem ID from a chat, a renderer request or the relay.
export class ExecutionDirectoryHost {
  constructor(helper) { this.helper = helper; }

  async probe(root, identity) {
    try {
      if (this.helper && identity?.kind !== 'session') {
        const args = identity ? ['resolve', root, identity.volume, identity.inode] : ['capture', root];
        let output;
        try {
          output = (await exec(this.helper, args, { env: {}, timeout: 10000 })).stdout;
        } catch (error) {
          // A removable filesystem without stable IDs is valid only for this
          // utility session. Never downgrade an already persistent identity.
          if (identity || error.code !== 14) throw error;
        }
        if (output) {
          const [volume, inode, device, ...parts] = output.split('\n');
          const current = await inspect(parts.join('\n'));
          if (!/^[a-f0-9-]{36}$/.test(volume) || current.inode !== inode || current.device !== device ||
              (identity && (identity.volume !== volume || identity.inode !== inode || identity.birth !== current.birth))) {
            throw directoryError('changed');
          }
          return { current, identity: { kind: 'apfs', volume, inode, birth: current.birth } };
        }
        if (identity) throw directoryError('unavailable');
      }
      const current = await inspect(root);
      const kind = this.helper ? 'session' : 'path';
      const captured = { kind, ...current, ...(this.helper && { session }) };
      if (identity && !this.same(identity, captured)) throw directoryError('changed');
      return { current, identity: captured };
    } catch (error) {
      if (error.directoryStatus) throw error;
      throw directoryError(states[error.code] || 'unavailable');
    }
  }

  currentRegistration(identity) {
    if (!identity) return false;
    if (identity.kind === 'session') return !!this.helper && identity.session === session;
    return this.helper ? identity.kind === 'apfs' : identity.kind === 'path';
  }

  same(left, right) {
    if (!left || !right || left.kind !== right.kind || left.inode !== right.inode || left.birth !== right.birth) return false;
    return left.kind === 'apfs' ? left.volume === right.volume :
      left.root === right.root && left.device === right.device && left.session === right.session;
  }

  launcher(root, identity) {
    if (identity.kind !== 'apfs') return undefined;
    return { command: this.helper, args: ['launch', root, identity.volume, identity.inode] };
  }
}
