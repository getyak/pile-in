// Local provisioning only. This does not publish a compatibility build or touch an installed app.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { inspectMacSigning, loadMacSigning } from '../apps/desktop/macos-signing.mjs';

const [, , input, output] = process.argv;
if (process.platform !== 'darwin' || !input || !output) {
  throw new Error('Usage on macOS: node dev/stage-local-mac-update.mjs /path/to/AgentRoom.app /private/inbox');
}
const bundle = resolve(input);
const inbox = resolve(output);
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const receipt = await read(join(dirname(bundle), 'build-receipt.json'));
const build = await read(join(bundle, 'Contents/Resources/app/out/main/build-info.json'));
const version = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', join(bundle, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
if (basename(bundle) !== 'AgentRoom.app' || build.connectorProfile !== 'compatibility' ||
    receipt.connectorProfile !== build.connectorProfile || receipt.dirty !== false || receipt.arch !== process.arch ||
    receipt.sourceRef !== build.revision || !/^[a-f0-9]{40}$/.test(build.revision) || receipt.signed !== 'certificate') {
  throw new Error('Expected a clean, signed local compatibility build and matching receipt');
}
const signing = await loadMacSigning();
if (signing.identity === '-') throw new Error('Configure a pinned Apple Development signing identity first');
execFileSync('/usr/bin/codesign', ['--verify', '--strict', '--deep', bundle]);
await inspectMacSigning(bundle, signing, false);
const info = spawnSync('/usr/bin/codesign', ['-dvv', bundle], { encoding: 'utf8' });
if (info.status !== 0 || !/^Authority=Apple Development: /m.test(info.stderr)) throw new Error('Expected a development-signed build');
await mkdir(inbox, { recursive: true, mode: 0o700 });
const root = await lstat(inbox);
if (!root.isDirectory() || root.uid !== process.getuid() || (root.mode & 0o077)) throw new Error('Expected a private inbox');
const tmp = join(inbox, '.' + randomUUID());
const archive = tmp + '.zip';
try {
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', bundle, archive]);
  await chmod(archive, 0o600);
  const size = (await lstat(archive)).size;
  if (size < 1 || size > 512 * 1024 * 1024) throw new Error('Invalid archive size');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  const sha256 = hash.digest('hex');
  const index = { connectorProfile: build.connectorProfile, arch: process.arch, version, size, sha256, sourceRef: build.revision };
  await writeFile(tmp, JSON.stringify(index) + '\n', { flag: 'wx', mode: 0o600 });
  await rename(archive, join(inbox, sha256 + '.zip'));
  await rename(tmp, join(inbox, 'current.json'));
  console.log('Staged', version, build.revision);
} finally {
  await rm(archive, { force: true });
  await rm(tmp, { force: true });
}
