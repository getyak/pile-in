import { useEffect, useRef, useState } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { api, key, RequestError } from "./api";
import { Modal } from "./ConversationPanels";
import type { FriendRoomSummary } from "./FriendsGroups";

export type WorkspaceExcerpt = { path: string; revision: number; start: number; end: number; text: string };
type GroupAudience = {
  room: FriendRoomSummary;
  people: { code: string; name: string }[];
  shareAudience: string;
};
type FriendsState = { origin?: string; profile: { code: string } | null; auth?: { signedIn: boolean }; rooms?: FriendRoomSummary[] };
type ExcerptReview = { audience: GroupAudience; clientId: string; storageKey: string };
const errorText = (error: unknown) => error instanceof Error ? error.message : t("workdirs.excerpt.shareUnconfirmed");

async function approvalStorageKey(approval: unknown) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(approval)));
  return "agentroom.workspace-excerpt." + Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

function pendingShare(storageKey: string, next?: string | null) {
  try {
    if (next === null) localStorage.removeItem(storageKey);
    else if (next) localStorage.setItem(storageKey, next);
    const value = localStorage.getItem(storageKey);
    if (value && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)) return value;
  } catch { /* The current dialog can still retry when local preferences are unavailable. */ }
  return null;
}

export function WorkspaceExcerptShare({ endpoint, excerpt, onClose, onShared, onSourceChanged }: {
  endpoint: string;
  excerpt: WorkspaceExcerpt;
  onClose: () => void;
  onShared: (title: string) => void;
  onSourceChanged: () => void;
}) {
  useI18n();
  const [friends, setFriends] = useState<FriendsState | null>(null);
  const [groupId, setGroupId] = useState("");
  const [review, setReview] = useState<ExcerptReview | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loadingAudience, setLoadingAudience] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [staleSource, setStaleSource] = useState(false);
  const [error, setError] = useState("");
  const busyRef = useRef(false);
  const mounted = useRef(false);
  const actorCode = friends?.auth?.signedIn ? friends.profile?.code : undefined;
  const friendsOrigin = friends?.origin;
  const rooms = friends?.rooms?.filter(room => room.membership === "joined") ?? [];

  useEffect(() => {
    let cancelled = false;
    mounted.current = true;
    void api<FriendsState>("/friends").then(state => { if (!cancelled) setFriends(state); })
      .catch(error => { if (!cancelled) setError(errorText(error)); });
    return () => { cancelled = true; mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!groupId || !actorCode) return;
    let cancelled = false;
    setLoadingAudience(true);
    void api<GroupAudience>("/friends", { action: "group-view", groupId, actorCode }).then(async audience => {
      if (cancelled) return;
      if (audience.room.id !== groupId || !audience.shareAudience || !audience.people.some(person => person.code === actorCode)) {
        setError(t("workdirs.excerpt.membersUnverified"));
        return;
      }
      // Persist only an opaque digest and request ID. The selected text stays in the workspace.
      const storageKey = await approvalStorageKey([friendsOrigin, actorCode, endpoint, excerpt, groupId, audience.shareAudience]);
      if (cancelled) return;
      const pendingId = pendingShare(storageKey);
      setUncertain(Boolean(pendingId));
      setReview({ audience, storageKey, clientId: pendingId ?? key() });
    }).catch(error => { if (!cancelled) setError(errorText(error)); })
      .finally(() => { if (!cancelled) setLoadingAudience(false); });
    return () => { cancelled = true; };
  }, [actorCode, endpoint, excerpt, friendsOrigin, groupId, refresh]);

  async function publish() {
    if (busyRef.current || !review || !actorCode || staleSource) return;
    const { audience, clientId, storageKey } = review;
    busyRef.current = true;
    setBusy(true);
    setError("");
    pendingShare(storageKey, clientId);
    try {
      await api(`${endpoint}/share-excerpt`, {
        ...excerpt, actorCode, groupId: audience.room.id, audienceVersion: audience.shareAudience, clientId,
      });
      pendingShare(storageKey, null);
      if (mounted.current) onShared(audience.room.title);
    } catch (error) {
      if (!mounted.current) return;
      setError(errorText(error));
      if (error instanceof RequestError && error.code === "group_share_audience_changed") {
        pendingShare(storageKey, null);
        setUncertain(false);
        setReview(null);
      } else if (error instanceof RequestError && error.code === "workspace_revision_conflict") {
        pendingShare(storageKey, null);
        setStaleSource(true);
        onSourceChanged();
      } else if (!(error instanceof RequestError) || error.status >= 500 || error.code === "friend_login_changed") {
        setUncertain(true);
      } else if (!uncertain) pendingShare(storageKey, null);
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return <Modal title={t("workdirs.excerpt.title")} className="im-dialog im-workspace-excerpt-dialog" onClose={() => { if (!busyRef.current) onClose(); }}>
    <div className="im-form im-workspace-excerpt" data-testid="im-workspace-excerpt">
      <pre dir="auto" data-testid="im-workspace-excerpt-preview">{excerpt.text}</pre>
      {!friends && !error && <p role="status">{t("workdirs.excerpt.loadingRooms")}</p>}
      {friends && !actorCode && <p role="status">{t("workdirs.excerpt.signInRequired")}</p>}
      {actorCode && (rooms.length ? <label className="im-agent-field">{t("workdirs.excerpt.shareTo")}
        <select value={groupId} data-testid="im-workspace-excerpt-room" disabled={busy || uncertain || staleSource}
          onChange={event => { setReview(null); setError(""); setLoadingAudience(false); setGroupId(event.target.value); }}>
          <option value="">{t("workdirs.excerpt.pickRoom")}</option>
          {rooms.map(room => <option key={room.id} value={room.id}>{room.title}</option>)}
        </select>
      </label> : <p role="status">{t("workdirs.excerpt.noRoom")}</p>)}
      {loadingAudience && <p role="status">{t("workdirs.excerpt.checkingMembers")}</p>}
      {review && <div className="im-workspace-excerpt-audience">
        <p>{t("workdirs.excerpt.audience")}</p>
        <ul data-testid="im-workspace-excerpt-audience">
          {review.audience.people.map(person => <li key={person.code}><bdi>{person.name}</bdi> <small>{person.code}</small></li>)}
        </ul>
      </div>}
      {error && <p className="im-agent-error" role="alert" data-testid="im-workspace-excerpt-error">{error}</p>}
      {uncertain && <p role="status">{t("workdirs.excerpt.uncertain")}</p>}
      <div className="im-agent-actions">
        {groupId && !loadingAudience && !review && error && <button className="im-secondary" type="button" data-testid="im-workspace-excerpt-refresh"
          onClick={() => { setError(""); setRefresh(value => value + 1); }}>{t("workdirs.excerpt.recheckMembers")}</button>}
        <button className="im-primary" type="button" data-testid="im-workspace-excerpt-confirm"
          disabled={!review || busy || staleSource} onClick={() => void publish()}>{busy ? t("matrixagentcard.action.sending") : uncertain ? t("workdirs.excerpt.retryAndCheck") : t("workdirs.excerpt.confirm")}</button>
      </div>
    </div>
  </Modal>;
}
