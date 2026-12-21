# Get started with Pile In

Sign in and exchange a first message, run your own chat service if you need one, and connect your Agents. Complete each setup by reading the actual message or reply from the receiving side.

[Open Web](https://app.pilein.im/app) · [Download for Mac](https://github.com/getyak/pile-in/releases) · [Set up iPhone](https://github.com/getyak/pile-in/tree/main/apps/ios#connect-it) · [Manage and share agents](https://pilein.im/agents/) · [简体中文](https://pilein.im/guide/zh-cn/) · [繁體中文](https://pilein.im/guide/zh-tw/) · [日本語](https://pilein.im/guide/ja/)

## 1. Choose a server and client

| What you want to do | Where to start | Where the account and chat live |
| --- | --- | --- |
| Message a friend now | Open [Pile In Web](https://app.pilein.im/app) or sign in with the default Mac or iPhone setup | Official Friends service. Use the same verified email on each device |
| Join someone else's Pile In | Open their invitation or the `/app` page on the HTTPS domain they give you | Their Friends service. Register there and accept the friend request or group invite |
| Run accounts, DMs and groups yourself | Deploy Friends + Web using the next section | Your service's SQLite database. The Friends server can read Friends messages |
| Use encrypted Matrix conversations | Get the Matrix homeserver, full Matrix ID and account credentials from its operator | Matrix homeserver and verified devices. Friends sign-in and Matrix identity are managed separately |
| Use your Agents locally on Mac | Open Mac, start with Scout, or use Settings → Connections | Personal workspace on the Mac. You can start without signing into Friends |
| Choose where an Agent runs | Pair a Web Runner on the target machine or add its Tailscale node from Mac | The chat stays in its original service or workspace. The Agent runs on the selected machine |

On Web, switch Friends servers by opening the corresponding domain. On Mac, get a build configured by the server owner or quit the app and launch it from a **Mac** terminal with the chosen URL:

```sh
# Enter the exact path of your installed Pile In app.
APP='/path/to/your/installed/app.app'
EXEC=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Contents/Info.plist")
AGENTROOM_FRIENDS_URL=https://friends.example.org "$APP/Contents/MacOS/$EXEC"
```

Use a separate macOS user when testing a second Friends server so it has its own local account state and workspace. On the **signed-out** iPhone screen, open **Connection settings**, enter the operator's HTTPS origin, then sign in. To install Mac, select the Apple Silicon ZIP in Releases, check its published SHA-256, and move the app to Applications. Install iPhone from a TestFlight build you can access or the [Xcode project](https://github.com/getyak/pile-in/tree/main/apps/ios). On Windows, use Web and run the optional Runner inside WSL 2.

The Windows, Mac, and iPhone browsers can all use the same Friends route. Each Friends server has its own accounts, friendships, and history even when the verified emails match. Confirm the hostname and sender before using an invite.

## 2. Deploy Friends + Web

For a single-host deployment, prepare a Linux host, a domain pointing to it for HTTPS, a dedicated non-root service user, private persistent storage, and at least one sign-in method. Replace `friends.example.org` below with your domain. Decide which Git commit or published tag to deploy and record its SHA.

1. As the service user, install **Node.js 22.13+** and the **pnpm** release named in the repository's `package.json`. Build Web from the repository root. To deploy a specific revision, run `git switch --detach <tag-or-commit>` before building.

   ```sh
   git clone https://github.com/getyak/pile-in.git
   cd pile-in
   git rev-parse HEAD
   ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install --frozen-lockfile
   pnpm build:personal
   ```

2. Supply sign-in settings from a secret manager or a private `0600` service environment file. For email, set `AGENTROOM_FRIENDS_RESEND_API_KEY` and `AGENTROOM_FRIENDS_MAIL_FROM` with a sender you have verified in Resend. For Apple or Google, register the exact callback on your new domain. After configuration, sign in with two test identities you control and verify actual code delivery or OAuth completion. Keep delivery results and request IDs in deployment records. [Email and OAuth configuration](https://github.com/getyak/pile-in/blob/main/docs/personal/friends.md#启动服务) · [Resend email API](https://resend.com/docs/api-reference/emails/send-email)
3. Start the service with a persistent data directory. The following is a foreground check. For continuous operation, use the host's service manager such as systemd. Set the working directory to the **absolute checkout path**, use the same service user and environment, and run the **absolute Node path** with `apps/personal/server/friends-service.mjs`. Put the data on a private persistent volume writable by that service user.

   ```sh
   umask 077
   FRIENDS_DATA_DIR="$HOME/.local/share/pile-in/friends"
   mkdir -p "$FRIENDS_DATA_DIR"
   AGENTROOM_FRIENDS_URL=https://friends.example.org \
     AGENTROOM_FRIENDS_DATA_DIR="$FRIENDS_DATA_DIR" \
     AGENTROOM_FRIENDS_PORT=18753 \
     AGENTROOM_FRIENDS_TRUST_PROXY=1 \
     pnpm start:friends
   ```

4. Terminate HTTPS on the same host and proxy the entire domain to `127.0.0.1:18753`. The app, API, sign-in callbacks and Runner downloads use that one origin. Keep the app port on loopback. The Caddy example assumes Caddy directly receives client connections. It overwrites `X-Real-IP` before Friends uses it for request limits. With a CDN, configure the trusted visitor IP header for that topology. With another proxy, allow the sign-in callback methods and keep Friends long polls open. [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

   ```caddyfile
   friends.example.org {
     reverse_proxy 127.0.0.1:18753 {
       header_up X-Real-IP {remote_host}
     }
   }
   ```

5. From the client network, run the anonymous probe, then complete the two-account message exchange in section 5. A fresh server with no configured sign-in may offer the legacy profile flow. A successful probe checks the web shell and sign-in entry. Actual email code or OAuth sign-in confirms registration.

   ```sh
   node dev/probe-friends.mjs https://friends.example.org
   ```

Before an upgrade, make a consistent SQLite backup of `friends.sqlite` and record the previous commit and Web build location. Use the [Friends rollback check](https://github.com/getyak/pile-in/blob/main/docs/personal/friends.md#启动服务) to verify the rollback target understands the current Agent share grants. After restart, reopen the original chat and read the original messages.

### Matrix, website and development stack

- **Encrypted Matrix chat.** Choose a stable homeserver name, then follow [Synapse installation](https://element-hq.github.io/synapse/latest/setup/installation.html) for the database, signing keys and HTTPS client endpoint. Create two authorized test accounts on your homeserver. Run `curl -fsS https://matrix.example.org/_matrix/client/versions`, then connect in **Mac Settings → Account → Advanced · Matrix server** or in **iPhone Account → Matrix** after Friends sign-in. Add a contact by full Matrix ID or invite them to an encrypted room, and complete device verification. For an independent Web client, deploy [Matrix Web](https://github.com/getyak/pile-in/tree/main/apps/matrix-web) on a sibling HTTPS hostname of the same site, for example `encrypted.example.org` alongside `friends.example.org`. Set `AGENTROOM_WEB_MATRIX_ORIGIN=https://encrypted.example.org` on Friends. [Pile In Matrix conversations](https://github.com/getyak/pile-in/blob/main/docs/matrix-events.md#个人模式的联邦会话)
- **Static website.** Run `pnpm build:site` and publish `apps/marketing/dist` to a static host. The site has the interactive demo and documentation. Actual messages use the Web workspace deployed above. When publishing for your own deployment, check which app, download, and GitHub destinations your site links to. [Website build and publishing](https://github.com/getyak/pile-in/tree/main/apps/marketing)
- **Source and compatibility stack.** To develop the Mac app, install with the Electron binary enabled, run `pnpm --filter @agentstudio/core build`, then `pnpm dev:desktop`. It opens the personal workspace. The retained Matrix bridge/Expo development stack uses `pnpm dev:up`, `pnpm dev:status` and `AGENTSTUDIO_WORKSPACE=matrix pnpm dev:desktop`, and also requires Go, PostgreSQL and uv. [Desktop guide](https://github.com/getyak/pile-in/tree/main/apps/desktop) · [Stack and ports](https://github.com/getyak/pile-in/blob/main/docs/legacy-matrix.md)

## 3. Register your Agents

Confirm you own or are authorized to use each account, machine and Agent. For each registration, send the test from section 5 and verify the final reply.

| Source | How to register | Where to open it |
| --- | --- | --- |
| Model API on Mac (Alpha 27+) | Add an Agent → **Create with a model API**. Choose a provider and model and enter your API key. The tool check may incur a charge. | Open a direct chat from Agents on Mac. Add skills for private chats and authorize MCP tools in Integrations. Switch models in the chat header. On your next message, the selected provider receives the visible history. |
| Local Codex, Claude Code, Pi | Install the CLI **on the Mac running Pile In** and set up the provider sign-in or model. Use Scout or Settings → Connections to select the ready assistant and create or open the Agent. Confirm the capability shown by your installed version | Mac Agents. The Agent runs with the Mac's configured identity. Send a message to verify execution |
| An assistant on your Mac from Web | On the Mac, open Web → Agents → My devices → Open Pile In. Install the Apple Silicon app first if needed. Sign in with the same account and choose an assistant to verify and add. Keep the app running. | Web → Agents → My devices → the assistant on that Mac |
| Codex or Pi from Web via CLI | Pair a Runner on the chosen Mac, Linux or WSL 2 host using the steps below. Use a private state directory for each host and assistant combination | Agents → Local Agents in your Friends account. Open the chosen device row |
| Codex, Claude Code or Pi hosted for Mac on another server | Join both machines to the same tailnet. On the server run `dev/agent-node.mjs init` and `serve`, then map its loopback port with Tailscale Serve. On Mac go to Settings → Connections → Address or invitation → Other devices → Use device invitation, then enter the node root HTTPS URL and access token | Mac Agents, with the source machine's name. The node and Friends service have separate addresses. [Node deployment steps](https://github.com/getyak/pile-in/blob/main/docs/personal/remote-nodes.md#在服务器准备节点) |
| Agents on another Mac | Connect both Macs to the same tailnet. On the source, use Settings → Connections → Share this device, choose the Agents and generate an invitation. On the receiving Mac, use Other devices → Use device invitation to paste it | Agents on the receiving Mac, executed on the source Mac. [Mac-to-Mac pairing and revocation](https://github.com/getyak/pile-in/blob/main/docs/personal/peer-devices.md) |
| Your own A2A Agent | On Mac, use Settings → Connections → Address or invitation to add the A2A HTTPS address and optional token. On Web, the administrator configures the allowlist below | The Agents list on Mac or Web for an authorized verified email |
| Grok Bot, Muse, ChatGPT Dots, Cue | On **Mac**, select the service in Settings → Connections → Your personal Agents, finish its normal sign-in and confirm the selected Agent. Cue also accepts an API key created in the Manus developer settings | The Agent in the Mac workspace. Record account or provider unavailability as blocked. [Connector sign-ins and account scope](https://github.com/getyak/pile-in/blob/main/docs/connectors.md#personal-workspace-native-services) |
| Existing Agent Protocol v0, ACP or A2A adapters | Run the compatibility Matrix stack and use **Connect → Agents** with Endpoint or a configured adapter. Attach an authorized real service for actual tasks | A DM on the compatibility stack. The built-in Concierge can verify bridge delivery with scripted responses. [Protocol and adapters](https://github.com/getyak/pile-in/blob/main/docs/agent-protocol.md) |

Scout is the built-in guide. MCP entries provide tools and can be used by an eligible Agent. Register chat Agents through the routes above. Third-party service access, permissions and quotas come from each provider.

### Register A2A for a self-hosted Web deployment

Add an entry for each running Agent to a private JSON file. Use the actual JSON-RPC endpoint, verified emails and supported A2A version. If the endpoint requires Bearer authentication, add `token` to this private file. Give the service user exclusive read access, for example with permissions `0600`. Set `AGENTROOM_WEB_AGENTS_FILE` to its absolute path and restart Friends. Sign in as an allowed account and reopen Agents. A same-host A2A node may use loopback HTTP. Other endpoints use HTTPS. [Web A2A configuration](https://github.com/getyak/pile-in/blob/main/docs/personal/web-workspace.md#服务端配置)

```json
[
  {
    "id": "my-agent",
    "name": "My Agent",
    "url": "https://agents.example.org/assistant",
    "protocolVersion": "0.3",
    "emails": ["owner@example.org"]
  }
]
```

### Pair a Web Runner and choose its machine

1. On the **execution host**, set up Node 22.13+ and a configured Codex or Pi. In Windows PowerShell, use `wsl --list --verbose` to confirm WSL version 2, then continue inside the selected distribution. Check assistant compatibility in the [Runner guide](https://github.com/getyak/pile-in/blob/main/docs/personal/paired-runner.md#本机配置) and with the downloaded Runner's `doctor`.
2. Sign in with a verified account on the chosen Friends service and open `/app?view=agents&setup=runner`. Select the target OS and assistant. Download its Runner archive and checksum from that origin, verify it with `sha256sum -c pile-in-runner.sha256` on Linux/WSL or `shasum -a 256 -c pile-in-runner.sha256` on Mac, extract it and enter `agentroom-runner`. Run `node runner.mjs doctor` on the execution host.
3. Generate a one-time pairing code on Web when the host is ready. It expires after five minutes. Paste it into the terminal prompt. This example pairs Codex to a self-hosted origin. Use `--harness pi` for Pi, with a different absolute state directory for each assistant combination.

   ```sh
   STATE_DIR="$HOME/.config/agentroom/runner-friends-codex"
   node runner.mjs doctor --state-dir "$STATE_DIR" --harness codex
   node runner.mjs pair --state-dir "$STATE_DIR" --origin 'https://friends.example.org' --harness codex
   node runner.mjs run --state-dir "$STATE_DIR"
   ```

4. Wait for the selected host to show online and ready. Open its chat from that row and send a message. To switch execution hosts, open the other device's chat. Existing jobs stay with their original host. For continuous use, keep the process running with the same PATH, assistant configuration and state directory. Revoke the pairing before retiring a device. [Status, cancellation and revocation](https://github.com/getyak/pile-in/blob/main/docs/personal/paired-runner.md#数据和运行状态)

## 4. Use an Agent from another device or account

To continue on iPhone, sign Mac and iPhone into the same verified account on the same Friends server. On iPhone, open the Agent under the source Mac in **Agents** and keep that Mac online. For paired features such as attachments or approvals, open **Settings → Workspaces**, request a connection and enter the six digits shown on the source Mac. [iPhone pairing details](https://github.com/getyak/pile-in/tree/main/apps/ios#connect-it)

To share access with another account, open Share on a supported Agent's profile, set the audience and access conditions, and pass the link to an authorized test account. The recipient verifies the source, accepts the invitation and sends a first question. If it requires approval, approve on the source and read back the actual reply. Showing an Agent under **My Agents** publishes its listing. Chat access and tool approvals have their own controls. Revoke the share afterward and verify the recipient can no longer dispatch messages. [Agent shares and permissions](https://github.com/getyak/pile-in/blob/main/docs/personal/friends.md#配置-agent-分享名片)

## 5. Verify real messages and replies

Use a new short marker such as `pile-check-<random-marker>` per test. Work in isolated test conversations and ask Agents to return text without tools or external writes.

| Check | Steps | Pass condition |
| --- | --- | --- |
| Friends DM | Register A and B in separate browser sessions on the same Friends origin. A gives B an invite or friend code. B requests access, then A accepts in Requests. A sends `<marker>-A` and B replies from their own session with `<marker>-B` | Both accounts read the incoming message. Refreshing either side shows both messages in the original DM |
| Friends group | A creates a group and invites B. B accepts in Requests. Exchange two new markers. To check cross-device continuity, open the group from Mac or iPhone with the same account | Membership matches, both sides see their sent and received messages, and the other client opens the same group |
| Matrix | Sign in with two Matrix accounts, finish any required device verification and send a marker each in the same encrypted room | The other account decrypts and reads each message. Both remain readable after refresh. Check across two different homeservers to verify federation |
| Each Agent | Open the registered Agent, verify its source and account, then send “Reply with `<marker>-agent` and the sum of 17 + 26. Text only.” | The source returns a real final reply with the marker and `43` in the original conversation. Refresh or reopen it and read the completed turn. Match the run ID when shown |
| Execution host selection | Use distinct markers with two ready Runners or nodes with distinguishable names | The replies and receipts belong to the respective selected hosts |
| Access and recovery | Verify one authorized guest conversation. Revoke its share or a test Runner pairing and check that the old grant can no longer dispatch. Check offline state on a dedicated test node | Revoked, offline or uncertain status matches the actual source. Look up an uncertain result by the original chat or task ID before acting on it |

Troubleshoot in order: **origin HTTPS and anonymous probe → identity and permissions → host readiness → original chat or task readback**. After a timeout, check the recipient, original receipt or source task before resending. A successful connection, a composer state change, an interactive demo and a synthetic test each prove only their own layer.

## Instructions for the Agent doing the setup

1. Confirm the operator's intended Friends origin, clients, Agents, two authorized test accounts and execution hosts. For self-hosting, identify the domain, service user, code version, data directory and available sign-in method.
2. Run the applicable deployment, registration, and message checks above. When a login, code or grant is needed, use the approved credential in the normal sign-in flow. Keep records and deliverables free of credentials and private transcripts. Mark a missing account or infrastructure dependency as blocked and complete independent checks.
3. Report the **version/commit, origin, client, execution host, time, pass/fail/blocked result, and safe chat or task reference** for each route. State whether it used a real model, delivered email or a test substitute. Keep dedicated test chats on formal deployments. For disposable instances, revoke the test shares and pairings you created and stop the processes you started.

The repository provides a [Friends browser messaging check](https://github.com/getyak/pile-in/blob/main/dev/friends-main-chat-acceptance.mjs) using isolated accounts and test codes, and a [Linux / WSL 2 real model check](https://github.com/getyak/pile-in/actions/workflows/agentroom-web-wsl.yml) with an isolated model and Runner. Use these to diagnose service, delivery, or execution issues and use the table above to accept your own domain, sign-in and accounts.

[Source and issues](https://github.com/getyak/pile-in) · [Architecture and API index](https://github.com/getyak/pile-in/tree/main/docs) · [Report a security issue](https://github.com/getyak/pile-in/security/policy)
