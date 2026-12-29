import { groupReplyBody, routeGroupMessage } from "../server/group-routing.mjs";
import { isRunUnresolved } from "../server/run-phase.mjs";
import type { Contact, Thread } from "./types";

export type GroupDraft = {
  text: string;
  replyTo?: string;
  /** Synced replies include a wire quote. Only file sends also carry a local reply ID. */
  accountText?: string;
  hasFiles: boolean;
  hasMedia: boolean;
};

export function groupAgents(thread: Thread, contacts: Contact[]) {
  const roster = new Map(contacts.map(person => [person.id, person]));
  return (thread.memberIds ?? []).flatMap(id => {
    const person = roster.get(id);
    return person?.kind === "agent" && (!thread.publishedGroupAgentIds || thread.publishedGroupAgentIds.includes(id)) ? [person] : [];
  });
}

export function groupAudience(thread: Thread, contacts: Contact[], draft: GroupDraft) {
  const text = (draft.accountText ?? draft.text).trim();
  const stop = /^(@\S+\s+)?\/stop$/.test(text) && !draft.replyTo && !draft.hasFiles;
  if (!contacts.length || thread.kind !== "group" || thread.purpose || thread.agentDirect || thread.taskTeam?.finishedAt ||
      (!text && !draft.hasFiles) || stop) return;
  const agents = groupAgents(thread, contacts);
  const published = !!thread.publishedGroupAgentIds;
  const explicitReply = draft.replyTo ? thread.messages.find(row => row.id === draft.replyTo) : undefined;
  const accountGroupReply = draft.accountText !== undefined ? groupReplyBody(text) : undefined;
  const { plan, targets, mentions, reply, focus } = routeGroupMessage(thread, text, agents,
    { personalGroup: !published, explicitReply, accountGroupReply });
  const invalid = (draft.replyTo && !explicitReply) || (plan && "error" in plan);
  const planned = plan && "stages" in plan ? [...new Set(plan.stages.flatMap(stage => stage.contactIds))]
    .flatMap(id => agents.find(agent => agent.id === id) ?? []) : undefined;
  const addressed = (agent: Contact) => mentions.has(agent.handle) || reply?.contactId === agent.id;
  const named = mentions.size === 1 ? agents.find(agent => mentions.has(agent.handle)) : undefined;
  const requested = !plan ? named ?? focus ?? undefined : undefined;
  const paused = agents.filter(agent => thread.responsePolicies?.[agent.id] === "manual" && (addressed(agent) || mentions.has("all")));
  const unknown = !plan && [...mentions].some(handle => handle !== "all" && !agents.some(agent => agent.handle === handle));
  const unresolved = new Set(thread.runs.filter(run => isRunUnresolved(run) || run.requiresReconciliation).map(run => run.contactId));
  const available = (agent: Contact) => agent.availability === "ready" && !unresolved.has(agent.id);
  const expected = planned ?? targets;
  const skipped = expected.filter(agent => !available(agent));
  const ready = expected.filter(available);
  const unsupported = draft.hasMedia && ready.some(agent => agent.binding?.type === "connection" && !agent.acceptsChatFiles);
  const blocked = invalid || (published && draft.hasFiles) || unsupported ||
    planned?.some(agent => agent.binding?.type !== "local" || thread.responsePolicies?.[agent.id] === "manual") ||
    skipped.some(agent => planned || addressed(agent));
  // Move a trailing picker mention to the front. Never rewrite a sentence,
  // another mention, a task plan or a quote embedded in the user's own text.
  const trimmed = draft.text.trim();
  const tail = named && "@" + named.handle;
  const suffix = tail && trimmed.toLowerCase().endsWith(tail) ? trimmed.slice(0, -tail.length) : "";
  const body = /\s$/.test(suffix) ? suffix.trim() : "";
  let focusedText: string | undefined;
  if (!published && !plan && !focus && named && ready.includes(named) && expected.length > 1 &&
      body && body !== "/stop" && !body.includes("@") && !body.startsWith("> ")) {
    const candidate = `@${named.handle} ${body}`;
    // Moving a handle can turn ordinary prose into a named multi-step plan.
    const next = routeGroupMessage(thread, candidate, agents, { personalGroup: true, explicitReply });
    if (!next.plan && next.targets.length === 1 && next.targets[0]?.id === named.id) focusedText = candidate;
  }
  const directText = requested && !draft.hasFiles && !draft.replyTo && accountGroupReply === undefined &&
    !trimmed.startsWith("> ") && body !== "/stop"
    ? body || trimmed.replace(/^@[a-z][a-z0-9_-]{1,31}(?:\s+|$)/iu, "") : undefined;
  return { targets: blocked ? [] : ready, blocked: Boolean(blocked), invalid: Boolean(invalid), unsupported, paused, skipped, unknown,
    requested, focusedText, directText };
}
