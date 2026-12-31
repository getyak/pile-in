# iPhone 聊天体验优化清单（Telegram 参照）

本文记录 2026-12-09 夜间对 `apps/ios` 聊天体验的评估与改动：现状证据、Telegram iOS 源码参照、可优化指标，以及每一项**实际落地到什么程度**。状态一栏以代码和验证结果为准，未验证的不写成已交付。

Telegram iOS 源码（GPLv2）只作为**行为与数值参照**，本仓库（Apache-2.0）不复制其代码；实现全部为自行编写的 SwiftUI。

> 以下清单和对比度数值记录当时的版本。现行[聊天视觉规则](../design.md)使用纯色背景、真人实底气泡和 Agent 细边框。Agent 名称旁保留文字标记，执行阶段用虚线框和图标，审批使用盾牌及实线框。阻塞与失败保留警示色，Live Activity 单独配色。

## PR #369 复审后的架构

**时间线**负责从会话数据生成行。气泡分组和时间分隔使用同一个时间边界，中间夹着没有时间戳的消息也不会把两天连起来。本地待发消息参与底部定位，新增消息计数和触感只读取已确认的会话尾部。历史窗口完全换页时，客户端缺少旧尾部锚点，无法从当前页确定新增数量。

**审批**由会话卡和详情页共用确认流程。会话只有在卡片能展示完整摘要时才给快捷选项。带操作预览的请求进详情页，先展示操作内容，再决定。确认绑定打开页面时的账号会话。请求变化后关闭旧确认，配对来源的审批仍由 Store 重读并提交。

**Agent 回复**由 Foundation 一次解析。代码语言来自代码块自身的元数据，表格与上下文共用链接引用，单元格保留段内格式。SwiftUI 只负责布局、复制和限量着色。长代码仍可横向滚动和完整复制。代码区和可横向滚动的表格优先处理从内容区开始的拖动。

## 参照来源

下面这些路径都是 **Telegram iOS 上游仓库**里的位置，本仓库没有 vendor Telegram 源码（无 `submodules/`、无 `.gitmodules`），所以在本仓里打不开；引用它们只为说明数值出处。

- 气泡几何：`submodules/TelegramPresentationData/Sources/ChatMessageBubbleImages.swift`（`messageBubbleArguments`、`messageBubbleImage`、`fixedMainDiameter = 33`、尾角椭圆 27×17 / 23×21、`minRadiusForFullTailCorner = 14`）
- 气泡圆角：`PresentationThemeEssentialGraphics.swift:270-273`（`mainRadius` / `auxiliaryRadius` / `mergeBubbleCorners`，测试基线 16 / 8）
- 消息布局常量：`submodules/TelegramUI/Components/Chat/ChatMessageItemCommon/Sources/ChatMessageItemCommon.swift:138-158`（`edgeInset 3`、`defaultSpacing 2+px`、`mergedSpacing 0`、文本内边距 11/6、`avatarInset 34+4`、`maximumWidthFill(compactInset: 36, freeMaximumFillFactor: 0.85)`、最小气泡 40×35）
- 最大宽度：`ChatMessageBubbleItemNode.swift:2254`（`floor(width - edgeInset*3 - contentInsets - avatarInset)`）
- 正在输入：`submodules/ChatTitleActivityNode/Sources/ChatTypingActivityContentNode.swift`（三点，直径 3→4.5，间距 5.5，周期 0.7s，相位 0.4/0.2/0，透明度 0.75→1）
- 日期头与未读条：`ChatMessageItemImpl/Sources/ChatMessageDateHeader.swift`（按天头）、`ChatUnreadItem.swift`（13pt 未读分隔条）

状态含义：**已改**＝代码已落地并通过编译；**部分**＝只做了指标的一部分；**未改**＝本轮没动。

## 1. UI

| # | 现状（证据） | 优化指标 | 状态与落地 |
|---|---|---|---|
| 1.1 | 气泡固定 19/6 圆角，无分组变化、无尾巴 | 同发送者连续消息分组：组内相邻角用小圆角，仅组尾画尾巴 | **已改**：`RoomBubbleShape`（`mainRadius 17` / `groupedRadius 8` + 尾角），尾巴列始终保留以保证同组左缘对齐。好友路径与 Matrix 路径共用 `RoomChatTimeGrouping.continuesRun`（同发送者 + 无引用 + 中间无时间分隔器），规则有 host 单测；Matrix 路径的发送者名字也只在组首显示 |
| 1.2 | 对方气泡与列表卡片同色 `surface`，靠 1pt 描边区分 | 聊天底、气泡、卡片三档明度可分 | **部分**：新增 `chatBackground` / `incomingBubble` 语义色，气泡不再描边；**但只有深色下三档可分**——浅色 `incomingBubble` 与 `surface` 同为 `0xFFFFFF`（1.00:1），对方气泡与聊天里的审批卡（`RoomChatAppearance.swift:416` 用 `RoomTheme.surface`）填充色仍是同一个白（1.00:1）。实际能分开靠的是审批卡自己的 1pt 琥珀色描边（`RoomChatAppearance.swift:419`，`attention` 35% 透明度）加 20pt 圆角和整行宽度——截图 `inline-approval-buttons.png` / `submit-1-pending.png` 里两者分得开；对方气泡改后没有描边。浅色下若要靠底色区分，就得给其中一方换底色，本轮没有做（改了要重拍全部浅色截图） |
| 1.3 | 时间戳只能横向滑动揭示 | 时间常显 | **部分**：改为在每组最后一条气泡下方常显时间（11pt 等宽数字），没有放进气泡右下角；好友聊天的揭示手势已移除，Matrix 路径仍保留 |
| 1.4 | 每 15 分钟一条时间胶囊 | 按天日期头 | **部分**：跨天时在时间分隔器上方叠一条 `RoomChatDateHeader`（今天/昨天/日期），分隔器此时只显示时间。日期头是无底色的居中小标题，避免和下面的时间胶囊撞成两个同款胶囊。两者叠加而不是互相顶替，分隔器数量不再取决于启动时的墙上时间；日内长间隔仍保留原有时间胶囊 |
| 1.5 | 气泡最大宽度 = 容器 − 35pt | 按 Telegram 公式重算；头像 34pt + 4pt | **部分**：头像槽 34pt + 4pt 间距已落地；最大宽度公式没有重写。核对后的实际数字：Telegram 是 `widthFor(w) = w ≤ 500 ? w − 36 : floor(w × 0.85)`，再 `floor(tmpWidth − edgeInset×3 − contentInsets(6) − avatarInset(38))`，也就是 `floor(tmpWidth − 53)`。我们是 `聊天宽 − 28（时间线内边距）− 38（头像列）− 35（对侧留白）= 聊天宽 − 101`。393pt 机型上 Telegram 是 304pt、我们是 292pt，窄 12pt；宽屏上 Telegram 换成 0.85 填充系数，我们仍是线性（时间线封顶 820pt，气泡最宽约 719pt），比 Telegram 的约 667pt 宽——这两个数的基准不同：719 是我们 820pt 时间线下的值，667 是 Telegram 在约 847pt 容器宽下的值，不是同一屏宽下的对比。这一行是**对方气泡**的口径：我方气泡不占 34+4 的头像槽，实际比对方宽约 38pt。没改的原因：我们的对侧留白是 `@ScaledMetric(relativeTo: .body)`，字号越大留白越大、气泡越窄，这是一条刻意的无障碍行为；换成 Telegram 的公式要用 `onGeometryChange` 取容器宽度，还要决定基准是时间线宽还是聊天宽。手机上 12pt 的差别不值得这个布局风险，而换行结果在这台机器上没有可靠的回归手段 |
| 1.6 | 我方消息头像硬编码 `kind: .person` | 头像与身份一致 | **已改**：我方气泡不再显示头像（Telegram 惯例），对方头像按 `senderKind` 取 |
| 1.7 | 预发送气泡用另一套形状 | 本地态与正式气泡同一几何 | **已改**：统一走 `roomMessageBubble` |
| 1.8 | 无新消息计数 | 未读分隔条 + 计数胶囊 | **部分**：「跳到最新」按钮加了未读计数角标与无障碍值；计数只统计对方发来的消息，自己排队的行不算；未读分隔条未做——核对了数据通路后确认这一轮做不了：好友会话的未读来自服务端的**布尔值**（`friendInbox.direct[code].unread`，`RoomStore.swift:5347`），没有「读到哪一条」的游标；只有 `supportsPrivateReadPositions` 为真时才有 `friendPreviews[chat.id]?.readMessageId`，而 `conversationReadHeads[key]?.messageId`（`RoomStore.swift:4118`）会在开聊 `markRead` 之后的 `refreshFriendsState` 里被刷成尾部（`RoomStore.swift:4075`），等聊天视图出现时再读已经晚了。要做只有两条路：由父视图在发起 `markRead` 之前把游标传进来，或者等服务端给出稳定的已读位置。fixture 能造出未读状态（`prepare-conversation-unread` / `mark-conversation-unread-while-open`，走 `conversation-read` 的 `mark-unread`），但它不返回 `readMessageId`、`conversationReadHeads` 或 `supportsMobileInboxReadPositions`，所以分隔条既定位不了也无从验收 |

## 2. AI 机审（审批/审核卡片的呈现与交互）

| # | 现状 | 优化指标 | 状态与落地 |
|---|---|---|---|
| 2.1 | 聊天内审批只有一行 `RoomIdentityRow` | 聊天内可操作卡片：来源、摘要、状态、入口 | **部分**：`RoomChatApprovalCard` 给出来源头像、标题、来源名、待处理状态、摘要与 Review 入口；第七批加了 `RoomChatApprovalInlineDecision`——卡片下方直接给出决定按钮：最多三个，其余收进「更多选项」菜单（`room-chat-approval-more`），并且**最后一个选项始终留在按钮上**，因为源审批把拒绝追加在最多八个「允许一次」之后（`apps/personal/server/decisions.mjs:74-75`），截断会让用户只剩允许按钮。内联决定与详情页共用 `store.approvalConsent` / `isCurrentApprovalConsent` / `decide`，同样先弹确认对话框，触觉一致；请求变化时除了无障碍播报，还在按钮下方显示一行可见的「请求已变化」（`room-approval-changed`）——只播报的话，不开 VoiceOver 的用户看到的是「点了没反应」。这条提示和详情页用同一句文案。`approvalScope` 返回 nil 有两种原因——请求本身变了，或者来源已经离线——两种都显示「请求已变化」。核对代码后确认后者基本不可达：审批卡和 `decisionRoutes` 只在来源在线时构建（`RoomStore.swift:5420-5426`），来源一离线，卡片就从时间线消失，详情页换成「Request unavailable / Refresh when the source is reachable.」；只有离线与下一次重建之间的窗口里才可能点到按钮并看到这句提示。本轮没有再区分这两种情况。限时授权 `1d`/`7d`/`30d` 在聊天时间线里不可达（访客卡请求的 `threadId` 为空，不会挂到会话上），所以内联决定没有时长菜单。没有风险级别——服务端没有这个字段 |
| 2.2 | 阶段只在 Live Activity 可见 | 聊天内阶段徽章 | **已改**：`RoomRunPhaseChip`（图标 + 文案 + 语义色），替换原 `groupJobLabel` 纯文字 |
| 2.3 | `waitingForInput` 与 `blocked` 同色 | 相位语义可区分 | **已改**：Live Activity 阶段配色区分（等待输入琥珀、阻塞/失败粉红、验证蓝、排队/停止/取消不同灰）；聊天内的 `RoomRunPhaseChip` 用同一套语义分组（阻塞与失败同用 danger、等待输入用 attention、运行/验证用 accent），色值不同是因为 Live Activity 用自己的小组件调色板 |
| 2.4 | 已处理的审批只用一个 `info.circle` 图标 | 三态明确 | **已改**：结果行按语义上图标和颜色——批准/已记录用绿色对勾，拒绝用叉，关闭/过期/撤回用减号，状态未知用琥珀感叹号；Response / Execution / Verification 三行也各按状态区分（已送达/已完成＝绿，进行中＝琥珀，失败/过期＝红，其余＝中性）。`room-approval-resolved-state` 等标识符不变 |
| 2.5 | 决定提交无触觉反馈 | 提交与结果各一次触觉 | **已改**：`RoomApprovalView` 提交时轻触，返回成功/变更/失败各一次通知触觉 |
| 2.6 | 访客时长选项折叠进 Menu | 分段按钮 | **未改**：换成 `Picker(.segmented)` 后 `room-approval-duration` 不再是可点的菜单按钮，而 `testGuestApprovalPresentation`（第 1271–1275 行）依赖「先点菜单、再点 `room-choice-1d`」；这台机器上 UI 用例只能一次跑一条且不稳，改测试契约的风险高于收益 |

## 3. AI 回复

| # | 现状 | 优化指标 | 状态与落地 |
|---|---|---|---|
| 3.1 | 无流式，整段替换 | 同一气泡增长、尾部光标 | **部分**：文本变长时显示 `RoomStreamingCaret`（1.4s 无增长后消失），入场用缩放+淡入；服务端仍是整段替换，不是真流式 |
| 3.2 | 代码块无语言标签、无复制 | 语言标签 + 一键复制 | **部分**：加了语言标签、`room-agent-markdown-code-copy` 复制按钮、圆角 10；语言扫描支持三个以上反引号和 `~~~` 围栏，闭合围栏须同符号且不短于开围栏，引用块内的围栏也计入。**已加语法高亮**：注释、字符串、数字和按语言的关键字分色（Swift / JS·TS / Python / Go / Rust / C 系 / Shell / SQL / Ruby），未知语言只高亮注释、字符串和数字；分词器保证拼回去等于原文。**第九批**补上类型名与函数调用：紧跟 `(`（中间可以隔空格）的标识符按调用着色，**这一条优先**；不跟 `(` 而首字母大写、且不是全大写的标识符按类型着色。顺序是有意的——Go 和 C# 的导出函数首字母大写（`fmt.Println(`、`Console.WriteLine(`），先判类型会把它们染成类型色（第七轮复审指出后已改）。两种着色只在约定明确的语言里生效（Swift / JS·TS / Python / Go / Rust / Java·Kotlin / C 系 / C# / PHP / Dart / Scala / Ruby），SQL、Shell、标记语言和未知语言里的名字保持原色。全大写名字不判为类型（常量和类型同形），但后面跟 `(` 时仍按调用着色；`NaN` / `Infinity` 在上述语言里按数字着色（其余语言保持原色）；Python 与 Rust 自带的大写字面量（`True` / `None` / `Some` / `Ok`）本来就是关键字，优先按关键字。顺带把 SQL 的关键字匹配改成忽略大小写——SQL 习惯大写，之前 `SELECT` / `FROM` 不着色；代价是名为 `Set` / `Add` 的标识符也会被当成关键字（小写时本来就是）。PHP 的变量带 `$` 前缀，而 `$` 不是标识符字符，所以 `$` 后面的名字一律不上色——否则 `$Foo` 会被染成类型、`$foo(` 会被染成调用。JS / TS 系列（`js` / `javascript` / `ts` / `typescript` / `jsx` / `tsx`）相反，`$` 是合法标识符字符：`$Foo`、`a$b` 整个算一个名字、一律不上色，`$foo(1)` 按调用着色，`$1` 也不再是数字色（`$` 后面接数字现在算名字的一部分）（第十一批）。等宽字号仍不随 Dynamic Type 放大 |
| 3.3 | 表格降级纯文本 | 表格渲染 | **已改**：解析器识别 GitHub 风格表格（表头 + 对齐行 + 数据行，支持 `\|` 转义，围栏内的表格仍算代码），渲染成带表头、分隔线和数据行的网格，套圆角浅底卡片，过宽时横向滚动；行宽不齐会按表头补齐，表格上下的正文照常渲染。列对齐只影响换行后的对齐，因为网格列宽按内容取 |
| 3.4 | 引用仅 2pt 竖条，标题层级弱 | 引用块底色、标题分级 | **已改**：引用块改为 3pt 强调色竖条 + 浅底圆角块（`secondarySurface` 60%），一级/二级标题上移留白 |
| 3.5 | Agent 身份只有名字 | 名字 + 徽标 | **已改**：Agent 的名字后面加了一个「Agent」小胶囊（强调色文字 + 14% 强调色底），参照 Telegram 给机器人名字加 BOT 标签的做法。无障碍标签本来就已经是「名字, Agent」，胶囊本身对读屏隐藏，不会重复朗读 |
| 3.6 | 思考过程/工具调用不展示 | 阶段行 | **部分**：Agent 运行中在时间线末尾显示带阶段文案的输入气泡 |

## 4. 对方的回复动效

| # | 现状 | 优化指标 | 状态与落地 |
|---|---|---|---|
| 4.1 | 没有 typing 指示 | 三点气泡，reduceMotion 静态 | **部分**：`RoomTypingIndicator` 已实现（直径 5.5→8.5、周期 0.7s、相位差 0.2），但只在客户端已知对方在生成时出现（`agentJobState` 为 queued/running，或 `trackableRun` 非终态）。好友聊天的真实输入状态需要服务端支持，本轮没有。**第八批**：只有 `running` 相位才显示三点；其他未结束的相位（排队、等待输入、核验中、正在停止、状态待核查）在同一个对方气泡里显示图标 + 相位文案——实测截图里发现，审批等待期间显示的是「正在输入」的三点，而此时 Agent 是在等你的决定，不是在写。行标识符 `room-chat-typing` 与无障碍标签文案不变，新增的图标对读屏隐藏，气泡用 `.accessibilityElement(children: .combine)` 合成一个朗读焦点（不加的话 VoiceOver 会把容器标签和可见文案各读一遍）。**代码已落地；编译结论与截图范围见验证记录** |
| 4.2 | 入场只有 offset+opacity，未受 reduceMotion 门控 | 弹簧入场，reduceMotion 降级 | **已改**：对方消息入场是缩放 0.94（锚点左下）+ 淡入，我方仍是位移 + 淡入，reduceMotion 时两者都只淡入。过渡挂在**行容器**上——挂在气泡上的 transition 不会随行插入生效（第四轮复审指出后已挪位置）；时间线另按最新一行的 id 触发动画 |
| 4.3 | Agent 忙碌只有静态 caption | 阶段文字 + 动画 | **部分**：阶段徽章在 running 时有 `variableColor` 符号动效 |
| 4.4 | 触觉仅发送一次 | 触觉矩阵 | **部分**：滑动回复越阈值、提交、审批决定、选择表情有触觉；对方新消息落进当前会话时加了一次轻触（仅在会话可见且应用在前台时触发）。收到消息的触觉是刻意加的，不喜欢可以删掉 `incomingFeedback` 那一行 |
| 4.5 | 表情添加无动效 | 计数弹跳 | **已改**：表情计数用 `numericText` 内容过渡 + 弹簧动画（`bounce 0.35`），reduceMotion 时不做动画 |

## 5. 对方的图标（头像）

| # | 现状 | 优化指标 | 状态与落地 |
|---|---|---|---|
| 5.1 | 人类占位是 5 张固定插画，Agent 是符号/PNG | 统一头像体系 | **部分**：没有人物 ID 的人改用姓名首字母 + 按名字稳定的八组渐变（配深色字，最差 5.48:1）；Agent 头像加细环。有 Friends 人物 ID 的仍用内置插画，而插画只有 5 张，联系人超过 5 个必然重复（实测 6 个联系人只用到 3 张）；没有改，因为换图需要新的美术资源 |
| 5.2 | 群头像 3 人时 2×2 留空 | 2/3/4 人紧凑拼贴 | **已改**：两半、一大两小、2×2 三种拼贴，成员为 0 时回退到符号 |
| 5.3 | 图片失败后永久占位 | 失败占位并重试 | **部分**：头像加载最终失败后记下失败态，应用回到前台时自动再试一次（原来只在 `canLoadPortrait` 为真时退避重试，会话不可用就永久停在占位）。没有做可见的失败占位和手动重试按钮；聊天里的照片查看器本来就有错误态与重试 |
| 5.4 | 气泡内头像 22pt 且在组首 | 34pt、组尾对齐 | **已改** |
| 5.5 | 状态角标比例随意 | 角标随尺寸等比 | **已改**：角标按头像边长等比（外圈 `side × 0.3`，限制在 9–22pt；内点为外圈的 0.62，离线态描边按比例加粗）。全仓只有两个调用点：43pt 目录行（12.9/8.0pt，与原来的 13/8pt 视觉等价）和 48pt 置顶条（14.4/8.9pt）；72pt 的资料页头像本来就不带角标 |

## 6. 滑动的手感

| # | 现状 | 优化指标 | 状态与落地 |
|---|---|---|---|
| 6.1 | 横向滑动只揭示时间戳 | 滑动回复：箭头、阈值触觉、弹簧回弹 | **已改**：`RoomMessageReplySwipe`（阈值 64、上限 92、越阈值触觉、松手弹簧回弹），只响应水平主导的手势，与滚动视图并存；手指落在可横向滚动的视图上（代码块、宽表格）时手势不开始，横滑归代码块——否则在代码块上横滑会同时滚动代码和触发回复。**已实测**（守卫开/关对照，见验证记录）：代码块上右滑不触发回复，左滑代码块正常横向滚动；普通气泡的滑动回复不受影响。两个边界：代码块的复制按钮在横向滚动视图之外，从它上面起手右滑仍然会触发回复（按钮本身不能横滑，按设计可以接受）；手势一旦确认是回复滑动，就取消它起手那个控件的触摸（`cancelsTouchesInView = true`）。实测：从好友链接上起手右滑 220pt，回复预览出现、链接没有被打开；把 `cancelsTouchesInView` 关掉再跑同一拖动，结果相同（这次拖动早已离开 91pt 宽的链接，所以两种设置都测不出差别）。审批按钮这种更宽的控件上起手、且松手仍在控件内的情况没有测 |
| 6.2 | 列表滑动只有 Pin/Archive，禁止全滑 | 更多动作 + 全滑 | **未改**（避免误操作，本轮刻意不动） |
| 6.3 | 滚动定位无新消息计数 | 贴底跟随、离底计数 | **已改**：贴底时弹簧跟随；离底时累加未读计数，回到底部清零 |
| 6.4 | 键盘避让无专门处理 | 输入框与键盘同步 | **未改**（沿用既有 `scrollDismissesKeyboard`） |

## 7. 聊天的审美与品味

| # | 现状 | 优化指标 | 状态与落地 |
|---|---|---|---|
| 7.1 | 聊天背景纯色 | 极淡渐变 | **已改**：`RoomChatBackground` 上下渐变 |
| 7.2 | 文本 `.body` + lineSpacing 3 | 行距 2–3pt，次要信息 11–13pt | **部分**：行距改为 2，气泡内边距 12/8 |
| 7.3 | 调色板硬编码十六进制 | 语义 token 化 | **部分**：新增 `incomingBubble` / `chatBackground` / `attention` / `danger` / `secondaryText` 语义色，并按 WCAG 2.x 公式做了一次对比度审计（见下节）；气泡与聊天底的边界对比度仍是设计取舍，未改 |
| 7.4 | 空会话只有加载态和 Agent 头像 | 空会话引导 | **已改**：好友与群聊在没有任何消息时补了空态（头像 + 名字 + 一句引导），原来是完全空白的；加载中、加载失败、Agent 会话的头像名字是既有的。`room-chat-empty` 只挂在身份分支（好友/群聊/Agent），加载中与加载失败两个分支不带这个标识符 |
| 7.5 | 发送者名字统一灰色 | 每位发送者稳定色 | **已改**：`RoomTheme.sender(_:)` 按名字哈希落到 7 色固定调色板（浅/深各一档，保证与聊天底对比），群聊里每位成员名字颜色稳定；单聊与 Agent 名字不变（Agent 仍用强调色） |

## 对比度审计（2026-12-09）

按 WCAG 2.x 相对亮度公式，对聊天相关的色值两两计算。文字类要求 4.5:1，非文字边界要求 3:1。

| 组合 | 浅色（改前 → 改后） | 深色（改前 → 改后） |
|---|---|---|
| 正文 on 对方气泡 | 21.00 | 14.59 |
| 正文 on 我方气泡 | 16.78 | 11.41 |
| 次要文字 on 聊天底 | 3.32 → 5.18 | 6.26 → 7.20 |
| 次要文字 on 对方气泡 | 3.44 → 5.63 | 5.42 → 5.49 |
| 次要文字 on 时间胶囊 | 3.23 → 4.78 | 5.18 → 5.12 |
| `accent` on 聊天底 | 7.25 | 10.02 |
| `attention` on 聊天底 | 3.90 → 4.59 | 11.74 |
| `attention` on 卡片 | 4.24 → 4.99 | 10.17 |
| `danger` on 聊天底 | 4.90 | 8.47 |
| `online` on 聊天底 | 5.00 | 11.60 |
| 角标文字 on `actionFill` | 7.89 | 8.86 |
| 发送者名字色 on 聊天底 | 5.74–6.59 | 9.60–11.63 |
| 姓名首字母 on 头像渐变（不随外观变化） | 6.59 → 1.25–3.10（历史的白字 + 色相渐变中间态）→ 5.48–10.81（现行八组渐变的 16 个 stop；每对取最差是 5.48–8.19） | 同左 |
| 代码关键字 on 代码块底 | 5.71 | 6.84 |
| 代码字符串 on 代码块底 | 5.55 | 8.28 |
| 代码数字 on 代码块底 | 5.77 | 7.69 |
| 代码注释 on 代码块底 | 4.78 | 5.12 |
| 代码类型名 on 代码块底（第九批） | 5.17 | 7.95 |
| 代码调用 on 代码块底（第九批） | 5.85 | 7.45 |
| 对方气泡 vs 聊天底（非文字） | 1.09 | 1.31 |
| 我方气泡 vs 聊天底（非文字） | 1.15 | 1.67 |
| 对方气泡 vs 卡片（非文字） | 1.00 | 1.13 |

改了两处：浅色 `attention` 由 `0xB26A00` 调深到 `0xA26000`；时间线里的次要文字（组尾时间、日期头、时间胶囊、发送者名、代码块语言名）改用新的 `RoomTheme.secondaryText`（浅 `0x636775` / 深 `0x9A9EB2`），不再用系统 `.secondary`——后者在浅色聊天底上只有 3.3:1。

第三轮复审补上的一处：没有人物 ID 的人改用姓名首字母时，最初写的是白字叠在按色相扫出来的渐变上，实测只有 1.25–3.10:1（黄色最差），和这一节的主张自相矛盾。现在改成八组手挑的渐变配深色字（`0x1B1D2E`），最差 5.48:1。

没改的一处：气泡与聊天底的边界对比度只有 1.1–1.7:1；浅色下对方气泡与卡片的**填充色**同为 `0xFFFFFF`（1.00:1），深色下是 1.13:1——浅色里两者能分开靠的是审批卡自己的 1pt 琥珀色描边，不是底色。这是为了和 Telegram 一类的轻量气泡观感保持一致，消息边界靠尾巴、分组和左右对齐传达；把背景压暗到 3:1 会让聊天面明显发灰。系统「增强对比度」开关仍然可用。

## 验证记录（2026-12-09）

- **编译**：mac-mini（Xcode 27.2）用 `apps/ios` 真实源码编译通过，评审修复后的最终源码同样通过。**这一条截至第七批**；第八批的编译结论单独记在下面。本机 Xcode 26.4 编译不过，原因在仓库既有代码（`RoomIdentityViews.swift` 嵌套 `enum State` 遮蔽 `@State`、`RoomChatDictation.swift` 使用 iOS 27 的 `installAudioTap`、`RoomFeatures.swift` 的 body 类型推断超时），与本轮改动无关。
- **主机单测**：`Tests/RoomAgentMarkdownTest.swift` 通过（含 4 个反引号、`~~~`、引用块内围栏）；新增的 `Tests/RoomBubbleRunTest.swift` 通过，覆盖两条时间线共用的分组规则（新发送者、引用、分隔器间隔、跨天都会断开）。
- **UI 验收**：`testFriendsGroupMessageTimes` 在本分支最终源码上（浅色、iPhone 17 Pro 模拟器），时间戳一致性、`room-chat-time-divider` 计数为 2、键盘避让、发送、长按菜单、回复预览这些断言全部通过；随后在第 1586 行（`room-cancel-reply`）失败。同一用例在未改动的 `origin/main` 上**失败在同一行**，属于既有问题。全量扫测在含手势改动的最终源码上又跑了一次，仍然跑到第 1586 行才失败，而长按菜单的断言在第 1580–1584 行、位于失败点之前，所以它在最终源码上是通过的。
- **基线对照**：`testFriendsAndSourceJourney` 在本分支与未改动的 `origin/main` 上都失败在第 1887 行（`room-sign-out`），说明这条用例在本环境不稳定。
- **深色模式**：同一用例在深色外观 + iPhone 18 Pro 模拟器上失败在第 1570 行（键盘避让）；未改动的基线在同样条件下**失败在同一行、数值相同**，属于环境差异，不是本轮改动引入。
- **截图**：分组圆角、尾巴、头像置底、组首名字、组尾时间、时间分隔器已在模拟器真实会话中确认；深色模式下气泡与聊天底的层次、时间胶囊可读性也已确认；群聊发送者名字的稳定颜色（两位成员分别为琥珀与青绿）在浅色模式下确认；对比度改动后浅色与深色各看了一次。
- **其他相关用例（逐条运行）**：`testGroupAgentPortraitFollowsTheSharingAccount`（头像改动）、`testFriendsQuoteLoadsEarlierHistoryInPlace`、`testFriendsTextAppearsBeforeReceipt` 在本分支通过。`testFriendsAttachmentOpensOriginal` 在本分支通过过一次，另两次卡在共享的 `signIn` 辅助函数（第 1646 行，登录验证码输入框未出现），此时还没进入任何被我改动的界面；未改动基线单独跑同一条用例也失败（在第 2111 行的 `XCTAssertEqual`），所以这条用例在本环境不作为信号。它在最终源码上又通过了一次（34.4 秒与 34.0 秒），但在这台机器上仍然时好时坏。
- **批量连跑不可用**：把 10 条用例放进一次 `xcodebuild test` 连着跑，本分支与未改动基线都会在登录辅助函数处失败（基线更早，连登录邮箱输入框都找不到），所以批量结果不能当回归信号；上面的结论都来自「一次一条」的运行。
- **Markdown 渲染**：真实模型不可用，所以用 mac-mini 上的临时副本把一段 Markdown 样本（标题、加粗、引用、有序列表、`swift` 代码块、4 反引号围栏）强制渲染进真实会话并截图，确认标题层级、新的引用块样式、代码块语言标签与复制按钮、无语言围栏显示 `Code`；验证后已还原。
- **Matrix 路径未做 UI 验证**：`testMatrixRecoveryAndMessages` 需要带 Matrix 联邦的 fixture（构建机没有 `matrix_nio`，未擅自安装），因此 Matrix 的气泡分组只有编译证据 + 共用规则的 host 单测，没有模拟器截图。跨天日期头用 mac-mini 上的临时副本强制触发一次（把「跨天」条件临时改成「最后一行」），截图确认日期头在上、分隔器在下且只显示时间；验证后已把 mac-mini 的源码还原成仓库版本。
- **独立复审**：两轮复审都判定上一轮的 P0/P1 已修好，并各自指出必须修的项；这些项已全部修掉：
  - zh-Hans 缺 `Code` 词条（代码块无语言标注时中文界面会显示英文）；
  - 引用块内的围栏没有计入语言扫描，会让后面的代码块语言错位；
  - 好友路径的分组规则与文档、与 Matrix 路径不一致（原先只按同发送者分组，不被引用消息和时间分隔器打断）；
  - 末行被删除时未读计数会误增一次；
  - 暂存区落后于工作区（提交前须重新暂存）。
  复审提出但未能在本机验证的「气泡尾巴与主体相接是否有空洞」，由浅色与深色截图确认无空洞。
- **第四轮复审（针对含第七批的完整差异）**：无 P0；独立复审自己跑了 host 单测、写了 18 万例分词往返模糊测试、复算了对比度数值，都与文档一致。五条 P1 已全部修：
  - 内联决定用 `prefix(3)` 截断选项，会把「拒绝」整条藏掉（源审批把 `reject` 追加在最多八个允许选项之后）→ 改成最多三个按钮 + 「更多选项」菜单，最后一个选项始终留在按钮上；
  - 「请求已变化」的三个失败路径只有无障碍播报，视力用户点了没反应 → 加一行可见提示（`room-approval-changed`）；
  - 文档自相矛盾：`2.1` 说内联决定已落地，「已知未完成」又列着它 → 已从未完成清单删掉；
  - `4.2` 声称的缩放入场实际不生效（过渡挂在气泡上，而插入的是行容器）→ 过渡挪到行容器，删掉气泡上那个不会生效的；
  - 审批卡的来源名与摘要用系统 `.secondary`（白底 3.44:1），和本次自己的对比度审计矛盾 → 改 `RoomTheme.secondaryText`。
  顺带修掉的 P2：引用块里的表格现在识别为表格（之前整条退化成纯文本）；`1.2.3` 不再并成一个数字 token；HTML/XML/SVG 不再按 `/* */` 高亮；聊天内相位芯片与 Live Activity 的语义分组对齐（阻塞与失败同色）；Agent 消息的时间对 VoiceOver 可见；一次到达多条对方消息时未读计数按条累加，并改成按「之前的尾行 id」定位，避免 prepend 的历史被算进去；内联决定补了会话切换守卫；`1.5` 注明是对方气泡的口径。新增的 host 断言（引用块表格、引用块里只有管道没有对齐行时仍是引用、单点数字、HTML/CSS 注释）已通过。
  复审之后又从截图里发现并修掉一处：代码块和宽表格是横向可滚动的，而滑动回复也响应水平拖动，两者会打架——`gestureRecognizerShouldBegin` 现在会在手指落在气泡**内部**的横向可滚动视图上时直接不开始。遍历停在手势所挂的那个视图上，不会往上走到时间线自己的滚动视图，所以不会出现「时间线一旦横向溢出，所有消息都失去滑动回复」的情况；纯文本气泡里没有横向滚动视图，行为与改动前完全一样。这一处后来做了实测（模拟器真实会话，mac-mini 临时补丁，验证后已还原）：以代码块元素为起点右滑 220pt，守卫开启时**没有**回复预览，左滑则代码块真的横向滚动（截图里能看到行尾 `String(count)`）；把守卫阈值临时改成不可能满足（`+ 1_000_000`）后，**同一位置、同一拖动**立刻触发回复预览（`Replying` + 键盘弹出，代码块不滚动）。两轮的代码块 frame 完全一致（`72.0, 572.67, 265.0, 145.0`），差别只来自守卫。第一次尝试的拖动起点落在气泡正中的表格上，表格内容不溢出所以按设计仍然触发回复——那次的结论不作数，改成以代码块元素为起点后重跑。普通气泡的滑动回复在同一轮改动后仍可触发。
  明确没做的 P2：时间线第一条消息没有日期头（`previousTime` 为 nil）。补上会改变首屏布局，而 `testFriendsGroupMessageTimes` 断言四条气泡都可见，本轮没有可靠的回归手段。
- **第三轮复审（针对最终完整差异）**：无 P0，两条 P1 都已修：
  - 未读计数和「收到消息」触觉会漏掉第一条新消息——`lastTailCount` 从不在首帧播种，而 `onChange` 的 `initial` 默认是 `false`，于是打开已有消息的会话时第一条新消息不算数。补了 `.onAppear` 播种。
  - 姓名首字母改白字后只有 1.25–3.10:1。改成八组手挑渐变配深色字，最差 5.48:1，并补进了对比度审计表。
  - P2 五条：文档 5.5 的「72pt 资料页」、README 的「时间在气泡内」、空态标识符的适用范围、排队气泡多出的尾巴与时间戳、`previous` 与 `previousTime` 基准不一致。前三条已改，第四条记入已知边界，第五条只记录不改。
- **状态角标（第二批）**：`testCompactDirectoryFilters` 的 `agentChat.value == "Online"` 断言在本分支通过，模拟器截图确认 43pt 目录行的角标大小与位置和改动前一致，`GeometryReader` 没有撑坏布局。72pt 资料页只有公式保证，没有截图。
- **目录筛选用例的失败**：`testCompactDirectoryFilters` 在本分支失败在第 1059 行（筛选菜单里的 `room-chat-scope-agents` 没出现）；未改动的 `origin/main` 在**同一行**同样失败，属于既有问题。
- **空态（第三批）**：fixture 里没有真正零消息的好友会话，所以在 mac-mini 上用临时补丁强制把空态渲染到已有消息上方并截图，确认 52pt 头像、名字、引导语居中且用 `secondaryText` 色；验证后补丁已还原（两处临时标记计数为 0）。
- **审批三态（第四批）**：状态行有截图——`testFriendsAndSourceJourney` 决定一条访客请求后截到「Approved」是绿色对勾 + 绿色文字（`approval-resolved.png`）。Response / Execution / Verification 三行事实仍然只有编译证据：这条 fixture 的审批不带 facts，三行都不渲染。`testGuestApprovalPresentation` 在本分支与未改动的 `origin/main` 上都失败在**同一行**（第 2204 行，分享设置里的 `room-share-agent-starter-0` 文本框拿不到键盘焦点），走不到审批卡，在本环境不能作为信号。
- **表格渲染与 Agent 徽标（第五批）**：主机单测覆盖了对齐行、转义竖线、围栏内表格、非法分隔行、参差行补齐；用临时补丁把表格样本强制渲染进真实会话并截图，确认表头、分隔线、数据行与上下正文都正常；验证后补丁已还原。Agent 徽标有截图：`testFriendsAndSourceJourney` 的「Group chat with Agent reply」一帧里，Agent 名字后面跟着强调色文字 + 14% 强调色底的「Agent」胶囊（`agent-badge.png`），同屏还能看到人类发送者的稳定色与 Agent 头像的细环。
- **代码块语法高亮（第六批）**：主机单测覆盖了关键字、字符串（含转义引号与注释符在字符串内）、数字（含十六进制与尾随小数点）、行注释与块注释、未知语言退化和未闭合字符串，并断言分词拼回去等于原文；用临时补丁把一段 Swift 代码块强制渲染进真实会话并截图，确认关键字紫、数字琥珀、注释灰、字符串绿；验证后补丁已还原。深色模式另跑了一次（`dark-markdown-table-code.png`）：表头、分隔线、数据行和代码块的四种语法色在深色底上都清晰可读；代码长行在横向 ScrollView 里滚动，不换行。
- **代码块类型名与函数调用高亮（第九批）**：主机单测覆盖调用优先于类型（`fmt.Println(`、`Console.WriteLine(`、`MyClass(x)` 都是调用，`MyClass.x` 才是类型）、关键字优先（`if (` 仍是关键字）、全大写与单字母大写不判类型而 `MAX_COUNT(` 仍是调用、跨行括号不算调用、字符串与注释里的名字不上色、`NaN` / `Infinity` 按数字、Python / Rust 的大写字面量仍是关键字、SQL 大写关键字命中而名字保持原色、PHP / Dart / Scala 着色名字但没有关键字，以及 8 种不支持语言里名字和 `NaN` 都不上色，并断言分词拼回去等于原文。
  用临时补丁把含 Swift / JS / SQL 三个代码块的样本强制渲染进真实会话，各截一张图：浅色 `name-kinds-light-final.png`、深色 `name-kinds-dark-final.png`。两图里 `String` / `URLSession` 是类型色、`greet(` / `print (` / `parseInt(` 是调用色、`MAX_COUNT` 保持正文色、`NaN` 是数字色，SQL 块的 `SELECT` / `FROM` 是关键字色而 `Name` / `Users` 不上色。截图里代码块底色采样为 `#EAECF5`（浅）/ `#292D40`（深），与 `secondarySurface` 逐位一致；两种新配色对它的对比度是 5.17/7.95（类型）与 5.85/7.45（调用），都过 4.5:1。
  不打补丁的最终源码另跑了两次 `testFriendsGroupMessageTimes`（第七轮复审的调用优先修复前后各一次）：都编译通过，都只失败在第 1586 行（既有的 `room-cancel-reply` 问题），前面的断言全部通过。调用优先只改了分词顺序，截图用的那段样本分词结果逐个 token 核对过没有变化（`MAX_COUNT` 原色、`greet` / `print` / `parseInt` 调用、`String` / `URLSession` 类型、`NaN` 数字、`SELECT` / `FROM` 关键字），所以那两张截图仍然代表最终源码，没有重拍。带补丁的那两轮失败在补丁后的第 1570 行；**这一行是推断**——我在内存里复现了同一补丁，第 1570 行是 `wait(sent)`：注入样本让每条气泡都渲染成大段 Markdown，「Sent with the keyboard」那条气泡找不到，是临时补丁的副作用，截图在此之前已经取到。验证后补丁已还原，`TEMP-VERIFY` 计数为 0。截图放在 git-ignored 的 `.local/shots/` 里，不在仓库中。
  复审指出「没有真实回复路径的覆盖」之后补了一轮**真实 Agent 回复路径**验证（不走强制注入）：临时把 fixture 里 `finish-group-agent` 的回复文本换成同一段 Markdown 样本（只改 `dev/agentroom-ios-fixture.mjs`，App 代码不动），跑 `testFriendsAndSourceJourney`。第一轮我把原来那句 `wait(message(...))` 换成了直接截图，结果回复还没到就截了（`Agent markdown code blocks: 0`，画面里只有「Queued」）；第二轮改成先等 `room-agent-markdown-code` 出现再截，得到 `appeared: yes`、`code blocks: 3`、第一个代码块的无障碍标签是 `swift, Copy code`。截图 `agent-md-reply-final.png` 里群聊 Agent 气泡的三个代码块颜色与强制样本一致：`greet(` / `print` / `parseInt` 蓝、`String` / `URLSession` 青、`NaN` 琥珀、`SELECT` / `FROM` 紫而 `Name` / `Users` 原色。这一轮仍然失败在既有的 `room-sign-out`（补丁后第 1900 行）；验证后 fixture 与测试都已还原，`TEMP-VERIFY` 计数为 0。
  顺带实测发现并修掉一个 PHP 误判：`$` 不是标识符字符，所以 `$Foo` 被染成类型、`$foo(1)` 被染成调用（探针输出 `"$Foo" -> plain="$" | type="Foo"`）。改成 PHP 里 `$` 后面的名字一律 plain，host 单测补了对应断言。**这一条当时的措辞「其他语言把 `$` 当分隔符」对 JS / TS 是错的**，第八轮复审指出后已在第十一批改成 ECMAScript 家族把 `$` 并入名字，见上面第八轮复审的 P2-2。截图样本里没有 `$`，渲染结果不受影响。
- **第七轮独立复审（只针对第九批的四个文件）**：无 P0。一个 P1——`.type` 判定排在 `.call` 之前，Go / C# 的导出函数（`fmt.Println(`、`Console.WriteLine(`）被染成类型色，调用高亮在 Go 上基本不出现——已改成调用优先，并补了对应的回归断言。复审同时指出文档三处与实现不符（优先级、`NaN` 的语言范围、「全大写一律不上色」与 `MAX_COUNT(` 冲突），已按实现改写。五条 P2 里，SQL 忽略大小写会把 `Set` / `Add` 这类标识符当关键字、命名空间对象按类型着色、Rust `#[derive(...)]` 把 `derive` 染成调用，都记为已知边界；PHP / Dart / Scala 无关键字表已补测试锁定。复审自己跑了 host 单测、2 万例随机往返模糊测试（0 失败）、按 WCAG 复算了 12 个对比度数值（与代码注释和审计表逐位一致）。截图与真机渲染它无法独立复核。
- **第八轮独立复审（只针对第七轮之后的增量：调用优先顺序、`dollarStartsVariable`、新增断言）**：PASS，无 P0 / P1；5 条 P2 全部处理。复审自己跑了 host 单测、93 万例随机往返模糊测试（0 失败）、旧序 / 新序 / 当前三个变体在 41 个片段 × 31 个语言标签上的差分（155 处差异全部是「大写名 + `(` → 调用」这一预期变化），并按 WCAG 复算了两个新配色对代码块底色的对比度（5.17 / 7.95、5.85 / 7.45，与代码注释和审计表逐位一致）。截图与真机渲染它无法独立复核。
  - P2-1 与 P2-5（文档缺口）：Go / C# 的大写声明名、Python 的 `NotImplemented` / `Ellipsis` 两条已知边界已补进「已知未完成」。
  - P2-2（真缺陷，已修）：PHP 的 `$` 规则只对 php 生效，而 ECMAScript 里 `$` 本来就是合法标识符字符，所以 JS / TS 的 `$Foo` 仍被染成类型色、`a$b` 被拆成两个名字。已改成 ECMAScript 家族（`js` / `javascript` / `ts` / `typescript` / `jsx` / `tsx`）把 `$` 并入名字：探针确认 `$Foo` → plain、`a$b` → plain、`$foo(1)` → call `$foo`、`$(document)` → call `$`、模板字符串 `` `a ${Foo} b` `` 仍整段是字符串；PHP / Ruby / Python / shell 的行为不变（`$stdout`、`$$foo`、`$obj->method()`、`$1` 都与改前一致）。测试里那句注释「其他语言把 `$` 当分隔符」对 JS / TS 是语言事实错误，已改写。
  - P2-3（PHP 修复缺 App target 编译证据）：由第十一批的编译确认补上，见下一条。
  - P2-4（缺断言）：补了 Swift `Int(x)` / `URLSession(x)` → 调用、`NaN(x)` → 数字、PHP `$obj->method()` 与 `$$foo`、Go `fmt.` 与 C# `Console` 两侧、ECMAScript 六个语言标签的 `$Foo` / `a$b` / `$foo(1)`。其中 `a$b` 那条后来在第九轮被证明没有鉴别力，换成了 `a$Foo`。
- **第十一批（ECMAScript 的 `$` + 头像取色分布的量化）**：改动内容见上面第八轮复审的 P2-2 与首字母头像那条。host 单测通过（`Agent Markdown blocks, preserved inline formatting, and original-text fallback passed.`）；另跑 20 万例随机往返模糊测试（29 个语言标签，其中 75,552 例实际含 `$`），0 失败。**App target 编译**：把不打补丁的最终源码同步到 mac-mini（Xcode 27.2）跑 `testFriendsGroupMessageTimes`，构建成功，只失败在第 1586 行（`room-cancel-reply`，未改动的 `origin/main` 在同一行同样失败）——这一轮同时补上了第八轮复审 P2-3 指出的「PHP 修复之后没有 App target 编译证据」。加了死循环防护之后把最终源码重新同步并又跑了一次：同样构建成功、同样只失败在第 1586 行；mac-mini 副本与本地无漂移（`rsync -ain` 无输出），`TEMP-VERIFY` 计数为 0。截图没有重拍：两份验证脚本里的样本 `$` 计数都是 0，所以 `name-kinds-light-final.png` / `name-kinds-dark-final.png` / `agent-md-reply-final.png` 仍然代表最终源码。
- **第九轮独立复审（第十一批）**：PASS，无 P0 / P1；5 条 P2 全部处理。复审自己跑了工作区与修复前两个版本的行为探针、348 万例随机往返模糊测试（含真实换行与制表符，0 失败）、166 万条记录的逐 token 差分（11,184 处差异全部落在 6 个 ECMAScript 标签，且没有一处差异不含 `$`）、变异体实验，并复算了对比度与头像统计。**这三个运行规模的数字来自那一轮复审者自己的脚本，脚本没有随仓库留存，后人无法复算**；第十轮复审改用自建脚本重做了同类检查（10,017 条语料差分 0 处不一致、756 万例往返模糊 0 失败），方向一致。
  - P2-1 与 P2-2（断言不具鉴别力）：`a$b` 那条在修复前后都通过（两半都是 plain，相邻 plain 还会合并成一个 token），锁不住「不被拆开」；Ruby 的 `$stdout` 同理拦不住「Ruby 被误并进 ECMAScript 家族」。已把前者换成 `a$Foo`（修复前 `Foo` 会读成类型），后者补上 Ruby `$Foo` → 类型色与 shell `$1` → 数字色两条。变异体实验确认现在两种回归都会被拦下：退回旧规则在测试 `:164` 失败，把 Ruby 并进家族在 `:177` 失败。
  - P2-3（短名字统计不可复现）：见首字母头像那条的更正。
  - P2-4（文档漏了一处用户可见变化）：JS / TS 里 `$` 后接数字（`$1`）现在整名不上色、不再是数字色，已补进 `3.2` 与「已知未完成」，并加了断言。
  - 追加一处防护（顾问复核时发现的）：把 `$` 改成「只是名字起始、不是名字字符」的变异体会让扫描循环无法前进，分词器**死循环**——断言拦不住，测试是直接挂住而不是失败。已在标识符分支加 `guard end > index`，遇到这种情况把该字符当普通文本处理；加了防护之后同一变异体在测试 `:164` 立即失败，host 单测与 20 万例模糊测试（其中 75,552 例含 `$`）都通过。
  - P2-5（复审本机复核不了 App target 编译）：它的 Xcode 26.4 连未改动的 `RoomChatDictation.swift` 都编译不过，属工具链差异，不是本轮引入；文档里的编译证据来自 mac-mini（Xcode 27.2），保持原样。
- **文档与代码全量一致性核对（只读的一轮）**：**FAIL**，3 条 P1、3 条 P2，已全部处理。核对覆盖：21 行对比度审计表逐位复算、10 处 `file:line` 引用、9 个几何常量与 3 个角标数值、testid 双向比对（代码 310 个 / 文档 276 个）、25 个验收用例名、16 张截图存在性、2 个 host 单测实跑、zh-Hans 词条 16 项。
  - P1-A（文档与代码相反）：`1.2` 原写「已改：聊天底、气泡、卡片三档明度可分」，实测浅色 `incomingBubble` 与 `surface` 同为 `0xFFFFFF`（1.00:1），对方气泡与聊天里的审批卡（`RoomChatAppearance.swift:416` 用 `RoomTheme.surface`）填充色仍是同一个白，而改前对方气泡自己还有 1pt 描边——状态已改为「部分」，审计表补了「对方气泡 vs 卡片 1.00 / 1.13」一行。截图核对后确认实际分得开：审批卡自己有 1pt 琥珀色描边（`RoomChatAppearance.swift:419`）。**没有改代码**：浅色下要把两者分开得给其中一方换底色，改了要重拍全部浅色截图，这一轮的时间不够。
  - P1-B（数值口径）：审计表「姓名首字母 on 头像渐变」原写成 `6.59 → 1.25–3.10 → 5.48–8.19`，其中 `1.25–3.10` 是历史中间态（现行八组渐变上白字实测 1.54–2.14），`8.19` 是「每对取最差」的上界而 16 个 stop 的实际区间是 5.48–10.81——已按实测改写。
  - P1-C（暂存区落后于工作区）：文档的未暂存增量已重新 `git add`。
  - P2-1 / P2-2 / P2-3：参照来源的 Telegram 路径已注明是上游仓库、本仓未 vendor；`1.5` 的宽屏对比已注明两边基准不同；`docs/clients.md` 补登记了代码里在用但一直没登记的 `room-agent-markdown-paragraph` 与 `room-agent-markdown-divider`（既有缺口，非本轮引入）。
- **聊天内联决定（第七批）**：修复后在 mac-mini（Xcode 27.2）编译通过，并用临时补丁往时间线注入一条带四个选项的合成审批做了截图验证（`inline-approval-buttons.png` / `inline-approval-after-tap.png` / `inline-approval-more.png`，验证后补丁已还原）：三个按钮一行、**拒绝在按钮行里**、溢出的选项在「更多选项」菜单里、点下去之后按钮下方出现可见的「请求已变化」提示。菜单最初和按钮挤在一行，标签被折成三行，改成单独一行后重跑确认。
  修完之后的最终源码（含手势范围收窄与新增 host 断言）在 mac-mini（Xcode 27.2）编译通过；干净回归时临时补丁已全部还原，`TEMP-VERIFY` 计数为 0：`testConversationUnreadMenusAndExistingOpenChat` **通过**（新的按条计数逻辑没有破坏行为）；`testFriendsGroupMessageTimes` 失败在第 1586 行（回复预览出现后找不到 `room-cancel-reply`），未改动的 `origin/main` 在**同一行**以同样的断言失败，属于这台机器上的既有问题——它前面的分隔器数量（等于 2）、气泡无障碍值和键盘避让断言在两边都通过。
  **「确认对话框 → 提交 → 卡片消失」这条路径已端到端验证**：合成审批拿不到同意对象，所以改成让 fixture 往来源线程里造一条**服务端真实存在**的待处理决定（临时命令 `inject-pending-decision`：一条 `needs_input` 的 run + 一条 `operationType: 'mcp'` 的 pending decision，选项 `approve` / `reject`）。手机端在模拟器里看到真实的审批卡与两个内联按钮 → 点「Do not run」→ 弹出确认对话框 → 点确认 → 审批卡与「Track run」一起消失；fixture 侧 `check-injected-decision` 确认该决定已是 `decided` 且选择为 `reject`。走的是真实的 `store.decide` → `POST /api/mobile/v1/decisions` → 服务端 `decisions.respond`，含同意摘要（consentDigest）校验。截图：`submit-1-pending.png` / `submit-2-confirm.png` / `submit-3-after.png`；验证用的临时用例与 fixture 补丁已还原，`TEMP-VERIFY` 计数为 0。
  这一轮只验证了「拒绝」这一支：服务端对 `approve` 会额外校验连接身份（`decisions.mjs` 的 `assertIdentity`），临时造的决定背后没有真实连接，所以「允许」没有跑。`room-chat-approval-<id>` 这张卡在**现有** UI 用例里仍然没有被点到（临时用例不算回归保护）；`room-chat-approval-choice-<choiceId>` / `room-chat-approval-more` / `room-chat-approval-confirm` 已登记在 `docs/clients.md`。
- **首字母头像（P1-2 修复）**：fixture 里没有缺人物 ID 的联系人，所以在 mac-mini 上用临时补丁把所有人的头像强制切到首字母分支并截图，确认八组渐变配深色字在 43pt 目录行上清晰可读；验证后补丁已还原。顺带量化了两条头像路径的取色分布，**原先写在这里的「哈希扎堆」是误判，已撤回**：按名字取色的 FNV 哈希在 2 万个随机名字上做卡方检验，8 个桶的 chi2 = 13.5（自由度 7，5% 临界 14.07），分布均匀；换成混合哈希（chi2 = 9.1）没有改善。**极短名字有可测偏差**（这一条是第九轮复审纠正的：我原先写「短名字 chi2 = 8.9 同样均匀」，那只是一次抽样的运气）：穷举 52 个单字母，8 个桶的计数是 6,6,6,6,8,8,6,6（最大/最小 1.33 倍）。抽样口径（第十轮复审指出原先没写，导致无法复算）：每个种子抽 5360 个名字，长度在 1…L 之间均匀取值，字母从 52 个 ASCII 字母里有放回均匀抽取，对 8 个桶做卡方检验、5% 临界值 14.07，每个 L 跑 20 个种子——L = 1 时 20/20 超临界，L = 2 时 19/20，L = 4 时 8/20。L = 1 的偏差就是上面那个桶分布放大到 n = 5360 的结果（总体 chi2 = 0.92，乘上样本量后约 95）。但这个偏差不影响结论——偏差分布下 6 个名字的期望不同桶数是 4.39，均匀分布下是 4.41。6 个联系人落到 4 种渐变正是随机水平（6 个名字落进 8 个桶的期望不同桶数是 4.41）。内置插画那条路径是另一回事，但也不是原先写的「六个人是同一张」：只有 5 张图，截图 `badge-directory.png` 里 6 个联系人用到 3 张（4 个共用同一张），20 万次蒙特卡洛显示「3 种」占 34.6%、期望 3.69，「六个人同一张」只有 0.03%。真正的局限是**超过 5 个联系人必然出现重复头像**，这是插画数量决定的，与哈希无关。
- **补跑 12 条此前没跑过的验收用例**（mac-mini，一次一条，第八批之前的源码）：10 条通过——`testExactRunLiveActivity`、`testRequestedWorkspacePairingAgentAndApproval`、`testInboxSkipsLegacyInternalApprovals`、`testAccountWorkspaceOpensWithoutPairing`、`testFriendsTimelineRefreshesWhileInboxPreviewWaits`、`testFriendsHistorySurvivesRelaunchBeforeConversationNetworkReply`、`testFriendConfirmationDoesNotWaitForAccountRefresh`、`testFriendsDirectoryLongPressAndShare`、`testFriendCodeSheetDismisses`、`testSignInStartsOnlyAfterAccountStateIsKnown`。两条失败：`testMessengerDirectoryGestures` 失败在第 919 行（等固定会话），未改动的 `origin/main` 在同一行同样失败，属于既有问题；`testFriendsTimelineConfirmsCommittedTextBeforeSendResponse` 失败在第 425 行，而未改动的基线通过——当时判为本轮改动引入的回归，第六轮复审后这个判断不成立，见下一条。
- **一条曾经被判为回归、复核后不成立的结论**。`testFriendsTimelineConfirmsCommittedTextBeforeSendResponse` 在补跑时失败在第 425 行（点好友链接后 fixture 轮询 5 秒等 `opened-friend-link`），未改动的基线通过。录屏显示链接其实打开了（Safari 已经起来），只是慢到超出轮询窗口。我当时把原因归到滑动回复手势的 `delaysTouchesBegan`，补了 `pan.delaysTouchesBegan = false`，之后这条用例连续四次通过。第六轮复审指出这个归因不成立：UIKit 的 `delaysTouchesBegan` 默认就是 NO（`UIGestureRecognizer.h:58`），改动前的源码也没有设置过它，所以那一行是空操作，不可能修掉任何延迟；改后 37.7–39.4 秒的耗时也只是回到基线水平（39.1 秒），而这条用例在这台机器上本来就时好时坏。**真实原因没有定位**：现有证据只支持「Safari 冷启动偶尔慢于 fixture 的 5 秒轮询」，不支持「手势拖慢点击」。那一行空操作已删除。
  滑动回复本身没有被改坏（`cancelsTouchesInView` 改动前后各跑过一轮，结论一致）：普通气泡右滑仍然触发回复预览；代码块守卫仍然生效——代码块 frame 与修复前逐位相同（`72.0, 572.67, 265.0, 145.0`），右滑不触发回复预览且代码块不动，左滑代码块真的横向滚动（截图里露出行尾的 `String(count)`），失败行也与修复前同一行（注入拖动之后的那条断言）。截图：`fix-guard-right-drag.png` / `fix-guard-left-drag.png`。
  同一类写法在既有的 Matrix 时间戳滑动手势（`RoomChatTimestampPan`）上也有，它没有改：本轮没有 Matrix 的 UI 验证手段，改了无法确认。
- **第八批（等待决定时不再显示「正在输入」）与手势改动的编译与截图**：含第八批与手势改动的最终源码在 mac-mini（Xcode 27.2）编译通过——依据是多条 UI 用例在最终源码上成功构建并跑完（好友链接四次通过、附件打开两次通过、代码块守卫与普通气泡滑动各两轮都跑到断言结束）。截图只覆盖「等待输入」这一个相位：`batch8-waiting-row.png` 里是琥珀色图标 + 「Waiting for input」，不再是三点；`running` 相位仍然显示三点这一条没有单独截图，只有编译证据。
- **第五轮复审（针对含第八批与手势改动的完整差异）**：无 P0；两条 P1、一条 P2 全部处理。复审自己重跑了两条 host 单测、按 WCAG 复算了对比度审计表全部 16 行（逐位一致）、用 `swiftc -typecheck` 确认本轮改动文件零诊断、逐个核对了文档引用的 13 个 UI 用例名与 e2e 契约。
  - P1-1（文档自相矛盾）：`4.1` 写「编译与截图验证见验证记录」，可验证记录里并没有第八批的编译结论，而且 `4.1` 说有截图、`未验证` 又说 `running` 相位没有截图 → 补了上面「第八批…的编译与截图」那一条，并把 `4.1` 的措辞改成与证据一致。
  - P1-2（缺无障碍合并）：第八批给等待气泡加了可见的相位文案，却只给容器加了 `.accessibilityLabel`，没按仓库惯例配 `.accessibilityElement(children:)`，VoiceOver 可能把容器标签和可见文案各读一遍 → 补上 `.combine`（与 `RoomRunPhaseChip` 的写法一致）。读屏的实际朗读行为没有实测。
  - P2-1（横滑可能顺带点开控件）：手势原来显式设了 `cancelsTouchesInView = false`，偏离 UIKit 默认值，于是从控件上起手、已经变成回复滑动的横拖不会取消控件的触摸跟踪，理论上会同时触发回复和控件 → 改回 `cancelsTouchesInView = true`。这条的前提里我原先写的「`delaysTouchesBegan` 默认 true」是错的，见上面「曾经被判为回归」那条。
  复审明确判定不必改的两处：Matrix 的 `RoomChatTimestampPan` 保持原样（基线同一写法，Matrix 气泡里没有新增可点元素，相对基线没有变差）；代码块复制按钮不在横滑守卫覆盖范围内（按钮本身不能横滑，按设计可接受），已写进 `6.1`。
  `cancelsTouchesInView` 改成 `true` 之后在最终源码上重新实测：从好友链接上起手右滑 220pt → 回复预览出现、链接没有被打开；把 `cancelsTouchesInView` 临时关掉再跑同一拖动，结果相同，两轮链接 frame 都是 `72.0, 673.67, 91.33, 44.0`——所以复审担心的「横滑顺带点开控件」在这个场景里不成立，这次改动是防御性默认而不是被证实的缺陷。轻点仍然正常：好友链接用例通过（39.4 秒）、`testFriendsAttachmentOpensOriginal` 通过（34.0 秒）。滑动回复本身也没被改坏：普通气泡右滑仍触发回复预览；代码块守卫仍生效（frame 逐位相同、右滑不回复、左滑代码块横向滚动，失败行与改动前同一行）。审批按钮这类更宽的控件上起手、且松手仍在控件内的情况没有测。
- **第六轮复审（只复核第五轮的修复与文档）**：PASS，无 P0/P1；三条 P2 已修。
  - P2-1：`delaysTouchesBegan` 的默认值被我写反了（UIKit 默认 NO，不是 YES），所以「点击被手势拖慢」这个回归结论不成立，那一行是空操作，已删除；文档与代码注释都改成事实描述（见上面「曾经被判为回归」那条）。
  - P2-2：`2.1` 里引用的 `RoomStore.swift:5429` 指向的是别的代码，实际依据在 5420–5426 行 → 已改。
  - P2-3：「长按菜单在最终源码上通过」这条证据早于 `cancelsTouchesInView` 的改动 → 全量扫测在最终源码上重跑了该用例，长按断言（第 1580–1584 行）在失败点（第 1586 行）之前，通过。
  复审同时确认：`.combine` 后接 `.accessibilityLabel` 的顺序正确（先合并成单一焦点，再由标签覆盖，不会念两遍）；`cancelsTouchesInView = true` 不影响纵向滚动并存、代码块横滑守卫与长按菜单；全仓没有用例依赖 `room-chat-typing` 的结构；本分支新增的面向用户字符串除 Swift 类型名外都有 zh-Hans 词条。读屏的实际朗读行为仍未实测。
- **全量验收扫测（最终源码，21 条逐条运行）**：16 条通过——`testGroupAgentPortraitFollowsTheSharingAccount`、`testConversationUnreadMenusAndExistingOpenChat`、`testFriendsTextAppearsBeforeReceipt`、`testFriendsQuoteLoadsEarlierHistoryInPlace`、`testFriendsTimelineRefreshesWhileInboxPreviewWaits`、`testFriendsHistorySurvivesRelaunchBeforeConversationNetworkReply`、`testFriendConfirmationDoesNotWaitForAccountRefresh`、`testFriendsDirectoryLongPressAndShare`、`testFriendsAttachmentOpensOriginal`、`testFriendsTimelineConfirmsCommittedTextBeforeSendResponse`、`testFriendCodeSheetDismisses`、`testSignInStartsOnlyAfterAccountStateIsKnown`、`testRequestedWorkspacePairingAgentAndApproval`、`testAccountWorkspaceOpensWithoutPairing`、`testInboxSkipsLegacyInternalApprovals`、`testExactRunLiveActivity`。5 条失败，全部是本环境已知问题，且未改动的 `origin/main` 在同一行同样失败：`testFriendsGroupMessageTimes`（第 1586 行 `room-cancel-reply`）、`testFriendsAndSourceJourney`（第 1887 行 `room-sign-out`）、`testCompactDirectoryFilters`（第 1059 行）、`testMessengerDirectoryGestures`（第 919 行）、`testGuestApprovalPresentation`（第 2204 行）。扫测跑完后 mac-mini 的临时标记计数为 0。扫测结束后把最终源码（删掉那行空操作之后）重新同步到 mac-mini 又跑了两条做收尾确认：`testFriendsGroupMessageTimes` 仍然只失败在第 1586 行（说明最终源码编译通过，长按菜单等前置断言通过），`testFriendsTimelineConfirmsCommittedTextBeforeSendResponse` 通过（41.5 秒）。
  没有跑的 4 条：`testMatrixRecoveryAndMessages`（需要带 Matrix 联邦的 fixture）、`testOwnedAgentMarkdownBlocks` / `testOwnedAgentDraftSync` / `testOwnedChatVisuals`（需要 `AGENTROOM_IOS_REAL_MODEL`，会消耗 Codex 额度，未获授权）。
- **未验证**：真实模型**生成**的 Markdown/代码块内容（需要授权使用 Codex 额度；真实 Agent 消息的渲染路径已用 fixture 的固定回复验证过，见第九批验证记录）；表情计数弹跳与收到消息的触觉（模拟器上无法观察动效与触觉）；`running` 相位仍显示三点这一条只有编译证据，没有单独截图；真机；Apple 侧流程。

## 已知未完成

- 好友聊天的真实「对方正在输入」需要服务端事件。
- 访客时长分段按钮（`Picker(.segmented)` 会改掉 `room-approval-duration` 的菜单契约）。
- 代码块高亮不覆盖嵌套字符串插值；PHP / Dart / Scala 没有关键字表（仍会高亮类型名、调用、字符串、数字和注释）；不支持的语言退化为只高亮注释、字符串和数字。类型名与调用是按书写惯例猜的，没有语法树：全大写名字不判为类型（后面跟 `(` 时仍是调用），跨行的括号（`foo` 换行后接 `(`）不算调用，命名空间对象（`Math` / `Promise`）会按类型着色，Rust 的 `#[derive(...)]` 会把 `derive` 染成调用；`NaN` / `Infinity` 的数值判定排在调用判定之前，所以 `NaN(` 这种写法也会是数字色。调用优先的代价：Go / C# 里首字母大写的**声明**名（`func Println(...)` 的 `Println`）也是调用色。Python 的 `NotImplemented` / `Ellipsis` 这类大写内建单例按类型着色。`$` 在 ECMAScript 家族里算名字的一部分，所以 `$(` 的 `$` 会是一个调用 token、`$Foo` 一律不上色；Ruby 和 Python 的 `$` 仍是分隔符，`$Foo` 仍会被染成类型色；ECMAScript 里 `$` 后接数字（`$1`）现在整名不上色，不再是数字色。
- 未读分隔条、列表滑动扩展。
- 排队中的消息现在也带尾巴和本地创建时间（`pendingTextBubble` 没有传 `grouping`，走 `.single` 默认），等待 Agent 回执的那一行同理。
- `previous` 与 `previousTime` 的基准不同：没有时间戳的消息不会更新 `previousTime`，极端情况下同一位置会同时出现组内圆角和时间胶囊。服务端消息通常带时间；没有改，是因为分隔器数量有 e2e 契约（`testFriendsGroupMessageTimes` 断言等于 2）。
- 真机验收与 Apple 侧流程不在本次范围内。
