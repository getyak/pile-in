# 多语言术语表

机器初稿必须先对照本表，人工校对以本表为准。一个概念只用一个译名；需要新术语时，先改本表再翻译。
术语表按界面出现频率排序，词频来自 `apps/personal/src`（2026-12-13，基线 `1e298ab6`）。

## 1. 核心术语

| 简体中文 | English | 繁體中文 | 日本語 | 词频 | 备注 |
| --- | --- | --- | --- | --- | --- |
| 聊天 | Chats | 聊天 | チャット | 165 | 导航项用复数 |
| 联系人 | Contacts | 聯絡人 | 連絡先 | 114 | 仅指人。自己的 Agent 用「添加」，他人的 Agent 用「邀请」或「申请对话」。混合选择器用「成员」。 |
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
| 来都来了 | Might as Well | 來都來了 | 来たもん勝ち | 官方群显示名；Matrix 房间名保持不变 |
| 反馈小助手 | Feedback Fox | 回饋小幫手 | フィードバックのキツネ | 官方反馈助手的界面显示名；Matrix 账号资料保持不变 |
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

### 1.10 「会话外壳 Messenger」新增术语

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 联系人列表 | Contact list | 聯絡人列表 | 連絡先リスト | |
| 资料列表 | Material list | 資料列表 | 資料リスト | 资料＝material，沿用 chatlist.search.library |
| Agent 工作列表 | Agent work list | Agent 工作列表 | Agent の作業リスト | |
| 审批列表 | Approval list | 審批列表 | 承認リスト | |
| 发送方式 | Send mode | 傳送方式 | 送信方法 | |
| 追加到 {title} | Add to {title} | 追加到 {title} | {title} に追加 | |
| 取回「{text}」 | Take back "{text}" | 取回「{text}」 | 「{text}」買取す | 括号在模板里，英文用直引号 |
| 联系人信息 | Contact information | 聯絡人資訊 | 連絡先の情報 | 不用 Contact details（iOS 已有该键） |
| 分享 Agent | Share the Agent | 分享 Agent | Agent を共有 | iOS 已有 Share Agent |
| 私信 | Private message | 私訊 | プライベートメッセージ | |
| 整理资料 | Organize materials | 整理資料 | 資料を整理 | |
| 测试模式 · 独立资料 | Test mode · Separate data | 測試模式 · 獨立資料 | テストモード · 独立したデータ | |
| 小熊 | Little Bear | 小熊 | くまちゃん | 群主兜底昵称，是否算专名待确认 |
| 让 {name} {action} | Let {name} {action} | 讓 {name} {action} | {name} に {action} | 句式按中文语序拆分 |
| 沿用本会话上下文 | Continuing this conversation's context | 沿用本對話脈絡 | この会話の文脈を引き継ぎます | |

### 1.11 「Matrix Agent 列表与聊天」新增术语

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 仅这次 | This time only | 僅這次 | この 1 回のみ | |
| 24 小时 | 24 hours | 24 小時 | 24 時間 | 复用 sharing.duration.7d / 30d 表示周与月 |
| 长期 | Long-lived | 長期 | 長期 | |
| 待审批 | Pending approval | 待審批 | 承認待ち | |
| 已过期 | Has expired | 已過期 | 期限切れ | |
| 允许期限 | Allowed period | 允許期限 | 許可期間 | |
| 调用状态 | Call status | 呼叫狀態 | 呼び出しの状態 | 调用＝API 调用，英文易误读为电话 |
| 长期有效 | Valid indefinitely | 長期有效 | 無期限で有効 | |
| 撤销 | Revoke the authorization | 撤銷授權 | 認可を取り消す | 英文因撞 iOS 键 Revoke 而展开 |
| 允许主动接话 | Allow proactive replies | 允許主動接話 | 自発的な発言を許可 | |
| 私密调用 | Private call | 私密呼叫 | プライベート呼び出し | |
| 只读协作 | Read-only collaboration | 唯讀協作 | 読み取り専用の協作 | 沿用 matrixagentcard |
| 可申请对话 | Can ask to chat | 可申請對話 | 会話を申し込めます | |
| 已公开技能 | Published skills | 已公開技能 | 公開済みのスキル | |
| 好友的 Agent | A friend's Agent | 好友的 Agent | フレンドの Agent | |
| 名片 | Card | 名片 | カード | 单词按钮；Agent card 是 iOS 既有键 |
| 运行器 | Runner | 執行器 | ランナー | |

### 1.12 「好友」扩展术语

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 好友群 | Friend groups | 好友群 | フレンドグループ | |
| Agent 分享链接 | Agent share link | Agent 分享連結 | Agent の共有リンク | |
| 私信 | Direct message | 私訊 | ダイレクトメッセージ | 与 Messenger 的 Private message 同义不同键 |
| 群聊 | Group conversation | 群聊 | グループチャット | |
| 清理控制字符 | Clean control characters | 清理控制字元 | 制御文字を削除 | |
| 我的好友名片 | My friend card | 我的好友名片 | マイフレンドカード | |
| 对方共享给我 | Shared with me by them | 對方共享給我 | 相手から共有されたもの | 英文因撞 iOS 的 Shared with me 而加后缀 |
| 互相关注 | Following each other | 互相關注 | 相互フォロー | |
| 已关注 | Already following | 已關注 | フォロー済み | 英文因撞 social.stats.following 而加 Already |
| 名片 | Card | 名片 | カード | |
| 邀请链接 | Invitation link | 邀請連結 | 招待リンク | |
| 退出登录 | Sign out of Pile In | 登出 | Pile In からサインアウト | 英文因撞 iOS 的 Sign out 而展开 |
| 原收件人 | Original recipient | 原收件人 | 元の宛先 | |
| 预览好友邀请 | Previewing the friend invitation | 預覽好友邀請 | フレンド招待をプレビュー中 | 诊断步骤，渲染时翻译 |
| 邀请你在 Pile In 加好友。 | invites you to be friends on Pile In. | 邀請你在 Pile In 加好友。 | が Pile In でフレンドに招待しています | 接在加粗名字之后，日语以「が」起句 |

### 1.13 「资料库」新增术语

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 资料 | Material | 資料 | 資料 | 沿用 chatlist.search.library |
| 收藏 | Favorite | 收藏 | お気に入り | 英文与 iOS 既有键同文、简中值相同，合并为空操作 |
| 今天 / 本周 / 上周 | Today / This week / Last week | 今天 / 本週 / 上週 | 今日 / 今週 / 先週 | Today 与 iOS 既有键同文、简中值相同 |
| 时间范围 | Date range | 時間範圍 | 期間 | |
| 自定义时间 | Custom range | 自訂時間 | カスタム期間 | |
| 来源会话 | Source chat | 來源對話 | 出典のチャット | |
| 已解析搜索条件 | Parsed search conditions | 已解析搜尋條件 | 解析された検索条件 | |
| 加载更多 | Load more | 載入更多 | さらに読み込む | |
| 存为作品 | Save as an artifact | 存為作品 | 成果物として保存 | |
| 原消息 | Original message | 原訊息 | 元のメッセージ | |
| 报告 | Report | 報告 | レポート | |
| 共创群聊 | Start a group chat | 發起共創群聊 | 共同制作のグループチャットをはじめる | 日语沿用 creation.proposal.coCreated |
| 讨论会话 | Discussion chat | 討論對話 | 議論用のチャット | |
| 修改要求 | Change request | 修改要求 | 修正要望 | |

### 1.14 「Agent 资料与设置」新增术语

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 运行与计划 | Runs and schedule | 執行與排程 | 実行とスケジュール | |
| 当前目标 | Current goal | 目前目標 | 現在の目標 | |
| 运行方式 | Run mode | 執行方式 | 実行方式 | |
| 固定间隔 | Fixed interval | 固定間隔 | 固定間隔 | |
| 每天定时 | Every day at a set time | 每天定時 | 毎日決まった時刻 | |
| 时区 | Time zone | 時區 | タイムゾーン | |
| 模型与额度 | Model and quota | 模型與額度 | モデルとクォータ | |
| 思考深度 | Thinking depth | 思考深度 | 思考の深さ | 档位：极浅 / 浅 / 中 / 深 / 很深 / 最大 / 超高 / 最快 |
| 账户额度 | Account quota | 帳戶額度 | アカウントのクォータ | |
| 接入能力 | Connection capabilities | 接入能力 | 接続の能力 | |
| 接入详情 | Agent connection details | 接入詳情 | 接続の詳細 | |
| 独立会话 | Separate conversation | 獨立對話 | 独立した会話 | |
| 身份与风格 | Identity and style | 身分與風格 | アイデンティティとスタイル | SOUL.md |
| 采用这个角色 | Adopt this role | 採用這個角色 | この役割を採用する | |
| 头像候选 | Avatar candidates | 頭像候選 | アバターの候補 | 12 个造型名的繁日译法是初稿 |
| 待命 / 思考 / 执行 / 待处理 / 完成 | Standing by / Reflecting / Executing / Waiting / Finished | 待命 / 思考 / 執行 / 待處理 / 完成 | 待機中 / 考慮中 / 実行中 / 待機 / 完了 | 头像状态动效 |

### 1.15 「网页工作区子页」新增术语

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 工作区 Agent | Workspace Agent | 工作區 Agent | ワークスペースの Agent | |
| 来源电脑 | Source computer | 來源電腦 | 接続元マシン | |
| 来源离线 | The source is offline | 來源離線 | 接続元はオフライン | |
| 最近发布 | Last published | 最近發布 | 最終公開 | |
| 确认撤回 | Confirm the revocation | 確認撤回 | 取り消しを確認 | |
| 工作区审批 | Workspace approvals | 工作區審批 | ワークスペースの承認 | |
| 工具调用授权 | Tool call authorization | 工具呼叫授權 | ツール呼び出しの許可 | |
| 应用确认 | App confirmation | 應用程式確認 | アプリの確認 | 繁体按台湾用语「應用程式」 |
| 不执行 | Do not run it | 不執行 | 実行しない | |
| 分享管理 | Share management | 分享管理 | 共有の管理 | |
| 分享截止 | Share expires at | 分享截止 | 共有の期限 | |
| 发送回复摘录 | Send a reply excerpt | 傳送回覆摘錄 | 返信の抜粋を送信 | |
| 核对发送结果 | Check the send result | 核對傳送結果 | 送信結果を確認 | |
| 目录不可用 | Directory unavailable | 目錄無法使用 | ディレクトリを利用できません | |

### 1.16 「工作目录与工具」新增术语

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 怎么称呼你？ | What should we call you? | 怎麼稱呼你？ | あなたのお名前は何ですか？ | |
| 你的名字（选填） | Your name (optional) | 你的名字（選填） | お名前（任意） | |
| 独立测试模式 | Standalone test mode | 獨立測試模式 | 独立テストモード | |
| 专用目录 | Dedicated directory | 專用目錄 | 専用ディレクトリ | |
| 跟随 Agent | Follow the Agent | 跟隨 Agent | Agent に従う | |
| 需重新选择 | Needs to be chosen again | 需要重新選擇 | 選び直す必要があります | |
| 跨设备 | Across devices | 跨裝置 | デバイス間 | |
| 确认转移 | Confirm the move | 確認轉移 | 移動を確認 | |
| 我的其他工作区 | My other workspaces | 我的其他工作區 | ほかのワークスペース | |
| 给伙伴留个位。 | Make room for a partner. | 幫夥伴留個位子。 | パートナーの席を空けておく。 | |
| 分享记忆片段 | Share a memory excerpt | 分享記憶片段 | メモの断片を共有 | |
| 重新核对成员 | Check the members again | 重新核對成員 | メンバーをもう一度確認 | |
| 工作区资料 | Workspace material | 工作區資料 | ワークスペースの資料 | |
| 未能添加文件夹，请重试。 | The folder could not be added; try again. | 未能新增資料夾，請重試。 | フォルダーを追加できませんでした。もう一度お試しください。 | |

### 1.17 第三轮：群聊协作与聚餐、共创房间与 Roomie、Agent 邀请与好友请求、主人活动、联邦名片、本机 Agent 选择器

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 大家 | All of us | 大家 | みんな | 群聊设置页签；英文避开 iOS 的 Everyone |
| 作品 | Works | 作品 | 成果物 | 群作品 |
| 群主（成员角色） | The owner | 主人 | 所有者 | 英文避开 iOS 的 Group owner；与 `timeline.sender.owner`（オーナー）不一致，待统一 |
| 朋友（成员角色） | Friend | 朋友 | フレンド | 复用 `timeline.sender.friend` |
| 公开角色 | Public role | 公開角色 | 公開ロール | 发给 Agent 的角色说明本身不翻译 |
| 共同背景 | Shared context | 共同背景 | 共有の背景 | |
| 默契竞猜 | Shared quiz | 默契競猜 | 以心伝心クイズ | 日语初稿，待确认 |
| 共同便笺 | Shared notes | 共同便箋 | 共通のメモ | 复用 `playrooms.room.notes.title` |
| 待发消息 | Pending message | 待發訊息 | 送信待ちのメッセージ | 复用 `card.pending.label` |
| 清理控制字符 | Clean control characters | 清理控制字元 | 制御文字を削除 | 复用 `friends.chat.cleanControl` |
| 开启网页邀请 | Open the web invitation | 開啟網頁邀請 | ウェブ招待を開く | 复用 `playrooms.action.startNetwork` |
| 聚餐 | Meal | 聚餐 | 食事会 | 日语不用「聚餐」 |
| 饮食条件 | Dietary requirements | 飲食條件 | 飲食条件 | |
| 素食 / 纯素 / 清真 / 犹太洁食 | Vegetarian / Vegan / Halal / Kosher | 素食 / 純素 / 清真 / 猶太潔食 | ベジタリアン / ヴィーガン / ハラール / コーシャ | |
| 无麸质 / 无乳制品 / 无花生 | Gluten-free / Dairy-free / Peanut-free | 無麩質 / 無乳製品 / 無花生 | グルテンフリー / 乳製品不使用 / ピーナッツ不使用 | |
| 出发位置 | Starting point | 出發位置 | 出発地点 | |
| 私下提交条件 | Send my conditions privately | 私下提交條件 | 条件を非公開で提出 | |
| 最近聊过 | Chatted recently | 最近聊過 | 最近話しました | 本机 Agent 选择器 |
| 需要登录 | Sign-in needed | 需要登入 | ログインが必要 | 复用 `contacts.availability.login_required` |
| 已检测到登录配置 | A sign-in configuration was detected | 已偵測到登入設定 | サインイン設定を検出しました | |
| 话题群建议 | Chat group suggestion | 話題群建議 | 話題グループの提案 | Roomie |
| 本机项目的绝对路径 | Absolute path of the local project | 本機專案的絕對路徑 | ローカルプロジェクトの絶対パス | |
| 工作目录、链接与主动推荐 | Working directory, links and proactive suggestions | 工作目錄、連結與主動推薦 | 作業ディレクトリ、リンク、能動的な提案 | |
| 一趟旅行 | a trip | 一趟旅行 | 一つの旅行 | 繁体不用「一車」 |
| 首问需要主人审批 | The first question needs the owner's approval | 首問需要擁有者審批 | 最初の質問には所有者の承認が必要です | 简中「主人」与繁日「擁有者／所有者」不对称，待统一 |
| 尚未收到完整的 Agent 列表。 | The full Agent list has not arrived yet. | 尚未收到完整的 Agent 清單。 | 完全な Agent リストはまだ届いていません。 | 清單 vs 列表待统一 |
| 来房间玩 · Pile In | Come and play · Pile In | 來房間玩 · Pile In | 部屋で遊ぼう · Pile In | 访客页标题 |

### 1.18 第四轮：Agent 工作区与工具权限、设备分享与账号会话与集成、任务组队

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 创作 / 执行 / 协作 / 交流 | Creating / Doing / Teamwork / Talking | 創作 / 執行 / 協作 / 交流 | 作成 / 実行 / チームワーク / おしゃべり | 头像造型名；英文待确认 |
| 等待核查 | Waiting to be checked | 等待核查 | 確認待ち | |
| 使用本地聊天的默认范围 | Use the default scope for local chats | 使用本機聊天的預設範圍 | ローカルチャットの既定の範囲を使う | |
| 撤销此 Agent 对该连接的访问 | Revoke this Agent’s access to this connection | 撤銷此 Agent 對該連線的存取權 | この接続に対するこの Agent のアクセス権を取り消す | |
| 共享中 | Sharing is on | 分享中 | 共有中 | 英文避开 iOS 的 Sharing |
| 撤销 | Revoke the sharing | 撤銷 | 取り消す | 英文避开 iOS 的 Revoke |
| 需要核查 | Needs verification | 需要查核 | 確認が必要 | |
| 会话 {reference} | Session {reference} | 會話 {reference} | セッション {reference} | 繁体沿用 card 的「會話」 |
| 群名 | Name of the group | 群組名稱 | グループ名 | 与 `contacts.group.nameLabel` 的「群名称」不同，待统一 |
| 负责人 | Step owner | 負責人 | 担当者 | 逐步骤负责人 |

### 1.19 第四轮：联系人偏好与好友媒体、聊天媒体与追加选项

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 标签 | Label | 標籤 | タグ | 复用 `requests.filter.label`；术语表此前写 ラベル，本轮新键统一用 タグ，待确认 |
| 笔记 | Contact note | 筆記 | メモ | 英文避开 `groupchat.work.kindNote` 的 Note（便笺） |
| 备注名 | Alias name | 備註名 | 別名 | |
| 收起 | Collapse | 收起 | 閉じる | 折叠の直译是 折りたたむ，此处动作是隐藏预览 |
| 好友私信图片 | Image in a friend message | 好友私訊圖片 | フレンドとのダイレクトメッセージの画像 | 私信按术语表；好友私聊用 ダイレクトメッセージ |
| 移除 {name} | Remove the attachment {name} | 移除 {name} | {name} を削除 | 英文避开 `contacts.group.removeMember` 的 Remove {name}（移除{name}） |
| 点赞 | Like | 按讚 | いいね | 英文避开 iOS 的 Thumbs up（赞） |
| 爱心 | Red heart | 愛心 | ハート | 英文避开 iOS 的 Heart（喜欢） |
| 笑哭 | Tears of joy | 笑哭 | 大笑い | 英文避开 iOS 的 Laugh（大笑） |
| 庆祝 | Celebration | 慶祝 | お祝い | 英文避开 iOS 的 Celebrate |
| 思考 | Thinking face | 思考 | 考え顔 | 英文避开既有 Thinking（正在思考）与 iOS 的 Thinking |
| 已生效 / 已在当前轮生效 / 已在第 {step} 步生效 | Took effect / Took effect in the current round / Took effect at step {step} | 已生效 / 已在當前輪生效 / 已在第 {step} 步生效 | 反映済み / 現在のラウンドで反映済み / ステップ {step} で反映済み | 英文避开 `matrixagents.folder.applied` 的 Applied（已应用） |
| ，校验于 {date} | , verified at {date} | ，校驗於 {date} | 、{date} に検証 | 键保留前导全角逗号，保证简中逐字不变 |
| 语音.{ext} | Voice message.{ext} | 語音.{ext} | 音声.{ext} | 附件文件名按语言，扩展名不变 |
| 分享了 Agent 名片 / 分享了联系人名片 | Shared an Agent card / Shared a contact card | 分享了 Agent 名片 / 分享了聯絡人名片 | Agent 名刺を共有しました / 連絡先カードを共有しました | `card` 扩展；桌面端主进程与旧 Matrix 渲染层由 `apps/desktop/src/shared/locale.ts` 固定简中 |

### 1.20 第五轮：好友登录与诊断

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 好友服务暂时无法连接 | The friend service cannot be reached | 好友服務暫時無法連線 | フレンドサービスに接続できません | 原文无句号，英文也无句号；与下一行整句版并存 |
| 好友服务暂时无法连接，请重试。 | The friend service cannot be reached. Try again. | 好友服務暫時無法連線，請重試。 | フレンドサービスに接続できません。再試行してください。 | |
| 此工作区尚未配置好友服务。 | This workspace has no friend service configured. | 此工作區尚未設定好友服務。 | このワークスペースにはフレンドサービスが設定されていません。 | 与 `profile.status.unconfigured.description`（「尚未连接」）只差配置/连接 |
| 正在验证… | Verifying the code… | 正在驗證… | コードを確認しています… | 英文避开既有 `connections.preset.checking`（Verifying… / 正在核对…） |
| 验证码已发送至 {email}，有效至 {expiry}。 | The verification code was sent to {email}. It is valid until {expiry}. | 驗證碼已傳送至 {email}，有效至 {expiry}。 | 認証コードを {email} に送信しました。{expiry} まで有効です。 | 无到期时间时用 `notice.codeSentWithoutExpiry`（10 分钟内有效） |
| 使用同一邮箱，在各设备上找回好友和名片。 | Use the same email address to find your friends and cards on every device. | 使用同一信箱，在各裝置上找回好友和名片。 | 同じメールアドレスで、各端末のフレンドとカードを見つけられます。 | 中文是祈使句，英文是目的从句 |
| Pile In 用户 | Pile In user | Pile In 使用者 | Pile In ユーザー | 「用户」不在术语表；日文 ユーザー / 利用者 未定 |
| Pile In 好友 | Pile In friends | Pile In 好友 | Pile In フレンド | 与 `contacts.group.pileInFriend`（Pile In friend）简中相同但语义不同 |
| Pile In · 好友 | Pile In · Friends | Pile In · 好友 | Pile In · フレンド | 页面标题；静态 `friends.html` 的 `<title>` 保持中文，运行时按语言覆盖 |
| 已有账号？通过 Apple 登录时，请选择原账号的邮箱。 | Already have an account? When you sign in with Apple, choose the email address of that account. | 已有帳號？透過 Apple 登入時，請選擇原帳號的信箱。 | アカウントをお持ちですか？Apple でログインするときは、そのアカウントのメールアドレスを選んでください。 | 「原账号」译成 that account 还是 the original account 未定 |
| {count} 秒后可重发 | You can send it again in {count} seconds | {count} 秒後可重發 | {count} 秒後に再送信できます | 四语言都不需要复数，用单数消息 |

### 1.21 第六批：阶段 1 收尾（散落在既有命名空间）

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 重新加载 | Reload the page | 重新載入 | ページを再読み込み | 英文避开 `card.action.reload` 的 Reload（重新载入） |
| 工作间暂时无法连接，内容已保留。 | The workspace cannot be reached right now; the content is kept. | 工作間暫時無法連線，內容已保留。 | ワークスペース一時的に接続できません。内容は保持されています。 | 简中原文用「工作间」，目录其余处一律「工作区」；简中必须逐字不变，疑似历史遗留不一致 |
| 正在读取… | Reading earlier messages… | 正在讀取… | 以前のメッセージを読み込み中… | 简中保持「正在读取…」；未复用 `mcp.toolsReading`（语义属 MCP 工具） |
| 预览附件 {n}：{name} / 移除附件 {n}：{name} | Preview attachment {n}: {name} / Remove attachment {n}: {name} | 預覽附件 {n}：{name} / 移除附件 {n}：{name} | 添付 {n}：{name} をプレビュー / を削除 | 简中全角冒号，英文半角 |
| 随成员和头像自动更新 · 最多九位 | Updates with the members and their avatars · up to nine | 隨成員與頭像自動更新 · 最多九位 | メンバーとアイコンに合わせて自動更新 · 最大9人 | 保留「·」分隔符 |
| 跨设备 Agent | Agents on other devices | 跨裝置 Agent | 他デバイス上の Agent | 意译，避免读成平台能力 |
| 草稿已更新 | The draft was updated | 草稿已更新 | 下書きが更新されました | 抛出后被 catch 吞掉，从不显示，属哨兵值 |
| 已保存连接，发送时核对 | Saved connection, checked when sending | 已儲存連線，傳送時核對 | 保存済みの接続（送信時に確認） | 与服务端下发值逐字相同；客户端改为渲染目录值 |
| 来源 Mac 未执行此操作。 | The source Mac did not carry out this action. | 來源 Mac 未執行此操作。 | 元の Mac はこの操作を実行しませんでした。 | 被 `dev/` 两个验收脚本断言 |
| 登录状态或原对话已改变。 | The sign-in state or the original conversation has changed. | 登入狀態或原對話已改變。 | サインインの状態か元の会話が変わりました。 | 「登录状态」统一译 sign-in，与 `friendsign` 一致 |

### 1.22 阶段 2：桌面端（`desktopmenu` / `desktopdialog` / `desktopnotification` / `desktopupdate` / `desktopstatus` / `matrixsetup` / `matrixclient`）

桌面端 26 个文件的 544 行中文已迁入七个新命名空间（目录共 61 个命名空间 / 4498 键）。沿用既有取值的写法：

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 配对码 | Pairing code | 配對碼 | ペアリングコード | 与既有术语一致 |
| 作品 / 工作区 / 审批 / 项目 | Artifact / Workspace / Approval / Project | 作品 / 工作區 / 審批 / 專案 | 成果物 / ワークスペース / 承認 / プロジェクト | 沿用术语表既有取值 |
| 邀请 | An invitation | 邀請 | 招待 | 沿用术语表既有取值 |
| 无效的 {name} | Invalid {name} | 無效的 {name} | 無効な {name} | `field()` 的段名本身也是消息 id |
| 已退出本机，服务器注销尚未确认 | Signed out on this device; the server sign-out is not confirmed yet | 已登出本機，伺服器註銷尚未確認 | 本機からはサインアウトしましたが、サーバーのサインアウトは未確認です | 复用 `matrixclient.notice.signedOutLocally` |
| 附件 | Attachment | 附件 | 添付ファイル | 兜底文件名 `matrixclient.media.fallbackName` |

存疑（暂按此执行，待确认）：

| 简体中文 | English | 繁體中文 | 日本語 | 存疑点 |
| --- | --- | --- | --- | --- |
| 本机后台 | The local background service | 本機背景服務 | ローカルバックグラウンド | 繁体「背景服務」不自然；备选「本機背景行程」 |
| 本机助手 | The local assistant | 本機助理 | ローカルアシスタント | 繁体「助理」与「助手」二选一 |
| 访客 | A visitor | 訪客 | 訪問者 | 术语表未收 |
| Matrix 后台 | The Matrix background | Matrix 背景服務 | Matrix のバックグラウンド | 实际是渲染进程，备选「Matrix 執行環境」 |
| 迎新群 | The welcome group | 迎新群組 | ウェルカムグループ | 产品词未入表，备选「歡迎群」 |
| 标识 | ID / identifier | 標識 | ID・識別子 | 既有目录混用「標識／識別碼／識別子／ID」，未统一 |
| 回应表情 | Reaction emoji | 回應表情 | リアクションの絵文字 | 「回应」未入表 |
| 自动化验收 | Automation acceptance | 自動化驗收 | 自動受け入れテスト | 日语措辞待定 |
| 服务返回内容 | Service response | 服務回傳內容 | サービスからの応答 | 繁体是否改「服務回應內容」 |
| 原服务 | The original service | 原服務 | 原サービス | 日语「元のサービス」更自然 |
| 退出 Pile In / 窗口 / 检查更新… / 关于 Pile In | Quit Pile In / Window / Check for Updates… / About Pile In | 結束 Pile In / 視窗 / 檢查更新… / 關於 Pile In | Pile In を終了 / ウインドウ / アップデートを確認… / Pile In について | 是否照抄 macOS 各语言菜单原文 |
| 工作间没有启动 | The workspace did not start | 工作間沒有啟動 | ワークスペースが起動しませんでした | 简中「工作间」是历史遗留，见 §1.21 |

### 1.23 阶段 2：服务端第一波（`servercore` / `serverrun` / `serverchat` / `serverconnect`）

服务端 11 个源文件的请求作用域文案已迁入四个命名空间（合计 481 键，四语言全覆盖；`serverfriends` 仍是空骨架）。沿用既有取值的写法：

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 读回 | read-back | 讀回 | 読み戻し | 与 `runs.receipt.readback` 一致 |
| 执行记录 | execution record | 執行紀錄 | 実行記録 | 与 `runs.details.events` 一致 |
| 额度 | quota | 額度 | 利用枠 | 与 `webchat.hosted.quota`、`owneractivity.grant.exhausted` 一致；本批把 `agent.usageRefresh` 的「残量配额」改回「利用枠」 |
| 协作 | collaboration | 協作 | 協作 | 与 `matrixagents.chat.readOnly` 一致 |
| 令牌 / 访问令牌 | token / access token | 權杖 / 存取權杖 | トークン / アクセストークン | 沿用 §1.1 |
| 身份 | identity | 身分 | 身元 | 沿用 §3.1 |
| 回执 | receipt | 回執 | 受領確認 | 沿用 §1.7 |
| 浏览器授权 | browser authorization | 瀏覽器授權 | ブラウザ認可 | 沿用 §1.2；错误体仍带 `hint: "browser_authorization"` |
| 接入服务 | Attached service | 接入服務 | 接続されたサービス | 新键；客户端 `discovery.page.location.connectedService` 的英文是 "Connected service"，按「撞键改新键英文」避开 |
| 这次任务已经结束 | This task is already complete（`serverchat.task.finished`）/ This task has already ended（`servercore.run.taskFinished`） | 這次任務已經結束 | このタスクはすでに完了しています / このタスクはすでに終了しています | 两条中文相同、日语不同，按「四语言都相同才复用」各留一条，英文分开 |
| 请选择置顶或取消置顶 | Choose whether to pin or to unpin | 請選擇置頂或取消置頂 | 固定するか解除するかを選択してください | 与客户端 `matrixsetup.error.pinStateRequired` 的日语不同，英文改写以避开冲突 |
| {name} 需要是当前群内允许回应的本机伙伴，才能接收协作步骤 | {name} must be a local partner that may respond in this group to take a collaboration step | {name} 必須是這個群組內允許回應的本機夥伴，才能接收協作步驟 | {name} はこのグループ内で応答が許可されている本機のパートナーでなければ、協作ステップを受け取れません | `serverchat.group.localPartnerRequired` |

存疑（暂按此执行，待确认）：

| 简体中文 | English | 繁體中文 | 日本語 | 存疑点 |
| --- | --- | --- | --- | --- |
| 集成 | integration | 整合 | 連携 | 术语表未收；客户端 `integrations` 命名空间未出现该词 |
| 标识 | identifier | 識別碼 | 識別子 | §1.22 已把「標識／識別碼／識別子／ID」列为待统一 |
| 会话（Nango / MCP 的服务会话） | session | 會話 | セッション | 术语表把「会话」定为 對話／会話，这里指服务端会话；与 `integrations.nango.recovery.*` 的「原會話」对齐 |
| 并发调用 | concurrent calls | 並行呼叫 | 同時実行の呼び出し | 术语表未收 |
| 分工步骤 | group assignment step | 分工步驟 | 分担ステップ | 「分组任务」与「分工」的差别未确认 |
| 工具调用标识 | tool call identifier | 工具呼叫識別碼 | ツール呼び出し識別子 | 日语更自然的是「呼び出し ID」 |
| 共享版本 | shared version | 共享版本 | 共有バージョン | 是否改「共有の版」 |
| 作品共享范围 | the shared scope | 成果的分享範圍 | 成果の共有範囲 | 中文侧「作品／成果」混用，是否统一为「成果物」 |
| 会话 ID（`runtime.connectionBoundary`） | session ID | 工作階段 ID | セッション ID | 繁体「工作階段 ID」与「工作階段識別碼」二选一 |
| Pile In 授权（浏览器授权页标题） | Pile In authorization | Pile In 授權 | Pile In 認可 | 英文是否用 Title Case |
| 长期许可 | long-lived permission | 長期許可 | 長期許可 | 「许可」未入表 |
### 1.24 阶段 2：服务端第二波（`serverrun` / `serverchat` / `serverconnect` / `serverfriends`）

服务端 36 个源文件的请求作用域文案已迁入四个命名空间（合计 525 键，四语言全覆盖；服务端目录 481 → 1006 键）。沿用既有取值：

| 简体中文 | English | 繁體中文 | 日本語 | 备注 |
| --- | --- | --- | --- | --- |
| 作品 | Artifact | 作品 | 成果物 | 复用客户端 `creation.scope.artifact`（`serverrun` 第二波未新增同义键） |
| 分工 | Division of work | 分工 | 役割分担 | 与 `task.dialog.field.work` 一致 |
| 发送回执 | delivery receipt | 傳送回執 | 送信レシート | 与 `friends.chat.draftReceiptCheck` 一致 |
| 共同便笺 | The shared notes | 共同便箋 | 共通のメモ | 与客户端 `playrooms.room.notes.title` 一致；为避开英文撞键加了限定词 |

存疑（暂按此执行，待确认）：

| 简体中文 | English | 存疑点 |
| --- | --- | --- |
| 聚餐 | dining | 日语译作「食事会」；若要贴字面可改「聚餐会」 |
| 联邦作用范围已更新 | The federated scope was updated | 「作用范围」译作 federated scope，未沿用别处 scope 的译法 |
| 请选择已经就绪的本机运行器 | Choose a local runner that is already ready | 别处「本机助手」译作 local assistant，这里「运行器」用 local runner |
| 当前不可用的 Agent | This Agent is not available | 这是显示名占位而非错误句，英文读起来像错误信息 |
| 这位好友当前没有开放这个模板 | does not offer this template | 「开放」译作 offer，也可能是 publishes |
| 执行器 | executor | 繁中「執行器」/ 日语「実行環境」，与 §1.1「运行器 → 執行器 / ランナー」易混 |
| 依赖 / 分工 / 物化 / 指纹 / 本地卷 / 硬链接 / 入口 | dependency / division of work / materialize / fingerprint / local volume / hard link / entry | 术语表未收；繁中取「相依 / 分工 / 實體化 / 指紋 / 本機磁碟區 / 硬連結 / 入口」，日语取「依存 / 分担 / 実体化 / フィンガープリント / ローカルボリューム / ハードリンク / エントリ」 |
| 方案 / 正文 / 归档 | proposal / body text / archive | 日语「プラン / 本文 / アーカイブ」，繁中「方案 / 正文 / 封存」 |
| 采用（群聊建议） | use | 是否应为 follow / adopt |
| 原执行已取消或需要核查 | a check | 「核查」未用 verification |
| 轮数 | the round count | 指 AI 讨论轮次 |
| 请输入 1–{max} 字 | Enter 1–{max} characters | 保留原文 en-dash（U+2013） |
| 作品共享范围 | the shared scope | 繁中「分享範圍」/ 日语「共有範囲」，与 §1.17「成果的分享範圍」是否统一 |

### 1.25 客户端目录校对（繁体与日语）

同一批里修正了客户端目录的两类缺陷，共 78 条，四语言键数与占位符不变：

- **繁体简体泄漏 30 条**：`agentprofile`、`chatlist`、`chatmedia`、`common`、`contacts`、`friends`、`matrixchat`、`message`、`playrooms`、`requests`、`webworkspace` 的繁体值整句或半句仍是简体。
- **日语未翻译或混入繁体字 48 条**：`assistants`、`chatlist`、`chatmedia`、`common`、`connections`、`contacts`、`discovery`、`friends`、`matrixagents`、`matrixchat`、`message`、`nodes`、`profile`、`requests`、`webworkspace`。其中 27 条是整句简中，2 条是中文句子（`chatmedia.media.ariaRemove`、`matrixagents.draft.updated`），19 条混入繁体专用字（`來源`、`裝置`、`核驗`）。

修正后复扫：繁体含简体专用字 0 条、日语含非日语汉字 0 条、日语含繁体专用字 0 条。仍然与简中相同的日语条目只有 4 条，都是日语本就相同的词（`requests.owner.label`「所有者 {name}」、`workdirs.entry.inUse`「使用中」、`workdirs.picker.updating`「更新中」、`chatmedia.emoji.name.flagChina`「中国国旗」）。

### 1.26 独立评审后的修正

第二波推送后做了一次独立评审，结论是 FAIL，已按发现修正：

- **四个新增服务端键的日语值其实是中文**（P1）：`serverchat.playrooms.inputTooLong`、`serverchat.roomie.adviceTooLong`、`serverchat.roomie.adviceInvalid`、`serverconnect.discovery.prepareRolesTitle`。上一条 §1.25 的复扫只覆盖客户端目录，没有覆盖 `packages/i18n/src/catalogs/server/`，所以漏掉了这四条。
- **三个自带 HTTP server 的服务没有请求语言作用域**（P1）：`playrooms.mjs`、`desktop-sharing.mjs`、`friends-service.mjs` 的 handler 现在都包了 `withRequestLocale`；`friends-client.mjs` 用 `activeServerLocale()` 把语言作为 `Accept-Language` 转发给好友服务；`friends-provider.mjs` 的 HTML `lang` 改为 `serverHtmlLang()`。
- **同一批目录里「作品」的日语不一致**（P2）：九个新增键用 `作品`，其余三十九条用 `成果物`，已统一为 `成果物`（术语表取值仍待确认）。
- **第一波遗留的两条日语中文残留**（P2）：`servercore.connection.inUseApprovals` 的 `服务` 与 `serverrun.acp.resultNeedsReview` 的 `助手`。
- **客户端目录漏掉的三条**（P3）：`agentprofile.onboarding.introTitle` 的 `合适`、`matrixconversations.settings.managedServer` / `settings.useManaged` 的 `托管`（术语表 §1.9 建议「管理サーバー」）。
- **繁体的一个简体字**（P3）：`groupchat.invite.headingHint` 的 `昵` → `暱`；`playrooms.case.travel.subtitle` 的弯引号按台湾用法改为「」。
- **文档数字**（P2）：第二波实际改动 36 个源文件（不是 38），两波合计 47 个（不是 49）。

评审同时确认：默认简中渲染逐字不变（588 处 `t()` 调用源码重建比对 0 问题）、没有模块顶层 `t()`、没有按相等比较的中文标识符被翻译、没有持久化串被迁移、占位符四语言一致、好友关系判别值与群邀请识别两处渲染层改动安全。

## 2. 不翻译

产品名与协议名保持原样：Pile In、Agent、Codex、Claude Code、Pi、Matrix、MCP、ACP、A2A、Live Activity、TestFlight、macOS、iOS。
代码标识符、URL、文件路径、JSON 字段名同样不翻译。

### 2.1 协议与行为依赖的中文（不翻译）

以下中文不是界面文案，改动会破坏协议或行为，迁移时必须保持原样：

- 桌面欢迎语 `welcomeContactCaption`（`apps/desktop/src/shared/official-welcome.ts`）作为 Matrix join `reason` 发送，并在桌面与 `apps/matrix-web` 两侧按相等比较，是协议标识符。
- 聊天正文里的线缆占位符 `[图片]` / `[附件]`（`apps/personal/server/friends-message-content.mjs` 等）随消息持久化，改动会破坏历史消息与客户端解析。
- `apps/personal/server/group-routing.mjs` 的中文路由正则与 `agent-avatar.mjs` 按中文角色词取头像色：中文在这里是行为依据。
- `apps/personal/server/chat-tools.mjs` 的 `preview.params.arguments` 中文键名（操作 / 发起人 / 群名 / 成员 / 分工 / 附件）由界面与模型共读，改名需要单独设计。
- 好友诊断报告正文（`apps/personal/src/friends-diagnostics.ts`）只进支持报告，不在界面渲染，保留中文；其中的 `step` 已按语言渲染。
- `apps/personal/server/chat-tools.mjs` 的 `preview.params.arguments` 的取值（「临时组队并开始」「创建群聊」「添加群成员」「发送群消息」「发送给伙伴（本人可见）」）与 `decision.title/summary/choices[].label`、`playrooms.mjs` 的清单项与 `agentName`/`hostName` 默认值、`roomie.mjs` 的默认描述与消息正文：都写入 store 或随消息持久化，按写入时的语言保存。
- `apps/personal/server/remote-nodes.mjs` 的 `来源设备`：随 `inspect()` 的 `agentInfo.source` 写入 `remote_node` store，翻译会造成「写入一种语言、读出另一种」。
- `apps/personal/server/agent-card-sharing.mjs` 的 `访客`：写入 `agent_card_conversations.nickname` 的默认值。
- `apps/personal/server/friends-account.mjs` 的 `Pile In 用户` 与 `Pile In 登录验证码`：前者是联系人默认名，后者是一次性外发的邮件内容。

### 2.2 改为语言中立信号（不再按中文比较）

以下值过去由客户端按中文字面量比较，现已改为服务端下发的判别值；中文本身随后可以随请求语言翻译：

- 审批来源占位标签「来源待核对」（`apps/personal/server/messenger.mjs` 的 `approvals()`）：`source` 增加 `unverified` 布尔值，`apps/personal/src/approval-identity.ts` 读它，不再比较标签文本。
- MCP 握手被拒时提示里的「浏览器授权」（`integrations.mjs`、`index.mjs`）：`APIError` 的 `hint` 为 `browser_authorization`，`apps/personal/src/integration-errors.ts` 读它，不再在消息里找词。

### 2.3 构建或运行时约束下保留的中文

- `apps/desktop/src/main/worker.mjs` 的启动失败提示：utility process 的纯 `.mjs`，构建只复制它本身、运行时不带 `packages/i18n/dist`，且该串经 `startup_error` IPC 传给主进程；要翻译必须同时改 IPC 契约与构建脚本。
- `apps/desktop/src/renderer/guest/index.html` 的静态 `<title>`：该页运行 `apps/personal/src/guest.tsx`，它在运行时用 `playrooms.page.title` 覆盖标题，与 `friends.html` 的做法一致。

## 3. 语气与写法

- **简体中文**：沿用现有界面措辞，不为了翻译而改写既有文案。
- **繁體中文**：用台湾用语（設定、聯絡人、專案、搜尋、登入、登出、封存、追蹤、回覆、重新整理），避免简体字形。
- **日本語**：界面标签用名词短语，说明与错误用丁寧語（です・ます）；产品化概念用片假名。
- **English**：标签用 sentence case，避免只有内部才懂的缩写。

### 3.1 校对确定的房内用语

第三、四轮的人工校对把下列写法固定下来，后续批次沿用：

- **繁體中文**：connection 用「連線」、link 用「連結」；save 用「儲存」；refresh 用「重新整理」；project 用「專案」；partner 用「夥伴」；note 用「便箋」；lounge 用「會客廳」；nickname 用「暱稱」；device 用「裝置」；sample 用「範例」；weekend 用「週末」；identity 用「身分」。繁体值里不得出现简体字形。
- **日本語**：connection 用「接続」；owner 用「所有者」；device 用「端末」；proactive 用「能動的」；working directory 用「作業ディレクトリ」；contact 用「連絡先」；identity file 用「身元ファイル」；waiting to be checked 用「確認待ち」。`静 画 担 献 残 紙 線` 是日语新字体或共通汉字，不算简体字泄漏。
- **English**：新增键的英文原文不得与既有键的英文相同而译文不同，也不得与 `apps/ios` 的字符串键相同（iOS 生成器按英文原文合并，会覆盖 `zh-Hans.lproj`）。撞键时改新键的英文原文，不改既有键与 iOS 文件。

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
