// The static contract check may only block on a button that provably renders no readable name.
// Anything this check cannot resolve has to be reported as unverified instead, otherwise the
// blocking finding is noise and no gate can trust it.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';

const cli = fileURLToPath(new URL('./button-contract.mjs', import.meta.url));

async function scan(t, roots) {
  const evidence = await mkdtemp(join(tmpdir(), 'button-contract-'));
  t.after(() => rmSync(evidence, { recursive: true, force: true }));
  execFileSync(process.execPath, [cli], {
    encoding: 'utf8',
    env: { ...process.env, AGENTROOM_BUTTON_CONTRACT_ROOTS: roots.join(','), AGENTROOM_EVIDENCE_DIR: evidence },
  });
  return JSON.parse(await readFile(join(evidence, 'button-contract.json'), 'utf8'));
}

// A finding records "path:line"; compare on the path alone.
const fileOf = item => item.where.slice(0, item.where.lastIndexOf(':'));

const wrap = body => 'import { X, Play, Loader2 } from "lucide-react"; export const Fixture = () => (<div>' + body + '</div>);\n';

// One file per case, so a finding is identified by its file rather than by a snippet.
// Each entry is [expected findings, button source].
const CASES = {
  'linked-label.tsx': [['unverified-accessible-name'], '<label htmlFor="run">Run</label><button type="button" id="run"><X /></button>'],
  'after-label.tsx': [['unverified-accessible-name'], '<button type="button" id="run" /><label htmlFor="run">Run</label>'],
  'wrapped.tsx': [['unverified-accessible-name'], '<label>Run<button type="button"><X /></button></label>'],
  'wrong-target.tsx': [['check-accessible-name'], '<label htmlFor="other">Run<button type="button" id="run" /></label>'],
  'spread-visibility.tsx': [['unverified-accessible-name'], '<button type="button"><span aria-hidden {...props}>Run</span></button>'],
  'business-component.tsx': [['unverified-accessible-name'], '<button type="button"><Label className="caption" /></button>'],
  'spread.tsx': [['unverified-accessible-name'], '<button type="button" {...labelProps} />'],
  'spread-child.tsx': [['unverified-accessible-name'], '<button type="button"><X size={16} {...props} /></button>'],
  'empty-label.tsx': [['check-accessible-name'], '<button type="button" aria-label=" " title={null} />'],
  'boolean.tsx': [['check-accessible-name'], '<button type="button">{false}</button>'],
  'comparison.tsx': [['check-accessible-name'], '<button type="button">{n === 1}</button>'],
  'comment.tsx': [['check-accessible-name'], '<button type="button">{/* empty */}</button>'],
  'hidden-short.tsx': [['check-accessible-name'], '<button type="button"><span aria-hidden>Hidden</span></button>'],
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
  'wrapped-icon.tsx': [['check-accessible-name'], '<button type="button"><span><X size={16} /></span></button>'],
  'and-icon.tsx': [['check-accessible-name'], '<button type="button">{busy && <X size={16} />}</button>'],
  'comment-icon.tsx': [['check-accessible-name'], '<button type="button"><X size={16} />{/* icon */}</button>'],
  'named-paren.tsx': [[], '<button type="button">{(t("actions.save"))}</button>'],
  'named-hidden-false.tsx': [[], '<button type="button"><span aria-hidden={false}>Close</span></button>'],
  'named-template.tsx': [[], '<button type="button">{`Save ${count}`}</button>'],
  'unverified-template.tsx': [['unverified-accessible-name'], '<button type="button">{`${count}`}</button>'],
  'named-punctuation.tsx': [[], '<button type="button">×</button>'],
  'named-child-title.tsx': [[], '<button type="button"><span title="Close" /></button>'],
  'named-dynamic-title.tsx': [[], '<button type="button"><span title={name}>{name}</span></button>'],
  'unverified-dynamic-hidden.tsx': [['unverified-accessible-name'], '<button type="button"><span aria-hidden={cond}>Close</span></button>'],
  'missing-type.tsx': [['missing-type'], '<button aria-label="Close"><X size={16} /></button>'],
};

test('classifies every button shape by what the sources prove', async t => {
  const root = await mkdtemp(join(tmpdir(), 'button-contract-cases-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, [, body]] of Object.entries(CASES)) await writeFile(join(root, file), wrap(body));
  const report = await scan(t, [root]);
  assert.equal(report.buttons, Object.keys(CASES).length);
  for (const [file, [expected]] of Object.entries(CASES)) {
    const kinds = report.items.filter(item => fileOf(item).endsWith(file)).map(item => item.kind).sort();
    assert.deepEqual(kinds, [...expected].sort(), file + ' => ' + JSON.stringify(kinds));
  }
});

test('an unresolvable label never becomes a blocking finding', async t => {
  const root = await mkdtemp(join(tmpdir(), 'button-contract-unverified-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, [expected, body]] of Object.entries(CASES)) {
    if (expected.includes('check-accessible-name')) continue;
    await writeFile(join(root, file), wrap(body));
  }
  const report = await scan(t, [root]);
  assert.equal(report.counts['check-accessible-name'] ?? 0, 0);
});

test('no button in the client sources provably lacks a name', async t => {
  const report = await scan(t, []);
  assert.ok(report.buttons > 0, 'the scan found no buttons at all');
  const nameless = report.items.filter(item => item.kind === 'check-accessible-name');
  assert.deepEqual(nameless.map(item => item.where), []);
});

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'button-contract-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const dir of ['apps/personal/src', 'apps/desktop/src/renderer']) {
    mkdirSync(join(cwd, dir), { recursive: true });
  }
  writeFileSync(join(cwd, 'apps/personal/src/Form.tsx'), 'export const save = <button>Save</button>;');
  return (expected, ...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd, encoding: 'utf8', env: { ...process.env, AGENTROOM_BUTTON_CONTRACT_ROOTS: '', AGENTROOM_EVIDENCE_DIR: join(cwd, 'report') },
    });
    assert.equal(result.status, expected, args.join(' ') + '\n' + result.stdout + result.stderr);
  };
}

test('selective button enforcement keeps unselected findings advisory', t => {
  const run = fixture(t);
  run(0);
  run(0, '--fail-on=inline-style');
  run(0, '--fail-on=unverified-accessible-name');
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
