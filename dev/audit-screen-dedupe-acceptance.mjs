// A screen the audit already covered must not be audited again when it is
// reached over another page, and the budget it saves must not cost coverage.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/audit-screen-dedupe');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const auditDir = join(output, 'audit');
const audit = spawn(process.execPath, [resolve('dev/button-audit.mjs'), '--max-states=24', '--max-clicks=40', '--max-controls=700', '--depth=2', '--dir=' + auditDir],
  { env: { ...process.env, AGENTROOM_PERSONAL_STATIC_DIR: process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist' }, stdio: ['ignore', 'pipe', 'inherit'] });
let stdout = '';
audit.stdout.on('data', chunk => { stdout += chunk; });
const code = await new Promise(done => audit.on('close', done));
if (code !== 0) throw new Error('The audit exited with ' + code + ': ' + stdout.slice(-600));
const [runDir] = (await readdir(auditDir, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => join(auditDir, entry.name));
const report = JSON.parse(await readFile(join(runDir, 'report.json'), 'utf8'));
const checks = [], failures = [];
const check = (name, ok, detail = '') => { checks.push(name); if (ok) console.log('PASS ' + name); else { failures.push(name + (detail ? ': ' + detail : '')); console.log('FAIL ' + name + (detail ? ': ' + detail : '')); } };

// The foreground of an audited screen: the top-most layer, or the whole page when no layer is open.
const screenKey = state => JSON.stringify([state.snapshot?.url, state.snapshot?.layerTestids, state.snapshot?.dialogs, state.snapshot?.layerHash, state.surfaceSig]);
const keys = new Map();
for (const state of report.states) {
  const key = screenKey(state);
  if (keys.has(key)) failures.push('state ' + state.index + ' repeats the screen of state ' + keys.get(key));
  keys.set(key, state.index);
}
check('no audited screen is audited twice', failures.length === 0, failures.join('; '));
// The same controls in the same clickable state must not be audited twice either, however the
// screen was reached: focus, input values and class names do not make a new control surface.
const surfaceSigs = report.states.map(state => state.surfaceSig);
const repeated = surfaceSigs.filter((sig, index) => surfaceSigs.indexOf(sig) !== index);
check('no audited screen repeats a control surface', repeated.length === 0, 'repeated ' + repeated.length + ' surface signature(s)');
check('a screen reached again is recorded as a duplicate', report.duplicates.length > 0, 'duplicates=' + report.duplicates.length);
check('a duplicate preserves its measured target', report.duplicates.every(duplicate =>
  duplicate.reason && report.states.some(state => state.index === duplicate.duplicateOf && state.surfaceSig === duplicate.surfaceSig)));
check('each control retains its own state and screen index', report.states.every(state =>
  state.controls.every(control => control.state === state.index && control.controlState && 'pressed' in control.controlState)));
check('the summary counts the duplicates', report.summary.duplicates === report.duplicates.length);
check('the audit still reaches a second level', report.states.some(state => state.depth >= 2));
check('the audit still opens the settings tabs', report.states.some(state => state.controls.some(control => String(control.testid).startsWith('personal-tab-'))));
check('no dead click is reported', report.summary.deadClicks === 0, 'deadClicks=' + report.summary.deadClicks);

await writeFile(join(output, 'acceptance.json'), JSON.stringify({ output, runDir, checks, failures, summary: report.summary, duplicates: report.duplicates, status: failures.length ? 'failed' : 'passed' }, null, 2));
console.log(JSON.stringify({ output, status: failures.length ? 'failed' : 'passed', states: report.summary.states, duplicates: report.duplicates.length, controls: report.summary.controls, failures }));
if (failures.length) process.exitCode = 1;
