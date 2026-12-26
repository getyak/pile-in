# iPhone 聊天体验优化清单（Telegram 参照）

本文记录 2026-12-09 夜间对 `apps/ios` 聊天体验的深度评估：现状证据、Telegram iOS 源码参照、可优化指标与落地改动。实现位置与验收方式逐条对应，改动未完成前不要把指标当成已交付。

Telegram iOS 源码（GPLv2）只作为**行为与数值参照**，本仓库（Apache-2.0）不复制其代码；所有实现为自行编写的 SwiftUI。

## 参照来源

- 气泡几何：`submodules/TelegramPresentationData/Sources/ChatMessageBubbleImages.swift`（`messageBubbleArguments`、`messageBubbleImage`、`fixedMainDiameter = 33`、尾角椭圆 27×17 / 23×21、`minRadiusForFullTailCorner = 14`）
- 气泡圆角：`PresentationThemeEssentialGraphics.swift:270-273`（`mainRadius` / `auxiliaryRadius` / `mergeBubbleCorners`，测试基线 16 / 8）
- 消息布局常量：`submodules/TelegramUI/Components/Chat/ChatMessageItemCommon/Sources/ChatMessageItemCommon.swift:138-158`（`edgeInset 3`、`defaultSpacing 2+px`、`mergedSpacing 0`、文本内边距 11/6、`avatarInset 34+4`、`maximumWidthFill(compactInset: 36, freeMaximumFillFactor: 0.85)`、最小气泡 40×35）
- 最大宽度：`ChatMessageBubbleItemNode.swift:2254`（`floor(width - edgeInset*3 - contentInsets - avatarInset)`）
- 正在输入：`submodules/ChatTitleActivityNode/Sources/ChatTypingActivityContentNode.swift`（三点，直径 3→4.5，间距 5.5，周期 0.7s，相位 0.4/0.2/0，透明度 0.75→1）
- 日期头与未读条：`ChatMessageItemImpl/Sources/ChatMessageDateHeader.swift`（按天 sticky 头）、`ChatUnreadItem.swift`（13pt 未读分隔条）

## 1. UI

| # | 现状（证据） | 优化指标 | 落地 |
|---|---|---|---|
| 1.1 | 气泡固定 19/6 圆角，无分组变化、无尾巴（`RoomChatInteraction.swift:56-72`） | 连续同发送者消息分组：组内相邻角用小圆角（8），仅组尾画尾巴；尾巴几何按 Telegram 尾角比例 | 新 `RoomBubbleShape`（分组感知圆角 + 尾角） |
| 1.2 | 对方气泡与列表卡片同色 `surface`，仅靠 1pt 描边区分（`RoomViews.swift:2071-2098`） | 层级清晰：聊天底、气泡、卡片三档明度可分；描边降为 0.5pt 或取消 | 主题新增 `chatBackground` / `incomingBubble` 语义色 |
| 1.3 | 时间戳只能横向滑动揭示（`RoomChatInteraction.swift:24-48`） | 时间常显在气泡右下角，11pt 等宽数字，透明度 0.6 | 气泡内时间戳，移除揭示手势依赖 |
| 1.4 | 每 15 分钟一条时间胶囊（`RoomModels.swift:454-462`） | 按天 sticky 日期头（今天/昨天/日期），日内不再插入时间胶囊 | `RoomChatDateHeader` |
| 1.5 | 气泡最大宽度 = 容器 − 35pt，对侧恒定空洞（`RoomFeatures.swift:1714-1725`） | 按 Telegram 公式：容器宽 − 3×edgeInset − 头像槽 − 文本内边距；头像 34pt + 4pt 间距 | 布局重写 |
| 1.6 | 我方消息头像硬编码 `kind: .person`（`RoomFeatures.swift:1793`） | 头像与身份一致 | 传入真实 kind |
| 1.7 | 预发送气泡用另一套形状（`RoomFeatures.swift:676`） | 所有本地态与正式气泡同一几何 | 统一走 `RoomBubbleShape` |
| 1.8 | 无「N 条新消息」计数，只有跳到底按钮（`RoomFeatures.swift:258-277`） | 未读分隔条 + 新消息计数胶囊 | 新增未读条与计数 |

## 2. AI 机审（审批/审核卡片的 AI 呈现与交互）

| # | 现状 | 优化指标 | 落地 |
|---|---|---|---|
| 2.1 | 聊天内审批只有一行 `RoomIdentityRow`，按钮在详情页（`RoomFeatures.swift:627-638`） | 聊天内直接给出可操作卡片：来源头像、请求摘要、风险级别、主次按钮 | 内联审批卡 |
| 2.2 | 阶段只在 Live Activity 可见，聊天内只有 running 有动画（`RoomFeatures.swift:940-961`） | 聊天内可见阶段徽章：图标+文案+语义色，10 个 phase 互相可区分 | 阶段徽章组件 |
| 2.3 | `waitingForInput` 与 `blocked` 同色、compact/minimal 只有图标（`AgentRunLiveActivity.swift:99-111`） | 相位语义可区分：等待输入=琥珀问号、阻塞=红手、失败=粉红感叹、排队=灰钟 | Live Activity 图标与色板 |
| 2.4 | 失败/不确定态只有文字（`RoomFeatures.swift:2237-2239`） | 三态明确：可处理 / 提交中 / 结果不确定（附核查入口） | 状态条 + 重试 |
| 2.5 | 决定提交无触觉反馈 | 决定提交与结果返回各一次触觉反馈 | `sensoryFeedback` |
| 2.6 | 访客时长选项折叠进 Menu（`RoomFeatures.swift:2270-2288`） | 时长直接以分段按钮呈现 | 分段选择 |

## 3. AI 回复

| # | 现状 | 优化指标 | 落地 |
|---|---|---|---|
| 3.1 | 无流式，整段替换（`RoomStore.swift:1981-1993`） | 文本增长时保持同一气泡、尾部光标闪烁、气泡高度连续过渡 | 增长检测 + 光标 |
| 3.2 | 代码块无语言标签、无复制、无高亮，`fixedSize` 不随字号（`RoomFeatures.swift:1958-1966`） | 代码块：语言标签 + 一键复制 + 等宽字号随 Dynamic Type + 圆角 10 | 代码块升级 |
| 3.3 | 表格等结构整段降级纯文本（`RoomAgentMarkdown.swift:44`） | 至少识别表格并以可滚动表格渲染，否则保持可读回退 | 表格渲染 |
| 3.4 | 引用仅 2pt 竖条，标题层级弱 | 引用块带底色与圆角；标题按层级分级 | 块样式 |
| 3.5 | Agent 身份只有名字（`RoomFeatures.swift:1733-1735`） | 名字 + Agent 徽标；与人类气泡在形状与色上可区分 | 身份标签 |
| 3.6 | 思考过程/工具调用完全不展示 | 至少展示「正在思考/正在调用工具」阶段行 | 阶段行 |

## 4. 对方的回复动效

| # | 现状 | 优化指标 | 落地 |
|---|---|---|---|
| 4.1 | **没有 typing 指示**（全仓无实现） | 对方/Agent 生成中显示三点气泡（直径 3→4.5、周期 0.7s、相位差），reduceMotion 时静态 | `RoomTypingIndicator` |
| 4.2 | 入场只有 offset+opacity，且未受 reduceMotion 门控（`RoomFeatures.swift:616-619`） | 弹簧入场（缩放 0.92→1 + 上移 + 淡入），reduceMotion 降级为淡入 | 入场动效 |
| 4.3 | Agent 忙碌只有静态 caption（`RoomFeatures.swift:1885-1896`） | 阶段文字 + 呼吸点动画 | 阶段行 |
| 4.4 | 触觉仅发送一次（`RoomFeatures.swift:1203`） | 收到消息、表情、长按菜单、滑动回复、审批决定各有恰当触觉 | 触觉矩阵 |
| 4.5 | 表情添加无动效 | 表情计数变化弹跳 | 表情动效 |

## 5. 对方的图标（头像）

| # | 现状 | 优化指标 | 落地 |
|---|---|---|---|
| 5.1 | 人类占位是 5 张固定插画，Agent 是 SF Symbol/PNG，两套体系（`RoomPortrait.swift:68-126`） | 统一头像体系：圆形 + 语义底色；人类用姓名首字母 + 稳定渐变；Agent 用图标 + 细环 | 头像重写 |
| 5.2 | 群头像 3 人时 2×2 留空、顺序与加入无关（`RoomPortrait.swift:88-104`） | 2/3/4 人各有紧凑拼贴；顺序稳定 | 群拼贴 |
| 5.3 | 图片失败后永久占位，无重试入口（`RoomPortrait.swift:110-116`） | 失败显示首字母占位并在可见时重试 | 失败态 |
| 5.4 | 聊天气泡内头像 22pt 且在组首（`RoomFeatures.swift:1730`） | 34pt、组尾对齐（Telegram 惯例），名字只在组首 | 布局 |
| 5.5 | 状态角标 13/8pt 比例随意（`RoomDirectoryViews.swift:109-126`） | 角标随头像尺寸等比，带描边环 | 角标 |

## 6. 滑动的手感

| # | 现状 | 优化指标 | 落地 |
|---|---|---|---|
| 6.1 | 横向滑动只揭示时间戳，连续比例无吸附（`RoomChatInteraction.swift:85-136`） | 改为 Telegram 式**滑动回复**：右滑出现回复箭头、越过阈值触发并触觉反馈、松手弹簧回弹 | `RoomMessageSwipe` |
| 6.2 | 列表滑动只有 Pin/Archive，禁止全滑（`RoomDirectoryViews.swift:46-54`） | 更多动作 + 允许全滑触发主操作 | 列表滑动 |
| 6.3 | 滚动定位用 `.snappy`，无新消息计数（`RoomFeatures.swift:232`） | 贴底时新消息弹簧跟随；离底时出现计数胶囊，点击平滑回底 | 滚动 |
| 6.4 | 键盘避让无专门处理 | 输入框与键盘同步、交互式收起 | `safeAreaInset` |

## 7. 聊天的审美与品味

| # | 现状 | 优化指标 | 落地 |
|---|---|---|---|
| 7.1 | 聊天背景纯色（`RoomFeatures.swift:306`） | 极淡渐变 + 细微纹理，深浅色各自调校 | 背景 |
| 7.2 | 文本 `.body` + lineSpacing 3 | 正文 16pt、行距 2–3pt；次要信息 11–13pt；层级靠字重与透明度 | 排版 |
| 7.3 | 调色板 13 色硬编码十六进制 | 语义 token 化（气泡/背景/分隔/强调），深浅色对比度 ≥ 4.5:1 | 主题 |
| 7.4 | 无空态设计 | 空会话有引导（头像 + 一句话 + 建议动作） | 空态 |
| 7.5 | 发送者名字统一灰色 | 每位发送者稳定色（Telegram 风格），Agent 用强调色 | 名字色 |

## 验收方式

- 模拟器（iPhone 17 Pro / iOS 26.4）构建通过并安装，聊天页截图前后对比。
- `swiftc` 主机测试继续通过（模型层未改动的部分）。
- `xcodebuild test` 的 `AgentRoomUITests` 关键用例（时间分隔、发送、长按、引用）不回归。
- 每一项落地后在本文标注状态：已改 / 部分 / 未改。
