# 多语言术语表

机器初稿必须先对照本表，人工校对以本表为准。一个概念只用一个译名；需要新术语时，先改本表再翻译。
术语表按界面出现频率排序，词频来自 `apps/personal/src`（2026-12-13，基线 `1e298ab6`）。

## 1. 核心术语

| 简体中文 | English | 繁體中文 | 日本語 | 词频 | 备注 |
| --- | --- | --- | --- | --- | --- |
| 聊天 | Chats | 聊天 | チャット | 165 | 导航项用复数 |
| 联系人 | Contacts | 聯絡人 | 連絡先 | 114 | 不用「アドレス帳」 |
| 会话 | Conversation | 對話 | 会話 | 166 | 单个对话；不用「スレッド」 |
| 群聊 | Group chat | 群組聊天 | グループチャット | 81 | |
| 私聊 | Direct chat | 私訊 | ダイレクトチャット | 26 | |
| 好友 | Friends | 好友 | フレンド | 264 | 互相通过的好友；「追蹤」是关注 |
| 好友码 | Friend code | 好友碼 | フレンドコード | 13 | |
| 关注 | Follow | 追蹤 | フォロー | 17 | 与好友区分显示 |
| 拉黑 | Block | 封鎖 | ブロック | — | |
| 名片 | Card | 名片 | カード | 88 | 「Agent 名片」= Agent card |
| 邀请 | Invitation | 邀請 | 招待 | 122 | |
| 成员 | Member | 成員 | メンバー | 30 | |
| 备注 | Note | 備註 | メモ | — | 联系人备注 |
| 标签 | Label | 標籤 | ラベル | 22 | |
| 置顶 | Pin | 置頂 | ピン留め | 31 | |
| 静音 | Mute | 靜音 | ミュート | — | |
| 归档 | Archive | 封存 | アーカイブ | 20 | 台湾用语用「封存」 |
| 未读 | Unread | 未讀 | 未読 | 20 | |
| 草稿 | Draft | 草稿 | 下書き | 69 | |
| 回复 | Reply | 回覆 | 返信 | 80 | |
| 引用 | Quote | 引用 | 引用 | 13 | 引用回复 |
| 分享 | Share | 分享 | 共有 | 110 | |
| 复制 | Copy | 複製 | コピー | 51 | |
| 链接 | Link | 連結 | リンク | 68 | |
| 审批 | Approvals | 審批 | 承認 | 67 | 导航项用复数 |
| 待处理 | Needs attention | 待處理 | 要対応 | 25 | 审批收件箱的分类 |
| 权限 | Permission | 權限 | 権限 | 46 | |
| 撤销 | Revoke | 撤銷 | 取り消し | 48 | 「撤销权限」= 権限の取り消し |
| 工具 | Tool | 工具 | ツール | 98 | |
| 任务 | Task | 任務 | タスク | 50 | |
| 接力 | Handoff | 接力 | 引き継ぎ | — | 任务接力 |
| 作品 | Artifact | 作品 | 成果物 | 58 | |
| 交付 | Delivery | 交付 | 納品 | 20 | 「读交付」= 納品を読む |
| 版本 | Version | 版本 | バージョン | 74 | |
| 原文 | Source document | 原文 | 原文 | — | |
| 阅读 | Reading view | 閱讀 | 閲覧 | — | |
| 资料库 | Library | 資料庫 | ライブラリ | — | |
| 工作区 | Workspace | 工作區 | ワークスペース | 68 | |
| 工作目录 | Working directory | 工作目錄 | 作業ディレクトリ | 16 | |
| 项目 | Project | 專案 | プロジェクト | 22 | 台湾用语用「專案」 |
| 记忆 | Memory | 記憶 | 記憶 | 12 | |
| 连接 | Connection | 連線 | 接続 | 237 | |
| 设置 | Settings | 設定 | 設定 | 66 | |
| 通知 | Notification | 通知 | 通知 | — | |
| 搜索 | Search | 搜尋 | 検索 | 41 | |
| 刷新 | Refresh | 重新整理 | 更新 | 40 | |
| 登录 | Sign in | 登入 | ログイン | 109 | |
| 退出 | Sign out | 登出 | ログアウト | 22 | |
| 设备 | Device | 裝置 | デバイス | 119 | |
| 配对 | Pair | 配對 | ペアリング | 14 | |
| 二维码 | QR code | QR Code | QRコード | — | |
| 运行中 | Running | 執行中 | 実行中 | — | |
| 已完成 | Completed | 已完成 | 完了 | 16 | |
| 失败 | Failed | 失敗 | 失敗 | 26 | |
| 发现 | Discover | 探索 | 見つける | 16 | 导航项 |

### 1.1 阶段 1 新增术语

「运行来源与远程节点」一批引入的术语，词频尚未统计；后续批次沿用同一译名。

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 运行器 | Runner | 執行器 | ランナー | 设备上运行的 `runner.mjs` |
| 配对码 | Pairing code | 配對碼 | ペアリングコード | |
| 远端 | Remote | 遠端 | リモート | |
| 节点 | Node | 節點 | ノード | 另一台设备或服务器 |
| 主机 | Host | 主機 | ホスト | 运行 Agent 的机器 |
| 访问令牌 | Access token | 存取權杖 | アクセストークン | |
| 发行版 | Distribution | 發行版 | ディストリビューション | WSL 发行版 |
| 伙伴 | Partner | 夥伴 | パートナー | 本机发现里的「已有伙伴」 |
| 内存 | Memory | 記憶體 | メモリ | |
| 磁盘 | Disk | 磁碟 | ディスク | |

### 1.2 「连接与集成」新增术语

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 凭据 | Credentials | 憑證 | 認証情報 | 访问凭据 |
| 认证 | Authentication | 認證 | 認証 | 与授权区分 |
| 授权 | Authorization | 授權 | 認可 | 浏览器授权 |
| 范围 | Scope | 範圍 | 範囲 | MCP 访问范围 |
| 资料整理 | Document organizing | 資料整理 | 資料整理 | 本地资料整理 |

### 1.3 「发现、助手目录与聊天工具」新增术语

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 发现 | Discover | 探索 | 見つける | 「发现」页标题，沿用导航标签 |
| 助手目录 | Assistant catalog | 助手目錄 | アシスタントカタログ | |
| 接入方式 | Access method | 接入方式 | 接続方式 | |
| 适配器 | Adapter | 轉接器 | アダプター | ACP 适配器 |
| 原生助手 | Native assistant | 原生助手 | ネイティブアシスタント | |
| 许可证 | License | 授權條款 | ライセンス | |
| 维护者 | Maintainers | 維護者 | メンテナー | |
| 费用 | Fee | 費用 | 費用 | |
| 租户 | Tenant | 租戶 | テナント | 服务租户 |
| 名片 | Card | 名片 | カード | Agent 名片 |
| 公开目录 | Public directory | 公開目錄 | 公開ディレクトリ | |
| 聊天工具 | Chat tools | 聊天工具 | チャットツール | |
| 快捷工具 | Quick tools | 快捷工具 | クイックツール | |
| 内置 | Built-in | 內建 | 組み込み | 内置 MCP 工具 |
| 识别 | Detect | 辨識 | 判別 | 识别地址 |

### 1.4 「网页 Agent 聊天」新增术语

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 云端助手 | Cloud assistant | 雲端助手 | クラウドアシスタント | |
| 聊天记录 | Chat history | 聊天紀錄 | チャット履歴 | |
| 待发消息 | Pending message | 待發訊息 | 送信待ちのメッセージ | |
| 处理方 | Processor | 處理方 | 処理先 | 云端处理方 |
| 排队 | Queue | 排隊 | 待機 | 排队中的消息 |
| 额度 | Quota | 額度 | 枠 | 体验额度 |
| 草稿 | Draft | 草稿 | 下書き | |
| 附件 | Attachment | 附件 | 添付ファイル | |
| 截断 | Truncated | 截斷 | 省略 | 回复已截断 |

### 1.5 「网页工作区外壳」新增术语

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 工作区 | Workspace | 工作區 | ワークスペース | |
| 导航 | Navigation | 導覽 | ナビゲーション | 工作区导航 |
| 账号设置 | Account settings | 帳號設定 | アカウント設定 | |
| 加密会话 | Encrypted conversations | 加密對話 | 暗号化会話 | |
| 归档 | Archive | 封存 | アーカイブ | 沿用会话列表的既有译法 |
| 置顶 | Pinned | 置頂 | ピン留め | |
| 共享 | Shared | 共享 | 共有 | 与我共享 |
| 官方群 | Official group | 官方群 | 公式グループ | |
| 邀请 | Invitation | 邀請 | 招待 | 待接受邀请 |
| 草稿 | Draft | 草稿 | 下書き | |
| 排队中 | Waiting in the queue | 排隊中 | 待機中 | 回合状态 |
| 处理中 | Being processed | 處理中 | 處理中 | 回合状态 |
| 待核查 | Needs checking | 待查核 | 要確認 | 复用既有键 |
| 图片 | Image | 圖片 | 画像 | |
| 附件 | Attachment | 附件 | 添付ファイル | |

### 1.6 「Matrix 聊天输入框」新增术语

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 回复 | Reply | 回覆 | 返信 | 回复 {name} |
| 引用 | Quote | 引用 | 引用 | 仅引用 |
| 发送状态 | Sending status | 傳送狀態 | 送信状態 | |
| 重试 | Retry | 重試 | 再試行 | 重试原消息 |
| 放弃重试 | Give up the retry | 放棄重試 | 再試行をやめる | |
| 提及 | Mention | 提及 | メンション | 提及好友 |
| 名片 | Card | 名片 | カード | 发送名片 |
| 群 Agent | Group Agent | 群組 Agent | グループ Agent | |
| 好友 Agent | Friend Agent | 好友 Agent | フレンド Agent | |
| 主动接话 | Speak up on their own | 主動接話 | 自ら発言 | |
| 私聊消息 | Private messages | 私聊訊息 | ダイレクトメッセージ | |
| 草稿 | Draft | 草稿 | 下書き | |
| 回答 | Answer | 回覆 | 回答 | 简中「回答」与繁中「回覆」不对称，待确认 |

### 1.7 「作品工作区」新增术语

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 作品 | Artifact | 作品 | 成果物 | 沿用 creation 命名空间 |
| 预览 | Preview | 預覽 | プレビュー | |
| 版本 | Version | 版本 | バージョン | |
| 活动 | Activity | 活動 | アクティビティ | |
| 权限 | Permissions | 權限 | 権限 | |
| 共享 | Share | 分享 | 共有 | 简中「共享」与繁中「分享」不对称，待确认 |
| 交付 | Delivery | 交付 | 納品 | 最新交付 |
| 工作版本 | Working version | 工作版本 | 作業中のバージョン | |
| 回执 | Receipt | 回執 | 受領確認 | 文件操作回执待核查 |
| 正文 | Body | 正文 | 本文 | |
| 方案 | Plan | 方案 | プラン | 每轮的修改范围由对应方案授权 |
| 归档 | Archived | 封存 | アーカイブ | 复用 chatlist.archive.showArchived，繁中渲染为「已封存」 |

### 1.8 「Matrix Agent 名片」新增术语

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 名片 | Card | 名片 | カード | Agent 名片 / 联系人名片 |
| 简介 | Bio | 簡介 | 自己紹介 | 复用 contacts.editor.description；日语用于 Agent 名片略生硬，待确认 |
| 技能 | Skills | 技能 | スキル | 已分享的技能 |
| 运行信息 | Runtime information | 執行資訊 | 実行情報 | |
| 运行位置 | Where it runs | 執行位置 | 実行場所 | |
| 配置模型 | Configured model | 設定模型 | 設定モデル | |
| 服务提供方 | Service provider | 服務提供商 | サービス提供元 | |
| 分享者 | Sharer | 分享者 | 共有者 | |
| 申请对话 | Request a chat | 申請對話 | 会話申請 | 复用 social.card.requestChat |
| 继续对话 | Continue the conversation | 繼續對話 | 会話を続ける | |
| 只读协作 | Read-only collaboration | 唯讀協作 | 読み取り専用の協作 | |

### 1.9 「Matrix 会话」新增术语

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 房间密钥 | Room keys | 房間金鑰 | ルームキー | |
| 加密历史 | Encrypted history | 加密歷史 | 暗号化履歴 | |
| 密钥文件密码 | Key file passphrase | 金鑰檔案密碼 | キーファイルのパスフレーズ | |
| 聊天邀请 | Chat invitation | 聊天邀請 | チャットへの招待 | |
| 显示名 | Display name | 顯示名稱 | 表示名 | |
| 待确认 | Pending confirmation | 待確認 | 確認待ち | 英文为避开 runs.activity.waitingInput.label 而改写 |
| 撤回 | Withdraw | 撤回 | 取り消す | 与 iOS 既有键同文 |
| 尚未退出的会话 | Chats you have not left yet | 尚未退出的對話 | まだ退出していない会話 | |
| 已归档联系人 | Archived contacts | 已封存的聯絡人 | アーカイブ済みの連絡先 | |
| 加密群聊 | Encrypted group chat | 加密群組聊天 | 暗号化されたグループチャット | |
| 核验 | Verification | 核驗 | 検証 | 繁中「核對／核驗」混用，待统一 |
| 验证码 | Verification code | 驗證碼 | 認証コード | |
| 置顶消息 | Pinned message | 置頂訊息 | ピン留めメッセージ | 与 iOS 既有键同文 |
| 加密附件 | Encrypted attachment | 加密附件 | 暗号化された添付ファイル | |
| 托管服务器 | Managed server | 託管伺服器 | 托管サーバー | 日语「托管」偏直译，建议「管理サーバー」 |
| 暂离 | Away | 暫離 | 離席中 | Matrix unavailable；日语建议「不在」 |
| 群 Agent | Group Agent | 群組 Agent | グループ Agent | 与 iOS 既有键同文 |
| 聊天内调用授权 | In-chat call permission | 聊天內呼叫授權 | チャット内の呼び出し許可 | |

## 2. 不翻译

产品名与协议名保持原样：Pile In、Agent、Codex、Claude Code、Pi、Matrix、MCP、ACP、A2A、Live Activity、TestFlight、macOS、iOS。
代码标识符、URL、文件路径、JSON 字段名同样不翻译。

### 2.1 协议与行为依赖的中文（不翻译）

以下中文不是界面文案，改动会破坏协议或行为，迁移时必须保持原样：

- 桌面欢迎语 `welcomeContactCaption`（`apps/desktop/src/shared/official-welcome.ts`）作为 Matrix join `reason` 发送，并在桌面与 `apps/matrix-web` 两侧按相等比较，是协议标识符。
- 聊天正文里的线缆占位符 `[图片]` / `[附件]`（`apps/personal/server/friends-message-content.mjs` 等）随消息持久化，改动会破坏历史消息与客户端解析。
- `apps/personal/server/group-routing.mjs` 的中文路由正则与 `agent-avatar.mjs` 按中文角色词取头像色：中文在这里是行为依据。
- `apps/personal/server/chat-tools.mjs` 的 `preview.params.arguments` 中文键名（操作 / 发起人 / 群名 / 成员 / 分工 / 附件）由界面与模型共读，改名需要单独设计。

## 3. 语气与写法

- **简体中文**：沿用现有界面措辞，不为了翻译而改写既有文案。
- **繁體中文**：用台湾用语（設定、聯絡人、專案、搜尋、登入、登出、封存、追蹤、回覆、重新整理），避免简体字形。
- **日本語**：界面标签用名词短语，说明与错误用丁寧語（です・ます）；产品化概念用片假名。
- **English**：标签用 sentence case，避免只有内部才懂的缩写。

## 4. 当前取值与待你确认

以下四项目前按推荐值执行（询问超时后自动选中，**尚未由你确认**），改动只需改本表与相关目录：

1. **Agent**：全部语言保持原文 `Agent`；备选是日语用「エージェント」。
2. **繁体地区**：按台湾用语。
3. **作品 / 交付**：日语用「成果物」对应 Artifact、「納品」对应 Delivery；是否改用「作品」待定。
4. **好友**：日语用「フレンド」；备选「友人」。

## 5. 变更规则

- 新术语先加到本表，再写进 `packages/i18n/src/catalogs/`。
- 改译名要同时改所有命名空间，并在一个 PR 里完成。
- 机器初稿与本表冲突时以本表为准；本表未覆盖的词在 PR 里列出来一起定。
