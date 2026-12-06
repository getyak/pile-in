# Chat mentions implementation plan

> For agentic workers. Use superpowers:executing-plans and test-driven development. Steps use checkbox syntax.

**Goal**: Ship friend mentions and an intentional Agent card or question from the encrypted chat composer.

**Architecture**: Persist selected human identities with their editable text spans. Validate recipients before adding Matrix mention metadata to the encrypted event. Resolve the Agent choice at send time using the existing own-Agent request pipeline.

**Tech stack**: React, TypeScript, Matrix JS SDK, Vitest.

**Spec**: [Chat mentions](../specs/2026-12-06-chat-mentions-design.md).

## Review focus

Check pasted text, ambiguous names, a target leaving the group, transaction recovery, and switching an Agent question back to a caption.

## Tasks

- [x] Assert that an explicitly selected human mention survives adjacent edits and reload, and disappears when its span is edited.
- [x] Assert that a draft with a selected Agent only routes substantive text to its local Agent. Verify blank, emoji, quotation and caption cases remain card sends.
- [x] Add tests for encrypted mention metadata, recipient validation, and immutable retries in the desktop Matrix transport.
- [x] Implement composer selection and send labels. Update the client and API contracts.
- [ ] Run core checks and have a fresh reviewer inspect the PR before merging.
