// Matrix server names can include an IPv6 literal and a port. Keep the entire suffix.
export function memberServer(mxid: string): string {
  const split = mxid.indexOf(":");
  if (!mxid.startsWith("@") || split < 1) return "";
  const server = mxid.slice(split + 1);
  return /^(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])(?::\d{1,5})?$/i.test(server) ? server : "";
}

// The official homeserver keeps its federated Matrix name, but the group UI
// shows the product domain instead of the legacy hosting name. This alias is
// presentation only: MXIDs, room IDs and federation still use the immutable
// server name returned by memberServer.
const serverLabels = new Map([["agentroom-matrix.roamorrow.com", "pilein.im"]]);

export function serverLabel(server: string): string {
  return serverLabels.get(server.toLowerCase()) ?? server;
}

export function byServer<T extends { server: string }>(rows: readonly T[], own = "") {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.server);
    if (group) group.push(row);
    else groups.set(row.server, [row]);
  }
  return [...groups].sort(([a], [b]) => {
    if (a === own && own) return -1;
    if (b === own && own) return 1;
    return a.localeCompare(b);
  });
}

export function matchesMember(text: string, query: string) {
  const label = text.toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every(word => label.includes(word));
}

export function shortAccount(mxid: string) {
  const account = memberServer(mxid) ? mxid.slice(0, mxid.indexOf(":")) : mxid;
  return account.length <= 28 ? account : account.slice(0, 10) + "…" + account.slice(-6);
}

// Read-only story data. No user IDs, presence, callable targets or room events.
export const welcomeExamples = [
  { server: "studio.example", name: "小满", agent: "Pixel", task: "design" },
  { server: "studio.example", name: "Noah", agent: "Cut", task: "film" },
  { server: "garden.example", name: "阿岚", agent: "Fern", task: "plants" },
  { server: "garden.example", name: "Mira", agent: "Atlas", task: "walk" },
  { server: "paper.example", name: "七月", agent: "Echo", task: "audio" },
  { server: "paper.example", name: "Kai", agent: "Ink", task: "books" },
] as const;
