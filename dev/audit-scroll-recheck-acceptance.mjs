// Keep the audit's fallback verifiable even when all product controls have test IDs.
import { createRequire } from 'node:module';
import { installAuditHit } from './audit-hit.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
try {
  const page = await browser.newPage();
  await page.setContent('<div data-testid="panel" style="height:120px;width:240px;overflow:auto"></div>');
  await page.evaluate(installAuditHit);
  const result = await page.getByTestId('panel').evaluate(async panel => {
    let clicks = 0;
    panel.addEventListener('click', () => { clicks++; });
    const spacer = document.createElement('div');
    spacer.style.height = '500px';
    const button = document.createElement('button');
    button.textContent = '详情';
    panel.append(spacer, button);
    window.__auditRemember(1, button);
    const before = window.__auditHit(button).hit;
    const after = await window.__auditRecheck(1);

    window.__auditRemember(2, button);
    button.textContent = '新内容';
    const renamed = await window.__auditRecheck(2);

    panel.scrollTop = 0;
    window.__auditRemember(3, button);
    const checking = window.__auditRecheck(3);
    button.replaceWith(button.cloneNode(true));
    const replaced = await checking;
    return { before, after, renamed, replaced, clicks };
  });
  expect(result.before).toBe('offscreen');
  expect(result.after).toMatchObject({ present: true, hit: 'clear' });
  expect(result.renamed).toEqual({ present: false, hit: 'unmeasured' });
  expect(result.replaced).toEqual({ present: false, hit: 'unmeasured' });
  expect(result.clicks).toBe(0);
  console.log('PASS scrolled original node, rejected renamed and replaced nodes, no clicks');
} finally {
  await browser.close();
}
