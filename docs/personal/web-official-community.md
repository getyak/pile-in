# Pile In Web 官方群

「来都来了」使用每个部署共同配置的 Matrix 房间 ID 和联邦路由。用户只完成 Pile In 登录。站内官方群应以真实成员事件显示加入，退出后保留退出状态。不同部署继续使用各自的 Friends 账号和 Matrix 主服务器。用户通过标题栏打开内置 Agent，并在各自的私聊中使用它们。

官方群按界面语言显示群名（英文 Might as Well、日文 来たもん勝ち、繁体中文 來都來了）；Matrix 房间状态中的原名、房间 ID 和联邦路由保持不变。群资料按 Matrix 用户 ID 中的服务器名称分组，保留域名后的端口。官方 homeserver 的旧服务器名在群资料、消息署名和联系人资料中显示为 `pilein.im`，展开完整 ID 或悬停仍可核对真实服务器名；搜索同时匹配展示域名和真实服务器名。普通加密房间读取群主题。官方群里的「Agent 示例」是客户端随包提供的六组虚构人物和离线助手，来自三个示例域名。它们不注册账号、不产生入群事件、不收发消息，也不影响成员人数和 Agent 授权。真实成员列表和搜索结果留在加密工作区内。

## 群里的反馈小助手

官方部署的「Pile In 反馈小助手」有独立的 Matrix 账号和持久设备；客户端按界面语言显示它（英文 Pile In Feedback Fox、繁体中文 Pile In 回饋小幫手、日文 Pile In フィードバックのキツネ），Matrix 账号资料保持不变。它是群成员，能在设备上解密群消息。首次同步只记录已有成员。此后每个新账号首次入群时，小狐狸请 AI 即兴写一句欢迎，参考最近六条由它生成的欢迎语避开重复。昵称仅在本地加上。改名、重连和退群后重进不会再次欢迎。生成失败会重试，不发送固定文案。

在成员选择器里 @ 它（选择器显示当前语言的名称），或在消息开头写「@反馈小助手 怎么加好友？」（也识别本地化的显示名）。只有点名的加密文字会交给模型，忽略引用行、编辑、通知和其他 Pile In Agent 的代发消息，不附带此前的群聊或私聊。它可以查公开文档和 GitHub Issue。需要提交时，请在联系人里打开反馈小助手私聊并确认。不要在群里发送隐私或凭据。

### 小狐狸分享 AI 动态

设置 `PILE_IN_COMMUNITY_ROUNDS=1` 后，小狐狸会在北京时间 09:00 至 22:00 随机间隔 30 到 60 分钟查看一次公开来源。功能默认关闭。`PILE_IN_COMMUNITY_SCRIPT` 可指向与可执行文件配套的 `community-host.mjs`。工作目录放置 `rounds.pause` 可暂停分享，移走即可恢复。欢迎和点名问答照常运行。旧消息里的四个角色仍可在消息开头点名，模型只收到本次提问。

助手读取 IT之家（按 AI 相关标题筛选）、TechCrunch AI、Google AI、OpenAI、Hugging Face 的 RSS 和 Ollama、vLLM、Codex、Transformers 的 GitHub 正式版。按原始发布时间选最近 30 分钟内最新一条未分享的内容，发出前再次检查时效。只显示来源、北京时间、原标题或版本和单独一行的 HTTPS 原文链接。Mac 群聊及 Web 内嵌官方群支持点击末行的完整 HTTPS 地址，不自动预览。Web 在新标签打开，不传递来源页和窗口引用。

没有合适内容就跳过，不补发、不生成话题。最近十分钟有群消息时让出本轮，连续两次无人接话后等到有成员发言或次日。发送前保存链接摘要，回执不明也不重发。分享使用原有加密设备，标记 `com.pilein.host` 与 `com.pilein.community_news`，不增加成员。普通群消息只更新本地活动时间，不传给订阅源或模型。

### 运行群助手

1. 给助手单独注册普通 Matrix 账号，设置名称和狐狸头像，使用专用设备登录并加入唯一的加密官方群。运行时不需要管理员、应用服务或 GitHub 写入凭据。Mac 端按官方账号完整 ID 识别头像，同名用户无效。
2. 在 server 目录执行 `go test -tags nocrypto,goolm ./cmd/community-host` 和 `go build -tags nocrypto,goolm ./cmd/community-host`。独立可执行文件使用 Go 实现的 Olm 和 SQLite，保留其他服务的原构建方式。
3. 在仅服务用户可访问的持久工作目录放置权限 0600 的 `device.json`。字段 Server 是 HTTPS 或本机回环 Synapse，Room、User、Device、Token 为房间、用户、设备 ID 和设备令牌，Pickle 是独立生成的随机密钥。Node、Script 和 ModelEnv 分别是 Node 22、`apps/personal/server/community-host.mjs` 及仅含 `PILE_IN_FEEDBACK=1`、`PILE_IN_FEEDBACK_OPENAI_KEY` 和可选 `PILE_IN_FEEDBACK_PROXY` 的私有文件的绝对路径。部署 personal 依赖及 support-skills 所用公开文档。
4. 在该目录运行单个进程。keys.db 保留加密会话与同步位置，host.db 保留去重摘要、待处理事件引用及最近的 AI 欢迎语。重试使用相同的 Matrix 事务 ID。停用时停止进程并让设备退群。不要复制线上设备给测试实例。

## 配置

1. 每个部署使用自己的 Synapse 主服务器提供予本部署分配的账号。生产 Synapse 的 Application Service token 放在该部署的 Friends 服务，且仅能操作该主服务器的 `^@ar_[0-9a-f]{64}:<转义后的本服名称>$` 用户命名空间。应用服务配置 `exclusive: false`，允许相同命名空间中的现有原生会话创建账号。承载受管账号的 homeserver 关闭对外直接注册，原生注册如已启用继续使用部署自己的受管签发。应用服务的 aliases 和 rooms 列表为空。将 `refreshable_access_token_lifetime` 和 `refresh_token_lifetime` 设为最多两分钟。Friends 服务仅转交受限时长的 access token，丢弃 refresh token。续接使用原浏览器设备标识申请新限时 access token。
2. Friends 服务设置 `AGENTROOM_WEB_MATRIX_ORIGIN` 为同站不同域的 HTTPS 加密工作区，设置 `AGENTROOM_WELCOME_MATRIX_URL`、`AGENTROOM_WELCOME_MATRIX_SERVER_NAME` 和 `AGENTROOM_WELCOME_MATRIX_AS_TOKEN` 为本部署身份配置。部署间使用相同 `AGENTROOM_WELCOME_ROOM_ID` 和逗号分隔的 `AGENTROOM_WELCOME_ROOM_VIA`。房间使用 Megolm、已加入历史和禁止访客。生产密钥仅由部署者提供，经私密渠道配置。
3. 构建 `@agentstudio/matrix-web`，按该应用的文档提供 `AGENTROOM_MATRIX_WEB_ORIGIN`、`AGENTROOM_MATRIX_WEB_FRIENDS_ORIGIN` 和 `AGENTROOM_MATRIX_WEB_HOMESERVERS`，另设置 `AGENTROOM_MATRIX_WEB_WELCOME_FRAME=1`。加密站点按生成的 `_headers` 返回实际 HTTP 头。只允许给定的 Friends 源站嵌入。加密空间独立验证账号与设备，给父页面的消息只有加入状态。
4. 可选。将实际可执行的 A2A Agent 配到私有的 `AGENTROOM_WEB_AGENTS_FILE`。对全体已验证账号提供的条目设置 `audience: "registered"`。指定邮箱授权的条目继续用 `emails`。Pile In Bot 使用同一私有目录配置，尚未获得访问权限的账号访问使用指南。

### Pile In Bot 云端对话

将目录条目加入服务用户所有、权限为 `0600` 的 `AGENTROOM_WEB_AGENTS_FILE` 数组。官方部署使用 DeepSeek 处理所有已验证账号主动发到云端 Bot 的文字。将下面的占位值替换为私有配置中的服务凭据。首次发送前确认输入框标出了处理方。部署方可以用 `emails` 代替 `audience` 限定试点范围。日预算与月预算以微美元计，所有账号共享。每个账号另有每日轮数上限，实际可用次数受剩余预算影响。

```json
{
  "id": "pile-in-ai",
  "name": "Pile In Bot",
  "audience": "registered",
  "url": "https://api.deepseek.com/chat/completions",
  "token": "<server-only>",
  "deepseek": {
    "model": "deepseek-flash",
    "providerLabel": "DeepSeek",
    "inputMicrosPerMillion": 300000,
    "outputMicrosPerMillion": 1200000,
    "dailyTurns": 5,
    "dailyBudgetMicros": 20000,
    "monthlyBudgetMicros": 100000
  }
}
```

上述价格字段是预算估算参数，部署时按服务合同核对。设置 `deepseek.paused` 可暂停派发并保留历史。不要把服务凭据放入客户端或输出到日志。

如需选择 OpenAI，移除 `url`、`token` 和 `deepseek`，在 `openai` 对象中保留三个额度字段。此时云端对话、群助手和产品反馈共用服务侧的 `PILE_IN_FEEDBACK_OPENAI_KEY`、可选本地代理 `PILE_IN_FEEDBACK_PROXY` 和模型 `gpt-6.2-sol`。轮换时更新共用的私有环境配置，重启使用它的进程。反馈开关和 GitHub 授权仍然独立。Web 目录的 `openai` 条目不接受自定义地址、令牌或第二个提供商。服务固定访问 OpenAI Responses API，关闭响应存储。按[标准价格](https://developers.openai.com/api/docs/models/gpt-6.2-sol)估算用量，不预先扣减赠送额度。切换提供商后保留历史，旧消息不会自动发送给新提供商。

设置 `openai.paused` 为 `true` 可停发并保留历史。原有 `deepseek` 条目仍使用原 Chat Completions 配置，支持 `deepseek.paused`，不会在 OpenAI 失败时自动切换。若同一部署已用 `pile-in-ai` 保存普通 A2A 会话，继续使用原配置，服务会拒绝将已有历史切换为另一种助手身份。上线验收使用全新已验证账号，在零设备、零模型配置条件下收到真实首答并正确追问。核对重复提交只派发一次、额度和预算检查、停发后的历史读取及旧 Scout 链接。DeepSeek 网关须支持相同的纯文本请求、输出上限与用量回执。 [DeepSeek API](https://api-docs.deepseek.com/) · [DeepSeek 开放平台隐私政策](https://cdn.deepseek.com/policies/zh-CN/deepseek-open-platform-privacy-policy.html)

更换正式域名时，设置 `AGENTROOM_FRIENDS_LEGACY_URL` 和 `AGENTROOM_WEB_LEGACY_MATRIX_ORIGIN` 可保留原有客户端和已打开的加密工作区。反向代理向回环服务转发原始 `Host`。将原、新 OAuth 回调分别登记在启用的第三方登录提供商中。两个加密构建分别配置对应的 Friends 源站，均需允许受管账号签发响应使用的 homeserver URL。Matrix server name、房间 ID 和联邦路由沿用现有值。

[Matrix 应用服务账号协议](https://spec.matrix.org/latest/application-service-api/#server-admin-style-permissions) · [Synapse 令牌时限](https://element-hq.github.io/synapse/latest/usage/configuration/config_documentation.html#user-session-management)

## 验收

`dev/web-official-community-acceptance.mjs` 使用隔离的 HTTPS Friends 站点、加密工作区和两台真实 Synapse。从首次注册开始检查官方房间自动加入、跨服双向加密收发、窄屏、内置目录、刷新后保留身份和主动退出。Web 构建目录通过 `AGENTROOM_FRIENDS_STATIC_DIR` 提供，Synapse 解释器通过 `AGENTROOM_SYNAPSE_PYTHON` 提供，产物通过 `DEV_ARTIFACT_DIR` 保存在受管目录。

正式部署需要先完成独立加密 HTTPS 站点、每部署限定命名空间的应用服务登记和短期令牌核对。只有配置完整的部署会向已登录浏览器声明官方群能力。
