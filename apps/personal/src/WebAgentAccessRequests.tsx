import { useEffect, useRef, useState } from "react";
import { activeLocale, dateTimeFormat, t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { api, RequestError } from "./api";
import { friendError } from "./friend-api";
import { useFriendsAccount } from "./FriendsAccount";
import { webSessionChanged } from "./web-agent-api";

type Decision = "once" | "1d" | "7d" | "30d" | "deny";
type AccessStatus = "pending" | "approved" | "denied" | "withdrawn" | "expired";
type Audience = "public" | "friend" | "email";
const optionLabels: Record<Decision, MessageId> = {
  once: "requests.access.option.once",
  "1d": "sharing.visitor.choice.1d",
  "7d": "sharing.visitor.choice.7d",
  "30d": "sharing.visitor.choice.30d",
  deny: "requests.access.option.deny",
};
const statusLabels: Record<AccessStatus, MessageId> = {
  pending: "approvals.mode.pending", approved: "requests.access.status.approved",
  denied: "approvals.status.declined", withdrawn: "approvals.status.withdrawn", expired: "requests.access.status.lapsed",
};
const audienceLabels: Record<Audience, MessageId> = {
  public: "sharing.audience.publicLink", friend: "requests.access.audience.friend", email: "requests.access.audience.email",
};
type Cursor = { createdAt: number; id: string };
type AccessRequest = {
  requestId: string; conversationId: string; agentName: string; audience: Audience; requester: string;
  summary: string; requestedAt: number; shareExpiresAt: number | null;
  status: AccessStatus; decision?: Decision; decidedAt?: number; expiresAt?: number;
};
type Page = { requests: AccessRequest[]; nextCursor?: Cursor };
type Receipt = { requestId: string; decision: Decision; decidedAt: number; expiresAt?: number };
type Review = { request: AccessRequest; decision: Decision | ""; submitted: boolean };
const date = (time: number) => dateTimeFormat(activeLocale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(time));
const call = <T,>(action: string, fields: Record<string, unknown>, signal?: AbortSignal) =>
  api<T>("/friends", { action, ...fields }, "POST", signal);

export function WebAgentAccessRequests({ actorCode, revision, reloadVersion, onSessionChanged }: {
  actorCode: string; revision?: number; reloadVersion: number; onSessionChanged: () => void;
}) {
  useI18n();
  const { getSnapshot, browserAuthEpoch } = useFriendsAccount();
  const [scope, setScope] = useState<"pending" | "history">("pending");
  const [before, setBefore] = useState<Cursor>();
  const [page, setPage] = useState<Page>();
  const [review, setReview] = useState<Review>();
  const [readError, setReadError] = useState("");
  const [decisionError, setDecisionError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const mutation = useRef<AbortController>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const current = () => {
    const snapshot = getSnapshot();
    return snapshot.browserAuthEpoch === browserAuthEpoch && snapshot.state?.auth?.signedIn === true &&
      snapshot.state.profile?.code === actorCode;
  };

  useEffect(() => () => mutation.current?.abort(), [actorCode, browserAuthEpoch]);
  useEffect(() => {
    const controller = new AbortController();
    const live = () => !controller.signal.aborted && getSnapshot().browserAuthEpoch === browserAuthEpoch &&
      getSnapshot().state?.profile?.code === actorCode && getSnapshot().state?.auth?.signedIn === true;
    void call<Page>("card-access-requests", { actorCode, status: scope, ...(before && { before }) }, controller.signal)
      .then(next => {
        if (!live()) return;
        setPage(next);
        setReadError("");
      }, error => {
        if (!live()) return;
        if (webSessionChanged(error)) {
          setPage(undefined);
          setReview(undefined);
          onSessionChanged();
        } else {
          setReadError(friendError(error));
        }
      });
    return () => controller.abort();
  }, [actorCode, before, browserAuthEpoch, getSnapshot, onSessionChanged, refresh, reloadVersion, revision, scope]);
  useEffect(() => {
    const wake = () => {
      if (!document.hidden) setRefresh(value => value + 1);
    };
    const interval = window.setInterval(wake, 30_000);
    document.addEventListener("visibilitychange", wake);
    return () => { window.clearInterval(interval); document.removeEventListener("visibilitychange", wake); };
  }, []);

  const changeScope = (next: typeof scope) => {
    if (next === scope) return;
    setReview(undefined);
    setDecisionError("");
    setReadError("");
    setBefore(undefined);
    setPage(undefined);
    setScope(next);
  };
  const decide = async (draft: Review) => {
    if (!draft.decision || mutation.current || !current()) return;
    const { request, decision } = draft;
    const controller = new AbortController();
    mutation.current = controller;
    setReview({ ...draft, submitted: true });
    setDecisionError("");
    setNotice("");
    setBusy(true);
    try {
      const { receipt } = await call<{ receipt: Receipt }>("card-access-answer", {
        actorCode, requestId: request.requestId, conversationId: request.conversationId, decision,
        expectedShareExpiresAt: request.shareExpiresAt,
      }, controller.signal);
      if (!current() || controller.signal.aborted) return;
      const { expiresAt } = receipt;
      const hasDeadline = typeof expiresAt === "number" && Number.isFinite(expiresAt);
      if (receipt.requestId !== request.requestId || receipt.decision !== decision ||
          !Number.isFinite(receipt.decidedAt) || (decision === "deny" ? expiresAt !== undefined : !hasDeadline)) {
        throw new Error(t("requests.access.error.receipt"));
      }
      setNotice(expiresAt === undefined ? t("requests.access.declined") : t("requests.access.approved", { date: date(expiresAt) }));
      setPage(previous => previous && { ...previous, requests: previous.requests.filter(item => item.requestId !== request.requestId) });
      setReview(undefined);
      setRefresh(value => value + 1);
      heading.current?.focus();
    } catch (error) {
      if (!current() || controller.signal.aborted) return;
      if (webSessionChanged(error)) {
        setPage(undefined);
        setReview(undefined);
        onSessionChanged();
      } else {
        setDecisionError(friendError(error));
        if (error instanceof RequestError && [403, 404, 409].includes(error.status)) {
          setReview(undefined);
          setRefresh(value => value + 1);
          heading.current?.focus();
        }
      }
    } finally {
      mutation.current = null;
      if (current() && !controller.signal.aborted) setBusy(false);
    }
  };

  if (!current()) return null;
  return <section className="friends-list web-agent-access" aria-labelledby="web-agent-access-heading" data-testid="web-agent-access">
    <h2 id="web-agent-access-heading" tabIndex={-1} ref={heading}>{t("requests.access.heading")}</h2>
    <div className="friends-actions" role="group" aria-label={t("requests.access.scopeLabel")}>
      <button type="button" className="web-button" aria-pressed={scope === "pending"} disabled={busy}
        data-testid="web-agent-access-pending" onClick={() => changeScope("pending")}>{t("approvals.mode.pending")}</button>
      <button type="button" className="web-button" aria-pressed={scope === "history"} disabled={busy}
        data-testid="web-agent-access-history" onClick={() => changeScope("history")}>{t("approvals.mode.history")}</button>
    </div>
    {notice && <p className="friends-notice" role="status" data-testid="web-agent-access-receipt">{notice}</p>}
    {decisionError && <p className="friends-error" role="alert">{decisionError}</p>}
    {readError && <p className="friends-error" role="alert">{readError}</p>}
    {!page && !readError && <p className="friends-muted" role="status">{t("requests.sent.loading")}</p>}
    {page?.requests.length === 0 && <p className="friends-muted">{scope === "pending" ? t("requests.access.emptyPending") : t("requests.access.emptyHistory")}</p>}
    {page?.requests.map(item => <article className="friends-row" key={item.requestId}
      data-testid="web-agent-access-row" data-request-id={item.requestId} data-status={item.status}>
      <span><strong>{item.agentName}</strong>
        <small>{item.requester} · {t(audienceLabels[item.audience])} · {date(item.requestedAt)}</small>
        <small className="web-agent-access-summary" dir="auto">{item.summary}</small>
        {item.status !== "pending" && <small>{t(statusLabels[item.status])}{item.expiresAt !== undefined && ` · ${t("requests.access.originalUntil", { date: date(item.expiresAt) })}`}</small>}
        {item.decidedAt !== undefined && <small>{t("requests.sent.handledAt", { date: date(item.decidedAt) })}</small>}
      </span>
      {item.status === "pending" && <button type="button" className="web-button" aria-expanded={review?.request.requestId === item.requestId}
        disabled={Boolean(review) || busy} data-testid="web-agent-access-review-open" onClick={() => {
          setReview({ request: item, decision: "", submitted: false });
          setNotice("");
          setDecisionError("");
          requestAnimationFrame(() => reviewHeading.current?.focus());
        }}>{t("matrixagentcard.action.viewRequest")}</button>}
    </article>)}
    {review && <section className="web-owned-approval-review" aria-labelledby="web-agent-access-review-heading" data-testid="web-agent-access-review">
      <header>
        <h3 id="web-agent-access-review-heading" tabIndex={-1} ref={reviewHeading}>{review.request.agentName}</h3>
        <button type="button" className="web-button" disabled={busy} onClick={() => {
          setReview(undefined); setDecisionError(""); heading.current?.focus();
        }}>{t("webchat.chat.backButton")}</button>
      </header>
      <dl>
        <div><dt>{t("requests.access.requester")}</dt><dd>{review.request.requester}</dd></div>
        <div><dt>{t("requests.access.firstQuestion")}</dt><dd dir="auto">{review.request.summary}</dd></div>
        {review.request.shareExpiresAt !== null && <div><dt>{t("requests.access.shareDeadline")}</dt><dd>{date(review.request.shareExpiresAt)}</dd></div>}
      </dl>
      <label className="friends-field">{t("requests.access.decisionLabel")}
        <select value={review.decision} disabled={review.submitted} data-testid="web-agent-access-choice"
          onChange={event => setReview({ ...review, decision: event.target.value as Review["decision"] })}>
          <option value="">{t("requests.access.decisionPlaceholder")}</option>
          {Object.entries(optionLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </select>
      </label>
      <div className="friends-actions">
        <button type="button" className="web-button web-button-primary" disabled={busy || !review.decision}
          data-testid="web-agent-access-confirm" onClick={() => void decide(review)}>
          {busy ? t("requests.access.submitting") : review.submitted ? t("webworkspace.review.retryDecision") : t("requests.access.confirmDecision")}
        </button>
      </div>
    </section>}
    {(before || page?.nextCursor) && <div className="friends-actions">
      {before && <button type="button" className="web-button" disabled={busy || Boolean(review)}
        onClick={() => { setBefore(undefined); setPage(undefined); }}>{t("requests.sent.backToLatest")}</button>}
      {page?.nextCursor && <button type="button" className="web-button" disabled={busy || Boolean(review)}
        data-testid="web-agent-access-more" onClick={() => { setBefore(page.nextCursor); setPage(undefined); }}>{t("requests.sent.showEarlier")}</button>}
    </div>}
  </section>;
}
