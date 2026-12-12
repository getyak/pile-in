import { useEffect, useRef, useState } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { api, RequestError } from "./api";
import { subscribeLegacyBrowserFriendsAuth } from "./friends-browser-auth";
import { agentShareAudience, agentShareDate, AgentShareStatusDetails, type AgentShareAudience, type AgentShareManagement } from "./AgentShareStatus";

type Share = AgentShareManagement & {
  id: string;
  name: string;
  audience: AgentShareAudience;
  createdAt: number;
  expiresAt?: number;
  requiresApproval?: boolean;
};
type Cursor = { createdAt: number; id: string };
type Page = { shares: Share[]; nextCursor?: Cursor };

export function WebOwnedShares({ actorCode, revision, onSessionChanged }: {
  actorCode: string; revision?: number; onSessionChanged: () => void;
}) {
  useI18n();
  const [expanded, setExpanded] = useState(false);
  const [before, setBefore] = useState<Cursor>();
  const [page, setPage] = useState<Page>();
  const [problem, setProblem] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [sessionChanging, setSessionChanging] = useState(false);
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    let timer: number | undefined;
    const stop = subscribeLegacyBrowserFriendsAuth(event => {
      request.current?.abort();
      setPage(undefined);
      setProblem("");
      if (event === "changing") {
        // The tab that started signing in can close before it settles, so this wait cannot be open ended.
        setSessionChanging(true);
        window.clearTimeout(timer);
        timer = window.setTimeout(() => setSessionChanging(false), 10_000);
      } else {
        window.clearTimeout(timer);
        setSessionChanging(false);
        onSessionChanged();
      }
    });
    return () => { window.clearTimeout(timer); stop?.(); };
  }, [onSessionChanged]);

  useEffect(() => {
    if (!expanded || sessionChanging) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    void api<Page>("/friends", { action: "card-owned-shares", actorCode, ...(before && { before }) }, "POST", signal)
      .then(result => {
        if (signal.aborted) return;
        setPage(result);
        setProblem("");
      }).catch(error => {
        if (signal.aborted) return;
        if (error instanceof RequestError && (error.status === 401 || error.code === "friend_login_changed")) {
          setPage(undefined);
          onSessionChanged();
          return;
        }
        setProblem(error instanceof Error ? error.message : t("webworkspace.share.error.read"));
      });
    return () => controller.abort();
  }, [actorCode, before, expanded, onSessionChanged, refresh, revision, sessionChanging]);

  useEffect(() => {
    if (!expanded || sessionChanging) return;
    const update = () => { if (!document.hidden) setRefresh(value => value + 1); };
    const timer = window.setInterval(update, 30_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [expanded, sessionChanging]);

  return <section className="friends-panel friends-list" aria-label={t("webworkspace.share.label")} data-testid="web-owned-share-list">
    <div className="friends-row">
      <h2>{t("webworkspace.share.label")}</h2>
      <button type="button" className="friends-button" aria-expanded={expanded}
        data-testid="web-owned-shares-toggle" onClick={() => {
          setExpanded(value => !value);
          setBefore(undefined);
          setPage(undefined);
          setProblem("");
        }}>{expanded ? t("approvals.value.collapse") : t("webworkspace.share.action.expand")}</button>
    </div>
    {expanded && <div className="friends-list">
      {problem && <p role="alert" className="friends-error">{problem}</p>}
      {!page && !problem && <p role="status">{t("webworkspace.share.loading")}</p>}
      {page?.shares.length === 0 && <p className="friends-muted">{t("webworkspace.share.empty")}</p>}
      {page?.shares.map(share => <article className="friends-row" key={share.id} data-testid="web-owned-share" data-share-id={share.id}>
        <span>
          <strong dir="auto">{share.name}</strong>
          <small>{agentShareAudience(share.audience)}{(share.recipientName || share.recipientHint) &&
            <> · <bdi>{share.recipientName || share.recipientHint}</bdi></>}</small>
          <AgentShareStatusDetails management={share} />
          <small>{t("webworkspace.share.createdAt")} {agentShareDate(share.createdAt)}</small>
          {share.expiresAt !== undefined && <small>{t("webworkspace.share.expiresAt")} <time dateTime={new Date(share.expiresAt).toISOString()} data-testid="web-owned-share-expiry">
            {agentShareDate(share.expiresAt)}</time></small>}
          {share.requiresApproval && <small>{t("sharing.links.requiresApproval")}</small>}
        </span>
      </article>)}
      <div className="friends-actions">
        {before && <button type="button" className="friends-button" onClick={() => { setBefore(undefined); setPage(undefined); }}>{t("webworkspace.share.action.latest")}</button>}
        {page?.nextCursor && <button type="button" className="friends-button" data-testid="web-owned-shares-more"
          onClick={() => { setBefore(page.nextCursor); setPage(undefined); }}>{t("webworkspace.share.action.older")}</button>}
        <button type="button" className="friends-button" data-testid="web-owned-shares-refresh"
          onClick={() => setRefresh(value => value + 1)}>{t("quicktools.action.refresh")}</button>
        <a href="/app?view=requests" className="friends-button">{t("webworkspace.share.action.approvals")}</a>
      </div>
      <p className="friends-muted">{t("webworkspace.share.hint.manage")}</p>
    </div>}
  </section>;
}
