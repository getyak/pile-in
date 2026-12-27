# 多语言（i18n）设计：英文、简体中文、繁体中文、日语

本文是 Pile In 全系统多语言的契约：语言集合、唯一文案源、各端接入方式、迁移顺序、门禁与验收标准。
第 12 节写明当前分支已经落地什么、还差什么，其余章节是后续 PR 必须遵守的规则。

## 1. 目标与范围

目标：整个系统（含官网）可以完整切换英文、简体中文、繁体中文、日语；不留硬编码文案，不留半翻译界面。

| 面 | 目录 | 必须覆盖的内容 |
| --- | --- | --- |
| 个人工作间界面（Web 与桌面渲染层共用） | `apps/personal/src` | 全部界面文案、aria-label、时间与数字格式 |
| 桌面主进程 | `apps/desktop/src/main`、`src/shared` | 应用菜单、原生对话框、更新与配对提示、系统通知 |
| 移动端 | `apps/mobile/src` | 全部界面文案 |
| iPhone 客户端 | `apps/ios` | 应用界面、Live Activity、推送文案 |
| 个人工作间服务端 | `apps/personal/server` | 面向用户的错误、通知、推送、Agent 名片默认文案 |
| 官网 | `apps/marketing` | 首页、指南、Agent 页、SEO 元数据、语言互链 |
| 文档 | `README*`、`docs/` | 按需新增繁体与日文版本 |

不在范围内：用户生成的内容、Agent 自己回复所用的语言（由 Agent 与其配置决定）、第三方 SDK 内部文案、给模型的提示词（见 6.5）。

## 2. 现状证据

基线：`getyak/pile-in` 的 `main`（提交 `1e298ab6`）。全仓库没有 i18n 框架，也没有 locale 目录。

| 面 | 中文出现处 | 既有机制 |
| --- | --- | --- |
| `apps/personal/src` | 171 个文件、36 505 处（不含 `pinyin-data.ts` 的 21 006 条拼音数据） | 无；文案硬编码，时间格式写死 `zh-CN` |
| `apps/personal/server` | 189 个文件、36 203 处 | 无；混有面向用户的文案与给模型的提示词 |
| `apps/desktop/src` | 24 个文件、6 017 处 | 无；主进程菜单与原生对话框是中文 |
| `apps/mobile/src` | 5 个文件、363 处 | 无；其余界面是英文 |
| `apps/ios` | `Sources` 仅 4 处中文 | `Support/zh-Hans.lproj/Localizable.strings` 840 条，键是英文原文；`Info.plist` 只声明 `en`、`zh-Hans`；`project.yml` 只把 `zh-Hans.lproj` 当资源 |
| `apps/marketing` | 两个中文页 | 5 条路由，`hreflang` + `sitemap.mjs` + `seo.test.mjs` |
| `e2e` | 0 处 | 全部按 `data-testid` 选择，切换语言不会让 e2e 失效 |

结论：主界面是简体中文源，其余客户端是英文源。任何"用英文原文当键"的方案都会让简体中文界面被迫改写，因此本设计采用稳定 ID（见第 4 节）。

## 3. 语言集合与标识

| 语言 | 包内 `Locale` | `<html lang>` / Intl | 官网目录 | `hreflang` | `og:locale` | iOS `.lproj` |
| --- | --- | --- | --- | --- | --- | --- |
| 英文 | `en` | `en` | 根目录 | `en` | `en_US` | `en` |
| 简体中文 | `zh-Hans` | `zh-Hans` | `zh-cn/` | `zh-CN` | `zh_CN` | `zh-Hans` |
| 繁体中文 | `zh-Hant` | `zh-Hant` | `zh-tw/` | `zh-TW` | `zh_TW` | `zh-Hant` |
| 日语 | `ja` | `ja` | `ja/` | `ja` | `ja_JP` | `ja` |

回退链：`zh-Hant → zh-Hans → en`、`zh-Hans → en`、`ja → en`。繁体先回退到简体，因为繁体读者能读简体；回退只在翻译未补齐时生效，覆盖门禁（第 9 节）会推动补齐。

## 4. 架构

唯一文案源是 `packages/i18n` 里的 TypeScript 目录（命名空间 × 语言）。各端产物：

- Web、桌面渲染层、移动端：直接打包同一个包。
- 服务端：Node 直接 `import` 同一个包的构建产物。
- iOS：由 `scripts/generate-ios-strings.mjs` 生成各 `.lproj/Localizable.strings`。
- 官网：保持人工维护的静态页，但由 `apps/marketing/locales.mjs` 登记"页面 × 语言"并由测试校验。营销长文不适合键值化。

不引入 i18next / react-intl：需求只有插值、复数、回退与格式化，自建约 400 行即可，并且必须同时在 Node 服务端、Electron 主进程、React Native 与 iOS 生成器里可用。

### 4.1 ID 规范

- ID 形如 `namespace.key`（`nav.chats`、`settings.language`、`time.yesterday`），是稳定标识，不随文案改写。
- 键集合由英文目录定义；其它语言用 `satisfies NamespaceCatalogs<keyof typeof en>` 约束，缺键或多余键直接编译失败。
- 复数消息写成对象，`other` 必填：`{ one: "{count} unread message", other: "{count} unread messages" }`。
- 插值只支持 `{name}`；暂不支持 ICU 的性别、嵌套复数与内联日期（见第 11 节）。

### 4.2 共享包 API

```ts
import { createTranslator, dateTimeFormat, resolveLocale, namespaces } from "@agentstudio/i18n";

const { t } = createTranslator({ locale: "ja", namespaces });
t("nav.unread", { count: 3 });                       // 未読メッセージ 3 件
dateTimeFormat("ja", { dateStyle: "long" }).format(d); // 按语言格式化，且按语言+选项缓存
resolveLocale({ candidates: ["zh-TW"] });              // "zh-Hant"
```

导出：`locales`、`localeMetadata`、`fallbacks`、`localeChain`、`intlTag`、`isLocale`、`matchLocale`、`parseAcceptLanguage`、`resolveLocale`、`createTranslator`、`interpolate`、`placeholders`、`dateTimeFormat`、`numberFormat`、`coverage`、`coverageSummary`、`namespaces`、`MessageId`。

约束：包内不得引入 DOM、Node 或 React Native API（与 `@agentstudio/core` 同一条规则）。

## 5. 语言偏好

- 偏好值是 `Locale` 或 `"system"`。
- 解析顺序：用户选择 → 系统语言（`navigator.languages` / `Accept-Language` / `NSLocale` / Electron `app.getLocale()`）→ 应用回退。
- **迁移期默认保持简体中文**：在覆盖率达标之前，"跟随系统"是可选项而不是默认值，否则英文系统会看到英文导航加中文正文的混合界面。覆盖率 100% 之后把默认改为 `"system"`。
- 迁移期切换语言会看到部分翻译的界面（已迁移的命名空间跟随语言，其余仍是简体中文），这是分阶段迁移的必然中间态；语言页签的说明文案必须如实写明默认语言，不要声称正在跟随系统。
- 跨端同步属于账号偏好（见第 7 节）。

## 6. 各端接入

### 6.1 个人工作间界面（`apps/personal`）

- `src/i18n.ts`：模块级语言状态。`activeLocale()`、`localePreference()`、`setLocalePreference()`、`subscribeLocale()`、`t()`，偏好存 `localStorage["pile-in.locale"]`，并在切换时同步 `document.documentElement.lang`。
- `src/use-i18n.ts`：用 `useSyncExternalStore` 绑定，组件在语言变化时重渲染。
- `src/LanguageSettings.tsx`：设置里的"语言"页签。
- 不用 Provider 的原因：personal 有多个入口（`main`、`friends`、`guest`、`web`、`privacy`），桌面又直接 `import { App } from "@agentstudio/personal/ui"`；模块状态不需要改任何入口，非 React 代码（时间格式化）也能读同一语言。
- 时间与数字：一律改用 `dateTimeFormat(activeLocale(), …)`，禁止再写死 `"zh-CN"`。
- 迁移单位：一个命名空间一个 PR，PR 内同时补齐四种语言。

### 6.2 桌面主进程

菜单、原生对话框、更新与配对提示、系统通知都要走同一个包。主进程需要知道当前语言：把语言偏好写进 `userData` 下的偏好文件，主进程与渲染层读同一份；未选择时用 `app.getLocale()`。

### 6.3 移动端（Expo）

使用同一个包。语言偏好存本地安全存储，系统语言用 `expo-localization`（新增依赖需单独评估）。Hermes 的 `Intl.PluralRules` 与 `Intl.DateTimeFormat` 需要在真机上验证后再放量。

### 6.4 iPhone 客户端

- 阶段一（零 Swift 改动）：`pnpm --filter @agentstudio/i18n generate:ios` 以英文原文为键，把目录合并进各 `.lproj/Localizable.strings`；已有条目保留，不重排。新增 `.lproj` 必须同时改 `apps/ios/project.yml`（应用与 Live Activity 两个 target 的 resources）和 `Support/Info.plist` 的 `CFBundleLocalizations`，生成器会检查并提醒。
- 阶段二（可选）：把 `Sources` 里 169 处 `Text("…")` 迁移到稳定 ID；复数改用 `.stringsdict` 或 SwiftUI 的复数语法。迁移用 codemod 加人工复核，单独一个 PR。
- Live Activity 与推送文案走同一批目录。

### 6.5 个人工作间服务端

- 面向用户的字符串（错误、通知、推送、Agent 名片默认文案）必须按**接收者**的语言生成，语言来源：请求的 `Accept-Language` → 账号语言偏好 → 默认。
- **给模型的提示词、系统提示与工具描述不翻译**，否则会改变 Agent 行为。服务端中文里有相当一部分属于这一类，迁移前必须先分类。
- Node 直接 `import { createTranslator, namespaces } from "@agentstudio/i18n"`（构建产物）。

### 6.6 官网

- 沿用每语言独立静态目录：`/guide/`、`/guide/zh-cn/`、`/guide/zh-tw/`、`/guide/ja/`。
- `apps/marketing/locales.mjs` 登记"页面 × 语言"；`locales.test.mjs` 校验：声明与磁盘、`sitemap.mjs` 的路由一致；`<html lang>`、canonical、`og:locale` 正确；多语言页面的 `hreflang` 对称并带 `x-default`；同时打印还缺哪些语言。
- 新增一个语言页要同时改：`vite.config.js` 的 input、`sitemap.mjs` 的 routes、`public/sitemap.xml`、页面间的 `hreflang` 与语言切换链接。
- 首页目前没有 `hreflang` 交替，首页多语言化时必须补上。

### 6.7 文档

`README` 与 `docs/` 已有英文与简体中文；繁体与日文按需新增，规则与官网相同（独立文件 + 互链 + 在 `docs/README.md` 登记）。

## 7. 跨端同步

跨端产品准则要求偏好跟随账号同步，语言偏好同样属于账号偏好：

- 账号级：`locale` 随 Pile In 账号资料同步，任一端修改后其它端读到同一结果；服务端通知与推送按接收者账号的语言生成。
- 设备级：未登录时用系统语言。
- 冲突：以最后写入为准。

当前骨架只落地设备级（本地存储）。账号级同步需要扩展好友服务的账号资料与设置存储，属于单独的设计与 PR。

## 8. 迁移顺序

| 阶段 | 内容 | 结束条件 |
| --- | --- | --- |
| 0（本次） | 共享包、语言页签、导航与时间文案、覆盖检查、iOS 生成器、官网语言登记、本设计 | 四语言在导航、设置、时间上可切换；`pnpm test` 通过 |
| 1 | personal 界面全量，按命名空间拆成多个 PR | personal 源码无硬编码中文 |
| 2 | 服务端用户文案与桌面主进程 | 错误、通知、菜单、对话框四语言齐全 |
| 3 | iOS：补 `ja`、`zh-Hant`、`en` 的 `.lproj` 并接入工程；可选的 ID 迁移 | 四个 lproj 齐全且被工程加载 |
| 4 | 移动端 | 四语言可切换 |
| 5 | 官网繁体与日文页面、首页多语言 | `locales.test.mjs` 与 `seo.test.mjs` 通过 |

量级参考：personal 约 36 500 处、server 约 36 200 处（需先分类）、desktop 约 6 000 处、iOS 840 条加 169 处字面量、mobile 363 处。翻译用机器初稿加人工校对；动手前先定术语表（Agent、审批、资料库、工作区、好友码等），否则同一概念会出现多种译法。

## 9. 质量门禁

- `packages/i18n` 的单元测试：四语言键齐全、无空串、占位符与英文一致（`coverage()`）。
- 类型门禁：`satisfies NamespaceCatalogs<keyof typeof en>` 让缺键在编译期失败。
- 新增 lint：禁止在 personal、mobile、desktop 源码里出现中文字面量，迁移期间按目录逐步收紧。
- e2e 继续只按 `data-testid` 选择；语言相关断言只检查 testid 与 `document.documentElement.lang`。
- 术语表 [`docs/personal/i18n-glossary.md`](i18n-glossary.md) 已建立，机器初稿与人工校对都以它为准；翻译记忆随阶段 1 补充。

## 10. 验收标准

1. personal（Web 与桌面）下切换四种语言：导航、设置、时间、未读徽标的 aria-label 全部跟随，`<html lang>` 同步。
2. 切换后刷新保持；选择"跟随系统"后系统语言变化能跟随。
3. 服务端返回的错误与通知按接收者的语言生成。
4. iOS 四个 `.lproj` 齐全且被工程加载。
5. 官网四种语言页面互链，`locales.test.mjs` 与 `seo.test.mjs` 通过。
6. 覆盖检查 0 缺项。
7. 账号级同步落地后：同一账号在 Web 改语言，桌面与移动端读到同一结果。

## 11. 风险与未决

- 目前不支持完整 ICU 语法（性别、嵌套复数、内联日期）；需要时再引入 `intl-messageformat`，接口保持不变。
- 繁体回退到简体只是权宜，覆盖门禁会推动补齐。
- Hermes 的 Intl 支持需要真机验证。
- 服务端中文必须人工分类为"用户文案"与"模型提示词"，误翻译提示词会改变 Agent 行为。
- 账号级语言同步涉及好友服务协议变更，需要单独设计与兼容策略。
- 日语敬语级别、繁体台湾用语（聯絡人、設定）需要人工校对，不能只靠机器翻译。

## 12. 本次已交付与未交付

已交付（分支 `codex/i18n-foundation`）：

- `packages/i18n`：语言表与元数据、检测与回退、翻译器（插值与复数）、Intl 格式化缓存、覆盖检查、三十七个命名空间（`nav`、`common`、`settings`、`time`、`preferences`、`chatlist`、`approvals`、`creation`、`timeline`、`runs`、`task`、`message`、`contacts`、`profile`、`social`、`friends`、`composer`、`sharing`、`card`、`runner`、`nodes`、`discovery`、`connections`、`mcp`、`assistants`、`quicktools`、`webchat`、`webworkspace`、`matrixchat`、`artifactworkspace`、`matrixagentcard`、`matrixconversations`、`messenger`、`matrixagents`、`library`、`agentprofile`、`workdirs`）的四语言文案、单元测试、iOS 生成脚本。
- `apps/personal`：`i18n.ts`、`use-i18n.ts`、`LanguageSettings.tsx`；导航栏与时间模块改为按语言渲染；设置新增"语言"页签；阶段 1 的第一个命名空间「设置与偏好」（偏好对话框的标题、页签、聊天回应、记忆、运行说明、桌面通知）已四语言化；阶段 1 的第二个命名空间「会话列表」（筛选与搜索、行状态与无障碍标签、置顶、归档、空状态、会话菜单）已四语言化，`MessengerNavigation.tsx` 不再含硬编码中文；阶段 1 的第三个命名空间「审批收件箱」（分类筛选、状态页签、审批与访客状态、来源会话、时间标签、发送者身份、空状态）已四语言化；阶段 1 的第四个命名空间「审批详情」（来源卡片、决定标题、范围与字段标签、回执、授权状态、审批说明）已四语言化，日期与字符计数改用当前语言的 Intl 格式化；关系审批（好友申请、群聊邀请、Agent 授权的条目与详情）也已四语言化，`RelationshipApprovals.tsx` 不再含硬编码中文；作品协作（方案卡片与状态、时间线卡片、所有者权限与执行审核）已四语言化，`CreationCard.tsx` 与 `ArtifactOwnerReview.tsx` 不再含硬编码中文；会话时间线（排队与群聊阶段标签、Tormie 笔记统计、运行状态与操作、群聊卡片、引用与回复气泡、roomie 观察来源、未派发提示）已四语言化，`ConversationTimeline.tsx` 不再含硬编码中文，日期与数字改用当前语言的 Intl 格式化；执行记录与投递状态（运行状态文字、恢复动作、原始回执、上下文派发、工具调用、投递回执、Agent 活动状态）已四语言化，`ConversationDetails.tsx`、`conversation-status.ts` 与 `ConversationMessageStatus.tsx` 不再含硬编码中文，`dev/conversation-status.test.mjs` 显式固定语言并新增一条跟随语言的用例；任务卡与 Agent 工作（卡片状态与步骤、交付、Agent 工作分组与行动、消息复制与发送）已四语言化，`task-card.ts`、`TaskCard.tsx`、`agent-work.ts`、`AgentWorkPanel.tsx`、`ChatMessage.tsx` 不再含硬编码中文，`apps/desktop/test/task-card.test.ts` 与 `agent-work.test.ts` 显式固定语言并新增一条跟随语言的用例；联系人编辑与群成员选择（可用状态、联系人来源、头像图标与颜色、联系人编辑器的字段与提示、群成员选择的搜索筛选、空状态、成员与响应策略）已四语言化，`MessengerDialogs.tsx` 不再含硬编码中文，`ContactAvatar.tsx` 的头像图标名称改为按语言渲染，`MyProfile.tsx` 与 `Messenger.tsx` 改用同一个可用状态函数；我的名片与账号（我的 Agent 与好友可见性、加密聊天账号、Pile In 账号卡片的八种登录状态、名片分享与预览、退出登录）已四语言化，`MyProfile.tsx`、`ProfileHomeAccount.tsx` 与 `ContactAvatar.tsx` 不再含硬编码中文，`ProfileHomeAccount.tsx` 的账号状态文案由常量记录改为按语言渲染的函数；公开名片与分享入口（关注统计与操作、代表 Agent 与作品示例、名片编辑器的字段与校验、邀请落地页与分享字段）以及在线状态文案已四语言化，`SocialProfile.tsx`、`FriendShare.tsx` 不再含硬编码中文，`contact-presence.ts` 的状态与就绪文案改为按语言渲染，`apps/personal/server/contact-presence.test.mjs` 与 `a2a-presence.test.mjs` 显式固定语言并新增一条跟随语言的用例；好友群（群列表与新建、群聊消息与输入框、群内共享 Agent、置顶与退出）已四语言化，`FriendsGroups.tsx` 不再含硬编码中文；composer 共享提示（控制字符与粘贴溢出）已四语言化，`composer-text.ts` 与 `composer-emoji.ts` 不再含硬编码中文，`dev/composer-text.test.mjs` 与 `dev/composer-emoji.test.mjs` 显式固定语言并新增一条跟随语言的用例；分享管理（好友服务连接、分享对象与有效期、续期与撤销、访客审批、分享状态、名片引导编辑）已四语言化，`AgentShareControls.tsx`、`AgentShareStatus.tsx` 与 `AgentShareOnboarding.tsx` 不再含硬编码中文；Agent 名片页（落地页、对话与待发消息、共享名片、开场问题）已四语言化，`AgentShareCard.tsx`、`AgentShareMessages.tsx` 与 `SharedAgentProfile.tsx` 不再含硬编码中文；运行来源与远程节点（本机运行器的状态与接入步骤、运行器对话、远端节点列表与邀请表单、A2A 连接表单、本机助手发现与主机状态）已四语言化，`PairedRunnerPanel.tsx`、`paired-runner-api.ts`、`RemoteNodes.tsx`、`RemoteAgentSetup.tsx` 与 `HostDiscovery.tsx` 不再含硬编码中文，运行器与节点的时间改用当前语言格式化；连接与集成（Agent 来源、本机助手、个人服务、地址与工具连接、浏览器授权、MCP 访问范围）已四语言化，`Connections.tsx` 与 `MCPAccess.tsx` 不再含硬编码中文，运行时间与授权等待时间改用当前语言格式化；发现页、助手目录与聊天工具（搜索与粘贴地址、连接预览、公开目录、助手目录的安装与详情、聊天内工具面板）已四语言化，`Discovery.tsx`、`AssistantManagement.tsx` 与 `QuickChatTools.tsx` 不再含硬编码中文（`Discovery.tsx` 的三个公开目录快捷词同时是搜索词，保留原文），助手目录的检查时间改用当前语言格式化；网页 Agent 聊天（云端与远程 Agent 会话、发件箱、聊天记录搜索、输入框提示）已四语言化，`WebAgentChat.tsx` 不再含硬编码中文；网页工作区外壳（导航、Agent 页、账号设置页、会话收件箱与欢迎指南）已四语言化，`WebSignedWorkspace.tsx` 不再含硬编码中文（官方群名按界面语言通过 `timeline.officialGroupName` 显示，Matrix 房间名本身保持不变）；Matrix 聊天输入框（引用预览、发送恢复提示、Agent 提及选择器、发送按钮与上下文提示）已四语言化，`MatrixChatComposer.tsx` 不再含硬编码中文；作品工作区（作品头部、预览/文件/版本/活动/权限页签、共享对话框）已四语言化，`ArtifactWorkspace.tsx` 不再含硬编码中文，版本时间改用当前语言格式化；Matrix Agent 名片（名片详情、运行信息、对话权限状态与申请入口、联系人名片弹窗）已四语言化，`MatrixAgentCard.tsx` 不再含硬编码中文；Matrix 会话（房间列表、联系人名片、连接与加密设置、好友目录、密钥备份、邀请与核验卡片、聊天头部与置顶消息）已四语言化，`MatrixConversations.tsx` 不再含硬编码中文；会话外壳（导航与列表、联系人与审批入口、输入框的追加与撤回、工具调用续跑提示、欢迎页与测试模式）已四语言化，`Messenger.tsx` 不再含硬编码中文；Matrix Agent 列表与聊天（Agent 房间、审批与授权、调用期限与状态、作品与工作区编辑、群内 Agent 面板、Agent 聊天与身份编辑）已四语言化，`MatrixAgents.tsx` 不再含硬编码中文；好友（好友资料与聊天、好友群、邀请链接、收件人确认、诊断步骤）已四语言化，`Friends.tsx` 不再含硬编码中文，好友与群消息的时间改用当前语言的 Intl 格式化；资料库（资料列表与筛选、搜索条件解析、资料预览、收藏、共创群聊与 Agent 交接）已四语言化，`ArtifactLibrary.tsx`、`LibraryMaterialView.tsx` 与 `ArtifactAgentHandoff.tsx` 不再含硬编码中文（`library-query.ts` 的搜索匹配正则按规则保留）；Agent 资料与设置（资料页、Agent 名片、角色 SOUL、模型与思考深度、调度、头像编辑器、用量与来源标签）已四语言化，八个文件不再含硬编码中文；网页工作区子页（工作区对话、Agent 来源、审批预览与复核、分享管理、摘录发送）已四语言化，六个文件不再含硬编码中文；工作目录与工具（工具面板、目录列表与选择器、引导、摘录与文件分享）已四语言化，七个文件不再含硬编码中文。日期改用当前语言的 Intl 格式化。
- 第三轮八个命名空间（`playrooms`、`roomie`、`requests`、`owneractivity`、`federated`、`localagents`、`groupchat`、`dining`）已四语言化：共创房间与 Roomie、Agent 邀请与好友请求、主人活动与联邦名片与本机 Agent 选择器、群聊协作与聚餐。`PlayRoom.tsx`、`Playrooms.tsx`、`RoomieChat.tsx`、`ReceivedAgentInvitations.tsx`、`SentAgentRequests.tsx`、`ReceivedAgentResumePage.tsx`、`WebFriendRequests.tsx`、`WebAgentAccessRequests.tsx`、`WebFriendThread.tsx`、`OwnerAgentActivity.tsx`、`OwnerAgentActivitySharing.tsx`、`FederatedAgentCards.tsx`、`LocalAgentPicker.tsx`、`GroupCollaboration.tsx`、`GroupGuestConversation.tsx`、`GroupArtifacts.tsx`、`GroupInvitationMessage.tsx`、`GroupRoster.tsx`、`group-types.ts`、`FriendDining.tsx` 不再含硬编码中文（群邀请正文、公开角色说明与发给模型的指令按术语表 §2.1 保留中文）；`local-agent-choices.mjs` 的状态与原因改为按语言渲染，并新增 `statusId` 判别值取代按中文比较；访客页标题按语言设置。
- 第四轮前四个命名空间（`agentworkspace`、`toolaccess`、`devices`、`integrations`，并扩展 `agentprofile`、`matrixagents`、`task`）已四语言化：Agent 工作区编辑与工具权限、设备分享与账号会话与集成、任务组队。`AgentWorkspaceEditor.tsx`、`AgentWorkspaceActions.tsx`、`AgentToolAccess.tsx`、`agent-avatar.ts`、`matrix-agent-checklist.ts`、`DeviceSharing.tsx`、`DesktopUpdateControl.tsx`、`WebAccountSessions.tsx`、`web-account-sessions.ts`、`NangoConnect.tsx`、`CcSwitchInventory.tsx`、`TaskTeam.tsx` 不再含硬编码中文；`apps/personal/server/matrix-agent-checklist.test.mjs`、`local-agent-choices.test.mjs`、`web-device-revocation.test.mjs` 显式固定语言。
- 第四轮后四个命名空间（`contactprefs`、`friendmedia`、`chatmedia`、`append`，并扩展 `card`）已四语言化：联系人标签与偏好、好友图片与媒体、聊天媒体与表情与置顶与回应、追加选项与补充状态、Matrix 名片分享正文。`ContactLabels.tsx`、`FriendContactPreferences.tsx`、`MatrixContactPreferences.tsx`、`matrix-contact-preference.ts`、`FriendImage.tsx`、`FriendMedia.tsx`、`friend-media.ts`、`FriendReply.tsx`、`FriendPendingMessage.tsx`、`account-conversation-draft.tsx`、`group-avatar-image.ts`、`MatrixMedia.tsx`、`VoiceRecording.tsx`、`ComposerEmojiButton.tsx`、`Markdown.tsx`、`ConversationPanels.tsx`、`MessageReactions.tsx`、`ChatAttachmentContent.tsx`、`ChatPins.tsx`、`WebWorkspace.tsx`、`WebConversationOptions.tsx`、`append-options.ts`、`conversation-state.ts`、`matrix-contract.ts` 不再含硬编码中文（`WebWorkspace.tsx` 的诊断 `step="读取账号"` 只进支持报告，保留中文）；`apps/desktop/test/append-options.test.ts` 与 `federated-matrix-messages.node.test.ts` 显式固定语言。
- 第五轮命名空间 `friendsign`（54 键）已四语言化：好友服务的传输与回执错误、登录方式按钮、邮箱验证码流程、好友入口页外壳。`friends-diagnostics.ts`、`friend-api.ts`、`friends-provider.ts`、`FriendsFailure.tsx`、`FriendsSignIn.tsx`、`friends-main.tsx`、`friends-account-state.ts` 不再含硬编码中文；诊断报告正文按术语表 §2.1 保留中文，但其中的 `step` 与 `Friends.tsx` 一致改为按语言渲染；`WebWorkspace.tsx` 的诊断 `step` 改用既有键 `friends.step.readAccount`；`friends.html` 的静态 `<title>` 保持中文，运行时由 `friends-main.tsx` 按语言设置。
- 第六批（阶段 1 收尾）把 `apps/personal/src` 剩余 24 个文件的 40 条界面文案迁入既有命名空间（新增 30 键、复用 6 键，未新建命名空间）：`ChatWebLink.tsx`、`ContactDirectoryRow.tsx`、`ContactSharedAgents.tsx`、`ContactStatusDetails.tsx`、`DesktopOwnedWorkspaces.tsx`、`DraftAttachments.tsx`、`ErrorBoundary.tsx`、`FriendHistory.tsx`、`FriendsAccount.tsx`、`GroupAvatarEditor.tsx`、`MatrixAgents.tsx`、`MatrixMentionText.tsx`、`api.ts`、`conversation-preferences.ts`、`conversation-reading.ts`、`discovery-types.ts`、`friend-draft-handoff.ts`、`friend-message-content.ts`、`matrix-draft.ts`、`received-agent-resume.ts`、`use-local-conversation-unread.ts`、`use-received-conversations.ts`、`web-agent-api.ts`、`web-main.tsx` 不再含界面中文（`friend-draft-handoff.ts` 的两条指令解析正则按术语表 §2.1 保留）。`HostDiscovery.tsx` 改为渲染目录值 `discovery.status.savedConnection`，服务端下发的 `statusLabel` 与其测试未动。
- 桌面端语言通道（分支 `codex/i18n-desktop`，见 §13.2）：`Settings.locale`、`shared/locale.ts` 的语言归属者、`PERSONAL_IPC.locale`（个人工作间渲染层镜像偏好，档案没有选择时采纳主进程存下的选择）、`MATRIX_IPC.locale` / `MATRIX_IPC.localeChanged`（旧 Matrix 运行时跟随主进程）、语言变化时重建菜单。迁移期默认仍是简体中文。
- 服务端请求级语言（阶段 2 第三步的底座）：`apps/personal/server/i18n.mjs`（`AsyncLocalStorage` + 缓存翻译器 + `withRequestLocale`）、`index.mjs` 的请求入口包裹、客户端与桌面代理的 `Accept-Language` 请求头；`apps/personal/server/i18n.test.mjs` 四项覆盖无请求回退、按请求渲染、未知语言与协商头被忽略、语言不外泄。后续迁移进度见下文。
- 服务端目录骨架与语言中立信号（阶段 2 第四步的底座）：`packages/i18n/src/catalogs/server/` 的五个空命名空间 `servercore`、`serverrun`、`serverchat`、`serverfriends`、`serverconnect` 经 `serverNamespaces` 单独导出，客户端包与 iOS 生成器都不加载它们，`apps/personal/server/i18n.mjs` 的翻译器同时包含客户端与服务端命名空间。`APIError` 增加第五个参数 `hint`，错误体在存在时带 `error.hint`；MCP 握手被拒时的 `integration_auth_required` / `integration_auth_rejected` 带 `hint: "browser_authorization"`，`integration-errors.ts` 不再按中文消息判断。`GET /api/approvals` 的 `source` 增加 `unverified`，`approval-identity.ts` 不再比较「来源待核对」。`desktopstatus` 的两条日语译文修正（一条混入阿拉伯文、一条混入「不必」）。
- 服务端文案迁移第一波（分支 `codex/i18n-desktop`）：`index.mjs` → `servercore`（135 键）、`runtime.mjs` → `serverrun`（86 键）、`messenger.mjs` 与 `decisions.mjs` → `serverchat`（129 键）、`mcp-oauth.mjs` / `mcp-sdk.mjs` / `integrations.mjs` / `nango.mjs` / `a2a-transport.mjs` / `agent-call-permissions.mjs` → `serverconnect`（131 键），服务端目录从 0 键增至 **481 键**，四语言全覆盖，`serverfriends` 仍是空骨架。以 `d4809610` 为基线的反向核对四个分组均 `missing 0`；十个源文件的状态码与错误码序列逐个比对未变；简中渲染与原串逐字相同。`TOOL_PRESETS` 的 `description` / `account` 改为取值时求值的 getter，`index.mjs` 的 `readToolPresets()` 每次请求读取，连接预设文案随请求语言变化；预设名 `Exa 搜索` 会作为连接名落库，保留原文。`oauth.pageHead` 把 `<meta …><title>` 整段放进目录，浏览器授权页标题随之本地化。存疑措辞见术语表 §1.23。
- 服务端文案迁移第二波（分支 `codex/i18n-desktop`）：`creation-service.mjs` / `artifact-store.mjs` / `artifact-api.mjs` / `artifact-tools.mjs` / `material-api.mjs` → `serverrun`（149 键）、`chat-tools.mjs` / `playrooms.mjs` / `roomie.mjs` / `roomie-context.mjs` / `roomie-executor.mjs` → `serverchat`（144 键）、`remote-nodes.mjs` / `desktop-sharing.mjs` / `agent-card-host.mjs` / `agent-card-sharing.mjs` / `agent-directory-a2a.mjs` / `federated-agent-host.mjs` / `federated-agent-utility.mjs` / `federated-agent-directory.mjs` / `federated-agent-artifacts.mjs` / `federated-workspace-edits.mjs` / `matrix-own-agent.mjs` / `host-discovery.mjs` → `serverconnect`（130 键）、`friends-*.mjs` 十四个文件 → `serverfriends`（102 键），服务端目录从 481 键增至 **1006 键**，四语言全覆盖，`serverfriends` 不再是空骨架。以 `6a14bc60` 为基线的反向核对四个分组均 `missing 0`（检查 173 / 220 / 163 / 157 条，按规则保留 9 / 59 / 18 / 27 条）；36 个源文件的状态码与错误码序列 409 对逐个比对未变。存疑措辞见术语表 §1.24。
- 客户端目录校对（同一分支）：修正 **30 条繁体简体泄漏**（`agentprofile`、`chatlist`、`chatmedia`、`common`、`contacts`、`friends`、`matrixchat`、`message`、`playrooms`、`requests`、`webworkspace`）与 **48 条日语未翻译或混入繁体字**（`assistants`、`chatlist`、`chatmedia`、`common`、`connections`、`contacts`、`discovery`、`friends`、`matrixagents`、`matrixchat`、`message`、`nodes`、`profile`、`requests`、`webworkspace`）。复扫结果：繁体含简体专用字 0 条、日语含非日语汉字 0 条、日语含繁体专用字 0 条；客户端目录 61 个命名空间 / 4502 键四语言全覆盖，占位符 0 不一致。
- 渲染层残留界面中文（同一分支）：发现页三个公开目录快捷词改为「显示按语言渲染、点击仍搜索原中文词」（`discovery.page.shortcut.image` / `.web` / `.flights`）；群邀请正文进目录并按发送方语言渲染（`groupchat.invitation.body`），`GroupInvitationMessage.tsx` 改为只凭被抹去令牌的邀请链接识别，历史中文正文与 iOS 自己的本地化模板都仍能识别（iOS 不按正文文本识别邀请，它按服务端状态生成本地化摘要）；好友关系的判别值由「好友 / 互相关注」改为语言中立的 `friend` / `mutual`（只作真值判断）。这三项是问卷超时自动选中的推荐项，不是你的答复。
- 桌面端文案（阶段 2 第二步）：`apps/desktop/src` 的 26 个文件 / 544 行中文迁入七个新命名空间 `desktopmenu`、`desktopdialog`、`desktopnotification`、`desktopupdate`、`desktopstatus`、`matrixsetup`、`matrixclient`，目录从 54 个命名空间 / 4038 键增至 **61 个 / 4498 键**，四语言全覆盖。菜单、对话框、通知策略、更新提示、主进程与共享模块的用户可见错误、Matrix 渲染层错误都按语言渲染；`federated-matrix.ts` 的 `field()` 段名改为消息 id（简中仍渲染 `无效的 名称`），`matrix-host.ts` 的多行提问拆成带/不带「部分」两条完整消息，登出通知的句号分隔符也进了目录。`apps/desktop/test/federated-matrix-host.node.test.ts` 直接 import 迁移后的宿主并断言简中原文，是逐字不变的运行时证据。个人工作间渲染层的启动失败页改用 `apps/personal/src/i18n.ts` 的 `t`（桌面 `shared/locale.ts` 在该渲染层没有归属者，导入时会把语言固定成简体中文）。
- 命名空间从三十七个增至五十三个。六个新目录的繁体与日语经人工校对修正 204 处，`groupchat` 的繁体与日语重写 73 处，`playrooms.scope.note` 的繁体串字一并修正；校对确定的房内用语见术语表 §3.1。
- `apps/marketing`：`locales.mjs`、`locales.test.mjs` 与 `test` 脚本；首页、Agent 页与指南页补齐四种语言共十二个页面语言组合，演示文案抽到 `src/demo-copy.js` 并按页面语言选取，`sitemap.mjs`、`public/sitemap.xml`、`public/llms.txt` 与 `vite.config.js` 登记全部路由，`seo.test.mjs` 改为按语言登记遍历；新增 `docs/getting-started.zh-TW.md` 与 `docs/getting-started.ja.md`。
- 本设计文档与文档索引、client test ID 的更新。

- 服务端请求错误补充：`servererrors` 覆盖设备配对、审批、账号、工作目录、附件和会话恢复等 API 错误。另由 `serveractions` 处理工具范围、群聊邀请、项目读取、共同编辑、助手安装和调度校验。请求按语言返回提示，HTTP 状态码和错误码保持不变。无请求上下文时沿用简体中文。覆盖检查同时校验客户端和服务端词条及其占位符。后台任务写入的历史状态、模型指令和命令行提示仍需单独处理。
- 工作区、补充消息、助手安装与访客请求沿用原有错误码和审批选项。内置助手的说明、缺少运行环境时的提示和访客选项在读取时按本次请求语言生成。头像校验模块由浏览器与服务端共享，服务端在接收头像的入口翻译校验错误，避免浏览器导入 Node 的请求上下文。

未交付：`contact-presence.ts`、`contact-directory.mjs` 的中文是与其他层产生的值做比较的字面量，需要跨层配合才能迁移；服务端 `host-discovery.mjs` 下发的 `statusLabel` 与由它拼出的 `reason`（「已保存连接，发送时核对；沿用已有会话。」）仍是中文，客户端已改为渲染目录值；`apps/personal/friends.html` 的静态 `<title>` 与 `lang="zh-CN"` 仍是中文（运行时按语言覆盖）；默认所有者显示名「你」（持久化到服务端，改动涉及数据契约）仍是中文；服务端用户文案的其余文件（第二波后剩 75 个文件 / 792 行含中文，其中包含本轮按规则保留的持久化串与协议串）、`mcp-oauth.mjs` 的「服务没有签发令牌（…）」（嵌套模板，反向核对覆盖不到）与它的 HTML `lang="zh-CN"`（桌面回环回调与移动端回调都不在请求语言作用域内，该页今天在任何语言下都渲染简中）、旧 Matrix 工作区的语言选择入口、`apps/desktop/src/main/worker.mjs` 的启动提示与 `renderer/guest/index.html` 的静态标题、iOS 的 `.lproj`、移动端、账号级同步、lint 规则。

## 13. 阶段 2 范围盘点

盘点基线 `44703418`，只读统计，按"含中文的行"计（不是汉字数）。

### 13.1 `apps/personal/server`

- 189 个文件含中文：3,207 行（36,209 个汉字）。其中 **104 个源文件 / 1,949 行**，**85 个 `*.test.mjs` / 1,258 行**。
- 面向用户的运行时文案约 **1,890 行 / 96 个文件**，主体是 `APIError(status, code, message)`（约 556 处）以及 `thread.summary`、`run.error`、`step.error`、审批卡片文字与默认文案。
- 真正给模型的中文只有约 **30 行 / 16 个文件**（`workspace-guide.mjs`、`agent-scheduler.mjs`、`playrooms.mjs`、`creation-service.mjs`、`roomie.mjs` 等）；大段系统提示本身已是英文（`runtime.mjs`、`play-executor.mjs`、`pile-in-ai.mjs`、`agent-node.mjs`）。`runtime.mjs:142` 的"默认用中文回答"是语言策略，不是文案。
- 命名空间（已定）：服务端文案只进 `packages/i18n/src/catalogs/server/` 下的五个命名空间 `servercore`（路由、存储、登录等无归属消息）、`serverrun`（执行、创建、Agent 配置、调度与工具）、`serverchat`（联系人、消息、聊天工具、群房间、决定与作品）、`serverfriends`（好友账号、群、媒体、移动来源与好友 Agent 宿主）、`serverconnect`（MCP、集成、A2A、远程节点、分享、联邦 Agent 与助手目录）。它们经 `serverNamespaces` 单独导出，客户端与 iOS 生成器不加载。合计约 **1,900 键**（去重后的中文字符串字面量 1,911 条）。**第一波与第二波已交付**：`servercore` 135 键、`serverrun` 235 键、`serverchat` 273 键、`serverconnect` 261 键、`serverfriends` 102 键（合计 1006 键），覆盖 47 个源文件；其余源文件未迁移（第三波候选：`assistant-manager` / `assistant-install` / `agent-workspaces` / `agent-onboarding` / `agent-scheduler`、`group-sharing` / `group-tools` / `group-artifacts` / `append-options` / `unread`、`store` / `vault` / `agent-binding-identity` / `project-resources` / `caller-folder` / `caller-project-result` / `device-network` / `cc-switch` / `contact-names` / `agent-info` / `agent-avatar` / `native-services` / `decision-views` / `provider-approvals`、`mobile-companion` / `paired-runner-cli` / `paired-runner-service` / `paired-runner-worker` / `workspace-agent-chats` / `owned-workspace-*` / `play-network` / `workspace-guide`；第四波候选：`collaboration-runtime` / `local-agents` / `agent-profiles` / `agent-execution-projects` / `acp-client` / `acp-runtime` / `codex-isolation` / `pi-isolation` / `play-executor` / `conversation-*` / `im-participation` / `web-agents` / `mcp-access` / `tool-sessions`）。
- 语言来源：请求与账号同时在作用域的入口是 `index.mjs:764`（主 HTTP 服务）与 `index.mjs:1667`（通用错误体）；只有请求的入口是 `playrooms.mjs`、`desktop-sharing.mjs`、`friends-service.mjs`（第二波后三个 handler 都包了 `withRequestLocale`，`friends-client.mjs` 用 `activeServerLocale()` 把语言转发给好友服务，`friends-provider.mjs` 的 HTML `lang` 跟随请求语言）、`mcp-oauth.mjs:77-81`（它的 HTML 仍写死 `lang="zh-CN"`，桌面回环回调与移动端回调都不在请求作用域内）、`tool-sessions.mjs:41-69`；**既无请求也无账号**的是 `friends-mobile-push.mjs:127`、`agent-scheduler.mjs:136-201`、`web-agents.mjs:463-613`、`assistant-manager.mjs`、`store.mjs:384-430`、`mcp-access.mjs:361-373`、`decisions.mjs:50-78`。
- 服务端目前**没有账号级语言字段**，设计 §7 的"账号语言偏好"这一段没有数据来源；阶段 2 按请求语言与默认回退实现，账号级同步需要单独设计与兼容策略。
- **请求级语言已交付**（分支 `codex/i18n-desktop`）：`apps/personal/server/i18n.mjs` 用 `AsyncLocalStorage` 持有一次请求的语言并缓存四个翻译器，`index.mjs` 的 `http.createServer` 回调整体包在 `withRequestLocale(request.headers, …)` 里。语言来源是 `Accept-Language` 请求头，且**只在它精确等于某个受支持语言时采用**，浏览器自动发的 `en-US,en;q=0.9` 与未知语言一律回退简体中文；没有请求的调用（后台任务、定时任务）同样回退。选 `Accept-Language` 而不是自定义头的原因：服务端没有 OPTIONS/CORS 处理，自定义头会让跨源请求被迫预检而失败。客户端由 `apps/personal/src/api.ts`、`received-agent-resume.ts`、`paired-runner-api.ts`、`friends-account-live.ts` 发 `activeLocale()`，桌面主进程代理 `personal-host.ts` 发 `desktopLocale()`。
- 持久化字符串（`thread.summary`、`run.error`、`step.error`、`decision.title/summary/choices[].label`、`contribution.summary`、`play_job.error`、`agent_control.lastReason`）本轮**不迁移**，按写入时的语言保存；改它们需要数据契约与历史数据迁移，单独设计。
- 不翻译的中文见术语表 §2.1（路由正则、头像取色、线缆占位符、工具参数中文键名、`agent-card-profile.mjs:7` 的默认文案相等判断）。

### 13.2 `apps/desktop/src`

- 基线 26 个文件 / 544 行含中文，几乎全是面向用户的文案（菜单、对话框、通知、更新提示、Matrix 渲染层错误）；桌面端没有给模型的提示词。现已迁完，只剩 3 行（见下）。
- 偏好归属 `main/storage.ts`（`settings.json`）。**语言通道已交付**（分支 `codex/i18n-desktop`）：`Settings.locale` 存 `Locale | "system"`；`shared/locale.ts` 成为主进程与旧 Matrix 运行时的语言归属者（`ownDesktopLocale` / `adoptDesktopLocale` / `setDesktopLocalePreference` / `subscribeDesktopLocale`）；`PERSONAL_IPC.locale` 让个人工作间渲染层把自己的偏好镜像给主进程，并在本机档案没有选择时采纳主进程存下的选择；`MATRIX_IPC.locale`（同步读取）与 `MATRIX_IPC.localeChanged`（变更推送）让旧 Matrix 运行时跟随主进程，preload 在页面模块求值之前就把语言交给 `shared/locale.ts`；语言变化时主进程重建菜单（`installMenu()`）并通知 Matrix 运行时。迁移期默认仍是简体中文：`Settings.locale` 缺省时用 `defaultDesktopLocale`，只有显式选择「跟随系统」才用 `app.getLocale()`。
- **文案已交付**：七个命名空间 `desktopmenu`、`desktopdialog`、`desktopnotification`、`desktopupdate`、`desktopstatus`、`matrixsetup`、`matrixclient` 已填满；`main/index.ts`、`personal-host.ts`、`personal-services.ts`、`personal-notification-policy.ts`、`personal-notifications.ts`、`local-login.ts`、`artifact-files.ts`、`artifact-preview-check.ts`、`connectors/*`、`desktop-updater.ts`、`automation.ts`、`received-agent-card.ts`、`matrix-host.ts`、`shared/federated-matrix.ts`、`shared/matrix-key-file.ts`、`renderer/matrix/*`、`renderer/personal/main.tsx` 不再含界面中文。
- 仍未交付：`main/worker.mjs` 的启动提示（utility process 的纯 `.mjs`，构建只复制它本身、运行时不带 i18n 产物，且该串经 `startup_error` IPC 传给主进程）、`renderer/guest/index.html` 的静态标题（运行时由 `guest.tsx` 覆盖）、`official-welcome.ts` 的 `welcomeContactCaption`（协议标识符，按相等比较；显示用文案已改为 `matrixclient.welcome.caption`）；以及旧 Matrix 工作区自己的语言选择入口（它跟随主进程，但没有界面可改）。

### 13.3 `apps/matrix-web` 与 `apps/mobile`

- `apps/matrix-web`：10 个文件 / 105 行，全部面向用户。需要新增 `@agentstudio/i18n` 依赖，并在运行时设置 `document.documentElement.lang`（`index.html:2` 写死 `lang="zh-CN"`）；`localStorage` 已在用。
- `apps/mobile`：7 个文件 / 43 行，面向用户；其余界面本就是英文，是混合语言应用。需要新增 `@agentstudio/i18n` 与 `expo-localization` 依赖，并在 `app.json` 登记 `CFBundleLocalizations`（en / zh-Hans / zh-Hant / ja）；Hermes 的 Intl 需要真机验证。
- 两个应用目前都不依赖 `@agentstudio/i18n`。

### 13.4 阶段 2 的建议顺序

1. 桌面主进程的语言通道（`Settings.locale` + IPC）与 `desktop*` 命名空间——它同时解锁菜单与通知。
2. 服务端 `apierror` 与既有命名空间扩展，先做有请求作用域的入口，再处理无请求的后台任务。
3. `matrix-web` 与 `mobile` 的依赖与构建配置。
4. 账号级语言同步（需要协议变更，单独设计）。
