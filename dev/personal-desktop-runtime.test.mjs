import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// The desktop bundle copies a fixed list of personal server files next to the
// main process. A new server module that index.mjs imports but the list omits
// only fails when the packaged app starts, so the list is checked here.
const serverDir = new URL('../apps/personal/server/', import.meta.url);
const configSource = await readFile(new URL('../apps/desktop/electron.vite.config.ts', import.meta.url), 'utf8');
const declared = new Set([...configSource.matchAll(/["']([A-Za-z0-9._-]+\.mjs)["']/g)].map(match => match[1]));

async function reachableFrom(entry) {
  const seen = new Set(), queue = [entry], missing = [];
  while (queue.length) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    let source;
    try { source = await readFile(new URL(name, serverDir), 'utf8'); }
    catch { missing.push(name); continue; }
    // Only static imports are required in the bundle. Dynamic imports in this
    // module belong to the standalone Friends service, which the desktop host
    // uses for its request helpers without running those paths.
    const patterns = [/from\s*["']\.\/([A-Za-z0-9._-]+\.mjs)["']/g, /^\s*import\s*["']\.\/([A-Za-z0-9._-]+\.mjs)["']/gm];
    for (const pattern of patterns) {
      for (const match of source.matchAll(pattern)) if (!seen.has(match[1])) queue.push(match[1]);
    }
  }
  return { seen, missing };
}

test('the desktop bundle ships every personal server module index.mjs reaches', async () => {
  const { seen, missing } = await reachableFrom('index.mjs');
  assert.deepEqual(missing, [], 'relative imports must resolve inside apps/personal/server');
  const omitted = [...seen].filter(name => !declared.has(name)).sort();
  assert.deepEqual(omitted, [], 'add these files to the copy and watch lists in apps/desktop/electron.vite.config.ts');
});
