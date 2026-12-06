import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { materialize } from './caller-project-result.mjs';

// The pinned operation runs in a child process whose working directory is the project root. On
// Windows it can only finish when the POSIX directory fsync is skipped, so this fails there if
// that guard is removed; on POSIX the directory fsync still runs and the save succeeds either way.
test('a caller project result is saved through the pinned child operation', t => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'caller-project-result-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const info = statSync(directory);
  const project = { root: directory, inode: String(info.ino), device: String(info.dev) };
  const text = 'synthetic caller project result';
  const receipt = { filename: 'result.txt', sha256: createHash('sha256').update(Buffer.from(text)).digest('hex'), savedAt: null };
  materialize(project, receipt, text);
  assert.equal(readFileSync(join(directory, receipt.filename), 'utf8'), text);
});
