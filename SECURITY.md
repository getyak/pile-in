# Security policy

Pile In holds sensitive things: your chats, your agents' approvals, and the sign-ins you give its connectors for other services. Please report security problems privately.

## Reporting a vulnerability

- **Use GitHub's private vulnerability reporting:** [report a vulnerability in getyak/pile-in](https://github.com/getyak/pile-in/security/advisories/new). Only the maintainers see the report.
- **Don't open a public issue, discussion or pull request** for a vulnerability.
- Include what you found, how to reproduce it, which version or commit you tested, and the impact you expect.

We aim to acknowledge a report within 3 working days and to agree on a fix and disclosure date with you. We'll credit you in the release notes unless you'd rather not be named.

## Connector distribution checks

Use `node --experimental-strip-types --test dev/publish-mac.test.mjs` to check
driver exclusion, update channel selection and rejection of incompatible build
receipts. The Mac preview launches the packaged app with synthetic credentials
and checks that Core refuses connector login and preserves the prior profile.
See [distribution](docs/connectors.md#distribution) for the compatibility path.

## Scope

The default personal workspace also includes its SQLite records and AES-GCM file vault, fixed personal IPC and owned utility, accepted-run snapshots, artifact/tool capabilities, preview isolation, and opt-in Tailscale device/node endpoints. See [architecture](docs/architecture.md) and [detailed design](docs/detailed-design.md).

In scope, for example:

- The connectors' handling of credentials: the encrypted store (`connectors.bin`), the connector host on `127.0.0.1:18401` and its per-instance tokens, the Cue sign-in link catcher.
- `agentstudio-api`: sign-in, sessions, the Matrix token it mints per session, the `/_matrix` proxy, approvals and tasks.
- The agents bridge and the Pile In Agent Protocol (callbacks, bearer tokens).
- The optional Friends service, including account credentials, invitation redemption and private-message authorization.
- The Electron app: IPC between the renderer and the main process, external-link handling, the content security policy.

Out of scope:

- Problems in the services Pile In connects to (Grok Bot, Muse, ChatGPT, Cue, Matrix homeservers). Report those to their owners.
- The local development stack's default settings (dev-mode email codes shown in `/v1/dev/outbox`, plain HTTP on loopback). It isn't meant to face a network.
- Attacks that need someone who already controls your Mac account.

## Offline avatar rendering

Compatibility builds keep Chromium web security and an isolated, non-persistent
session for local avatar rendering. The desktop suite exercises the resource
allowlist in `avatar-source.node.test.ts` and client key isolation in
`connectors.node.test.ts`. No personal service login is needed for these checks. Run
`node dev/offline-avatar-acceptance.mjs` after a compatibility build for the
hidden Electron check with a synthetic ASAR.

## Supported versions

Pile In is alpha. Fixes land on the main development branch; there are no maintained release branches yet.

## Security regression checks

Before merging changes to agent media or local HTTP serving, check the CodeQL
annotations for both Go and JavaScript and run these tests from the repository root.

- `(cd server && go test -tags nocrypto ./internal/bridges/agents -run TestAgentMediaScope)`
  checks direct and redirected destinations with two disposable loopback servers.
  Only the configured origin can receive a local request. Public address
  classification uses literals without making Internet requests.
- `pnpm --filter @agentstudio/mobile test` checks directory indexes, SPA fallback,
  malformed paths and exclusion of symlinks and files outside the build inventory.
- `node --test apps/personal/server/local-agents.test.mjs` checks the CLI launch
  policy. Simulated Windows command selection does not exercise a Windows host.

Record failures on the affected revision. A clean pull request scan only covers
the diff. Recheck open alerts after the default branch scan completes.
