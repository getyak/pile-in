import { useEffect, useEffectEvent, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { AtSign, Bot, Check, X } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { AgentMentionPicker } from "./AgentMentionPicker";
import { ComposerEmojiButton } from "./ComposerEmojiButton";
import { ChatComposer } from "./ChatComposer";
import { controlCharactersNotice, hasControlCharacters, stripControlCharacters } from "./composer-text";
import { ChatSendButton } from "./ChatMessage";
import { MatrixMediaComposer, type MatrixMediaDrafts } from "./MatrixMedia";
import { MatrixPersonMention } from "./MatrixMentionText";
import { matrixAgentMentionLimit, matrixPersonMentionLimit, matrixQuestionFromDisplayMentions } from "./matrix-mentions";
import { matrixFriendAgentQuestionLimit, type FederatedRemoteAgentCard } from "./federated-agent-contract";
import { matrixGroupTargetKey, type MatrixRoomAgent } from "./matrix-group-contract";
import { MatrixAgentCard, MatrixSharedContactCard } from "./MatrixAgentCard";
import type { AvatarContact } from "./ContactAvatar";
import { compactMatrixCardImage, matrixCardForAgent } from "./matrix-card-profile";
import { Modal } from "./ConversationPanels";
import type { MatrixAction } from "./MatrixConversations";
import { matrixAgentCardBody, matrixContactCardBody, matrixContactCardId, type MatrixContactCard, type MatrixMessage, type MatrixSnapshot } from "./matrix-contract";
import { beginMatrixSend, discardMatrixAttempt, finishMatrixSend, matrixAgentMentionAt, matrixDraftDisplayMentions, matrixDraftRoomIntent, matrixSelectedQuestionAgent,
  matrixWithoutMentionLabels, rejectMatrixSend, type MatrixDraftAgentMention, updateMatrixDraft, updateMatrixMentionRanges, type MatrixDraft } from "./matrix-draft";
import type { Contact } from "./types";

type MentionMode = "share" | "ask";
type QueuedCard = Pick<MatrixDraft, "cardSelectionId" | "text" | "replyTo">;
export type MatrixMentionPerson = MatrixContactCard & { alias?: string };
type MentionOption = AvatarContact & { id: string; handle: string; agent?: Contact; person?: MatrixMentionPerson; friendAgent?: FederatedRemoteAgentCard; groupAgent?: MatrixRoomAgent };

export function MatrixChatComposer({ inputRef: input, roomId, mxid, deviceId, agents, shareAgents, shareContacts, mentionableMxids, contactRoom, groupRoom, friendAgents, groupAgents, groupProactive, act, draftKey, draft, mediaDrafts, original, onSent }: {
  inputRef: RefObject<HTMLTextAreaElement | null>; roomId: string; mxid: string; deviceId: string;
  agents?: readonly Contact[]; shareAgents?: readonly Contact[]; shareContacts?: readonly MatrixMentionPerson[];
  mentionableMxids?: readonly string[]; contactRoom: boolean; groupRoom: boolean;
  friendAgents?: readonly FederatedRemoteAgentCard[]; groupAgents?: readonly MatrixRoomAgent[]; groupProactive?: boolean; act: MatrixAction;
  draftKey: string; draft: MatrixDraft; mediaDrafts: MatrixMediaDrafts; original?: MatrixMessage; onSent(snapshot: MatrixSnapshot): void;
}) {
  useI18n();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [recovered, setRecovered] = useState(false);
  const [storageWarning, setStorageWarning] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [caret, setCaret] = useState<number>();
  const [manualMode, setManualMode] = useState<MentionMode>();
  const [dismissed, setDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const pending = useRef(false);
  const editRange = useRef<{ start: number; end: number; inputType: string } | undefined>(undefined);
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    const captureEdit = (event: InputEvent) => {
      editRange.current = { start: field.selectionStart, end: field.selectionEnd, inputType: event.inputType };
    };
    field.addEventListener("beforeinput", captureEdit);
    return () => field.removeEventListener("beforeinput", captureEdit);
  }, [input]);
  const cardLookup = useRef(0);
  const [preparingCard, setPreparingCard] = useState(false);
  const [queuedCard, setQueuedCard] = useState<QueuedCard>();
  useEffect(() => () => { cardLookup.current++; }, []);
  const { text, agentCard, contactCard, cardSelectionId, replyTo, attempt } = draft;
  const smartAgentId = matrixSelectedQuestionAgent(draft);
  const roomIntent = matrixDraftRoomIntent(draft);
  const friendAgentName = (roomIntent.friend ?? draft.replyAgent) &&
    (friendAgents?.find(card => card.publicationId === (roomIntent.friend ?? draft.replyAgent)?.publicationId)?.name || original?.agent?.name);
  const groupTargetCount = roomIntent.group?.length ?? 0;
  const replySenderName = original?.agent?.name ||
    (original?.sender === mxid ? t("matrixchat.reply.senderSelf") : original?.senderName) ||
    t("matrixchat.reply.senderOriginal");
  const displayMentions = matrixDraftDisplayMentions(draft);
  const friendQuestion = roomIntent.friend ? matrixQuestionFromDisplayMentions(text, displayMentions) ?? roomIntent.question : "";
  const profileContext = { senderName: t("timeline.sender.you"), mine: true, group: groupRoom };
  const agentId = draft.agentId ?? smartAgentId;
  const agent = agents?.find(contact => contact.id === agentId);
  const includeHistory = Boolean(agent && !smartAgentId && draft.includeHistory);
  const candidateMention = matrixAgentMentionAt(text, caret);
  const mention = candidateMention && ![...(draft.mentions ?? []), ...(draft.agentMentions ?? [])]
    .some(({ start }) => start === candidateMention.start) ? candidateMention : undefined;
  const query = mention?.query.trim().toLowerCase().replace(/\s+/g, " ") ?? "";
  const sharing = Boolean(shareAgents || shareContacts || groupAgents?.length || friendAgents?.length);
  const hasCard = Boolean(agentCard || contactCard);
  const mode = !agentId && !hasCard ? manualMode ?? (mention && !dismissed ? sharing ? "share" : "ask" : undefined) : undefined;
  const pickerOpen = mode === "share" ? sharing : mode === "ask" && agents !== undefined;
  const rosterMatches = (name: string) => name.toLowerCase().includes(query);
  const candidates: MentionOption[] = pickerOpen ? [
    ...(mode === "share" ? (friendAgents ?? []).filter(card => rosterMatches(card.name))
      .map(card => ({ id: card.targetKey, name: card.name, handle: card.name, kind: "agent" as const, color: "teal", avatar: card.avatar, friendAgent: card })) : []),
    ...(mode === "share" ? (groupAgents ?? []).filter(card => rosterMatches(card.name))
      .map(card => ({ id: matrixGroupTargetKey(card), name: card.name, handle: card.name, kind: "agent" as const, color: "teal", groupAgent: card })) : []),
    ...(mode === "share" ? shareAgents ?? [] : agents ?? [])
      .filter(contact => (mode !== "share" || !groupAgents?.some(card => card.ownerMxid === mxid && card.agentId === contact.id)) && [contact.name, contact.handle, contact.providerName].some(value => value?.toLowerCase().includes(query)))
      .map(contact => ({ ...contact, agent: contact })),
    ...(mode === "share" ? shareContacts ?? [] : [])
      .filter(person => [person.name, person.alias, matrixContactCardId(person)].some(value => value?.toLowerCase().includes(query)))
      .map(person => ({ id: matrixContactCardId(person), handle: matrixContactCardId(person).replace(/^@/, ""), name: person.alias || person.name, kind: "human" as const, color: "teal", person })),
  ] : [];
  const active = Math.min(activeIndex, candidates.length - 1);
  const activeContact = candidates[active];
  const question = text.trim();
  const controlDraft = hasControlCharacters(text);
  const bytes = new TextEncoder().encode(roomIntent.friend ? friendQuestion : agentId ? question : agentCard ? matrixAgentCardBody(agentCard, text) :
    contactCard ? matrixContactCardBody(contactCard, text) : text).length;
  function mentionable(person: MatrixMentionPerson | undefined): person is MatrixMentionPerson & { mxid: string } {
    return Boolean(person?.mxid && mentionableMxids?.includes(person.mxid));
  }
  function unavailableMention(mentions: MatrixDraft["mentions"]) {
    return mentions?.some(({ mxid }) => mentionableMxids && !mentionableMxids.includes(mxid)) ? t("matrixchat.error.mentionGone") : "";
  }
  function unavailableCard(fields: Pick<MatrixDraft, "agentCard" | "contactCard" | "cardContactId">) {
    if (fields.agentCard && fields.cardContactId && !shareAgents?.some(contact => contact.id === fields.cardContactId)) return t("matrixchat.error.agentCardUnavailable");
    if (fields.contactCard) {
      const selectedId = matrixContactCardId(fields.contactCard);
      if (!shareContacts?.some(person => matrixContactCardId(person) === selectedId)) return t("matrixchat.error.contactCardUnavailable");
    }
    return "";
  }
  const cardError = unavailableCard(draft);
  const questionError = agentId && replyTo ? t("matrixchat.error.cancelQuoteFirst") :
    replyTo && typeof original?.text !== "string" ? t("matrixchat.error.originalUnreadable") :
    agentId && !agent ? t("matrixchat.error.agentUnavailable") :
    unavailableMention(draft.mentions) || (cardError && !agentId ? `${cardError}${t("matrixchat.error.removeCardRetry")}` :
    friendQuestion.length > matrixFriendAgentQuestionLimit ? t("matrixchat.error.friendQuestionTooLong") :
    (agent || groupTargetCount) && bytes > 8000 ? t("matrixchat.error.agentTextTooLong") :
    !agentId && bytes > 32768 ? t("matrixchat.error.messageTooLong") : "");
  const retryOnThisDevice = attempt?.deviceId === deviceId;
  const retryCardError = attempt && retryOnThisDevice && !matrixSelectedQuestionAgent(attempt) ? unavailableCard(attempt) : "";
  const retryAllowed = retryOnThisDevice && !retryCardError;
  const canSend = Boolean(!sending && !draft.recoveryError && !attempt && (question || hasCard) && !questionError && !controlDraft);

  function save(changes: Parameters<typeof updateMatrixDraft>[1]) {
    setStorageWarning(!updateMatrixDraft(draftKey, changes));
  }

  function locateCaret(el: HTMLTextAreaElement) {
    const next = el.selectionStart === el.selectionEnd ? el.selectionStart : undefined;
    if (caret !== next) { setDismissed(false); setActiveIndex(0); }
    setCaret(next);
  }

  function closePicker() {
    setManualMode(undefined);
    setDismissed(true);
  }

  function choose({ agent: contact, person, friendAgent, groupAgent }: MentionOption, sendStandalone = false) {
    setError("");
    const end = mention?.end ?? caret ?? text.length;
    const start = mention?.start ?? end;
    const before = text.slice(0, start);
    const after = text.slice(end);
    let next = mention ? before + after.replace(/^ /, "") : text;
    let nextCaret = start;
    const replaceEnd = mention && after.startsWith(" ") ? end + 1 : end;
    const beforeMentions = [...(draft.mentions ?? []), ...(draft.agentMentions ?? [])];
    const leading = !matrixWithoutMentionLabels(before, beforeMentions);
    const inlineAgent = mode === "share" && (friendAgent || groupAgent || contact && (groupRoom || !leading));
    if (inlineAgent) {
      if ((draft.agentMentions?.length ?? 0) >= matrixAgentMentionLimit) { setError(t("matrixchat.error.agentMentionLimit")); return; }
      const card = friendAgent ? { name: friendAgent.name, details: { origin: "friend" as const, skills: friendAgent.skills } } :
        groupAgent ? { name: groupAgent.name } : contact && matrixCardForAgent(contact);
      if (!card) return;
      const prefix = !mention && before && !/\s$/u.test(before) ? before + " " : before;
      const label = "@" + card.name;
      next = prefix + label + (/^\s/u.test(after) ? "" : " ") + after;
      nextCaret = prefix.length + label.length + 1;
      const edit = { start, end };
      const selected: MatrixDraftAgentMention = { start: prefix.length, label, card };
      if (!replyTo && friendAgent?.ownerReadable && friendAgent.roomReplies && friendAgent.availability === "ready" &&
          !draft.agentMentions?.some(entry => entry.friend)) {
        selected.friend = { publicationId: friendAgent.publicationId, targetKey: friendAgent.targetKey };
      }
      if (groupAgent && !draft.agentMentions?.some(entry => entry.group && matrixGroupTargetKey(entry.group) === matrixGroupTargetKey(groupAgent))) {
        const { ownerMxid, agentId, enableEventId } = groupAgent;
        selected.group = { ownerMxid, agentId, enableEventId };
      }
      save({ text: next, mentions: updateMatrixMentionRanges(text, next, draft.mentions, edit),
        agentMentions: [...updateMatrixMentionRanges(text, next, draft.agentMentions, edit), selected] });
      if (sendStandalone && !before.trim() && !after.trim() && !attempt && !draft.recoveryError && !sending) {
        setQueuedCard({ cardSelectionId: undefined, text: next, replyTo });
      }
    } else if (mode === "share" && mentionable(person)) {
      if ((draft.mentions?.length ?? 0) >= matrixPersonMentionLimit) { setError(t("matrixchat.error.personMentionLimit")); return; }
      const prefix = !mention && before && !/\s$/u.test(before) ? before + " " : before;
      const label = "@" + person.name;
      const separator = /^\s/u.test(after) ? "" : " ";
      next = prefix + label + separator + after;
      nextCaret = prefix.length + label.length + 1;
      const mentions = updateMatrixMentionRanges(text, next, draft.mentions, { start, end });
      save({ text: next, mentions: [...mentions, { start: prefix.length, label, mxid: person.mxid }],
        agentMentions: updateMatrixMentionRanges(text, next, draft.agentMentions, { start, end }) });
    } else if (mode === "share" && person) {
      const { alias: _alias, ...card } = person;
      save({ text: next, mentions: updateMatrixMentionRanges(text, next, draft.mentions, { start, end: replaceEnd }), agentMentions: updateMatrixMentionRanges(text, next, draft.agentMentions, { start, end: replaceEnd }), contactCard: card, cardContactId: matrixContactCardId(card), cardSelectionId: crypto.randomUUID() });
    } else if (mode === "share" && contact) {
      const card = matrixCardForAgent(contact);
      if (!card) return;
      const selectionId = crypto.randomUUID();
      const askWithText = Boolean(!before.trim() && !replyTo && !draft.mentions?.length &&
        agents?.some(agent => agent.id === contact.id));
      save({ text: next, mentions: updateMatrixMentionRanges(text, next, draft.mentions, { start, end: replaceEnd }), agentMentions: updateMatrixMentionRanges(text, next, draft.agentMentions, { start, end: replaceEnd }), agentCard: card, cardContactId: contact.id, cardSelectionId: selectionId,
        askWithText: askWithText ? true : undefined });
      if (sendStandalone && !next.trim() && !attempt && !draft.recoveryError && !sending) setQueuedCard({ cardSelectionId: selectionId, text: next, replyTo });
      const lookup = ++cardLookup.current;
      const canAttachPublication = contactRoom;
      if (canAttachPublication || contact.avatarDataUrl) {
        setPreparingCard(true);
        const publication = canAttachPublication ?
          act({ action: "agent-view", roomId, expectedAccount: mxid, expectedDeviceId: deviceId }).then(result =>
            result.agents?.shared?.cards.find(shared => shared.agentId === contact.id)?.publicationId).catch(() => undefined) : undefined;
        void Promise.all([publication, compactMatrixCardImage(contact.avatarDataUrl)]).then(([publicationId, image]) => {
          if (lookup !== cardLookup.current) return;
          const enriched = image ? matrixCardForAgent(contact, image) ?? card : card;
          save({ agentCard: { ...enriched, ...(publicationId && { publicationId }) } });
          setPreparingCard(false);
        });
      }
    } else if (contact) save({ text: next, agentId: contact.id, includeHistory: undefined });
    closePicker();
    input.current?.focus();
    requestAnimationFrame(() => {
      if (input.current?.value === next) input.current.setSelectionRange(nextCaret, nextCaret);
    });
  }

  function removeCard() {
    setQueuedCard(undefined);
    cardLookup.current++;
    setPreparingCard(false);
    save({ agentCard: undefined, contactCard: undefined, cardContactId: undefined, cardSelectionId: undefined, askWithText: undefined });
    input.current?.focus();
  }

  // A mention keeps its place in the draft, so removing the characters ahead of it moves it by exactly what went.
  function clearControlCharacters() {
    const cleared = stripControlCharacters(text);
    const shift = (position: number) => position - (text.slice(0, position).length - stripControlCharacters(text.slice(0, position)).length);
    function keep<T extends { start: number; label: string }>(mentions: readonly T[] | undefined) {
      return mentions?.flatMap(mention => hasControlCharacters(mention.label) ? [] : [{ ...mention, start: shift(mention.start) }]);
    }
    save({ text: cleared, mentions: keep(draft.mentions), agentMentions: keep(draft.agentMentions) });
    input.current?.focus();
  }

  async function send(retry = false) {
    if (pending.current || !(retry ? retryAllowed && !sending && !draft.recoveryError : canSend)) return;
    if (!retry && controlDraft) return;
    if (!retry && preparingCard) {
      setQueuedCard({ cardSelectionId, text, replyTo });
      return;
    }
    const request = beginMatrixSend(draftKey, deviceId);
    if (!request) { setStorageWarning(true); return; }
    setStorageWarning(false);
    setConfirmDiscard(false);
    pending.current = true;
    setSending(true);
    setError("");
    setRecovered(false);
    try {
      const { text, transactionId, agentCard, contactCard } = request;
      const agentId = request.agentId ?? matrixSelectedQuestionAgent(request);
      const mentionMxids = [...new Set(request.mentions?.map(mention => mention.mxid))];
      const intent = matrixDraftRoomIntent(request);
      const display = intent.bareCard ? [] : matrixDraftDisplayMentions(request);
      const auth = { roomId, transactionId, expectedAccount: mxid, expectedDeviceId: deviceId };
      const quote = request.replyTo ? { replyTo: request.replyTo } : {};
      const result = await act(agentId ? {
        action: "own-agent-ask", ...auth, agentId, text, ...(request.includeHistory && { includeHistory: true }),
      } : intent.friend ? {
        action: "agent-ask-in-room", ...auth, ...quote, ...intent.friend,
        text: matrixQuestionFromDisplayMentions(text, display) ?? intent.question,
        message: { body: text, ...(display.length ? { displayMentions: display } : {}),
          ...(mentionMxids.length ? { mentionMxids } : {}) },
      } : {
        action: "send", ...auth, ...quote, text: intent.bareCard ? intent.question : text,
        ...((intent.bareCard || agentCard) && { agentCard: intent.bareCard || agentCard }),
        ...(contactCard && { contactCard }), ...(mentionMxids.length && { mentionMxids }),
        ...(display.length && { displayMentions: display }), ...(intent.group?.length && { groupAgentTargets: intent.group }),
      });
      if (result.mentionSendRejection === "member-unavailable") {
        setStorageWarning(!rejectMatrixSend(draftKey, request, result.mentionableMxids ?? []));
        setError(t("matrixchat.error.mentionGoneNotSent"));
        return;
      }
      if (result.ownAgentSendRejection === "unavailable") {
        setStorageWarning(!rejectMatrixSend(draftKey, request));
        setError(t("matrixchat.error.agentUnavailableNotSent"));
        return;
      }
      setStorageWarning(!finishMatrixSend(draftKey, request));
      onSent(result);
      if (retry) setRecovered(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : t("matrixchat.error.sendFailed"));
    } finally {
      pending.current = false;
      setSending(false);
    }
  }

  const sendQueuedCard = useEffectEvent(() => void send());
  useEffect(() => {
    if (!queuedCard || preparingCard) return;
    setQueuedCard(undefined);
    if (canSend && queuedCard.cardSelectionId === cardSelectionId && queuedCard.text === text && queuedCard.replyTo === replyTo)
      sendQueuedCard();
  }, [queuedCard, preparingCard, cardSelectionId, text, replyTo, canSend]);

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
    if (pickerOpen && event.key === "Escape") { event.preventDefault(); closePicker(); return; }
    if (activeContact && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      setActiveIndex((active + (event.key === "ArrowDown" ? 1 : -1) + candidates.length) % candidates.length);
      return;
    }
    if (event.key !== "Enter" && !(activeContact && event.key === "Tab")) return;
    event.preventDefault();
    if (event.repeat) return;
    if (activeContact) choose(activeContact, event.key === "Enter" && Boolean(query));
    else if (!attempt) void send();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void send();
  }

  return <div className="im-composer-area matrix-chat-composer-area">
    {replyTo && <div className="im-composer-reply is-quote" data-testid="matrix-composer-quote" data-reply-to={replyTo}>
      <span><strong>{t("matrixchat.reply.label", { name: replySenderName })}</strong><small>{original?.text?.slice(0, 120) || t("timeline.reply.unavailable")}</small></span>
      <button type="button" className="im-icon" data-testid="matrix-cancel-reply" aria-label={t("matrixchat.reply.cancel")} title={t("matrixchat.reply.cancel")} onClick={() => {
        setQueuedCard(undefined); save({ replyTo: undefined, replyAgent: undefined }); input.current?.focus();
      }}><X size={16} aria-hidden="true" /></button>
    </div>}
    {!sending && (attempt || draft.recoveryError) && <div className="im-composer-reply matrix-send-recovery" data-testid="matrix-send-recovery">
      <span role="status">
        <strong>{t(attempt && !retryOnThisDevice ? "matrixchat.recovery.checkOnDevice" : "matrixchat.recovery.pending")}</strong>
        {attempt && <small>{t("matrixchat.recovery.originalPreview", { text: (attempt.agentCard && !matrixSelectedQuestionAgent(attempt) ? matrixAgentCardBody(attempt.agentCard, attempt.text) : attempt.contactCard ? matrixContactCardBody(attempt.contactCard, attempt.text) : attempt.text).slice(0, 120) })}{attempt.includeHistory ? t("matrixchat.recovery.includeHistory") : ""}</small>}
        {retryCardError && <small className="matrix-recovery-hint">{retryCardError}</small>}
        {retryAllowed && <small className="matrix-recovery-hint">{t("matrixchat.recovery.retryHint")}</small>}
      </span>
      {retryAllowed && <button type="button" className="im-primary matrix-retry-send" data-testid="matrix-retry-send"
        onClick={() => void send(true)}>{t("matrixchat.recovery.retryAction")}</button>}
      <button type="button" className="im-text-button" data-testid="matrix-discard-retry" onClick={() => setConfirmDiscard(true)}>{t("matrixchat.recovery.discard")}</button>
    </div>}
    {recovered && !attempt && <p className="matrix-recovery-success" role="status" data-testid="matrix-recovery-success">
      <Check size={15} aria-hidden="true" />{t(draft.text || hasCard ? "matrixchat.recovery.confirmedDraft" : "matrixchat.recovery.confirmed")}
    </p>}
    {confirmDiscard && <Modal title={t("matrixchat.recovery.discard")} className="im-dialog matrix-discard-dialog" onClose={() => setConfirmDiscard(false)}>
      <div className="matrix-discard-body">
        <p>{t("matrixchat.recovery.discardBody")}</p>
        <div className="matrix-discard-actions">
          <button type="button" className="im-secondary" data-testid="matrix-discard-back" onClick={() => setConfirmDiscard(false)}>{t("webchat.chat.backButton")}</button>
          <button type="button" className="im-primary" data-testid="matrix-discard-confirm"
            onKeyDown={event => { if (event.repeat) event.preventDefault(); }}
            onClick={() => {
              const saved = discardMatrixAttempt(draftKey);
              setStorageWarning(!saved);
              if (saved) { setError(""); setConfirmDiscard(false); }
            }}>{t("matrixchat.recovery.confirmDiscard")}</button>
        </div>
      </div>
    </Modal>}
    {(draft.recoveryError || error || (!attempt && questionError)) && <p className="im-error" role="alert">{draft.recoveryError || error || questionError}</p>}
    {storageWarning && <p className="im-error" role="alert">{t("matrixchat.error.draftNotSaved")}</p>}
    {controlDraft && <p className="im-composer-hint" role="status" data-testid="matrix-control-notice">{controlCharactersNotice()}
      <button type="button" className="im-text-button" data-testid="matrix-control-cleanup" onClick={clearControlCharacters}>{t("friends.chat.cleanControl")}</button></p>}
    {pickerOpen && <AgentMentionPicker id="matrix-mention-list" className="matrix-chat-mentions" label={mode === "share" ? t("matrixchat.picker.labelShare") : t("matrixchat.action.ask")}
      candidates={candidates} activeIndex={active} onHighlight={setActiveIndex} onChoose={choose} optionTestId={() => "matrix-mention-option"}
      optionDetail={mode === "share" ? option => option.person
        ? t(mentionable(option.person) ? "matrixchat.picker.detailPersonMention" : "matrixchat.picker.detailPersonShare", { id: matrixContactCardId(option.person) })
        : option.groupAgent ? t("matrixchat.picker.detailGroupAgent", { owner: option.groupAgent.ownerMxid })
        : option.friendAgent ? t("matrixchat.picker.detailFriendAgent")
        : t("matrixchat.picker.detailAgent", { handle: option.handle }) : undefined}
      empty={mode === "share" ? query ? t("matrixchat.picker.emptyNoMatchShare") : t("matrixchat.picker.emptyNoCards")
        : query ? t("matrixchat.picker.emptyNoMatchAsk") : t("matrixchat.picker.emptyNoAgents")}
      hint={mode === "share" ? t("matrixchat.picker.hint") : undefined} />}
    {agentCard && !smartAgentId && <MatrixAgentCard card={agentCard} onRemove={removeCard} />}
    {contactCard && <MatrixSharedContactCard card={contactCard} onRemove={removeCard} />}
    <MatrixMediaComposer scope={{ roomId, expectedAccount: mxid, expectedDeviceId: deviceId }} act={act} drafts={mediaDrafts}
      disabled={sending || Boolean(agentId || hasCard)} onSent={onSent}>
      {({ tools, preview }) => <>
        {preview}
        <form onSubmit={submit}>
          <ChatComposer tools={<>
            {tools}
            {!agentId && !hasCard && (["share", "ask"] as const).map(action => {
              if (!(action === "share" ? sharing : agents?.length && !draft.mentions?.length)) return null;
              const label = t(action === "share" ? "matrixchat.action.share" : "matrixchat.action.ask");
              const open = mode === action && pickerOpen;
              return <button key={action} className="im-icon" type="button" aria-label={label} title={label}
                data-testid={action === "share" ? "matrix-mention-open" : "matrix-ask-agent"} aria-expanded={open} aria-controls={open ? "matrix-mention-list" : undefined}
                onMouseDown={event => event.preventDefault()} onClick={() => {
                  if (open) closePicker();
                  else { input.current?.focus(); setManualMode(action); setActiveIndex(0); }
                }}>{action === "share" ? <AtSign size={20} /> : <Bot size={19} />}</button>;
            })}
            <ComposerEmojiButton input={input} onChange={value => {
              const field = input.current;
              const edit = field && { start: field.selectionStart, end: field.selectionEnd };
              setQueuedCard(undefined);
              save({ text: value, mentions: updateMatrixMentionRanges(text, value, draft.mentions, edit || undefined),
                agentMentions: updateMatrixMentionRanges(text, value, draft.agentMentions, edit || undefined) });
              closePicker();
            }} />
          </>} send={<ChatSendButton testId="matrix-send" label={agentId || roomIntent.friend ? t("matrixchat.send.askAgent", { name: agent?.name || friendAgentName || "Agent" }) : groupTargetCount ? t("matrixchat.send.askAgents", { count: groupTargetCount }) : hasCard || roomIntent.bareCard ? t("matrixchat.send.card") : t("message.send.label")} disabled={!canSend || Boolean(queuedCard)} sending={sending || Boolean(queuedCard)} />}>
            {displayMentions.length > 0 && <div className="matrix-composer-mentions" aria-label={t("matrixchat.mentions.selected")}>
              {displayMentions.map(mention => mention.kind === "person"
                ? <MatrixPersonMention key={mention.start} card={mention.card} />
                : <MatrixAgentCard key={mention.start} card={mention.card} context={profileContext} mention />)}
            </div>}
            {(roomIntent.friend || draft.replyAgent || groupTargetCount > 0) && <div className="matrix-chat-context-option" data-testid="matrix-room-agent-question">
              <span>{draft.replyAgent ? t("matrixchat.context.continueAsk", { name: friendAgentName || "Agent" }) :
                roomIntent.friend ? t("matrixchat.context.askInChat", { name: friendAgentName || "Agent" }) :
                t("matrixchat.context.askGroupInChat", { count: groupTargetCount })}</span>
              {draft.replyAgent && <button type="button" className="im-text-button" onClick={() => save({ replyAgent: undefined })}>{t("matrixchat.context.onlyQuote")}</button>}
              {!draft.replyAgent && <button type="button" className="im-text-button" data-testid="matrix-mention-only-message"
                onClick={() => save({ agentMentions: draft.agentMentions?.map(({ start, label, card }) => ({ start, label, card })) })}>{t("matrixchat.context.sendOnlyMessage")}</button>}
              {!draft.replyAgent && draft.agentMentions?.length === 1 && <button type="button" className="im-text-button"
                data-testid="matrix-mention-send-as-card" onClick={() => {
                  const card = draft.agentMentions?.[0]?.card;
                  if (!card) return;
                  save({ text: roomIntent.question, agentCard: card, agentMentions: undefined, cardSelectionId: crypto.randomUUID() });
                  input.current?.focus();
                }}>{t("matrixchat.context.sendAsCard")}</button>}
            </div>}
            {groupProactive && !groupTargetCount && !hasCard && !displayMentions.some(mention => mention.kind === "agent") &&
              <small className="matrix-chat-context-option">{t("matrixchat.context.groupProactive")}</small>}
            {agentId && <div className="matrix-chat-mention-selected" data-testid="matrix-mention-selected">
              {agentCard ? <MatrixAgentCard card={agentCard} context={profileContext} mention /> : <span>@{agent?.name || t("matrixchat.context.agentUnavailable")}</span>}
              <button className="im-icon" type="button" aria-label={t("matrixchat.context.removeAgent", { name: agent?.name || "Agent" })} title={t("matrixchat.context.removeAgent", { name: agent?.name || "Agent" })} data-testid="matrix-mention-remove"
                onClick={() => { if (smartAgentId) removeCard(); else { save({ agentId: undefined, includeHistory: undefined }); input.current?.focus(); } }}><X size={13} /></button>
            </div>}
            {smartAgentId && <div className="matrix-chat-context-option" data-testid="matrix-mention-question">
              <span>{t("matrixchat.context.askInChat", { name: agent?.name || "Agent" })}</span>
              <button type="button" className="im-text-button" data-testid="matrix-mention-send-as-card" onClick={() => {
                save({ askWithText: undefined }); input.current?.focus();
              }}>{t("matrixchat.context.sendAsCard")}</button>
            </div>}
            {!agentId && draft.askWithText && <small className="matrix-chat-context-option">{t("matrixchat.context.askWithText")}</small>}
            {agent && !smartAgentId && <label className="matrix-chat-context-option">
              <input type="checkbox" data-testid="matrix-mention-include-history" checked={includeHistory} disabled={sending || Boolean(attempt)}
                onChange={event => save({ includeHistory: event.target.checked })} />
              {t("matrixchat.context.includeHistory", { name: agent.name })}
            </label>}
            <textarea ref={input} aria-label={t("friends.chat.pinFallback")} data-testid="matrix-composer" value={text} rows={1}
              placeholder={agent ? t("matrixchat.composer.placeholderAskAgent") : draft.askWithText ? t("matrixchat.composer.placeholderSendCardOrAsk") : hasCard ? t("matrixchat.composer.placeholderSendCard") : t("friends.chat.composerPlaceholder")}
              aria-autocomplete={(sharing || agents) && !agentId && !hasCard ? "list" : undefined} aria-controls={activeContact ? "matrix-mention-list" : undefined}
              aria-activedescendant={activeContact ? `matrix-mention-list-${activeContact.id}` : undefined}
              onFocus={event => locateCaret(event.currentTarget)} onSelect={event => locateCaret(event.currentTarget)}
              onBlur={() => { setCaret(undefined); closePicker(); }}
              onInput={event => {
                const { value, selectionStart, selectionEnd } = event.currentTarget;
                setQueuedCard(undefined);
                const edit = editRange.current;
                editRange.current = undefined;
                save({ text: value, mentions: updateMatrixMentionRanges(text, value, draft.mentions, edit),
                  agentMentions: updateMatrixMentionRanges(text, value, draft.agentMentions, edit) });
                if (!matrixAgentMentionAt(value, selectionStart === selectionEnd ? selectionStart : undefined)) setManualMode(undefined);
                setDismissed(false); setActiveIndex(0);
                locateCaret(event.currentTarget);
              }} onKeyDown={keyDown} />
          </ChatComposer>
        </form>
      </>}
    </MatrixMediaComposer>
  </div>;
}
