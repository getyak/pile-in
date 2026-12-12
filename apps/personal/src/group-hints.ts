// Match iOS forwarding. Compute hints before filtering so search, archive and pinning
// cannot change the identity shown on a row or in the conversation it opens.
export function groupHints(rooms: readonly { id: string; title: string }[]) {
  const names = new Map<string, Set<string>>();
  for (const { id, title } of rooms) {
    const key = title.trim().normalize().toLowerCase();
    const ids = names.get(key) ?? new Set<string>();
    ids.add(id);
    names.set(key, ids);
  }
  const hints = new Map<string, string>();
  for (const ids of names.values()) {
    if (ids.size < 2) continue;
    const group = [...ids];
    let width = 6;
    while (new Set(group.map(id => id.slice(-width))).size < group.length) width++;
    for (const id of group) hints.set(id, id.slice(-width));
  }
  return hints;
}
