import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Check, ChevronRight, Download, Loader2, Plus, RefreshCw } from "lucide-react";
import { api, key, RequestError } from "./api";
import { Avatar } from "./ContactAvatar";
import { AgentDirectoryCard, CatalogAvatar } from "./AgentDirectoryCard";
import { RemoteAgentSetup } from "./RemoteAgentSetup";
import { contactDisplayName } from "./contact-directory.mjs";
import type { LocalAgentChoice } from "./local-agent-choices.mjs";
import type { AssistantCatalog, AssistantEntry, AssistantOperation, RemoteAgentEntry } from "./assistant-management-types";
import "./assistant-management.css";

type Action = AssistantOperation["action"];
const runtimeSetup = {
  npm: { label: "安装 Node.js", url: "https://nodejs.org/en/download" },
  uv: { label: "安装 uv", url: "https://docs.astral.sh/uv/getting-started/installation/" },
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
const text = (error: unknown) => error instanceof Error ? error.message : "暂时无法读取助手目录，请稍后重试。";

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

  const needsPolling = Boolean(catalog?.operations.some(active) || uncertain.length || ((catalog?.source.refreshing || catalog?.remote?.source.refreshing) && !error));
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
      const message = failure instanceof RequestError && failure.code === "version_changed" ? "目录中的版本已变化，已重新检查，请选择新版本后继续。" : text(failure);
      setActionErrors(previous => ({ ...previous, [entry.id]: rejected ? message : `${message} 安装结果尚未确认，可核对原请求。` }));
      await reload(false, true);
    } finally {
      locks.current.delete(entry.id);
      if (alive.current) setSubmitting(previous => previous.filter(id => id !== entry.id));
    }
  }, [reload]);

  const operationFor = (id: string) => catalog?.operations.filter(operation => operation.agentId === id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const busyFor = (id: string) => submitting.includes(id) || Boolean(catalog?.operations.some(operation => operation.agentId === id && active(operation)));
  return { catalog, loading, refreshing, error, actionErrors, uncertain, reload, request, operationFor, busyFor };
}

export type AssistantManagementState = ReturnType<typeof useAssistantManagement>;

export function AssistantCatalogStatus({ management }: { management: AssistantManagementState }) {
  const { catalog, error, loading, refreshing, reload } = management;
  const checked = catalog?.source.checkedAt;
  const fetching = refreshing || Boolean((catalog?.source.refreshing || catalog?.remote?.source.refreshing) && !error);
  const date = checked ? new Date(checked) : null;
  const when = date && Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(date) : "";
  return <div className="im-assistant-catalog-status" data-testid="im-assistant-catalog-status">
    <p>{loading && !catalog ? <><Loader2 size={13} className="working" />正在读取助手目录…</> : error ? "目录暂时无法更新，本机助手仍可使用。" : fetching ? <><Loader2 size={13} className="working" />正在检查最新助手目录…</> : catalog?.source.status === "unavailable" ? "暂时没有可用目录，可重新检查。" : catalog?.source.status === "cached" ? `使用已保存的目录${when ? ` · ${when}` : ""}` : `目录每天自动检查${when ? ` · ${when}` : ""}`}</p>
    <button type="button" className="im-text-button" disabled={loading || fetching} onClick={() => void reload(true)} data-testid="im-assistant-catalog-refresh"><RefreshCw size={13} className={fetching ? "working" : ""} />{fetching ? "检查中…" : "更新目录"}</button>
    {(error || catalog?.source.error) && <span className="im-assistant-catalog-error" data-testid="im-assistant-catalog-error">{error || catalog?.source.error}</span>}
    {catalog?.remote?.source.error && <span className="im-assistant-catalog-error" role="status">{catalog.remote.source.error}</span>}
  </div>;
}

export function AssistantInstallStatus({ entry, management, compact = false }: { entry: AssistantEntry; management: AssistantManagementState; compact?: boolean }) {
  const operation = management.operationFor(entry.id), pending = management.busyFor(entry.id);
  const error = management.actionErrors[entry.id];
  const failed = operation && (operation.state === "failed" || operation.state === "interrupted");
  const uncertain = management.uncertain.includes(entry.id);
  const action: Action = entry.installed ? "update" : "install";
  const canInstall = entry.installSupported && entry.latestVersion;
  const needsAction = !entry.installed || entry.updateAvailable || failed;
  const setup = entry.runtimeRequired ? runtimeSetup[entry.runtimeRequired]
    : entry.repository ? { label: "查看项目安装方式", url: entry.repository } : null;
  return <div className={`im-assistant-install ${compact ? "compact" : ""}`} data-testid={`im-assistant-install-${entry.id}`}>
    {entry.installed && <span className="im-assistant-version">{entry.installedVersion ? `v${entry.installedVersion}` : "版本待检查"}{entry.source && <span> · {entry.source === "managed" ? "Pile In 管理" : "本机已有"}</span>}</span>}
    {pending ? <p role="status" className="im-assistant-progress" data-testid={`im-assistant-progress-${entry.id}`}><Loader2 size={13} className="working" />{operation?.progress || "正在准备安装…"}</p>
      : uncertain ? <button type="button" className="im-text-button" data-testid={`im-assistant-retry-${entry.id}`} onClick={() => void management.request(entry, action)}><RefreshCw size={13} />核对原请求</button>
      : needsAction && !canInstall ? (setup && <a className="im-text-button" href={setup.url} target="_blank" rel="noopener noreferrer" data-testid={`im-assistant-setup-${entry.id}`}>{setup.label}<ArrowUpRight size={13} aria-hidden="true" /></a>)
      : failed ? <button type="button" className="im-text-button" data-testid={`im-assistant-retry-${entry.id}`} onClick={() => void management.request(entry, action)}><RefreshCw size={13} />重试{operation.action === "update" ? "升级" : "安装"}</button>
      : entry.installed && entry.updateAvailable ? <button type="button" className="im-text-button" data-testid={`im-assistant-update-${entry.id}`} onClick={() => void management.request(entry, "update")}>升级至 v{entry.latestVersion}<ArrowUpRight size={12} /></button>
      : !entry.installed && <button type="button" className="im-secondary" data-testid={`im-assistant-install-action-${entry.id}`} onClick={() => void management.request(entry, "install")}><Download size={14} />安装 v{entry.latestVersion}</button>}
    {entry.reason && (needsAction || !compact) && !pending && <p className="im-assistant-reason" data-testid={`im-assistant-reason-${entry.id}`}>{entry.reason}</p>}
    {(error || failed) && !pending && <p className="im-error" role="alert" data-testid={`im-assistant-error-${entry.id}`}>{error || operation?.error || "安装没有完成，请重试。"}</p>}
  </div>;
}

export function AssistantDetails({ entry, displayName = entry.name }: { entry: AssistantEntry; displayName?: string }) {
  return <details className="im-assistant-details"><summary data-testid={`im-assistant-details-${entry.id}`}>版本与来源</summary><dl>
    {displayName !== entry.name && <div><dt>来源名称</dt><dd>{entry.name}</dd></div>}
    <div><dt>接入方式</dt><dd>{entry.kind === "acp" ? "ACP 适配器，版本独立于原助手" : "助手原生程序"}</dd></div>
    <div><dt>最新版本</dt><dd>{entry.latestVersion ? `v${entry.latestVersion}` : "尚未获取"}</dd></div>
    {entry.source && <div><dt>安装来源</dt><dd>{entry.source === "managed" ? "Pile In 独立安装" : "本机现有安装"}</dd></div>}
    {entry.path && <div><dt>程序位置</dt><dd>{entry.path}</dd></div>}
    {entry.authors?.length ? <div><dt>维护者</dt><dd>{entry.authors.join("、")}</dd></div> : null}
    {entry.repository && <div><dt>项目来源</dt><dd><a href={entry.repository} target="_blank" rel="noopener noreferrer">查看项目<ArrowUpRight size={11} /></a></dd></div>}
    {entry.website && entry.website !== entry.repository && <div><dt>网站</dt><dd><a href={entry.website} target="_blank" rel="noopener noreferrer">查看官网<ArrowUpRight size={11} /></a></dd></div>}
    {entry.license && <div><dt>许可证</dt><dd>{entry.licenseUrl ? <a href={entry.licenseUrl} target="_blank" rel="noopener noreferrer">{entry.license}<ArrowUpRight size={11} /></a> : entry.license}</dd></div>}
  </dl></details>;
}

type DirectoryFilter = "all" | "local" | "remote";
type DirectoryCard = {
  id: string; name: string; location: Exclude<DirectoryFilter, "all">; keywords: string[];
  order: number; collapsed?: boolean; recommended?: boolean; seenAt?: number; render: () => ReactNode;
};
const starterAgents = new Set(["gemini", "opencode"]);
const sevenDays = 7 * 24 * 60 * 60 * 1000;

function RemoteDetails({ entry }: { entry: RemoteAgentEntry }) {
  return <details className="im-assistant-details"><summary data-testid={`im-assistant-details-${entry.id}`}>能力与来源</summary>
    <dl>
      <div><dt>服务</dt><dd>{entry.site ? <a href={entry.site} target="_blank" rel="noopener noreferrer">{new URL(entry.url).host}<ArrowUpRight size={11} /></a> : new URL(entry.url).host}</dd></div>
      {entry.requiresAuth && <div><dt>访问条件</dt><dd>服务端访问令牌</dd></div>}
      {entry.paymentDeclared && <div><dt>费用</dt><dd>服务声明可能收费</dd></div>}
      {entry.skills?.map((skill, i) => <div key={`${i}-${skill.name}`}><dt>{skill.name}</dt><dd>{skill.description || skill.examples?.[0] || ""}</dd></div>)}
    </dl>
  </details>;
}

export function AssistantManagement({ management, localChoices, query, onLocal, onOpen, onOpenRemote, blocked = false }: {
  management: AssistantManagementState; localChoices: readonly LocalAgentChoice[]; query: string; onLocal: () => void;
  onOpen?: (localAgentId: string) => void; onOpenRemote: (id: string, current: () => boolean) => Promise<void>; blocked?: boolean;
}) {
  const { catalog, loading, error } = management;
  const [filter, setFilter] = useState<DirectoryFilter>("all");
  const [connect, setConnect] = useState<RemoteAgentEntry | "manual" | null>(null);
  const search = query.trim().toLocaleLowerCase();
  const now = Date.parse(catalog?.checkedAt || "");
  const choices = new Map<string, LocalAgentChoice>(localChoices.map(choice => [choice.agent.id, choice]));
  const local: DirectoryCard[] = (catalog?.entries || []).map(entry => {
    const choice = choices.get(entry.localAgentId);
    const name = choice?.contact ? contactDisplayName(choice.contact) : entry.name;
    const group = catalogGroup(entry, choice);
    const operation = management.operationFor(entry.id);
    const inProgress = management.busyFor(entry.id) || management.uncertain.includes(entry.id) || Boolean(management.actionErrors[entry.id])
      || operation?.state === "failed" || operation?.state === "interrupted";
    const seenAt = Date.parse(entry.firstSeenAt || "");
    const recent = seenAt <= now && seenAt > now - sevenDays;
    const protocolLabel = entry.kind === "acp" ? "ACP 适配器" : "原生助手";
    const installedAction = entry.installed && <button type="button" className="im-text-button" disabled={blocked || inProgress} onClick={() => onOpen ? onOpen(entry.localAgentId) : onLocal()} data-testid={`im-assistant-open-${entry.id}`}>{group === "ready" ? "聊天" : "查看助手"}<ChevronRight size={14} /></button>;
    return {
      id: entry.id, name, location: "local", order: catalogRank[group], seenAt,
      keywords: [name, entry.name, choice?.contact?.sourceName || "", entry.description, protocolLabel, ...(entry.authors || [])],
      collapsed: group === "unavailable" && !choice?.added && !inProgress,
      recommended: group === "install" && (recent || starterAgents.has(entry.id)),
      render: () => <AgentDirectoryCard id={entry.id} name={name}
        icon={<CatalogAvatar id={entry.id} name={name} hasIcon={entry.hasIcon} />}
        meta={<>本机 · {protocolLabel}{entry.installed && <> · <Check size={10} />已安装</>}</>}
        description={entry.description} action={installedAction} details={<AssistantDetails entry={entry} displayName={name} />}>
        <AssistantInstallStatus entry={entry} management={management} />
      </AgentDirectoryCard>
    };
  });
  const remote: DirectoryCard[] = (catalog?.remote?.entries || []).map(entry => ({
    id: entry.id, name: entry.name, location: "remote", order: entry.unavailable ? 3 : 2,
    keywords: [entry.name, entry.description, "A2A", ...((entry.skills || []).flatMap(skill => [skill.name, skill.description || ""]))],
    recommended: Boolean(entry.featured && !entry.unavailable),
    render: () => <AgentDirectoryCard id={entry.id} name={entry.name}
      icon={<Avatar contact={{ kind: "agent", name: entry.name, icon: "compass", color: "teal" }} size="small" />}
      meta={<>远端 · A2A{entry.requiresAuth && " · 需令牌"}{entry.unavailable && " · 待重新核对"}</>}
      description={entry.description} details={<RemoteDetails entry={entry} />}
      action={<button type="button" className="im-secondary im-directory-remote-action" onClick={() => setConnect(entry)} data-testid={`im-directory-remote-${entry.id}`}>连接<ArrowUpRight size={13} /></button>} />
  }));
  const entries = [...local, ...remote].filter(item => (filter === "all" || item.location === filter) && (!search || item.keywords.join(" ").toLocaleLowerCase().includes(search)))
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id));
  const recommended = search ? [] : entries.filter(item => item.recommended)
    .sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0));
  const firstRemote = recommended.find(item => item.location === "remote");
  const highlights = firstRemote && filter === "all"
    ? [firstRemote, ...recommended.filter(item => item !== firstRemote)].slice(0, 4)
    : recommended.slice(0, 4);
  const rest = entries.filter(item => !highlights.includes(item) && (search || !item.collapsed));
  const other = entries.filter(item => !search && item.collapsed && !highlights.includes(item));
  const cards = (items: DirectoryCard[]) => <div className="im-assistant-catalog-list">{items.map(item => <Fragment key={item.id}>{item.render()}</Fragment>)}</div>;

  return <div className="im-assistant-discovery" data-testid="im-assistant-discovery">
    <div className="im-directory-toolbar">
      <div role="group" aria-label="Agent 运行位置" className="im-directory-filters">
        {([["all", "全部"], ["local", "本机"], ["remote", "远端"]] as const).map(([id, label]) =>
          <button key={id} type="button" aria-pressed={filter === id} data-testid={`im-directory-filter-${id}`} onClick={() => setFilter(id)}>{label}</button>)}
      </div>
      <button type="button" className="im-text-button" onClick={() => setConnect("manual")} data-testid="im-directory-add-address"><Plus size={15} />添加 A2A 地址</button>
    </div>
    {connect && <RemoteAgentSetup key={connect === "manual" ? "manual" : connect.id} entry={connect === "manual" ? undefined : connect} onClose={() => setConnect(null)} onOpen={onOpenRemote} />}
    <AssistantCatalogStatus management={management} />
    {!loading && !catalog?.source.refreshing && !catalog?.remote?.source.refreshing && !error && entries.length === 0 &&
      <div className="im-assistant-empty" data-testid="im-assistant-catalog-empty"><strong>{search ? "没有找到匹配的助手" : filter === "remote" ? "暂无远端 Agent" : "还没有可安装的助手"}</strong></div>}
    {highlights.length > 0 && <section className="im-assistant-catalog-group" data-testid="im-directory-featured"><h4 className="im-local-group-heading">推荐试用</h4>{cards(highlights)}</section>}
    {rest.length > 0 && <section className="im-assistant-catalog-group"><h4 className="im-local-group-heading">{search ? "搜索结果" : "全部助手"}</h4>{cards(rest)}</section>}
    {other.length > 0 && <details className="im-local-other" open={other.length === entries.length ? true : undefined}><summary>暂不可用<span>{other.length}</span></summary>{cards(other)}</details>}
  </div>;
}
