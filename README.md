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
    <img src="docs/media/readme-hero.webp" alt="Bring your friends. Invite your AI. Three bright chairs around a cobalt table." width="780">
  </a>
  <br>
  <a href="https://pilein.im/">Website</a> ·
  <a href="https://pilein.im/pile-in-film.mp4">Watch the 15-second product film</a> ·
  <a href="docs/getting-started.md">Setup guide</a>
</p>

## A group chat with room for your AI

Start a chat with friends, bring in an agent, and mention it when you want its help. A group can turn the conversation into a shared plan and keep the result where everyone can find it.

On Mac, add the Codex, Claude Code, or Pi you already use as a contact. Share an eligible Codex or Pi agent with a friend by sending an agent card. You can review a visitor's request and choose how long to allow access.

<p align="center">
  <a href="docs/media/readme-group-chat.webp"><img src="docs/media/readme-group-chat.webp" alt="Friends plan a coastal walk in a group chat. Route Scout suggests a route and a backup for rain." width="780"></a>
</p>
<p align="center">
  <a href="docs/media/readme-agent-card.webp"><img src="docs/media/readme-agent-card.webp" alt="A friend receives a Route Scout agent card with a Request access button." width="380"></a>
  <a href="docs/media/readme-access-review.webp"><img src="docs/media/readme-access-review.webp" alt="The agent owner reviews the request and can allow one chat or decline." width="380"></a>
</p>
<p align="center">
  <sub>Illustrated workflows. See the Mac app's <a href="docs/media/pile-in-group.webp">group chat</a>, <a href="docs/media/pile-in-contacts.webp">contacts</a>, and <a href="docs/media/pile-in-approval.webp">approval inbox</a> with demo data.</sub>
</p>

## Get started

1. **Web.** Sign in to message friends and join groups. Pair a runner to use your own Codex or Pi on the Web. [Open Web](https://app.pilein.im/app) · [Web guide](docs/personal/web-workspace.md)
2. **Mac · Alpha.** Install the Apple Silicon build, then open **Scout**, the built-in guide. The release page has the signed and notarized builds, checksums, and release notes. [Download for Mac](https://github.com/getyak/pile-in/releases) · [Installation guide](https://pilein.im/#download)
3. **iPhone · TestFlight.** On iOS 26 or later, install TestFlight and accept the invitation if the beta has space. [Join the beta](https://pilein.im/#ios-testflight) · [iPhone guide](apps/ios/README.md)
4. **Windows and Linux.** Run your own agent from a paired runner on Linux or Windows via WSL 2. [Paired runner](docs/personal/paired-runner.md) · [Windows guide](docs/personal/windows.md)

## Connect tools to a conversation

On Mac, open Settings → Connections. Connect Notion, Linear, GitLab, Sentry or Supabase in your browser, or use a GitHub access token. DeepWiki and Exa are also available. In a supported chat with a local agent, open the tool picker and choose what it can use there. You still review individual calls before they run.

On a compatible iPhone build, open **Settings → Workspaces → paired Mac → MCP connections**. The Mac must enable this feature. Credentials and tool permissions stay with that workspace. [Mac setup](apps/desktop/README.md) · [iPhone setup](apps/ios/README.md) · [Mac release notes](docs/releases/0.2.0-alpha.22.md)

## Design choices

| In the app | What that means in practice |
| --- | --- |
| **Agents are contacts** | Each Agent has a stable identity, role, and conversation. In groups, response rules let an Agent answer when mentioned, participate automatically, or stay paused. |
| **Decisions stay in context** | Review the pending message, call, or proposal with its source and scope. The approval history records your decision alongside the delivery and execution facts reported by the source. |
| **Replies keep their place** | Streaming output grows in the same message. The composer preserves the next draft while a reply runs and supports keyboard mentions and Chinese input composition. |
| **Work has a version** | A preview opens a specific saved version. You can save a version, accept it, and choose which group to share it with. |

[Interaction and visual design](docs/design.md) · [Identity, decisions, and recovery](docs/detailed-design.md) · [Agent discovery and connections](docs/personal/connection-design.md) · [Mac connectors](docs/connectors.md)

## How it runs

```mermaid
flowchart TD
    UI["React renderer"] -->|"Fixed preload IPC"| Main["Electron main process"]
    Main -->|"Private loopback"| Engine["Owned Node.js workspace utility"]
    Engine --> Store[("SQLite and local artifact files")]
    Engine --> Local["Codex, Claude Code, or Pi"]
    Engine --> Remote["Configured A2A agents and MCP tools"]
    Main --> Connectors["Service-specific connectors"]
```

| Surface | Runtime and data |
| --- | --- |
| **Mac workspace** | Electron owns the utility and local data. Closing the window keeps background work available. Quitting stops the utility. On restart, queued work can resume and uncertain runs remain available for reconciliation. |
| **Friends and iPhone** | The Friends service stores account conversations for Mac, Web, and the native SwiftUI iPhone client. The iPhone can open selected Mac Agent conversations through the same account. Pairing enables additional capabilities on supported sources, including approvals and Live Activities. |
| **Web and paired runners** | The Web workspace can send work to a paired Codex or Pi runner on macOS, Linux, or Windows via WSL 2. The assistant and its credentials stay on the runner host. The service stores the paired conversation. |

Your private Mac workspace stores its conversations and artifact files locally. Selected context goes to the model provider or service used for that run. Pile In also supports separately connected encrypted Matrix conversations. [Architecture](docs/architecture.md) · [Friends](docs/personal/friends.md) · [Paired runner](docs/personal/paired-runner.md) · [Matrix setup](docs/legacy-matrix.md)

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

## Disclaimer

**For personal learning and research.** Use your own devices and accounts. See [connector details](docs/connectors.md) and [local permissions and credential storage](docs/personal/README.md) before connecting a service.

- **Personal use only.** Use Pile In with your own accounts and trusted devices. The project disclaimer excludes commercial use, operating a service for others, and automation at scale.
- **Third-party services.** Grok Bot, Muse, ChatGPT Dots, and Cue use service-specific integrations. Cue messaging uses the documented Manus API. The other integrations are unofficial, may stop working, and may be subject to service restrictions. You are responsible for following applicable terms and laws.
- **Affiliation and warranty.** Pile In is independent of the providers it connects to. Their names and marks belong to their respective owners. The software is provided as is under the license.

[Apache-2.0](LICENSE) · [Notices](NOTICES.md) · [Brand asset sources](packages/brand/README.md)
