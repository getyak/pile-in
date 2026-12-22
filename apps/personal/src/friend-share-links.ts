import { isLoopbackHost } from "./loopback.mjs";

export type AgentCardShareTarget = { kind: "card"; token: string; handoff?: string; openReadVersion?: number };
export type FriendShareTarget =
  | { kind: "friend"; token: string }
  | { kind: "contact"; code: string }
  | { kind: "agent"; groupId: string; agentId: string }
  | AgentCardShareTarget;

export const friendShareScheme = "agentroom";
export const defaultFriendsOrigin = "https://agentroom-friends.roamorrow.com";
export const officialFriendsWebOrigin = "https://app.pilein.im";
const opaque = /^[0-9a-f-]{36}$/;
const shareToken = /^[A-Za-z0-9_-]{43}$/;

export function readFriendShareHash(hash: string): FriendShareTarget | null {
  const fields = new URLSearchParams(hash.replace(/^#/, ""));
  const token = fields.get("invite");
  if (fields.size === 1 && token && shareToken.test(token)) return { kind: "friend", token };
  const code = fields.get("contact");
  if (fields.size === 1 && code && /^AR(?:-[0-9A-F]{4}){3}$/.test(code)) return { kind: "contact", code };
  const card = fields.get("card"), handoff = fields.get("handoff");
  if (card && shareToken.test(card)) {
    if (fields.size === 1) return { kind: "card", token: card };
    if (handoff && shareToken.test(handoff)) {
      if (fields.size === 2) return { kind: "card", token: card, handoff };
      const rawVersion = fields.get("openReadVersion");
      const openReadVersion = rawVersion && /^[1-9][0-9]*$/.test(rawVersion) ? Number(rawVersion) : NaN;
      if (fields.size === 3 && Number.isSafeInteger(openReadVersion)) return { kind: "card", token: card, handoff, openReadVersion };
    }
  }
  const groupId = fields.get("group"), agentId = fields.get("agent");
  if (fields.size === 2 && groupId?.startsWith("fg_") && opaque.test(groupId.slice(3)) && agentId && opaque.test(agentId)) {
    return { kind: "agent", groupId, agentId };
  }
  return null;
}

function shareFragment(target: FriendShareTarget): string {
  if (target.kind === "friend") return new URLSearchParams({ invite: target.token }).toString();
  if (target.kind === "contact") return new URLSearchParams({ contact: target.code }).toString();
  if (target.kind === "card") return new URLSearchParams({ card: target.token,
    ...(target.handoff && { handoff: target.handoff, ...(target.openReadVersion && { openReadVersion: String(target.openReadVersion) }) }),
  }).toString();
  return new URLSearchParams({ group: target.groupId, agent: target.agentId }).toString();
}

export function friendShareUrl(origin: string, target: FriendShareTarget): string {
  return `${origin}/friends#${shareFragment(target)}`;
}

export function desktopFriendShareUrl(origin: string, target: FriendShareTarget): string {
  return `${friendShareScheme}://friends?${new URLSearchParams({ origin })}#${shareFragment(target)}`;
}

export function webToDesktopFriendShareUrl(origin: string, target: FriendShareTarget): string {
  // Installed official clients still scope accounts and deep links to the original service origin.
  return desktopFriendShareUrl(origin === officialFriendsWebOrigin ? defaultFriendsOrigin : origin, target);
}

export function readFriendShareUrl(value: string, origin: string): FriendShareTarget | null {
  try {
    const url = new URL(value);
    if (url.origin !== origin || url.username || url.password || url.pathname !== "/friends" || url.search) return null;
    return readFriendShareHash(url.hash);
  } catch { return null; }
}

// Pasting an invitation must never import a browser session. Only plain cards
// can cross the two official aliases. Group links stay on their own service.
export function readAgentInvitationUrl(value: string, origin: string): Extract<FriendShareTarget, { kind: "card" | "agent" }> | null {
  const target = readFriendShareUrl(value, origin);
  if (target) return target.kind === "agent" || (target.kind === "card" && !target.handoff) ? target : null;
  const alias = origin === defaultFriendsOrigin ? officialFriendsWebOrigin : origin === officialFriendsWebOrigin ? defaultFriendsOrigin : null;
  const card = alias && readFriendShareUrl(value, alias);
  return card?.kind === "card" && !card.handoff ? card : null;
}

export function readDesktopFriendShareUrl(value: string, configuredOrigin: string): FriendShareTarget | null {
  if (!configuredOrigin) return null;
  try {
    const expected = new URL(configuredOrigin);
    const url = new URL(value);
    if (expected.username || expected.password || expected.pathname !== "/" || expected.search || expected.hash) return null;
    if (expected.protocol !== "https:" && !(expected.protocol === "http:" && isLoopbackHost(expected.hostname))) return null;
    if (url.protocol !== `${friendShareScheme}:` || url.host !== "friends" || url.username || url.password || url.pathname ||
        url.searchParams.size !== 1 || url.searchParams.get("origin") !== expected.origin) return null;
    return readFriendShareHash(url.hash);
  } catch { return null; }
}

// Only public contact links can be displayed as a contact in a conversation.
// Keep the official alias pair in sync with the friend tool's address parser.
export function readContactLink(value: string, origin: string) {
  const alias = origin === defaultFriendsOrigin ? officialFriendsWebOrigin : origin === officialFriendsWebOrigin ? defaultFriendsOrigin : null;
  const target = readFriendShareUrl(value, origin) ?? (alias && readFriendShareUrl(value, alias));
  if (target?.kind !== "contact") return;
  if (value === friendShareUrl(origin, target) || (alias && value === friendShareUrl(alias, target))) return target.code;
}
