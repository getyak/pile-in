import { useEffect, useRef, useState } from "react";
import { ChevronDown, Folder, FolderPlus, RefreshCw } from "lucide-react";
import { api, key } from "./api";
import { desktopBridge } from "./native";
import { OtherWorkspaceDirectories } from "./OtherWorkspaceDirectories";
import "./working-directory.css";

export type Project = { id: string; name: string; root: string };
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
        setProjects(result.projects);
        if (changed) window.dispatchEvent(new Event(directoriesChanged));
      }
      return result;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "目录暂时不可用，请刷新。");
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
    return result?.projects.find(item => item.id === chosen);
  }
  const update = (project: Entry, action: string, fields?: { name?: string; replacementId?: string }) =>
    run(() => api<Catalog>(endpoint, { clientId: key(), action, projectId: project.id, revision: project.revision, ...fields }), true);
  return { busy, projects, error, refresh, choose, update };
}

export function TemplateDirectory({ disabled, value, onChange, onBusy }: {
  disabled: boolean; value: string; onChange(id: string): void; onBusy(busy: boolean): void;
}) {
  const { projects, choose, busy, error, refresh } = useDirectoryCatalog();
  const active = projects.find(item => item.id === value);
  useEffect(() => { onBusy(busy || (!!value && !active?.available)); }, [busy, value, active, onBusy]);
  return <>
    <label>工作目录
      <select data-testid="matrix-agent-template-directory" value={value} disabled={disabled || busy}
        onChange={event => {
          const id = event.target.value;
          if (id === "+") void choose().then(project => { if (project) onChange(project.id); });
          else onChange(id);
        }}>
        <option value="">Pile In 专用目录</option>
        {projects.map(item => <option key={item.id} value={item.id} disabled={!item.available}>
          {item.name}{item.available ? "" : " · 不可用"}{projects.some(other => other.id !== item.id && other.name === item.name) ? " · " + item.root : ""}
        </option>)}
        <option value="+">＋ 添加文件夹…</option>
      </select>
    </label>
    {active && <small className="im-dir-path">{active.root}</small>}
    {error && <button type="button" data-testid="matrix-agent-template-directory-retry" onClick={() => void refresh()}>{error} 重试</button>}
  </>;
}

export function WorkingDirectories() {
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
      <strong>这台电脑 · 当前工作区</strong>
      <button type="button" title="刷新" aria-label="刷新" disabled={busy} data-testid="im-directories-refresh"
        onClick={() => { expand(); setRevision(value => value + 1); void refresh(); }}><RefreshCw size={15} /></button>
    </div>
    {(projects.length > 5 || query) && <input type="search" aria-label="搜索目录" placeholder="搜索名称或路径" data-testid="im-directories-search"
      value={query} onChange={event => setQuery(event.target.value)} />}
    <button className="im-dir-add" type="button" data-testid="im-directories-add" disabled={busy}
      onClick={async () => { const added = await choose(); if (added) { setQuery(""); expand(added); } }}><FolderPlus size={16} />添加文件夹</button>
    {error && <p role="alert">{error}</p>}
    {!visible.length && !busy && !error && <p>{query ? "没有匹配的目录" : "添加一次，以后在私聊里直接选用。"}</p>}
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
          <small>{!item.available ? "需重新选择" : item.busy ? "使用中" : item.shared ? "跨设备" : ""}</small><ChevronDown size={14} />
        </button>
        {open && <div className="im-dir-detail">
          {item.uses.length > 0 && <small>用于 {item.uses.join("、")}</small>}
          {confirm?.source.id === item.id && confirm.source.revision === item.revision ? <>
            <p>{confirm.target ? <>将以上设置转到 <strong>{confirm.target.name}</strong><small className="im-dir-path">{confirm.target.root}</small></> :
              <>从列表移除「{item.name}」？{item.uses.length > 0 && "相关私聊将跟随 Agent，相关 Agent 默认改用专用目录。"}</>}
              {item.shared && "原目录的跨设备授权会撤销。"}磁盘文件保留。</p>
            <div className="im-dir-line"><button type="button" disabled={busy} data-testid={id+"-cancel"} onClick={() => setConfirm(undefined)}>取消</button>
              <button type="button" data-testid={id+"-confirm"} disabled={busy} onClick={() => void (confirm.target ?
                change("replace", { replacementId: confirm.target.id }) : change("forget"))}>{confirm.target ? "确认转移" : "确认移除"}</button></div>
          </> : <>
            <div className="im-dir-line">
              <input value={name} disabled={busy} maxLength={80} placeholder="使用文件夹名称" data-testid={id+"-name"} aria-label="显示名称"
                onChange={event => setName(event.target.value)} />
              <button type="button" data-testid={id+"-save"} disabled={busy || name.trim() === item.name} onClick={() => void change("rename", { name })}>保存名称</button>
            </div>
            {(item.canShare || item.shared) && <label><input type="checkbox" checked={item.shared} disabled={busy || (!item.shared && !item.available)}
              data-testid={id+"-share"} onChange={() => void change(item.shared ? "disable" : "enable")} />允许我的其他设备在此运行本机 Agent
              <small>同账号跨设备私聊可选择此目录。只同步名称，任务在这台电脑执行。</small></label>}
            {item.busy ? <small>任务结束后可更换或移除目录。</small> :
              <div className="im-dir-line"><button type="button" disabled={busy} data-testid={id+"-replace"} onClick={async () => {
                const target = await choose();
                if (target && target.id !== item.id) {
                  setQuery("");
                  setConfirm({ source: item, target });
                }
              }}>重新选择…</button>
              <button type="button" disabled={busy} data-testid={id+"-forget"} onClick={() => setConfirm({ source: item })}>从列表移除</button></div>}
          </>}
        </div>}
      </div>;
    })}
    <OtherWorkspaceDirectories revision={revision} />
  </section>;
}
