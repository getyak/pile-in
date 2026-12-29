# 好友

从同一个 Friends 域名的根路径或 `/app` 可进入[独立 Web 工作区](web-workspace.md)。原有 `/friends` 和名片、邀请链接继续使用。

在桌面聊天顶部点对方名字，或在「联系人」里选中已添加的 Matrix 好友，即可保存或清除备注名。备注会显示在会话列表、聊天标题和联系人列表中。可以用备注、原名或 Matrix ID 搜索。备注保存在当前设备的应用资料中，按自己的 Matrix 账号区分，仅自己可见。

桌面「设置 → 账号」、「我」和「加好友」共用 Pile In 账号状态。应用启动时恢复本机的会话。好友页使用已加载的账号和好友状态，后台刷新时仍可输入搜索内容。暂时断网会保留当前账号和输入，退出或会话失效后才重新显示登录。用户可在好友页完成登录，并继续原本的搜索或邀请。

首次登录会自动拥有好友码。验证尚未注册的邮箱时，如果当前设备有未绑定的旧名片，系统会绑定该名片，保留好友码、好友关系、群和消息。Pile In 按标准化后的已验证邮箱识别唯一账号。在 Mac、iPhone 或网页版用 Apple、Google 或邮箱验证码登录同一个邮箱，会读取同一张名片及好友关系。Apple 的「隐藏邮件地址」会提供独立邮箱。已有账号时，可共享与旧账号一致的邮箱，或用旧账号原来的方式登录。Apple 自有邮箱和中继地址，以及 Gmail 和对应的 Workspace 邮箱，可以直接登录。使用提供方以外的邮箱时，先用验证码确认同一个地址。若提供方已返回邮箱，可以直接向该地址发送验证码。完成绑定后可以继续通过已绑定的方式直接登录。如果邮箱已有账号，验证通过后会直接登录该账号。当前设备上未绑定的旧名片仍可在退出后用另一个尚未注册的邮箱绑定。

Mac、iPhone 和 Web 登录页均先显示服务已配置的 Apple 和 Google 入口。选择「使用邮箱验证码」进入邮箱步骤，也可返回选择其他登录方式。发送验证码后，登录页显示接收邮箱、有效期与重发状态，可更换邮箱或重新发送。

首次进入 Mac 工作区时，可以登录 Pile In，也可以直接在本机开始。iOS 登录后显示同一好友服务中的已添加好友，回到前台或下拉时刷新。在 iOS 上登录 Pile In 后，从「我 → Matrix」连接 Matrix 服务器。「我」显示账号状态和当前名片，可分享名片、添加好友或切换访客与 Pile In 好友视角预览。会话失效时可重新登录，服务断开时可重试。本机资料可继续使用。连接加密聊天后，Matrix 状态和账号详情仍可在「我」查看。

点击好友码或旁边的复制按钮即可复制。对方可以在「加好友」粘贴完整好友码查找你、关注你或发好友申请。同名的人有不同的好友码。接收者可以接受或拒绝好友申请，申请人可以撤回。

已验证的用户登录后，可在「加好友」输入完整邮箱，查找同一好友服务上的用户。所有部署中新注册的验证账号默认开启「允许别人通过完整邮箱找到我」，可在账号隐私设置中关闭。升级保留已有账号的开关状态，重新登录也不会重置。邮箱结果只显示可添加联系人的身份和现有好友关系，用户仍需主动发送申请。查不到时可以复制自己的邀请链接。好友码和邀请链接可继续使用。

名片显示关注数和关注者数。关注是单向操作，对方可以在「好友 → 关注与关注者」回关。互关或已有好友关系均可读写最近 100 条文字私信。有消息的关注联系人会进入桌面会话列表。取消关注后，只有仍是好友的双方可以继续私信。移除好友后，仍互关的双方可以继续私信。好友群、好友专属 Agent 和 Matrix 继续采用各自的好友与授权规则。

登录后，可在好友私信和好友群的消息下点击笑脸添加表情回应。每人每条消息可留一个表情，选择另一个可替换，再点自己的表情可取消。Mac 和网页会同步显示有权查看该消息的成员的回应。

「我」里的「我的 Agent」会直接列出本机已发现的助手和已保存的 Agent。每行的开关可将这位 Agent 的显示名称加入当前好友账号的名片。用同一账号在另一台 Mac 登录后，也能撤回已展示的名称。好友在「联系人 → 好友 → 名片」查看已展示的 Agent。普通展示的名称仅对已互加的好友可见，关闭开关或移除好友后服务立即停止返回普通展示名称。聊天、运行和工具权限继续通过各自的授权入口管理。

在「我 → 编辑名片」可填写一句简介，添加最多三个代表 Agent，并自行填写能力描述、作品示例和公开 Agent 名片链接。第一位是主打 Agent。支持改名的服务还可保存名片昵称，同一好友码、关系与已发出的邀请继续有效。持有效邀请链接的访客或知道完整好友码的登录用户，可查看简介和选出的代表 Agent。关闭一位 Agent 的好友可见开关会同时移除它的展示。有效的本人公开 Agent 链接会显示「申请对话」，仍需主人审批。默认隐藏在线状态。用户可向已互加的验证好友展示状态。最近 45 秒内好友客户端有活动时，名片显示用户选择的「在线」或「忙碌」。状态过期时，即使名片刷新请求仍在等待也会隐藏。

从「我 → 分享我的名片」或「联系人 → 好友」复制邀请链接。朋友打开后可在网页继续，或在 Mac 上打开 Pile In。页面也提供 Mac 下载和复制链接；安装后回到原链接打开 App。朋友登录后可提交申请。申请会显示「通过你的邀请链接」。一条链接可分享给多人，7 天内最多接收 20 份新申请。更换或撤销会使前一链接失效，已提交的申请保留。同一链接也可粘贴到好友的搜索框。Mac 深链接需要支持该功能的桌面版，且桌面设置的好友服务与分享链接的服务地址一致。已有群聊的免注册邀请继续在群设置中管理。

桌面登录会话保存在本机加密 vault，iOS 将独立会话保存在 Keychain，浏览器使用同源凭据 Cookie。每次登录建立 30 天的 Friends 会话，重新打开客户端会沿用有效会话。会话到期或被撤销后需重新登录。退出登录撤销当前登录会话，桌面还会断开绑定的托管 Matrix 设备。同一个账号在不同设备上保有独立会话。本机资料与 Codex 登录属于各自的工作区和设备。好友服务存储名片、关系和明文消息。建立好友关系不会共享群、历史工作区、Agent 或工具权限。

iPhone 在连接同一个 Matrix 账号后，会把同步到的双人加密联系人显示在「好友」。联系人使用 Matrix 身份，历史由 Matrix 设备解密。自建账号可从同一 Friends 账号的 Mac 工作区发现连接信息，首次连接时验证 Matrix 账号。

桌面「联系人 → 好友」也显示 [Matrix 加密好友与邀请](../matrix-events.md#个人模式的联邦会话)。同一输入接受旧好友码、原有邀请链接、完整 Matrix ID 和 Matrix 用户分享链接。启用托管后，两个已开通托管账号且没有旧关系记录的用户可通过好友码发起加密申请。原有好友、私聊、群聊、邀请和 Agent 共享继续在 Friends 服务中运行。网页版好友和旧邀请保留原有流程。

桌面上的 Friends 私信从聊天列表、联系人搜索或好友管理进入主聊天区。双方确认好友关系后，会话列表显示该联系人，私信时间线会在实际接受时间显示「你们成为好友啦，打个招呼吧！」。私信标题优先显示你为对方设置的备注名，公开昵称可在对方名片中查看。使用邮箱首次登录时可自行填写公开昵称，留空时新名片显示「AgentRoom 用户」。已有账号的昵称可在「我 → 编辑名片」修改。

## 排查好友入口

Mac 和 Web 会区分好友服务未配置、网络失败、响应超时、服务错误，以及登录或名片状态。加载账号和查找名片遇到临时故障时会自动补读一次，继续使用原名片入口。提交好友申请时若未收到回执，会先读取同一账号的关系状态。还无法确认时，再次提交前会重新读取状态。如果关系已变化，需重新查找联系人后才能发出新的申请。

已经打开的私信、设备会话、群聊和好友名片遇到网络中断或网关不可用时，会显示一条「正在重连」。持续不到 1.2 秒的连接错误不显示提示。相同的账号和会话读取错误只显示一次。点击「重试」会重新读取账号或当前会话，点「…」可复制诊断。只有待发消息上的「重试发送」才会重试那条消息。若账号先恢复，仍未同步成功的会话会保留连接提示。

点「复制诊断」可取得失败步骤、时间、已知服务源站、错误代码与 HTTP 状态，以及可用的请求编号和 Cloudflare Ray ID。诊断不会复制邮箱、好友码、分享链接片段、消息或登录资料。Friends 源站在好友 API 返回 5xx 时，记录请求编号、HTTP 状态、错误代码和可用的 Ray ID，便于关联故障。

从外网探测正式服务可运行 `node dev/probe-friends.mjs`，也可以传入启用了已验证账号登录的自建 HTTPS 源站。命令检查 `/app` 页面及其直接引用的脚本和样式、`/friends` 页面和 `/api/friends` 的匿名账号状态。输出包含耗时、HTTP 状态和可用的 Ray ID，任一项异常都会以非零状态退出。邮件验证码和 OAuth 完整链路由独立测试账号做验收。

### 配置 Agent 分享名片

在 macOS 或 iPhone 的 Agent 资料里打开分享，选择受众，然后在基础配置里写用途说明、欢迎语和最多三个开场问题。高级动效可以分别设置名片入场、头像动作和开始按钮提示。创建前可以预览接收方看到的内容。名片保存创建时的配置，想调整已发出的内容时可创建新链接。

接收方可以先看用途并选择一个开场问题。问题进入可编辑的空白草稿，点发送后才提交。公开链接和开启首问审批的定向链接会继续走所有者审批。系统开启「减少动态效果」时完整显示静态内容。

iPhone 创建带引导的链接需要新版来源 Mac 和 Friends 服务。旧服务仍可创建普通链接，旧链接也可继续打开。

## 启动服务

配置一个独立 HTTPS 域名，反向代理到服务的回环端口。桌面和受邀的浏览器需要访问同一域名。服务发布好友页面、隐私说明（`/privacy`）、构建后的静态资源和好友 API。

```sh
pnpm build:personal
AGENTROOM_FRIENDS_URL=https://friends.example.org \
  AGENTROOM_FRIENDS_DATA_DIR=/path/to/private/friends-data \
  pnpm start:friends
```

服务对 HTML、JS、CSS 与 SVG 静态资源做 gzip 协商压缩（浏览器声明支持 gzip 且没有用 `q=0` 拒绝时发送 `Content-Encoding: gzip` 与 `Vary: Accept-Encoding`；`gzip` 与 `x-gzip` 视为同一编码，重复出现时以最后一次的权重为准，`*` 覆盖没有列出的编码，权重不是合法 qvalue 时按拒绝处理），图片与字体保持原样；反向代理可以再叠加自己的压缩。`assets/` 下带八位内容哈希的文件名发送 `Cache-Control: public, max-age=31536000, immutable`，回访不再重新下载；其余 `assets/` 文件保留一天缓存，页面本身始终是 `no-store`。默认端口为 18753，可用 `AGENTROOM_FRIENDS_PORT` 修改。默认静态目录为个人 Web 构建的 `apps/personal/dist`，可用 `AGENTROOM_FRIENDS_STATIC_DIR` 覆盖。默认数据库位置为仓库的 `.local/friends`，长期部署应设独立持久目录并备份 SQLite。只在回环端口由受控反向代理接入且该代理会覆盖访客 IP 头时设置 `AGENTROOM_FRIENDS_TRUST_PROXY=1`。默认读取 `X-Real-IP`。由 Cloudflare Tunnel 直接接入时，可以设置 `AGENTROOM_FRIENDS_PROXY_IP_HEADER=cf-connecting-ip`。

仅发布 Web 工作区界面时，先在独立目录构建并保留当前 `web.html` 的副本。将新构建中 `/app` 需要的静态资源（含按需加载的分块）放入正在服务的 `assets/`，校验同名文件的内容一致，并保留上一版资源供已打开的标签页使用。资源可用后，在同一目录原子替换 `web.html`。服务按请求读取文件，这一步可在进程继续运行时完成。随后用 `node dev/probe-friends.mjs https://friends.example.org /path/to/vite-build` 从公网逐字节校验 `/app` 页面和它直接引用的脚本及样式。验证失败时，原子换回上一份 `web.html` 后重新探测。

回滚服务端时先运行 `node dev/check-friends-release.mjs <friends.sqlite> <候选服务的 agent-card-sharing.mjs>`。存在未撤销的限时分享时，目标服务必须支持到期检查，包括已到期且只读的原会话。存在仍未撤销且要求首问审批的定向分享时，目标服务必须支持该审批规则。若检查拒绝，保留当前服务端。

正式服务通过 `AGENTROOM_FRIENDS_RESEND_API_KEY` 和 `AGENTROOM_FRIENDS_MAIL_FROM` 配置邮箱投递。使用该服务专用的发信凭据和已验证的发件地址，两项在服务端同时配置。验证码有效期为 10 分钟，每份最多验证 5 次。配置邮件或 Apple、Google 后服务会要求账号登录，升级时应同步提供支持登录的客户端。移除发信配置会暂停发送新验证码，已建立的登录和登录要求仍有效。全新服务在未配置任何登录方式时保留旧名片流程。旧邀请链接启用登录后仍可用于申请，账号本人要重新复制时可更换为新的链接。 [Resend 发信接口](https://resend.com/docs/api-reference/emails/send-email)

桌面 App 默认连接 Pile In 官方好友服务 `https://agentroom-friends.roamorrow.com`。桌面工作区打开后会自动读取好友状态，未登录时发送匿名状态请求。打开好友页即可登录或管理好友。自建服务可在启动桌面 App 时用 `AGENTROOM_FRIENDS_URL` 覆盖，或在构建时为该安装包预设地址。配套的辅助 Web 服务也使用同一地址。本机开发可以在两边使用 `http://127.0.0.1:18753`。

好友服务可设置 `AGENTROOM_FRIENDS_MAC_DOWNLOAD_URL`，让邀请页指向对应的 Mac 安装包，地址需要公开 HTTPS。未配置时显示 GitHub Releases。

### 启用 Apple 和 Google 登录

在现有 HTTPS 好友服务上配置以下变量。服务在账号状态中只公布已配置的方式，客户端不包含 OAuth 密钥。

| 登录方式 | Friends 服务配置 | 提供方登记的回调 |
| --- | --- | --- |
| Apple | `AGENTROOM_FRIENDS_APPLE_SERVICES_ID`、`AGENTROOM_FRIENDS_APPLE_TEAM_ID`、`AGENTROOM_FRIENDS_APPLE_KEY_ID`、`AGENTROOM_FRIENDS_APPLE_PRIVATE_KEY` | `https://<好友域名>/auth/friends/callback/apple` |
| Google | `AGENTROOM_FRIENDS_GOOGLE_CLIENT_ID`、`AGENTROOM_FRIENDS_GOOGLE_CLIENT_SECRET` | `https://<好友域名>/auth/friends/callback/google` |

Apple 使用与启用 Sign in with Apple 的主 App ID 关联的 Services ID，登记好友服务域名和回调。私钥使用 Apple 发放的 PKCS#8 `.p8` 内容，支持实际换行或 `\n`。Google 使用 Web application 类型的 OAuth 客户端。反向代理放行两个回调，Apple 使用 POST，Google 使用 GET，并从请求日志中排除 OAuth 回调参数。iOS 在 Apple 可用时提供 Google 登录。 [Apple 配置](https://developer.apple.com/help/account/capabilities/configure-sign-in-with-apple-for-the-web/) [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) [Google 邮箱归属](https://developers.google.com/identity/sign-in/web/backend-auth)

### 启用默认托管 Matrix

已有加密欢迎群和 Web 应用服务的官方部署可单独启用 `AGENTROOM_WELCOME_NATIVE_DEVICES=1`，与下述 JWT 模式互斥。应用服务只允许本实例的托管用户命名空间。Mac 和 iPhone 通过已验证的原生 Friends 会话申请独立设备，由服务端根据账号计算与 Web 一致的 Matrix 用户 ID。客户端不能指定身份、群或服务器。原生设备使用独立的持久令牌和本机密钥，浏览器仍使用短期租约。首次建立设备时只同步目标群的成员状态，无退群或封禁记录才自动加入。已有自建 Matrix 登录不会被覆盖。新设备能否解密旧消息取决于密钥可用性。停用开关会停止新设备签发，不撤销已签发的设备。Synapse 和 Friends 在同一台机器时可配置 AGENTROOM_WELCOME_MATRIX_LOOPBACK_PORT 指向仅监听 127.0.0.1 的 Synapse 客户端端口。服务端签发和撤销在本机完成，三端 SDK 仍使用公开的 HTTPS 地址。


在 Friends 服务端配置以下三项，并启用账号登录。使用为 Pile In 配置的 Synapse homeserver。桌面通过自己的 Friends 会话取得普通 Matrix 设备凭据。

| Friends 服务配置 | 值 |
| --- | --- |
| `AGENTROOM_MANAGED_MATRIX_URL` | 桌面和 Friends 服务都可访问的 Synapse HTTPS 源站地址 |
| `AGENTROOM_MANAGED_MATRIX_SERVER_NAME` | Synapse 的 `server_name`，决定用户 Matrix ID 的域名 |
| `AGENTROOM_MANAGED_MATRIX_JWT_SECRET` | 与 Synapse `jwt_config.secret` 相同的独立随机密钥，仅配置在两台服务端 |

Synapse 使用 `jwt_config.enabled: true`、`algorithm: HS256`、`issuer: agentroom-friends` 和 `audiences: [agentroom-matrix]`，用户标识取默认的 `sub`。登录断言由 Friends 一次签发，60 秒后过期。部署升级和备份应保留 Friends SQLite 的 `browser_key` 及 Synapse 的 `server_name`，两者关系到已有账号的稳定标识。检查 Synapse 的登录速率配置是否适合从 Friends 服务统一发起登录。[Synapse JWT 登录](https://element-hq.github.io/synapse/latest/jwt.html)

托管网络接口为 `POST /api/friends/matrix-session`，接收 `{deviceId}` 和当前桌面 Friends 账号的 Bearer。个人桌面通过私有 utility 消息接收结果并存入系统加密存储。浏览器及普通 Friends IPC 无权取得 Matrix 设备凭据。

独立 Matrix Web 可选启用只读受管账号资格检查。部署开关、会话要求、响应和后续签发门槛见 [Matrix Web 受管账号连接](./matrix-web-managed-connection.md)。

## 接口

独立服务和桌面固定 IPC 共用 `GET /api/friends`、`POST /api/friends`。GET 返回 `{enabled,profile,relationships,invitation}`。启用账号后会附带 `auth {required,available,signedIn,providers?}`。`available` 表示邮箱验证码可用。`providers` 包含已配置的 `apple` 或 `google`。支持邮箱查找时，已验证会话的 GET 和登录响应还会返回本人的 `emailDiscovery`。若启用了账号且未登录，好友读写请求要求登录，邀请预览仍可公开访问。登录后只返回与调用者有关的关系、自己的邀请码状态和公开名片。桌面代理不会返回 Bearer，网页 Cookie 设为 HttpOnly、SameSite=Strict，HTTPS 另设 Secure 和 `__Host-` 前缀。

| POST action | 参数 |
| --- | --- |
| `auth-start` | `email`，或使用 `providerReceipt, providerVerifier` 向提供方返回的地址发送验证码。返回 `challengeId, retryAt, expiresAt`，后者也返回接收邮箱 |
| `auth-verify` | `challengeId, code, name?`，验证邮箱并建立会话。首次用外部邮箱绑定提供方时附加 `providerReceipt, providerVerifier` |
| `auth-provider-start` | `provider, client, verifierHash`，返回短期登录页及 `state`。可直接向提供方地址发送验证码时公布 `providerEmailCode` |
| `auth-provider-finish` | `receipt, verifier, name?`，兑换一次性回执并建立同样的账号会话 |
| `auth-logout` | 撤销当前会话，可用 `actorCode` 核对显示的已验证账号 |
| `register` | `name, clientId`，仅用于未启用账号登录的旧服务 |
| `lookup` | `code` |
| `lookup-email` | `email, actorCode`，只允许已验证账号按完整邮箱查找。无可添加结果统一返回 `{person: null}` |
| `set-email-discovery` | `enabled, actorCode`，修改当前已验证账号的发现许可，返回 `{emailDiscovery}` |
| `contact-preferences-set` | `actorCode, code, version, alias, note, labels, labelsSet?, favorite, hidden`，保存当前验证账号对该联系人的私人分类，返回 `{contactPreference,revision}` |
| `profile-agents` | `code`，仅验证账号本人或已互加好友可读取，只返回展示名称 |
| `profile-agent-visibility` | `agentId, visible, name?`，验证账号修改自己的名片。Mac 通过本机联系人取展示名并生成独立标识 |
| `request` | `code, version, actorCode?` |
| `respond` | `code, version, decision, actorCode?`，决定可为 `accept`、`decline`、`withdraw`、`remove` |
| `invite` | `clientId`，原操作重试返回同一链接，新的标识更换链接 |
| `revoke` | `inviteId`，只撤销该版本 |
| `preview` | `token`，返回邀请人的身份、计数和选出的名片内容 |
| `profile-view` | `code, actorCode`，返回本人或指定用户的名片及当前的关系权限 |
| `profile-update` | `actorCode, name?, bio, presence, agents`，验证账号编辑名片。昵称最多 64 个字符，代表 Agent 最多三项 `{id, description, sample, cardToken?}` |
| `follow` | `code, actorCode, following`，关注或取消关注。重复提交相同状态返回当前名片 |
| `join` | `token, version, actorCode?`，提交待接受申请。验证账号收到 `friendJoinActor` 后可绑定发起账号 |
| `messages` | `code, actorCode?` |
| `message-history` | `actorCode, beforeMessageId, code 或 groupId`，读取同一会话中更早的可见消息 |
| `send` | `code, text, clientId, actorCode?, replyTo?`，相同标识、正文和回复目标重试返回原消息 |
| `read-position` | `actorCode, code 或 groupId, messageId?`，查询或推进自己的已读位置 |
| `conversation-read` | `actorCode, key, operation, version?, messageId?, sequence?`，同步会话的手动未读和 Agent 阅读位置，返回 `{read,revision}` |
| `welcome-ack` | `actorCode, entry`，`entry` 为 `guide` 或 `community`；把使用指南或官方群的欢迎提示记为账号已读，返回 `{welcomeSeen,revision}`，重复提交不推进修订号 |
| `react` | `code, actorCode, messageId, emoji, clientId`，设置私信回应 |
| `group-react` | `groupId, actorCode, messageId, emoji, clientId`，设置好友群消息回应 |

`auth-verify` 和 `auth-provider-finish` 以已验证邮箱为准。服务仍接受旧客户端发送的 `useExisting: true`。

被限流的请求会说明还要等多久。`429` 响应带 `Retry-After` 头和 `error.retryAfter`（秒），文案里也写明秒数或小时数，好友申请冷却按剩余小时表述。`auth-start` 的 `retryAt` 是绝对毫秒时间戳，与 `retryAfter` 的相对秒数含义不同。图片并发上限仍返回 `friends_busy`，但它是并发忙而不是时间窗，文案为「图片服务正忙，请稍后再试」且不带等待秒数。

只含空白、控制字符、零宽或双向格式字符的正文会被拒绝（`400`），因为它们在界面上渲染成空气泡。`send`、`group-send` 和 `content.parts` 的文本部件都适用；带媒体的消息仍可发送，存储正文为 `[附件]` 或 `[图片]`。

同一套控制字符规则（`invalid_message_control_characters`，制表符与换行仍合法）也适用于人填写的其它字段：群标题、群 Agent 名称、账号昵称、资料昵称、简介、Agent 介绍、Agent 示例、名片 Agent 名称和直发图片说明。检查发生在裁剪空白之前，所以只含垂直制表符或换页符的值也会被指出是控制字符，而不是被当成空输入拒绝；每处用字段专属的文案。Agent 的回复不是草稿，不受这条规则限制。

新好友关系的 `version` 为 0，已有关系的版本来自 GET 或查找结果。每次读写私信时重新核对好友或互关权限。`actorCode` 与当前会话账号一致。登录后的 GET 和登录响应附带本人的 `socialProfile` 与 `socialContacts`，并用 `profileNameEditing` 告知客户端是否支持编辑昵称。桌面代理确认本机旧会话已失效后，会用 `sessionExpired` 提供重新登录状态。好友模块使用独立 SQLite 数据库，不将正文送入本机 Agent 上下文。

iPhone 的 Friends 名单包含同一账号的已接受好友、互关、单向关注、关注者和已收到的 Agent 邀请来源。私信按好友或互关关系开放。加密联系人在同一页独立显示，通过「连接加密联系人」设置这台 iPhone 的 Matrix 设备。打开该页后下拉，可以刷新 Friends 名单并重新核对已连接的加密联系人。

长按联系人可管理标签、置顶、归档和分享。有未读私信时可标记已读，已接受的好友可在确认后移除。置顶和归档分别使用现有的账号收藏和隐藏设置。联系人列表和筛选菜单都可以重新显示归档联系人。「分享联系人」生成同一 Friends 服务的 `/friends#contact=AR-…` 名片链接，供接收方登录后查看并自行发送申请。加密联系人分享标准 Matrix 用户链接。使用 iPhone 的系统分享面板发送链接或二维码图片。

已验证账号还会收到自己的 `contactPreferences`。每条设置以对方的好友码为标识，新记录的版本从 0 开始。已互加好友、有关注关系的联系人和指定邮箱的 Agent 分享者可以添加分类。备注最多 500 字符，每位联系人最多 12 个标签。保存分类只更新当前账号的修订号。隐藏用于整理列表，已有好友与 Agent 调用权限继续按各自授权判断。

当账号快照声明 `contactLabelOverrides:true` 时，可用 `labelsSet:true` 替换或清空账号标签，用 `labelsSet:false` 保留已保存的标签。账号快照的 `contactLabelsSet` 和保存响应的顶层 `labelsSet` 表明哪些联系人使用账号标签。单独保存备注时，本机标签仍留在本机。旧客户端继续使用原有联系人记录和字段。

只有已互加的验证好友可以从 `profile-view` 收到当前可见的 `presence` 及其剩余有效期 `presenceExpiresInMs`。状态隐藏或过期时，两项都会省略。

支持表情回应的服务向已登录账号返回 `messageReactions: true`。`emoji` 可取 👍、❤️、😂、🎉、🤔、👀、✅ 或 `null`，其中 `null` 移除自己的回应。`messages` 和 `group-view` 在相关消息上返回 `reactions: [{from, emoji}]`。同一个 `clientId` 重试原操作不会改变已提交的结果。服务对每次提交重新核对身份和消息可见性，只更新能读取该消息的会话成员的订阅版本。群聊按加入时间和消息来源的可见范围判定权限。

`messageReplies: true` 表示私信和好友群支持结构化回复。Mac 和 Web 在消息下方提供回复按钮，在输入框上方显示引用并可取消。发送回复时同时提供当前账号的 `actorCode` 和同会话内可见的消息 ID `replyTo`。接收方有权读取被引用的消息时，时间线会收到该 ID。群聊按接收者加入位置和被引用消息的来源计算可见性。回复正文沿用原消息字段，旧客户端仍可以显示正文。

Mac、Web 和 iPhone 处理好友申请时，先显示正在处理。收到 `respond` 返回的关系回执后，界面立即更新，好友列表随后在后台同步。回执的联系人和版本必须与当前操作一致。

Web 请求页从账号快照读取好友申请和群聊邀请。支持账号绑定的服务向已登录账号返回 `requestActors: true`。`respond` 和 `group-answer` 随请求提交的 `actorCode` 必须与当前验证会话一致。服务仍按实际关系版本或群成员状态处理接受和拒绝。已有客户端可沿用不带该字段的请求。

### 较早消息分页

已验证的客户端可在 `messages` 或 `group-view` 中发送 `includeOutgoingReceipts: true`。服务只在当前账号自己发送的可见消息上附加 `outgoingClientId`。Mac、Web 和 iPhone 用它将本地待发记录替换为已提交消息。其他成员和省略该参数的请求只收到原有消息字段。

已验证会话的 `messages` 和 `group-view` 仍按消息写入顺序返回最近最多 100 条可见消息。当前页之前还有可见消息时，响应附带 `historyCursor`，值为当前页最早一条可见消息的 ID。客户端把该值作为 `message-history` 的 `beforeMessageId`，并提交当前会话的 `actorCode` 和一个好友码 `code` 或群 ID `groupId`。响应为 `{messages, historyCursor?}`，按从旧到新顺序返回游标之前最多 100 条消息。加载期间新增消息不会改变这个边界。

每次分页都会重新验证当前账号和会话权限。游标必须是该会话当前可见的消息。群聊沿用当前成员的加入位置和 Agent 回复来源限制。较早消息沿用当前时间线的回复引用、回应和图片描述权限；图片内容仍须单独读取。分页不会更新已读位置或订阅修订号。省略 `historyCursor` 时结束翻页，旧服务和未验证会话沿用只返回最近消息的接口。

### 账号草稿

已验证账号的快照以 `conversationDrafts: true` 声明能力。Mac、Web 和 iPhone 在支持的会话编辑器里可以续写同一份文字草稿。好友私信、已加入的好友群和已登记的自有 Agent 工作区使用各自的会话标识。已验证访客的共享 Agent 草稿也使用独立的会话授权。账号快照只通知作者有变化；快照另以 `conversationDraftPreviews` 给出该作者每份非空草稿的会话标识与最多 120 个字符的预览（空白折叠为单个空格，不在代理对中间截断）。预览即短草稿的完整正文，超过 120 个字符时只带正文头部；完整正文仍需从当前会话单独读取。快照只列出作者仍有权读取的会话。

`conversation-draft` 读取作者的 `{ key, version, text }`，`conversation-draft-set` 提交当前账号、会话、原版本和最多 30,000 个 UTF-16 代码单元的正文。每次读写都重新核对账号和会话权限。不同版本的修改保留本机文字，用户可以选择同步另一份或以本机版本继续。清空删除当前记录的正文并保留版本，防止更早的写入恢复旧草稿。照片、文件和 Matrix 加密会话沿用原有存储与传输。

服务端的 `friends-drafts.mjs` 在原目录事务中核对草稿版本和编辑 ID。迟到的发送确认不能清掉其他会话或较新的编辑。桌面本机草稿由 `conversation-state.ts` 管理，保留原存储键。普通编辑写入失败时保留内存副本，提交待发送记录和迁移旧草稿则必须先写入成功。iPhone 由 `FriendsTransport` 校验回复的会话键和版本，`RoomStore` 在请求前后核对账号、会话和访问权限。

客户端可以随写入提供当前编辑的随机标识。收到发送回执后，`conversation-draft-clear` 按原草稿版本或该编辑标识清空同一作者的草稿。即使写入先于发送回执到达，另一设备的新草稿也会保留。

#### 草稿里的引用和点名

声明 `conversationDraftContext: true` 的服务允许好友私信及群聊在读取、修改和按回执清空草稿时加上 `contextVersion: 1`。非空草稿随正文提交、返回可选的 `replyTo` 和仅用于群的 `targetAgentId`。服务端只保存标识，校验新引用是否可见、新点名是否获准，两个标识的变化与正文共用同一个版本。清空时一并删除。旧客户端仍可读写普通草稿，但不能读取、覆盖或清空含有这些标识的草稿。新版连接旧服务时，有引用或点名的草稿留在本机。

换端后，客户端从当前会话确认原消息和 Agent。未载入原文、授权已撤销或 Agent 已停用时，保留输入并暂停发送。可以载入原文、换一个目标或明确移除引用或点名。发送时服务再次验证原会话和权限。普通群聊选中的 Agent 仅响应下一条消息，群内其他成员也能看到这条消息。通过指定 Agent 链接进入时，空白输入框沿用链接指定的目标，已有草稿按原目标恢复。

并发修改时可先查看两份草稿再选择。Mac 和 Web 可以分别复制全文，选定后仍能在本次编辑中查看或换回另一份，发出、离开当前编辑器或主动丢弃后结束这次临时保留。服务端只保存已选版本。

### 好友私信图片

好友服务可通过 `AGENTROOM_FRIENDS_DIRECT_IMAGE_WRITES=1` 开启私信图片写入。开启后向已验证会话返回 `directImageWrites: true`。此服务端试点默认关闭写入。关闭写入后，当前仍是好友的双方可以读取已提交的图片。解除好友关系会停止从服务取得图片，即使双方仍能通过互关收发文字。图片保存在好友服务的 SQLite 中，沿用好友服务的备份和隐私边界。

`POST /api/friends/direct-image` 接受同源的浏览器 Cookie 或已验证的原生 Bearer 登录。`send-direct-image` 提供当前账号的 `actorCode`、好友码 `code`、稳定的 `clientId` 和标准 Base64 JPEG `base64`，可附上 `caption` 与当前私聊中的 `replyTo`。每次只接收一张图，源文件最多 512 KiB、400 万像素。服务重新编码为最长边 1600 像素的 JPEG，移除原有元数据。存储默认每个发送账号最多 64 MiB，全服务最多 1 GiB。

成功返回带 `image: {contentType, width, height, bytes}` 的普通消息。可发送图片的双方在 `messages` 响应中收到 `directImageEligible: true`。时间线只返回描述，旧客户端可显示「[图片]」和说明。`read-direct-image` 提供 `actorCode`、`code` 和确切 `messageId`，返回不允许缓存的 `{image, base64}`。每次读取重新核对双方账号、当前好友关系和原消息。图片、消息、修订和私信推送一起提交，推送沿用通用提醒。相同请求重试返回原消息 ID。

好友和「我的设备」私信共用消息布局。连续文字按发送人分组，一到三个独立表情、图片和文件单独展示。照片按原比例完整显示，点开查看原图。图片说明排在下方。可见的好友照片通过授权接口加载，自动读取保留额度给主动打开和发送。普通图片附件在校验后预览，iPhone 按最长边 1024 像素生成缩略图。预览失败时仍可点按文件打开原件。

### 会话附件

支持附件的已验证会话声明 `friendMediaVersion: 1`。桌面和 Web 可以选多个文件，保留顺序、可选附言与引用，一次提交。图片、音频和视频按各端可播放的格式打开，也可保存原件。iPhone 可点按音频播放，也可从消息进入系统文件预览。

发送时先显示本地消息，上传期间可以继续写下一条。待发文件保留在内存中。桌面和 Web 在上传完成前刷新，需要恢复正文并重新选文件。已完成暂存的附件按原客户端 ID 查询回执或重试。iPhone 的待发附件随当前登录会话保留，退出应用后不会在后台自动补发。

`media-start` 按账号、会话、上传时的收件范围、文件名、体积及 SHA‑256 暂存附件；中断后再次 `media-start` 返回已收到的偏移量。`media-append` 以 48 KiB 分块追加，重复提交同一分块返回原偏移量，最后一块核验完整哈希；哈希不符时整份暂存被丢弃并返回 `409 friend_media_corrupt`，同一个附件 ID 可以从头上传。发送尚未传完的附件返回 `409 friend_media_incomplete`。每条消息最多 10 个文件，每个最多 16 MiB。每个账户最多占用 128 MiB，全服务上限 2 GiB。未提交的附件在 24 小时后失效，服务在后续上传时回收过期数据，也可主动放弃暂存。

消息以有序的 `content.parts` 引用暂存附件。附件、正文与提交回执一起持久化。接收端用消息 ID 和附件 ID 读取，服务对每次分块读取核对当前好友关系或群消息可见范围。群聊入队时保存当时的 `shareAudience`。声明 `mediaAudienceVersion: 1` 的群聊在 `media-start` 事务中核对 `expectedAudience`，兼容旧服务时客户端会在暂存前后核对群成员范围。提交时服务再次检查，成员变化需要重新选择文件。过期或范围失效的待发消息可恢复正文和引用再选附件。旧端仍能看见文本摘要。

普通群 Agent 和支持会话工具的本机源工作区 Agent 可以通过 `group_reply_file` 随回复发送在会话内生成的 UTF‑8 文档。该工具接受正文与文件名，当前支持 TXT、Markdown、CSV 和 JSON。每个 Agent 生成文件最多 48 KiB，一条回复合计最多 80 KiB。来源设备退出后，未提交的回复文件随原任务恢复。好友服务核对来源任务和当前群成员后，在同一数据库事务写入回复与文件。作品版本和可操作卡片由后续能力提供。

### 私有已读位置

好友服务用已登录状态中的 `readPositions: true` 声明此接口。验证账号提供本人的 `actorCode`，并指定一个私聊对方的名片码 `code` 或一个 `groupId`。省略 `messageId` 时查询当前已读位置，提供可见消息的 ID 时推进位置。返回 `{messageId}`，此前没有有效位置时为 `null`。服务按数据库中的消息顺序比较，重复或较早的请求返回当前值。位置推进与本人的订阅修订号一起提交。

Mac 与 Web 的好友私信和群聊在窗口有焦点且最新消息实际可见时推进个人已读位置。阅读较早消息时，新的来信保留当前滚动位置，滚到最新消息后再更新。

同步收件箱的验证账号会收到 `friendInbox`。`direct` 列出当前可访问且已有历史的私信，包含好友码、最近消息时间和未读状态。每项还带 `preview {kind,text,mine}`，`kind` 为 `text`、`image` 或 `file`，附件里的图片同样读作 `image`，`mine` 表示最近一条是本人发的；列表只读该会话自己最新的一条消息。`rooms` 中已加入的群在有可见消息时同样带 `lastMessageAt` 和 `preview {kind,text,mine,name}`，`name` 是发言者，附件里的图片同样读作 `image`；待接受邀请的群，以及可见消息全部落在加入边界之前的群不带预览。未读取决于对方是否发过晚于本人已读位置的新消息。同账号在另一设备发送的消息不会产生未读。`groupUnread` 列出本人仍在其中、且有可见新消息的群。群成员加入之前的消息和依赖这些消息的迟到 Agent 回复不进入未读标记。Mac 和 Web 从同一账户快照更新圆点。

iPhone 的 Friends 私信在前台且会话底部可见时提交已读位置。好友服务用已登录状态中的 `mobileInboxReadPositions: true` 声明手机收件箱已支持同步。`mobile-inbox` 为有记录的私信返回本账号的 `readMessageId`，供同账号其他 iPhone 更新未读标记。尚未声明手机收件箱同步的服务继续使用本机已读标记。

手机可用账号状态中的 `mobileInboxRevisions` 判断批量预览能力。`mobile-inbox` 在同一读事务返回账号 `revision`、私信 `entries` 和可见群聊 `groupEntries`。请求带当前已应用的 `revision` 时，相同版本只返回该版本。群聊预览遵守加入窗口以及 Agent 回复的来源可见性。旧客户端可继续读取 `entries`。

`mobileHistoryTail` 声明 `mobile-history-tail {actorCode, code|groupId, afterMessageId}`。已验证的原生会话按服务端顺序读取锚点之后最多 50 条，并用 `more` 指示后续页。可访问会话的锚点失效时返回 `reset: true`，客户端重读近期窗口；未获授权的会话继续返回拒绝。群聊状态、详情和尾页中的 `historyScope` 标识同一账号的加入窗口。

`mobileCatalogRevision` 与 `mobile-source-list` 的 `catalogRevision` 标识账号授权发布的 Agent 目录。目录内容变化会唤醒账号监听，单纯重复心跳沿用原版本。手机在确认版本后可以展示本机目录，在线状态继续从当前来源刷新。

已登录账号快照包含 `accountWelcome: true` 和 `welcomeSeen`（按名称排序的 `guide` / `community`）。客户端先用该状态决定使用指南和官方群的新手角标，再在打开对应入口时调用 `welcome-ack`。旧服务没有这两个字段时，客户端继续使用本机已读记录。三个客户端共用 `service/guide` 作为使用指南的服务会话键；会话偏好接口接受该键，并把 `service/guide` 始终列入可用服务会话，即使服务没有启用产品反馈或官方群。


读取和推进均核对当前私聊权限或群成员身份。群消息及其来源都必须在本次加入后可见。其他成员只能读取自己的位置。读取和推进合计每个登录凭据每分钟最多 90 次，发送消息和处理申请有自己的账号额度。

## 实时投递和好友群

Mac 和独立好友页在打开好友面板时长轮询当前账号的修订号。已登录的 Web 工作区在可见时共用一条账号订阅，会话列表和打开的好友对话随之更新。切到后台会取消订阅，回到页面时重新读取账号状态。申请、接受、私信和群消息写入数据库时，在同一事务中推进有关账号的修订号。服务端立即唤醒等待方，十秒无变化时返回心跳。客户端收到通知后重新读取快照，旧服务继续使用定期刷新。离线消息保存在服务端。

启用 APNs 后，iPhone 可接收私信、群聊和来源审批提醒。消息、修订号和投递队列在同一事务提交。投递和重试前核对当前设备会话及私信关系、群参与资格或审批源。同一账号在任一端读到某条私信或群消息后，服务会跳过该会话已读范围内尚未发出的提醒，更新的未读消息仍可提醒。已交给 APNs 的请求仍可能送达，缺少消息标识的旧队列记录沿用原有投递检查。普通提醒收到 APNs 的 5xx 响应后，服务至少等待 15 分钟才会重试，并将下次投递时间保存到持久队列。 [Apple 的 APNs 响应处理说明](https://developer.apple.com/documentation/usernotifications/handling-notification-responses-from-apns)

在提供 TestFlight 推送的部署中，将 `AGENTROOM_APNS_REQUIRED_ENV=production` 写入服务启动配置，并从私有配置载入 [APNs 凭据](../../apps/ios/README.md#signed-links-and-push)。这样即使凭据文件没有载入，或者服务误用了沙盒环境，候选服务也会在启动时报告配置错误。升级前用同样的启动配置验证候选服务，再切换生产进程。发布时用真实设备验证登记及锁屏送达。

同一个事件发往同一设备时，首次投递和服务重启后的重试沿用同一个 `apns-collapse-id`。标识从持久投递记录与设备令牌派生，其他事件或其他设备各有自己的值。APNs 使用该头合并同一提醒的多次请求，客户端仍按服务端状态同步实际消息。 [APNs 请求头](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns?changes=_3_4)

若普通提醒的 HTTP/2 流在返回响应头前关闭，服务将当次投递标记为未知，按原队列和原标识安排重试，后续提醒可继续投递。 [Node.js HTTP/2 流关闭](https://nodejs.org/api/http2.html#event-close_1)

已登记发布设备的审批源由该设备上报提醒。普通推送只带通用提示、打开所需标识、接收账号和 Friends 源站摘要。对已登记预览密钥的 iPhone，好友私信、好友群和设备私聊在每次投递前核对原消息的可见范围和未读状态。服务把发送者、群名和这条消息的预览加密后交给 APNs，队列不保留预览。通知扩展在目标设备上解密，按会话分组，用本机头像或设备图标显示身份。读不到密钥时只显示「新消息」。

这里沿用 [Telegram iOS 的通知扩展](https://github.com/TelegramMessenger/Telegram-iOS/blob/master/Telegram/NotificationService/Sources/NotificationService.swift)在本机解析头像的做法，借助 [Apple 通信通知](https://developer.apple.com/videos/play/wwdc2021/10091/)展示发件人。锁屏内容由系统的显示预览设置控制。扩展无需登录凭据，也无需在通知到达时请求服务器。

云端在同一事务中保存设备消息、更新修订号，并为已登记的目标设备排队推送。目标设备离线也能收取，重新连接后通过会话目录和历史接口同步。升级前已入队的提醒在重试时补全范围。点开后 iPhone 核对已提供的范围，再从权威服务读取原会话或审批。群 Agent 的执行回执仍在群聊内查看。 [跨端 Messenger 设计](cross-platform-messenger-design.md) · [iPhone 推送配置](../../apps/ios/README.md#signed-links-and-push)

### 自有 Agent 运行活动的后台注册

服务端试点默认关闭。配置现有 APNs 凭据和环境，并设置 `AGENTROOM_APNS_LIVE_ACTIVITIES=1`，已验证的原生会话才会收到 `liveActivityRegistration: true`。后台更新同时需要支持独立活动令牌的 iPhone 与能够核对确切运行的配对 Mac。旧客户端继续使用其已有的前台能力。

原生客户端向 `POST /api/friends/live-activity` 发送 JSON 和当前登录 Bearer。每个动作都带当前账号的 `actorCode`。

| `action` | 其他字段和授权 |
| --- | --- |
| `prepare` | iPhone 提交 `sourceId`，获得 `{registrationId, bindSecret, expiresAt}`。`expiresAt` 是 60 秒绑定截止时间，以 ISO 8601 返回。每个原生会话可保留一项活动，未绑定的预留可以被新请求替换。 |
| `bind` | 发布该来源的 Mac 提交 `sourceId, registrationId, bindSecret, phoneProof`。手机证明必须属于预留时的原生会话和确切来源地址。绑定保留确切来源 Mac 的原生会话。相同绑定可在截止时间前重试。预留后两分钟仍未收到第一个令牌时，服务释放注册，即使来源仍在发送阶段。 |
| `token` | 原 iPhone 会话提交 `registrationId, token, environment, version`。`environment` 必须与服务所用的 `sandbox` 或 `production` 一致。`version` 是正整数，独立于阶段版本。同一版本和同一令牌可重试。轮换掉的令牌不能重新生效，每个令牌只能用于首次登记的活动。 |
| `sample` | 原 Mac 会话提交 `sourceId, registrationId, version, phase`。阶段只接受 `queued`、`running`、`waiting_for_input`、`verifying`、`stopping`、`unknown`、`completed`、`failed`、`blocked` 和 `cancelled`。版本必须递增，相同版本和阶段可重试。服务收到有效样本才延长 75 秒来源租约。终止后不会重新进入运行状态。 |
| `stop` | 原 iPhone 会话提交 `registrationId` 即撤销注册，重复提交不会产生新投递。 |
| `withdraw` | 原 Mac 会话提交 `sourceId, registrationId`。已登记令牌时用通用 `unknown` 结束活动；尚未登记令牌时移除注册。 |

Friends 在 SQLite 仅保留最新待投递阶段。每个服务进程最多并行投递三个独立活动，同一活动每次只有一个请求在途。每次投递前再次核对手机会话、Mac 会话、来源和租约。服务最多保留活动 8 小时，待结束记录在一分钟内过期。注册终止后，服务仍按令牌首次登记时间保留摘要 8 小时，防止旧令牌绑定到新活动。会话撤销、来源移除或租约届满后，服务停止发起后续投递。已经交给 APNs 的请求仍可能送达，活动按设备上最后收到的过期时间显示等待更新。Apple 推送只含阶段和活动时序字段。运行、线程和配对标识由来源端保管，ActivityKit 令牌仅由 iPhone 和 Friends 持有。 [ActivityKit 活动有效期](https://developer.apple.com/documentation/activitykit/displaying-live-data-with-live-activities#Plan-for-Live-Activity-duration-and-asset-constraints)

等候投递的活动可以合并新的阶段。尚未取得投递槽的阶段会保留已经到期的排队时间。已发起投递的活动收到下一个阶段时，从该阶段首次提交的时间重新排队。释放并行槽后按可投递时间推进。

在好友面板建立好友群并选择已互加的好友。受邀者确认后进入同一群聊，能看到自己加入后的消息。新群最多八人。要向一位好友共享，可创建只邀请这位好友的群。等好友加入后，在 Agent 的来源 Mac 打开群成员栏，从「共享我的 Agent」选择已添加且可聊天的联系人。确认时会列出所有当前成员的姓名和好友码。至少需要一位接收者，且发起人及群内所有当前成员都需使用验证账号。浏览器可以入群、收发文字和点名已授权的 Agent。

也可以从一位可共享 Agent 的设置选择「分享 Agent」，进入目标好友群确认接收账号。确认后复制「Agent 分享链接」，也可从群成员栏再次显示。接收方打开链接时可选网页版、Mac App 或下载；使用已经授权的账号后，直接进入群对话并选中该 Agent。分享链接使用 URL 片段携带群与 Agent 标识，调用权限由现有群成员身份和来源授权决定。匿名访客只看到通用入口，未获授权或已失效的分享无法通过链接打开。

使用「发送给」点名 Agent。发布授权的来源 Mac 领取任务，使用该 Agent 的原有执行配置和默认工具权限。其他对话专属的工具权限限于对应对话，具体工具操作沿用来源审批。支持本机助手、通用 A2A 和已配置聊天助手的 MCP 联系人。使用来源本人私人会话的原生服务连接只在其原工作区使用。服务器同步群文字、状态和回复。来源 Mac 离线时新任务短暂排队。已领取的任务在来源服务重启后可恢复原审批和结果投递，授权从任务提交起最长有效 24 小时。到期未完成会标记失败。普通群文字可随时收发。

共享授权绑定来源账号、来源设备、Agent 和确认时列出的接收账号。未授权成员加入会暂停调用和取消未完成任务。要向新的成员名单共享，可停止原共享并再次确认。停止共享或来源账号退出该群会撤销授权并阻止新任务和未发布的结果。以前已共享的隔离 Codex 继续按旧授权运行，可在需要时停止并重新共享。

已配对的 iPhone 可从 Agent 资料的「群分享」或群成员页的「分享我的 Agent」核对成员并提交授权。名单在提交前变化时，iPhone 重新显示当前成员并等待再次确认。群资料显示当前可用或暂停的 Agent。分享者可以从同一配对来源停止分享，停止后由服务取消未完成的群任务。

`GET /api/friends` 增加账号 `revision` 和 `rooms`。公网 `watch {revision}` 只等待本账号状态。桌面经固定代理 `POST /api/friends/watch {revision}`。好友群公开操作为 `group-create {title,people,clientId}`、`group-answer {groupId,decision,actorCode?}`、`group-view {groupId}` 和 `group-send {groupId,text,clientId,targetAgentId?,actorCode?,replyTo?}`。`group-view` 返回本次可确认的 `shareRecipients`，来源 Agent 会标为 `access: "source"` 并带有 `canCall`。本地授权通过 `POST /api/friends/group-codex` 的 `list`、`add`、`remove` 操作，`add` 用确认过的 `recipients` 和联系人 ID 指定来源授权。任务领取和回复由授权来源设备的后台处理。

主人可在本机 Agent 工作区选中保存过的记忆文字，核对原文、目标好友群和当前成员后发送。一条普通群消息只携带选中文字。已登录的 `group-view` 提供 `shareAudience`。本机将其随 `group-share-excerpt` 请求发送，服务在写入消息时核对成员，成员变化时重新确认。后续 Agent 调用通过该群现有的历史可见范围读取消息。群成员和 Agent 的工作区权限保持各自独立。

## Agent 名片和访客对话

本机 Codex 或 Pi 的名字旁提供「分享」。选择已有好友、指定邮箱，或允许持公开链接的访客提交对话申请。名片显示分享时的名称、头像和公开简介。可以勾选公开模型和思考深度。新字段随分享链接保存，已有链接仍可打开。聊天里点击头像或名称可重新查看名片。选择好友或邮箱后，把生成的链接发给对方。对方验证匹配的账号即可在网页开始；既有好友的关系被撤销后，该链接也失去对应授权。

指定好友或邮箱可以在验证账号的「Agent 邀请」里按分享者查看和接受分享。联系人名片也显示该人分享的 Agent。接受后可从列表打开原对话，之前通过邀请链接建立的对话可继续使用。拒绝、续期审批和撤销会更新接收账号的状态。

Web「请求」用 `card-received` 的 `scope: "pending"` 查询当前账号待接受的定向 Agent 邀请。服务在分页之前排除已经打开对话或拒绝的邀请。浏览器在显示前核对当前登录，接受或拒绝仍写入原邀请记录。联系人使用同一接口的完整历史，旧版服务也可从联系人处理。

公开名片允许访客不登录就发送第一条消息。来源设备在「审批」显示昵称和消息。进入审批、切回窗口时会重新读取，打开收件箱时会持续更新。主人可以允许本次对话（最多 1 小时）、1 天、7 天或 30 天，也可以拒绝或撤销已有许可。审批只作用于当前访客的对话，第一条消息在批准前等待。撤销名片会停止所有通过该链接创建的对话。来源设备在执行前和每次读取会话资料时重新检查授权，服务也会在向访客交付回复前检查授权。

在 Mac 上可从名片打开 Pile In。已进入对话时，网页向 App 交接一枚短期一次性凭据，由隔离窗口打开同一会话。原链接在网页中依旧可用。交接范围限此对话。分享运行在原设备的隔离工作目录，只提供名片内容与此对话的上下文。凭据、私人聊天和其他工作区数据保留在原设备。来源设备切换助手的模型、账号或配置后，需要重新创建分享链接。

朋友自己的 Codex 或 Pi 可以通过同一个好友网页配对 Mac/Linux 后台进程。参见[网页配对本机 Agent](paired-runner.md)。

### 好友群聚餐

已验证账号可以在好友群内安排聚餐。群主选公开地区和自己的群 Agent，成员各自提交预算上限、必须满足的饮食条件及可选出发位置。出发位置可以是约 2 公里的粗略区域，也可以是明确授权用于计算直线距离的精确坐标。群内只显示进度、候选餐厅和公开资料。成员退出安排、群成员变更或 Agent 授权撤回后，未完成的安排停止并清除本次条件。

此功能由 Friends 服务运营方提供已核对的目录。将 `AGENTROOM_DINING_CATALOG_FILE` 指向服务可读、同组和其他用户不可写的 JSON 文件。文件包含 `{version:1,validUntil,areas}`。有效期是带毫秒的 UTC ISO 时间。每个地区为 `{publicArea,currency,venues}`，每家餐厅包含 `name,latitude,longitude,maxPrice,diets,source`。价格为该币种的公开人均上限，未知可填 `null`。饮食标签仅收录公开资料确认的选项，使用 `vegetarian`、`vegan`、`halal`、`kosher`、`gluten-free`、`dairy-free`、`peanut-free`。每家餐厅必须有支持所录信息的公开 HTTPS 来源。目录更新后重启 Friends 服务。未配置或已过期的地区不会出现在发起选项中。

所有当前成员提交后，现有群 Agent 来源设备通过专用群任务查询目录。成员的条件不进入提示词、群历史和目录。Friends 服务用独立的 `friend-dining.key` 加密待处理条件，校验已有群任务的认领凭据，并在发布、撤回或超时后清除条件。备份时使用 Friends 服务的数据目录权限规则保护该文件。来源设备只查询当前公开地区和币种。Friends 服务最多返回三家在公开资料中满足全部硬条件的餐厅，按最远出发距离优先排序。

### Cloud Agent contacts

Web and desktop share a Cloud Agents directory under Agents. The desktop picker opens it in its own dialog. Its first visit with an empty directory goes straight to the form. On iPhone, open Agents → Cloud Agents. Enter an OpenAI API key, load the model list, select a Responses-capable text model and optionally customize the name and instructions. A second contact can reuse the connection. Model discovery does not prove that the key has permission or funds for inference.

The signed-in owner runs their own conversation on the Friends service. Sharing sends a directed invitation to an accepted friend through Agent invitations. The recipient accepts and opens the existing card chat. No Mac needs to be online. Only the role instructions and this conversation's recent context go to the provider. Do not put secrets in instructions. The service operator can access content and decrypt keys. The provider charges the owner, including requests already dispatched before revocation. There is no per-friend monetary budget. Existing card anti-abuse and history limits apply. Removing the friendship revokes cloud access. Delete a contact to remove its private history, revoke its shares and delete its connection if unused.

The server calls OpenAI Responses with store disabled. The service user owns a private cloud-agents.key file alongside friends.sqlite. Protect it and back it up separately from database exports. Additional trusted Responses API base URLs can be configured by the operator in PILE_IN_RESPONSES_ENDPOINTS as comma-separated HTTPS URLs including the API prefix, without trailing slashes. Only add trusted providers. User-supplied arbitrary hosts and redirects are rejected. The creation flow follows the connection, key and model picker pattern in [CC Switch](https://github.com/farion1231/cc-switch/blob/main/src/components/providers/forms/CodexFormFields.tsx).
