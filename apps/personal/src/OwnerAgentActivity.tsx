import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, LockKeyhole, MessagesSquare, ShieldCheck, TriangleAlert } from "lucide-react";
import { t, type MessageId } from "@agentstudio/i18n";
import { agentShareDate } from "./AgentShareStatus";
import { conversationTime } from "./conversation-time";
import { useI18n } from "./use-i18n";
import { OwnerAgentActivitySharing } from "./OwnerAgentActivitySharing";
import { Avatar } from "./ContactAvatar";
import { ChatBubble } from "./ChatMessage";
import { RichText } from "./Markdown";
import type { PersonalDesktopBridge } from "./desktop-contract";
import type { AgentCallState, OwnerAgentActivity as Activity, OwnerAgentActivityHistory as History } from "./federated-agent-contract";
import type { MatrixCommand, MatrixSnapshot } from "./matrix-contract";
import "./owner-agent-activity.css";

/** The state of a shared call, kept as a message id so every language reads the same. */
const callStatus: Record<AgentCallState, MessageId> = {
  pending: "owneractivity.status.pending",
  allowed: "sharing.visitor.allowedNow",
  running: "task.work.group.running",
  succeeded: "owneractivity.status.succeeded",
  failed: "webchat.status.failed",
  unknown: "approvals.receipt.unknown",
  denied: "approvals.status.rejected",
  expired: "matrixagents.status.expired",
  revoked: "sharing.status.revoked",
};
const displayTime = (time: string) => agentShareDate(Date.parse(time));

type Props = {
  bridge: PersonalDesktopBridge;
  account: NonNullable<MatrixSnapshot["account"]>;
  friendNames: ReadonlyMap<string, string>;
  initialConversationId?: string;
  toolbar?: ReactNode;
  onBack(): void;
};

export function OwnerAgentActivity({ bridge, account, friendNames, initialConversationId, toolbar, onBack }: Props) {
  useI18n();
  const [activity, setActivity] = useState<Activity>();
  const [conversationAgentId, setConversationAgentId] = useState("");
  const [sharingAgentId, setSharingAgentId] = useState("");
  const [mode, setMode] = useState<"conversations" | "sharing">(initialConversationId ? "conversations" : "sharing");
  const [selected, setSelected] = useState(initialConversationId);
  const [history, setHistory] = useState<History>();
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [refreshAttempt, setRefreshAttempt] = useState(0);
  const [openerId, setOpenerId] = useState("");
  const openerRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const { mxid, deviceId } = account;
  const command = useCallback(async (input: MatrixCommand) => {
    if (!bridge.matrix) throw new Error(t("owneractivity.error.noMatrix"));
    const snapshot = await bridge.matrix({ ...input, expectedAccount: mxid, ...(deviceId && { expectedDeviceId: deviceId }) });
    if (snapshot.account?.mxid !== mxid || (deviceId && snapshot.account.deviceId !== deviceId)) throw new Error(t("owneractivity.error.accountChanged"));
    return snapshot;
  }, [bridge, mxid, deviceId]);

  const reload = useCallback(async () => {
    const result = await command({ action: "owner-agent-activity" });
    if (!result.ownerAgentActivity) throw new Error(t("owneractivity.error.sharingUnavailable"));
    return result.ownerAgentActivity;
  }, [command]);

  useEffect(() => {
    let stopped = false;
    let running = false;
    let queued = false;
    async function refresh() {
      if (stopped) return;
      if (running) { queued = true; return; }
      running = true;
      try {
        const next = await reload();
        if (!stopped) { setActivity(next); setLoadError(""); }
      } catch (error) {
        if (!stopped) {
          setActivity(undefined);
          setHistory(undefined);
          setLoadError(error instanceof Error ? error.message : t("owneractivity.error.readSharing"));
        }
      } finally {
        running = false;
        if (queued) { queued = false; void refresh(); }
      }
    }
    void refresh();
    const unsubscribe = bridge.onMatrixChanged?.(() => void refresh());
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 10_000);
    return () => { stopped = true; unsubscribe?.(); window.clearInterval(timer); };
  }, [bridge, reload, refreshAttempt]);

  const conversation = activity?.conversations.find(row => row.id === selected);
  const conversationId = conversation?.id;
  useEffect(() => {
    if (!openerId) return;
    if (conversationId) backRef.current?.focus();
    if (!selected) (openerRef.current ?? backRef.current)?.focus();
  }, [conversationId, openerId, selected]);
  useEffect(() => {
    if (!conversationId) return;
    let stale = false;
    void command({ action: "owner-agent-activity", conversationId }).then(result => {
      if (stale) return;
      const latest = result.ownerAgentActivityHistory;
      if (!latest) throw new Error(t("owneractivity.error.readConversation"));
      setHistoryError("");
      setHistory(previous => {
        if (previous?.conversationId !== latest.conversationId ||
            !latest.turns.some(turn => previous.turns.some(item => item.id === turn.id))) return latest;
        const turns = new Map([...previous.turns, ...latest.turns].map(turn => [turn.id, turn]));
        return { ...latest, beforeId: previous.beforeId, turns: [...turns.values()] };
      });
    }).catch(error => {
      if (!stale) { setHistory(undefined); setHistoryError(error instanceof Error ? error.message : t("owneractivity.error.readConversation")); }
    });
    return () => { stale = true; };
  }, [activity, command, conversationId]);

  const open = (id?: string, source?: string) => {
    if (source) setOpenerId(source);
    setSelected(id);
    setHistory(undefined);
    setHistoryError("");
    setActionError("");
  };

  async function mutate(work: () => Promise<unknown>) {
    setBusy(true);
    setActionError("");
    let succeeded = false;
    try {
      await work();
      succeeded = true;
    } catch (error) { setActionError(error instanceof Error ? error.message : t("owneractivity.error.actionFailed")); }
    finally {
      try { setActivity(await reload()); setLoadError(""); }
      catch { setActivity(undefined); setHistory(undefined); setLoadError(t("owneractivity.error.readSharing")); }
      setBusy(false);
    }
    return succeeded;
  }

  const names = new Map(activity?.agents.map(agent => [agent.id, agent.name]));
  const selectedAgent = activity?.agents.find(agent => agent.id === sharingAgentId) ?? activity?.agents[0];
  const conversationFilter = activity?.agents.some(agent => agent.id === conversationAgentId) ? conversationAgentId : "";
  const sharing = mode === "sharing";
  const filter = sharing ? selectedAgent?.id ?? "" : conversationFilter;
  const friendName = (roomId: string, mxid: string) => friendNames.get(roomId) || mxid;
  const currentHistory = history?.conversationId === conversationId ? history : undefined;
  const beforeId = currentHistory?.beforeId;
  const turns = currentHistory?.turns ?? [];
  const rows = activity?.conversations.filter(row => !conversationFilter || row.agentId === conversationFilter) ?? [];
  const sharedFriends = new Set(activity?.friends.filter(friend => selectedAgent && friend.sharedAgentIds.includes(selectedAgent.id))
    .map(friend => friend.peerMxid));

  async function moreHistory(id: string, cursor: string) {
    setBusy(true);
    setActionError("");
    try {
      const result = await command({ action: "owner-agent-activity", conversationId: id, beforeId: cursor });
      const page = result.ownerAgentActivityHistory;
      if (page) setHistory(previous => {
        if (!previous || previous.conversationId !== id || previous.beforeId !== cursor) return previous;
        const turns = new Map([...page.turns, ...previous.turns].map(turn => [turn.id, turn]));
        return { ...page, turns: [...turns.values()] };
      });
    } catch (error) { setActionError(error instanceof Error ? error.message : t("owneractivity.error.readEarlier")); }
    finally { setBusy(false); }
  }

  const friend = conversation ? friendName(conversation.roomId, conversation.peerMxid) : "";
  const agent = conversation ? names.get(conversation.agentId) ?? "Agent" : "";
  const ViewIcon = sharing ? ShieldCheck : MessagesSquare;

  return <>
    <header className="im-header owner-activity-header" data-testid="owner-agent-activity">
      <button type="button" ref={backRef} className="im-icon owner-activity-back"
        aria-label={selected ? t("owneractivity.action.backToSharing") : initialConversationId ? t("owneractivity.action.backToChat") : t("owneractivity.action.backToProfile")} title={selected ? t("owneractivity.action.backToSharing") : initialConversationId ? t("owneractivity.action.backToChat") : t("owneractivity.action.backToProfile")} data-testid="owner-agent-activity-back"
        onClick={() => selected ? open() : onBack()}><ArrowLeft size={19} aria-hidden="true" /></button>
      {toolbar}
      <div className="im-header-copy">
        <h1>{conversation ? t("owneractivity.title.conversation", { friend, agent }) : t("owneractivity.title.sharing")}</h1>
        {conversation && <small>{t("owneractivity.subtitle.sharedHistory")}</small>}
      </div>
    </header>
    <div className={`im-timeline owner-activity-body ${conversation ? "owner-activity-timeline" : ""}`}>
      <div className="owner-activity-content">
        {loadError && <div className="owner-activity-alert" data-testid="owner-agent-activity-load-error">
          <TriangleAlert size={17} aria-hidden="true" />
          <p role="alert">{loadError}</p>
          <button type="button" className="owner-activity-button" data-testid="owner-agent-activity-retry"
            onClick={() => { setLoadError(""); setRefreshAttempt(attempt => attempt + 1); }}>{t("owneractivity.action.reload")}</button>
        </div>}
        {(actionError || (conversation && historyError)) && <div className="owner-activity-alert" role="alert">
          <TriangleAlert size={17} aria-hidden="true" /><p>{actionError || historyError}</p>
        </div>}
        {conversation ? <section data-testid="owner-agent-activity-history" aria-label={t("owneractivity.aria.history")}>
          <div className="owner-activity-readonly">
            <LockKeyhole size={17} aria-hidden="true" />
            <div><strong>{t("owneractivity.label.readOnly")}</strong><p>{t("owneractivity.label.readOnlyHint")}</p></div>
          </div>
          {beforeId && <button type="button" className="owner-activity-button owner-activity-more"
            data-testid="owner-agent-activity-more" disabled={busy} onClick={() => void moreHistory(conversation.id, beforeId)}>{t("owneractivity.action.loadEarlier")}</button>}
          {!currentHistory && !historyError && <p className="im-list-empty" role="status">{t("owneractivity.status.loadingConversation")}</p>}
          {currentHistory && turns.length === 0 && <p className="im-list-empty">{t("owneractivity.status.noMessages")}</p>}
          <ol className="owner-activity-turns">
            {turns.map(turn => <li key={turn.id} className="owner-activity-turn">
              <time dateTime={turn.createdAt}>{displayTime(turn.createdAt)}</time>
              <ChatBubble incoming author="human" label={friend} testId="im-message" messageId={turn.id}>
                <strong>{friend}</strong>
                <RichText text={turn.prompt} />
              </ChatBubble>
              {turn.reply ? <ChatBubble incoming author="agent" label={agent} testId="im-message" messageId={`${turn.id}-reply`}>
                <strong>{agent}</strong>
                <RichText text={turn.reply} />
              </ChatBubble> : <p className="owner-activity-call-state" data-state={turn.state}>
                <span>{agent}</span><strong>{t(callStatus[turn.state])}</strong>
              </p>}
            </li>)}
          </ol>
        </section> : activity ? <>
          <div className="owner-activity-controls">
            <div className="owner-activity-tabs" role="group" aria-label={t("owneractivity.aria.sharingView")}>
              <button type="button" data-testid="owner-agent-activity-conversations" aria-pressed={!sharing}
                onClick={() => { setMode("conversations"); setActionError(""); }}>
                <MessagesSquare size={17} aria-hidden="true" />{t("owneractivity.tab.conversations")}
              </button>
              <button type="button" data-testid="owner-agent-activity-sharing" aria-pressed={sharing}
                onClick={() => { setMode("sharing"); setActionError(""); }}>
                <ShieldCheck size={17} aria-hidden="true" />{t("owneractivity.tab.sharing")}
              </button>
            </div>
            {activity.agents.length > 0 && <label className="owner-activity-filter"><span>Agent</span>
              <select value={filter} data-testid="owner-agent-activity-agent" onChange={event => {
                (sharing ? setSharingAgentId : setConversationAgentId)(event.target.value);
                setActionError("");
              }}>
                {!sharing && <option value="">{t("owneractivity.filter.allAgents")}</option>}
                {activity.agents.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>}
          </div>
          <div className="owner-activity-overview">
            <ViewIcon className="owner-activity-overview-icon" size={26} strokeWidth={1.65} aria-hidden="true" />
            <div>
              <h2>{sharing ? selectedAgent?.name ?? t("owneractivity.heading.friendAccess") : t("owneractivity.heading.friendsAndAgents")}</h2>
              <p>{sharing ? t("owneractivity.detail.friendAccess") : t("owneractivity.detail.sharedRequests")}</p>
            </div>
            <div className="owner-activity-total">
              <strong>{sharing ? sharedFriends.size : rows.length}</strong>
              <span>{sharing ? t("owneractivity.label.sharedFriends") : t("owneractivity.label.sharedConversations")}</span>
            </div>
          </div>
          {sharing ? <OwnerAgentActivitySharing key={selectedAgent?.id} activity={activity} agent={selectedAgent} friendName={friendName} busy={busy}
            onCommand={input => mutate(() => command(input))} onOpen={open} openerId={openerId} openerRef={openerRef} />
            : rows.length > 0 ? <>
              <h3 className="owner-activity-section-title">{t("owneractivity.heading.recent")}</h3>
              <ul className="owner-activity-rows">
                {rows.map(row => {
                  const caller = friendName(row.roomId, row.peerMxid);
                  const recentAt = row.lastUsedAt ?? row.updatedAt;
                  const timeLabel = t(row.lastUsedAt ? "owneractivity.label.lastUsedAt" : "owneractivity.label.lastRequestedAt", { time: displayTime(recentAt) });
                  return <li key={row.id}>
                    <button type="button" className="owner-activity-row" data-testid="owner-agent-activity-row"
                      ref={openerId === row.id ? openerRef : undefined} onClick={() => open(row.id, row.id)}>
                      <Avatar contact={{ id: row.peerMxid, name: caller, kind: "human", color: "blue" }} />
                      <span className="owner-activity-person">
                        <strong>{caller}</strong>
                        <span>{t("owneractivity.label.with")} <b>{names.get(row.agentId) ?? "Agent"}</b></span>
                      </span>
                      <span className="owner-activity-row-meta">
                        <time dateTime={recentAt} title={timeLabel} aria-label={timeLabel}>{conversationTime(recentAt)}</time>
                        <span>{t("owneractivity.label.requestCount", { count: row.turnCount })}{!row.lastUsedAt && <> · {t("owneractivity.label.notRunYet")}</>}</span>
                      </span>
                      <ChevronRight className="owner-activity-chevron" size={17} aria-hidden="true" />
                    </button>
                  </li>;
                })}
              </ul>
            </> : <div className="owner-activity-empty" data-testid="owner-agent-activity-empty">
              <MessagesSquare size={23} aria-hidden="true" />
              <h3>{conversationFilter ? t("owneractivity.empty.agentNoConversations") : t("owneractivity.empty.noConversations")}</h3>
              <p>{t("owneractivity.empty.sharedHint")}</p>
              {conversationFilter && <button type="button" className="owner-activity-button" data-testid="owner-agent-activity-clear-filter"
                onClick={() => setConversationAgentId("")}>{t("owneractivity.action.viewAllAgents")}</button>}
            </div>}
        </> : !loadError && <p className="im-list-empty" role="status">{t("owneractivity.status.syncing")}</p>}
      </div>
    </div>
  </>;
}
