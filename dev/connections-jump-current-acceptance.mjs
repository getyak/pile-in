// The Connections jump navigation must say where it took the owner: the button of
// the section it last jumped to declares itself current and stays marked, and the
// sticky navigation must not hide what the panel scrolls into view.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/connections-jump-current');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));

const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  integrationFetch: async () => { throw new Error('Integration network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-connections-jump-cli', assistantManager: false, autoGroupNetwork: false,
  mobileCompanion: null, playNetwork: { spawn: () => { throw new Error('Tunnels disabled in synthetic acceptance'); } } });
await server.listen();
const base = 'http://127.0.0.1:' + server.address().port;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '跳转验收', clientId: 'connections-jump-current' }) });
server.store.put('setting', { id: 'workspace-onboarding', completed: true });
server.store.put('contact', { id: 'self', kind: 'human', name: '跳转验收', handle: 'self', color: 'teal', version: 1, availability: 'self', added: true, discovered: false, description: '', instructions: '' });

const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));

try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-settings').click();
  await page.getByTestId('personal-tab-connections').click();
  await expect(page.getByTestId('personal-connections')).toBeVisible();

  const agents = page.getByTestId('personal-jump-agents');
  const tools = page.getByTestId('personal-jump-tools');
  const servers = page.getByTestId('personal-jump-servers');
  const mac = page.getByTestId('personal-jump-mac');
  const services = page.getByTestId('personal-jump-services');
  const agentSection = page.getByTestId('personal-connections-section-add-agent');
  const toolsSection = page.getByTestId('personal-connections-section-tools');
  const panel = page.getByTestId('personal-preference-panel');
  const jumps = page.getByTestId('personal-connections-jumps');
  const add = page.getByTestId('personal-add-a2a');

  // Nothing has been jumped to yet, so nothing declares itself current.
  expect(await agents.getAttribute('aria-current')).toBeNull();
  expect(await tools.getAttribute('aria-current')).toBeNull();

  await agents.click();
  await expect(agents).toHaveAttribute('aria-current', 'location');
  expect(await tools.getAttribute('aria-current')).toBeNull();
  await expect(page.getByTestId('personal-connections-heading-add-agent')).toBeFocused();
  await expect(agentSection).toHaveClass(/integration-jump-target/);

  // Pressing the same jump again keeps the same answer instead of changing nothing
  // while claiming nothing: it stays current and the flash is simply restarted. The
  // second press has to restart the timer, so the flash lasts a full interval from
  // the second press rather than expiring on the first one's schedule.
  await agents.click();
  await expect(agents).toHaveAttribute('aria-current', 'location');
  await expect(agentSection).toHaveClass(/integration-jump-target/);
  const restarted = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const button = document.querySelector('[data-testid="personal-jump-agents"]');
    const section = document.querySelector('[data-testid="personal-connections-section-add-agent"]');
    button.click();
    await wait(500);
    const start = performance.now();
    button.click();
    while (section.classList.contains('integration-jump-target') && performance.now() - start < 4000) await wait(20);
    return performance.now() - start;
  });
  expect(restarted, 'the second press did not restart the arrival flash').toBeGreaterThan(1000);
  expect(restarted, 'the arrival flash never ended').toBeLessThan(2500);

  // The arrival flash ends, the current marker stays.
  await expect(agentSection).not.toHaveClass(/integration-jump-target/, { timeout: 4000 });
  await expect(agents).toHaveAttribute('aria-current', 'location');

  await tools.click();
  await expect(tools).toHaveAttribute('aria-current', 'location');
  expect(await agents.getAttribute('aria-current')).toBeNull();
  await expect(page.getByTestId('personal-connections-heading-tools')).toBeFocused();
  await expect(toolsSection).toHaveClass(/integration-jump-target/);

  // A jump inside a section declares itself the same way.
  await servers.click();
  await expect(servers).toHaveAttribute('aria-current', 'location');
  expect(await tools.getAttribute('aria-current')).toBeNull();
  await expect(page.getByTestId('personal-connections-heading-remote')).toBeFocused();

  // So does a text link that jumps, and it hands the marker over.
  await mac.click();
  await expect(mac).toHaveAttribute('aria-current', 'location');
  expect(await servers.getAttribute('aria-current')).toBeNull();
  await expect(page.getByTestId('personal-local-runtime-heading')).toBeFocused();
  if (await services.count()) {
    await services.click();
    await expect(services).toHaveAttribute('aria-current', 'location');
    expect(await mac.getAttribute('aria-current')).toBeNull();
    await expect(page.locator('#connections-agents-title')).toBeFocused();
  } else {
    console.log('note: personal-jump-services is not rendered in this build');
  }

  // The current navigation button is visibly different from the others, and from a
  // current text link, so the two kinds of current state are not read as one.
  await tools.click();
  await expect.poll(async () => agents.evaluate(element => getComputedStyle(element).boxShadow)).toBe('none');
  await expect.poll(async () => tools.evaluate(element => getComputedStyle(element).boxShadow)).toContain('inset');
  await expect.poll(async () => mac.evaluate(element => getComputedStyle(element).boxShadow)).toBe('none');

  // The sticky navigation must not cover what the panel scrolls into view, and the
  // room it needs is reserved on the target itself rather than on the container.
  for (const width of [1440, 320, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const jump of [agents, tools]) {
      await jump.evaluate((button, large) => { button.style.fontSize = large ? '22px' : ''; }, width === 320);
    }
    await panel.evaluate(element => { element.scrollTop = 0; });
    await expect.poll(async () => {
      const navHeight = await jumps.evaluate(nav => nav.getBoundingClientRect().height);
      const paddingTop = await panel.evaluate(element => parseFloat(getComputedStyle(element).paddingTop));
      const reserved = await add.evaluate(element => parseFloat(getComputedStyle(element).scrollMarginTop));
      return reserved - paddingTop - navHeight;
    }).toBeCloseTo(12);
    const result = await add.evaluate(element => {
      element.scrollIntoView({ block: 'start' });
      const rect = element.getBoundingClientRect();
      const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return { visible: element.contains(top), controlTop: rect.top };
    });
    const navBottom = await jumps.evaluate(nav => nav.getBoundingClientRect().bottom);
    expect(await panel.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    expect(result.visible, 'sticky navigation covered the button at width ' + width).toBe(true);
    expect(result.controlTop).toBeGreaterThanOrEqual(navBottom);

    // Focusing a sticky navigation button must leave the panel where it is: the
    // navigation is already on screen, so nothing is brought into view.
    const parked = await panel.evaluate(element => element.scrollTop);
    for (const jump of [agents, tools]) {
      await jump.focus();
      await expect(jump).toBeFocused();
      await expect.poll(async () => panel.evaluate(element => element.scrollTop), { message: 'focusing the navigation moved the panel at width ' + width }).toBe(parked);
    }
    console.log('width', width, 'navBottom', navBottom, 'controlTop', result.controlTop, 'parked', parked);
  }
  expect(errors).toEqual([]);
  console.log('PASS connections jump current acceptance: ' + output);
} finally {
  await browser.close();
  await server.close();
}
