// The static contract check may only block on a button that provably renders no readable name.
// Anything this check cannot resolve has to be reported as unverified instead, otherwise the
// blocking finding is noise and no gate can trust it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const script = resolve('dev/button-contract.mjs');

async function scan(roots) {
  const evidence = await mkdtemp(join(tmpdir(), 'button-contract-'));
  execFileSync(process.execPath, [script], {
    encoding: 'utf8',
    env: { ...process.env, AGENTROOM_BUTTON_CONTRACT_ROOTS: roots.join(','), AGENTROOM_EVIDENCE_DIR: evidence },
  });
  return JSON.parse(await readFile(join(evidence, 'button-contract.json'), 'utf8'));
}

// A finding records "path:line"; compare on the path alone.
const fileOf = item => item.where.slice(0, item.where.lastIndexOf(':'));

const wrap = body => 'export const Fixture = () => (<div>' + body + '</div>);\n';

// One file per case, so a finding is identified by its file rather than by a snippet.
// Each entry is [expected findings, button source].
const CASES = {
  'icon-only.tsx': [['check-accessible-name'], '<button type="button"><X size={16} /></button>'],
  'empty.tsx': [['check-accessible-name'], '<button type="button" />'],
  'hidden-text.tsx': [['check-accessible-name'], '<button type="button"><span aria-hidden="true">Close</span></button>'],
  'empty-alt.tsx': [['check-accessible-name'], '<button type="button"><img alt="" /></button>'],
  'named-aria.tsx': [[], '<button type="button" aria-label="Close"><X size={16} /></button>'],
  'named-title.tsx': [[], '<button type="button" title="Close"><X size={16} /></button>'],
  'named-text.tsx': [[], '<button type="button">Save</button>'],
  'named-alt.tsx': [[], '<button type="button"><img alt="Portrait" /></button>'],
  'named-translate.tsx': [[], '<button type="button">{t("actions.save")}</button>'],
  'named-concat.tsx': [[], '<button type="button">{"@" + card.name}</button>'],
  'named-member.tsx': [[], '<button type="button">{row.name}</button>'],
  'named-conditional.tsx': [[], '<button type="button">{busy ? t("actions.saving") : t("actions.save")}</button>'],
  'unverified-call.tsx': [['unverified-accessible-name'], '<button type="button">{label("Create")}</button>'],
  'unverified-component.tsx': [['unverified-accessible-name'], '<button type="button"><PlanRow plan={p} /></button>'],
  'unverified-member.tsx': [['unverified-accessible-name'], '<button type="button">{item.code}</button>'],
  'unverified-identifier.tsx': [['unverified-accessible-name'], '<button type="button">{children}</button>'],
  'unverified-icon-props.tsx': [['unverified-accessible-name'], '<button type="button"><Row size={16} plan={p} /></button>'],
  'unverified-mixed.tsx': [['unverified-accessible-name'], '<button type="button">{busy ? <Loader2 size={15} /> : <Play size={15} />}{manualLabel(control)}</button>'],
  'missing-type.tsx': [['missing-type'], '<button aria-label="Close"><X size={16} /></button>'],
};

test('classifies every button shape by what the sources prove', async () => {
  const root = await mkdtemp(join(tmpdir(), 'button-contract-cases-'));
  for (const [file, [, body]] of Object.entries(CASES)) await writeFile(join(root, file), wrap(body));
  const report = await scan([root]);
  assert.equal(report.buttons, Object.keys(CASES).length);
  for (const [file, [expected]] of Object.entries(CASES)) {
    const kinds = report.items.filter(item => fileOf(item).endsWith(file)).map(item => item.kind).sort();
    assert.deepEqual(kinds, [...expected].sort(), file + ' => ' + JSON.stringify(kinds));
  }
});

test('an unresolvable label never becomes a blocking finding', async () => {
  const root = await mkdtemp(join(tmpdir(), 'button-contract-unverified-'));
  for (const [file, [expected, body]] of Object.entries(CASES)) {
    if (expected.includes('check-accessible-name')) continue;
    await writeFile(join(root, file), wrap(body));
  }
  const report = await scan([root]);
  assert.equal(report.counts['check-accessible-name'] ?? 0, 0);
});

test('no button in the client sources provably lacks a name', async () => {
  const report = await scan([]);
  assert.ok(report.buttons > 0, 'the scan found no buttons at all');
  const nameless = report.items.filter(item => item.kind === 'check-accessible-name');
  assert.deepEqual(nameless.map(item => item.where), []);
});
