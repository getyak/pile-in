import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Bot, ChevronRight, Clock3, Cloud, Cpu, Loader2, RefreshCw, Search, X } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { api, key } from "./api";
import { AgentOptions } from "./AgentOptions";
import { lastLocalReply, type LocalReplyChecks } from "./local-agent-registration";
import { Avatar } from "./ContactAvatar";
import { contactStatus } from "./contact-presence";
import { contactDisplayName, canStartContactChat } from "./contact-directory.mjs";
import { googleAgentAliases, isGeminiCli } from "./google-agents";
import { localAgentChoices, type LocalAgentChoice } from "./local-agent-choices.mjs";
import { AssistantCatalogStatus, AssistantDetails, AssistantInstallStatus, AssistantManagement, useAssistantManagement } from "./AssistantManagement";
import type { AgentConfiguration, Contact, Integrations } from "./types";
import "./local-agent-picker.css";

export type AgentPickerTab = "local" | "discover";
export type AgentPickerTarget = AgentPickerTab | "antigravity" | "gemini";

function Waiting({ started, model }: { started: number; model?: string | null }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - started) / 1000));
  return <small>{[seconds ? t("localagents.check.elapsed", { seconds }) : t("localagents.check.pending"), model].filter(Boolean).join(" · ")}
    {seconds >= 20 && <span className="im-local-slow">{t("localagents.check.slow")}</span>}</small>;
}

function LocalModelSettings({ contact, onSaved, onCancel }: {
  contact: Contact; onSaved: (value: Contact) => void; onCancel: () => void;
}) {
  // Use the version the editor opened with, even if another row refreshes.
  const [version, setVersion] = useState(contact.version);
  const [draft, setDraft] = useState<AgentConfiguration>(contact.configuration || { modelMode: "follow", thinking: "follow" });
  const [profile, setProfile] = useState(contact.profile);
  const [progress, setProgress] = useState<"save" | "refresh" | null>(null);
  const [error, setError] = useState("");
  const request = useRef<{ signature: string; clientId: string } | null>(null);
  const save = async () => {
    if (progress) return;
    setProgress("save"); setError("");
    try {
      const signature = JSON.stringify(draft);
      if (request.current?.signature !== signature) request.current = { signature, clientId: key() };
      const saved = await api<Contact>("/contacts/" + contact.id, { version, configuration: draft, clientId: request.current.clientId });
      if (saved.configurationError) {
        setVersion(saved.version); setProfile(saved.profile); setError(saved.configurationError); request.current = null;
        return;
      }
      onSaved(saved);
    } catch (e) { setError(e instanceof Error ? e.message : t("localagents.error.setupChanged")); }
    finally { setProgress(null); }
  };
  const refresh = async () => {
    if (progress) return;
    setProgress("refresh"); setError("");
    try {
      const fresh = await api<Contact>("/contacts/" + contact.id + "/info", {});
      setProfile(fresh.profile);
    } catch (e) { setError(e instanceof Error ? e.message : t("localagents.error.checkAssistants")); }
    finally { setProgress(null); }
  };
  const missing = profile?.agentId === "codex" && draft.modelMode === "follow" && profile.defaults.model &&
    profile.models.length > 0 && !profile.models.some(m => m.provider === profile.defaults.provider && m.id === profile.defaults.model);
  return <form className="im-local-model-settings" onSubmit={event => { event.preventDefault(); void save(); }}>
    <fieldset disabled={!!progress}>
      <AgentOptions profile={profile} value={draft} onChange={setDraft} refreshing={progress === "refresh"} onRefresh={() => void refresh()} />
      {missing && <p className="im-local-warning">{t("localagents.check.notListed")}</p>}
      {error && <p role="alert" className="im-error">{error}</p>}
      <div className="im-local-model-actions">
        <small>{t("localagents.check.modelScope")}</small>
        <button className="im-text-button" type="button" onClick={onCancel} data-testid="im-local-model-cancel">{t("common.cancel")}</button>
        <button className="im-primary" type="submit" data-testid="im-local-model-save">{progress === "save" ? t("contacts.saving") : t("contacts.saveChanges")}</button>
      </div>
    </fieldset>
  </form>;
}

export function LocalAgentPicker({ checks, computerAccount, inventoryRevision, onAdded, onOpen, onConnect, onConfigure, onCustomize, onCreate, onCloud, onOpenRemote, onSchedule, recentContactIds = [], initialTab = "local", initialSearch = "" }: {
  computerAccount?: string;
  inventoryRevision?: string | null;
  checks: LocalReplyChecks; onAdded: () => Promise<void>; onOpen: (contact: Contact) => Promise<void>; onConnect: () => void;
  onConfigure?: (contact: Contact) => void; onCustomize?: () => void; recentContactIds?: readonly string[];
  onCreate: () => void; onCloud?: () => void;
  onSchedule?: (contact: Contact) => void;
  onOpenRemote: (id: string, current: () => boolean) => Promise<void>;
  initialTab?: AgentPickerTab; initialSearch?: string;
}) {
  useI18n();
  const [tab, changeTab] = useState<AgentPickerTab>(initialTab);
  const [search, changeSearch] = useState(initialSearch);
  const searchInput = useRef<HTMLInputElement>(null);
  const [inventory, setInventory] = useState<Integrations | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(""), [savedId, setSavedId] = useState("");
  const intent = useRef(0), contactsSequence = useRef(0);
  const setTab = (value: AgentPickerTab) => { intent.current++; changeTab(value); };
  const setSearch = (value: string) => { intent.current++; changeSearch(value); };
  const recoverSearch = (value: string) => {
    setSearch(value);
    searchInput.current?.focus();
  };
  const [loadError, setLoadError] = useState(""), [actionError, setActionError] = useState<{ id: string; message: string } | null>(null);
  const alive = useRef(true), action = useRef(false), sequence = useRef(0);
  const load = useCallback(async (force = false, silent = false) => {
    if (action.current) return;
    const version = ++sequence.current;
    if (!silent) setLoading(true);
    setLoadError("");
    try {
      const next = await api<Integrations>(force ? "/integrations/refresh" : "/integrations", force ? { background: true } : undefined);
      const people = await api<{ contacts: Contact[] }>("/contacts");
      if (!alive.current || version !== sequence.current) return;
      setInventory(next); setContacts(people.contacts);
      if (next.refreshFailed) setLoadError(t("localagents.error.checkAssistants"));
    } catch (e) { if (alive.current && version === sequence.current) setLoadError(e instanceof Error ? e.message : t("localagents.error.checkAssistants")); }
    finally { if (alive.current && version === sequence.current) setLoading(false); }
  }, []);
  // A configuration watcher can update the host while this picker stays open.
  // Preserve an open editor's draft, even if another row changes.
  const observedInventory = useRef(inventoryRevision);
  useEffect(() => {
    if (!inventoryRevision || observedInventory.current === inventoryRevision || loading || busy || loadError) return;
    observedInventory.current = inventoryRevision;
    if (inventory?.checkedAt !== inventoryRevision) void load(false, true);
  }, [inventoryRevision, inventory, load, loading, busy, loadError]);
  // Read only while a local check is running. No background model calls.
  useEffect(() => {
    if (!inventory?.refreshing || loading || busy || loadError) return;
    const timer = window.setTimeout(() => void load(false, true), 200);
    return () => window.clearTimeout(timer);
  }, [inventory, load, loading, busy, loadError]);
  const installed = useCallback(() => load(true), [load]);
  const management = useAssistantManagement(installed);
  useEffect(() => {
    alive.current = true; void load(computerAccount !== undefined);
    // Focus and visibility can arrive together. Read the profile-aware
    // inventory without forcing provider quota checks or sending a probe.
    let frame = 0;
    const visible = () => {
      if (document.hidden || frame) return;
      frame = window.requestAnimationFrame(() => { frame = 0; if (!document.hidden) void load(); });
    };
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      alive.current = false; sequence.current++;
      window.cancelAnimationFrame(frame);
      window.removeEventListener("focus", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [load, computerAccount]);

  // A check can finish while this modal is closed or a different tab is open.
  const observed = useRef(checks.revision);
  useEffect(() => {
    if (observed.current === checks.revision) return;
    observed.current = checks.revision;
    const version = ++contactsSequence.current;
    void api<{ contacts: Contact[] }>("/contacts").then(result => {
      if (alive.current && version === contactsSequence.current) setContacts(result.contacts);
    }).catch(() => { /* Keep the rows until the next explicit refresh. */ });
  }, [checks.revision]);
  const replace = (contact: Contact) => {
    setContacts(previous => previous.map(person => person.id === contact.id && person.version <= contact.version ? contact : person));
  };
  const open = async (choice: LocalAgentChoice, recheck = false) => {
    const id = choice.agent.id;
    if (action.current || loading || loadError || choice.state !== "ready" || !choice.contact ||
        checks.active.has(id) || editing === id) return;
    const current = ++intent.current;
    setErrors(previous => ({ ...previous, [id]: "" })); setSavedId("");
    setActionError(null);
    let saved = choice.contact;
    try {
      if (!choice.added || recheck || checks.unconfirmed(id)) {
        const result = await checks.verify(id, recheck);
        const adopted = result.find(person => person.id === saved.id);
        if (!adopted) throw new Error(t("localagents.error.addUnconfirmed"));
        saved = adopted;
        if (!alive.current) return;
        replace(saved);
      }
      if (saved.availability !== "ready" || saved.configurationError) throw new Error(t("localagents.error.setupChanged"));
      await onAdded();
      // Only the most recent explicit open may navigate. A slower check can
      // still finish and save its contact without hijacking another chat.
      if (alive.current && current === intent.current && !recheck && !action.current) {
        action.current = true; setBusy(id);
        try { await onOpen(saved); }
        finally { action.current = false; if (alive.current) setBusy(""); }
      }
    } catch (e) {
      if (!alive.current) return;
      const message = e instanceof Error ? e.message : t("localagents.error.openChat");
      setErrors(previous => ({ ...previous, [id]: message }));
      if (recheck) await onAdded().catch(() => {});
    }
  };
  const openRemote = async (contact: Contact) => {
    if (action.current || contact.binding?.type !== "connection") return;
    intent.current++; action.current = true; setBusy(contact.id); setActionError(null);
    try { await onOpenRemote(contact.binding.connectionId, () => alive.current); }
    catch (error) { if (alive.current) setActionError({ id: contact.id, message: error instanceof Error ? error.message : t("localagents.error.openChatShort") }); }
    finally { action.current = false; if (alive.current) setBusy(""); }
  };
  const choices = localAgentChoices(inventory, contacts, recentContactIds);
  const remotes = contacts.filter(contact => contact.kind === "agent" && contact.connectionType === "a2a"
    && contact.binding?.type === "connection");
  const query = search.trim().toLocaleLowerCase();
  const matchingRemotes = remotes.filter(contact => [contactDisplayName(contact), contact.sourceName, contact.description, "A2A"].join(" ").toLocaleLowerCase().includes(query));
  const matching = choices.filter(({ agent, contact }) => [agent.name, googleAgentAliases(agent.id), contact && contactDisplayName(contact),
    contact?.name, contact?.sourceName, contact?.providerName, contact?.handle, contact?.description].join(" ").toLocaleLowerCase().includes(query));
  const ready = matching.filter(choice => choice.state === "ready");
  const setup = matching.filter(choice => choice.state === "setup");
  const unsupported = matching.filter(choice => choice.state === "unsupported");
  const entryFor = (id: string) => management.catalog?.entries.find(item => item.localAgentId === id);
  const visibleUnsupported = unsupported.filter(choice => {
    const entry = entryFor(choice.agent.id);
    return query || choice.added || entry && (management.busyFor(entry.id) || management.uncertain.includes(entry.id) || Boolean(management.actionErrors[entry.id]));
  });
  const other = unsupported.filter(choice => !visibleUnsupported.includes(choice));
  const blocked = loading || Boolean(loadError) || Boolean(busy);
  const selectLocal = (localAgentId?: string) => {
    const choice = choices.find(item => item.agent.id === localAgentId);
    if (choice?.state === "ready") { setTab("local"); setSearch(""); void open(choice); return; }
    setTab("local"); setSearch(""); void load(true);
  };
  const renderChoice = (choice: LocalAgentChoice) => {
    const { agent, contact, added, state, status, statusId, reason } = choice;
    const name = contact ? contactDisplayName(contact) : agent.name;
    const model = contact?.execution?.model || (contact?.configuration?.modelMode === "fixed" ? contact.configuration.model : contact?.profile?.defaults.model || agent.profile?.defaults.model);
    const entry = entryFor(agent.id);
    const testing = checks.active.get(agent.id);
    const unconfirmed = checks.unconfirmed(agent.id);
    const changing = editing === agent.id;
    const configurable = !!contact?.profile?.thinkingLevels?.length && !contact.profile.agentManaged;
    const issue = errors[agent.id] || contact?.replyIssue;
    const lastReply = lastLocalReply(contact);
    const checkStatus = contact?.replyCheck && contact.presence?.state === "online" ? t("localagents.check.passed")
      : (contact?.presence?.state === "online" || (lastReply && contact?.presence?.state === "unknown")) ? t("localagents.check.replySeen")
      : contact?.replyIssue ? t("localagents.check.attention")
      : contact?.presence?.state === "attention" ? t("localagents.check.needsReview") : t("localagents.check.untested");
    const actionLabel = state === "ready" ? added ? t("approvals.decision.openChat") : t("localagents.action.addAndChat")
      : statusId === "contacts.availability.login_required" ? t("localagents.action.goToSignIn") : t("localagents.action.checkSetup");
    return <article className="im-local-candidate" key={agent.id} data-testid={`im-local-candidate-${agent.id}`}>
      <div className="im-local-candidate-main">
        <Avatar contact={contact || { kind: "agent", name, color: "blue", avatarAgent: agent.id }} />
        <div className="im-local-copy"><div className="im-local-name"><strong>{name}</strong>{reason && <span>{reason}</span>}</div>
          {testing ? <Waiting started={testing.started} model={model} /> : <div className="im-local-model-line">
            <small>{[state === "ready" ? checkStatus : status, model].filter(Boolean).join(" · ")}</small>
            {configurable && !changing && <button type="button" className="im-text-button" disabled={blocked || unconfirmed}
              data-testid={`im-local-model-${agent.id}`} onClick={() => { intent.current++; setSavedId(""); setEditing(agent.id); }}>
              {t("localagents.check.settings")}
            </button>}
          </div>}
          {lastReply && <small data-testid={`im-local-last-reply-${agent.id}`}>{lastReply}</small>}
        </div>
        {added && state === "ready" && !testing && <button type="button" className="im-text-button" data-testid={`im-local-recheck-${agent.id}`} disabled={blocked || changing} onClick={() => void open(choice, true)}>{t("localagents.check.retry")}</button>}
        {contact && added && !testing && state === "ready" && onSchedule &&
          <button type="button" className="im-icon" disabled={blocked || changing} onClick={() => onSchedule(contact)} aria-label={t("localagents.aria.schedule", { name })} title={t("localagents.aria.schedule", { name })} data-testid={`im-directory-schedule-${contact.id}`}><Clock3 size={15} /></button>}
        {testing ? <button type="button" className="im-secondary" data-testid={`im-local-cancel-${agent.id}`} disabled={testing.stopping}
          onClick={() => void checks.cancel(agent.id)}><Loader2 size={14} className="working" />
          {t(testing.stopping ? "localagents.check.stopping" : "localagents.check.stopAction")}</button> :
        <button type="button" className={choice === ready[0] && !added && !isGeminiCli(agent.id) ? "im-primary" : "im-secondary"} data-testid={`im-local-action-${agent.id}`} disabled={blocked || changing} onClick={() => state === "ready" ? void open(choice) : contact?.configurationError && onConfigure ? onConfigure(contact) : onConnect()} aria-label={t("localagents.aria.action", { action: actionLabel, name })}>
          {busy === agent.id ? <><Loader2 size={14} className="working" /><span>{t("connections.services.opening")}</span></> : <><span>{actionLabel}</span>{state === "ready" ? <ChevronRight size={14} /> : <ArrowUpRight size={14} />}</>}
        </button>}
      </div>
      {entry ? <div className="im-local-management"><AssistantInstallStatus entry={entry} management={management} compact /><AssistantDetails entry={entry} displayName={name} /></div> : agent.version && <p className="im-local-version">v{agent.version}</p>}
      {isGeminiCli(agent.id) && !testing && agent.auth?.status !== "configured" &&
        <button type="button" className="im-text-button" data-testid={`im-local-antigravity-${agent.id}`} onClick={() => { setTab("discover"); setSearch("Antigravity"); }}>
          {t("localagents.antigravity.open")}<ChevronRight size={14} aria-hidden="true" />
        </button>}
      {testing?.cancelError && <p role="alert" className="im-error">{t("localagents.check.cancelError")}</p>}
      {!testing && issue && <p className="im-error" role="alert">{issue}</p>}
      {unconfirmed && <p className="im-local-warning">{t("localagents.check.unconfirmed")}</p>}
      {contact && changing && <LocalModelSettings contact={contact} onCancel={() => setEditing("")} onSaved={saved => {
        replace(saved); setEditing(""); setSavedId(agent.id);
        setErrors(previous => ({ ...previous, [agent.id]: "" }));
        void onAdded().catch(() => {});
      }} />}
      {!testing && savedId === agent.id && !issue && <p role="status" className="im-local-saved">{t("localagents.check.modelSaved")}</p>}
    </article>;
  };
  const renderUnsupported = ({ agent, contact, status }: LocalAgentChoice) => {
    const entry = entryFor(agent.id);
    const name = contact ? contactDisplayName(contact) : agent.name;
    return <div key={agent.id} className="im-local-unsupported" data-testid={`im-local-candidate-${agent.id}`}>
      <Avatar size="small" contact={contact || { kind: "agent", name, color: "blue", avatarAgent: agent.id }} />
      <span>{name}<small>{status}</small>{entry && <AssistantInstallStatus entry={entry} management={management} compact />}</span>
    </div>;
  };
  return <section className="im-local-picker" data-testid="im-local-picker" aria-busy={loading || Boolean(busy)}>
    <div className="im-local-toolbar">
      {computerAccount !== undefined ? <p className="im-local-account" data-testid="im-computer-account">
        {t("runner.mac.choose", { name: computerAccount })}
      </p> : <div className="im-local-secondary">
        <button type="button" data-testid="dsh-new" disabled={Boolean(busy)} onClick={onCreate}><Cpu size={16}/>{t("catalog.dshShortcut")}</button>
        {onCustomize && <button type="button" data-testid="im-local-customize" disabled={Boolean(busy)} onClick={onCustomize}><Bot size={16} />{t("contacts.editor.titleAgent")}</button>}
        {onCloud && <button type="button" data-testid="im-local-cloud" disabled={Boolean(busy)} onClick={onCloud}><Cloud size={16}/>{t("catalog.dshCloud")}</button>}
      </div>}
      <div className="im-local-tab-row">
      <div className="im-local-tabs" role="tablist" aria-label={t("localagents.aria.assistantSource")} onKeyDown={event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === "Home" ? "local" : event.key === "End" ? "discover" : tab === "local" ? "discover" : "local";
        setTab(next); document.getElementById(`im-local-tab-${next}`)?.focus();
      }}><button type="button" role="tab" id="im-local-tab-local" aria-controls="im-local-panel" aria-selected={tab === "local"} tabIndex={tab === "local" ? 0 : -1} data-testid="im-local-tab-local" onClick={() => setTab("local")}>{t("matrixconversations.agent.myAgent")}<span>{choices.length + remotes.length}</span></button><button type="button" role="tab" id="im-local-tab-discover" aria-controls="im-local-panel" aria-selected={tab === "discover"} tabIndex={tab === "discover" ? 0 : -1} data-testid="im-local-tab-discover" onClick={() => setTab("discover")}>{t("localagents.tab.discover")}{management.catalog && <span>{management.catalog.entries.length + (management.catalog.remote?.entries.length || 0)}</span>}</button></div>
        <button type="button" className="im-icon" data-testid="im-local-refresh" aria-label={t("localagents.aria.updateDirectory")} title={t("localagents.aria.updateDirectory")} disabled={loading || Boolean(busy)} onClick={() => { void load(true); void management.reload(true); }}><RefreshCw size={16} className={loading || inventory?.refreshing ? "working" : ""} /></button>
      </div>
      <label className="im-local-search"><Search size={17} aria-hidden="true" /><input type="search" ref={searchInput} aria-label={tab === "local" ? t("localagents.search.ariaMyAgents") : t("localagents.search.ariaMore")} placeholder={tab === "local" ? t("localagents.search.placeholderMine") : t("localagents.search.placeholderMore")} value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} data-testid="im-local-search" />{search && <button type="button" aria-label={t("localagents.aria.clearSearch")} data-testid="im-local-search-clear" onClick={() => recoverSearch("")}><X size={15} /></button>}</label>
    </div>
    <div className="im-local-content" role="tabpanel" id="im-local-panel" aria-labelledby={`im-local-tab-${tab}`} data-testid="im-local-panel">
      {ready.length > 0 && <p>{t("localagents.check.note")}</p>}
      {tab === "discover" ? <AssistantManagement management={management} localChoices={choices} query={search} onRecoverSearch={recoverSearch} blocked={blocked} onLocal={() => { setTab("local"); setSearch(""); }} onOpen={selectLocal} onOpenRemote={onOpenRemote} /> : <>
        {(loading || inventory?.refreshing) && <p role="status" className="im-local-loading"><Loader2 size={15} className="working" />{inventory ? t("localagents.status.updating") : t("localagents.status.finding")}</p>}
        {ready.length > 0 && <section className="im-local-choices"><h4 className="im-local-group-heading">{t("localagents.check.title")}</h4>{ready.map(renderChoice)}</section>}
        {setup.length > 0 && <section className="im-local-choices"><h4 className="im-local-group-heading">{t("contacts.directory.setup")}</h4>{setup.map(renderChoice)}</section>}
        {matchingRemotes.length > 0 && <section className="im-local-choices" data-testid="im-directory-connected"><h4 className="im-local-group-heading">{t("assistants.filter.remote")}</h4>
          {matchingRemotes.map(contact => {
            const name = contactDisplayName(contact);
            const status = contactStatus(contact);
            const canChat = canStartContactChat(contact) && !contact.configurationError
              && !["login_required", "disconnected"].includes(contact.availability);
            return <article className="im-local-candidate" key={contact.id} data-testid={`im-directory-connected-${contact.id}`}>
              <div className="im-local-candidate-main">
                <Avatar contact={contact} />
                <div className="im-local-copy"><div className="im-local-name"><strong>{name}</strong></div><small>{status.label || (canChat ? t("contacts.availability.ready") : t("localagents.status.needsCheck"))} · A2A</small></div>
                {onSchedule && <button type="button" className="im-icon" disabled={Boolean(busy)} onClick={() => onSchedule(contact)} aria-label={t("localagents.aria.schedule", { name })} title={t("localagents.aria.schedule", { name })} data-testid={`im-directory-schedule-${contact.id}`}><Clock3 size={15} /></button>}
                <button type="button" className="im-secondary" data-testid={`im-directory-open-${contact.id}`} disabled={Boolean(busy)} onClick={() => canChat ? void openRemote(contact) : onConnect()}>{busy === contact.id ? t("connections.services.opening") : canChat ? t("assistants.action.chat") : t("localagents.action.checkConnection")}<ChevronRight size={14} /></button>
              </div>
              {actionError?.id === contact.id && <p className="im-error" role="alert">{actionError.message}</p>}
            </article>;
          })}
        </section>}
        {!loading && !matchingRemotes.length && inventory && !inventory.refreshing && (query ? !matching.length : !ready.length && !setup.length) && <div className="im-local-empty" data-testid="im-local-empty"><p>{query ? t("localagents.empty.noMatch") : unsupported.length ? t("localagents.empty.unsupported") : t("localagents.empty.none")}</p>{query ? <button type="button" className="im-text-button" data-testid="im-local-reset-search" onClick={() => recoverSearch("")}>{t("owneractivity.action.viewAllAgents")}</button> : <div><button type="button" className="im-primary" disabled={Boolean(busy)} data-testid="im-local-discover-empty" onClick={() => setTab("discover")}>{t("localagents.action.discoverMore")}<ChevronRight size={14} /></button><button type="button" className="im-text-button" disabled={Boolean(busy)} data-testid="im-local-connect-empty" onClick={onConnect}>{t("localagents.action.connectOther")}</button></div>}</div>}
        {visibleUnsupported.length > 0 && <section className="im-local-choices"><h4 className="im-local-group-heading">{t("contacts.directory.offline")}</h4>{visibleUnsupported.map(renderUnsupported)}</section>}
        {other.length > 0 && <details className="im-local-other"><summary data-testid="im-local-other">{t("localagents.details.otherUnavailable")}<span>{other.length}</span></summary>{other.map(renderUnsupported)}</details>}
        {loadError && <div className="im-local-load-error"><p className="im-error" role="alert">{loadError}</p><button type="button" className="im-text-button" data-testid="im-local-retry" disabled={loading || Boolean(busy)} onClick={() => void load(true)}>{t("sharing.connection.retry")}</button></div>}
        <AssistantCatalogStatus management={management} />
      </>}
    </div>
    <footer>
      <button type="button" className="im-text-button" data-testid="im-local-connect" disabled={Boolean(busy)} onClick={onConnect}>{t("discovery.page.action.connectionSettings")}<ChevronRight size={14} /></button>
    </footer>
  </section>;
}
