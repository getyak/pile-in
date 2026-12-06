# Room Agent Participation Implementation Plan

**Goal**: Build in-room Agent requests while keeping mention identity and authority explicit.

**Spec**: [Room agent participation](../specs/2026-12-06-room-agent-participation-design.md).

1. Add a validated, display-only Matrix mention span and reuse contact and Agent profiles from the editor and timeline.
2. Dispatch explicitly selected, already authorized friend Agents through the current encrypted device and grant flow. Publish an attributed reply in the original room. Resolve follow-ups by the exact reply, room and publication.
3. Add Matrix group participation settings, an addressed human event with bounded targets and the designated source-device worker. Test defaults, revocation, opt-ins, deduplication and audience changes.
4. Integrate the composer, its explicit send action and room settings. Verify native and browser routing before independently reviewing the PR.
