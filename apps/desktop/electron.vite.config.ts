import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { copyFileSync, cpSync, mkdirSync, realpathSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import { build as buildVite } from "vite";
import { isBuiltin } from "node:module";
import { supportChapter, topics } from "../personal/server/support-skills.mjs";
import { copiedRuntimeFiles, bundledRuntimeFiles } from "../personal/server/runtime-manifest.mjs";
import pkg from "./package.json";
import { connectorProfile, connectorModules } from "./connector-build.mjs";

const profile = connectorProfile();
const core = profile === "core";
import { desktopSource } from "../../dev/desktop-test-env.mjs";
import { readFileSync, writeFileSync } from "node:fs";

const buildInfo = (() => {
  try { return { ...desktopSource(resolve(__dirname, "../..")), browserWorkspace: 1 }; }
  catch { return { revision: "unknown-source", automation: 0, browserWorkspace: 0 }; }
})();
const sourceRevision = buildInfo.revision;
// The runtime file lists live in apps/personal/server/runtime-manifest.mjs so
// the desktop copy/watch lists and GET /api/health cannot drift apart.
const dshRuntimeFiles = new Set(["dsh-worker.mjs", "web-providers.mjs"]);

// Main and preload are emitted as CommonJS (the package is not "type": "module"),
// which the sandboxed preload requires. The renderer is bundled locally and
// loaded with loadFile in production; it never loads remote code.
export default defineConfig({
  main: {
    resolve: { alias: core ? { "./connectors/manager": resolve(__dirname, "src/main/core-connectors.ts") } : {} },
    // Also correct when Electron is started on the bundle file directly.
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __APP_REVISION__: JSON.stringify(sourceRevision),
      __AGENTROOM_FRIENDS_URL__: JSON.stringify(process.env.AGENTROOM_FRIENDS_URL?.trim() || ""),
      __AGENTROOM_MATRIX_DISCOVERY_ORIGIN__: JSON.stringify(process.env.AGENTROOM_MATRIX_DISCOVERY_ORIGIN?.trim() || ""),
      __AGENTROOM_WELCOME_ROOM_ID__: JSON.stringify(process.env.AGENTROOM_WELCOME_ROOM_ID || ""),
      __AGENTROOM_WELCOME_ROOM_VIA__: JSON.stringify(process.env.AGENTROOM_WELCOME_ROOM_VIA || ""),
    },
    plugins: [{
      name: "agentstudio-personal-runtime",
      buildStart() {
        this.addWatchFile(resolve(__dirname, "src/native/working-directory.c"));
        this.addWatchFile(resolve(__dirname, "src/native/media-input.swift"));
        this.addWatchFile(resolve(__dirname, "resources/icon.png"));
        for (const file of [...copiedRuntimeFiles, ...bundledRuntimeFiles]) this.addWatchFile(resolve(__dirname, "../personal/server", file));
        this.addWatchFile(resolve(__dirname, "src/main/worker.mjs"));
      },
      async writeBundle({ dir }, bundle) {
        const ids = Object.values(bundle).flatMap(chunk => chunk.type === "chunk" ? Object.keys(chunk.modules) : []);
        const modules = connectorModules(ids, profile);
        const mainOutput = dir || resolve(__dirname, "out/main");
        writeFileSync(resolve(mainOutput, "build-info.json"), JSON.stringify({ ...buildInfo, connectorProfile: profile, connectorModules: modules }, null, 2));
        copyFileSync(resolve(__dirname, "resources/icon.png"), resolve(mainOutput, "app-icon.png"));
        const output = resolve(mainOutput, "personal");
        mkdirSync(output, { recursive: true });
        if (process.platform === "darwin") {
          execFileSync("/usr/bin/xcrun", ["swiftc", "-O",
            resolve(__dirname, "src/native/window-tools.swift"), "-o", resolve(output, "window-tools")]);
          execFileSync("/usr/bin/xcrun", ["swiftc", "-O",
            resolve(__dirname, "src/native/media-input.swift"), "-o", resolve(output, "media-input")]);
          // Keep Playwright's runtime assets beside its code. Never copy a browser profile.
          cpSync(realpathSync(resolve(__dirname, "node_modules/playwright-core")), resolve(output, "playwright-core"),
            { recursive: true, filter: source => !source.endsWith("/bin") && !source.endsWith("/types") });
          execFileSync("/usr/bin/xcrun", ["clang", "-O2", "-Wall", "-Werror",
            resolve(__dirname, "src/native/working-directory.c"), "-o", resolve(output, "working-directory-host")]);
        }
        for (const file of copiedRuntimeFiles) copyFileSync(resolve(__dirname, "../personal/server", file), resolve(output, file));
        writeFileSync(resolve(output, "support-docs.json"), JSON.stringify(Object.fromEntries(topics.map((topic: string) => [topic, supportChapter(topic)]))));
        copyFileSync(resolve(__dirname, "src/main/worker.mjs"), resolve(output, "worker.mjs"));
        for (const file of bundledRuntimeFiles) await buildVite({
          configFile: false,
          // dsh-llm reads its own version via createRequire. The packaged
          // utility has no node_modules and no adjacent npm manifest.
          plugins: dshRuntimeFiles.has(file) ? [{
            name: "pile-dsh-runtime",
            transform(source, id) {
              if (id.endsWith("/dsh-session-persistence-jsonl/lib/index.js")) {
                copyFileSync(resolve(id, "../worker.cjs"), resolve(output, "worker.cjs"));
                // Like DSH's single-process web host, one worker exclusively
                // owns a fresh private root. The in-process session claim
                // guards writers. Never use this build with shared roots.
                const flock = 'import { tryLockExclusive } from "@deepseek-ai/node-addon-system/flock";';
                if (!source.includes(flock)) throw new Error("Review DSH session ownership after upgrade");
                return source.replace(flock, "const tryLockExclusive = async () => {};");
              }
              if (!id.endsWith("/dsh-llm/lib/index.js")) return;
              const { version } = JSON.parse(readFileSync(resolve(id, "../../package.json"), "utf8"));
              return source.replace('createRequire(import.meta.url)("../package.json")', JSON.stringify({ version }));
            },
          }] : [],
          publicDir: false,
          logLevel: "warn",
          // DSH time imports the Node default export from rrule. Its browser ESM entry has only named exports.
          resolve: { conditions: ["node", "import"], ...((dshRuntimeFiles.has(file) || file === "integration-sdks.mjs") && { mainFields: ["main"] }) },
          build: {
            outDir: output,
            emptyOutDir: false,
            target: "node22",
            lib: {
              entry: resolve(__dirname, "../personal/server", file),
              formats: ["es"],
              fileName: () => file,
            },
            rollupOptions: {
              external: name => isBuiltin(name),
              output: dshRuntimeFiles.has(file) ? {
                codeSplitting: false,
                banner: 'import { createRequire as pileRequire } from "node:module"; const require = pileRequire(import.meta.url);',
              } : {},
            },
          },
        });
      },
    }],
    // Brand images are imported with ?asset and copied into out/; don't leave them as a runtime require.
    build: { externalizeDeps: { exclude: ["@agentstudio/brand", "@agentstudio/personal"] } },
  },
  preload: {
    build: { isolatedEntries: true, rollupOptions: { input: {
      index: resolve(__dirname, "src/preload/index.ts"),
      personal: resolve(__dirname, "src/preload/personal.ts"),
      matrix: resolve(__dirname, "src/preload/matrix.ts"),
    } } },
  },
  renderer: {
    define: { __PILE_IN_CORE__: JSON.stringify(core) },
    root: resolve(__dirname, "src/renderer"),
    plugins: [react()],
    // Dev server stays on loopback like the rest of the local stack.
    server: { host: "127.0.0.1" },
    build: {
      rollupOptions: { input: {
        legacy: resolve(__dirname, "src/renderer/index.html"),
        personal: resolve(__dirname, "src/renderer/personal/index.html"),
        matrix: resolve(__dirname, "src/renderer/matrix/index.html"),
        guest: resolve(__dirname, "src/renderer/guest/index.html"),
      } },
    },
  },
});
