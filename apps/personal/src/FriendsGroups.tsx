import "./group-conversation.css";
import { closeRosterOnEscape, useInboxMenu } from "./inbox-menu";
import { FriendsSyncStatus } from "./FriendsFailure";
import { standaloneEmoji } from "./MessageMedia";
import { GroupPeople } from "./GroupPeople";
import { ChatHistory } from "./ChatHistory";
import { useConversationPages, useFriendsAccount } from "./FriendsAccount";
import { accountIdentity, clearLocalConversation, readLocalConversation, saveLocalConversation } from "./local-first";
import { GroupJoin } from "./GroupJoin";
import { MessageActions, ForwardDraft } from "./MessageActions";
import { CopyMessageButton } from "./ChatMessage";
import { AccountDraftConflict, MissingDraftReply, useAccountConversationDraft } from "./account-conversation-draft";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { AtSign, Ellipsis, Link2, Plus } from "lucide-react";
import { api, key, RequestError } from "./api";
import { SyncedAgentAvatar } from "./SyncedAgentAvatar";
import { groupHints } from "./group-hints";
import { Avatar, friendPersonPortrait, type SyncedAgentAppearance } from "./ContactAvatar";
import { ChatWebLink } from "./ChatWebLink";
import { abandonFriendMedia, friendMediaNeedsReselection, stageLocalMedia } from "./friend-media";
import { FriendMediaCards, FriendMediaDraftList, FriendMediaPicker, friendMediaParts, localMedia, useFriendMediaDraft, useSentMedia } from "./FriendMedia";
import { ChatComposer } from "./ChatComposer";
import { ChatSendButton } from "./ChatMessage";
import { ChatPinButton, ChatPins } from "./ChatPins";
import { ComposerEmojiButton, submitComposerOnEnter } from "./ComposerEmojiButton";
import { FriendReplyButton, FriendReplyPreview, FriendReplyQuote, jumpToFriendMessage, type FriendReplyTarget } from "./FriendReply";
import { MessageReactionChips, MessageReactionPicker } from "./MessageReactions";
import { ShareField, SharedAgentIdentity } from "./FriendShare";
import { friendAction, friendError } from "./friend-api";
import { FriendDining, type DiningPlan, type DiningArea } from "./FriendDining";
import { friendShareUrl } from "./friend-share-links";
import { useFriendReadPosition } from "./use-friend-read-position";
import { confirmedFriendMessage, friendMessageDisplay, friendTextPayload, hasVisibleText, type FriendMessageBody, type FriendSendReceipt } from "./friend-message-content";
import { controlCharactersNotice, hasControlCharacters, stripControlCharacters } from "./composer-text";
import { pendingChatRow, type ChatSend } from "./chat-outbox";
import { useFriendDelivery, useFriendSendQueue } from "./use-friend-send-queue";
import { FriendPendingMessage } from "./FriendPendingMessage";
import { FriendHistoryControl, QuoteNavigation, useFriendHistory, type FriendHistoryPage } from "./FriendHistory";

import { WebFriendDate, WebFriendFooter, WebFriendHeader, WebFriendMessage, WebFriendTimeline } from "./WebFriendThread";
import { pendingMessageLayout, startsPeerMessageDay, webMessagesInSequence } from "./peer-message-time";
import { composerPasteNotice } from "./composer-emoji";
import { useComposerPaste } from "./composer-paste";

export type FriendPerson = { code: string; name: string };
export type FriendRoomSummary = { id: string; historyScope?: string; title: string; owner: string; membership: "joined" | "invited"; avatarMembers?: string[];
  lastMessageAt?: number; preview?: { kind: "text" | "image" | "file"; text: string; mine: boolean; name?: string } };
type RoomAgent = { id: string; name: string; owner: string; access?: "source"; canCall?: boolean; appearance?: SyncedAgentAppearance };
export type FriendReaction = { from: string; emoji: string };
type RoomMessage = FriendMessageBody & { name: string; createdAt: string; agentId?: string; jobState?: "queued" | "running" | "finished" | "failed"; reactions?: FriendReaction[]; replyTo?: string };
type RoomDetail = { mediaAudienceVersion?: number; shareAudience?: string; joins?: { id: number; name: string; code?: string; afterId: string | null; createdAt: number }[]; room: FriendRoomSummary; people: FriendPerson[]; agents: RoomAgent[]; shareRecipients?: string[] | null;
  dining?: DiningPlan | null; diningAreas?: DiningArea[];
  messagePins?: Pick<RoomMessage, "id" | "name" | "text" | "createdAt">[]; canManageMessagePins?: boolean };
export type SourceAgent = { id: string; name: string };

export function FriendMessageReactions({ message, profile, name, submit, layout }: {
  message: { id: string; reactions?: FriendReaction[] }; profile: FriendPerson; name: (code: string) => string;
  submit: (emoji: string | null, clientId: string) => Promise<void>;
  layout?: (picker: ReactNode, details: ReactNode) => ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<{ emoji: string | null; clientId: string } | null>(null);
  const reactions = message.reactions ?? [];
  const own = reactions.find(reaction => reaction.from === profile.code)?.emoji;
  const choose = async (emoji: string) => {
    if (busy) return false;
    const desired = own === emoji ? null : emoji;
    if (!pending.current || pending.current.emoji !== desired) pending.current = { emoji: desired, clientId: key() };
    setBusy(true); setError("");
    try {
      await submit(desired, pending.current.clientId);
      pending.current = null;
      return true;
    } catch (error) { setError(friendError(error)); return false; }
    finally { setBusy(false); }
  };
  const picker = <MessageReactionPicker scope="friends" messageId={message.id} disabled={busy} selected={emoji => own === emoji} onSelect={choose} />;
  const chips = <MessageReactionChips scope="friends" messageId={message.id} disabled={busy}
    actors={reactions.map(reaction => ({ emoji: reaction.emoji, name: name(reaction.from), own: reaction.from === profile.code }))}
    onSelect={emoji => void choose(emoji)} />;
  const issue = error && <small role="alert" className="friends-error">{error}</small>;
  return layout ? layout(picker, <>{chips}{issue}</>) : <>
    <div className="friends-reactions">{picker}{chips}</div>
    {issue}
  </>;
}

export function FriendRooms({ rooms, own, allRooms = rooms, friends, open, refresh, legacy = false, inviteOnly = false, onDecline, unreadGroups }: {
  rooms: FriendRoomSummary[]; own?: string; allRooms?: FriendRoomSummary[]; friends: FriendPerson[]; open: (id: string) => void; refresh: () => Promise<unknown>;
  legacy?: boolean; inviteOnly?: boolean; onDecline?: () => void; unreadGroups?: string[];
}) {
  useI18n();
  const hints = groupHints(allRooms);
  const displayTitle = (room: FriendRoomSummary) => hints.has(room.id) ? `${room.title} #${hints.get(room.id)}` : room.title;
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [members, setMembers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<{ fingerprint: string; clientId: string }>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await fn(); await refresh(); }
    catch (error) { setError(friendError(error)); }
    finally { setBusy(false); }
  };
  const create = (event: FormEvent) => {
    event.preventDefault();
    const fingerprint = JSON.stringify([title.trim(), members]);
    if (pending.current?.fingerprint !== fingerprint) pending.current = { fingerprint, clientId: key() };
    const clientId = pending.current.clientId;
    void run(async () => {
      const { room } = await friendAction<{ room: FriendRoomSummary }>("group-create", { title, people: members, clientId });
      pending.current = null;
      setCreating(false); setTitle(""); setMembers([]); open(room.id);
    });
  };
  return <section className="friends-list" aria-label={t(legacy ? "friends.groups.legacyTitle" : "friends.groups.title")} data-testid="friends-groups">
    <header className="friends-row"><h3>{t(inviteOnly ? "friends.groups.invitesTitle" : legacy ? "friends.groups.legacyTitle" : "friends.groups.title")}</h3>
      {!inviteOnly && <button type="button" className="friends-button" disabled={!friends.length || busy} onClick={() => setCreating(!creating)} data-testid="friends-group-new"><Plus size={16} />{t(creating ? "friends.groups.cancelNew" : legacy ? "friends.groups.newLegacy" : "friends.groups.new")}</button>}</header>
    {creating && <form className="friends-card" onSubmit={create}>
      <label className="friends-field">{t("contacts.group.nameLabel")}<input required maxLength={80} value={title} onChange={e => setTitle(e.target.value)} data-testid="friends-group-title" /></label>
      <fieldset className="friends-options"><legend>{t("friends.groups.inviteFriends")}</legend>{friends.map(person => <label key={person.code}>
        <input type="checkbox" data-testid={`friends-group-pick-${person.code}`} checked={members.includes(person.code)}
          disabled={!members.includes(person.code) && members.length >= 7} onChange={e => setMembers(current => e.target.checked ? [...current, person.code] : current.filter(code => code !== person.code))} />
        {person.name}
      </label>)}</fieldset>
      <button type="submit" className="friends-button primary" disabled={busy || !title.trim() || !members.length} data-testid="friends-group-create">{t("friends.groups.createAndInvite")}</button>
    </form>}
    {error && <p className="friends-error" role="alert">{error}</p>}
    {rooms.map(room => <div key={room.id} className="friends-row" data-testid={`friends-group-${room.id}`}>
      {room.membership === "joined" ? <button type="button" className="friends-person" onClick={() => open(room.id)} data-testid={`friends-group-open-${room.id}`}
        aria-label={unreadGroups?.includes(room.id) ? t("friends.groups.unread", { title: displayTitle(room) }) : undefined}>
        <span className="friends-portrait-label"><Avatar group members={room.avatarMembers?.map(code => friendPersonPortrait(code === own ? "self" : code))} size="small" /><strong>{displayTitle(room)}</strong></span>{unreadGroups?.includes(room.id) && <span className="friends-unread-dot" data-testid="friends-group-unread" aria-hidden="true" />}</button> : <>
        <span><strong>{displayTitle(room)}</strong><small>{t("friends.groups.invitedYou")}</small></span>
        <div className="friends-actions"><button type="button" className="friends-button primary" disabled={busy} data-testid={`friends-group-join-${room.id}`}
          onClick={() => void run(async () => { await friendAction("group-answer", { groupId: room.id, decision: "join" }); open(room.id); })}>{t("friends.groups.join")}</button>
          <button type="button" className="friends-text" disabled={busy} onClick={() => void run(async () => {
            await friendAction("group-answer", { groupId: room.id, decision: "decline" });
            onDecline?.();
          })}>{t("friends.groups.decline")}</button></div>
      </>}
    </div>)}
  </section>;
}

export function FriendRoom({ groupId, groupHint, requestedAgent, revision, refreshCount, listed, listedMembers, profile, browser, webThread, sourceAgents, origin, shareAgentId, messageReactions, messageReplies, messageReceiptVersion, friendMediaVersion, readPositions, requestActors, onSwitchAccount, back, refreshState, onConversationReady, onOpenProfile }: {
  groupId: string; groupHint?: string; requestedAgent?: string; revision?: number; refreshCount: number; profile: FriendPerson; browser: boolean; webThread?: boolean; sourceAgents: SourceAgent[]; origin?: string; shareAgentId?: string; messageReactions?: boolean; messageReplies?: boolean; messageReceiptVersion?: number; friendMediaVersion?: number; readPositions?: boolean; onSwitchAccount?: () => void; back: () => void; refreshState: (options?: { fresh: boolean }) => Promise<unknown>;
  requestActors?: boolean; listed?: boolean; listedMembers?: string[];
  onConversationReady?: (key: string) => void;
  onOpenProfile?: (person: FriendPerson) => void;
}) {
  useI18n();
  const pages = useConversationPages(profile.code);
  const { state: accountState } = useFriendsAccount();
  const viewCacheIdentity = accountIdentity(accountState?.profile?.code === profile.code ? accountState : null);
  const viewCacheRef = useRef(viewCacheIdentity);
  viewCacheRef.current = viewCacheIdentity;
  const [view, setView] = useState<RoomDetail | null>(() =>
    listed && !requestedAgent ? pages?.peek<RoomDetail>("group/" + groupId) ?? null : null);
  const [verified, setVerified] = useState(false);
  const [local, setLocal] = useState(shareAgentId || "");
  const [shareLinkAgent, setShareLinkAgent] = useState("");
  const [copyNotice, setCopyNotice] = useState("");
  const [bindings, setBindings] = useState<{ contactId: string; agentId: string; pendingRemove: boolean }[]>([]);
  const fileTarget = { groupId };
  const currentRoom = (signal: AbortSignal) =>
    api<RoomDetail>("/friends", { action: "group-view", groupId, actorCode: profile.code }, "POST", signal);
  const verifyMediaAccess = async (signal: AbortSignal) => {
    const fresh = await currentRoom(signal);
    return fresh.room.id === groupId && fresh.room.historyScope === view?.room.historyScope;
  };
  const fileDraft = useFriendMediaDraft();
  const draftSync = useAccountConversationDraft(profile.code, `group/${groupId}`);
  const { text: draft, edit } = draftSync;
  const setReplyTarget = (value: FriendReplyTarget | null) => draftSync.edit(text => text, { replyTo: value?.id });
  // A shared link preselects its Agent only for a fresh composer. Restored text always brings its own target.
  const target = draftSync.targetAgentId ?? (!draft ? requestedAgent : undefined) ?? "";
  const setTarget = (value: string) => edit(text => text, { targetAgentId: value });
  const setDraft = useCallback((value: string | ((current: string) => string)) =>
    edit(value, { targetAgentId: target }), [edit, target]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [readFailure, setReadFailure] = useState<unknown>();
  const [leaving, setLeaving] = useState(false);
  const epoch = useRef(0);
  const outboxScope = JSON.stringify([origin || location.origin, profile.code, "group", groupId]);
  const outbox = useFriendSendQueue(outboxScope);
  const sentMedia = useSentMedia();
  const { queued, current: pending, remove: removePending } = outbox;
  const [sending, setSending] = useState(false);
  const transmitting = useRef(false);
  const roomPanel = useRef<HTMLElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);
  const [pinnedContext, setPinnedContext] = useState<{ id: string; messages: RoomMessage[] } | null>(null);
  const pinnedRequest = useRef<AbortController | null>(null);
  const [pinnedFocus, setPinnedFocus] = useState<string | null>(null);
  useEffect(() => () => pinnedRequest.current?.abort(), []);
  const clearAccess = useCallback(() => {
    pinnedRequest.current?.abort();
    setPinnedFocus(null);
    setPinnedContext(null);
    setVerified(false);
    setView(null);
    const identity = viewCacheRef.current;
    if (identity) void clearLocalConversation(identity, "group-view/" + groupId);
  }, [groupId]);
  // Offline reopening shows the last known room view until a fresh read or a
  // permission error replaces it; it never restores send or agent authority.
  useEffect(() => {
    const identity = viewCacheIdentity;
    if (!identity) return;
    let alive = true;
    void readLocalConversation<RoomDetail>(identity, "group-view/" + groupId).then(cached => {
      if (alive && cached && typeof cached === "object" && cached.room) setView(current => current ?? cached);
    });
    return () => { alive = false; };
  }, [viewCacheIdentity?.origin, viewCacheIdentity?.actorCode, groupId]);
  const history = useFriendHistory<RoomMessage>(profile.code, { groupId }, timeline, problem => {
    epoch.current++;
    clearAccess();
    setReadFailure(problem);
  }, messageReceiptVersion === 1, follow);
  const { messages, latest, clear, cancelOlder, readPage } = history;
  const head = queued[0];
  const requiresReceipt = messageReceiptVersion === 1;
  const outgoing = queued.filter(send => pendingChatRow(messages, send, profile.code, requiresReceipt));
  useEffect(() => {
    if (verified && !sending && head && !pendingChatRow(messages, head, profile.code, requiresReceipt)) removePending(head.clientId);
  }, [verified, head, messages, profile.code, removePending, requiresReceipt, sending]);
  // A join can arrive in the open room before the inbox stream catches up.
  const rosterKey = verified ? view?.room.avatarMembers?.join(",") : undefined;
  const listedKey = listedMembers?.join(",");
  useEffect(() => {
    if (rosterKey && listedKey && rosterKey !== listedKey) void refreshState({ fresh: true });
  }, [rosterKey, listedKey, refreshState]);
  const wasListed = useRef(listed);
  useLayoutEffect(() => {
    if (listed === false) {
      // The account summary is bounded. Exact group-view still decides access for an omitted room.
      if (wasListed.current === true) {
        epoch.current++;
        clear();
        clearAccess();
      } else cancelOlder();
    }
    wasListed.current = listed;
  }, [cancelOlder, clear, clearAccess, listed, refreshCount, revision]);
  const pins = view?.messagePins;
  const pinIds = useMemo(() => new Set(pins?.map(pin => pin.id)), [pins]);
  const activeContext = pinnedContext && pinIds.has(pinnedContext.id) ? pinnedContext : null;
  const visibleMessages = activeContext?.messages ?? messages;
  const byMessageId = useMemo(() => new Map(visibleMessages.map(message => [message.id, message])), [visibleMessages]);
  const available = sourceAgents.filter(contact => !bindings.some(binding => binding.contactId === contact.id));
  const selectedAgent = available.find(contact => contact.id === local);
  const recipients = view?.shareRecipients;
  const recipientPeople = view?.people.filter(person => recipients?.includes(person.code)) || [];
  const roster = [...(view?.agents || [])].sort((a, b) => Number(a.canCall === false) - Number(b.canCall === false) ||
    a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id));
  const targets = roster.filter(agent => agent.canCall !== false);
  const selectedTarget = verified && target ? targets.find(agent => agent.id === target) : undefined;
  const targetUnavailable = Boolean(target && !selectedTarget);
  const replyTarget = verified && draftSync.replyTo ? byMessageId.get(draftSync.replyTo) : undefined;
  const replyUnavailable = Boolean(draftSync.replyTo && (!replyTarget || !messageReplies));
  const linkedAgent = requestedAgent && view?.agents.find(agent => agent.id === requestedAgent && agent.access === "source" && agent.canCall);
  const showRoom = view && (!requestedAgent || linkedAgent);
  useFriendReadPosition(readPositions && verified && showRoom && !activeContext && !history.quote ? profile.code : undefined, { groupId }, messages.at(-1)?.id, timeline, refreshCount);
  const refresh = useCallback(async () => {
    const turn = ++epoch.current;
    try {
      const room = await readPage(() => friendAction<RoomDetail & FriendHistoryPage<RoomMessage>>("group-view", { groupId, ...(messageReactions && { actorCode: profile.code }),
        ...(readPositions && { includeOutgoingReceipts: true }) }));
      if (turn === epoch.current) {
        setVerified(true); setView(room); latest(room); setReadFailure(undefined);
        const identity = viewCacheRef.current;
        if (identity) {
          const { messages: _cachedMessages, ...roomView } = room;
          void saveLocalConversation(identity, "group-view/" + groupId, roomView);
        }
        setPinnedContext(current => current && room.messagePins?.some(pin => pin.id === current.id) ? current : null);
        if (!requestedAgent || room.agents?.some(agent => agent.id === requestedAgent && agent.access === "source" && agent.canCall)) {
          onConversationReady?.(`group/${groupId}`);
        }
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (turn === epoch.current) {
        if (error instanceof RequestError && [401, 403, 409].includes(error.status)) {
          clear();
          clearAccess();
        }
        setReadFailure(error);
      }
    }
  }, [clear, clearAccess, groupId, latest, readPage, messageReactions, onConversationReady, profile.code, readPositions, requestedAgent]);
  const refreshBindings = useCallback(async () => {
    if (!browser) setBindings((await api<{ bindings: typeof bindings }>("/friends/group-codex", { groupId, action: "list" })).bindings);
  }, [browser, groupId]);
  useEffect(() => { void refresh(); return () => { epoch.current++; }; }, [listed, refresh, revision, refreshCount]);
  useEffect(() => { void refreshBindings().catch(error => setError(friendError(error))); }, [refreshBindings, revision]);
  useLayoutEffect(() => {
    if (!pinnedFocus || !byMessageId.has(pinnedFocus)) return;
    setPinnedFocus(null);
    follow.current = false;
    jumpToFriendMessage(timeline.current, pinnedFocus);
  }, [byMessageId, pinnedFocus]);
  useLayoutEffect(() => {
    if (timeline.current && follow.current && !activeContext) {
      timeline.current.scrollTop = timeline.current.scrollHeight;
    }
  }, [activeContext, messages.at(-1)?.id, outgoing.at(-1)?.clientId]);

  const run = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError("");
    try { await operation(); }
    catch (error) { setError(friendError(error)); }
    finally { setBusy(false); }
  };
  const changePin = (messageId: string, pinned: boolean) => void run(async () => {
    await friendAction("group-pin-set", { groupId, actorCode: profile.code, messageId, pinned });
    pages?.supersede("group/" + groupId);
    await refresh();
  });
  const closeContext = () => {
    pinnedRequest.current?.abort();
    setPinnedFocus(null);
    follow.current = true;
    setPinnedContext(null);
  };
  const openPin = async (messageId: string) => {
    cancelOlder();
    pinnedRequest.current?.abort();
    if (byMessageId.has(messageId)) {
      setPinnedFocus(messageId);
      return;
    }
    if (messages.some(message => message.id === messageId)) {
      setPinnedFocus(messageId);
      setPinnedContext(null);
      return;
    }
    const request = new AbortController();
    pinnedRequest.current = request;
    setError("");
    try {
      const context = await api<{ messages: RoomMessage[] }>("/friends", {
        action: "group-pin-context", groupId, actorCode: profile.code, messageId,
      }, "POST", request.signal);
      if (request.signal.aborted) return;
      if (!context.messages.some(message => message.id === messageId)) throw new Error(t("friends.group.pinnedUnavailable"));
      setPinnedFocus(messageId);
      setPinnedContext({ id: messageId, messages: context.messages });
    } catch (error) {
      if (!request.signal.aborted) { setError(friendError(error)); void refresh(); }
    } finally {
      if (pinnedRequest.current === request) pinnedRequest.current = null;
    }
  };
  // A failed preflight also needs a retry action on the queued row.
  const [sendFailure, setSendFailure] = useState<{ clientId: string; message: string }>();
  const transmit = async (submission: ChatSend) => {
    if ((submission.retryAt ?? 0) > Date.now() || pending.transfer || submission.mediaExpired || !verified || !showRoom || transmitting.current || pending.current[0]?.clientId !== submission.clientId) return;
    const { clientId, text, target: destination, replyTo, media: files } = submission;
    if (files?.length && (messageReceiptVersion !== 1 || friendMediaVersion !== 1) || destination && !targets.some(agent => agent.id === destination) || replyTo && !messageReplies) {
      setSendFailure({ clientId, message: t("friends.group.sendFailed") });
      return;
    }
    if (!outbox.markAttempted(submission)) {
      setSendFailure({ clientId, message: t("friends.group.outboxFailed") });
      return;
    }
    transmitting.current = true;
    setSending(true);
    setError("");
    setSendFailure(undefined);
    outbox.setTransfer({ id: clientId });
    try {
      if (submission.uploading && submission.localFiles) {
        const controller = new AbortController();
        const expectedAudience = submission.expectedAudience;
        const checkAudience = async () => {
          if (!expectedAudience || (await currentRoom(controller.signal)).shareAudience !== expectedAudience) {
            outbox.markMediaExpired(clientId);
            throw new Error(t("friendmedia.pending.reselectAttachment"));
          }
        };
        // Earlier services reject unknown fields. Check both sides of staging on those services.
        const bound = view?.mediaAudienceVersion === 1 && !!expectedAudience;
        if (!bound) await checkAudience();
        await stageLocalMedia(submission.localFiles, profile.code, { groupId, ...(bound && { expectedAudience }) },
          controller.signal, progress => outbox.setTransfer({ id: clientId, progress }));
        if (!bound) await checkAudience();
        if (pending.current[0]?.clientId !== clientId) return;
        if (!outbox.markStaged(clientId)) throw new Error(t("friends.group.outboxFailed"));
      }
      const result = await friendAction<{ message: RoomMessage; receipt?: FriendSendReceipt }>("group-send", { groupId, ...friendTextPayload(text, messageReceiptVersion, files), clientId,
        ...(messageReceiptVersion === 1 && { receiptVersion: 1 }),
        ...(destination && { targetAgentId: destination }), ...(replyTo && { replyTo }),
        ...((requestActors || replyTo || files?.length || !pending.listeners.size) && { actorCode: profile.code }),
        ...(!browser && { expectedProfileCode: profile.code }),
      });
      if (pending.current[0]?.clientId !== submission.clientId) return;
      const message = confirmedFriendMessage(result, clientId, profile.code, requiresReceipt);
      sentMedia.remember(message.id, submission.localFiles);
      epoch.current++;
      removePending(clientId);
      history.append(message);
      if (!pending.current.length) void refresh();
    } catch (failure) {
      if (failure instanceof RequestError && failure.retryAfter && pending.current[0]?.clientId === clientId) {
        outbox.defer(clientId, Date.now() + failure.retryAfter * 1000);
      }
      if (pending.current[0]?.clientId === submission.clientId) {
        if (friendMediaNeedsReselection(failure)) outbox.markMediaExpired(clientId);
        if (failure instanceof RequestError && [400, 403, 404, 409, 413].includes(failure.status)) outbox.markError(clientId, friendError(failure));
        setSendFailure({ clientId, message: friendError(failure) });
      }
    } finally {
      outbox.setTransfer();
      transmitting.current = false;
      setSending(false);
      outbox.continueIfAway(transmit);
    }
  };
  const blankDraft = Boolean(draft.trim()) && !hasVisibleText(draft);
  const controlDraft = hasControlCharacters(draft);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (draftSync.changedOnAnotherDevice || blankDraft || controlDraft || (!text && !fileDraft.files.length) || busy || targetUnavailable || replyUnavailable) return;
    const delivery = draftSync.captureDelivery();
    if (fileDraft.files.length && (messageReceiptVersion !== 1 || friendMediaVersion !== 1)) return;
    if (fileDraft.files.length && !view?.shareAudience) { setError(t("friends.group.sendFailed")); return; }
    const submission = { text, target, ...localMedia(fileDraft.files),
      ...(fileDraft.files.length && { expectedAudience: view?.shareAudience }), clientId: key(), replyTo: messageReplies ? replyTarget?.id : undefined,
      createdAt: new Date().toISOString() };
    if (!outbox.enqueue(submission)) {
      setError(t("friends.group.draftSaveFailed"));
      return;
    }
    if (history.quote) cancelOlder();
    closeContext();
    draftSync.clearSent(delivery);
    fileDraft.clear();
  };
  useFriendDelivery(head, Boolean(verified && showRoom && !sending &&
    !pending.transfer && head && outgoing[0] === head), transmit);
  const add = () => void run(async () => {
    if (!selectedAgent || !recipients?.length || recipientPeople.length !== recipients.length) return;
    const { agentId } = await api<{ agentId: string }>("/friends/group-codex", { action: "add", groupId, contactId: selectedAgent.id, recipients });
    setLocal("");
    setShareLinkAgent(agentId);
    setCopyNotice("");
    await Promise.all([refresh(), refreshBindings()]);
  });
  const remove = (agentId: string) => void run(async () => {
    await api("/friends/group-codex", { action: "remove", groupId, agentId });
    await Promise.all([refresh(), refreshBindings()]);
  });
  const leave = () => void run(async () => {
    await friendAction("group-answer", { groupId, decision: "leave", ...(requestActors && { actorCode: profile.code }) });
    epoch.current++;
    clear();
    clearAccess();
    // The user can switch conversations while the leave receipt is in flight.
    if (roomPanel.current) back();
    await refreshState();
  });
  const server = origin && URL.canParse(origin) ? new URL(origin).host : browser ? window.location.host : "";
  const agentOwners = new Map(view?.people.map(person => [person.code, person.name]));
  const linkPreview = origin && view?.agents.find(agent => agent.id === shareLinkAgent && agent.owner === profile.code && agent.access === "source" && agent.canCall);
  const dining = verified && view && showRoom && view.dining !== undefined && view.people.length >= 2 && <FriendDining key={profile.code + ":" + (view.dining?.id ?? groupId)}
        groupId={groupId} actorCode={profile.code} owner={view.room.owner === profile.code} plan={view.dining}
        areas={view.diningAreas ?? []} agents={targets.filter(agent => agent.owner === profile.code)} reload={refresh} />;
  const rosterButton = useRef<HTMLElement>(null);
  const onToggleRoster = useInboxMenu();
  const members = verified && view && showRoom &&
      <details onToggle={onToggleRoster} onKeyDown={closeRosterOnEscape} className="web-peer-roster" data-testid="friends-group-members" open={shareAgentId ? true : undefined}>
        <summary ref={rosterButton} data-testid="friends-group-roster-toggle" aria-label={t("friends.group.details")}>
          <Ellipsis size={20} aria-hidden="true" />
        </summary>
        <div className="web-peer-roster-content">
        {dining}
        <GroupPeople people={view.people.map(person => ({ key: person.code, server, name: person.name + " " + person.code,
          row: <div className="group-person">
            {onOpenProfile && person.code !== profile.code
              ? <button type="button" className="group-person-contact" data-testid="friends-group-member-contact" aria-haspopup="dialog"
                  aria-label={t("friends.chat.viewFriendCardOf", { name: person.name })} onClick={() => onOpenProfile(person)}>
                  <Avatar contact={friendPersonPortrait(person.code, person.name)} size="small" />
                  <span><strong dir="auto">{person.name}</strong><small>{person.code}</small></span>
                </button>
              : <><Avatar contact={friendPersonPortrait(!browser && person.code === profile.code ? "self" : person.code, person.name)} size="small" />
                  <span><strong dir="auto">{person.name}</strong><small>{person.code}</small></span></>}
          </div>,
        }))} />
        {roster.map(agent => <div className="friends-row" key={agent.id} data-testid={`friends-group-agent-${agent.id}`}>
          <span className="friends-portrait-label"><SyncedAgentAvatar name={agent.name} appearance={agent.appearance} actorCode={profile.code} groupId={groupId} agentId={agent.id} size="small" /><span>{agent.name}<small>{t("friends.group.agentOf", { owner: agentOwners.get(agent.owner) ?? "" })}
            {agent.access !== "source" && t("friends.group.isolatedCodex")}
            {agent.canCall === false && t("friends.group.sharePaused")}
          </small></span></span>
          <div className="friends-actions">
            {origin && agent.owner === profile.code && agent.access === "source" && agent.canCall &&
              <button type="button" className="friends-button" aria-expanded={shareLinkAgent === agent.id} data-testid={`friends-agent-share-link-${agent.id}`}
                onClick={() => { setShareLinkAgent(current => current === agent.id ? "" : agent.id); setCopyNotice(""); }}><Link2 size={15} />{t("social.entry.shareLink")}</button>}
            {bindings.some(binding => binding.agentId === agent.id) && <button type="button" className="friends-text" disabled={busy} onClick={() => remove(agent.id)}>{t(bindings.some(binding => binding.agentId === agent.id && binding.pendingRemove) ? "friends.group.retryRevoke" : "friends.group.stopSharing")}</button>}
          </div>
        </div>)}
        {origin && linkPreview &&
          <div className="friends-share-preview">
            <SharedAgentIdentity name={linkPreview.name} owner={agentOwners.get(linkPreview.owner)} portrait={<SyncedAgentAvatar name={linkPreview.name} appearance={linkPreview.appearance} actorCode={profile.code} groupId={groupId} agentId={linkPreview.id} size="large" />} />
            <ShareField label={t("friends.group.agentShareUrl")} value={friendShareUrl(origin, { kind: "agent", groupId, agentId: linkPreview.id })} testId="friends-agent-share-url" onCopied={setCopyNotice} />
            <small>{t("friends.group.shareHint")}</small>
            {copyNotice && <small role="status">{copyNotice}</small>}
          </div>}
        {!browser && <><label className="friends-field">{t("friends.group.shareMyAgent")}
          <select value={selectedAgent?.id || ""} disabled={busy || !recipients?.length}
            data-testid="friends-group-codex-picker" onChange={e => setLocal(e.target.value)}>
            <option value="">{t(available.length ? "social.editor.chooseAgent" : "friends.group.noAgentAvailable")}</option>
            {available.map(contact => <option value={contact.id} key={contact.id}>{contact.name}</option>)}
          </select></label>
          {!recipients?.length && <small>{t("friends.group.shareRequirement")}</small>}
          {selectedAgent && Boolean(recipients?.length) && <div className="friends-field">
            <small>{t("friends.group.shareExplain", { name: selectedAgent.name })}</small>
            <ul data-testid="friends-group-share-recipients">{recipientPeople.map(person => <li key={person.code}>{person.name} · {person.code}</li>)}</ul>
            <button type="button" className="friends-button primary" data-testid="friends-group-codex-share" disabled={busy} onClick={add}>{t("friends.group.confirmShare")}</button>
          </div>}</>}
        <div className="friends-actions">{leaving ? <><button className="friends-text" type="button" onClick={() => setLeaving(false)}>{t("common.cancel")}</button>
          <button type="button" className="friends-button" disabled={busy} onClick={leave} data-testid="friends-group-leave-confirm">{t("friends.group.confirmLeave")}</button></> :
          <button type="button" className="friends-text" onClick={() => setLeaving(true)} data-testid="friends-group-leave">{t("friends.group.leave")}</button>}</div>
        </div>
      </details>;
  const portraitCodes = view?.room.avatarMembers ?? view?.people.map(person => person.code).sort();
  const avatar = showRoom ? <Avatar group members={portraitCodes?.map(code =>
    friendPersonPortrait(code === profile.code ? "self" : code, view?.people.find(person => person.code === code)?.name))} size="small" /> : undefined;
  // An intervening join starts a new run even when the sender is unchanged.
  const joinBoundaries = new Set(activeContext ? [] : view?.joins?.map(item => item.afterId));
  const pendingLayout = pendingMessageLayout(outgoing, profile.code, messages.at(-1), joinBoundaries.has(messages.at(-1)?.id ?? null));
  const joinNotice = (item: { id: number; name: string; code?: string; createdAt: number }) => {
    const person = item.code ? view?.people.find(candidate => candidate.code === item.code) : view?.people.find(candidate => candidate.name === item.name);
    const own = person ? person.code === profile.code : item.code === profile.code;
    return <GroupJoin key={item.id} name={item.name} time={item.createdAt}
      avatar={friendPersonPortrait(own ? "self" : person?.code ?? item.code ?? item.name, item.name)}
      onOpen={onOpenProfile && person && !own ? () => onOpenProfile(person) : undefined} />;
  };
  const timelineContent = view && showRoom && <MessageActions scope={profile.code + "/" + "group/" + groupId} rows={visibleMessages}>
        {!activeContext && <FriendHistoryControl {...history} />}
        {!activeContext && !history.hasMore && view.joins?.filter(item => !item.afterId).map(item => joinNotice(item))}
        {visibleMessages.length ? visibleMessages.map((message, index) => {
          const mine = message.from === profile.code && !message.agentId;
          const previous = visibleMessages[index - 1], next = visibleMessages[index + 1];
          const connected = Boolean(previous && !joinBoundaries.has(previous.id)) && webMessagesInSequence(message, previous);
          const senderCode = message.agentId ? view.agents.find(agent => agent.id === message.agentId)?.owner : message.from;
          const openSender = onOpenProfile && !mine && !message.agentId && senderCode && senderCode !== profile.code
            ? () => onOpenProfile({ code: senderCode, name: agentOwners.get(senderCode) ?? message.name }) : undefined;
          const senderPortrait = message.agentId
            ? <SyncedAgentAvatar name={message.name} appearance={view.agents.find(agent => agent.id === message.agentId)?.appearance}
                actorCode={profile.code} groupId={groupId} agentId={message.agentId} size="tiny" />
            : <Avatar contact={friendPersonPortrait(!browser && mine ? "self" : message.from, message.name)} size="tiny" />;
          const author = message.name + (message.agentId ? " · Agent" : "") + (server ? " · " + server : "");
          const sender = openSender
            ? <button type="button" className="web-peer-message-contact" data-testid="friends-group-avatar-contact" aria-haspopup="dialog"
                aria-label={t("friends.chat.viewFriendCardOf", { name: author })} onClick={openSender}>{senderPortrait}</button>
            : senderPortrait;
          const original = message.replyTo ? byMessageId.get(message.replyTo) : undefined;
          const quote = message.replyTo && <FriendReplyQuote target={original} author={original?.name}
            targetId={activeContext ? undefined : message.replyTo} onJump={id => activeContext ? jumpToFriendMessage(timeline.current, id) : history.locateQuote(id, message.id)} />;
          const display = friendMessageDisplay(message);
          const files = friendMediaParts(message);
          const emoji = !files.length && !message.replyTo && standaloneEmoji(display);
          const body = <>
            {files.length > 0 && <FriendMediaCards files={files} verifyAccess={verifyMediaAccess} local={mine ? sentMedia.forMessage(message.id) : undefined}
              actorCode={profile.code} messageId={message.id} target={fileTarget} />}
            {display && <span dir="auto" data-friend-message-body className={emoji ? "chat-emoji" : undefined}>
              <ChatWebLink text={display}>{display}</ChatWebLink>
            </span>}
            {message.jobState && message.jobState !== "finished" && <small data-friend-message-body={message.text ? undefined : true}>{({ queued: t("friends.chat.jobQueued"), running: t("friends.chat.jobRunning"), failed: t("friends.chat.jobFailed") })[message.jobState]}</small>}
          </>;
          const reply = <>{!activeContext && messageReplies && <FriendReplyButton disabled={busy} onReply={() => {
            setReplyTarget(message);
            composerInput.current?.focus();
          }} />}{display && <CopyMessageButton messageId={message.id} text={display} onError={setError} />}</>;
          const pin = !activeContext && view.canManageMessagePins && <ChatPinButton pinned={pinIds.has(message.id)} disabled={busy}
            onClick={() => changePin(message.id, !pinIds.has(message.id))} />;
          const webLayout = (picker?: ReactNode, details?: ReactNode) => <WebFriendMessage body={body}
            sentAt={message.createdAt} quote={quote} mine={mine} connected={connected} continues={!joinBoundaries.has(message.id) && (next ? webMessagesInSequence(next, message) :
              Boolean(!activeContext && pendingLayout[0]?.connected))} author={!mine && !connected ? author : undefined}
            authorAction={!mine && !connected ? openSender : undefined}
            avatar={!connected ? sender : undefined} group testId="friends-group-message" messageId={message.id} agentId={message.agentId}
            controls={reply || picker || pin ? <>{reply}{picker}{pin}</> : undefined} details={details} />;
          const reactions = !activeContext && messageReactions && <FriendMessageReactions message={message} profile={profile} name={code => agentOwners.get(code) || t("friends.chat.groupMember")}
            layout={webLayout} submit={async (emoji, clientId) => {
              await friendAction("group-react", { groupId, actorCode: profile.code, messageId: message.id, emoji, clientId });
              history.react(message.id, emoji);
              await refresh();
            }} />;
          const notices = !activeContext && view.joins?.filter(item => item.afterId === message.id).map(item => joinNotice(item));
          const day = new Date(message.createdAt);
          return <Fragment key={message.id}>
            {startsPeerMessageDay(day, new Date(previous?.createdAt ?? NaN)) && <WebFriendDate value={day} />}
            {reactions || webLayout()}{notices}
          </Fragment>;
        }) : !view.joins?.length && !outgoing.length && <p className="friends-muted">{t("friends.chat.noMessages")}</p>}
        {!activeContext && pendingLayout.map(({ item, startsDay, ...layout }) => <FriendPendingMessage key={item.clientId} send={item} sending={outbox.transfer?.id === item.clientId} progress={outbox.transfer?.id === item.clientId ? outbox.transfer.progress : undefined}
          timeline={{
            group: true,
            ...layout,
            avatar: <Avatar contact={friendPersonPortrait(browser ? profile.code : "self", profile.name)} size="tiny" />,
          }}
          startsDay={startsDay}
          replyAuthor={item.replyTo ? byMessageId.get(item.replyTo)?.name : undefined}
          reply={item.replyTo ? byMessageId.get(item.replyTo) : undefined} jump={id => jumpToFriendMessage(timeline.current, id)}
          retry={item === head && !item.mediaExpired ? () => void transmit(item) : undefined}
          failure={sendFailure?.clientId === item.clientId ? sendFailure : item.lastError ? { clientId: item.clientId, message: item.lastError } : undefined}
          recoverMedia={item.mediaExpired ? () => {
            const quote = item.replyTo ? byMessageId.get(item.replyTo) : undefined;
            if (draft.trim() || draftSync.replyTo || fileDraft.files.length || Boolean(target) || item.replyTo && !quote) {
              setError(t("friends.chat.draftConflict"));
              return;
            }
            if (!removePending(item.clientId)) return;
            abandonFriendMedia(profile.code, item.media);
            edit(item.text, { replyTo: quote?.id, targetAgentId: item.target ?? "" });
            setError(t("friends.chat.draftRestored"));
          } : undefined}
          discard={() => {
            if (!removePending(item.clientId)) return;
            abandonFriendMedia(profile.code, item.media);
            setError("");
          }} />)}
  </MessageActions>;
  const paste = useComposerPaste(composerInput, draft, setDraft);
  const draftConflict = <AccountDraftConflict draft={draftSync} describe={value => {
    const agent = verified && targets.find(item => item.id === value.targetAgentId);
    const quote = verified && value.replyTo ? byMessageId.get(value.replyTo) : undefined;
    return [value.targetAgentId ? agent ? `@${agent.name} · ${agentOwners.get(agent.owner) ?? agent.owner}`
      : t("friends.chat.targetUnavailable") : t("friends.chat.allMembers"),
      value.replyTo && (quote ? t("friendmedia.draft.quote", { text: quote.text.slice(0, 100) })
        : t("friendmedia.draft.missingReply"))].filter(Boolean).join(" · ");
  }} />;
  const attachments = <FriendMediaDraftList draft={fileDraft} />;
  const feedback = view && showRoom && <>
        {linkedAgent ? <small>{t("friends.chat.linkedAgentHint", { title: view.room.title })}</small>
          : selectedTarget && <small role="status" data-testid="friends-group-audience">
            {t("friendmedia.draft.groupAudience", { name: selectedTarget.name })}</small>}
        {targetUnavailable && <small role="status">{t("friendmedia.draft.reselect")}</small>}
        {replyTarget && <FriendReplyPreview target={replyTarget} disabled={busy} onCancel={() => {
          setReplyTarget(null);
          composerInput.current?.focus();
        }} />}
        {draftSync.replyTo && !replyTarget && <MissingDraftReply remove={() => setReplyTarget(null)}
          find={verified && !activeContext && history.hasMore && !history.loading ? () => void history.locateQuote(draftSync.replyTo!) : undefined} />}
        {replyTarget && replyUnavailable && <small role="status">{t("friends.chat.replyUnavailable")}</small>}
        {blankDraft && <small role="status">{t("friends.chat.blankDraft")}</small>}
        {paste.dropped > 0 && <small role="status" data-testid="friends-group-paste-notice">{composerPasteNotice(paste.dropped, paste.limit)}</small>}
        {controlDraft && <small role="status" data-testid="friends-group-control-notice">{controlCharactersNotice()}
          <button type="button" className="friends-text" data-testid="friends-group-control-cleanup" onClick={() => {
            setDraft(stripControlCharacters(draft));
            composerInput.current?.focus();
          }}>{t("friends.chat.cleanControl")}</button></small>}
  </>;
  const form = view && showRoom && <form className="friends-field" onSubmit={send}>
        {!webThread && <>{feedback}{attachments}</>}
        <ForwardDraft destination={"group/" + groupId} draft={draft} change={value => edit(value, { targetAgentId: "" })} locked={!!draftSync.replyTo || !!target} limit={4000} />
        <ChatComposer onFiles={messageReceiptVersion === 1 && friendMediaVersion === 1 ? fileDraft.select : undefined} tools={<>
          {messageReceiptVersion === 1 && friendMediaVersion === 1 && <FriendMediaPicker draft={fileDraft} />}
          {(targets.length > 0 || targetUnavailable) && <label className="friends-composer-target">
            <AtSign size={16} aria-hidden="true" />
            <select aria-label={t("friends.chat.sendTo")} value={target} onChange={e => setTarget(e.target.value)} data-testid="friends-group-target">
              <option value="">{t("friends.chat.allMembers")}</option>
              {targetUnavailable && <option value={target} disabled>{t("friends.chat.targetUnavailable")}</option>}
              {targets.map(agent => <option key={agent.id} value={agent.id}>@{agent.name} · {agentOwners.get(agent.owner)}</option>)}
            </select>
          </label>}
          <ComposerEmojiButton input={composerInput} onChange={setDraft} />
        </>} send={<ChatSendButton testId="friends-group-send" sending={sending} disabled={draftSync.changedOnAnotherDevice || busy || targetUnavailable || replyUnavailable || blankDraft || controlDraft || (!draft.trim() && !fileDraft.files.length)} />}>
          <textarea ref={composerInput} aria-label={t("friends.chat.composerLabel")} onKeyDown={submitComposerOnEnter} data-testid="friends-group-input"
            placeholder={t("friends.chat.composerPlaceholder")} value={draft} maxLength={4000} rows={1} onChange={e => setDraft(e.target.value)} onPaste={paste.onPaste} />
        </ChatComposer>
      </form>;

  const searchHistory = showRoom && <ChatHistory key={outboxScope} title={view.room.title} timeline={timeline}
    paging={activeContext ? undefined : history} limited={Boolean(activeContext)}
    rows={() => visibleMessages.map(message => ({ id: message.id, text: friendMessageDisplay(message), at: message.createdAt,
      name: message.from === profile.code && !message.agentId ? t("timeline.sender.you") : message.name,
      portrait: message.agentId ? { kind: "agent", id: message.agentId, name: message.name, color: "teal" } : friendPersonPortrait(!browser && message.from === profile.code ? "self" : message.from, message.name),
      files: friendMediaParts(message) }))} />;
  return <section ref={roomPanel} className={webThread ? "web-peer-chat" : "friends-chat group-compact"} data-testid="friends-group-chat">
    <WebFriendHeader onOpenGroup={members ? () => { rosterButton.current?.focus(); rosterButton.current?.click(); } : undefined}
      name={showRoom ? view?.room.title : t("friends.chat.groupChat")} avatar={avatar}
      detail={showRoom ? `${groupHint ? `#${groupHint} · ` : ""}${t("friends.chat.memberCount", { count: view?.people.length ?? 0 })}` : undefined} backId="friends-group-back" busy={busy} onBack={back} headerAction={<>{searchHistory}{members}</>} />
    <FriendsSyncStatus readFailure={readFailure} retryRead={refresh} />
    {showRoom && !activeContext && <QuoteNavigation {...history} />}
    {showRoom && pins && <ChatPins scope={outboxScope} testId="friends-group-pins"
      entries={pins.map(pin => ({ id: pin.id, label: pin.text || t("friends.chat.pinFallback"), detail: pin.name }))}
      onOpen={id => { void openPin(id); }}
      onRemove={view?.canManageMessagePins ? id => changePin(id, false) : undefined} />}
    {linkedAgent && <SharedAgentIdentity name={linkedAgent.name} owner={agentOwners.get(linkedAgent.owner)} portrait={<SyncedAgentAvatar name={linkedAgent.name} appearance={linkedAgent.appearance} actorCode={profile.code} groupId={groupId} agentId={linkedAgent.id} size="large" />} />}
    {error && <p className="friends-error" role="alert" data-testid="friends-group-error">{error}</p>}
    {requestedAgent && !showRoom && <div data-testid="friends-shared-agent-status">
      {!error && !readFailure && view && <p className="friends-muted" role="status">{t("friends.chat.shareUnavailable")}</p>}
      {(view || error || Boolean(readFailure)) && onSwitchAccount && <button type="button" className="friends-text" data-testid="friends-share-switch-account" onClick={onSwitchAccount}>{t("friends.chat.switchAccount")}</button>}
    </div>}
    {view && showRoom && <>

      {!webThread && activeContext && <button className="friends-text" type="button" data-testid="friends-group-pins-latest"
        onClick={closeContext}>{t("friends.chat.backToLatest")}</button>}
      {webThread ? <WebFriendTimeline label={t("friends.chat.timelineLabel")} list={timeline} follow={follow} onLatest={activeContext ? closeContext : undefined}>{timelineContent}</WebFriendTimeline>
        : <div role="log" aria-label={t("friends.chat.timelineLabel")} className={`friends-messages${linkedAgent && !messages.length ? " friends-share-empty-chat" : ""}`}
            ref={timeline} onLoadCapture={() => { if (timeline.current && follow.current) timeline.current.scrollTop = timeline.current.scrollHeight; }} onScroll={event => {
              const list = event.currentTarget;
              follow.current = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
            }}>{timelineContent}</div>}
      {webThread ? <WebFriendFooter feedback={<>{draftConflict}{feedback}{attachments}</>}>{form}</WebFriendFooter>
        : <>{draftConflict}{form}</>}
    </>}
  </section>;
}
