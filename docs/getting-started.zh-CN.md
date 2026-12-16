# Pile In 上手与部署

从登录和第一条消息开始，按需部署自己的聊天服务器、接入 Agent，再从接收方确认消息确实送达。

[打开正式网页版](https://app.pilein.im/app) · [下载 Mac](https://github.com/getyak/pile-in/releases) · [iPhone 安装](https://github.com/getyak/pile-in/tree/main/apps/ios#connect-it) · [管理和分享 Agent](https://pilein.im/agents/zh-cn/) · [English](https://pilein.im/guide/) · [繁體中文](https://pilein.im/guide/zh-tw/) · [日本語](https://pilein.im/guide/ja/)

## 1. 选服务器和客户端

| 你要做什么 | 从哪里开始 | 账号、会话在哪里 |
| --- | --- | --- |
| 现在就和朋友聊天 | 打开 [官方 Web](https://app.pilein.im/app)，或用 Mac、iPhone 的默认登录入口 | 官方 Friends 服务。各端用同一个已验证邮箱登录 |
| 加入别人运营的 Pile In | 打开主人给你的邀请链接或其 HTTPS 域名下的 `/app` | 主人的 Friends 服务。在同一个服务注册并接受好友或群邀请 |
| 自己管理账号、私信和群 | 部署自己的 Friends + Web，按下方步骤接入客户端 | 自己维护的 SQLite 服务库，服务端可读取 Friends 消息 |
| 使用 Matrix 加密会话 | 从管理员取得 Matrix homeserver、完整 MXID 和账户凭据 | Matrix homeserver 与已核验设备。Friends 登录和 Matrix 身份各自管理 |
| 只在 Mac 上和自己的 Agent 聊天 | 打开 Mac 后从 Scout 开始，或到「设置 → 连接」 | Mac 的个人工作区。可以先跳过 Friends 登录 |
| 选哪台电脑运行 Agent | 在对应机器上配对 Web Runner，或者从 Mac 接入 Tailscale 节点 | 聊天仍在原服务或工作区，模型在选中的机器上运行 |

Web 通过打开相应域名切换 Friends 服务。Mac 使用发行包的默认服务；自建服务可用管理员配置的构建，也可退出 App 后在 **Mac** 的终端指定地址启动：

```sh
# 填写已安装的 Pile In 应用的完整路径。
APP='/path/to/your/installed/app.app'
EXEC=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Contents/Info.plist")
AGENTROOM_FRIENDS_URL=https://friends.example.org "$APP/Contents/MacOS/$EXEC"
```

用独立 macOS 用户验收其他 Friends 服务器，便于隔离原安装的账号和工作区。iPhone 在**未登录**界面打开 **Connection settings（连接设置）**，输入管理员给的 HTTPS 源站，再登录。正式 Mac 包从 Releases 选 Apple Silicon 的 ZIP，核对对应 SHA-256，再将 App 移到「应用程序」。iPhone 从已获准的 TestFlight 构建或 [Xcode 工程](https://github.com/getyak/pile-in/tree/main/apps/ios) 安装。Windows 使用 Web，需要执行本机 Agent 时在 WSL 2 安装 Runner。

Windows、Mac 和 iPhone 都可以先在浏览器走同一条 Friends 路线。不同 Friends 服务器即使用相同邮箱，也各自拥有账号、好友和历史。打开邀请前先核对主机名和对方身份。

## 2. 部署自己的 Friends + Web

下面是一条单机部署路径。准备一台可长期运行的 Linux 主机、指向它的 HTTPS 域名、一个专用非 root 服务用户、私有持久数据目录，以及至少一种已配置的登录方式。实例域名以下用 `friends.example.org` 举例。先决定部署的 Git 提交或已公开的标签，记录其 SHA。

1. 在服务用户下安装 **Node.js 22.13+** 和仓库 `package.json` 指定的 **pnpm**，构建 Web。命令在仓库根目录执行。若部署指定版本，在构建前用 `git switch --detach <标签或提交>` 切到该版本。

   ```sh
   git clone https://github.com/getyak/pile-in.git
   cd pile-in
   git rev-parse HEAD
   ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install --frozen-lockfile
   pnpm build:personal
   ```

2. 用主机的 secret manager 或权限为 `0600` 的进程环境文件注入登录配置。邮箱登录设置 `AGENTROOM_FRIENDS_RESEND_API_KEY` 和 `AGENTROOM_FRIENDS_MAIL_FROM`，使用 Resend 已验证的发件地址。也可配置 Apple 或 Google，在提供方登记这个自建域名的精确回调。配置后用你控制的两个测试邮箱实际收码登录。部署程序只应记录投递结果与请求编号。 [邮箱与 OAuth 配置](https://github.com/getyak/pile-in/blob/main/docs/personal/friends.md#启动服务) · [Resend 发信 API](https://resend.com/docs/api-reference/emails/send-email)
3. 在服务用户下启动并保留数据目录。以下前台命令适合首次核对。长期运行时用 systemd 等宿主管理器，将 **仓库绝对路径**设为工作目录，以同一个用户和环境执行 **Node 的绝对路径**加 `apps/personal/server/friends-service.mjs`，把数据目录放到独立持久卷并设为仅服务用户可读写。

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

4. 同机 HTTPS 反代把整个域名交给 `127.0.0.1:18753`，让网页、API、登录回调和 Runner 下载同源。开放域名所需的 HTTPS 入口，保持应用端口在回环。以下示例假设 Caddy 直接接收访客连接，并覆盖 Friends 限流所用的 `X-Real-IP`。前面另有 CDN 时，按该拓扑配置可信访客 IP 头。若使用其他反代，允许登录回调的方法和 Friends 长轮询完成。 [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

   ```caddyfile
   friends.example.org {
     reverse_proxy 127.0.0.1:18753 {
       header_up X-Real-IP {remote_host}
     }
   }
   ```

5. 从客户端所在网络核对服务，再做第 5 节双账号收发。未配置登录时新实例可能出现旧名片流程。探针退出为 0 代表网页外壳和匿名登录入口可用，完成注册仍以实际收到验证码或 OAuth 登录为准。

   ```sh
   node dev/probe-friends.mjs https://friends.example.org
   ```

升级前用 SQLite 一致性备份保留 `friends.sqlite`，记下旧提交和 Web 产物位置。按 [Friends 回滚检查](https://github.com/getyak/pile-in/blob/main/docs/personal/friends.md#启动服务) 验证旧服务能执行当前 Agent 分享授权，再决定是否回滚。重启后重新读取原会话和原消息。

### Matrix、网站与开发栈

- **Matrix 加密聊天**。先确定稳定的 homeserver 名称，再按 [Synapse 安装说明](https://element-hq.github.io/synapse/latest/setup/installation.html) 配置数据库、签名密钥和 HTTPS 客户端入口。由管理员在自己的 homeserver 创建两个授权测试账号。先用 `curl -fsS https://matrix.example.org/_matrix/client/versions` 核对客户端入口，再在 Mac「设置 → 账号 → 高级 · Matrix 服务器」或 iPhone 登录 Friends 后的「我 → Matrix」连接。用完整 MXID 加好友或邀请进加密房间，并完成设备核验。需要网页入口时按 [独立 Matrix Web](https://github.com/getyak/pile-in/tree/main/apps/matrix-web) 部署到与 Friends 同站的独立 HTTPS 子域名，例如 `encrypted.example.org` 和 `friends.example.org`，并在 Friends 设置 `AGENTROOM_WEB_MATRIX_ORIGIN=https://encrypted.example.org`。 [Pile In Matrix 会话](https://github.com/getyak/pile-in/blob/main/docs/matrix-events.md#个人模式的联邦会话)
- **静态官网**。如需部署项目站点，`pnpm build:site` 后将 `apps/marketing/dist` 发布到静态主机。站点含互动演示和文档，真实收发走上一步部署的 Web 工作区。给自己的分发站点构建前核对官方 App、下载和 GitHub 链接是否指向预期目标。 [官网构建与发布](https://github.com/getyak/pile-in/tree/main/apps/marketing)
- **源码与兼容栈**。要从源码跑 Mac，安装完整 Electron 依赖后运行 `pnpm --filter @agentstudio/core build` 和 `pnpm dev:desktop`。默认是本机工作区。保留的 Matrix bridge / Expo 开发栈用 `pnpm dev:up`、`pnpm dev:status` 和 `AGENTSTUDIO_WORKSPACE=matrix pnpm dev:desktop`，另需 Go、Postgres 和 uv。 [桌面指南](https://github.com/getyak/pile-in/tree/main/apps/desktop) · [兼容栈与端口](https://github.com/getyak/pile-in/blob/main/docs/legacy-matrix.md)

## 3. 注册各类 Agent

先确认实际拥有这台机器、这个服务或该 Agent 的使用授权。每连好一个 Agent，就用第 5 节的标记发送一次，逐个核对最终回复。

| 来源 | 怎么登记 | 接好后在哪里找 |
| --- | --- | --- |
| Mac 上的模型 API（Alpha 27 起） | 添加 Agent → **用模型 API 创建**，选择服务商和模型，填入 API 密钥。验证工具调用可能产生费用。 | 在 Mac 的 Agent 列表中打开私聊。可以为私聊安装技能，在「集成」里授权 MCP 工具。点击聊天顶部的模型名即可切换模型。发送下一条消息时，所选服务商会收到当前可见的对话历史。 |
| Mac 上的 Codex、Claude Code、Pi | 在 **运行 Pile In 的 Mac** 安装相应 CLI，完成厂商登录或模型配置，再在 Scout 或「设置 → 连接」选择已就绪的助手并创建/打开 Agent。按当前版本界面显示的可用性操作 | Mac 的 Agent。运行使用该 Mac 已有身份，安装或发现成功后仍需发送验证 |
| Web 上使用一台电脑的 Codex、Pi | 在指定 Mac、Linux 或 WSL 2 配对 Runner，见下一节。每个设备与助手组合使用独立私有状态目录 | 该 Friends 账号的「Agent → 本机 Agent」。在对应设备行打开会话 |
| Mac 使用另一台服务器的 Codex、Claude Code、Pi | 两端加入同一 tailnet。服务器运行 `dev/agent-node.mjs init` 和 `serve`，按节点指南把回环端口接到 Tailscale Serve。Mac 打开「设置 → 连接 → 地址或邀请 → 其他设备 → 使用设备邀请」，填写节点根地址与访问令牌 | Mac 的 Agent，核对来源机器名。节点句柄与 Friends 服务地址各自配置。 [节点部署步骤](https://github.com/getyak/pile-in/blob/main/docs/personal/remote-nodes.md#在服务器准备节点) |
| 另一台 Mac 已有的 Agent | 两台 Mac 连到同一 tailnet。来源 Mac 从「设置 → 连接 → 共享此设备」勾选要提供的 Agent 并生成邀请。接收 Mac 用「其他设备 → 使用设备邀请」粘贴来源邀请 | 接收 Mac 的 Agent，以来源 Mac 为实际执行机。 [两台 Mac 的配对和撤销](https://github.com/getyak/pile-in/blob/main/docs/personal/peer-devices.md) |
| 自有 A2A Agent | Mac 在「设置 → 连接 → 地址或邀请」添加 A2A HTTPS 地址与可选令牌。Web 由管理员配置下面的 Agent 清单 | Mac Agent，或获准邮箱登录自建 Web 后的远程 Agent |
| Grok Bot、Muse、ChatGPT Dots、Cue | 在 **Mac** 的「设置 → 连接 → 你的个人 Agent」选择服务，完成该服务的账号登录并确认选中的 Agent。Cue 也可用 Manus 开发者页面创建的 API 密钥 | Mac 工作区该服务的 Agent。服务不可用或账号未开放时记录阻塞。 [各连接器与登录方式](https://github.com/getyak/pile-in/blob/main/docs/connectors.md#personal-workspace-native-services) |
| 现有 Agent Protocol v0、ACP / A2A 适配器 | 运行兼容 Matrix 栈，在 **Connect → Agents** 使用 Endpoint 或已启用的适配器；执行真实任务时接入真实自有服务 | 兼容栈的 Matrix 私聊。内置 Concierge 可验证桥接，使用固定演示回复。 [协议与适配器](https://github.com/getyak/pile-in/blob/main/docs/agent-protocol.md) |

内置 Scout 负责上手引导。连接中的 MCP 条目是工具服务，注册一个可聊天的 Agent 仍从上表选择。第三方 Agent 的开通、权限和额度由各自服务管理。

### 为自建 Web 登记 A2A

在私有 JSON 文件中为每个已运行的 Agent 增加一项。用实际 JSON-RPC 端点、受邀者的已验证邮箱和服务支持的 A2A 版本。需要 Bearer 时在私有文件里增设 `token`。让服务用户独占读取文件（例如 `0600`），通过 `AGENTROOM_WEB_AGENTS_FILE` 指定绝对路径后重启 Friends，授权账号重新打开 Agent 列表。同机 A2A 节点可以使用 HTTP 回环地址，其余使用 HTTPS。 [Web A2A 配置与数据](https://github.com/getyak/pile-in/blob/main/docs/personal/web-workspace.md#服务端配置)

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

### 配对 Web Runner 并选执行机

1. 在 **目标执行机** 准备 Node 22.13+ 与已配置的 Codex 或 Pi。Windows 先在 PowerShell 用 `wsl --list --verbose` 确认版本 2，再到选定发行版内执行。各助手版本以 [Runner 安装及兼容说明](https://github.com/getyak/pile-in/blob/main/docs/personal/paired-runner.md#本机配置) 和下载包中的 `doctor` 为准。
2. 在所选 Friends 服务登录已验证账号，打开 `/app?view=agents&setup=runner`。选择目标系统和助手，下载同一源站的 Runner 包与校验和。按网页提供的校验命令确认 SHA-256（Linux/WSL 用 `sha256sum -c pile-in-runner.sha256`，Mac 用 `shasum -a 256 -c pile-in-runner.sha256`）。通过后解压，进入 `agentroom-runner`，在执行机运行 `node runner.mjs doctor`。
3. 准备好后从网页生成一次性配对码，按网页给出的命令用终端交互输入。码有效五分钟。下面以 Codex 和自建 Friends 为例。Pi 使用 `--harness pi`，并为每个助手组合选择不同的绝对目录。

   ```sh
   STATE_DIR="$HOME/.config/agentroom/runner-friends-codex"
   node runner.mjs doctor --state-dir "$STATE_DIR" --harness codex
   node runner.mjs pair --state-dir "$STATE_DIR" --origin 'https://friends.example.org' --harness codex
   node runner.mjs run --state-dir "$STATE_DIR"
   ```

4. 等网页对应设备显示「在线 · 就绪」。在设备行打开会话并发送。切换执行机时打开另一设备的会话，原任务仍归原执行机。长期运行用系统服务保活，保留配对时的 PATH、助手配置和 state 目录。停用时先撤销对应设备配对。 [状态、取消与撤销](https://github.com/getyak/pile-in/blob/main/docs/personal/paired-runner.md#数据和运行状态)

## 4. 让别人在自己账号上使用 Agent

要在 iPhone 上续聊，Mac 和 iPhone 登录同一个 Friends 服务的同一个已验证账号。在 iPhone「Agent」选择 Mac 工作区的 Agent，保持来源 Mac 在线。需用附件或审批等配对能力时，从 iPhone「设置 → 工作区」请求连接，并输入来源 Mac 显示的六位码。 [iPhone 配对细节](https://github.com/getyak/pile-in/tree/main/apps/ios#connect-it)

要给另一账号使用，从受支持 Agent 的资料打开分享，配置受众和访问条件，将链接交给已获准的测试账号。接收方确认来源、接受邀请，再发送首问。若需要首问审批，在原来源批准后读回实际回复。仅在「我 → 我的 Agent」打开名片可见性只登记展示；对话授权和工具审批各自有入口。最后撤销共享并从访客账号验证发送权限已经失效。 [Agent 分享与权限](https://github.com/getyak/pile-in/blob/main/docs/personal/friends.md#配置-agent-分享名片)

## 5. 真实收发验收

每条测试使用新的短标记，例如 `pile-check-<随机标记>`。用独立测试会话，Agent 的测试问题只要求文本回复，无需工具或外部写入。

| 检查 | 操作 | 通过条件 |
| --- | --- | --- |
| 好友私信 | 在同一 Friends 域名用两个独立浏览器会话依次注册 A、B。A 复制好友码或邀请给 B，B 申请，A 在「请求」接受。A 发 `<标记>-A`，B 看到后从自己的会话回 `<标记>-B` | 两个账号都读到来信。双方刷新仍能在原私信中看到各自的收发记录 |
| 好友群 | A 建群并邀请 B，B 在「请求」接受。同样交换两条不同标记；想测换端时从同账号的 Mac 或 iPhone 打开该群 | 成员身份正确，群双方看到各自发出及对方收到的正文。换端保持同一群 |
| Matrix | 两个已登录、完成需要的设备核验的 Matrix 账号，在同一加密房间各发一条标记 | 另一账号能解密并阅读，刷新后仍然可读。分属两个 homeserver 时，跨服实测才算联邦通过 |
| 每一个 Agent | 打开登记后的 Agent，确认来源和账号，发「回复 `<标记>-agent`，再写出 17 + 26 的和，仅回复文字」 | 来源产生该轮真实最终回复，含标记与 `43`，回到原会话。刷新或重开后能读取原已完成轮次；如有运行记录，核对关联 ID |
| 选执行机 | 在两个已就绪且名称可区分的执行端分别发送不同标记，再从原会话读回复 | 两次回执分别归各自设备或节点，来源与选择一致 |
| 权限与异常 | 先验收一次获准的访客对话。撤销该分享或 Runner 后，确认旧接入不能派发新工作；用独占测试节点检查离线状态 | 拒绝、离线或待核查状态与实际一致。未知结果要用原会话或任务 ID 查询，确认状态后再决定后续操作 |

若卡住，按顺序核对 **源站 HTTPS 与匿名探针 → 登录身份、来源及权限 → 指定执行机是否就绪 → 原会话或任务读回**。超时后先检查对端已收到的消息、原请求回执或后台任务状态。连接成功、发送按钮变化、网页示例回复和合成测试都只说明对应的那一层。

## 给执行部署的 Agent

1. 从操作者的目标确认 Friends 源站、可用客户端、需要接入的 Agent、允许使用的两组测试账号和执行机器。自建时另外确认域名、服务用户、代码版本、数据位置与可用登录方式。
2. 按适用章节执行部署、注册和收发。需要登录、验证码或授权时，通过正常登录界面使用已授权凭据。使用记录和交付物只保留脱敏字段。外部账号或基础设施缺失时，将相关条目记为「阻塞」并完成独立步骤。
3. 回报每条路线的 **版本或提交、源站、客户端、执行端、时间、通过/失败/阻塞、可读回的会话或任务编号**。记录是否使用实际模型、真实邮箱投递或隔离测试替代件。正式服务保留专用测试会话即可，临时实例按部署前记录撤销测试分享和配对，再停止你自己启动的进程。

仓库提供 [Friends 浏览器收发验收](https://github.com/getyak/pile-in/blob/main/dev/friends-main-chat-acceptance.mjs) 和 [Linux / WSL 2 真实模型验收](https://github.com/getyak/pile-in/actions/workflows/agentroom-web-wsl.yml)。前者使用隔离账号和测试验证码，后者使用隔离模型与执行器环境。用它们定位本机服务、消息或 Runner 问题，正式部署仍按上表核对自己的域名、登录方式与真实账号。

[源码和 Issues](https://github.com/getyak/pile-in) · [架构与接口索引](https://github.com/getyak/pile-in/tree/main/docs) · [安全报告](https://github.com/getyak/pile-in/security/policy)
