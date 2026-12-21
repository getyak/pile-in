import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./button-contract.mjs', import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'button-contract-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const dir of ['apps/personal/src', 'apps/desktop/src/renderer']) {
    mkdirSync(join(cwd, dir), { recursive: true });
  }
  writeFileSync(join(cwd, 'apps/personal/src/Form.tsx'), 'export const save = <button>Save</button>;');
  return (expected, ...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd, encoding: 'utf8', env: { ...process.env, AGENTROOM_EVIDENCE_DIR: join(cwd, 'report') },
    });
    assert.equal(result.status, expected, args.join(' ') + '\n' + result.stdout + result.stderr);
  };
}

test('selective button enforcement keeps unselected findings advisory', t => {
  const run = fixture(t);
  run(0);
  run(0, '--fail-on=inline-style');
  run(1, '--fail-on=missing-type');
  run(1, '--fail-on=inline-style,missing-type');
  run(1, '--fail-on=inline-style', '--fail-on=missing-type');
  run(1, '--strict');
});

test('a malformed button rule cannot silently disable enforcement', t => {
  const run = fixture(t);
  for (const value of ['--fail-on', '--fail-on=', '--fail-on=missing-typo', '--fail-on=inline-style,']) {
    run(2, value);
  }
  run(2, '--fail-on=inline-style', '--fail-on');
  run(2, '--fail-on', 'missing-type');
  run(2, '--fail-on=inline-style', '--fail-on=');
  run(2, '--failon=missing-type');
});
