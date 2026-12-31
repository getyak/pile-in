# Pile In：重新引导与独立测试模式

GET-493 · 2026-11-11

打开「设置 → 测试与引导」：

1. **重新查看引导**：打开「Scout」的会话，查看本机环境、添加伙伴、连接账号或准备角色，也可以重新设置显示名称。保留当前聊天、联系人、记忆和连接。
2. **进入测试模式**：确认后应用重新打开，使用独立空白资料。左下角持续显示「测试模式 · 独立资料」。也可从源码运行 `pnpm dev:desktop:test`。
3. **清空测试资料并重新引导**：只在测试模式显示。确认后打开全新的测试身份，欢迎页重新出现；原来的测试资料保留在旧 profile，供需要时恢复，不自动删除。
4. **返回我的工作区**：重新打开原工作区，恢复其聊天、资料、应用登录与草稿。

新工作区直接打开「Scout」的会话，使用项目图标作头像，从本机已安装、支持执行、已配置登录且模型配置有效的助手中选择后端。没有可用后端也能使用引导卡。进入时不会调用模型；后续不会因登录失败静默更换提供商。引导卡可填写显示名称，也可以留空继续。已有资料的工作区不会被强制插入首次引导。角色建议使用既有实际连接测试和建议预览，点击采用后才创建联系人；连接入口打开现有账号、工具和其他设备设置。

## 隔离与执行边界

测试 profile 位于正常 Electron profile 下的 `agentroom-test-profiles/<opaque-id>`。SQLite、应用保存的凭据、原生服务文件、Chromium cookie/partition、localStorage 和草稿都使用这一独立目录。测试模式忽略 `AGENTSTUDIO_PERSONAL_DATA_DIR` / `AGENTROOM_PERSONAL_DATA_DIR`，避免把测试重置指向原有资料。

本机 Codex、Claude Code、Pi 等 CLI 的登录及配置仍然共用。这些账号不会被重置；在测试模式执行真实任务仍使用现有账号、权限和额度。测试模式是应用资料隔离，不是 CLI 权限沙箱，也不是合成模型模式。

应用仅允许可信个人页面请求固定的进入、重置、返回操作，IPC 不接受目录或账号参数，辅助 Web 没有原生重置能力。确认后，自有后台先停止自动调度、拒绝新写入并等待已接受的请求结束，再核对运行、待审批、未知结果和停止未确认状态。原生服务的待核查结果及未结束登录也阻止切换。只有确认自有 utility 已退出才安排一次重新打开；失败时留在原工作区并显示原因。

进入或重置会生成新的 profile ID。关闭应用后，普通启动回到原工作区；开发命令 `pnpm dev:desktop:test` 默认继续固定的 `default` 测试 profile。应用内重新打开保留当前 profile，返回普通工作区的参数优先于继承的 `AGENTROOM_TEST_MODE=1`。测试模式固定使用个人 IM，不启动 Matrix 服务。

## 改名兼容

产品窗口、欢迎页、系统菜单、About、通知和本地安装包显示 Pile In。仓库地址、`@agentstudio/*` 包名、现有协议路径、IPC/preload、bundle ID 和资料键名保持兼容。

正常资料继续使用 `~/Library/Application Support/AgentStudio`，Electron 内部应用名仍是 AgentStudio。[Electron 45.2.1 源码](https://github.com/electron/electron/blob/v45.2.1/shell/browser/electron_browser_main_parts.cc#L615-L657) 用内部名称选择 macOS safeStorage 的钥匙串项；保留它避免已有登录密文因显示品牌变化而无法读取。`AGENTROOM_USER_DATA_DIR` 和 `AGENTROOM_PERSONAL_DATA_DIR` 是新的显式覆盖名，旧覆盖名仍可使用。

## 验收入口

按[三端 IM 体验用例](im-journeys.md)选择场景。记录用户能看到的第一条消息、可操作时间和对端结果，区分客户端恢复与服务器确认。

### 本地优先收件箱与离线恢复

构建 personal 后，用隔离的临时 Friends 服务、临时数据目录和 Chrome 运行：

```sh
pnpm build:personal
AGENTROOM_EVIDENCE_DIR=/tmp/pile-in-evidence \
AGENTROOM_FRIENDS_STATIC_DIR="$PWD/apps/personal/dist" \
AGENTROOM_PERSONAL_STATIC_DIR="$PWD/apps/personal/dist" \
node dev/local-first-inbox-acceptance.mjs
```

在上面的命令末尾加 `--measure-restores`，先重复 20 次阻塞启动请求和 Friends 读取的重载，再继续原有验收。`AGENTROOM_EVIDENCE_DIR/local-timing.json` 只记录耗时和计数。以浏览器本次导航为零点，在动画帧上检查两条置顶行的中心可命中、目标正文可见、输入框可用且草稿匹配。三者必须同帧可用，输入框解除只读后才计时。记录 P50、P95、最大值和任一项就绪后又消失的重载次数。检查持续到本次恢复断言完成，统计已读时同时观察本地入队和发往 Friends 的请求。超时会使该轮失败，未完成的轮次不计入成功样本。iPhone 需要独立计时。

保持相同的构建和环境变量，用 `node dev/web-chat-journeys-acceptance.mjs` 验证 Web 正常服务下的切换、跨页和权限。每个场景使用独立的临时 Friends 服务，各账号有独立的浏览器会话。读旧消息时记录新消息对应的已读请求，只有正文可见时才能提交一次。追加 `--long` 可连续补页至 304 条消息。准备长历史时会遵守本地服务的 `Retry-After` 并沿用原请求，预留至少一分钟。

脚本通过产品界面注册并登录合成账号，覆盖：watch 实时新增会话、离线重开恢复列表/置顶顺序/归档/手动未读/已选聊天/历史/草稿且不发送已读、无闪烁帧检查、第二次离线重开保留取消置顶与草稿编辑、断网通过输入框发送好友消息及 origin 归属与离线重开保留、重连收敛不重复行（界面与服务端消息各一条）、离线连续两次下移同一置顶会话按队列顺序渲染并在重载与重连后与服务端 pinOrder 一致、离线标已读清除收件箱未读与导航未读徽标且重载保持、离线标未读恢复手动标记与导航徽标、重连后服务端收件箱未读与读状态对齐且无残留意图、watch 活跃延迟、10.5 秒空闲请求计数、404 watch 回退定时刷新、坏旧版 bootstrap 本地缓存回退、切换账号后重置旧账号选中会话与草稿。渲染端替身场景另见 `dev/owned-workspace-inbox-acceptance.mjs`、`dev/personal-pending-send-acceptance.mjs`、`dev/conversations-more-progress-acceptance.mjs` 与 `dev/desktop-directory-acceptance.mjs`。

单元测试：

```sh
node --experimental-strip-types --test dev/owned-workspace-outbox.test.mjs dev/local-first-client.test.mjs dev/friends-account-watch.test.mjs dev/restored-view.test.mjs dev/conversation-pages.test.mjs
node --test apps/personal/server/local-first-store.test.mjs apps/personal/server/friends-account-state.test.mjs apps/personal/server/friends-read-position.test.mjs apps/personal/server/local-draft-store.test.mjs apps/personal/server/account-draft-state.test.mjs apps/personal/server/owned-workspace-send-history.test.mjs apps/personal/server/chat-outbox.test.mjs
```

### 不打扰日常桌面的自动验收

优先运行各脚本的浏览器验收。原生入口统一使用 `dev/desktop-test-env.mjs` 的 `launchDesktopTest`，禁止直接调用 `_electron.launch` 绕过版本与互斥检查。默认保持窗口隐藏、不可获得系统焦点，不显示 Dock 图标；页面输入、切页和 renderer 截图仍然执行。自动化窗口标题固定为「Pile In · 自动化验收 · 提交前八位」，不与应用内人工使用的测试模式混淆。普通启动行为保持不变。

构建后，启动器读取实际目标内的 `out/main/build-info.json`，默认核对当前 checkout 的完整提交（含 dirty 标识）及未提交内容指纹。过期产物、缺少后台自动化支持的旧包会在启动前被拒绝；只修改版本号或设置 `PERSONAL_BUILD_REF` 不能通过检查。明确需要验证一个特定发布包时，可传 `AGENTROOM_EXPECTED_BUILD_REF=<40位完整clean提交>`；它必须与该包及主进程内嵌提交一致，不能用显式 dirty ref 跳过内容检查。这是指定验收对象，不代表它等于最新远端主分支。判断“最新”前须先 fetch，再比较 `origin/main`。

所有入口共用 `~/.local/state/agentroom-automation/desktop.lock`，已有原生验收时后续入口退出，不同时操纵桌面。窗口关闭、启动失败或脚本正常退出会释放锁；异常强制终止留下锁时，先确认锁内 PID 已不存在，再精确移除该锁文件。

只有确需系统窗口截图、真实窗口焦点或 Dock 行为的验收，才显式传 `AGENTROOM_AUTOMATION_VISIBLE=1`。此模式仍使用隔离资料和互斥锁，可能切换桌面焦点，须与正在使用电脑的人协调；不能把隐藏 renderer 截图称为 macOS 窗口验收。隐藏模式的真实 Electron 验证：

```sh
pnpm --filter @agentstudio/desktop build
node dev/native-automation-acceptance.mjs
```

运行 `dev/friends-reply-browser-acceptance.mjs` 验证私信和群聊连发。脚本暂缓第一条请求，检查点击与键盘发送后的输入焦点、待发气泡高度、下一条草稿和对端记录。群聊测试还会模拟服务要求等待和断网，在恢复连接后核对原消息 ID 和唯一送达记录。将 `AGENTROOM_EVIDENCE_DIR` 指向隔离目录。按钮审计只衡量控件表现，消息是否送达需另查对端记录。

检查双会话草稿和群聊邀请时，先完成上面的桌面构建，再依次运行下面两项验收。草稿脚本的 `--synthetic` 使用独立的模拟 Codex，省略该参数会使用本机配置的真实 Codex。群聊脚本默认使用模拟助手和本机访客链接，会短暂使用系统剪贴板。两项测试都通过正常的联系人添加流程，覆盖助手回复检查和单次发送。模型服务和原生会话续接需要单独验证。

```sh
export AGENTROOM_EVIDENCE_DIR="$(mktemp -d)"
AGENTROOM_NATIVE_ROOT="$PWD/apps/desktop" node dev/account-drafts-native-acceptance.mjs --synthetic
node dev/integrated-groups-native-acceptance.mjs
```

在两个隔离的 Synapse 服务之间验收已加密的私聊时，设置 `AGENTROOM_EVAL_INLINE_HISTORY=1` 后运行 `node dev/federated-im-acceptance.mjs`。重启收端，向上翻到更早消息入口，点开后检查首个可见消息的位置和输入框草稿，再验证回到最新。保留正常的消息加密、身份检查和原生自动化锁。

验证真实回复时，Mac 草稿脚本通过 `AGENTROOM_OWNED_WORKSPACE_REAL_MODEL` 指定模型，iPhone 的独立服务通过 `AGENTROOM_IOS_REAL_MODEL` 指定。两者在添加本机联系人之前就选择目标模型，注册检查和对话必须使用同一模型。核对收到的回复和原会话，注册成功本身不计作送达。

桌面未读回归用 `AGENTROOM_UNREAD_EVIDENCE_DIR` 指向独立目录后运行 `node dev/unread-chat-acceptance.mjs`。总数包含引导消息。上翻时到达的新回复必须排在末尾，仍在视口外并保留未读。点新消息提示后，核对原消息进入视口和已读回执。跨服务器验收使用 `dev/federated-im-acceptance.mjs`，在提交后中断回执时核对恢复卡、原请求、引用目标和收端唯一消息。重开后若表情目标在最近消息窗口外，从会话历史定位原文再操作。

使用打包目标时传 `AGENTSTUDIO_PACKAGED_APP=/绝对路径/AgentRoom.app`，入口直接启动该文件，不用应用名或 Bundle ID 查找。恢复副本保存为 `.bundle` 或归档，不保留可被 LaunchServices 发现的 `.app` 副本；替换前保留原资料和恢复引用，不能删除唯一证据。

依据：[Electron BrowserWindow 的 show、focus 与后台渲染行为](https://www.electronjs.org/docs/latest/api/browser-window)。

构建 personal 与 desktop 后：

```sh
node dev/agentroom-acceptance.mjs
node dev/agentroom-acceptance.mjs --native
```

使用独立合成身份，不登录或重置真实账号。原生验收实际关闭并逐轮启动应用；只截取 `app.relaunch` 的启动参数，随后以这些参数启动下一轮，避免产生无人管理的测试进程。检查首次引导持久化、重新查看、数据/cookie/localStorage 隔离、全新测试身份及原工作区恢复。证据和实际覆盖范围另存验收记录。

## 请求型按钮的进度反馈

构建 personal 后运行 `AGENTROOM_PERSONAL_STATIC_DIR=<构建目录> node dev/refresh-progress-acceptance.mjs`。脚本确认插件目录、MCP 权限和好友重试按钮初始可用，只挂起点击后的请求。它检查请求期间的 `aria-busy` 和禁用状态，释放请求后再确认进度已清除、按钮已恢复。

`AGENTROOM_PERSONAL_STATIC_DIR=<构建目录> node dev/friends-retry-acceptance.mjs` 打开 `/web.html` 并挂起 `/api/friends` 读取。测试时钟前进 900 毫秒后，仍须报告忙碌。此时重复点击、Enter 或空格均不得发起第二个请求。请求结束后按钮恢复可用并保留键盘焦点。

`AGENTROOM_FRIENDS_STATIC_DIR=<构建目录> node dev/contact-shared-retry-acceptance.mjs` 用两个合成账号建立好友关系并共享 Agent。挂起档案中的共享列表读取，快进 3 秒后验证 `friends-profile-shared-retry` 仍有忙碌提示，重复点击和按键均不重发请求。只有重试按钮仍有焦点时，成功后才转交到标题。移到其他控件或主动取消焦点时不转交。再模拟不可取消的旧读取，核对新请求可重试，旧读取不能继续翻页。

`AGENTROOM_PERSONAL_STATIC_DIR=<构建目录> node dev/friends-refresh-progress-acceptance.mjs` 用本地好友服务登录合成身份并打开 `/app`，挂起个人资料卡上 `friends-refresh` 触发的 `/api/friends` 读取。它检查读取期间按钮保持可见并声明 `aria-busy` 与 `aria-disabled`，测试时钟前进 900 毫秒后仍报告忙碌；挂起期间再次点击、聚焦后按 Enter 与空格都不发起第二个账号读取请求；释放后进度清除、按钮恢复可用且保留键盘焦点，并可再次发起读取。在 `/friends` 再模拟恢复可见时的新读取和跨标签页换号，用第二个合成账号的响应检查旧读取不能锁住或解锁新账号。共享 Agent 面板的同一按钮只在桌面窗口出现，不在浏览器验收范围内。

`AGENTROOM_FRIENDS_STATIC_DIR=<构建目录> node dev/web-retry-progress-acceptance.mjs` 在本地好友服务用合成账号挂起目录和邀请读取。测试时钟推进 3 秒后，`web-agent-catalog-refresh` 和 `received-agent-retry` 仍应报告 `aria-busy` 和 `aria-disabled`。重复点击、回车或空格不会重发请求。聊天页等待远程和本机运行端两个目录均返回才结束重试。邀请成功后，仅在焦点仍停留于重试按钮时交给标题 `received-agent-heading`。

`AGENTROOM_FRIENDS_STATIC_DIR=<构建目录> AGENTROOM_EVIDENCE_DIR=<隔离产物目录> node dev/web-chat-retry-progress-acceptance.mjs` 用合成账号登录本地好友服务，并拦截 `/api/web-agents` 的聊天与搜索读取以及自有工作区会话的 `owned-workspace-submit` 读取。它检查 `web-agent-history-retry`、`web-agent-search-retry` 和 `web-owned-chat-retry` 在读取挂起期间保持挂载并报告 `aria-busy` 与 `aria-disabled`（测试时钟推进 13 秒后仍须忙碌，超过读取轮询间隔的固定计时器会因此失败），重复点击、Enter 或空格都不会发起第二个读取，释放后进度清除、按钮仍可用且保留焦点；读取再次失败时错误与按钮保留并可再次重试，最终成功时按钮与错误消失，自有工作区显示恢复的会话消息。搜索重试另经 250 毫秒防抖后发起读取。历史读取经 `ConversationPages` 按 key 去重，在途读取会被复用，所以历史段的重复激活断言证明的是「不会发出第二个网络读取」；同步守卫本身由读取不去重的搜索段与自有工作区段证明。另核对成功后焦点归属和用户主动移焦、第三页出错后的原游标，以及访问被拒绝后晚到的搜索、历史和导出分页。恢复访问并重新导出后，浏览器只收到一次下载。

`AGENTROOM_PERSONAL_STATIC_DIR=<构建目录> node dev/contact-label-retry-acceptance.mjs` 打开联系人页的标签筛选面板并让 `/api/contact-labels` 读取失败，只挂起重试后的读取。它检查 `contact-label-retry` 在请求期间的 `aria-busy` 与 `aria-disabled`（挂起期间把测试时钟推进 900 毫秒后仍须忙碌，固定计时器会因此失败）、重复点击、Enter 或空格均不发起第二个读取、读取期间收到窗口聚焦与联网事件只追加一次读取、切出联系人页再返回时仍保留重试状态。旧读取成功、补读失败时应保留焦点，最终读取成功后提示消失。重命名成功后，先前读取的失败回执不能再显示错误。

`AGENTROOM_EVIDENCE_DIR=<隔离产物目录> node dev/playrooms-progress-acceptance.mjs` 针对旧版房主 `Playrooms` 面板的 `play-open-<roomId>`、`play-network-stop`、`play-close-room`、`play-reconcile-<jobId>`、`play-remove-<participantId>` 与 `play-back` 验证请求进度。当前房主入口已经由 `GroupCollaboration` 接管，脚本用临时 Vite 夹具挂载 `Playrooms.tsx`，经真实个人服务提供静态页面并拦截房间接口。挂起期间按钮保持挂载并声明 `aria-busy` 与 `aria-disabled`；测试时钟推进 13000 毫秒后仍须忙碌；再次点击、聚焦后按 Enter 与空格都不发起第二个请求；释放后进度清除、按钮仍可用且保留键盘焦点，失败时保留错误与按钮并可直接重试。`play-reconcile-<jobId>` 还会自动接受确认对话框，并确认挂起期间重复激活不会再次弹窗。

`AGENTROOM_PERSONAL_STATIC_DIR=<构建目录> AGENTROOM_EVIDENCE_DIR=<隔离产物目录> node dev/workspace-feedback-acceptance.mjs` 用合成桌面桥和回环工作区检查同步提示、凭据恢复、桌面通信拒绝、超时、重连时的并发刷新、长错误、窄窗口、深色模式与草稿。320 像素宽时，跳转链接在聚焦前完全隐藏，按 Tab 后出现在重连提示下方。真实钥匙串解锁仍须在对应 Mac 上验证。

构建桌面端后用 `AGENTSTUDIO_DESKTOP_EVIDENCE_DIR=<隔离产物目录> node dev/personal-restore-startup.mjs` 验证原生退出流程。隐藏窗口中检查退出时立即调用隐藏操作，后台连接清理仍须正常完成。

`AGENTROOM_PERSONAL_STATIC_DIR=<构建目录> node dev/messenger-retry-progress-acceptance.mjs` 用本地好友服务登录合成身份，并让浏览器桥替身转发请求、挂起账号读取与补充撤回。它检查账号重试期间的 `aria-busy`、`aria-disabled` 与「正在同步」提示、再次激活不发起第二个请求、失败后恢复可重试、成功后提示消失；以及撤回期间同样的进度与去重、运行条目改用「正在取回」文案而其余条目全部不可用、成功恢复草稿且控件消失时将焦点移到 `im-message-input`。等待期间主动转到 `im-search` 时保留搜索焦点。还会延迟发送和撤回回执，切换会话并编辑两份草稿，确认回执不会覆盖新内容。模拟撤回已提交但响应丢失时，通过原会话的 `im-append-restore` 复用请求编号恢复消息。群聊连接重试（`im-group-retry`）只在桌面端的社区房间里出现，另由 `dev/group-connection-retry-acceptance.mjs` 覆盖。

`AGENTROOM_PERSONAL_STATIC_DIR=<构建目录> node dev/group-connection-retry-acceptance.mjs` 在渲染端放置桌面桥替身，答复好友账号与房间状态，并挂起房间状态读取。它检查官方群那一行 `im-group-connection` 的 `data-state`：空闲时为 `idle`，按下 `im-group-retry` 后变为 `busy`，按钮同时声明 `aria-busy` 与 `aria-disabled` 并出现 `im-group-retry-progress`；等待期间再按一次既不发起第二次房间状态请求也不发起第二次账号读取；请求结束后回到 `idle`。房间状态读取失败时该行变为 `failed` 并显示失败提示，而且失败一直保持到下一次按下，不会被共用的待完成动作在片刻后自动清除。同时核对切换会话后返回时的去重、账号切换、单侧读取失败、服务端返回离线、托管连接跨账号隔离、连接失败与再次重试。

`AGENTROOM_FRIENDS_STATIC_DIR=<构建目录> node dev/feedback-retry-acceptance.mjs` 在本地好友服务用合成账号打开官方反馈小助手，并把 `feedback-view` 读取换成 409，让 `feedback-refresh` 出现。它只挂起重试后的读取，检查按钮在读取期间声明 `aria-busy` 与 `aria-disabled`、重复点击、Enter 或空格都不发起第二次读取；读取成功后控件随错误一起离开，焦点交给刷新后会话里最新的一条消息；等待期间焦点已移到 `web-agent-search-toggle` 的用户保留自己的焦点；读取再次失败时控件、错误与焦点都留在原处。同时检查空会话恢复时焦点落在输入框，账号更新触发后台恢复时焦点交给最新消息。脚本只用本地模拟服务，不调用模型或写入 GitHub。

`AGENTROOM_FRIENDS_STATIC_DIR=<构建目录> node dev/conversations-more-progress-acceptance.mjs` 在本地好友服务用合成账号打开 Web 会话列表，并把共享会话与自有工作区的下一页读取换成可控响应。它只挂起点击后的分页读取，检查 `web-shared-conversations-more` 与 `web-owned-conversations-more` 在读取期间声明 `aria-busy` 与 `aria-disabled` 且保持挂载，重复点击、Enter 或空格都不发起第二次分页读取，释放后进度清除；分页读取失败时按钮恢复可用、已加载的行保留并显示 `web-shared-conversations-error`，重试两类列表的失败页时逐页核对游标、行数和读取次数。另覆盖读完末页后的版本刷新失败、末页按钮消失时的键盘焦点，以及用户已主动离开按钮的情况。脚本不调用任何模型，也不写 GitHub。

`AGENTROOM_PERSONAL_STATIC_DIR=<构建目录> node dev/group-collab-progress-acceptance.mjs` 打开群协作面板，并挂起 `group-publish` 与 `group-rules-save` 的请求。测试时钟前进 13 秒后按钮仍报告 `aria-busy` 与 `aria-disabled`；同一任务内重复激活、再次点击、Enter 或空格都不会发起第二个请求。释放后进度清除并保留键盘焦点。发布失败后错误与按钮保留，重试可成功发布；发布成功时检查本机预览按钮接收焦点。保存规则成功后同一按钮仍保持焦点，提交期间继续编辑的值保留至下次保存，失败后可再次重试并读回实际值。

`AGENTROOM_PERSONAL_STATIC_DIR=<构建目录> node dev/artifact-file-actions-acceptance.mjs` 用合成文档作品打开作品工作区，并在渲染端放置桌面桥替身（`request` 转发到本地服务，`artifactAction` 返回可控的 Promise）。它检查导出期间菜单保持打开、运行项 `aria-busy`、另一项 `aria-disabled`、`artifact-file-action-status` 报告进度，以及再次激活、激活另一项、Esc 和菜单外点击既不发起第二个动作也不关闭菜单。运行项保持自己的墨色、不可用项不显示悬停底色，进度节点常驻且空闲时没有文字。动作结束后菜单关闭。如果焦点仍在菜单中，焦点回到触发按钮。如果用户已切换到其他标签或在菜单外按过，保留用户选择的焦点。导出显示目标路径，取消后不显示成功提示，失败时显示错误。Finder 回执仅确认已发出显示本地文件夹的请求。浏览器检查动作类型、作品和版本参数。`apps/desktop/test/artifact-files.node.test.ts` 单独测试文件操作函数，以上检查均未启动 Electron IPC 或真实 Finder。

`apps/personal/src/use-pending-action.ts` 让好友重试、标签重试、计划、Agent 工具、Roomie 和 Web 设置在请求期间保留键盘焦点，并阻止重复触发。计划变更通知会让未完成的旧读取失效，连续通知只追加一次读取。`dev/refresh-progress-acceptance.mjs` 同时检查这个场景。

`AGENTROOM_PERSONAL_STATIC_DIR=<构建目录> node dev/web-settings-reload-acceptance.mjs` 检查重载按钮的忙碌提示与焦点，模拟保存冲突并挂起重载，验证期间不能继续编辑或提交表单。

## 最小命中面积

`AGENTROOM_PERSONAL_STATIC_DIR=<构建目录> node dev/hit-area-followup-acceptance.mjs` 检查计划中心搜索框 `im-plan-search`、审批来源的原会话链接 `im-approval-source-chat` 和复用授权的折叠标题 `personal-decision-reuse-summary`。三者的可点击区域宽高都应至少为 24 CSS 像素。折叠标题保留列表标记，展开只显示复用选项，不触发批准。

`AGENTROOM_PERSONAL_STATIC_DIR=<构建目录> node dev/settings-hit-area-acceptance.mjs` 检查设置里的语言选择框 `personal-language-select` 与允许静音开关 `im-allow-silence`：按审计的口径（输入控件连同它的标签）量到的可点击高度都至少 24 CSS 像素，复选框本身至少 16 像素。开关的尺寸规则写在共用的 `im-silence-toggle` 类上，所以通知设置里的 `personal-notification-enabled`、`personal-notification-show-name`、`personal-notification-device-preview` 三个复选框随之得到同样的 16 像素与 24 像素行高；那个面板只在桌面应用里出现，本脚本不覆盖它。

## 发现、连接和聊天工具

`AGENTROOM_PERSONAL_STATIC_DIR=<构建目录> node dev/connections-jump-current-acceptance.mjs` 检查连接与设置里的跳转导航：跳转后指向该分区的按钮声明 `aria-current="location"` 并保持到下一次跳转，焦点落到目标标题，到达提示只持续片刻；同一个跳转在提示期间再按一次仍声明当前态而不改变界面，并且重新开始到达提示的计时。导航按钮的当前态带内描边，与文字链接的当前态不是同一个样式。粘性导航不得遮住面板滚动到可见位置的内容，去掉滚动留白后该控件会落到导航下面。留白按实测导航高度记在目标元素自身的滚动边距上，所以聚焦粘性导航按钮本身不会带动面板。 另在 1440 像素、320 像素放大字号、恢复宽屏三个状态测量导航底边和控件顶边，确认换行后仍可命中。 测试时钟核对再次点击会重置高亮时间。合成登录失败提示从面板下方回滚后，标题和关闭入口仍需在固定导航下方。

构建 personal 后运行 `AGENTROOM_EVIDENCE_DIR=<隔离产物目录> node dev/discovery-browser-eval.mjs`。如果前端构建使用外置输出目录，再设 `AGENTROOM_DISCOVERY_STATIC_DIR=<构建目录>`。Eval 用隔离工作区与回环服务验证本机一键进聊、中英文能力搜索、只读预览与确认、A2A 重复连接复用和显式发送回包、MCP 当前聊天权限与草稿、设备凭据与列表变化、390px 暗色布局及事件流关闭。输出包含各项断言、截图和调用计数。GitHub CI 运行同一份脚本。

构建 desktop 后可运行 `AGENTROOM_EVIDENCE_DIR=<隔离产物目录> node dev/discovery-native-acceptance.mjs`。它通过统一的隐藏窗口启动器验收实际桌面预载、后台服务、连接预览和会话打开，使用合成 Agent 名片。公开目录的连通性和任务交付分别记录，线上收费服务以用户确认后的试用为准。

同样方式可运行 `AGENTROOM_EVIDENCE_DIR=<隔离产物目录> node dev/oauth-native-acceptance.mjs`。它用合成的授权服务器与 MCP 服务，在隐藏窗口里验收需要浏览器授权的远程 MCP：服务目录的授权/令牌/公开三种动作、发现与动态注册、PKCE 与回环回调、等待期间面板持续核对进度、取消不留连接、移除时远端撤销一次。它不连接任何真实账号。

## 项目、组队与访客回归

`ROOMIE_EVIDENCE_DIR=<隔离产物目录> node dev/roomie-acceptance.mjs` 验证 Scout 的项目目录、资料链接、真实连接挑战、角色与群建议的明确采用、配置监测和重载恢复；原生加 `--native`，仍走统一隐藏窗口启动器。Scout 使用普通联系人行和默认置顶的会话。对话内的「整理项目与组队」打开扩展配置，消息框只有一个。发送目标后点击 `roomie-prepare` 才准备建议。`ROOMIE_EVIDENCE_DIR=<隔离产物目录> node dev/roo-chat-acceptance.mjs --real` 验证真实 CLI 自动选择、两轮记号回忆和旧草稿迁移；加 `--native` 验证隐藏 Electron，使用 `AGENTSTUDIO_PACKAGED_APP` 可指定已安装包。Gemini ACP 的确定性子进程回归不等同于真实 Google 账号模型验收。

`AGENTROOM_EVIDENCE_DIR=<隔离产物目录> node dev/integrated-groups-acceptance.mjs` 使用合成助手、独立访客会话验证邀请公开确认、私有历史不外泄、消息与群作品同步、失败草稿及移除失效。单元回归另外覆盖项目/群作品来源撤回、转公开后的旧审批失效，以及公开群没有私人 MCP 或聊天工具权限。

## 按钮审计

运行 `node dev/icon-tooltip-contract.mjs --strict` 检查个人工作区和桌面端使用 `im-icon`、`icon-button` 或 `web-icon-button` 的按钮。检查范围是 TSX 中可静态解析的类名和显式标题属性。桌面更新按钮已有独立的 `im-update-tooltip`，保留其悬停和聚焦提示。构建个人工作区后，运行 `AGENTROOM_EVIDENCE_DIR=<隔离产物目录> node dev/icon-tooltip-acceptance.mjs`，核对弹窗关闭和本地目录刷新按钮的悬停提示与读屏名称一致。

构建 personal 后运行 `node dev/button-audit.mjs`。脚本使用合成工作区，禁用好友服务和浏览器对外请求。默认视口为 1440×900。每条重放路径从 `/?thread=` 开始，明确清空本次页面的会话选择，避免先前打开的合成聊天遮住欢迎页入口。仅按完整且唯一的 test ID 点击已复核的导航、设置标签、筛选器、选择器入口和合成会话。其他控件只记录观察结果。可能破坏数据的操作始终排除。打开会话会改变地址与已读状态，因此安排在当前页面最后。其他页面状态无法恢复时停止该页操作并报告 `replay-failed`。命中由 `dev/audit-hit.mjs` 判定。测量会考虑视口与滚动容器的裁剪范围。唯一定位的控件滚动后复测。没有 test ID 的控件仅在本次枚举的原节点上测量，不自动点击。滚动前后均核对节点和可读名称，失效时标为 `unmeasured` 并排除命中评分。悬停后可命中的控件标为 `hover-revealed`。仅聚焦后才出现的跳转链接在显示位置重新测量并截图，命中时标为 `focus-revealed`。仍不可见的控件标为 `offscreen`，不计命中分数。重复 ID 仅在原位置还能对应唯一控件时复测悬停，始终禁止自动点击。点击已选中的控件重新请求而界面不变时不再报静默请求。命中面积、可读名称、焦点及短时间内的反馈均为辅助判断。

焦点环检测使用 `dev/focus-ring.mjs`，通过 Chromium DevTools Protocol 临时设置焦点伪类，暂停动画，再比较控件及其祖先的样式。没有测量结果的项目不参与键盘评分。用 `node dev/focus-ring-acceptance.mjs` 检查跳转链接、导航、搜索和展开按钮，并用禁用焦点环的合成输入框验证反例。

评分规则单独放在 `dev/button-audit-score.mjs`，由 `dev/button-audit.mjs` 引用，`node --test dev/button-audit-score.test.mjs` 覆盖。尺寸、命中、名称、键盘与反馈按权重计分，没有数据的维度不参与加权。可读名称来自 `aria-label`/`aria-labelledby`、关联 `<label>` 或控件自身文本时计满分，`alt`、`title`、`placeholder`、`value` 只是兜底，低一档；没有名称计 1 分，只有一个字符计 2 分。名称按引用顺序合并 `aria-labelledby` 指定的文本，仅认可浏览器实际关联的标签。按钮型输入框可使用显示值，草稿、选择项和复选框默认值不算控件名称。已禁用且无法聚焦的控件不计键盘维度，问题清单也不把它算作不可聚焦；仍然可聚焦的 `aria-disabled` 控件照常计键盘分。

报告按每个界面上的每次控件观察统计，同一个按钮出现在多个界面时会分别计入。默认将得分不超过 96 的记录列为优先复查项，可用 `--score-target=90` 等 0 到 99 之间的整数调整复查范围。这个参数只影响报告，点击范围、评分权重和退出状态保持不变。HTML 中的复查链接会定位到具体控件。JSON 的 `summary` 和每个界面的 `scores` 都保留未取整的 `averageScore`、`minimumScore`、`atOrBelowTarget`、`scoreTarget`、`scoredControls` 与 `feedbackScored`。没有可评分记录时，均分和最低分为 `null`。只有包含反馈分的观察才计入 `feedbackScored`。这些结果只描述已观察的控件，完整任务能否完成、视觉质量和其他端的体验需要单独验收。用 `node --test dev/button-audit-report.test.mjs` 验证报告。

脚本输出 `report.json`、`report.md` 和带截图的 `index.html`。默认目录为 `output/playwright/button-audit/`。可设置 `AGENTROOM_EVIDENCE_DIR`，或使用 `--dir=<路径>`。用 `--max-states=2 --max-clicks=3 --max-controls=50 --depth=1 --viewport=1440x900` 限制采样范围。

默认视口只覆盖分栏布局：手机视口会渲染桌面视口不渲染的控件（例如会话详情的返回按钮 `im-back`），反过来桌面视口也会测到手机视口到不了的控件，因此单一视口的报告不能代表全部界面。用 `--viewport=390x844` 再跑一次即可覆盖单栏布局。`node dev/audit-mobile-coverage-acceptance.mjs` 在两种视口下各跑一遍受限预算的审计，核对两端报告的视口和同一夹具会话的 `im-timeline`，要求手机会话内的 `im-back` 可用且命中清晰、桌面视口无可见返回按钮、两次都没有死点击与页面、控制台、接口错误，并且手机视口测到了桌面视口到不了的控件。

按钮审计用 `dev/feedback-probe.mjs` 记录页面收到点击到首次 DOM 变化的时间。后台更新也可能产生 DOM 变化，纯 CSS 反馈可能没有记录。需结合点击前后的界面和请求结果判断。Playwright 点击前的等待单独记为 `preClick`。观察窗口由 `--feedback-window` 指定，单位为毫秒，默认 1000，取值为 1 至 2147483647 的整数。只统计窗口内的变化，超时后没有延迟数据。`node dev/feedback-probe-acceptance.mjs` 覆盖延迟、即时、键盘激活、无变化和超出窗口的情况。

`node dev/audit-coverage-acceptance.mjs` 在有限预算下运行审计，要求它确实到达设置页标签、会话视图和筛选或选择器界面，并且没有死点击与页面、控制台、接口错误。控件已声明自己处于当前态（任意取值的 `aria-current`（`false` 除外）、`aria-pressed="true"`、`aria-selected="true"` 或选中类名）时，再次激活它本来就不应改变界面，报告把这类点击记为 `expectedNoops` 并且不参与反馈评分，避免把正确行为算成缺失反馈；验收同时确认这类点击确实出现过、计数一致且没有被打分。

`node dev/audit-scroll-recheck-acceptance.mjs` 使用独立的滚动容器，验证无 test ID 的控件从屏外滚动后可命中，换成同名控件或修改名称时停止复测，整个过程不触发点击。产品页面可以全部使用 test ID。

`node dev/audit-focus-reveal-acceptance.mjs` 只审计首个界面，要求跳转链接 `im-skip` 被判为 `focus-revealed`、出现在视口内、按清晰命中计分、在出现位置留下截图，并且不再出现在 `offscreen` 问题里。

`dev/audit-hit.mjs` 是审计与验收共用的命中判定，作为初始化脚本安装 `window.__auditHit`、`window.__auditNeedsScroll` 和 `window.__auditTarget`。`node dev/audit-hit-acceptance.mjs` 在合成页面上检查：完整可见的控件为 `clear`，被不透明层盖住为 `covered`，中心可点而边缘被盖为 `partial`，被滚动容器裁掉为 `offscreen` 而不是 `covered`，滚动到可见后变为 `clear`，被 sticky 头部盖住仍然是 `covered`，输入框按其标签测量；同时确认审计脚本确实安装了这个共享模块。

审计进入页面后先测量最上层弹窗或当前页面的控件，再决定是否重复执行点击。相同入口标识仍可能对应不同大小、命中区域、可读名称、焦点表现或选中状态。审计把这些特征连同目标链接、控件类型、禁用和勾选状态写入 `surfaceSig` 的计算。输入框内容、焦点位置和不影响测量的外观变化不会单独引发重复点击。

报告的 `duplicates` 记录原页面序号。前景和测量结果都相同的条目标为 `same-screen`，只有测量结果相同的条目标为 `same-control-surface`。控件的 `state` 仍为页面序号，`controlState` 保留控件状态。`node dev/audit-screen-dedupe-acceptance.mjs` 验证去重、设置入口和二级页面覆盖。

`node dev/audit-source-coverage.mjs --report=<某次审计的 report.json>` 统计源码里的 `<button>` 有多少被这次审计测到。单位是源码里 `<button>` 的出现次数（`.tsx` 里的小写 `<button>` 字面量），不是页面上的实例数，也不含渲染 `<button>` 的上层组件；匹配只说明审计测量过这个控件，不证明它被点击过，也不代表全部动态实例都被覆盖。

只有报告中出现过原生 `button` 标签的 ID 才能计入按钮覆盖。匹配时优先考虑最具体的来源。实测 id 先归给源码里任意元素上的静态 `data-testid`（链接、输入框、`summary` 都算；没有表达式的模板、两侧都是字面量的拼接也算静态值），没有静态来源时归给固定头最长的模板或 `+` 拼接前缀；同一个 id 能被多个来源产生（多处相同的静态 ID、两个模板共用前缀，或另一个运行时表达式里有同样的固定头）时，这些按钮记为 `ambiguous`，不算测到也不算未测到。动态表达式的固定前缀参与匹配。它是唯一的最具体来源时，对应 ID 会计入 `observedTestIds`，源码按钮仍归在 `dynamic`，不增加 `counts.observed`。因此 `buttons = exact + prefix + dynamic + none`，`exact + prefix = observed + unobserved + ambiguous`；`dynamic` 与 `none` 的状态未知，不进这两栏。

结果写入 `AGENTROOM_EVIDENCE_DIR` 或 `output/playwright` 下的 `audit-source-coverage.json`，只报告、不阻断；`AGENTROOM_SOURCE_ROOTS` 可以把扫描根目录换成夹具目录。报告按来源根目录给出 `buttons` / `observed` / `unobserved` / `ambiguous` / `dynamic` / `none`。实测 id 按报告里记录的元素标签分类：`measuredButtonIds` 是至少有一个 `<button>` 控件的 id 数，`measuredNonButtonIds` 是其余 id 数（链接、输入框、`summary`、`select`、`textarea` 等），`measuredUnattributedIds` 是扫描根目录内没有任何来源能按静态值或固定头解释的 id 数（经 `testId` prop 传给包装组件的、运行时拼出的、条件表达式里的纯字面量分支都计入），`observedTestIds` 是归给源码按钮的唯一 id 数。

`unobserved` 只表示「这次报告里没有能归属到它的 id」，不是缺陷清单：未测到的按钮大多在这次审计到不了的界面（Matrix 收件箱、桌面端渲染层、Web/设备/Play 界面、需要真实数据的弹层）。控制台只预览前 80 条并注明总数，完整清单在 JSON 里。

审计自身的验收在 CI（`typescript` 作业）的独立步骤里运行，本地可逐个执行 `node dev/<脚本名>.mjs`：`audit-hit-acceptance`、`feedback-probe-acceptance`、`audit-scroll-recheck-acceptance`、`focus-ring-acceptance` 和 `audit-focus-reveal-acceptance`。`audit-coverage-acceptance` 与 `audit-screen-dedupe-acceptance` 会各跑一遍受限预算的完整审计，耗时以分钟计且依赖点击反馈时序，仍按需手动运行。

CI 只收集焦点检查的截图和焦点揭示审计的报告、截图，排除这两个检查的工作区数据库。命中、点击反馈和滚动复测的结果见任务日志。

`node dev/button-contract.mjs` 静态估算按钮类型、可读名称和内联样式问题。结果写入 `AGENTROOM_EVIDENCE_DIR` 或 `output` 下的 `button-contract.json`。默认只报告，`--strict` 在有待核查项时返回非零退出码。CI 使用 `--fail-on=missing-type` 要求每个按钮显式声明类型，其他类别只报告。可在同一个参数中用逗号组合 `missing-type`、`check-accessible-name`、`unverified-accessible-name` 和 `inline-style`。重复传入 `--fail-on` 时合并所选规则。空值、未知类别或用空格代替等号时退出码为 2。

名称检查只在源码能证明按钮不渲染任何可读文字时才记 `check-accessible-name`：按钮没有非空的 `aria-label`、`aria-labelledby` 或 `title`，且子节点全是直接导入的 Lucide 图标、布尔值、注释、`aria-hidden` 内容、空 `alt` 或空元素。标签来自本检查无法解析的值（自定义组件、展开属性、可能关联的 label、函数调用、非常规标识符）时记 `unverified-accessible-name`，只报告、不阻断；这些按钮是否真有可读名称由审计在浏览器里实测，问题类型是 `no-name`。`dev/button-contract.test.mjs` 覆盖这两类判定，并断言客户端源码里没有可证明无名称的按钮；`AGENTROOM_BUTTON_CONTRACT_ROOTS` 可以把扫描根目录换成夹具目录。

## 键盘焦点

`AGENTROOM_EVIDENCE_DIR=<隔离产物目录> node dev/pin-focus-acceptance.mjs` 在浏览器用 Tab 键检查置顶会话。键盘焦点比选中状态多一层外圈。脚本分别检查鼠标选中、键盘聚焦以及其余磁贴。

### Live replies and send receipts

Use a managed evidence directory for `AGENTROOM_EVIDENCE_DIR` and build the personal renderer first. Run `node dev/group-live-replies-acceptance.mjs` to hold three synthetic runs, interleave two replies, settle them in reverse order and silence one participant. The browser checks both desktop and narrow reduced-motion rendering, draft isolation and reply identity. `node dev/personal-pending-send-acceptance.mjs` uses `AGENTSTUDIO_CONVERSATION_EVIDENCE_DIR` and holds a committed response while sending the next message. Run `dev/live-conversation-acceptance.mjs` for direct Pi streaming and `dev/timeline-order-acceptance.mjs` for scroll and late publication.

### 聊天消息与工具状态

构建个人工作区后运行 `node dev/chat-role-acceptance.mjs`。可用 `AGENTROOM_PERSONAL_STATIC_DIR` 和 `AGENTROOM_EVIDENCE_DIR` 分别指定构建与证据目录。合成群聊在 375 和 1180 像素宽度下检查浅色与深色模式、发送者身份、工具失败状态和审批预览。检验 0.5 秒辨认目标时，可随机展示截图 500 毫秒后隐藏，请参与者辨认本人、好友、Agent、工具状态及待决定的请求。分别记录各类的正确率。自动化只验证可见线索和交互。
