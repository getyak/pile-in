import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Bot } from "lucide-react";
import { activeLocale, dateTimeFormat, t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { usePendingAction } from "./use-pending-action";
import { AgentShareGuideContent } from "./AgentShareOnboarding";
import { Avatar } from "./ContactAvatar";
import { sharedAgentPortrait } from "./SharedAgentProfile";
import { api, RequestError } from "./api";
import { friendError } from "./friend-api";
import { readFriendShareUrl } from "./friend-share-links";
import { useFriendsAccount } from "./FriendsAccount";
import type { FriendsState } from "./Friends";
import { SyncedFriendContactPreferences } from "./FriendContactPreferences";
import { contactLabelNameKey } from "./ContactLabels";
import { answerReceivedAgent, receivedAgents, type ReceivedAgentInvitation, type ReceivedAgentPage, type ReceivedAgentStatus } from "./received-agent-api";
import { nextReceivedAgentExpiry, receivedAgentAccess } from "./received-agent-access";
import { receivedAgentResumeHref } from "./received-agent-resume";
import "./received-agent-invitations.css";

type Props = {
  actorCode: string;
  revision?: number;
  owner?: ReceivedAgentInvitation["owner"];
  profileRoster?: boolean;
  hideWhenEmpty?: boolean;
  hasProfileAgentNames?: boolean;
  scope?: "pending";
  reloadVersion?: number;
  onSessionChanged?: () => void;
  onOpen?: (url: string, invitation: ReceivedAgentInvitation) => void | Promise<void>;
  receivedAgentResume?: true;
};
const statusLabel: Record<ReceivedAgentStatus, MessageId> = {
  pending: "requests.invitation.status.pending", accepted: "requests.invitation.status.accepted",
  declined: "approvals.status.declined", awaiting_approval: "requests.invitation.status.awaitingApproval",
  denied: "requests.invitation.status.denied", expired: "requests.invitation.status.expired",
};
const expiryFormat = () => dateTimeFormat(activeLocale(), { dateStyle: "medium", timeStyle: "short" });
const grantDateFormat = () => dateTimeFormat(activeLocale(), { dateStyle: "medium", timeStyle: "medium" });

function ReceivedAgentPortrait({ agent }: { agent: ReceivedAgentInvitation["agent"] }) {
  return agent.profile ? <Avatar contact={sharedAgentPortrait(agent)} size="small" />
    : <span className="received-agent-icon" aria-hidden="true"><Bot size={18} /></span>;
}

function groupReceivedAgents(invitations: ReceivedAgentInvitation[]) {
  const agents = new Map<string, [ReceivedAgentInvitation, ...ReceivedAgentInvitation[]]>();
  for (const invitation of invitations) {
    const key = invitation.agent.id || invitation.id;
    const existing = agents.get(key);
    if (existing) existing.push(invitation);
    else agents.set(key, [invitation]);
  }
  return [...agents.values()];
}

type GrantHeading = { id: string; agent: ReceivedAgentInvitation["agent"] };

function presentGrant(invitation: ReceivedAgentInvitation, heading?: GrantHeading) {
  return {
    invitation, heading,
    channel: t(invitation.audience === "friend" ? "requests.channel.friend" : "requests.channel.email"),
    date: (heading ? grantDateFormat() : expiryFormat()).format(invitation.createdAt),
  };
}

function matchingGrantNumbers(grants: ReturnType<typeof presentGrant>[]) {
  const matches = new Map<string, Map<string, number>>();
  for (const { invitation, channel, date } of grants) {
    const name = invitation.agent.name.normalize().replace(/\s+/gu, " ").trim();
    const label = JSON.stringify([name, channel, date]);
    const group = matches.get(label) ?? new Map<string, number>();
    group.set(invitation.id, invitation.createdAt);
    matches.set(label, group);
  }
  const numbers = new Map<string, number>();
  for (const group of matches.values()) {
    if (group.size < 2) continue;
    const ordered = [...group].sort(([leftId, leftTime], [rightId, rightTime]) =>
      leftTime - rightTime || (leftId < rightId ? -1 : 1));
    ordered.forEach(([id], index) => numbers.set(id, index + 1));
  }
  return numbers;
}

export function ReceivedAgentInvitations(props: Props) {
  return <AccountInvitations key={JSON.stringify([props.actorCode, props.owner?.code, props.scope, props.profileRoster])} {...props} />;
}

function AccountInvitations({ actorCode, revision, owner, profileRoster, hideWhenEmpty, hasProfileAgentNames, onOpen, scope, reloadVersion, onSessionChanged, receivedAgentResume }: Props) {
  useI18n();
  const { state } = useFriendsAccount();
  const [page, setPage] = useState<ReceivedAgentPage>();
  const [error, setError] = useState("");
  const [available, setAvailable] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState("");
  const [editingOwner, setEditingOwner] = useState<string>();
  const [showHidden, setShowHidden] = useState(false);
  const [label, setLabel] = useState("");
  const [notice, setNotice] = useState("");
  const [accessTime, setAccessTime] = useState(Date.now);
  const grantContextPrefix = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const ownerCode = profileRoster ? owner?.code : undefined;
  const operation = useRef(false);
  const reconcileAfterOperation = useRef(false);
  const requestVersion = useRef(0);
  const loadedPages = useRef(1);
  const refresh = () => setAttempt(value => value + 1);
  // One read at a time. The retry reports progress until no read is open, and a second
  // activation while it is busy never restarts the read it is waiting for.
  const reads = useRef(0);
  const readDone = useRef<(() => void) | undefined>(undefined);
  const [retrying, startRetry] = usePendingAction();
  const endRead = useCallback(() => {
    reads.current = Math.max(0, reads.current - 1);
    if (reads.current > 0) return;
    const done = readDone.current;
    readDone.current = undefined;
    done?.();
  }, []);
  const retry = () => startRetry(() => new Promise<void>(resolve => {
    readDone.current = resolve;
    setAttempt(value => value + 1);
  }));
  const verifyPendingAccount = useCallback(async (signal?: AbortSignal) => {
    if (scope !== "pending") return true;
    const current = await api<FriendsState>("/friends", undefined, "GET", signal);
    if (current.auth?.signedIn && current.profile?.code === actorCode) return true;
    if (!signal?.aborted) onSessionChanged?.();
    return false;
  }, [actorCode, onSessionChanged, scope]);

  useEffect(() => { if (notice) heading.current?.focus(); }, [notice]);

  useEffect(() => {
    if (!page) return;
    let timer: number | undefined;
    const update = () => {
      const now = Date.now();
      setAccessTime(now);
      const next = nextReceivedAgentExpiry(page.invitations, now);
      if (next !== undefined) timer = window.setTimeout(update, Math.min(next - now, 2_147_483_647));
    };
    update();
    return () => window.clearTimeout(timer);
  }, [page]);

  useEffect(() => {
    const controller = new AbortController();
    const version = ++requestVersion.current;
    reads.current += 1;
    const refreshWindow = async () => {
      if (scope === "pending" && document.hidden) return;
      let next = await receivedAgents(actorCode, undefined, controller.signal, scope, ownerCode);
      for (let depth = 1; next.nextCursor && (ownerCode || depth < loadedPages.current); depth++) {
        const following = await receivedAgents(actorCode, next.nextCursor, controller.signal, scope, ownerCode);
        if (following.revision !== next.revision) { if (ownerCode && !controller.signal.aborted) setPage(undefined); return; }
        next = { ...following, invitations: [...next.invitations, ...following.invitations] };
      }
      if (!await verifyPendingAccount(controller.signal) || controller.signal.aborted || requestVersion.current !== version) return;
      setPage(next);
      setAvailable(true);
      setError("");
      // The retry control leaves with the error, so hand the keyboard user the heading.
      if (readDone.current) heading.current?.focus();
    };
    void refreshWindow().catch(error => {
      if (controller.signal.aborted || requestVersion.current !== version) return;
      if (error instanceof RequestError && error.code === "invalid_input") { setAvailable(false); return; }
      if (ownerCode || error instanceof RequestError && [401, 409].includes(error.status)) {
        setPage(undefined);
        if (scope === "pending" && error instanceof RequestError && (error.status === 401 || error.code === "friend_login_changed")) onSessionChanged?.();
      }
      setError(friendError(error));
    }).finally(endRead);
    return () => controller.abort();
  }, [actorCode, attempt, endRead, onSessionChanged, ownerCode, reloadVersion, revision, scope, verifyPendingAccount]);

  useEffect(() => {
    const reconcile = () => {
      if (!document.hidden && !operation.current) setAttempt(current => current + 1);
    };
    const visible = () => {
      if (document.hidden && scope === "pending") {
        requestVersion.current++;
        setPage(undefined);
      } else if (operation.current) {
        reconcileAfterOperation.current = true;
      } else reconcile();
    };
    const timer = window.setInterval(reconcile, 60_000);
    window.addEventListener("focus", reconcile);
    if (scope === "pending") document.addEventListener("visibilitychange", visible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", reconcile);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [scope]);

  const run = async (id: string, work: () => Promise<void>) => {
    if (operation.current) return;
    operation.current = true;
    setBusy(id);
    setError("");
    setNotice("");
    try { await work(); }
    catch (error) {
      if (error instanceof RequestError && [401, 409].includes(error.status)) {
        setPage(undefined);
        if (scope === "pending" && (error.status === 401 || error.code === "friend_login_changed")) onSessionChanged?.();
        refresh();
      }
      setError(friendError(error));
    } finally {
      operation.current = false;
      setBusy("");
      if (reconcileAfterOperation.current) {
        reconcileAfterOperation.current = false;
        if (!document.hidden) refresh();
      }
    }
  };
  const respond = (id: string, decision: "accept" | "decline") => run(id, async () => {
    const { invitation } = await answerReceivedAgent(actorCode, id, decision);
    if (!await verifyPendingAccount()) return;
    requestVersion.current++;
    setPage(current => current && { ...current, invitations: current.invitations.map(item => item.id === id ? invitation : item) });
    if (scope === "pending") setNotice(decision === "accept" ? t("requests.notice.accepted") : t("requests.notice.declined"));
    refresh();
  });
  const loadMore = () => run("more", async () => {
    if (!page?.nextCursor) return;
    const version = requestVersion.current;
    const next = await receivedAgents(actorCode, page.nextCursor, undefined, scope);
    if (!await verifyPendingAccount()) return;
    if (requestVersion.current !== version) return;
    if (next.revision !== page.revision) { refresh(); return; }
    loadedPages.current++;
    setPage({ ...next, invitations: [...page.invitations, ...next.invitations] });
  });

  const invitations = (page?.invitations ?? []).filter(item => (!owner || item.owner.code === owner.code) &&
    (scope !== "pending" || receivedAgentAccess(item, accessTime).status === "pending") &&
    (!ownerCode || item.status !== "declined" && !receivedAgentAccess(item, accessTime).shareExpired));
  const owners = new Map<string, { person: ReceivedAgentInvitation["owner"]; invitations: ReceivedAgentInvitation[] }>();
  for (const invitation of invitations) {
    const group = owners.get(invitation.owner.code);
    if (group) group.invitations.push(invitation);
    else owners.set(invitation.owner.code, { person: invitation.owner, invitations: [invitation] });
  }
  const preferences = new Map(state?.profile?.code === actorCode ? state.contactPreferences?.map(item => [item.code, item]) : []);
  const groups = [...owners.values()].sort((left, right) =>
    Number(Boolean(preferences.get(right.person.code)?.favorite)) - Number(Boolean(preferences.get(left.person.code)?.favorite)));
  const labels = new Map(groups.flatMap(group => preferences.get(group.person.code)?.labels ?? [])
    .map(name => [contactLabelNameKey(name), name]));
  const activeLabel = labels.has(label) ? label : "";
  const filtered = groups.filter(group => {
    const preference = preferences.get(group.person.code);
    return owner || scope === "pending" || ((showHidden || !preference?.hidden || editingOwner === group.person.code) &&
      (!activeLabel || preference?.labels.some(name => contactLabelNameKey(name) === activeLabel)));
  });

  const renderInvitation = ({ invitation, heading, channel, date }: ReturnType<typeof presentGrant>, ownerContextId: string | undefined, number?: number) => {
    const { id, agent, url } = invitation;
    const contextId = `${grantContextPrefix}-${id}`;
    const headingAgent = heading?.agent;
    const describedBy = [ownerContextId, headingAgent?.name === agent.name ? heading?.id : undefined, contextId]
      .filter(Boolean).join(" ");
    const numberLabel = number === undefined ? undefined : t("requests.share.number", { number });
    const actionName = (label: string) => numberLabel ? t("requests.label.withShare", { label, share: numberLabel }) : label;
    const { status, action, expiresAt, shareExpired, waitsForFirstApproval } = receivedAgentAccess(invitation, accessTime);
    const sameOriginLink = action && url && !onOpen && readFriendShareUrl(url, location.origin)?.kind === "card"
      ? receivedAgentResumeHref(invitation.conversationId, action, url, receivedAgentResume) : undefined;
    const actionLabel = action === "chat"
      ? (owner && !waitsForFirstApproval ? t("matrixagentcard.action.continueChat") : t("webworkspace.source.action.openChat"))
      : t("requests.action.viewAccess");
    const actionTestId = action === "chat" ? "received-agent-open" : "received-agent-access";
    return <div className="friends-row received-agent-row" key={id}
      data-testid="received-agent-row" data-invitation-id={id} data-status={status}
      data-share-cue={action === "chat" && !shareExpired ? agent.onboarding?.motion?.cue : undefined}>
      <div className="received-agent-identity">
        {!headingAgent && <ReceivedAgentPortrait agent={agent} />}
        <span id={contextId}>
          {agent.name !== headingAgent?.name && <strong>{agent.name}</strong>}
          {agent.description && agent.description !== headingAgent?.description && <small>{agent.description}</small>}
          <small>{channel} · <time dateTime={new Date(invitation.createdAt).toISOString()}>{date}</time></small>
          {numberLabel && <small data-testid="received-agent-share-number">{numberLabel}</small>}
          <small className="received-agent-state" data-testid="received-agent-access-state">{shareExpired ? t("requests.invitation.status.shareExpired")
            : status === "accepted" && waitsForFirstApproval ? t("requests.invitation.status.acceptedInvitation") : t(statusLabel[status])}</small>
          {invitation.requiresApproval && (status === "pending" || status === "accepted" && waitsForFirstApproval) &&
            <small data-testid="received-agent-approval-policy">{t("requests.invitation.approvalPolicy")}</small>}
          {expiresAt !== undefined && <small>{t("requests.invitation.chatUntil")} <time dateTime={new Date(expiresAt).toISOString()}
            data-testid="received-agent-access-expiry">{expiryFormat().format(expiresAt)}</time></small>}</span>
      </div>
      {shareExpired && invitation.cloudRenewal && <button type="button" className="friends-button" data-testid="cloud-request-renewal"
        disabled={Boolean(busy) || invitation.cloudRenewal === "requested"}
        onClick={() => void run(id, async () => {
          await api("/friends", { action: "cloud-request-renewal", actorCode, cardId: id });
          refresh();
        })}>
        {invitation.cloudRenewal === "requested"
          ? { en: "Requested", "zh-Hans": "已申请", "zh-Hant": "已申請", ja: "申請済み" }[activeLocale()]
          : { en: "Request renewal", "zh-Hans": "申请续期", "zh-Hant": "申請續期", ja: "延長を申請" }[activeLocale()]}
      </button>}
      {status === "pending" && !shareExpired && <AgentShareGuideContent guide={agent.onboarding} />}
      {status === "pending" ? <div className="friends-actions">
        <button type="button" className="friends-button primary" disabled={Boolean(busy)} data-testid="received-agent-accept" aria-label={actionName(t("requests.invitation.accept", { name: agent.name }))} aria-describedby={describedBy}
          onClick={() => void respond(id, "accept")}>{t("approvals.relationship.accept")}</button>
        <button type="button" className="friends-text" disabled={Boolean(busy)} data-testid="received-agent-decline" aria-label={actionName(t("requests.invitation.decline", { name: agent.name }))} aria-describedby={describedBy}
          onClick={() => void respond(id, "decline")}>{t("approvals.relationship.decline")}</button>
      </div> : sameOriginLink ? <a className="friends-button share-onboarding-cue" href={sameOriginLink} data-testid={actionTestId}
        aria-label={numberLabel ? actionName(actionLabel) : undefined} aria-describedby={describedBy}>{actionLabel}</a>
        : action && url && onOpen && <button type="button" className="friends-button share-onboarding-cue" disabled={Boolean(busy)} data-testid={actionTestId}
          aria-label={numberLabel ? actionName(actionLabel) : undefined} aria-describedby={describedBy}
          onClick={() => void run(id, async () => { await onOpen(url, invitation); })}>{actionLabel}</button>}
    </div>;
  };

  if (!available) return scope === "pending" ? <section className="friends-list" aria-label={t("requests.heading.invitations")}>
    <h2>{t("requests.heading.invitations")}</h2><a className="web-button" href="/app?view=agents">{t("requests.action.viewInAgents")}</a>
  </section> : null;
  if (ownerCode && !invitations.length && !error) return hasProfileAgentNames ? null :
    <p className="friends-muted" role="status">{page ? t("friends.profile.noSharedAgent") : t("requests.loading.shared")}</p>;
  if ((owner || hideWhenEmpty) && !invitations.length && !page?.nextCursor && !error) return null;
  const Heading = scope === "pending" ? "h2" : "h3";
  return <section className="friends-list received-agent-invitations" aria-label={t("requests.heading.invitations")} data-testid={scope === "pending" ? "web-agent-requests" : "received-agent-invitations"}>
    {!owner && <Heading ref={heading} tabIndex={-1} data-testid="received-agent-heading">{t("requests.heading.invitations")}</Heading>}
    {notice && <p className="friends-notice" role="status">{notice}</p>}
    {error && <div className="friends-actions"><p className="friends-error" role="alert">{error}</p>
      <button type="button" className="friends-text" data-testid="received-agent-retry"
        aria-disabled={retrying || undefined} aria-busy={retrying || undefined} onClick={retry}>{t("common.retry")}</button></div>}
    {!owner && !page && !error && <p className="friends-muted" role="status">{t("requests.loading.invitations")}</p>}
    {page && !invitations.length && !page.nextCursor && <p className="friends-muted">{scope === "pending" ? t("requests.empty.noPendingInvitations") : t("requests.empty.noInvitations")}</p>}
    {!scope && !owner && (labels.size > 0 || groups.some(group => preferences.get(group.person.code)?.hidden)) && <div className="friends-actions">
      {labels.size > 0 && <label>{t("requests.filter.label")} <select value={activeLabel} onChange={event => setLabel(event.target.value)}
        data-testid="received-agent-contact-filter"><option value="">{t("contacts.group.filterAll")}</option>
        {[...labels].map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>}
      {groups.some(group => preferences.get(group.person.code)?.hidden) && <button type="button" className="friends-text"
        aria-pressed={showHidden} onClick={() => setShowHidden(value => !value)}
        data-testid="received-agent-show-hidden">{showHidden ? t("friends.list.hideHidden") : t("friends.list.showHidden")}</button>}
    </div>}
    {filtered.map(group => {
      const ownerContextId = owner ? undefined : `${grantContextPrefix}-owner-${group.person.code}`;
      const shown = scope === "pending" ? group.invitations.map(invitation => [invitation] as const) : groupReceivedAgents(group.invitations);
      const cards = shown.map(grants => {
        const { agent, id } = grants[0];
        const heading = grants.length > 1 ? { agent, id: `${grantContextPrefix}-agent-${id}` } : undefined;
        return { agent, id, heading, grants: grants.map(invitation => presentGrant(invitation, heading)) };
      });
      const numbers = matchingGrantNumbers(cards.flatMap(card => card.grants));
      const render = (grant: ReturnType<typeof presentGrant>) => renderInvitation(grant, ownerContextId, numbers.get(grant.invitation.id));
      return <div key={group.person.code} data-testid="received-agent-owner" data-owner-code={group.person.code}>
        {!owner && <div className="friends-row">
          <div><h4>{preferences.get(group.person.code)?.alias || group.person.name}</h4>
            {preferences.get(group.person.code)?.labels.map(tag => <small className="friends-contact-label" key={tag}>{tag}</small>)}
          </div>
          {!scope && state?.profile?.code === actorCode && state.contactPreferences && <button type="button" className="friends-text"
            aria-expanded={editingOwner === group.person.code} data-testid="received-agent-owner-preferences"
            onClick={() => setEditingOwner(value => value === group.person.code ? undefined : group.person.code)}>{t("contacts.group.contactSettings")}</button>}
        </div>}
        {!owner && <p id={ownerContextId} className="received-agent-owner-code" data-testid="received-agent-owner-code">
          {t("requests.owner.label", { name: group.person.name })} · <bdi>{group.person.code}</bdi>
        </p>}
        {editingOwner === group.person.code && <SyncedFriendContactPreferences actorCode={actorCode} code={group.person.code} />}
        {scope === "pending" ? cards.flatMap(card => card.grants.map(render))
          : cards.map(({ agent, id, heading, grants }) => <article className="received-agent-card" key={agent.id || id} aria-label={agent.name}
            data-testid="received-agent-card" data-agent-id={agent.id}>
            {heading && <div className="received-agent-identity">
              <ReceivedAgentPortrait agent={agent} />
              <span><strong id={heading.id}>{agent.name}</strong>{agent.description && <small>{agent.description}</small>}</span>
            </div>}
            {grants.map(render)}
          </article>)}
      </div>;
    })}
    {page?.nextCursor && <button type="button" className="friends-button" disabled={Boolean(busy)} data-testid="received-agent-more"
      onClick={() => void loadMore()}>{busy === "more" ? t("webchat.search.loadingOlder") : t("requests.action.loadMore")}</button>}
  </section>;
}
