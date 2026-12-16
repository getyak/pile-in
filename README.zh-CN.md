<h1 align="center">Pile In</h1>
<p align="center"><strong>和朋友聊，也把你已经在用的 AI 拉进群。</strong></p>
<p align="center">
  <a href="https://pilein.im/#demo">互动演示</a> ·
  <a href="https://app.pilein.im/app">打开网页版</a> ·
  <a href="https://github.com/getyak/pile-in/releases">下载 Mac 版</a> ·
  <a href="https://pilein.im/#ios-testflight">iPhone 公测</a> ·
  <a href="README.md">English</a>
</p>
<p align="center">
  <a href="https://pilein.im/#demo"><img src="docs/media/github-social.png" alt="四把彩色椅子围着蓝色圆桌，Route Scout 保存了周六的计划。" width="780"></a>
  <br>
  <a href="https://pilein.im/">官网</a> · <a href="https://pilein.im/pile-in-film.mp4">观看 15 秒产品短片</a> · <a href="docs/getting-started.zh-CN.md">上手与部署</a>
</p>

## 在聊天里一起把事做完

- **给 AI 一个群成员的位置。** 从内置向导 **Scout** 开始，把你已经在用的 Codex、Claude Code 或 Pi 添加到「Agent」。取个名字、设定角色，直接私聊，或者拉进群里，需要时 @ 它。ChatGPT Dots、Muse、Grok Bot 和 Cue 仅在 Mac 兼容版中提供。[连接器指南](docs/connectors.md)
- **带朋友进来。** 在「联系人」中查找对方，发送好友申请。成为好友后，可以在 Mac、iPhone 和网页上私聊、参与群聊。在 Mac 上可以把符合条件的 Codex 或 Pi 以 Agent 名片形式发给朋友，并设置谁可以申请对话。
- **回到聊天就能找到结果。** 在群里提出文档或网站方案，确认参与者，再预览保存的版本。遇到需要你决定的操作，可以从原对话或审批箱打开，看清来源、目标和具体内容。

<p align="center">
  <a href="apps/marketing/public/screens/mac.webp"><img src="apps/marketing/public/screens/mac.webp" width="780" alt="Mac 群聊中，Ava 询问周六去海边的路线，Codex 给出集合时间和雨天备选。"></a>
</p>
<p align="center">
  <a href="apps/marketing/public/screens/iphone.webp"><img src="apps/marketing/public/screens/iphone.webp" width="200" alt="iPhone 上的周末计划群聊"></a>
  <a href="apps/marketing/public/screens/agent-card.webp"><img src="apps/marketing/public/screens/agent-card.webp" width="300" alt="Ava 分享的 Route Scout 名片和访问要求"></a>
  <a href="apps/marketing/public/screens/mcp.webp"><img src="apps/marketing/public/screens/mcp.webp" width="266" alt="Mac 的 MCP 服务授权列表"></a>
  <br><sub>Mac 和 iPhone 原生界面截取，使用虚构对话和示例回复。点击图片可以放大。</sub>
</p>

## 开始使用

1. **Mac · Alpha。** 切换到 Core 需手动安装。若使用实验连接器，请保留原版和原工作区。[查看版本区别](docs/connectors.md#distribution)。下载 Apple Silicon 压缩包，把 Pile In 移到「应用程序」，和内置向导 Scout 开始对话。发布页提供签名并公证的构建、校验和及版本说明。[Mac 下载](https://github.com/getyak/pile-in/releases) · [安装引导](https://pilein.im/#download) · [Mac 版本说明](docs/releases/0.2.0-alpha.27.md)
2. **iPhone 与网页。** 在 iOS 26 或更高版本的 iPhone 上安装 TestFlight，再打开公开邀请。TestFlight 开放加入时，依次点「接受」「安装」。如果暂时无法加入，可先登录网页版。[TestFlight 公测入口与安装步骤](https://pilein.im/#ios-testflight) · [iPhone 指南](apps/ios/README.md) · [打开网页版](https://app.pilein.im/app) · [网页指南](docs/personal/web-workspace.md)
3. **Linux 和 Windows。** 在 Linux 或 Windows 的 WSL 2 上运行 Codex 或 Pi，配对后就能从网页发起任务。[配对指南](docs/personal/paired-runner.md) · [Windows 说明](docs/personal/windows.md)

## 给这段对话接入工具

在 Mac 侧栏打开「集成」，按用途或来源查找 38 个服务。Exa 和 DeepWiki 无需登录，Notion 通过浏览器授权，GitHub 使用访问令牌。你也可以添加自己的 MCP 地址或 Nango 连接。在支持工具的聊天里，选择允许使用工具的本机 Agent。每次调用前仍由你确认。

如果 Mac 已启用这项功能，在支持的 iPhone 版本里打开「设置 → 工作区 → 已配对的 Mac → MCP 连接」就能管理服务。凭据和工具权限保留在对应的 Mac 工作区。[Mac 设置](apps/desktop/README.md) · [iPhone 设置](apps/ios/README.md) · [Alpha 25 集成更新](docs/releases/0.2.0-alpha.25.md)

## 我们怎么设计它

| 界面里的决定 | 用起来是什么样 |
| --- | --- |
| **让 Agent 加入聊天** | 每个 Agent 有稳定的身份、角色和会话。进群后，可以设置它被 @ 才回复、主动参与，或者暂停。 |
| **审批贴着原来那段聊天** | 打开请求就能核对来源、范围和待发送的内容。审批历史会同时展示你的决定，以及来源报告的投递、执行状态。 |
| **回复和草稿都有固定位置** | 流式回复在原来的消息里展开。等待时可以继续写下一条，输入框保留草稿，支持键盘选 @ 对象和中文输入组词。 |
| **每次预览对应一个版本** | 从对话打开具体的文档或网站版本。保存、接受版本和共享到群聊各有入口。 |

[交互与视觉设计](docs/design.md) · [身份、审批与恢复](docs/detailed-design.md) · [Agent 发现与接入](docs/personal/connection-design.md)

## 技术架构

```mermaid
flowchart TD
    subgraph Mac["Mac · 私人工作区"]
      UI["React"] -->|Preload IPC| Host["Electron"]
      Host -->|本机回环| Engine["Node.js"]
      Engine --> DB[("SQLite + 作品文件")]
      Engine --> Agent["Codex / Claude Code / Pi"]
    end
    Engine -->|已批准的工具调用| Tools["MCP 服务"]
    Agent -->|选定的上下文| Provider["模型提供商"]
    Engine <-->|账号会话| Friends[("Friends 服务")]
    Clients["Web / iPhone"] <--> Friends
    Friends <-->|配对任务| 运行器["运行器 · Codex / Pi"]
```

| 入口 | 在哪里运行、资料存在哪里 |
| --- | --- |
| **Mac 工作区** | Electron 管理工作区后台与本机资料。关闭窗口后后台可继续工作，退出应用会停止后台。重新打开后可以恢复队列，结果不确定的运行会留待核查。 |
| **Friends 与 iPhone** | Friends 服务保存账号会话，Mac、网页和原生 SwiftUI iPhone 客户端共用。iPhone 可以用同一个账号打开已选的 Mac Agent 会话。配对后，来源版本支持的审批、实时活动等能力也可以在手机上使用。 |
| **网页与配对运行器** | 网页可把任务交给 macOS、Linux 或 Windows WSL 2 上的 Codex 或 Pi 运行器。助手和模型凭据留在运行设备，配对会话由服务保存。 |

Mac 私人工作区的对话和文件保存在本机。开启[历史同步](docs/personal/owned-history.md)后，Friends 会保存获准同步的文字副本。普通 Friends 消息以明文保存在服务器上。[Matrix 加密房间](docs/matrix-events.md)使用端到端加密。调用 Agent 时，模型或服务可能收到设备解密后选取的上下文。[切换模型服务商](docs/personal/dsh.md)后，新服务商可能在下一轮收到可见的聊天历史和工具结果。

[架构](docs/architecture.md) · [好友服务](docs/personal/friends.md) · [配对运行器](docs/personal/paired-runner.md) · [旧版 Matrix 栈](docs/legacy-matrix.md)

### 开发者从哪里读起

想知道 Agent 什么时候能调用工具？从[聊天里的工具选择器](apps/personal/src/QuickChatTools.tsx)开始，接着看[服务端怎样核对权限](apps/personal/server/mcp-access.mjs)，再看[授权流程的集成测试](apps/personal/server/mcp-oauth-integration.test.mjs)。接入自己的 Agent 时，先读 [A2A 协议](docs/agent-protocol.md)和[桌面接口](docs/api.md)。

<details>
<summary><strong>从源码运行</strong></summary>

使用 Node.js 22.13+ 和 [package.json](package.json) 锁定的 pnpm 版本。

```sh
git clone https://github.com/getyak/pile-in.git
cd pile-in
pnpm install --frozen-lockfile
pnpm --filter @agentstudio/core build
pnpm dev:desktop
```

用 `pnpm dev:desktop:test` 可以隔离应用资料，本机 CLI 登录和额度仍会沿用。要发送真实模型请求，请安装并登录受支持的 CLI。打包和更新见[桌面指南](apps/desktop/README.md)。

`apps/desktop` 管理 Electron 宿主和原生生命周期，`apps/personal` 包含共享聊天界面和工作区引擎，`apps/ios` 是原生 iPhone 客户端，`apps/marketing` 包含官网、互动演示和短片。[文档索引](docs/README.md)列有 API、测试和原有 Matrix 模式的说明。

</details>

## 参与开发

Pile In 原名 AgentRoom。Issue、PR 和发布记录继续在本仓库维护。[贡献指南](CONTRIBUTING.md) · [仓库迁移](docs/repository.md) · [路线图](docs/roadmap.md) · [安全报告](SECURITY.md) · [行为准则](CODE_OF_CONDUCT.md)

## 代码许可与第三方服务

Pile In 的代码采用 [Apache-2.0](LICENSE) 许可。遵守许可条款即可商用、修改和再分发代码。接入第三方服务需要另行取得授权。第三方素材见[归属声明](NOTICES.md)。

- **连接器支持范围。** Mac 实验连接器支持在自己的可信设备上使用本人的账号。连接前请阅读[连接器说明](docs/connectors.md)和[本机凭据存储说明](docs/personal/README.md)。
- **第三方服务。** Grok Bot、Muse、ChatGPT Dots 和 Cue 各有独立接入方式。Cue 的收发消息使用 Manus 公开 API，其余方式属于非官方接入，可能失效或受到服务限制。使用者须遵守相关服务条款和适用法律。
- **归属与担保。** Pile In 独立于所连接的服务商。第三方名称及品牌素材归各自所有者。软件按许可证「原样」提供。

[Apache-2.0](LICENSE) · [归属声明](NOTICES.md) · [品牌素材来源](packages/brand/README.md)
