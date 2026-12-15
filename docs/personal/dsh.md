# Native API Agents

Add an Agent with **Create with a model API** from the Agent picker. Choose a provider, key and model. Saving a new connection sends a synthetic, billable tool challenge and verifies that the model returns the generated nonce. Existing connections are reusable. The conversation header switches the model of that contact. A different provider receives the visible history on the next turn.

The Mac runs one DSH 0.3.0-rc.1 worker per active model turn. It uses the same local binding family as other personal Agents, with `localAgentId=dsh` and a verified `modelProfileId`. The compatibility queue value `mode=codex` denotes a local Agent run. DSH runs do not launch the Codex CLI. The model protocol is independent from the Agent loop.

- OpenAI, DeepSeek, Anthropic and Google use the model catalog of dsh-llm-pi-ai. A custom connection provides a protocol, base URL and explicit model ID. Remote HTTP, embedded credentials, fragments and query parameters are rejected. Local loopback endpoints can omit the key. Sol on the official endpoint has an explicit 1,050,000 context window. A gateway has its own capability settings.
- GET and POST `/api/model-profiles` list verified profiles and verify a new one. DELETE `/api/model-profiles/{id}` forgets an unused connection. The personal credential vault encrypts the key at rest. Parameters and raw provider errors are excluded from activity receipts. Clearing a connection does not revoke the provider-side key.
- Personal conversation history is re-projected at each task. The worker has its own Cordis context. The parent supplies the model credential via IPC, the current prompt, permitted tools and skills. No raw user shell, ambient machine MCP credentials, or global skill folders are exposed to the worker. The existing chat and artifact services validate calls in the owning process.
- Scoped services are configured from the chat tools menu or Integrations. Existing MCP and Nango authorizations and decisions still apply. `mcp_search` discovers the tools currently allowed. `pile_mcp_call` turns the existing request into a resumable wait for an actual receipt. Only that operation can pass its parent in the queue. A denied or unconfirmed action does not count as a successful tool result.
- Use the Skills or Skill packs tab to add a skill to the Agent. A direct owner chat loads installed workspace skills through DSH's skill catalog. The Agent reads the body with `skill`. Group runs receive no private workspace skills. Installing a skill grants no service credentials. `pile_send_message` targets a real room. DSH's `send_message` targets an internal subagent.
- Chat history, approved effects and artifacts are durable in the personal store. A fresh model turn takes the current authorized view. Do not treat a previous unconfirmed remote write as safe to retry. Other clients, CLI sessions and existing Agent identities have no migration step.

## What a native turn can do

The existing session catalog stays scoped to the running participant. A collaboration step gets its approved artifact plan and paths. An owner chat can use these additional actions where the underlying service is available.

| User goal | Tools | Observable effect |
| --- | --- | --- |
| Find services and chat context | `pile_capabilities`, `pile_context`, `pile_connect` | Returns the current audience, service names and installed skill names. The setup button opens the existing chat tools dialog. |
| Research with evidence | `mcp_search`, `pile_mcp_describe`, `pile_mcp_call`, `pile_operation_status`, `pile_read_result`, `pile_cite` | Refreshes the exact contract, waits on the approved call, pages through its stored result and checks for a verbatim excerpt. An exact match alone does not establish the truth of a claim. |
| Ask another Agent | `pile_share_preview`, `pile_handoff`, `pile_handoff_status` | Uses the existing review and delivery path. Sending a message does not automatically start the recipient. |
| Reuse work | `pile_skill_draft`, `pile_connector_draft` | Stages a Markdown or JSON attachment for review in the current reply. Nothing is automatically installed, run or authorized. |
| Delegate privately | DSH task list, Skill loader and subagent controls | The host waits for delegated results, including a child that wakes its idle parent. |

A pending MCP decision, the originating model and operation ID are saved together. Stopping the parent cancels unclaimed requests. An already dispatched effect may still require reconciliation. After a restart the host waits for the original receipt before asking the model to continue. This is a checkpoint at the operation boundary. Arbitrary interrupted model generations are not replayed. Switching a model during an active run returns `model_busy`.

The child uses temporary JSONL storage for its own subagent tree. Every worker gets an exclusive directory. The desktop bundle includes the JSONL verification worker and uses DSH's single-process write claim for this private directory. The durable owner database stays in the host. Sharing this directory between processes would require cross-process locking.

## Verification

Build i18n, core and desktop per the repository instructions. Run `node --test apps/personal/server/dsh.test.mjs` for source coverage. Repeat with `DSH_TEST_DESKTOP=1` after building to exercise the actual packaged worker with local fixtures. These include an OpenAI Responses fixture and an OpenAI-compatible Chat Completions provider. For an explicit, billable test, supply a DeepSeek test key in `DSH_ACCEPTANCE_KEY` to `node dev/dsh-acceptance.mjs`. It launches an isolated hidden Electron workspace, connects two models, installs research skills, uses a real chat tool, approves a public Exa search for cubxxw and compares citations with the receipt. It then revokes access, switches models and verifies the same conversation cannot redispatch the search. The script emits pass markers and removes its isolated profile. Keep credentials out of arguments, screenshots, fixtures and repository files.

Desktop test IDs include `dsh-new`, `dsh-form`, `dsh-name`, `dsh-provider`, `dsh-model`, `dsh-key`, `dsh-research`, `dsh-save`, `dsh-error`, `dsh-switch`, `dsh-add-model`, `dsh-choose-{id}` `dsh-connect`, `dsh-evidence` and `dsh-trace`. Successful MCP results for an active or completed native turn are expandable in the timeline. They do not prompt for a second manual handoff.
