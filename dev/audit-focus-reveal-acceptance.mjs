// A control that only appears once it has keyboard focus is not offscreen: the audit
// must focus it, judge it where the keyboard user sees it, capture it there and keep
// it out of the offscreen issues.
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/audit-focus-reveal');
await mkdir(root, { recursive: true });
const dir = await mkdtemp(join(root, 'run-'));

// One screen and no exploration keeps this about the skip link, which sits in the
// first screen and is revealed by focus alone.
const result = spawnSync(process.execPath, ['dev/button-audit.mjs', '--max-states=1', '--max-clicks=1', '--max-controls=400', '--depth=0', '--dir=' + dir],
  { encoding: 'utf8', env: process.env });
if (result.status !== 0) throw new Error('audit failed: ' + (result.stderr || result.stdout).slice(-2000));

const [run] = await readdir(dir);
const report = JSON.parse(await readFile(join(dir, run, 'report.json'), 'utf8'));
const viewportHeight = Number(String(report.summary.viewport).split('x')[1]);
const skip = report.states.flatMap(state => state.controls.map(control => ({ ...control, stateIndex: state.index })))
  .find(control => control.testid === 'im-skip');
if (!skip) throw new Error('the audit never saw the skip link');
if (skip.hit !== 'focus-revealed') throw new Error('the skip link is "' + skip.hit + '" instead of focus-revealed');
if (!(skip.rect.y >= 0 && skip.rect.y + skip.rect.height <= viewportHeight)) {
  throw new Error('the focused skip link is not inside the viewport: ' + JSON.stringify(skip.rect));
}
if (skip.dims?.hit !== 5) throw new Error('a focus-revealed control is not scored as a clear hit: ' + JSON.stringify(skip.dims));
if (!skip.crop) throw new Error('the focused skip link was not captured where it appears');
await stat(join(dir, run, skip.crop));
const reported = report.issues.filter(issue => issue.kind === 'offscreen' && issue.control === skip.index && issue.state === skip.stateIndex);
if (reported.length) throw new Error('the skip link is still reported as offscreen: ' + JSON.stringify(reported));
if (report.summary.focusRevealed !== report.states.flatMap(state => state.controls).filter(control => control.hit === 'focus-revealed').length) {
  throw new Error('the focus-revealed count does not match the controls');
}
if (report.summary.pageErrors.length || report.summary.consoleErrors.length || report.summary.apiErrors.length) {
  throw new Error('errors: ' + JSON.stringify({ page: report.summary.pageErrors, console: report.summary.consoleErrors, api: report.summary.apiErrors }));
}

console.log('PASS the skip link is focus-revealed at y=' + Math.round(skip.rect.y) + ' and no longer reported as offscreen');
console.log('PASS audit focus reveal acceptance: ' + join(dir, run));
