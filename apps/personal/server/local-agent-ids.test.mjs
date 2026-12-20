import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLI_AGENT_IDS, CLI_AGENT_NAMES, BUILT_IN_AGENT_IDS, KNOWN_CLI_AGENT_IDS, KNOWN_CLI_AGENT_NAMES,
  CLI_AGENT_ID_PATTERN, isCliAgentId, isBuiltInAgentId, isKnownCliAgentId } from './local-agent-ids.mjs';
import { LOCAL_AGENT_IDS } from './local-agents.mjs';

const personalRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const canonicalAgentModule = join(personalRoot, 'server', 'local-agent-ids.mjs');

test('local agent ID vocabularies derive from one CLI list', () => {
  assert.deepEqual(CLI_AGENT_IDS, ['codex', 'claude', 'pi']);
  assert.deepEqual(BUILT_IN_AGENT_IDS, ['codex', 'claude', 'pi', 'dsh']);
  assert.deepEqual(KNOWN_CLI_AGENT_IDS, ['codex', 'claude', 'pi', 'gemini', 'opencode']);
  assert.deepEqual(BUILT_IN_AGENT_IDS, [...CLI_AGENT_IDS, 'dsh']);
  assert.deepEqual(KNOWN_CLI_AGENT_IDS, [...CLI_AGENT_IDS, 'gemini', 'opencode']);
  for (const list of [CLI_AGENT_IDS, BUILT_IN_AGENT_IDS, KNOWN_CLI_AGENT_IDS]) assert.equal(Object.isFrozen(list), true);
  assert.deepEqual(CLI_AGENT_NAMES, { codex: 'Codex', claude: 'Claude Code', pi: 'Pi' });
  assert.deepEqual(KNOWN_CLI_AGENT_NAMES, { codex: 'Codex', claude: 'Claude Code', pi: 'Pi', gemini: 'Gemini CLI', opencode: 'OpenCode' });
  assert.deepEqual(Object.keys(CLI_AGENT_NAMES), [...CLI_AGENT_IDS]);
  assert.deepEqual(Object.keys(KNOWN_CLI_AGENT_NAMES), [...KNOWN_CLI_AGENT_IDS]);
  assert.equal(CLI_AGENT_ID_PATTERN, 'codex|claude|pi');
  assert.deepEqual(LOCAL_AGENT_IDS, [...KNOWN_CLI_AGENT_IDS]);
  const cliRoute = new RegExp('^/agents/(' + CLI_AGENT_ID_PATTERN + ')$');
  for (const id of CLI_AGENT_IDS) {
    assert.equal(isCliAgentId(id), true, id);
    assert.equal(isBuiltInAgentId(id), true, id);
    assert.equal(isKnownCliAgentId(id), true, id);
    assert.deepEqual(cliRoute.exec('/agents/' + id)?.[1], id);
  }
  assert.equal(isCliAgentId('dsh'), false);
  assert.equal(isBuiltInAgentId('dsh'), true);
  assert.equal(isKnownCliAgentId('dsh'), false);
  for (const id of ['gemini', 'opencode']) {
    assert.equal(isCliAgentId(id), false, id);
    assert.equal(isBuiltInAgentId(id), false, id);
    assert.equal(isKnownCliAgentId(id), true, id);
  }
  for (const value of ['acp_gemini', 'model_' + 'a'.repeat(36), 'Codex', '']) {
    assert.equal(isCliAgentId(value), false, value);
    assert.equal(isBuiltInAgentId(value), false, value);
    assert.equal(isKnownCliAgentId(value), false, value);
  }
  const rejected = [undefined, null, 1, true, {}, [], ['codex'], new String('codex'), ' ', '__proto__', 'constructor', 'toString'];
  for (const value of rejected) {
    assert.equal(isCliAgentId(value), false, String(value));
    assert.equal(isBuiltInAgentId(value), false, String(value));
    assert.equal(isKnownCliAgentId(value), false, String(value));
  }
});

async function productionFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await productionFiles(path));
    else if (/\.(?:mjs|ts|tsx)$/.test(entry.name) && !/\.test\.(?:mjs|ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.mts')) files.push(path);
  }
  return files;
}

test('production code does not hand-maintain CLI agent ID sets outside local-agent-ids.mjs', async () => {
  const targets = [CLI_AGENT_IDS, BUILT_IN_AGENT_IDS, KNOWN_CLI_AGENT_IDS];
  const sameSet = (values, target) => values.length === target.length && new Set(values).size === target.length && target.every(value => values.includes(value));
  const declarationsFor = source => new Map([...source.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*\[([^\[\]]*)\]/g)].map(match => [match[1], match[2]]));
  const literalValues = (inner, declarations, seen = new Set()) => {
    const clean = inner.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    const values = [];
    for (const piece of clean.split(',')) {
      const item = piece.trim();
      if (!item) continue;
      if (item.startsWith('...')) {
        const name = item.slice(3).trim();
        const declared = declarations.get(name);
        if (!declared || seen.has(name)) return null;
        const expanded = literalValues(declared, declarations, new Set([...seen, name]));
        if (!expanded) return null;
        values.push(...expanded);
      } else if (/^(['"])[^'"\\]+\1$/.test(item)) values.push(item.slice(1, -1));
      else return null;
    }
    return values;
  };
  const roots = [join(personalRoot, 'server'), join(personalRoot, 'src'), join(personalRoot, '..', 'desktop', 'src')];
  const offenders = [];
  for (const dir of roots) {
    for (const path of await productionFiles(dir)) {
      if (path === canonicalAgentModule) continue;
      const source = await readFile(path, 'utf8');
      const declarations = declarationsFor(source);
      for (const match of source.matchAll(/\[([^\[\]]*)\]/g)) {
        const values = literalValues(match[1], declarations);
        if (values && targets.some(target => sameSet(values, target))) offenders.push(relative(personalRoot, path) + ': ' + values.join(', '));
      }
    }
  }
  assert.deepEqual(offenders, []);
});
