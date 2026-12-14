import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { Avatar, friendPersonPortrait } from "./ContactAvatar";
import { Modal } from "./ConversationPanels";
import { GroupPeople } from "./GroupPeople";
import type { MatrixGroupMember, MatrixGroupRoster, MatrixRoomSummary } from "./matrix-contract";
import { useI18n } from "./use-i18n";

export function groupPortraits(room: MatrixRoomSummary, own?: string) {
  return room.portraits?.map(member => friendPersonPortrait(member.mxid === own ? "self" : member.mxid, member.name));
}

export function MatrixGroupInfo({ room, own, roster, friends, invite, leave, agents, close }: {
  room: MatrixRoomSummary; own?: string; roster?: MatrixGroupRoster; friends: MatrixGroupMember[];
  invite(mxid: string, requestId?: string): Promise<void>; leave(): Promise<void>; agents(): void; close(): void;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<"joined" | "invite" | "requests">("joined");
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState<{ mxid: string; requestId?: string }[]>([]);
  useEffect(() => {
    if (!roster) return;
    const synced = new Set([...roster.joined, ...roster.invited, ...roster.requests].map(person => person.mxid));
    const pendingRequests = new Set(roster.requests.map(person => person.requestId));
    setSent(previous => previous.filter(person => person.requestId
      ? pendingRequests.has(person.requestId) : !synced.has(person.mxid)));
  }, [roster]);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState("");
  const invited = new Set([...(roster?.invited ?? []), ...sent.filter(person => !person.requestId)].map(person => person.mxid));
  const approved = new Set(sent.map(person => person.requestId));
  const unavailable = new Set([...(roster?.joined ?? []), ...(roster?.requests ?? [])].map(person => person.mxid));
  const candidates = [...new Map([...(roster?.invited ?? []), ...friends].map(person => [person.mxid, person])).values()]
    .filter(person => !unavailable.has(person.mxid));
  const requests = roster?.requests.filter(person => !approved.has(person.requestId)) ?? [];
  const section = roster?.canInvite ? tab : "joined";
  const people = section === "joined" ? roster?.joined : section === "requests" ? requests : candidates;
  async function perform(person?: MatrixGroupMember & { requestId?: string }) {
    setError("");
    setPending(true);
    try {
      if (person) {
        await invite(person.mxid, person.requestId);
        setSent(previous => [...previous, { mxid: person.mxid, requestId: person.requestId }]);
      } else await leave();
    } catch (problem) {
      setError(person ? t("timeline.search.inviteFailed") : problem instanceof Error ? problem.message : t("common.retry"));
    } finally { setPending(false); }
  }
  return <Modal title={t("timeline.search.groupInfo")} className="im-dialog matrix-group-info" onClose={close}>
    <div className="matrix-group-info-body" data-testid="matrix-group-info">
      <div className="matrix-group-identity">
        <Avatar group members={groupPortraits(room, own)} size="large" />
        <div><strong dir="auto">{room.title}</strong><small>{t("chatlist.row.encrypted")}{roster && " · " + t("friends.chat.memberCount", { count: roster.joined.length })}</small></div>
        <button type="button" className="im-text-button" onClick={agents} data-testid="matrix-group-info-agents"><Sparkles size={15} /> Agent</button>
      </div>
      <nav>
        <button type="button" aria-pressed={section === "joined"} data-testid="matrix-group-members" onClick={() => setTab("joined")}>{t("groupchat.tab.people")}</button>
        {roster?.canInvite && <>
          <button type="button" aria-pressed={section === "invite"} data-testid="matrix-group-invite" onClick={() => setTab("invite")}>{t("timeline.search.invite")}</button>
          {(requests.length > 0 || section === "requests") && <button type="button" aria-pressed={section === "requests"} data-testid="matrix-group-requests"
            onClick={() => setTab("requests")}>{t("timeline.search.requests")} · {requests.length}</button>}
        </>}
      </nav>
      {error && <p role="alert">{error}</p>}
      {!people ? <p role="status">{t("webchat.search.loading")}</p> : <GroupPeople key={section} people={people.map(person => ({
        key: person.mxid, name: person.name + " " + person.mxid,
        row: <div className="group-person">
          <Avatar contact={friendPersonPortrait(person.mxid === own ? "self" : person.mxid, person.name)} size="small" />
          <span><strong dir="auto">{person.name}</strong><small dir="ltr">{person.mxid}</small></span>
          {section !== "joined" && (section === "invite" && invited.has(person.mxid) ? <small>{t("timeline.search.invited")}</small> :
            <button type="button" className="im-text-button" disabled={pending} data-testid="matrix-group-send-invite"
              onClick={() => void perform(person)}>{t(section === "requests" ? "timeline.search.approve" : "groupchat.tab.invite")}</button>)}
        </div>,
      }))} />}
      <footer>
        {leaving && <button type="button" className="im-text-button" onClick={() => setLeaving(false)}>{t("common.cancel")}</button>}
        <button type="button" className="im-text-button group-leave" disabled={pending} data-testid="matrix-group-leave"
          onClick={() => leaving ? void perform() : setLeaving(true)}>{t(leaving ? "friends.group.confirmLeave" : "friends.group.leave")}</button>
      </footer>
    </div>
  </Modal>;
}
