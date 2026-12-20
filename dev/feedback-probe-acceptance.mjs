// The audit must time feedback from the click the user actually delivered, not from
// the moment the harness started its own click work, and changes that happened
// before the click landed must never count as feedback.
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { armFeedbackProbe, feedbackProbeSettled, installFeedbackProbe, readFeedbackProbe } from './feedback-probe.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');

const html = `<!doctype html><meta charset="utf-8"><title>feedback probe</title>
<button type="button" data-testid="slow">slow</button>
<button type="button" data-testid="fast">fast</button>
<button type="button" data-testid="silent">silent</button>
<div data-testid="noise">0</div><div data-testid="out"></div>
<script>
  const noise = document.querySelector('[data-testid="noise"]');
  const out = document.querySelector('[data-testid="out"]');
  // Background churn that stops on the first click: it lands between arming the
  // probe and the click, which is exactly what a start-of-harness clock misreads.
  const timer = setInterval(() => { noise.textContent = String(Number(noise.textContent) + 1); }, 20);
  document.addEventListener('click', () => clearInterval(timer), true);
  document.querySelector('[data-testid="slow"]').addEventListener('click', () => { setTimeout(() => { out.textContent = 'slow feedback'; }, 600); });
  document.querySelector('[data-testid="fast"]').addEventListener('click', () => { out.textContent = 'fast feedback'; });
</script>`;

const server = http.createServer((request, response) => { response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html); });
await new Promise(done => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
await page.addInitScript(installFeedbackProbe);

const measure = async (testid, activate) => {
  await page.evaluate(armFeedbackProbe);
  if (activate) await activate();
  else await page.getByTestId(testid).click();
  await page.waitForFunction(feedbackProbeSettled, null, { timeout: 1500 });
  return page.evaluate(readFeedbackProbe);
};

try {
  await page.goto(base);

  // One background change must land after arming and before the click.
  await page.evaluate(armFeedbackProbe);
  const armed = await page.evaluate(() => performance.now());
  const noiseBefore = await page.getByTestId('noise').textContent();
  await expect.poll(async () => (await page.getByTestId('noise').textContent()) !== noiseBefore, { timeout: 2000 }).toBe(true);
  const beforeClick = await page.evaluate(() => performance.now());
  await page.getByTestId('slow').click();
  await page.waitForFunction(feedbackProbeSettled, null, { timeout: 1500 });
  const slow = await page.evaluate(readFeedbackProbe);
  expect(slow.preClick, 'slow preClick').not.toBeNull();
  expect(slow.preClick, 'pre-click work is timed separately').toBeGreaterThanOrEqual(Math.floor(beforeClick - armed));
  expect(slow.latency, 'slow latency').toBeGreaterThanOrEqual(500);
  expect(slow.latency, 'slow latency').toBeLessThanOrEqual(1200);
  expect(slow.mutations, 'slow mutations').toBeGreaterThan(0);
  console.log('PASS delayed feedback is timed from the click: ' + JSON.stringify(slow));

  // Wait for the late mutation itself. Reading the result later must not
  // expand the click's measurement window to include it.
  await page.getByTestId('out').evaluate(node => { node.textContent = ''; });
  await page.evaluate(armFeedbackProbe, 100);
  await page.getByTestId('slow').click();
  await expect(page.getByTestId('out')).toHaveText('slow feedback');
  const late = await page.evaluate(readFeedbackProbe);
  expect(late.latency, 'outside the observation window').toBeNull();
  expect(late.mutations, 'late mutations').toBe(0);
  console.log('PASS late changes are excluded even when results are read after settling');

  const fast = await measure('fast');
  expect(fast.preClick, 'fast preClick').not.toBeNull();
  expect(fast.latency, 'fast latency').not.toBeNull();
  expect(fast.latency, 'fast latency').toBeLessThanOrEqual(200);
  console.log('PASS immediate feedback stays small: ' + JSON.stringify(fast));

  const keyboard = await measure('fast', async () => { await page.getByTestId('fast').focus(); await page.keyboard.press('Enter'); });
  expect(keyboard.preClick, 'keyboard preClick').not.toBeNull();
  expect(keyboard.latency, 'keyboard latency').not.toBeNull();
  expect(keyboard.latency, 'keyboard latency').toBeLessThanOrEqual(200);
  console.log('PASS keyboard activation is timed too: ' + JSON.stringify(keyboard));

  const silent = await measure('silent');
  expect(silent.preClick, 'silent preClick').not.toBeNull();
  expect(silent.latency, 'silent latency').toBeNull();
  console.log('PASS a control with no feedback reports no latency: ' + JSON.stringify(silent));

  const audit = await readFile(new URL('./button-audit.mjs', import.meta.url), 'utf8');
  expect(audit, 'audit imports the shared probe').toContain("from './feedback-probe.mjs'");
  expect(audit, 'audit keeps no private feedback clock').not.toContain('window.__audit.t0');
  console.log('PASS the audit uses the shared probe');
  console.log('PASS feedback probe acceptance');
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
