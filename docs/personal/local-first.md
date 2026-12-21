# 本地优先收件箱

状态：2026-12-21 实现。适用于 Mac 个人工作区（`apps/personal`）及其共享桌面/Web 渲染器。

## 目标与边界

同一有效账号在没有新事件时，重开应用应从首次显示会话内容的画面起延续上次状态：列表、置顶顺序、归档、预览、时间、未读和已选会话。断网时发消息、置顶、换序、归档、标已读/未读和编辑草稿在本机可靠保存后立即体现；恢复网络后按权限和版本对账。缓存只用于展示，不恢复登录、授权、已读回执或 Agent 执行。

## 存储与归属

`LocalFirstStore`（`apps/personal/server/local-first-store.mjs`）复用 `PersonalStore` 的 SQLite 事务，新增表 `lf_accounts`、`lf_ui`、`lf_intents`、`lf_drafts`、`lf_cache`、`lf_conversations`。

| 数据 | 归属 | 说明 |
| --- | --- | --- |
| 账号快照（FriendsState 白名单字段） | 账号 `[origin, actorCode]` | 保存前清理 token、cookie、密码等敏感键；同服务更低 revision 拒绝覆盖，服务重建（不同 `serviceId`）接受新 revision。 |
| 待同步意图（preference / pin-swap / read / read-position） | 账号 | 按 `seq` 排序、持久队列；`pending`、`error`、`dropped` 状态，带租约领取和重排（requeue）；只允许领取最老的 pending 意图，队首租约未到期时返回空。 |
| 草稿 | 账号 | 按会话 key 保存文本、版本、editId 与 dirty；不等于已发送或已确认。 |
| UI 快照 | 账号或 `device` | 保存已选会话、筛选、归档视图、置顶视图与当前账号的会话目标；活动账号由服务端 `friends.session` 推导。 |
| bootstrap / contacts 缓存 | `device` | 设备级可重建缓存；结构不合法或损坏时丢弃，不影响待发和草稿。 |
| 会话历史缓存 | 账号 | 每账号最多 32 项、每项 400 KB；好友私聊/群聊和自有工作区线程仅保留可展示的最近消息（好友最后 100 条）。401/403/409、会话失效或撤权时清理。 |

活动账号以服务端会话为准：本地优先请求的 `origin`、`actorCode` 必须等于当前 `friends.session`，否则返回 409 `friend_login_changed`；未登录返回 401 `friend_login_required`。旧账号请求晚到不得写入或发送。

## 客户端模型

`FriendsAccountProvider` 加载 `/api/local-first/state` 并用 `applyLocalOverlay` 把 pending/error 意图叠加到最新快照；`Messenger`、`WebSignedWorkspace` 与 `Friends` 房间列表统一消费 overlay 派生的 `friendInbox` 与 `reads`，而不是原始快照字段。服务端不支持本地优先接口（如旧服务或隔离替身只有 `/api/friends`）时自动回退到原有直连 API，不显示本地保存失败提示。回退后除启动时探测 `GET /api/local-first/state` 外不再请求任何本地优先写入端点（快照、UI、草稿、缓存与历史缓存都保持静默）。

- **偏好与置顶**：连续操作按持久队列顺序保留最终意图；本地优先模式下不因前一个写请求在途而丢弃快速连续操作。连续离线换序的多个 `pin-swap` 全部按 `seq` 保留，不因共享会话键而互相替换（只清理涉及键的失败非 pending 旧交换）；客户端逐个重放，每次成功后先 `refresh({fresh:true})` 再领取下一个。瞬时发送失败释放租约，避免跳过队首或等待租约到期；置顶移动按钮在 pending 期间保持可用以允许继续排队。意图收敛必须先用 `refresh({fresh:true})` 取得包含变更的新快照，再 `resolve`；刷新被 watch 触发的新读取取代（返回 null）时继续 join 最新读取，不提前移除叠加导致置顶/归档回跳。`pin-swap` 以意图 id 作为服务端 `requestId`，服务端与交换同事务记录收据；同一意图重放返回当前 revision 而不会二次交换，复用同一 id 传不同会话对返回 409。
- **已读**：自动已读只在真正可见的消息上推进，不能覆盖手动未读；恢复视图期间通过 `restored-view` 暂缓已读，直到真实指针/键盘输入或用户打开会话。恢复动作不发送 read-position / conversation-read。`applyLocalOverlay` 同时从快照派生 `friendInbox` 未读：当 `mark-read` 或 `read-position` 的 `messageId` 等于该会话 `conversationReadHeads` 的最新消息时，清除对应 direct 行或 groupUnread；读取旧消息不会清除更新的未读。手动标未读只更新 overlay `reads` 的 `manualUnread`，由列表、未读筛选和导航徽标共同消费。
- **草稿**：本机草稿在服务端确认后即使 `dirty=false`，只要文本非空仍保留；离线重开恢复未发送草稿。待发消息和发送后新编辑的草稿互不覆盖。
- **UI 恢复**：仅当 `uiOwner` 从一个账号变为另一个账号或 `device` 时重置并恢复该账号的 UI；从登出状态登录保持当前界面（不关闭登录框）。切换到一个尚无本地快照的账号时，仅当 `/api/local-first/state` 已指向同一账号身份才主动拉取并保存其首个快照，避免额外读取跨过下一次切号并覆盖当前状态；不一致时不发额外请求，等待正常刷新或下一次状态加载。通知、深链（`?thread`、`#thr_`）或加载期间的新选择优先于 UI 快照。
- **账号同步（watch）**：`startFriendsRevisionWatch` 每个可见且已登录账号只保持一条 `POST /api/friends/watch` 长轮询（`{revision}`）。服务端返回 `{revision, serviceId}`：同 revision 心跳不重读账号；revision 变化或 `serviceId` 变化（服务重建）触发一次 `refresh({fresh:true})`；隐藏页面取消 watch，恢复可见立即 fresh 刷新；404/405/501 或 400 invalid_input 视为旧服务不支持，退回 10 秒定时刷新且不并发读取。`Friends` 面板检测到 Provider 已有 watch 时不再启动第二个 `/api/friends/watch`。
- **分页**：自有工作区会话索引与收到的共享会话保留已加载的第二页时，仅当新首页仍返回下一游标；无游标立即丢弃旧页，避免越权残留。续页游标重复时停止翻页，防止循环；同账号更低快照/版本不接受，`serviceId` 变化接受。

## 发送能力与恢复边界

一次用户意图使用稳定 `clientId`。本地保存、服务端受理、送达与模型执行分开显示。

| 会话类型 | 存储与恢复 | 自动恢复范围 | 人工处理/限制 |
| --- | --- | --- | --- |
| 本机线程（Codex / Claude / Pi / 本机 Agent） | 会话草稿中的持久 `pending` + `agentstudio.messenger.draft.<threadId>`；新版本在已有线程的纯文本发送标 `pending.outbox=true`。 | 启动后后台 worker 只自动恢复带 `outbox=true` 的纯文本已有线程发送；同线程通过原生锁串行。 | 旧版遗留 pending、新建线程、附件、工作目录被拒、steer、作品交接需用户手动恢复；4xx 明确拒收恢复原文并提示；401 / 登录变更不自动重发；未知网络结果保留原 `clientId`。 |
| 自有 Agent / 账号 Scout / 共享来源工作区 | `agentroom.owned-workspace-outbox.*`（目录发送为 `pile-in.directory-outbox.*`）+ 独立顺序 sidecar `agentroom.owned-outbox-order.*`。 | 后台 worker 按账号与 origin 恢复；同会话严格按入队顺序串行，跨会话并行；同毫秒或系统时钟回拨不改变顺序；未知结果只查状态（`status`），不换 ID 重发。 | 明确拒收（400/403/404/409/413）转为 `unavailable`，保留目标与目录，重试才生成新 ID；撤销请求保留取消意图；6 天本地窗口后改查状态；服务端排队期限 7 天。 |
| 好友私聊 / 好友群聊 | `agentroom.chat-send.<origin,actorCode,kind,conversationId,handoff>` 存 `localStorage`，队列 scope 含服务 origin 与账号；旧版无 origin 队列不自动发送。 | 后台 worker 对可见且未打开的会话自动恢复纯文本消息，先核对关系/群成员资格，再以原 `clientId` 发送；每个 scope 用原生锁避免并发重复。 | 图片/附件、上传中、`mediaExpired`、带文件草稿、`abandoned`、已记录明确错误或缺少回复能力时留给前台人工恢复；撤权/退群不自动发送；4xx 明确拒收写入 `lastError`，401/登录变更暂停。 |
| Matrix 会话 | 沿用现有 Matrix SDK 客户端存储与草稿。 | 不在本次本地优先队列范围内。 | 继续按 Matrix 授权与加密房间规则处理。 |
| 审批/转发等专用消息 | 各自现有保留入口（如卡片恢复、反馈 Agent 内存待发）。 | 仅有专用恢复入口。 | 不因本地优先缓存获得额外授权或自动执行。 |

## 接口

```text
GET  /api/local-first/state
POST /api/local-first/snapshot        {origin, actorCode, state, serviceId, revision}
POST /api/local-first/intent          {origin, actorCode, id, kind, targetKey, payload}
POST /api/local-first/intent-next     {origin, actorCode, owner, leaseMs}
POST /api/local-first/intent-resolve  {origin, actorCode, id, state, error?}
POST /api/local-first/intent-requeue  {origin, actorCode, id}
POST /api/local-first/ui              {ui, accountScoped}
POST /api/local-first/draft           {origin, actorCode, key, draft}
POST /api/local-first/cache           {kind, value}
POST /api/local-first/conversation    {origin, actorCode, action, key?, value?}
POST /api/friends/watch               {revision}
```

完整字段、错误码与响应形状见 [API 契约](../api.md#本地优先缓存与账号同步)。测试入口见[验收入口](testing.md#本地优先收件箱与离线恢复)。
