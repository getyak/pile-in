import { useEffect, useRef, useState } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { ContactIdentity } from "./ContactIdentity";
import { SentAgentRequests } from "./SentAgentRequests";
import { RequestError } from "./api";
import { friendAction, friendError, readFriendDecision, type FriendDecisionReply } from "./friend-api";
import { useFriendsAccount } from "./FriendsAccount";
import { applyFriendDecision } from "./friends-account-state";
import { ReceivedAgentInvitations } from "./ReceivedAgentInvitations";
import { WebOwnedApprovalPreviews } from "./WebOwnedApprovalPreviews";
import { WebAgentAccessRequests } from "./WebAgentAccessRequests";

type Decision =
  | { action: "respond"; code: string; version: number; decision: "accept" | "decline" }
  | { action: "group-answer"; groupId: string; decision: "join" | "decline" };

const friendKey = (code: string, version: number) => `friend:${code}:${version}`;
const groupKey = (id: string) => `group:${id}`;

export function WebFriendRequests({ actorCode, onSessionChanged }: {
  actorCode: string; onSessionChanged: () => void;
}) {
  useI18n();
  const { state, error: accountError, getSnapshot, setState, refresh } = useFriendsAccount();
  const [busy, setBusy] = useState(false);
  const [decisionError, setDecisionError] = useState("");
  const [notice, setNotice] = useState("");
  const [reloadVersion, setReloadVersion] = useState(0);
  const [committed, setCommitted] = useState<ReadonlySet<string>>(() => new Set());
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => { void refresh(); }, [refresh]);

  const matchesAccount = () => {
    const current = getSnapshot().state;
    return current?.auth?.signedIn === true && current.profile?.code === actorCode;
  };

  const decide = async (decision: Decision) => {
    if (busy || !matchesAccount() || getSnapshot().state?.requestActors !== true) return;
    const key = decision.action === "respond" ? friendKey(decision.code, decision.version) : groupKey(decision.groupId);
    if (committed.has(key)) return;
    const { action, ...fields } = decision;
    setBusy(true);
    setDecisionError("");
    setNotice("");
    try {
      const reply = await friendAction<FriendDecisionReply>(action, { ...fields, actorCode });
      if (!matchesAccount()) return;
      const result = fields.decision === "decline" ? t("requests.friend.declined") : t("requests.friend.accepted");
      if (decision.action === "respond") {
        const receipt = readFriendDecision(reply, decision.code, decision.version, decision.decision);
        setState(current => applyFriendDecision(current, actorCode, receipt));
        setNotice(result);
        void refresh({ fresh: true });
      } else {
        const fresh = await refresh({ fresh: true });
        if (!matchesAccount()) return;
        // A room the account still lists as invited was not answered, so it has to stay available for another try.
        if (fresh?.rooms?.some(room => room.id === decision.groupId && room.membership === "invited")) {
          setDecisionError(t("requests.friend.retryInvitation"));
        } else {
          setCommitted(current => new Set(current).add(key));
          setNotice(fresh ? result : t("requests.friend.listResync", { result }));
        }
      }
      heading.current?.focus();
    } catch (error) {
      if (!matchesAccount()) return;
      if (error instanceof RequestError && (error.status === 401 || error.code === "friend_login_changed")) {
        onSessionChanged();
        return;
      }
      setDecisionError(friendError(error));
      await refresh({ fresh: true });
      if (matchesAccount()) heading.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  if (!state || state.profile?.code !== actorCode || state.auth?.signedIn !== true) return null;

  const requests = state.relationships.filter(item => item.state === "pending" && item.direction === "incoming" &&
    !committed.has(friendKey(item.person.code, item.version)));
  const invitations = (state.rooms ?? []).filter(room => room.membership === "invited" && !committed.has(groupKey(room.id)));
  const canDecide = state.requestActors === true;

  return <main className="web-page web-requests" data-testid="web-requests">
    <div className="web-page-inner">
      <header className="web-page-header web-requests-header">
        <h1 ref={heading} tabIndex={-1}>{t("webworkspace.nav.requests")}</h1>
        <button type="button" className="web-button" data-testid="web-requests-refresh" disabled={busy} onClick={() => {
          setDecisionError("");
          setNotice("");
          setReloadVersion(current => current + 1);
          void refresh({ fresh: true });
        }}>{t("quicktools.action.refresh")}</button>
      </header>
      <div className="friends-panel">
        {(decisionError || accountError) && <p role="alert" className="friends-error">{decisionError || accountError}</p>}
        {(notice || busy) && <p role="status" className="friends-notice">{busy ? t("requests.friend.handling") : notice}</p>}
        {!requests.length && !invitations.length && !accountError &&
          <section className="friends-list" aria-labelledby="web-friend-requests-empty-title" data-testid="web-requests-empty">
            <h2 id="web-friend-requests-empty-title">{t("requests.friend.emptyHeading")}</h2>
            <p className="friends-muted">{t("requests.friend.empty")}</p>
          </section>}
        {requests.length > 0 && <section className="friends-list" aria-labelledby="web-friend-requests-title">
          <h2 id="web-friend-requests-title">{t("approvals.relationship.category.people")}</h2>
          {requests.map(item => <div className="friends-row" key={item.person.code}
            data-testid={`web-friend-request-${item.person.code}`}>
            <ContactIdentity code={item.person.code} name={item.person.name} />
            {canDecide ? <div className="friends-actions">
              <button type="button" className="friends-button primary" disabled={busy} aria-label={t("requests.friend.acceptRequest", { name: item.person.name })}
                data-testid="web-friend-request-accept"
                onClick={() => void decide({ action: "respond", code: item.person.code, version: item.version, decision: "accept" })}>{t("approvals.relationship.accept")}</button>
              <button type="button" className="friends-button" disabled={busy} aria-label={t("requests.friend.declineRequest", { name: item.person.name })}
                data-testid="web-friend-request-decline"
                onClick={() => void decide({ action: "respond", code: item.person.code, version: item.version, decision: "decline" })}>{t("approvals.relationship.decline")}</button>
            </div> : <a className="web-button" href="/app?view=contacts">{t("requests.friend.handleInContacts")}</a>}
          </div>)}
        </section>}
        {invitations.length > 0 && <section className="friends-list" aria-labelledby="web-group-invitations-title">
          <h2 id="web-group-invitations-title">{t("approvals.relationship.category.groups")}</h2>
          {invitations.map(room => {
            const inviter = state.relationships.find(item => item.person.code === room.owner)?.person.name ?? room.owner;
            return <div className="friends-row" key={room.id} data-testid={`web-group-invitation-${room.id}`}>
              <span><strong>{room.title}</strong><small>{t("requests.friend.invitedYou", { inviter })}</small></span>
              {canDecide ? <div className="friends-actions">
                <button type="button" className="friends-button primary" disabled={busy} aria-label={t("requests.friend.joinRoom", { title: room.title })}
                  data-testid="web-group-invitation-join"
                  onClick={() => void decide({ action: "group-answer", groupId: room.id, decision: "join" })}>{t("friends.groups.join")}</button>
                <button type="button" className="friends-button" disabled={busy} aria-label={t("requests.friend.declineRoom", { title: room.title })}
                  data-testid="web-group-invitation-decline"
                  onClick={() => void decide({ action: "group-answer", groupId: room.id, decision: "decline" })}>{t("approvals.relationship.decline")}</button>
              </div> : <a className="web-button" href={`/app?group=${encodeURIComponent(room.id)}`}>{t("requests.friend.openInvitation")}</a>}
            </div>;
          })}
        </section>}
        <ReceivedAgentInvitations actorCode={actorCode} revision={state.revision} scope="pending" reloadVersion={reloadVersion} onSessionChanged={onSessionChanged} />
        {state.cardAccessApprovals && <WebAgentAccessRequests key={`access:${actorCode}`} actorCode={actorCode}
          revision={state.revision} reloadVersion={reloadVersion} onSessionChanged={onSessionChanged} />}
        {state.cardSentRequests && <SentAgentRequests key={`sent:${actorCode}`} actorCode={actorCode} revision={state.revision}
          reloadVersion={reloadVersion} onSessionChanged={onSessionChanged} />}
        <WebOwnedApprovalPreviews key={actorCode} actorCode={actorCode} reloadVersion={reloadVersion} onSessionChanged={onSessionChanged} />
      </div>
    </div>
  </main>;
}
