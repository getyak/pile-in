// The audit must tell a control that its scroll container clips out of view
// (offscreen) from a control that something really covers (covered), and must
// sample only the part of a control that is actually painted.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { installAuditHit } from './audit-hit.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/audit-hit');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));

const fixture = `<!doctype html>
<html lang="zh-CN"><body style="margin:0;font:14px sans-serif">
<div data-testid="panel" style="position:relative;width:320px;height:200px;overflow:auto;margin:20px">
  <div data-testid="sticky" style="position:sticky;top:0;height:40px;background:#eee;z-index:2">导航</div>
  <button data-testid="visible" style="display:block;width:140px;height:32px;margin:8px">可见</button>
  <div style="position:relative;width:160px;height:40px;margin:8px">
    <button data-testid="covered" style="width:140px;height:32px">被遮挡</button>
    <div style="position:absolute;inset:0;background:#ccc"></div>
  </div>
  <div style="position:relative;width:160px;height:40px;margin:8px">
    <button data-testid="partial" style="width:140px;height:32px">半遮挡</button>
    <div style="position:absolute;left:0;top:0;width:40px;height:40px;background:#ccc"></div>
  </div>
  <label data-testid="labelled" style="display:block;margin:8px">标签<input data-testid="input" style="display:block;width:140px;height:24px"></label>
  <div style="height:400px"></div>
  <button data-testid="below" style="display:block;width:140px;height:32px;margin:8px">下方</button>
  <div style="height:40px"></div>
</div>
<button data-testid="outside" style="position:absolute;left:-400px;top:20px;width:140px;height:32px">视口外</button>
<label for="absent">错误关联<input id="actual" type="checkbox" data-testid="bad-label"></label>
<label for="linked">可用名称</label><input type="checkbox" id="linked" data-testid="linked" disabled>
<span id="prefix">组合</span><span id="suffix">名称</span>
<input data-testid="multi" aria-labelledby="prefix suffix" aria-label="后备">
<input type="text" data-testid="draft" value="synthetic-draft">
<input type="button" data-testid="button-value" value="确认">
</body></html>`;

const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 800, height: 600 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));

try {
  await page.route('http://audit-hit.test/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture }));
  await page.addInitScript(installAuditHit);
  await page.goto('http://audit-hit.test/');

  const hit = testid => page.getByTestId(testid).evaluate(element => window.__auditHit(element).hit);
  const needsScroll = testid => page.getByTestId(testid).evaluate(element => window.__auditNeedsScroll(element));

  expect(await hit('visible'), 'a control painted in full is clear').toBe('clear');
  expect(await needsScroll('visible'), 'a painted control needs no scrolling').toBe(false);

  expect(await hit('covered'), 'a control under an opaque overlay is covered').toBe('covered');
  expect(await hit('partial'), 'a control whose centre is free but whose edge is covered is partial').toBe('partial');

  // An input is measured through its label, which is what a pointer actually hits.
  expect(await hit('input'), 'an input is measured through its label').toBe('clear');

  const name = testid => page.getByTestId(testid).evaluate(element => window.__auditName(element));
  expect(await name('input')).toMatchObject({ nameSource: 'label', accessibleName: '标签' });
  expect(await name('linked')).toMatchObject({ nameSource: 'label', accessibleName: '可用名称' });
  expect(await name('bad-label')).toMatchObject({ nameSource: '', accessibleName: '' });
  expect(await page.getByTestId('bad-label').evaluate(element => window.__auditTarget(element) === element)).toBe(true);
  expect(await name('multi')).toMatchObject({ nameSource: 'aria', accessibleName: '组合 名称' });
  expect(await name('draft')).toMatchObject({ nameSource: '', accessibleName: '' });
  expect(await name('button-value')).toMatchObject({ nameSource: 'value', accessibleName: '确认' });

  // The regression: a control its scroll container clips away is not occluded.
  expect(await hit('below'), 'a control clipped below the container is offscreen, not covered').toBe('offscreen');
  expect(await needsScroll('below'), 'a clipped control needs scrolling').toBe(true);
  expect(await hit('outside'), 'a control outside the viewport is offscreen').toBe('offscreen');

  // Scrolling it into view makes it measurable, and a sticky header still occludes.
  await page.getByTestId('below').evaluate(element => element.scrollIntoView({ block: 'nearest' }));
  expect(await hit('below'), 'a clipped control is clear once it is scrolled into view').toBe('clear');
  expect(await needsScroll('below'), 'a scrolled control needs no further scrolling').toBe(false);

  await page.getByTestId('panel').evaluate(element => { element.scrollTop = 60; });
  expect(await hit('visible'), 'a control under a sticky header is still covered').toBe('covered');

  // The audit itself must use the shared module rather than a private copy.
  const audit = await readFile(new URL('./button-audit.mjs', import.meta.url), 'utf8');
  expect(audit, 'the audit imports the shared hit module').toContain("import { installAuditHit } from './audit-hit.mjs';");
  expect(audit, 'the audit installs the shared hit module').toContain('await page.addInitScript(installAuditHit);');

  expect(errors).toEqual([]);
  console.log('PASS audit hit acceptance: ' + output);
} finally {
  await browser.close();
}
