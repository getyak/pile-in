import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Bot, ChevronRight, Clock3, Loader2, RefreshCw, Search, UserPlus, UserRound, X } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { api } from "./api";
import { registerLocalAgent, cancelLocalCheck } from "./local-agent-registration";
import { Avatar } from "./ContactAvatar";
import { contactStatus } from "./contact-presence";
import { contactDisplayName, canStartContactChat } from "./contact-directory.mjs";
import { localAgentChoices, type LocalAgentChoice } from "./local-agent-choices.mjs";
import { AssistantCatalogStatus, AssistantDetails, AssistantInstallStatus, AssistantManagement, useAssistantManagement } from "./AssistantManagement";
import type { Contact, Integrations } from "./types";
import "./local-agent-picker.css";

export type AgentPickerTab = "local" | "discover";

export function LocalAgentPicker({ onAdded, onOpen, onConnect, onConfigure, onCustomize, onFriends, onOpenRemote, onSchedule, recentContactIds = [], initialTab = "local" }: {
  onAdded: () => Promise<void>; onOpen: (contact: Contact) => Promise<void>; onConnect: () => void;
  onConfigure?: (contact: Contact) => void; onCustomize?: (kind: "agent" | "human") => void; recentContactIds?: readonly string[];
  onFriends?: () => void;
  onSchedule?: (contact: Contact) => void;
  onOpenRemote: (id: string, current: () => boolean) => Promise<void>;
  initialTab?: AgentPickerTab;
}) {
  useI18n();
  const [tab, setTab] = useState<AgentPickerTab>(initialTab);
  const [search, setSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const [inventory, setInventory] = useState<Integrations | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState("");
  const [checking, setChecking] = useState("");
  const [loadError, setLoadError] = useState(""), [actionError, setActionError] = useState<{ id: string; message: string } | null>(null);
  const alive = useRef(true), action = useRef(false), sequence = useRef(0);
  const pending = useRef(new Map<string, string>());
  const load = useCallback(async (force = false) => {
    if (action.current) return;
    const version = ++sequence.current;
    setLoading(true); setLoadError("");
    try {
      const next = await api<Integrations>(force ? "/integrations/refresh" : "/integrations", force ? {} : undefined);
      const people = await api<{ contacts: Contact[] }>("/contacts");
      if (!alive.current || version !== sequence.current) return;
      setInventory(next); setContacts(people.contacts);
    } catch (e) { if (alive.current && version === sequence.current) setLoadError(e instanceof Error ? e.message : t("localagents.error.checkAssistants")); }
    finally { if (alive.current && version === sequence.current) setLoading(false); }
  }, []);
  const installed = useCallback(() => load(true), [load]);
  const management = useAssistantManagement(installed);
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; sequence.current++; }; }, [load]);

  const open = async (choice: LocalAgentChoice, recheck = false) => {
    if (action.current || loading || loadError || choice.state !== "ready" || !choice.contact) return;
    action.current = true; setBusy(choice.agent.id); setActionError(null);
    try {
      let saved = choice.contact;
      if (!choice.added || recheck) {
        setChecking(choice.agent.id);
        const result = await registerLocalAgent(pending.current, choice.agent.id, recheck);
        const adopted = result.find(person => person.id === saved.id);
        if (!adopted) throw new Error(t("localagents.error.addUnconfirmed"));
        saved = adopted;
        if (!alive.current) return;
        setContacts(previous => previous.map(person => person.id === saved.id ? saved : person));
      }
      if (saved.availability !== "ready" || saved.configurationError) throw new Error(t("localagents.error.setupChanged"));
      await onAdded();
      if (alive.current && !recheck) await onOpen(saved);
    } catch (e) {
      if (alive.current) {
        setActionError({ id: choice.agent.id, message: e instanceof Error ? e.message : t("localagents.error.openChat") });
        if (recheck) {
          const people = await api<{ contacts: Contact[] }>("/contacts").catch(() => null);
          if (people && alive.current) { setContacts(people.contacts); await onAdded().catch(() => {}); }
        }
      }
    }
    finally { action.current = false; if (alive.current) { setChecking(""); setBusy(""); } }
  };
  const openRemote = async (contact: Contact) => {
    if (action.current || contact.binding?.type !== "connection") return;
    action.current = true; setBusy(contact.id); setActionError(null);
    try { await onOpenRemote(contact.binding.connectionId, () => alive.current); }
    catch (error) { if (alive.current) setActionError({ id: contact.id, message: error instanceof Error ? error.message : t("localagents.error.openChatShort") }); }
    finally { action.current = false; if (alive.current) setBusy(""); }
  };
  const choices = localAgentChoices(inventory, contacts, recentContactIds);
  const remotes = contacts.filter(contact => contact.kind === "agent" && contact.connectionType === "a2a"
    && contact.binding?.type === "connection");
  const query = search.trim().toLocaleLowerCase();
  const matchingRemotes = remotes.filter(contact => [contactDisplayName(contact), contact.sourceName, contact.description, "A2A"].join(" ").toLocaleLowerCase().includes(query));
  const matching = choices.filter(({ agent, contact }) => [agent.name, contact && contactDisplayName(contact),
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
    const testing = checking === agent.id;
    const checkStatus = contact?.replyCheck ? t("localagents.check.passed") : t("localagents.check.untested");
    const actionLabel = state === "ready" ? added ? t("approvals.decision.openChat") : t("localagents.action.addAndChat")
      : statusId === "contacts.availability.login_required" ? t("localagents.action.goToSignIn") : t("localagents.action.checkSetup");
    return <article className="im-local-candidate" key={agent.id} data-testid={`im-local-candidate-${agent.id}`}>
      <div className="im-local-candidate-main">
        <Avatar contact={contact || { kind: "agent", name, color: "blue", avatarAgent: agent.id }} />
        <div className="im-local-copy"><div className="im-local-name"><strong>{name}</strong>{reason && <span>{reason}</span>}</div>
          <small>{[testing ? t("localagents.check.pending") : state === "ready" ? checkStatus : status, model].filter(Boolean).join(" · ")}</small>
        </div>
        {added && state === "ready" && !testing && <button type="button" className="im-text-button" data-testid={`im-local-recheck-${agent.id}`} disabled={blocked} onClick={() => void open(choice, true)}>{t("localagents.check.retry")}</button>}
        {contact && added && state === "ready" && onSchedule &&
          <button type="button" className="im-icon" disabled={blocked} onClick={() => onSchedule(contact)} aria-label={t("localagents.aria.schedule", { name })} data-testid={`im-directory-schedule-${contact.id}`}><Clock3 size={15} /></button>}
        {testing ? <button type="button" className="im-secondary" data-testid={`im-local-cancel-${agent.id}`} onClick={() => {
          void cancelLocalCheck(pending.current, agent.id, added).catch(() => { /* Active request reports the outcome. */ });
        }}><Loader2 size={14} className="working" />{t("localagents.check.stopAction")}</button> :
        <button type="button" className={choice === ready[0] && !added ? "im-primary" : "im-secondary"} data-testid={`im-local-action-${agent.id}`} disabled={blocked} onClick={() => state === "ready" ? void open(choice) : contact?.configurationError && onConfigure ? onConfigure(contact) : onConnect()} aria-label={t("localagents.aria.action", { action: actionLabel, name })}>
          {busy === agent.id ? <><Loader2 size={14} className="working" /><span>{t("connections.services.opening")}</span></> : <><span>{actionLabel}</span>{state === "ready" ? <ChevronRight size={14} /> : <ArrowUpRight size={14} />}</>}
        </button>}
      </div>
      {entry ? <div className="im-local-management"><AssistantInstallStatus entry={entry} management={management} compact /><AssistantDetails entry={entry} displayName={name} /></div> : agent.version && <p className="im-local-version">v{agent.version}</p>}
      {actionError?.id === agent.id && <p className="im-error" role="alert">{actionError.message}</p>}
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
      <div className="im-local-tab-row">
      <div className="im-local-tabs" role="tablist" aria-label={t("localagents.aria.assistantSource")} onKeyDown={event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === "Home" ? "local" : event.key === "End" ? "discover" : tab === "local" ? "discover" : "local";
        setTab(next); document.getElementById(`im-local-tab-${next}`)?.focus();
      }}><button type="button" role="tab" id="im-local-tab-local" aria-controls="im-local-panel" aria-selected={tab === "local"} tabIndex={tab === "local" ? 0 : -1} data-testid="im-local-tab-local" onClick={() => setTab("local")}>{t("matrixconversations.agent.myAgent")}<span>{choices.length + remotes.length}</span></button><button type="button" role="tab" id="im-local-tab-discover" aria-controls="im-local-panel" aria-selected={tab === "discover"} tabIndex={tab === "discover" ? 0 : -1} data-testid="im-local-tab-discover" onClick={() => setTab("discover")}>{t("localagents.tab.discover")}{management.catalog && <span>{management.catalog.entries.length + (management.catalog.remote?.entries.length || 0)}</span>}</button></div>
        <button type="button" className="im-icon" data-testid="im-local-refresh" aria-label={t("localagents.aria.updateDirectory")} disabled={loading || Boolean(busy)} onClick={() => { void load(true); void management.reload(true); }}><RefreshCw size={16} className={loading ? "working" : ""} /></button>
      </div>
      <label className="im-local-search"><Search size={17} aria-hidden="true" /><input type="search" ref={searchInput} aria-label={tab === "local" ? t("localagents.search.ariaMyAgents") : t("localagents.search.ariaMore")} placeholder={tab === "local" ? t("localagents.search.placeholderMine") : t("localagents.search.placeholderMore")} value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} data-testid="im-local-search" />{search && <button type="button" aria-label={t("localagents.aria.clearSearch")} data-testid="im-local-search-clear" onClick={() => { setSearch(""); searchInput.current?.focus(); }}><X size={15} /></button>}</label>
    </div>
    <div className="im-local-content" role="tabpanel" id="im-local-panel" aria-labelledby={`im-local-tab-${tab}`} data-testid="im-local-panel">
      {ready.length > 0 && <p>{t("localagents.check.note")}</p>}
      {tab === "discover" ? <AssistantManagement management={management} localChoices={choices} query={search} blocked={blocked} onLocal={() => { setTab("local"); setSearch(""); }} onOpen={selectLocal} onOpenRemote={onOpenRemote} /> : <>
        {loading && <p role="status" className="im-local-loading"><Loader2 size={15} className="working" />{inventory ? t("localagents.status.updating") : t("localagents.status.finding")}</p>}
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
                {onSchedule && <button type="button" className="im-icon" disabled={Boolean(busy)} onClick={() => onSchedule(contact)} aria-label={t("localagents.aria.schedule", { name })} data-testid={`im-directory-schedule-${contact.id}`}><Clock3 size={15} /></button>}
                <button type="button" className="im-secondary" data-testid={`im-directory-open-${contact.id}`} disabled={Boolean(busy)} onClick={() => canChat ? void openRemote(contact) : onConnect()}>{busy === contact.id ? t("connections.services.opening") : canChat ? t("assistants.action.chat") : t("localagents.action.checkConnection")}<ChevronRight size={14} /></button>
              </div>
              {actionError?.id === contact.id && <p className="im-error" role="alert">{actionError.message}</p>}
            </article>;
          })}
        </section>}
        {!loading && !matchingRemotes.length && inventory && (query ? !matching.length : !ready.length && !setup.length) && <div className="im-local-empty" data-testid="im-local-empty"><p>{query ? t("localagents.empty.noMatch") : unsupported.length ? t("localagents.empty.unsupported") : t("localagents.empty.none")}</p>{query ? <button type="button" className="im-text-button" data-testid="im-local-reset-search" onClick={() => { setSearch(""); searchInput.current?.focus(); }}>{t("owneractivity.action.viewAllAgents")}</button> : <div><button type="button" className="im-primary" disabled={Boolean(busy)} data-testid="im-local-discover-empty" onClick={() => setTab("discover")}>{t("localagents.action.discoverMore")}<ChevronRight size={14} /></button><button type="button" className="im-text-button" disabled={Boolean(busy)} data-testid="im-local-connect-empty" onClick={onConnect}>{t("localagents.action.connectOther")}</button></div>}</div>}
        {visibleUnsupported.length > 0 && <section className="im-local-choices"><h4 className="im-local-group-heading">{t("contacts.directory.offline")}</h4>{visibleUnsupported.map(renderUnsupported)}</section>}
        {other.length > 0 && <details className="im-local-other"><summary data-testid="im-local-other">{t("localagents.details.otherUnavailable")}<span>{other.length}</span></summary>{other.map(renderUnsupported)}</details>}
        {loadError && <div className="im-local-load-error"><p className="im-error" role="alert">{loadError}</p><button type="button" className="im-text-button" data-testid="im-local-retry" disabled={loading || Boolean(busy)} onClick={() => void load(true)}>{t("sharing.connection.retry")}</button></div>}
        <AssistantCatalogStatus management={management} />
      </>}
    </div>
    <footer>
      {onCustomize && <div className="im-local-secondary"><button type="button" data-testid="im-local-customize" disabled={Boolean(busy)} onClick={() => onCustomize("agent")}><Bot size={16} />{t("contacts.editor.titleAgent")}</button><button type="button" data-testid="im-local-human" disabled={Boolean(busy)} onClick={() => onCustomize("human")}><UserRound size={16} />{t("localagents.action.saveLocalContact")}</button>{onFriends && <button type="button" data-testid="im-local-add-friend" disabled={Boolean(busy)} onClick={onFriends}><UserPlus size={16} />{t("localagents.action.addFriend")}</button>}</div>}
      <button type="button" className="im-text-button" data-testid="im-local-connect" disabled={Boolean(busy)} onClick={onConnect}>{t("discovery.page.action.connectionSettings")}<ChevronRight size={14} /></button>
    </footer>
  </section>;
}
