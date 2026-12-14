import { ChatHistory } from "./ChatHistory";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { activeLocale, intlTag, t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { ArrowDown, ArrowDownToLine, ArrowUpRight, ChevronRight, MessageCircle, ShieldCheck } from "lucide-react";
import { ComposerEmojiButton, submitComposerOnEnter } from "./ComposerEmojiButton";
import { composerPasteNotice } from "./composer-emoji";
import { useComposerPaste } from "./composer-paste";
import { controlCharactersNotice, hasControlCharacters, stripControlCharacters } from "./composer-text";
import { ChatComposer } from "./ChatComposer";
import { ChatBubble, ChatSendButton } from "./ChatMessage";
import { readChatSend, saveChatSend } from "./chat-outbox";
import { AgentShareMessages } from "./AgentShareMessages";
import { Modal } from "./ConversationPanels";
import { Avatar } from "./ContactAvatar";
import { SharedAgentProfile, sharedAgentPortrait, type SharedAgentCard } from "./SharedAgentProfile";
import { api, key, RequestError } from "./api";
import { desktopFriendShareUrl, friendShareUrl, readFriendShareHash, type AgentCardShareTarget } from "./friend-share-links";
import { friendError } from "./friend-api";
import type { AgentCardConversation as CardConversation } from "./received-agent-resume";
import type { FriendsProvider } from "./friends-provider";
import { FriendsSignIn } from "./FriendsSignIn";
import { useVisibleAgentRead } from "./use-visible-agent-read";
import { takeSharedConversationOpen } from "./shared-conversation-read";
import "./styles.css";
import "./messenger.css";
import "./messenger-navigation.css";
import { AgentShareGuideContent, shareMotionAttributes } from "./AgentShareOnboarding";
import "./agent-share-card.css";

type CardPreview = {
  card: SharedAgentCard;
  eligible: boolean;
  authRequired: boolean;
  canResume: boolean;
  declined?: boolean;
  signedIn: boolean;
  authAvailable: boolean;
  authProviders?: FriendsProvider[];
  macDownloadUrl?: string;
};
type DraftAttempt = { conversationId: string; text: string; clientId: string; abandoned?: true };
const cardSendScope = (conversationId: string) => JSON.stringify(["agent-card", conversationId]);
const releaseUrl = "https://github.com/getyak/pile-in/releases";
const errorCode = (error: unknown) => error instanceof RequestError ? error.code : "";
const accessErrors = ["card_conversation_required", "card_login_required", "card_recipient_mismatch"];
const cardAction = <T,>(action: string, fields: Record<string, unknown>, signal?: AbortSignal) =>
  api<T>("/friends", { action, ...fields }, "POST", signal);
const statusText = (view: CardConversation) => {
  if (view.shareExpired) return t("card.status.shareExpired");
  if (view.access === "pending") return t("card.status.pending");
  if (view.access === "denied") return t("card.status.denied");
  if (view.messages.at(-1)?.status === "running") return t("card.status.running");
  if (view.messages.at(-1)?.status === "queued") return t("card.status.queued");
  if (view.messages.at(-1)?.status === "withdrawn" && view.access === "unrequested") return t("card.status.withdrawn");
  if (view.messages.at(-1)?.status === "failed") return t("card.status.failed");
  if (view.access === "unrequested") return view.messages.length
    ? t("card.status.expiredWithMessages")
    : t("card.status.expiredEmpty");
  return "";
};

export function AgentShareCard({ target }: { target: AgentCardShareTarget }) {
  useI18n();
  const { token, handoff } = target;
  const [preview, setPreview] = useState<CardPreview | null>(null);
  const [view, setView] = useState<CardConversation | null>(null);
  const [nickname, setNickname] = useState("");
  const [draft, setDraft] = useState("");
  const draftConversation = useRef<string | null>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const [problem, setProblem] = useState("");
  const [syncProblem, setSyncProblem] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [desktopLink, setDesktopLink] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [copyNotice, setCopyNotice] = useState("");
  const [newMessages, setNewMessages] = useState(false);
  const nearBottom = useRef(true);
  const requestVersion = useRef(0);
  const action = useRef(false);
  const pending = useRef<DraftAttempt>(null);
  const [outgoing, setOutgoing] = useState<DraftAttempt | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const requests = useRef<AbortController | null>(null);
  const redeeming = useRef<{ handoff: string; result: Promise<CardConversation> } | null>(null);
  const clearedOpen = useRef<string | undefined>(undefined);
  const appWindow = navigator.userAgent.includes("AgentRoomCardWindow/");
  const mac = !appWindow && /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints < 2;
  const confirmedConversation = view?.readSequence === undefined ? undefined : view.conversation.id;
  useEffect(() => {
    if (!confirmedConversation || clearedOpen.current === confirmedConversation) return;
    clearedOpen.current = confirmedConversation;
    const version = target.openReadVersion ?? takeSharedConversationOpen(confirmedConversation);
    if (version) void cardAction("card-open-read", { token, conversationId: confirmedConversation, version }).catch(() => {});
  }, [confirmedConversation, target.openReadVersion, token]);

  const editDraft = useCallback((text: string) => {
    setDraft(text);
  }, []);
  const paste = useComposerPaste(composerInput, draft, editDraft);
  const controlDraft = hasControlCharacters(draft);

  const clearDraft = useCallback(() => {
    pending.current = null;
    setOutgoing(null);
    editDraft("");
  }, [editDraft]);

  const replaceView = useCallback((next: CardConversation | null) => {
    const conversationId = next?.conversation.id ?? null;
    if (draftConversation.current !== conversationId || next?.access === "denied") {
      clearDraft();
      if (conversationId && next?.access !== "denied" && !next?.shareExpired) {
        const stored = readChatSend(cardSendScope(conversationId));
        if (stored) {
          pending.current = { conversationId, clientId: stored.clientId, text: stored.text,
            ...(stored.abandoned === true ? { abandoned: true as const } : {}) };
          setOutgoing(pending.current);
        }
      }
    }
    if (conversationId && (next?.access === "denied" || next?.shareExpired)) {
      saveChatSend(cardSendScope(conversationId), undefined);
    }
    draftConversation.current = conversationId;
    setView(next);
  }, [clearDraft]);

  const clearHandoff = useCallback(() => {
    const current = readFriendShareHash(location.hash);
    if (current?.kind !== "card" || current.token !== token || current.handoff !== handoff) return false;
    const cleanTarget = { kind: "card", token } as const;
    history.replaceState(history.state, "", friendShareUrl(location.origin, cleanTarget));
    return true;
  }, [token, handoff]);

  const handleFailure = useCallback((error: unknown) => {
    const code = errorCode(error);
    if (code === "card_share_expired") {
      if (draftConversation.current) saveChatSend(cardSendScope(draftConversation.current), undefined);
      clearDraft();
      setView(current => current && { ...current, access: "denied", shareExpired: true, busy: false });
      return;
    }
    if (code === "card_unavailable" || code === "card_conversation_changed") { setUnavailable(true); replaceView(null); setPreview(null); }
    if (accessErrors.includes(code)) { replaceView(null); setPreview(null); setProfileOpen(false); }
    setProblem(friendError(error));
  }, [clearDraft, replaceView]);

  useEffect(() => {
    const controller = new AbortController();
    requests.current = controller;
    const { signal } = controller;
    const open = async () => {
      try {
        const next = await cardAction<CardPreview>("card-preview", { token }, signal).catch(error => {
          // A handoff can verify the original conversation even after the link stops accepting guests.
          if (handoff && errorCode(error) === "card_unavailable") return null;
          throw error;
        });
        const current = readFriendShareHash(location.hash);
        if (signal.aborted || current?.kind !== "card" || current.token !== token || current.handoff && current.handoff !== handoff) return;
        if (handoff && current.handoff === handoff) {
          // StrictMode also re-runs this effect. Redeem the one-time code only once.
          if (redeeming.current?.handoff !== handoff) {
            redeeming.current = { handoff, result: cardAction<CardConversation>("card-open", { token, handoff }, signal) };
          }
          try {
            const conversation = await redeeming.current.result;
            if (!signal.aborted && clearHandoff()) {
              const authorized = await cardAction<CardPreview>("card-preview", { token }, signal);
              if (!signal.aborted) {
                setPreview(authorized);
                if (authorized.eligible && authorized.canResume) replaceView(conversation);
              }
            }
          } catch (error) {
            if (signal.aborted) return;
            redeeming.current = null;
            if (errorCode(error) !== "card_handoff_invalid") throw error;
            // An existing cookie may belong to a different visitor on this card.
            setUnavailable(true);
            setProblem(t("card.error.handoffInvalid"));
          }
        } else if (next?.canResume) {
          const conversation = await cardAction<CardConversation>("card-open", { token }, signal);
          if (!signal.aborted) { setPreview(next); replaceView(conversation); }
        } else setPreview(next);
      } catch (error) { if (!signal.aborted) handleFailure(error); }
    };
    void open();
    return () => controller.abort();
  }, [token, handoff, retry, clearHandoff, handleFailure, replaceView]);

  const conversationId = view?.conversation.id;
  const acknowledgedRead = useRef<{ conversationId: string; sequence: number }>(undefined);
  const observe = useCallback(async (id: string, sequence: number) => {
    if (acknowledgedRead.current?.conversationId === id && acknowledgedRead.current.sequence >= sequence) return true;
    try {
      await cardAction("card-observe-read", { token, conversationId: id, sequence }, requests.current?.signal);
      acknowledgedRead.current = { conversationId: id, sequence };
      return true;
    } catch { return false; }
  }, [token]);
  const reply = view?.messages.findLast(message => message.role === "agent" && message.readSequence !== undefined);
  const readSequence = reply?.readSequence;
  useVisibleAgentRead(!profileOpen && conversationId && reply && readSequence !== undefined && readSequence > (view?.readBaseline ?? 0)
    ? { id: reply.id, key: conversationId, sequence: readSequence } : undefined, list, observe);
  useEffect(() => {
    if (!conversationId) return;
    let disposed = false;
    let timer: number;
    const refresh = async () => {
      const version = requestVersion.current;
      try {
        if (document.visibilityState === "visible" && !action.current) {
          const next = await cardAction<CardConversation>("card-view", { token, conversationId }, requests.current?.signal);
          if (!disposed && !action.current && version === requestVersion.current) {
            replaceView(next);
            setSyncProblem("");
          }
        }
      } catch (error) {
        if (!disposed && version === requestVersion.current) {
          const code = errorCode(error);
          if (code === "card_unavailable" || code === "card_conversation_changed") handleFailure(error);
          else if (accessErrors.includes(code)) {
            handleFailure(error);
            setPreview(null);
            setRetry(count => count + 1);
          }
          else setSyncProblem(t("card.error.syncRetry"));
        }
      } finally {
        if (!disposed) timer = window.setTimeout(() => void refresh(), 3000);
      }
    };
    timer = window.setTimeout(() => void refresh(), 3000);
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [token, conversationId, handleFailure, replaceView]);

  useEffect(() => {
    const name = preview?.card.name;
    if (!name) return;
    const previous = document.title;
    document.title = `${name} · Pile In`;
    return () => { document.title = previous; };
  }, [preview?.card.name]);

  const scrollToLatest = () => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
    nearBottom.current = true;
    setNewMessages(false);
  };
  useEffect(() => {
    nearBottom.current = true;
    setNewMessages(false);
    setProfileOpen(false);
  }, [conversationId]);
  useEffect(() => {
    if (!list.current) return;
    if (nearBottom.current) list.current.scrollTop = list.current.scrollHeight;
    else setNewMessages(true);
  }, [outgoing?.clientId, view?.messages.at(-1)?.id]);

  const run = async (work: (signal: AbortSignal) => Promise<void>) => {
    const signal = requests.current?.signal;
    if (action.current || !signal || signal.aborted) return;
    action.current = true;
    requestVersion.current++;
    setProblem("");
    setBusy(true);
    try { await work(signal); }
    catch (error) { if (!signal.aborted) handleFailure(error); }
    finally { if (!signal.aborted) setBusy(false); action.current = false; }
  };

  const open = () => run(async signal => {
    const next = await cardAction<CardConversation>("card-open", { token, ...(nickname.trim() && { nickname: nickname.trim() }) }, signal);
    if (!signal.aborted) replaceView(next);
  });

  const afterSignIn = () => void run(async signal => {
    const next = await cardAction<CardPreview>("card-preview", { token }, signal);
    if (signal.aborted) return;
    setPreview(next);
    if (!next.eligible) return;
    const conversation = await cardAction<CardConversation>("card-open", { token }, signal);
    if (!signal.aborted) replaceView(conversation);
  });

  const switchAccount = () => void run(async signal => {
    await cardAction("auth-logout", {}, signal);
    setPreview(await cardAction<CardPreview>("card-preview", { token }, signal));
  });

  const transmit = (attempt: DraftAttempt) => {
    if (!view || action.current || view.access === "pending" || view.access === "denied" ||
        attempt !== pending.current || attempt.conversationId !== view.conversation.id) return;
    void run(async signal => {
      const { conversationId, text, clientId } = attempt;
      const next = await cardAction<CardConversation>("card-send", { token, conversationId, text, clientId }, signal);
      if (signal.aborted || pending.current !== attempt) return;
      if (next.conversation.id !== conversationId) throw new RequestError(t("card.error.conversationChanged"), "card_conversation_changed", 409);
      saveChatSend(cardSendScope(conversationId), undefined);
      setCopyNotice("");
      replaceView(next);
      pending.current = null;
      setOutgoing(null);
    });
  };

  const send = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !view || action.current || (pending.current && !pending.current.abandoned) || view.busy ||
        view.access === "pending" || view.access === "denied" || controlDraft) return;
    // An abandoned send keeps its client id, so retyping the same text cannot run the request twice.
    const reused = pending.current?.abandoned && pending.current.conversationId === view.conversation.id && pending.current.text === text
      ? pending.current : null;
    const attempt = reused ?? { conversationId: view.conversation.id, text, clientId: key() };
    if (!saveChatSend(cardSendScope(attempt.conversationId), { text, clientId: attempt.clientId, createdAt: new Date().toISOString() })) {
      setProblem(t("friends.group.draftSaveFailed"));
      return;
    }
    pending.current = attempt;
    nearBottom.current = true;
    setNewMessages(false);
    setOutgoing(attempt);
    editDraft("");
    transmit(attempt);
  };

  const withdraw = () => {
    if (!view?.pendingRequestId || view.access !== "pending") return;
    const fields = { token, conversationId: view.conversation.id, requestId: view.pendingRequestId };
    void run(async signal => {
      try {
        const next = await cardAction<CardConversation>("card-withdraw", fields, signal);
        if (!signal.aborted) replaceView(next);
      } catch (error) {
        if (errorCode(error) !== "card_request_changed") throw error;
        const next = await cardAction<CardConversation>("card-view", { token, conversationId: fields.conversationId }, signal);
        if (!signal.aborted) {
          replaceView(next);
          setProblem(friendError(error));
        }
      }
    });
  };

  const openDesktop = () => void run(async signal => {
    setDesktopLink(null);
    let conversation = view;
    if (!conversation && preview?.card.audience !== "public" && preview?.eligible) {
      conversation = await cardAction<CardConversation>("card-open", { token }, signal);
      if (signal.aborted) return;
      replaceView(conversation);
    }
    const continuation = conversation
      ? await cardAction<{ handoff: string }>("card-handoff", { token, conversationId: conversation.conversation.id }, signal)
      : null;
    signal.throwIfAborted();
    const url = desktopFriendShareUrl(location.origin, { kind: "card", token, ...continuation });
    setDesktopLink(url);
    location.href = url;
  });

  if (!preview) return <section className="friends-panel agent-share-card" data-testid="agent-share-card">
    <h1>{t("card.title.card")}</h1>
    {problem ? <>
      <p role="alert" className="friends-error" data-testid="agent-share-error">{problem}</p>
      {!unavailable && <button type="button" className="friends-button" onClick={() => { setProblem(""); setRetry(count => count + 1); }}>{t("card.action.reload")}</button>}
    </> : <p className="friends-muted" role="status">{t("card.status.opening")}</p>}
  </section>;

  const { card } = preview;
  const publicCard = card.audience === "public";
  const locked = view?.access === "pending" || view?.access === "denied";
  const status = view ? syncProblem || statusText(view) : "";
  const desktopActions = !appWindow && <>
    {mac && <button type="button" className="friends-text" disabled={busy} data-testid="agent-share-open-mac" onClick={openDesktop}><ArrowUpRight size={15} aria-hidden="true" /><span>{t("card.action.openInApp")}</span></button>}
    {mac && desktopLink && <a href={desktopLink} className="friends-text" data-testid="agent-share-retry-mac"><ArrowUpRight size={15} aria-hidden="true" /><span>{t("card.action.reopenApp")}</span></a>}
    <a href={preview.macDownloadUrl || releaseUrl} target="_blank" rel="noopener noreferrer" className="friends-text" data-testid="agent-share-download"><ArrowDownToLine size={15} aria-hidden="true" /><span>{t("social.entry.downloadMac")}</span></a>
  </>;
  const portrait = sharedAgentPortrait(card);
  const avatar = <Avatar contact={portrait} />;

  if (view) return <section className="im-app agent-share-shell" data-testid="agent-share-card">
    <aside className="im-list-panel agent-share-inbox" data-testid="agent-share-inbox" aria-label={t("card.inbox.label")}>
      <div className="agent-share-inbox-title"><MessageCircle size={17} aria-hidden="true" />Pile In</div>
      <div className="im-chat-row selected" aria-current="true">
        {avatar}
        <span className="im-row-copy"><strong>{card.name}</strong><small>{view.access === "pending" ? t("card.inbox.waitingApproval") : t("card.shared.by", { owner: card.ownerName })}</small></span>
      </div>
    </aside>
    <section className="im-main agent-share-chat" aria-label={t("card.chat.label", { name: card.name })} data-testid="agent-share-conversation" data-access={view.access}>
      <header className="im-header im-conversation-header">
        <button type="button" className="im-chat-identity" onClick={() => setProfileOpen(true)} data-testid="agent-share-profile-open" aria-label={t("card.chat.profileLabel", { name: card.name })}>
          {avatar}
          <span><strong data-testid="agent-share-name">{card.name}<ChevronRight size={13} aria-hidden="true" /></strong><small>{t("card.shared.by", { owner: card.ownerName })}</small></span>
        </button>
        {!appWindow && <div className="friends-panel agent-share-header-actions">{desktopActions}</div>}
        <ChatHistory title={card.name} timeline={list} rows={() => view.messages.filter(message => message.status !== "withdrawn")
          .map(message => ({ id: message.id, text: message.text, at: message.createdAt,
            name: message.role === "agent" ? card.name : t("timeline.sender.you") }))} />
      </header>
      {problem && <p role="alert" className="im-error-banner" data-testid="agent-share-error">{problem}</p>}
      <div className="im-timeline" role="log" aria-label={t("card.chat.messagesLabel")} data-testid="agent-share-timeline" ref={list} onScroll={event => {
        const node = event.currentTarget;
        nearBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 100;
        if (nearBottom.current) setNewMessages(false);
      }}>
        <AgentShareMessages card={card} messages={view.messages} onProfile={() => setProfileOpen(true)}
          onError={setProblem} onCopied={() => setCopyNotice(t("card.notice.copied"))} />
        {outgoing?.abandoned && <ChatBubble incoming={false} label={t("card.pending.abandonedLabel")} testId="agent-share-abandoned-message">
          <p className="im-pending-chat-text">{outgoing.text}</p>
          <p className="im-message-notice" role="status">{t("card.pending.abandonedNotice")}</p>
        </ChatBubble>}
        {outgoing?.abandoned && <p className="im-message-notice" role="status" data-testid="agent-share-abandoned-note">
          {t("card.pending.abandonedNote")}</p>}
        {outgoing?.abandoned && draft.trim() && draft.trim() !== outgoing.text && <p className="im-message-notice" role="status" data-testid="agent-share-abandoned-changed">
          {t("card.pending.abandonedChanged")}</p>}
        {outgoing && !outgoing.abandoned && <ChatBubble incoming={false} label={t("card.pending.label")} testId="agent-share-pending-message">
          <p className="im-pending-chat-text">{outgoing.text}</p>
          {!busy && <p className="im-message-notice" role="status">{t("card.pending.unconfirmed")}</p>}
          {!busy && !locked && <>
            <button className="im-text-button" type="button" data-testid="agent-share-pending-retry" onClick={() => transmit(outgoing)}>{t("card.pending.retry")}</button>
            <button className="im-text-button" type="button" data-testid="agent-share-pending-discard" onClick={() => {
              const scope = cardSendScope(outgoing.conversationId);
              const createdAt = readChatSend(scope)?.createdAt ?? new Date().toISOString();
              // The Agent may already have received this message, so its client id stays stored for an identical retry.
              if (saveChatSend(scope, { text: outgoing.text, clientId: outgoing.clientId, createdAt, abandoned: true })) {
                pending.current = { ...outgoing, abandoned: true };
                setOutgoing({ ...outgoing, abandoned: true });
              }
            }}>{t("card.pending.discard")}</button>
          </>}
        </ChatBubble>}
        {!outgoing && !view.messages.length && <div className="im-conversation-start"
          {...shareMotionAttributes(locked || view.shareExpired ? undefined : card.onboarding?.motion)}>
          {avatar}<h2 data-testid="agent-share-empty-title">{view.shareExpired ? t("card.empty.noHistory") : t("card.empty.startChat", { name: card.name })}</h2>
          {!view.shareExpired && card.description && <p data-testid="agent-share-description">{card.description}</p>}
          {!view.shareExpired && !locked && <AgentShareGuideContent guide={card.onboarding}
            disabled={busy || view.busy || draft.length > 0} onPick={text => {
              if (action.current || pending.current || draft.length > 0) return;
              editDraft(text);
              composerInput.current?.focus();
            }} />}
        </div>}
      </div>
      {newMessages && <button type="button" className="im-new-messages" onClick={scrollToLatest}><ArrowDown size={16} />{t("card.action.backToLatest")}</button>}
      <span role="status" className="agent-share-copy-notice">{copyNotice}</span>
      {status && <div className="agent-share-status">
        <span role="status" data-testid="agent-share-status">
          {locked && <ShieldCheck size={17} aria-hidden="true" />}{status}
        </span>
        {view.access === "pending" && view.pendingRequestId && <button type="button" className="text-button"
          disabled={busy} onClick={withdraw} data-testid="agent-share-withdraw-request">{t("card.action.withdrawRequest")}</button>}
      </div>}
      {!locked && paste.dropped > 0 && <p className="friends-muted" role="status" data-testid="agent-share-paste-notice">{composerPasteNotice(paste.dropped, paste.limit)}</p>}
      {!locked && controlDraft && <p className="friends-muted" role="status" data-testid="agent-share-control-notice">{controlCharactersNotice()}
        <button type="button" className="text-button" data-testid="agent-share-control-cleanup" onClick={() => {
          editDraft(stripControlCharacters(draft));
          composerInput.current?.focus();
        }}>{t("friends.chat.cleanControl")}</button></p>}
      {!locked && <form className="im-composer-area" onSubmit={send}>
        <ChatComposer tools={<ComposerEmojiButton input={composerInput} onChange={editDraft} disabled={view.busy} />}
          send={<ChatSendButton testId="agent-share-send" disabled={busy || Boolean(outgoing && !outgoing.abandoned) || view.busy || !draft.trim() || controlDraft} sending={busy} />}>
          <textarea ref={composerInput} aria-label={t("card.composer.label", { name: card.name })} data-testid="agent-share-message-input" placeholder={t("friends.chat.composerPlaceholder")} rows={1} maxLength={4000}
            value={draft} onChange={event => editDraft(event.target.value)} onPaste={paste.onPaste} onKeyDown={submitComposerOnEnter} />
        </ChatComposer>
      </form>}
    </section>
    {profileOpen && <Modal title={t("card.title.card")} className="im-dialog agent-shared-profile-dialog" onClose={() => setProfileOpen(false)}>
      <SharedAgentProfile card={card} />
    </Modal>}
  </section>;

  return <section className="friends-panel agent-share-card" data-testid="agent-share-card" {...shareMotionAttributes(card.onboarding?.motion)}>
    <SharedAgentProfile card={card} landing />
    {card.expiresAt && <p className="friends-muted">{t("card.landing.validUntil", { date: new Date(card.expiresAt).toLocaleString(intlTag(activeLocale()), { dateStyle: "medium", timeStyle: "short" }) })}</p>}
    {problem && <p role="alert" className="friends-error" data-testid="agent-share-error">{problem}</p>}

    {preview.declined ? <p className="friends-muted" role="status">{t("card.landing.declined")}</p> :
      publicCard || preview.eligible ? <form className="agent-share-start" onSubmit={event => { event.preventDefault(); void open(); }}>
      {publicCard && <>
        <p className="friends-muted">{t("card.landing.publicHint")}</p>
        <label className="friends-field">{t("card.landing.nickname")}<input maxLength={48} autoComplete="nickname" data-testid="agent-share-nickname"
          value={nickname} onChange={event => setNickname(event.target.value)} /></label>
      </>}
      {card.requiresApproval && <p className="friends-muted">{t("card.landing.approvalHint")}</p>}
      <button type="submit" className="friends-button primary share-onboarding-cue" disabled={busy} data-testid="agent-share-start"><MessageCircle size={17} aria-hidden="true" />{t("card.landing.start")}</button>
    </form> : preview.signedIn ? <div className="agent-share-start">
      <p className="friends-muted" role="status">{t("card.landing.notInvited")}</p>
      <button type="button" className="friends-button" disabled={busy} data-testid="agent-share-switch-account" onClick={switchAccount}>{t("card.landing.switchAccount")}</button>
    </div> : <>
      <p className="friends-muted">{t("card.landing.signInHint")}</p>
      <FriendsSignIn available={preview.authAvailable} providers={preview.authProviders} onSignedIn={afterSignIn} />
    </>}

    {!appWindow && <footer className="agent-share-footer">{desktopActions}</footer>}
  </section>;
}
