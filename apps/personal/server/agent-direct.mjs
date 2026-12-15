// Agent DMs use the existing membership and history boundary, with a fixed
// owner + two Agent audience. Older rooms edited into groups stay groups.
export function agentPair(thread, store) {
  const pair = thread?.agentDirect;
  if (!pair || thread.kind !== 'group' || thread.version !== 1 || thread.purpose || thread.taskTeam ||
      thread.sharedAgent || thread.federatedAgentScope || thread.memberIds?.length !== 3) return null;
  const { fromContactId: a, toContactId: b } = pair;
  if (!a || !b || a === b || a === 'self' || b === 'self' || ![a, b, 'self'].every(id => thread.memberIds.includes(id))) return null;
  // Legacy sharing did not bump the version until a guest joined. Even
  // closed invitations keep the room separate from future private traffic.
  if (store.list('play_room').some(room => room.threadId === thread.id)) return null;
  return [a, b].sort();
}

export function findAgentDirect(store, actorId, recipientId, sourceId, requiredId) {
  const [a, b] = [actorId, recipientId].sort();
  const matches = store.list('thread').filter(thread => {
    if (requiredId && thread.id !== requiredId) return false;
    const pair = agentPair(thread, store);
    return pair && pair[0] === a && pair[1] === b;
  });
  // Preserve historical links and file bindings when two old directions exist.
  return matches.find(thread => thread.id === sourceId) ||
    matches.sort((x, y) => y.updatedAt.localeCompare(x.updatedAt) || x.id.localeCompare(y.id))[0];
}
