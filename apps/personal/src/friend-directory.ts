// Display names are editable. Only a scoped delivery address identifies a selection.
export type DirectoryFriend = {
  id: string;
  name: string;
  originalName: string;
  account: string;
  favorite?: boolean;
  archived?: boolean;
} & (
  | { kind: "friend"; origin?: string; accepted: boolean }
  | { kind: "matrix"; roomId: string; deviceId?: string }
);

export function friendKey(friend: DirectoryFriend) {
  return JSON.stringify(friend.kind === "friend"
    ? [friend.kind, friend.origin, friend.account, friend.id]
    : [friend.kind, friend.account, friend.deviceId, friend.id, friend.roomId]);
}

export function friendDirectory(entries: DirectoryFriend[]) {
  const distinct = new Map<string, DirectoryFriend>();
  for (const friend of entries) {
    if (friend.id !== friend.account) distinct.set(friendKey(friend), friend);
  }
  return [...distinct.values()].sort((a, b) =>
    Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) ||
    a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id));
}

export function friendSearchText(friend: DirectoryFriend) {
  return [friend.name, friend.originalName, friend.id, friend.kind === "matrix" ? "Matrix" : "Pile In"].join(" ");
}

export function canInvite(friend: DirectoryFriend) {
  return friend.kind === "matrix" || friend.accepted;
}

export function chatRoute(localCount: number, friends: DirectoryFriend[]) {
  if (!friends.length) return "local";
  if (!localCount && friends.length === 1 && !friends.every(canInvite)) return "direct";
  if (!friends.every(canInvite)) return "directOnly";
  if (localCount) return "review";
  if (friends.every(f => f.kind === "matrix")) return "encrypted";
  if (friends.every(f => f.kind === "friend")) return "friends";
  return "review";
}
