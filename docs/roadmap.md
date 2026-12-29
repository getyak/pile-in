# Pile In 路线图

[账号会话](personal/account-im.md)已接入 Friends 的文字日志和统一 Scout。旧工作区按来源确认迁移。富媒体、工具与专用配对通道仍有独立边界。

## 当前版本与验证范围

请在 [getyak/pile-in 的发布页](https://github.com/getyak/pile-in/releases)选择版本，核对对应的安装包、SHA-256 和 `release.json`。本机构建和正式分发使用不同的[签名与更新流程](../apps/desktop/README.md#macos-updates)。

- [Mac alpha.43](releases/0.2.0-alpha.43.md) 在「Agent 工作」集中查看任务进度、待处理事项、交付和分步用量。iPhone 0.1.18 (23) 可从配对会话跟踪正在执行的定时任务。
- [Mac alpha.42](releases/0.2.0-alpha.42.md) 手机同步和 Mac 间共享 Agent 目录时，按批读取会话状态，减少对消息收发的影响。
- [Mac alpha.41](releases/0.2.0-alpha.41.md) 刷新联系人时只读取一次会话历史，缩短长记录账号收发消息时的等待。
- [Mac alpha.40](releases/0.2.0-alpha.40.md) 让点击和键盘发送后能继续输入。好友私信与群聊在确认前保持气泡位置，重连后按服务端指定的时间重试。
- [Mac alpha.39](releases/0.2.0-alpha.39.md) 在本机私聊和私有群聊中向视觉 API 模型传入实际图片，支持多图相册、PDF 前三页、视频抽帧和本机短语音转写。
- [Mac alpha.38](releases/0.2.0-alpha.38.md) 在来源 Mac 的账号会话中直接添加图片、文件和语音。粘贴或拖入后可预览，确认发送前可逐个移除。
- [Mac alpha.37](releases/0.2.0-alpha.37.md) 包含上一版的名片和会话改进。Mac 退出账号时即使先显示加载状态，也会在登录入口出现后恢复键盘焦点。
- [Mac alpha.36](releases/0.2.0-alpha.36.md) 优化了名片、模型选择、联系人和会话操作。在「我」中返回时，键盘焦点回到刚才操作的按钮。
- [Mac alpha.35](releases/0.2.0-alpha.35.md) 修复了退出期间误报离线、后台刷新覆盖手动重连的问题。工作区连接异常时会区分服务停止、通信失败和超时。
- [Mac alpha.34](releases/0.2.0-alpha.34.md) 和 iPhone 0.1.17 (22) 与 Web 共用账号的 Pile In Bot 云端对话。官方服务默认使用 DeepSeek，无需连接个人电脑。
- [Mac alpha.33](releases/0.2.0-alpha.33.md) 将断线提示和重连入口放在标题栏，保留聊天和草稿的位置。未保存的更改优先显示。
- [Mac alpha.32](releases/0.2.0-alpha.32.md) 在侧栏显示「更新」和下载进度。点击一次，校验完成并等待任务结束后自动重启。Core 与本地连接器版分别检查同渠道更新。
- [Mac alpha.31](releases/0.2.0-alpha.31.md) 在加密会话中加载更早的消息时保留阅读位置和草稿，好友 Agent 使用统一的聊天输入框。[发布页](https://github.com/getyak/pile-in/releases/tag/v0.2.0-alpha.31)提供签名、公证和校验信息。
- [Mac alpha.30](releases/0.2.0-alpha.30.md) 增加了浏览器与 Mac 窗口工具，在本机 DSH 私聊中可开启实验性自动审核。Apple Silicon 版 Core 的签名、公证和校验信息见[对应发布页](https://github.com/getyak/pile-in/releases/tag/v0.2.0-alpha.30)的 `release.json`。
- 个人桌面支持[加密 Matrix 会话](matrix-events.md)和[普通好友服务](personal/friends.md)。旧 Go 桥接的 `nocrypto` 构建仅描述[兼容栈](legacy-matrix.md)。
- [原生 iPhone 客户端](../apps/ios/README.md)已有独立实现。编译、真机验收与公开分发各自记录。

## 历史基线 · 2026-11-12 · v0.2.0-alpha.1

以下表格保留 GET-519 当时的实现与规划。后续版本以对应发布说明和验收记录为准。

| 方向 | 当前状态 | 证据入口 |
| --- | --- | --- |
| 独立公开仓库与 Mac Alpha | Apple Silicon ZIP、SHA-256 和来源回执已发布；ad-hoc 签名，未公证。 | [Release](releases/0.2.0-alpha.1.md) |
| 首次向导 | Scout 默认会话、固定产品头像、合格本机后端选择、配置说明和引导卡；打开时不调用模型。 | [引导设计](superpowers/specs/2026-11-12-roo-launch-design.md)、发布记录 |
| 联系人与聊天 | 明确采用、角色配置、私聊/群聊、连续问题、正文进度、表情/静默和草稿恢复。 | [Messenger](personal/messenger.md)、对应后端/浏览器测试 |
| 本机助手管理 | 五种原生 CLI 探测、官方版本目录、独立安装/升级和更多 ACP 文字会话；元数据自动更新，安装由用户发起。 | [助手管理](personal/assistant-management.md)、GET-552 的协议/生命周期/界面验收 |
| 决定与恢复 | 请求来源、版本化决定、精确任务/工具预览、原回执核查与停止未确认保护。 | [API](api.md)、[详细设计](detailed-design.md) |
| 共同作品 | 共同方案、分工、权限、不可变版本、本机预览与交付/接受记录。 | [使用说明](personal/artifact-coauthoring.md)、[共创验收](personal/artifact-coauthoring-acceptance-2026-11-11.md) |
| 自有服务器和 Mac | 节点接入、选定 CLI 联系人共享、来源/在线状态和原任务恢复。 | [服务器节点](personal/remote-nodes.md)、[Mac 共享](personal/peer-devices.md) |
| 可选目标与调度 | 每位 Agent 的目标和本机调度；默认关闭，退出或休眠时不承诺派发。 | [目标验收](personal/agent-goals-acceptance.md) |
| 独立测试资料 | 重开引导、测试身份轮换、原资料恢复；外部 CLI 账号仍可能共用。 | [测试说明](personal/testing.md) |

实现表不是所有服务真实账号的通过清单。公开首发已记录一条真实 Codex 向导对话和具体原生包检查；连接器、其他模型、跨设备与共创证据按各自记录的提交和场景阅读。模拟返回不补足未知的账号或设备验收。

### 当时的后续计划

完整范围、代码区域、失败情形和完成标准见[架构演进实施方案](plans/architecture-evolution.md)。

| 顺序 | 交付 | 验收重点 |
| --- | --- | --- |
| 1 | 收拢工作区应用入口，简化传输层 | 原路由、事务、通知、幂等和退出行为不变。 |
| 2 | 收拢运行接受、通道与恢复规则 | 配置漂移、同端点多绑定、取消和未知结果不重复外发。 |
| 3 | 联系人提议/申请生命周期 | 保存、发送、对方接受、可调用分别有真实回执；撤销和过期有效。 |
| 4 | 一致备份与隔离恢复 | 原身份、对象、密钥和未决状态完整，保留回退。 |
| 5 | Developer ID、公证及真实升级，再接更新器 | 干净 Mac 安装/上一公开版本升级，原资料与凭据连续。 |
| 6 | 根据测量整理 Messenger 状态接口 | 长列表、草稿、焦点、输入法和窄屏返回保持正确。 |

一、二提供后续入口的共同规则。macOS 已接入 GitHub Releases 检查和[版本 tag 发布流程](../apps/desktop/README.md#macos-updates)。应用内安装需要先安装经过公证的 Developer ID 版本。

### 当时待设计的范围

- 联系人后端会话与增量上下文：[GET-556 设计提案](superpowers/specs/2026-11-14-contact-conversation-context-design.md)已整理独立归属、能力核验、增量回执和权限失效规则，产品实现与真实后端验收待后续任务。
- 自建好友服务提供好友身份、双向申请与真人私信。跨所有者的 Agent 工具授权、限额与独立执行会话仍待完善。
- 人与人的网络消息投递及离线收件；当前人类联系人主要用于本机记录。
- 多台桌面的数据库同步、冲突合并和设备身份迁移；不能靠同步活动 SQLite 文件实现。
- 原生移动端、推送、云中转和多用户托管；保留 Expo/Matrix 代码不代表已经发布这些能力。
- 第三方服务的实际账号校准和长期兼容；每个服务单独确定可用接口与验收范围。

## 交付口径

未来开发使用新仓库 main、独立 issue/PR 和适用 CI。代码合并、源码测试、实际包、账号、设备、公开下载和 Apple 公证分别记账。验收缺失的事项保留进行中或明确待处理，不按文档勾选项推定完成。

不保留旧路线中的周数估算作为承诺。原 Matrix 任务、旧 API 观察及历史决定保存在[旧路线图](roadmap-history.md)，兼容代码的实际维护入口见 [Matrix 说明](legacy-matrix.md)。

## 旧仓库已合并功能补迁移（GET-547）

[完整台账](migrations/agentstudio-merged-features.md)逐项核对旧仓库 52 个已合并 PR。补回访客群协作、群便笺与小游戏、只读项目目录与链接、Scout 组队配置、双人私聊/三人建群及动漫真人头像。群图像沿用自动成员拼接；新版审批、Scout 身份、MCP 和目录隐私边界保持，由相同回归共同验证。旧自动公开和模型直接建群已改为明确确认，不能通过补迁移绕过新的决定流程。

- Contact context rollout: ordinary private Pi 0.85.1 chats now own independent cold-resumed sessions and immutable incremental manifests, with source/audience invalidation, silent-turn dependency inheritance and read-only completion recovery. Execution details distinguish prompt transport savings from provider token use. Codex/Claude/ACP/A2A and project/public/shared/goal/coauthor/legacy paths remain compatible; their persistent-session contracts and automatic summarization are not enabled.
