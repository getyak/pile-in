// Before task teams recorded explicit plan IDs, every staged run counted as a step.
// Keep the stored shape untouched. In particular, an explicit empty list stays empty.
export function taskPlanRunIds(thread) {
  if (!thread.taskTeam) return [];
  return thread.taskTeam.runIds ?? thread.runs.filter(run => run.groupTask).map(run => run.id);
}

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

// The newest task still running wins: a chat can hold more than one task, and the one the owner is working on is the last one opened.
const newestTeam = teams => teams.slice().sort((left, right) =>
  (right.createdAt || '').localeCompare(left.createdAt || '') || (right.updatedAt || '').localeCompare(left.updatedAt || '') ||
  (right.id || '').localeCompare(left.id || ''))[0] || null;

// The task a chat is about: the chat itself when it is an open task team, otherwise the newest open task built from it.
// A team the owner built by hand records the chat it came from, so it is found here even without an approved proposal.
export function currentTaskTeam(store, thread) {
  if (thread.taskTeam && !thread.taskTeam.finishedAt && thread.memberIds?.includes('self')) return thread;
  const built = store.list('thread').filter(team => team.taskTeam && !team.taskTeam.finishedAt &&
    team.memberIds?.includes('self') && team.taskTeam.sourceThreadId === thread.id);
  if (built.length) return newestTeam(built);
  // A proposal the owner approved from this chat points at the same task.
  const approved = (thread.decisions || [])
    .filter(decision => decision.taskTeamDraft && decision.state === 'decided' && decision.result?.threadId)
    .map(decision => store.get('thread', decision.result.threadId))
    .filter(team => team?.taskTeam && !team.taskTeam.finishedAt && team.memberIds?.includes('self'));
  return newestTeam(approved);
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
