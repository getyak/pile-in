// A phone viewport reaches controls a desktop viewport never renders, so the audit has to be
// run at both sizes: the conversation back control only exists in the single-pane layout.
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/audit-mobile-coverage');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));

const PHONE = '390x844', DESKTOP = '1440x900';
const BUDGET = ['--max-states=16', '--max-clicks=20', '--max-controls=400', '--depth=2'];

async function audit(viewport) {
  const dir = join(output, 'audit-' + viewport);
  await mkdir(dir, { recursive: true });
  const result = spawnSync(process.execPath, ['dev/button-audit.mjs', '--viewport=' + viewport, ...BUDGET, '--dir=' + dir], { encoding: 'utf8', env: process.env });
  if (result.status !== 0) throw new Error('the ' + viewport + ' audit exited with ' + result.status + ': ' + (result.stderr || result.stdout).slice(-2000));
  const [run] = (await readdir(dir, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => join(dir, entry.name));
  return JSON.parse(await readFile(join(run, 'report.json'), 'utf8'));
}

const checks = [], failures = [];
const check = (name, ok, detail = '') => { checks.push(name); if (ok) console.log('PASS ' + name); else { failures.push(name + (detail ? ': ' + detail : '')); console.log('FAIL ' + name + (detail ? ': ' + detail : '')); } };

const phone = await audit(PHONE);
const desktop = await audit(DESKTOP);
const controlsOf = report => report.states.flatMap(state => state.controls);
const backControls = controlsOf(phone).filter(control => control.testid === 'im-back');

check('the phone run records its viewport', phone.summary.viewport === PHONE, 'viewport=' + phone.summary.viewport);
check('the phone run measures the conversation back control', backControls.length > 0, 'im-back measured ' + backControls.length + ' time(s)');
check('the back control is visible and hittable on a phone', backControls.every(control => control.hit === 'clear'), 'hit=' + backControls.map(control => control.hit).join(','));
check('the desktop run never renders the back control', !controlsOf(desktop).some(control => control.testid === 'im-back'));
for (const [name, report] of [['phone', phone], ['desktop', desktop]]) {
  check('the ' + name + ' run reports no dead click', report.summary.deadClicks === 0, 'deadClicks=' + report.summary.deadClicks);
  check('the ' + name + ' run reports no page, console or API error', !report.summary.pageErrors.length && !report.summary.consoleErrors.length && !report.summary.apiErrors.length,
    JSON.stringify({ page: report.summary.pageErrors, console: report.summary.consoleErrors, api: report.summary.apiErrors }));
}

const phoneIds = new Set(controlsOf(phone).map(control => control.testid).filter(Boolean));
const desktopIds = new Set(controlsOf(desktop).map(control => control.testid).filter(Boolean));
const onlyOnPhone = [...phoneIds].filter(id => !desktopIds.has(id));
check('the phone run measures controls the desktop run cannot reach', onlyOnPhone.length > 0, 'phone-only ids=' + onlyOnPhone.length);

console.log(JSON.stringify({ output, phone: phone.summary, desktop: desktop.summary, phoneOnlyIds: onlyOnPhone.length, failures }, null, 2));
if (failures.length) process.exitCode = 1;
