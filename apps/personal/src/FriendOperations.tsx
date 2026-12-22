import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Bot, X } from "lucide-react";
import { t, type MessageId } from "@agentstudio/i18n";
import { api } from "./api";
import { useI18n } from "./use-i18n";
import type { MatrixAction } from "./MatrixConversations";
import type { MatrixAgentTarget } from "./MatrixAgents";
import type { PersonalDesktopBridge, ReceivedAgentCardOpen } from "./desktop-contract";
import type { MatrixCommand } from "./matrix-contract";
import "./friend-operations.css";

type Entry = { agentRef: string; name: string; chat: boolean; delegate: boolean };
type Operation = {
  operationId: string; peer: string; name?: string; actor: string; action: "friend" | "directory" | "open" | "delegate";
  agentName?: string; agentRef?: string; question?: string; answer?: string; status: string; displayNames?: string[]; agents?: Entry[];
};
type Response = { target?: MatrixAgentTarget; received?: ReceivedAgentCardOpen; request?: Extract<MatrixCommand, { action: "friend-request" }> };
const labels: Record<string, MessageId> = {
  declined: "matrixagents.social.declined", withdrawn: "approvals.relationship.withdrewRequest",
  incoming: "matrixconversations.friends.pendingConfirm", unavailable: "matrixagents.social.error",
  review: "matrixagents.social.review", waiting: "matrixagents.social.waiting", uncertain: "matrixagents.social.uncertain",
  syncing: "matrixagents.social.syncing", ready: "matrixagents.social.ready", queued: "matrixagents.social.queued",
  pending: "matrixagents.status.pending", allowed: "sharing.visitor.allowedNow", running: "task.work.group.running",
  succeeded: "timeline.run.completed", failed: "webchat.status.failed", unknown: "approvals.receipt.unknown",
  denied: "approvals.status.rejected", expired: "matrixagents.status.expired", revoked: "approvals.status.revoked",
};
export function FriendOperations({ threadId, desktop, act, open, addDraft, existingRequest, viewRequests }: {
  threadId: string; desktop: PersonalDesktopBridge; act: MatrixAction; open: (target: MatrixAgentTarget) => void;
  addDraft: (text: string) => void; existingRequest: (peer: string) => "incoming" | "existing" | undefined; viewRequests: () => void;
}) {
  useI18n();
  const [rows, setRows] = useState<Operation[]>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const reload = useRef<() => void>(() => {});
  const live = useRef(false);
  const path = `/chats/${threadId}/friend-operations`;
  useEffect(() => {
    let stopped = false, loading = false, again = false, timer: ReturnType<typeof setTimeout>;
    live.current = true;
    async function load() {
      if (stopped) return;
      if (loading) { again = true; return; }
      loading = true;
      clearTimeout(timer);
      try {
        const { operations = [], retry } = await api<{ operations: Operation[]; retry?: boolean }>(path);
        if (stopped) return;
        setRows(operations);
        if (operations.length || retry) timer = setTimeout(load, operations.some(row => row.peer.startsWith("AR-")) ? 15000 : 4000);
      } catch {
        if (!stopped) { setRows([]); timer = setTimeout(load, 15000); }
      } finally {
        loading = false;
        if (again && !stopped) { again = false; void load(); }
      }
    }
    reload.current = load;
    let refresh: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = desktop.onChanged(event => {
      if (event?.friendsAccountChanged) { setRows([]); void load(); }
      else if (event?.threadId === threadId && !refresh) refresh = setTimeout(() => { refresh = undefined; void load(); }, 1000);
    });
    void load();
    window.addEventListener("focus", load);
    return () => { stopped = true; live.current = false; clearTimeout(timer); clearTimeout(refresh); unsubscribe(); window.removeEventListener("focus", load); };
  }, [desktop, path, threadId]);

  async function perform(row: Operation, action: string, agentRef?: string) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const response = await api<Response>(path, { operationId: row.operationId, action, agentRef });
      if (response.request) {
        if (!existingRequest(row.peer)) await act(response.request);
        await api(path, { operationId: row.operationId, action: "sent" });
      }
      if (!live.current) return;
      if (response.target) open(response.target);
      if (response.received) {
        if (!desktop.openReceivedAgentCard) throw new Error();
        await desktop.openReceivedAgentCard(response.received);
      }
    } catch { if (live.current) setFailed(true); }
    finally { if (live.current) { setBusy(false); reload.current(); } }
  }

  if (!rows.length && !failed) return null;
  return <section className="friend-operations" data-testid="friend-operations">
    {rows.slice().reverse().map(item => {
      const observed = item.action === "friend" && ["review", "uncertain", "waiting"].includes(item.status) && existingRequest(item.peer);
      return observed ? { ...item, status: observed === "incoming" ? "incoming" : "waiting" } : item;
    }).map(row => <article key={row.operationId} className="friends-card" data-state={row.status} data-testid="friend-operation">
      <header><Bot size={16} /><strong dir="auto">{row.agentName || row.name || row.peer}</strong>
        <span role="status">{t(row.action === "friend" && row.status === "ready" ? "approvals.status.friends" : labels[row.status] ?? "matrixagents.social.changed")}</span>
        <button type="button" className="im-icon" disabled={busy} data-testid="friend-operation-dismiss"
          aria-label={t("matrixagents.social.dismiss")} title={t("matrixagents.social.dismiss")} onClick={() => void perform(row, "dismiss")}><X size={15} /></button>
      </header>
      {(row.agentName || row.name) && <small dir="ltr">{row.peer}</small>}
      {row.status === "review" && <small>{t("matrixagents.social.as", { account: row.actor })}</small>}
      {row.question && <p dir="auto">{row.question}</p>}
      {row.status === "incoming" && <button type="button" className="friends-button" data-testid="friend-operation-incoming"
        onClick={viewRequests}>{t("matrixconversations.action.viewFriendRequest")}</button>}
      {row.status === "uncertain" && <button type="button" className="friends-button" disabled={busy} data-testid="friend-operation-retry"
        onClick={() => void perform(row, "retry")}>{t("card.pending.retry")}</button>}
      {row.status === "review" && <>
        {row.question && <small>{t("matrixagents.social.notice")}</small>}
        <button type="button" className="friends-button primary" disabled={busy} data-testid="friend-operation-approve" onClick={() => void perform(row, "approve")}>
          {t(row.question ? "matrixagents.social.ask" : "profile.preview.sendRequest")}
        </button>
      </>}
      {!!row.displayNames?.length && !row.agentRef && <details><summary>{t("matrixagents.social.names", { count: row.displayNames.length })}</summary>
        <p dir="auto">{row.displayNames.join(" · ")}</p></details>}
      {row.status === "ready" && !row.displayNames?.length && !row.agents?.length && <small>{t("matrixagents.social.empty")}</small>}
      {row.agents?.filter(item => !row.agentRef || item.agentRef === row.agentRef).map(item => <div key={item.agentRef} className="friend-operation-agent">
        <bdi>{item.name}</bdi>
        {item.delegate && <small>{t("matrixagents.social.delegate")}</small>}
        {item.chat ? <button type="button" disabled={busy} data-testid="friend-operation-open" className="im-text-button"
          onClick={() => void perform(row, "open", item.agentRef)}>{t("matrixagents.social.chat")} <ArrowUpRight size={14} /></button>
          : <small>{t("matrixagents.social.unavailable")}</small>}
      </div>)}
      {row.answer && <><p dir="auto" data-testid="friend-operation-answer">{row.answer}</p>
        <button type="button" className="friends-button" data-testid="friend-operation-draft"
          onClick={() => addDraft(`${row.agentName} (${row.peer})\n> ${row.answer!.replaceAll("\n", "\n> ")}`)}>{t("matrixagents.social.draft")}</button></>}
    </article>)}
    {failed && <p role="alert">{t("matrixagents.social.error")}</p>}
  </section>;
}
