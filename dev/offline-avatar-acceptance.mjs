// Use a synthetic, offline asset bundle. No third-party installation or login.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { cleanDesktopTestEnv, launchDesktopTest } from './desktop-test-env.mjs';

const desktop = resolve(import.meta.dirname, '../apps/desktop');
const require = createRequire(join(desktop, 'package.json'));
const { _electron, expect } = require('@playwright/test');
const { build } = require('vite');
const { createPackage } = createRequire(require.resolve('@electron/packager'))('@electron/asar');
const work = await mkdtemp(join(tmpdir(), 'pile-in-avatar-'));
const profile = join(work, 'profile');
const assets = join(work, 'fixture/dist/renderer/assets');
const contents = join(work, 'fixture-install/Contents');
const env = cleanDesktopTestEnv({
  HOME: work, TMPDIR: tmpdir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  CODEX_HOME: join(work, 'codex'), CLAUDE_CONFIG_DIR: join(work, 'claude'), PI_CODING_AGENT_DIR: join(work, 'pi'),
  AGENTSTUDIO_USER_DATA_DIR: profile,
  AGENTSTUDIO_WORKSPACE: 'personal', AGENTSTUDIO_MOCK_KEYCHAIN: '1', AGENTSTUDIO_GROKBOT_APP: join(work, 'fixture-install') });
for (const cli of ['CODEX', 'PI', 'CLAUDE', 'GEMINI', 'OPENCODE', 'AGY']) {
  env[`AGENTSTUDIO_${cli}_BIN`] = join(work, 'absent', cli);
}
let app;
try {
  await mkdir(assets, { recursive: true });
  await mkdir(join(contents, 'Resources'), { recursive: true });
  await writeFile(join(contents, 'Info.plist'), '<key>CFBundleShortVersionString</key><string>fixture</string>');
  await writeFile(join(assets, 'index.eager-common-test.js'), `
    export function body() { return "sphere starFlower heartChubby" }
    export function color(id) { return [].find(item => item.id === id)?.value??"#345678" }
  `);
  await writeFile(join(assets, 'index.eager-platform-test.js'), `
    export function still() {
      if (typeof require !== 'undefined' || !isSecureContext) throw new Error("Unexpected renderer");
      return "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><circle cx="4" cy="4" r="3"/></svg>');
    }
  `);
  await createPackage(join(work, 'fixture'), join(contents, 'Resources/app.asar'));
  await build({ configFile: false, logLevel: 'warn', publicDir: false, build: {
    outDir: join(work, 'module'), minify: false,
    ssr: join(desktop, 'src/main/connectors/grokavatar.ts'),
    rollupOptions: { external: ['electron'], output: { format: 'cjs', entryFileNames: 'avatar.cjs' } },
  } });
  app = await launchDesktopTest(_electron, { executablePath: require('electron'), args: [desktop], env });
  const page = await app.firstWindow();
  await expect(page.getByTestId('im-app')).toBeVisible();
  const result = await app.evaluate(async ({ app, BrowserWindow }, entry) => {
    const load = process.getBuiltinModule('module').createRequire(entry);
    const shapes = await load(entry).grokShapes(app.getPath('userData'));
    return { version: shapes?.version, visible: BrowserWindow.getAllWindows().some(win => win.isVisible()) };
  }, join(work, 'module/avatar.cjs'));
  expect(result).toEqual({ version: 'fixture/3', visible: false });
  expect((await readdir(join(profile, 'grokbot-shapes'))).filter(file => file.endsWith('.png'))).toHaveLength(25);
  console.log('PASS isolated offline avatar rendering with synthetic ASAR');
} finally {
  await app?.close();
  await rm(work, { recursive: true, force: true });
}
