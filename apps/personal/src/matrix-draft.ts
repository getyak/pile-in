import { useSyncExternalStore } from "react";
import { readMatrixAgentCard, readMatrixContactCard, type MatrixAgentCard, type MatrixContactCard } from "./matrix-contract";

type MatrixMention = { start: number; label: string; mxid: string };

type MatrixDraftFields = {
  text: string; agentId?: string; includeHistory?: boolean; replyTo?: string;
  mentions?: MatrixMention[]; askWithText?: true;
  agentCard?: MatrixAgentCard; contactCard?: MatrixContactCard; cardContactId?: string; cardSelectionId?: string;
};
export type MatrixSendAttempt = MatrixDraftFields & { transactionId: string; revision: number; deviceId: string; detached?: true };
export type MatrixDraft = MatrixDraftFields & { revision: number; attempt?: MatrixSendAttempt; recoveryError?: string };

const emptyDraft: MatrixDraft = { text: "", revision: 0 };
const unreadableDraft = "原发送记录无法恢复。请先核对对方是否已收到消息。";
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const drafts = new Map<string, MatrixDraft>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function matrixDraftKey(mxid: string, roomId: string) {
  return `agentstudio.messenger.matrix-draft.${JSON.stringify([mxid, roomId])}`;
}

export function matrixAgentMentionAt(text: string, caret: number | undefined) {
  if (caret === undefined || (caret !== text.length && !/\s/u.test(text[caret] ?? ""))) return;
  const match = /(?:^|[\s\p{Script=Han}，。！？、：（「])[@＠]([^\s@＠]+(?:[ \t]+[^\s@＠]+)*[ \t]*)?$/u.exec(text.slice(0, caret));
  if (!match || match.index + match[0].length !== caret) return;
  const query = match[1] ?? "";
  return { query, start: caret - query.length - 1, end: caret };
}

export function matrixSelectedQuestionAgent(draft: MatrixDraftFields) {
  const text = draft.text.replace(/[0-9#*]\uFE0F?\u20E3/gu, "");
  if (draft.askWithText && draft.agentCard && !draft.replyTo && !draft.mentions?.length && /[\p{L}\p{N}]/u.test(text)) return draft.cardContactId;
}

type MentionEdit = { start: number; end: number; inputType?: string };

export function updateMatrixMentionRanges(oldText: string, text: string, mentions: readonly MatrixMention[] = [], edit?: MentionEdit) {
  if (!mentions.length || !edit || edit.inputType?.startsWith("history")) return [];
  let { start, end } = edit;
  const delta = text.length - oldText.length;
  if (start === end && delta < 0) {
    if (edit.inputType?.endsWith("Backward")) start += delta;
    else if (edit.inputType?.endsWith("Forward")) end -= delta;
    else return [];
  }
  if (start < 0 || start > end + delta || oldText.slice(0, start) !== text.slice(0, start) ||
      oldText.slice(end) !== text.slice(end + delta)) return [];
  return mentions.flatMap(mention => {
    const mentionEnd = mention.start + mention.label.length;
    if (mentionEnd <= start) {
      return mentionEnd === start && /[\p{L}\p{N}_]/u.test(text[start] ?? "") ? [] : [mention];
    }
    if (mention.start >= end) return [{ ...mention, start: mention.start + delta }];
    return [];
  });
}

function validMentions(value: unknown, text: string) {
  return Array.isArray(value) && value.length <= 10 && value.every(mention => mention && Number.isSafeInteger(mention.start) &&
    mention.start >= 0 && typeof mention.label === "string" && mention.label.startsWith("@") && mention.label.length > 1 &&
    mention.label.length <= 81 && text.slice(mention.start, mention.start + mention.label.length) === mention.label &&
    typeof mention.mxid === "string" && Boolean(readMatrixContactCard({ name: "Contact", mxid: mention.mxid })));
}

function fields(value: unknown): value is MatrixDraftFields & Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const data = value as Record<string, unknown>;
  const card = data.agentCard ?? data.contactCard;
  return typeof data.text === "string" &&
    (data.mentions === undefined || validMentions(data.mentions, data.text)) &&
    (data.askWithText === undefined || (data.askWithText === true && Boolean(data.agentCard) && !(Array.isArray(data.mentions) && data.mentions.length))) &&
    (data.agentId === undefined || typeof data.agentId === "string") &&
    (data.cardSelectionId === undefined || (card !== undefined && typeof data.cardSelectionId === "string" && uuidPattern.test(data.cardSelectionId))) &&
    (data.agentCard === undefined || Boolean(readMatrixAgentCard(data.agentCard)) && data.contactCard === undefined) &&
    (data.contactCard === undefined || Boolean(readMatrixContactCard(data.contactCard))) &&
    (card === undefined ? data.cardContactId === undefined : typeof data.cardContactId === "string" && !data.agentId && !data.includeHistory) &&
    (data.includeHistory === undefined || typeof data.includeHistory === "boolean") &&
    (data.replyTo === undefined || (typeof data.replyTo === "string" && data.replyTo.startsWith("$")));
}

function restore(key: string): MatrixDraft {
  let value: unknown;
  try { value = JSON.parse(localStorage.getItem(key) ?? "null"); }
  catch { return { ...emptyDraft, recoveryError: unreadableDraft }; }
  if (value === null) return emptyDraft;
  if (!fields(value) || typeof value.revision !== "number" || !Number.isSafeInteger(value.revision) || value.revision < 0)
    return { ...emptyDraft, recoveryError: unreadableDraft };
  const revision = value.revision;
  const { text, agentId, includeHistory, replyTo, agentCard, contactCard, cardContactId, cardSelectionId, mentions, askWithText } = value;
  const draft: MatrixDraft = { text, agentId, includeHistory, replyTo, agentCard, contactCard, cardContactId, cardSelectionId, mentions, askWithText, revision };
  const attempt = value.attempt;
  if (attempt === undefined) return draft;
  if (!fields(attempt) || (!attempt.text.trim() && !attempt.agentCard && !attempt.contactCard) || typeof attempt.revision !== "number" ||
      !Number.isSafeInteger(attempt.revision) || attempt.revision < 0 || attempt.revision > revision ||
      typeof attempt.deviceId !== "string" || !attempt.deviceId ||
      typeof attempt.transactionId !== "string" || !uuidPattern.test(attempt.transactionId) ||
      (attempt.agentId && attempt.replyTo) || (attempt.includeHistory && !attempt.agentId))
    return { ...draft, recoveryError: unreadableDraft };
  return { ...draft, attempt: { text: attempt.text, agentId: attempt.agentId, includeHistory: attempt.includeHistory,
    replyTo: attempt.replyTo, agentCard: attempt.agentCard, contactCard: attempt.contactCard, cardContactId: attempt.cardContactId, cardSelectionId: attempt.cardSelectionId, ...(attempt.mentions?.length ? { mentions: attempt.mentions } : {}), ...(attempt.askWithText && { askWithText: true }),
    transactionId: attempt.transactionId, revision: attempt.revision, deviceId: attempt.deviceId,
    ...(attempt.detached === true && { detached: true }) } };
}

function read(key: string): MatrixDraft {
  const cached = drafts.get(key);
  if (cached) return cached;
  const draft = restore(key);
  drafts.set(key, draft);
  return draft;
}

function persist(key: string, draft: MatrixDraft, requireDurable: boolean) {
  let saved = false;
  if (!draft.recoveryError) {
    try {
      if (draft.text || draft.replyTo || draft.agentId || draft.agentCard || draft.contactCard || draft.attempt) localStorage.setItem(key, JSON.stringify(draft));
      else localStorage.removeItem(key);
      saved = true;
    } catch { /* The current window can still preserve edits. */ }
  }
  if (saved || !requireDurable) {
    drafts.set(key, draft);
    for (const listener of listeners) listener();
  }
  return saved;
}

export function useMatrixDraft(key: string | undefined) {
  return useSyncExternalStore(subscribe, () => key ? read(key) : emptyDraft);
}

export function updateMatrixDraft(key: string, changes: Partial<MatrixDraftFields>) {
  const current = read(key);
  const mentions = Object.hasOwn(changes, "mentions") ? changes.mentions :
    changes.text === undefined ? current.mentions : undefined;
  return persist(key, { ...current, ...changes, mentions: mentions?.length ? mentions : undefined, revision: current.revision + 1 }, false);
}

export function beginMatrixSend(key: string, deviceId: string): MatrixSendAttempt | undefined {
  const current = read(key);
  const { attempt, text, replyTo, agentCard, contactCard, cardContactId, cardSelectionId, revision, mentions } = current;
  const agentId = current.agentId ?? matrixSelectedQuestionAgent(current);
  if (current.recoveryError || (attempt ? attempt.deviceId !== deviceId : !text.trim() && !agentCard && !contactCard)) return;
  if (attempt) return attempt;
  const request: MatrixSendAttempt = { text: agentId ? text.trim() : text, agentId: current.agentId, replyTo,
    agentCard, contactCard, cardContactId, cardSelectionId, ...(!agentId && mentions?.length ? { mentions } : {}),
    ...(current.askWithText && { askWithText: true }), includeHistory: Boolean(current.agentId && current.includeHistory), revision, deviceId, transactionId: crypto.randomUUID(), detached: true };
  return persist(key, { text: "", revision, attempt: request }, true) ? request : undefined;
}

export function finishMatrixSend(key: string, attempt: MatrixSendAttempt) {
  const current = read(key);
  if (current.attempt?.transactionId !== attempt.transactionId) return true;
  if (attempt.detached) return persist(key, { ...current, attempt: undefined }, false);
  const sameCard = current.cardSelectionId || attempt.cardSelectionId
    ? current.cardSelectionId === attempt.cardSelectionId
    : current.cardContactId === attempt.cardContactId && JSON.stringify(current.agentCard ?? current.contactCard) === JSON.stringify(attempt.agentCard ?? attempt.contactCard);
  return persist(key, current.revision === attempt.revision ? emptyDraft :
    { ...current, attempt: undefined, includeHistory: undefined,
      ...(sameCard && { agentCard: undefined, contactCard: undefined, cardContactId: undefined, cardSelectionId: undefined, askWithText: undefined }),
      replyTo: current.replyTo === attempt.replyTo ? undefined : current.replyTo }, false);
}

export function rejectMatrixSend(key: string, attempt: MatrixSendAttempt, mentionableMxids?: readonly string[]) {
  const current = read(key);
  if (current.attempt?.transactionId !== attempt.transactionId) return true;
  if (attempt.detached) {
    if (current.revision !== attempt.revision) return true;
    const { text, agentId, replyTo, agentCard, contactCard, cardContactId, cardSelectionId, askWithText } = attempt;
    const mentions = mentionableMxids ? attempt.mentions?.filter(({ mxid }) => mentionableMxids.includes(mxid)) : attempt.mentions;
    return persist(key, { text, agentId, replyTo, agentCard, contactCard, cardContactId, cardSelectionId, mentions, askWithText,
      revision: current.revision }, false);
  }
  return persist(key, { ...current, attempt: undefined }, false);
}

export function discardMatrixAttempt(key: string) {
  const current = read(key);
  return persist(key, { ...current, attempt: undefined,
    ...(current.attempt?.detached ? {} : { includeHistory: undefined }), recoveryError: undefined }, true);
}
