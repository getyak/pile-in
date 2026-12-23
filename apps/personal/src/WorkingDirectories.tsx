import { useEffect, useRef, useState } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { ChevronDown, Folder, FolderPlus, RefreshCw } from "lucide-react";
import { api, key } from "./api";
import { desktopBridge } from "./native";
import { OtherWorkspaceDirectories } from "./OtherWorkspaceDirectories";
import "./working-directory.css";

export type Project = { id: string; name: string; root: string; available?: boolean;
  state?: "ready" | "offline" | "denied" | "needs_confirmation"; locationRevision?: number; locatedAt?: string };
export function directoryHint(project: Project) {
  const key = project.state === "offline" ? "workdirs.recovery.offline" :
    project.state === "denied" ? "workdirs.recovery.denied" : "workdirs.recovery.confirm";
  return t(key, { name: project.name });
}
type Entry = Project & {
  revision: string; busy: boolean; available: boolean; canShare: boolean; shared: boolean; uses: string[];
};
type Catalog = { projects: Entry[] };
export const directoriesChanged = "pile-in:working-directories-changed";
const endpoint = "/working-directories";

export function useDirectoryCatalog() {
  const [projects, setProjects] = useState<Entry[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const pending = useRef(false);
  async function run(work: () => Promise<Catalog | undefined>, changed = false) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await work();
      if (result) {
        setProjects(Array.isArray(result.projects) ? result.projects : []);
        if (changed) window.dispatchEvent(new Event(directoriesChanged));
      }
      return result;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("workdirs.list.unavailable"));
    } finally { pending.current = false; setBusy(false); }
  }
  const refresh = () => run(() => api<Catalog>(endpoint));
  useEffect(() => { void refresh(); }, []);
  async function choose() {
    let chosen: string | undefined;
    const result = await run(async () => {
      const choice = await desktopBridge()?.chooseExecutionProject?.();
      if (!choice || choice.cancelled) return;
      chosen = choice.projectId;
      return api<Catalog>(endpoint);
    }, true);
    return Array.isArray(result?.projects) ? result.projects.find(item => item.id === chosen) : undefined;
  }
  const update = (project: Entry, action: string, fields?: { name?: string; replacementId?: string }) =>
    run(() => api<Catalog>(endpoint, { clientId: key(), action, projectId: project.id, revision: project.revision, ...fields }), true);
  return { busy, projects, error, refresh, choose, update };
}

export function TemplateDirectory({ disabled, value, onChange, onBusy }: {
  disabled: boolean; value: string; onChange(id: string): void; onBusy(busy: boolean): void;
}) {
  useI18n();
  const { projects, choose, busy, error, refresh } = useDirectoryCatalog();
  const active = projects.find(item => item.id === value);
  useEffect(() => { onBusy(busy || (!!value && !active?.available)); }, [busy, value, active, onBusy]);
  return <>
    <label>{t("preferences.tabs.directories")}
      <select data-testid="matrix-agent-template-directory" value={value} disabled={disabled || busy}
        onChange={event => {
          const id = event.target.value;
          if (id === "+") void choose().then(project => { if (project) onChange(project.id); });
          else onChange(id);
        }}>
        <option value="">{t("workdirs.picker.managedDirectory")}</option>
        {projects.map(item => <option key={item.id} value={item.id} disabled={!item.available}>
          {item.name}{item.available ? "" : t("connections.run.separator") + t("matrixagents.folder.unavailable")}{projects.some(other => other.id !== item.id && other.name === item.name) ? t("connections.run.separator") + item.root : ""}
        </option>)}
        <option value="+">{t("matrixagents.folder.addFolder")}</option>
      </select>
    </label>
    {active && <small className="im-dir-path">{active.root}</small>}
    {error && <button type="button" data-testid="matrix-agent-template-directory-retry" onClick={() => void refresh()}>{error} {t("common.retry")}</button>}
  </>;
}

export function WorkingDirectories() {
  useI18n();
  const { busy, projects, error, refresh, choose, update } = useDirectoryCatalog();
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState("");
  const [name, setName] = useState("");
  const [confirm, setConfirm] = useState<{ source: Entry; target?: Entry }>();
  const visible = projects.filter(item => (item.name + " " + item.root).toLowerCase().includes(query.trim().toLowerCase()));
  const expand = (project?: Entry) => {
    setExpanded(project?.id ?? "");
    setName(project?.name ?? "");
    setConfirm(undefined);
  };
  return <section className="im-directories" data-testid="im-directories" aria-busy={busy}>
    <div className="im-dir-line">
      <strong>{t("workdirs.list.thisComputer")}</strong>
      <button type="button" title={t("quicktools.action.refresh")} aria-label={t("quicktools.action.refresh")} disabled={busy} data-testid="im-directories-refresh"
        onClick={() => { expand(); setRevision(value => value + 1); void refresh(); }}><RefreshCw size={15} /></button>
    </div>
    {(projects.length > 5 || query) && <input type="search" aria-label={t("workdirs.list.searchLabel")} placeholder={t("workdirs.list.searchPlaceholder")} data-testid="im-directories-search"
      value={query} onChange={event => setQuery(event.target.value)} />}
    <button className="im-dir-add" type="button" data-testid="im-directories-add" disabled={busy}
      onClick={async () => { const added = await choose(); if (added) { setQuery(""); expand(added); } }}><FolderPlus size={16} />{t("workdirs.list.addFolder")}</button>
    {error && <p role="alert">{error}</p>}
    {!visible.length && !busy && !error && <p>{query ? t("workdirs.list.noMatch") : t("workdirs.list.emptyHint")}</p>}
    {visible.map(item => {
      const id = "im-directory-" + item.id;
      const open = expanded === item.id;
      const change = async (action: string, fields?: { name?: string; replacementId?: string }) => {
        if (await update(item, action, fields)) expand();
      };
      return <div key={item.id} className="im-dir-entry">
        <button className="im-dir-row" type="button" data-testid={id} disabled={busy} aria-expanded={open}
          onClick={() => expand(open ? undefined : item)}>
          <Folder size={17} /><span><strong dir="auto">{item.name}</strong><small className="im-dir-path">{item.root}</small></span>
          <small>{!item.available ? t("workdirs.entry.needsReselect") : item.busy ? t("workdirs.entry.inUse") : item.shared ? t("workdirs.entry.crossDevice") : ""}</small><ChevronDown size={14} />
        </button>
        {open && <div className="im-dir-detail">
          {!item.available && <small>{directoryHint(item)}</small>}
          {item.locatedAt && <small>{t("workdirs.recovery.located", {
            time: new Date(item.locatedAt).toLocaleString(), revision: item.locationRevision ?? 0 })}</small>}
          {item.uses.length > 0 && <small>{t("workdirs.entry.usedBy", { uses: item.uses.join(t("creation.listSeparator")) })}</small>}
          {confirm?.source.id === item.id && confirm.source.revision === item.revision ? <>
            <p>{confirm.target ? <>{t("workdirs.entry.moveTo")}<strong>{confirm.target.name}</strong><small className="im-dir-path">{confirm.target.root}</small></> :
              <>{t("workdirs.entry.removeConfirm", { name: item.name })}{item.uses.length > 0 && t("workdirs.entry.removeFollowUp")}</>}
              {item.shared && t("workdirs.entry.removeRevokes")}{t("workdirs.entry.removeKeepsFiles")}</p>
            <div className="im-dir-line"><button type="button" disabled={busy} data-testid={id+"-cancel"} onClick={() => setConfirm(undefined)}>{t("common.cancel")}</button>
              <button type="button" data-testid={id+"-confirm"} disabled={busy} onClick={() => void (confirm.target ?
                change("replace", { replacementId: confirm.target.id }) : change("forget"))}>{confirm.target ? t("workdirs.entry.confirmMove") : t("matrixconversations.friends.confirmRemove")}</button></div>
          </> : <>
            <div className="im-dir-line">
              <input value={name} disabled={busy} maxLength={80} placeholder={t("workdirs.entry.namePlaceholder")} data-testid={id+"-name"} aria-label={t("contacts.editor.displayName")}
                onChange={event => setName(event.target.value)} />
              <button type="button" data-testid={id+"-save"} disabled={busy || name.trim() === item.name} onClick={() => void change("rename", { name })}>{t("workdirs.entry.saveName")}</button>
            </div>
            {(item.canShare || item.shared) && <label><input type="checkbox" checked={item.shared} disabled={busy || (!item.shared && !item.available)}
              data-testid={id+"-share"} onChange={() => void change(item.shared ? "disable" : "enable")} />{t("workdirs.entry.shareLabel")}
              <small>{t("workdirs.entry.shareHint")}</small></label>}
            {item.busy ? <small>{t("workdirs.entry.busyHint")}</small> :
              <div className="im-dir-line"><button type="button" disabled={busy} data-testid={id+"-replace"} onClick={async () => {
                const target = await choose();
                if (target && target.id !== item.id) {
                  setQuery("");
                  setConfirm({ source: item, target });
                }
              }}>{t("workdirs.entry.reselect")}</button>
              <button type="button" disabled={busy} data-testid={id+"-forget"} onClick={() => setConfirm({ source: item })}>{t("workdirs.entry.remove")}</button></div>}
          </>}
        </div>}
      </div>;
    })}
    <OtherWorkspaceDirectories revision={revision} />
  </section>;
}
