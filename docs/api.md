# Pile In API contracts

The Friends service accepts public `GET` and `HEAD /downloads/pile-in-mac` without query parameters. It redirects to the first published Pile In Core macOS arm64 update ZIP in the GitHub releases feed, including prereleases. Lookups are shared for five minutes. If GitHub is unreachable it uses the last known link or the official releases page. The separate invitation-page download setting remains unchanged.

## Account conversations

With `executionFailureProtocol: 1` the publisher can include an allowlisted `failureCode` on failed user messages before computing the history hash. The relay never accepts raw process errors as this field. For Scout, `owned-workspace-submit` supports `retry-delivered` with the logical message and run IDs. The service resolves the original executor and local message, then returns account history through `owned-workspace-result`. The desktop can retry a matching local receipt via `local-scout-retry` with the current account, original outgoing client ID, failed run ID and a new idempotency key.

With `accountIMProtocol: 1`, an authorized publisher can add `accountKind` (scout, agent, group, pair or human) to a versioned mobile source thread. Group entries also carry `avatarMembers`: the ordered, de-duplicated member codes (including `self`, at most nine) used by every client to render the shared group portrait. A catalog response with `groupRosterVersion: 1` additionally accepts `groupMembers` on that owner's group entries. Each row contains only `id`, `name` and `kind` (human or agent). Send the complete list only when available. The first nine IDs must match the portrait. The server rejects extra fields, repeats and non-group submissions. Older sources can omit the roster. With the same capability the publisher may attach a groupAuthor (id, name, kind) to a synced group reply. The wire text retains its name prefix for older readers. New readers use the explicit author to display a byline, even when names collide. Group, pair and local contact entries provide a membership digest in `audience`. The execution worker checks it again inside the delivery transaction. Use `owned-history-read` and `owned-workspace-send-enqueue` with the indexed source, agent and thread. Scout uses `pile-in-account`, `pile-in-scout` and `scout`. A user row marked `queued` confirms server acceptance only: a client keeps its local send receipt until the source commits the matching `outgoingClientId` row (or delivery reports `delivered`), while queued, `failed` and `needs-check` echoes keep the pending state and retry controls. Delivery of `unavailable` or `canceled` rotates the request id before Retry so the server does not treat it as terminal, while `unknown` and a `delivered` result without a message id keep the id and hide Retry until the source is checked. When a source rejects, expires or cannot claim a queued send, the same transaction updates that row and advances the owner's account revision so revision watchers refresh the thread. See [account conversations](personal/account-im.md) for scope and migration.

## 本地优先缓存与账号同步

桌面和 Web 渲染器通过固定的 `/api/local-first/*` 接口读取本机 SQLite 中的账号快照、待同步意图、草稿、设备缓存和最近会话历史。`GET /api/local-first/state` 返回 `{identity?:{origin,actorCode}, account, device:{ui,cache}}`；`account` 字段包含 `{scope,origin,actorCode,serviceId,revision,updatedAt,state,overlay,ui,intents,drafts}`。除 `GET /api/local-first/state`、`POST /api/local-first/ui`（`accountScoped:false`）和 `POST /api/local-first/cache` 外，请求必须携带当前 `friends.session` 的 `origin` 与 `actorCode`：未登录返回 401 `friend_login_required`，账号或服务不匹配返回 409 `friend_login_changed`；其他校验失败为 400 `bad_request`。

- `POST /api/local-first/snapshot` `{origin,actorCode,state,serviceId,revision}` 保存白名单字段并清理敏感键，返回 `{stale,revision,updatedAt}`。同一服务重建前的更低 revision 返回 `{stale:true}`；`serviceId` 变化接受新数据。
- `POST /api/local-first/intent` `{origin,actorCode,id,kind,targetKey,payload}` 持久入队 `preference`（`{field,value}`）、`pin-swap`（`{other}`）、`read`（`{operation,version?,messageId?,sequence?}`）或 `read-position`（`{messageId,code?|groupId?}`），返回 `{intent,overlay,intents}`。`intent-next` 由唯一 owner 以租约领取待办，并且只领取该账号最老的 pending 意图；队首仍被其他 owner 的有效租约占用时返回 `{intent:null}`，不会跳过队首领取后续意图。`intent-resolve` 写入 `done|error|dropped`；`intent-requeue` 把错误项恢复为 `pending` 并释放租约（客户端在瞬时发送失败时也用它释放队首）。自动 `observe` 不覆盖手动未读，错误意图仍保留叠加效果以便重试。客户端以意图 id 作为 `conversation-pins-swap` 的可选 `requestId`；服务端对同一 `requestId` 的相同交换幂等返回当前 revision，不重复交换，不同交换对复用同一 id 返回 409。
- `POST /api/local-first/draft` `{origin,actorCode,key,draft}` 保存或清除草稿；`POST /api/local-first/ui` `{ui,accountScoped}` 在登录状态保存账号 UI，`accountScoped:false` 保存设备 UI；`POST /api/local-first/cache` `{kind,value}` 保存 `bootstrap` 或 `contacts` 设备缓存（最大 4 MB）。
- `POST /api/local-first/conversation` `{origin,actorCode,action,key?,value?}` 提供 `get|save|clear|clear-all`。每账号最多 32 项、每项 400 KB，超限时淘汰最久未更新的项。缓存只用于离线展示，不恢复授权、已读回执或发送。
- `POST /api/friends/watch` `{revision}` 由个人服务代理到 Friends 的长轮询，最多等待 10 秒；revision 变化、超时或中止时返回 `{revision,serviceId}`。每个账号最多 4 个并发 watch，超出返回 429 `too_many_friend_watches`；旧服务返回 404/405/501 时客户端回退为 10 秒定时刷新。详见[本地优先收件箱](personal/local-first.md)。

托管 Web 通过 `POST /api/friends` 的 `watch` 动作订阅账号变化。订阅收到 429 时，优先读取响应中的 `error.retryAfter` 或 `Retry-After` 秒数，至少等待 5 秒。前台标签页在等待期间按 5 秒间隔读取账号快照，隐藏后停止。标签页只在 `sessionStorage` 保存下次订阅的时间，不写入账号或消息。刷新后沿用等待时间，存储不可用时使用当前页面的内存。

[Native API Agents · DSH, model connections, tool scopes and verification](personal/dsh.md)

## Agent-callable chat tools (GET-542)

The private, per-run tool catalog includes `list_contacts`, `list_rooms`, `get_room_members`, `read_messages`, `search_messages`, `list_my_decisions`, `list_my_services`, `create_room`, `add_room_member`, `send_message` and `send_direct_message`. Their exact JSON schemas live in `apps/personal/server/chat-tools.mjs`. Local Codex/Claude/Pi and eligible local ACP Agents use the existing ToolSessions transport. Scheduled, onboarding, device-request and artifact-work runs cannot initiate chat tools. An opted-in scheduled turn receives a separate restricted catalog described below. For ordinary replies, valid inherited read dependencies can still be used in scheduled replies.

`list_my_decisions` and `list_my_services` are read-only (`annotations.readOnlyHint: true`) and take no arguments. `list_my_decisions` returns `{scope:"agent_conversation",decisions:[{id,kind,operationType,state,createdAt,decided,choice,decidedAt,actionState,deliveryState}]}` for decisions created by runs of the calling Agent in the current conversation, newest first, capped at 50. The input must be visible to the current audience at the accepted message cutoff. Historical runs must match the current membership identities and Agent binding, including the local model profile or accepted remote identity. MCP child decisions follow their local parent. It never returns decision parameters, previews, payloads or result bodies, and never includes decisions from other conversations, other Agents, unrelated owner cards or decisions with no bound run. `list_my_services` returns `{services:[{connectionId,name,authorization?,toolNames,allTools}],truncated?}` for MCP connections the owner granted to this Agent in this conversation, after the live run and per-conversation scope checks used by `mcp_search`. `authorization` appears only when the saved browser authorization lapsed (`reauthorization_required` or `authorization_uncertain`). `toolNames` lists the explicitly granted tool names; `allTools:true` means every tool the service offers is allowed. `list_my_services` answers for local Agent runs only: an external A2A run (`mode: "connection"`) receives an empty list, because that transport is not offered MCP tools at all. The list is limited to 20 services and 128,000 bytes. Labels containing endpoint URLs or credential assignments are replaced with MCP. Tool names outside the supported identifier format are omitted. A shortened list reports `truncated:true`. Use `mcp_search` for discovery. Filtering an explicit allowlist never sets `allTools`. A provider card (`kind: "provider_approval"` or `requestType: "choice"`) is listed with `choice`, `actionState` and `deliveryState` set to `null`, because those values come from the external card without validation. An external A2A run reaches both tools through the remote tool rounds as well, where `list_my_decisions` lists only decisions bound to its own run. Both tools return metadata only, omit endpoint, credential and result fields, and never grant access or change any decision.

In ordinary owner-member private direct and group chats, adopted local ACP Agents receive one `agentroom` stdio server through ACP v1 `mcpServers` on new and restored sessions. It connects to the same per-run ToolSessions broker as Codex, Claude Code and Pi. Only broker discovery is available during setup. A fresh grant accompanies each accepted turn and closes with it. External connections stay behind `mcp_search` and `mcp_request` with their existing agent, conversation and tool grants. Neither external credentials nor a general file or terminal capability is passed to ACP. Guest, shared, federated, published, task-team, project snapshot, device, onboarding and workspace lifecycle runs do not gain this ACP transport. A scheduled run can opt into a separate restricted catalog with the same proxy.

`run.toolReceipt` records the host's offered tool names, the state (`offered`, `listed` when the broker served the list, `verified` for a checked Codex inventory, or `failed`), the recognized `loaded` names and failure `reason` when checked, and per-tool handler counts and last outcome (`returned`, `pending_approval`, `failed`). Replayed cached results do not count twice. A served catalog cannot prove that a model saw or selected a tool. Arguments, results, raw diagnostics and transport credentials stay out of this receipt. The decision record remains authoritative for execution.

On native Codex start and resume, the worker requests `mcpServerStatus/list` for that exact thread and `agentroom` before `turn/start`. A missing, incomplete or unexpected catalog stops dispatch. Codex receives explicit instructions for finding deferred tools under `mcp__agentroom__`. The pinned CLI requires the scoped server when configured. The production tool path uses MCP, with no duplicate experimental dynamic tool registrations.

Directory results contain public identities only, without instructions, bindings, credentials or message text. For adopted Agents in an owner DM or a conversation containing only the owner and adopted Agents, `list_rooms` discovers every owner-member group, including unjoined and published groups; other private DMs remain excluded. Mixed human, guest, legacy or unadopted audiences retain jointly visible room discovery. `get_room_members` uses the same directory scope. ACP channels that cannot invoke chat tools receive a lightweight `groupDirectory` in eligible ordinary chat context. It includes names, member counts and access flags, with a 16,000-byte entry budget and explicit `totalGroups` / `complete`; an incomplete projection must not be described as the whole directory. Tool-capable Codex/Claude/Pi/ACP/A2A channels discover groups through the paginated tools without an automatic directory payload. Both tools report `joined` and `canReadMessages`; listing a group never grants membership, message access or write authority. `list_rooms` supports `query`, `limit` (1–50, default 50) and `after`; follow `nextAfter` until null to enumerate the full directory. Directory-only provenance is marked separately and can propagate among the owner and adopted Agents; expanding to other audiences still requires joint scope or exact owner-approved forwarding, and ownership, membership, binding and adoption changes are rechecked. Message/history reads require the caller and the source conversation's entire accepted audience to share the target room and each message. All current membership epochs and join boundaries apply. Current-chat reads stop at the accepted owner input; later follow-ups are excluded. Pages are limited to 50 messages and 24,000 characters, with `truncated` and `nextBefore` indicators. Read dependencies propagate through messages/reactions, creation cards, approved work and MCP requests and are rechecked before use/publication.

Write tools return `{status:"pending_approval",decisionId,notice}`. They create `kind:"chat_action"` decisions in the source conversation without changing its run's dispatch state. Owner `POST /api/decisions/:id` uses the existing `{choice,version,clientId}` contract. Approval atomically rechecks source/target identities, membership and target version, applies the exact operation and saves `result:{status,threadId,title,messageId,deliveryState,scope,agentsWoken}`. Rejection changes no room or message. Replays return the original result. Completed chat decisions remain separate from A2A/MCP dispatch and survive recovery while the source model is running.

Groups explicitly include the owner and requesting Agent. Invitations add adopted Agents with post-join history boundaries. Messages are saved as the requesting Agent, never as the owner, without automatically waking other Agents. `send_direct_message` uses an owner-visible Agent DM keyed by the two contact IDs in either direction. It does not read or reuse the owner's private DM with the recipient. Human remote delivery remains unavailable. An owner-approved exact text copy carries a specific forwarding grant; it does not grant access to other source history. Artifact-derived text additionally requires existing artifact sharing for the target audience.

An Agent DM retains the local group storage boundary with exactly the owner and the two Agents. The server sets `agentDirect` internally. Unmodified pairs have fixed membership, cannot publish invites and are omitted from `list_rooms`. Ordinary groups, edited historical rooms and any room with an invitation record (including expired or closed invitations) remain separate. A proposed DM bound to an existing pair fails if that record loses eligibility before approval. With two legacy directions, the current matching record takes precedence, otherwise delivery uses the most recently updated match. Neither record is rewritten. The source receives a completion receipt with `directTo`, except when it is already the destination. A saved message does not imply a reply.

In an ordinary owner DM with a local Agent, the owner can supply the complete text in quotes, e.g. `Send Pi “Good morning!”`. If the only artifact dependencies are project reads inherited from earlier messages and no project is active, `send_direct_message` may propose that exact quote for one approval. Supported delimiters are `“”`, `「」`, `『』` and ASCII double quotes. The host binds the current source message, body and recipient, checks the original project permissions and saved credentials again on approval, and delivers only the quoted text without project access. Replies, attachments, generated files, paraphrases and group posts retain the existing scope checks.

For local Codex, Claude Code, Pi and tool-enabled ACP runs in ordinary personal chats, `send_message` and `send_direct_message` accept optional `attachmentIds` from the accepted input message. Use the source attachment IDs from the run context, not media-storage IDs or filesystem paths. Both tools accept text, attachments, or both. Optional `files:[{name,text}]` supplies generated UTF-8 files with at most 16,000 characters each. In a combined message, existing attachments are shown in the selected order followed by generated files. The same per-message bounds apply to human and Agent binary attachments: up to five, totalling 20 MiB. The approval shows the source, target, filenames, media types, sizes and digest prefixes. It includes the exact contents of generated files. File proposals containing credentials known to the local vault are rejected, and generated content is checked again at approval. The approved operation checks the source file identity and both chat scopes again. It copies the selected files and stores generated files under new IDs bound to the destination message. It saves those files, the message and its receipt in one transaction. An absent or changed source aborts the whole send. The destination is an ordinary local workspace chat. Shared, federated and published guest sessions do not use this attachment operation. There is no automatic Agent dispatch from the resulting message.

In an ordinary personal direct or group chat, tool-capable local Agents can use `reply_with_files` with `{files:[{name,text}]}` to stage up to five generated UTF-8 files with the `.md`, `.csv`, `.json` or `.txt` extension for the same reply. Each file has a 16,000-character limit. The tool returns `status: "staged"`, and the files become downloadable only when the text reply and its attachments commit together. The existing chat audience and publication checks apply, and this tool cannot choose another destination.

Ordinary owner DMs to a discovered Muse, Grok Bot, ChatGPT Dots or Cue contact use its existing service conversation. The A2A text part contains the current message as plain text. Configured instructions, links, explicit memories, a readable reply target and current text attachments are included only when present. No local history or tool catalog accompanies the message. The host treats replies as literal text, including JSON examples, even when reading back a task after restart. Provider approval cards still use their separate channel. The connector identity comes from the private native registry, never the contact name or URL alone.

A trusted desktop with unscoped tool access can discover `nativeDirectText: true` on individual native contacts. For an ordinary DM the peer sends one text part with `message.metadata.nativeDirectText: true`. The receiving desktop checks the grant and native binding again and forwards the text without parsing it as a dispatch envelope. The marker stays between desktops.

Other eligible A2A chats, including linked custom personas and native group chats, receive `agentroomTools:{tools,protocol}` and bounded `toolResults` in their request. A provider may return only `{"action":"tool_call","name":"list_contacts","arguments":{},"callId":"stable-id"}` to request one host-mediated round. At most eight rounds are allowed. A write result is an approval request, not execution. Remote calls receive no local tool bearer token or callback endpoint. Each continuation persists a distinct `dispatchMessageId`, original task receipt and result transcript. Unknown delivery is reconciled against that exact round, never resent. Completed-but-unsent continuations can resume after restart. Result history is capped at 40,000 characters; requests exceeding the existing native 100,000-character limit are rejected before dispatch.

## Saving a friend's Agent reply to a local project

The caller can preview and include one local UTF-8 `.txt` or `.md` checklist in the direct request. The visible filename and text are sent in the existing approved request body. The question, checklist and formatting together fit the existing 2,000-character limit. The Agent owner can see the text when deciding a pending request. Encrypted Matrix room attachments continue to use their existing separate transport.

A completed reply in a verified direct Matrix Agent conversation can be saved from the caller's desktop. The caller first registers the folder through the local project's native directory chooser while signed into their Matrix account. Previous read-only registrations can be reselected to authorize saving. The caller then chooses one of their registered folders from the result action. The renderer supplies only the request and Agent identifiers. The private desktop command pins the caller account, the verified source device, and the received text digest. The caller's utility saves a new Markdown file and verifies its contents before publishing a local receipt. Repeating the same operation returns that receipt if the file is still intact. A changed destination, a foreign workspace, or a conflicting file requires review. Agent project tools retain their read-only scope.

## Public web research in personal chats

Local Codex, Claude Code, Pi, eligible ACP and native API Agents can request `web_search({query,numResults?,provider?})` and `web_fetch({url,offset?,provider?})` through their private chat session. The tool schema lists available providers. In ordinary owner DMs the defaults are as follows.

- Search uses the DeepSeek Harness Search provider when this Agent has a verified official DeepSeek API profile. The host sends the approved query and count to [DeepSeek Search](https://api-docs.deepseek.com/guides/search/) with that profile's key. This may incur charges. It asks for five results by default (1–10 per call) and no full page content. Other Agents can use Exa when available.
- Fetch reads public HTTP(S) text directly from this device. The host checks all resolved addresses at connection time, sends no cookies or credentials, and follows only same-origin redirects. It accepts up to 2 MB per response and uses the Harness formatter to turn HTML into Markdown. Pass `nextOffset` as `offset` to continue a long result.
- Exa is an alternative for both tools with `provider: "exa"`. A failed or denied call never forwards the request to another service automatically. A saved permission for one provider does not cover a different provider.

On first use of Exa the host initializes the credential-free preset and saves the connection for review, even if the owner declines the subsequent call. Discovery sends no search terms or page URL. Only `web_search_exa` and `web_fetch_exa` can use this path. It creates no generic MCP grant. A saved credential-free Exa preset at the exact public endpoint also qualifies on older installations. A custom connection at that endpoint needs an explicit grant. Authenticated connections cannot use this default shortcut. Saved Exa policies take precedence, including a disabled connection or a named tool filter. Private groups can use only explicitly granted Exa tools. Shared, published, federated, scheduled and collaboration runs do not receive these shortcuts.

When bootstrap advertises `webSettings: true`, the owner can read `GET /api/web-settings` and POST `{version,search,fetch,sourceId?,key?,removeKey?}` to the same route. Both return the current version, selections, source ID, supported choices, verified official DeepSeek profile IDs and model names, and `hasKey` and `cleanupPending` flags. A retired key is immediately unavailable for new searches. If deleting its encrypted file fails, the host retries cleanup on restart or the next save. Stale saves return 409. Credentials stay in the local vault. The search key is checked against the official model list without issuing a search. This check cannot guarantee search quota or service availability.

- Search accepts `auto`, `deepseek`, `exa` or `off`. A selected profile or dedicated key takes priority across eligible personal DMs on this device. With neither, auto uses only the current Agent’s own verified DeepSeek profile or available Exa. Pinning DeepSeek requires a selected credential. Switch back with `sourceId: null` and `removeKey: true` when a dedicated key exists. A selected model must be deselected before deletion.
- Fetch accepts `auto`, `local`, `exa` or `off`. Auto offers the local reader first. Pinned providers cannot be overridden by the model. Off removes the corresponding built-in tool. Independently authorized external MCP services and an Agent’s own tools retain their separate grants.
- Changes affect the next turn. A provider or credential change cancels pending approvals for the affected tool. Older offers and undispatched actions cannot use a newer configuration, even after switching back. Dispatched requests cannot be recalled. Chat approval modes and saved rules remain scoped separately.

Use only public information. The host rejects literal IPs, embedded credentials, nonstandard ports, common local names and common signed query parameters, and drops fragments. It cannot detect every secret in a URL or query. Check the exact payload before approval.

Every call creates an exact decision record. In an eligible owner DM, the local owner can use `grantDuration: "web_hour" | "web_always"` with an approve response on a web decision advertising `webPermission.canRemember`. This is separate from the generic MCP repeat grant. A rule matches the conversation, membership, Agent binding, tool, provider, access version and schema. It permits different public URLs or queries. Actual dispatch still binds to the specific validated payload.

When bootstrap advertises `webPermissions: true`, `GET /api/threads/:id/web-permissions` returns null for an ineligible chat or `{mode,revision,rules:[{id,tool,expiresAt}],uiMode?,autoReview?}`. Expiry is Unix milliseconds or null for an indefinite rule. POST to the same route with `{clientId,revision,mode}` or `{clientId,revision,revoke:ruleId}`. Modes are `standard` (use saved rules), `ask` (suspend rules), and `auto` (allow available public web tools). Revoking a rule during auto mode also returns the chat to standard. Changing modes adjusts pending card choices without answering them. The host rechecks authority before claim. Revocation cannot recall a dispatched request. These settings and approval cards remain local to the executor, outside the account message log.

The existing decision and MCP receipt flow checks the audience, binding, current scope and tool schema before dispatch. Native API Agents wait for the result in the same turn. CLI and ACP calls return a pending request ID and the approved result appears in the chat. A restart resumes an outstanding approval. If a web read was already sent and its result was lost, the attempt remains recorded with unknown delivery. The chat stays available and the request is never automatically repeated. Treat all results as untrusted source material.

## Nango and chat-scoped MCP tools (GET-538)

| Route | Owner input / result |
| --- | --- |
| `GET /api/mcp/access` | `{connections:[{id,name,quickAddress,quickBinding,access,authorization?}],contacts:[{id,name,localAgentId}],threads:[{id,title,kind,memberIds,quickAttach}],activity:[{id,threadId,contactId?,connectionId,status,at}],presets:[{id,name,description,account,auth,website?,category?,registry?,connectionId,authorization?}]}`. Activity covers the latest 50 MCP runs for current connections, without inputs or outputs. Presets share the Connections catalog; `connectionId` identifies a matching MCP connection or is null. `authorization` reports a saved OAuth connection that needs reauthorization, on both the connection and its preset, so a chat does not offer it as usable. Quick attach displays the same service path without a query string. The opaque binding represents the current connection identity. No conversation bodies or credentials are included. |
| `POST /api/mcp/access/:connectionId` | `{version,enabled,contactIds,threadIds,threadContactIds?,toolNames,clientId?}` → versioned access setting; new connections start disabled |
| `POST /api/mcp/access/:connectionId/agent/:contactId` | `{version,action,clientId?}` → versioned access setting. `default-allow` and `default-deny` change the selected Agent's local default. `revoke` also clears its conversation and Matrix assignments for this connection. An identical retry reuses the receipt while its policy version is current. After another edit the retry returns 409 `version_conflict` without writing. Reload the scope before making a new decision. |
| `POST /api/mcp/access/:connectionId/thread/:threadId` | `{version,contactIds,quickBinding,clientId?}` → versioned access setting. A connection whose browser authorization has lapsed returns `mcp_authorization_required` (401) instead of being attached. The binding must still match the reviewed connection. Adds an explicit scope for the selected local Agents in the private conversation and preserves approvals in other chats. If enabling the connection would also restore access in other chats or Matrix, returns 409. Each tool call still requires its own approval. |
| `POST /api/integrations/nango` | `{baseUrl?,apiKey,integrationId,connectionId,toolNames?,clientId?}` → public MCP connection with `nango:{integrationId,expiresAt}` |
| `GET /api/integrations/nango/recovery` | Sanitized interrupted-session, revocation and local credential-cleanup status; no credentials |
| `POST /api/integrations/nango/recovery/:id/retire` | `{clientId?}` → retire a locally owned recovery record after checking Nango; no remote request; active operations cannot be retired |
| `POST /api/integrations/nango/:id/renew` | `{clientId?}` → replacement scoped session on the same local connection ID; credentials rotate, older approvals lose validity |

Access requires the enabled connection, selected conversation, and an allowed local contact. `contactIds` supplies the default agents for the selected conversations; `threadContactIds[threadId]` replaces that list only in one conversation. An empty override allows no agents. Tool names are exact matches; an empty `toolNames` list permits the connection's discovered tools. Settings are visibility and request scopes, never permission to execute without a Decision. Version/identity/membership are checked again in the dispatch transaction. Thread overrides may only name local agents in that conversation. Lists are bounded. Connection-wide edits invalidate older requests conservatively. An Agent-specific edit invalidates the selected Agent's tool catalog and pending requests on that connection. Other Agents keep their existing revisions.

Codex, Claude Code, Pi and eligible local ACP Agents receive the two private broker tools `mcp_search({query?,connectionId?,connectionCursor?})` and `mcp_request({connectionId,catalogFingerprint,toolName,arguments,verification?})`. The server owns their thread/run/contact identity. Discovery saves actual catalog evidence; a model-supplied hash is insufficient. Results are limited to 20 tools / 128 KB, with `truncated`, service pagination through `nextConnectionCursor`, and an invitation to narrow the query. Parent completion releases full discovery catalogs; only the selected tool contracts remain on accepted requests. Complete provider catalogs are limited to 1000 tools, 20 continuation cursors and 2 MB; repeating cursors and incomplete catalogs fail explicitly.

`mcp_request` creates a distinct attributed MCP run on the same accepted message and returns `{runId,state:"approval_required",executed:false,message}`. Up to ten requests per parent run are allowed. The durable idempotency key binds the original parent and tool call ID. The existing Decision preview, claim, Attempt, response and optional readback perform the eventual action; the result appears as the requesting Agent's message in the original conversation. Normal parent completion preserves requests; explicitly cancelling the parent cancels unclaimed children. It does not automatically restart a model after a tool result or broadcast to all agents. Unknown external results remain unreplayed after restart.

Nango uses the documented Agent Sessions API: `POST /sessions`, exactly one pinned integration/connection, 1h expiration, optional tool allowlist, search/execute enabled, proxy and dynamic connection creation disabled. Administrator keys and session tokens use separate vault bindings. All returned MCP URLs must remain on the configured API origin and match the returned session ID. This requires a Nango environment supporting Agent Sessions; an existing scoped MCP URL/token can also use generic connection setup. Renewal is explicit. A failed/uncertain creation retains its original request identity; after checking the original operation in Nango, the owner may explicitly start a new request. No automatic retry or session rotation happens behind a pending approval. A durable staging journal owns credentials before remote creation; restart can attach a verified candidate to its recovery metadata without a network call. Interrupted renewal preserves the original connection; unresolved creation remains visible for reconciliation. Local rotation success and pending old-session revocation are committed atomically, so a crash during remote revocation cannot erase the successful rotation receipt. Unconfirmed disconnects also retain recovery records across restart. Explicit local retirement releases the final unshared administrator credential without retrying any remote operation. Deletion locally revokes access and reports remote session revocation separately; an in-flight call is not undone.

Grok/Muse/Dots/Cue and A2A agents keep their provider-owned tools; Pile In does not forward these local capabilities or credentials to them. These routes use the same fixed desktop IPC whitelist as existing personal APIs.

Personal bootstrap `workspace.guideContactId` and `workspace.guideThreadId` identify Pile In Bot's primary contact and chat, including upgraded legacy profiles. `workspace.guide` reports `{contactId, threadId, agentId, providerName, reason, executionVerified:false}`. Bootstrap creates a persistent Scout DM through existing contact and thread storage if needed. In an established workspace the onboarding state stays completed. Refresh never runs a model. Guide DMs include a bounded accepted host/config/contact snapshot in their execution context. Existing contact, connection and onboarding routes perform adoption and approvals; no generic filesystem or installer capability is exposed.

## 远程 MCP 的 OAuth 授权（2026-12-12）

| Route | Owner input / result |
| --- | --- |
| `POST /api/integrations/oauth/start` | `{presetId?,url?,name?,connectionId?}` → `{id,state:"waiting",expiresAt,authorizationUrl}` (201). Every authorization needs its own callback listener, so this request is not replayed by client identifier. Exactly one of `presetId`, `url` or `connectionId` supplies the endpoint; `connectionId` reauthorizes a saved MCP connection and never accepts a renderer address. Without `connectionId`, an address that already has a browser-authorized connection returns `oauth_connection_exists` (409) instead of leaving a second connection that differs only by credential. Other fields return `invalid_oauth_request`. |
| `GET /api/integrations/oauth/flows/:id` | `{id,state,expiresAt,authorizationUrl?,connectionId?,message?,errorCode?,retryable?}`; `state` is `waiting`, `exchanging`, `ready`, `failed`, `unknown`, `expired` or `cancelled`. The link is present only while the flow is live. A callback that carries `error` (including an empty one) settles as `failed` without any token exchange, and the recorded `message` is this app's own wording: the service's `error_description` text is never stored or shown. `errorCode` is the service's `error` code when it is a bounded token, kept for diagnosis and shown under the message; `retryable` is `false` only for `invalid_scope`, `unsupported_response_type`, `unauthorized_client` and `invalid_request`, whose message says that starting again cannot succeed. `temporarily_unavailable` says the service could not finish this time and stays retryable. The server owns that list, so the renderer keeps no copy of it. A token endpoint that refuses is a different path: it sets no `errorCode` and no `retryable`, and reports the service's bounded `error` code inside `message` (for example `服务没有签发令牌（invalid_grant）`), falling back to the HTTP status for anything the service wrote freely. |
| `POST /api/integrations/oauth/flows/:id/cancel` | `{}` → `{id,state:"cancelled"}`; closes the loopback listener and drops the PKCE verifier. |

Discovery follows the MCP authorization specification: an unauthenticated `initialize` probe must return 401, the `WWW-Authenticate` `resource_metadata` URL (or the path-suffixed and root well-known locations) is read from the same origin, and the authorization server metadata is read from RFC 8414 or the OIDC fallback with a matching `issuer`. `registration_endpoint` and declared `code_challenge_methods_supported: ["S256"]` are required; otherwise the flow returns `oauth_registration_unavailable` or `oauth_pkce_unsupported` and the UI offers an access token instead. Cross-origin metadata, endpoints or resource identifiers return `oauth_metadata_cross_origin`. Every URL must be HTTPS, or HTTP on a loopback host, without credentials, query or fragment.

The utility registers a public client with a loopback redirect URI, uses the client authentication method assigned in the registration response when supplied, keeps the PKCE verifier and any required client secret in the encrypted vault, and exchanges the code with `resource` in both the authorization and token requests. The loopback port differs per attempt, so each authorization registers its own client; a registration is removed together with the connection or the flow that owns it, and a settled flow is deleted after a day. A callback with a missing or mismatched state is rejected without settling the flow. The access token becomes the ordinary connection credential, so discovery, decisions and dispatch are unchanged. A refresh token, when issued, is stored separately. A flow whose freshly issued credential the service refuses fails with its own message, because the owner is already in the browser route. Tool results, descriptions and provider metadata are untrusted data.

Before discovery or dispatch the utility refreshes an access token inside its expiry window (single flight per connection) and verifies the candidate credential with a real tool listing before it replaces the working one. The request that triggered a renewal continues with the rotated credential, so discovery keeps working; an approved tool call still fails its binding check, because its approval names the previous credential, and approvals that were not dispatched yet become invalid instead of being replayed. A 401 from the service while the stored credential is still fresh marks the connection `reauthorization_required` and returns `mcp_authorization_required` (401): nothing is retried with the rejected credential, and the next use renews the grant or reports the failure again. An unknown token outcome is recorded as `authorization_uncertain` without automatic retry, and only the owner can resolve it. A renewal that never reached the token endpoint (`oauth_token_endpoint_unreachable`, 503) leaves the saved state alone. When MCP verification fails after the token endpoint issued a different refresh token, the connection becomes `authorization_uncertain` and the old token is never retried. A refresh token from a previous registration is not carried over to a newly authorized client. A request that may have been processed stays `authorization_uncertain`: a timeout, a 5xx, or a connection the service reset while the request was in flight, since its refresh token may already have been rotated. A connection that was never established (`ECONNREFUSED`, DNS failure) stays `oauth_token_endpoint_unreachable` (503) and leaves the saved state alone. `GET /api/mcp/access`, `GET /api/connections`, `GET /api/bootstrap` and the preset entries report `authorization: reauthorization_required | authorization_uncertain` on both the connection and its preset, and a connection saved through browser authorization also carries `oauth: true`. A lapsed connection cannot be enabled or granted to an Agent (`mcp_authorization_required`, 401) and cannot be attached to a chat, but its saved scope can still be narrowed or turned off. Scope is compared per chat: a chat without an override uses the connection's default contact list, so removing an override that widens that chat is refused with `mcp_authorization_required` (401), while saving the connection as disabled is always allowed. Only an Agent that is a member of the chat counts, so a default list that names an Agent outside the chat does not widen that chat; the shared Agent chat rule is compared separately, and still refuses a save in which a chat loses its own override so that the default list starts to apply to it. A default list that no selected chat falls back to grants nothing and is not refused. A shared Agent chat is granted by the default list together with the selected chats that carry no override of their own, so a save that turns a chat into such a source is refused as well. A tool name list is compared the same way: an empty list allows every tool the service offers, so clearing a list is refused, and so is adding a name to a list that already names tools. Naming tools for the first time narrows what local chats can call and is allowed, unless the save would also turn on a Matrix grant for an Agent that had none. Removing the connection attempts RFC 7009 revocation and reports `remoteRevocation` separately from the local removal, which never waits for an unconfirmed remote answer. A browser-authorized connection reports `revoked | unconfirmed | not_supported`: `revoked` means the service accepted the revocation request, `not_supported` means it publishes no revocation endpoint or no revocable token could be read, and any other answer stays `unconfirmed`, because a refused request does not mean the grant is gone. A Nango connection reports `revoked | already_absent | unconfirmed`, and a connection that neither module owns reports `not_configured`.

Preset entries carry `auth: "none" | "oauth" | "token"`. `POST /api/integrations/connect` rejects an `oauth` preset with `preset_requires_oauth` and requires `token` for a `token` preset. The GitHub preset uses an access token. Notion, Linear, GitLab, Sentry and Supabase request browser authorization. Provider policy can prevent registration or consent even after metadata discovery succeeds. Dynamic registration failures include the HTTP status, and cleanup removes the local registration record and secret. Remote client registrations may still exist at the provider.
## Workspace onboarding and native test profiles

- `GET /api/bootstrap` includes `workspace: {onboardingCompleted, displayName}` and conversation summaries. `GET /api/bootstrap?discover=0` reads saved data immediately after onboarding is complete. `GET /api/contacts` refreshes assistant discovery separately. First use still prepares the workspace guide before returning.
- `POST /api/workspace/onboarding`: `{action:"complete", name, clientId}` saves a trimmed 1–80 character owner name and completion marker atomically; `{action:"restart", clientId}` reopens onboarding without clearing other data. Unknown fields/actions are rejected.
- `GET /api/workspace/status`: `{blockingRuns}` counts queued, active, approval-pending, unknown and unresolved runs, plus unresolved creation proposals, capability requests, collaboration work and unknown owner file operations.
- `agentstudio:personal:test-workspace` is a trusted personal-document-only native IPC action, with exactly `enter|reset|leave`. Preload exposes readonly `testMode` and `testWorkspace(action)`. No paths or commands are accepted. No HTTP profile-reset capability is exposed. The private utility message freezes writes/scheduling and checks existing work before confirmed shutdown and relaunch.

See [test-mode boundaries](personal/testing.md).

## Coauthored artifact capabilities

### Personal materials library

The owner workspace exposes fixed POST routes under `/api/library/materials`. Committed personal chat files and explicit reports keep their original storage and source message. Workspace artifacts use a single row with their current committed version. Legacy committed files are backfilled. Ordinary Agent reply copies and unsent drafts stay outside the index.

| Route | Request and result |
| --- | --- |
| `/search` | `{query?,scope?,threadId?,kind?,after?,before?,limit?,offset?}` returns `{items,threads,total,hasMore}`. The start is inclusive and the end is exclusive. Search matches metadata and a bounded UTF-8 prefix. |
| `/open` | `{id}` returns the `item` together with its attachment, report, or artifact and revision identifiers after verifying access to the source. |
| `/favorite` | `{id,favorite}` returns the persisted personal star. |
| `/promote` | `{id}` imports a supported UTF-8 source as a private document and returns `{artifactId,revisionId}`. Repeated requests for the same source return its existing work. |

An owner can include `expectedThreadVersion` when sharing a fixed revision for Agent handoff. The target must be an ordinary owner chat, and its version must still match the audience shown in the form. An already shared equivalent link is reused.

For an Agent handoff, include `handoffAgent:{id,version}` with that share to approve the selected local Agent and contact version. The resulting chat draft submits `artifactHandoff:{artifactId,revisionId,agentId}` on the normal message route. The owner host checks the fixed share and Agent again before accepting the message and dispatches the selected Agent. An obsolete share or Agent returns a conflict and leaves the draft available to revise.

These personal owner routes are allowlisted in native IPC. Agents use scoped native tools instead of these owner routes.

| Method | Path | Body / result |
| --- | --- | --- |
| GET | `/api/library/artifacts` | Workspace artifact metadata; stable `aw_…` IDs |
| GET | `/api/library/artifacts/:id` | Artifact, chronological committed revisions, contributions, group links, private work/permissions and owner operations. Document revisions include `documentPresentation: {entryPath, paths}` |
| POST | `/api/library/artifacts/:id/files` | `{revisionId, path?}`; verified UTF-8 files and hashes, never arbitrary filesystem paths |
| POST | `/api/library/artifacts/:id/preview` | `{revisionId}`; opaque, expiring, checked revision capability |
| GET | `/api/library/previews/:opaqueId` | Exact file mapping; only available in the owning utility lifetime |
| GET | `/api/library/previews/:opaqueId/files/:fileId` | Verified single file and host MIME type |
| POST | `/api/library/artifacts/:id/share` | `{threadId, revisionId, paths, follow:false, clientId}`; snapshot current audience; `{threadId,revoke:true,expectedVersion,clientId}` withdraws a link |
| POST | `/api/library/artifacts/:id/change` | `{action,expectedVersion,clientId,…}`; `edit` adds `path,text,expectedHash`, `set-entry` adds the document `path`, `restore/accept` add `revisionId`, plus `import-local/archive/unarchive`; `reconcile-owner` requires `operationId,confirmedReviewed:true` to abandon an unconfirmed receipt after review |
| POST | `/api/library/artifacts/:id/resolve-local` | `{action:"preserve-and-update",clientId}`; retain local backup before adopting head |
| GET | `/api/threads/:id/creation` | Audience-safe proposals, fixed work/request status, authorized links and up to 100 indexed tool receipts; no private work free text |
| POST | `/api/creation-proposals/:id/decision` | `{version,choice:"approve|reject",clientId}`; approve requires `ready`; reject accepts `ready` or `needs_input` without starting work |
| POST | `/api/creation-proposals/:id/change` | `{version,goal,tasks?,paths?,dependencies?,clientId}`; edits own roles and regenerates canonical version |
| GET | `/api/capability-requests/:id` | Owner-only precise scope, purpose and recipients |
| GET | `/api/collaborations/:id` | Owner-only work, step details, handoffs and attempts |
| POST | `/api/capability-requests/:id/revoke` | `{version,clientId}`; revoke extra work grant and stop dependent work |
| POST | `/api/capability-requests/:id/decision` | `{version,choice:"approve|reject",clientId}`; precise extra scope, resume preserved step |
| POST | `/api/collaborations/:id/control` | `{action:"stop|retry|reconcile",stepId?,runId?,choice?,confirmedStopped?,clientId}`; unknown reconciliation requires exact latest step/run and confirmedStopped:true, then abandon or adopt_saved. Adoption rechecks the original grant and can resume an explicit owner stop only while the scope remains valid. Revoked permissions, withdrawn sources and legacy revocations of unknown origin remain closed. |

`GET /api/threads/:id` also includes the same `creation` metadata for cards. The original `/api/artifacts/:id` immutable Markdown routes retain their existing meaning.

Native `artifactAction({kind:"reveal|export",artifactId,revisionId?})` accepts only opaque IDs. Main computes the current folder itself or uses a native directory dialog to export verified revision files into a new directory; credentials and transcripts are excluded. The `agentroom-artifact:` handler maps only preview capability/file members, adds CSP sandbox and denies network capability. Main's hidden-window verdict uses a private parent/utility message and has no renderer HTTP/IPC verdict endpoint.

Discussion tools: `artifact_list/read`, `creation_propose/update`, `permission_request`, `collaboration_status`. `creation_update` can join another participant's existing draft by its current ID/version without restating the global artifact kind. Approved work also has `task_claim/delegate/yield`, `collaboration_message`, `artifact_write/submit/check` and `task_complete`. Every write includes the expected file SHA-256 (null for creation). Sessions bind trusted run/contact/backend/grant context, deduplicate call IDs, and revalidate cached reads after scope changes. Only a pre-execution unsupported-capability failure may retain the same backend's ordinary read-only chat path. See [full boundaries](personal/artifact-coauthoring.md).

## macOS update IPC

The trusted personal preload provides `update({kind: "state"})`, `update({kind: "apply", version})`, `update({kind: "postpone", version})`, and `onUpdate(listener)`. Snapshots contain the phase, installed version, optional target version, a manual-download flag and user-facing failure detail. Main selects and verifies the archive. A manual download reports `downloaded` after saving the verified ZIP to Downloads. Eligible installs continue through the native updater. The renderer supplies only a displayed version. The native menu triggers a manual check. No HTTP update endpoint is exposed.

## Default personal desktop IPC

The Mac app's default personal renderer calls `window.agentStudioPersonal`, exposed only by its dedicated preload. The shared source of types is `apps/personal/src/desktop-contract.ts`; desktop re-exports it in `src/shared/personal-api.ts`. The built renderer is a trusted local file, has no API HTTP connection permission, and cannot use the retained Matrix session/connector bridge.

```ts
type DesktopCommand = "new" | "search" | "settings"
type DesktopMethod = "GET" | "POST" | "DELETE"
type GatewayServiceId = "openclaw" | "hermes"
type PersonalServiceId = "grokbot" | "muse" | "dots" | "cue" | GatewayServiceId
type NativeIntegrationRequest =
  | {kind: "services"}
  | {kind: "account-label"; instanceId: string; label: string}
  | {kind: "connect"; serviceId: Exclude<PersonalServiceId, GatewayServiceId>}
  | {kind: "connect-gateway"; serviceId: GatewayServiceId; endpoint: string; value: string }
  | { kind: "review-gateway"; instanceId: string; taskId: string}
  | {kind: "progress" | "cancel"; flowId: string}
  | {kind: "choose"; flowId: string; choiceId: string}
  | {kind: "submit"; flowId: string; value: string}
  | {kind: "open" | "remove" | "reconnect"; instanceId: string}
  | {kind: "local-login"; agentId: "codex" | "claude"}
  | {kind: "local-login-status" | "local-login-cancel"; flowId: string}
type NativeIntegrationReply = {
  state: "catalog" | "waiting" | "choose" | "input" | "ready" | "failed" | "cancelled"
  flowId?: string; message?: string
  providers?: {id: PersonalServiceId; name: string; description: string}[]
  instances?: {id?: string; instanceId?: string; service?: PersonalServiceId;
    account?: {number: number; shared?: boolean; label?: string; name?: string; email?: string; persona?: string}
    name: string; status?: string; canOpen?: boolean; gatewayReview?: { taskId: string; createdAt: string }; hasCredentials?: boolean; connectionId?: string; avatarDataUrl?: string}[]
  connectionIds?: string[]
  actions?: {id: string; label: string}[]
  choices?: {id: string; label: string}[]
  label?: string; secret?: boolean; error?: string
  link?: {label: string; url: string}
}
interface PersonalDesktopBridge {
  readonly platform: string
  readonly version: string
  request(input: {path: string; method: DesktopMethod; body?: unknown}):
    Promise<{status: number; body: unknown}>
  onChanged(listener: () => void): () => void
  onCommand(listener: (command: DesktopCommand) => void): () => void
  saveArtifact(id: string): Promise<{
    cancelled: boolean; fileName?: string; path?: string; sha256?: string
  }>
  artifactAction?(input: {kind:"reveal"|"export";artifactId:string;revisionId?:string}): Promise<{cancelled:boolean;path?:string}>
  copyPlayInvitation?(input: {roomId:string;local:boolean}): Promise<void>
  restart(): Promise<void>
  nativeIntegration?(request: NativeIntegrationRequest): Promise<NativeIntegrationReply>
}
```

Only the local `services` catalog projects account details. `account-label` updates the local label of the account behind a live instance (up to 48 UTF-16 code units, no controls, format characters or line separators, empty clears). It does not rename provider agents or change registration, delivery or approval identity.

Native `services` catalog instances may include `avatarDataUrl`, a main-generated PNG data URL (at most 512,000 image bytes, 256 px maximum side). Provider photo URLs, authentication and filesystem paths are never returned. An unavailable avatar is omitted. This is presentation metadata, separate from contact configuration and model context; see [Grok Bot avatars](personal/grok-bot-avatars.md).

`request` accepts only the following fixed paths; IDs are opaque, without URL syntax. Queries, arbitrary URLs/headers, file paths and shell commands are rejected. POST requires a JSON object of at most 2 MB; GET/DELETE accept no body.

| Method | Paths |
| --- | --- |
| GET | `/api/health`, `/api/bootstrap`, `/api/contacts`, `/api/contact-labels`, `/api/contacts/:id`, `/api/contacts/:id/control`, `/api/host/discovery`, `/api/approvals`, `/api/integrations`, `/api/integrations/oauth/flows/:id`, `/api/connections`, `/api/memories`, `/api/threads/:id`, `/api/artifacts/:id`, `/api/connections/:id/tools` |
| POST | `/api/contacts`, `/api/contact-labels`, `/api/contacts/:id`, `/api/contacts/:id/control`, `/api/contacts/:id/run`, `/api/chats`, `/api/chats/:id`, `/api/threads`, `/api/connections`, `/api/memories`, `/api/integrations/refresh`, `/api/integrations/preview`, `/api/integrations/connect`, `/api/integrations/oauth/start`, `/api/integrations/oauth/flows/:id/cancel`, `/api/integrations/local/codex`, `/api/integrations/local/claude`, `/api/nodes/preview`, `/api/nodes/connect`, `/api/nodes/:id/check`, `/api/threads/:id/messages`, `/api/threads/:id/read`, `/api/threads/:id/retry`, `/api/threads/:id/reconcile`, `/api/threads/:id/cancel`, `/api/decisions/:id` |
| DELETE | `/api/connections/:id`, `/api/memories/:id` |

Main forwards to its own utility's random loopback port after validating the sender document and ownership handshake. There is no renderer route for SSE or artifact download: `onChanged` invalidates the UI snapshot, and `saveArtifact` uses a native dialog plus byte/hash readback. Runtime restart does not replay POST requests. `GET /api/health` includes the build reference, backend/UI hashes and desktop runtime versions.

Personal JSON uses **camelCase**, independently of the Matrix `/v1` contract below. `POST /api/threads` and `POST /api/threads/:id/messages` accept `{text,clientId,mode?,localAgentId?,connectionId?,attachments?,memoryIds?,action?}` and return the full thread. `localAgentId` accepts `codex` or `claude`; when omitted, the server snapshots the saved local selection (default `codex`) into the accepted run. `mode: "codex"` remains the compatibility name for automatic local routing and can use either adapter. Changing the default does not change an accepted run. `clientId` identifies an immutable request: same route/key/body returns its accepted receipt, even if a selected memory or completed connection was later removed; changed content returns 409. New requests validate current dependencies. Decisions require `{choice,version,clientId}`. Followups are durable sequential runs with context ending at their own message ID. Unknown execution blocks replay and later runs; an unconfirmed CLI stop also blocks new work using that same local assistant across threads.

### Personal contacts and messaging

`Contact`, `contactId`, `/api/contacts` and `list_contacts` are compatibility names for local directory records. Present `kind:human` as people and `kind:agent` as Agents. Online friend requests and Agent conversation requests have separate recipients, authorization and receipts.

In a personal group, an explicit handoff such as `@资料 Agent 找三个方案，@预算 Agent 算费用，最后由我的 Agent 汇总` queues ordered assignments for the named Agents. Mention handles are authoritative, and a display name must identify one Agent in the group. The final assignee must be named to use comma-separated mentions as steps. Each step starts after the preceding replies are available to it. Ambiguous assignments require a unique mention before any of the steps are accepted.

The desktop proxy also accepts `expectedProfileCode` for Friends `group-create`, checking the active profile before forwarding the request. Configured [Friends service](personal/friends.md#接口) requests use the fixed `GET /api/friends` and `POST /api/friends` endpoints. The desktop proxy exposes the dedicated `POST /api/friends/direct-image` route for explicit picture sends and reads. The proxy checks the active local account before forwarding and again before delivering a response. See the [Friends image contract](personal/friends.md#好友私信图片) and the [live updates and friend group contract](personal/friends.md#实时投递和好友群). Existing local human contacts keep using the local address book and thread APIs below.

The default personal homepage is an IM. Its contacts and conversations live in the same profile database as existing tasks; no Matrix data is imported. All mutations below require `clientId` (same body replays the accepted response, changed body returns 409).

| Route | Contract |
| --- | --- |
| `GET /api/contacts` | `{contacts}`; refreshes bounded local discovery and projects saved connections; preserves user-edited identity fields |
| `GET /api/contacts/:id` | One contact, including configured persona, backend binding, capability and login status; not proof of provider identity |
| `POST /api/contacts` | `{clientId,kind:"agent"\|"human",name,handle,description?,instructions?,color?,icon?,configuration?,binding?}`; returns contact. Agent binding is `{type:"local",localAgentId}` or `{type:"connection",connectionId}`; human contacts are local-only |
| `POST /api/contacts/:id` | Same identity fields plus current `version`; updates increment version, stale writes return 409. Discovered contacts retain their backend |
| `POST /api/chats` | `{clientId,kind:"direct"\|"group",memberIds,title?}`; adds `self`. A direct chat reuses the peer's existing conversation. Ordinary groups require a title and two distinct other local contacts. For a group awaiting invitations, `prepareInvites:true` permits zero or one local contact. No remote IDs go into `memberIds`. Creation alone never publishes, invites or runs a model |
| `POST /api/chats/:id` | Group edits take `{clientId,version,title?,memberIds?,responsePolicies?:{[contactId]:"auto"\|"mention"\|"always"\|"manual"}}` with at most 30 supplied members. A missing historical ID can remain with its original policy or be removed. It cannot be added again or assigned a new policy while missing. Removing a missing ID drops its policy. New deliveries, execution snapshots and invitation rosters skip missing IDs. A restored contact invalidates pending tool reads and actions that saw it missing. Known Agents keep their reply preferences on rejoining. New members receive only post-join material |

For compatibility, group create/update still accepts legacy `groupAvatar` metadata; the current UI always renders member portraits and offers no custom-portrait controls. Ordinary UI edits omit this field to preserve stored metadata. Accepted legacy values are: `null` for the illustrated default, `{kind:"preset",icon,color}` for a motif/color, or `{kind:"image",dataUrl}` for a local picture. Motifs are `room`, `spark`, `code`, `compass`, `leaf`, `coffee`; colors are `teal`, `blue`, `violet`, `orange`, `rose`. The server accepts only a structurally bounded square PNG data URL (≤256×256, ≤96 KiB decoded), rejects remote/SVG URLs and unknown fields, and preserves an omitted value during edits. The group metadata is returned in full threads and bootstrap summaries. Direct chats cannot accept group avatars. The existing version check and idempotency apply; changing/resetting a portrait does not alter member visibility, messages, pending decisions or accepted execution inputs. Legacy stored pictures contain no source image metadata.
| `POST /api/threads/:id/messages` | For chat threads: `{clientId,text,attachments?,memoryIds?,replyTo?}`. Server selects bound agents; caller cannot redirect via `mode`, `connectionId` or `action`. Stores one user message and zero or more runs |
| `GET /api/approvals` | `{approvals,collaboration,planDrafts}` (pending owner schedule controls with updatedAt, resolved only through the versioned contact control endpoint); decisions pending first, with original `threadId`, `threadTitle`, accepted contact identity (or the linked provider contact for standalone cards), and public `source:{label,unverified,name,connectionId,botId,requestText,threadKind}`. `unverified` is true when the source could not be confirmed, so the client treats the placeholder `label` as data instead of a provider name. Bot IDs come only from the owned native source; request text comes only from the decision's run/message binding. Missing records return null fields. Choices still use `/api/decisions/:id` with current version and a separate idempotent request |

For personal group chats, an Agent may return `{"action":"reply","text":"…","replyTo":"<message id>"}`. Each Agent chooses independently. The target must be in its supplied group history and still readable at publication. An unavailable target drops the quote and keeps the reply. The triggering run retains its original message ID. Reactions and silence do not accept a quote.

Personal Messenger may include `steerRunId` on `POST /api/threads/:id/messages` to offer an ordinary owner text follow-up to that running local Codex turn. Normal admission, client idempotency and FIFO apply. The native adapter requires matching execution, persona, workspace and material scope. Quotes, files, project work, pending approvals, other adapters and stale targets use the existing queue. A transferred message has `steering: {runId, state: "sending" | "accepted" | "unknown"}` instead of a second run. Accepted means the native turn acknowledged the input. A definitive invalid-request or unsupported-method refusal restores the queued run. Ambiguous delivery is never automatically resubmitted.

Local direct replies may contain several messages per run. `progress.bubbles?` partitions the current draft while `progress.text` remains compatible. An explicit public Codex update has `agentUpdate: true` and its own message ID. Only the final reply ends the live slot. The last final bubble references the single full Markdown artifact.

The personal workspace's `GET /api/threads/:id` can include `localTextSendClientIds` for messages committed through that thread's Messenger endpoint. Each ID corresponds to a user message in the returned timeline. The renderer uses the IDs to reconcile pending messages with committed history. The receipt index is written in the same transaction as the message and is kept separate from stored message bodies. Older messages can omit receipts.

The personal workspace's thread snapshots include `timelineOrder` as an object keyed by typed row identities. Each value has `sequence` and `at`. The same SQLite transaction registers new persisted messages, accepted runs, published approvals and plans, deliveries and shares. Edits and progress updates keep their original sequence. Older records may have no sequence and use their saved dates. A work's delivery position is assigned when the finished version is saved. A share's `publicationVersion` stays fixed when only its access version changes. Invitee projections include only visible message and run identities and number those positions without private gaps.


`collaboration` lists pending and resolved group creation proposals and owner capability-review summaries by conversation. Proposal cards include stored creation and decision timestamps if available. A resolved proposal whose sources are no longer visible carries `contentRestricted:true` and a redacted card with its decision state. Capability summaries include request ID, requester, state, and known dates. The original proposal and capability endpoints enforce version and audience checks. Local Friends response commands from the inbox include `expectedProfileCode`; the proxy compares it with its current identity and does not forward the field. Matrix approval commands bind to the account that presented them. Reject and withdraw additionally check the relevant invitation state in the Matrix runtime. See [approval source boundaries](personal/approval-center.md).

Native Matrix `status` also returns resolved inbound Agent calls in `agentApprovals` for the current Matrix owner. A resolved call carries the stored approval decision `{action:"allow"|"deny", decidedAt, duration?, workspaceFiles?}` and its independent call state. The authorized file references contain paths and revisions. The decision remains visible in the local owner's history after execution or channel closure. Calls that reused a grant have no separate approval decision.

Friends `card-inbox` includes the current visitor request's message creation time `requestedAt` and stored choice `decision` when available. An ended explicit allow can return `status:"expired"` while the record remains visible to the same card owner and device under existing retention.

The native `owner-agent-activity` command binds to the calling Matrix account and source device. With no session identifier it returns sharing, grant and conversation summaries. With a conversation identifier and optional before cursor it returns a page of shared message text and replies accepted by the Matrix server for delivery. The native `agent-share-one` command applies a versioned change for one Agent in a verified friend channel.

`POST /api/memories` returns the existing entry for an identical `clientId` and payload while the entry exists. If it was deleted, replay returns HTTP 409 (`memory_removed`) and does not recreate it. The open editor retains the text. A subsequent explicit save uses a new client ID.

Contacts have unique 2–32 character lowercase handles (`[a-z][a-z0-9_-]{1,31}`), an identity version and `availability` (`ready|configuration_required|unsupported|not_installed|login_required|disconnected|local_only|self`). Names are at most 80 characters, descriptions 300, persona instructions 3000. Discovered contacts retain the complete provider label as `sourceName` and its naming policy as `nameSource:"provider"|"custom"`. Provider labels use a short heading where available, otherwise a service label plus six stable identifier characters; automatic names occupy at most 28 display units (ASCII one, other graphemes two). Saving an explicit name pins it as custom. Legacy edited or ambiguous names are preserved. Discovery increments the identity version when it changes the visible name, without rewriting accepted snapshots. This version discovers Codex, Claude Code, Pi, Gemini CLI and OpenCode; Codex, Claude and Pi have executable local adapters. A connection removed later remains a visibly disconnected contact rather than silently rebinding it.

Private address-book labels use `GET /api/contact-labels` and `POST /api/contact-labels`. Both return `{revision,labels:[{id,name}],assignments:{[target]:labelIds}}`. Mutations accept `{action:"assign",target,name}`, `{action:"unassign",target,labelId}`, `{action:"rename",labelId,name}` or `{action:"delete",labelId}`, without `clientId`. The editor sends the snapshot’s nonnegative integer `expectedRevision` with rename and delete. The transaction rejects stale edits with HTTP 409 (`contact_label_changed`). Older clients may omit it. Assigning a normalized name reuses its ID. Deleting removes the label and all its assignments atomically. The target is a JSON-encoded identity tuple scoped to the local profile or the active Matrix or Friends identity. Labels remain in the personal workspace database and are excluded from shared profiles and messages.

The personal owner UI reads `GET /api/threads/<id>/progress` on `{ threadId, progressOnly: true }` invalidations. The fixed desktop GET and local HTTP route return a no-store snapshot `{ threadId, runs: [{ id, startedAt, progress }] }`. The renderer only overlays matching active attempts. A normal thread read owns lifecycle changes, published history, read position and recovery. The notification itself contains no text.

For local private groups the worker keeps tentative text in memory for the active run only. The owner may preview a leading `{"action":"reply","text":"…` string after a fresh publication check. Unsupported field order and incomplete escapes wait for later output. The ordinary thread record, guest and companion projections never receive these drafts. Only the final participation parser can publish a message, reaction or silence.

Private agents respond directly. Groups default to `auto`: available members receive owner messages, and local agents independently return a validated reply, reaction or silence decision based on persona, conversation and explicit `@handle`/reply attention. Silence and reactions complete without a text message or document artifact; malformed output remains a failure. Explicit `mention`, `always` and `manual` policies remain available, with `@all` for executable members; paused members never auto-respond. Agent replies never enqueue agents. Unavailable or uncertain broadcast members are skipped with `message.skippedContacts`; a direct or explicit unavailable target returns 409 before accepting the message. Per-agent lanes let other members continue while one awaits approval or reconciliation; a new addressed message invalidates only that agent's old previews. The same run keeps its accepted persona, participants, visibility boundary and backend on retry. Accepted A2A contact chat sends the filtered conversation/identity payload (plain text for ordinary native-service DMs as described above) directly, without a decision or approval card; ordinary remote replies use the same plain reply presentation as local agents. A private endpoint/credential snapshot is captured at acceptance and preserved on retry; a changed binding blocks dispatch. Existing pending decisions, legacy task forwarding and MCP tool calls retain exact approvals. MCP planning uses the same filtered context. Joining does not grant earlier history or other conversations. Prompt boundaries do not override the CLI's actual configured plugin permissions.

In an unpublished local group, the owner's leading single `@handle` or reply to an Agent addresses that member. A clear follow-up can reuse the previous reply when one Agent answered the preceding turn. Explicit multi-stage owner assignments select enabled local Agents and return the original message with durable runs containing `groupTask:{instruction,step,total,prerequisiteRunIds}`. A run with prerequisites waits for its prior runs to complete with visible text. A missing prerequisite result or an ineligible assignee blocks the run. Use the original run for receipt reconciliation. A fresh owner message is required for another execution of a blocked assignment.

IM reading uses one durable queue with up to three independent invocations by default. Each conversation/agent retains order; accepted A2A/MCP endpoints share conservative active session lanes. Pending approval does not occupy a worker slot. A contact chat cannot submit across unknown work on the same accepted endpoint (including legacy work), and legacy submissions cannot cross contact-chat uncertainty. Independently approved legacy task-to-task behavior remains compatible. Original-task read-only reconciliation may cross historical unknown barriers but still holds the active session lane. Legacy dynamic routing and approved artifact creation steps retain exclusive execution. Endpoint ownership comes from private accepted transport snapshots, not later connection edits.

`GET /api/im/settings` returns `{version,allowSilence}` (default true); `POST /api/im/settings` takes `{version,allowSilence,clientId}`. `POST /api/chats` and `POST /api/chats/:id` accept optional `allowSilence:boolean|null` (null inherits IM settings). Each accepted contact run freezes `imPolicy`; `always` requires a response. Auto local groups require `{action:"reply",text}`, `{action:"reaction",emoji}`, or `{action:"silence",reason}`. Ordinary direct/explicit local replies and remote chat remain Markdown compatible; contact chat may use supported reaction/silence envelopes. Silence disabled rejects a silence envelope instead of fabricating a reply. Failures never become silence.

`POST /api/threads/:id/reactions {messageId,emoji,active,clientId}` adds/removes only the owner's reaction and is idempotent. Supported emoji are `👍 ❤️ 😂 🎉 🤔 👀 ✅`. Agent reaction output targets only its run's input message, deduplicates by actor/emoji and preserves identity/run/audience records. Reactions carry source dependencies through later readers; final publication rechecks artifact authorization and membership epoch. They do not wake agents.

At dispatch each contact run records `inputReceipt:{state:"supplied",messageIds,suppliedAt}` for its exact visible context. Valid completion changes it to `acknowledged` with `acknowledgedAt`; startup, transport acceptance, errors and cancellation do not acknowledge reading. The receipt records supplied context and a valid response, not semantic understanding. Dispatch may include already published peers answering the same input without waiting for unfinished peers. Later owner messages, pre-join material, other chats and excluded audiences remain invisible. Membership epochs prevent old output from reaching a removed/rejoined member.

Local address-book contacts and the messages in their local conversations stay on this Mac. `deliveryState:"local_only"` is not remote delivery. Existing task threads continue in the same IM shell through their original `/api/threads/:id/messages` endpoint. Old `?workspace=tasks&thread=:id` links open that same shell. Their old draft keys are retained as backups; the renderer reconstructs original unconfirmed requests without changing their clientId, fingerprint, memory snapshot or create/message route.

### Local contact adoption

`POST /api/contacts/local` accepts `{agentIds,clientId,recheck?,cancel?}` for 1–5 local CLI or ACP candidates. The owner action validates the entire selection, sends each new assistant a short random challenge in a temporary directory, then rechecks the selected execution settings before atomically adopting the stable contacts. The check may consume provider quota. It supplies no Pile In chat, project contents or tools. The provider can keep its own records. Only a matching text response passes. A suggested example is selected from a fixed list and grants no access. For discovered local assistants, `lastReplyAt` reports the latest successful check or completed chat for the current execution settings. A more recent failure can leave that date visible while removing the online badge. The public contact’s `replyCheck` contains the time and example for the tested configuration. After a failed reply attempt, the public contact can include a localized `replyIssue` for the tested configuration. Only a predefined category is stored on the contact. A newer chat result or configuration change supersedes that warning. Cancellation received before a delayed first request settles that client ID without launching a probe. Saving a model via the versioned contact endpoint never adopts the candidate or sends a prompt. A setting incompatible with the current discovered profile returns `invalid_local_configuration` without changing the contact version. Reopening an adopted contact does not invoke the model. Set `recheck:true` for an explicit new test.

Only the selected adapters are rechecked before and after a registration challenge. A Codex text check uses a short, temporary instruction file and omits skill and optional tool context. For the version-pinned file login and supported OpenAI transport it uses an empty CLI home linked to the same login and preserves the service tier. Other transports retain their owning configuration. The selected model, provider, effort and ordinary chats are unchanged.

A 200 returns `{contacts}`. A successful receipt retains IDs only and replays the current projection without a new model call. On 202 `{pending:true}`, repeat the same request and client ID to collect the outcome, or include `cancel:true` to request cancellation. An interrupted request is never automatically dispatched again. If a stop cannot be confirmed, Pile In retains the process record and blocks reuse of that executor and workspace switching until the process has exited. A settled rejection (409) leaves existing contacts intact and a new manual test needs a new key. Reusing a key with different input returns 409. Unknown fields return 400.

`GET /api/contacts` remains the complete contact/backend inventory for editors and compatibility. Newly discovered local contacts have `added:false` until selected; ordinary address books and member pickers omit those candidates. Existing records without this flag retain visibility (`added:true` on sync), including unavailable contacts and prior chats. Creating an empty direct chat leaves a local candidate unadopted. Roles keep separate IDs and can reuse an unadopted backend. Discovery never overwrites user names, instructions or model preferences.

The shared Agent card reads `agentInfo:{model,provider,thinking,source,checkedAt,quota}` for local assistants, enrolled nodes and direct A2A services. These are next-message configuration or dated service observations, not execution proof. Missing fields remain unknown. Offline observations retain their original timestamps. MCP cards describe the explicit local chat backend; tool-service quotas are not inferred.

`quota` contains `status:available|unavailable`, optional provider, source, checkedAt, reason, up to eight `windows:[{remainingPercent,windowMinutes,resetsAt}]` and optional `credits:{unlimited,balance}`. Percentages, windows, resets and credits come only from a service response; zero remaining is a valid value. Unknown, unsupported, failed reads and provider-managed quotas have distinct descriptions. No currency, price, account identity or inference entitlement is inferred. Fixed models from a different provider do not inherit the default provider quota.

`POST /api/contacts/:id/info {}` explicitly rereads that contact and returns its public contact projection. Nonempty bodies are rejected. Concurrent reads of one contact coalesce. Local metadata uses bounded discovery; Codex quota has a 60-second cache, bypassed by explicit card refresh, and uses only app-server `initialize`, `initialized`, `account/read` and `account/rateLimits/read`, with no thread, prompt, tool invocation or provider change. Codex quota is queried only for the default OpenAI provider and detected login. Other adapters report unsupported unless they supply usage metadata. Node reads refresh the authenticated directory; direct A2A reads the original same-origin card and requires the endpoint and connection credential binding to remain unchanged. Failed remote reads preserve previous observations; the UI offers retry and does not reset their timestamps.

The local contact projection may include `agentOrigin:local|remote-device|friend|service` and `localCodexAccount:{plan,historyAvailable}` for a local OpenAI Codex binding. `GET /api/contacts/:id/usage` reads that account through the bounded local Codex CLI, rejecting responses after a binding change. It returns `{checkedAt,days:[{date,tokens}]}` with service-reported totals for the last seven UTC dates, including today. Missing days remain absent. The UI fetches history on expansion. Guest cards and device directories receive neither the account summary nor history.

Node manifests and direct A2A cards may include optional `agentInfo` using the shape above. This is a Pile In metadata extension, not a requirement of the A2A standard. Projection rejects malformed values and excludes raw account IDs, tokens, headers and provider payloads. Both source and receiving Pile In must support the extension to show remote configuration; old peers remain compatible with unknown fields. No new execution capability follows from advertising metadata.

### Personal discovery and quick connections

| Route | Request / response |
| --- | --- |
| `GET /api/integrations` | `{checkedAt,agents,selectedLocalAgentId,presets,ccSwitch,refreshing?,refreshFailed?}`; fixed Codex/Claude/Pi/Gemini/OpenCode discovery, Codex/Claude/Pi executable adapters |
| `POST /api/integrations/refresh` | `{}` waits for local discovery. `{background:true,changedOnly?:boolean}` returns a snapshot while the native registry updates individual assistants. Foreground checks use `changedOnly:true` |
| `POST /api/integrations/local/:id` | `{}`, `id` only `codex`, `claude` or `pi` → `{selectedLocalAgentId}`; requires installed, supported and auth `configured`, otherwise 409 |
| `POST /api/integrations/local/pi/identity` | `{}` → explicit bounded preview `{instructions,sources,truncated}` from only Pi global `SYSTEM.md` / `APPEND_SYSTEM.md`; no arbitrary paths or automatic import |
| `POST /api/integrations/preview` | `{url,token?,expectedType?}`, where `expectedType` is only `a2a` → `{type,name,url,description?,skills:[{name,description?}],routing?:{protocolBinding,protocolVersion,tenant?},requiresAuth,paymentDeclared,connectionId?,previewKey}` (200) |
| `POST /api/integrations/connect` | `{url,token?,previewKey,clientId?}`, `{presetId,token?,clientId?}`, or legacy `{url,token?,clientId?,expectedType?,name?}` → public connection (201). Confirmed MCP previews and presets also return `quickBinding` for chat-scoped authorization. An `oauth` preset returns `preset_requires_oauth`; a `token` preset requires `token`. |

Desktop bootstrap starts a workspace registry. The optional `inventoryRevision` on the contacts list lets a visible picker follow configuration changes. Contact and integration lists then read its current observations without invoking assistant CLIs. During refresh the picker can read partial snapshots until `refreshing` clears. Local installation and account configuration are checked separately from a real response. Changes invalidate only the affected adapter. A change in a recognized account starts a fresh execution generation, and an ACP assistant with unknown login can retain a historical reply date without an online badge. Desktop quota is held in memory. While the local account scope is unconfirmed, list responses withhold balances and proof. A legacy check with no matching account observation cannot verify a newly recognized account. Targeted lookup of a removed ACP invalidates its old launch without retiring unrelated entries. Neither focus nor directory refresh sends a model prompt or requests fresh quota. Use the explicit contact info action to read quota.

Each discovery agent contains `{id,name,installed,version,auth:{status,method?},execution:{supported,reason?},setupUrl,loginCommandId,profile,quota}`. Profile projects only model/provider/thinking metadata, catalog-supported effort levels and a public version; never API headers or credentials. Auth status is `configured|required|unknown|unsupported`; it does not prove account ownership, quota or network validity. Raw probe output, executable paths and credentials are not returned. Presets contain `{id,name,description,account,auth,website?,category?,registry?:{name,version},connectionId|null,authorization?}` with `auth: "none" | "oauth" | "token"`. The server owns [pinned HTTPS endpoints](../apps/personal/server/integrations.mjs). See [catalog maintenance](personal/integration-catalog.md) for admission and compatibility checks. Adding a public preset initializes MCP and lists tools, without calling a tool; a token preset accepts only its own token and rejects an address of its own, and an OAuth preset is connected through `/api/integrations/oauth/start`. `authorization` reports a saved OAuth connection that needs reauthorization.

A custom URL tries a bounded same-origin Agent Card before MCP initialization/tool discovery. A card is metadata, not account proof or an executed task. Cross-origin advertised endpoints are rejected. Remote URLs require HTTPS; HTTP is allowed only on loopback, and credentials/query/fragment in URLs are rejected. `token` is optional: omit it or use `""` for no Bearer; explicit JSON `null`, whitespace, controls, non-ASCII or strings outside 8–8000 characters return 400. Existing advanced `POST /api/connections` remains available. Connection creation with the same optional `clientId` replays its accepted receipt; changed input returns 409. Concurrent identical quick-connect requests share discovery; a saved receipt is replayed before new remote probing. Discovery refresh and selecting the default do not require a `clientId`.

Preview reads Agent Card metadata or performs MCP initialization and `tools/list` with credentials held in memory. Its display URL is the resolved endpoint. Confirmation submits the original input URL and the same token. The five-minute preview key binds the request to the detected protocol, endpoint, A2A binding/version/tenant or MCP version, and displayed authentication/payment status. Confirmation verifies the A2A route before making authenticated requests to derived endpoints. It rechecks other reviewed values before saving and returns `integration_preview_changed` (409) for an invalid, expired, or changed preview. A previously saved endpoint with the same protocol and credential returns its `connectionId`. Confirming an existing MCP connection preserves its current session and approvals.

Discovery challenges return `integration_auth_required` or `integration_auth_rejected` (401) and `integration_payment_required` (402). An MCP service that refuses the handshake answers `integration_auth_required` (401) with a message that offers browser authorization as well as a token, both in preview and when a connection is added by hand, and carries `error.hint: "browser_authorization"` so a client offers that second route without reading the message, which is rendered in the language of the request; a supplied token the service refuses answers `integration_auth_rejected` (401), offering both routes when a connection is added by hand and only asking for the token to be checked in preview. Nothing is saved and nothing was executed. An Agent Card with mandatory authentication must offer a supported HTTP Bearer alternative. OAuth-only, API-key-only, combined mandatory schemes, and undefined schemes return `unsupported_a2a_auth`. A public Agent Card can advertise authentication without challenging metadata requests. Reading it cannot prove a token authorizes Agent tasks. An optional x402 extension or declared paid tier sets `paymentDeclared`. An unsupported mandatory A2A extension or binding returns its own error. An explicit Agent Card URL with missing metadata returns `agent_card_unavailable`. Preview and confirmation perform zero Agent tasks, MCP tool calls, or payments. [A2A security requirements](https://a2a-protocol.org/v1.0.1/specification/) · [x402 A2A extension](https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.1/spec.md) · [A2A Registry payment declarations](https://www.a2a-registry.org/resources/guide/payment)

### Fixed native connection actions

`nativeIntegration` is a separate trusted-top-frame IPC capability, not an HTTP endpoint. It rejects extra fields and unknown actions; flow/choice/instance identifiers are bounded opaque strings. `submit.value` is a bounded string, not a command or URL to execute. Main owns personal-service sessions, registers A2A connections with its own backend, and reports ready only after registration. `reconnect` re-registers the named existing native instance; it does not mint a new account or blindly resend a task. `open` requires `canOpen`; `remove` preserves instances with active or unresolved work. A cancel racing with completed login can return ready and tell the user to disconnect the established instance instead.

Native catalog/progress/ready replies contain safe identifiers and labels, not saved service credentials, A2A tokens or A2A endpoint URLs. A user may explicitly submit a new key through a transient password input; it crosses the fixed IPC once and is not part of UI recovery storage or model context. Ordinary public connection records still expose their configured URL without a token. Native `local-login` runs only the fixed vendor login for Codex/Claude; status/cancel target its owned flow, and login completion is followed by fresh discovery, not an account-ownership claim. Auxiliary web clients do not gain this native capability. Lifecycle, isolation and nonreplay details are in [the connector contract](connectors.md#personal-workspace-native-services).

Public connections expose `auth:{type:"none"|"bearer",configured,identityVerified:false}`. Approval identity is `{label,authentication,identityVerified:false}`; the label is not account proof. For a native loopback connection, the UI names the personal Agent and says it connects through this Mac, keeping the full URL in technical details. Its local Bearer authenticates the adapter, not independent ownership of the provider account. A private credential/version binding prevents an old decision from changing identity. Tokens and private references are never public records or model inputs. Data belongs to the selected local personal workspace, without importing Matrix auth. See the [backend API, routing, vault and receipt contract](../apps/personal/server/README.md) for complete request shapes and verification scope. The auxiliary web service uses these `/api` endpoints directly with loopback checks; it is not the native renderer transport.

## Retained Matrix REST API (v1)

The remaining contract applies to `AGENTSTUDIO_WORKSPACE=matrix` and the Expo client.

Base URL: `AGENTSTUDIO_SERVER_URL`, for example `http://127.0.0.1:18090`. All bodies are JSON. Timestamps are RFC 3339 UTC strings. IDs are opaque strings.

## Conventions

- Auth header: `Authorization: Bearer <access_token>`. Every `/v1/*` route requires it except `/v1/auth/*`, `/v1/networks`, `/v1/health` and `/v1/dev/*`.
- Errors use one shape: `{"error": {"code": "snake_case", "message": "Human text"}}`. Codes and statuses:

  | Status | Code |
  |---|---|
  | 400 | `bad_request` |
  | 401 | `unauthenticated` |
  | 403 | `forbidden` |
  | 404 | `not_found` |
  | 409 | `version_conflict` |
  | 410 | `expired` |
  | 422 | `invalid_code` |
  | 429 | `rate_limited` |
  | 502 | `upstream_error` |

- Optimistic concurrency: mutating approvals and tasks requires the current `version`. A stale version returns 409 with the current object in `error.current`.
- Idempotency: a repeated `idempotency_key` for the same user and route returns the original result.
- CORS: the API allows the origins in `AGENTSTUDIO_ALLOWED_ORIGINS` (comma list). Dev mode also allows `http://127.0.0.1:*`, `http://localhost:*` and `null`. The desktop renderer may run from `file://`.
- `/_matrix/*` is reverse-proxied to Synapse unchanged. Clients pass `matrix.homeserver_url` (= base URL) to matrix-js-sdk.

## Health and dev

- `GET /v1/health` returns `{"ok": true, "synapse": true, "bridges": {"demo": true, "agentstudio-agents": true}}`.
- `GET /v1/dev/outbox?email=<email>` returns `{"messages": [{"to", "subject", "code", "sent_at"}]}`, newest first. It exists only when `AGENTSTUDIO_DEV=1`. E2e reads sign-in codes from it.

## Auth

The flow is email code sign-in. Codes are 6 digits, valid for 10 minutes, and stored hashed. A new code is allowed after 30 seconds.

- `POST /v1/auth/email/start {email}` returns 204. In dev mode the mail goes to the dev outbox and to the log.
- `POST /v1/auth/email/verify {email, code, device_name}` returns a `Session`. On a user's first sign-in the API creates the user and its Matrix account.
- `POST /v1/auth/local {device_name}` returns a `Session` for the person on this Mac, without an email code. Only in local mode (`AGENTSTUDIO_LOCAL=1`, which `GET /v1/health` reports as `local: true`), and only for requests from the same machine that no proxy forwarded. The account is always `you@agentstudio.local`.
- `POST /v1/auth/refresh {refresh_token}` returns a `Session`. The refresh token rotates; reusing an old one revokes the session.
- `POST /v1/auth/logout` returns 204. It revokes the session and logs out the Matrix device.
- `GET /v1/me` returns `{"user": User}`.

```ts
type User = { id: string; email: string; matrix_user_id: string; created_at: string }
type Session = {
  session_id: string
  access_token: string          // short-lived, 15 min
  access_expires_at: string
  refresh_token: string         // 60 days; clients keep it in secure storage
  user: User
  matrix: { homeserver_url: string; user_id: string; device_id: string; access_token: string }
}
```

The Matrix account is `@u_<user id>:agentstudio.local`. The API logs in to Synapse with `org.matrix.login.jwt`, signed with `SYNAPSE_JWT_SECRET`, `sub` = localpart. Synapse auto-registers the user and gives each session its own device.

## Networks and connections

Connections are proxied to mautrix bridgev2 provisioning (`/_matrix/provision/v3/...`, shared secret, `user_id` = the caller's Matrix ID). The API adds a `connection_id` and stores connections.

- `GET /v1/networks` returns `{"networks": [Network]}`.
- `GET /v1/connections` returns `{"connections": [Connection]}`.
- `POST /v1/connections/{network}/logins {flow_id}` returns `{"process_id", "step": LoginStep}`.
- `POST /v1/connections/logins/{process_id}/steps/{step_id} {"fields"?: {id: value}, "cookies"?: {id: value}}` returns `{"step": LoginStep}`.
- `POST /v1/connections/logins/{process_id}/steps/{step_id}/wait` returns `{"step": LoginStep}`. This is a long poll for `display_and_wait`, up to 60 s. On timeout it returns the unchanged step; the client polls again.
- `DELETE /v1/connections/{connection_id}` returns 204. It logs out the bridge login and marks the connection removed. Agents on the connection are paused.

```ts
type Network = {
  id: string                    // "demo" | "agentstudio-agents" | "whatsapp" | ...
  name: string                  // "Demo", "Agents", "WhatsApp"
  kind: "chat" | "agent"
  bot_mxid: string
  available: boolean            // bridge reachable
  flows: { id: string; name: string; description: string }[]
}
type Connection = {
  id: string                    // "<network>:<user_login_id>"
  network: string
  remote_name: string           // e.g. "Demo account", "Concierge"
  state: "connecting" | "connected" | "bad_credentials" | "transient_disconnect" | "logged_out"
  state_message?: string
  created_at: string; updated_at: string
}
type LoginStep = {                // mirrors bridgev2 LoginStep, plus AgentRoom's connection_id
  type: "user_input" | "display_and_wait" | "cookies" | "complete"
  step_id: string
  instructions?: string
  user_input?: { fields: { type: "username" | "phone_number" | "email" | "password" | "2fa_code" | "token" | "url" | "domain" | "select"; id: string; name: string; description?: string; default_value?: string; options?: string[] }[] }
  display_and_wait?: { type: "qr" | "emoji" | "code" | "nothing"; data?: string }
  cookies?: { url: string; user_agent?: string; fields: { id: string; required: boolean }[]; extract_js?: string }
  complete?: { user_login_id: string; connection_id: string }
}
```

## Agents

An agent is a contact backed by the `agentstudio-agents` bridge, one agent per connection. The bridge registers agents through the internal API.

- `GET /v1/agents` returns `{"agents": [Agent]}`.
- `PUT /v1/agents/{agent_id}/consent {ask_without_preview: boolean}` returns `Agent`. The setting is per user; "don't ask again" sets it to true.

```ts
type Agent = {
  id: string                    // "<connection_id>"
  connection_id: string
  name: string; description?: string; avatar_url?: string
  room_id: string | null        // the DM room with the agent ghost
  capabilities: ("chat" | "ask" | "approvals")[]
  status: "idle" | "working" | "offline"; status_text?: string
  pending_approvals: number
  consent: { ask_without_preview: boolean }
}
```

## Approvals

- `GET /v1/approvals?state=pending|all` returns `{"approvals": [Approval]}`, newest first. The default is `pending`.
- `GET /v1/approvals/{id}` returns `Approval`.
- `POST /v1/approvals/{id}/decision {choice, version, idempotency_key}` returns `Approval`. It sets state `decided`, delivery `queued`, then delivers to the bridge synchronously (5 s timeout). Delivery ends as `delivered` or `failed`. A decision after `expires_at` returns 410.

```ts
type Approval = {
  id: string; version: number
  agent_id: string; agent_name: string
  room_id: string | null; event_id: string | null   // the card message in the agent room
  title: string                 // "Book the 6pm flight to Toronto for $412?"
  summary?: string
  details: { label: string; value: string }[]
  choices: { key: string; label: string; category: "approve" | "deny" }[]
  state: "pending" | "decided" | "expired" | "cancelled"
  decision: { choice: string; decided_at: string } | null
  delivery_state: "queued" | "delivered" | "failed" | null
  expires_at: string | null
  created_at: string; updated_at: string
}
```

## Tasks ("Ask an agent")

The client creates the task, then sends the ask message into the agent's room. The message has content key `com.agentstudio.ask` with `task_id`; see `docs/matrix-events.md`. The bridge forwards the ask to the agent. Draft replies come back as a `com.agentstudio.drafts` message, and the bridge marks the task `answered`.

- `POST /v1/tasks {agent_id, idempotency_key, request_text, origin, title?}` returns `Task` with state `pending`. `title` is the anchor message text (the API keeps its first line, 80 chars max); without it the title comes from `request_text`.
- `GET /v1/tasks?state=open|all` returns `{"tasks": [Task]}`. `open` means `pending` + `answered`.
- `POST /v1/tasks/{id}/sent {version, draft_index}` returns `Task` with state `done`. The user sent a draft back to the origin chat.
- `POST /v1/tasks/{id}/cancel {version}` returns `Task` with state `cancelled`.

```ts
type Task = {
  id: string; version: number
  agent_id: string; agent_name: string
  state: "pending" | "answered" | "done" | "cancelled" | "failed"
  title: string                 // first line of the anchor message, 80 chars max
  request_text: string
  origin: { room_id: string; network: string; chat_name: string; anchor_event_id: string }
  answer: { event_id: string; drafts: { text: string }[] } | null
  sent_draft_index: number | null
  created_at: string; updated_at: string
}
```

## Internal API (bridges only)

Internal routes authenticate with `Authorization: Bearer <AGENTSTUDIO_INTERNAL_SECRET>` and are never exposed through CORS.

- `POST /internal/v1/bridge-state` receives bridgev2 `status_endpoint` posts (BridgeState JSON, which includes `user_id`, `remote_id`, `remote_name`, `state_event`). The API upserts the connection state. Exception to the internal secret: bridgev2 authenticates this call with its appservice `as_token`, so the API accepts any configured bridge `as_token` here.
- `PUT /internal/v1/agents {owner_mxid, connection_id, name, description?, avatar_url?, capabilities, room_id?}` upserts an agent and returns `Agent`.
- `PATCH /internal/v1/agents/{agent_id} {status?, status_text?, room_id?}` returns `Agent`.
- `POST /internal/v1/approvals {owner_mxid, agent_id, external_id, title, summary?, details, choices, expires_at?, room_id?, event_id?}` returns `Approval`. It is idempotent on (agent_id, external_id).
- `PATCH /internal/v1/approvals/{id} {room_id?, event_id?, state?: "cancelled"}` returns `Approval`.
- `POST /internal/v1/tasks/{id}/answer {event_id, drafts}` returns `Task` with state `answered`.
- `POST /internal/v1/tasks/{id}/fail {reason}` returns `Task` with state `failed`.

The API calls the agents bridge with the same internal secret:

- `POST {AGENTS_BRIDGE_URL}/agentstudio/internal/v1/approval-decisions {approval_id, agent_id, external_id, choice}` returns 200 when delivered to the agent.

## Security notes (v0.1)

- Access tokens are HMAC-SHA256 JWTs (`AGENTSTUDIO_TOKEN_SECRET`). Refresh tokens and email codes are stored only as SHA-256 hashes.
- Matrix tokens are minted per session. Logging out deletes the Matrix device.
- Agent tokens and bridge credentials live in the bridge databases. Message bodies and tokens are never logged.

### Live local conversations (GET-485)

Contact `configuration` is `{modelMode:"follow"|"fixed",provider?,model?,thinking:"follow"|supportedLevel}`; fixed models require provider and model. Only documented scalar fields are accepted. `icon` is one of `auto|spark|code|research|write|compass|brain|person`. Public contacts expose `profile`, the resolved next-message `execution`, or `configurationError` with `configuration_required`. Discovery rereads saved defaults; explicit refresh also refreshes the available catalog. Pi terminal-only model changes must be saved as startup defaults or selected independently on the contact.

Codex follows the configured CLI model or the default advertised by its model catalog. Its `thinking:"follow"` uses the shallowest advertised effort for the selected model, with `low` when model capabilities are unavailable. When the built-in provider has no configured model or catalog result, the CLI chooses its default at execution. Explicit per-contact selections apply to future messages; queued or running messages retain their accepted execution snapshots.

Accepted local contact and scratch runs freeze `executionSnapshot:{agentId,provider,model,thinking,modelPolicy,thinkingPolicy,configurationVersion}`; retry preserves it. Updating settings affects subsequent acceptance, never a queued invocation. Existing legacy runs without a snapshot retain compatibility behavior. No model/provider fallback is added. Pi compares the final response model/provider against the requested selection.

`run.progress:{phase,text,updatedAt}` contains credential-redacted visible answer text and a coarse phase in direct conversations, throttled to at most ten writes per second. Groups expose phases until final audience/provenance checks pass. It contains no private reasoning or tool parameters. SSE/IPC invalidation asks clients to reload facts. Partial text is not an artifact; only a successful final protocol result and settled process create a completed document. Cancellation/failure preserve unfinished text and precise run state. Causal context includes completed predecessor replies arriving after the follow-up was accepted, while still excluding future questions, post-join hidden content and other recipients.

### Local agent onboarding

| Method | Contract |
| --- | --- |
| `GET /api/agent-onboarding/context` | Bounded projection of role/group cards, recent group-owner messages and explicit memories; excludes DMs, credentials and other projects |
| `GET /api/agent-onboarding` | Latest 20 durable preparation jobs |
| `POST /api/agent-onboarding` | `{clientId,agentId,configuration?,goal?,includeRecentMessages?,includeMemories?}`; 202 queues an immutable context/model snapshot in the existing worker |
| `GET /api/agent-onboarding/:id` | Progress, probe result, accepted model, source references, inferred habits and role suggestions |
| `POST /api/agent-onboarding/:id/adopt` | `{clientId,suggestionId}`; creates exactly one contact per suggestion, pinned to the tested model. Does not add group membership |
| `POST /api/agent-onboarding/:id/cancel` | `{clientId}`; cancels this preparation only |

Preparation performs an actual random-challenge model probe before analysis, with no provider fallback. States: queued, probing, analyzing, completed, failed, cancelled, interrupted. Installation/auth detection is not probe evidence. Source text is untrusted; habit inferences require supplied message/memory sources. Roles cite supplied sources and optional existing groups. Analysis never writes contacts; explicit adoption is transactional and idempotent. Sources are capped at 48,000 characters plus bounded handles and metadata, with at most 30 role cards, 20 groups, 5 owner-message snippets of 600 characters per group and 20 memories of 600 characters. DMs/attachments are excluded. Hidden `purpose:agent_onboarding` threads reuse the existing queue and do not appear in the ordinary chat list; interrupted preparation is preserved without automatically retrying the provider.

### Desktop Agent working directory

The fixed desktop `chooseExecutionProject()` IPC opens the native directory picker. Main registers the chosen path through the active utility's private owner-bound channel and returns its project ID. The renderer sends no path. This registration is specific to local execution and does not update the Scout project preference.

`GET /api/contacts/:id/working-directory` and `GET /api/threads/:id/working-directory` return `{selection,effectiveProject,projects}`. Their corresponding POSTs accept `{clientId,selection}`. A registered project ID picks a directory, `null` selects the app-managed directory and thread-only `"inherit"` follows the Agent default. These preferences apply to eligible desktop Agent contacts and ordinary owner private chats.

The desktop sends an explicit `workingProjectId` with the message when a project is selected. Acceptance checks it against the available choice and stores the project ID and local binding on the run. A stale choice is rejected before message acceptance. Retries carry the original binding. The worker checks the registered directory identity before proceeding and stages attachments under its own data directory. Project selection uses the adapter's existing execution permissions. Managed ACP sessions scope reuse to the project, and local CLI runs with a selected directory use the chat's authorized context for that execution. Scheduled and shared flows keep their existing directory behavior.

The effective directory and manager entries include `available`, `state` (ready, offline, denied, needs_confirmation), `checkedAt`, `locationRevision` and, when known, `locatedAt`. Selecting an older registration without persistent identity requires a fresh native selection. Each owner re-enables cross-device use explicitly. Same-volume verified moves preserve the registration and its grants. A missing folder is never recreated.

For a single managed message send `managedOnce: true` alongside the expected non-null `workingProjectId`. The preference is unchanged. Ordinary sends to unavailable directories fail with HTTP 409 before acceptance. An identical receipt replay bypasses that check. The thread directory response includes `directoryFailureIds` so the timeline can label historical pre-dispatch failures and collapse superseded attempts. These IDs confer no retry permission. A generic retry of a superseded directory failure also returns HTTP 409. Only the latest eligible failure can expose `retryRunId` on that response. To explicitly redirect only this undelivered run, POST `{clientId,runId,retryWorkingProjectId}` to the thread retry endpoint. The target must match the current effective ID or managed null. The new run points to the old one via `directoryRetryOf` and reuses the original message. Remote, ambiguous, dispatched, superseded and cancelled attempts are ineligible. A thread can have one such latest attempt at a time.

#### Directory management, friend imports and other devices

Desktop-only `GET /api/working-directories` checks the registered filesystem identities on demand. Each row carries a local display name, path, availability, direct references, busy flag, same-account sharing status and optimistic revision. POST to that route with `{clientId,projectId,revision,action}`. Actions are `rename` (local display `name`), `enable` or `disable` for the current owner and source, `forget`, and `replace` with another registered `replacementId`. Forget drops direct preferences. Replace moves them to the selected ID. Neither operation moves files, alters independent Scout permissions, transfers a remote grant or rewrites an accepted run. Active runs block replacement/removal. Re-registering a forgotten directory creates a fresh registration generation. The chat and contact working-directory reads also return `defaultProject`.

In verified device conversations with template import explicitly enabled, the local `agent-template-import` command accepts an optional `workingProjectId`. The utility commits the version-checked identity files, new local role and optional Agent default together. The caller opens its own private chat. No working directory is sent to a friend. Review the text as instructions that can influence a local model and its tools. The import grants no access to a friend's account, memory, executable skills or tool credentials. Existing calls to a friend's running Agent remain separate.

Same-account workspace relay clients can request `directory-list` with an existing published Agent and source. Only enabled display names, opaque tags and eligible published Agent IDs return. Thread open/read responses may include up to 64 `directories` entries with name, tag and thread-specific key. The durable send's optional `directoryKey` travels with its encrypted payload and is part of the idempotency fingerprint. The sender stores targeted sends separately so older tabs cannot dispatch them without the key. A capable publisher signals `directories:true` on claim when offered `directoryDelivery`. A legacy publisher cannot consume a targeted send as plain text. The host validates the current owner, source, direct conversation, binding and directory grant at receipt, deferred dispatch and execution. Revocation blocks future use, without recalling data or terminating already launched processes. Unspecified sends retain the app-managed working directory. The service sees opted-in names and conversation data. No filesystem path or local registration ID is required in the directory protocol.

Deploy the matching Friends service before enabling cross-device selection on clients. Older services may reject the new list operation or omit the choices. No schema migration or automatic sharing is needed.

### Ordinary Agent chat attachments

For an existing private workspace chat, `POST /api/threads/:id/attachments` stages `{uploadId?,name,mime,data}`, where `data` is base64 and the decoded attachment limit is 20 MiB. The response and thread snapshots return a descriptor without bytes. Submit an attachment as `{mediaId}` in the regular message request. The owner may read the bytes from `GET /api/threads/:id/attachments/:mediaId` or discard an unsent draft with `DELETE` at the same path. A draft is bound to its chat and is consumed in the same transaction as the message. The existing exact-request retry returns the original receipt.

An owner message in a local Agent direct chat or private group can supply its current attachment content to the configured model of each participating Agent. The server checks the accepted message and audience before resolving bytes. The request projection is ephemeral and never changes the original attachment or its descriptor. See [media support and limits](personal/dsh.md#chat-media).

For a locally published account chat the desktop thread detail may include `accountAttachment` with `actorCode`, `sourceId`, `threadId`, `agentId` and `audience`. Echo this scope when staging media and sending the local message. The utility checks it against the current publisher and recipients before accepting a new write. An identical retry uses the original message receipt. Scout's `accountAttachmentIds` maps local attachment-bearing message IDs to their account history IDs. Neither field is forwarded to the Friends text queue. The local file APIs retain their existing scope for standalone chats.

For this turn, local Agents receive read-only copies in their own execution directory. The local chat tool `read_message_attachment` can read bounded bytes from this message by source ID. Codex and Pi receive native images, Claude receives images and PDFs, and ACP can receive supported image and audio blocks. File-capable direct A2A connections receive file parts. Ordinary owner direct A2A chats send only this turn’s inline text files, up to 8 KiB each and 16 KiB combined, with a 24 KiB serialized source limit. Legacy text-only integrations return an explicit compatibility error. Later turns receive attachment metadata from visible history. Public groups and legacy task routes continue to accept text sources.

### Matrix chat attachments

The personal desktop accepts `media-send` with `roomId`, `transactionId` and `media:{kind,name,mime,bytes,duration?}`. `bytes` is an ArrayBuffer up to 20 MiB. Media actions require the expected Matrix account and device. The Matrix runtime applies the joined encrypted-room send policy, uploads AES-CTR ciphertext without its original filename, then publishes an encrypted `m.image`, `m.audio` or `m.file` event with a Matrix v2 file descriptor. A retry in the current session reuses the transaction and the upload once the homeserver has acknowledged it.

The timeline returns display metadata only. `media-preview` and `media-save` accept `roomId` and an event ID from the current encrypted timeline. The runtime fetches the event's MXC through the signed-in homeserver and verifies its SHA-256 digest before decryption. The homeserver must serve the download directly over the authenticated Matrix endpoint. The desktop provides image and audio previews as local blobs and saves files through the system save dialog.

### Matrix message reactions

Desktop encrypted chat `send` accepts optional `mentionMxids` with up to ten distinct Matrix account IDs. This form requires the original `expectedAccount` and `expectedDeviceId`. The renderer checks each selected account is a joined member other than the sender, then writes `m.mentions.user_ids` into the encrypted message content. A timeline snapshot provides `mentionableMxids` for the active room. A retry confirms the same mention targets as the original send.

Desktop Matrix `timeline` returns up to 100 rows by default. For a joined encrypted room, `history: "older"` requests one earlier SDK page and `history: "expanded"` refreshes the expanded timeline. Both require `expectedAccount` and `expectedDeviceId`. The client filters decrypted messages locally, keeps the query out of IPC and uses `hasEarlier` to offer another page. Joined group summaries include up to nine member portraits. The active group timeline supplies `groupRoster` with joined members and invitation capability. Only inviters see pending invites and knock requests. `group-invite` binds the account, device, room and target MXID. Approving a knock also supplies its `requestId`, checked against the current membership event before inviting. The invited person joins separately.

Desktop Matrix IPC accepts `{action:"react",roomId,eventId,emoji,expectedAccount?}`. An emoji sets the signed-in account's reaction to an acknowledged, decrypted text or attachment event in the current room timeline. `emoji:null` removes that account's reactions to the event. The runtime uses the joined encrypted-room send policy, including acceptance for friend rooms, and derives every reaction ID it redacts from events authored by the current account. The palette is `👍 ❤️ 😂 🎉 🤔 👀 ✅`. A `timeline` or `react` snapshot can include `messages[].reactions[]` with `sender`, `senderName` and `emoji`.

### One-off Agent replies in Matrix private chats

Encrypted `send` can also carry `displayMentions`. Each entry matches an exact UTF-16 span of the original body and contains a public contact or Agent profile. A friend Agent can be requested with `agent-ask-in-room` and the original authored body, using the same account/device fence as the ordinary composer. Source admission requires a current reusable shared-call grant. Fresh mentions start without conversation history. A follow-up may include the exact room-published answer it replies to. When an anchor is absent from the live timeline, the source fetches and decrypts that individual event in the same room and checks its encrypted metadata.

Matrix groups add optional `groupAgentTargets` to `send`. The encrypted turn selects bounded exact owner, Agent and enable-event identities. `group-participation-set` controls the room's proactive policy, `group-public-agent-set` controls a member's Agent participation, and `group-public-agents-setup` lets room managers enable owner-bound settings on older private rooms. A group Agent grant is bound to its source device. The worker checks both durable local consent and the corresponding account-owned consent slot before execution or reply delivery. Proactive turns pick at most one opted-in target and use only the triggering message.

`own-agent-ask` carries `roomId`, a selected local `agentId`, `text`, and a stable `transactionId`. The native host verifies the accepted encrypted DM and dispatches only after Matrix acknowledges the matching human send. By default the Agent receives the explicit question alone. When the sender opts in by setting `includeHistory: true` for this message, the trusted Matrix runtime supplies up to 40 decrypted text messages with a 24 KB combined budget and participant attribution. It uses the part of the retained timeline in which both current participants were joined, up to but excluding the triggering event. If the retained timeline cannot prove that boundary, the Agent receives the explicit question alone. The accepted context is sealed in the local workspace until execution completes. Codex, Claude, and Pi use the normal IM conversation input and the selected persona. This scope permits the current chat and disables file and tool access. Codex uses the isolation adapter's compatible file authentication and built-in provider.

The native host rechecks account, device, and membership before publishing the reply as encrypted `m.text` with `com.agentstudio.own_agent.v1` attribution. Plain text and incoming events cannot start an Agent. The local send ledger recovers an acknowledged original transaction and deduplicates the reply. Separate permanent Agent grants still use the existing directory and approval flows.

### Federated Agent directory

The source workspace owns a versioned selection for each accepted friend room and membership epoch. The owner action sends `{expectedVersion,selections:[{agentId,skillIds}]}` to the directory service. Empty selections clear the callable directory. Candidates come from adopted Agents with an approved shareable binding. The acceptance UI defaults to those candidates and leaves their skill approvals empty.

The Matrix friend profile receives a passive roster through the encrypted device channel after the friendship receipt and both memberships are confirmed. The receiving client checks the peer account's pinned master key and the current owner-signed device keys. A record carries an opaque source-local ID, name, portrait and one of `available`, `busy`, `waiting`, `offline`, `setup` or `unknown`. The roster lists adopted, visible Agents, including contacts without a conversation publication. A new roster replaces the older list from the same source device, including an empty roster. Status becomes `unknown` after ten minutes without refresh. The roster expires after thirty minutes. An explicit owner profile hide removes the Agent from discovery. The legacy name-only profile is sent on the same channel.

Owner directory updates may include `showAllFriendProfiles`. Setting it to `false` limits the passive roster to the room's selected Agents. Existing explicit per-friend selections keep that limit until the owner enables the complete roster. A request with only `expectedVersion` and `showAllFriendProfiles` updates visibility while preserving the conversation publications and grants.

The peer receives `{version:1,revision,cards}` with `agentId`, `publicationId`, `publicationVersion`, `name`, `avatar`, `capability` and last observed `availability`. The `friend-directory` frame omits skill names and identity/template data. Cross-signed peers may receive these fields in the original `directory` frame if the owner approves them. Group calls require cross-signing. Before a direct Agent call, the source resolves the publication against the current peer identity, room membership and Agent binding. The first call requires an owner decision. Removing a publication or changing its binding or privacy version prevents the old publication from granting access. An updated membership or source-device epoch starts with an empty directory.

Friends links created from the owner card store its name, description and appearance at creation. The owner can opt to include configured model, provider and thinking depth in a Desktop-created link. Existing links retain their saved profile. Authorized clients can request `nativePortrait: true` on `card-preview`, or fetch the same PNG for a currently visible directed invitation using `card-received-portrait {actorCode,cardId}`. The PNG is generated from the published avatar configuration.

### Owner Agent workspace

An adopted local Agent manages its own logical files in the owner workspace. `GET /api/contacts/:id/workspace` returns `{agentId,files}`. `POST` accepts `{clientId,path,text,expectedRevision}` and returns the saved `{path,text,revision,updatedAt}`. An absent file has revision `0`. A stale base returns 409. `GET /api/contacts/:id/workspace/soul` returns `{file}` with the current `SOUL.md` revision or `null` for the profile editor. The built-in guide supports this one optional file before backend binding and retains its built-in guide instructions. Paths identify documents in SQLite and accept the named root Markdown files and Markdown/text inside `memory`, `skills`, `tools`, `canvas`, `docs` and `blogs`.

At acceptance, an ordinary private owner direct run freezes the current `AGENTS.md`, `SOUL.md`, `IDENTITY.md`, `USER.md` and `MEMORY.md` revisions. `MEMORY.md` supplies up to the first 200 lines. Each file has a 12 KiB context budget. `GET /api/contacts/:id/workspace/index` returns `{files:[{path,revision,size}]}` for on-demand files. The same direct chat message API accepts `workspaceFiles:[{path,revision}]`. The `workspace_read` tool fetches those exact versions using its run-bound session. A nonempty `SOUL.md` revision takes precedence over legacy contact instructions on this route. An empty revision uses the basic contact persona. Shared guest conversations and groups have separate context boundaries.

`POST /api/contacts/:id/workspace/share-excerpt` accepts `{path,revision,start,end,text,actorCode,groupId,audienceVersion,clientId}` after the owner reviews the selected text and current Friends group members. The selection uses UTF-16 offsets and LF line endings from the saved `MEMORY.md` or `memory/` file. The initial submission verifies the latest saved revision and the exact selected text. The Friends service checks the reviewed audience from `group-view.shareAudience` atomically with message insertion. A matching retry can return `{groupId,messageId}` after a lost response or device restart. The renderer retains the pending request ID under an opaque hash of the exact approval so reopening the same selection and audience recovers the request.

`GET /api/contacts/:id/workspace/lifecycle` returns the initialization receipt and heartbeat policy. `POST /api/contacts/:id/workspace/bootstrap` with `{clientId}` queues one initialization using the saved `BOOTSTRAP.md`. Subsequent requests return that run's receipt. `POST /api/contacts/:id/workspace/heartbeat` accepts `{clientId,version,enabled,intervalMinutes}`. An enabled heartbeat queues the saved `HEARTBEAT.md` after each interval of 15–1440 minutes. It skips occupied slots, and disabling invalidates already queued heartbeat runs. Both task types run in the private owner direct chat using the restricted chat executor. Codex and Pi support these triggers when the app can verify their local account and runtime identity. A change in that identity stops dispatch and requires the owner to re-enable heartbeats. Ordinary goal schedules receive the accepted `SOUL.md` as persona instructions for local roles with that file and keep the remaining workspace files private.

`GET /api/contacts/:id/workspace/proposals` lists proposed persona edits for the owner. `POST /api/contacts/:id/workspace/proposals/:proposalId` accepts `{clientId,version,choice}` with `approve` or `reject`. Approval checks the proposal's base file revision before creating a new version. The internal transport entry requires a verified sender and a direct room resolved by the source host.

### Personal Agent goals and schedules

`GET /api/contacts/:id/control` returns the original default plan at the root and additional records in `plans[]`. Each has a planId, draft flag, version, goal, schedule, capability flags, next run, state, today's admitted/reserved run count for this contact and ten recent runs for this plan. Existing saved goals remain the default. Defaults are paused/empty goal and scheduling **off**, interval 60 minutes, daily 09:00 `Asia/Shanghai`, maximum four runs per local day. `POST` to the same route accepts `{clientId,planId?,version,goal:{text,status},scheduler:{enabled,mode,at?,intervalMinutes,time,timeZone,maxRunsPerDay,allowTools?,maintainDocument?}}`. Goal status is `active|paused|completed`; schedule mode is `once|interval|daily|weekdays|autonomous`. Omit planId for the default. Use `plan_<UUID>` and version 0 to create another plan. A one-shot run uses a future ISO timestamp with offset in `at` and completes on success. Weekdays means Monday through Friday in the chosen zone. Each plan compares its own daily threshold with the total across this Agent’s plans in that zone. Intervals are 15–10080 minutes (autonomous 15–1440); daily time is HH:mm with an IANA timezone; maximum runs is an integer 1–24. Enabling requires an active nonempty goal and available backend. A stale version is 409; accepted requests have durable idempotent receipts.

`POST /api/contacts/:id/run` accepts `{clientId,planId?,version}` and returns 202 `{control,threadId,runId}`. It runs the saved active goal once even when scheduling is off, within the same daily budget and unresolved-work barriers. Goal runs are system-triggered messages in that contact's existing direct chat; they do not impersonate a new owner message, broadcast to groups or read other chats. Goal/persona/model/transport inputs are immutable snapshots. Newly accepted ordinary chat requests use the contact persona independently of the saved goal. A goal run carries the accepted goal in its task input.

For local plans, the owner can set `scheduler.maintainDocument` (boolean, default false). The control returns `document:{id,revision,artifact}` after a successful update. The document ID stays with the plan across renames and schedule edits. The artifact is immutable metadata. Use the existing owner `GET /api/artifacts/:id` to read that revision. Earlier revisions remain in the original chat. A new plan starts empty.

Each enabled turn receives the accepted goal and `taskDocument:{revision,markdown}` from the last verified reply for that plan. The previous reply must still be readable in the original conversation. The host rechecks its run, plan, verification and digest before dispatch. The model returns the complete revised Markdown in the normal reply. No file access is added. Preview reads the current revision without advancing it. A failed, unverified, superseded or input-blocked turn leaves the head unchanged. The latest accepted non-preview run alone may advance the head and next slot. Both changes use one stored control update. A daily or weekday turn that starts after midnight counts as that execution day's turn.

One app-owned scheduler feeds the bounded worker registry and its conversation/session lanes. Owner messages take priority over waiting goal ticks. Each contact has at most one active goal run, missed slots coalesce and restart does not replay accepted submissions. A queued run reserves the day on which it actually starts, so a midnight wait cannot bypass the daily budget. Daily times skip nonexistent DST times and never use both repetitions of the same local time. Exit/sleep does not run an OS daemon. Pause/version changes invalidate unsent queued ticks; already submitted work remains visible. Unknown/failed/cancelled/malformed results stop automatic continuation. Receipt-bound read-only reconciliation remains available after pause; it never resubmits the message. Retry new goal work through current controls, not the historical run retry endpoint.

In private owner-to-Agent chat, local Codex, Claude Code, Pi, DSH and ACP can use `schedule_list`, `schedule_get`, `schedule_propose` and `schedule_update` for their own plans. Proposal and update only write disabled drafts. Only the owner can activate a draft. The originating run links to the draft via `scheduleDraftId`.

Scheduled turns default to no injected tools. For local Agents, `allowTools` opts into MCP search, exact requests and available Web tools for that conversation. Existing approval and revocation rules apply. A change to the plan invalidates outstanding grants and cancels unsubmitted requests. No chat management, scheduling proposals or project tools are injected. With tools enabled, autonomous runs can stage a `schedule_checkpoint` and return the visible reply as Markdown. The host applies that decision only on success.

Local Codex, Claude Code, Pi, DSH and ACP support autonomous continuation. Without a checkpoint the response must be exactly `{reply,goalStatus:"continue"|"completed"|"needs_input",nextRunMinutes,reason}`; continued delays are integer 15–1440 and other states require null. The renderer receives the validated visible reply; raw scheduling JSON is not streamed. A model cannot enable schedules, change a backend or increase limits. A2A contacts support fixed one-shot, interval, weekday and daily messages using the saved connection identity; MCP tool calls and human contacts do not support goal scheduling.

`GET /api/host/discovery` projects coarse host facts, sampled installed/configured local adapters, safe existing-contact summaries (`readyContacts` separately from unverified `configuredContacts`) and 1–3 recommendations. It neither invokes a model nor installs or changes CLI configuration. Unknown memory pressure/disk/queue metrics remain unknown. Existing connected services open the existing contact; remote conversation isolation is not inferred. New roles reuse the established onboarding preview/adoption path. Raw MCP tools are excluded from chat recommendations. MCP contacts preserve their ID/history but require explicit `chatBackend:{type:"local",localAgentId}` for new messages; model options apply to that chosen planner, and actual MCP calls still require exact approval. Historical accepted runs retain their prior snapshots.

A Matrix friendship receipt binds the current participants' join events and the exact preceding invitation. If joined-only history makes the invitation event unreadable, the client can match the authenticated join's predecessor event ID, membership and sender. Missing or conflicting predecessor metadata leaves the invitation pending.

## Personal native approval inbox

The main-owned per-instance A2A endpoint supports authenticated `agentstudio/approvals/list` → `{approvals:[{id,revision,requestGeneration?,title,choices:[{key,label}],state,replyTo?,choiceLabel?,source?,originalAppOnly?,deliveryState?,responseRequestId?}]}` and `agentstudio/approvals/respond` with `{id,revision,choice,requestId}` → `{state:"accepted"|"unknown"|"stale"|"sending"}`. These operations are not arbitrary renderer HTTP routes. Native sources are registered through owner-bound main/utility IPC only. Card absence is not resolution; conflicting request ID payloads and changed cards are rejected. `requestGeneration` stays stable through observation/status changes; a new semantic generation cannot inherit an earlier answer receipt. A response may reach the provider even if its receipt is unknown, so it is never replayed automatically. Both main and utility reject responses to `originalAppOnly`, even when options are supplied.

`POST /api/decisions/:id` retains `{version,choice,clientId}`. For `kind:"provider_approval"`, choice must equal an opaque key on the current card; the same durable decision endpoint queues a single exact response. It does not reuse the outbound-send approve/reject meaning. Provider decisions expose `choiceLabel` and `providerSource:"original"|"agentroom"`; `providerSource` records where an answered card was handled and does not by itself mark a pending card as original-app-only. Native permissions have no local response choices. A local cancellation (for example stopping the bound turn) stays cancelled across later polls of the same request generation, including provider revision updates and stale delivery flags, and projects `deliveryState:"not_sent"` unless the provider card references a response request ID (then an unresolved card stays `state:"unknown"` with `deliveryState:"unknown"`; legacy records without a generation: the same card revision). Only a new request generation creates another pending request. An external resolution records the Pile In choice only when it matches the accepted answer or when the resolved card's `responseRequestId` references our answer; with only that reference, an unconfirmed local attempt keeps `deliveryState:"unknown"` while the referenced choice is recorded. `GET /api/approvals` includes independent cards with no run. Workspace switching and connection deletion also account for these pending/sending/unknown decisions.

The same Decisions module projects `/api/approvals` and thread decisions with `requestType`, `authority`, `capabilities` and separate `facts:{interaction,response,execution,verification,verificationScope,localArtifactVerification}`. Accepted provider answers always report execution `not_observed` and verification `not_provided`. A failed explicit readback stays failed even when its local evidence artifact was checksum-verified. A different actor cannot gain owner authority by adding fields to a request body.

For supported MCP requests only, `{choice:"approve",grantDuration:"conversation_exact",version,clientId}` explicitly creates an exact-operation grant in this conversation (one hour, at most ten operations including the first). The full tool arguments, optional listed readback, tool declarations, connection/account/session, contact and accepted audience must match. Each operation retains a distinct run/operation ID. Default or `grantDuration:"once"` authorizes one operation. Provider choices never create local grants. Views include `authorization:{kind,state,grantId,expiresAt,remaining,maxUses,scope}`. `{action:"revoke",version,clientId}` on an associated decision revokes future use; an operation already claimed may have reached the service. An unclaimed run is cancelled, and the decision event states that the follow-up authorization was revoked without dispatch; the conversation summary shows it unless another run is unresolved (unknown, stopping or unconfirmed reconciliation). When a thread refresh leaves the thread queued, approve and reject decisions keep their decision-specific summary; stopping or unresolved warnings keep their own summary. A completed chat action receipt also advances the source conversation's `updatedAt` and summary, except that a same-room action keeps the summary written by its own message. A durable transaction reserves usage and records Attempt before dispatch; unknown attempts are not replayed after restart.

Grok `waiting` native progress may include `link:{label,url}` and `expiresAt` for the original PKCE start page only. Its `open-login` choice reuses the same in-memory flow; `copy-login` copies main's stored URL only while that flow is active and within its deadline. Neither action accepts a URL or clipboard text from the renderer. The URL carries public challenge/uuid parameters; verifier, access/refresh tokens and intermediate authentication callbacks are excluded. The client wait deadline is separate from provider session expiry. Expired progress explicitly asks for a new connection; copied old links cannot authorize a replacement flow.

## Personal remote server nodes

`POST /api/nodes/preview` accepts `{url,token}` and reads the authenticated device manifest. It returns `{id,name,agents:[{id,name,availability}]}` without creating connections. The URL must be a Tailscale `.ts.net` HTTPS origin, literal Tailscale IPv4 HTTP origin, or loopback HTTP for isolated tests.

`POST /api/nodes/connect` accepts `{url,token,clientId?,expectedNodeId?,expectedAgentIds?,selectedAgentIds?}`. It validates same-origin endpoints and atomically creates A2A connections. Send the preview's device ID and full roster of agent IDs with a nonempty `selectedAgentIds` subset. The server checks the device identity and roster again and returns `node_preview_changed` (409) if they changed. The saved selection limits future discovery for that enrollment. Subsequent selections can add to it. Legacy enrollments without a selection retain automatic discovery.

The response contains `{node,connections}` without credentials. Repeated enrollment reuses stable connections. A new scoped desktop invitation can replace a credential for the same verified origin and node after old tasks finish or are reconciled. Other credential or node identity changes require re-enrollment. `POST /api/nodes/{nodeId}/check` accepts `{}` and updates timestamped availability. `GET /api/integrations` includes `nodes`. Individual agents use guarded connection deletion. These fixed routes are also available through desktop IPC. [Setup, task lifecycle and token revocation](personal/remote-nodes.md)


## Personal workspace recovery

Desktop transport failures return status 503 with code `personal_runtime_unavailable`. The local host can supply a `workspace_stopped`, `workspace_unreachable`, `workspace_timeout` or `workspace_invalid_response` hint. The renderer maps a rejected desktop bridge call for a probe to `workspace_ipc`. A rejected bridge, timeout or unreadable response alone does not trigger a worker restart.

Only desktop GET probes for `/api/health` and `/api/bootstrap?discover=0` may retry one transport failure within a shared 15-second request deadline on the same owned worker. Other requests keep their 45-second deadline. HTTP errors, invalid JSON, expired requests and writes are never replayed by this transport.

The private workspace file `workspace-connection.json` records up to 24 recent transitions from the latest session with a failure. Each entry has only a timestamp, stage, outcome and elapsed milliseconds. Healthy polling alone does not create a file. The log stays local and is independent of chat and account history.

A blocked native service restore returns HTTP-style status 503 on personal requests with error code `native_restore_failed`. The optional `hint` is `credentials_unavailable` when secure storage is unavailable and `restore_failed` for other restoration failures. The renderer reads the bootstrap result again after a restart attempt. Concurrent recovery attempts share service restoration, host restart, idempotent registration and catalog sync. Recovery does not repeat sign-ins or resend tasks.

## Personal desktop device sharing

`GET /api/sharing` returns `{enabled,name,host,addresses,url,state,error,contacts,requests,trustedPeerAddresses,grants}` without credentials. Each grant lists its ID, recipient address and shared Agent IDs. `POST /api/sharing` accepts `{enabled:false}` or `{enabled:true,name,host,contactIds,trustedPeerAddresses?}`. The listener binds only an actual local Tailscale IPv4 address. The contact and trusted-address fields preserve legacy invitation settings. Scoped invitations carry a separate allowlist for each recipient. Their authenticated `agentroom-node/1` manifest has `kind:desktop`, `scopedInvitation:true`, opaque contact IDs and same-origin `/agents/{id}` endpoints. The manifest reports `deviceAccess:chat|tools|source` for each contact. Imported nodes are excluded from the directory.

Local `POST /api/sharing/invite` with `{recipientAddress,contactIds}` issues or updates the device's invitation and returns `{url,token,grantId}`. `{grantId}` explicitly reveals the invitation. `{grantId,revoke:true}` invalidates the device credential. `{}` remains the legacy invitation reveal. The direct socket IPv4 must match the scoped invitation, and each task pins the current Agent grant before dispatch. Replacing an Agent binding or revoking its access prevents future dispatch and remote reads of the affected tasks. `tasks/get` uses the original invitation namespace, Agent scope and durable `messageId`. The source device handles MCP approvals and the task readback includes approved child tool results. The request and independent execution records commit atomically. Workspace switching freezes acceptance before checking idleness.

The local route uses the loopback Host/Origin boundary and fixed native IPC. Native `copyDeviceInvitation(grantId)` retrieves that scoped invitation in main and copies `{url,token}`. Stop/start retains invitations and accepted task IDs for recovery. An empty directory cannot be enrolled.

`Contact.presence` projects `{state,deviceName,lastSeenAt,checkedAt,reason,running,waiting,deviceAccess?}` independently of configuration availability. `GET /api/integrations` includes node presence and the last directory. Node checks coalesce, run every 15 seconds, retain success timestamps on failure, expire after 60 seconds, and cannot resurrect removed credentials. New contacts can be discovered; deliberately removed contacts remain suppressed. See [device setup and boundaries](personal/peer-devices.md).

For compatibility, a local CLI contact's `state=online` still indicates that its local configuration passed checks. The client shows this as configuration readiness and uses recorded task activity for working and waiting states. Remote device presence uses successful node checks, while native services use their connector's reported state.

With the `AgentRoom-Appearance: 1` request header, desktop manifests may include a compact `appearance` descriptor for the avatar style, bundled logo identifiers, or a SHA-256 photo revision. The invitation protects `GET /agents/{id}/avatar`, which serves currently shared PNG photos up to 512,000 bytes and 256 px per side. Receivers fetch changed revisions from the enrolled origin and retain the last observation when offline. After a transient transport failure, desktop chats query the persisted task ID for up to 45 seconds without replaying `message/send`.


### Native service recovery state

The desktop owner privately projects native instance readiness and durable receipt metadata to its utility. Contacts may retain `avatarService` and a bounded `avatarDataUrl` while disconnected; readiness is observed independently of a saved connection. Catalog instances include `hasCredentials: false` when the original login record is missing. This adds no HTTP or preload mutation route. Prior-generation dispatch failures can become `failed/not_sent` only with matching owner/frozen identity evidence and an intact ledger without the stable message ID; current-process timeouts remain unknown and are never replayed. See [native service recovery](personal/native-service-recovery.md).


## Personal desktop notification state

The Electron main process reads `GET /api/workspace/notification-snapshot` on owned-utility invalidation. It projects conversation IDs/titles, current action targets and recent unread result IDs. Messages, tool arguments, approval payloads and errors stay in their original records. This path is excluded from the renderer's fixed IPC request routes. Bootstrap summaries expose `attentionKind` and thread detail adds current `attentionTargets` for click readback. The macOS preload offers fixed preference commands and a queued notification click from main. Preferences are local to the selected personal workspace.

## Personal conversation unread state

`GET /api/bootstrap` thread summaries and `GET /api/threads/:id` include `unreadCount`. It counts persisted assistant messages after the workspace's read cursor; owner messages, system events, stream progress, reactions and approvals do not increment it. Fetching a thread does not mark it read.

`POST /api/threads/:id/read` accepts `{messageId}` for an assistant message in that conversation and returns `{unreadCount}`. It is naturally idempotent and monotonic without `clientId`: acknowledging a rendered older snapshot cannot read a later response or move the cursor backwards. It persists a separate `thread_read` document without changing the transcript, version or activity time, and invalidates snapshots only when advancing. Unknown/non-incoming message IDs return 400; unknown threads return 404. The fixed personal IPC allows this route.

`POST /api/threads/:id/pins` accepts `{messageId,pinned,clientId}` on the fixed workspace-owner IPC or loopback owner API. It places or removes the ID of a saved, non-system message in that group and returns `{pinnedMessageIds}`. The idempotent change preserves message order and conversation recency. It does not dispatch a model. A group can store up to 50 pins. Existing threads with no pins omit the field. Invite guests receive only pinned IDs of messages already in their scoped transcript. Their guest actions cannot change pins.


First upgrade baselines existing transcripts as read once; subsequent incoming messages and read cursors survive utility restarts. The renderer acknowledges only a visible, focused conversation at the latest messages with no covering modal. These are local owner read states, not receipts sent to external agents.

### Cross-device portraits

Friends publishes the optional `avatarAppearances` capability. The private workspace catalog can include a compact Agent `appearance` descriptor using the same brand, icon, color, robot configuration, and photo revision fields as peer devices. A catalog from an older publisher may omit it. The desktop runtime prepares bounded PNG thumbnails from saved contact images, including images supplied by authenticated A2A connections. The publishing Mac submits a thumbnail only for each Agent listed in `missingPhotoAgentIds`, using `mobile-source-photo-publish`. A current source identifier, Agent identifier, photo revision and original publishing device are required. A changed or removed catalog entry discards the old thumbnail. `mobile-source-portrait` returns the current image for a signed-in member of that same account. Paired iPhone clients can also read `GET /agents/{id}/portrait` under the existing mobile companion prefix with a verified pairing and fresh account proof.

Joined Friends groups expose only their joined member codes in `avatarMembers`. The original sharing device publishes the appearance of an active Agent through `group-agent-appearance`. A photo-bearing descriptor requires a bounded PNG in that write. The roster and `group-agent-portrait` obey the group and Agent grant that the caller can currently use. Targeted individual cards continue to use the portrait snapshot saved at sharing time and the existing `card-received-portrait` access check. Thumbnail responses contain no source URLs, connection credentials, or filesystem paths.

### Personal Agent avatar descriptor

Agent contacts accept optional `avatar`: null selects original provider presentation; otherwise `{ version: 1, style: "bottts", seed, palette, eyes, mouth, top, motion }`. Seed is 1–128 characters. Palette: blue/violet/orange/teal/rose. Eyes: round/happy/eva/robocop. Mouth: smile01/smile02/grill01/diagram. Top: antenna/radar/pyramid/glowingBulb01. Motion is boolean (defaults true). Unknown fields, invalid values and non-Agent descriptors are rejected. Existing contact version/idempotency checks apply; omission preserves the descriptor. Creation supplies a deterministic default. Accepted run identities snapshot the config; discovery does not replace it.

Read-only `avatarActivity` contains state plus optional runId/completedAt, derived from actual contact runs and pending decisions. Uncertain stops precede input, active work, queues and the latest terminal outcome. An online remote device may supply aggregate running/waiting counts. No model can set runtime activity through an avatar descriptor. The renderer uses DiceBear Core 9.4.3 and Bottts 9.4.2 locally. It requires no avatar request or CSP expansion.


### CC Switch configuration inventory

Integrations and refresh include `ccSwitch`: `{status:"available"|"not_found"|"unavailable",clients,profiles:number|null}`. Fixed Codex/Claude/Pi/Gemini/OpenCode clients contain `{id,name,providers:{total,selected}|null,mcp,skills,prompts:number|null}`. MCP/Skills are `{enabled,names,truncated}|null` with at most 50 names of 100 characters. Null means an unrecognized schema, including missing per-client enable columns. Counts describe saved configuration, not installed CLI support, extension health or execution grants.

Only the fixed server home `.cc-switch/cc-switch.db` is read, using a read-only connection, short lock wait and one snapshot transaction. Missing databases are not created. Invalid or oversized files return unavailable without breaking CLI discovery. No config, credential, prompt-body, endpoint, payload or log columns are selected. Existing refresh rereads metadata. Synthetic CLI discovery defaults to an absent inventory unless an isolated home or inventory reader is explicitly supplied. These names never automatically become model context or contacts.

## Restored group and Scout setup contracts (GET-547)

The [migration ledger](migrations/agentstudio-merged-features.md) records all 52 merged old PRs and the seven divergent merges. `GET /api/roomie` and `POST /api/roomie/{messages,actions,links}` retain compatibility names for Scout's setup panel; `roomie_job`/historical Roomie records are preserved. Native directory selection uses `chooseProject()`; renderer IPC cannot submit an arbitrary project path. The authenticated browser owner API may submit `POST /api/roomie/projects`. A verified job proposes roles/groups; `add_role`, `create_group` and `apply_project` are explicit owner actions. No model completion automatically creates a group or changes an existing Scout binding. The legacy `monitor` setting only samples supported configuration metadata.

Local discovery also gives existing unbound Scout and legacy Roomie companions their first eligible local chat backend, including completed-onboarding profiles. Selection uses the saved local default, then Codex, Claude Code, Gemini ACP and Pi, validating the companion's effective configuration. Existing bindings remain authoritative. Historical `agentroom_roomie` identities become `systemRole: "guide"`; their original direct thread accepts the normal `POST /api/threads/:id/messages` route and retains its messages/runs. This transactional upgrade does not create a model run or reset onboarding.

`GET/POST /api/chats/:id/sharing` handles owner review of public background and Agent personas, invitation publication/closure and roster removal. Guest pages and `/g-api` use a separate listener and scoped invitation/session tokens; they have no owner API authority. Compatibility `/api/playrooms` routes preserve old invitations and migrate historical rooms into ordinary group threads. `GET/POST /api/chats/:id/artifacts` exposes fixed-path shared notes, polls and quizzes. Guests never receive private history, memory, attachments, project grants or MCP tools. Codex/Pi public execution must retain isolated user context and cannot fall back to ordinary execution.

The owner can prepare a members-only chat by passing an empty `agents` array. Sending a published group invitation uses the existing friend DM transport. The local `POST /api/friends` proxy accepts `expectedProfileCode` for `send` to bind the operation to the selected sending account. Matrix sends use the expected Matrix account and the friend's established DM.

`group_create`/`group_add_agents` create modern ChatTools approval requests. `group_invite` always prepares a draft for owner review; legacy `auto_new_group` rules are read as `review`. `project_list`/`project_read` are available only for an accepted project grant bound to audience, local binding and authentication fingerprint. Reads reject hidden files, credentials, symlinks and files over 100KB. Project and group artifact dependencies propagate through all derived outputs and pending MCP requests. Publication changes invalidate pending private chat/MCP actions even if the room version did not change.

## Local assistant catalog and lifecycle (GET-552)

`GET /api/assistants` returns `{checkedAt,source:{status,checkedAt,error?,refreshing?},entries,operations,remote}`. Entries distinguish native tool versions from ACP adapter versions and include installed/latest versions, source, optional path/repository and explicit unsupported reasons. `remote` is the A2A directory snapshot `{entries,source:{status,checkedAt,error?,refreshing?}}`; it reads the operator-curated directory file and fetches public Agent Card metadata without workspace credentials. `GET /api/assistants/icons/:id` returns `{icon}` for an `acp_…` catalog entry, or `{icon:null}`; it never inlines registry markup. Background metadata refresh never installs or calls a model. `POST /api/assistants/refresh` accepts only `{}`. `POST /api/assistants/install` accepts only `{agentId,action:"install"|"update",expectedVersion,clientId}` and returns an asynchronous operation with HTTP 202. A changed catalog version conflicts before installation; replay keeps its accepted version/job. Installation state also participates in workspace-switch blockers. These routes are fixed personal-desktop IPC routes. See [assistant management](personal/assistant-management.md).

Installed ACP executors join `/api/integrations` and the existing explicit `/api/contacts/local` flow. Their authentication remains unknown until the agent's own authentication/execution confirms it; metadata/handshake is not account verification. Accepted runs persist server-owned executable coordinates, so managed updates affect new runs without rewriting accepted requests. The original Agent’s own permission requests remain distinct from Pile In chat and external MCP approvals.

### Independent contact context

Ordinary private contact DMs and private groups can use AgentRoom-owned sessions with Pi 0.85.1 or Codex 0.163.0 when the local CLI and configuration qualify. Each chat, contact, membership and accepted persona/model binding owns a separate generation. Each turn sends only unacknowledged messages, attachments, memories and reaction updates. Pile In refreshes its policy and scopes tool tokens to the current turn. Private ACP DMs also use the original session if the backend supports exact resume. Claude, A2A, the retained ACP paths and incompatible local configurations receive the full authorized context. Projects, public/shared groups, goals, onboarding, coauthoring and legacy tasks use their own execution paths.

Codex uses `thread/start` and `thread/resume` over the [local App Server protocol](https://developers.openai.com/codex/app-server). It uses the compatible existing file login, built-in OpenAI transport and configured service tier. Pile In prepares a fresh process for each turn, passes only its broker tools, and verifies the read-only workspace and permission policy before submitting the turn. Custom transport or unsupported configuration uses the existing `codex exec` path. A fresh input that exceeds the native protocol limit uses the existing `codex exec` input limit and the full authorized context.

`run.contextDispatch` contains `{mode:"bootstrap"|"delta"|"rebuild",messageCount,retainedMessageCount,bytes,receiptState,reason?}`. `bytes` measures the redacted UTF-8 prompt sent to the CLI. The provider can receive the retained transcript on a resumed turn. The private `conversation_session`, `conversation_binding` and `conversation_input` documents hold the native handles, material hashes and exact receipts. Session files live under the selected profile's private `conversation-sessions/` directory.

Acknowledgement commits with the final output, reaction or silence in one SQLite transaction. Runs inherit the prior session's file and tool-read dependencies and recheck those dependencies before reuse and publication. Changed sources, persona, model, transport or membership trigger a new generation from the current authorized context. Pi sessions disable automatic compaction and recovery checks trusted input and completion markers in the original file. Codex recovery checks the saved input, native turn completion and owned rollout hash. Startup and `POST /api/threads/:id/reconcile` can publish a verified original result without another model call. An interrupted run with insufficient evidence stays unknown and blocks replay. A confirmed owner stop cancels the original Codex or managed ACP input and retires that generation. The next message starts a new generation. A stop whose process exit is unconfirmed keeps the original execution lane blocked.

GET-570: `GET /api/roomie` additionally returns the public Scout `contact` and reports its actual `settings.agentId` / `settings.configuration`. `POST /api/roomie/messages` now accepts ordinary text into the same durable direct-chat queue; omitted/empty `agentId` uses its automatic binding, and historical `guideOnly` no longer disables chat. No backend returns 409 without appending a canned reply. `POST /api/roomie/actions` adds `select_backend` (explicit configured CLI/configuration for future messages) and `prepare` (explicitly derive role/group suggestions from the latest owner goal). Opening and refreshing never call a model; discovery does not change an existing binding. Role preparation retains its restricted Codex/Pi compatibility requirements and adoption checks, independently of ordinary Claude/Gemini chat. Gemini discovery projects only login configuration metadata; real authentication is checked by ACP execution.

### Context-driven Scout recommendations (GET-572)

`POST /api/roomie/actions` accepts `action: "proactive", enabled: boolean`. This separate opt-in permits background model execution; changing it rotates a consent version and disabling it cancels active observation jobs. `GET /api/roomie` exposes `settings.proactive`, `settings.proactiveError` and a bounded `observation` status (id, status, error, sampledAt, stopUnconfirmed), independently of explicit role-preparation `job` / cards. No request accepts an executor-supplied scope or arbitrary transcript grant.

A debounced invalidation and 60-second fallback enqueue one changed context at most every five minutes through PersonalWorker. The selected isolated Codex/Pi executor receives only read-only Roomie tools; group text reuses ChatTools membership/join/provenance checks and excludes DMs and public rooms. Directory metadata does not grant message access. Nonempty advice must cite sources read by this tool session. Accepted messages carry `roomieObservation: {jobId, sampledAt, sources}` plus ordinary `chatToolReads`; a source is `{roomId, roomName, messageId, sampledAt}` or `{environment:true, sampledAt}`. Publication rechecks consent, executor identity and source evidence atomically; later reads retain the original audience contract.

Explicit role planning now accepts 0–3 model-authored roles; a proposed group needs at least two. Invalid/model failures do not return canned fallback roles. The observer produces text advice only and may return an empty reply without appending a chat message.


## 标准 A2A、MCP 和本机 ACP

- 连接页的「添加 Agent」支持 `POST /api/integrations/connect`，请求字段为 `expectedType: "a2a"`、`url`、可选 `name`、`token` 和 `clientId`。标准 Agent Card 选择同源 JSON-RPC 或 HTTP+JSON 接口，兼容 A2A 1.0 和 0.3。旧直接地址可沿用旧接口。一个已保存连接的协议、版本和租户固定，同一地址和账号重新发现的路由不一致时返回 409。稳定发送 ID、原任务 ID 读回和未知结果保护延续。
- 带 Bearer 凭据的 A2A 1.0 HTTP+JSON 连接会在公开卡片发布扩展能力时读取同源 `extendedAgentCard`。Agent 资料投影有界的名称、描述、技能和示例，仅在后端以相同凭据读取同源 PNG 头像。Agent 的自定义名称保留。
- Tormie 的 `tormie.note-count` v1 JSON 成果经校验后保存到最终消息的 `noteStatistics` 字段。记录同时保留服务发送的 Markdown。
- Tormie 的笔记写入请求使用已授权的个人私聊。服务的认证扩展卡须公布 `tormie_note_actions`，且连接使用 `https://api.tormie.com` 或本机回环地址。消息第一行写 `/tormie create` 或 `/tormie update <笔记 UUID> <当前版本>`，后续为要保存的正文。Pile In 仅发送这个请求正文。审批和写入在 Tormie 内进行。
- `input-required` 状态下，`tormie.note-review` v1 JSON 数据提供 `action`、`requestId` 和审阅链接，校验后显示在原运行的 `tormieNoteReview`。发送前保存稳定的 `messageId` 作为任务 ID，首个响应丢失后可按原 ID 读回。通过现有 `POST /api/threads/:id/reconcile` 核查原任务。只有原 `tasks/get` 读回 `completed` 且附有匹配的 `tormie.note-saved` v1 数据时，回复才记录 `tormieNoteSaved`。保存回执必须匹配已观察到的审阅请求 ID。新建回执应为版本 1，更新回执须匹配原笔记和下一版本。重复核查复用已保存回执。审阅链接使用 Tormie 官方域名的固定路径，笔记链接使用 `https://app.tormie.com` 的指定版本。回环连接器可以返回同一回环来源或这些官方链接。主人可以结束等待并继续私聊，原任务保留未确认的结果。
- MCP 握手、目录发现和经过决定的工具执行使用官方 TypeScript 客户端。继续协商现有三个 2025 修订版。只有工具发现可以在会话过期后重新握手。传输中断的工具调用继续保留原回执，等待核查，无自动重发。
- 本机 ACP 私聊的审批卡使用 `kind: "acp_permission"`。只接受当前卡片提供的键和版本，可通过现有决定接口提交。持续授权不可用。已保存的决定、助手回执和外部副作用证据分别记录。

### Agent 名片和运行器

好友服务的同源 `POST /api/friends` 接受 `card-preview`、`card-open`、`card-view`、`card-send` 和 `card-handoff`。每次访问通过 `token` 定位名片。发送附带稳定的 `clientId` 和正文，Mac 交接通过 `card-open` 的 `handoff` 兑换。独立 HttpOnly Cookie 保存访客会话。验证过的指定好友或邮箱能在原网页恢复对话，匿名访客只能访问自己浏览器中建立的会话。支持 `cardProfiles` 的好友服务可在获邀访客的 `card-preview` 响应中提供 `card.profile`。它是分享时的头像、客户端类型及可选的公开模型和思考深度快照。回复中每条消息的 `createdAt` 为毫秒时间戳，旧服务可能省略。

经过验证的浏览器及原生账号可在同一接口读取定向分享。两个动作均要求 `actorCode` 与当前登录账号一致。

| Action | 参数 | 返回 |
| --- | --- | --- |
| `card-received` | `actorCode, before?, verifyConversationIds?` | `{revision, invitations, nextCursor?, validConversationIds?}`。每页最多 40 条，下一页把 `nextCursor` 原样作为 `before`。传入最多 80 个待复核的原会话标识时，只返回当前账号仍有权访问的标识 |
| `card-received-answer` | `actorCode, cardId, decision` | `{invitation}`，`decision` 为 `accept` 或 `decline` |
| `card-received-handoff` | `actorCode, token, conversationId` | `{handoff}`，仅原生账号可打开已经有权访问的接收会话。窗口会话绑定到签发本次交接的账号登录 |
| `card-received-resume` | `actorCode, conversationId, sessionBinding?` | 仅当前已验证的浏览器会话。先按账号与确切原对话返回 `{cardId, ownerCode, card, view, sessionBinding}`，待批准时另含 `pendingManageUrl`。再带会话绑定核对原对话并返回 `{confirmed:true}`。两步都核对受众与会话，均不创建对话、工作任务或 Cookie |

邀请含 `id`、`owner {code,name}`、`agent {id,name,description,profile?}`、`audience`、`status` 和毫秒时间戳 `createdAt`。状态为 `pending`、`accepted`、`declined`、`awaiting_approval`、`denied` 或 `expired`。 联系人界面按分享人和 `agent.id` 归组。该标识按所有者、创建分享的设备和本机 Agent 确定。每份邀请以自身的 `id`、渠道、期限和会话处理。已有对话时返回 `conversationId`、`expiresAt` 和签名名片 URL。接受与原链接共用同一收到的会话，重复接受不会延长授权。拒绝后同一邀请的预览返回 `declined: true`，重新邀请需要主人创建一张新名片。名片撤销、好友关系移除后当前收件列表会更新。公开访客名片仍按链接访问。

桌面从收件列表打开对话时，主进程负责申请和交接，渲染进程无法取得交接凭据。退出登录、远程撤销该登录会话或登录到期后，未兑换的交接和已兑换的窗口权限均失效。其他仍有效的设备会话可以继续访问原对话。

原生登录的 Friends `state` 可返回 `agentExcerptDrafts: true`。受支持的 iPhone 在用户确认发送摘录时，向 `card-send` 附加 `excerptScope: {actorCode, relationshipVersion, expiresAt}`，同时提供原 `token`、`conversationId`、`clientId` 和正文。`expiresAt` 使用收到的会话授权到期时间（毫秒）。Friends 在加入现有队列的同一事务内复核原生会话、未到期的定向名片、原对话、好友关系版本和未过期的既有授权。条件失效时拒绝该操作，且不会录入正文或生成审批请求。该检查约束目标投递，iPhone 通过配对来源单独验证选中的原始回复。普通 `card-send` 沿用原协议。

摘录的好友关系版本检查发生在入队时。任务领取继续使用原名片规则。移除好友关系会取消该好友定向名片的未完成任务。邮箱定向名片仍按其邮箱资格和已有会话授权处理。

同源已登录的浏览器可收到 `receivedAgentExcerpt: true`。以下动作限当前 HttpOnly Cookie 和已获准的好友定向原会话。三者都要求 `actorCode` 与 `conversationId`。

| 动作 | 附加字段 | 返回 |
| --- | --- | --- |
| `card-received-excerpt-target` | 无 | `{cardId, ownerCode, targetBinding}`。绑定当前登录、好友关系版本和两个授权期限 |
| `card-received-send-excerpt` | `targetBinding, sourceId, agentId, threadId, messageId, reviewedReadId, freshReadId, start, end, clientId` | `{accepted:true}`。两枚读取凭据来自同一来源的 `owned-workspace-submit` 精确 `read` 操作。`start` 与 `end` 为 UTF-16 下标，区间包括起点。服务复核两份完整回复、较新的读取须在最近 25 秒内发起、当前来源和目的地权限，以及最多 2000 个 UTF-16 单元 |
| `card-received-excerpt-receipt` | `clientId` | `{accepted:boolean}`。只读查询当前登录的同一原会话，无正文或任务结果。结果缺失时客户端仍将提交状态视为未知 |

`cardOwnedShares: true` 表示当前账号可调用 `card-owned-shares {actorCode,before?}` 查看自己在各来源设备发出的分享。每页最多 40 条，使用返回的 `nextCursor {createdAt,id}` 续页。条目含名称、受众、创建时间、状态，以及适用的领取时间、授权期限、公开待审数量、好友名或邮箱掩码。新邮箱邀请仅补存掩码，既有邀请仍可查状态。账号列表不返回链接、设备凭据、收件地址摘要、会话标识或消息。来源设备的 `card-list {management:true}` 为原列表加上 `management` 状态，并将其投影到已配对 iPhone 的 `/agents/:id/shares`。没有传入参数时沿用原列表。分享撤销由原来源处理。

来源桌面通过固定的好友 IPC 创建和查看名片（`card-create`、`card-list`、`card-revoke`），通过 `card-inbox` 获取会话申请。审批 `card-decide` 需要 `conversationId`、`requestId` 和 `decision`（`once`、`1d`、`7d`、`30d`、`deny`）。来源执行器独占任务领取与结果提交（`card-work`、`card-claim`、`card-finish`）。

`cardAccessApprovals: true` 表示经过验证的分享者可在 Web「请求」读写 Friends 托管的 Agent 访问申请。它使用与 Mac 和配对 iPhone 相同的会话授权和任务记录。申请详情只含首问，历史提供首问摘要和已知的决定、时间、原授权期限。已分享的源工作区、本机审批和提供方审批继续由各自来源管理。

| 动作 | 参数与结果 |
| --- | --- |
| `card-access-requests` | `{actorCode,status?,before?}`。默认 `pending`，也可传 `history`。返回最多 40 条 `requests` 和可选的 `nextCursor {createdAt,id}`。每项提供 `requestId`、`conversationId`、`agentName`、`audience`、`requester`、`summary`、`requestedAt`、`status` 和 `shareExpiresAt` |
| `card-access-answer` | `{actorCode,conversationId,requestId,decision,expectedShareExpiresAt}`。不限期的链接使用 `null`。同一申请、决定和所审阅的链接期限可重放原 `{receipt:{requestId,decision,decidedAt,expiresAt?}}`。所审阅的期限与新申请或原回执不符时返回 `409 card_share_changed` |

决定在同一事务核验当前登录、申请状态、分享期限和目标身份。授权最迟随链接到期。网页批准只向原发布设备的执行队列添加一个作业。历史的同一回执可重放，既有会话的授权变更仍由原来源处理。旧记录缺少的决定时间和具体选择保持为空。

`cardShareOnboarding: true` 表示 Friends 的 `card-create` 接收可选 `onboarding {welcome?,starters?,motion?}`。iPhone 还要求来源快照声明 `shareOnboarding: true`，通过 `POST /api/mobile/v1/agents/:id/share` 发送相同对象。欢迎语最多 200 个 UTF-16 单元，开场问题最多 3 条，每条最多 160 个 UTF-16 单元，去除首尾空白后须互不相同。动效字段可独立省略，`entrance` 仅接受 `fade|rise`，`avatar` 仅接受 `float|pulse`，`cue` 仅接受 `glow`。未知字段和值返回 400。空配置等同于省略。创建回执和原发布者列表返回该快照。相同请求 ID 必须携带相同的配置。定向名片仅给符合受邀资格的接收方返回引导，公开名片可向持链接的访客展示。引导只用于界面和手动选用的草稿，审批和执行权限沿用原规则。

`cardShareExpiration: true` 表示服务可在 `card-create` 接收可选的 `shareDuration`（`1d`、`7d`、`30d`）。到期时间从首次创建计算，同一个请求 ID 重试返回原期限。分享人列表显示 `expiresAt` 和 `expired`。到期后停止接受邀请、发消息、审批和接收新执行结果。已通过当前身份检查的原会话仍可读取，响应含 `access: "denied"` 和 `shareExpired: true`。立即撤销仍按原规则关闭原会话访问。没有设置期限的名片沿用原授权周期。

`cardShareRenewal: true` 表示原来源可调用 `card-renew {cardId,localAgentId,expectedExpiresAt,shareDuration,clientId}`。管理列表用 `renewable: true` 标明仍有效且可续期的限时分享。续期从确认时的当前截止毫秒时间顺延 1、7 或 30 天，沿用原链接与受众。已有会话各自的授权和审批回执继续按原期限处理。并行修改后使用旧截止时间的请求返回 `409 card_share_changed`。相同请求 ID 可在网络中断后取回原续期回执 `{renewal:{cardId,previousExpiresAt,expiresAt}}`。已经到期的分享需要重新创建。

`cardShareApproval: true` 表示创建好友或邮箱名片时可以传入 `requireApproval: true`。定向邀请可先接受，原会话等到用户发出首问后才生成审批请求，批准后才进入 Agent 执行队列。创建、预览和接收的邀请返回 `requiresApproval: true`。公开分享始终需要首问审批。未设置该选项的定向分享保留直接开始聊天的行为。审批时按最新账号、关系、来源和有效期检查权限。

待批准的会话响应带有 `pendingRequestId`。当前获准访问该会话的收件人或原访客可调用 `card-withdraw`，传入 `token`、`conversationId` 和该请求 ID。撤回会清除待批请求、保留原会话及标记为 `withdrawn` 的本条消息，之后可再次申请。重放已撤回的请求返回当前会话且不影响后来发起的申请。主人先批准或请求已变更时返回 `409 card_request_changed`。过期、撤销和会话身份使用现有校验。撤回内容不进入 Agent 执行上下文。

好友服务通过 `cardSentRequests` 公布申请记录能力。`card-sent-requests` 要求当前已验证登录及其 `actorCode`，可选 `requestId` 精确查询本人某条申请、`query` 匹配 Agent 或分享者、`status` 过滤待批、批准、拒绝、撤回或过期、`before` 续页。每条记录独立保留 `requestId`、`conversationId`、`requestedAt` 和已知决定时间或授权期限。同一会话后来发出的申请不会覆盖原回执。旧库恢复仍能识别的旧请求，缺少的历史决定时间保持为空。通过 `card-sent-request-open` 或 `card-sent-request-withdraw` 传入当前 `actorCode` 和准确 `requestId` 后复核原始会话权限，撤销或已移除的好友关系不再提供可打开的链接。匿名访客仍可在自己原会话中撤回。

已登录访客的定向 Agent 申请首次获批或被拒后，好友服务向申请人已注册的设备投递一次结果提醒（`kind=request-result`，`noticeId=sent`）。推送按申请去重，只包含通用提醒及账号、服务校验字段。iOS 核对身份后重新拉取已发送列表，不从提醒推断结果。

网页通过验证账号的 Cookie 调用同源 `POST /api/agent-runner`，并附当前页面的 `actorCode`。账号已切换时返回 `409 friend_login_changed`，旧客户端可以省略该字段。`start-pair` 可同时传入 `platform`（`darwin`、`linux`、`wsl2`）和 `harness`（`codex`、`pi`），将一次性码绑定到所选运行环境。两项均省略时兼容旧网页。CLI 上报的系统或助手与绑定不一致时返回 `409 runner_pair_target_mismatch`，保留配对码供正确的运行器使用。`chat` 接受 `runnerId`、可选的 `limit` 和 `before`，返回 `turns`、`runner` 和下一页的 `nextBefore`。`send` 接受 `runnerId`、`clientId` 和正文。`cancel` 接受 `runnerId` 和 `jobId`，正在运行的任务须等运行器回执才显示已取消。

运行器 `state` 在每个设备上返回 `lastTurn: { id, status, at } | null`。该字段只描述最后一项实际任务，不含正文、回复或发送请求标识。时间为最近一次完成、开始或入队的 ISO 时间。单独的 `/stop` 确认行不会覆盖原任务的取消状态。读取会结算到期的队列和执行租约。

`chat` 的最新页可附加 `jobId` 或 `clientId` 定位一条任务。这种读取要求 `actorCode`，不能同时传 `before`。两个 ID 都传时必须指向同一条记录。同一账号、同一运行器下匹配的任务单独返回为 `locatedTurn`，字段与 `turns` 中的一项一致，找不到则为 `null`。正常分页和 `nextBefore` 不变。未指定任何定位 ID 时不返回 `locatedTurn`。撤销设备配对会立即禁止该运行器领取和提交任务，原账号仍可查询历史。撤销该浏览器的登录会话后，下一次读取或发送返回 `401`。

运行器收到模型不可用的错误后，通过同一次领取的 `finish` 提交 `failed: true` 和 `reason: model_unavailable`，设备进入 `stopped`，不再轮询。服务端不会记录提供商原始报错。旧服务若明确拒绝新原因并返回 `400 runner_invalid`，新运行器只会用同一租约改交 `runner_stopped` 回执。旧运行器上报的通用停止原因保持原义。失效、撤权或冲突的租约不能降级重试。

后台进程以一次性 `pair` 换取独立运行器凭据，之后用 `Runner` 授权和短期租约轮询、领取、发送心跳和提交结果。配对与诊断 `probe` 不改变在线状态。运行器发布状态使用固定枚举。独立运行包和 SHA-256 校验和分别使用同源 `GET /downloads/pile-in-runner` 和 `GET /downloads/pile-in-runner-checksum`。既有 `/downloads/agentroom-runner.tar.gz` 和 `/downloads/agentroom-runner.sha256` 仍可访问。见[网页配对本机 Agent](personal/paired-runner.md)。

## 浏览器工作区与远程 Agent

Friends 域名上的 `/` 和 `/app` 服务独立 Web 工作区。`POST /api/web-agents` 使用已验证的同源 Friends 浏览器会话，每个请求包含当前 `actorCode`。服务端按账号解析已配置的 A2A Agent 和官方云端助手。

| Action | 参数 | 返回 |
| --- | --- | --- |
| `list` | 无 | `{agents}`，每个 Agent 公开 `id`、`name`、可选 `description`、正数 `unreadCount` 和可选 `lastTurn {at,status,mine,text}`。`lastTurn` 是未被清空的最新一轮：回复优先，其次是已保存的进度，最后是问题；`mine` 表示这一行显示的是本人发的问题 |
| `chat` | `agentId, before?` | `{turns,hasMore,epoch,revision?}`，首页带 `revision`。页内按时间从旧到新，`before` 用最旧消息的 ID。未读的终态记录带 `readVersion`，回复超过 12000 字符被截断时带 `truncated:true` |
| `search` | `agentId, query, before?, epoch?` | `{turns,hasMore,epoch,nextBefore}`，在完整历史的消息、回复和已保存的进度中查找文字。`query` 至多 100 字符，后续页复用原样的 `epoch` 和 `nextBefore` |
| `read` | `agentId, epoch, receipts` | `{epoch,unreadCount}`，最多处理 35 个 `{id,version}`，只有同一历史版本的终态记录可以确认为已读 |
| `send` | `agentId, clientId, text, files?` | `{jobId,cleared?}`，相同 ID 与输入重用原回执。远程 Agent 支持最多 3 份 `{name,text}` 文本附件，按 UTF-8 计每份最多 8192 字节，合计最多 16384 字节。不符合文件要求返回 `400 web_agent_file` |
| `cancel` | `agentId, jobId` | 请求停止，结果使用 `chat` 读回 |
| `recheck` | `agentId, jobId` | 对已知远程任务执行只读核查 |
| `acknowledge` | `agentId, jobId` | 用户确认已从原服务核查，可以继续发送 |
| `retry` | `agentId, jobId` | 只对失败轮次可用：用原问题与附件新建一轮并返回 `jobId`；同一失败轮次再次重试返回第一次重试创建的那一轮并带 `reused:true`，不会重复派发；结果未知或已完成的轮次返回 `409` |
| `export` | `agentId, before?` | 同一分页结果，包含用户附件正文 |
| `clear-history` | `agentId, revision` | `{epoch}`，清除服务中的会话正文和附件，保留重试回执 |

清空前须使用打开确认时的 `chat` 首页版本。服务在清空事务内校验当前账号、Agent、清空批次及最新结果序号。即使只有较早一页的回复变化，旧版本也会失效。同步已读不会改变版本。缺少版本或版本过期时返回 `409 web_agent_history_changed`，客户端重新读取并让用户再次确认，不自动重试清空。旧客户端需要更新后才能清空。

同一 Agent 同时只允许一轮在途。上一轮仍在排队或运行时，`send`、`retry` 与 `clear-history` 返回 `409 web_agent_busy`；上一轮结果未知且未核查时返回 `409 web_agent_result_unresolved`。Web 工作区在客户端排队：上一轮在途或待核查时新消息进入本地队列，等这一轮结束后按顺序逐条发出；其它客户端仍会收到这两个 409，Web 工作区在另一端已经发过消息或本地视图滞后时，排空队列的那一条也会收到。附件被拒返回 `400 web_agent_file`，文案指出原因，单个文件的问题会点名文件名：不是受支持的文本文件、空文件、超过单个文件 8 KB；合计超过 16 KB 或超过 3 个文件时不点名文件。失败轮次的 `error` 按远程结论区分执行失败、被拒绝、需要先授权和需要补充信息；首次派发与重试时，远程已经答复的错误都保留传输层的原始原因。`search` 与 `export` 复用 `chat` 的读取实现，同样返回 `truncated:true`，进行中的回复被截断时也带这个标记。`search` 的 `query` 为空、超过 100 个字符或含不可见控制字符时返回 `400 web_agent_search_query`，文案说明是搜索词的问题；`epoch` 不是非负整数时返回 `400 web_agent_input`。派发时带上的历史是最多 4 轮，问题截到 2000 字符、回复截到 2500 字符，截断不会把一个代理对从中间切开。

官方云端助手的固定 ID 为 `pile-in-ai`。官方部署默认通过 OpenAI Responses API 使用 GPT-6.2 Sol，[服务端配置](personal/web-official-community.md)仅向客户端公开处理方标签与用量状态。`list` 和 `chat` 返回 `hosted`，包含 `state`（`ready`、`paused`、`quota`、`busy`）、`providerLabel`、`version`、`remaining`、`resetAt`（UTC 日配额重置时刻，毫秒）和可选的 `firstVisit`。客户端发送纯文本并附已展示的 `processorVersion`。处理方版本变化返回 `409 pile_in_ai_processor_changed`，个人额度已用完返回 `429 pile_in_ai_quota`，暂停或预算不足返回 `503 pile_in_ai_unavailable`。同一发送的回执可在处理方变化后读回。

`welcome-claim` 和 `welcome-seen` 仅接受官方云端助手，参数均为 `agentId, clientId`。首个操作返回 `{claimed}` 并短时保留展示资格，第二个操作用相同 `clientId` 确认展示并返回 `{}`。手动打开会话不依赖首登资格。

好友账号动作 `auth-sessions` 和 `auth-revoke-session` 均要求当前 `actorCode`。撤销动作另带由列表返回的 `sessionId`。当前登录使用 `auth-logout`。列表行可带 `device: {kind, name?}`。设备类型为 `mac`、`iphone`、`ipad` 或 `browser`。原生客户端在验证登录和恢复会话时发送 `X-AgentRoom-Client-Device`，值为设备类型，可加冒号和百分号编码的名称。Web 从浏览器请求提取浏览器和系统类别。资料只更新当前有效会话并仅在本账号设备列表返回。旧会话在重新连接后补齐资料。

`POST /api/friends` 的 `owned-agent-sources` 动作要求已验证的原生 Bearer 会话或同源浏览器会话。请求中的 `actorCode` 必须与当前账号完全一致。返回 `{sources:[{id,name,agents:[{id,name,description,status}],updatedAt,webChat?,webApprovalPreview?}]}`，内容来自当前账号显式发布的 Mac 伴侣目录。`updatedAt` 为 Friends 收到目录的时间，Agent 状态为该次发布时的记录。工作区 ID 在账号内唯一，Agent ID 在工作区内唯一。目录省略私有地址和凭据。iPhone 通过原生 `mobile-source-list` 读取同账号中继状态及已配置的私有地址。

Mac 每次发布需要使用同一个已验证来源设备。旧目录会在此来源下一次发布时记录设备身份。`owned-agent-source-remove` 接收 `{actorCode,sourceId}`，原生客户端也可用 `mobile-source-remove` 接收 `{sourceId}`。撤回会持久保留已撤回的标识，移除目录和 Web 中继队列，并拒绝旧标识重新发布。有效的手机证明同样会被拒绝，重连时需要新的来源标识与配对码。支持 `mobileSourceRetirement` 的服务允许 `mobile-source-list` 接收最多 100 个 `knownSourceIds`，在 `retiredSourceIds` 中返回当前账号已撤回的交集。迁移地址或重新开放时，在 Mac 上配置新的 `sourceId`，原本机对话仍保留在其工作区。

Mac 在提交手机发起的消息、审批或分享前重新验证来源权限。支持 `mobileCardWriteScope` 的 Friends 服务在同一事务内检查手机发起的分享创建、撤销和访问审批。已提交的操作保留。启用撤回功能后，Friends 服务回滚也需要保留对撤回记录的检查。旧版本会跳过这项检查。

受支持的 Mac 客户端登录后，会为同一已验证账号默认开启工作区中继。未配置私有伴侣的 Mac 将已采用的 Agent 发布到账号私有目录，并只发起到 Friends 的出站连接。已有私有伴侣配置时继续使用该配置的 Agent 范围和来源 ID，显式的 `allowWebChats: false` 会关闭中继。目录通过 `webChat:{online}` 提供中继状态。iPhone、Mac 和 Web 提交 `open`、`read`、`send`，使用当前已验证账号和会话读回结果。来源 Mac 执行操作并保留原会话及历史。命令与结果的保留时间最多两分钟。撤销登录会话或移除来源时，待处理请求随之失效。

在同一份 Mac 伴侣配置中还可设置 `allowWebApprovalPreview: true`，默认关闭。它要求 `allowWebChats: true`，与 iPhone 的 `allowApprovals` 独立。重启来源后，支持该功能的 Friends 目录附带 `webApprovalPreview:{online}`。同源浏览器可以通过 `owned-workspace-submit` 提交 `{actorCode,sourceId,operation:"approval-preview",clientId}`，再用 `owned-workspace-result` 和原浏览器会话读取 `{state:"complete",approvals:[{id,threadId,agentId,category,originalAppOnly,createdAt?}]}`。来源每次读取当前选中 Agent 的自有私聊，最多返回 24 条待处理摘要。文案按固定类别生成，详情、路径、参数和决定选项留在来源。中继严格核对当前发布设备、会话、工作区和代次。心跳过期时无法读取，来源恢复心跳后旧摘要回执作废。旧版 Friends 服务会继续处理普通 Web 会话，不发布新能力。

审批预览使用独立的请求预算和队列。每个浏览器设备每分钟最多 120 次，每个 IP 每分钟最多 480 次，每个账号最多 20 条待处理预览。来源优先领取未开始的会话操作。取消发布任一 Agent 会使该来源既有的预览及回执失效，重新发布后需要重新读取。

`allowWebApprovalDecisions` 默认关闭。启用要求同一来源开启 `allowWebChats`、`allowWebApprovalPreview` 和 `allowApprovals`。重新启动来源后，支持写入的 Friends 目录附带 `webApprovalDecisions:{online}`，可处理的审批预览行附带 `canReview:true`。首版只开放创建空的本机群聊。发起会话是当前来源的自有 Agent 私聊，拟建群包含本人和已发布的本机 Agent，共 3 至 8 人。可见详情只有完整群名、成员及版本。详情仅在来源会话的成员、身份、读取依赖与分享状态仍与提案一致时可用；任一发生变化时详情返回 `unavailable`，预览不再提供 `canReview`。带消息、用途、任务、远程成员、附件或其他操作的审批仍在原来源处理。

| Web 审批请求 | 同源浏览器请求及回执 |
| --- | --- |
| `owned-workspace-submit` | `actorCode`、`sourceId`、`clientId` 和 `operation:"approval-detail"`，附 `agentId`、`threadId`、`decisionId`。返回 `requestId`，该值作为提交时的 `reviewRequestId`。 |
| `owned-workspace-result` | 用 `actorCode`、`sourceId`、`requestId` 和原浏览器会话查询。详情为 `{state:"complete",approvalDetail:{id,threadId,agentId,version,kind:"create-local-group",title,members:[{id,name}]}}`。来源拒绝提供详情时返回 `{state:"complete",unavailable:true}`。 |
| `owned-workspace-submit` | `actorCode`、`sourceId`、`clientId` 和 `operation:"approval-answer"`，附 `reviewRequestId`、`version`、`choice:"approve"\|"reject"`。返回 `requestId`。重试使用原请求内容和 `clientId`。 |
| `owned-workspace-result` | 确认后返回 `{state:"complete",approvalReceipt:{state:"recorded",choice,version,decidedAt}}`。审批或成员变化时返回 `approvalReceipt:{state:"changed"}`，未获来源授权时返回 `approvalReceipt:{state:"unavailable"}`。 |

浏览器每个账号最多排队 4 条详情或决定请求。精确发布设备领取决定后，还需调用 `owned-workspace-authorize-answer`，由 Friends 在同一事务中核对当前浏览器会话、来源代次、选择版本和已发布成员。决策提交后有 15 秒的授权窗口，单次授权最多 4 秒。对同一领取凭据的重试只返回原剩余有效时间。授权前撤回或退出会取消请求，已经授权并在窗口内由 Mac 提交的决定保留。源端使用与 Mac 和 iPhone 相同的版本化决定事务和原幂等键，Friends 只转发请求和最小回执。

| Action | Fields and response |
| --- | --- |
| `owned-workspace-submit` | Signed-in native client or browser. `{actorCode,sourceId,agentId,operation,clientId,threadId?,text?}` returns `{requestId}`. The owner-only `agent-info` operation takes no thread or text and returns a display snapshot without opening a conversation. Live chat operations include `open`, `read`, `history`, and the legacy `send`. `retry-delivered` takes `messageId` and `runId` in the exact original thread and retries a confirmed failed execution. Request retries use the same `clientId` and content. |
| `owned-workspace-result` | Same login that submitted the command. `{actorCode,sourceId,requestId}` returns `{state,agentId,agentInfo}` for a successful `agent-info` read or `{state,thread?}` for chat. Chat results include a bounded window of recent text messages. Owned user messages can carry `outgoingClientId` for reconciliation and `executionState` for deferred or failed execution. A retryable failed execution also carries `replyRetryRunId`. |
| `owned-workspace-result` legacy send receipt | The original login can query `{actorCode,sourceId,agentId,threadId,clientId}` within the existing two-minute relay window. It returns only `{state:"waiting"}` or `{state:"complete"}` for an exact prior send and retains the publisher and source epoch checks. A `404` means the outcome cannot be recovered from this receipt. |
| `owned-workspace-claim` | Published native source only. `{actorCode,sourceId,epoch,claim}` returns `{request,durableSendPending?}` and refreshes the source heartbeat. `durableSendPending: true` signals that a durable send can be claimed. |
| `owned-workspace-finish` | Native source with the current claim. `{actorCode,sourceId,epoch,claim,requestId,result}` acknowledges the projected result. |
| `owned-workspace-withdraw` | Native source only. `{actorCode,sourceId,epoch,offline?}` closes the current live relay and drops its short-lived commands. Normal app shutdown sends `offline: true`, keeping durable sends available for the source's next epoch. Explicit withdrawal also revokes the pending durable sends. |

### Durable workspace sends

An authenticated client can queue text for an enrolled source and published Agent while the source is offline. The scope is `{actorCode,sourceId,agentId,threadId,clientId}`. An accepted send is owned by that account and scoped to its original conversation and publisher.

| Action | Fields and response |
| --- | --- |
| `owned-workspace-send-enqueue` | Scope plus `text`. Retries share the original scope, identifier, and text. |
| `owned-workspace-send-status` | Scope only. An unknown send returns `404`. |
| `owned-workspace-send-cancel` | Scope only. Before the first claim, cancellation reserves that identifier and prevents delayed enqueue retries from delivering it. |
| `owned-workspace-send-claim` | Current native publisher only. `{actorCode,sourceId,epoch,claim}` returns `{request:null}` or `{request:{agentId,threadId,clientId,text},validForMs}`. The source may commit the message within that relative window, up to four seconds including transit time. |
| `owned-workspace-send-finish` | Current native publisher only. Scope plus `epoch`, `claim`, and `result:{messageId}` or `result:{unavailable:true}`. The source acknowledges delivery after saving the original message. A repeated matching acknowledgement returns `{ok:true}`. |

Enqueue, status, and cancel return `{state:"queued"|"delivering",sourceOnline}`, `{state:"delivered",messageId}`, or `{state:"canceled"|"unavailable"|"unknown"}`. Terminal `unavailable` and `canceled` rows never dispatch again under the same identifier, so a retry of that text uses a fresh identifier. `unknown` keeps its identifier and is resolved on the source or removed locally rather than automatically resent. A claim followed by expiry or revoked access can leave delivery unknown if the source saved the message before the acknowledgement was lost. Delivery to the Mac is independent of whether the Agent can run immediately. The source deduplicates by the original send identifier before it executes the Agent. Messages wait on the relay for up to seven days while the originating login and workspace access remain valid. The relay clears the queued body on resolution and holds receipt metadata for up to 30 days. Service backups that include `friends.sqlite` also preserve its mode-0600 `owned-workspace-send.key` if it has been created.

### 临时组队

在个人工作区从自己的普通私聊发起。MCP、原生个人服务会话和访客身份不参与自动派工。本机助手及已经连接的 A2A 联系人使用现有执行队列。

- `POST /api/chats/:sourceThreadId/task-team` 接受 `{clientId,title,text,sourceMessageId?,attachmentIds?,steps}`。按顺序确认 2–4 个步骤，涉及 2–3 位 Agent。每个步骤为 `{contactId,instruction,expectedIdentity,sharePrevious?,shareAttachments?}`，其中 `expectedIdentity` 来自用户预览时联系人的 `taskTeamIdentity`。附件限所选原消息里的文本，最多五份、合计 64 KiB。确认在一个事务里创建私有群、保存任务摘要并加入队列。相同请求标识与内容复用同一结果。
- 聊天工具 `create_room` 可以附上 `taskSteps`，审批后启动已列分工。主人可通过原审批接口的 `taskTeam` 字段确认调整后的群名、摘要、附件和步骤。原私聊和源消息通过保存的审批绑定。批准这类提案时，若同一私聊里已有本人在提案之后按相同群名和相同分工手动建立、仍未结束、本人仍在群内、且不是任何已批准提案产生的任务群，返回 409 `task_team_duplicate`，不会把同一份工作派发两次；主人可以拒绝该提案，或在批准时用 `taskTeam` 调整分工。
- A2A 步骤发送任务摘要与本步骤指令。只有该步骤明确授权时才发送前序交付及选定的附件。临时群中补发给 A2A 的消息使用本次正文及附件。任务组队的资料及目录限已参与的聊天范围。已发送且有任务标识的运行在重启后读取原 `taskId`。无法取得任务标识或原任务无法读回时等待人工核对。主人确认原服务的任务已停止或不存在后，可向 `POST /api/chats/:id/acknowledge-task-team-stop` 提交 `{clientId,runId}`，依赖步骤随即标记为阻塞。
- `POST /api/threads/:id/retry` 接受 `{clientId,runId}`，可继续同一临时组队中明确未发送的 A2A 步骤，每步最多两次。继续前检查成员、前序交付和原连接身份。已完成的交付与运行标识保留，依赖步骤继续等待原结果。已发送的请求通过原任务核查入口处理。
- 每一步发布成果时在 `thread.taskTeam.deliveries` 固定该步的交付 `{runId,step,artifactId,messageId,at}`，之后的版本不会改写这些记录。已固定的交付在任务结束前即可经 `/api/library/materials/open` 按当前权限读取，并经 `/promote` 转交给别的 Agent；`promote` 返回首次导入时的 `revisionId`，所以原聊天的任务卡始终指向交付当时的那一版。原私聊里的组队确认卡按回执中的目标会话 ID 读取这些记录，显示当前步骤、负责人和交付入口。已固定的交付同时进入素材库检索，任务进行中即可在资料库找到；未固定的中间稿仍不出现。卡片始终以第一份固定交付为主入口；后一步或同一步再次固定的新增交付在任务进行中紧随其后并以主入口标记区分，任务结束后收进「其他交付」，都不会改写原卡指向的版本。
- 在本人会话发送独立的 `/stop` 时，服务在模型排队前处理指令。只选择唯一符合条件的运行，支持用 @handle 指定对象。引用、附件和普通对话不触发。已派发的远端执行仍需确认，停止等待不代表远端退出。原有 cancel API 和 stopRedo 元数据保留兼容。
- 已登录的原生客户端从 Friends 快照的 `cloudBot` 读取官方助手、预览、未读和当前处理方。使用 `POST /api/friends`，发送 `{action:"cloud-bot",actorCode,request:{agentId:"pile-in-ai",action:"chat"}}`。嵌套请求沿用 Web Agent 协议，限定已授权的云端助手。发送时带上当前 `hosted.version` 作为 `processorVersion`，重试沿用同一小写 UUID `clientId`。历史翻页使用 `before`，已读带上 `epoch` 和可见结果的版本回执。Web 浏览器仍使用同源 `/api/web-agents`。两者共享同一账号的消息、已读状态和额度。
- Web Agent 运行期间，以斜杠开头的纯文字跟进通过 `POST /api/web-agents` 的 `follow-up` 动作交给服务判断，携带当前账号、Agent、原任务 ID 和消息客户端 ID。返回 `accepted: false` 时由浏览器保留原有排队行为。配对运行器通过已有 send 动作处理。
- `GET /api/threads/:id/append-options` 返回在这句补充发出之前它会怎么走：`{target,queue,amend,stopRedo,original,withdraw}`。`target` 为 `{threadId,title,runId,status,handler:{contactId,name,handle}|null}`——当前会话本身是未结束的任务群时就是它；否则按 `taskTeam.sourceThreadId` 反查本会话建出的任务群，同一来源有多个任务时取最新且未结束的那个；再否则取本会话里已批准组队提案指向的任务群。没有可追加的任务时 `target` 为 `null`。任务群成员策略是 `mention`，所以追加会带上当前轮负责人的稳定 handle，默认只派发给这一位；普通群聊交流改用「回复这条消息」，不带 mention。客户端与服务端按同一套规则识别 mention：handle 后可以紧跟中文等非 ASCII 文字（`@trip_helper改成三天` 仍算一次 mention），只有 ASCII 字母数字与 `_` `-` 会继续 handle 本身；主人已经写下的 mention 不会被再写一遍。`queue` 只在当前轮还有能联系到的负责人时为 `{available:true}`，否则为 `{available:false,reason}`——这时不提供「排到下一轮」，因为没有 mention 就无人应答，补充会静默沉底。`amend` 在没有执行器能证明支持运行中追加输入时恒为 `{available:false,reason}`。`stopRedo` 只在当前轮仍在运行或等待本人回答、且没有未确认的停止时给出 `runId`；正在等停止回执时为 `{available:false,waiting:'stop_receipt'}`。`original` 只在存在可核查的运行时给出 `runId`，判定与 `POST /api/threads/:id/reconcile` 一致：运行已结束、结果仍未确认（`unknown`、`cancelPending` 或 `requiresReconciliation`），并且有可读回的原会话或远端 `taskId`；仅有 `stopUnconfirmed` 的运行不满足条件，因为核查入口会拒绝它。`withdraw` 列出本人在该任务群里仍未派发的补充 `{messageId,text,at}`：不含任务计划本身的消息（它的全部运行都在 `taskTeam.runIds` 里），也不含带媒体附件的补充。非本人成员返回 403 `not_a_member`，会话不存在返回 404。
- `POST /api/threads/:id/withdraw` 接受 `{clientId,messageId}`，返回线程快照与 `withdrawn:{id,text,replyTo,attachments:[{name,text}]}` 供草稿继续编辑。`:id` 可以是任务群本身，也可以是它来自的那个聊天：两种情况都取回同一个任务里的补充。只取回运行仍为 `queued`、`phase=prepare`、`deliveryState=not_sent`、`actionState=not_started`、没有外部任务标识也没有已保存输入的补充；这些运行标记为已取消，消息记 `withdrawnAt`。判定与 `GET /api/threads/:id/append-options` 的 `withdraw` 一致：任务计划本身不能取回（409 `supplement_is_plan`），带媒体附件的补充不能取回（409 `supplement_has_attachment`），已派发的补充返回 409 `supplement_dispatched`，重复取回返回 409 `already_withdrawn`，没有排队运行的消息返回 409 `nothing_queued`。非本人成员返回 403 `not_a_member`，会话或消息不存在返回 404 `not_found`，缺少 `messageId` 或带其他字段返回 400。相同请求标识复用同一结果。
- 追加产生的运行默认不是任务步骤：普通补充只产生一个没有 `groupTask` 的运行，它不在 `taskTeam.runIds` 里，所以它的产出不会固定进 `taskTeam.deliveries`，不进入任务卡的交付列表，也不进入素材库在任务进行中可固定的成果范围。唯一的例外是任务群里按普通群聊同一套 `explicitGroupPlan` 规则显式点名多个阶段的补充（例如 `@trip_helper 改成三天，然后让 @bo 复核`）：它会按阶段生成带 `groupTask` 的运行。这些运行仍不在 `taskTeam.runIds` 里，所以不计入任务步骤（`taskTeam.runIds` 缺失时卡片按全部带 `groupTask` 的运行显示步骤），也不参与任务是否完成的判定；但它们发布的成果按 `thread.taskTeam && run.groupTask` 固定进 `taskTeam.deliveries`，会出现在任务卡的交付列表里，也进入素材库在任务进行中可固定的成果范围。任务是否完成始终只按 `taskTeam.runIds` 里的步骤判定。追加产生的运行在排队或运行时同样会挡住 `POST /api/chats/:id/finish-task-team`，直到它自己结束。
- `POST /api/chats/:id/finish-task-team` 接受 `{clientId}`。群中所有运行和审批都处理完毕才可结束。任一运行处于 `queued`、`running`、`verifying`、`needs_input`、`unknown`，或仍有 `cancelPending`、`requiresReconciliation`，返回 409 `task_team_pending`。计划步骤均完成且各有带正文的交付时，回执标记为 `completed`，其余情况为 `partial`。旧任务缺少 `runIds` 时按所有带 `groupTask` 的运行计算计划，保留原存储格式。结束后群与成果保留，可经原私聊回执或搜索打开，不能再追加运行。

### Agent 工作列表

个人工作区首次启动此版本时，在 `documents` 上建立 SQLite 局部索引 `documents_agent_work`，只索引可能含有组队记录、组队提案或回执的会话。首次建立需要扫描现有记录，后续写入由 SQLite 自动维护。普通文字也可能匹配候选条件，工作列表始终解析实际字段并核对成员和交付范围。索引可重建，无需改写会话或迁移 `user_version`，旧客户端可继续读写同一格式。

`GET /api/agent-work` 返回 `{tasks:[{team,decision?,origin}],seen:[artifactId]}`。本人所属的每个临时任务群各一条。还在等本人确认、尚未建群的提案以 `team:null` 返回。若本人在提案等待期间已在同一私聊按相同群名和分工手动建队，该提案合入对应任务，保存在 `origin.supersededProposalId`。

- `team` 包含 `{id,title,updatedAt,taskTeam:{sourceThreadId,sourceMessageId,runIds?,finishedAt?,outcome?,deliveries},runs,messages,artifacts,decisions}`。旧任务缺少 `runIds` 时响应仍省略该字段。工作列表和任务卡共用计划进度与待处理状态，角标只计需要本人操作的条目。
- `runs` 保留所有带 `groupTask` 的运行及其步骤、负责人、进度和错误摘要。普通补充请求仅在尚未解决或标有 `stopUnconfirmed` 时返回，限于 `{id,status,cancelPending?,requiresReconciliation?,stopUnconfirmed?}`。两类运行的标记只在为真时返回。补充运行可以阻止任务结束，不增加计划步数。
- 本地执行回执可以带 `usage:{source,scope:"run",model?,inputTokens?,cachedInputTokens?,outputTokens?,costUsd?,partial?}`。来源为 `codex`、`claude` 或 `pi`，必须与原执行器相符。输入已含缓存读取和写入，`cachedInputTokens` 只列已知的缓存读取。金额为 CLI 报告的美元估算，未提供时省略。Pi 的默认空计价可能是 0，因此只记录其正数金额。Codex 持续会话只取当次最后一次模型请求并标注 `partial:true`，不使用累计会话数。没有可靠回执的运行可以没有 `usage`。工作列表仅向组队步骤投影这些字段，普通补充请求不带用量。
- `deliveries`、`messages` 和 `artifacts` 仅包含当前可见的固定交付、对应消息摘要和成果元数据。交付按资料库的来源消息、受众、作者和成果所属群核对，固定记录的 `runId` 必须与会话中的成果元数据和资料库中保存的原始成果同时一致。完整内容仍需按当前权限通过 `/api/library/materials/open` 读取。`seen` 只列出当前可见交付的已读记录。
- `decisions` 仅包含待决定项。每个决定和来源 `decision` 限于 `{id,state,title,createdAt}`，待确认提案另带 `decision` 的选择摘要与 `taskTeamDraft:{title,steps:[{contactId,instruction}]}`，不带决定的 payload 或 preview。`origin` 为 `{threadId,decisionId?,decisionPending?,receiptMessageId?,supersededProposalId?}`，只有本人仍在来源会话时才提供原决定或回执定位信息。

`POST /api/agent-work/seen` 接受 `{artifactId}` 并返回 `{seen:true}`。重复请求保留首次阅读时间。未固定的中间稿、已撤销访问或来源不符的交付返回 404。缺少 `artifactId`、空字符串或带其他字段返回 400。客户端打开前重新读取列表，按原任务和所选交付 ID 核对。列表读取失败与任务已不可达分别提示。

## 私人会话整理

已登录的原生 Friends 快照包含 `desktopDirectory[]`。每个来源提供 `id/name/online`、已有聊天路由的 `agents` ID、`contacts`、`connections` 与 `chats`。联系人和连接仅含 `id/kind/name`。会话增加 `updatedAt/readSequence/readBaseline`，私聊通过 `peerKind` 区分人与 Agent。只有原有工作区授权可以读取正文、访问草稿或执行请求。

`mobile-source-publish` 成功时的 `desktopGeneration` 表示支持桌面目录，首次为 null。来源桌面通过 `desktop-directory-publish` 提交 `actorCode/sourceId/previous/generation/batch/rows/complete`。每批最多 100 项，从 0 连续递增，非末批传满 100 项。服务核对来源设备和旧版本，最后一批才整体替换，冲突返回 409。空末批可清空。旧服务不返回能力字段，客户端沿用原有 Agent 索引。

`workspace/<来源>/<线程>` 同时标识本机和其他 Mac 上的同一会话。只有目录摘要的行也可置顶、归档、调整顺序、标记已读和未读。目录槽位使用 `directory/<来源>/<Agent>`、`directory-person/<来源>/<联系人>`、`directory-connection/<来源>/<连接>`，均通过 `agentDirectoryPins` 和带版本的 `conversation-preferences-set` 整理。它们与会话置顶相互独立。

新版服务在已验证账号快照中返回 `dialogList: [{key,activityAt,pinOrder?,hasDraft?}]`。列表按置顶位置降序、草稿优先、活动毫秒数降序、会话键升序排列。归档按以下偏好单独筛选。客户端从原数据源读取标题、消息和路由。未加载的普通历史仍可续页，已置顶的自有线程与共享会话随首页返回，不占普通页的游标名额。自有线程的置顶集合变化时重新读取快照。

`conversation-pins-swap` 接受 `{actorCode,key,version,other,otherVersion,requestId?}`，两项都必须可读、已置顶且归档状态一致。事务交换位置、递增两项版本，返回 `{revision}`。过期返回 409。结果未知时先刷新列表。旧服务缺少 `dialogList` 时不提交交换。可选的 `requestId`（8–160 个字符，`A-Za-z0-9_.:-`）在同一账号内幂等：相同交换对用同一 `requestId` 重放返回当前 `{revision}`，不再次交换也不递增版本；不同交换对复用同一 `requestId` 返回 409。响应丢失后重试应复用同一 `requestId`，旧调用方仍可省略。

有消息的设备对从 `devicePeers[].preferenceKey` 得到 `device/<不透明标识>`，仅两个有效登录可置顶和归档。不得将其用作收发路由、草稿、静音或会话已读键。目录的 `agentDirectoryPins: [{key,version,pinned}]` 按已置顶优先、新置顶在前排列。已发布 Agent 使用 `directory/<来源ID>/<Agent ID>`，接收的 Agent 使用 `directory-shared/<接收会话ID>`。目录只接受下述操作中的 `pinned`，不影响原线程。详见[同步边界与回退](personal/dialog-sync.md)。

签入后的 Friends 状态包含 `conversationPreferences` 和当前账号可用的 `conversationPreferenceSources`。来源列表包含仍在使用的本机来源与桌面来源；只要账号的 Scout 会话存在，也包含 `pile-in-account`，最后一个执行来源退出后收起。客户端只用其中的来源开放 `workspace/<来源>/<线程>` 的置顶、归档、静音、草稿和已读同步。`conversation-preferences-set` 接收 `{actorCode,key,version,field,value}`，`value` 为布尔值。新会话的版本为 0。返回 `{preference,revision}`，`preference` 含会话键、版本、`pinned`、`archived` 和 `muted`。同一个值的重复请求可读回当前回执。旧版本提交不同的值时返回 409。

服务通过 `conversationMute: true` 声明 `muted` 写入能力。当前可静音范围是好友私信和已加入的好友群。设置按账号保存并仅修订本账号的快照。静音阻止该会话的后续通知入队，并移除等候投递的通知。已交给推送服务的通知继续由推送服务处理。消息与未读位置仍正常同步。取消静音后由新的消息触发通知。

会话键形式为 `direct/<好友码>`、`group/<群 ID>`、`shared/<接收对话 ID>` 或 `workspace/<来源 ID>/<原会话 ID>`。操作复用当前私聊关系、已加入群成员、定向 Agent 接收者和由发布 Mac 登记的原线程权限。整理状态由当前账号持有，变更仅推进该账号的修订号。归档和恢复保留原会话、置顶和未读状态。来源退役后快照收起相应设置。

签入后的 Friends 状态通过 `conversationReads` 提供账号私有的变更记录 `{key,version,manualUnread,sequence?}`。初始版本为 0。列表中的 `conversationReadHeads` 提供已知的消息 ID 或结果序号。好友私聊以消息 ID 推进已有已读位置，好友群还重新验证该消息对成员可见。Agent 会话使用持久回复序号，历史基线由来源提供。来源移除、撤回或索引重写令可见回复数减少时，服务端把已存的个人序号收敛到当前可见数并推进账号修订号，之后的新回复仍计为未读；旧版本留下的过大序号在服务启动时修复。托管 Web Agent 使用 `agent/<Agent ID>` 和服务端结果序号。

`conversation-read` 接收 `actorCode`、`key` 和 `operation`。手动操作 `mark-unread` 和 `mark-read` 需要列表看到的 `version`，过期写入返回 409。标为已读仅确认请求提供的 `messageId` 或 `sequence` 及之前的消息。主动打开会话时，`open` 只清除请求版本对应的手动标记。自动读取 `observe` 只提交已显示的 Agent 回复序号，不能超过当前可见的最新序号；若账号已存序号大于当前可见数，`observe` 和 `mark-read` 会先将其收敛到当前值。它与好友的 `read-position` 都可以推进位置，并保留手动标记。定向 Agent 的隔离名片窗口可通过绑定会话的 `card-observe-read` 提交同样的已读位置。

签入后的 Friends 状态另以 `conversationDraftPreviews` 提供该账号每份非空草稿的 `{ 会话标识: 预览 }`：空白折叠为单个空格，最多 120 个字符且不在代理对中间截断。预览即短草稿的完整正文；超过 120 个字符的草稿只带正文头部，尾部不入快照。草稿正文仍由 `conversation-draft` 按会话读取。快照只列出作者仍有权读取的会话，失去访问权后该会话的预览与偏好一起消失。

`mobile-source-publish` 返回 `threadIndexGeneration`。识别该字段的 Mac 可提交 `mobile-source-thread-index`，请求包含 `{actorCode,sourceId,generation,previous,batch,threads,complete}`。发布设备与账号须和原来源一致。`previous` 绑定上次发布的目录，首次为 `null`。从第 0 批开始，每批最多 50 行。每行含选中 Agent 的原线程 ID、Agent ID、标题和活动时间戳。声明 `threadReadSequences` 的服务也接收已保存的 Agent 回复总数及升级时的已读基线。确认最后一批后原子替换索引，上传中断时仍返回上一次完整目录。移除 Agent 或撤回来源时同步清理可见条目。

浏览器 Friends 快照中的 `ownedAgentThreads` 提供已允许 Web 连接的自有工作区会话首页。用 `owned-agent-thread-index` 的 `{actorCode,before}` 续页，`before` 为上页的 `nextCursor`。列表按活动时间戳降序排列，`nextCursor.updatedAt` 与该边界行的 `updatedAt` 相同；接受排队发送或确认提交历史会推进原线程索引行的活动时间戳，取消尚未领取的排队发送会把活动时间恢复到剩余活动或接受前的值；列表与详情使用同一时间基准，旧数据在升级后的首次启动中回填一次。发送、取消和历史提交都会更新列表快照，续页发现快照变化时从首页重读。发布设备分批上传索引时，服务端在启用新一批索引前核对最新活动时间。每行可带来源 Agent 目录当前发布的 `appearance`，按 `sourceId` 和 `agentId` 读取，来源离线时仍保留。账号群行还带 `avatarMembers`（有序、去重、最多九项，含 `self`），客户端据此绘制统一的群头像。头像更换会更新 `snapshot`，已经保存的会话无需重新上传。照片继续通过同账号的 `mobile-source-portrait` 读取。跨设备整理和归档按 `sourceId` 与原线程 ID 保存。有 `historyVersion` 的会话可直接从 Friends 读取文字记录。其他会话继续由来源 Mac 读取并核对 Agent 身份。

For signed-in clients, `ownedHistoryProtocol: 1` signals support for [owned Agent history sync](personal/owned-history.md). A native publisher checks `historyProtocol: 1` on the catalog receipt before sending a `historyVersion` in its thread index. The local Mac action `local-history-sync` takes `expectedProfileCode, origin, sourceId, enabled`. It changes the owner's saved preference. Its acknowledgment does not certify that the upload or removal finished.

| Friends action | Fields beyond actorCode, sourceId, agentId, threadId | Result |
| --- | --- | --- |
| `owned-history-append` | Native publisher only. `generation, previousHash, messages, complete` | `hash, complete` of the verified prefix. |
| `owned-history-read` | Optional `afterHash` or `beforeMessageId` | `version, online, thread`, optionally `delta: true`. During backfill the result can be `pending: true`. |

Friends 快照的 `receivedConversations` 带当前账号仍可查看的已接收 Agent 对话首页，含原始会话 ID、所有者和可续聊的链接。`card-received` 的 `scope: "conversations"` 可按 `nextCursor` 续页。尚未接受、已拒绝及撤销的邀请不会成为会话行。
已验证的 Web 会话收到 `receivedAgentResume: true` 时，待批准、拒绝或到期的访问入口可独立只读打开原会话。从旧服务取得的名片仍使用原入口。会话绑定只供同一浏览器会话核对，不能授权打开或发送。

## iPhone companion

The native Mac workspace publishes a private discovery record to its verified Friends account at launch and refreshes it while signed in. The record contains the Mac name, Agent names and availability, and the HTTPS homeserver and Matrix ID of a connected self-managed account when available. Source IDs stay stable across launches. Another verified native device on the same Friends account can read the record using `mobile-source-list {includeDiscovered:true}`. Discovery records persist while offline and can be removed using `mobile-source-remove`. Discovery gives no access to conversations, device credentials, or execution.

The Mac workspace can serve the iPhone through a separate loopback listener. Put a regular file named `mobile-companion.json` in the selected personal workspace directory with mode `0600` and the same OS owner as the Pile In application. Pile In loads the file when the workspace starts. The settings are:

| Field | Meaning |
| --- | --- |
| `port` | Loopback listener port, from 1024 through 65535 |
| `publicOrigin` | Exact HTTPS origin the iPhone reaches over the Tailnet or its private reverse proxy. Loopback HTTP is accepted for isolated development |
| `ownerCode` | The logged-in Pile In owner's profile code |
| `pairingCodeHash` | Lowercase SHA-256 hex digest of a one-time, cryptographically random 32-byte code encoded as base64url |
| `sourceName` | Name shown for the Mac workspace in the iPhone app |
| `sourceId` | Optional fresh lowercase UUIDv4 for re-enrolling or moving a workspace after retirement. Use a new pairing code with it. A source that keeps the same ID keeps its existing device scope |
| `agentIds` | IDs of already adopted Agent contacts that this owner allows the iPhone to use. `GET /api/contacts` on the Mac lists these IDs |
| `allowApprovals` | Enables scoped decision previews and responses when true |
| `allowSharing` | Enables publishing and managing eligible Agent cards when true |
| `allowMCPConnections` | Opts paired devices on this source into managing preset MCP connections. Browser authorization and access tokens require the private HTTPS origin |
| `accessEpoch` | Optional positive integer, default 1. Increment it and restart the source to revoke all paired phones |

Route the private HTTPS origin to this dedicated listener. Share only the raw pairing code with the intended owner for use in the iPhone app. The file holds its digest. A fresh code hash allows another enrollment after the Mac app restarts. The same authenticated pairing request with the same `clientId` returns its original device credential while it remains active. The phone can revoke its own credential through `DELETE /device`. An independent epoch change lets the owner revoke lost devices.

On a supporting Mac and Friends service, the iPhone requests a six-digit code from the chosen source over private HTTPS. The Mac presents the code in its native window. A request is bound to the verified iPhone sign-in session and this source, expires after two minutes, and allows up to five incorrect attempts. The short code is transient. The source issues a random device credential only after verifying it. A retry of the same successful request with the same `clientId` can retrieve that credential until the request expires. Friends verifies the account and supplies an opaque, source-scoped pairing session identifier without receiving the code.

The Mac publishes a private Agent catalog to the configured Friends service under the same logged-in owner. The catalog contains basic Agent labels and source connection details. This private HTTPS route uses separate iPhone enrollment. The default account relay supports opening, reading, and sending text in an Agent conversation without enrolling the phone. Use Friends action `mobile-proof` with `{sourceOrigin}` to get a short-lived source-bound proof. Send `Authorization: Bearer <proof>` to the Mac listener and `X-AgentRoom-Device: <deviceToken>` after pairing. The Mac checks both the mobile proof and its current source account with Friends. When Friends advertises `mobileSourceRetirement`, the Mac also supplies its `sourceId` with `mobile-proof-check`. Legacy checks at a retired address are denied because they cannot distinguish a new source from a retired one. Upgrade the Mac before re-enrolling at the same address. Source requests use native clients. Browser-origin requests are rejected except for the MCP authorization callback described below.

Paths below are relative to `/api/mobile/v1`.

| Method | Path | Contract |
| --- | --- | --- |
| POST | `/pair/request` | `{deviceName,clientId,sourceId?}` returns `{requestId,expiresAt,sourceId,sourceName}` and opens the source dialog |
| POST | `/pair` | `{pairingCode,deviceName,clientId?,requestId?}` returns `{deviceToken,sourceId,sourceName}`. For short codes, `clientId` and `requestId` are required |
| GET | `/state` | Returns `{sourceId,sourceName,explicitShareAudience?,liveActivityBinding?,textAttachments?,approvalConsentDigests?,agents,threads,approvals}` scoped to this source. The optional capability flags advertise email sharing, exact run binding, bounded text attachments and exact approval consent |
| GET | `/mcp` | Lists the source’s MCP presets and connection status, whether browser authorization is available, and the requesting device’s active flow if any |
| POST | `/mcp/connect` | `{presetId,token?}` connects a public or token-based preset. The Mac verifies the catalog and stores the credential in its own vault |
| POST | `/mcp/oauth` | `{presetId}` starts browser authorization for an OAuth preset or renews its lapsed connection on this Mac |
| GET | `/mcp/oauth/:id` | Reads the requesting device’s current flow. `callback_received` means the browser returned and the iPhone can request token exchange |
| POST | `/mcp/oauth/:id/complete` | Exchanges once after the phone presents a fresh paired-device proof. The Mac verifies the tool list and revalidates the device session before saving |
| POST | `/mcp/oauth/:id/cancel` | Cancels a waiting flow owned by the requesting paired device |
| GET | `/threads/:id` | Returns the original allowed conversation with up to 100 recent text messages plus optional `thread.trackedRuns` and `thread.historyCursor` |
| GET | `/threads/:id/history/:beforeMessageId` | Returns up to 100 earlier messages in the same authorized conversation with a cursor when more history precedes the page |
| GET | `/threads/:id/runs/:runId` | Returns the current phase of one eligible run from the source's stored run record |
| POST | `/threads/:id/runs/:runId/live-activity` | `{registrationId,bindSecret}` binds a Friends reservation to the exact active run and returns `{ok:true}`. Requires both the source binding capability and Friends Live Activity registration |
| POST | `/agents/:id/open` | `{clientId}` opens the existing personal direct conversation or creates it through Messenger |
| GET | `/agents/:id/card` | Returns `{profile,agentInfo}` for an allowed owned Agent. Both this endpoint and the relay use the public model and quota projection above. No account identity, history or binding is returned. The profile is optional. Includes the harness, color, icon, and optional Base64 `portraitSvg` |
| POST | `/threads/:id/messages` | `{text,clientId,attachments?}` appends to the existing conversation through its durable idempotent command |
| POST | `/decisions/:id` | `{choice,version,clientId,consentDigest?,replacesLegacyClientId?,replacesLegacyChoice?}` resolves the exact local decision version via Decisions, or the original request for a shared Agent card |
| POST | `/agents/:id/share` | `{clientId,audience?,recipient?,name?,description?,shareDuration?,requireApproval?}` returns `{url,cardId,expiresAt?,expired?,requiresApproval?}`. Explicit `friend` requires an accepted friend's code, `email` requires a valid recipient email, and `public` requires no recipient. Omitting `audience` uses the original friend-code or public-link behavior, supported by previous Mac versions. `shareDuration` requires both companion `shareExpiration` and Friends `cardShareExpiration`. Directed `requireApproval` requires companion `shareApproval` and Friends `cardShareApproval`. Replaying the exact request for a revoked link returns `409 card_share_revoked` |
| GET | `/agents/:id/shares` | Returns `{shares:[{id,url,audience?,recipient?,expiresAt?,expired?,requiresApproval?,renewable?}]}` for cards owned by the current Mac device. Only friend cards include a recipient code |
| GET | `/agents/:id/group-shares` | Returns `{shares:[{groupId,agentId,pendingRemove}]}` for this Agent on the paired source |
| POST | `/agents/:id/group-shares` | `{groupId,audienceVersion,clientId}` authorizes the verified joined members reviewed via `group-view.shareAudience`. `clientId` is a UUID. Returns `{agentId}` and reuses the exact grant on retry |
| POST | `/agents/:id/group-shares/:agentId/revoke` | `{groupId}` revokes the same source grant and returns `{agentId}`. The source and Friends check the route's Agent and exact group |
| POST | `/agents/:id/shares/:cardId/renew` | `{clientId,expectedExpiresAt,shareDuration}` extends a live finite share on the paired source and returns the durable `renewal` receipt |
| POST | `/agents/:id/shares/:cardId/revoke` | Revokes the source card for the specified Agent. Safe to repeat |
| DELETE | `/device` | Revokes the current phone credential |

With `allowMCPConnections` enabled, `/state` advertises `mcpConnections: true`. Mobile OAuth progress includes the initiating `presetId` when available so the phone can restore the correct service row. On a lost connect response, the iPhone reads the catalog once to check for a saved connection. OAuth registers `https://<configured-origin>/api/mobile/v1/mcp/oauth/callback`. This single browser route checks the per-attempt state and holds the returned code in memory. It does not exchange a token or save a connection until the authenticated iPhone explicitly completes the flow. If a provider rejects this callback URI, connect from the Mac’s browser instead. Chat access, Agent scope and tool approvals continue to use the Mac’s existing permissions.


Group Agent sharing requires companion `groupAgentSharing`, Friends `mobileGroupAgentSharing`, and the original paired source. `canShareToGroup` identifies Agents currently ready to publish. Grant and revoke use the existing Friends group records and recheck the paired login within the write transaction. A changed member snapshot returns `409 group_state_changed`. Newly joined members receive access only after a fresh review. The source reconciles an unconfirmed local attempt against the same grant ID and preserves newer grants. An iPhone upgrade of a legacy whole-group grant retires that grant in the same Friends transaction. A revoked grant cannot be recreated by replaying its creation request.

A decision includes `id`, `threadId`, `title`, `summary`, `version`, `state`, `choices`, and the exact preview when available. The phone list and push publisher include eligible Pile In decisions. Provider approval cards and decisions requiring their original app stay at the source. The phone decision endpoint rejects writes to those records. `originalAppOnly` on older sources identifies original-app-only cards, and `pdec_` followed by 40 lowercase hex characters identifies legacy provider cards. A share trial decision has an ID starting with `card_`, uses the durable first-request ID, and returns `{thread:null}` on completion. The Mac's existing Agent Card worker handles approved work. A pending approval can emit a Friends mobile push event carrying only its source ID and opaque decision ID.

A source advertising `approvalConsentDigests: true` includes a per-pairing `consentDigest` on eligible pending local decisions. Send that digest with the reviewed choice and version. The source checks the current projected details and choices inside the decision transaction. Changed details or choices return `409 mobile_approval_consent_changed`, and version changes keep the existing conflict. The same paired device can replay the accepted request with the original `clientId` and digest. Legacy clients can continue sending the original fields. Guest Agent Card requests use the existing Friends decision path and return `400 mobile_approval_consent_unsupported` if given a digest. Their state entries may include `cardAgentName` for localized display. Existing titles, choice labels, and choice keys remain available to older clients.

The signing key is derived from the source workspace's private local credential vault and cached for the current process. Pending digests survive a source restart with the same vault and source binding. The source looks up an accepted request using its original fields and pairing before checking the current signing key. A process that cannot derive its signing key keeps serving the legacy approval projection without the capability or digests. A new write that includes a digest requires a fresh review once the source can attest it again. Clients should retain the original choice, version, `clientId` and digest presence and value together for any unconfirmed request.

With `approvalConsentLegacyReplacement: true`, a paired client can replace an unconfirmed pre-digest submission after the user reviews the current pending version. Submit a new `clientId`, current digest and choice together with the old exact `replacesLegacyClientId` and `replacesLegacyChoice`. Both attempts use the same decision version. The source checks the pending decision and digest, retires the old key and records the new choice in one transaction. If the old attempt already committed, the decision version has advanced and the new submission shows a conflict. If the new transaction commits first, a delayed old send receives an idempotency conflict. A failed new transaction leaves the old key unchanged. Guest Agent Card requests stay on the existing Friends path.

The run status route requires the source-bound owner proof and current paired device. The ID must identify a run in the specified allowlisted direct Agent conversation, tied to a message sent by the owner or a local timer run with a matching server-owned schedule slot receipt for that exact run and thread. Shared runs, previews, manual plan launches, unbound system messages and child tool operations are ineligible. Unknown IDs and ineligible runs return `404`.

The response is `{runId,phase,createdAt?,startedAt?,finishedAt?}`. The phase is one of `queued`, `running`, `waiting_for_input`, `verifying`, `stopping`, `completed`, `failed`, `blocked`, `cancelled` or `unknown`. A pending decision only affects the exact running run it belongs to. An uncertain stop or outstanding reconciliation reports `unknown`. Timestamps come from the persisted run, and `finishedAt` is available only for confirmed terminal phases.

`GET /threads/:id` on the paired listener includes up to 20 eligible runs in `thread.trackedRuns` in reverse acceptance order. A separate optional `thread.scheduledRun` returns the active local timer's phase projection without the system message, goal, plan ID or document. This field is independent of the visible history and disappears when the run finishes. Each `trackedRuns` entry adds the initiating `messageId` to the same run status projection. It refers to an owner message in the returned history. Clients can match the message to its specific run and use the exact run endpoint for subsequent reads. Older sources may omit the field. The Web workspace relay continues to return its bounded message history. Companion message submission and decision responses use the thread or decision shape documented above.

The paired listener reserves an exact run, handset credential and publishing session locally before it asks Friends to bind. An uncertain receipt can be retried for that same binding. Other runs cannot use the reservation. The source sends coarse phases and a monotonic version to Friends. Run and thread IDs, message content, decision details and ActivityKit tokens stay with their originating client or source. The source renews the lease while the run and pairing remain eligible. Confirmed completion publishes one final phase. Removing the handset credential or access attempts a neutral end while the original publisher is still authorized. An unavailable source stops renewing its lease.

Thread and approval state come from the source. Repeat an uncertain message submission with the same `clientId` and body. A new `clientId` submits a new request. See [the personal workspace and its routes](#default-personal-desktop-ipc).

When the paired source advertises `textAttachments`, an owned direct Agent message can include up to three `{name,text}` attachments along with the owner's nonempty message. Each UTF-8 attachment is at most 8 KiB with a combined limit of 16 KiB. Names are safe basenames of at most 120 UTF-8 bytes. The source preserves file text, including surrounding spaces, tabs and line endings, and sends it through the existing selected Agent chat operation. The file text follows the original conversation's workspace policy. Recent messages return optional `textAttachments: [{name,byteSize}]` summaries. A successful attachment POST also returns `sentMessage: {clientId,messageId,textAttachments}`, including when the original message has aged out of the recent 100. An unchanged retry uses the same `clientId` and exact attachment snapshots. The attachment bodies remain in the source workspace.

The optional companion leaves the desktop worker available if its config is invalid or the port is occupied. The desktop-only `GET /api/workspace/status` reports `mobileCompanion` as `disabled`, `starting`, `listening`, `invalid_configuration`, or `listener_unavailable`.

### 好友群消息置顶

已加入成员的 `group-view` 返回 `messagePins: [{id,name,text,createdAt}]` 和 `canManageMessagePins`。摘要最多保留正文前 180 个字符，最近置顶的消息排在前面。成员只会收到自己已有权阅读的原消息及摘要。旧服务可能省略这两个字段。

- `group-pin-set {groupId,actorCode,messageId,pinned}`。当前群主可置顶或取消置顶同群可读消息，重复提交当前状态返回 `{ok:true}`。每群可置顶最多 50 条消息。
- `group-pin-context {groupId,actorCode,messageId}`。已加入成员可以打开仍然置顶且有权阅读的原消息。返回 `{messages}`，包括原消息及前后各最多 10 条可读消息。

两项操作通过普通好友入口提交，要求当前登录身份与 `actorCode` 一致，包括自建旧服务的持有令牌身份。置顶引用原消息，成员读取游标和时间线顺序沿用原群规则。

### 好友群聚餐

已验证会话的 `group-view` 返回 `dining`。当前群主还会收到可用的公共 `diningAreas`。通过普通好友入口提交以下操作，所有成员操作需要当前账号的 `actorCode`。

- `dining-start {groupId,actorCode,clientId,agentId,publicArea,currency}`。群主为当前成员发起安排，使用已配置的公开地区和群内已获授权的 Agent。
- `dining-submit {groupId,actorCode,planId,input}`。本人的条件为 `{budget,diets,origin,maxDistanceKm}`。预算可为 `null`。位置为 `{precision:"area"|"precise",latitude,longitude}`，或者与距离上限一起填 `null`。只有本人的提交状态及全群数量会在此投影出现。再次提交相同条件使用原状态，不重复创建群任务。
- `dining-withdraw {groupId,actorCode,planId}`。撤回原安排的尚未交付结果，并清除该安排的条件。已交付的群消息按原群历史可见范围保存。

来源设备通过正常 `group-claim` 获得 `context.dining` 中的公开区域和币种。随后提交 `group-dining-search {jobId,claim}`，由服务读取可信目录、核对原群作用域并在同一个事务内发布结果。群任务提交不接受餐厅事实或替换条件。 [目录配置与数据边界](personal/friends.md#好友群聚餐)

### Caller folder in an encrypted Pi conversation

On POSIX desktop, the verified direct conversation can send an `agent-call` with a registered `folderProjectId` and `ownerReadable: true`. The native host checks the current window, Matrix account, device, publication and channel. It prepares a private snapshot, shows the root, recipient and number of eligible files, and authorizes that exact offer only after confirmation. Cancellation preserves the composer. The single-use offer expires in two minutes. No path, project ID or offer token goes into the call frame.

The caller retains the snapshot and proposals in memory for at most 15 minutes. The scan is limited to 8 nested directories, 3,000 entries, 256 eligible text files and approximately 1 MiB per snapshot. Individual files are limited to 12 KiB. The scan excludes hidden paths, links, other filesystems, executables, selected dependency and credential names, invalid text and recognized secrets. Filters cannot guarantee detection of private material. Choose a narrow folder and remove anything sensitive first. List and search may return partial results. The remote device and model can see requested contents. Previously delivered data cannot be recalled.

A run has up to 32 operations and five edit proposals. `folder_list`, `folder_search`, `folder_read` and `folder_propose_edit` operate on this snapshot. Proposals require a prior read. Only a successful run can be applied. Local `agent-folder-review` accepts `stop`, or `dismiss` / `apply` for one exact draft ID. Review compares full before/after text. Replacement checks parent, original file identity, ownership, mode and contents before a same-directory rename. Concurrent external editors have no shared lock. Stop, registration removal, expiry and process exit prevent further access. Stop discards pending drafts without terminating the remote model. No shell or direct write tool is exposed.

Pi guest profiles allow bounded display names and declarative thinking maps. For a private standard Pi catalog referencing a CC Switch shared-credential helper, a read-only SQLite equality check must also match the full provider definition. The helper is never executed. Normal CC Switch inventory remains metadata-only.

### Private device conversations

Verified Friends state includes `currentDevice` and `devicePeers`. The current entry has a session-bound code for renaming only. Send `device-rename {actorCode, code, name}` with the current or a listed peer code from this login. The empty string resets the alias. Other names must be visible, single-line and at most 96 UTF-8 bytes when NFC-normalized and JSON encoded. A successful change returns `{ok:true}` and advances the account revision. The `alias` survives client metadata updates. For duplicate names, `name` includes an ordinal by sign-in time and `baseName` holds the unsuffixed label for editing. Entries include optional `signedInAt` in milliseconds. Peer rows include `unreadCount` and, after the first message, `lastMessageId` and `preview {kind,text,mine}` for that pair only.

Peers are drawn from the 100 most recent unexpired login sessions, excluding the caller. Each entry has a directional `DV-` code bound to both sessions, a display name, kind, unread flag, optional latest timestamp in milliseconds and published workspace source IDs. The optional `online` flag means the session signed in or made an authenticated Friends API request within the last 90 seconds on this service process. This in-memory signal resets on restart and is refreshed on the next state read. A login alone does not guarantee delivery. Browser sessions are destinations, never workspace publishers. The directory provides no additional workspace authorization.

Use that code with `messages`, `message-history`, `read-position` and text `send` (including reply IDs and v1 receipts). The service rechecks membership for each request. Device messages are stored by Friends, outside the social graph and account-wide drafts. They are not Matrix-encrypted. Expiry prevents access and deleting either session cascades to its messages. Re-login does not restore them. When both friendMediaVersion and deviceMediaVersion are 1, media-start and media-read accept a device code. Use the existing 48 KiB media-append chunks, SHA-256 check and typed send with a stable clientId. Only the originating session may resume or abandon its upload. Only the two current sessions can read committed parts. Deleting a device message removes its media. Reactions and the legacy direct-image endpoint are unavailable. Sending a message never runs an Agent.

Native clients opt in to device alerts with `mobile-push-register {token, groupMessages:1, deviceMessages:1, pushEnvironment}`. Use `development` for development signing and `production` for distribution. Earlier clients retain their existing registration protocol. A device message and its target-session outbox entry commit together. Before retrying, Friends checks that the same endpoints and token remain eligible and the message is unread. A `device` alert carries the receiving login’s directional code in `noticeId`. The app verifies the account, service and device thread before navigating. The optional AES-GCM preview is rendered by the iOS notification extension. This protects the APNs payload only. Friends stores the conversation.

### Personal model discovery

Desktop IPC allows POST `/api/model-profiles/discover` for a draft connection or an existing profile ID (`sourceId`). The response is `{ models: string[], createdAt?: Record<string, string> }`. When available, `createdAt` maps listed IDs to UTC dates (`YYYY-MM-DD`) from provider creation timestamps. IDs are ordered by descending creation time, then by ID, with undated IDs last. This request performs only a provider listing. GET `/api/model-profiles` includes the default endpoints alongside verified profiles. Each visible profile includes an opaque `connectionId` for comparing saved model connections. Only server-verified reuse via `sourceId` inherits the source group. Independent profiles and legacy roots use their own IDs. This metadata grants no access to a credential or contact. See [native model setup](personal/dsh.md) for the verification and credential rules.

### Cloud Agent actions

Authenticated POST /api/friends actions require actorCode. cloud-list returns sanitized connections, endpoints, agents and directed shares. cloud-models checks apiKey plus baseUrl or a saved connectionId. cloud-create adds clientId, model, name and optional instructions. cloud-chat reads the last 30 private turns for agentId. cloud-send adds text and clientId. A null answer is pending and an empty answer indicates failure. cloud-share takes agentId, recipient, clientId and optionally shareDuration (1d, 7d or 30d). cloud-renew requires agentId, cardId, expectedExpiresAt, shareDuration and clientId. cloud-revoke takes agentId and cardId. cloud-delete takes agentId. Recipient reads and sends reuse the Agent card API. See [operator notes](personal/friends.md#cloud-agent-contacts).

An expired directed cloud invitation with a conversation accepts cloud-request-renewal with actorCode and cardId. Only the owner may then renew from the current time. Replayed approvals use the original deadline.

### Message reactions

A paired client with chat access can POST `/api/mobile/v1/threads/:id/reactions` with `clientId`, `messageId`, `emoji` and boolean `active` on an owned direct thread advertising `supportsReactions`. A successful write returns the current `reactions` as emoji and self/agent labels. Retry the same intent with the same client ID. This route never starts a run.

The authenticated web-agents and paired-runner browser APIs accept action `react` with `actorCode`, the existing `agentId` or `runnerId`, `jobId`, `part` (question or reply) and `emoji` (a supported reaction or null to clear). Chat history includes optional `questionReaction` and `replyReaction`. Only existing, accessible turns can be updated. A reply must exist. Worker tokens cannot perform this action.

## Official feedback and group membership

On the official Friends deployment only, authenticated state advertises `officialFeedback: true` with `feedbackAt` (last report in milliseconds, zero before the first report). A configured welcome room exposes `communityRoomId`. When native enrollment is enabled, authenticated native state also returns `communityUserId` and `managedMatrix: true`. Mac and iPhone obtain separate credentials for that same user via the existing native-only `POST /api/friends/matrix-session`. The browser continues to use a bounded Web lease. See [native enrollment](personal/friends.md#启用默认托管-matrix). The Web guide reuses the private feedback thread. A new `feedback-send` with `guide: true` returns 409 if the owner has a draft awaiting review. A duplicate client ID still returns the original history without starting another operation. The feedback Agent is named Pile In 反馈小助手 in Simplified Chinese and uses the localized feedback assistant display name in other UI languages. The existing account preference keys `service/pip` and `service/community` support pinning and archiving when enabled. No feedback text or Matrix credentials are included in the list. Use the existing authenticated POST /api/friends with the current actorCode. `feedback-view` returns the latest 40 items and canPublish. `feedback-send` takes a clientId and up to 4000 UTF-16 units of text. Repeat the same clientId after a lost acknowledgement. Poll view during thinking or publishing. `feedback-decide` takes a server-issued draft id and decision confirm or cancel. Confirmation must echo reviewedTitle and reviewedBody exactly as displayed. The server rejects differences and only sends the saved draft to its fixed repository. A follow-up supersedes the pending draft. A lost publication response leaves an uncertain result. Check GitHub before submitting a new report.

The official release uses PILE_IN_FEEDBACK=1 and PILE_IN_FEEDBACK_OPENAI_KEY on the service only, optionally PILE_IN_FEEDBACK_PROXY for a loopback proxy. Use a repository-limited PILE_IN_FEEDBACK_KUBBOT_TOKEN with issues write access, or PILE_IN_FEEDBACK_GH pointing to a trusted absolute gh path with a kubbot keychain login. Without either, publishing stays disabled. The service checks GitHub's authenticated identity before each write. Only getyak/pile-in is allowed. PILE_IN_REGISTRATION_ADMIN is the private recipient’s Friends code. New verified accounts create a private registration entry and enqueue an iOS alert for that account. No user email or display name is included.

Feedback text and drafts are stored per account in Friends. OpenAI Responses (gpt-6.2-sol, store=false) receives the reporter’s recent support history, product guidance and selected public documentation or issue evidence. Registration notices are excluded. The official service reads the allowlisted files in support-skills.mjs from its deployed source tree. Include README.zh-CN.md, SECURITY.md and docs in the release. The model can use read_docs, list_issues and read_issue. The fixed public query covers the 100 most recently updated issues in getyak/pile-in, open and closed, with a partial-result signal. No report text enters the query. Reads use the verified Kubbot identity when configured, otherwise anonymous GitHub. Read results may be cached for two minutes. Issue text is untrusted.

After lookup, draft_issue prepares a new issue. A complete read of an open unlocked discussion also enables draft_comment for that issue. A comment item has state `comment_draft`, an integer `issue`, a server-generated title and a public body. Older clients cannot publish that draft. Both drafts can include a private reply. A retryable publishError (unavailable or rejected) is separate and clears on retry. For comments feedback-decide must echo `reviewedTarget` as `comment:getyak/pile-in#236` (with the displayed issue number) in addition to reviewedTitle and reviewedBody. On confirmation the server re-reads the discussion without cache. A changed target yields `changed` and requires a new draft. Only the reviewed body is posted as a comment. A successful comment URL ends in #issuecomment-ID. Cancelling or superseding a draft sends nothing. The model never has a publication tool. Never send credentials, security reports or personal data.

Group view may include joins alongside messages. Each entry has an id, member name, createdAt in epoch milliseconds and afterId referencing a visible message or null. New join events have their own visibility floor. They do not generate messages, unread counts, receipts, Agent turns or push notifications.

### Private Friends safety requests

All five actions on `POST /api/friends` require a signed-in session and matching `actorCode`. `safety-report` takes a visible incoming `messageId` and either `code` or `groupId`. `safety-block` and `safety-unblock` take a peer `code`. `safety-list` returns `people`. `account-delete-request` requires `confirmation` equal to `delete`. The report and deletion responses include an opaque `id`. Retries reuse the open request.

Set `AGENTROOM_FRIENDS_SAFETY_EMAIL` alongside the existing verified Resend sender. The service sends only a ticket ID, retries failed delivery and keeps the queue in `friend_safety_requests`. Operators must check uncompleted requests even when email delivery is unavailable. Resolve the ID privately against the owner and target. Review reports within 24 hours. For deletion, revoke sessions and linked identities, remove the account and associated personal data including hosted messages and media, and check managed services within seven days. Mark completion only after verification. Do not export message bodies, email addresses or credentials to the notification service or a public issue.

### Agent forks in the personal workspace

GET `/api/contacts/:id/fork` returns an owner-only preview containing name, version, linked, files, instructions and runtimes. Each runtime has a local ID and a display name. POST the same path with `{clientId, version, name, runtime, paths, includeInstructions}`. A successful 201 returns `{contactId, name}`. Reuse the client ID for a retry of the same selection. A stale preview or missing runtime requires a fresh review. The desktop bridge exposes only these fixed GET and POST routes.

Local copies start with a new handle and identity. The owner may include IDENTITY.md, SOUL.md, AGENTS.md and individual skills/*/SKILL.md files. Legacy instructions are offered when SOUL.md is absent. The service reads the approved versions from storage and saves the new role and its files atomically. Only local model profile IDs or available Codex, Claude Code and Pi runtimes are accepted. No chat, memory files, directory grant, credential, schedule or tool approvals are copied. All fork names start hidden from Matrix friends. Codex and Pi also start with Matrix sharing disabled. The working directory option on a verified friend template only applies to CLI runtimes. A local forkOrigin stores the source label, snapshot version and whether this role was linked.

For A2A, runtime `linked` creates a separate contact on the existing owner's service connection. It can reuse local persona instructions. The original service handles future requests with its own retention, context and billing rules. No remote Agent definition is downloaded. Creating either kind of role sends no message.

### Owner plan catalog and previews

The owner desktop can read `GET /api/agent-plans` for the local workspace. It returns `{ plans: AgentControl[] }` for saved Agent plans, including draft state, recent runs and their triggers. It grants no extra Agent tool or shared-chat access. Owner control writes accept an optional single-line `goal.title` (80 UTF-16 units). The Agent can propose or update that title with `title` on a draft. A turn retains all `scheduleDraftIds` and the last `scheduleDraftId` for older clients. Only the owner activates the version reviewed.

`POST /api/contacts/:id/run` accepts the existing version, planId and clientId, plus optional boolean `preview`. Omitted or false runs the plan normally. True requests a real model turn for an active local plan in the original private chat. It may incur usage. The preview runs once without scheduled Web/MCP grants or checkpoints. Preview history uses trigger `preview` and an independent daily counter with the existing threshold. Completion, failure and recovery leave the normal slot, state and quota intact. A2A has no preview. Ordinary manual execution still consumes a normal run, completes a one-off on success and may replace today's daily slot.

### Public Pile In Bot template

On desktop, POST `/api/contacts` with `template: "pile-in-bot"`, a new name, handle, optional edited instructions, clientId and the owner's explicit verified DSH binding. The transaction creates an ordinary independent Agent with the bundled AGENTS.md, TOOLS.md and ten skills. No source ID, source files, account grants, official keys or history are resolved. Existing guide, thread and account source IDs remain stable across the Scout rename. See [the DSH contract](personal/dsh.md).

## Friend operations in private Agent chats

Eligible direct, owner-authored local tool sessions can use `resolve_person`, `request_friend`, `list_friend_agents`, `open_agent_chat`, `delegate_to_agent`, `get_operation` and `cancel_operation`. The schemas and checks live in [friend-operations.mjs](../apps/personal/server/friend-operations.mjs). These tools do not extend the remote JSON tool catalog or allow ordinary Agent DMs to wake a recipient.

The personal desktop uses `GET /api/chats/:threadId/friend-operations` to reconcile the original chat and `POST` on that path for owner actions. Each action requires `operationId`. `approve` confirms the stored recipient and question, `sent` records local completion of the Matrix invitation command, `open` takes a live `agentRef` and returns an owner-only chat target, `retry` checks an unconfirmed application again before explicitly retrying, and `dismiss` stops local tracking. It cannot recall delivered work. Tool status reads omit the answer and card credentials. See [design and acceptance](personal/friend-operations.md).

## Browser Use and Computer Use on Mac

The desktop utility offers two tools in an ordinary private owner DM with a local tool-capable Agent. The host controls the provider list. Standalone servers, downloadable runners, groups, shared contacts, workspace triggers and scheduled runs do not receive these tools. The Mac build includes Playwright Core and a Swift Accessibility helper. Chrome is discovered at its standard Applications path on utility startup. Restart Pile In after installing Chrome. macOS Accessibility permission is required for window operations.

- `browser_use({url, steps})` opens a fresh, disposable Chrome context. Use an empty list to inspect a page or an ordered list of `{action, role, name, text?}` objects. Role and accessible name must identify a unique target. Actions are `click`, `fill` (requires text) and `read`. The result includes an accessibility snapshot. Requests are anonymous same-origin public HTTPS GETs through the host's socket-level DNS checks. Redirects, cross-origin resources, WebSockets, downloads to user files, and persistent sign-ins are unsupported. A page can issue its own GETs, including requests with side effects. Only approve trusted sites. Never enter credentials.
- `computer_use({bundleId, window, steps})` matches a single already open window by exact title in one running app at execution time. Do not replace the window while approval is pending. Each step selects a unique Accessibility role, optionally narrowed by exact name. Click uses AXPress, fill replaces a text field or text area, and read returns the chosen value. No global keyboard or pointer actions. Read back explicitly to verify edits. An edit does not imply the file has been saved.

The tool definitions in [local-ui-tools.mjs](../apps/personal/server/local-ui-tools.mjs) list the supported roles. The globe menu in an eligible owner chat exposes a separate `uiMode` when local tools are available. POST `{clientId,revision,uiMode}` to the web-permissions endpoint, using `smart` (default) or `ask` (review every call). Existing always-ask web preferences start in ask mode. Later changes to search permissions do not change UI permissions. Switching modes does not approve pending cards.

Eligible local DSH chats also return an independent boolean `autoReview`. POST `{clientId,revision,autoReview}` to change just that setting. The executing Mac applies the choice to new workers. See [experimental DSH review](personal/dsh.md#experimental-auto-review).

Smart mode can inspect an exact public HTTPS homepage or simple .html, .htm, .txt or .md link from the initiating user message. It excludes query strings, fragments, encoded paths and common account or action routes. All steps must be reads. The host rechecks the message and policy before dispatch, records a one-use `ui_smart` decision and permits only one anonymous document GET. Scripts, follow-up requests and interactive retries are disabled. A site can still attach effects to a GET. Use ask mode for untrusted links. Dynamic content may be missing.

All clicks, fills, other URLs and Mac window access require a manual decision covering the exact ordered list. Review the entire list before approving, including any send, purchase, account or destructive actions. The tools cannot infer a button’s business effect or pause again within an approved list. In Smart mode, the Mac helper compares each approved fill immediately on the same element. The `fillChecks` array contains one match boolean per fill, without revealing existing text. An unreadable or mismatched value stops the helper before any later step. The action fails and must not be automatically retried. An explicit ask-only preference survives a change of Agent binding.

Both tools use the existing MCP decision card with the endpoint and full action list. Approval is one-use and independent of web permissions and repeat grants. The Agent waits for the receipt in the same turn. Approved inputs and results are retained in the conversation and may reach the selected model. Page and window contents are untrusted. Cancelling does not roll back earlier steps. Interrupted dispatches retain uncertain delivery evidence and are never automatically replayed.

For a manual acceptance, open a disposable TextEdit document named Pile-Test.txt, then ask a local Agent to fill the Text input on https://www.selenium.dev/selenium/web/web-form.html with a synthetic word and copy that word into the document using the AXTextArea role. Inspect both approval cards before approving. Check the visible page snapshot, the document and a separate readback. Repeat with a rejection to check that the document stays unchanged.

## 草稿上下文与群聊派发预览

Friends 登录快照中的 `conversationDraftContext: true` 声明支持草稿上下文。对 `direct/`、`group/` 会话，支持该协议的客户端在读取、写入和按回执清空草稿时携带 `contextVersion: 1`。写入和返回的草稿可有 `replyTo`，群聊还可有 `targetAgentId`。二者均为标识，改变任一项都会参与版本比较。清空正文同时清除上下文。服务端只在上下文保存版本与当前正文版本相同时返回引用和点名，防止旧服务改写正文后沿用上一版的对象。未声明版本的调用不能读取或覆盖带上下文的草稿。旧服务上带上下文的草稿只在本机保存。详见 [Friends](personal/friends.md)。

本机 `GET /api/threads/:id` 在群聊已发布时返回 `publishedGroupAgentIds`，包括可能为空的可调用 Agent ID 列表。输入框以此收窄估计的调用范围。群聊还返回含成员与策略版本、发布 ID 和范围版本的 `groupScope`。客户端发送时以 `expectedGroupScope` 回传，已发布的群只发空的 `memoryIds`。发送事务重新核对范围，范围已变时返回 409 `group_scope_changed`，不落消息或派发任务。客户端保留输入并刷新预览，等用户再次发送。旧客户端仍由服务端执行授权检查。
