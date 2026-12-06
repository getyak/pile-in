import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { materialize, shouldSyncDirectory } from './caller-project-result.mjs';

test('the directory fsync decision follows the platform', () => {
  assert.equal(shouldSyncDirectory('win32'), false);
  assert.equal(shouldSyncDirectory('linux'), true);
  assert.equal(shouldSyncDirectory('darwin'), true);
  assert.equal(shouldSyncDirectory(), process.platform !== 'win32');
});

// The pinned operation runs in a child process whose working directory is the project root. On
// Windows it can only finish when the POSIX directory fsync is skipped, so this fails there if
// that decision is wrong; the decision itself is covered above on every host.
test('a caller project result is saved through the pinned child operation', t => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'caller-project-result-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'probe'), 'probe');
  try { linkSync(join(directory, 'probe'), join(directory, 'probe-link')); }
  catch { t.skip('hard links are unavailable on this filesystem'); return; }
  const info = statSync(directory);
  const project = { root: directory, inode: String(info.ino), device: String(info.dev) };
  const text = 'synthetic caller project result';
  const receipt = { filename: 'result.txt', sha256: createHash('sha256').update(Buffer.from(text)).digest('hex'), savedAt: null };
  materialize(project, receipt, text);
  assert.equal(readFileSync(join(directory, receipt.filename), 'utf8'), text);
});
