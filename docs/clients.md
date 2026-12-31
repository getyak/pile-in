# Clients: screens, behaviour and test ids

关闭错误或本地保存警告时，按钮的辅助说明关联到本条提示全文（如 `im-local-save-warning-text`）。展开多条提示并关闭其中一条后，焦点回到展开按钮。按 Esc 收起时，若只剩一条短提示，焦点交给它的操作按钮。账号同步重试、重连、展开和关闭提示的点击区至少为 44×44 CSS 像素。桌面端预留固定标题栏，提示出现或收起时保持输入区位置。浏览器仅在有提示时预留该行。

个人工作区的 `im-notices` 汇总连接状态 `im-connection-warning`、操作错误 `im-error` 和本地保存提示。用 `im-notice-more` 展开或收起长内容和其余提示，`im-dismiss-error` 单独关闭操作错误。重连按钮 `im-reconnect` 在请求期间标记 `aria-busy` 和 `aria-disabled`。仅账号同步失败时，`im-account-sync` 和 `im-account-retry` 位于列表滚动区域外。

桌面端分别提示本机工作区停止、响应超时、返回数据无法读取或应用通信失败，Web 端保留网络断开提示。桌面定时刷新与变更通知会合并等待正在读取的工作区，切换账号时立即重新读取。确认退出后先隐藏窗口，再等待后台服务关闭。

本地优先模式下，列表保存或已读重试失败显示 `im-preference-error` / `im-preference-retry` 与 `im-read-error` / `im-read-retry`，本地写入失败提示为 `im-local-save-warning`（关闭按钮 `im-dismiss-local-warning`），没有本机历史缓存但保留草稿/待发的会话显示 `im-history-unavailable`。启用[账号会话](personal/account-im.md)后，桌面和 Web 的 Pile In Bot 使用同一个历史视图。桌面列表项为 `im-owned-chat-pile-in-account-scout`，正文容器为 `web-owned-workspace-chat`。已有工作区在 `im-history-sync` 确认迁移。原有授权可用 `im-legacy-history-sync` 关闭。本机附件和操作入口移至右上角 `web-chat-organization-menu` 内的 `im-execution-thread`。执行设备上的账号聊天沿用本机私聊的身份、模型切换和联网权限控件。待处理卡片为 `im-inline-decision`，历史记录从右上角 `web-chat-organization-menu` 的 `im-chat-approval-history-open` 打开，在 `im-chat-approval-history` 中仅显示当前会话的记录 `im-chat-approval-record`。网页请求可显示域名 `im-chat-approval-host`，完整参数按需展开。无历史时不显示该菜单项。同步未完成只在列表工具栏显示弱标识 `im-account-history-error`，悬浮或聚焦显示说明 `im-account-history-tooltip`。

[Native API Agents · DSH, model connections, tool scopes and verification](personal/dsh.md)

## Local Agent card demo

Run `pnpm --filter @agentstudio/personal exec vite --config vite.demo.config.mjs` and open `/demo.html` at the loopback address Vite prints. This standalone Chinese preview uses synthetic contacts, local quota refreshes and in-memory replies. The URL selects a sample Agent and view. It grants no access. The standard personal build excludes this page.

- Find a contact with `demo-search` and `demo-contact-<id>` on `demo-page`. Refresh with `im-agent-card-refresh` or open `demo-chat`.
- Open `demo-share` or `demo-share-icon`, then `demo-close` or `demo-preview`. The share field is `demo-share-link`.
- Try `demo-outside` for `demo-denied` or `demo-invited` to send `demo-message` with `demo-send` and read `demo-log`. Switch with `demo-switch` or return with `demo-back` or `demo-home`.

## Local direct chat header

`im-chat-info` and `chat-history-open` remain available beside the model switcher (`dsh-switch` when supported). In compact panes open `im-direct-more` to reach `im-chat-agent-share`, `im-task-team-open`, `im-promote-group` and `im-results`. The same actions appear directly in wider panes. The set depends on the original conversation permissions. Arrow keys navigate the compact list. Escape restores focus to its trigger.

## Group conversations

On desktop and Web, a group keeps its portrait and title on the left, with history search and an ellipsis on the right. Select the title for the roster or the relevant group details. Each transport supplies its own actions. An encryption label requires an encrypted Matrix room. Synced workspace history never receives Matrix plaintext or keys.

- Local groups and task teams use `im-group-more` for `im-results`. Regular groups also have `im-account-group-manage` and `group-sharing-open`. The synced view on the source Mac uses `web-chat-organization-menu` with the same group actions plus account preferences. Local-only actions open the original thread. Local and synced editors share `im-mention-open` and `im-mention-list` when they have an authoritative roster.
- In a joined encrypted Matrix group, `matrix-group-title` opens group details. Open `im-group-more` for `matrix-group-info-open` and `matrix-group-agent-open`. In the standalone Matrix Web client the same overflow button opens room details directly.
- Friends group titles (`friends-group-title`) and the ellipsis (`friends-group-roster-toggle`) open the same roster. Guest groups use `group-guest-title` and `group-guest-people`. Escape dismisses the roster first. A join between consecutive messages starts a new sender row with `friends-group-avatar`. These controls never grant additional permissions.

## Synced desktop groups

在创建群聊的 Mac 上，群聊同步到账号后，列表和标题继续使用本机成员头像。点标题 `im-chat-info` 或三点菜单 `web-chat-organization-menu` 中的 `im-account-group-manage` 都能管理成员。回复头像 `im-message-avatar` 按本机消息 ID 找到发送者，自己的消息显示 `im-self-avatar`。没有对应本机记录时使用来源端提供的发言人信息。旧版来源缺少发言人信息时保留完整的同步文字，显示默认群头像，不按显示名关联联系人。账号历史里仍在排队的消息在发送侧以 `web-owned-chat-delivery` 提示投递情况。已送达后，执行失败才显示为回复失败。

收到完整名单的另一台 Mac 和 Web 可点标题 `im-synced-group-title` 或「…」下的 `im-group-members` 打开只读成员页 `im-synced-group-roster`。只有来源设备能编辑本地群。iPhone 的普通群、账号同步群和已加入的 Matrix 加密群可从标题 `room-group-roster-button` 和右上角 `room-group-more` 打开 `room-group-roster`，点 `room-group-roster-done` 关闭。未拿到名单时不把头像拼图当成完整成员表。

Mac 从列表进入或新建好友群后，直接在主聊天区 `im-friends-group-pane` 打开群。

用 `node dev/group-cross-client-acceptance.mjs` 以隔离账号在原生 Mac 和 Web 分别创建普通好友群、跨端收发、从标题及菜单查看成员并重载。用 `node dev/desktop-directory-acceptance.mjs` 验证双端群聊。构建桌面端后用 `node dev/account-group-native-acceptance.mjs` 检查 Electron 拖拽区域和菜单操作。

## Personal desktop Agent DMs

The conversation list and header share `im-agent-pair`. Use `im-agent-dm-history` to switch between preserved legacy directions. Completed approvals expand under `im-agent-dm-review`. The source status `im-agent-dm-receipt` offers `im-agent-dm-open` to open the destination. The destination has no group invite or membership editor. Run `pnpm --filter @agentstudio/personal build && node dev/agent-direct-acceptance.mjs` for an isolated browser check with synthetic records at two viewport sizes.

## Native iPhone client

Long-press a text message and use `room-message-select-text` to select a range locally, or `room-message-copy` to copy the whole message. Friend and Agent replies both show a removable quote. Agent quotes are serialized as Markdown only when preparing the outgoing message. Text bubbles use the same shape and background across chat kinds.


On an unlocked foreground launch, Pile In starts the saved-account request before the first SwiftUI layout. Only the matching account session may consume it, and a request older than the seven-second resource budget is discarded. Private content stays hidden until verification. The three dots from the icon gather into a group in Chats, on the sign-in screen and in the empty directory. Their motion never delays navigation and stops for Reduce Motion or an inactive scene. The connecting caption appears after 1.2 seconds. The first state request has a five-second inactivity timeout and a seven-second resource budget. A transient failure offers inline retry (`room-restore-retry`) and confirmed sign-out while foreground sync continues with normal timeouts. A rejected session returns to login.

Even with registered devices, an empty Chats directory offers `room-welcome-agents` when Agents already exist. Empty Chats and Agents offer `room-welcome-computer`, `room-welcome-shared` and `room-welcome-friend`. Mac discovery (`room-welcome-refresh`) and address/code pairing (`room-welcome-manual`) use the existing workspace flows. `room-runner-copy` copies the configured service’s public setup URL for Web Runner on Linux, Windows via WSL 2, or macOS. Runner chats remain on the web. Friends can share an Agent link to paste into `room-welcome-link` and explicitly preview with `room-welcome-preview`.

Cloud chat uses `web-pile-in-ai-conversation` on Web, `im-cloud-bot` on Mac and `room-chat-agent/pile-in-ai` on iOS. Web and Mac share `web-agent-input`, `web-agent-send` and `web-agent-message`. On iPhone, `room-cloud-status` names the processor and remaining turns. Use `room-message-composer` and `room-message-send` to continue the same account history.

On an official account, Chats also shows the shared service rows: the Pile In Bot user guide (`room-chat-service/guide`), the official group (`room-chat-service/community`) and, once feedback history exists, product feedback (`room-feedback-contact`). The user guide opens `room-guide` with `room-guide-connect`, `room-guide-community`, `room-guide-agents`, `room-guide-friend` and `room-guide-feedback`. A first visit on an account with no conversations marks the user guide unread and, after joining, the official group unread. Opening the guide, or viewing the joined official group while active, acknowledges that entry through `welcome-ack`; older services keep the acknowledgement on the device. An account with a Scout thread or existing feedback history replaces the separate guide row. The empty-directory welcome actions stay visible alongside the service rows.

Signed-in users can open and continue their own Mac Agent conversations from Agents and Chats. The source workspace shows whether it is online. Manual private pairing remains available in Settings → Workspaces for a configured direct source.

On the Mac, Pile In Bot's conversation → My Workspaces (我的工作区) opens `im-owned-workspace-catalog` from `im-owned-workspaces-open`. It lists other sources by workspace ID. In Chats, rows use `im-owned-chat-<sourceId>-<threadId>` with `im-owned-conversations-more` for pagination. That control stays mounted while its page read runs and declares `aria-busy` and `aria-disabled`; a second activation while the read is open does not start another page read. Opening a row shows the original remote thread in `im-main`, using `im-owned-workspace-chat` for the chat pane and `web-owned-chat-input` for its composer. The Web workspace opens the same original chat from its Agents workspace directory.

Native acceptance uses SwiftUI accessibility identifiers and the actual target simulator. The Friends service is the account authority. The paired Mac workspaces use the [companion API](api.md#iphone-companion).

| Flow | Stable identifiers |
|---|---|
| Apple and Google login | `room-login-apple`, `room-login-google`, `room-login-email-option` |
| Email verification | `room-login-email`, `room-login-code`, `room-login-submit` |
| Settings and notifications | `room-account`, `room-notification-enable`, `room-notification-settings`, `room-notification-preview`, `room-live-activity-settings` |
| Settings → My account → Full email discovery | `room-email-discovery`, `room-email-discovery-retry` |
| Account sign-in devices | `room-account-sessions-open`, `room-account-sessions`, `room-account-session-current`, `room-account-session-other`, `room-account-sessions-refresh`, `room-account-sessions-empty`, `room-account-sessions-unsupported`, `room-account-sessions-error`, `room-account-session-revoke`, `room-account-session-revoke-confirm`, `room-account-session-change-status` |
| Compact landscape editing | `room-chat-compact-back`, `room-chat-compact-recipient`, `room-chat-compact-hide-keyboard` |
| Chats | `room-chat-list`, `room-chat-<id>`, `room-chat-detail`, `room-chat-latest`, `room-message-composer`, `room-message-send` |
| Restored Friends history | Match the preview on `room-chat-<id>` and each confirmed bubble by `room-message-<messageId>`. A preview alone does not establish that the conversation body is readable. See [IM journeys](personal/im-journeys.md). |
| iPhone service rows and guide | `room-chat-service/guide`, `room-chat-service/community`, `room-feedback-contact`, `room-guide`, `room-guide-connect`, `room-guide-community`, `room-guide-agents`, `room-guide-friend`, `room-guide-feedback` |
| iPhone tab actions and chat filters | `room-tab-more`, `room-compose`, `room-add-friend`, `room-account`, `room-scan`, `room-chat-filter`, `room-chat-scope-<all\|unread\|agents\|people\|groups>`, `room-chat-archive`, `room-directory-clear-filters` (only with active filters) |
| iPhone empty chat search | `room-chat-expand-search` keeps the query and archive scope when another loaded category matches. `room-chat-reset-search` returns to active chats without any filters or query. Neither selects a result. |
| Chat row actions | `room-chat-pinned-<id>`, `room-chat-pin`, `room-chat-archive-action`, `room-chat-mute`, `room-chat-mark-read`, `room-chat-mark-unread`, `room-chat-share` |
| Agent directory actions | `room-agent-pinned-<id>`, `room-agent-row-pin`, `room-agent-row-archive`, `room-agent-row-remove`, `room-agent-confirm-remove`, `room-agent-cancel-remove`, `room-agent-row-share`, `room-agent-view-<active\|archived\|removed>`, `room-agent-share-identity`, `room-agent-share-done` |
| Contact directory actions | `room-contact-pinned-<id>`, `room-contact-pin-action`, `room-contact-archive-action`, `room-contact-share-action`, `room-contact-details-action`, `room-contact-remove-action`, `room-contact-pinned-matrix-<roomId>`, `room-matrix-contact-pin-action`, `room-matrix-contact-archive-action`, `room-matrix-contact-share-action` |
| Agent Markdown blocks | `room-agent-markdown-heading`, `room-agent-markdown-list-item`, `room-agent-markdown-quote`, `room-agent-markdown-paragraph`, `room-agent-markdown-divider`, `room-agent-markdown-code`, `room-agent-markdown-code-copy`, `room-agent-markdown-table` |
| Local Friends text before confirmation | `room-friends-pending-text` identifies the message body while queued or in flight. Recovery actions appear on rejection or uncertainty. |
| iPhone Agent introductions | `room-agent-share-identity`, `room-agent-card-contacts`, `room-agent-share-friend-<code>`, `room-agent-card-send`, `room-share-qr`, `room-share-qr-image`, `room-share-qr-done`, `room-share-copy`, `room-share-link`, `room-agent-invite-access`, `room-message-agent-card-<id>`, `room-introduction-contact`. Web displays `friends-agent-introduction`. |
| iPhone chat profiles | `room-chat-contact`, `room-chat-agent`, `room-message-avatar-<id>`, `room-group-member-card`, `room-agent-card-name`, `room-agent-card-description`, `room-agent-card-model`, `room-agent-quota`, `room-agent-quota-refresh`, `room-agent-edit-name`, `room-agent-nickname`, `room-agent-name-save` |
| Chat timeline chrome | `room-chat-date-header`, `room-chat-time-divider`, `room-chat-typing`, `room-chat-empty`, `room-chat-loading-messages`, `room-chat-retry-messages`, `room-run-phase-chip`, `room-chat-approval-<id>`, `room-chat-approval-choice-<choiceId>`, `room-chat-approval-more`, `room-chat-approval-confirm` |
| Friends message history | `room-chat-load-older`, `room-chat-load-older-error` |
| Friends direct photos | `room-friend-photo-picker`, `room-friend-photo-draft`, `room-friend-photo-remove`, `room-friend-photo-error`, `room-friend-photo-open-<messageId>`, `room-friend-photo-preview`, `room-friend-photo-retry`, `room-friend-photo-share` |
| Friends message replies | `room-message-reply`, `room-reply-preview`, `room-cancel-reply`, `room-reply-quote`, `room-reply-load-<messageId>` |
| Friends message reactions | `room-friend-reactions-<messageId>`, `room-friend-reaction-choice-<emoji>`, `room-friend-reaction-remove`, `room-friend-reaction-retry` |
| Workspace and Agent | `room-source-address`, `room-source-code`, `room-source-submit`, `room-agent-list`, `room-agent-<id>`, `room-open-agent-chat` |
| Agent list filters | `room-agent-filter`, `room-agent-scope-<all\|mine\|shared>`, `room-agent-status-<status>`, `room-agent-filter-reset`, `room-agent-filter-empty` |
| Owned Agent text files | `room-owned-text-attachment-picker`, `room-owned-text-attachment-draft`, `room-owned-text-attachment-remove-<index>`, `room-owned-text-attachment-status`, `room-owned-text-attachment-<messageId>-<index>` |
| Owned Agent excerpt draft | Message context action `room-agent-excerpt-open-<messageId>` appears when an approved destination is available. Picker IDs are `room-agent-excerpt-text`, `room-agent-excerpt-select-part`, `room-agent-excerpt-select-all`, `room-agent-excerpt-target-<cardId>`, `room-agent-excerpt-insert`, `room-agent-excerpt-cancel`, `room-agent-excerpt-draft`, `room-agent-excerpt-discard` |
| Account draft conflict | `room-account-draft-conflict`, `room-account-draft-keep-local`, `room-account-draft-use-remote` on iPhone. Web and Mac use `account-draft-conflict`, `account-draft-keep-local`, `account-draft-use-remote`. |
| iPhone Agent sharing | `room-agent-share-audience-<audience>`, `room-agent-share-choose-friend`, `room-agent-share-friend-<code>`, `room-agent-share-email`, `room-agent-share-receipt-<audience>`, `room-agent-share-link`, `room-agent-share-active-<audience>-<id>`, `room-revoke-share-<id>`, `room-confirm-share-revoke`. Audience identifiers use `friend`, `email`, `public`, or `unknown` for a legacy active share |
| Friends and QR | `room-friend-list`, `room-friend-query`, `room-friend-lookup`, `room-send-friend-request`, `room-my-qr`, `room-friend-code-done`, `room-start-scanner`, `room-pick-friend-code-photo` |
| iPhone scanner | `room-scan` opens a full-screen QR view directly. `room-start-scanner` opens it from Add a friend. `room-scanner-album` at bottom left opens the system photo picker even when the camera is unavailable. `room-close-scanner` returns to the opening context. Only live recognition shows an animated scan line, and Reduce Motion keeps the guide static. |
| Friends list filters | `room-contact-filter`, `room-contact-scope-<all\|favorites\|encrypted>`, `room-contact-tag-filter`, `room-contact-tag-<key>`, `room-show-hidden-contacts`, `room-contact-filter-reset`, `room-contact-filter-empty` |
| Friends contact details | `room-agent-owner-<ownerCode>`, `room-agent-owner-detail`, `room-chat-contact`, `room-contact-identity`, `room-contact-bio`, `room-contact-more`, `room-contact-friend-code`, `room-contact-service`, `room-contact-details-done`, `room-contact-private-alias`, `room-contact-private-note`, `room-agent-owner-message` |
| Featured Friends Agents on iPhone | `room-contact-featured-agent-<index>`, `room-contact-featured-agent-open-<index>` |
| Sharing and approvals | `room-share-agent`, `room-create-agent-share`, `room-manage-shares`, `room-approval-list`, `room-inbox-empty`, `room-inbox-history`, `room-approval-detail`, `room-approval-title`, `room-approval-preview`, `room-approval-duration`, `room-choice-<id>`, `room-confirm-choice`, `room-approval-resolved-state` |
| Approval consent and source facts | `room-approval-changed`, `room-approval-response`, `room-approval-execution`, `room-approval-verification` |
| Friends groups | `room-group-create`, `room-group-title`, `room-group-member-<friendCode>`, `room-group-create-submit`, `room-approval-group-invite/<groupId>`, `room-choice-join`, `room-choice-decline`, `room-group-roster-button` |
| Group Agent targeting | `room-group-agent-picker`, `room-group-agent-everyone`, `room-group-agent-<agentId>` |
| Matrix account and recovery | `room-matrix-account`, `room-matrix-connect-managed`, `room-matrix-homeserver`, `room-matrix-user`, `room-matrix-password`, `room-matrix-login`, `room-matrix-recovery-key`, `room-matrix-recover` |
| Encrypted Matrix rooms | `room-matrix-chats`, `room-matrix-room-list`, `room-matrix-chat-<id>`, `room-matrix-message-composer`, `room-matrix-message-send`, `room-matrix-send-unknown`, `room-matrix-load-earlier`, `room-matrix-timeline`, `room-matrix-latest` |
| Matrix reply references | `room-matrix-reply-jump-<messageId>`, `room-matrix-reply-load-<messageId>`, `room-matrix-reply-unavailable-<messageId>` |
| iPhone Matrix reply draft | `room-matrix-reply-to-<eventId>`, `room-matrix-reply-draft`, `room-matrix-reply-draft-remove`, `room-matrix-reply-draft-unavailable` |
| Unsupported encrypted Matrix attachment | `room-matrix-unsupported-attachment-<messageId>` |
| Matrix encrypted text file preview | `room-matrix-text-file-<messageId>`, `room-matrix-text-file-preview`, `room-matrix-text-file-content` |
| Matrix contact account and acceptance notice | `room-matrix-contact-<roomId>`, `room-matrix-contact-more`, `room-matrix-contact-id`, `room-matrix-contact-server`, `room-matrix-contact-details-done`, `room-matrix-contact-checking`, `room-matrix-contact-unavailable`, `room-matrix-contact-retry`, `room-matrix-contact-checked` |

The iPhone tab bar labels each root page. The top toolbar shows its frequent actions and opens search on demand. The More menu holds Settings, QR, and Agent link actions where available. The Chats filter holds chat type, archive, and encrypted chats. Root lists omit duplicate large titles. Active filters, including Archived chats, show a removable label. In direct and group chats, tapping the conversation name opens contact details or group members. Chat rows show a preview when there is a message, and an empty timeline shows loading or retry feedback while history is unavailable.

The iPhone Friends contact profile shows the biography and featured Agents published on the signed-in Friends service when available. An Agent's public card opens through the same service's share flow. The contact's Friends code and service are available in the ellipsis sheet. For encrypted Matrix contacts, the ellipsis sheet holds the acceptance notice and its confirmed identity. Encrypted history stays available from the contact profile.

Friends avatars use the same Friends code in chat lists, conversation titles, contact cards, group rosters and message authors. Group rows compose portraits from joined members. Account groups use the ordered `avatarMembers` from the thread index; the signed-in owner maps to the green self portrait. Every client draws the same group mosaic: an empty four-artwork tile, one portrait for one or two members (preferring a member other than self), a triangle for three, two columns for four, and three centered columns for five to nine, in a rounded square with the shared gray background. Agent appearance follows the authorized workspace, accepted card or group grant. If a paired workspace goes offline, the iPhone uses the account catalog appearance when present and falls back to the cached workspace appearance. The encrypted room roster and timeline display Matrix thumbnails when the active Matrix session can read them.

Chats, Friends, and Agents align compact portraits and titles in rounded rows. Pinned portraits wrap into additional rows within the list, without visible captions or pin icons. VoiceOver announces the name and pinned state. On iPhone, returning from another app keeps the active chat. A cold launch can reopen it after login verification and a match in the current unarchived chat directory. The first verified owned-thread page and matching cached workspace portraits render while source discovery refreshes. Chat rows include the Agent workspace when available. Rows open on tap and keep their swipe and long-press actions. Chat rows show the latest available message on one line, with an ellipsis at the trailing edge if needed. On iPhone the verified account response can already supply a direct or joined-group preview. An older cached message must not replace it. When access changes, clear the affected previews along with history and ignore pending inbox replies from the old scope. Visible conversations that do not carry message text in the inbox fetch it through the existing authorized conversation read. Preview reads do not mark a conversation as read. Chat timestamps and unread indicators sit at the trailing edge. Contacts with a direct chat also have a contact details button.

Known workspace connectivity and Agent availability appear on the lower-right corner of the portrait. A filled dot indicates online or ready, and a ring indicates offline. VoiceOver reads the status. Friends and rows with unknown connectivity have no presence mark. Setup, sign-in, and access states remain in the Agent subtitle.

Friends and Agents have a filter menu in the navigation bar. Friends can show favorites or encrypted contacts, narrow Friends records by private tag, and include hidden contacts on demand. Encrypted contacts have their own section and use the encrypted scope independently of Friends preferences. That scope also exposes setup when needed. Agent ownership and status filters combine with search by name, workspace or owner, and description. Clearing filters keeps the current search. Switching accounts clears the search and filters.

New chat can create a Friends group and invite accepted friends. The invite appears in Inbox. Joining opens the existing server conversation and shows messages within its membership history. The group roster identifies the owner and available Agents. The composer starts with Everyone selected. A user can select an authorized Agent for one send, and a confirmed send returns the composer to Everyone.

Eligible owner messages in direct paired Agent chats expose `room-track-run-<runId>` when iOS allows Live Activities. While an eligible timer runs, the toolbar offers `room-track-scheduled-run-<runId>` without creating a chat bubble for the private goal. A new slot requires a new tracking action. The chat toolbar uses `room-stop-tracking-run` for the selected run. A system activity tap rechecks the exact run before opening the chat. The activity shows a generic label and a distinct phase symbol. Settings can send a generic local test notification using the current iOS authorization.

Paired Mac workspaces that enable MCP management offer `room-workspace-mcp`. The iPhone catalog exposes `room-mcp-catalog`, a row `room-mcp-preset-<id>` and its connection action `room-mcp-connect-<id>`. OAuth progress and cancellation use `room-mcp-authorization` and `room-mcp-cancel`. The access-token input uses `room-mcp-token`. A connection is stored on the selected Mac and can be scoped to chats and Agents there.

## Pile In account on macOS, iOS, and Web

The macOS personal login appears in Me, Settings → Account, and Add Friend. It uses the system browser for Apple and Google, with a separate email-code option. The native iPhone workspace uses the system authentication session, and the Web workspace opens a browser sign-in window. All three read the same Friends account using the same verified email. The compatible Expo client offers the Friends directory on iOS and Android, with a separate Matrix entry.

| Surface | `data-testid` / `testID` |
| --- | --- |
| Mac and Friends Web providers | `friends-account-login`, `friends-account-apple`, `friends-account-google`, `friends-account-email-option` |
| Mac and Friends Web navigation | `friends-account-methods`, `friends-account-cancel`, `friends-account-change-email`, `friends-account-enter-email` |
| Native iPhone account sign-in | `room-login`, `room-login-apple`, `room-login-google`, `room-login-email-option`, `room-login-methods`, `room-login-email`, `room-login-code`, `room-login-submit`, `room-login-resend`, `room-login-change-email`, `room-login-enter-email` |
| Expo native login and handoff | `friends-mobile-login`, `friends-mobile-apple`, `friends-mobile-google`, `friends-mobile-email-option`, `friends-mobile-email`, `friends-mobile-code`, `friends-mobile-send`, `friends-mobile-verify`, `friends-mobile-error`, `friends-mobile-retry` |
| Expo native signed-in account and contacts | `friends-mobile-account`, `friends-mobile-contacts`, `friends-mobile-search`, `friends-mobile-clear-search`, `friends-mobile-contact-<code>`, `friends-mobile-logout` |
| Expo native workspace switch | `friends-mobile-matrix`, `signin-open-friends`, `settings-open-friends` |

## Agent chat actions (GET-542)

`kind:chat_action` reuses `personal-decision` and its approve/reject controls, with the actual requesting contact, readable operation, exact members/recipient and message preview. No group is created before owner approval. Successful cards show `personal-chat-action-result` and `personal-chat-action-open`, which opens the saved target conversation. The original chat also retains a result receipt; target messages identify the requesting Agent. Reload preserves the group, sender and first message. `dev/chat-tools-acceptance.mjs` verifies this journey and a 390px layout with isolated synthetic data.

## A2A profiles and Tormie notes

Add Agent uses the advertised name when the optional name is blank. Contact profiles show the service's description, skills and examples in `im-a2a-profile` / `im-a2a-skill`. A verified PNG from the authorized card appears in the existing contact avatar. Chat replies render Tormie note results in `im-note-statistics` with the snapshot time, scope and `im-note-statistics-source` link. A visible note credits the connected Agent and describes Pile In’s format and link checks. The reply uses ordinary Markdown when structured data is unavailable.

In a private chat with an authorized Tormie contact, `im-draft-tormie-note` places the selected message in the composer as an editable create request. Send submits the draft for review. Use `im-tormie-note-review` to open the original Tormie review page, then reconcile the original task from its status row. Use `im-tormie-note-dismiss` to end the local wait and continue the conversation while leaving the original outcome unverified. A verified create or update shows `im-tormie-note-saved` with a versioned link in `im-tormie-note-open`.

## Desktop integrations

`im-nav-plugins` opens `im-plugins` in the personal workspace. Use `im-plugins-all` (default), `im-plugins-saved`, `im-plugins-history` with `im-tool-activity`, `im-plugins-skills`, `im-plugins-packs`, or `im-plugins-access`. The current view accepts `im-plugins-search` (Cmd/Ctrl+K). The directory uses `im-plugins-refresh`, `im-plugins-empty`, `im-plugins-scroll`, `im-plugins-source`, `im-plugins-category-<id>`, `im-plugins-more-<official|community>`, `im-plugins-add-custom`, `im-plugins-add-address`, `im-plugins-group-<custom|official|community>` and `im-plugin-<custom|mcp>-<id>`. Each entry shares its connection actions with Settings, including `personal-add-mcp`, `personal-preset-token-toggle-<id>` (directory only), and `personal-preset-disconnect-<id>`. Selecting a saved preset status or `personal-connection-access-<id>` opens the exact connection’s permissions, including for renamed connections. Saving a service does not grant chat access.

The remove actions on hand-added connections, desktop services and catalog presets open `personal-removal-review` for that connection. `personal-removal-cancel` receives initial focus. Escape or Cancel returns to the trigger without changing local or remote access. Only `personal-removal-confirm` sends the removal. While it is pending, dismissal and repeat submissions are disabled. A rejected request keeps the reason in the review. Check `personal-nango-removal-receipt-ID` if the remote session could not be confirmed as revoked.

Use `catalog-skills` or `catalog-packs`, then `catalog-item-<id>` to open `catalog-preview`. Select `catalog-agent`, confirm `catalog-install`, and check `catalog-done`. With no eligible agent, `catalog-discover` opens Discover. Optional `catalog-tool-<id>` links filter the connector list without authorizing the service.

## Nango and MCP access (GET-538)

Settings → Connections offers separate Agent and tool entries. Add Agent opens the existing local picker or its registry tab, accepts a typed A2A address, and links to the device invitation flow. Personal-service sign-in and the default local assistant settings remain available. Add Tool accepts a typed MCP address or uses the existing Nango OAuth setup. The advanced panel still offers address auto-detection and manual protocol selection. Settings labels installation, detected login, and adapter support separately. When the selected conversation contains a matching run record, its latest recorded status and time appear alongside that Agent or connection. The A2A form focuses its required address and can use the published Agent name. The MCP form starts with its required name.

Tools have a collapsed editor for each MCP connection. Credentials are password inputs held in memory only. Connection defaults choose agents and conversations; chat details (`im-results`) can override agents in just that chat without changing defaults or other chat overrides. Connection-wide enable/tool filters are labeled explicitly. Saving uses a version and replayable client ID; clean editors follow refreshed versions, unsaved editors keep drafts and require an explicit reload after conflicts.

| Surface | `data-testid` |
| --- | --- |
| Nango form and secret fields | `personal-nango-toggle`, `personal-nango-form`, `personal-nango-base-url`, `personal-nango-api-key`, `personal-nango-integration-id`, `personal-nango-connection-id` |
| Nango filter / submission | `personal-nango-tools-toggle`, `personal-nango-tools`, `personal-nango-save`, `personal-nango-cancel`, `personal-nango-error`, `personal-nango-new-attempt` |
| Explicit session renewal | `personal-nango-session-ID`, `personal-nango-expiry-ID`, `personal-nango-renew-ID`, `personal-nango-renew-error-ID`, `personal-nango-renew-new-attempt-ID`, `personal-nango-renew-receipt-ID`, `personal-nango-removal-receipt-ID` |
| Recovery readback / explicit local retirement | `personal-nango-recovery`, `personal-nango-recovery-refresh`, `personal-nango-recovery-retire-ID`, `personal-nango-recovery-cleanup-pending` |
| Service catalog actions | `personal-preset-connect-ID` (public), `personal-preset-authorize-ID` (browser authorization), `personal-preset-connected-ID`, `personal-preset-stale-ID`, `personal-preset-token-ID`, `personal-preset-token-save-ID`, `personal-preset-website-ID` |
| Browser authorization progress | `personal-oauth-flow`, `personal-oauth-link`, `personal-oauth-cancel`, `personal-oauth-retry` (a settled attempt that is not ready offers to start the same authorization again, except when the server reports `retryable: false`), `personal-oauth-error-code` (the service's bounded `error` code of a refused callback, shown under the message of a settled attempt; a refused token exchange reports its code inside the message instead and shows no separate code line), `personal-oauth-browser-note` (the browser could not be opened; the link is then shown in the open), `personal-mcp-authorize` (the quiet hint, hidden while `personal-mcp-authorize-error` is shown). A settled attempt that is not ready is never styled as ready: a failure, an unconfirmed outcome and a timeout use the danger tone, while a ready attempt and a cancellation the owner chose keep the plain panel. The panel brings itself into view when an attempt settles without becoming ready, because the address form comes back above the catalog |
| Hand-added connection rows | `personal-connection-remove-ID`, `personal-connection-reauthorize-ID` (a saved browser authorization), `personal-connection-stale-ID`, `personal-connection-details-ID` (the disclosure that shows the saved service address, type and credential note) |
| Hand-added MCP address that needs a grant | `personal-integrations-error`, `personal-mcp-authorize-error` (offered beside the error after a refused handshake) |
| Quick tools that need authorization first | `im-quick-chat-tool-preset-token`, `im-quick-chat-tool-oauth`, `im-quick-chat-tool-oauth-cancel`, `im-quick-chat-tool-stale-hint`, `im-quick-chat-tool-stale-ID`, `im-quick-chat-tool-open-connections`, `im-quick-chat-tool-authorize-settings` (a pasted MCP address that needs a grant; an Agent Card that demands a token has no browser route), `personal-mcp-access-ID-stale` |
| Global / current-chat access | `personal-mcp-access`, `personal-chat-mcp-access`, `personal-mcp-access-refresh`, `personal-mcp-access-error` |
| Lapsed grant inside the scope editor | `personal-mcp-access-ID-stale`, `personal-mcp-access-ID-reauthorize`, `personal-mcp-access-ID-reauthorize-cancel` (while the grant it started is in flight), `personal-mcp-access-ID-authorize-link` (the browser could not be opened), `personal-mcp-access-ID-reauthorize-error`, `personal-mcp-access-ID-refused` (a save the lapsed grant does not allow: only narrowing or turning the scope off) |
| Connection editor | `personal-mcp-access-ID-toggle`, `personal-mcp-access-ID-enabled`, `personal-mcp-access-ID-contact-CONTACT`, `personal-mcp-access-ID-thread-THREAD` |
| Service tool catalog in the editor | `personal-mcp-access-ID-tools-toggle`, `personal-mcp-access-ID-tools-load`, `personal-mcp-access-ID-tools-filter` (more than three tools), `personal-mcp-access-ID-tool-NAME`, `personal-mcp-access-ID-tools-error`, `personal-mcp-access-ID-tools-unlisted` and `personal-mcp-access-ID-tools-unlisted-remove` (names typed in the list that the service does not offer), `personal-mcp-access-ID-tools-unlisted-all` (every typed name is unlisted, so clearing the list would allow all tools and no remove button is offered), `personal-mcp-access-ID-tools-emptied` (the last tool was unticked, so the list is empty and allows all tools), `personal-mcp-access-ID-tools` |
| Save / recovery / override | `personal-mcp-access-ID-save`, `personal-mcp-access-ID-reload`, `personal-mcp-access-ID-error`, `personal-mcp-access-ID-notice`, `personal-mcp-access-ID-version-changed`, `personal-mcp-access-ID-use-default-contacts` |

`dev/mcp-access-acceptance.mjs` uses a synthetic Nango server and isolated workspace to exercise real form submission, token isolation, scope persistence, conflict recovery, renewal, per-chat overrides and 390px layout. When manual recovery reads overlap connection changes, only the latest read can update records, errors or button availability. Background reads leave the visible retirement buttons usable. A manual refresh or mutation still disables them. The browser fixture delivers a pre-removal snapshot late, holds another read across a pointer click and checks both retirement receipts without replaying remote calls. `dev/mcp-native-acceptance.mjs` runs the Nango create/read/scope/renew/delete journey through the real fixed Electron IPC with a hidden window and isolated profile. Provider account acceptance is separate.

## First conversation: Pile In Bot (GET-518)

The initial local welcome uses `bot-welcome`, `bot-connect`, `bot-model` and `bot-explore`. The profile uses `bot-profile-template`, settings use `workspace-guide-template`, Web uses `web-bot-explore`. In `bot-template`, inspect `bot-skills`, `bot-skill-<name>`, `bot-tools`, `bot-config`, then `bot-download` or on desktop `bot-copy` → `bot-copy-privacy` and the DSH form. `bot-dsh` connects the original Bot. Supported accounts can open feedback with `bot-feedback` or `bot-report`. Long model lists expose `im-model-search` and `im-model-less` after selecting `more` in `im-model-select`.

New workspaces open one persistent guide DM, identified by the product mascot. Configuration detection is distinct from successful execution. Existing profiles keep their normal entry; Settings → 测试与引导 deliberately reopens the guide without clearing data. The inline guide uses existing contact/discovery/connection/role flows and approvals.

In a new Mac workspace, Pile In Bot can open the configured official Matrix welcome room. After the app confirms membership, Pile In Bot settings show the welcome message (`workspace-official-welcome`) and `workspace-official-welcome-open` opens the room. An unresolved join exposes `workspace-official-welcome-retry`. The person’s marked join appears as a contact card in the room, where another member can use the existing add-contact action. [Official welcome room](matrix-events.md#official-welcome-room)

Existing unbound Pile In Bot and historical Roomie companions use the saved local default, then Codex, Claude Code and Pi when eligible. This works after onboarding is complete. The original Roomie conversation and identity survive the upgrade, and its settings show the selected local model through the normal Agent information card. A later authentication/configuration failure keeps the selected backend and exposes its current state.

| Surface | `data-testid` |
| --- | --- |
| Guide / backend | `workspace-guide`, `workspace-guide-backend` |
| Environment / local contacts | `workspace-guide-discover`, `workspace-guide-local` |
| Connections/device requests / roles | `workspace-guide-connect`, `workspace-guide-roles` |
| Owner name / finish / saved | `workspace-owner-name`, `workspace-guide-finish`, `workspace-guide-completed` |

`node dev/agentroom-acceptance.mjs` and `--native` check guide entry/actions and profile isolation. The old welcome remains a fallback for bootstrap fixtures without a guide.

Personal device sharing lives under Settings → Connections. `device-sharing`, `device-sharing-form`, `device-sharing-name`, `device-sharing-address`, `device-sharing-recipient`, `device-share-{contactId}`, `device-sharing-save`, `device-sharing-disable`, `device-sharing-resume`, `device-sharing-state`, `device-sharing-edit-grant`, `device-sharing-reveal`, `device-sharing-hide-invite`, `device-sharing-revoke`, `device-sharing-url`, `device-sharing-token`, `device-sharing-copy`, `device-sharing-retire-legacy`, and `device-sharing-open-request` cover the host flow. Opening an invitation focuses `device-sharing-audience`, which displays the saved recipient even with a different address in the draft. Hiding the invitation returns focus to its trigger, or to the recipient field if the trigger is no longer available. Editing a grant focuses the recipient field and changing the form hides any previous invitation. The existing `personal-node-*` enrollment IDs remain compatible. `personal-node-paste` and `personal-node-invitation` accept an explicitly pasted invitation without clipboard-read permission. Avatar `im-presence-dot` retains `data-state=online|reconnecting|offline|attention|unknown` for the raw API projection. Its `data-status` describes the visible signal and can also be `working`, `waiting` or `configured`. Contact rows, `im-contact-presence` in contact details and settings, and `im-header-status` in direct chats expose the same readable status with source information. Contact details show the source device's last successful check when live presence is unavailable. Local-only people have no online badge. See the [device setup and readiness limits](personal/peer-devices.md).

Mac Matrix friend rows and cards expose `matrix-contact-presence` with `data-state=online|unavailable|offline`. Friend chat headers use `im-header-status` and avatars use `im-presence-dot` for known online and offline states. `matrix-share-presence` is the account settings toggle for the current device.

Personal automatic Bot avatars use `im-avatar` with `data-avatar-source="bot"`; the image uses `im-avatar-image`. An explicit persona icon takes precedence. Native service images arrive as bounded PNG data URLs, with the service brand as fallback.

## Pile In first-use and test mode

The empty chats home offers onboarding without blocking sidebar navigation or legacy links. Settings adds a 测试与引导 tab. Test profiles show a persistent mode label. Test-only reset rotates to a fresh profile; the normal workspace never has that reset button.

| Element | `data-testid` |
| --- | --- |
| Welcome / owner name | `workspace-welcome`, `workspace-owner-name` |
| Start / role setup / connect | `im-welcome-start`, `workspace-welcome-agents`, `workspace-welcome-connect` |
| Preferences / reopen | `personal-tab-testing`, `workspace-tools`, `workspace-reopen-welcome` |
| Enter / reset / return | `workspace-enter-test`, `workspace-reset-test`, `workspace-leave-test` |
| Persistent mode | `workspace-mode` (`data-test-mode`) |

`node dev/agentroom-acceptance.mjs` and `--native` cover welcome persistence, reopen, profile isolation and recovery using synthetic data. Details: [testing](personal/testing.md).

## Local quick add and Agent cards (GET-498)

The shared model picker uses the same visible order for pointer and keyboard selection. `dsh-search` and `cloud-search` accept Enter for the first visible result. Up and Down move between search and options. Escape closes the list, clears its filter and returns focus to the current model. Selecting another route still invalidates the list. While `im-agent-card-refresh` is busy it keeps keyboard focus, exposes `aria-busy` and ignores repeated activation.

Contacts lists people. Agents lists Agents. The plus button, empty state and welcome action follow the current directory. In New chat, `im-new-contact` opens the person lookup (`friends-search`) or account setup. `im-local-human` saves a local-only person. `im-new-agent` and the welcome local-assistant action open the same local-first Agent picker. `im-new-agent-invite` and `im-agent-invitations` open `shared-agent-panel`. On Web the panel and Cloud Agents live under Agents. Only a validated same-service card or group Agent link in `shared-agent-link` offers `friends-open-agent-card` or `friends-open-group-agent`. A link opens the existing sharing flow without creating a friendship or granting access. The public profile action requires a published card. Names alone do not confer access. The Agent link field accepts plain cards across the two official HTTPS origins and resolves them on the active service. It rejects handoff credentials and unrelated origins. Group links stay on their original service.

On iPhone, `room-new-contact`, `room-new-agent` and `room-new-agent-invite` open friend lookup, computer setup and shared card preview. The Agents toolbar menu `room-add-agent` exposes `room-add-own-agent` and `room-invite-agent`. Both `room-agent-invitations` and Inbox lead to received invitations. Invitation-only senders do not populate Friends.

 Installed, supported assistants with detected login and valid model configuration come first; recent direct chats order otherwise equivalent candidates, then names provide a stable fallback. “最近聊过” is conversation evidence, not execution verification. A candidate can verify a reply and join the directory. An added Agent can open its chat or explicitly repeat the test. The picker explains the potential quota cost. Model errors open the existing Agent editor; login goes to connection settings. Unsupported installed adapters are disclosed separately without a chat action. Opening an existing chat sends no greeting and runs no model. A first-time registration sends a separate challenge before opening the chat. Lost adoption receipts reuse the same clientId, failed chat opens preserve adoption, and refresh retains visible rows but disables stale actions until revalidated.

Desktop New chat → `im-new-api` and the picker shortcut `dsh-new` share the [native API form](personal/dsh.md). The signed-in `im-cloud-agents` directory row and `im-local-cloud` shortcut open Cloud Agents in a separate dialog. With no cloud Agent yet the form opens immediately. `cloud-local` switches to a fresh local form without copying credentials. Model controls use `{dsh|cloud}-load`, `-load-error`, `-reload`, `-model`, `-search` and `-option-{id}`. Local-only controls include `dsh-options`, `dsh-manual`, `dsh-saved`, `dsh-reuse`, `dsh-add-model`, `dsh-choose-{id}`, `dsh-remove-{id}`, `dsh-key`, `dsh-provider`, `dsh-endpoint`, `dsh-save` and `dsh-switch`.

In a local API chat, `dsh-switch` opens `dsh-quick` on the current connection. Use `dsh-quick-search`, `dsh-quick-reload`, `dsh-quick-more` and `dsh-quick-saved-{model}`. The `dsh-quick-new` heading identifies newly listed IDs. Select `dsh-quick-option-{model}` or `dsh-quick-manual` and confirm with `dsh-quick-apply` for a new ID. Listing errors appear in `dsh-quick-error`. Open the full editor with `dsh-manage`.

When editing a model Agent, `dsh-boundary` displays a different destination and `dsh-continue` opts into updating the existing Agent. It starts unchecked. With it unchecked, `dsh-save` opens a separate Agent and chat. Reusing the current saved connection skips this choice. The loopback test in `dev/model-picker-acceptance.mjs` verifies both endpoints.

The Agent picker offers custom roles. The role editor places assistant binding before name/instructions; appearance and model/username/biography are disclosed on demand. Closing disclosures retains their values; invalid fields reopen their containing disclosure. Existing connections and backend identity are preserved.

| Surface | `data-testid` |
| --- | --- |
| Welcome / Pile In Bot entry | `workspace-welcome-local`, `workspace-guide-local` |
| Picker / fresh check / retry | `im-local-picker`, `im-local-refresh`, `im-local-retry` |
| Reply check / cancel / verified example | `im-local-recheck-<agentId>`, `im-local-cancel-<agentId>`, `im-local-check-example` |
| Per-assistant model settings | `im-local-model-<agentId>`, then scope `im-model-select` and `im-model-thinking` to the candidate. Use `im-local-model-save` or `im-local-model-cancel`. |
| Candidate / row action | `im-local-candidate-<agentId>`, `im-local-action-<agentId>` |
| Unsupported disclosure / empty / connect | `im-local-other`, `im-local-empty`, `im-local-connect-empty`, `im-local-connect` |
| Agent picker / local person entry | `im-local-customize`, `im-local-human` |
| Editor disclosures | `im-contact-appearance`, `im-contact-advanced` |
| Shared contact/profile card | `im-agent-card`, `im-agent-card-model`, `im-agent-card-thinking`, `im-agent-card-quota`, `im-agent-card-source`, `im-agent-card-refresh`, `im-agent-card-error`, `im-agent-card-capabilities`, `im-agent-card-access`, `im-agent-card-meter`, `im-agent-card-details`, `im-agent-card-details-toggle`, `im-agent-card-history-toggle`, `im-agent-card-history-data`, `im-agent-card-history-retry`, `agent-origin-tag`, `im-contact-business-card`, `im-contact-share` |
| Local human contact card | `im-contact-human-card`, `im-start-chat`, `im-edit-contact` |
| Private labels on personal contact cards | `contact-labels`, `contact-label-edit`, `contact-label-input`, `contact-label-add`, `contact-label-chip-<id>`, `contact-label-choice-<id>` |
| Label filtering and management (both retry buttons share the pending state via `aria-busy` and `aria-disabled`. Rename selects the name. Escape or Cancel returns to the row. Delete focuses Cancel first) | `contact-label-filter-toggle`, `contact-label-filter-<id>`, `contact-label-clear`, `contact-label-manage`, `contact-label-rename-<id>`, `contact-label-new-name`, `contact-label-save-name`, `contact-label-save-error`, `contact-label-delete-<id>`, `contact-label-delete-confirm`, `contact-label-cancel`, `contact-label-confirm-delete`, `contact-label-retry` |
| Agent availability disclosures | `im-agent-group-offline`, `im-agent-group-setup`, `im-start-group-offline`, `im-start-group-setup`. Summaries append `-toggle` |
| 访客对话与公开名片 | `agent-share-conversation`, `agent-share-inbox`, `agent-share-profile-open`, `agent-shared-profile`, `agent-shared-model`, `im-agent-sharing-model` |
| 创建 Agent 分享链接 | `im-agent-sharing-connection`, `im-agent-sharing-retry`, `im-agent-sharing-connection-help`, `im-agent-sharing-create`, `im-agent-sharing-link-<id>`, `im-agent-sharing-link-<id>-copy` |

Personal contact and Agent cards can use the same private labels. Cards show up to three chips and expand to expose the remaining labels. Clicking a chip opens the filtered directory. Multiple selected labels are combined with AND and can be used with the People or Agent filter. Rename applies to the entire workspace and delete shows the number of affected card assignments.

Contact and Agent presence badges show “在线” or “离线” when available. An unobserved or private state has no badge. A2A services with a discovered card use a lightweight Agent Card check every 30 seconds and show offline after two consecutive transport failures. Authentication rejection clears the badge. Saved A2A contacts stay visible while awaiting a signal. The task-progress polling cadence is independent.

The contact directory prioritizes saved, usable Agents, with local execution first. Offline and setup rows collapse when usable Agents exist and expand for matching searches or labels. The compact rows show only the status or a source needed to distinguish a duplicate name. Automatic names omit known provider and device noise, while custom names stay intact. Contact details and the chat-header profile share the Agent card. It shows known adapter capabilities, device access, next-message model and thinking, and reported quota windows with accessible remaining-percentage meters. Zero stays visible, unknown quotas explain the reason, and reset times, credits, source and stale observations stay readable. Source tags identify local and enrolled remote Agents, with the enrolled device name where available. The local Codex account may include a plan and a separate seven-day usage disclosure. Connection and reply details can be expanded. Generated remote handles are listed in connection details. “重新读取” refreshes just this contact and preserves the last available information on failure. The meter, refresh icon and disclosure honor reduced motion. Remote nodes forward only public configuration and usage metadata. Older peers that omit it remain unknown. Isolated synthetic acceptance uses `node dev/local-agent-cards-acceptance.mjs` or `--native` with `AGENTROOM_CARDS_EVIDENCE_DIR`.

Eligible contacts open Friends sharing from `im-contact-share`. The Agent profile, sharing preview and received card use the original Agent name, description and portrait. Desktop and Web expose `agent-card-name` and `agent-share-description`. On iPhone, a private nickname can appear above the original name on the local profile. It never changes the shared name. The native Agent card uses `room-agent-card-name` and `room-agent-card-description`. A Friends link keeps the card details captured when it was created. The basic share form offers a per-link description, welcome message and up to three starter questions. The advanced disclosure previews optional card entrance, portrait motion and a start-button cue. Motion plays briefly and respects Reduce Motion. In an empty writable conversation, selecting a starter fills an empty composer and focuses it for editing. The recipient uses the regular Send button. Desktop selectors include `im-agent-share-description`, `im-agent-share-welcome`, `im-agent-share-starter-{index}`, `im-agent-share-advanced`, `im-agent-share-motion-{entrance|avatar|cue}`, `im-agent-share-preview`, `im-agent-share-replay` and `agent-share-starter-{index}`. iOS uses `room-share-agent-description`, `room-share-agent-welcome`, `room-share-agent-starter-{index}`, `room-share-advanced`, `room-share-motion-{entrance|avatar|cue}`, `room-share-preview`, `room-share-replay` and `room-share-starter-{index}`. Federated friend cards display the owner's chosen avatar, reported availability, collaboration capability and the skill names they shared.

## macOS updates

On packaged personal desktop builds, a compatible newer release adds an update control above Refresh in the lower-left rail. Hover or keyboard focus reveals the version change. Clicking downloads and automatically restarts when the workspace is idle. Pending work shows the waiting card and the option **稍后更新**. Manual checks are available in the Pile In menu.

| Element | `data-testid` |
| --- | --- |
| One-click update, progress and retry / version tooltip | `im-update` / `im-update-tooltip` |
| Postpone the queued restart | `im-update-postpone` |
| Manual check feedback | `im-update-status` |

## Personal conversation workspace

The `im-conversation-menu` positions itself from the actual panel bounds. New items or wrapped labels can move it away from a screen edge. A menu taller than the available window scrolls internally. Escape returns to the originating row. `im-filter-options`, applied filters and conversation menu actions use a minimum 44 CSS pixel height.

The Mac Electron app opens the personal workspace by default. Its renderer shares `apps/personal` UI, uses the dedicated `window.agentStudioPersonal` preload and fixed IPC, and leaves API HTTP to its owned utility. It does not read the old session or start legacy connectors. Personal data belongs to the Electron profile's `personal` directory; the auxiliary web build has separate `.local/personal` data. See [setup](personal/README.md) and [the IPC contract](api.md#default-personal-desktop-ipc).

The existing native window and traffic lights remain. Closing hides it while work continues; Dock activation reopens it, and quit closes its utility. Native menu commands are New (`⌘N`), Search (`⌘K`) and Settings (`⌘,`). macOS Messages informs navigation and reading comfort; Pile In has its own [visual language](personal/visual-language.md). A quiet sidebar frames rounded gray Agent reply bubbles in direct and group chats, including streaming replies, while deep slate-blue outgoing bubbles identify the owner's messages. Contact identity is aligned with the conversation toolbar. There is no top-left app logo. Narrow widths use a single list or chat with Back. Reload/deep links restore the selected chat. A save action opens the native dialog, then reports the saved artifact's byte hash.

| Messenger element | `data-testid` |
| --- | --- |
| App / navigation | `im-app`, `im-nav-chats`, `im-nav-contacts`, `im-nav-agents`, `im-nav-discover`, `im-nav-approvals` |
| Discovery / search / connection entry | `discovery-page`, `discovery-search`, `discovery-add`, `discovery-tab-<all|personal|a2a>` |
| Local PA account details and label | `personal-service-account-<instanceId>`, `personal-service-edit-<instanceId>`, `personal-service-label`, `personal-service-label-save` |
| Self-hosted PAs | `personal-gateways`, `personal-service-connect-openclaw`, `personal-service-connect-hermes`, `personal-gateway-address`, `personal-gateway-key`, `personal-gateway-submit`, `personal-gateway-reviewed`, `personal-gateway-cancel`, `personal-integration-choice` |
| Connect a PA / add account | `discovery-services`, `personal-service-connect-<id>`, `discovery-service-chat-<connectionId>` |
| Discovery contacts and public catalog | `discovery-open-local-<contactId>`, `discovery-open-connection-<contactId>`, `discovery-result-<catalogId>` |
| Discovery preview and device selection | `discovery-preview`, `discovery-preview-close`, `discovery-preview-confirm`, `discovery-preview-retry`, `discovery-device-agent-<agentId>`, `discovery-error`, `discovery-notice` |
| New / settings / search / refresh | `im-new`, `im-settings`, `im-search`, `im-refresh`, `im-refresh-status` (always present; empty and visually hidden while idle, otherwise busy, completed or incomplete workspace refresh) |
| Owner profile / list toolbar / integrated search | `im-profile`, `im-list-toolbar`, `im-search-group` |
| Native window drag strip | `im-window-drag` |
| Filter disclosure / options | `im-filter-toggle`, `im-filter-options`, `im-filter-clear` (keeps the search text) |
| List filters | `im-filter-all`, `im-filter-group`, `im-filter-agent`, `im-filter-human`, `im-filter-history` |
| Conversation filters | `im-filter-pinned`, `im-filter-attention`, `im-chat-archive`, `im-archive-clear` |
| Empty inbox / expand within archive scope / reset / first chat | `im-inbox-empty`, `im-chat-expand-search`, `im-chat-reset-filters`, `im-chat-start-first` |
| Empty contact or Agent directory / create / clear current search | `im-directory-empty`, `im-directory-create`, `im-empty-clear-search` (also in approvals and Agent work) |
| Group message pins | `im-chat-pins`, `im-chat-pins-panel`, `im-chat-pins-item`, `im-message-pin` |
| Pile In Bot settings disclosure | `workspace-guide-pin`, `workspace-guide-pin-panel` |
| Pinned conversations / pin toggle | `im-pinned`, `im-pin-<conversationId>` |
| Pin context menu / toggle / reorder | `im-conversation-menu`, `im-menu-pin`, `im-pin-earlier`, `im-pin-later` |
| Chat / contact / approval rows | `im-chat-<id>`, `im-contact-<id>`, `im-approval-<id>` |
| Conversation message preview | `im-chat-preview` scoped to a full chat row, `im-chat-attention` beside its title |
| Source device filter | `im-filter-device-<sourceId>`, `im-filter-devices-all`, `im-filter-device-clear`. Web uses the same suffixes with `web-`. Device transfers without a workspace use `peer/<code>`. |
| New conversation / group / contact | `im-welcome-start`, `im-new-chat`, `im-new-group`, `im-new-contact`, `im-new-agent`, `im-new-agent-invite`, `im-start-<contactId>`, `im-start-friend-<code>`, `im-start-matrix-<roomId>` |
| Contact profile / start / edit | `im-contact-detail`, `im-start-chat`, `im-edit-contact` |
| Full provider name / editor source / suggested name | `im-contact-source-name`, `im-contact-name-source`, `im-contact-name-suggestion` |
| Contact editor / fields | `im-contact-editor`, `im-contact-name`, `im-contact-handle`, `im-contact-description`, `im-contact-backend`, `im-contact-instructions`, `im-contact-save` |
| Per-Agent model and thinking depth | `im-agent-options`, `im-model-select`, `im-model-thinking`, `im-profile-refresh`, `im-model-provider`, `im-model-name` |
| Explicit Pi identity / avatar choices | `im-extract-identity`, `im-avatar-icon-<icon>` |
| Follow-up in the active native Codex turn | `im-steering` below the sent text, with `data-state="sending|accepted|unknown"`. Queued inputs keep `im-run-status`. Multiple `im-streaming-message` drafts can share one live slot. Saved public updates and final paragraphs each have their own `im-message` and message ID. |
| Live reply slot / partial | `im-response-<runId>`, `im-streaming-message` with the matching `data-contact-id`. The writing marker replaces a second visible status line. |
| Group members without visible text | `im-group-activity` under the source message. Reactions and silence do not leave empty reply bubbles. |
| Group editor / name / members / policy | `im-group-editor`, `im-group-name`, `im-group-search`, `im-member-<contactId>`, `im-policy-<contactId>`, `im-group-save` |
| Automatic group portrait / member tiles | `im-group-avatar-editor`, `im-group-avatar-preview`, `im-group-avatar-collage`, `im-group-member-avatar` |
| Group motif / color | `im-group-motif-<room\|spark\|code\|compass\|leaf\|coffee>`, `im-group-color-<teal\|blue\|violet\|orange\|rose>` |
| Conversation / contact information / create group | `im-main`, `im-chat-info`, `im-promote-group`, `im-back` |
| Messages / content / actions / running state | `im-timeline`, `im-message` (`data-contact-id`, timeline `data-author` of `user`, `human`, `agent` or `tool`), `im-message-content`, `im-message-actions`, `im-reply-message`, `im-run-status` |
| Hand a saved MCP outcome back to the Agent that requested it | `im-continue-with-result` under the result message of a settled MCP run (completed, failed or blocked) in a direct chat with that local Agent; the label differs for a failure, and the message names the tool |
| Group messages | `im-self-avatar` beside the outgoing bubble, with no sender or owner badge. Incoming speakers keep their names; in desktop and Web groups their name and avatar open the member card (local groups use `group-message-sender-contact` for the speaker name). |
| Saved tool responses | Open `im-results`, then `im-execution-toggle` for `im-receipt-summary` and `im-receipt-raw-toggle`. No `im-open-receipt` link in chat. |
| Search the current conversation | `chat-history-open` or Cmd/Ctrl+F, `chat-history`, `chat-history-query`, `chat-history-all`, `chat-history-files`, `chat-history-media`, `chat-history-links`, `chat-history-audio`, `chat-history-date`, `chat-history-reset-date`, `chat-history-more`, `chat-history-older`, `chat-history-result`, `chat-history-close`. Keyboard focus exposes native date segments. Clearing the date keeps the query and category and returns focus to the date field. Enter in the search field jumps to the first match and Escape returns to the conversation. |
| Group roster | `group-member-search`, `group-server-heading`, `group-member-row`. The desktop encrypted group dialog keeps search above the scrolling `group-member-results` in both regular and welcome rooms. Matrix uses `group-account-toggle` to reveal `group-full-id`, `group-sender-server` for sender attribution and `matrix-group-intro` for the topic. Only the configured welcome room offers `matrix-group-examples` and `group-example-row`. Encrypted groups use `matrix-group-title` or `matrix-group-info-open` to open `matrix-group-info` with `matrix-group-members`, `matrix-group-info-agents`, `matrix-group-invite`, `matrix-group-requests`, `matrix-group-send-invite` and two-step `matrix-group-leave` where available. Non-self roster portraits in the encrypted group dialog use `matrix-group-member-avatar` to open the member card. |
| Group task stage evidence | `im-group-task-stage` beside the attributed completed message |
| Group task actions | `im-group-task-reconcile`, `im-group-task-details` inside `im-response-<runId>` |
| Original quoted message / unavailable | `im-reply-quote`, `im-reply-quote-unavailable` |
| Avatar / group sender profile | `im-avatar` (`data-avatar-source`), `im-message-avatar` |
| Working directory manager | `personal-tab-directories`, `im-directories` with `-refresh`, `-search`, `-add`. Row `im-directory-<projectId>` with `-name`, `-save`, `-share`, `-forget`, `-replace`, `-cancel`, `-confirm`. Other workspaces use `im-dir-source-<sourceId>`, `-agent`, `-open` and `web-owned-directory`. |
| Desktop working directory in chat / Agent default | `im-chat-working-directory`, `im-agent-working-directory`. Use their `-options`, `-managed`, `-add`, `-search`, `-manage`, `-retry`, or `-<projectId>` suffixes. The chat also has `-inherit`. |
| Desktop directory recovery | `im-directory-recovery` inside `im-run-status` for an eligible failure, after the rejected pending bubble, or above the composer for a draft. `im-directory-choose` opens the picker and continues an eligible message on successful selection. `im-directory-check`, `im-directory-once`, `im-directory-resend` and display-only `im-directory-history`. |
| Composer / text / send / file / mentions | `im-composer`, `im-composer-reconnect`, `im-message-input`, `im-send`, `im-attach`, `im-mention-open`, `im-mention-list`, `im-mention-<contactId>` (the row shows the card name and `@handle`, plus a source or role when two members share a name), `im-paste-notice` (a paste that exceeded the 30000-character limit) |
| Appending a supplement to a task | `im-append`, `im-append-target`, `im-append-handler`, `im-append-action-<queue|original|reply>` (the pressed one carries `aria-pressed="true"`), `im-append-amend-note`, `im-append-queue-note` (why a supplement cannot be queued), `im-append-scope-note` (what the draft holds that an append cannot carry), `im-append-withdraw` (the queued supplements) and `im-append-withdraw-<messageId>` (one entry per supplement, labelled with its text). For a signed-in workspace these entries wait for account identification. While a withdrawal runs, its entry is `aria-busy` and says so in its own label, and every entry is `aria-disabled`, so a second activation starts no second request, and `im-append-restore` reports the same progress in its own label; successful draft restoration moves focus from the withdrawal control to `im-message-input` unless the user moved to another control. The result removes the entry and restores text and attachments only in the initiating, unchanged empty composer. If that editor changed, or the reply was lost, `im-append-restore` uses the original request ID in the originating chat once its draft is empty. A reply target stays in its own thread. Under a sent supplement, `im-message-append-state` carries `data-state` of `withdrawn`, `applied-current`, `applied`, `running` or `queued`. |
| Composer tool quick access | `im-open-quick-chat-tools`, `im-quick-chat-tools`, `im-quick-chat-tool-search`, `im-quick-chat-tool-source`, `im-quick-chat-tool-list`, `im-quick-chat-tool-preset-<presetId>`, `im-quick-chat-tool-address`, `im-quick-chat-tool-preview`, `im-quick-chat-tool-preview-result`, `im-quick-chat-tool-confirm`, `im-quick-chat-tool-token-toggle`, `im-quick-chat-tool-token` |
| Tool authorization in the active chat | `im-quick-chat-tool-attach-<connectionId>`, `im-quick-chat-tool-agent-<connectionId>-<contactId>`, `im-quick-chat-tool-preview-agent-<contactId>`, `im-quick-chat-tool-enabled-<connectionId>`, `im-quick-chat-tool-error`, `im-quick-chat-tool-notice`, `im-quick-chat-tool-refresh`, `im-quick-chat-tool-unavailable` |
| Sending while reconnecting | If a cached conversation opens before the workspace is ready, Enter keeps the draft in place and announces the interruption via `im-composer-reconnect`. The hint announces a pending working directory check and only suggests continuing once the send button is enabled. After a directory read fails, `im-composer-directory-retry` only reloads the directory and returns focus to the editor. Only another explicit submit can continue. Editing or leaving the chat clears the hint. |
| Pending plain text in an existing local chat | `im-pending-chat-send` identifies the text inside its outgoing `im-message`. It has `aria-busy` while awaiting confirmation. Only unresolved delivery shows `im-pending-chat-error`. The pending row disappears after a confirmed local write or a definitive rejection. An unconfirmed submission keeps its original request for retry. Drafts from before this feature continue to show `im-send-recovery`. |
| Emoji insertion / individual choice | `im-composer-emoji`, `im-composer-emoji-<emoji>` |
| Composer paste overflow / control-character notices | `im-paste-notice`, `im-control-notice`, `im-control-cleanup`, `friends-paste-notice`, `friends-control-notice`, `friends-control-cleanup`, `friends-group-paste-notice`, `friends-group-control-notice`, `friends-group-control-cleanup`, `web-agent-paste-notice`, `web-agent-control-notice`, `web-agent-control-cleanup`, `group-guest-paste-notice`, `group-guest-control-notice`, `group-guest-control-cleanup`, `agent-share-paste-notice`, `agent-share-control-notice`, `agent-share-control-cleanup`, `matrix-control-notice`, `matrix-control-cleanup`, `matrix-agent-control-notice`, `matrix-agent-control-cleanup` |
| Draft attachment list / item / preview / remove (zero-based index) | `im-draft-files`, `im-draft-file`, `im-draft-preview-<index>`, `im-draft-remove-<index>` |
| Record voice / stop / cancel / attachment preview and download | `im-record`, `im-record-stop`, `im-record-cancel`, `im-attachment-image`, `im-attachment-audio`, `im-attachment-save`, `im-message-attachment`. With a text caption, each file is shown in its own `im-file-message` below the caption. |
| Approvals / return | `im-pending-bar`, `im-approval-open-chat`, `im-approval-receipt`, `im-approval-receipt-history` |
| Relationship approval rows / detail | `im-approval-relationship-people`, `im-approval-relationship-groups`, `im-approval-relationship-agents`, `im-approval-relationship-detail` |
| Relationship actions / failure | `im-approval-accept`, `im-approval-decline`, `im-approval-withdraw`, `im-approval-error`, `im-approval-agent-identity`, `im-approval-agent-outgoing` |
| Approval modes and count | `im-approval-modes`, `im-approval-pending`, `im-filter-outgoing`, `im-filter-history`, `im-approval-count` |
| Agent work navigation | `im-nav-work`, `im-pin-nav-work`, `im-more-work`, `im-work-count`, `im-approval-work` (both counts include only tasks needing the owner) |
| Agent work list | `im-agent-work`, `im-agent-work-group-<needs-you\|running\|new-delivery>` when nonempty, `im-agent-work-row` with `data-group`, `data-phase` and `data-selected`, `im-agent-work-select`, `im-agent-work-unseen`, `im-agent-work-<answer\|open\|read>`, `im-agent-work-empty`, `im-agent-work-error`, `im-agent-work-retry` |
| Agent usage | `im-agent-work-usage`, `im-agent-work-usage-toggle`, `im-agent-work-usage-group` per contact, source and model. `im-run-usage` in execution records when reported. |
| Agent work detail | `im-agent-work-detail`, `im-agent-work-step`, `im-agent-work-delivery`, `im-agent-work-action`, `im-agent-work-team` for a separate team destination, `im-agent-work-recovery` and `im-agent-work-records` for checks and blockers. The matching `im-execution-record` receives focus. On compact screens `im-back` restores focus to the selected work row. |
| Approval category and empty state | `im-filter-people`, `im-filter-groups`, `im-filter-agents`, `im-filter-operations`, `im-approval-empty` |
| Resolved incoming Matrix Agent call | `matrix-agent-approval-history`, `matrix-agent-approval-execution` |
| Approval source / contact / original chat | `im-approval-source`, `im-approval-contact`, `im-approval-source-chat` |
| Approval sender in each row and detail | `im-approval-sender-name` (scope to the row or source section) |
| Matrix requester on a local tool decision | `im-approval-matrix-requester` |
| Matrix identity on relationship approvals | `im-approval-matrix-id`, `im-approval-matrix-id-toggle` |
| Related request / expand and collapse | `im-approval-request-text`, `im-approval-request-toggle` |
| History / scratch / mode / recovery | `im-new-notes`, `im-send-options-toggle`, `im-task-mode`, `im-task-connection`, `im-send-recovery` |
| Results / records / artifacts | `im-results`, `im-conversation-details`, `im-artifact`, `im-execution-record`, `im-message-artifact` for a separate Markdown card on explicit tasks and reports |
| Standalone website addresses | `im-web-link-card` in personal, Friends and shared Agent chats. Desktop Matrix retains `matrix-web-link-card`. The isolated shared-Agent Mac window reveals the selectable URL as `im-web-link-address`. |
| Render failures | `im-list-error`, `im-detail-error`, `im-dialog-error`, `im-preference-error` with `-retry` for that area. `im-detail-error-list` restores a hidden list. `im-workspace-error` and `im-workspace-error-reload` cover a failure of the shell. |
| Rail / list / skip | `im-rail`, `im-list-panel`, `im-skip` (focuses the list on a list-only screen, otherwise `im-main`) |
| List scroll surface | `im-list-scroll` (a fresh surface when switching sections) |
| Focus reading / reveal list | `im-focus-toggle` (`aria-expanded`, `aria-controls`) |
| Workspace connection and recovery | `im-connection-warning`, `im-reconnect`, `im-error`, `im-dismiss-error` |

The approval page combines Friends and Matrix relationship requests, verified Agent calls and collaboration reviews, visitor requests, local group proposals and capabilities, and workspace operation authorizations. Pending, Sent, and History have visible controls. Search and category filtering apply within each mode. Rows use source-provided timestamps and a stable selection key. The rail counts only requests awaiting the owner's choice. The receipt opens the exact resolved record once it is available. Provider choices and runtime permission cards remain in their source conversation. See [approval center design](personal/approval-center.md).

In History, resolved incoming Matrix Agent calls show the original request, the owner's decision and processing time, and the permission duration when available. The record remains visible after the original chat closes.

The owner profile opens Agent sharing for the current Matrix source account and device, starting on sharing and grants. The Chats icon returns to the regular conversation list and preserves its search and filter. Pending requests are counted on the Approvals icon. Incoming external conversations are absent from the normal chat list. Direct friend Agent callers using compatible devices see the owner disclosure as a card at the top of the timeline and must acknowledge it before the first shared send; the standard composer stays visible and disables unavailable tools and sending. The chat header shows when the request is waiting for the owner's approval, when the Agent is unavailable, or until when a reusable approval remains authorized. The owner can then open a read-only history of shared requests and replies accepted by the Matrix server for delivery, or filter sharing and grants by Agent. An approval for a shared direct Agent call links to that read-only conversation. Sharing with a verified friend preserves their other selected Agents and advanced sharing options. The external conversation view shows the friend, Agent, number of shared requests, and last use or the latest request time if the Agent has yet to run. The read-only timeline identifies the speaker, timestamps each turn and displays its recorded state when a shared reply is unavailable. The conversation filter and the Agent selected for sharing stay independent. The sharing view puts friends with current grants first, then other shared friends. Grant rows show last use, expiry and remaining uses where available. Active and exhausted grants still in use can be revoked. Other grants are available under History within each friend's entry.

| Agent activity surface | Test IDs |
| --- | --- |
| Navigation | `im-nav-chats`, `im-profile`, `im-me-agent-sharing`, `im-nav-approvals` |
| First direct message | `matrix-agent-owner-disclosure`, `matrix-agent-owner-consent`, `matrix-agent-call-submit` |
| Read-only activity and history | `owner-agent-activity`, `owner-agent-activity-back`, `owner-agent-activity-conversations`, `owner-agent-activity-row`, `owner-agent-activity-history`, `owner-agent-activity-more` |
| Empty results and retry | `owner-agent-activity-empty`, `owner-agent-activity-clear-filter`, `owner-agent-activity-load-error`, `owner-agent-activity-retry` |
| Share with friends and manage grants | `owner-agent-activity-sharing`, `owner-agent-activity-agent`, `owner-agent-activity-friend`, `owner-agent-activity-share`, `owner-agent-activity-grant`, `owner-agent-activity-grant-history`, `owner-agent-activity-revoke`, `owner-agent-activity-mutation-status` |

Local action rows and details identify the requesting Agent, original conversation, and bound request where available. Fallback names preserve an attributable service identity. Relationship details show the person, room or affected Agent and use the domain's existing actions. Matrix Agent calls preserve the explicit duration and selected file revisions. A changed workspace version keeps the conflict visible with the original review controls.

Every personal conversation uses this Messenger shell, including old `?workspace=tasks&thread=…` links and scratch drafts (`?thread=new`). The old workspace parameter is removed without replacing the shell. Historical threads retain their IDs, mode/connection and draft recovery keys; no message is sent during migration. The conversation title opens its contact/group information; the single `im-results` information button opens result versions and execution records. A reply linked to a saved result exposes that result directly and opens the same reader with the original artifact ID. Standalone HTTP(S) URLs use the same local domain-and-path card for human and Agent messages, with external navigation on click where the host allows it. The isolated shared-Agent window reveals the exact address for copying. `im-new-notes` continues the old unsent scratch draft or starts local organization. Native New Chat opens the conversation picker.

Conversation-list message previews render Markdown emphasis, inline code and strikethrough on a single ellipsized line. Headings, lists, tables and code blocks are flattened into inline content with spaces; links show their label and images their alternative text, without adding interactive controls or fetching images inside the conversation button. Approval and running status still take precedence.

When earlier encrypted messages are available in a joined room, use `friends-older-messages` inside `matrix-timeline`. The control shares paging with the history panel. Prepending preserves the visible message and draft. In a short window the first load reveals some of the preceding conversation. Use `matrix-jump-to-latest` to return to the end.

Matrix message content uses `matrix-message-text` within `matrix-message`.

In Matrix direct chats, the avatar aligns with the top of the message content. At desktop widths with a mouse or trackpad, reply and reaction controls appear beside the bubble on hover or keyboard focus. Existing reactions stay below the message.

Matrix, local Agent and legacy Friends conversations use the same reaction artwork and compact chips. Chips group identical reactions, show a count from two people, and tint the viewer's own selection. The seven bundled [Fluent Emoji Flat assets](https://github.com/microsoft/fluentui-emoji/tree/1ffb34c752ecf5d402f04cfb4b392c77f57c54bc) retain their MIT license. Reactions are still stored and sent as Unicode. The picker avoids the window edge and returns focus to its trigger when dismissed with Escape.

While a local Agent is preparing, thinking, writing, or saving a reply, a compact status label appears in that reply's slot. It follows the reported phase and clears when the completed reply is shown.

Personal, federated, Friends, guest group and shared Agent composers insert emoji at the caret or replace the selection. The picker returns focus to the draft after insertion. Enter sends and Shift+Enter inserts a newline. Enter during IME composition leaves the draft in the input method. A paste longer than the composer's limit is inserted up to the limit and the overflow is reported, never dropped silently. A draft that carries invisible control characters cannot be sent: each of these composers says so and offers to clear them, and the personal server refuses the same rule on every path that accepts typed text — Friends direct and group messages, remote Agent turns, personal and mobile messages with their attachments, guest rooms, shared Agent cards and scheduled goals. An Agent reply is not a draft, so a control character in a finished reply never turns the job into a failure.

Completed direct replies display their Markdown content without a sender name, model, per-message time, delivery checkmark or original-artifact link. Groups show a compact sender and trusted owner/friend/AI label. Direct replies have no repeated avatar; groups retain an avatar button with the sender's accessible name and hover title. Incomplete replies, local-only human delivery and actionable run states remain visible. Reply/copy tools appear on hover or keyboard focus; touch devices give them a separate row. Day separators and sidebar update times remain orientation aids. Normal connected status and composer keyboard hints are omitted. Focus mode hides the conversation list while keeping the navigation rail available; its toolbar button and shortcuts reveal the list before changing screens. The message timeline uses a slim, rounded scrollbar with a transparent track (6 CSS pixels in Electron), a muted thumb that becomes clearer on hover or keyboard focus, and stronger visibility in increased-contrast or forced-color modes.

Chat bubbles keep their existing colors, width, padding and rounded shape. Within a bubble, Markdown uses a compact conversation rhythm: 15px text at 1.7 line height, 10px between blocks, 16px before headings and 6px after them, with tighter nested lists. Fenced code has a language label (or “代码”), a separate copy header and a keyboard-focusable horizontal scroll area; copying preserves the code whitespace and excludes the header. Its selectors are `im-code-language`, `im-code-copy` and `im-code-content`. Tables scroll within the bubble. These compact styles are scoped to chat bubbles; reading panels keep their document typography.

The left rail contains the owner's profile, chats, contacts and approvals, with refresh and settings at the bottom. The owner avatar opens My Profile. Selection uses icon color and a soft rounded surface, with no leading bar. The native personal window reserves a 42px drag strip above the three panes for its system traffic lights; all panes start below it, including focus and narrow detail views. The list has no redundant screen heading. Its top row combines a search input, a separate filter disclosure inside the same field surface, and an adjacent plus button. Search and filtering compose without opening each other; opening a conversation preserves the current chat query and filter. Contacts and approvals have their own filter choices, reset when switching screens.

Local conversations, Matrix chats, and friends’ Agent chats share one list. Pinned conversations appear first in saved order, then other conversations appear by most recent activity. Each conversation has one row. Pin or unpin a conversation in its right-click menu (`Shift+F10`) or with its pin button. Move a focused pinned conversation with `Alt+Up/Down` or the menu. `Alt+Left/Right` continues to work. Search and filters apply to both sections. On a current Friends service, eligible rows use the account dialog list. The new pin goes first. Drafts precede other recent chats, then activity and the stable key break ties. Move pins with `im-pin-earlier` / `im-pin-later`, `web-pin-earlier` / `web-pin-later`, or the iPhone context menu `room-pin-earlier` / `room-pin-later`. Web shows account conversations together in `web-chat-dialogs`. Mac uses `agentstudio.messenger.pins` for local-only rows and legacy servers. Older pins can transfer once a row is authorized and registered, unless a saved server preference exists. Matrix pin IDs include the signed-in account. Agent directory pins use `im-agent-pin-<contactId>`, `web-owned-agent-pin` and `room-agent-row-pin`, independently of chat pins. See [dialog sync](personal/dialog-sync.md).

Group message pins appear in a collapsed strip under the conversation title when there are pins. Selecting a pin opens the original message or readable older message context. The original timeline keeps its order. Members see the pins allowed by their history scope. The conversation owner can manage local group pins. Matrix rooms use room state permissions, and Friends groups use the group owner's permission. Pile In Bot's setup card opens from the Pile In Bot settings strip. Closing it preserves in-progress setup while the chat remains open.


The Gemini CLI profile shortcut (`im-agent-antigravity`) opens discovery with Antigravity selected for search. The picker (`im-local-antigravity-<id>`) and connections page (`personal-local-antigravity-<id>`) use the same destination. The offline fallback links to official setup (`im-antigravity-setup`). Configured Gemini users open their existing assistant via `personal-local-view-<id>`. None of these actions changes the original contact.

Automatic avatars use bundled official images for Codex/ChatGPT, Claude, Pi, Antigravity, Gemini CLI and OpenCode. Agent identities use rounded square portraits; human contacts remain circular. Native personal-service identities use the existing catalog's exact connection ID to select Grok Bot, Muse, Dots or Cue images; display names are never used to guess a provider. Explicit custom icons and colors remain user-owned. Human contacts use stable local illustrated portraits. Role agents without an explicit portrait use deterministic local Bottts robots; agents never fall back to name initials. Assets load locally without external avatar requests or changes to the renderer CSP. Brand provenance lives in `packages/brand/README.md`. These are product marks, not a claim that a provider verified a persona or supplied a live per-agent portrait.

Group portraits with a roster are composed automatically from current member avatars, including the owner, with at most nine distinct members in membership order. Three members use a large triangle, four use a two-by-two grid, and five to nine use centered rows. Historical groups with fewer than three members show the other member (or the owner when alone). Group information shows a live preview with no picture, motif, color or reset controls. List rows, pinned portraits, headers and empty conversations use the same composition and refresh when membership or contact avatars change. Legacy custom portrait metadata is retained for compatibility but cannot override the member collage. `im-avatar` retains `data-avatar-source="group"`; `data-group-avatar-kind` is `members`, `peer` or `default` (four bundled illustrations in `im-group-artwork` when no roster is available), and `data-member-count` identifies the displayed member count. Embedded tiles use `im-group-member-avatar` and `data-member-id`, without activity or presence decorations.

Above 760 CSS pixels, the sidebar button or `⌘` (`Ctrl+` off Mac) hides the list for focused reading. The preference survives reload. Search (`⌘K`) and rail navigation reveal it again; collapsing from inside the list moves keyboard focus to its toggle. Dialogs keep these shortcuts inactive. At 760 CSS pixels and below, the normal list/chat Back flow takes precedence, so a saved focus preference never removes navigation. Navigation uses neutral materials; the macOS personal window uses native sidebar vibrancy that follows window activity, while the reading pane stays opaque. Reduced transparency uses solid surfaces, reduced motion disables transitions, and increased contrast strengthens text and selection. See the [design reference and implementation order](personal/macos-design.md).

The shared reader, connection preferences and decision cards retain these IDs:

| Element | `data-testid` |
|---|---|
| Decision / approve / reject | `personal-decision`, `personal-decision-approve`, `personal-decision-reject` |
| Permission card identity, access and target line when present. Tool arguments and chat recipients stay in the scope below. | `permission-actor`, `permission-access` (`data-access`), `permission-target` |
| Optional longer Web access, separate from approving once | `personal-decision-duration`, `personal-decision-hour`, `personal-decision-always` |
| Exact tool or message preview | `personal-decision-preview-open`, `personal-decision-preview` |
| Readable MCP tool name / readback plan | `personal-decision-tool`, `personal-decision-readback` |
| Readable arguments. Each value longer than 240 characters has one toggle that keeps focus and its `aria-controls` target when expanding or collapsing | `personal-decision-scope`, `personal-decision-value-expand`, `personal-decision-value-collapse` |
| Inline decision (same `data-decision-id` as inbox) | `im-inline-decision`, `personal-decision` (`data-state` records the decision separately from execution) |
| Tool activity and disclosure | `dsh-trace`, `dsh-trace-summary`, `dsh-evidence` |
| Repeat authorization disclosure | `personal-decision-reuse-summary` |
| Exact conversation authorization / status / revoke | `personal-decision-approve-conversation`, `personal-decision-grant`, `personal-decision-revoke` |
| Original application instruction / real native opener when available | `personal-decision-original`, `personal-decision-open-original` |
| Reader / save / font / save receipt | `personal-reader`, `personal-reader-download`, `personal-reader-font`, `personal-save-receipt` |
| Modal / close / tabs | `personal-modal`, `personal-modal-close`, `personal-tab-connections`, `personal-tab-language`, `personal-tab-directories`, `personal-tab-memory`, `personal-tab-about` |
| Web access on the executing device | `personal-tab-web`, `web-settings`, `web-settings-{search,source,key,fetch,save,saved,reload}` |
| Preferences content / connection jumps. The last jump declares `aria-current="location"`. Keep the source group or just its shortcuts with the heading when they fit in the upper half of the available panel. In short windows prioritize the heading and its next keyboard action. | `personal-preference-panel`, `personal-connections-jumps`, `personal-jump-mac`, `personal-jump-agents`, `personal-jump-servers`, `personal-jump-tools`, `personal-connections-heading-tools`, `personal-connections-section-add-agent`, `personal-connections-section-tools` |
| Discover directory and method list | `discovery-public-directory`, `discovery-more-methods`, `discovery-shortcut-<catalog.image\|catalog.web\|catalog.flights>` (the three public-catalogue shortcuts that fill the search) |
| Agent sources / jump targets | `personal-add-agent-local`, `personal-add-agent-directory`, `personal-jump-services`, `personal-connections-heading-services`, `personal-connections-heading-add-agent`, `personal-connections-heading-remote` |
| Typed and automatic connection entry / recorded run fact | `personal-add-a2a`, `personal-add-mcp`, `personal-own-service`, `personal-own-service-authorize` (the automatic form cannot authorize in a browser, so the address moves to the typed MCP form), `personal-connection-run-fact` |
| Native service groups / management | `personal-service-instances-<service>`, `personal-service-instances-toggle-<service>` (more than two instances), `personal-service-remove-<instanceId>` |
| Advanced entry / address fields and actions | `personal-add-connection`, `personal-connection-name`, `personal-connection-type` (advanced only), `personal-connection-url`, `personal-connection-save`, `personal-connection-cancel` |
| Optional Bearer disclosure / password field | `personal-connection-auth-toggle`, `personal-connection-token` |
| Memory drafts and saved entries | `personal-memory-input`, `personal-memory-save`, `personal-memory-remove-<id>`, `personal-memory-error` |

An unconfirmed memory save retries with the same client ID while its input stays unchanged. Editing starts a new draft, even if the user types the same text again. Only a successful save of the current draft clears it. A removed entry cannot be restored by retrying an old receipt. A new save requires a separate user action. Deleting a saved entry and changing chat preferences preserve the draft within the open settings window.

`node dev/messenger-acceptance.mjs` tests contacts and direct/group replies, including remote chat without per-message approvals. `node dev/conversation-acceptance.mjs` tests legacy links, exact pending-request migration, creation-response races and historical tools. Both accept `--native` after desktop build, use isolated profiles and synthetic data; the history fixture uses the existing mock keychain switch only for its fresh test profile. `node dev/personal-connect-synthetic.mjs --synthetic` also exercises two direct Muse chat turns through the real native connector against the existing fake service, while retaining an explicit Cue task approval. The complete reading/connection/browser edge checks use the same Messenger IDs.

### Friends

The personal Contacts screen opens Friends through `im-friends-open` or opens person lookup directly through `im-new`. A configured service hosts the same friends panel at `/friends`. Profile invitations and shared Agents use URL fragments. The landing offers browser continuation, the Mac client, a Mac download and copying the link. Friend requests require an explicit send, and linked Agents open with the target preselected after verifying access through the existing group view.

Every `friends-retry` reports `aria-busy` and `aria-disabled` for exactly as long as its own request runs, keeps keyboard focus while it is busy, and ignores further activations until that request settles. A retry that starts no request of its own, such as the share retry that re-runs an effect, clears the panel immediately instead of reporting progress.

The manual refresh `friends-refresh` on the profile card and in the shared Agent panel reports `aria-busy` and `aria-disabled` for exactly as long as its account read runs, keeps keyboard focus, and ignores further activations (click, Enter or Space) until the current read settles. A newer read on visibility change takes over progress. Changing accounts clears it.

Confirming a named recipient for an Agent draft saves their exact Friends code for that reply in the local profile. Reopening or reloading restores the confirmed recipient and waits for an explicit retry with the original request ID. If that recipient is unavailable, the draft stays with the original recipient and still requires an explicit retry when the relationship is restored. A new Agent draft requires its own recipient confirmation.

| UI | Test hook |
| --- | --- |
| Public card, registration and search | `friends-panel`, `friends-name`, `friends-register`, `friends-my-code`, `friends-search`, `friends-find`, `friends-result` |
| Friends conversation reconnect and read failure | `friends-sync`, `friends-sync-details`, `friends-retry`, `friends-copy-diagnostic`, `friends-read-error`. Composer and group actions use `friends-chat-error` and `friends-group-error`. Send failures stay in `friends-pending-message`. |
| Friends diagnostic and retry | `friends-error`, `friends-unconfigured`, `friends-retry` (refresh status for an unconfigured workspace), `friends-copy-diagnostic`, `friends-diagnostic-text`, `friends-notice` |
| Email search and account privacy | `friends-email-unavailable`, `friends-email-invite-copy`, `friends-email-discovery` |
| Link and requests | `friends-create-invite`, `friends-invite-url`, `friends-show-invite`, `friends-revoke-invite`, `friends-invite-preview`, `friends-request`, `friends-accept-<code>`, `friends-decline-<code>`, `friends-withdraw-<code>` |
| Share landing | `friends-share-entry`, `friends-share-continue`, `friends-share-desktop`, `friends-share-download`, `friends-share-url`, `friends-share-invalid`, `friends-share-switch-account` |
| Friend conversation | `friends-open-<code>`, `friends-chat`, `friends-message-input`, `friends-send`, `friends-message`, `friends-paste-notice` (a paste that exceeded the 4000-character limit), `friends-control-notice` and `friends-control-cleanup` (a draft carrying invisible control characters) |
| Agent draft handoff | `im-draft-to-friend`, `friends-draft-preview`, `friends-draft-recipients`, `friends-draft-select-<code>`, `friends-draft-confirmed-recipient` |
| Friends direct chat | `friends-social-chat-<code>`, `friends-chat`, `friends-friendship-notice`, `friends-chat-contact`, `friends-message-contact`, `friends-message-date` (the latter two in the desktop and signed-in Web workspaces, with the message avatar at the start of each incoming run on Web) |
| Replies in Friends direct messages and groups | `friends-reply-message`, `friends-reply-preview`, `friends-cancel-reply`, `friends-reply-quote` (message rows expose `data-friend-message-id`) |
| Social profile and following | `friends-social-profile`, `friends-following-count`, `friends-follower-count`, `friends-follow`, `friends-social-<code>`, `friends-social-message`, `friends-social-chat-<code>` |
| Profile editing and Agent showcase | `friends-profile-edit`, `friends-profile-editor`, `friends-profile-save`, `friends-featured-add`, `friends-featured-remove`, `friends-profile-featured-agent`, `friends-profile-agent-link`, `friends-profile-presence` |
| Profile and Agent refresh | `friends-refresh` (`aria-busy` and `aria-disabled` while its account read runs; further activations start no second read) |
| Friend groups | `friends-groups`, `friends-group-new`, `friends-group-title`, `friends-group-pick-<code>`, `friends-group-create`, `friends-group-join-<id>`, `friends-group-open-<id>`, `friends-group-chat`, `friends-group-back`. A group message sender opens their card with `friends-group-avatar-contact` or `friends-group-author`; roster members use `friends-group-member-contact`. |
| Friend card friend requests | `friends-profile-request`, `friends-profile-request-status`, `friends-profile-request-error` — a non-friend opened from a friends group message, join row or roster can send a friend request from the card. |
| Group Agent sharing and messages | `friends-group-roster-toggle`, `friends-group-codex-picker`, `friends-group-share-recipients`, `friends-group-codex-share`, `friends-group-agent-<id>`, `friends-agent-share-link-<id>`, `friends-agent-share-url`, `friends-shared-agent-status`, `friends-group-target`, `friends-group-input`, `friends-group-send`, `friends-group-message` (`data-agent-id` on Agent replies), `friends-group-paste-notice`, `friends-group-control-notice`, `friends-group-control-cleanup` |

### 个人 Messenger 的 Matrix 会话

| UI | Test hook |
| --- | --- |
| 好友和账号连接 | `im-friends-open`, `matrix-account`, `matrix-managed-retry`, `personal-tab-account`, `matrix-advanced`, `matrix-connection`, `matrix-login`, `matrix-homeserver`, `matrix-username`, `matrix-password`, `matrix-register-toggle`, `matrix-login-submit`, `matrix-use-managed` |
| 加密历史密钥导出与导入 | `matrix-keys-open`, `matrix-keys-mode`, `matrix-keys-password`, `matrix-keys-confirm`, `matrix-keys-submit`, `matrix-keys-result`, `matrix-keys-error` |
| 退出账号和恢复 | `matrix-logout`, `matrix-forget-session` |
| 好友和邀请 | `friends-search`, `friends-find`, `friends-matrix-result`, `friends-matrix-request`, `friends-matrix-open-chat`, `friends-matrix-invite-open`, `friends-matrix-invite`, `matrix-invitations`, `matrix-invitation`, `matrix-outgoing`, `matrix-accept`, `matrix-reject`, `matrix-friend-remove`, `matrix-friend-remove-confirm`, `matrix-friend-removal-retry`, `matrix-contact-history-open`, `matrix-contact-history` |
| 群聊 | `matrix-group-open`, `matrix-group-title`, `matrix-group-member`, `matrix-group-create` |
| 群内回答 | `matrix-group-proactive`、`matrix-group-public-agents-setup`、`matrix-group-public-agent`、`matrix-group-agent-room-answer`、`matrix-group-agent-proactive` |
| Agent 权限读取失败与手动恢复 | `matrix-agent-view-error`、`matrix-agent-view-retry` |
| 群 Agent | `matrix-group-agent-open`, `matrix-group-agent-panel`, `matrix-group-agent-own`, `matrix-group-agent-set`, `matrix-group-agent-offer`, `matrix-group-agent-call`, `matrix-group-agent-friend` |
| 好友管理 | `matrix-contact-card`, `matrix-contact-alias`, `matrix-contact-alias-input`, `matrix-contact-alias-save`, `matrix-contact-alias-cancel`, `matrix-contact-note`, `matrix-contact-pin`, `matrix-contact-archive`, `im-archived-contacts-toggle`, `matrix-archived-friends-toggle` |
| 会话和筛选 | `matrix-room-row`, `matrix-chat-back`, `matrix-timeline`, `matrix-message`（`data-message-id` 为 Matrix 事件 ID）, `matrix-composer`, `matrix-send`, `im-filter-agent`, `im-filter-human` |
| 私聊日期分隔与回到最新 | `matrix-chat-date`, `matrix-jump-to-latest`（离开底部时显示；追加新事件后提示有新消息） |
| 复制 Matrix 消息 | 已解密的 `matrix-message` 内使用 `im-message-copy`，反馈使用 `matrix-copy-status` |
| Matrix 资料卡身份 | `matrix-contact-account-toggle`, `matrix-contact-account`, `matrix-contact-mxid`, `matrix-contact-server`, `matrix-contact-copy`, `matrix-contact-copy-status` |
| Matrix 草稿和发送恢复 | `matrix-send-recovery`, `matrix-retry-send`, `matrix-discard-retry`, `matrix-discard-confirm`, `matrix-discard-back`, `matrix-recovery-success` |
| 聊天附件与语音 | `matrix-attach`, `matrix-media-input`, `matrix-record`, `matrix-record-stop`, `matrix-record-cancel`, `matrix-media-draft`, `matrix-media-remove`, `matrix-media-send`, `matrix-message-media`, `matrix-media-preview`, `matrix-media-save`, `matrix-media-image`, `matrix-media-audio` |
| 加密视频占位 | `matrix-unsupported-attachment` |
| Matrix 引用与跳转 | `matrix-reply`, `matrix-composer-quote`, `matrix-cancel-reply`, `matrix-message-quote`, `matrix-message-quote-unavailable` |
| 群聊发送人账号 | `matrix-group-sender-contact` 打开名片，`matrix-group-message-sender-toggle` 单独展开或收起 `matrix-group-message-sender-id`。可用 Tab 切换，Enter 或空格激活 |
| 消息回应 | `matrix-react-<eventId>`, `matrix-react-picker-<eventId>`, `matrix-react-choice-<eventId>-<emoji>`, `matrix-reactions-<eventId>`, `matrix-reaction-<eventId>-<emoji>`, `matrix-reaction-error` |
| 好友名片 | `matrix-contact-row`, `matrix-chat-contact`, `matrix-message-contact`, `matrix-contact-card`, `matrix-contact-send`, `matrix-contact-agent-directory`, `matrix-contact-account`, `matrix-contact-account-toggle`, `matrix-contact-mxid`, `matrix-contact-alias`, `matrix-display-name` |
| 群成员名片（非好友） | `matrix-member-card`, `matrix-member-account-toggle` 展开 `matrix-member-mxid`, `matrix-member-add` 显示 `matrix-member-confirm` 并聚焦 `matrix-member-cancel`，取消或 Esc 回到添加按钮。发送与反馈见 `matrix-member-confirm-send`, `matrix-member-status`, `matrix-member-error`, `matrix-member-view-request` |
| 好友 Agent 与兼容预览 | `matrix-contact-agents-open`, `matrix-contact-agents-received`, `matrix-contact-agents-shared`, `matrix-contact-shared-agent`, `matrix-contact-agent-preview`, `matrix-preview-share-edit`, `matrix-preview-share-save`, `matrix-agent-friend-sharing-open` |
| 私聊详情和 @Agent | `matrix-chat-details`, `matrix-chat-details-panel`, `matrix-mention-open`, `matrix-mention-list`, `matrix-mention-option`, `matrix-mention-selected`, `matrix-mention-include-history`（默认关闭，仅用于本次提问）, `matrix-agent-message`, `matrix-own-agent-failure` |
| 好友加密核验 | `matrix-verification`, `matrix-verify-open`, `matrix-verify-setup`, `matrix-verify-start`, `matrix-verify-accept`, `matrix-verify-match`, `matrix-verify-mismatch`, `matrix-verify-cancel` |
| Agent 名片与分享 | `matrix-agent-panel`, `matrix-agent-panel-open`, `matrix-agents-waiting`, `federated-agent-cards`, `federated-agent-card`, `federated-agent-call-open`, `federated-agent-selector`, `federated-agent-select`, `federated-agent-skill-select`, `matrix-agent-share-edit`, `matrix-agent-share-save` |
| Agent 调用与授权 | `matrix-agent-call-form`, `matrix-agent-call-purpose`, `matrix-agent-call-submit`, `matrix-agent-approval`, `matrix-agent-duration`, `matrix-agent-workspace-open`, `matrix-agent-workspace-file`, `matrix-agent-read-scope`, `matrix-agent-allow`, `matrix-agent-deny`, `matrix-agent-grant`, `matrix-agent-revoke`, `matrix-agent-call-result`, `matrix-agent-result-text`, `matrix-agent-retry` |
| 好友 Agent 文本清单 | `matrix-agent-checklist-open`, `matrix-agent-checklist-file`, `matrix-agent-checklist-preview`, `matrix-agent-checklist-remove` |
| 好友 Agent 回复保存到本机项目 | `matrix-agent-project-save`, `matrix-agent-project-receipt` |
| Agent 文件改动审阅 | `matrix-agent-workspace-edit`, `matrix-agent-workspace-edit-preview`, `matrix-agent-workspace-edit-patch`, `matrix-agent-workspace-edit-apply`, `matrix-agent-workspace-edit-conflict`, `matrix-agent-workspace-edit-dismiss` |
| Agent 身份分享与提案 | `matrix-agent-identity-share-open`, `matrix-agent-identity-share`, `matrix-agent-identity-share-update`, `matrix-agent-identity-open`, `matrix-agent-identity-editor`, `matrix-agent-identity-file`, `matrix-agent-identity-edit`, `matrix-agent-identity-text`, `matrix-agent-identity-send`, `matrix-agent-identity-status`, `matrix-agent-identity-retry`, `matrix-agent-identity-review`, `matrix-agent-identity-approve`, `matrix-agent-identity-reject` |
| Agent 模板 | `federated-agent-local`, `matrix-agent-template-options`, `matrix-agent-template-directory`, `matrix-agent-template-directory-retry`, `matrix-agent-template-share`, `matrix-agent-template-open`, `matrix-agent-template-form`, `matrix-agent-template-name`, `matrix-agent-template-runtime`, `matrix-agent-template-file`, `matrix-agent-template-create` |
| 好友 Agent 会话 | `matrix-agent-chat-row`, `matrix-agent-chat`, `matrix-agent-chat-back`, `matrix-agent-profile-open`, `matrix-agent-message-profile`, `matrix-agent-profile`, `matrix-agent-profile-owner`, `matrix-agent-profile-owner-id`, `matrix-agent-profile-back`, `matrix-agent-result-author` |
| Agent 作品审核 | `matrix-agent-artifact-draft`, `matrix-agent-artifact-file`, `matrix-agent-artifact-save`, `matrix-agent-artifact-dismiss` |

Matrix chat keeps unsent text and quote IDs in the desktop renderer's local storage, partitioned by Matrix account and room. On the original Matrix device, explicit retry reuses the original transaction, recipient and content after the screen reloads. A new device can recover the draft and cannot retry the old transaction. A newer draft is retained when the original send resolves. Discarding an uncertain transaction requires a second confirmation. A definite local Agent rejection before sending clears the attempt, keeps the editable draft, and explicitly reports that the message was unsent.

从聊天标题、消息头像或通讯录打开好友档案时，可以看完「对方共享给我」和「我共享给对方」两个列表。`federated-agent-card` 对应一条授权可见的记录。名片展示已共享的名称、技能和已知状态，允许申请对话的条目提供 `federated-agent-call-open`。`matrix-agents-waiting` 表示尚未收到完整列表。首次请求进入所有者审批，已有授权按其有效期和范围使用。`matrix-agent-show-all-profiles` 可调整这位好友看到的范围。申请与联系人管理的两种服务拓扑见[同服与跨服好友](personal/friendship-parity.md)。

「申请对话」沿用普通聊天的输入区与工具栏布局。共享确认卡位于时间线最上方（`matrix-agent-owner-disclosure`、`matrix-agent-owner-consent`），首次共享发送前必须勾选；未勾选、等待审批或 Agent 不可用时输入框与工具栏保留但禁用。清单和本机目录等工具按当前状态禁用，不隐藏输入区。会话头部状态（`im-header-status`）显示等待主人批准、当前不可用，或回执中可复用授权的到期时间。

加密好友私聊和群聊可用回形针发送图片、音频和其他文件，也可用麦克风录制并试听语音。单份附件最多 20 MiB，单次录音最多 5 分钟。确认发送后才上传，失败可在当前会话重试同一附件。切换会话会保留当前账号和设备的附件草稿，退出或重启后清除。收到图片或语音后可在气泡中打开，也可用系统对话框保存附件。点已载入的图片（`matrix-media-image-open`）可查看大图（`matrix-image-viewer`）。文件卡显示文件名、扩展名和已知大小，点整张卡片即可保存（`matrix-media-save`）。

Matrix 私聊使用联系人昵称、人物头像和左右气泡。点击聊天标题或对方的消息头像时，名片在点击位置旁打开。联系人列表选中的好友在详情区显示同一张名片。从名片发送消息会回到已有的私聊。「更多资料」可查看完整的 Matrix ID、服务器、备注和共享与加密设置。好友申请通过后，名片同步可见的 Agent 名称。对话目录提供申请、查看待审申请和继续对话入口。「我 → 我的 Agent」可控制展示。好友 Agent 的首条消息进入主人审批，查看名片和申请普通对话均无需手动核验。群 Agent、身份文件和模板沿用加密身份核验。获准后的回复使用与本机 Agent 一样的气泡、Markdown、表格和代码块。在已接受的加密好友私聊中，点击输入栏的「请我的 Agent 回答」可选择已添加的本机 Agent。只有勾选近期私聊记录时，Agent 才会使用本条消息之前已解密且可见的近期消息。回答以标明归属的气泡回到原会话。执行失败时，仅发起者在对应消息下看到简短提示。


## Agent cards in encrypted friend chats

在已建立的 Matrix 好友私聊和加密群聊里，输入 @ 或点击「提及 Agent 或联系人」（`matrix-mention-open`）可搜索已保存、可分享的 Agent 与已添加的 Matrix 或 Pile In 好友。搜索支持名称、备注和账号标识。选中当前会话里的好友会以对方公开显示名插入提及，收件人在消息下看到「提及了你」（`matrix-mentioned-me`）。私人备注只用于查找。选中会话外的好友会打开联系人名片草稿。选中独立的 Agent 搜索结果后，回车可以直接发送名片，Tab 或点结果可先预览。群里发送 Agent 名片仍使用群聊的资料分享权限。

在好友私聊开头选中可用的本机 Agent 时，可以直接发送名片，也可以补上问题请它在此聊天回答。输入栏明确显示当前发送动作。`matrix-mention-question` 显示提问状态，「改发名片」（`matrix-mention-send-as-card`）保留编辑中的文字作为附言。此入口只提供问题正文。单独的「请我的 Agent 回答」按钮依然支持发送者主动选择近期记录。

选中的好友和 Agent 使用蓝绿色与紫色标签，点击可展开各自的名片。`matrix-person-mention` 和 `matrix-agent-mention` 在输入栏与时间线使用一致的外观。私聊候选中的好友 Agent 支持房间回答时，点名并写问题会显示「请它在此聊天回答」。已有可重复使用的共享调用授权时，在线的来源设备把结果发到原私聊。回复这条 Agent 消息会显示「继续问」，也可以选「仅引用」发送普通消息。

加密群的「群 Agent → 群聊回答」可管理群内回答与主动接话。普通群消息默认按需。成员可以配置自己的 Agent，管理员可为既有群启用这个成员权限。群内已启用的 Agent 可以一起点名，由各自的来源设备把结果发回原群。房间和单个 Agent 都开启主动接话后，普通消息才可能由一位 Agent 主动接话。输入栏会展示此状态。

聊天中的 `matrix-agent-card` 显示头像、名称和简介。打开 `matrix-agent-card-details` 后可看到分享者、简介、已分享的技能和可展开的运行信息。名片按内容收起，在窄屏使用有高度上限的底部面板。

加密好友私聊中的收件人会按名片的分享标识核对当前权限。授权可见的卡片通过 `matrix-agent-card-open` 进入申请、待审记录或已有对话。打开名片和进入对话都不会发送消息。仅资料的名片（包括旧版名片和群聊中的名片）可以通过 `matrix-agent-card-ask` 回到原聊天询问分享者。输入框为空时会填入可编辑的引用草稿，已有草稿会保留。自己发出的私聊名片提供 `matrix-agent-card-manage`，打开该好友的共享设置。

单独发送完整的 HTTP(S) 网页地址会显示 `matrix-web-link-card`。卡片只使用地址中的域名和路径，点击后在外部浏览器打开。正文中的地址、已有邀请和回复仍走原消息逻辑。其他卡片类型的呈现和版本设计见[聊天卡片设计](personal/chat-cards.md)。

收到 `matrix-shared-contact-card` 后，可通过 `matrix-shared-contact-add` 核对账号并用 `matrix-shared-contact-confirm` 发送好友申请。已添加的好友可打开原聊天，已发送或收到的申请会显示对应状态。带好友码的 Pile In 名片会打开已保存的联系人档案，或在添加好友页填入好友码。好友码由收件人使用的同一 Friends 服务解析。

## Retained Matrix clients

`AGENTSTUDIO_WORKSPACE=matrix` selects the original desktop renderer and `window.agentStudioDesktop` preload. The IDs and contracts below remain unchanged. In this mode, desktop (Electron) and mobile (Expo) implement the same flows on top of `@agentstudio/core`. E2e tests select elements only by `data-testid`. On React Native the same strings go in `testID`, which react-native-web renders as `data-testid`. The `data-*` attributes below (`data-room-name`, `data-sender`, `data-own`, `data-step-type`, `data-network`, `data-state`) go in react-native-web's `dataSet` prop, so the mobile web build renders the same attributes as desktop (native ignores `dataSet`). The ids below are a contract: do not rename them. Run the cross-client stack suite with `AGENTSTUDIO_WORKSPACE=matrix pnpm test:e2e`; isolated desktop smoke also explicitly selects Matrix mode.

## Startup and configuration

- Server URL comes from these sources, in order:
  - desktop: env `AGENTSTUDIO_SERVER_URL`, then the saved setting, then the default `http://127.0.0.1:18090`
  - mobile: `EXPO_PUBLIC_AGENTSTUDIO_SERVER_URL`, then the same default
- The session (refresh token, matrix credentials) is persisted:
  - desktop: in the Electron `safeStorage`-encrypted file, accessed through preload
  - mobile native: `expo-secure-store`
  - mobile web: `localStorage`
- E2e uses a fresh profile directory or storage each run. Set `AGENTSTUDIO_USER_DATA_DIR` on desktop.

## Screens

### Sign in

| Element | `data-testid` |
|---|---|
| Email input | `signin-email` |
| "Send code" button | `signin-send` |
| Code input | `signin-code` |
| "Sign in" button | `signin-verify` |
| Error text | `signin-error` |

On success the app opens the inbox.

### App shell

| Element | `data-testid` |
|---|---|
| Inbox nav | `nav-inbox` |
| Approvals nav | `nav-approvals` (shows pending count badge `nav-approvals-badge`) |
| Tasks nav | `nav-tasks` |
| Connect nav | `nav-connect` |
| Settings nav | `nav-settings` |

On mobile, these are bottom tabs with the same ids. The chat is a stack screen inside the Inbox tab, so the tab bar stays visible in a chat; leaving the Inbox tab returns it to the chat list, and opening a chat from a chat replaces it (at most one chat is mounted).

### Inbox

| Element | `data-testid` |
|---|---|
| Filter tabs | `inbox-filter-all`, `inbox-filter-agents`; mobile also has `inbox-filter-people` (the Mac app has no People filter for now) |
| List | `chat-list` |
| One row per room | `chat-row` with attribute `data-room-name="<name>"`. On RN the row also has `accessibilityLabel` = the name and a nested `chat-row-name` element with the name. |
| Unread badge in a row | `chat-row-unread` |
| Network label in a row | `chat-row-network` (e.g. "Demo", "Agent") |
| Empty state | `inbox-empty` with a "Connect an account" button `inbox-connect` |

- Rows are sorted by last activity.
- Agent rows show the agent status text (`chat-row-status`) and a "Needs you" marker (`chat-row-needs-you`) when the agent has pending approvals.

### Chat (room view)

| Element | `data-testid` |
|---|---|
| Header with name | `chat-title` (inside `chat-identity`, which also holds the avatar) |
| Connect step that asks for a value (the Cue API key) | `local-login-input`, `local-login-submit`, `local-login-input-error`, `local-login-link` |
| Connect screen: a service's card / its agents button / summary | `local-service-card-{id}`, `local-service-manage-{id}`, `local-service-summary-{id}` |
| A service's agents sheet (rows, close, check for new agents) | `local-sheet`, `local-connector-row`, `local-sheet-close`, `local-sheet-add` |
| Extra button while a connect step waits (e.g. "Use an API key instead") | `local-login-action-{id}` |
| "Waiting on you" row above the list (desktop, All only; agents with a pending approval or at work) | `agent-waiting`, `agent-waiting-item`, `agent-waiting-more` |
| Agents needing attention: banner, its button; a row's status ("Sign in again") | `agent-trouble`, `agent-trouble-fix`, `chat-row-status` |
| One-time note about agents on this Mac | `local-mode-note`, `local-mode-note-ok` |
| Message parts: an image / a file an agent sent; "In Grok Bot" under what the user wrote in the service's app | `message-image`, `message-file`, `message-via` |
| Settings: export diagnostics | `settings-export-diagnostics` |
| Delete a chat (desktop) | `chat-menu` → `chat-delete` → `chat-delete-confirm` (leaves and forgets the room) |
| Notifications from an agent (desktop, agent chats) | `chat-menu` → `chat-notify-all`, `chat-notify-approvals`, `chat-notify-mute` (`role="menuitemradio"`, the current one has `aria-checked="true"`) |
| A real picture in an avatar (person's or agent's own) | `avatar-image` |
| A person's initials, when they have no picture (agents never show initials) | `avatar-initials` |
| Network label | `chat-network` |
| Timeline | `timeline` |
| Each message | `message` with attributes `data-sender` (display name) and `data-own="true\|false"`. On RN, testID `message`. |
| Message body | `message-body` |
| Composer input | `composer-input` |
| Send button | `composer-send` |
| Failed send | `message-failed` |
| Back to the chat list (mobile only) | `chat-back` |

Opening a message's actions (hover menu on desktop, long-press on mobile) shows "Ask an agent" `message-ask`. The mobile web build also shows a small always-visible `message-ask` button beside each askable message, since long-press is awkward with a mouse.

**Approval card** (rendered for a `com.agentstudio.approval` message):

| Element | `data-testid` |
|---|---|
| Card | `approval-card` |
| Title | `approval-title` |
| Details rows | `approval-detail` |
| Choice buttons | `approval-choice-<key>`, e.g. `approval-choice-book` |
| State after decision | `approval-state`, text "Approved: Book" / "Declined: Don't book" / "Expired" |
| Countdown | `approval-expiry`, e.g. "44 min left" |

**Drafts card** (for `com.agentstudio.drafts`):

| Element | `data-testid` |
|---|---|
| Card | `drafts-card` |
| Each draft | `draft-item` |
| "Use" button per draft | `draft-use` |

"Use" opens the origin chat with the draft text placed in its composer, editable and not auto-sent. When the user sends it, the client calls `POST /v1/tasks/{id}/sent`.

### Ask an agent (modal or sheet)

| Element | `data-testid` |
|---|---|
| Agent picker | `ask-agent-<agent name>`, e.g. `ask-agent-Concierge` |
| Request input | `ask-request` (default "Draft a reply") |
| Context preview: up to 5 lines (anchor + 4 prior) with checkboxes | `ask-line` + checkbox `ask-line-toggle` |
| "Don't ask again for this agent" | `ask-dont-ask` |
| Send | `ask-send` |
| Cancel | `ask-cancel` |

- The first eligible Agent can be selected automatically once. If the selected Agent disappears, loses the Ask capability or changes rooms, select a recipient again. The consent checkbox resets on a recipient change.
- The preview can be skipped with `ask_without_preview` only when all lines are included. Excluded lines stay excluded across recipient changes. The task title comes from the last included preview line. The client saves a new consent preference only after a successful send to the still-selected Agent.
- Lines from senders known only by a phone number or email are shown already anonymized (`Person 1`).
- After sending, the app opens the Agent’s chat if that destination is still current.

### Approvals screen

| Element | `data-testid` |
|---|---|
| Retry failed refresh (mobile) | `approvals-retry` |
| List of pending approvals | `approvals-list` |
| Each approval | an `approval-card` (same component as in chat) |
| Empty state | `approvals-empty` |

### Tasks screen

| Element | `data-testid` |
|---|---|
| Board | `tasks-board` |
| Retry failed refresh (mobile) | `tasks-retry` |
| Columns | `tasks-col-pending`, `tasks-col-answered`, `tasks-col-done` (mobile displays only nonempty groups) |
| Each task | `task-card` with `data-state` |

### Connect

| Element | `data-testid` |
|---|---|
| Retry failed refresh (mobile) | `networks-retry` |
| Network section heading (desktop) / network card (mobile) | `network-<id>`, e.g. `network-demo`, `network-agentstudio-agents` |
| Flow "Connect" button | `flow-<id>`, e.g. `flow-concierge`, `flow-endpoint`, `flow-demo`. On desktop the login runs in a sheet that closes itself 1.5 s after `login-complete`. |
| Login step renderer | `login-step` with attribute `data-step-type` |
| `user_input` fields | `login-field-<id>` |
| Submit | `login-submit` |
| QR / code display | `login-qr`, `login-code` |
| Complete message | `login-complete` |
| Connected accounts list | `connection-row` with `data-network` and `data-state`, plus a remove button `connection-remove` |

### Settings

| Element | `data-testid` |
|---|---|
| Account email | `settings-email` |
| Server URL | `settings-server` |
| Sign out | `settings-signout` |
| Version | `settings-version` |
| System notifications switch (desktop) | `settings-notifications` (a checkbox) |
| Notifications per agent (desktop) | `settings-agent-notify`, one `<select>` per agent with `data-agent-name="<agent name>"` and the values `all`, `approvals`, `mute` |

## Behaviour rules

- **Auto-join:** the client auto-joins invites from bridge bots and ghosts on its own homeserver (see `matrix-events.md`).
- **Hidden rooms:** management rooms with a bridge bot are hidden.
- **Pending approvals:** the badge refreshes when a `com.agentstudio.approval` event arrives, and every 15 s while the app is visible.
- **Sending:** sends are optimistic. On failure the message shows `message-failed` with a retry.
- **Ask anonymization:** handled in `@agentstudio/core` (`buildAskQuote`), so both apps behave the same.

## Notifications and the Dock badge (desktop only)

`@agentstudio/core` decides what to notify (`NotificationCenter` in `notifications.ts`); the renderer hands each notification to the main process through the preload (`agentStudioDesktop.notifications`), which shows it and keeps the settings in `settings.json`.

- **What:**
  - a new approval: the approval's title, with the agent's name as the body; it opens Approvals
  - an agent's reply: the agent's name and the start of the message; it opens the chat
  - an agent that needs a new sign-in or has an error (its connector on this Mac, or an agent reported offline): it opens Connect
  - a message from a person: the chat's name and the message; it opens the chat
- **Priority:** approvals make a sound and stay where the platform allows it. Agent replies and problems are normal notifications. People's messages are silent, and a newer one replaces the older one from the same chat.
- **When not:**
  - nothing from the first sync, and nothing older than 2 minutes when it arrives, by the event's own timestamp (bridge backfill, imported history, catch-up after sleep)
  - edits (`m.replace`)
  - nothing about the chat (or, for approvals, the Approvals screen) the user is looking at in a focused window
  - own messages and bridge bot notices
- **Settings:** a master switch (`settings-notifications`, on by default) and a mode per agent: all notifications, approvals only, or mute (`settings-agent-notify`, or `chat-notify-*` in the chat menu). They are saved by the main process and survive a restart. macOS asks for permission with the first notification; if nothing was shown yet, turning the switch on or the first badge count shows one "Notifications are on" notification so it asks (the Dock badge needs the permission too).
- **Dock badge:** pending approvals plus unread messages in agent chats, the same numbers as `nav-approvals-badge` and the agent rows' `chat-row-unread`. At 0 the badge goes away.
- **Background:** on macOS, closing the window hides it, so the app keeps syncing and notifying until the user quits.
- **Tests:** with `AGENTSTUDIO_TEST_NOTIFICATIONS=1` the main process records notifications and the badge in `globalThis.__agentStudioNotifications` (`{ shown, badge, click(i) }`) instead of showing them; e2e reads them with `electronApp.evaluate`.

## Agents on this Mac (desktop only)

This is a section of the Connect screen for agents connected through the user's own session, running in the Mac app (`docs/connectors.md`).

| Element | `data-testid` |
|---|---|
| Section | `local-agents` |
| Synthetic Muse/Dots login and exact user echo (test fixtures only) | `fake-service-login`, `fake-service-user-text` |
| Service cards | `local-service-<id>`, one each for `local-service-grokbot`, `local-service-muse` and `local-service-dots` |
| Connect-flow panel | `local-login` |
| Flow status text | `local-login-status` |
| Cancel | `local-login-cancel` |
| Error | `local-login-error` |
| Choice buttons (e.g. which Grok bot) | `local-login-choice-<id>` |
| Connector rows | `local-connector-row`, with `data-service` and `data-status` (`ready`, `starting`, `needs_login`, `error`) |
| Row buttons | `local-connector-open` (shows the service's own window), `local-connector-remove` |

Connecting signs in to the service:

- **Grok Bot:** in the browser.
- **Muse and Dots:** in an Pile In sign-in window.

The app then registers the connector with the agents bridge. After that the agent is a normal contact on every client, but it answers only while the Mac app runs.

Approval cards from connectors use the choice keys the connector sends:

- **Grok Bot:** the widget's values.
- **Page buttons:** `b<index>`.

### Agent onboarding and autonomous group participation

| Surface | `data-testid` |
| --- | --- |
| Pile In Bot's role suggestions | `workspace-guide-roles` |
| Preparation dialog | `im-onboarding`, `im-onboarding-agent`, `im-onboarding-goal` |
| Source controls | `im-onboarding-context`, `im-onboarding-recent`, `im-onboarding-memories` |
| Start/progress/cancel | `im-onboarding-start`, `im-onboarding-status`, `im-onboarding-cancel`, `im-onboarding-result`, `im-onboarding-evidence` |
| Suggestions/adoption | `im-role-suggestion`, `im-adopt-role` |

The default member policy is `auto`; each available member reads independently and can answer in its own style with text, a message reaction or silence. Ordinary group queued/running runs have no promised reply bubble; the header reports aggregate activity and execution details retain error records. Completed silent/reaction runs create no chat bubble. Their reasons remain in execution details, and model failure is never displayed as a silence decision. Explicit member policies remain selectable through `im-policy-<contactId>`.

In an owner-only group, send a message such as `让 @pi 复核，再由 @codex 汇总` to give local members ordered tasks. The original message uses the regular composer and timeline. Each assigned member's `im-run-status`, scoped to `im-response-<runId>`, identifies the Agent and any prerequisite still pending. Replies and artifacts use the existing chat and results surfaces. Stop active tasks from their status rows. An uncertain receipt can offer reconciliation of the original execution. Send a fresh message once the issue is resolved to request another execution.

### Contact profiles, goals, schedules and local discovery

Imported contact labels use a compact heading or a stable service label. The original provider name remains searchable in contacts and private conversations, appears on contact-row hover, and can be expanded in the detail or editor. The editor saves an explicit display name and offers an explicit suggested-name action; it never replaces a chosen name silently.

IM preferences use `personal-tab-im`, `im-preferences`, and `im-allow-silence`; silence defaults on and the versioned setting affects subsequent accepted messages. Group information uses `im-group-silence` for inherit/allow/require response. Each message exposes `im-react-<messageId>`, `im-react-picker-<messageId>`, and `im-react-choice-<messageId>-<emoji>`; reaction chips use `im-reactions-<messageId>` / `im-reaction-<messageId>-<emoji>`, actor names in their accessible label/title, and `aria-pressed` for the owner's reaction. Chat bubbles do not show read receipts. Reaction chips show only the emoji for one actor and include a count for two or more actors. Reactions survive reload; acknowledged input receipts remain in execution details. Each participant can select one reaction per message. Choosing another replaces that participant’s reaction. Reaction menus appear on hover or keyboard focus for pointer interfaces, and stay available on touch.

Language settings use `personal-tab-language`, `personal-language-settings` and `personal-language-select`. The select stores `pile-in.locale` (`en`, `zh-Hans`, `zh-Hant`, `ja` or `system`) and switching updates `document.documentElement.lang`; tests assert the ids and the document language, never the wording.

The quiet `im-chat-info` header displays the peer/group and status (`im-header-status`), without model metadata. Clicking a peer opens an in-place profile; clicking a group opens group information. Inspecting member configuration does not change membership. Profile/basic editors preserve the underlying chat, draft and reading position.

| Surface | `data-testid` |
| --- | --- |
| Profile entry / root / basic editor | `im-agent-profile-open`, `im-agent-profile`, `im-agent-basic` |
| Owner Agent workspace and editor | `im-agent-workspace-open`, `im-agent-workspace`, `im-agent-workspace-file`, `im-agent-workspace-text`, `im-agent-workspace-save`, `im-agent-workspace-reset`, `im-agent-workspace-reload` |
| Owner Agent Matrix visibility | `im-agent-federated-visibility` |
| Owner workspace custom files and triggers | `im-agent-workspace-path`, `im-agent-workspace-add`, `im-agent-workspace-lifecycle`, `im-agent-workspace-bootstrap`, `im-agent-workspace-heartbeat-minutes`, `im-agent-workspace-heartbeat` |
| Owner memory selection and Friends group review | `im-agent-workspace-share`, `im-workspace-excerpt`, `im-workspace-excerpt-preview`, `im-workspace-excerpt-room`, `im-workspace-excerpt-audience`, `im-workspace-excerpt-confirm`, `im-workspace-excerpt-refresh`, `im-workspace-excerpt-error` |
| Owner workspace proposals | `im-agent-workspace-proposal`, `im-agent-workspace-proposal-approve`, `im-agent-workspace-proposal-reject` |
| Owner direct chat workspace file picker | `im-workspace-pick`, `im-workspace-versions`, `im-workspace-version` |
| Federated friend Agent cards and sharing selections | `federated-agent-cards`, `federated-agent-card`, `federated-agent-selector`, `federated-agent-select`, `federated-agent-skill-select` |
| Per-member profile | `im-member-profile-<contactId>` |
| Optional Soul editor | `im-agent-soul-open`, `im-agent-soul-editor`, `im-agent-soul-text`, `im-agent-soul-file`, `im-agent-soul-example`, `im-agent-soul-import`, `im-agent-soul-import-pi`, `im-agent-soul-save`, `im-agent-soul-clear`, `im-agent-soul-cancel`, `im-agent-soul-back`, `im-agent-soul-reload`, `im-agent-soul-error`, `im-agent-soul-preview`, `im-agent-soul-notice` |
| Open run plans | `im-agent-runs-open` |
| Goal / status / control state | `im-agent-goal`, `im-agent-goal-status`, `im-agent-control`, `im-agent-state` |
| Schedule fields | `im-agent-schedule-enabled`, `im-agent-schedule-mode`, `im-agent-schedule-time`, `im-agent-schedule-timezone`, `im-agent-schedule-interval`, `im-agent-schedule-limit` |
| Capability / timing | `im-agent-unsupported`, `im-agent-autonomous-hint`, `im-agent-next-run`, `im-agent-last-reason` |
| Mutations / recovery | `im-agent-save`, `im-agent-run-now`, `im-agent-pause`, `im-agent-unsaved`, `im-agent-error`, `im-agent-reload`, `im-agent-notice` |
| Run history / system trigger | `im-agent-history`, `im-agent-run-<runId>`, `im-agent-run-open-<runId>`, `im-schedule-event` |
| MCP explicit planner | `im-contact-chat-backend`, `im-contact-chat-backend-hint` |
| Discovery entry / body / contact | `workspace-guide-discover`, `im-host-discovery`, `im-discovery-contact` (`data-contact-id`), `im-discovery-open-<contactId>` |
| Discovery actions / state | `im-discovery-refresh`, `im-discovery-retry`, `im-discovery-empty`, `im-discovery-more`, `im-discovery-prepare`, `im-discovery-connect`, `im-discovery-details` |

Schedules start disabled. Run Now requires a saved active goal. Pause turns off later scheduling and invalidates queued ticks; it does not claim to stop an operation already sent. Save conflict/network errors preserve editing. App exit and Mac sleep suspend scheduling. Fixed remote schedules do not claim structured autonomy. Human contacts remain local-only until an actual messaging transport exists.

The personal approval card (`personal-decision`) also renders `provider_approval` questions from Grok Bot. Its `personal-decision-<opaque key>` buttons retain each provider label. Sending/unknown states disable further choices; resolved cards display the selected label and original-app/AgentRoom source. Native permission cards explain that the action belongs in Grok Bot and synchronize the result without offering a permission grant. Independent cards open their bot’s direct conversation without a synthetic run.

The same card appears in its original chat beside the relevant run, or as a standalone provider request. Inbox and chat share the decision ID, version and command path. Provider delivery says only that the choice was delivered; later execution is not inferred. Supported MCP cards offer explicit exact-operation reuse behind a disclosure (same parameters/readback, one hour, ten operations), show remaining uses/expiry after reload and allow revoking future use. Only an actual available native opener renders the original-app button. `node dev/decisions-acceptance.mjs` checks these paths with an isolated MCP fixture and synthetic provider observations, including a narrow screen; it never approves a real provider request.

### Shared artifact coauthoring (personal desktop)

The work viewer keeps its source, view tabs, version picker, edit, handoff, sharing and file actions at least 44 CSS pixels across and tall. The entire `artifact-share-follow-label` toggles `artifact-share-follow`. On narrow panes the version picker can move below the tabs. The selected version and the reader remain in the same workspace. Short windows allow scrolling within the share dialog.

The `im-nav-library` entry opens the personal materials library. The `im-search` field accepts words and recognized date, favorite, type and conversation cues. Scopes use `library-scope-all/favorites/works`, and filters use `library-source-filter`, `library-kind-filter`, `library-date-filter`. Inferred filters are visible under `library-interpretation`; `library-use-literal` searches the original wording.

`library-material-<materialId>` opens a committed attachment or report. `library-favorite-<materialId>` stars an item. `library-material-preview` offers `library-preview-source` to jump back to the exact message and `library-preview-promote` to open an editable first revision for an eligible document. `library-artifact-<artifactId>` opens the same work across chats. `artifact-agent-handoff` opens a form that lists the recipients and prepares a chat draft after a fixed-version share.

Discussion cards use host-owned records and share the incoming message alignment. The `creation-card` shows the title, status, goal preview and available actions. `creation-show-details` expands the full goal, assignments and authorization limits in `creation-scope`. The decision controls are `creation-approve`, `creation-adjust`, `creation-edit-goal`, `creation-save` and `creation-reject`. A decision binds the displayed version; approving an old card fails rather than executing a changed plan.

The approval inbox calls a proposal with one executor an execution plan and a proposal with multiple executors a co-creation plan. The timeline card names a sole executor. Conversation membership and approval authority do not count as execution assignments.

`library-empty` distinguishes an empty library from no search matches. `library-clear-search` clears the query and restores search focus; `library-start-group` opens an unselected group editor when the library is empty. `library-welcome` explains creating a first work or selecting an existing one; its empty-library action is `library-welcome-start`. A new group from the library does not inherit the last private chat's participant.

`artifact-tool-activity` lists actual scoped tool operations. On `artifact-permission-card`, `artifact-permission-review` loads the owner-only `artifact-owner-permission` inline. `artifact-permission-close` removes the private details. `artifact-permission-audience` lists exact recipients and `artifact-permission-approve/reject/revoke` decides scope. Private work details use `collaboration-owner-review` / `artifact-owner-work`; `collaboration-stopped-confirm`, `collaboration-abandon` and `collaboration-adopt-saved` reconcile unknown attempts after explicit owner review. `artifact-result-card`, `artifact-open`, `collaboration-stop` and `collaboration-retry` show real contributions and partial/unknown outcomes. `collaboration-blocker` reports repeated tool failures or a delegation cycle without revealing private inputs. Collaboration runs do not expose ordinary chat retry controls.

In Markdown previews, `markdown-table-scroll` adds a keyboard stop and scroll hint only when the columns exceed the available width. A narrow two-column table fits the reader without an extra horizontal gesture.

The `artifact-workspace` contains the heading `artifact-workspace-title`, `artifact-workspace-error` for failures, `artifact-revision-select`, tabs `artifact-tab-preview/files/history/activity/permissions`, isolated `artifact-preview`, `artifact-file`, `artifact-file-content`, `artifact-editor`, `artifact-edit-save`, `artifact-revision`, `artifact-accept`, `artifact-restore` and `artifact-archive`. The title row links to the original message via `artifact-origin` and keeps sharing and Agent handoff visible. The view tabs sit beside the version picker. On desktop, `artifact-file-actions` opens `artifact-reveal` and `artifact-export`; the menu stays open while a file action runs, marks the running item `aria-busy`, reports progress in `artifact-file-action-status` (`role="status"`, mounted and empty while idle, outside any busy container so progress can be announced immediately) and closes once the action settles, so a second activation, the other item or a press outside the menu while it runs starts nothing and closes nothing. Reveal acknowledges the request to show the current local folder. Export reports the selected revision’s destination after writing its files. The share dialog pins the version shown when it opens and uses `artifact-share`, `artifact-share-thread`, `artifact-share-paths`, `artifact-share-follow` (unchecked by default), `artifact-share-confirm`, `artifact-share-notice` and `artifact-share-revoke`. Group results and linked cards open their explicit revision in the URL (`artifact` + `revision`); invalid versions never fall back to head. The library opens the latest delivered version. Documents use `artifact-document-preview` for the selected version’s entry, `artifact-document-pending` when the body has yet to be delivered, and `artifact-preview-choice` for ambiguous historical versions. `artifact-open-files` exposes existing files and `artifact-set-entry` saves the owner’s choice as a new version. `artifact-owner-operation` / `artifact-owner-abandon` exposes unknown owner file receipts. Human Finder changes appear in `artifact-local-warning` and are preserved until explicitly coordinated.

### Personal remote server nodes

| Control | data-testid |
| --- | --- |
| Server settings section / add | `personal-remote-nodes`, `personal-node-add` |
| Enrollment form / address / private token / save | `personal-node-form`, `personal-node-url`, `personal-node-token`, `personal-node-save` |
| Node / check / remove agent / error | `personal-node-row`, `personal-node-check`, `personal-node-agent-remove`, `personal-node-error` |

Added agents use the existing contact, direct-message and group test IDs. Connectivity labels are last-check observations rather than continuous presence.

Remote chat distinguishes sending, a confirmed receipt awaiting reply, and a confirmed execution failure. In ordinary conversations, a confirmed failure opens the execution record via `im-run-recovery`. Unknown outcomes with a task ID offer reconciliation of that same task. An owner’s private native Codex chat with a missing receipt also offers 继续聊天 (`im-codex-continue-chat`). It checks the original result and, if the process has exited and there is still no verifiable reply, ends that run so the owner can send the next message in the same chat.

Native service recovery keeps the existing `im-run-status` and `im-execution-record` selectors. Group failure labels include the original Bot name, and a known unsent failure reads “未发送”. Unknown runs without a task receipt offer “检查连接”; this opens connection preferences without issuing a task query. `personal-service-instance` includes a safe avatar, while `personal-service-missing` retains an owned legacy connection whose service metadata is unavailable. Missing credential records cannot be removed through a nonexistent native instance.



### macOS notifications in the personal workspace

Enable desktop notifications under Settings → 通知 (`personal-tab-notifications`, `personal-notification-enabled`). `personal-notification-test` submits a native test, `personal-notification-show-name` opts in to conversation names, and `personal-notification-system` opens macOS settings. Task notifications contain only an event label and, when enabled, the conversation name. For device chats, `personal-notification-device-preview` shows the device name and unread text or attachment type. The switch starts on in new profiles with desktop notifications still disabled. Existing preferences keep previews off until enabled. Turning off previews or switching Friends sign-ins removes delivered device alerts. System delivery observes macOS notification and Focus preferences.

The conversation context menu offers `im-notify-default`, `im-notify-attention`, and `im-notify-mute`. Modes apply to that personal conversation's OS delivery. The Dock badge counts distinct conversations with an actionable item, including muted conversations. `im-filter-attention` puts pending work first and new results and unread messages next. In a focused window, update the conversation and list locally without stealing focus. `im-new-results` returns to the latest published entries when viewing history. Streaming and progress changes alone keep the reading position.

A background approval or input request opens the exact current item. A stale notification opens the original chat with `im-notification-notice`. A result opens its saved reply. Group results arriving within five seconds share a silent notification. Stream updates, automatic retries and routine schedule/heartbeat replies stay in the chat. Hiding the window keeps the owned runtime available; startup restores the current Dock count and quietly seeds existing entries. Packaged scenario: `node dev/personal-notification-acceptance.mjs` with a packaged build and a managed evidence directory.

### Personal conversation timeline

Messages and attachments, approvals, and published work appear in the same reading order. A delayed reply links back to its original request without moving its publication position. Stable active progress and pending sends retain their slots while updating. `im-load-more` preserves the visible anchor. Pick a card's `im-timeline-source` or a reply quote to open the original message in context. A delivery's `artifact-open` opens the fixed version. Work checks and tool receipts are available from the private execution details and conversation results. See [the timeline design](personal/conversation-timeline.md).

### Unread chat indicators

Long-press a chat row or pinned portrait on iPhone, or right-click a chat on Mac or Web, to mark it read or unread. The unread filter includes both incoming unread messages and manually marked conversations. A manual mark uses an unnumbered dot when there are no unread messages. Supported account conversations sync that mark privately to the same signed-in account. An explicit new visit can clear the mark it observed. A conversation already open on another device can acknowledge new messages while preserving a manual mark set elsewhere.

Incoming completed replies show red count badges on conversation portraits (`im-unread-<id>`) and the chats rail icon (`im-unread-total`). Zero hides the badge; counts above 99 show `99+` while accessible labels retain the exact count. Approval indicators retain their separate appearance. Earlier replies can be expanded with `im-load-more`. The filter `im-filter-unread` combines unread state with the current search and uses “没有未读消息” when empty.

Opening a visible focused chat clears unread only after its latest incoming reply is displayed in the timeline viewport. A late reply appears at its publication position and remains unread until visible. A background/unfocused window, another screen, narrow list view, a covering modal or scrolling through history preserves unread. Reading does not reorder chats. Read state belongs to the SQLite workspace and survives restart; existing transcripts start read on the first upgrade.

### Agent role portraits (GET-517)

`im-avatar-mode-robot` selects local generated portraits; `im-avatar-mode-provider` uses the assistant original image. `im-agent-appearance` contains `im-avatar-preview`, `im-avatar-candidate-0` through `-3`, `im-avatar-regenerate`, `im-avatar-palette-<blue|violet|orange|teal|rose>`, `im-avatar-eyes`, `im-avatar-mouth`, `im-avatar-top`, `im-avatar-motion` and `im-avatar-state-<idle|thinking|working|waiting|completed>`. Previews never run work. The chosen descriptor persists with the contact and accepted run snapshots.

Generated images report `data-avatar-source="bottts"`. Current portraits expose `data-activity` (idle, queued, thinking, working, waiting, completed, attention); history retains accepted appearance and stays still. Thinking breathes, execution or verification orbits, waiting pulses amber, completion confirms once for 1.7 seconds. Uncertain/failed states stay still. Reduced/disabled motion, offscreen portraits and hidden documents stop animation. No percentage or inferred tool call is displayed.

The contact directory includes discovered local agents before adoption, including unavailable entries with an explicit state. The saved address book used for chat selection remains separate. Unsupported or uninstalled Agents cannot start chat through the directory button or double-click; guest and legacy group identities remain outside the personal directory.

Global personal workspace operation errors use `im-error`.


### CC Switch configuration inventory

Connections → 本机助手（`personal-local-runtime-heading`，已知系统显示于 `personal-local-runtime-platform`） includes collapsed `personal-cc-switch` details. Client summaries use `personal-cc-switch-<codex|claude|pi|gemini|opencode>`. Read failure renders `personal-cc-switch-unavailable`, with retry through existing `personal-integrations-refresh`; an absent database renders nothing. MCP/Skills names expand progressively. Unknown schema values say 未识别. Configuration does not grant execution or import extensions into contacts.

## Pile In Bot setup and shared groups (GET-547)

The settings disclosure uses the Pile In table illustration and shows the backend that Pile In Bot will use. Decorative entrances honor reduced motion. The composer and ordinary timeline keep their existing selectors and behavior.

Pile In Bot uses the standard `im-contact-<contactId>` and `im-chat-<threadId>` rows. The primary contact appears first and the chat is pinned by default. `workspace-guide-setup` expands `roo-settings` inside the conversation. Chat uses `im-message-input` / `im-send` and the ordinary timeline. Inline configuration retains `roomie-chat`, `roomie-resources`, `roomie-project-choose`, `roomie-link-add`, `roomie-role-card`, `roomie-add-role`, `roomie-group-card`, `roomie-create-group`, `roomie-apply-project`, `roomie-monitor`, `roomie-cancel` and `roomie-reconcile`; `roomie-prepare` explicitly starts suggestions, while `roomie-backend` / `roomie-save-backend` update the actual Pile In Bot chat backend/configuration. The former `roomie-input` / `roomie-send` composer is retired. Reload/reopen retains messages, jobs, drafts and explicit adoptions; old setup drafts transfer only into an empty ordinary draft.

`im-group-editor` with no selection shows `im-pair-hint`; one selection opens/reuses a DM and `im-group-selection-hint` describes the next action. With two or more selected contacts it shows the member collage and an optional `im-group-name` field. The placeholder previews the title saved on blank submission. A typed title survives selection changes. Existing groups still require a nonblank name. Historical groups can be reduced below three without replacing their IDs. Human `im-avatar` images use bundled fictional portraits (`data-avatar-source="person"`), including the owner and guest identities; they ship at 288 px because no avatar paints larger than 96 CSS px. Embedded tiles retain GET-546's `im-group-member-avatar` contract and contain no presence/activity ornaments.

`group-sharing-open` opens members, works and sharing; `group-tab-invite`, `group-brief`, `group-prepare`, `group-publish`, `group-copy-invite` cover explicit invitation review. `play-nickname`/`play-join` accept an invitation; `group-guest-chat`, `group-message`/`group-send` display the same scoped conversation, and `group-guest-paste-notice` reports a paste that exceeded the 4000-character limit; `group-guest-people` toggles its `group-roster`. Member portraits retain their square size beside names in owner and guest rosters. Guest controls cannot stop owner tasks or open private profiles. `dev/integrated-groups-acceptance.mjs` checks owner/guest shared messages, draft preservation, notes/games and removal. Request-time controls in the sharing panel (`group-prepare`, `group-publish`, `group-copy-invite` and the other action buttons) stay mounted while their request runs, declare `aria-busy` and `aria-disabled`, keep keyboard focus and ignore a second activation; an unmet precondition still uses the native `disabled` attribute. After successful publication, focus moves from the disappearing publish button to `group-copy-local` if the user stayed on that button. `group-collab-error` shows action failures. Changes to `group-rules-create` made while `group-rules-save` is pending remain editable for the next save. `dev/roomie-acceptance.mjs` checks Pile In Bot projects, verified suggestions, explicit group adoption and restart persistence.

Legacy owner `Playrooms` controls (`play-open-<roomId>`, `play-back`, `play-network-stop`, `play-close-room`, `play-reconcile-<jobId>` and member removal `play-remove-<participantId>`) stay mounted during their request with `aria-busy` and `aria-disabled`; another activation (click, Enter or Space) starts no second request, a failed request keeps the error and the control for retry, and focus stays on the control. `dev/playrooms-progress-acceptance.mjs` mounts that component in a Vite fixture because the owner shell now opens `GroupCollaboration`.

### Member selection (GET-549)

`im-group-editor` is a bounded two-pane picker (stacked below 680px). `im-group-search` receives focus after opening and searches display names, original source names and @handles without submitting on Enter. `im-group-filter-all`, `im-group-filter-agent`, and `im-group-filter-human` expose `aria-pressed`. `im-group-results` contains stable `im-picker-contact-<id>` rows and native `im-member-<id>` checkboxes. Friends and local people appear before ready Agents. Offline and setup entries are initially collapsed behind `im-group-unavailable-toggle`. Search expands matching unavailable entries. `im-group-empty` and `im-group-reset-filters` provide recovery.

New chats, the contact directory and the group picker share a directory keyed by account and delivery address. `im-new-group` starts empty. `im-promote-group` preselects the current local peer. The picker supports `im-member-friend-<code>` and `im-member-matrix-<mxid>` with matching `im-selected-` and `im-member-remove-` suffixes. From New group, selecting one or more eligible friends on the same service uses its native group creation. A single local contact still opens a DM. Mixed groups open a private sharing review with per-recipient delivery controls. Mutual follows without friendship can start DMs only. Hidden, archived or removal-pending entries are excluded from the picker.

When editing an existing local group, the people filter includes accepted Pile In and established Matrix friends and accepts their friend code or Matrix ID as a search term. `im-group-invite-friend` opens the scoped sharing review with the selected recipient (`group-invite-recipient`). Once the invite is published and its guest network is reachable, `group-send-friend-invite` sends a link to the friend's existing DM. `group-invite-delivered` confirms sending and the recipient opens it through `group-invitation-link`. The group roster adds the guest when they accept the invitation in the browser.

`im-group-selected` remains independent of filters, with `im-selected-<id>`, `im-member-remove-<id>` and existing `im-member-profile-<id>` controls. `im-group-selection-count` is a polite live region, excluding the owner. Unknown member IDs stay represented. `im-group-settings-toggle` reveals `im-group-silence` and existing `im-policy-<id>` controls. `im-group-name`, `im-group-save`, `im-group-cancel`, `im-group-selection-hint` and `im-group-error` cover name validation, submission, cancellation, progress and retained failure drafts.

Arrow keys move from `im-group-search` into visible results. Enter and Space toggle the focused member checkbox without submitting. Escape returns to search, then clears a nonempty query. Removing a member keeps focus on an adjacent remove action or returns it to search. On narrow screens the selected roster and reply settings share scrolling space. `im-group-reply-label` must remain visible below the expanded settings summary when opened.

### Local assistant management (GET-552)

`im-local-picker` preserves the existing local candidate/action IDs and gains searchable tabs `im-local-tab-local`, `im-local-tab-discover` (with keyboard navigation), `im-local-search`, `im-local-search-clear` and `im-local-reset-search`. The location filters use `im-directory-filter-{all,local,remote}`. In `im-assistant-catalog-empty`, `im-directory-show-matches` switches to a matching source without changing the query. If neither source matches, `im-directory-clear-search` keeps the location filter. Both return focus to `im-local-search`. The A2A connection form uses `im-directory-add-address`, `im-directory-connect-url`, `im-directory-connect-token`, `im-directory-connect-submit`, and `im-directory-preview`; the form itself is `im-directory-connect`, its close button `im-directory-connect-close`, its edit action `im-directory-connect-edit` and its error line `im-directory-connect-error`. Recommended cards are grouped under `im-directory-featured`, and a remote card's connect action is `im-directory-remote-<id>`. Existing A2A connections appear under `im-directory-connected`; their schedule action uses `im-directory-schedule-<contactId>`. The token input appears only in the connection form. Local install/update actions and discover cards use the `im-assistant-` test-ID contract from `AssistantManagement.tsx`; a discover card is `im-assistant-entry-<id>`, and unsupported installs offer an available setup link (`im-assistant-setup-<id>`) and a reason. Catalog freshness and errors remain independent of local discovery. Install/update submits the displayed expectedVersion and original clientId on uncertain-receipt retry. Active operations survive dialog reopen; no background metadata refresh automatically installs or adopts a contact. Header/search/footer remain reachable at narrow/short sizes.

The local tab shows saved ready assistants first, followed by other ready assistants and assistants that need configuration. Unsupported discoveries are grouped under `im-local-other`. The Discover tab puts ready and installed assistants before installable entries, with unavailable entries below. Search reveals matching unavailable entries. Saved assistants and entries with active catalog actions stay visible.

The personal conversation timeline exposes `im-acp-permission-denied` when an ACP run has denied an extra permission request. This status comes from the host, remains visible after completion, and is independent of the assistant's reply text.

Contact execution details open with `im-execution-toggle` and use `im-context-dispatch`: first/bootstrap, delta or rebuilt context, sent/retained message counts, UTF-8 prompt bytes, receipt state and a human-readable rebuild reason. Unsupported adapters show the existing full-context compatibility mode. No session path, handle, tool token or private transcript appears here. Unknown Pi sessions offer “核查原任务” through the existing reconcile action, unless process stop remains unconfirmed; this reads the original receipt without resubmission.

GET-572: `roomie-proactive` controls consented model observation separately from `roomie-monitor`. `roomie-observation-status`, `roomie-observation-cancel` and `roomie-observation-reconcile` expose its lifecycle. Advice in the ordinary timeline has `roomie-advice-sources` (sampled time) and `roomie-advice-source` (open source group). The observer never creates a synthetic owner message.

## 好友账号

编辑联系人偏好时，焦点先到 `friend-contact-alias`。新增标签按规范化后的名称判重。超出 24 个字符、已有 12 个标签或名称重复时，`friend-contact-label-error` 说明原因，标签框通过 `aria-describedby` 关联提示。在有内容的标签框按 Esc 只清除本次输入。`friend-contact-preferences-cancel` 放弃这次编辑，保存或取消后焦点回到编辑按钮。好友图片预览支持 `friends-image-download` 和 `friends-image-close`，关闭后可继续从原图片操作。

两台 Mac 的合成验收见 `dev/desktop-directory-acceptance.mjs`。账号同步状态用 `im-account-sync`，重试用 `im-account-retry`；重试期间该按钮为 `aria-busy` 与 `aria-disabled`、提示文字改为正在同步，再次激活不会发起第二个请求，失败后恢复为可重试。来源目录行和置顶按钮用 `im-desktop-contact-<source>-<id>`、`im-desktop-pin-<source>-<id>`。仅有目录摘要的会话用 `im-desktop-chat-<source>-<thread>`，打开显示 `im-desktop-source-only`。账号连接区 `im-account-connections` 包含来源 `im-account-source-<source>`、连接行 `im-account-connection-<source>-<id>` 和置顶按钮 `im-connection-pin-<source>-<id>`。置顶头像保留可见的 `im-manual-unread`、`im-friends-unread` 或 `im-unread-<id>`。

桌面设置的 `personal-tab-account`、「我」和好友面板共用启动时预取的 Pile In 账号状态。登录表单使用 `friends-account-login`、`friends-account-email`、`friends-account-start`、`friends-account-code` 和 `friends-account-verify`。「我」和设置页的已登录名片使用 `friends-account-signed-in`。点击好友码 `friends-my-code` 或旁边的 `friends-my-code-copy` 即可复制，退出按钮使用 `friends-account-logout`。

好友资料卡和共享 Agent 面板的手动刷新按钮使用 `friends-refresh`。读取期间该按钮声明 `aria-busy` 与 `aria-disabled`，再次激活（点击、Enter 或空格）不发起第二次账号读取，当前有效读取结束后清除进度并保留键盘焦点。切回页面发起的新读取接管进度，切换账号时旧进度随即清除。

首次引导的 `workspace-welcome-account` 显示账号状态，`workspace-welcome-sign-in` 打开邮箱验证码登录。用户可直接进入本机工作区。「我」的 `im-me-account` 通过 `data-status` 区分检查中、已登录、未登录、会话失效、好友服务不可用、暂时无法发送验证码和未配置。用 `im-me-sign-in` 登录，`im-me-account-retry` 重试服务，`im-me-account-settings` 管理当前账号，`im-me-confirm-sign-out` 确认退出这台设备。

自己的昵称和简介显示在 `im-me-identity`。名片入口使用 `im-me-share`、`im-me-add-friend` 和 `im-me-preview-open`。预览使用 `im-me-preview`、`im-me-preview-visitor`、`im-me-preview-friend`。使用键盘打开账号管理、分享、预览或编辑时，焦点移到 `im-me-home`，按 Enter 返回后聚焦原入口。确认退出后等待 `im-me-sign-in` 出现并接收焦点。原生退出可能短暂经过 `loading`。使用 `friends-profile-save` 提交后，重新打开的 `friends-profile-editor` 保留新草稿。编辑名片时，支持改名的好友服务显示 `friends-profile-name`。从「我」打开加好友会聚焦原有 `friends-search`，需要登录时会在登录后回到搜索。加密账号详情用 `im-me-matrix-settings` 打开。

「我的 Agent」列出本机已发现和已保存的助手。每行的好友名片开关使用 `im-me-agent-visibility-<id>`。好友列表通过 `friends-profile-open-<code>` 打开 `friends-peer-profile`，其中展示的 Agent 名称使用 `friends-peer-profile-agent`。档案里「我共享给对方」区的标题为 `friends-profile-agents-shared-heading`，读取失败时的重试为 `friends-profile-shared-retry`：读取期间报告 `aria-busy` 与 `aria-disabled`，再次激活不发起第二次读取；读取成功后它随错误一起消失，此时才把焦点交给该区标题，并且只在用户没有把焦点移到别处时才交。

Mac 和 Web 的 Friends 私聊通过 `friends-chat-contact` 打开当前联系人的同一张名片。名片优先展示头像、姓名、公开简介和该用户分享的 Agent。`friends-peer-more` 展开 `friends-peer-identity` 中的好友码和已知服务主机名，`friends-peer-code-copy` 复制好友码。已成为好友且服务地址有效时，`friends-peer-link` 显示联系人链接，`friends-peer-link-copy` 复制该链接。通过 `friends-peer-profile-back` 返回原私聊时保留草稿及键盘焦点。名片打开期间，私聊正文不可见，收到的消息保留未读。

已登录 Matrix 的桌面工作区在「我」显示可复制的 Matrix ID（`im-me-matrix-id`），并沿用当前账号配置本机 Agent 名片。可见的 Agent 名称通过加密好友通道同步给已互加的好友。好友可从 Matrix 好友列表的 `matrix-friend-profile-open` 查看。名片独立于可调用 Agent 的目录，关闭展示会同步更新。来源设备停止同步后，好友端的名片最迟在 30 分钟后隐藏。

## 我与 Agent 管理

侧栏头像使用 `im-profile`，可访问名称为「个人资料」加账号名。个人页使用 `im-me`，添加 Agent 使用 `im-me-add-agent`，Agent 行使用 `im-me-agent-<id>`，审批入口使用 `im-me-approvals`。Agent 设置使用 `im-agent-share`、`im-agent-tools-open`、`im-agent-tool-access` 和 `im-agent-approvals`。审批筛选使用 `im-approval-agent-scope` 和 `im-approval-clear-agent`。

每个连接使用 `im-agent-tool-<connectionId>-toggle` 展开。后缀 `-default` 修改本地聊天默认范围，`-chats` 列出已授权聊天，`-matrix` 显示 Matrix 工具范围。仅有 Matrix 范围时仍可使用 `-revoke` 撤销当前 Agent 对这一个连接的访问。键盘撤销完成后，焦点回到该连接的摘要，连接行消失时回到刷新按钮并由 `im-agent-tools-removed` 显示回执。版本冲突时自动读回权限，`-error` 提示核对范围，旧的 `-notice` 随新版本清除。


执行中可直接发 `/stop`。聊天页不显示停止按钮。逐次权限卡沿用 `im-inline-decision`，可用选项通过 `personal-decision-once-0` 等顺序键投影，拒绝使用 `personal-decision-reject`。

### Agent 名片与运行器

Mac 在支持的服务上通过 `im-agent-share-duration` 选择分享链接期限，在 `im-agent-share-expiration` 查看截止时间。iPhone 在支持的来源和好友服务上通过 `room-agent-share-duration` 选择，在 `room-agent-share-expiration` 查看。到期后 Web 和 Mac 原对话通过 `agent-share-status` 显示只读说明，iPhone 使用 `room-shared-chat-expired`。

定向分享表单用 `im-agent-share-require-approval` 或 `room-agent-share-require-approval` 启用首问审批。收到的邀请通过 `received-agent-approval-policy` 或 `room-received-agent-approval-policy` 显示分享规则。iPhone 在原会话用 `room-shared-chat-approval-state` 显示等待或拒绝状态。Web 和 Mac 的 Agent 名片窗口在待审批状态显示 `agent-share-withdraw-request`，iPhone 使用 `room-shared-chat-withdraw-request`。撤回后原会话可重新申请，消息显示撤回回执。 Web 请求页与 Mac 审批的已发出入口使用 `sent-agent-requests`，iPhone 从收件箱进入 `room-sent-agent-requests`，通过 `room-sent-agent-expand-<status>-<requestId>` 展开一条申请，用 `room-sent-agent-track-<requestId>` 切换实时活动。待处理行打开半屏审批，`room-approval-close` 关闭面板。空收件箱使用 `room-inbox-empty`，历史入口使用 `room-inbox-history`。列表可按状态与名称筛选，支持直接撤回和打开原会话。

- 桌面 Agent 名字旁 `im-agent-share`，聊天页 `im-chat-agent-share`。分享表单 `im-agent-sharing`，创建链接 `im-agent-sharing-create`，恢复和复制 `im-agent-sharing-link-<id>`。原好友群入口为 `im-agent-group-share`。
- 分享状态在 Mac 使用 `im-agent-sharing-management` 与 `im-agent-sharing-refresh`。iPhone「分享管理」保留 `room-agent-share-active-<audience>-<id>`，内部含分享状态。Web「Agent → 分享管理」用 `web-owned-shares-toggle` 展开当前账号的只读记录，`web-owned-share` 以 `data-share-id` 识别，`agent-share-management-status` 的 `data-status` 表示当前状态。分页和刷新用 `web-owned-shares-more` 与 `web-owned-shares-refresh`。
- Mac 以 `im-agent-share-card` 的 `data-share-id` 定位原链接，再用 `im-agent-share-renew`、`im-agent-share-renew-duration` 和 `im-agent-share-renew-confirm` 续期。`im-agent-sharing-revoke` 一次撤销该链接，其他链接保持原状。iPhone 对应操作为 `room-renew-share-<id>` 和 `room-confirm-share-renew-<duration>`。未收到回执时，`room-retry-share-renew-<id>` 会重放同一请求，关闭并重新打开分享管理后仍可继续。Web 分享记录用 `web-owned-share-expiry` 的 `datetime` 显示账号同步的最新截止时间。
- Web「请求」使用 `web-agent-access` 展示分享者收到的 Agent 访问申请。`web-agent-access-row` 的 `data-request-id` 和 `data-status` 标识原请求及状态。先打开 `web-agent-access-review-open`，再用 `web-agent-access-choice` 和 `web-agent-access-confirm` 确认。回执见 `web-agent-access-receipt`，历史见 `web-agent-access-history`。
- iPhone Agent 资料通过 `room-agent-group-sharing` 进入群分享。群成员页入口为 `room-roster-share-agent-<source-agent-id>`。用 `room-group-sharing-select-<groupId>` 选择群并核对已验证的成员，再用 `room-group-sharing-confirm` 授权。停止分享使用 `room-group-sharing-revoke-<agentId>` 和 `room-group-sharing-confirm-revoke`。
- 访客审批列表 `im-agent-visitor-request-<id>`，详情 `im-agent-visitor-approval`，默认批准 `im-agent-visitor-once` 或拒绝 `im-agent-visitor-deny`。展开 `im-agent-visitor-duration` 可直接选择 `im-agent-visitor-1d`、`im-agent-visitor-7d`、`im-agent-visitor-30d`。有效授权通过 `im-agent-visitor-withdraw` 撤销。好友 Agent 申请和可撤销的授权通过 `matrix-agent-read-scope` 列出可读文件及版本。
- 网页名片 `agent-share-card`、`agent-share-name`、`agent-share-start`，进入名片对话后使用 Pile In 的双栏 IM 布局，窄屏显示单栏。对话 `agent-share-conversation`、`agent-share-timeline`、`agent-share-empty-title`、`agent-share-message-input`、`agent-share-send`、`agent-share-message-agent`、`agent-share-paste-notice`（粘贴超过 4000 字符时说明没有粘贴的字符数），Mac 交接 `agent-share-open-mac`。
- 网页名片在按下发送时清空输入框并显示 `agent-share-pending-message`。原对话内重试同一条待确认消息时沿用原请求 ID。`agent-share-pending-discard` 放弃未确认的发送但保留原请求标识，`agent-share-abandoned-message` 保留被放弃消息的文字，`agent-share-abandoned-note` 说明这条消息可能已经发出、重新发送相同内容不会重复执行；文字与上次不同时，`agent-share-abandoned-changed` 说明这次会作为新消息发送、可能重复执行。回执保留发送后输入的新内容。会话切换、访客身份失效或名片撤权时清除草稿及待确认状态。
- 收到的定向分享使用 `received-agent-invitations`。每位分享者为 `received-agent-owner`，`received-agent-owner-code` 显示其实际名称与账号标识。Agent 页的 `received-agent-card` 按分享人和 Agent 标识合并。各项授权分别显示渠道、时间和状态。邀请 `received-agent-row` 的 `data-invitation-id` 标识分享，`data-status` 表示其当前状态。`received-agent-access-state` 显示访客访问状态，`received-agent-access-expiry` 显示已开放聊天的到期时间。`received-agent-open` 打开仍可聊天的对话，`received-agent-access` 打开原对话以查看等待批准、拒绝或过期状态。接受、拒绝和分页使用 `received-agent-accept`、`received-agent-decline` 和 `received-agent-more`。读取失败时的重试为 `received-agent-retry`，读取期间报告 `aria-busy` 与 `aria-disabled`，再次激活不发起第二次读取；读取成功后它随错误一起消失，仅当焦点仍在重试按钮且该区显示标题时，焦点交给标题 `received-agent-heading`。
- 通过分享者的 `received-agent-owner-preferences` 展开联系人设置。筛选使用 `received-agent-contact-filter`，显示隐藏者使用 `received-agent-show-hidden`。在 `friend-contact-preferences` 内用 `friend-contact-preferences-edit`、`friend-contact-alias`、`friend-contact-note`、`friend-contact-label`、`friend-contact-label-add`、`friend-contact-label-remove-<name>`、`friend-contact-favorite`、`friend-contact-hide` 和 `friend-contact-preferences-save` 编辑。
- 同一页面中，同一所有者下的两份邀请若名称、分享渠道和显示时间一致，行内的 `received-agent-share-number` 显示分享编号。操作的无障碍描述引用各自的邀请、有效 Agent 名称和准确的所有者。请求页与 Agent 页沿用各自的时间格式。
- iPhone 的待处理分享入口为 `room-received-agent-inbox`，在 Agent 邀请中使用 `room-agent-owner-<ownerCode>` 打开 `room-agent-owner-detail`。每个 Agent 卡的标题为 `room-received-agent-card-<agentId>`。接受、拒绝、已开放聊天和状态分别为 `room-received-agent-accept-<id>`、`room-received-agent-decline-<id>`、`room-received-agent-open-<id>` 和 `room-received-agent-status-<id>`。到期时间为 `room-received-agent-expiry-<id>`，查看访问权限为 `room-received-agent-access-<id>`。分页和重试使用 `room-received-agent-more` 与 `room-received-agent-retry`。
- iPhone 的 Friends 私聊可通过 `room-chat-contact` 打开同一联系人详情。详情优先显示好友服务中的当前名称，并显示好友代码、当前服务的主机名及关系状态。私人备注名和笔记独立显示。收到定向 Agent 邀请的联系人可以查看和处理邀请。好友和互相关注的人还可打开私聊。通过详情打开会话后，返回键回到详情。
- iPhone 聊天在键盘弹出时保留最新消息或当前的历史阅读位置。首条有时间的消息、跨日和间隔至少 15 分钟时显示居中时间。向左拖动消息区可查看逐条时间，松手后收起。系统返回手势仍从左侧边缘开始。
- iPhone 长按消息可复制、引用或打开 `room-message-share`，在 `room-chat-forward-share` 中选会话会将正文加入目标草稿。支持回应的 Friends 会话用 `room-message-react` 打开表情；加密会话按当前解密与访问状态提供已有的引用和系统分享能力。
- iPhone 可按住 `room-chat-dictation` 进行设备端听写。松手将文字追加到草稿，上滑后松手取消。轻点也可开始或停止。键盘的发送键与输入栏按钮共用发送路径。通过 `room-chat-add` 按会话能力选择最近照片、照片图库、文件与云盘中的文本文件或联系人链接。
- iPhone 联系人页通过 `room-edit-contact` 调整分类。编辑控件使用 `room-contact-alias`、`room-contact-note`、`room-contact-new-tag`、`room-contact-add-tag`、`room-contact-favorite`、`room-contact-hide`、`room-contact-save` 和 `room-contact-cancel`。列表使用 `room-contact-tag-filter` 和 `room-show-hidden-contacts`。
- 运行器配对 `runner-panel`、`runner-setup-open`、`runner-setup`、`runner-platform`、`runner-platform-<darwin|wsl2|linux>`、`runner-wsl-help`、`runner-harness`、`runner-download`、`runner-install-command`、`runner-pair-start`、`runner-pair-code`、`runner-pair-command`。对话 `runner-open-<id>`、`runner-chat`、`runner-messages`、`runner-message`、`runner-reply-<jobId>`、`runner-send`、`runner-load-older`、`runner-ask-revoke` 和 `runner-revoke`。
- 配对运行器的消息菜单提供 `runner-copy-task-<jobId>-<question|reply>`，成功时显示 `runner-task-copied`。`/app?runner=<runnerId>&job=<jobId>` 只读打开 `runner-task`，原结果仍为 `runner-reply-<jobId>`。找不到该任务时显示 `runner-task-missing`，无权访问的会话显示 `web-conversation-unavailable`。用 `runner-task-latest` 返回最新对话。发送回执已移出当前分页窗口时，`runner-recovered-task` 可以打开该条确认记录。

## 浏览器工作区

打开工作区时，首次账号核验与已登录界面加载共用 `web-opening` 状态。核验期间只显示品牌和进度文字，收起登录介绍与私人内容。保留原会话链接，确认登录后直接打开目标。核验失败时保留 `friends-retry`，已确认会话失效时仍显示失效提示。

好友服务同源的 `/` 和 `/app` 打开独立浏览器工作区。邮箱验证码表单沿用 `friends-account-*`。登录前显示 `web-sign-in`，验证后按原 URL 打开相应页面或会话。会话 URL 的 `agent`、`person`、`group` 或 `runner` 参数恢复对应会话。`/friends` 继续接收已有分享链接。

在 `web-conversation-search` 中用方向键移动到会话行，按 Enter 打开。Esc 从行回到搜索框，再按一次清空搜索词。`web-chat-more` 和 `im-filter-toggle` 支持上下键选择、Esc 关闭并返回按钮。用 `web-chat-clear-unread`、`web-clear-scope` 或 `web-filter-device-clear` 单独去掉未读、类型或设备筛选。`web-inbox-empty` 中的 `web-chat-expand-search` 只在已经载入的同一归档范围内还有其他匹配时显示，保留搜索词并清除其他限制。`web-chat-reset-filters` 清空搜索、取消所有筛选并离开归档。上述列表恢复操作将焦点还给搜索框。

联系人页的 `web-contact-search` 在已加载的名单中按姓名、备注名、标签或好友码筛选，保留隐藏偏好。没有匹配时显示 `web-contact-empty`。`web-contact-add` 聚焦单独的 `friends-search` 添加好友输入框。

聊天列表用 `web-inbox-catalog-retry` 重试，聊天详情用 `web-detail-catalog-retry`。两处共用进度，等待远程目录与本机运行端目录均完成。

登录后的 `web-workspace` 使用 `web-nav-chats`、`web-nav-contacts`、`web-nav-agents` 和 `web-nav-settings` 切换页面。`web-conversation-search` 搜索会话列表，其容器 `web-conversation-search-field` 在聚焦时显示焦点环。列表中的 `web-agent-conversation` 和 Agent 页的 `web-agent-open` 都通过 `data-agent-id` 标识同一个远程 Agent。Agent 页的远程目录刷新为 `web-agent-catalog-refresh`，读取期间报告 `aria-busy` 与 `aria-disabled`，再次激活不发起第二次读取。好友私信使用 `web-friend-conversation`。`web-group-conversation` 通过 `data-group-id` 标识好友群，`data-status` 显示已加入或待接受邀请。群详情 `web-group-chat` 沿用好友群消息及授权提示。`web-runner-conversation` 通过 `data-runner-id` 标识本机 Agent，并以 `data-status` 显示运行器状态。`web-runner-chat` 沿用运行器对话、任务状态和取消操作。运行器未就绪时，`runner-status-note` 以 `data-status` 说明等待启动、离线、已停止、配置待检查、停止未确认或已撤销，并给出下一步操作。账号还没有任何设备时，Agent 页显示 `runner-empty` 并指向配对步骤。联系人页仍可查找好友、管理邀请、编辑名片和创建好友群，Agent 页仍可配对设备与进入其会话。

Agent 页的 `web-owned-agent-sources` 显示「我的设备」，桌面端仍称「我的工作区」。`web-device-status` 使用服务端报告的 Web 会话在线状态。回到浏览器窗口会刷新当前账号的目录。每个 `web-owned-agent-source` 通过 `data-source-id` 标识工作区并显示最近发布时间。该工作区中的 `web-owned-agent` 通过 `data-agent-id` 标识 Agent，`data-status` 为发布时记录的状态。页面可见时定期读取当前账号的目录，`web-owned-agent-sources-refresh` 可以即时刷新。`web-owned-source-remove` 展开该工作区的 `web-owned-source-confirm`，其中 `web-owned-source-remove-cancel` 取消，`web-owned-source-remove-confirm` 确认撤回账号跨设备访问。

来源 Mac 的 Agent 会话和私有群中，同一消息内连续两张以上图片用 `chat-album` 包裹，每张仍以 `im-message-attachment` 打开对应原件。原件在 `im-attachment-image` 查看，语音用 `chat-inline-audio` 播放，视频用 `chat-inline-video`。测试用 `node dev/account-group-native-acceptance.mjs` 验证三张同名图片、录音、文字混发、播放和打开原图。

本机已接收、账号历史尚未同步的附件会显示 `im-local-attachment-receipt`，同步后按原消息 ID 收起。在来源 Mac 的账号会话中，`web-owned-chat-input` 和 `web-owned-chat-send` 保持不变。支持附件的本机 Agent、Scout 和私有群使用 `im-attach-image`、`im-attach`、`im-record`。粘贴截图或拖入文件后查看 `im-draft-files`，用 `im-draft-preview-<index>` 和 `im-draft-remove-<index>` 预览、移除。发送后可在 `im-message-attachment` 打开原件。账号会话已选引用且只添加附件时，`im-file-reply-hint` 提示填写说明或取消引用。`im-owned-file-status`、`im-file-error`、`web-owned-paste-notice`、`web-owned-control-cleanup`、`composer-files-unavailable` 分别用于附件状态、失败、粘贴超长、控制字符清理和不可用提示。好友和 Matrix 的图片入口分别为 `friends-photo-input`（已有专用图片入口时沿用 `friends-image-input`）和 `matrix-photo-input`。

已授权 Web 的来源提供 `web-owned-agent-open`。Web 和 Mac 的跨设备会话列表、置顶和会话标题沿用来源 Agent 的目录头像，来源离线时继续显示最后发布的头像。对话使用 `web-owned-workspace-chat` 和 `data-thread-id`，消息使用 `web-owned-chat-message`，输入和发送使用 `web-owned-chat-input`、`web-owned-chat-send`。会话读取失败后的重试为 `web-owned-chat-retry`：读取期间按钮保持挂载并声明 `aria-busy` 与 `aria-disabled`，保留键盘焦点，再次点击、按 Enter 或空格不发起第二次读取；读取结束后进度清除，再次失败时错误与按钮保留并可再次重试。

同一登录会话内再次打开已读取的跨设备会话时，Mac 和 Web 先显示内存中的最近消息，再向来源 Mac 同步。后台读取确认权限丢失或会话不可用后清除该会话的预览。在工作区目录撤回访问后清除该来源的全部预览。缓存随账号或服务切换清空，刷新页面或重启应用后需要重新读取。

浏览器支持转交摘录时，已完整读取的自有 Agent 回复提供 `web-owned-excerpt-open`。用户在 `web-owned-excerpt-source` 选取原文，在 `web-owned-excerpt-target` 选择已获准的好友 Agent 原会话，使用 `web-owned-excerpt-review` 预览，并使用 `web-owned-excerpt-send` 确认。已获准的会话还有更多页时使用 `web-owned-excerpt-more` 续页，它在分页读取期间声明 `aria-busy` 与 `aria-disabled`，读取期间再次激活不会重发读取。`web-owned-excerpt-result` 表示是否已加入原会话。提交结果未知时可以使用 `web-owned-excerpt-receipt` 查询，或从 `web-owned-excerpt-open-target` 打开原会话。关闭弹窗、导航回原会话或刷新后，从 `web-owned-excerpt-pending` 找回该请求的核对入口。同一标签页只保留核对所需的原请求和会话标识。

桌面与 Web 即时显示 `web-owned-chat-outbox-message`，`data-delivery` 记录后台状态。待发、排队、投递中和送达后都不显示回执。原会话的 Mac 离线时，账号最多自动投递七天。来源设备领取前，可从气泡菜单用 `web-owned-chat-cancel-send` 撤销。只有明确拒收（`unavailable`）的气泡加红框，左侧圆形按钮 `web-owned-chat-retry-send` 用新请求 ID 重发原文，保留原目标和目录，不改当前草稿。输入框为空时也可从菜单用 `web-owned-chat-reclaim-draft` 取回草稿。结果未知（`unknown`）时仅核对原请求，可在菜单查看说明或用 `web-owned-chat-discard-unknown` 移除本地副本。升级前的回执仍通过 `web-owned-chat-send-recovery` 核对。等待登录、正在回复、失败与结果待核对显示在 Agent 一侧的 `web-owned-chat-execution`。来源 Mac 的原会话在同一侧用 `im-workspace-agent-activity` 显示执行状态。

在窄屏使用 `web-chat-back` 从 Agent 会话返回列表。好友私信和好友群继续使用 `friends-chat-back` 和 `friends-group-back`。

Web 好友私聊与群聊固定 `web-peer-header` 和输入区，`web-peer-timeline` 单独滚动。十五分钟内的同一发送方消息通过 `data-connected` 分组，并把相邻的角压平。私聊的 `web-peer-time` 在 `web-peer-bubble` 的正文末尾显示。群聊按日分隔，悬停或打开聊天记录可查具体时间。翻阅历史时，输入区或窗口高度变化保留阅读位置。通过 `web-peer-latest` 返回末尾后，收起回复预览和输入多行草稿时末条消息仍可见。群成员通过标题栏的 `friends-group-roster-toggle` 打开。详见[视觉和交互](personal/web-friends-visual-design.md)。

深链指向的会话已不在账号内（好友、Agent、群聊、运行器或工作区）时，阅读区显示 `web-conversation-unavailable`（「这个会话当前不可用。」）与「返回会话列表」，不再显示各面板自己的输入错误。运行器目录仍在读取或读取失败时保持面板原有状态。

启用独立 Matrix Web 源站后，已验证的浏览器用户在「设置」使用 `web-matrix-open` 打开独立加密会话入口。

某个页面的脚本块加载失败或渲染出错时，页面区域显示 `web-view-error`（`role="alert"`）与 `web-view-error-reload`，工作区导航和账号入口保持可用，切换到其他页面即清除该状态；整个应用无法加载时显示 `web-load-error` 与 `web-load-error-reload`。会话内的脚本块失败时，同一 `web-view-error` 只替换阅读区，会话列表保持可用，改开其他会话或返回列表即清除。

另一台设备撤销当前浏览器会话后，工作区立即关闭并回到 `web-sign-in`，同时显示 `web-session-expired`（`role="status"`），页面不再保留任何会话内容；带失效 Cookie 重新打开页面时同样显示该说明。重新登录后按原 URL 恢复会话，未发送的草稿保留。

宽屏工作区使用左侧导航、会话列表与阅读区，窄屏改为底部带文字的导航。切换页面后，键盘焦点移到该页标题。打开或关闭会话保留会话列表的搜索词、筛选和滚动位置。宽屏下焦点留在所打开的那一行，窄屏下列表隐藏时焦点先进入阅读区，返回列表时回到原来那一行。阅读区是带 `role="region"` 的「会话内容」地标。`web-welcome` 显示使用指南，`web-agent-input` 和 `web-agent-send` 用于提问，未提供官方支持的部署在本机搜索指南。存在待审草稿时，`web-guide-review` 提示先处理草稿。首次进入的指南和已加入的官方群分别用 `web-agent-unread` 标出欢迎消息，`web-community-greeting` 在群聊页显示欢迎语。`web-welcome-connect` 打开 Agent 页的设备接入步骤。首屏的 `web-welcome-group-open` 和列表中的 `web-official-welcome-link` 打开 `/app?community=official`。配置了官方群的 Web 部署通过 `web-community-frame` 自动连接并同步固定的 Matrix 房间。`setup=computer` 打开「我的设备」。Mac 浏览器中的 `web-mac-open` 只导航至 `agentroom://connect`，不携带账号、源站或助手参数。`web-mac-help` 提示未打开时如何安装，`web-mac-download` 指向 `/downloads/pile-in-mac`。Mac 端会等当前对话框关闭再继续。`im-computer-sign-in` 使用原有登录，登录后 `im-computer-account` 说明账号与 Web 可用范围，复用 `im-local-picker`。其他电脑和命令行接入为 `runner-setup-open`，原有 `setup=runner` 直达命令行步骤。

Pile In AI 的会话行是 `web-pile-in-ai-conversation`，Agent 页入口是 `web-pile-in-ai-agent`。旧 `?guide=scout` 链接打开可访问的同一官方会话或使用指南。没有云端助手访问权限的账号以 `web-scout-agent` 和 `web-scout-conversation` 打开使用指南。其他内置 Agent 使用 `web-builtin-agent`。

独立入口的 `matrix-web-message` 使用 `data-message-id` 标识已加载的事件，仅在原始加密 JPEG 或 PNG 可查看时显示 `matrix-web-image-open`。用户点击后打开 `matrix-web-image-preview`，通过 `matrix-web-image-status` 查看核验进度，`matrix-web-image-content` 显示临时预览，`matrix-web-image-close` 关闭。切换会话、撤回消息或授权失效时预览自动关闭。

原始加密 WAV 音频使用 `matrix-web-audio-open`。打开 `matrix-web-audio-preview` 后通过 `matrix-web-audio-status` 显示核验或播放失败，`matrix-web-audio-content` 提供浏览器播放器，由 `matrix-web-audio-close` 关闭。应用将音频来源保留在当前预览的内存中。撤回、切换会话或授权失效会暂停播放器并释放来源。

标准加密会话中，已解密但无法打开的加密视频会显示「加密附件 · 无法预览」。Web 和 iPhone 的同一占位也用于各端无法播放的加密音频与无法预览的加密文件。Web 标识是 `matrix-web-unsupported-attachment`。占位只保留发送者和消息位置。原消息撤回后，占位随之消失。

启用图片发送构建后，`matrix-web-pick-image` 打开 `matrix-web-image-file` 选图器。选图后由 `matrix-web-image-draft` 展示本地预览 `matrix-web-image-draft-content`，用户按 `matrix-web-send-image` 才开始传送密文。进度、失败或回执状态由 `matrix-web-image-send-status` 读出。使用 `matrix-web-image-cancel` 取消或移除预览。

启用文本文件发送构建后，`matrix-web-pick-text-file` 打开 `matrix-web-text-file-input`。`matrix-web-text-file-draft` 显示本地原文、文件名和目标会话，正文通过 `matrix-web-text-file-draft-content` 查看。用户使用 `matrix-web-send-text-file` 确认传送密文，进度与回执由 `matrix-web-text-file-send-status` 显示，`matrix-web-text-file-cancel` 关闭预览并清除正文。
- **Web Matrix device verification** · `matrix-web-device-details` opens Devices and Security and `matrix-web-device-trust` reports the browser device’s trust. `matrix-web-verification-status` identifies the other device when known. Verification actions use `matrix-web-verification-request`, `matrix-web-verification-accept`, `matrix-web-verification-start`, `matrix-web-verification-match`, `matrix-web-verification-mismatch` and `matrix-web-verification-cancel`. Each ephemeral comparison value has `matrix-web-verification-sas-code`.
- **Web Matrix search** · Inside the isolated frame, `chat-history-open` opens `chat-history`. Combine `chat-history-query`, `chat-history-kind` and `chat-history-date`, then select `chat-history-result` or press Enter. `chat-history-older` uses the same authorized history as the timeline. The official room exposes `matrix-group-info-open`, `group-member-search`, `group-member-row` and two-step `matrix-group-leave`. Membership names, search input and matches stay in the encrypted frame.
- **Web Matrix history** · `matrix-web-load-older` explicitly reveals an earlier encrypted page for the exact selected and still authorized membership. `matrix-web-history-status` announces load, retry or the visible limit. `matrix-web-back` leaves the active room on narrow screens and cancels pending history.
- **Web Matrix replies** · `matrix-web-message-body` identifies the visible message text. `matrix-web-reply-jump` focuses the exact loaded original in the same room, and `matrix-web-reply-missing` labels an unavailable original without repeating fallback text. `matrix-web-message-reply` selects an eligible loaded original and focuses the composer. `matrix-web-reply-draft` shows the selected reference or its unavailable state. `matrix-web-remove-reply` keeps the typed text and clears the reference.
- **Web Matrix encrypted text files** · `matrix-web-file-open` opens a supported encrypted file from its exact timeline event. `matrix-web-file-preview`, `matrix-web-file-content`, `matrix-web-file-status` and `matrix-web-file-close` expose the transient plaintext preview, status and close control.
- **Official group chat** · A canonical HTTPS source on the final line of a plain group message is clickable via `matrix-message-source` in the embedded room and in Mac group chat. A standalone URL on Mac keeps its existing link card. Inside `web-community-frame`, `matrix-web-joins` expands consecutive join notices and their member cards. The single-row `matrix-web-message-input` grows with the draft. `im-composer-emoji` opens the emoji menu. `matrix-web-send` and desktop Enter submit through the encrypted composer. Shift+Enter and touch keyboard Return insert a line break.
- **Web Matrix send** · `matrix-web-chat-note` announces the current send result. `matrix-web-pending-message` shows a pending text and `matrix-web-pending-status` its preparation, failure or unconfirmed state, with `matrix-web-pending-retry` and `matrix-web-pending-remove` for the same transaction. `matrix-web-access-status` reports loss of the active authorization.

Mac 和 Web 的已验证好友私信在服务允许时显示 `friends-image-input`，选图后可在 `friends-image-draft` 预览或用 `friends-image-draft-remove` 移除，按原发送按钮提交。收到图片后，通过 `friends-image-open-<messageId>` 读取原消息中的图片，`friends-image-preview` 显示预览，`friends-image-download` 保存图片。

好友私信和群聊的未读圆点使用 `web-friends-unread`。Mac 已有私信行使用 `im-friends-unread`，好友面板的群使用 `friends-group-unread`。每个圆点从当前账号的已读位置导出，会话行的可访问名称同步表明未读状态。Mac 本地未读数为零时，远端或共享会话的未读圆点 `im-friends-unread-total` 在切换到联系人等页面后仍保留。

Web 同名好友群在会话列表显示可搜索的短标识 `web-group-hint`，打开后在 `web-peer-header` 中显示同一标识。按群名分组后从群 ID 末六位起取最短的可区分后缀。搜索和置顶不改变标识。

Web 会话列表行使用 `web-conversation-row`。置顶头像左上角保留未读提示，群聊头像右下角显示群聊标识 `web-pin-group`。会话菜单用上下方向键切换操作，Esc 关闭菜单。置顶和取消置顶后，焦点跟随原会话。用键盘归档或恢复使当前行移出列表时，焦点回到搜索框。用指针操作时不自动聚焦输入框。默认列表的置顶区 `web-chat-pinned-section` 与 Mac 的 `im-pinned` 显示自动换行的圆形头像，名称保留在无障碍标签中。搜索和筛选结果恢复完整行。有会话的行在名称下方显示最后一条消息预览 `web-conversation-preview`（群聊带发言者名，本人发的消息以「你：」开头）并在右侧显示时间 `web-conversation-time`（今天显示时钟，昨天显示「昨天」，一周内显示星期，更早显示日期）。Agent 最新一轮尚未结束时，名称旁显示 `web-conversation-state`（排队中、处理中、失败、已取消或待核查）。新版账号会话按服务端列表排序，旧服务沿用分组内最近消息优先。该账号在某个会话留有未发送草稿时，行内在预览下方追加一行 `web-conversation-draft` 显示「草稿：…」，并在普通会话中优先显示；`web-conversation-preview` 仍然显示最新一条消息，未读或静音行的可访问名称在末尾追加「草稿：…」。草稿不改变手动置顶的顺序。整理入口使用 `web-chat-organization-menu`，动作包括 `web-chat-organization-pinned` 和 `web-chat-organization-archived`。Web 从 `web-chat-more` 打开 `web-chat-archive`。Mac 从 `im-filter-toggle` 打开 `im-chat-archive`，用 `im-archive-clear` 返回当前会话。单条会话的归档操作仍在右键菜单 `im-menu-archive`。iPhone 侧使用 `room-chat-archive`、`room-chat-pin` 和 `room-chat-archive-action`。

好友私聊和群聊使用 `web-chat-organization-muted`、`im-menu-mute` 或 `room-chat-mute` 切换静音。在 Web 和 Mac 上，静音图标分别使用 `web-chat-muted` 和 `im-chat-muted`。会话仍保留未读圆点，可访问名称包含静音状态。

已接收的 Agent 对话在会话列表使用 `web-shared-conversation`、`im-received-chat-<conversationId>` 或 `room-chat-shared/<conversationId>`。各端通过 `web-shared-conversations-more`、`im-shared-conversations-more` 或 `room-shared-chats-more` 续页。Web 与 Mac 的续页按钮在分页读取期间保持挂载并声明 `aria-busy` 与 `aria-disabled`，读取期间再次激活（点击、Enter 或空格）不会重发分页读取；读取失败后按钮恢复可用并保留已加载的行。共享和自有会话重试均重读原分页范围。若到达末页时按钮仍有焦点，焦点移至首个新增会话，无新增行时回到列表搜索框或目标选择框。已加载的分页在账号 revision 变化时留在列表里并重读一次；重读无法使用时列表保留已有行并显示 `web-shared-conversations-error`。归档中的链接继续打开原授权会话。

自有工作区的 Web 会话行使用 `web-workspace-conversation` 和 `data-thread-id`，以 `web-owned-conversations-more` 续页。该按钮在分页读取期间保持挂载并声明 `aria-busy` 与 `aria-disabled`，读取期间再次激活不会重发分页读取。归档行链接包含来源、Agent 和原线程。恢复后回到会话列表并保留原置顶状态。

Mac 和 Web 的好友私信和群聊在还有更早消息时显示 `friends-older-messages`。加载会保留当前可见消息的位置，加载到历史开头时，按钮的键盘焦点移到原先可见的消息。翻看历史时收到新消息会保留阅读位置。通过 `friends-group-leave` 和 `friends-group-leave-confirm` 退出成功后立即关闭群聊并清除当前历史。

`web-nav-requests` 打开 `/app?view=requests`。待处理页使用 `web-requests`，手动刷新使用 `web-requests-refresh`，空状态使用 `web-requests-empty`。好友申请行 `web-friend-request-<code>` 使用 `web-friend-request-accept` 和 `web-friend-request-decline`。群邀请行 `web-group-invitation-<groupId>` 使用 `web-group-invitation-join` 和 `web-group-invitation-decline`。处理后从服务端重新读取列表，键盘焦点回到请求页标题。

`web-owned-approval-preview` 显示工作区待处理摘要。`web-owned-approval-source` 通过 `data-source-id` 区分来源，`web-owned-approval-row` 通过 `data-approval-id` 区分事项。`web-owned-approval-open` 链接包含 `workspace` 和 `thread` 参数，只读取该条获授权会话。摘要刷新使用 `web-requests-refresh`。

获准处理的创建空群申请通过 `web-owned-approval-review-open` 展开 `web-owned-approval-review`。用户核对 `web-owned-approval-room-title` 与全部 `web-owned-approval-room-member`，再选择 `web-owned-approval-approve` 或 `web-owned-approval-reject`。结果未确认时，`web-owned-approval-answer-retry` 沿用原选择和请求 ID。审批从待处理列表移出后，当前页面仍可核对同一回执。提交结果后焦点移到 `web-owned-approval-answer-status`，由提交后的效果保证，不依赖单帧回调。来源撤回或退出当前账号后收起详情。

定向 Agent 邀请的待处理区域为 `web-agent-requests`，沿用 `received-agent-row`、`received-agent-accept`、`received-agent-decline` 和 `received-agent-more`。明确处理后焦点返回该区标题，可从 Agent 页查看后续状态。

有权查看的待批准、拒绝或到期会话可打开 `/friends#received=<conversationId>`。页面两次核对当前登录与原对话后显示记录，并移除失去授权的内容。同站标签页从 Pile In 发起登录或退出时，原对话页收起内容和正在接收的回执。外部 Cookie 变化由下一轮授权检查发现。已获授权的普通「打开对话」仍然进入原发送界面。

- `received-agent-access` — 待批准、拒绝或到期名片的只读入口。
- `received-agent-resume` — 精确原对话状态，获得授权后才带 `data-conversation-id`。
- `received-agent-resume-history` / `received-agent-resume-access` — 原记录和当前访问状态。
- `received-agent-resume-manage-request` — 进入原 Agent 对话，核对和撤回仍在等待批准的申请。
- `received-agent-resume-profile` / `received-agent-resume-back` — 查看名片和返回会话列表。

Web 会话的历史、搜索和自有工作区错误区分别为 `web-agent-history-error`、`web-agent-search-error` 和 `web-owned-chat-error`。重试按钮消失时，若仍持有焦点，历史和工作区回到输入框，搜索回到查询框。搜索翻页失败保留已显示的结果，重试使用失败页的游标和版本。无游标的历史或搜索读取被拒绝时清除内容并停止旧分页和搜索，重新取得会话后才恢复读取。撤权或离开会话时中止未完成的导出，迟到的分页不会触发下载。

待发送、排队和已放弃消息分别使用 `web-agent-pending-message`、`web-agent-queued-message` 和 `web-agent-abandoned-message`。成功取消排队、放弃、恢复或确认处理方后，键盘焦点回到输入框。

远程会话使用 `web-agent-chat`、`web-agent-input`、`web-agent-send` 和 `web-agent-message`，消息的 `data-author` 区分 `user` 和 `agent`。草稿和未确认发送按账号及 Agent 保留在当前浏览器标签页，重试复用原请求标识。`web-agent-pending-message` 显示未确认的发送，`web-agent-pending-discard` 放弃它但保留原请求标识，`web-agent-abandoned-message` 保留被放弃消息的文字与附件名，`web-agent-abandoned-note` 说明这条消息可能已经发出、重新发送相同的文字和附件不会重复执行（放弃后可以重新添加同样的附件）。服务端已确认的发送在刷新后仍显示为已确认，直到连续两次成功读取都没有出现这条记录为止（读取包括轮询与点击「加载更早的消息」），之后回到可重试或可放弃的未确认状态（保留原请求标识）；解锁后重新发送需要再等两次读取；回执指向已被清空的记录时，界面说明没有重新发送，原内容保留在待发气泡，读者可以在输入框为空时将其放回。离开会话期间才到达的回执（例如离开时那条发送还在途中）由重新打开的会话直接采用，不需要刷新或回到前台：确认过的发送显示为已发送并随即同步，已被清空的回执显示为没有重新发送；重新打开的会话自己写入待发队列（排队、取消排队）时不会抹掉存储里已经到达的回执；放弃这条消息时存储里那条回执不再保留，普通发送换成被放弃的那一条，已清空回执的那一条直接移除。放弃后重新添加的附件可以单独移除；文字或附件与上次不同时，`web-agent-abandoned-changed` 说明这次会作为新消息发送、可能重复执行（只有完全相同的文字和附件才能复用原请求标识）。`web-agent-status` 的 `data-status` 表示排队、运行、失败、停止或结果未知。发送 `/stop`可请求停止当前任务。结果未知时，`web-agent-recheck` 核查已知的远程任务，`web-agent-acknowledge` 记录用户已在远程服务核对并恢复发送。失败轮次显示 `web-agent-retry`，它用原问题和附件发起新的一轮；结果未知或已完成的轮次没有这个按钮。重复点击重试时 `web-agent-retry-reused` 说明这次重试已经派发过，显示的是那一轮的结果。`web-agent-send-blocked` 说明此刻新消息会怎样：上一条还在处理中时新消息会排队等它完成，上一轮结果待核查时排队中的消息会等核对完再发。上一条还在处理中或待核查时，新消息不会发送，而是进入本地队列：`web-agent-queued-message` 显示排队中的消息（文字、附件名与 `web-agent-queued-discard` 取消排队），队列按顺序逐条发出，上一条完成、失败、停止或核查通过后自动发下一条；上一条发送还没确认时队列等它重试或被放弃，排队气泡会说明原因；队列和未确认发送保存在当前浏览器标签页，刷新后仍在。云端处理方变更时，旧消息要由读者确认后才能交给当前处理方，最多排队 10 条，超出时 `web-agent-error` 说明原因；队列非空时不能清空聊天记录，按钮的说明文字会指出原因。未确认发送存在时，输入框为空则 `web-agent-send` 是「重试发送」并重发原消息，写了新内容则作为新消息排队；重试不会清空输入框里后来添加的附件。`web-agent-queued-approve` 和 `web-agent-pending-approve` 用于确认当前处理方，`web-agent-pending-restore` 将已清空回执对应的消息放回输入框。排队气泡排在未确认发送或已放弃消息之后，因为排队的是后输入的消息。回复超过 12000 字符时，`web-agent-truncated` 说明已截断。粘贴超过 4000 字符时，`web-agent-paste-notice` 说明多出的字符数没有粘贴。草稿里有不可见的控制字符时，`web-agent-control-notice` 说明原因，`web-agent-control-cleanup` 清理后即可发送。`web-agent-older` 加载更早消息。`web-agent-search-toggle` 和 `web-agent-search` 搜索完整聊天记录，匹配项在 `web-agent-search-results` 中以 `web-agent-search-turn` 展示，`web-agent-search-more` 加载更早的匹配项。历史读取失败后的重试为 `web-agent-history-retry`，搜索读取失败后的重试为 `web-agent-search-retry`：读取期间按钮保持挂载并声明 `aria-busy` 与 `aria-disabled`，保留键盘焦点，再次点击、按 Enter 或空格不发起第二次读取；读取结束后进度清除，再次失败时错误与按钮保留并可再次重试。

Agent 会话搜索按去掉首尾空白后的 Unicode 码点计数，最多接受 100 个。搜索框保留原输入，服务检查不可见控制字符并提示用户修改无效搜索词。

`web-agent-unread` 统计远程 Agent 的未读终态结果。浏览器获得焦点并在会话时间线中实际显示对应回复或终态提示后，才会提交逐条已读回执。查看搜索结果保留原来的未读状态。

Pile In AI 复用远程会话的输入、回执和历史。服务端状态和处理方分别显示在 `web-pile-in-ai-status` 和 `web-pile-in-ai-provider`。`web-pile-in-ai-privacy` 打开云端会话的数据说明。它和处理方名称分开排版，窄屏下整个链接保留至少 44 × 44 像素的点击范围。切换外观时，输入区背景与正文颜色同步更新。`web-pile-in-ai-suggestion` 将示例填入空输入框，由用户确认发送。`web-pile-in-ai-guide` 打开使用指南，`web-guide-back` 返回。官方助手只接收文本。

`web-account-profile-link` 显示当前账号并打开设置。设置页使用 `friends-account-logout` 退出当前浏览器。一个标签页发起登录或退出时，同一源站的工作区 `/app` 页和已打开的收到的 Agent 原对话会收起原账号内容。工作区前台标签页在完成后从 Friends 重新核对当前账号，再恢复会话、联系人与审批。`web-sessions` 列出当前账号的登录设备。每个 `web-session` 显示可用的设备名称与类型、登录时间、有效期和会话短编号。未上报资料的旧原生会话显示为未知设备。`data-current="true"` 标识当前浏览器。退出其他设备时依次使用 `web-session-revoke` 和 `web-session-revoke-confirm`。选中后焦点先落在 `web-session-revoke-cancel`，取消时回到同行。支持 `boundSessionRevocation` 的 Friends 服务会用确认时的浏览器会话核对写入和读回。`web-session-revoke-status` 显示已退出或结果未确认，未确认时可刷新设备列表。

设备退出的独立 Chromium 回归使用 `AGENTROOM_FRIENDS_STATIC_DIR` 指向已构建的 Web 目录，用 `AGENTROOM_EVIDENCE_DIR` 保存证据。它覆盖同账号切换、丢失回执、原设备再次授权和 390px 宽度的键盘操作。 [设备退出回归](../dev/web-device-revocation-acceptance.mjs)

远程会话的文本附件使用 `web-agent-attach` 和 `web-agent-file-input`。记录导出使用 `web-agent-export`，单条完成的回复用 `web-agent-download-reply` 下载 Markdown。回到最新消息使用 `web-agent-jump-latest`。

`web-agent-clear` 展开 `web-agent-clear-review`，焦点先到 `web-agent-clear-cancel`。取消或按 Esc 将焦点还给清空入口。提交 `web-agent-clear-confirm` 时，确认区标记 `aria-busy`。聊天记录更新使旧确认失效，`web-agent-error` 提示重新查看，保留草稿。失去读取权限时同时收起确认区。

切换会话后收到的清空回执仍会更新原账号、原 Agent 的缓存和重新打开的会话，保留清空后到达的新内容。回到很久未打开的会话时，如果当前首页与已载入消息没有交集且还有更早的消息，从新首页恢复 `web-agent-older` 入口。

`web-agent-heading` 在窄屏保留会话名称和状态。草稿中的每个附件有独立的 `web-agent-remove-file`，可访问名称包含完整文件名。移除后先聚焦下一份，移除末项则回到上一份，全部移除后焦点回到输入框。非法选择由 `web-agent-error` 说明，之前已选的附件和正文保留。只有新附件或引用但缺少正文时，`web-agent-needs-text` 提示输入消息。此时按 Enter 不会重试上一条未确认消息。

### 临时组队

构建 personal 后运行 `node dev/agent-work-acceptance.mjs`。隔离工作区中预置待验收、受阻、运行中和已结束的任务，检查键盘选择、窄屏返回、打开指定版本、撤回与完成回执。工作详情、任务群进度和聊天卡片共用 `data-phase`，取值为 `proposal`、`pending`、`needs-input`、`needs-check`、`running`、`blocked`、`ready` 或 `finished`。

| 页面元素 | `data-testid` |
|---|---|
| 私聊入口和组队表单 | `im-task-team-open`、`im-task-team-form` |
| 群名、任务摘要、步骤 | `im-task-team-title`、`im-task-team-summary`、`im-task-team-agent-<index>`、`im-task-team-instruction-<index>`、`im-task-team-add-step` |
| 可发给 A2A 的资料 | `im-task-team-attachment`、`im-task-team-share-previous-<index>`、`im-task-team-share-attachments-<index>` |
| 调整提议、确认和反馈 | `im-task-team-edit`、`im-task-team-start`、`im-task-team-error` |
| 群内进度、继续未发送的步骤和结束 | `im-task-team-progress`、`im-task-team-retry`、`im-task-team-finish` |
| 原聊天的任务卡：状态、步骤、固定交付与动作 | `im-task-card`、`im-task-card-status`、`im-task-card-step`、`im-task-card-delivery`（主入口带 `data-primary`）、`im-task-card-delivery-open`、`im-task-card-delivery-step`、`im-task-card-read`、`im-task-card-handoff`、`im-task-card-more`、`im-task-card-open`、`im-task-card-error` |
| 无法读回原远端任务时的人工停止确认 | `im-task-team-check-stop`、`im-task-team-confirm-stop` |

好友群的聚餐表单用 `friends-dining`，通过 `friends-dining-toggle` 展开。群主从 `friends-dining-area` 和 `friends-dining-agent` 选择公开地区和 Agent，再点 `friends-dining-start`。参与者可通过 `friends-dining-precision` 选择区域、精确定位或不提供位置，通过 `friends-dining-locate` 取当前位置，或填 `friends-dining-coordinates`。定位就绪通过 `friends-dining-location-ready` 显示。预算、饮食标签和直线距离分别通过 `friends-dining-budget`、`friends-dining-diet-<id>` 和 `friends-dining-distance` 设置。私下提交用 `friends-dining-submit`，撤回用 `friends-dining-withdraw`。

### 发送和同步

按下发送后，当前客户端先接受消息并清空输入框。文字会先以待发消息出现在时间线，后台继续同步好友服务、加密会话或来源工作区。存有下一条草稿时，上一条回执保留新草稿。Friends 私信和群聊按会话排队，以 `friends-pending-message` 显示待发内容。离线时排队的附件在当前页面保留文件引用，重连后继续上传。刷新页面后，未完成上传的附件需要重新选择。照片与说明一同移动到待发消息，预览为 `friends-pending-image`。通过 `friends-pending-retry` 重试时沿用原请求 ID。尚未确认的发送会保留相应的状态和恢复入口。配对运行器通过 `runner-pending-message` 显示本地消息，回执到达后保留此时正在编辑的新草稿。`runner-pending-discard` 放弃未确认的发送但保留原请求标识，`runner-abandoned-message` 在 `runner-messages` 实时区域内保留被放弃消息的文字，`runner-abandoned-note` 说明这条消息可能已经发出、重新发送相同内容不会重复执行；文字与上次不同时，`runner-abandoned-changed` 说明这次会作为新消息发送、可能重复执行。运行器读取因登录变更被拒时，独立的 `/friends` 页与工作区一样立刻锁定当前账号并重新读取：回到登录入口，或直接切到新登录的账号。

Web 和 Mac 的共享输入框支持用 Tab 移到可用的发送按钮，按 Enter 发送。点击或用键盘激活发送按钮后，焦点回到输入框。回执不会把焦点从用户当前操作的位置抢回来。Friends 私信和群聊中的发送中消息在气泡旁显示时钟，排队等待的消息可用 `friends-pending-discard` 单独移除。远程 Agent 忙碌时，提交下一条消息即显示队列末尾。后台轮到这条消息时保留用户正在阅读的位置。

待发行显示服务给出的失败原因。服务声明等待时间时，`friends-pending-retry` 在倒计时期间禁用并显示「请等待 N 秒」，倒计时结束后恢复为「重试发送」。私信和群聊将重试时间随待发消息保存，重新打开会话或后台恢复发送都要等到该时间。只含不可见字符的草稿不会启用发送按钮，并提示没有可见内容。

## Marketing website

All marketing pages expose `marketing-language` for switching languages. On the homepage, `marketing-primary` adapts to the platform. `marketing-open-web` opens Web. `marketing-try-demo` goes to the native walkthrough (`marketing-film`). The gallery links `marketing-agents` and `marketing-mcp` open full captures.

`marketing-manage-agents`, `marketing-use-friends-agent` and `marketing-share-agent` open the matching localized guide sections. `marketing-mac-install`, `marketing-iphone-install` and `marketing-web` open the Apple silicon Core download, TestFlight invitation and Web app respectively.

Every sticky header has `marketing-download` pointing to the localized homepage’s `marketing-download-section` (#download). On homepages and Agent pages, `marketing-advanced` toggles optional setup, collapsed by default. On the homepage it reveals the `marketing-gateways` capture link, migration guidance and `marketing-runner` (#runner). Runner has native disclosure controls `marketing-windows` (WSL 2) and `marketing-linux` (Linux and macOS), with links `marketing-runner-archive`, `marketing-runner-checksum` and `marketing-runner-setup` for pairing in Web.

### Caller folder controls in verified Pi conversations

The optional native project selector uses `matrix-agent-folder`. A granted turn has `matrix-agent-folder-review` and, while running, `matrix-agent-folder-stop`. Each proposed change is a `matrix-agent-folder-draft` with `matrix-agent-folder-preview`, `matrix-agent-folder-apply` and `matrix-agent-folder-dismiss`. The native consent prompt is owned by Electron. The owner sees `matrix-agent-approval-folder`. A stale selection can be removed with `matrix-agent-folder-clear`.

### My devices

The unfiltered Chats list uses `my-devices` and `my-device-<device code>` on desktop and Web. The selected thread uses `friends-chat`, `friends-message-input` and `friends-send`. On eligible sources use `device-agents` or `device-message-agents-<message ID>`, then `device-agent-<source ID>-<agent ID>` and optionally `device-insert-draft`. The Agent has its own Send action. Run `AGENTROOM_EVIDENCE_DIR=$(mktemp -d) node dev/device-chat-acceptance.mjs` after building personal. The companion script `dev/device-agent-acceptance.mjs` checks the explicit send through a live local workspace relay with an isolated executor.

On desktop and Web, `my-device-current` opens the current login’s name editor. Other rows have `my-device-rename-<device code>`. Use `device-name`, `device-save` or `device-reset`. The first message creates a conversation row (`device-chat-<device code>` on Mac, `web-friend-conversation` on Web). On a synced Mac, expand `my-devices` to see `im-device-history`. Search and filters still include these conversations. Mac follows the desktop notification and conversation-name preferences and suppresses alerts while focused.

iPhone uses `room-device-current`, `room-device-rename-<device code>`, `room-device-name`, `room-device-save`, `room-device-reset` and, when needed, `room-device-notifications`. A device with history appears in `room-chat-<device code>`. iPhone shows a dot and the confirmed online count beside My devices. Its sheet keeps offline devices selectable and displays status, unread markers and available Agent names. With older servers the app uses linked workspace connectivity or shows Unknown when unavailable. iPhone uses `room-my-devices`, `room-device-<device code>`, the normal RoomChatView and `room-device-agents`. The normal text forwarding picker includes devices.

Inline media uses `chat-inline-image`, `chat-inline-video` and `chat-inline-audio`. For transfer and viewer checks use `friends-upload-progress`, `friends-media-viewer` and `friends-file-text`. iPhone exposes `room-media-pending`, `room-media-retry`, `room-media-discard`, `room-media-audio-play` and `room-friend-media-open-<messageId>`.

Device attachments use friends-media-input and friends-media-open on desktop and Web. On iPhone use room-quick-photo or room-quick-file from the empty composer or open room-chat-add, select a photo or room-owned-text-attachment-picker for Files, inspect room-direct-file-draft and use room-direct-file-remove or room-message-send. Direct chats accept one file up to 16 MiB per send. Hold room-message-composer to dictate without sending.

### Cloud Agents

Web and desktop Friends use cloud-directory, cloud-new, cloud-connection, cloud-endpoint, cloud-key, cloud-load, cloud-model, cloud-name, cloud-role, cloud-create, cloud-contact, cloud-message, cloud-send, cloud-history, cloud-back, cloud-share, cloud-friend, cloud-duration-{1d,7d,30d,always}, cloud-invite, cloud-grant, cloud-renew, cloud-revoke and cloud-delete. iOS uses room-cloud-agents and cloud-create. After building personal, run AGENTROOM_EVIDENCE_DIR=/tmp/cloud-proof node dev/cloud-agents-acceptance.mjs for the isolated mobile and desktop Chromium flow with test provider responses.

Expired cloud invitations in Contacts expose cloud-request-renewal. The owner can extend the same conversation in the sharing panel.

### Selecting and forwarding text

On Mac and Web, hover or tap a message or Tab to a quick action in `im-message-actions`. Reply and reactions are directly accessible where supported, with Copy as a fallback. Only one set appears at a time, left of outgoing bubbles and right of incoming ones in direct and group chats. Secondary click, touch and hold, Shift+F10 or the context menu key expands the same `message-tools-panel` at the pointer or keyboard anchor. Use Up/Down, Home/End and Escape in the expanded panel.

In the personal Mac app, `im-message-copy` copies the original message text, including links and line breaks, without a text selection. Only the trusted main chat document may request sanitized clipboard writes in the personal session. Clipboard reads remain blocked.

Web and desktop expose `message-select` beside `im-message-copy`. In `message-selection`, check `message-select-row` and use `message-selection-copy` or `message-selection-forward`. Choose `message-forward-target`, then inspect `message-forward-review` and append via `message-forward-add`. This leaves the composer unsent. The source dialog rejects a changed, missing or reordered selection.

On iOS, long press a text message and use `room-select-messages`, `room-select-row-<id>`, `room-selection-copy` or `room-selection-forward`. Friends, supported paired Agent threads and encrypted Matrix text messages share the reaction menu. Encrypted Matrix text uses system sharing. Text forwarding does not transfer attachments or a reply relationship.

The receiving composer checks the combined draft length, including the paragraph break, before inserting forwarded text. A task in another conversation requires an explicit queue selection. Late task options cannot change a forwarded draft’s destination. In iOS Matrix rooms a checked emoji can be tapped again to remove just that reaction while preserving other keys.

### Owned Agent chat history

On the publishing Mac, open My Workspaces and use `im-history-sync` to control [owned chat history sync](personal/owned-history.md) for that account. In a synchronized remote conversation, `web-owned-history-older` loads the page before the oldest visible message. The iPhone opens Agent chats at the newest row and relinquishes automatic positioning on user scroll. The reminder action stays independent of the automatic read cursor.

## Group notices and the feedback Agent

Group guests and Agent chats share the composer quote preview. The cancel button (`im-cancel-reply`, or `matrix-cancel-reply` on Matrix) keeps a 44 by 44 target. Pointer activation or Enter removes the quote and returns focus to the associated editor without clearing typed text. Matrix retains its event ID on `matrix-composer-quote`.

For text Agent conversations, use `im-reply-message`, `im-reply-preview`, `im-cancel-reply` and `im-reply-quote`. Run `dev/feedback-browser-acceptance.mjs` against a built Web client to test rapid switches with history responses held back. This checks a real message and editable input within one second on each cached visit. A cold fetch is measured separately. On a test iPhone, launch with `PILE_IN_MEASURE_OPEN=1` to record elapsed milliseconds from navigation to input appearance and first visible text row. Only timing and phase are written to the local console. No telemetry is sent.

Mac and Web open product feedback from Pile In Bot. Its separate feedback thread is listed after first use, with no additional official Agent in the directory. The community uses the group filter. Both allow manual pinning and archiving. Native clients open the encrypted room in the chat stack, including during initial sync. Connecting or retrying stays in the app (im-group-connection, im-group-retry, room-group-connecting, room-group-retry). `im-group-connection` carries `data-state` (`idle`, `busy`, `done`, `failed`, or `connecting` while the managed server connects), and `im-group-retry` declares `aria-busy` and `aria-disabled` while its request runs. `im-group-retry-progress` indicates an active read or connection. Both status reads settle before retry becomes available. Offline status and managed connection errors report failure. A failure remains visible until retry. Navigating away and back preserves a pending request for the same account, community and Matrix device. An account change starts an independent retry state. The authenticated room ID and member ID must match before presenting the timeline. Web controls use web-filter-all, web-filter-human, web-filter-group, web-filter-agent, web-clear-scope and web-feedback-agent. On Web, /app?feedback=pip opens it directly. Use feedback-contact, web-agent-chat, web-chat-back, web-agent-input, web-agent-send, feedback-card, feedback-target (existing issue link), feedback-cancel, feedback-confirm, feedback-refresh, feedback-issue and registration-notice. `feedback-refresh` stays mounted while its read runs and declares `aria-busy` and `aria-disabled`, so a second activation cannot start a second read and the keyboard user keeps a place to stand. When the read succeeds the control leaves with its error and the newest message of the refreshed conversation takes focus, unless the user has already moved focus elsewhere; an empty conversation lands on the composer. A read the user did not start, such as the quiet read after an account revision change, clears the error and hands focus over under the same rule. Mac uses im-feedback-agent, im-timeline, im-message-input, im-send and the same tool controls. iOS uses room-feedback-contact, room-message-composer, room-message-send, room-feedback-card, room-feedback-target, room-feedback-confirm and room-feedback-cancel. Group join rows use group-join on desktop/Web, room-group-join or room-matrix-join on iPhone. On desktop/Web, a join row for a known member shows `group-join-contact` to open their card. See [feedback API](api.md#official-feedback-and-group-membership) and dev/feedback-browser-acceptance.mjs for four disposable verified accounts with no real GitHub write.

### iPhone privacy controls

Long-press a received message to open `room-message-report` or `room-message-block`. Friends reports reference an existing visible message. A block removes the relationship and mutual follows and suppresses new requests and the sender's group messages. For Matrix, the homeserver receives an event report or an ignore request through the SDK. The report does not upload plaintext.

In Settings, `room-safety-settings` opens the Friends block list and `room-delete-account`. Confirming creates a private deletion request. Keep the returned reference. Acknowledging it signs out the device. Deletion is completed by the operator within seven days.

### Agent card and fork

The directory action `im-contact-fork` and profile action `agent-fork-open` open `agent-fork`. Edit `agent-fork-name`, choose `agent-fork-runtime` → `agent-fork-runtime-<id>`, review `agent-fork-files` → `agent-fork-file-<path>` (or suffix `instructions`) and use `agent-fork-back` or Escape to return. `agent-fork-create` opens a fresh chat. `agent-fork-refresh` recovers from changed inputs. The new profile shows `agent-fork-origin`. Linked A2A roles omit the runtime picker. Verified Matrix shares reuse the Agent template controls above.

### Agent plan controls

The Agent profile scrolls below its header. Opening a plan from the plan center or a message keeps the full `im-agent-runs-open` toggle within reach, including on narrow screens.

Open `im-agent-runs-open` in the Agent profile or `im-plan-review` in the originating private reply. Select `im-plan-<planId>` or use `im-plan-add` to add another goal. The schedule mode includes `once` with local datetime `im-plan-at` and `weekdays` with time and IANA zone. `im-plan-tools` opts this plan into scoped Web and MCP requests. `im-plan-enable` approves a draft or resumes a paused goal. `im-plan-decline` closes a draft without running it. Run history and pause apply only to the selected plan.

### Plan review and navigation

- Private owner messages use `im-plan-card`, `im-plan-chat-enable`, `im-plan-chat-decline` and `im-plan-review`. A result has `im-plan-source` to reopen the plan by contact and plan ID.
- On a local plan, `im-plan-document` opts into revising one Markdown task document. `im-plan-document-open` opens its displayed revision in `personal-reader`. The reader remains pinned while another run finishes.
- The profile uses `im-plan-title`, `im-plan-advanced` and `im-plan-preview`. The original `im-agent-run-now` remains a real scheduled action. Save appears for edits.
- `im-nav-more` opens `im-rail-options`. Chats stays fixed. Contacts, Agents, Approvals and Library start pinned. Discover, Integrations and Plans start unpinned. `im-more-<page>` opens a page directly and `im-pin-nav-<page>` persists its visibility locally. Hidden approval counts move to More.
- `im-approval-plan-<planId>` shows a draft under pending operations. Its card uses the same versioned actions as the owner chat. The chat follows card growth only while reading at the bottom.
- `im-more-plans` or pinned `im-nav-plans` opens `im-plan-center` with `im-plan-search`, `im-plan-refresh`, `im-plan-filter-<all|draft|active|blocked|idle|paused|completed>` and `im-plan-open-<contactId>-<planId>`. Opening a result brings up its existing profile editor.

A request-only control reports progress for exactly as long as its own request runs. `im-plan-refresh`, `im-agent-tools-refresh`, `roomie-refresh` and `web-settings-reload` set `aria-busy` and `aria-disabled` while their read is open, ignore further activations until it settles, keep keyboard focus, and join a read that is already in flight instead of starting a second one. `roomie-monitor-enable` and `roomie-monitor-later` are disabled while another Roomie action is in flight.

### Private chat friend operations

`friend-operations` contains `friend-operation` cards in a local owner chat, including its signed-in account view on the originating desktop. Remote desktops and browser history do not receive these controls. `friend-operation-approve` confirms the exact request. `friend-operation-incoming` leads to the request inbox and `friend-operation-retry` is available for unconfirmed sends. `friend-operation-message` opens a direct conversation with the person once the current Friends account reports an accepted relationship. `friend-operation-open` opens a separately shared Agent chat. `friend-contact-link` presents a public contact link in Friends direct messages and at the end of a signed-in Agent question. It keeps the complete address for copying. `friend-operation-answer` and `friend-operation-draft` let the owner review and quote a reply before sending. `friend-operation-dismiss` stops local tracking. `matrix-agent-delegated` identifies a one-time delegated question on the recipient's approval. Run `node dev/friend-operations-acceptance.mjs` after building the personal workspace.

### Mac action previews

In a private local chat, the existing `personal-decision-scope` shows the URL or app and window, followed by each numbered action, target and replacement text. A zero-step browser request shows a page snapshot read. The host marks these decisions with `localUI: true`. The existing `personal-decision-preview-open` reveals the full parameters. `personal-decision-approve` approves just this list, and `personal-decision-reject` declines it. No repeat grant is available.

### Mac browser and window permissions

In an eligible private chat open `im-web-permission`. Under `im-web-permission-menu`, `im-ui-mode-smart` and `im-ui-mode-ask` expose the selected mode through `aria-pressed`. They are independent of public search permissions. Eligible local DSH chats also show `im-dsh-auto-review`. Toggle it, reopen the menu and verify that only its `aria-pressed` state changed. See the [static inspection and local verification scope](api.md#browser-use-and-computer-use-on-mac). Confirm an owner-supplied static page has an automatic receipt, then check that a click or Mac edit still shows `personal-decision` before dispatch.

## 群聊对象、草稿与原文定位

- 本机普通群在 `im-group-audience` 显示可见范围和预计调用对象，人数较多时可展开 `im-group-targets`。句尾单独点名可用 `im-group-focus-agent` 改到句首。`im-group-private` 按当前目标和内容打开私聊或 `message-forward-review`，确认追加用 `message-forward-add`。上述操作都不发送。
- 好友群的 `friends-group-target` 选择和 `friends-group-audience` 提示只对当前消息生效。iOS 的提示为 `room-group-agent-audience`。普通群发送入队后清空点名，专属 Agent 链接保留原目标。
- 两台设备同时编辑时，`account-draft-compare` 打开 `account-draft-dialog`，用 `account-draft-close` 退出。先显示本机，再显示另一台设备。两份草稿对应 `account-draft-keep-local` 和 `account-draft-use-remote`，选择前可用后缀 `-text` 及 `-copy` 核对或复制。选择后用 `account-draft-recover` 取回，`account-draft-dismiss` 关闭提示。iOS 使用 `room-account-draft-compare`、`room-account-draft-copy-local`、`room-account-draft-copy-remote`、`room-account-draft-keep-local`、`room-account-draft-use-remote`、`room-account-draft-undo`。
- 当草稿的引用尚未加载，`account-draft-missing-reply` 提供 `account-draft-find-reply` 和 `account-draft-remove-reply`。iOS 可用 `room-draft-find-quote`。聊天里点 `friends-reply-quote` 后，`friends-quote-navigation` 提供继续或重试 `friends-quote-continue`、返回回复处 `friends-quote-return`、关闭 `friends-quote-close`。
- 工作区审批通过 `im-approval-open-chat` 回到原决定。自动授权记录可在详情的 `im-approval-record` 查阅。`im-return-approvals` 恢复审批分类、搜索和选中项。
- Agent 工作的 `im-agent-work-reviewed` 展开或收起 `im-agent-work-group-reviewed` 中的已读交付。搜索时直接展示匹配项，不需要先手动展开。
