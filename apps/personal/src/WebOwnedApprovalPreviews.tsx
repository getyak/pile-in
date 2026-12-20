import { useEffect, useRef, useState } from "react";
import { activeLocale, dateTimeFormat, t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { RequestError } from "./api";
import { useFriendsAccount } from "./FriendsAccount";
import { WebOwnedApprovalReview } from "./WebOwnedApprovalReview";
import { readOwnedAgentSources, readOwnedApprovalPreview, webSessionChanged,
  type OwnedAgentSource, type OwnedApprovalPreview, type OwnedApprovalReceipt } from "./web-agent-api";

const categoryIds: Record<OwnedApprovalPreview["category"], MessageId> = {
  tool: "webworkspace.approval.category.tool", agent: "webworkspace.approval.category.agent", provider: "webworkspace.approval.category.provider",
  permission: "webworkspace.approval.category.permission", action: "webworkspace.approval.category.action",
};
/** When an approval arrived, in the active language. */
const approvalDate = () => dateTimeFormat(activeLocale(), { dateStyle: "medium", timeStyle: "short" });
const reviewable = (approval: Pick<OwnedApprovalPreview, "canReview" | "originalAppOnly">) =>
  approval.canReview === true && !approval.originalAppOnly;
type Preview = { source: OwnedAgentSource } & ({ state: "loading" | "unsupported" | "offline" | "failed" | "deferred" }
  | { state: "ready"; approvals: OwnedApprovalPreview[] });

export function WebOwnedApprovalPreviews({ actorCode, reloadVersion, onSessionChanged }: {
  actorCode: string; reloadVersion: number; onSessionChanged: () => void;
}) {
  useI18n();
  const { getSnapshot } = useFriendsAccount();
  const [previews, setPreviews] = useState<Preview[]>();
  const [catalogError, setCatalogError] = useState("");
  const [reviewing, setReviewing] = useState<{ actorCode: string; sourceId: string; approval: OwnedApprovalPreview }>();
  const [notice, setNotice] = useState<{ actorCode: string; text: string }>();
  const [answerRefresh, setAnswerRefresh] = useState(0);
  const openButton = useRef<HTMLButtonElement>(null);
  const result = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    let inFlight = false;
    let retryAfter = 0;
    let refreshDelay = 20_000;
    const current = () => {
      const { state } = getSnapshot();
      return !signal.aborted && state?.auth?.signedIn === true && state.profile?.code === actorCode;
    };
    const sessionChanged = () => {
      controller.abort();
      setPreviews(undefined);
      setReviewing(undefined);
      setNotice(undefined);
      onSessionChanged();
    };
    const update = (next: Preview) => setPreviews(previous => previous?.map(item => item.source.id === next.source.id ? next : item));
    const readPreview = async (source: OwnedAgentSource) => {
      try {
        const approvals = await readOwnedApprovalPreview(actorCode, source.id, signal);
        if (current()) update({ source, state: "ready", approvals });
      } catch (error) {
        if (!current()) return;
        if (webSessionChanged(error)) { sessionChanged(); return; }
        if (error instanceof RequestError && error.status === 429) {
          retryAfter = Date.now() + 60_000;
          update({ source, state: "deferred" });
          return;
        }
        const offline = error instanceof RequestError && error.code === "owned_workspace_offline";
        update({ source, state: offline ? "offline" : "failed" });
      }
    };
    const refresh = async () => {
      if (!current() || document.hidden || inFlight || Date.now() < retryAfter) return;
      clearTimeout(timer);
      inFlight = true;
      try {
        const sources = await readOwnedAgentSources(actorCode, signal);
        if (!current()) return;
        setCatalogError("");
        setPreviews(previous => sources.map<Preview>(source => {
          if (!source.webApprovalPreview) return { source, state: "unsupported" };
          if (!source.webApprovalPreview.online) return { source, state: "offline" };
          const earlier = previous?.find(item => item.source.id === source.id);
          if (earlier?.state !== "ready") return { source, state: "loading" };
          const available = new Set(source.agents.map(agent => agent.id));
          return { ...earlier, source, approvals: earlier.approvals.filter(approval => available.has(approval.agentId)) };
        }));
        const online = sources.filter(source => source.webApprovalPreview?.online === true);
        refreshDelay = Math.max(20_000, online.length * 3_000);
        let index = 0;
        for (; index < online.length && current() && Date.now() >= retryAfter; index += 3) {
          await Promise.all(online.slice(index, index + 3).map(readPreview));
        }
        if (current() && index < online.length && Date.now() < retryAfter) {
          const deferred = new Set(online.slice(index).map(source => source.id));
          setPreviews(previous => previous?.map(item => deferred.has(item.source.id)
            ? { source: item.source, state: "deferred" } : item));
        }
      } catch (error) {
        if (!current()) return;
        if (webSessionChanged(error)) { sessionChanged(); return; }
        setPreviews(undefined);
        if (error instanceof RequestError && error.status === 429) {
          retryAfter = Date.now() + 60_000;
          setCatalogError(t("webworkspace.approval.state.deferred"));
        } else {
          setCatalogError(error instanceof RequestError && [400, 404].includes(error.status)
            ? t("webworkspace.approval.error.unsupported") : t("webworkspace.approval.error.read"));
        }
      } finally {
        inFlight = false;
        if (current()) timer = window.setTimeout(wake, Math.max(refreshDelay, retryAfter - Date.now()));
      }
    };
    const wake = () => { void refresh(); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    wake();
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [actorCode, answerRefresh, getSnapshot, onSessionChanged, reloadVersion]);

  const reviewSource = previews?.find(item => item.source.id === reviewing?.sourceId);
  const sourceStillShares = Boolean(reviewSource?.source.webApprovalDecisions && reviewSource.source.agents
    .some(agent => agent.id === reviewing?.approval.agentId));
  const approvalStillPending = reviewSource?.state === "ready" && reviewSource.approvals
    .some(approval => approval.id === reviewing?.approval.id && approval.agentId === reviewing.approval.agentId &&
      approval.threadId === reviewing.approval.threadId && reviewable(approval));

  useEffect(() => {
    if (reviewing && (reviewing.actorCode !== actorCode || previews !== undefined && !sourceStillShares)) setReviewing(undefined);
  }, [actorCode, previews, reviewing, sourceStillShares]);

  // The answer is announced by moving focus to its status. An effect runs after the status is committed, so a
  // slow commit or a re-render can no longer leave the answer unfocused.
  useEffect(() => {
    if (notice?.actorCode === actorCode) result.current?.focus();
  }, [actorCode, notice]);

  const closeReview = () => {
    setReviewing(undefined);
    requestAnimationFrame(() => {
      if (getSnapshot().state?.profile?.code === actorCode) openButton.current?.focus();
    });
  };
  const finishReview = (sourceId: string, approvalId: string, receipt: OwnedApprovalReceipt) => {
    if (getSnapshot().state?.profile?.code !== actorCode) return;
    const text = receipt.state === "recorded"
      ? receipt.choice === "approve" ? t("webworkspace.approval.receipt.approved") : t("webworkspace.approval.receipt.rejected")
      : receipt.state === "changed" ? t("webworkspace.approval.receipt.changed") : t("webworkspace.approval.receipt.unavailable");
    setNotice({ actorCode, text });
    setReviewing(undefined);
    if (receipt.state !== "unavailable") setPreviews(previous => previous?.map(item =>
      item.source.id === sourceId && item.state === "ready"
        ? { ...item, approvals: item.approvals.filter(approval => approval.id !== approvalId) } : item));
    setAnswerRefresh(count => count + 1);
  };

  return <section className="friends-list" aria-labelledby="web-owned-approval-heading" data-testid="web-owned-approval-preview">
    <h2 id="web-owned-approval-heading">{t("webworkspace.approval.title")}</h2>
    {notice?.actorCode === actorCode && <p role="status" tabIndex={-1} ref={result} data-testid="web-owned-approval-answer-status">{notice.text}</p>}
    {catalogError ? <p role="status" className="friends-muted">{catalogError}</p> : !previews
      ? <p role="status" className="friends-muted">{t("webworkspace.approval.loading")}</p>
      : previews.length === 0 ? <p className="friends-muted">{t("webworkspace.approval.empty.workspaces")}</p> : previews.map(item =>
        <section key={item.source.id} className="friends-card web-approval-source"
          data-testid="web-owned-approval-source" data-source-id={item.source.id}>
          <h3>{item.source.name}</h3>
          {item.state === "unsupported" && <p className="friends-muted">{t("webworkspace.approval.state.unsupported")}</p>}
          {item.state === "offline" && <p className="friends-muted">{t("webworkspace.approval.state.offline")}</p>}
          {item.state === "loading" && <p role="status" className="friends-muted">{t("webworkspace.approval.state.loading")}</p>}
          {item.state === "failed" && <p role="status" className="friends-muted">{t("webworkspace.approval.state.failed")}</p>}
          {item.state === "deferred" && <p role="status" className="friends-muted">{t("webworkspace.approval.state.deferred")}</p>}
          {item.state === "ready" && (item.approvals.length === 0
            ? <p className="friends-muted">{t("webworkspace.approval.empty.pending")}</p>
            : <ul>{item.approvals.map(approval => {
              const canReview = item.source.webApprovalDecisions?.online === true && reviewable(approval);
              const reviewOpen = canReview && reviewing?.actorCode === actorCode &&
                reviewing.sourceId === item.source.id && reviewing.approval.id === approval.id;
              return <li key={approval.id} className="web-owned-approval-item"
                data-testid="web-owned-approval-row" data-approval-id={approval.id}>
                <div className="friends-row">
                  <span><strong>{t(categoryIds[approval.category])}</strong><small>{item.source.agents.find(agent => agent.id === approval.agentId)?.name ?? t("webworkspace.agents.workspace")}
                    {approval.createdAt && Number.isFinite(Date.parse(approval.createdAt)) &&
                      <> · <time dateTime={approval.createdAt}>{approvalDate().format(new Date(approval.createdAt))}</time></>}</small></span>
                  {approval.originalAppOnly ? <small>{t("webworkspace.approval.originalAppOnly")}</small> : <div className="friends-actions">
                    {canReview && <button type="button" className="web-button" aria-expanded={reviewOpen}
                      disabled={Boolean(reviewing && !reviewOpen)} data-testid="web-owned-approval-review-open"
                      onClick={event => {
                        openButton.current = event.currentTarget;
                        setNotice(undefined);
                        setReviewing({ actorCode, sourceId: item.source.id, approval });
                      }}>{t("webworkspace.approval.action.details")}</button>}
                    <a className="web-button" data-testid="web-owned-approval-open"
                      href={`/app?workspace=${encodeURIComponent(`${item.source.id}.${approval.agentId}`)}&thread=${encodeURIComponent(approval.threadId)}`}>
                      {t("webworkspace.approval.action.openConversation")}
                    </a>
                  </div>}
                </div>
              </li>;
            })}</ul>)}
        </section>)}
    {reviewing?.actorCode === actorCode && (previews === undefined || sourceStillShares) &&
      <WebOwnedApprovalReview key={JSON.stringify([actorCode, reviewing.sourceId, reviewing.approval.id])}
        actorCode={actorCode} sourceId={reviewing.sourceId} approval={reviewing.approval}
        sourceAvailable={reviewSource?.source.webApprovalDecisions?.online === true} approvalStillPending={Boolean(approvalStillPending)}
        onClose={closeReview} onFinish={receipt => finishReview(reviewing.sourceId, reviewing.approval.id, receipt)}
        onSessionChanged={onSessionChanged} />}
  </section>;
}
