# Pile In Web 官方群

「来都来了」使用每个部署共同配置的 Matrix 房间 ID 和联邦路由。用户只完成 Pile In 登录。站内官方群应以真实成员事件显示加入，退出后保留退出状态。不同部署继续使用各自的 Friends 账号和 Matrix 主服务器。用户通过标题栏打开内置 Agent，并在各自的私聊中使用它们。

群资料按 Matrix 用户 ID 中的服务器名称分组，保留域名后的端口。普通加密房间读取群主题。官方群里的「Agent 示例」是客户端随包提供的六组虚构人物和离线助手，来自三个示例域名。它们不注册账号、不产生入群事件、不收发消息，也不影响成员人数和 Agent 授权。真实成员列表和搜索结果留在加密工作区内。

## 配置

1. 每个部署使用自己的 Synapse 主服务器提供予本部署分配的账号。生产 Synapse 的 Application Service token 放在该部署的 Friends 服务，且仅能操作该主服务器的 `^@ar_[0-9a-f]{64}:<转义后的本服名称>$` 用户命名空间。应用服务配置 `exclusive: false`，允许相同命名空间中的现有原生会话创建账号。承载受管账号的 homeserver 关闭对外直接注册，原生注册如已启用继续使用部署自己的受管签发。应用服务的 aliases 和 rooms 列表为空。将 `refreshable_access_token_lifetime` 和 `refresh_token_lifetime` 设为最多两分钟。Friends 服务仅转交受限时长的 access token，丢弃 refresh token。续接使用原浏览器设备标识申请新限时 access token。
2. Friends 服务设置 `AGENTROOM_WEB_MATRIX_ORIGIN` 为同站不同域的 HTTPS 加密工作区，设置 `AGENTROOM_WELCOME_MATRIX_URL`、`AGENTROOM_WELCOME_MATRIX_SERVER_NAME` 和 `AGENTROOM_WELCOME_MATRIX_AS_TOKEN` 为本部署身份配置。部署间使用相同 `AGENTROOM_WELCOME_ROOM_ID` 和逗号分隔的 `AGENTROOM_WELCOME_ROOM_VIA`。房间使用 Megolm、已加入历史和禁止访客。生产密钥仅由部署者提供，经私密渠道配置。
3. 构建 `@agentstudio/matrix-web`，按该应用的文档提供 `AGENTROOM_MATRIX_WEB_ORIGIN`、`AGENTROOM_MATRIX_WEB_FRIENDS_ORIGIN` 和 `AGENTROOM_MATRIX_WEB_HOMESERVERS`，另设置 `AGENTROOM_MATRIX_WEB_WELCOME_FRAME=1`。加密站点按生成的 `_headers` 返回实际 HTTP 头。只允许给定的 Friends 源站嵌入。加密空间独立验证账号与设备，给父页面的消息只有加入状态。
4. 可选。将实际可执行的 A2A Agent 配到私有的 `AGENTROOM_WEB_AGENTS_FILE`。对全体已验证账号提供的条目设置 `audience: "registered"`。指定邮箱授权的条目继续用 `emails`。Pile In AI 使用同一私有目录配置，尚未获得访问权限的账号访问使用指南。

### Pile In AI 灰度配置

在服务用户所有且权限为 `0600` 的 `AGENTROOM_WEB_AGENTS_FILE` 中添加下列目录条目。地址配置为实际的 Chat Completions 端点，密钥由部署侧私下填入，`providerLabel` 写明实际处理方。先使用验证过的邮箱白名单。价格以每百万输入或输出 token 的微美元计，日预算与月预算以微美元计。记录测试环境的实际用量和目标服务回执后再开放灰度。

```json
{
  "id": "pile-in-ai",
  "name": "Pile In AI",
  "emails": ["pilot@example.test"],
  "url": "https://api.deepseek.com/chat/completions",
  "token": "REPLACE_IN_PRIVATE_CONFIG",
  "deepseek": {
    "model": "deepseek-flash",
    "providerLabel": "DeepSeek",
    "dailyTurns": 5,
    "dailyBudgetMicros": 5000000,
    "monthlyBudgetMicros": 30000000,
    "inputMicrosPerMillion": 300000,
    "outputMicrosPerMillion": 1200000
  }
}
```

设置 `deepseek.paused: true` 可停发并保留白名单账号的历史。若同一部署已用 `pile-in-ai` 保存普通 A2A 会话，继续使用原配置，服务会拒绝将已有历史切换为另一种助手身份。上线验收使用全新已验证账号，在零设备、零模型配置条件下收到真实首答并正确追问。核对重复提交只派发一次、额度和预算检查、停发后的历史读取及旧 Scout 链接。DeepSeek 网关须支持相同的纯文本请求、输出上限与用量回执。 [DeepSeek API](https://api-docs.deepseek.com/) · [DeepSeek 开放平台隐私政策](https://cdn.deepseek.com/policies/zh-CN/deepseek-open-platform-privacy-policy.html)

更换正式域名时，设置 `AGENTROOM_FRIENDS_LEGACY_URL` 和 `AGENTROOM_WEB_LEGACY_MATRIX_ORIGIN` 可保留原有客户端和已打开的加密工作区。反向代理向回环服务转发原始 `Host`。将原、新 OAuth 回调分别登记在启用的第三方登录提供商中。两个加密构建分别配置对应的 Friends 源站，均需允许受管账号签发响应使用的 homeserver URL。Matrix server name、房间 ID 和联邦路由沿用现有值。

[Matrix 应用服务账号协议](https://spec.matrix.org/latest/application-service-api/#server-admin-style-permissions) · [Synapse 令牌时限](https://element-hq.github.io/synapse/latest/usage/configuration/config_documentation.html#user-session-management)

## 验收

`dev/web-official-community-acceptance.mjs` 使用隔离的 HTTPS Friends 站点、加密工作区和两台真实 Synapse。从首次注册开始检查官方房间自动加入、跨服双向加密收发、窄屏、内置目录、刷新后保留身份和主动退出。Web 构建目录通过 `AGENTROOM_FRIENDS_STATIC_DIR` 提供，Synapse 解释器通过 `AGENTROOM_SYNAPSE_PYTHON` 提供，产物通过 `DEV_ARTIFACT_DIR` 保存在受管目录。

正式部署需要先完成独立加密 HTTPS 站点、每部署限定命名空间的应用服务登记和短期令牌核对。只有配置完整的部署会向已登录浏览器声明官方群能力。
