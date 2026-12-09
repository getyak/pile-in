import { readingsOf } from "./pinyin-readings";

/** What mention search needs from a contact; the picker still renders the full contact. */
export type MentionContact = {
  name: string;
  handle: string;
  description?: string;
  sourceName?: string;
  providerName?: string;
  presence?: { deviceName?: string } | null;
};

// Letters and digits of any script may follow the @, so a Chinese name can be typed as it is written.
const TRIGGER = /(?:^|\s)@([\p{L}\p{N}_-]*)$/u;
/** The same run of characters a selected mention replaces. */
const MENTION_TAIL = /@[\p{L}\p{N}_-]*$/u;

/** What the composer is searching for, or undefined when the text does not end in a mention. */
export function mentionQuery(text: string): string | undefined {
  return text.match(TRIGGER)?.[1];
}

/**
 * The composer text once a contact is picked. What was typed to find the contact is replaced by that
 * contact's own handle, so a message never carries the pinyin that was used to search. Text that does
 * not end in a mention keeps all of it and gains the handle at the end.
 */
export function applyMention(composerText: string, handle: string): string {
  const mention = `@${handle} `;
  if (mentionQuery(composerText) === undefined) {
    const separator = composerText && !/\s$/.test(composerText) ? " " : "";
    return composerText + separator + mention;
  }
  return composerText.replace(MENTION_TAIL, mention);
}

type Token = { readonly readings: readonly string[] };

// A run of Latin letters or digits is one token, and each Han character is one, so "Agent 张三"
// reads as agent-zhang-san. Anything else in a name contributes nothing to a pinyin search.
const TOKEN = /[a-z0-9]+|\p{Script=Han}/gu;

function tokensOf(name: string): Token[] {
  return (name.trim().toLowerCase().match(TOKEN) ?? []).flatMap(token => {
    if (/^[a-z0-9]+$/.test(token)) return [{ readings: [token] }];
    const readings = readingsOf(token);
    return readings.length ? [{ readings }] : [];
  });
}

/** Whole syllables in order; the query may stop inside the last one it reaches. */
function matchesSpelling(tokens: readonly Token[], query: string, at: number): boolean {
  if (!query) return true;
  const token = tokens[at];
  if (!token) return false;
  return token.readings.some(reading => query.startsWith(reading)
    ? matchesSpelling(tokens, query.slice(reading.length), at + 1)
    : reading.startsWith(query));
}

/** One letter per character, in order. */
function matchesInitials(tokens: readonly Token[], query: string, at: number): boolean {
  if (!query) return true;
  const token = tokens[at];
  if (!token) return false;
  return token.readings.some(reading => reading[0] === query[0] && matchesInitials(tokens, query.slice(1), at + 1));
}

/**
 * Whether a contact answers to what was typed after the @: its handle, the start of its card name,
 * or the pinyin of that name as whole syllables or as initials. Pinyin only narrows the candidates;
 * what gets sent is still the handle of the contact the user picks.
 */
export function matchesMention(contact: MentionContact, query: string): boolean {
  if (!query) return true;
  const needle = query.toLowerCase();
  if (contact.handle.toLowerCase().startsWith(needle)) return true;
  if (contact.name.trim().toLowerCase().startsWith(needle)) return true;
  if (!/^[a-z0-9]+$/.test(needle)) return false;
  const tokens = tokensOf(contact.name);
  return matchesSpelling(tokens, needle, 0) || matchesInitials(tokens, needle, 0);
}

export function filterMentions<T extends MentionContact>(contacts: readonly T[], query: string): T[] {
  return contacts.filter(contact => matchesMention(contact, query));
}

const clip = (text: string | undefined, max = 18) => {
  const value = (text || "").replace(/\s+/gu, " ").trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
};

const SOURCES: readonly ((contact: MentionContact) => string | undefined)[] = [
  contact => contact.sourceName,
  contact => contact.providerName,
  contact => contact.presence?.deviceName,
  contact => contact.description,
];

/**
 * What tells contacts that share a card name apart: the first source or role that actually differs
 * between them. A value they all share would not help, so it is skipped.
 */
function distinguishingLabel(contact: MentionContact, sameName: readonly MentionContact[]): string {
  for (const read of SOURCES) {
    const value = clip(read(contact));
    if (value && !sameName.some(peer => peer.handle !== contact.handle && clip(read(peer)) === value)) return value;
  }
  return "";
}

/**
 * The candidate row's second line: the handle that will be sent, plus what tells contacts that share
 * a name apart. Pass the contacts that carry the same name; the handle alone is enough otherwise.
 */
export function mentionDetail(contact: MentionContact, sameName: readonly MentionContact[] = []): string {
  const handle = `@${contact.handle}`;
  const label = sameName.length > 1 ? distinguishingLabel(contact, sameName) : "";
  return label ? `${handle} · ${label}` : handle;
}
