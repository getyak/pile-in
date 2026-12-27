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

// Both entries must have been replayed, even when their identical dialogs
// were deduplicated after opening a fixture conversation.
const firstSteps = new Set([...report.states, ...report.duplicates].map(state => state.steps[0]?.testid));
for (const id of ['im-welcome-start', 'im-new']) {
  if (!firstSteps.has(id)) throw new Error('could not replay the new chat action: ' + id);
}

const dead = clicked.filter(control => control.outcome === 'none' && !control.noopExpected);
if (dead.length) throw new Error('dead clicks: ' + dead.map(control => control.testid || control.accessibleName).join(', '));

const failures = report.issues.filter(issue => ['click-error', 'replay-failed', 'silent-network', 'dead-click'].includes(issue.kind));
if (failures.length) throw new Error('audit interaction failures: ' + JSON.stringify(failures));
const observedChats = new Set(report.states.flatMap(state => state.controls.map(control => control.testid)));
for (const id of ['im-chat-thr_direct', 'im-chat-thr_group', 'im-chat-thr_friend']) {
  if (!observedChats.has(id)) throw new Error('missing fixture row: ' + id);
}

for (const issue of report.issues.filter(issue => issue.kind === 'offscreen')) {
  const control = report.states.find(state => state.index === issue.state)?.controls.find(entry => entry.index === issue.control);
  if (!control?.present) throw new Error('a control that could not be located uniquely was reported as retested');
}

const replies = report.states.flatMap(state => state.controls.filter(control => control.testid === 'im-reply-message'));
if (replies.length < 2 || replies.some(control => control.clicked || !['clear', 'hover-revealed'].includes(control.hit))) {
  throw new Error('repeated reply controls must be measurable without activation');
}

// Pressing a control that already declares itself current must change nothing, so that click has no feedback to score.
const expectedNoops = clicked.filter(control => control.outcome === 'none' && control.noopExpected);
if (!expectedNoops.length) throw new Error('the audit never pressed a control that declares itself current');
if (report.summary.expectedNoops !== expectedNoops.length) throw new Error('expected no-ops are counted as ' + report.summary.expectedNoops + ' instead of ' + expectedNoops.length);
const scoredNoops = expectedNoops.filter(control => control.dims && control.dims.feedback !== undefined);
if (scoredNoops.length) throw new Error('an expected no-op is still scored for feedback: ' + scoredNoops.map(control => control.testid || control.accessibleName).join(', '));
if (report.summary.pageErrors.length || report.summary.consoleErrors.length || report.summary.apiErrors.length) {
  throw new Error('errors: ' + JSON.stringify({ page: report.summary.pageErrors, console: report.summary.consoleErrors, api: report.summary.apiErrors }));
}

console.log('PASS audit reached ' + report.summary.states + ' states, clicked ' + report.summary.clicked + ' controls, ' + expectedNoops.length + ' expected no-ops left unscored, no dead clicks or errors');
console.log('PASS audit coverage acceptance: ' + join(dir, run));
