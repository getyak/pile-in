# Persistent working directories

Design and acceptance plan, 2026-12-15

A selection belongs to an owner on one execution host. Keep a stable project ID and a separate registration generation. Store identity locally before returning a successful choice. Persist the accepted target and dispatch state before launching the adapter. Never infer that an interrupted action can be replayed from a missing reply.

## Evidence and decisions

- [Codex CLI](https://github.com/openai/codex/blob/rust-v0.163.0/codex-rs/tui/src/session_resume.rs#L34-L113) distinguishes current and historical working directories. Preserve accepted run targets even if preferences change.
- [Pi](https://github.com/earendil-works/pi/blob/v0.85.1/packages/coding-agent/src/main.ts#L676-L689) handles missing working directories at startup. A non-interactive invocation cannot answer the question. Offer a one-message managed choice and explicit reselection in chat.
- [OpenClaw](https://github.com/openclaw/openclaw/blob/v2026.6.9/src/agents/workspace.ts#L843-L865) protects recently initialized workspaces from accidental recreation. Resolve on the execution host. Never create a missing user project.
- [Apple](https://developer.apple.com/library/archive/documentation/Darwin/Conceptual/FSEvents_ProgGuide/UsingtheFSEventsFramework/UsingtheFSEventsFramework.html) documents that device IDs may change across boots. In a two-image APFS test, a different volume reused the path, device number and inode. Remounting the original changed its device number. A bookmark picked a replacement at the old path after a rename. Lookup on the original volume by persistent file ID found the original.

## Acceptance

- Reopen with the same authorized folder after a restart, remount or verified rename. Keep volume and path details local. A missing, ambiguous, unauthorized or substituted object cannot run.
- Confirm legacy identity on the host. A replacement never inherits cross-device grants, past approvals or pending work. Independent read-only and caller-folder grants remain separate.
- Distinguish agent defaults, selected private chat and a one-message override. Preserve drafts on failure. An explicit new attempt can reference an undelivered message without rewriting history.
- Record accepted and dispatch state durably. Recheck the binding, grant and directory on dispatch. Keep uncertain outcomes for reconciliation. Coordinate overlapping write access.
- Validate fixture-only recovery, browser interaction, macOS helper packaging and local regression suites. Keep a separate record of checks that need a physical reboot or paired devices.

## Runtime contract

The host resolves the explicit thread preference first, then the Agent default, then the managed directory. One explicit managed send keeps the previous preference. Scheduled work, groups and other users cannot pick an owner directory through this API.

1. The native picker supplies the canonical root. SQLite records a distinct execution project, registration generation, `execution_location` and first `execution_location_history` entry before acknowledging it. Preference updates are idempotent transactions. Local APFS requires a unique mounted volume UUID, persistent directory number and matching creation timestamp. A verified move appends a location revision and keeps the original registration. Other macOS filesystems require confirmation after the utility restarts. Hosts without the helper use exact path, device, inode and birth time checks.
2. The worker accepts a message and target together. Replaying the same client request returns the original receipt. Changing the preference later cannot redirect queued work. A local ACP session also binds its registration and resolved location version. Concurrent reads can proceed. Overlapping selected roots wait when either job may write through ACP.
3. The worker checks the current contact and any remote grant, resolves the root again, and records `directoryDispatch` in a committed transaction before starting the adapter. This marker means dispatch may have started. It does not prove completion. The native helper opens and verifies the directory before handing the process its cwd. The existing adapter and tool policies still control access.
4. A restart may requeue a selected run proved to be pre-dispatch. Reconcile existing conversation receipts without resending delivered input. Missing evidence after a dispatch leaves the result unknown. Never replay on a timer. Preserve the original message and run on explicit recovery. The one-time compatibility check is limited to the known legacy directory error with a local, unsent, latest, matching binding.

A replacement, reformat or copy with a new identity needs a new registration. The old paths are local audit metadata. Removing an entry revokes its active registration, while previous run and location records remain. No content is copied between projects.

After a restart, a dispatched job can outlive its worker. Other conversations wait on overlapping roots when a writer may still be active. Check the ACP ownership file and process groups or the recorded CLI process group. A prepared ACP input with a confirmed exit becomes explicitly retryable without automatic submission. A CLI exit without a result keeps the outcome unverified and releases the chat for a new message. If there is insufficient information to establish exit, keep the uncertain run for investigation.
