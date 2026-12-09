// One task can be written down twice: a proposal that still waits for the owner, and a team the owner built by hand from the same chat.
// They describe the same work when the group name and every step's owner and instruction match.
const planKey = thread => (thread.taskTeam?.runIds || []).map(id => (thread.runs || []).find(run => run.id === id)).filter(Boolean)
  .sort((left, right) => (left.groupTask?.step ?? 0) - (right.groupTask?.step ?? 0))
  .map(run => [run.contactId, String(run.groupTask?.instruction || '').trim()]);
const draftKey = draft => (draft?.steps || []).map(step => [step.contactId, String(step.instruction || '').trim()]);

function sameTaskPlan(thread, draft) {
  return Boolean(draft) && String(thread.title || '').trim() === String(draft.title || '').trim() &&
    JSON.stringify(planKey(thread)) === JSON.stringify(draftKey(draft));
}

// A team the owner already started for this draft: built from the same chat after the proposal, still open, and never the
// result of an approved proposal, because that team already belongs to its own decision.
export function isOpenTaskTeamFor(thread, source, draft, createdAfter) {
  const team = thread.taskTeam;
  if (!team || team.sourceThreadId !== source.id || team.finishedAt || !thread.memberIds?.includes('self')) return false;
  if (createdAfter && (thread.createdAt || '') < createdAfter) return false;
  if (source.decisions.some(decision => decision.taskTeamDraft && decision.result?.threadId === thread.id)) return false;
  return sameTaskPlan(thread, draft);
}
