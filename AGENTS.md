# Pile In: working agreement for humans and coding agents

## Canonical repository

All new development, issues, PRs, CI and releases use **https://github.com/getyak/pile-in** and its `main` branch. Fetch it before substantial work. New local checkouts use this repository as `origin`; the regular checkout on the shared host is `~/data/agentroom`. Preserve active legacy AgentStudio worktrees rather than rewriting their shared remotes. See `docs/repository.md`.

This repository change does not rename `@agentstudio/*`, the Go module, bundle/IPC identities or existing data directories. Such migrations need their own design and acceptance.

For substantial changes, commit and push the branch, then open a PR against `getyak/pile-in:main` and run one independent review of the PR. Fix confirmed P0/P1 findings and verify the fixes. When the latest PR head has passed applicable CI and repository gates and has no unresolved P0/P1 findings, merge it directly and verify the merged state. This workflow also applies to work without a Linear issue.

Pile In is an open-source inbox for your chats and your AI agents (Apache-2.0). Read these first; they are the contracts:

- `docs/README.md`: documentation map and evidence conventions
- `docs/architecture.md`: current processes, module ownership, data and trust paths
- `docs/detailed-design.md`: identity, execution, decisions, recovery and artifact rules
- `docs/design.md`: current interaction and visual design
- `docs/plans/architecture-evolution.md`: proposed future implementation sequence
- `docs/legacy-matrix.md`: retained Matrix setup and ports
- `docs/api.md`: personal desktop IPC and REST APIs
- `docs/agent-protocol.md`: how agents connect
- `docs/matrix-events.md`: Matrix conventions, custom events, demo network
- `docs/clients.md`: screens and the `data-testid` contract used by e2e
- `docs/connectors.md`: the Mac app's connectors for Grok Bot, Muse, ChatGPT Dots and Cue (see README for the supported account scope)
- `docs/roadmap.md`: what's done and what's next
- `CONTRIBUTING.md`, `SECURITY.md`: how to contribute, and how to report a vulnerability

When code and these docs disagree, fix whichever one is wrong in the same change. Never leave them out of sync.

## 跨端产品准则

以下准则用于评审 macOS、iOS 和 Web 的产品变更。当前各端已交付能力见[跨端 Messenger 设计](docs/personal/cross-platform-messenger-design.md)。

- **账号与名片**由同一 Pile In 账号管理。昵称、头像和简介修改一次，各端同步。关联旧身份时核验账号绑定和服务归属。
- **好友关系**在各端使用同一份结果。好友申请、接受、移除和拉黑同步生效，关注与好友在界面上明确标注。
- **联系人偏好**跟随本人账号同步。备注、标签、置顶、归档和静音在任一端修改后，其他端读取同一个结果。
- **好友 Agent 目录**由主人在一处管理。对同一已核验好友的可见设置适用于各端，好友从同一张名片查看 Agent 和发起对话申请。
- **Agent 权限**按原来源的授权执行。展示名片、批准对话和批准工具是独立权限，撤销后各端停止对应访问，迁移按已核验身份保留原授权范围。
- **人的在线状态**跟随账号的隐私设置，默认隐藏。开启后，已接受的好友在各端名片和私聊标题看到同一状态，状态过期自动收起。
- **Agent 的可用状态**由实际执行来源报告。各端对可用、处理中、待审批和来源离线使用一致的含义。
- **会话与历史**绑定原会话。用户换端后继续同一段对话，按现有权限翻阅历史、查看附件和定位引用。
- **个人已读**按账号和会话同步。用户在一端读到的位置应反映到其他端的未读数和后续提醒。
- **会话草稿**绑定账号、会话和发送对象。跨端恢复时保留未发送内容，并发编辑时保护双方改动。
- **请求与审批**指向原请求。用户在一个获准的端作出决定后，各端读回同一回执，并清楚显示审批决定与执行进度。
- **结果与作品**回到触发它们的原会话。各端打开同一交付记录时定位对应的作品版本，并按原授权读取。
- **通知与链接**打开原联系人、会话、消息、审批或作品。打开时核对当前账号和权限，找不到原记录时说明原因。
- **平台差异**允许使用各端的原生交互。遇到设备、加密核验或运行来源限制时，界面说明具体限制和可继续的入口。
- **跨端验收**用两个独立账号从 Web 新注册和加好友开始，核对名片、Agent 申请、在线状态和换端续聊，并验证撤权后的表现。

## Commands

| Command | What |
|---|---|
| `pnpm install` | install JS workspace deps |
| `pnpm dev:up` | build Go binaries and start the whole local stack (idempotent) |
| `pnpm dev:down` | stop everything |
| `pnpm dev:status` | show process health |
| `pnpm dev:reset` | stop and wipe `.local/` |
| `pnpm dev:desktop` | run the Electron personal workspace by default; no Matrix stack required |
| `AGENTSTUDIO_WORKSPACE=matrix pnpm dev:desktop` | run the retained Matrix inbox against the local stack |
| `pnpm package:mac` | build a local Mac bundle (machine-local certificate pin, otherwise ad-hoc); launch acceptance and notarized distribution are separate |
| `pnpm dev:mobile` | run Expo (web) against the local stack on http://localhost:18300 |
| `pnpm test` | unit tests: stack manager (`node --test dev/stack.test.mjs`), Go (`cd server && go test -tags nocrypto ./...`) and TS (vitest) |
| `AGENTSTUDIO_WORKSPACE=matrix pnpm test:e2e` | retained Matrix e2e (Playwright projects `desktop` and `mobile-web`) against the local stack; starts it if needed and builds both apps. See `e2e/README.md` |

The default personal desktop utility owns `app.getPath('userData')/personal` (normally `~/Library/Application Support/AgentStudio/personal`), with an explicit `AGENTSTUDIO_PERSONAL_DATA_DIR` override. The renderer uses the separate `agentStudioPersonal` preload and fixed IPC, not API HTTP. It does not import legacy sessions or attach to a standalone web server. See `apps/desktop/README.md`.

Legacy stack state, logs and generated secrets live in `.local/`, which is git-ignored:

- logs: `.local/logs/<process>.log`
- generated env: `.local/env`

## Conventions

- **IM design:** Continuously study and refine Pile In’s overall messaging experience, from visual style to interaction details, drawing on strong examples from Telegram’s design and source code and other open-source messaging clients where relevant.
- **Go:**
  - module `github.com/DolphinMiner/agentstudio/server`
  - Go 1.26, `log/slog` for logs, `pgx/v5` for Postgres
  - bridges are built on `maunium.net/go/mautrix` bridgev2
  - always build/test with `-tags nocrypto` (no E2EE in v0.1, so mautrix is built without libolm; plain `go build ./...` fails on `olm/olm.h`)
  - never log message bodies or tokens
- **TypeScript:**
  - strict mode, ESM, pnpm workspaces
  - `@agentstudio/core` must not import DOM, Node or React Native APIs
  - React 19 function components
- **Tests:** select elements only by `data-testid` / `testID` from `docs/clients.md`. Use no sleeps when a condition can be awaited.
- **Native acceptance:** prefer browser checks first. Use `launchDesktopTest` from `dev/desktop-test-env.mjs` for native automation; build first and retain its version check and host-wide lock. Default to hidden windows. `AGENTROOM_AUTOMATION_VISIBLE=1` is only for explicitly coordinated OS-window/focus acceptance, not routine screenshots. Launch packages by absolute executable path; preserve recovery copies as `.bundle`/archives rather than discoverable `.app` files. See `docs/personal/testing.md`.
- **No Docker.** The local stack runs native processes: Homebrew Postgres 18 in a private cluster under `.local/pg`, and Synapse in a uv venv.
- **Keep diffs focused.** Do not reformat files you did not change.
- **Connectors for third-party services** reach the user's own agents with the user's own account, on the user's Mac. Don't add anything that works at scale, for other people's accounts, or around a service's limits. Never commit real transcripts, tokens or cookies; scrub fixtures to their structure.
