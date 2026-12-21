// The focus ring detector has to answer both ways: a real ring must read true, and a control
// whose only focus style is taken away must read false. Uses the module the audit imports.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';
import { measureFocusRings } from './focus-ring.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/focus-ring');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0,
  staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-focus-ring-acceptance-cli',
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  assistantManager: false, autoGroupNetwork: false });
await server.listen();
const base = 'http://127.0.0.1:' + server.address().port;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '焦点环验收', clientId: 'focus-ring-acceptance' }) });
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const failures = [];
const check = (label, actual, expected) => {
  if (actual !== expected) failures.push(label + ': expected ' + expected + ', measured ' + actual);
};
const mark = (selector, index) => page.evaluate(([sel, id]) => {
  const element = document.querySelector(sel);
  if (!element) return false;
  element.setAttribute('data-audit-id', String(id));
  return true;
}, [selector, index]);
try {
  await page.goto(base);
  await page.waitForSelector('[data-testid="im-app"]');

  // Positive: one control per kind the audit used to misreport.
  const positives = [['[data-testid="im-skip"]', 'skip link'], ['[data-testid="im-nav-chats"]', 'rail button'],
    ['[data-testid="im-search"]', 'search field']];
  const controls = [];
  for (const [selector, label] of positives) {
    const index = controls.length + 1;
    if (!(await mark(selector, index))) { failures.push(label + ': control not found'); continue; }
    controls.push({ index, label, focusable: true });
  }
  await measureFocusRings(page, controls);
  for (const control of controls) check(control.label + ' shows a ring', control.focusRing, true);

  await page.getByTestId('im-nav-more').click();
  await page.getByTestId('im-more-discover').click();
  const summary = page.getByTestId('discovery-more-methods');
  await summary.waitFor();
  await summary.evaluate(element => element.setAttribute('data-audit-id', '4'));
  const disclosure = [{ index: 4, focusable: true }];
  await measureFocusRings(page, disclosure);
  check('summary shows a ring', disclosure[0].focusRing, true);

  // Negative: a control whose only focus style is the global one, with that rule taken away,
  // inside a wrapper that draws nothing on :focus-within. Focus must then change nothing.
  await page.evaluate(() => {
    const wrapper = document.createElement('div');
    wrapper.id = 'ring-negative';
    wrapper.style.cssText = 'position:fixed;left:8px;top:8px;padding:6px;background:#fff';
    const input = document.createElement('input');
    input.setAttribute('data-audit-id', '99');
    wrapper.appendChild(input);
    document.body.appendChild(wrapper);
  });
  await page.addStyleTag({ content: `
    #ring-negative, #ring-negative * { transition: none !important; animation: none !important; }
    #ring-negative input:focus, #ring-negative input:focus-visible { outline: none !important; box-shadow: none !important; }
    #ring-negative:focus-within { outline: none !important; box-shadow: none !important; }
  ` });
  const negative = [{ index: 99, label: 'neutralised field', focusable: true }];
  await measureFocusRings(page, negative);
  check('neutralised field reads no ring', negative[0].focusRing, false);
  await page.screenshot({ path: join(output, 'focus-ring-negative.png') });
} finally {
  await browser.close();
  await server.close();
}
if (failures.length) { console.log('FAIL focus ring detector:\n' + failures.join('\n')); process.exit(1); }
console.log('PASS focus ring detector: ' + output);
