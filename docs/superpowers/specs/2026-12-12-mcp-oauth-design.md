# 远程 MCP 的 OAuth 授权与一键服务目录

关联：本轮目标是让常用第三方服务在 Pile In 里真正连得上。现有 MCP 接入只支持可选 Bearer（`mcp-sdk.mjs` 的目录说明里写明「不支持 OAuth」），而主流远程 MCP 已经转向 OAuth 2.1。本文记录实测事实、方案、边界与验收；实现与验收分开记账。

## 实测事实（2026-12-12，直接请求官方端点）

| 服务 | 端点 | 未带凭据的响应 | 受保护资源元数据 | 授权服务器 | 动态注册 | 令牌端点认证 |
| --- | --- | --- | --- | --- | --- | --- |
| Notion | `https://mcp.notion.com/mcp` | 401 | `/.well-known/oauth-protected-resource` 与 `/.well-known/oauth-protected-resource/mcp`，`resource` 为 `https://mcp.notion.com/mcp`，scope `default` | `https://mcp.notion.com`（`/.well-known/oauth-authorization-server`） | `https://mcp.notion.com/register` | 支持 `none`，PKCE `S256`，撤销端点 `/token` |
| Linear | `https://mcp.linear.app/mcp` | 401 | `/.well-known/oauth-protected-resource/mcp`，scope `read`、`write` | `https://mcp.linear.app`（`/.well-known/oauth-authorization-server`） | `https://mcp.linear.app/register` | 支持 `none`（也支持 `client_secret_basic/post`），PKCE `S256`，撤销端点 `/token` |
| GitHub | `https://api.githubcopilot.com/mcp/` | POST 返回 401，`WWW-Authenticate` 带 `resource_metadata="https://api.githubcopilot.com/.well-known/oauth-protected-resource/mcp/"` | 该路径返回 `authorization_servers: ["https://github.com/login/oauth"]` | 只有 `https://github.com/login/oauth/.well-known/openid-configuration`，**没有 `registration_endpoint`** | 不支持 | 令牌端点 `https://github.com/login/oauth/access_token`，授权码与刷新均声明 |

由此得到三条实现约束：

1. 受保护资源元数据的位置必须以 `WWW-Authenticate` 的 `resource_metadata` 为准，不能只在资源根路径探测（GitHub 的元数据带路径后缀）。
2. 授权服务器元数据要同时尝试 RFC 8414 的两种拼接与 OIDC 回退（GitHub 只有后者，且其 issuer 带路径）。
3. GitHub 无法自动注册客户端，目录里必须如实提供「填访问令牌」入口，不能伪装成一键授权。

真实账号的授权与令牌有效性只能由用户在浏览器里完成，本轮不做任何真实账号验收。

## 方案选择

1. **每个服务写一个专用适配器。** 改动集中但每加一个服务就多一套凭据与回调逻辑，撤销与刷新语义容易分叉。不采用。
2. **通用 OAuth 2.1 授权码 + PKCE + 动态客户端注册。** 服务端只暴露标准元数据，客户端按标准发现；新增服务不需要改代码。采用。
3. **继续用 Nango 代理。** 需要用户先有 Nango 账号与上游连接，把简单场景推给另一个服务。不采用。

授权流程由本机后台（utility 进程）拥有：它启动回环回调监听、完成发现与令牌交换，并把令牌写入现有加密 vault。渲染进程只拿到流程标识与授权地址。

## 授权流程

1. 界面发起 `POST /api/integrations/oauth/start`，可带 `presetId` 或自定义 `url`。
2. 后台向目标 MCP 端点发一次不带凭据的 `initialize` 探测（`redirect: 'error'`、限时）。收到 401 时读取 `WWW-Authenticate` 的 `resource_metadata`；该地址必须是 HTTPS、与 MCP 端点同源、不含凭据、查询或片段。
3. 读取受保护资源元数据（上限 64 KB），取第一个 `authorization_servers`；再按 RFC 8414 两种拼接与 OIDC 回退读取授权服务器元数据，核对 `issuer` 与请求的授权服务器一致。
4. 必须同时具备 `authorization_endpoint`、`token_endpoint`、`registration_endpoint`，且都满足与第 2 步相同的地址约束；缺注册端点时返回 `oauth_registration_unavailable`，界面引导改用访问令牌。
5. 动态注册：每次授权都注册一个客户端，因为回环 `redirect_uris` 带随机端口，已保存的客户端不能换端口复用。注册时提交 `client_name`、回环 `redirect_uris`、`authorization_code` 与 `refresh_token`、`token_endpoint_auth_method: none`；若服务端仍返回 `client_secret`，单独存入 vault 并按声明的方式使用。注册只在所属连接或未结算流程存在期间保留，连接移除、流程失败或流程结算后即连同客户端密钥一起删除。
   同一个地址已有浏览器授权的连接时，不再发起第二次授权（`oauth_connection_exists`），由该连接自己的「重新授权」入口续期，避免留下两个只差凭据的连接。
6. 生成 PKCE（`S256`）与 `state`，在 `127.0.0.1` 随机端口启动只接受一次请求的回调监听（固定路径 `/oauth/callback`，十分钟过期）。流程记录落库，PKCE 校验器与客户端密钥入 vault。
7. 返回 `{flowId, authorizationUrl, expiresAt}`。界面通过个人专用的固定 IPC 打开浏览器；没有桌面桥接时只显示可复制的链接。
8. 回调到达时核对 `state` 与未过期、未使用的流程，向令牌端点交换授权码（带 `code_verifier`、`redirect_uri` 与 RFC 8707 的 `resource`）。成功后用现有连接保存路径建立 MCP 连接并做真实工具发现；浏览器只收到不含任何令牌的完成页。回调带 `error`（含空值）时不交换令牌，流程记为 `failed`，监听随即关闭，PKCE 校验器与本机的客户端注册记录及密钥一并清除（服务端的动态注册本身不撤销）；提示只用本应用自己的措辞，服务给的 `error_description` 文本既不记录也不显示，`error` 码若是受限 token 则单独存为 `errorCode` 供诊断，并据此分流：`access_denied` 说明这次授权被拒绝，`invalid_scope`、`unsupported_response_type`、`unauthorized_client`、`invalid_request` 说明重新发起也会得到同样的结果，并由服务端在流程状态里给出 `retryable: false`，渲染进程不自己维护这份码表；`temporarily_unavailable` 说明服务这次没能完成、可以稍后再试。
9. `GET /api/integrations/oauth/flows/:id` 供界面轮询；`POST /api/integrations/oauth/flows/:id/cancel` 关闭监听并作废流程。

## 凭据与存储

- 访问令牌按现有连接凭据保存（`connection.credentialRef`），因此工具发现、审批与派发链路不需要第二套认证。
- 刷新令牌、动态注册返回的客户端密钥、PKCE 校验器各自作为独立 vault 记录保存，绑定到连接或流程标识。
- 任何响应、日志与浏览器完成页都不含令牌；已知令牌在保存前先去敏。
- 目录预设新增 `auth` 字段：`none`（公开）、`oauth`（浏览器授权）、`token`（用户填访问令牌）。

## 刷新、轮换与撤销

- 访问令牌带 `expiresAt` 时，后台在发现与派发前检查；进入过期窗口（提前 120 秒）就用刷新令牌换新，**同一连接同一时刻只允许一个刷新**。
- 轮换会写入新的 vault 记录并更新连接身份，旧的 vault 记录随即移除。触发这次续期的请求改用轮换后的记录，所以发现与读取工具目录不会因为续期而失败；已批准的调用仍按原审批核对凭据身份，身份变化使尚未派发的旧审批失效（与 Nango 续期一致），不会重放任何未知结果。
- 验证候选凭据时不会再进入刷新钩子：钩子只认已保存的那条记录，候选记录直接使用。
- 服务在凭据尚未到期时返回 401，说明对方已撤销或作废授权：连接标记为 `reauthorization_required`，本次请求返回 `mcp_authorization_required`（401），**不自动重试**；下一次使用会先续期，续期成功即恢复，失败则保持需要重新授权。界面提供「重新授权」与「移除」。
- 只有授予本身被拒绝（`invalid_grant` 一类）才把连接记为失效；连接建立阶段就失败（`ECONNREFUSED`、DNS 解析失败，`oauth_token_endpoint_unreachable`）或候选凭据无法通过真实工具发现时保留原状态并原样报错，连接不会被误报成需要重新授权。请求可能已被处理（超时、5xx、服务在请求途中重置连接）仍按结果未知处理，因为刷新令牌可能已被轮换。
- 失效连接不能再被开启、授权给 Agent 或挂到聊天（均返回 `mcp_authorization_required`），也不能把范围交给任何新的 Agent 或聊天；但已保存的范围仍可收窄或关闭。版本过期的保存先报 `version_conflict`，不会误导用户去重新授权。手工添加的授权连接在自己的行上显示失效状态并提供「重新授权」。
- 令牌交换或刷新结果未知时不自动重试，连接记为 `authorization_uncertain`，只能由用户重新授权。
- 移除连接时按 RFC 7009 尝试撤销，并像 Nango 一样单独报告 `remoteRevocation`：浏览器授权的连接为 `revoked | unconfirmed | not_supported`，Nango 连接为 `revoked | already_absent | unconfirmed`；本地删除不因远端未确认而阻塞。

## 界面

- 「工具连接」里的目录项按 `auth` 显示不同动作：公开服务「连接」，授权服务「授权连接」，令牌服务「填访问令牌」。
- 授权进行中显示等待状态、授权链接（可复制）与「取消这次授权」；成功后刷新连接列表。流程结算但没有就绪（被拒绝、失败、结果未确认、超时、取消）时面板不使用就绪样式，并提供「重新发起授权」，不必回到原入口再找一次；只有取消保持中性色，其余用危险色。是否提供重试由服务端在流程状态里给出 `retryable`，渲染进程不自己维护码表；已结算的流程在提示下方显示服务返回的错误码（次要样式）。关闭面板（右上角）只收起界面，不取消服务端流程；取消服务端流程只有「取消这次授权」。
- 已授权的连接显示状态；令牌失效时显示「重新授权」。
- 自定义 MCP 地址遇到需要授权的服务时，保存失败会明确提示可以改用浏览器授权。

## 验收

- 合成授权服务器 + 合成 MCP 服务覆盖：元数据发现（含 `WWW-Authenticate` 指向的带路径元数据、OIDC 回退）、动态注册与注册清理、PKCE 与 `state` 校验、授权码交换、`resource` 参数、令牌入 vault 且不出现在响应与数据库明文、过期后单飞刷新且轮换后的请求使用新凭据、服务侧作废凭据后的 401 标记与下次续期恢复、撤销回执、回调监听只接受一次请求且在取消/过期后关闭。
- 拒绝路径：跨源元数据、非 HTTPS 端点、缺少注册端点、`state` 不匹配、过期流程、重复回调、未知令牌结果。
- 运行 personal 后端测试、类型检查与构建；桌面个人模式在隐藏窗口里用同一套合成服务走通目录、授权、取消与移除（`AGENTROOM_EVIDENCE_DIR` 下的隔离资料）。
- 真实 Notion / Linear / GitHub 账号的授权与工具效果**不在本轮验收范围**，需要用户在自己的浏览器里完成。

## 不在本期范围

- 手工注册客户端（无动态注册的服务，例如 GitHub OAuth App）的授权码流程；GitHub 目录项使用访问令牌。
- 设备码流程、令牌内省、动态 scope 选择界面。
- 已有 Nango 连接的 OAuth 化。
