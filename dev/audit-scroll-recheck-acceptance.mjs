// A control the product does not expose to tests is still scrolled and measured, so a
// control below the fold is not reported as offscreen from the position it had when the
// screen was enumerated.
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/audit-scroll-recheck');
await mkdir(root, { recursive: true });
const dir = await mkdtemp(join(root, 'run-'));

// The rail reaches the integrations screen within this budget; that screen carries
// disclosure controls the product does not give a testid.
const result = spawnSync(process.execPath, ['dev/button-audit.mjs', '--max-states=10', '--max-clicks=20', '--max-controls=900', '--depth=1', '--dir=' + dir],
  { encoding: 'utf8', env: process.env });
if (result.status !== 0) throw new Error('audit failed: ' + (result.stderr || result.stdout).slice(-2000));

const [run] = await readdir(dir);
const report = JSON.parse(await readFile(join(dir, run, 'report.json'), 'utf8'));
const controls = report.states.flatMap(state => state.controls);
const unexposed = controls.filter(control => !control.testid);
if (!unexposed.length) throw new Error('the audit never reached a control without a testid');
const located = unexposed.filter(control => control.present);
if (located.length !== unexposed.length) {
  throw new Error('controls without a testid were not re-measured: ' +
    unexposed.filter(control => !control.present).map(control => control.accessibleName + ' @' + control.state).join(', '));
}
const stale = report.issues.filter(issue => issue.kind === 'offscreen');
if (stale.length) throw new Error('a control is still reported as offscreen: ' + JSON.stringify(stale));
if (report.summary.offscreen !== 0) throw new Error('the report still counts ' + report.summary.offscreen + ' offscreen controls');
if (report.summary.pageErrors.length || report.summary.consoleErrors.length || report.summary.apiErrors.length) {
  throw new Error('errors: ' + JSON.stringify({ page: report.summary.pageErrors, console: report.summary.consoleErrors, api: report.summary.apiErrors }));
}

console.log('PASS ' + located.length + ' controls without a testid were scrolled and measured, none reported offscreen');
console.log('PASS audit scroll recheck acceptance: ' + join(dir, run));
