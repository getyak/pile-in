import { useEffect, useRef, useState } from "react";
import { activeLocale, dateTimeFormat, t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { api, RequestError } from "./api";
import { friendError } from "./friend-api";
import { subscribeLegacyBrowserFriendsAuth } from "./friends-browser-auth";
import { desktopBridge } from "./native";
import "./friends.css";

type Status = "pending" | "approved" | "denied" | "withdrawn" | "expired";
const statusLabels: Record<Status, MessageId> = {
  pending: "card.inbox.waitingApproval", approved: "requests.access.status.approved",
  denied: "approvals.status.declined", withdrawn: "approvals.status.withdrawn", expired: "matrixagents.status.expired",
};
type Cursor = { createdAt: number; id: string };
type SentRequest = {
  requestId: string; conversationId: string; agentName: string; owner: { code: string; name: string };
  summary: string; requestedAt: number; decidedAt?: number; expiresAt?: number; status: Status; canOpen: boolean;
};
type Page = { requests: SentRequest[]; nextCursor?: Cursor };
type Destination = { conversationId: string; url: string };
const date = (value: number) => dateTimeFormat(activeLocale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const request = <T,>(action: string, fields: Record<string, unknown>, signal?: AbortSignal) =>
  api<T>("/friends", { action, ...fields }, "POST", signal);

export function SentAgentRequests({ actorCode, revision, reloadVersion, onSessionChanged }: {
  actorCode: string; revision?: number; reloadVersion?: number; onSessionChanged?: () => void;
}) {
  useI18n();
  const [status, setStatus] = useState<Status | "">("");
  const [query, setQuery] = useState("");
  const [before, setBefore] = useState<Cursor>();
  const [page, setPage] = useState<Page>();
  const [refresh, setRefresh] = useState(0);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const mutation = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    mutation.current = false;
    setBusy(false);
    const clearAccount = () => {
      controller.abort();
      setPage(undefined);
      setProblem("");
      setBusy(false);
    };
    const desktop = desktopBridge();
    const unlisten = desktop?.onChanged(event => {
      if (event?.friendsAccountChanged) clearAccount();
    });
    const stopAuth = !desktop ? subscribeLegacyBrowserFriendsAuth(event => {
      if (event === "changing") clearAccount();
      else onSessionChanged?.();
    }) : undefined;
    return () => { controller.abort(); unlisten?.(); stopAuth?.(); };
  }, [actorCode, onSessionChanged]);

  useEffect(() => {
    const scope = active.current;
    if (!scope || scope.signal.aborted) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([scope.signal, controller.signal]);
    const fields = { actorCode, ...(status && { status }), ...(query.trim() && { query: query.trim() }), ...(before && { before }) };
    const timer = window.setTimeout(() => void request<Page>("card-sent-requests", fields, signal).then(next => {
      if (!signal.aborted) {
        setPage(next);
        setProblem("");
      }
    }).catch(error => {
      if (signal.aborted) return;
      if (error instanceof RequestError && (error.status === 401 || error.code === "friend_login_changed")) {
        setPage(undefined);
        onSessionChanged?.();
      }
      setProblem(friendError(error));
    }), query.trim() ? 200 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [actorCode, before, status, query, revision, reloadVersion, refresh, onSessionChanged]);

  useEffect(() => {
    const readIfVisible = () => {
      if (!document.hidden && !mutation.current) setRefresh(count => count + 1);
    };
    const timer = window.setInterval(readIfVisible, 30000);
    document.addEventListener("visibilitychange", readIfVisible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", readIfVisible); };
  }, [actorCode]);

  const act = async (item: SentRequest, kind: "open" | "withdraw") => {
    const controller = active.current;
    if (!controller || controller.signal.aborted || mutation.current) return;
    mutation.current = true;
    setBusy(true);
    setProblem("");
    const fields = { actorCode, requestId: item.requestId };
    try {
      if (kind === "withdraw") {
        await request("card-sent-request-withdraw", fields, controller.signal);
        if (!controller.signal.aborted) setRefresh(count => count + 1);
      } else {
        const destination = await request<Destination>("card-sent-request-open", fields, controller.signal);
        if (controller.signal.aborted) return;
        if (destination.conversationId !== item.conversationId) throw new Error(t("requests.sent.error.conversationChanged"));
        const openNative = desktopBridge()?.openReceivedAgentCard;
        if (openNative) await openNative({ actorCode, ...destination });
        else location.assign(destination.url);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof RequestError && (error.status === 401 || error.code === "friend_login_changed")) {
        setPage(undefined);
        onSessionChanged?.();
      }
      setProblem(friendError(error));
      if (error instanceof RequestError && [404, 409].includes(error.status)) setRefresh(count => count + 1);
    } finally {
      if (!controller.signal.aborted) {
        mutation.current = false;
        setBusy(false);
      }
    }
  };

  return <section className="friends-panel friends-list sent-agent-requests" aria-label={t("requests.sent.heading")} data-testid="sent-agent-requests">
    <h2>{t("requests.sent.heading")}</h2>
    <div className="friends-actions">
      <label className="friends-field">{t("requests.sent.searchLabel")}<input type="search" value={query} maxLength={80} placeholder={t("requests.sent.searchPlaceholder")} data-testid="sent-agent-search" onChange={event => {
        setQuery(event.target.value); setBefore(undefined); setPage(undefined);
      }} /></label>
      <label className="friends-field">{t("requests.sent.statusLabel")}<select data-testid="sent-agent-status-filter" value={status} onChange={event => {
        setStatus(event.target.value as Status | ""); setBefore(undefined); setPage(undefined);
      }}><option value="">{t("contacts.group.filterAll")}</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>
    </div>
    {problem && <p className="friends-error" role="alert">{problem}</p>}
    {!page && !problem && <p role="status">{t("requests.sent.loading")}</p>}
    {page?.requests.length === 0 && <p className="friends-muted">{t("requests.sent.empty")}</p>}
    {page?.requests.map(item => <article key={item.requestId} className="friends-row"
      data-testid="sent-agent-request" data-request-id={item.requestId} data-status={item.status}>
      <span><strong>{item.agentName}</strong><small>{item.owner.name} · {date(item.requestedAt)}</small>
        <small className="sent-agent-request-summary" dir="auto">{item.summary}</small>
        <small>{t(statusLabels[item.status])}{item.expiresAt !== undefined && ` · ${t("requests.sent.authorizedUntil", { date: date(item.expiresAt) })}`}</small>
        {item.decidedAt !== undefined && item.status !== "pending" && <small>{t("requests.sent.handledAt", { date: date(item.decidedAt) })}</small>}
        {!item.canOpen && <small>{t("requests.sent.accessEnded")}</small>}
      </span>
      {item.canOpen && <div className="friends-actions">
        <button type="button" className="friends-button" data-testid="sent-agent-open" disabled={busy} onClick={() => void act(item, "open")}>{t("requests.sent.openOriginal")}</button>
        {item.status === "pending" && <button type="button" className="friends-text" data-testid="sent-agent-withdraw" disabled={busy} onClick={() => void act(item, "withdraw")}>{t("card.action.withdrawRequest")}</button>}
      </div>}
    </article>)}
    {(before || page?.nextCursor) && <div className="friends-actions">
      {before && <button type="button" className="friends-button" onClick={() => { setBefore(undefined); setPage(undefined); }}>{t("requests.sent.backToLatest")}</button>}
      {page?.nextCursor && <button type="button" className="friends-button" data-testid="sent-agent-more" onClick={() => { setBefore(page.nextCursor); setPage(undefined); }}>{t("requests.sent.showEarlier")}</button>}
    </div>}
  </section>;
}
