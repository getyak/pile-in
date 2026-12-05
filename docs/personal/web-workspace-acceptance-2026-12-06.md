# Pile In Web 工作区验收记录（2026-12-06）

2026-12-06，Windows 11 x64（PowerShell 5.1），本机 Chrome 与真实 Friends 服务。全部改动在本地分支 `codex/web-night-optimization` 上完成，没有推送远端。本文只记录本机实际取得的证据；合并、CI 与真实部署仍需另行读回，不能用本页代替。

## 计划逐项

| 目标 | 结果 | 依据 |
| --- | --- | --- |
| 01 基线与交接契约 | 已完成 | 依赖、类型检查、Web 构建与服务端套件可运行；三个可读状态约定写入 `docs/personal/web-workspace.md`；testid 契约写入 `docs/clients.md` |
| 02 Web 首屏与接入向导 | 已完成 | `dev/web-first-screen-acceptance.mjs` 的准备中、Matrix Web 源站、回访账号三个场景在 1440 / 1024 / 390 通过；新账号首屏为 `web-welcome`，Agent 页入口为「添加设备」，无设备账号显示 `runner-empty` |
| 03 首登进入官方群「来都来了」 | 未验证 | 本机没有 Matrix homeserver 与 HTTPS 双源站。Web 只显示 `web-welcome-group-status`（`data-status="preparing"`）或外链 `web-welcome-group-open`，其余三态未实现并已在文档写明 |
| 04 Linux / WSL 2 一条命令接入 | 未验证 | WSL 2 内没有 Node，安装命令被权限门禁拒绝。CI 用 `dev/agentroom-web-real-runner.sh wsl2 --ci` 覆盖；面板仍提供下载、`doctor` 与配对码流程 |
| 05 Mac App 连接并继续原会话 | 未验证 | 本机没有 Mac App 与签名环境 |
| 06 原生 Windows 接入 | 未开放 | 平台枚举不含 win32；Node ≥ 18.20 拒绝无 shell 启动 `.cmd`；`codexAuthSource` 在 win32 抛错。Web 侧如实标注「需要 WSL 2」，不提供无效入口 |
| 07 Web 对话与运行状态 | 已完成 | 待发消息去重、停止、刷新只执行一次与回执；`runner-status-note` 与 `runner-empty`；`dev/paired-runner-browser-acceptance.mjs` 七轮含执行机离线、浏览器断网与 `receipt.json`；新增登录失效验收 |
| 08 独立验收与发布判定 | 本页 | 见下 |

## 本机结果

| 范围 | 已观察到的结果 |
| --- | --- |
| 服务端套件 | 116 个文件 / 1159 通过 / 0 失败 / 78 跳过，全部 exit 0（含新增的 `friends-static.test.mjs`）。Windows 上按平台显式分支或跳过并写明原因，没有弱化 POSIX 权限位、访客 Codex 隔离与 Pi 会话所有权断言 |
| 浏览器验收 | 17 项在本机 Chrome 与真实服务上全部通过：首屏、登录失效、视图韧性、好友实时更新、好友请求、本机房间审批、受邀 Agent 恢复、受邀 Agent 去重、设备撤销、好友主对话、好友回复、好友已读、好友图片、账号草稿、待发消息、Agent 名片、配对运行器。头像改动后重跑一遍，本机房间审批出现过一次焦点时序失败，修复后单独连续 10 次通过 |
| 登录失效 | 另一台设备撤销当前浏览器会话后，工作区在 17–23 ms 内关闭，显示 `web-session-expired` 且不保留会话内容；带失效 Cookie 重载仍显示该说明；重新登录后按原 URL 恢复会话并保留未发送草稿；不返回该说明的旧服务由浏览器自己说明原因。三处变异验证：去掉撤销后的唤醒耗时 7519 ms；去掉状态存储的过期记忆或服务端的过期标记后，对应断言失败 |
| 焦点指示 | 会话搜索是工作区里唯一没有自身轮廓的控件，容器现在显示与输入框一致的焦点环；`dev/web-first-screen-acceptance.mjs` 对三个场景断言该焦点环，去掉焦点环后该断言失败 |
| 会话切换与收件箱 | 打开会话原本会重建整个会话列表（错误边界按路由重置），搜索词、筛选与焦点一并丢失，焦点落回 body。改为页面级边界按视图重置、会话级边界只包住阅读区之后，列表节点保持不变，关闭会话后搜索词仍在。首屏验收断言列表节点不变、搜索词保留、宽屏焦点留在所打开的行、窄屏焦点先进入阅读区并在返回时回到原行；把路由键放回外层边界或关闭焦点效果都会失败。宽屏与 390px 下好友、群聊、远程 Agent 三类会话实测一致。韧性验收另外断言会话脚本块失败时错误只出现在阅读区、列表仍可用，去掉会话级边界即失败；分块下载期间列表与焦点同样保持，只有阅读区显示「正在打开会话…」。窄屏直接打开深链时焦点同样进入阅读区；把初始选择当作已处理即失败 |
| 引导头像体积 | 新账号首屏的引导头像原本是 1024px 的 `agentstudio.png`（1,126,218 字节），实际只绘制 56px。改用 288px 变体（30,680 字节）后，新账号首屏冷加载从 1,448,171 字节降到 352,642 字节。首屏验收断言不超过 120 kB、自然宽度不超过 288px、绘制尺寸的 3 倍不超过自然宽度；改回原图即失败。未登录页不加载这张图（冷加载 94,414 字节） |
| 独立复核 | 另起一次只读复核通读 `4bac7cc..HEAD` 的前端与服务端改动。结论是没有高危功能缺陷；提出五项并已全部处理：引导头像体积、gzip 忽略 `q=0`、永久缓存的文件名判断过宽、窄屏深链没有把焦点移进阅读区、文档把预取说成覆盖全部会话分块。处理后各自的断言或测试都能在撤销改动时失败 |
| 审批结果焦点 | 提交结果后焦点由提交后的效果移到 `web-owned-approval-answer-status`，不再依赖单帧回调。改动前的一次回归里焦点没有落到结果上（27 次轮询均未聚焦），去掉该效果会复现同样的失败；修复后连续 10 次通过 |
| 内置人像体积 | 六张内置人像原为 1254px（2.1–2.4 MB），实际最大只绘制到 64px。改用 288px 变体（62–67 kB）后，list 视图冷加载从 2,635,781 字节降到 605,826 字节，构建产物里的头像从 13.4 MB 降到 395 kB。首屏验收断言单张不超过 120 kB、自然宽度不超过 288px、绘制尺寸的 3 倍不超过自然宽度；退回原图即失败 |
| 静态压缩 | 服务端对 HTML、JS、CSS 与 SVG 做 gzip 协商并带 `Vary: Accept-Encoding`，图片与字体保持原样；`/app` 引用的资源在线路上从 295,699 字节降到 94,414 字节。`apps/personal/server/friends-static.test.mjs` 覆盖协商、不声明时原样返回与图片不压缩；去掉压缩分支即失败。复核发现原先的子串匹配会把 `gzip;q=0` 当作支持，现在按权重解析；测试覆盖 `gzip;q=0` 与 `gzip;q=0.5`，改回子串匹配即失败 |
| 静态缓存 | `assets/` 下带内容哈希的文件名从 `public, max-age=86400` 改为 `public, max-age=31536000, immutable`；服务没有发送任何验证器，所以原先缓存过期后的回访要重新下载全部资源。真实构建的 52 个资源全部带八位哈希，只有八位内容哈希才给永久缓存，形似哈希的文件名（如 `people-anime-green-288.png`）仍保留一天缓存，页面始终 `no-store`。`friends-static.test.mjs` 覆盖带哈希、形似哈希、不带哈希与页面四种缓存头，去掉 `immutable` 即失败。同一浏览器配置下回访的静态资源传输为 0 字节（22 个资源全部命中缓存）；24 小时后的差别来自 `immutable` 免去重新下载，本机没有模拟缓存过期 |
| 会话分块预取 | 打开第一个会话原本要下载 6 个 JS 与 3 个 CSS 分块；收件箱空闲时预取后，限速 1.5 Mbps / 120 ms 下首次打开从约 2100 ms 降到 481 ms。首屏验收断言四个会话分块已就绪且打开好友会话不再下载新资源，去掉预取即失败；韧性验收改为拒绝不会被预取的 Agent 聊天分块。复核后把预取限定在有好友或群聊会话的账号：新账号首屏不再下载 Friends、Markdown 与 ChatMessage 三个分块，冷加载从 352,642 字节降到 210,368 字节；首屏验收断言新账号不下载这些分块，去掉门槛即失败。省流量模式仍不预取，打开会话时按需下载 |
| 缩放与窄屏 | 另在 720、640、320px 三个视口复查 10 个视图，共 30 个组合：无横向溢出、无元素越界、无对比度不足、无未命名控件、无未标注输入、无缺失 alt、0 页面错误 |
| 控制台 | 9 个视图（含登录页）在冷加载后 2.5 秒内没有任何控制台警告或错误，也没有页面错误 |
| 离线 | 使用中断网后工作区保持可用，远程 Agent 与本机 Agent 面板各自显示可读错误与重试，0 页面错误；离线时重载由浏览器自身提示（没有离线缓存），恢复网络后重载即回到工作区 |
| 失效深链 | 指向已不存在的群聊或运行器的深链原先显示各面板自己的输入错误，现在与好友、Agent 一致显示 `web-conversation-unavailable` 与「返回会话列表」；运行器目录读取中或读取失败时保持面板原状。首屏验收覆盖好友、群聊、运行器三种失效深链，去掉判断即失败；有效群深链仍能打开 |
| 冷启动关键路径 | 同一限速下从打开到工作区可见约 1.65 s：入口资源约 0.8 s，账号读取约 0.14 s，工作区分块与它共享的图标分块（53 kB gzip）约 0.6 s。提前预取工作区分块只快约 115 ms，且会让未登录访客多下载约 83 kB，因此没有采纳 |
| 响应式与可访问性 | 10 个视图 × 3 个视口，浅色与深色各一次，共 60 个组合，0 问题：无横向溢出、无对比度不足、无未命名控件、无未标注输入、无缺失 alt、0 未测量节点、0 页面错误 |
| 动效 | 正常与「减少动态」两种偏好下，8 个视图与登录页都没有运行中的动画；唯一的声明过渡是输入框聚焦，在「减少动态」下关闭 |
| 极端内容 | 400 字符无空格 token、300 字符链接、160 个连续汉字与 80 字符名称，在 6 个视图 × 3 个视口共 18 个组合中没有横向溢出，也没有可横向滚动的容器，0 页面错误 |
| 此前通过的验收 | 今晚改动后补跑：`roo-chat`、`group-avatar`、`agentroom`、`roomie`、`roomie-context`、`friend-agent-roster`、`discovery-browser-eval`、`playrooms` 与 `integrated-groups` 全部通过。`owned-agent-directory-browser` 此前在本机失败：独立浏览器上下文读取已归档的工作区会话时源端返回 503 `owned_workspace_offline`；把前端源码回退到今晚改动前的提交后失败点完全一致（脚本第 531 行），因此不是今晚改动引起的。会话切换改动后重跑 16 项浏览器验收全部通过，其中该脚本这一次也通过，说明它与时序或环境有关，仍需在 CI 复核 |
| 发布门禁 | `/downloads/pile-in-runner` 105,687 字节，sha256 `a836d7a91edb84fae3cb941d4a48fff0ed894111588a15bf04900a7830937be6` 与发布的校验和一致；`dev/check-friends-release.mjs` 对真实 Friends 库接受当前运行时 |

## 五个优先场景

| 场景 | 结果 | 依据 |
| --- | --- | --- |
| 受邀用户深链恢复 | 已验证 | `dev/web-received-agent-resume-acceptance.mjs` 与首屏验收中的 `?agent=` 深链刷新恢复 |
| 同账号两端并发入群与退群重登 | 未验证 | 需要 Matrix homeserver；本机没有 |
| 授权码重放与设备撤销 | 已验证 | `paired-runner.test.mjs` 覆盖单次使用、过期、目标不匹配与撤销；`web-device-revocation.test.mjs` 与新的登录失效验收覆盖浏览器会话撤销 |
| 原生 Windows 取消后残留子进程 | 部分验证 | `local-agents.mjs` 在 win32 用 `taskkill /T /F`，本机用独立脚本验证进程树被清理；原生 Windows 运行器尚未开放，产品路径本身未证明 |
| 提交回执丢失后刷新只执行一次 | 已验证 | `personal-pending-send-acceptance.mjs` 与配对运行器验收的第四轮 |

## 未被证明的范围

- 计划 03、04、05、06 的真实环境：Matrix homeserver、WSL 2 真机、Mac App、原生 Windows 运行器。
- `server/` 的 Go 测试没有运行，本机没有 Go。
- 浏览器验收使用本机已安装的 Chrome；Playwright 自带 Chromium 下载失败（ECONNRESET）。
- 四个验收脚本在本机无法运行，原因是夹具或主机限制而非产品缺陷：`messenger-acceptance`、`group-im-acceptance`、`agent-onboarding-acceptance`、`live-conversation-acceptance`（合成 CLI 是 `#!node` shebang 文件）；`contact-context-acceptance`（`pi-isolation.mjs` 用 POSIX 权限位校验私有配置）。
- 需要 Electron 或 macOS 的脚本：`unread-chat`、`composer-details`、`ui-craft`、`conversation-unread-desktop-web`、`personal-notification`、`artifact-coauthoring`、`grok-avatar`；需要 Synapse 的脚本：`federated-im`、`federation-outage`、`matrix-existing-device`、`matrix-web-browser`。
- 桌面应用为 macOS 专属，其 51 个 Windows vitest 失败没有修。
- 冷启动与首次打开的延迟只在本机回环和模拟的 1.5 Mbps / 120 ms 链路上测过，没有真实弱网或低端设备验证。省流量模式已在本机验证：预取不触发，打开会话时按需下载且无页面错误；离线时不预取这一分支没有单独验收。
- 没有真实邮件送达、没有公网部署、没有签名与公证；证据中不含消息正文与凭据。
