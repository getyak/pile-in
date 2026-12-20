// The audit must reach the screens a user reaches from the rail — settings, a
// conversation, the pickers — and not only the rail itself.
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/audit-coverage');
await mkdir(root, { recursive: true });
const dir = await mkdtemp(join(root, 'run-'));

const result = spawnSync(process.execPath, ['dev/button-audit.mjs', '--max-states=24', '--max-clicks=20', '--max-controls=400', '--depth=2', '--dir=' + dir],
  { encoding: 'utf8', env: process.env });
if (result.status !== 0) throw new Error('audit failed: ' + (result.stderr || result.stdout).slice(-2000));

const [run] = await readdir(dir);
const report = JSON.parse(await readFile(join(dir, run, 'report.json'), 'utf8'));
const testids = report.states.flatMap(state => state.snapshot.testids);
const clicked = report.states.flatMap(state => state.controls.filter(control => control.clicked));

const missing = [
  ['settings tabs', testids.some(id => id.startsWith('personal-tab-'))],
  ['conversation view', clicked.some(control => control.openedThread)],
  ['a filter or picker screen', testids.some(id => id.startsWith('im-plan-filter-') || id === 'im-filter-options' || id === 'im-new-chat' || id === 'im-local-picker')],
].filter(([, found]) => !found).map(([name]) => name);
if (missing.length) throw new Error('the audit never reached: ' + missing.join(', '));

const dead = clicked.filter(control => control.outcome === 'none' && !control.noopExpected);
if (dead.length) throw new Error('dead clicks: ' + dead.map(control => control.testid || control.accessibleName).join(', '));
if (report.summary.pageErrors.length || report.summary.consoleErrors.length || report.summary.apiErrors.length) {
  throw new Error('errors: ' + JSON.stringify({ page: report.summary.pageErrors, console: report.summary.consoleErrors, api: report.summary.apiErrors }));
}

console.log('PASS audit reached ' + report.summary.states + ' states, clicked ' + report.summary.clicked + ' controls, no dead clicks or errors');
console.log('PASS audit coverage acceptance: ' + join(dir, run));
