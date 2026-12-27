import { useEffect, useRef, useState } from "react";
import { t, type MessageId } from "@agentstudio/i18n";
import { Copy, Monitor, Share2 } from "lucide-react";
import { useI18n } from "./use-i18n";
import { desktopBridge } from "./native";
import { api } from "./api";

type Grant = { id: string; recipientAddress: string; contactIds: string[] };
type Invitation = { url: string; token: string; grantId: string };
type Sharing = {
  enabled: boolean; trustedPeerAddresses: string[]; name: string; host: string; addresses: string[]; state: string; error: string;
  contacts: { id: string; name: string; selected: boolean; canShare: boolean }[];
  grants: Grant[];
  requests: { id: string; contactName: string; threadId: string; state: string }[];
};
/**
 * The request states the server reports. The wording lives in the catalog, so
 * this map only names the message each state reads.
 */
const requestStateIds: Record<string, MessageId> = {
  completed: "runs.status.completed",
  working: "contacts.presence.working",
  submitted: "runs.activity.waitingAgent.label",
  unknown: "devices.sharing.requests.state.unknown",
  failed: "devices.sharing.requests.state.failed",
  "input-required": "runs.activity.waitingAgent.label",
};
export function DeviceSharing({ onRefresh }: { onRefresh: () => Promise<void> }) {
  useI18n();
  const [data, setData] = useState<Sharing | null>(null), [name, setName] = useState(""), [host, setHost] = useState("");
  const [recipient, setRecipient] = useState(""), [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [invite, setInvite] = useState<(Invitation & { recipientAddress: string }) | null>(null), [notice, setNotice] = useState("");
  const recipientInput = useRef<HTMLInputElement>(null);
  const audience = useRef<HTMLHeadingElement>(null);
  const inviteTrigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (invite) audience.current?.focus();
  }, [invite]);
  const clearPreview = () => { setInvite(null); setNotice(""); };
  const initialized = useRef(false), pending = useRef(false);
  const reload = async () => {
    const value = await api<Sharing>("/sharing"); setData(value);
    if (!initialized.current) { setName(value.name); setHost(value.host); initialized.current = true; }
  };
  useEffect(() => { let mounted = true; void reload().catch(e => { if (mounted) setError(e.message); }); return () => { mounted = false; }; }, []);
  const perform = async (work: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(""); setNotice("");
    try { await work(); await reload(); await onRefresh(); }
    catch (e) { setError(e instanceof Error ? e.message : t("devices.sharing.error.failed")); }
    finally { pending.current = false; setBusy(false); }
  };
  const legacyContactIds = data?.contacts.filter(contact => contact.selected).map(contact => contact.id) || [];
  const contacts = data?.contacts.filter(contact => contact.canShare) || [];
  const grants = data?.grants || [];
  const existing = grants.find(grant => grant.recipientAddress === recipient.trim());
  const canListen = data?.addresses.includes(host);
  const saveListener = (contactIds = legacyContactIds) => api("/sharing", { enabled: true, name, host, contactIds });
  const showInvite = async (target: Grant | Omit<Grant, "id">) => {
    const scope = "id" in target ? { grantId: target.id } : target;
    const invitation = await api<Invitation>("/sharing/invite", scope);
    // A saved grant can belong to a different device than the unsaved form.
    setInvite({ ...invitation, recipientAddress: target.recipientAddress });
  };
  const focusRecipient = () => {
    const input = recipientInput.current;
    input?.focus({ preventScroll: true });
    // Keep the field name above the input clear of the sticky section links.
    input?.labels?.[0]?.scrollIntoView({ block: "center" });
  };
  const edit = (grant: Grant) => {
    setRecipient(grant.recipientAddress); setSelected(grant.contactIds.filter(id => contacts.some(contact => contact.id === id)));
    clearPreview();
    focusRecipient();
  };
  const hideInvite = () => {
    clearPreview();
    const trigger = inviteTrigger.current;
    if (trigger?.isConnected && !trigger.disabled) trigger.focus();
    else focusRecipient();
  };
  return <section className="integration-section device-sharing" data-testid="device-sharing" aria-labelledby="device-sharing-title">
    <div className="integration-section-heading"><h3 id="device-sharing-title"><Monitor size={17} />{t("devices.sharing.title")}</h3><span className={`device-state ${data?.state === "online" ? "online" : ""}`} data-testid="device-sharing-state">{data?.state === "online" ? t("devices.sharing.state.online") : data?.enabled ? t("devices.sharing.state.waiting") : t("devices.sharing.state.off")}</span></div>
    <p className="integration-intro">{t("devices.sharing.intro")}</p>
    {data && <form className="connection-form" data-testid="device-sharing-form" onChange={clearPreview} onSubmit={event => {
      event.preventDefault();
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      inviteTrigger.current = submitter instanceof HTMLButtonElement ? submitter : null;
      void perform(async () => {
        clearPreview();
        if (data.state !== "online" || name.trim() !== data.name || host !== data.host) await saveListener();
        await showInvite({ recipientAddress: recipient.trim(), contactIds: selected });
      });
    }}>
      <div className="device-sharing-fields"><label>{t("devices.sharing.field.name")}<input required value={name} maxLength={80} data-testid="device-sharing-name" disabled={busy} onChange={e => setName(e.target.value)} /></label>
        <label>{t("devices.sharing.field.localAddress")}<select required value={host} disabled={busy} data-testid="device-sharing-address" onChange={e => setHost(e.target.value)}>{!data.addresses.length && <option value="">{t("devices.sharing.field.connectFirst")}</option>}{data.addresses.map(address => <option key={address}>{address}</option>)}</select></label></div>
      <label>{t("devices.sharing.field.recipientAddress")}<input ref={recipientInput} required maxLength={15} value={recipient} disabled={busy} data-testid="device-sharing-recipient" placeholder="100.x.x.x" onChange={event => setRecipient(event.target.value)} /></label>
      <fieldset className="device-sharing-contacts" disabled={busy}><legend>{t("devices.sharing.agents.legend")}</legend>{contacts.length ? contacts.map(contact => <label key={contact.id} className="device-sharing-contact"><input type="checkbox" checked={selected.includes(contact.id)} data-testid={`device-share-${contact.id}`} onChange={e => setSelected(current => e.target.checked ? [...current, contact.id] : current.filter(id => id !== contact.id))} /><span>{contact.name}</span></label>) : <p className="field-help">{t("devices.sharing.agents.empty")}</p>}</fieldset>
      {!data.addresses.length && <p className="integration-note">{t("devices.sharing.addresses.empty")}</p>}
      <div className="form-actions"><button type="submit" className="integration-button" disabled={busy || !canListen || !recipient.trim() || !selected.length} data-testid="device-sharing-save"><Share2 size={14} />{busy ? t("devices.sharing.action.saving") : existing ? t("devices.sharing.action.updateInvite") : t("devices.sharing.action.createInvite")}</button>
        {data.enabled ? <button type="button" className="text-button" disabled={busy} data-testid="device-sharing-disable" onClick={() => void perform(async () => { setInvite(null); await api("/sharing", { enabled: false }); })}>{t("devices.sharing.action.pauseAll")}</button>
          : (grants.length > 0 || legacyContactIds.length > 0) && <button type="button" className="text-button" disabled={busy || !canListen} data-testid="device-sharing-resume" onClick={() => void perform(async () => { await saveListener(); })}>{t("devices.sharing.action.resume")}</button>}</div>
    </form>}
    {invite && <div className="device-sharing-invite" data-testid="device-sharing-invite">
      <h4 ref={audience} tabIndex={-1} data-testid="device-sharing-audience">{t("devices.sharing.field.recipientAddress")} <bdi>{invite.recipientAddress}</bdi></h4>
      <p>{t("devices.sharing.invite.help")}</p><div className="connection-form"><label>{t("nodes.url")}<input readOnly value={invite.url} data-testid="device-sharing-url" onFocus={e => e.target.select()} /></label><label>{t("nodes.connect.token")}<input readOnly type="password" autoComplete="off" value={invite.token} data-testid="device-sharing-token" onFocus={e => e.target.select()} /></label>
      <div className="form-actions"><button type="button" className="integration-button" disabled={busy} data-testid="device-sharing-copy" onClick={() => void perform(async () => { const bridge = desktopBridge(); if (bridge?.copyDeviceInvitation) await bridge.copyDeviceInvitation(invite.grantId); else await navigator.clipboard.writeText(JSON.stringify({ url: invite.url, token: invite.token })); setNotice(t("devices.sharing.invite.copied", { label: t("nodes.paste") })); })}><Copy size={14} />{t("devices.sharing.action.copyInvite")}</button><button type="button" className="text-button" data-testid="device-sharing-hide-invite" disabled={busy} onClick={hideInvite}>{t("devices.sharing.action.hideInvite")}</button></div></div></div>}
    {grants.length > 0 && <div className="device-sharing-requests"><h4>{t("devices.sharing.grants.title")}</h4>{grants.map(grant => <div className="integration-instance" key={grant.id}><span>{grant.recipientAddress}<small>{grant.contactIds.map(id => contacts.find(contact => contact.id === id)?.name).filter(Boolean).join(t("creation.listSeparator")) || t("devices.sharing.grants.agentUnavailable")}</small></span>
      <div className="form-actions"><button type="button" className="text-button" disabled={busy} data-testid="device-sharing-edit-grant" onClick={() => edit(grant)}>{t("devices.sharing.action.editAgents")}</button><button type="button" className="text-button" disabled={busy || data?.state !== "online"} data-testid="device-sharing-reveal" onClick={event => {
        inviteTrigger.current = event.currentTarget;
        clearPreview();
        void perform(() => showInvite(grant));
      }}>{t("devices.sharing.action.showInvite")}</button><button type="button" className="text-button device-sharing-revoke" disabled={busy} data-testid="device-sharing-revoke" onClick={() => void perform(async () => { await api("/sharing/invite", { grantId: grant.id, revoke: true }); if (invite?.grantId === grant.id) setInvite(null); if (existing?.id === grant.id) { setRecipient(""); setSelected([]); } })}>{t("devices.sharing.action.revoke")}</button></div>
    </div>)}</div>}
    {data?.enabled && legacyContactIds.length > 0 && <details className="device-sharing-requests"><summary>{t("devices.sharing.legacy.title")}</summary><p className="field-help">{t("devices.sharing.legacy.help")}</p><button type="button" className="text-button" disabled={busy || !canListen} data-testid="device-sharing-retire-legacy" onClick={() => void perform(async () => { await api("/sharing", { enabled: true, name, host, contactIds: [], trustedPeerAddresses: [] }); })}>{t("devices.sharing.action.stopLegacy")}</button></details>}
    {data?.requests?.length ? <details className="device-sharing-requests"><summary>{t("devices.sharing.requests.title", { count: data.requests.length })}</summary>{data.requests.map(request => <div className="integration-instance" key={request.id}><span>{request.contactName}<small>{(() => { const stateId = requestStateIds[request.state]; return stateId ? t(stateId) : request.state; })()}</small></span><button type="button" className="text-button" data-testid="device-sharing-open-request" onClick={() => window.dispatchEvent(new CustomEvent("agentroom:open-device-request", { detail: request.threadId }))}>{t("devices.sharing.action.openRequest")}</button></div>)}</details> : null}
    {(error || data?.error) && <p className="error-text" role="alert" data-testid="device-sharing-error">{error || data?.error}</p>}
    {notice && <p className="integration-notice" role="status">{notice}</p>}
    <p className="integration-note">{t("devices.sharing.footer")}</p>
  </section>;
}
