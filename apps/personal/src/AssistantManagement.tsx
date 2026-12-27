import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { activeLocale, dateTimeFormat, t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { ArrowUpRight, Check, ChevronRight, Download, Loader2, Plus, RefreshCw } from "lucide-react";
import { api, key, RequestError } from "./api";
import { antigravityId, googleAgentAliases, isGeminiCli } from "./google-agents";
import { Avatar } from "./ContactAvatar";
import { AgentDirectoryCard, CatalogAvatar } from "./AgentDirectoryCard";
import { RemoteAgentSetup } from "./RemoteAgentSetup";
import { contactDisplayName } from "./contact-directory.mjs";
import type { LocalAgentChoice } from "./local-agent-choices.mjs";
import type { AssistantCatalog, AssistantEntry, AssistantOperation, RemoteAgentEntry } from "./assistant-management-types";
import "./assistant-management.css";

type Action = AssistantOperation["action"];
const runtimeSetup = {
  npm: { label: "assistants.setup.node" as const, url: "https://nodejs.org/en/download" },
  uv: { label: "assistants.setup.uv" as const, url: "https://docs.astral.sh/uv/getting-started/installation/" },
};
const catalogRank = { ready: 0, installed: 1, install: 2, unavailable: 3 };

function catalogGroup(entry: AssistantEntry, choice?: LocalAgentChoice): keyof typeof catalogRank {
  if (!entry.installed) return entry.installSupported && entry.latestVersion ? "install" : "unavailable";
  if (choice?.state === "unsupported") return "unavailable";
  return choice?.state === "ready" ? "ready" : "installed";
}

type InstallRequest = { clientId: string; action: Action; version: string | null; operationId?: string };
// Closing the picker must not turn a lost receipt into a new install request.
const installRequests = new Map<string, InstallRequest>();
// Receipts outlive one picker mount, so a background completion is handled once.
const observedCompletions = new Set<string>();
const active = (operation: AssistantOperation) => operation.state === "queued" || operation.state === "running";
const text = (error: unknown) => error instanceof Error ? error.message : t("assistants.error.catalog");

/** The directory is independent of local discovery: an offline catalog must not block an existing chat. */
export function useAssistantManagement(onInstalled: () => Promise<void>) {
  const [catalog, setCatalog] = useState<AssistantCatalog | null>(null);
  const [loading, setLoading] = useState(true), [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState<string[]>([]);
  const [uncertain, setUncertain] = useState<string[]>(() => [...installRequests].filter(([, request]) => !request.operationId).map(([id]) => id));
  const alive = useRef(true), sequence = useRef(0), polling = useRef(false);
  const requests = useRef(installRequests);
  const locks = useRef(new Set<string>()), observed = useRef(observedCompletions);
  const installedRef = useRef(onInstalled);
  installedRef.current = onInstalled;

  const accept = useCallback((snapshot: AssistantCatalog) => {
    if (!alive.current) return;
    setCatalog(snapshot);
    const latest = new Map<string, AssistantOperation>();
    let refreshLocal = false;
    for (const operation of [...snapshot.operations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
      if (!latest.has(operation.agentId)) latest.set(operation.agentId, operation);
    }
    for (const operation of latest.values()) {
      if (active(operation)) continue;
      const pending = requests.current.get(operation.agentId);
      // A historical result cannot reconcile a newer request whose receipt was lost.
      if (pending && pending.operationId !== operation.id) continue;
      requests.current.delete(operation.agentId);
      setUncertain(previous => previous.filter(id => id !== operation.agentId));
      if (operation.state === "succeeded" && !observed.current.has(operation.id)) {
        observed.current.add(operation.id);
        refreshLocal = true;
      }
    }
    if (refreshLocal) void installedRef.current().catch(() => { /* Local discovery displays its own recoverable error. */ });
  }, []);

  const reload = useCallback(async (refresh = false, quiet = false) => {
    const version = ++sequence.current;
    if (!quiet) { setError(""); if (refresh) setRefreshing(true); else setLoading(true); }
    try {
      const snapshot = await api<AssistantCatalog>(refresh ? "/assistants/refresh" : "/assistants", refresh ? {} : undefined);
      if (!alive.current || version !== sequence.current) return;
      accept(snapshot); setError("");
    } catch (failure) { if (alive.current && version === sequence.current) setError(text(failure)); }
    finally { if (alive.current && !quiet) { setLoading(false); setRefreshing(false); } }
  }, [accept]);

  useEffect(() => {
    alive.current = true; void reload();
    return () => { alive.current = false; sequence.current++; };
  }, [reload]);

  // A cached snapshot can still say "refreshing" after a failed poll. Its
  // stale flags must not block search recovery or the manual retry button.
  const checkingSources = Boolean((catalog?.source.refreshing || catalog?.remote?.source.refreshing) && !error);
  const fetching = refreshing || checkingSources;
  const needsPolling = Boolean(catalog?.operations.some(active) || uncertain.length || checkingSources);
  useEffect(() => {
    if (!needsPolling || loading || refreshing) return;
    let disposed = false;
    const poll = async () => {
      if (disposed || polling.current || document.hidden) return;
      polling.current = true;
      try { await reload(false, true); } finally { polling.current = false; }
    };
    const timer = setInterval(() => void poll(), 1500);
    const visible = () => { if (!document.hidden) void poll(); };
    document.addEventListener("visibilitychange", visible);
    return () => { disposed = true; clearInterval(timer); document.removeEventListener("visibilitychange", visible); };
  }, [needsPolling, reload, loading, refreshing]);

  const request = useCallback(async (entry: AssistantEntry, action: Action) => {
    const existing = requests.current.get(entry.id);
    if (locks.current.has(entry.id) || (!existing && (!entry.installSupported || !entry.latestVersion))) return;
    locks.current.add(entry.id); setSubmitting(previous => [...previous, entry.id]);
    setActionErrors(previous => { const next = { ...previous }; delete next[entry.id]; return next; });
    let pending = existing;
    if (!pending) {
      pending = { clientId: key(), action, version: entry.latestVersion }; requests.current.set(entry.id, pending);
    }
    try {
      const operation = await api<AssistantOperation>("/assistants/install", { agentId: entry.id, action: pending.action, expectedVersion: pending.version, clientId: pending.clientId });
      if (!alive.current) return;
      pending.operationId = operation.id;
      setCatalog(previous => previous ? { ...previous, operations: [operation, ...previous.operations.filter(item => item.id !== operation.id)] } : previous);
      setUncertain(previous => previous.filter(id => id !== entry.id));
      if (!active(operation)) {
        requests.current.delete(entry.id);
        if (operation.state === "succeeded") { observed.current.add(operation.id); await installedRef.current().catch(() => {}); }
      }
      await reload(false, true);
    } catch (failure) {
      if (!alive.current) return;
      const rejected = failure instanceof RequestError && failure.status >= 400 && failure.status < 500 && failure.status !== 408;
      if (rejected) { requests.current.delete(entry.id); setUncertain(previous => previous.filter(id => id !== entry.id)); }
      else setUncertain(previous => previous.includes(entry.id) ? previous : [...previous, entry.id]);
      const message = failure instanceof RequestError && failure.code === "version_changed" ? t("assistants.error.versionChanged") : text(failure);
      setActionErrors(previous => ({ ...previous, [entry.id]: rejected ? message : `${message}${t("assistants.error.unconfirmed")}` }));
      await reload(false, true);
    } finally {
      locks.current.delete(entry.id);
      if (alive.current) setSubmitting(previous => previous.filter(id => id !== entry.id));
    }
  }, [reload]);

  const operationFor = (id: string) => catalog?.operations.filter(operation => operation.agentId === id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const busyFor = (id: string) => submitting.includes(id) || Boolean(catalog?.operations.some(operation => operation.agentId === id && active(operation)));
  return { catalog, loading, fetching, error, actionErrors, uncertain, reload, request, operationFor, busyFor };
}

export type AssistantManagementState = ReturnType<typeof useAssistantManagement>;

export function AssistantCatalogStatus({ management }: { management: AssistantManagementState }) {
  useI18n();
  const { catalog, error, loading, fetching, reload } = management;
  const checked = catalog?.source.checkedAt;
  // The unavailable state already has a localized explanation. Keep specific
  // refresh failures and partial-update details separate from that fallback.
  const detail = error || (catalog?.source.status !== "unavailable" && catalog?.source.error);
  const date = checked ? new Date(checked) : null;
  const when = date && Number.isFinite(date.getTime()) ? dateTimeFormat(activeLocale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(date) : "";
  return <div className="im-assistant-catalog-status" data-testid="im-assistant-catalog-status">
    <p>{loading && !catalog ? <><Loader2 size={13} className="working" />{t("assistants.status.loading")}</> : error ? t("assistants.status.error") : fetching ? <><Loader2 size={13} className="working" />{t("assistants.status.checking")}</> : catalog?.source.status === "unavailable" ? t("assistants.status.unavailable") : catalog?.source.status === "cached" ? `${t("assistants.status.cached")}${when ? t("assistants.status.checkedAt", { when }) : ""}` : `${t("assistants.status.daily")}${when ? t("assistants.status.checkedAt", { when }) : ""}`}</p>
    <button type="button" className="im-text-button" disabled={loading || fetching} onClick={() => void reload(true)} data-testid="im-assistant-catalog-refresh"><RefreshCw size={13} className={fetching ? "working" : ""} />{fetching ? t("assistants.status.refreshing") : t("assistants.status.refresh")}</button>
    {detail && <span className="im-assistant-catalog-error" data-testid="im-assistant-catalog-error">{detail}</span>}
    {catalog?.remote?.source.error && <span className="im-assistant-catalog-error" role="status">{catalog.remote.source.error}</span>}
  </div>;
}

export function AssistantInstallStatus({ entry, management, compact = false }: { entry: AssistantEntry; management: AssistantManagementState; compact?: boolean }) {
  useI18n();
  const operation = management.operationFor(entry.id), pending = management.busyFor(entry.id);
  const error = management.actionErrors[entry.id];
  const failed = operation && (operation.state === "failed" || operation.state === "interrupted");
  const uncertain = management.uncertain.includes(entry.id);
  const action: Action = entry.installed ? "update" : "install";
  const canInstall = entry.installSupported && entry.latestVersion;
  const needsAction = !entry.installed || entry.updateAvailable || failed;
  const setup = entry.runtimeRequired ? { label: t(runtimeSetup[entry.runtimeRequired].label), url: runtimeSetup[entry.runtimeRequired].url }
    : entry.repository ? { label: t("assistants.action.projectSetup"), url: entry.repository } : null;
  return <div className={`im-assistant-install ${compact ? "compact" : ""}`} data-testid={`im-assistant-install-${entry.id}`}>
    {entry.installed && <span className="im-assistant-version">{entry.installedVersion ? `v${entry.installedVersion}` : t("assistants.version.unknown")}{entry.source && <span> · {t(entry.source === "managed" ? "assistants.source.managed" : "assistants.source.existing")}</span>}</span>}
    {pending ? <p role="status" className="im-assistant-progress" data-testid={`im-assistant-progress-${entry.id}`}><Loader2 size={13} className="working" />{operation?.progress || t("assistants.install.preparing")}</p>
      : uncertain ? <button type="button" className="im-text-button" data-testid={`im-assistant-retry-${entry.id}`} onClick={() => void management.request(entry, action)}><RefreshCw size={13} />{t("assistants.install.checkOriginal")}</button>
      : needsAction && !canInstall ? (setup && <a className="im-text-button" href={setup.url} target="_blank" rel="noopener noreferrer" data-testid={`im-assistant-setup-${entry.id}`}>{setup.label}<ArrowUpRight size={13} aria-hidden="true" /></a>)
      : failed ? <button type="button" className="im-text-button" data-testid={`im-assistant-retry-${entry.id}`} onClick={() => void management.request(entry, action)}><RefreshCw size={13} />{t(operation.action === "update" ? "assistants.install.retryUpdate" : "assistants.install.retryInstall")}</button>
      : entry.installed && entry.updateAvailable ? <button type="button" className="im-text-button" data-testid={`im-assistant-update-${entry.id}`} onClick={() => void management.request(entry, "update")}>{t("assistants.install.upgradeTo", { version: entry.latestVersion ?? "" })}<ArrowUpRight size={12} /></button>
      : !entry.installed && <button type="button" className="im-secondary" data-testid={`im-assistant-install-action-${entry.id}`} onClick={() => void management.request(entry, "install")}><Download size={14} />{t("assistants.install.installVersion", { version: entry.latestVersion ?? "" })}</button>}
    {entry.reason && (needsAction || !compact) && !pending && <p className="im-assistant-reason" data-testid={`im-assistant-reason-${entry.id}`}>{entry.reason}</p>}
    {(error || failed) && !pending && <p className="im-error" role="alert" data-testid={`im-assistant-error-${entry.id}`}>{error || operation?.error || t("assistants.install.failed")}</p>}
  </div>;
}

export function AssistantDetails({ entry, displayName = entry.name }: { entry: AssistantEntry; displayName?: string }) {
  useI18n();
  return <details className="im-assistant-details"><summary data-testid={`im-assistant-details-${entry.id}`}>{t("assistants.details.versionAndSource")}</summary><dl>
    {displayName !== entry.name && <div><dt>{t("assistants.details.sourceName")}</dt><dd>{entry.name}</dd></div>}
    <div><dt>{t("assistants.details.accessMethod")}</dt><dd>{entry.kind === "acp" ? t("assistants.details.acpAdapter") : t("assistants.details.nativeProgram")}</dd></div>
    <div><dt>{t("assistants.details.latestVersion")}</dt><dd>{entry.latestVersion ? `v${entry.latestVersion}` : t("assistants.details.notFetched")}</dd></div>
    {entry.source && <div><dt>{t("assistants.details.installSource")}</dt><dd>{entry.source === "managed" ? t("assistants.details.managedInstall") : t("assistants.details.existingInstall")}</dd></div>}
    {entry.path && <div><dt>{t("assistants.details.programPath")}</dt><dd>{entry.path}</dd></div>}
    {entry.authors?.length ? <div><dt>{t("assistants.details.maintainers")}</dt><dd>{entry.authors.join(t("approvals.decision.listSeparator"))}</dd></div> : null}
    {entry.repository && <div><dt>{t("assistants.details.projectSource")}</dt><dd><a href={entry.repository} target="_blank" rel="noopener noreferrer">{t("assistants.details.viewProject")}<ArrowUpRight size={11} /></a></dd></div>}
    {entry.website && entry.website !== entry.repository && <div><dt>{t("assistants.details.website")}</dt><dd><a href={entry.website} target="_blank" rel="noopener noreferrer">{t("assistants.details.viewSite")}<ArrowUpRight size={11} /></a></dd></div>}
    {entry.license && <div><dt>{t("assistants.details.license")}</dt><dd>{entry.licenseUrl ? <a href={entry.licenseUrl} target="_blank" rel="noopener noreferrer">{entry.license}<ArrowUpRight size={11} /></a> : entry.license}</dd></div>}
  </dl></details>;
}

type DirectoryFilter = "all" | "local" | "remote";
type DirectoryCard = {
  id: string; name: string; location: Exclude<DirectoryFilter, "all">; keywords: string[];
  order: number; collapsed?: boolean; recommended?: boolean; seenAt?: number; render: () => ReactNode;
};
const starterAgents = new Set([antigravityId, "opencode"]);
const sevenDays = 7 * 24 * 60 * 60 * 1000;

function RemoteDetails({ entry }: { entry: RemoteAgentEntry }) {
  useI18n();
  return <details className="im-assistant-details"><summary data-testid={`im-assistant-details-${entry.id}`}>{t("assistants.details.capabilitiesAndSource")}</summary>
    <dl>
      <div><dt>{t("assistants.details.service")}</dt><dd>{entry.site ? <a href={entry.site} target="_blank" rel="noopener noreferrer">{new URL(entry.url).host}<ArrowUpRight size={11} /></a> : new URL(entry.url).host}</dd></div>
      {entry.requiresAuth && <div><dt>{t("assistants.details.accessCondition")}</dt><dd>{t("assistants.details.serverToken")}</dd></div>}
      {entry.paymentDeclared && <div><dt>{t("assistants.details.fee")}</dt><dd>{t("assistants.details.mayCharge")}</dd></div>}
      {entry.skills?.map((skill, i) => <div key={`${i}-${skill.name}`}><dt>{skill.name}</dt><dd>{skill.description || skill.examples?.[0] || ""}</dd></div>)}
    </dl>
  </details>;
}

export function AssistantManagement({ management, localChoices, query, onRecoverSearch, onLocal, onOpen, onOpenRemote, blocked = false }: {
  management: AssistantManagementState; localChoices: readonly LocalAgentChoice[]; query: string;
  onRecoverSearch: (value: string) => void; onLocal: () => void;
  onOpen?: (localAgentId: string) => void; onOpenRemote: (id: string, current: () => boolean) => Promise<void>; blocked?: boolean;
}) {
  useI18n();
  const { catalog, loading, fetching, error } = management;
  const [filter, setFilter] = useState<DirectoryFilter>("all");
  const [connect, setConnect] = useState<RemoteAgentEntry | "manual" | null>(null);
  const search = query.trim().toLocaleLowerCase();
  const now = Date.parse(catalog?.checkedAt || "");
  const choices = new Map<string, LocalAgentChoice>(localChoices.map(choice => [choice.agent.id, choice]));
  const local: DirectoryCard[] = (catalog?.entries || []).flatMap((entry): DirectoryCard[] => {
    const choice = choices.get(entry.localAgentId);
    const name = choice?.contact ? contactDisplayName(choice.contact) : entry.name;
    const group = catalogGroup(entry, choice);
    const operation = management.operationFor(entry.id);
    const inProgress = management.busyFor(entry.id) || management.uncertain.includes(entry.id) || Boolean(management.actionErrors[entry.id])
      || operation?.state === "failed" || operation?.state === "interrupted";
    const legacy = isGeminiCli(entry.id);
    // Preserve installed legacy bindings and pending operations. Offer one
    // installation route on explicit search, even when ACP lists Gemini twice.
    if (legacy && !entry.installed && !choice?.added && !inProgress &&
        (!search || entry.id === "acp_gemini" && catalog?.entries.some(item => item.id === "gemini"))) return [];
    const description = legacy ? t("localagents.gemini.legacy") : entry.description;
    const seenAt = Date.parse(entry.firstSeenAt || "");
    const recent = seenAt <= now && seenAt > now - sevenDays;
    const protocolLabel = entry.kind === "acp" ? t("assistants.kind.acp") : t("assistants.kind.native");
    const installedAction = entry.installed && <button type="button" className="im-text-button" disabled={blocked || inProgress} onClick={() => onOpen ? onOpen(entry.localAgentId) : onLocal()} data-testid={`im-assistant-open-${entry.id}`}>{group === "ready" ? choice?.added ? t("assistants.action.chat") : t("localagents.action.addAndChat") : t("assistants.action.viewAssistant")}<ChevronRight size={14} /></button>;
    return [{
      id: entry.id, name, location: "local", order: catalogRank[group], seenAt,
      keywords: [name, entry.name, choice?.contact?.sourceName || "", description, googleAgentAliases(entry.id), protocolLabel, ...(entry.authors || [])],
      collapsed: group === "unavailable" && !choice?.added && !inProgress,
      recommended: !legacy && group === "install" && (recent || starterAgents.has(entry.id)),
      render: () => <AgentDirectoryCard id={entry.id} name={name}
        icon={<CatalogAvatar id={entry.id} name={name} hasIcon={entry.hasIcon} />}
        meta={<>{t("assistants.meta.local", { kind: protocolLabel })}{entry.installed && <> · <Check size={10} />{t("assistants.meta.installed")}</>}</>}
        description={description} action={installedAction} details={<AssistantDetails entry={entry} displayName={name} />}>
        <AssistantInstallStatus entry={entry} management={management} />
      </AgentDirectoryCard>
    }];
  });
  const remote: DirectoryCard[] = (catalog?.remote?.entries || []).map(entry => ({
    id: entry.id, name: entry.name, location: "remote", order: entry.unavailable ? 3 : 2,
    keywords: [entry.name, entry.description, "A2A", ...((entry.skills || []).flatMap(skill => [skill.name, skill.description || ""]))],
    recommended: Boolean(entry.featured && !entry.unavailable),
    render: () => <AgentDirectoryCard id={entry.id} name={entry.name}
      icon={<Avatar contact={{ kind: "agent", name: entry.name, icon: "compass", color: "teal" }} size="small" />}
      meta={<>{t("assistants.meta.remote")}{entry.requiresAuth && t("assistants.meta.token")}{entry.unavailable && t("assistants.meta.recheck")}</>}
      description={entry.description} details={<RemoteDetails entry={entry} />}
      action={<button type="button" className="im-secondary im-directory-remote-action" onClick={() => setConnect(entry)} data-testid={`im-directory-remote-${entry.id}`}>{t("connections.connect")}<ArrowUpRight size={13} /></button>} />
  }));
  // Search only the catalog already on screen. Switching sources must never
  // probe a remote endpoint or start an installation.
  const matches = [...local, ...remote].filter(item => !search || item.keywords.join(" ").toLocaleLowerCase().includes(search));
  const entries = matches.filter(item => filter === "all" || item.location === filter)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, activeLocale()) || a.id.localeCompare(b.id));
  const otherSource = search && !entries.length ? matches[0]?.location : undefined;
  const recommended = search ? [] : entries.filter(item => item.recommended)
    .sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0));
  const firstRemote = recommended.find(item => item.location === "remote");
  const highlights = firstRemote && filter === "all"
    ? [firstRemote, ...recommended.filter(item => item !== firstRemote)].slice(0, 4)
    : recommended.slice(0, 4);
  const rest = entries.filter(item => !highlights.includes(item) && (search || !item.collapsed));
  const other = entries.filter(item => !search && item.collapsed && !highlights.includes(item));
  const showSetup = !loading && !fetching && !error && filter !== "remote" &&
    ["antigravity", "agy", "反重力"].includes(search) && !local.some(item => item.id === antigravityId);
  const cards = (items: DirectoryCard[]) => <div className="im-assistant-catalog-list">{items.map(item => <Fragment key={item.id}>{item.render()}</Fragment>)}</div>;

  return <div className="im-assistant-discovery" data-testid="im-assistant-discovery">
    <div className="im-directory-toolbar">
      <div role="group" aria-label={t("assistants.filter.label")} className="im-directory-filters">
        {([["all", "contacts.group.filterAll"], ["local", "assistants.filter.local"], ["remote", "assistants.filter.remote"]] as const).map(([id, labelId]) =>
          <button key={id} type="button" aria-pressed={filter === id} data-testid={`im-directory-filter-${id}`} onClick={() => setFilter(id)}>{t(labelId)}</button>)}
      </div>
      <button type="button" className="im-text-button" onClick={() => setConnect("manual")} data-testid="im-directory-add-address"><Plus size={15} />{t("connections.add.a2a")}</button>
    </div>
    {connect && <RemoteAgentSetup key={connect === "manual" ? "manual" : connect.id} entry={connect === "manual" ? undefined : connect} onClose={() => setConnect(null)} onOpen={onOpenRemote} />}
    <AssistantCatalogStatus management={management} />
    {!loading && !fetching && (!error || Boolean(catalog)) && !showSetup && entries.length === 0 &&
      <div className="im-assistant-empty" data-testid="im-assistant-catalog-empty">
        <strong role="status">{otherSource ? t("assistants.empty.filtered") : search ? t("assistants.empty.noMatch")
          : filter === "remote" ? t("assistants.empty.noRemote") : t("assistants.empty.noInstallable")}</strong>
        {otherSource ? <button type="button" className="im-text-button" data-testid="im-directory-show-matches"
          onClick={() => { setFilter(otherSource); onRecoverSearch(query); }}>
          {otherSource === "local" ? t("assistants.action.showLocalMatches") : t("assistants.action.showRemoteMatches")}
        </button> : search && <button type="button" className="im-text-button" data-testid="im-directory-clear-search"
          onClick={() => onRecoverSearch("")}>{t("library.action.clearSearch")}</button>}
      </div>}
    {showSetup &&
      <a className="im-text-button" href="https://antigravity.google/docs/install/?tab=cli" target="_blank" rel="noopener noreferrer" data-testid="im-antigravity-setup">
        Google Antigravity · {t("assistants.action.projectSetup")}<ArrowUpRight size={13} aria-hidden="true" />
      </a>}
    {highlights.length > 0 && <section className="im-assistant-catalog-group" data-testid="im-directory-featured"><h4 className="im-local-group-heading">{t("assistants.group.recommended")}</h4>{cards(highlights)}</section>}
    {rest.length > 0 && <section className="im-assistant-catalog-group"><h4 className="im-local-group-heading">{search ? t("assistants.group.searchResults") : t("assistants.group.all")}</h4>{cards(rest)}</section>}
    {other.length > 0 && <details className="im-local-other" open={other.length === entries.length ? true : undefined}><summary>{t("contacts.directory.offline")}<span>{other.length}</span></summary>{cards(other)}</details>}
  </div>;
}
