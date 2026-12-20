import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { copiedRuntimeFiles, bundledRuntimeFiles } from '../apps/personal/server/runtime-manifest.mjs';

// The desktop bundle copies or builds a fixed manifest of personal server
// files next to the main process. A new server module that is omitted only
// fails when the packaged app starts, so the manifest is checked here.
const serverDir = new URL('../apps/personal/server/', import.meta.url);
const configSource = await readFile(new URL('../apps/desktop/electron.vite.config.ts', import.meta.url), 'utf8');
const runtimeFiles = [...copiedRuntimeFiles, ...bundledRuntimeFiles];

async function reachableFrom(entry) {
  const seen = new Set(), queue = [entry], missing = [];
  while (queue.length) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    let source;
    try { source = await readFile(new URL(name, serverDir), 'utf8'); }
    catch { missing.push(name); continue; }
    // Only static imports are required at load time. Dynamic imports belong to
    // the standalone Friends service, which the desktop host uses for request
    // helpers without running those paths.
    const patterns = [/from\s*["']\.\/([A-Za-z0-9._-]+\.mjs)["']/g, /^\s*import\s*["']\.\/([A-Za-z0-9._-]+\.mjs)["']/gm];
    for (const pattern of patterns) {
      for (const match of source.matchAll(pattern)) if (!seen.has(match[1])) queue.push(match[1]);
    }
  }
  return { seen, missing };
}

test('the shared runtime manifest is a complete disjoint manifest used by the desktop build', async () => {
  assert.ok(runtimeFiles.includes('runtime-manifest.mjs'));
  assert.equal(new Set(runtimeFiles).size, runtimeFiles.length);
  assert.equal(copiedRuntimeFiles.some(name => bundledRuntimeFiles.includes(name)), false);
  for (const name of runtimeFiles) {
    assert.match(name, /^[A-Za-z0-9._-]+\.mjs$/);
    await access(new URL(name, serverDir));
  }
  assert.match(configSource, /runtime-manifest\.mjs/);
  assert.match(configSource, /copiedRuntimeFiles/);
  assert.match(configSource, /bundledRuntimeFiles/);
});

test('the desktop bundle ships every personal server module index.mjs reaches', async () => {
  const { seen, missing } = await reachableFrom('index.mjs');
  assert.deepEqual(missing, [], 'relative imports must resolve inside apps/personal/server');
  const declared = new Set(runtimeFiles);
  const omitted = [...seen].filter(name => !declared.has(name)).sort();
  assert.deepEqual(omitted, [], 'add these files to apps/personal/server/runtime-manifest.mjs');
});
