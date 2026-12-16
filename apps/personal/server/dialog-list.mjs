// Only join data already authorized for this particular snapshot. No titles,
// message bodies, credentials or transport routes belong in the order index.
export function dialogList(state, pinPositions) {
  const activity = new Map();
  const add = (key, at = 0) => activity.set(key, Math.max(activity.get(key) ?? 0, at || 0));
  if (state.officialFeedback) add('service/pip', state.feedbackAt);
  if (state.communityRoomId) add('service/community');
  for (const relation of state.relationships) {
    if (relation.state === 'accepted') add('direct/' + relation.person.code, Date.parse(relation.updatedAt));
  }
  for (const contact of state.socialContacts) {
    if (contact.canMessage) add('direct/' + contact.person.code, contact.lastMessageAt);
  }
  for (const peer of state.friendInbox.direct) add('direct/' + peer.code, peer.lastMessageAt);
  for (const room of state.rooms) {
    if (room.membership === 'joined') add('group/' + room.id, room.lastMessageAt);
  }
  for (const peer of state.devicePeers) {
    if (peer.preferenceKey) add(peer.preferenceKey, peer.lastMessageAt);
  }
  for (const source of state.desktopDirectory ?? []) {
    for (const row of source.chats) add(`workspace/${source.id}/${row.id}`, row.updatedAt);
  }
  for (const thread of state.ownedAgentThreads.threads) add('workspace/' + thread.sourceId + '/' + thread.id, thread.updatedAt);
  for (const invite of state.receivedConversations.invitations) {
    if (invite.conversationId) add('shared/' + invite.conversationId, invite.conversationUpdatedAt ?? invite.createdAt);
  }
  // Keep the position of an authorized, paged-out or paired-only conversation.
  for (const pref of state.conversationPreferences) if (pref.pinned) add(pref.key);
  return [...activity].map(([key, activityAt]) => ({
    key, activityAt, ...(pinPositions.has(key) && { pinOrder: pinPositions.get(key) }),
    ...(state.conversationDraftPreviews[key] && { hasDraft: true }),
  })).sort((a, b) => (b.pinOrder ?? 0) - (a.pinOrder ?? 0) ||
    Number(Boolean(b.hasDraft)) - Number(Boolean(a.hasDraft)) ||
    b.activityAt - a.activityAt || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
