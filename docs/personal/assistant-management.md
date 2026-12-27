# Agent 发现与管理

「添加 Agent」中的「发现更多」同时展示本机助手和远端 A2A 服务。「我的 Agent」列出已发现的本机助手和已连接的远端 Agent，提供聊天、运行安排和连接设置。ACP 安装和 A2A 连接沿用各自的接入流程，共用联系人、会话、任务和调度记录。

「发现更多」的搜索只匹配已加载的目录。选了「本机」或「远端」且没有结果时，如果另一个来源有匹配项，用户可以保留原关键词切到该来源。两边都找不到时，清除搜索会保留当前来源。操作后焦点回到搜索框。浏览和切换来源不会探测远端地址、安装助手或发起连接。同一优先级的条目按当前界面语言排序。常用的打开、安装和连接按钮至少保留 44 px 的高度，长名称在卡片中换行。

本机助手沿用个人工作区已有的账号配置、Agent 身份、会话和群聊。实现入口为 `assistant-manager.mjs`、`agent-directory-a2a.mjs` 与 `LocalAgentPicker.tsx`。

## 发现和版本

Google 个人账号使用 [Antigravity CLI](https://antigravity.google/docs/cli/acp/)。发现页可搜 Antigravity、反重力、agy 或 Gemini。旧版 Gemini CLI 的设置页也可以打开这个入口。查看不会安装程序、发送消息或迁移会话。首次添加仍须用户主动验证。Google 已[停止个人账号的 Gemini CLI 服务](https://github.com/google-gemini/gemini-cli/discussions/28017)，仍受支持的 API 密钥和企业账号可以继续使用原绑定。旧的 OAuth 文件只能说明存在登录记录，不能作为 Scout 自动选择助手的依据。Gemini 明确返回许可无效时，个人用户可转到 Antigravity，企业用户可联系管理员核对许可。已配置的 Gemini 通过「查看助手」进入原聊天。

系统安装的 `agy` 和应用管理的版本共用 `acp_antigravity-acp`。优先使用已管理的安装，系统版按 `AGENTSTUDIO_AGY_BIN` 或本机路径发现。即使尚无目录缓存也能检测本机版本和 ACP 命令支持。系统版固定启动 `agy acp --process-per-session`，沿用审批流程。其他目录条目不能借此指定本机命令或参数。

本机检测 Codex、Claude Code、Pi、Gemini CLI、OpenCode 的可执行程序和版本。沿用环境中的显式程序覆盖名，程序缺失不擅自回退到另一个账号或命令。显示系统已有安装与 AgentRoom 管理的安装来源，详细路径按需展开。

五个原生程序的最新版本来自固定官方 npm 包：`@openai/codex`、`@anthropic-ai/claude-code`、`@mariozechner/pi-coding-agent`、`@google/gemini-cli`、`opencode-ai`。更多 ACP 适配器来自 [ACP 官方稳定目录](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)。适配器的版本和原生程序版本分别显示，不能据适配器升级声称原生程序已升级。Minion Code 的 ACP 启动参数来自目录，并通过 PyPI 核对同一包的新稳定版。PyPI 暂不可用时保留目录或上次核实的版本。

目录在后台按日缓存刷新，界面可主动更新。目录返回 freshness、读取时间及失败信息；网络失败保留经过校验的本地目录，首次无缓存时仍显示本机发现。刷新元数据不安装、不启动模型、不改变账号。上游删除的条目仍保留已安装版本的启动信息。

ACP 卡片显示目录图标、简介和本机安装状态。按需从 ACP 官方 CDN 获取图标，后台限制图标体积，界面以独立图像展示 SVG。内置头像用于缺图或网络失败的条目。维护者、许可证和来源放在详情里。七天内新收录且适合本机安装的条目可进入「推荐试用」。首次同步建立基线。

## 远端 Agent 目录

「发现更多」可直接粘贴 A2A 地址。部署者还可以通过 `AGENTROOM_A2A_DIRECTORY_FILE` 为个人工作区提供精选目录。填绝对路径，文件是最多 20 项的 JSON 数组。每项需要稳定的 `id` 和无凭据、无查询参数的 HTTPS `url`，可以填服务根地址或以 `.json` 结尾的 Agent Card 地址。可选字段有 `name`、`description`、`site` 和 `featured`。示例中的域名需替换成实际服务地址。

```json
[
  {
    "id": "research",
    "name": "研究助手",
    "description": "查询并整理团队已开放的研究资料。",
    "url": "https://agents.example.com/.well-known/agent-card.json",
    "featured": true
  }
]
```

目录后台刷新只读取公共 Agent Card。暂时无法获取时保留并标记最近读取的资料。配置移除的服务从推荐目录撤下。服务需要认证时，用户在连接表单提供令牌，检查端点后确认连接，再打开原 Agent 的聊天。令牌走现有连接凭据库。

每位 Agent 可以保存多个计划。可运行的 ACP 助手和已连接的 A2A 服务支持一次、固定间隔、每天或周一至周五执行。ACP 还支持自主续跑，在私聊中提出待确认的计划。调度时按已确认的执行来源派发。遇到回执不明时保留原任务记录供核对。

## 安装和升级

安装、升级由用户点击发起，操作只提交目录 ID、操作、目标版本与幂等请求标识。后台核对 `expectedVersion`；按钮看到的版本与后台当前目录不一致时返回冲突，刷新后由用户重新操作，不替用户改装另一版。

新版本安装进本工作区的 `personal/assistants` 独立目录。工作区路径包含符号链接祖先目录（如 macOS 的 `/var` 或 `/tmp`）时，先按真实路径定位受管目录，再核对安装产物归属。安装成功后原子更新活动 manifest，旧目录保留。AgentRoom 不主动改写或迁移既有系统全局包、PATH、厂商 HOME、登录文件、MCP/Skills 配置和聊天数据库。每个被接受的消息快照保存实际执行坐标，后台升级不改写排队或运行中的请求；新请求使用新的活动版本。

npm 安装器使用独立且稳定的 HOME、缓存和空用户配置，不继承模型密钥或厂商配置目录环境变量；助手实际运行仍沿用原环境中的账号。用户选择安装的第三方 npm 脚本仍按本机用户的 OS 权限执行，这些常规目录隔离不构成操作系统沙箱。

支持固定版本的 npm 分发、带 SHA-256 校验的 tar.gz/tgz 和原始二进制分发，以及 macOS 和 Linux 上的 uvx 分发。uv 在独立目录用 Python 3.12 创建可移动的虚拟环境，安装完成后才启用该版本。桌面应用检查常用的本机工具目录，包括 pnpm 的 bin 目录。缺少 Node.js/npm 或 uv 时，卡片显示官方安装入口。其他不能直接安装的条目显示原因和可用的项目安装入口。二进制提取限制路径、文件类型、体积和链接；安装进程、输出及网络读取都有界限。

作业持久记录 queued/running/succeeded/failed/interrupted，串行执行。相同请求重放返回同一个作业；同一标识换参数拒绝。应用关闭停止本后台拥有的安装进程，重启显示中断并允许明确重试，不自动重放安装命令。安装中或停止尚未确认时阻止工作区切换/重置。

## 联系人与执行

发现目录中的未安装项目不会自动加入通讯录。用户安装后重新检测，再点“验证并添加”；已有联系人沿用原 ID、名称、身份、头像、群关系和聊天。原生 Codex、Claude Code、Pi 保留现有执行适配与模型配置规则。Gemini、OpenCode 使用其原生 ACP 入口；其他已安装适配器以 `acp_<registry-id>` 标识。

验证会在临时目录中发送一条带随机校验码的测试消息，可能消耗模型额度。Pile In 不附带聊天记录、记忆、项目文件或聊天工具。验证通过后才添加 Agent。空会话显示“文字回复已验证”和一个任务示例，文件、工具与项目权限仍按实际设置执行。验证失败会说明原因，已有联系人可以点“验证回复”重新检查。

回到前台和保存配置时刷新本机状态，不向模型发送探测消息。聊天页和添加页显示当前配置上次成功回复的时间。新的失败会撤下绿点，保留上次成功时间。改用其他配置后不沿用旧配置的记录。

本机助手支持选模型时，用户可在添加前打开“模型设置”。保存只修改这位助手的模型和思考深度，验证要单独点击。多个助手可独立验证。关闭添加窗口再打开，仍能取消本次工作区中尚未结束的验证。切换去搜索或打开其他聊天后，之前的验证完成不会把焦点拉回去。已有聊天在当前配置下收到过回复，会显示“已在聊天中回复”。

OpenCode 发送同一会话的 `opencode/retry` 限流通知时，文字验证停止等待并说明额度问题。只处理结构化状态，不展示上游原文。没有收到通知时，显示已等待的时间和取消入口，不推断失败原因。正常聊天保留原来的重试策略。刷新列表、打开空聊天和重启不会自动发测试消息。

已经采用的 ACP 助手在可执行文件被移除后显示未安装，保留联系人身份、角色配置与历史聊天；重新检测到有效安装后恢复可连接状态。

ACP v1 使用换行 JSON-RPC stdio。个人私聊内嵌 `acpx/runtime`，复用 AgentRoom 的会话台账和审批。支持载入原会话的助手机器按已确认的会话 ID 续接；能力未声明时按轮使用现有授权上下文，恢复旧 ID 失败时保留原记录。首次握手不调用模型。SDK 状态在工作区内保存恢复元数据，正文由 AgentRoom 的现有运行和会话记录持有。

个人私聊只展示目标与参数都可查看的权限请求。批准绑定当前运行、联系人和原选项 ID，仅可使用一次。会话成员或身份变化、取消、过期和进程退出都会关闭未完成的请求。客户端文件和终端能力关闭。助手自身的文件及进程权限仍由其运行环境控制。其他 ACP 群聊和共享路径继续沿用已有受限适配及授权边界。

停止当前私聊运行时，后台请求取消并确认它持有的助手进程已经结束。无法证明退出或送达结果时保留待核查记录，重启后不会重复提交。登录仍由原助手完成。错误响应仅显示固定消息。

## API 与测试

- `GET /api/assistants`：本机目录、安装作业及 `remote` 远端目录快照。
- `GET /api/assistants/icons/:id`：按已校验的 ACP 目录 ID 返回受限大小的 SVG 图标。
- `POST /api/assistants/refresh {}`：显式刷新官方目录/版本，参数为空。
- `POST /api/assistants/install {agentId,action,expectedVersion,clientId}`：接受安装/升级作业并返回 202；不接受任意命令、地址或环境变量。
- 原 `/api/integrations` 与 `/api/contacts/local` 保持兼容，安装的 ACP 助手加入受支持 inventory，只有明确采用才加入通讯录。

单元入口：`assistant-manager.test.mjs`、`assistant-inventory.test.mjs`、`acp-client.test.mjs`、`assistant-integration.test.mjs`。浏览器入口：`AGENTROOM_ASSISTANT_UI_EVIDENCE_DIR=<guarded-dir> node dev/assistant-management-ui-acceptance.mjs`。测试使用隔离目录、假元数据、假安装器与合成 ACP 子进程；真实账号执行与合成协议通过分开记录。

原生验收入口：`AGENTROOM_ASSISTANT_NATIVE_EVIDENCE_DIR=<guarded-dir> node dev/assistant-management-native-acceptance.mjs`；指定 `AGENTSTUDIO_PACKAGED_APP` 可验收已构建的实际包。通过共享锁和构建指纹检查，以后台测试窗口、隔离工作区与合成的 Gemini 与 Antigravity ACP 程序验证 IPC、目录、联系人采用、文字回复和旧聊天/配置保留，不触碰日常工作区。

参考 [CC Switch 的安装管理](https://github.com/farion1231/cc-switch/blob/main/docs/release-notes/v4.0.12-en.md)与 [Codeman 的 CLI 探测](https://github.com/Ark0N/Codeman/blob/master/src/utils/cli-installed-probes.ts)，实现没有移植它们的账号存储或会话数据库。
