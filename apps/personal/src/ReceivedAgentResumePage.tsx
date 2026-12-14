import { ChatHistory } from "./ChatHistory";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { AgentShareMessages } from "./AgentShareMessages";
import { Modal } from "./ConversationPanels";
import { Avatar } from "./ContactAvatar";
import { FriendsAccountProvider, useFriendsAccount } from "./FriendsAccount";
import { SharedAgentProfile, sharedAgentPortrait } from "./SharedAgentProfile";
import { api, RequestError } from "./api";
import { subscribeLegacyBrowserFriendsAuth } from "./friends-browser-auth";
import { friendShareUrl, readFriendShareUrl } from "./friend-share-links";
import { readReceivedAgentConversation, readReceivedAgentResumeHash, type ReceivedAgentResume } from "./received-agent-resume";
import { useConversationReading } from "./conversation-reading";
import { useVisibleAgentRead } from "./use-visible-agent-read";
import { takeSharedConversationOpen } from "./shared-conversation-read";
import "./agent-share-card.css";

export function ReceivedAgentResumePage({ conversationId }: { conversationId: string }) {
  return <FriendsAccountProvider liveBrowser><AccountResume conversationId={conversationId} /></FriendsAccountProvider>;
}

function AccountResume({ conversationId }: { conversationId: string }) {
  const { state, error, browserAuthEpoch, browserAuthPending } = useFriendsAccount();
  if (state?.auth?.signedIn === true && state.profile && state.receivedAgentResume === true) {
    return <ReadOnlyConversation key={`${state.profile.code}/${browserAuthEpoch}`} actorCode={state.profile.code}
      browserAuthEpoch={browserAuthEpoch} conversationId={conversationId} />;
  }
  return <ResumeNotice loading={!state && !error && !browserAuthPending} />;
}

function ReturnToChats() {
  useI18n();
  return <a className="friends-text agent-share-return" href="/app" data-testid="received-agent-resume-back">
    <ArrowLeft size={17} aria-hidden="true" />{t("requests.resume.back")}
  </a>;
}

function ResumeNotice({ loading }: { loading: boolean }) {
  useI18n();
  return <section className="friends-panel agent-share-card" data-testid="received-agent-resume">
    <ReturnToChats />
    <h1>{t("requests.resume.heading")}</h1>
    <p role="status">{loading ? t("requests.resume.loading") : t("requests.resume.unavailable")}</p>
  </section>;
}

function ReadOnlyConversation({ actorCode, browserAuthEpoch, conversationId }: {
  actorCode: string; browserAuthEpoch: number; conversationId: string;
}) {
  useI18n();
  const { getSnapshot } = useFriendsAccount();
  const [snapshot, setSnapshot] = useState<ReceivedAgentResume>();
  const [loading, setLoading] = useState(true);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const focused = useRef(false);
  const timeline = useRef<HTMLDivElement>(null);
  const reading = useConversationReading(actorCode);
  const readKey = `shared/${conversationId}`;
  const openReady = snapshot?.view.readSequence !== undefined;
  useEffect(() => {
    if (!openReady) return;
    const version = takeSharedConversationOpen(conversationId);
    if (version) void api("/friends", { action: "conversation-read", actorCode, key: readKey, operation: "open", version }).catch(() => {});
  }, [actorCode, conversationId, openReady, readKey]);
  const reply = snapshot?.view.messages.findLast(message => message.role === "agent" && message.readSequence !== undefined);
  const sequence = reply?.readSequence;
  useVisibleAgentRead(!profileOpen && reading.available(readKey) && reply && sequence !== undefined &&
    sequence > Math.max(snapshot?.view.readBaseline ?? 0, reading.read(readKey)?.sequence ?? 0)
    ? { id: reply.id, key: readKey, sequence } : undefined, timeline, reading.observe, 0, reading.revision);

  useEffect(() => {
    let active = true;
    let terminal = false;
    let binding: string | undefined;
    let current: AbortController | undefined;
    let timer: number | undefined;
    let lease: number | undefined;
    const inScope = () => {
      const { state: account, browserAuthEpoch: currentEpoch } = getSnapshot();
      return active && !terminal && !document.hidden && navigator.onLine &&
        readReceivedAgentResumeHash(location.hash) === conversationId &&
        currentEpoch === browserAuthEpoch && account?.auth?.signedIn === true &&
        account.profile?.code === actorCode && account.receivedAgentResume === true;
    };
    const hide = () => {
      window.clearTimeout(lease);
      setSnapshot(undefined);
      setProfileOpen(false);
      setNotice("");
    };
    const clear = () => {
      current?.abort();
      current = undefined;
      window.clearTimeout(timer);
      hide();
    };
    const read = async () => {
      if (!inScope() || current) return;
      const controller = new AbortController();
      current = controller;
      try {
        const next = await readReceivedAgentConversation(actorCode, conversationId, controller.signal, binding);
        if (controller.signal.aborted || !inScope()) return;
        binding = next.sessionBinding;
        setSnapshot(next);
        setLoading(false);
        window.clearTimeout(lease);
        lease = window.setTimeout(wake, 12_000);
      } catch (failure) {
        if (controller.signal.aborted || !inScope()) return;
        terminal = failure instanceof RequestError && [400, 401, 403, 404, 409].includes(failure.status);
        hide();
        setLoading(false);
      } finally {
        if (current === controller) {
          current = undefined;
          if (inScope()) timer = window.setTimeout(() => void read(), 5_000);
        }
      }
    };
    const wake = () => {
      clear();
      if (inScope()) { setLoading(true); void read(); }
    };
    // Older Friends pages only send the original one-way change notice.
    const stopLegacyAuth = subscribeLegacyBrowserFriendsAuth(event => {
      if (event !== "changing") return;
      terminal = true;
      clear();
      setLoading(false);
    });
    document.addEventListener("visibilitychange", wake);
    document.addEventListener("freeze", clear);
    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", wake);
    window.addEventListener("online", wake);
    window.addEventListener("offline", clear);
    void read();
    return () => {
      active = false;
      current?.abort();
      window.clearTimeout(timer);
      window.clearTimeout(lease);
      stopLegacyAuth?.();
      document.removeEventListener("visibilitychange", wake);
      document.removeEventListener("freeze", clear);
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("pageshow", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", clear);
    };
  }, [actorCode, browserAuthEpoch, conversationId, getSnapshot]);

  const showing = Boolean(snapshot);
  useEffect(() => {
    if (showing && !focused.current) {
      heading.current?.focus();
      focused.current = true;
    }
  }, [showing]);
  if (!snapshot) return <ResumeNotice loading={loading} />;
  const { card, ownerCode, view } = snapshot;
  const pendingTarget = view.access === "pending" && typeof snapshot.pendingManageUrl === "string"
    ? readFriendShareUrl(snapshot.pendingManageUrl, location.origin) : null;
  const firstApproval = card.requiresApproval === true && view.access === "unrequested" && view.messages.length === 0;
  const withdrawn = view.access === "unrequested" && view.messages.at(-1)?.status === "withdrawn";
  const access = view.shareExpired ? t("requests.invitation.status.shareExpired") : {
    pending: t("requests.invitation.status.awaitingApproval"), denied: t("requests.invitation.status.denied"),
    unrequested: withdrawn ? t("card.message.withdrawn") : firstApproval ? t("requests.resume.firstApproval") : t("requests.invitation.status.expired"),
    allowed: t("requests.invitation.status.accepted"),
  }[view.access];
  return <section className="im-app agent-share-shell agent-share-resume" data-testid="received-agent-resume" data-conversation-id={conversationId}>
    <section className="im-main agent-share-chat" aria-label={t("requests.resume.heading")}>
      <header className="im-header im-conversation-header">
        <ReturnToChats />
        <button type="button" className="im-chat-identity" aria-label={t("card.chat.profileLabel", { name: card.name })}
          data-testid="received-agent-resume-profile" onClick={() => setProfileOpen(true)}>
          <Avatar contact={sharedAgentPortrait(card)} />
          <span><strong data-testid="agent-share-name">{card.name}<ChevronRight size={13} aria-hidden="true" /></strong>
            <small>{card.ownerName} · <bdi>{ownerCode}</bdi></small></span>
        </button>
        <ChatHistory title={card.name} timeline={timeline} rows={() => view.messages.filter(message => message.status !== "withdrawn")
          .map(message => ({ id: message.id, text: message.text, at: message.createdAt,
            name: message.role === "agent" ? card.name : t("timeline.sender.you") }))} />
      </header>
      <div className="im-timeline" ref={timeline} role="region" aria-labelledby="agent-resume-title" data-testid="received-agent-resume-history">
        <div className="agent-share-resume-status">
          <h1 id="agent-resume-title" tabIndex={-1} ref={heading}>{t("requests.resume.heading")}</h1>
          <p className="friends-muted" role="status" data-testid="received-agent-resume-access">{access} · {t("requests.resume.readOnly")}</p>
          {pendingTarget?.kind === "card" && !pendingTarget.handoff && <a className="friends-text"
            data-testid="received-agent-resume-manage-request" href={friendShareUrl("", pendingTarget)}>{t("requests.resume.manageRequest")}</a>}
        </div>
        <AgentShareMessages card={card} messages={view.messages} onProfile={() => setProfileOpen(true)}
          onError={setNotice} onCopied={() => setNotice(t("card.notice.copied"))} />
        {!view.messages.length && <p className="friends-muted" data-testid="received-agent-resume-empty">{t("card.empty.noHistory")}</p>}
      </div>
      <span role="status" className="agent-share-copy-notice">{notice}</span>
    </section>
    {profileOpen && <Modal title={t("card.title.card")} className="im-dialog agent-shared-profile-dialog" onClose={() => setProfileOpen(false)}>
      <SharedAgentProfile card={card} />
    </Modal>}
  </section>;
}
