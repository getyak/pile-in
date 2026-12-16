<h1 align="center">Pile In</h1>
<p align="center"><strong>Open-source group chat for you, your friends, and the AI you already use.</strong></p>
<p align="center">
  <a href="https://pilein.im/#demo"><strong>Try the interactive demo</strong></a> ·
  <a href="https://app.pilein.im/app">Open Web</a> ·
  <a href="https://github.com/getyak/pile-in/releases">Download for Mac</a> ·
  <a href="https://pilein.im/#ios-testflight">iPhone beta</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://pilein.im/#demo">
    <img src="docs/media/github-social.png" alt="Bring your friends. Invite your AI. Route Scout saves the Saturday plan." width="780">
  </a>
  <br>
  <a href="https://pilein.im/">Website</a> ·
  <a href="https://pilein.im/pile-in-film.mp4">Watch the 15-second product film</a> ·
  <a href="docs/getting-started.md">Setup guide</a>
</p>

## A group chat with room for your AI

Start a chat with friends, bring in an agent, and mention it when you want its help. A group can turn the conversation into a shared plan and keep the result where everyone can find it.

Use Contacts to find people and send friend requests. On Mac, open Agents to connect your own Codex, Claude Code, or Pi. Share an eligible Codex or Pi agent with a friend by sending an agent card. You can review a visitor's request and choose how long to allow access.

<p align="center">
  <a href="apps/marketing/public/screens/mac.webp"><img src="apps/marketing/public/screens/mac.webp" width="780" alt="Ava asks about the coast by train. Codex suggests a route and a rainy-day alternative on Mac."></a>
</p>
<p align="center">
  <a href="apps/marketing/public/screens/iphone.webp"><img src="apps/marketing/public/screens/iphone.webp" width="200" alt="Weekend plans on iPhone"></a>
  <a href="apps/marketing/public/screens/agent-card.webp"><img src="apps/marketing/public/screens/agent-card.webp" width="300" alt="Ava’s Route Scout agent card with a first-chat approval requirement"></a>
  <a href="apps/marketing/public/screens/mcp.webp"><img src="apps/marketing/public/screens/mcp.webp" width="266" alt="MCP service connections on Mac"></a>
  <br><sub>Cropped Mac and iPhone captures with fictional conversations and sample replies. Open any image to zoom in.</sub>
</p>

## Get started

1. **Web.** Sign in to message friends and join groups. Pair a runner to use your own Codex or Pi on the Web. [Open Web](https://app.pilein.im/app) · [Web guide](docs/personal/web-workspace.md)
2. **Mac · Alpha.** Install the Apple Silicon build, then open **Scout**, the built-in guide. The release page has the signed and notarized builds, checksums, and release notes. [Download for Mac](https://github.com/getyak/pile-in/releases) · [Installation guide](https://pilein.im/#download) · [Mac release notes](docs/releases/0.2.0-alpha.27.md)
3. **iPhone · TestFlight.** On iOS 26 or later, install TestFlight and accept the invitation if the beta has space. [Join the beta](https://pilein.im/#ios-testflight) · [iPhone guide](apps/ios/README.md)
4. **Windows and Linux.** Run your own agent from a paired runner on Linux or Windows via WSL 2. [Paired runner](docs/personal/paired-runner.md) · [Windows guide](docs/personal/windows.md)

## Connect tools to a conversation

On Mac, open **Integrations** to browse 38 services by task or source. Try Exa or DeepWiki without signing in, authorize Notion in a browser, or supply a GitHub token. You can also add your own MCP address or Nango connection. In a supported chat, choose which local agents may use the tool. Review each request before it runs.

On a compatible iPhone build, open **Settings → Workspaces → paired Mac → MCP connections**. The Mac must enable this feature. Credentials and tool permissions stay with that workspace. [Mac setup](apps/desktop/README.md) · [iPhone setup](apps/ios/README.md) · [Alpha 25 integrations](docs/releases/0.2.0-alpha.25.md)

## Design choices

| In the app | What that means in practice |
| --- | --- |
| **Agents in chats** | Each Agent has a stable identity, role, and conversation. In groups, response rules let an Agent answer when mentioned, participate automatically, or stay paused. |
| **Decisions stay in context** | Review the pending message, call, or proposal with its source and scope. The approval history records your decision alongside the delivery and execution facts reported by the source. |
| **Replies keep their place** | Streaming output grows in the same message. The composer preserves the next draft while a reply runs and supports keyboard mentions and Chinese input composition. |
| **Work has a version** | A preview opens a specific saved version. You can save a version, accept it, and choose which group to share it with. |

[Interaction and visual design](docs/design.md) · [Identity, decisions, and recovery](docs/detailed-design.md) · [Agent discovery and connections](docs/personal/connection-design.md) · [Mac connectors](docs/connectors.md)

## How it runs

```mermaid
flowchart TD
    subgraph Mac["Mac · Private workspace"]
      UI["React"] -->|Preload IPC| Host["Electron"]
      Host -->|Loopback| Engine["Node.js"]
      Engine --> DB[("SQLite + files")]
      Engine --> Agent["Codex / Claude Code / Pi"]
    end
    Engine -->|Approved tool call| Tools["MCP services"]
    Agent -->|Selected context| Provider["Model provider"]
    Engine <-->|Account chats| Friends[("Friends service")]
    Clients["Web / iPhone"] <--> Friends
    Friends <-->|Paired jobs| Runner["Runner · Codex / Pi"]
```

| Surface | Runtime and data |
| --- | --- |
| **Mac workspace** | Electron owns the utility and local data. Closing the window keeps background work available. Quitting stops the utility. On restart, queued work can resume and uncertain runs remain available for reconciliation. |
| **Friends and iPhone** | The Friends service stores account conversations for Mac, Web, and the native SwiftUI iPhone client. The iPhone can open selected Mac Agent conversations through the same account. Pairing enables additional capabilities on supported sources, including approvals and Live Activities. |
| **Web and paired runners** | The Web workspace can send work to a paired Codex or Pi runner on macOS, Linux, or Windows via WSL 2. The assistant and its credentials stay on the runner host. The service stores the paired conversation. |

Private Mac chats and files are stored locally. If you enable [history sync](docs/personal/owned-history.md), Friends stores a copy of the selected text. Ordinary Friends messages are stored in plaintext on the server. [Encrypted Matrix rooms](docs/matrix-events.md) use end-to-end encryption. When you involve an Agent, the model or service can receive selected context after decryption. [Switching providers](docs/personal/dsh.md) can share visible history and tool results with the new provider on the next turn.

[Architecture](docs/architecture.md) · [Friends](docs/personal/friends.md) · [Paired runner](docs/personal/paired-runner.md) · [Legacy Matrix stack](docs/legacy-matrix.md)

### Follow a tool call through the code

Start at the [chat tool picker](apps/personal/src/QuickChatTools.tsx), follow the [workspace access checks](apps/personal/server/mcp-access.mjs), then see how the [OAuth integration tests](apps/personal/server/mcp-oauth-integration.test.mjs) exercise service authorization. To connect an external agent, read the [A2A protocol](docs/agent-protocol.md) and [desktop API](docs/api.md).

<details>
<summary><strong>Run from source</strong></summary>

Use Node.js 22.13+ and the pnpm version pinned in [package.json](package.json).

```sh
git clone https://github.com/getyak/pile-in.git
cd pile-in
pnpm install --frozen-lockfile
pnpm --filter @agentstudio/core build
pnpm dev:desktop
```

Use `pnpm dev:desktop:test` for isolated app data. Your local CLI logins and quotas are shared. To run a real model conversation, install and sign in to a supported CLI. See the [desktop guide](apps/desktop/README.md) for packaging and updates.

`apps/desktop` owns the Electron host and native lifecycle. `apps/personal` contains the shared messenger and workspace engine. `apps/ios` contains the native iPhone app. `apps/marketing` contains the website, interactive demo, and film. See the [documentation map](docs/README.md) for API contracts, tests, and the retained Matrix stack.

</details>

## Contribute

Pile In was previously called AgentRoom. Issues, pull requests, and releases continue in this repository. [Contributing](CONTRIBUTING.md) · [Repository migration](docs/repository.md) · [Roadmap](docs/roadmap.md) · [Security reporting](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md)

## License and third-party services

[Apache-2.0](LICENSE) permits commercial use, modification and redistribution of the code subject to its terms. It grants no access to third-party services. See [notices](NOTICES.md) for third-party materials.

- **Mac builds.** Future Core downloads omit the native PA connectors. Switching is manual. Keep your current build if you use these services. [Profiles and updates](docs/connectors.md#distribution)
- **Connector support.** We support using the experimental Mac connectors with your own accounts on your own trusted devices. Check [connector limitations](docs/connectors.md) and [local credential storage](docs/personal/README.md) before connecting.
- **Self-hosted PAs.** The Mac compatibility build can connect to your [OpenClaw Gateway and Hermes API Server](docs/connectors.md#self-hosted-pas) for text chat.
- **Third-party services.** Grok Bot, Muse, ChatGPT Dots, and Cue use service-specific integrations. Cue messaging uses the documented Manus API. The other integrations are unofficial, may stop working, and may be subject to service restrictions. You are responsible for following applicable terms and laws.
- **Affiliation and warranty.** Pile In is independent of the providers it connects to. Their names and marks belong to their respective owners. The software is provided as is under the license.

[Apache-2.0](LICENSE) · [Notices](NOTICES.md) · [Brand asset sources](packages/brand/README.md)
