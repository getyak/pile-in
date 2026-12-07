# Unified Agent Directory Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement task-by-task and request independent review before integration.

**Goal** Make ACP assistants and A2A services discoverable, adoptable and manageable from the existing Agent picker.

**Architecture** Directory sources publish display metadata separately from the authenticated write paths. The existing AssistantManager owns local installs. A bounded, read-only A2A source reads an operator-curated list of Agent Cards, then the existing A2A preview and signed confirmation own connection creation. Adopted Agents use existing contacts, permission scopes and the run ledger.

**Stack** Node, React, TypeScript and Playwright. The feature belongs to the personal workspace.

## Design

The Discover tab lists a small selection of recent compatible items followed by all other candidates. Cards use an icon, name, purpose, runtime location and one clear next action. An expandable section carries attribution, version, skills and links. Search checks names, descriptions and capabilities. My Agents retains the local adoption flow and adds connected remote Agents with current availability. A hand-added A2A URL follows the same preview, authentication and confirmation as a catalog item.

The A2A source accepts operator-configured HTTPS Agent Card URLs. It never reads user tokens or runs a task while refreshing. Entries remain scoped to the configured workspace and are dropped if removed from the source. Temporarily unavailable Cards retain the last profile within the process. A source can be added by projecting its metadata and connecting its enrollment action while leaving task dispatch in the original protocols.

For ACP, import public media, attribution and version fields only. Newly observed compatible agents can be highlighted for seven days after the initial successful sync. Existing local icons and installation receipts are valid when an icon or optional metadata is missing.

## Verification steps

- [x] Add red tests for ACP icons and new entry detection and for A2A source isolation, stable data and recovery.
- [x] Add the read-only catalog projections and preserve install and connection entry contracts.
- [x] Build a shared compact card and route both A2A discovery actions through the existing confirmation API.
- [ ] Run TypeScript, server suites and browser interaction tests, including the existing install regression.
- [ ] Request an independent review and run current-head CI before integration.
