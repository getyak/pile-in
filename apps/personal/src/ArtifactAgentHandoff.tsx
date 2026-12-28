import { useRef, useState } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { api, key } from "./api";
import { Modal } from "./ConversationPanels";
import type { ArtifactHandoffDraft } from "./conversation-state";
import type { Contact, ThreadSummary } from "./types";
import { isSharedAgentHarness } from "../server/local-harness.mjs";

type Props = {
  artifactId: string;
  title: string;
  revisionId: string;
  versionNumber: number;
  contacts: Contact[];
  threads: ThreadSummary[];
  onClose: () => void;
  onDiscuss: (threadId: string, text: string, handoff: ArtifactHandoffDraft, prepareOnly?: boolean) => Promise<void>;
};

export function ArtifactAgentHandoff({ artifactId, title, revisionId, versionNumber, contacts, threads, onClose, onDiscuss }: Props) {
  useI18n();
  const agents = contacts.filter(contact => contact.kind === "agent" && contact.availability === "ready" && !contact.systemRole
    && !contact.externalGuest && !contact.groupLegacy && contact.added !== false && Number.isSafeInteger(contact.version)
    && contact.execution?.runtime?.protocol !== "acp" && contact.binding?.type === "local" && isSharedAgentHarness(contact.binding.localAgentId));
  const groups = threads.filter(thread => thread.kind === "group" && !thread.taskTeam && thread.version !== undefined
    && thread.memberIds?.includes("self") && agents.some(agent => thread.memberIds?.includes(agent.id)));
  const [destination, setDestination] = useState("direct");
  const [newChatRequest, setNewChatRequest] = useState(key);
  const [agentId, setAgentId] = useState(agents[0]?.id || "");
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shareRequests = useRef(new Map<string, string>());
  const group = groups.find(thread => thread.id === destination);
  const groupAgents = group ? agents.filter(agent => group.memberIds?.includes(agent.id)) : agents;
  const agent = groupAgents.find(candidate => candidate.id === agentId) || groupAgents[0];
  const audience = group?.memberIds || (agent ? ["self", agent.id] : []);
  const names = audience.map(id => id === "self" ? t("creation.scope.you") : contacts.find(contact => contact.id === id)?.name || id);

  const prepare = async () => {
    if (!agent || !request.trim()) return;
    setBusy(true);
    setError("");
    try {
      const target = group || await api<ThreadSummary>("/chats", {
        kind: "direct", memberIds: [agent.id], clientId: newChatRequest,
      });
      const handoff = { artifactId, revisionId, agentId: agent.id, title, versionNumber };
      const draftText = t("library.handoff.draft", { handle: agent.handle, title, number: versionNumber, request: request.trim() });
      await onDiscuss(target.id, draftText, handoff, true);
      const shareKey = `${target.id}:${target.version}:${revisionId}:${agent.id}:${agent.version}`;
      const shareRequestId = shareRequests.current.get(shareKey) || key();
      shareRequests.current.set(shareKey, shareRequestId);
      await api(`/library/artifacts/${artifactId}/share`, {
        threadId: target.id, revisionId, follow: false, paths: ["**"], expectedThreadVersion: target.version, clientId: shareRequestId,
        handoffAgent: { id: agent.id, version: agent.version },
      });
      await onDiscuss(target.id, draftText, handoff);
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("library.error.handoff"));
    } finally {
      setBusy(false);
    }
  };

  return <Modal title={t("artifactworkspace.action.agentEdit")} className="im-dialog artifact-dialog" onClose={() => { if (!busy) onClose(); }}>
    <form className="artifact-handoff" onSubmit={event => { event.preventDefault(); void prepare(); }}>
      <p className="artifact-handoff-version">{t("library.handoff.version", { title, number: versionNumber })}</p>
      <label className="im-field">{t("library.handoff.chatLabel")}<select value={destination} disabled={busy} data-testid="artifact-agent-chat"
        onChange={event => {
          setDestination(event.target.value);
          setNewChatRequest(key());
        }}>
        <option value="direct">{t("library.handoff.directChat")}</option>
        {groups.map(thread => <option value={thread.id} key={thread.id}>{thread.title}</option>)}
      </select></label>
      <label className="im-field">Agent<select value={agent?.id || ""} disabled={busy || !groupAgents.length} data-testid="artifact-agent-contact"
        onChange={event => { setAgentId(event.target.value); setNewChatRequest(key()); }}>
        {!groupAgents.length && <option value="">{t("library.handoff.noAgent")}</option>}
        {groupAgents.map(contact => <option value={contact.id} key={contact.id}>{contact.name}</option>)}
      </select></label>
      <label className="im-field">{t("library.handoff.requestLabel")}<textarea value={request} maxLength={2000} required disabled={busy} rows={4}
        data-testid="artifact-agent-instruction" placeholder={t("library.handoff.requestPlaceholder")} onChange={event => setRequest(event.target.value)} /></label>
      {names.length > 0 && <p className="im-field-hint">{t("library.handoff.shareHint", { names: names.join(t("creation.listSeparator")) })}</p>}
      {error && <p className="im-error" role="alert">{error}</p>}
      <button type="submit" className="im-primary" disabled={busy || !agent || !request.trim()} data-testid="artifact-agent-prepare">
        {busy ? t("connections.oauth.preparing") : t("library.handoff.share")}
      </button>
    </form>
  </Modal>;
}
