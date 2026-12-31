import { useEffect, useRef, useState } from "react";
import { ArrowRight, BookOpen, Check, Cpu, KeyRound, Layers, LoaderCircle, Plus, Trash2, Wrench } from "lucide-react";
import { api, key } from "./api";
import { Modal } from "./ConversationPanels";
import { AgentToolAccess } from "./AgentToolAccess";
import { useI18n } from "./use-i18n";
import { isLoopbackHttpUrl } from "./loopback.mjs";
import type { Contact, Decision, Run } from "./types";
import { botIdentity } from "../server/bot-template.mjs";
import { ConnectionModels, sameModelConnection } from "./ConnectionModels";
import { ModelPicker } from "./ModelPicker";
import "./native-agent.css";

const services = { openai: "OpenAI", deepseek: "DeepSeek", anthropic: "Anthropic", google: "Google", custom: "" };
type Provider = keyof typeof services;
type Model = { id: string; connectionId?: string; provider: Provider; model: string; url: string };
const protocols = ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"];

export function NativeAgent({ template, contact, quickSwitch, onSaved, onClose }: {
  template?: boolean; contact?: Contact; quickSwitch?: boolean; onSaved: (agent: Contact) => Promise<void>; onClose: () => void;
}) {
  const { t } = useI18n();
  const current = contact?.binding?.type === "local" ? contact.binding.modelProfileId : undefined;
  const [quick, setQuick] = useState(quickSwitch && !!current);
  const [autoList, setAutoList] = useState(false);
  const [allModels, setAllModels] = useState(false);
  const [models, setModels] = useState<Model[]>();
  const [selected, setSelected] = useState(current ?? "");
  const [source, setSource] = useState<Model>();
  const [name, setName] = useState(template ? t("agentprofile.bot.mine") : contact?.name ?? "");
  const [role, setRole] = useState(template ? botIdentity : contact?.instructions ?? "");
  const [provider, setProvider] = useState<Provider>("openai");
  const [model, setModel] = useState("");
  const [endpoints, setEndpoints] = useState<Partial<Record<Provider, string>>>({});
  const [secret, setSecret] = useState("");
  const [revision, setRevision] = useState(0);
  const [protocol, setProtocol] = useState(protocols[0]);
  const [url, setURL] = useState("");
  const [windowSize, setWindowSize] = useState("");
  const [research, setResearch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [continueAgent, setContinueAgent] = useState(false);
  const fresh = useRef(new Map<string, { handle: string; clientId: string; agent?: Contact }>());
  const saved = useRef<Contact | undefined>(undefined);
  const handle = useRef(contact?.handle || "agent-" + key().slice(0, 12));
  const submitting = useRef(false);
  const copyId = useRef(key());
  useEffect(() => {
    const controller = new AbortController();
    void api<{ profiles: Model[]; endpoints: Record<Provider, string> }>("/model-profiles", undefined, "GET", controller.signal).then(({ profiles, endpoints }) => {
      if (controller.signal.aborted) return;
      setEndpoints(endpoints); setURL(endpoints.openai);
      setModels(profiles);
      setSelected(current || profiles[0]?.id || "");
    }).catch(cause => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [current]);
  const newModel = !selected;
  const custom = provider === "custom" || (provider === "openai" && url.trim().replace(/\/+$/, "") !== endpoints.openai);
  const resetConnection = (value = "") => {
    setAutoList(false); setContinueAgent(false); setSecret(value); setModel(""); setRevision(v => v + 1); setError("");
  };
  const route = source ? { sourceId: source.id } : custom ? { provider: "custom", protocol, url: url.trim(), key: secret.trim() }
    : { provider, key: secret.trim() };
  const modelName = models?.find(m => m.id === selected)?.model || model.trim();
  const loopback = custom && isLoopbackHttpUrl(url);
  const canConnect = !!source || loopback || (!!secret.trim() && (!custom || !!url.trim()));
  const active = models?.find(item => item.id === selected);
  const compact = !allModels && !!models && models.length > 4;
  const choices = compact ? [...(active ? [active] : []), ...models.filter(m => m !== active)].slice(0, 4) : models;
  const previous = models?.find(item => item.id === current);
  const destination = active ?? (newModel ? source : undefined);
  const sameConnection = previous && destination && sameModelConnection(previous, destination);
  const changingConnection = !!contact && !!models && current !== selected && !sameConnection;
  const guide = contact?.systemRole === "guide";
  const separate = changingConnection && !continueAgent && !guide;
  const startConnection = (reuse?: Model) => {
    setSource(reuse); resetConnection(); setSelected("");
    setProvider("openai"); setURL(endpoints.openai || ""); setProtocol(protocols[0]); setWindowSize("");
  };
  const switchModel = async (id: string) => {
    if (submitting.current || !contact || !previous || previous.model === id) return;
    submitting.current = true;
    setBusy(true); setError("");
    try {
      let profile = models?.find(m => m.model === id && sameModelConnection(m, previous));
      if (!profile) {
        const verified = await api<Model>("/model-profiles", { sourceId: previous.id, model: id });
        // Keep a successful check even if a busy Agent rejects the binding update.
        setModels(list => [...(list ?? []), verified]);
        profile = verified;
      }
      const agent = await api<Contact>("/contacts/" + contact.id, {
        version: contact.version, clientId: key(),
        binding: { type: "local", localAgentId: "dsh", modelProfileId: profile.id },
      });
      await onSaved(agent);
    } catch (cause) { setError(cause instanceof Error ? cause.message : t("common.error.cannotComplete")); }
    finally { submitting.current = false; setBusy(false); }
  };
  const save = async () => {
    if (submitting.current || !modelName || (guide && changingConnection && !continueAgent)) return;
    submitting.current = true;
    setBusy(true); setError("");
    try {
      let modelProfileId = selected;
      if (!modelProfileId) {
        const profile = await api<Model>("/model-profiles", {
          ...route, model: model.trim(), ...(custom && windowSize && { contextWindow: Number(windowSize) }),
        });
        resetConnection(); setSource(undefined);
        modelProfileId = profile.id;
        setModels(list => list?.some(item => item.id === profile.id) ? list : [...(list || []), profile]); setSelected(profile.id);
      }
      if (separate) {
        // One DM per Agent. A new identity leaves the old Agent and all of its
        // chats, role, group memberships and grants on the original connection.
        let request = fresh.current.get(modelProfileId);
        if (!request) {
          request = { handle: "agent-" + key().slice(0, 12), clientId: key() };
          fresh.current.set(modelProfileId, request);
        }
        request.agent ??= await api<Contact>("/contacts", {
          kind: "agent", name: modelName.slice(0, 80), handle: request.handle, clientId: request.clientId,
          binding: { type: "local", localAgentId: "dsh", modelProfileId },
        });
        await onSaved(request.agent);
        return;
      }
      const existing = saved.current || contact;
      const agent = await api<Contact>(existing ? "/contacts/" + existing.id : "/contacts", {
        kind: "agent", name: name.trim() || modelName.slice(0, 80),
        handle: handle.current, instructions: role, version: existing?.version,
        ...(template && !existing ? { clientId: copyId.current, template: "pile-in-bot" } : { clientId: key() }),
        binding: { type: "local", localAgentId: "dsh", modelProfileId },
      });
      saved.current = agent;
      if (research && !contact) {
        const path = "/contacts/" + agent.id + "/workspace";
        const index = await api<{files: {path:string}[]}>(path + "/index");
        for (const id of ["sources", "compare"] as const) {
          const file = `skills/pile-${id}/SKILL.md`;
          if (index.files.some(item => item.path === file)) continue;
          const text = `---\nname: pile-${id}\ndescription: ${JSON.stringify(t(`catalog.${id}Desc`))}\n---\n\n# ${t(`catalog.${id}`)}\n\n${t(`catalog.${id}Text`)}\n`;
          await api(path, { path: file, text, expectedRevision: 0, clientId: key() });
        }
      }
      await onSaved(agent);
    } catch (cause) { setError(cause instanceof Error ? cause.message : t("common.error.cannotComplete")); }
    finally { submitting.current = false; setBusy(false); }
  };
  const disconnect = async (id: string) => {
    if (!window.confirm(t("catalog.dshRemove"))) return;
    setBusy(true); setError("");
    try {
      await api("/model-profiles/" + id, undefined, "DELETE");
      setModels(list => list?.filter(item => item.id !== id));
      if (selected === id) setSelected(current || models?.find(item => item.id !== id)?.id || "");
    } catch (cause) { setError((cause as Error).message); } finally { setBusy(false); }
  };
  if (quick && (!models || previous)) {
    return <Modal className="im-dialog dsh-dialog" title={t("catalog.dshChange")} dismissDisabled={busy}
      onClose={() => { if (!busy) onClose(); }}>
      {models && previous ? <ConnectionModels key={previous.id} current={previous} profiles={models} busy={busy}
        error={error} onSwitch={id => void switchModel(id)} onManage={() => { setError(""); setQuick(false); }}/> :
        <p className="dsh-quick" role={error ? "alert" : "status"}>{error || t("catalog.dshLoading")}</p>}
    </Modal>;
  }
  return <Modal className="im-dialog dsh-dialog" title={template ? t("agentprofile.bot.copy") : contact ? t("catalog.dshEdit") : t("catalog.dshNew")} onClose={() => { if (!busy) onClose(); }}>
    <form data-testid="dsh-form" onKeyDown={event => {
      // A pasted key may already have selected the only model. Require an
      // explicit press on the verification button, not implicit form submission.
      if (newModel && event.key === "Enter" && !event.nativeEvent.isComposing &&
        (event.repeat || event.target instanceof HTMLInputElement)) event.preventDefault();
    }} onSubmit={e => { e.preventDefault(); void save(); }} className="dsh-form">
      <div className="dsh-scroll">
      <fieldset disabled={busy || !models}>
        {template && <p className="dsh-help" data-testid="bot-copy-privacy">{t("agentprofile.bot.privacy")}</p>}
        {!!models?.length && !newModel && <>
          <div className="dsh-models">
            {choices?.map(m => <div key={m.id}><button type="button" className="dsh-choice" aria-pressed={selected === m.id}
              data-testid={`dsh-choose-${m.id}`} onClick={() => { resetConnection(); setSelected(m.id); }}><Cpu size={17}/><span>{m.model}<small>{services[m.provider] || m.url}</small></span>{selected === m.id && <Check size={16}/>}</button>
              {current !== m.id && <button type="button" className="im-icon" data-testid={`dsh-remove-${m.id}`} title={t("catalog.dshDisconnect")} aria-label={t("catalog.dshDisconnect")} onClick={() => void disconnect(m.id)}><Trash2 size={15}/></button>}</div>)}
          </div>
          {compact && <button type="button" className="im-text-button" data-testid="dsh-saved-more" onClick={() => setAllModels(true)}>{t("agentprofile.model.more")}</button>}
          <div className="dsh-actions">
            {active && <button type="button" className="dsh-more" data-testid="dsh-reuse" onClick={() => startConnection(active)}><KeyRound size={15}/>{t("catalog.dshReuse")}</button>}
            <button type="button" className="dsh-more" data-testid="dsh-add-model" onClick={() => startConnection()}><Plus size={16}/>{t("catalog.dshNewConnection")}</button>
          </div>
        </>}
        {newModel && <div className="dsh-fields">
          {!!models?.length && <button className="im-text-button" type="button" data-testid="dsh-saved" onClick={() => {
            resetConnection(); setSelected(source?.id || current || models[0]!.id); setSource(undefined);
          }}>‹ {t("catalog.dshSaved")}</button>}
          {source ? <div className="dsh-source">{source.model}<small>{source.url}</small></div> : <>
            <div className="dsh-route">
              <label>{t("catalog.dshService")}<select data-testid="dsh-provider" value={provider} onChange={e => {
                const next = e.target.value as Provider;
                setProvider(next); setURL(endpoints[next] || ""); setProtocol(protocols[0]); setWindowSize(""); resetConnection();
              }}>{Object.entries(services).map(([id, title]) => <option key={id} value={id}>{id === "openai" && custom && provider === "openai" ? t("catalog.dshGateway") : title || t("catalog.dshCustom")}</option>)}</select></label>
              {(provider === "openai" || custom) && <label>Base URL<input data-testid="dsh-endpoint" type="url" required
                value={url} placeholder="https://…/v1" spellCheck={false} autoComplete="off"
                onChange={e => { setURL(e.target.value); resetConnection(); }}/></label>}
            </div>
            {custom && <details className="dsh-options">
              <summary data-testid="dsh-advanced">{t("catalog.dshProtocol")} · {protocol}</summary>
              <div className="dsh-route dsh-advanced">
                <label>{t("catalog.dshProtocol")}<select data-testid="dsh-protocol" value={protocol}
                  onChange={e => { setProtocol(e.target.value); resetConnection(secret); }}>{protocols.map(p => <option key={p}>{p}</option>)}</select></label>
                <label>{t("catalog.dshLimit")}<input type="number" min="1" data-testid="dsh-window" value={windowSize} onChange={e => setWindowSize(e.target.value)}/></label>
              </div>
            </details>}
            <label>API Key<input data-testid="dsh-key" type="password" autoComplete="off" required={!loopback}
              value={secret} onChange={e => {
                const value = e.target.value;
                resetConnection(value);
                // A paste or autofill is a single edit. Never send partial keys while typing.
                const edit = e.nativeEvent as InputEvent;
                setAutoList(edit.inputType === "insertFromPaste" || (edit.data?.length ?? 0) > 1 || value.length > secret.length + 1);
              }} placeholder={t("catalog.dshPaste")}/></label>
          </>}
          <ModelPicker key={revision} prefix="dsh" autoLoad={source ? "saved" : autoList ? "paste" : undefined} value={model} onChange={setModel} disabled={!canConnect}
            load={signal => api("/model-profiles/discover", route, "POST", signal)} />
        </div>}
        {changingConnection && <div className="dsh-boundary" data-testid="dsh-boundary">
          <strong dir="auto">{destination?.url ?? (custom ? url.trim() : endpoints[provider])}</strong>
          <label className="dsh-cap"><input required={guide} type="checkbox" data-testid="dsh-continue" checked={continueAgent}
            onChange={e => setContinueAgent(e.target.checked)}/>{t("catalog.dshContinue")}</label>
          <small>{t(separate ? "catalog.dshSeparate" : "catalog.dshShareHistory")}</small>
        </div>}
        {!separate && <details className="dsh-options" open={!!contact || template}>
          <summary data-testid="dsh-options">{t("catalog.dshOptional")}</summary>
          <div className="dsh-fields">
            <label>{t("catalog.dshName")}<input data-testid="dsh-name" placeholder={modelName || t("catalog.dshName")}
              value={name} maxLength={80} onChange={e => setName(e.target.value)}/></label>
            <label>{t("catalog.dshRole")}<textarea data-testid="dsh-role" rows={2} value={role} maxLength={3000} onChange={e => setRole(e.target.value)} placeholder={t("catalog.dshExample")}/></label>
            <strong>{t("catalog.dshBuiltIn")}</strong>
            <div className="dsh-cap"><Layers size={17}/><span>{t("catalog.dshTools")}<small>{t("catalog.dshHint")}</small></span></div>
            {!contact && !template && <label className="dsh-cap"><BookOpen size={17}/><span>{t("catalog.dshSkills")}<small>{t("catalog.sources")} · {t("catalog.compare")}</small></span>
              <input type="checkbox" data-testid="dsh-research" checked={research} onChange={e => setResearch(e.target.checked)} /></label>}
          </div>
        </details>}
        {!template && (newModel || !changingConnection) && <p className="dsh-help"><KeyRound size={14}/>{t(newModel ? "catalog.dshPrivacy" : "catalog.dshSwitch")}</p>}
      </fieldset>
      {contact && !separate && <AgentToolAccess contact={contact}/>}
      </div>
      <footer>
        {error && <span role="alert" data-testid="dsh-error">{error}</span>}
        {(!newModel || modelName) && <button type="submit" className="dsh-primary" data-testid="dsh-save" disabled={busy || !models || !modelName || (guide && changingConnection && !continueAgent) || (newModel && !canConnect)}>
          {busy && newModel ? <><LoaderCircle size={15}/>{t("catalog.dshTesting")}</> : <>{t(separate ? "catalog.dshFresh" : contact ? newModel ? "catalog.dshTest" : "catalog.dshSave" : newModel ? "catalog.dshVerify" : "catalog.dshCreate")}<ArrowRight size={16}/></>}
        </button>}
      </footer>
    </form>
  </Modal>;
}

export function DshActivity({ run, decisions, onChatTools }: { run: Run; decisions: Decision[]; onChatTools?: () => void }) {
  const { t } = useI18n();
  const entries = Object.entries(run.toolReceipt?.calls || {});
  const actions = decisions.filter(d => d.runId === run.id && d.kind === "chat_action");
  const label = (name: string, state: string) => {
    if (state === "failed") return t("catalog.dshFailed");
    if (state === "denied") return t("catalog.dshDenied");
    if (state === "started") return t("catalog.dshRunning");
    if (state === "pending_approval") {
      if (["pile_handoff", "send_direct_message", "send_message"].includes(name) && actions.length === 1) {
        const action = actions[0]!;
        if (action.deliveryState === "delivered") return t("catalog.dshDelivered");
        if (action.decision?.choice === "reject" || action.state === "cancelled") return t("catalog.dshDenied");
      }
      return t("catalog.dshWait");
    }
    return t(name === "skill" ? "catalog.dshLoaded" : "catalog.dshResult");
  };
  if (!entries.length) return null;
  const states = [...new Set(entries.map(([name, item]) => label(name, item.last)))];
  return <>
    {onChatTools && run.toolReceipt?.calls?.pile_connect?.last === "returned" &&
      <button type="button" data-testid="dsh-connect" className="dsh-switch" onClick={onChatTools}><Layers size={14}/>{t("catalog.dshConnect")}</button>}
    <details className="dsh-trace" data-testid="dsh-trace">
      <summary data-testid="dsh-trace-summary">
        <Wrench size={13} aria-hidden="true" />{t("catalog.dshTrace")} ({entries.length})
        <span className="dsh-states">{states.map(state => <span key={state}>{state}</span>)}</span>
      </summary>
      {entries.map(([name, item]) => <div key={name}>
        <code>{name === "mcp_request" ? "pile_mcp_call" : name === "send_message" ? "pile_send_message" : name}</code>
        <span>{item.count > 1 && `×${item.count}　`}{label(name, item.last)}</span>
      </div>)}
    </details>
  </>;
}
