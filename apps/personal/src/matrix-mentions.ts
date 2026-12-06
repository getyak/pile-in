import { readMatrixAgentCard, readMatrixContactCard, type MatrixAgentCard, type MatrixContactCard } from "./matrix-contract";

export const MATRIX_DISPLAY_MENTIONS = "com.agentstudio.display_mentions.v1";
export const matrixPersonMentionLimit = 10;
export const matrixAgentMentionLimit = 6;

export type MatrixDisplayMention =
  | { kind: "person"; start: number; card: MatrixContactCard }
  | { kind: "agent"; start: number; card: MatrixAgentCard };

export function matrixDisplayMentionLabel(mention: MatrixDisplayMention) {
  return "@" + mention.card.name;
}

function readMention(value: unknown): MatrixDisplayMention | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { kind, start, card, ...extra } = value as Record<string, unknown>;
  if (Object.keys(extra).length || typeof start !== "number" || !Number.isSafeInteger(start) || start < 0) return;
  if (kind === "person") {
    const contact = readMatrixContactCard(card);
    if (contact) return { kind, start, card: contact };
  }
  if (kind === "agent") {
    const agent = readMatrixAgentCard(card);
    if (agent) {
      const { publicationId: _publicationId, ...profile } = agent;
      return { kind, start, card: profile };
    }
  }
}

export function readMatrixDisplayMentions(value: unknown, text: string): MatrixDisplayMention[] | undefined {
  if (!Array.isArray(value) || value.length > matrixPersonMentionLimit + matrixAgentMentionLimit) return;
  const mentions: MatrixDisplayMention[] = [];
  for (const raw of value) {
    const mention = readMention(raw);
    if (!mention) return;
    mentions.push(mention);
  }
  mentions.sort((a, b) => a.start - b.start);
  let end = 0;
  for (const mention of mentions) {
    const label = matrixDisplayMentionLabel(mention);
    if (mention.start < end || text.slice(mention.start, mention.start + label.length) !== label) return;
    end = mention.start + label.length;
  }
  if (new TextEncoder().encode(JSON.stringify(mentions)).length > 12_000) return;
  return mentions;
}

export function matrixQuestionFromDisplayMentions(body: string, input: readonly MatrixDisplayMention[] = []) {
  let question = body;
  const mentions = readMatrixDisplayMentions(input, body);
  if (!mentions) return;
  for (const mention of mentions.reverse()) {
    if (mention.kind === "agent") {
      question = question.slice(0, mention.start) + question.slice(mention.start + matrixDisplayMentionLabel(mention).length);
    }
  }
  return question.trim();
}
