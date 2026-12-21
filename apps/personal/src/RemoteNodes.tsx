import { useRef, useState, type ReactNode } from "react";
import { activeLocale, intlTag, t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { Plus, RefreshCw, Server, Trash2 } from "lucide-react";
import { presenceText } from "./contact-presence";
import { api, key } from "./api";
import type { RemoteNode } from "./types";

const unknownAvailability: MessageId = "nodes.availability.unknown";
const agentAvailability: Record<string, { rank: number; label: MessageId }> = {
  configured: { rank: 0, label: "nodes.availability.configured" },
  unknown: { rank: 1, label: unknownAvailability },
  configuration_required: { rank: 2, label: "nodes.availability.configurationRequired" },
  login_required: { rank: 2, label: "nodes.availability.loginRequired" },
  not_installed: { rank: 2, label: "nodes.availability.notInstalled" },
  withdrawn: { rank: 3, label: "nodes.availability.withdrawn" },
  unsupported: { rank: 4, label: "nodes.availability.unsupported" },
};
type RemoteAgent = RemoteNode["agents"][number];
// Older hosts can omit the name of a withdrawn agent. Sort by the same label we show.
const agentLabel = (agent: RemoteAgent) =>
  typeof agent.name === "string" && agent.name.trim() ? agent.name : agent.id;
const compareRemoteAgents = (a: RemoteAgent, b: RemoteAgent) =>
  (agentAvailability[a.availability]?.rank ?? 1) - (agentAvailability[b.availability]?.rank ?? 1) ||
  agentLabel(a).localeCompare(agentLabel(b), "zh-CN") || a.id.localeCompare(b.id);

export function RemoteNodes({ nodes, onRefresh, runFact }: { nodes: RemoteNode[]; onRefresh: () => Promise<void>; runFact: (connectionId: string) => ReactNode }) {
  useI18n();
  const [open, setOpen] = useState(false), [url, setUrl] = useState(""), [token, setToken] = useState("");
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [pasting, setPasting] = useState(false);
  const requestId = useRef(key()), pending = useRef(false);
  const perform = async (name: string, work: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true; setBusy(name); setError(""); setNotice("");
    try { await work(); }
    catch (e) { setError(e instanceof Error ? e.message : t("nodes.error.connect")); }
    finally { await onRefresh().catch(() => {}); pending.current = false; setBusy(""); }
  };
  const reset = () => { setOpen(false); setPasting(false); setToken(""); setUrl(""); requestId.current = key(); };
  return <section className="integration-section" aria-labelledby="connections-nodes-title" data-testid="personal-remote-nodes">
    <div className="integration-section-heading"><h3 id="connections-nodes-title">{t("nodes.title")}</h3><button type="button" className="text-button" disabled={Boolean(busy)} aria-expanded={open} data-testid="personal-node-add" onClick={() => open ? reset() : setOpen(true)}><Plus size={14} aria-hidden="true" />{t("nodes.invite")}</button></div>
    <p className="integration-intro">{t("nodes.intro")}</p>
    {nodes.map(node => <div key={node.id} data-testid="personal-node-row">
      <div className="integration-row"><div className="integration-symbol" aria-hidden="true"><Server size={19} /></div><div className="integration-copy"><strong>{node.name}</strong><p>{new URL(node.origin).host}</p>
        <p>{node.presence ? presenceText({ presence: node.presence }) : node.status === "reachable" ? t("nodes.lastCheck.reachable") : t("nodes.lastCheck.unreachable")}{node.checkedAt && ` · ${new Date(node.checkedAt).toLocaleString(intlTag(activeLocale()))}`}</p>
        {node.presence?.reason && <p>{node.presence.reason}</p>}</div>
        <div className="integration-actions"><button type="button" className="integration-button" data-testid="personal-node-check" disabled={Boolean(busy)} onClick={() => void perform(node.id, async () => { await api(`/nodes/${node.id}/check`, {}); setNotice(t("nodes.notice.responded")); })}><RefreshCw size={14} />{busy === node.id ? t("nodes.checking") : t("runs.recovery.checkConnection")}</button></div></div>
      {[...node.agents].sort(compareRemoteAgents).map(agent => <div className="integration-instance" key={agent.id}><div><strong>{agentLabel(agent)}</strong><p>{t(agentAvailability[agent.availability]?.label ?? unknownAvailability)}</p>{runFact(agent.connectionId)}</div>
        <button type="button" className="icon-button" aria-label={t("nodes.removeAgent", { agent: agentLabel(agent), node: node.name })} title={t("nodes.removeAgent", { agent: agentLabel(agent), node: node.name })} disabled={Boolean(busy)} data-testid="personal-node-agent-remove" onClick={() => void perform(agent.connectionId, async () => { await api(`/connections/${agent.connectionId}`, undefined, "DELETE"); })}><Trash2 size={16} /></button></div>)}
    </div>)}
    {open && <form className="connection-form" data-testid="personal-node-form" onSubmit={event => { event.preventDefault(); void perform("connect", async () => {
      await api("/nodes/connect", { url, token, clientId: requestId.current }); reset(); setNotice(t("nodes.notice.added"));
    }); }}>
      <button type="button" autoFocus className="text-button" disabled={Boolean(busy)} data-testid="personal-node-paste" onClick={() => setPasting(value => !value)}>{t("nodes.paste")}</button>
      {pasting && <label>{t("nodes.pasteLabel")}<textarea autoFocus rows={3} data-testid="personal-node-invitation" autoComplete="off" spellCheck={false} maxLength={1200} onChange={event => {
        try { const value = JSON.parse(event.target.value); if (typeof value?.url !== "string" || typeof value?.token !== "string" || value.url.length > 300 || value.token.length > 512) throw new Error(); setUrl(value.url); setToken(value.token); requestId.current = key(); setPasting(false); setError(""); }
        catch { setError(t("nodes.error.paste")); }
      }} /></label>}
      <label>{t("nodes.url")}<input type="url" required value={url} disabled={Boolean(busy)} placeholder="http://100.x.x.x:18750" data-testid="personal-node-url" onChange={e => { setUrl(e.target.value); requestId.current = key(); }} /></label>
      <label>{t("nodes.token")}<input type="password" required autoComplete="new-password" spellCheck={false} value={token} maxLength={512} disabled={Boolean(busy)} data-testid="personal-node-token" onChange={e => { setToken(e.target.value); requestId.current = key(); }} /></label>
      <p className="field-help">{t("nodes.help")}</p>
      <div className="form-actions"><button className="text-button" type="button" disabled={Boolean(busy)} onClick={reset}>{t("common.cancel")}</button><button type="submit" className="integration-button" disabled={Boolean(busy)} data-testid="personal-node-save">{busy === "connect" ? t("nodes.connecting") : t("runner.setup.add")}</button></div>
    </form>}
    <p className="integration-note">{t("nodes.note")}</p>
    {notice && <p className="integration-notice" role="status">{notice}</p>}
    {error && <p className="error-text" role="alert" data-testid="personal-node-error">{error}</p>}
  </section>;
}
