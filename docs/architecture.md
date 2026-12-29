# Pile In 架构

[账号会话与 Scout](personal/account-im.md)记录 Friends 消息日志、执行设备选择与旧工作区迁移。[本地优先收件箱](personal/local-first.md)记录账号隔离的本机快照、意图队列、草稿、历史缓存与后台 watch 同步。

[Native API Agents · DSH, model connections, tool scopes and verification](personal/dsh.md)

状态基线：`v0.2.0-alpha.1`。本文说明当前实现；标为「后续设计」的内容进入[实施方案](plans/architecture-evolution.md)，不代表已经上线。主仓库为 [getyak/pile-in](https://github.com/getyak/pile-in)。

[跨端会话列表](personal/dialog-sync.md)说明 Friends 账号快照、置顶顺序、设备可见范围和待拆分的模块。

[IM 架构评估](personal/im-architecture.md)记录消息、权限、传输和客户端的现有边界与富消息对齐路线。

## 产品与运行范围

Pile In 围绕同一份个人工作区组织联系人、对话、运行、决定与作品。Scout 是首次进入的向导，复用现有联系人和执行系统。工作区由一台 Mac 上的 Electron 应用持有；外部模型、个人服务和其他设备按明确连接参与。

默认模式使用 Electron、React 与 Node/SQLite。桌面个人模式可以连接 Matrix 账号，在现有 Messenger 中收发加密的远程会话。独立的旧 Matrix 收件箱和 Go/PostgreSQL/Synapse 栈仍作为兼容入口。辅助 Web 便于开发和验收，其数据目录与桌面分开。 [个人模式的 Matrix 会话](matrix-events.md#个人模式的联邦会话) · [兼容入口](legacy-matrix.md)

Mac 可为自己的 Agent 私聊[开启历史同步](personal/owned-history.md)。Friends 保存经授权的文字副本和已读位置，Mac 继续负责执行、文件和审批。关闭同步后，原有直连和中转路径仍可用。

## 进程与信任路径

```mermaid
flowchart TB
  subgraph Mac[一台 Mac 的个人工作区]
    Renderer[本地 file renderer]
    Preload[专用 preload]
    Main[Electron main]
    Utility[自有 utilityProcess]
    DB[(SQLite WAL)]
    Files[(作品对象与版本)]
    Connectors[专用连接器与登录分区]
    Preview[隔离作品预览]
    Renderer --> Preload -->|固定 IPC| Main
    Main -->|owner/workspace 握手与回环请求| Utility
    Utility --> DB
    Utility --> Files
    Main --> Connectors
    Main --> Preview
    Utility -->|变更通知| Main
  end
  Utility --> CLI[本机 Codex / Claude / Gemini ACP / Pi]
  Utility --> A2A[A2A 联系人或节点]
  Utility --> MCP[MCP 工具端点]
  Connectors --> Providers[用户自己的服务账号]
```

| 进程 | 拥有的内容 | 对调用方的约束 |
| --- | --- | --- |
| Renderer | React 视图、草稿、导航与当前选择 | 生产 CSP 禁止直接 API 网络请求；不暴露通用文件系统或任意 shell 能力。 |
| Preload / main | 固定 IPC、原生保存、窗口与菜单、服务登录、预览协议 | 校验可信顶层文档及请求形状；凭据不返回普通界面响应。 |
| Utility | 一个工作区的领域记录、队列、执行和恢复 | 使用自有随机回环端口；校验工作区/进程身份，不附着旧 Web 服务。 |
| CLI / 远端 | 实际模型执行或外部服务状态 | 沿用对应账号和权限。Pile In 的提示词不构成完整 OS 沙箱。 |

实现入口：[personal-host.ts](../apps/desktop/src/main/personal-host.ts)、[worker.mjs](../apps/desktop/src/main/worker.mjs)、[IPC 路由白名单](../apps/desktop/src/shared/personal-api.ts)、[后端组装](../apps/personal/server/index.mjs)。

## 模块归属

这些是当前代码的职责划分，并非本轮已经完成的目录重构。后续拆分应围绕可单独验证的接口进行。

| 模块 | 当前实现 | 持有的规则 |
| --- | --- | --- |
| 工作区存储 | `store.mjs`、`vault.mjs` | SQLite 独占锁、事务、幂等回执、密钥和恢复标记。升级时按行压缩旧消息回执，每次只读取一份会话快照。 |
| 联系人与会话 | `messenger.mjs`、`unread.mjs` | 采用关系、身份、成员可见范围、消息/运行快照、阅读位置。 |
| 发现与引导 | `local-agents.mjs`、`agent-profiles.mjs`、`host-discovery.mjs`、`workspace-guide.mjs`、`agent-onboarding.mjs` | 配置投影、向导绑定、实际探测后生成角色建议、明确采用。 |
| 执行与调度 | `runtime.mjs`、`agent-scheduler.mjs` | 接受后的执行身份、并发通道、流式正文、停止、核查和可选定时触发。 |
| Agent 工作 | [AgentWork](../apps/personal/server/agent-work.mjs)、[列表读取](../apps/personal/src/agent-work-source.ts)、[任务阶段](../apps/personal/src/task-lifecycle.ts) | 从会话和资料索引读取任务，按交付 ID 记录已读。任务卡、工作列表和任务群共用阶段判断。实际执行仍归原 worker。 |
| 连接与决定 | `integrations.mjs`、`native-services.mjs`、`decisions.mjs`、`decision-views.mjs`、`provider-approvals.mjs` | 连接身份、统一决定入口、受控派发授权、原服务回执和未知写入保护；原 worker 负责执行。 |
| 聊天应用工具 | `chat-tools.mjs` | 本地和远端 Agent 共用联系人、聊天检索与具名操作策略；聊天操作在统一决定入口执行，保留源资料范围与每轮远端回执。 |
| 群聊工具与 Nango | `mcp-access.mjs`、`nango.mjs` | 本机 Agent/聊天/工具范围、发现回执、具名 MCP 子申请，以及 Nango 限定会话与独立凭据。实际派发仍由 Decisions/PersonalWorker 持有。 |
| 共同作品 | `creation-service.mjs`、`collaboration-runtime.mjs`、`artifact-store.mjs`、`artifact-tools.mjs`、`tool-sessions.mjs` | 方案、授权、依赖步骤、不可变版本、投影与预览状态。 |
| 设备与节点 | `remote-nodes.mjs`、`desktop-sharing.mjs`、`device-network.mjs`、`agent-node.mjs` | 显式开放的目录、稳定节点身份、每请求记录与结果核查。 |
| 共享词表与判定 | `local-agent-ids.mjs`、`local-harness.mjs`、`run-phase.mjs`、`loopback.mjs` | 本机 Agent ID/名称/路由正则与守卫由服务端、渲染器和桌面端共同导入；共享 Agent/scoped-tool 集合由服务端导入（渲染器导入共享 Agent 守卫），运行状态阶段由服务端和渲染器导入；回环判定在服务端用 `server/loopback.mjs`，渲染器/桌面用 `src/loopback.mjs` 的同义实现。 |

上述文件均位于 `apps/personal/server`。固定调用接口和对象约束见[详细设计](detailed-design.md)与 [API 契约](api.md)。UI 由 `apps/personal/src` 共享，桌面和辅助 Web 的宿主适配各自保留。

### 个人工作区的 Agent 工作

```mermaid
flowchart LR
  Thread[任务群和来源会话] --> Index[SQLite 候选索引]
  Index --> Work[AgentWork]
  Materials[可见资料索引] --> Work
  Work -->|工作列表| Feed[合并刷新和已读回执]
  Feed --> State[任务阶段]
  Thread -->|完整会话| State
  State --> List[工作列表与详情]
  State --> Card[原聊天卡片]
  State --> Team[任务群进度]
  List -->|原任务与交付 ID| Open[按当前权限打开资料]
  Open -->|打开后标记已读| Work
  Team -->|重试或结束| Messenger[原会话命令和回执]
```

每个工作区最多在进程内保留一份工作列表投影，编码后超过 2 MiB 不保留，15 秒或关闭工作区即释放。每次请求检查 SQLite 的 `total_changes()` 和 `data_version`，本连接写入或其他连接提交都会触发重建。事务内和无法确认事务状态时直接读取。只有生成和读取时凭据集合都为空，才复用已编码的内容。否则按当前凭据重新脱敏。HTTP 响应禁止缓存。交付打开与已读写入仍独立核验权限。前端只在完整内容相同时复用展示状态，点击时仍会重新请求，并只为指定任务的所有来源构造卡片。

索引和列表均可从工作区重建。列表仅保存每份交付的首次已读时间。任务步骤、授权和结束回执由原会话持有。客户端在前台定期刷新，重新进入工作页、回到前台或收到本地结束回执时刷新。后台读取合并，点击时若已有请求在途，等待其结束后再读一次。已确认的阅读回执会并入同时在途的旧快照，下一次完整读取以工作区返回的可见范围为准。详见[接口](api.md#agent-工作列表)和[交互](personal/approval-center.md#agent-工作)。

## 数据所有权

| 数据 | 权威位置 | 重要区别 |
| --- | --- | --- |
| 联系人、会话、运行、决定、设置 | `personal.sqlite` 的 `documents` | `kind/id` 标识领域对象；`idempotency` 单独保存请求指纹与回执。 |
| 工作区进程锁 | `worker-lock.sqlite` | 同一资料目录拒绝第二个 worker；不以端口是否可用判断所有权。 |
| Bearer 凭据 | 本机 AES-256-GCM 文件 vault | 密钥和密文一起受文件权限保护；不是 Keychain，也不隔离同一 OS 用户的进程。 |
| 共同作品内容 | `artifacts/aw_…/objects/sha256`、版本清单 | SQLite 维护身份、授权和版本指针；内容对象不可变。 |
| Finder 可见文件 | 作品 `current/` 投影 | 便于用户访问；本地修改和不完整交换需要保护，不能直接视为最新可信版本。 |
| 原生服务登录 | main 管理的专用存储/Chromium 分区 | 与通用 Bearer vault 分开；不同服务的实际实现见连接器文档。 |
| 草稿与视图偏好 | 当前 profile 的本地界面存储 | 与服务端接受的请求区分，避免重试覆盖后来输入。 |

正常桌面资料保持 `~/Library/Application Support/AgentStudio/personal`。`AGENTROOM_USER_DATA_DIR` / `AGENTSTUDIO_USER_DATA_DIR` 可覆盖 profile；`AGENTROOM_PERSONAL_DATA_DIR` / 旧覆盖名可明确指定工作区。测试 profile 分开保存应用资料，CLI 登录与额度仍可能共用。兼容标识见[仓库迁移](repository.md)。

## 从发送到结果

1. 界面保留草稿并带 `clientId` 提交；宿主只接受白名单路由。
2. 后端在接受时固定输入、执行配置和联系人身份；幂等键相同但正文变化会冲突。
3. `PersonalWorker` 选择可执行的通道。默认并发上限为 3，配置可限定为 1–8；同一对话/联系人的本机运行有顺序，共享远端端点保守串行。创作及旧任务路径可要求独占。
4. CLI 或远端产生正文、请求或结果。进度正文与权威最终结果分开；读取上下文不等于送达或外部效果完成。
5. 需要决定时保存版本化请求。用户决定不能授权已变更的端点、凭据身份或方案。
6. 返回内容、作品版本和核验状态落盘，界面通过通知读回。断线和崩溃保留不确定状态，先核查原标识。

```mermaid
sequenceDiagram
  participant UI as 界面
  participant Store as 存储
  participant Worker as 执行队列
  participant Target as CLI/远端
  UI->>Store: clientId + 消息
  Store-->>UI: 已接受的原运行
  Store->>Worker: 待执行记录
  Worker->>Target: 已固定的身份与上下文
  alt 需要用户决定
    Worker->>Store: 版本化请求
    UI->>Store: 对原版本的决定
    Store->>Worker: 可继续的已接受请求
  end
  Target-->>Worker: 进度/回执/结果
  Worker->>Store: 保存内容与独立核验状态
  Store-->>UI: 变更通知后读回
```

审批不覆盖普通聊天的发送意图。已明确指定的 A2A 联系人聊天由 Send 发起；旧任务转交和 MCP 工具调用仍先产生精确预览。创作方案和来自原服务的请求各有授权与回执。完整区分见[详细设计](detailed-design.md#决定与外部作用)。

## 网络与部署入口

| 入口 | 绑定与端口 | 用途 |
| --- | --- | --- |
| 默认桌面 utility | 随机回环端口，main 拥有 | 桌面自己的个人工作区 API。 |
| 辅助 Web | 默认 API `127.0.0.1:18740`、开发 UI `18741` | 独立开发/QA 工作区；不是桌面服务。 |
| 合成浏览器验收 | `18745` 与合成远端 `18746` | 仅隔离测试。 |
| 服务器 Agent 节点 | 默认回环 `18749`，另配 Tailscale Serve HTTPS | 已授权节点的发现与 A2A；不公开桌面数据库。 |
| Mac 设备共享 | 本机实际拥有的 Tailscale IPv4，`18750` | 显式选定的联系人目录与受认证 A2A；不开放个人 API。 |
| Friends 与 Web 工作区 | 独立的 `127.0.0.1:18753`，由部署者提供 HTTPS | 独立浏览器入口、好友账号和会话、已授权 A2A、运行器下载与配对。桌面好友模块通过固定 IPC 接入。 |
| 个人模式 Matrix 客户端 | Pile In 托管或用户指定的 homeserver | 独立的沙盒窗口持有持久加密存储。主进程通过固定 IPC 提供加密会话操作和视图。 |
| Matrix 栈 | 独立固定端口集合 | 见 [Matrix 兼容说明](legacy-matrix.md#进程与端口)。 |

Mac-to-Mac 目录共享和服务器执行已经存在。两者都不等于桌面数据库同步、全局用户身份或完整好友关系。令牌授予对应接口的访问，不能被写成通用账号归属证明。详见[设备共享](personal/peer-devices.md)与[服务器节点](personal/remote-nodes.md)。

## 生命周期与恢复

关窗隐藏、退出、后台崩溃和机器休眠分别处理。关窗后自有 utility 可以继续；退出会关闭它。队列恢复不等于重放所有写入。`unknown`、待核查和停止未确认会阻挡相应的新执行，重启不能自动清除这些标记。

切换测试 profile 前，先冻结新增写入和调度，再核对活动运行、审批、登录及未知结果；只有确认自有 utility 已退出才安排重新打开。原资料和旧测试身份保留恢复引用。具体行为以[测试模式说明](personal/testing.md)和对应宿主测试为准。

## 当前范围与演进

`v0.2.0-alpha.1` 已发布 Apple Silicon ZIP、校验和与源码回执，签名为 ad-hoc，未做 Apple 公证。CI、合成浏览器、原生包、真实账号和物理设备分别提供证据，不能互相替代。

配置同一[好友服务](personal/friends.md)后，桌面与浏览器用户可以互加并发送真人文字私信。Web 工作区可独立登录，通过服务端授权连接 A2A，或配对用户自己启动的运行器。好友服务使用独立数据库和凭据。私人桌面工作区与 Matrix 加密历史继续由各自的运行环境持有。后续设计包括领域接口逐步收拢、跨设备联系人和工具授权完善、备份恢复、正式签名分发与升级。参见[路线图](roadmap.md)及[分阶段实施方案](plans/architecture-evolution.md)。

[联系人独立会话与上下文优化设计（GET-556）](superpowers/specs/2026-11-14-contact-conversation-context-design.md)提出按联系人/聊天绑定经验证的后端会话、增量传递及可见性失效保护；当前本机执行与 ACP 仍按运行创建临时会话，该设计尚未实现。

本次文档重组不改包名、bundle ID、资料目录或数据库格式。[历史架构快照](architecture-history.md)保留原 Matrix 端口、旧决策与演进记录，当前契约以本文和代码为准。

## Restored collaboration modules

The [merged-feature audit](migrations/agentstudio-merged-features.md) reconciles all old merged PRs with this architecture. `GroupSharing` projects reviewed public scope onto the existing Messenger thread; it creates no separate conversation ledger or general executor. Its separate guest listener cannot route owner APIs. Published Codex/Pi turns use isolated user context and a group-only tool catalog. `GroupArtifacts` reuses immutable ArtifactStore revisions for notes and games, retaining source permissions across later reads. `ProjectResources` provides bounded read-only selected-directory tools with audience/binding/authentication checks.

Scout's contact row, default-pinned chat and inline setup share one persistent conversation and ordinary message queue; setup has no separate chat composer. Automatic first binding checks the saved default, Codex, Claude, configured Gemini ACP and Pi, without starting a model on discovery. A Gemini OAuth file alone cannot establish eligibility. Personal Google users can explicitly add Antigravity through the existing ACP contact, independently of legacy Gemini conversations. Explicit role preparation remains a separate verified background job. Scout's setup panel reuses the restored `Roomie` job storage/API for compatibility, without inserting another default assistant or replacing the newer first-use flow. Modern ChatTools/Decisions still own model-initiated membership and cross-chat mutations. Group invitation preparation only creates a reviewable draft; publication remains an owner action. Project/group/chat provenance and publication epochs are checked at use and dispatch, including deferred MCP children.

## Assistant discovery and ACP (GET-552)

The personal utility owns an AssistantManager alongside native discovery. It reads fixed upstream metadata, caches validated directories, owns versioned install jobs/manifests and resolves launch coordinates. Assistant inventory enriches existing native profiles and adds installed ACP adapters without adopting contacts. Accepted execution snapshots retain server-owned coordinates. The retained ACP client owns one process and session per run. Managed private ACP chats use the same worker and existing session ledger, with an exact provider resume path and verified groups for owned subprocesses. The renderer requests only fixed catalog/install actions over existing personal IPC. [Lifecycle, compatibility and acceptance boundaries](personal/assistant-management.md).

工作进程在唤醒时先检查 SQLite 局部索引 `documents_possible_queue`。首次建立时扫描会话，后续由 SQLite 随事务维护。只有确定没有排队候选时才跳过全量会话读取。历史排队事件本身不算候选。包含 Unicode 转义的候选由 SQLite 解码检查，避免粘贴的路径让每次唤醒都重读全部历史。只要有候选，仍按所有会话核对排队顺序、未确认的远端执行和工作目录占用。启动恢复及子进程核查独立执行。

The personal worker owns a private contact-session ledger (`conversation-sessions.mjs`). Its first verified adapter (`conversation-pi.mjs`, Pi 0.85.1) resumes an exact profile-owned JSONL file in a stable per-session working directory, using explicit provider/model and a trusted receipt extension. No CLI stays resident between turns. Incremental transport removes already acknowledged message/material bodies from Pile In's next prompt; it does not promise lower provider-side history tokens. Sessions are isolated by chat, contact, membership epochs, persona/model and a private credential/configuration/environment fingerprint. Dynamic credential commands cannot establish a stable fingerprint and retain stateless compatibility. Session files are private application data and are never imported from global CLI history. Acknowledgement/publication share one SQLite transaction (nested store operations use savepoints); possible backend dispatch is tracked separately and reconciled against original receipts before any later turn. Other adapters and project/shared/goal/coauthor/legacy paths retain existing execution.

The desktop utility owns the [working directory registry](plans/working-directory-recovery.md). A registered execution project is independent of Scout read access. On macOS the application builds a native helper with Xcode Command Line Tools. The utility uses it to identify a local APFS folder by volume UUID and persistent file number, verify its creation time, and follow renames or changed mount points. The helper rechecks the mounted volume and folder on an open descriptor before executing the adapter. Paths, volume IDs and location history stay on the host. The worker coordinates overlapping registered roots when either job uses ACP, including a final conflict check before launch.

Scout optionally observes changed group/environment context through the existing Roomie job queue and restricted Codex/Pi harness (`roomie-context.mjs`). This is a separate opt-in from configuration monitoring. Read-only tools reuse ChatTools membership and provenance; evidence-backed advice lands in Scout’s original DM with source dependencies and sampling time. No additional model pool or automatic group/contact mutations are introduced. See [Roomie](personal/roomie.md).


## 标准协议依赖

Electron utility 从其私有 ESM 包加载 ACPX、A2A JS 和 MCP TypeScript 客户端，桌面 UI 继续使用现有固定 IPC。个人 ACP 私聊复用会话台账和 Decisions。A2A 标准卡片连接记录已确认的协议与租户，私有节点继续使用原任务回执。MCP SDK 管理传输，工具的权限、调用意图和核查仍由 Pile In 的运行记录持有。详见 [API](api.md#标准-a2amcp-和本机-acp)。

## 消息操作的边界

桌面和 Web 的 `MessageActions`、iOS 的 `RoomSelectionPanel` 都接收按时间线排序的消息 ID 和可见文字。协议层保留自己的事件、加密密钥、回执和成员权限。一次问答拆成 question 与 reply 两个可选对象。只有已加载的正文进入选择范围，操作前重新检查选中项的内容和顺序。附件、执行过程和内部标识不会随文字转发。

转发分为选择、预览、写入目标草稿三个步骤。目标会话沿用自己的草稿存储与发送校验，选择器没有发送权限。桌面和 Web 在目标会话中确认追加，跨页面的待追加文字仅在当前账号的内存中保留两分钟。iOS 在目标选择页确认后追加。iOS Matrix 的明文导出沿用系统分享和前台会话校验。

表情回应由会话服务保存。Friends 使用原有的成员校验和回执，配对手机复用 Mac 的消息服务，Matrix 由客户端 SDK 写入房间事件。Web Agent 和 Runner 的回应只属于账号持有人，不进入模型上下文、执行队列或 Runner 的工作请求。没有写回通道的只读或转授会话不显示模拟成功状态。
