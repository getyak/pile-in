import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { copyFileSync, mkdirSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import { build as buildVite } from "vite";
import { isBuiltin } from "node:module";
import { supportChapter, topics } from "../personal/server/support-skills.mjs";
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
const federatedRuntimeFiles = ["native-workspace.mjs", "agent-forks.mjs", "agent-call-permissions.mjs", "friend-agent-roster.mjs", "agent-card-profile.mjs", "native-agent-card-portrait.mjs", "federated-agent-directory.mjs", "federated-agent-host.mjs", "federated-agent-utility.mjs", "caller-project-result.mjs", "caller-folder.mjs", "pi-isolation.mjs", "federated-agent-artifacts.mjs", "federated-workspace-edits.mjs", "matrix-own-agent.mjs"];
// i18n.mjs reaches the shared catalogs through a bare import, so it is bundled instead of copied.
const bundledRuntimeFiles = ["dsh-worker.mjs", "web-providers.mjs", "integration-sdks.mjs", "agent-card-portrait.mjs", "i18n.mjs"];

const friendsRuntimeFiles = ["decisions.mjs", "decision-views.mjs", "friends-client.mjs", "friends-service.mjs", "friends-drafts.mjs", "official-feedback.mjs", "support-skills.mjs", "support-issues.mjs", "cloud-agents.mjs", "friends-live-activities.mjs", "friends-managed-matrix.mjs", "friends-managed-web-reservations.mjs", "friends-welcome-matrix.mjs", "friends-groups.mjs", "friends-message-content.mjs", "account-im.mjs", "dialog-list.mjs", "desktop-directory.mjs", "friends-message-media.mjs", "friends-dining.mjs", "friends-agent-host.mjs", "friends-account.mjs", "friends-login-device.mjs", "friends-provider.mjs", "agent-card-host.mjs", "agent-card-sharing.mjs", "paired-runner-service.mjs", "mobile-companion.mjs", "mobile-run-live-activity.mjs", "workspace-agent-chats.mjs", "friends-mobile-sources.mjs", "owned-workspace-approval.mjs", "owned-workspace-relay.mjs", "owned-workspace-send-queue.mjs", "owned-workspace-worker.mjs", "friends-mobile-push.mjs"];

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
        this.addWatchFile(resolve(__dirname, "resources/icon.png"));
        for (const file of federatedRuntimeFiles) this.addWatchFile(resolve(__dirname, "../personal/server", file));
        for (const file of friendsRuntimeFiles) this.addWatchFile(resolve(__dirname, "../personal/server", file));
        this.addWatchFile(resolve(__dirname, "../personal/server/workspace-guide.mjs"));
        this.addWatchFile(resolve(__dirname, "../personal/server/guide-name.mjs"));
        this.addWatchFile(resolve(__dirname, "../personal/server/agent-workspaces.mjs"));
        this.addWatchFile(resolve(__dirname, "../personal/server/chat-reply.mjs"));
        this.addWatchFile(resolve(__dirname, "../personal/server/chat-steering.mjs"));
        this.addWatchFile(resolve(__dirname, "../personal/server/agent-execution-projects.mjs"));
        this.addWatchFile(resolve(__dirname, "../personal/server/execution-directory-host.mjs"));
        this.addWatchFile(resolve(__dirname, "../personal/server/cc-switch.mjs"));
        this.addWatchFile(resolve(__dirname, "../personal/server/contact-labels.mjs"));
        this.addWatchFile(resolve(__dirname, "../personal/server/contact-label-name.mjs"));
        for (const file of ["index.mjs", "dsh.mjs", "dsh-tools.mjs", "web-tools.mjs", "web-approval.mjs", "web-settings.mjs", "web-url.mjs", "acp-client.mjs", "acp-runtime.mjs", "acp-launch.mjs", "a2a-transport.mjs", "a2a-presence.mjs", "mcp-sdk.mjs", "assistant-inventory.mjs", "assistant-manager.mjs", "assistant-install.mjs", "agent-directory-a2a.mjs", "roomie.mjs", "roomie-executor.mjs", "roomie-context.mjs", "agent-binding-identity.mjs", "project-resources.mjs", "playrooms.mjs", "group-sharing.mjs", "group-tools.mjs", "group-artifacts.mjs", "play-executor.mjs", "play-network.mjs", "runtime.mjs", "im-participation.mjs", "store.mjs", "chat-attachments.mjs", "vault.mjs", "local-agents.mjs", "local-agent-registration.mjs", "integrations.mjs", "message-control.mjs", "agent-turn-control.mjs", "messenger.mjs", "contact-names.mjs", "agent-avatar.mjs", "unread.mjs", "group-avatar.mjs", "agent-profiles.mjs", "agent-info.mjs", "agent-onboarding.mjs", "agent-scheduler.mjs", "host-discovery.mjs", "tool-sessions.mjs", "agent-direct.mjs", "chat-tool-transport.mjs", "agentroom-tool-proxy.mjs", "agentroom-pi-tools.mjs", "conversation-sessions.mjs", "conversation-order.mjs", "conversation-pi.mjs", "conversation-codex.mjs", "codex-isolation.mjs", "group-routing.mjs", "agentroom-pi-receipt.mjs", "artifact-store.mjs", "artifact-tools.mjs", "creation-service.mjs", "collaboration-runtime.mjs", "artifact-api.mjs", "library-material-index.mjs", "material-api.mjs", "provider-approvals.mjs", "native-services.mjs", "remote-nodes.mjs", "desktop-sharing.mjs", "peer-avatars.mjs", "device-network.mjs", "mcp-access.mjs", "chat-tools.mjs", "nango.mjs", "mcp-oauth.mjs", "append-options.mjs", "task-identity.mjs"]) this.addWatchFile(resolve(__dirname, "../personal/server", file));
        for (const file of bundledRuntimeFiles) this.addWatchFile(resolve(__dirname, "../personal/server", file));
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
          execFileSync("/usr/bin/xcrun", ["clang", "-O2", "-Wall", "-Werror",
            resolve(__dirname, "src/native/working-directory.c"), "-o", resolve(output, "working-directory-host")]);
        }
        for (const file of federatedRuntimeFiles) copyFileSync(resolve(__dirname, "../personal/server", file), resolve(output, file));
        writeFileSync(resolve(output, "support-docs.json"), JSON.stringify(Object.fromEntries(topics.map((topic: string) => [topic, supportChapter(topic)]))));
        for (const file of friendsRuntimeFiles) copyFileSync(resolve(__dirname, "../personal/server", file), resolve(output, file));
        copyFileSync(resolve(__dirname, "../personal/server/workspace-guide.mjs"), resolve(output, "workspace-guide.mjs"));
        copyFileSync(resolve(__dirname, "../personal/server/guide-name.mjs"), resolve(output, "guide-name.mjs"));
        copyFileSync(resolve(__dirname, "../personal/server/agent-workspaces.mjs"), resolve(output, "agent-workspaces.mjs"));
        copyFileSync(resolve(__dirname, "../personal/server/chat-reply.mjs"), resolve(output, "chat-reply.mjs"));
        copyFileSync(resolve(__dirname, "../personal/server/chat-steering.mjs"), resolve(output, "chat-steering.mjs"));
        copyFileSync(resolve(__dirname, "../personal/server/agent-execution-projects.mjs"), resolve(output, "agent-execution-projects.mjs"));
        copyFileSync(resolve(__dirname, "../personal/server/execution-directory-host.mjs"), resolve(output, "execution-directory-host.mjs"));
        copyFileSync(resolve(__dirname, "../personal/server/cc-switch.mjs"), resolve(output, "cc-switch.mjs"));
        copyFileSync(resolve(__dirname, "../personal/server/contact-labels.mjs"), resolve(output, "contact-labels.mjs"));
        copyFileSync(resolve(__dirname, "../personal/server/contact-label-name.mjs"), resolve(output, "contact-label-name.mjs"));
        for (const file of ["index.mjs", "dsh.mjs", "dsh-tools.mjs", "web-tools.mjs", "web-approval.mjs", "web-settings.mjs", "web-url.mjs", "acp-client.mjs", "acp-runtime.mjs", "acp-launch.mjs", "a2a-transport.mjs", "a2a-presence.mjs", "mcp-sdk.mjs", "assistant-inventory.mjs", "assistant-manager.mjs", "assistant-install.mjs", "agent-directory-a2a.mjs", "roomie.mjs", "roomie-executor.mjs", "roomie-context.mjs", "agent-binding-identity.mjs", "project-resources.mjs", "playrooms.mjs", "group-sharing.mjs", "group-tools.mjs", "group-artifacts.mjs", "play-executor.mjs", "play-network.mjs", "runtime.mjs", "im-participation.mjs", "store.mjs", "chat-attachments.mjs", "vault.mjs", "local-agents.mjs", "local-agent-registration.mjs", "integrations.mjs", "message-control.mjs", "agent-turn-control.mjs", "messenger.mjs", "contact-names.mjs", "agent-avatar.mjs", "unread.mjs", "group-avatar.mjs", "agent-profiles.mjs", "agent-info.mjs", "agent-onboarding.mjs", "agent-scheduler.mjs", "host-discovery.mjs", "tool-sessions.mjs", "agent-direct.mjs", "chat-tool-transport.mjs", "agentroom-tool-proxy.mjs", "agentroom-pi-tools.mjs", "conversation-sessions.mjs", "conversation-order.mjs", "conversation-pi.mjs", "conversation-codex.mjs", "codex-isolation.mjs", "group-routing.mjs", "agentroom-pi-receipt.mjs", "artifact-store.mjs", "artifact-tools.mjs", "creation-service.mjs", "collaboration-runtime.mjs", "artifact-api.mjs", "library-material-index.mjs", "material-api.mjs", "provider-approvals.mjs", "native-services.mjs", "remote-nodes.mjs", "desktop-sharing.mjs", "peer-avatars.mjs", "device-network.mjs", "mcp-access.mjs", "chat-tools.mjs", "nango.mjs", "mcp-oauth.mjs", "append-options.mjs", "task-identity.mjs"]) copyFileSync(resolve(__dirname, "../personal/server", file), resolve(output, file));
        copyFileSync(resolve(__dirname, "src/main/worker.mjs"), resolve(output, "worker.mjs"));
        for (const file of bundledRuntimeFiles) await buildVite({
          configFile: false,
          // dsh-llm reads its own version via createRequire. The packaged
          // utility has no node_modules and no adjacent npm manifest.
          plugins: ["dsh-worker.mjs", "web-providers.mjs"].includes(file) ? [{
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
          resolve: { conditions: ["node", "import"], ...(["dsh-worker.mjs", "web-providers.mjs"].includes(file) && { mainFields: ["main"] }) },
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
              output: ["dsh-worker.mjs", "web-providers.mjs"].includes(file) ? {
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
