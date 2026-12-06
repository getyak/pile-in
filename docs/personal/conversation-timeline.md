# Personal conversation timeline

A conversation shows a single sequence of published messages, approvals and shared work. A late reply appears after earlier publications and can link to its originating question. A proposal and the resulting delivery are distinct entries. The delivery opens its fixed artifact revision, and a later explicit share can show a different revision.

The personal workspace stores a durable per-room sequence beside its authoritative documents. Sequence entries contain an event identity and publication time. Source records and their ordering entries commit together. Updating a stream, decision or execution status preserves the original entry. When work completes, its delivery receives the next sequence. History predating the index uses its existing message and publication timestamps, plus stable ordering for equal timestamps. An individual permission change keeps an existing share's publication position.

The renderer uses the same ordered rows for message history and source navigation. A draft attempt holds an optimistic slot until the existing send receipt confirms it. Streaming text updates its run slot. The final reply uses its own publication position. Browsing history holds the visible row in place, and only a new publication makes the return-to-latest control appear. Date breaks use each entry's own publication date. Tool receipts and execution checks are available in details.

Current authorization still governs what a row can display and open. Invite guests see only the order of their readable messages and their scoped run activity. The event order has no private transcript text or document contents. Matrix and Friends conversations continue to use their message services' own order and visibility rules.
