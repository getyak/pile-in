import { it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { artifactFileAction, readArtifactFileAction } from '../src/main/artifact-files';

it('exports only hash-checked revision files into a newly created directory', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'artifact-export-'));
  try {
    const result = await artifactFileAction({ kind: 'export', artifactId: 'aw_own', revisionId: 'rev_own' }, { dataDir: directory, chooseDirectory: async () => directory, reveal() {}, request: async input => ({ status: 200, body: input.method === 'GET' ? {} : { files: [{ path: 'assets/page.md', text: 'Checked bytes', sha256: createHash('sha256').update('Checked bytes').digest('hex') }] } }) });
    expect(readFileSync(join(result.path!, 'assets/page.md'), 'utf8')).toBe('Checked bytes');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
it('rejects arbitrary paths and command fields in native file actions', () => {
  for (const item of [{ kind: 'export', artifactId: '../../secret', revisionId: 'rev_own' }, { kind: 'reveal', artifactId: 'aw_own', path: '/etc' }, { kind: 'shell', artifactId: 'aw_own' }]) expect(() => readArtifactFileAction(item)).toThrow();
});

it('asks the shell to reveal the current local folder without opening the chooser', async () => {
  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'artifact-reveal-')));
  try {
    const current = join(dataDir, 'artifacts', 'aw_own', 'current');
    mkdirSync(current, { recursive: true });
    const requests: string[] = [], shown: string[] = [];
    const result = await artifactFileAction({ kind: 'reveal', artifactId: 'aw_own', revisionId: 'rev_own' }, {
      dataDir, chooseDirectory: async () => { throw new Error('unexpected directory chooser'); },
      reveal: path => { shown.push(path); },
      request: async input => { requests.push(input.method + ' ' + input.path); return { status: 200, body: {} }; },
    });
    expect(requests).toEqual(['GET /api/library/artifacts/aw_own']);
    expect(shown).toEqual([current]);
    expect(result).toEqual({ cancelled: false });
  } finally { rmSync(dataDir, { recursive: true, force: true }); }
});

it('cancelling export stops before reading the revision or creating a destination', async () => {
  const requests: string[] = [];
  const result = await artifactFileAction({ kind: 'export', artifactId: 'aw_own', revisionId: 'rev_own' }, {
    dataDir: tmpdir(), chooseDirectory: async () => null,
    reveal: () => { throw new Error('unexpected reveal'); },
    request: async input => { requests.push(input.method + ' ' + input.path); return { status: 200, body: {} }; },
  });
  expect(result).toEqual({ cancelled: true });
  expect(requests).toEqual(['GET /api/library/artifacts/aw_own']);
});
