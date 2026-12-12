import { Folder, ChevronDown } from "lucide-react";
import type { FederatedOutgoingCall } from "./federated-agent-contract";
import { useDirectoryCatalog } from "./WorkingDirectories";

export function CallerFolderPicker({ value, disabled, onChange }: {
  value: string; disabled: boolean; onChange(value: string): void;
}) {
  const { projects, choose, busy, error, refresh } = useDirectoryCatalog();
  const active = projects.find(item => item.id === value);
  return <label className="im-working-directory-trigger caller-folder-picker" title={active?.root || "仅本次任务可读取，修改需确认"}>
    <Folder size={15} />
    <strong>{error ? "刷新目录" : active?.name || "本机目录"}</strong>
    <ChevronDown size={13} />
    <select aria-label="本次任务的本机目录" data-testid="matrix-agent-folder" value={value} disabled={disabled || busy}
      onChange={event => {
        const id = event.target.value;
        if (id === "+") void choose().then(project => { if (project) onChange(project.id); });
        else if (id === "retry") void refresh();
        else onChange(id);
      }}>
      <option value="">不提供本机文件</option>
      {projects.map(item => <option key={item.id} value={item.id} disabled={!item.available}>
        {item.name}{item.available ? "" : " · 不可用"}{projects.some(p => p.name === item.name && p.id !== item.id) ? " · " + item.root : ""}
      </option>)}
      {error && <option value="retry">刷新目录</option>}
      <option value="+">＋ 添加文件夹…</option>
    </select>
  </label>;
}

export function CallerFolderReview({ call, pending, review }: {
  call: FederatedOutgoingCall; pending: boolean; review(choice: "apply" | "dismiss" | "stop", draftId?: string): void;
}) {
  const folder = call.folder;
  if (!folder) return null;
  const done = call.state === "succeeded";
  const stopped = !folder.active || (call.state && !["pending", "allowed", "running", "succeeded"].includes(call.state));
  return <section className="caller-folder-review" data-testid="matrix-agent-folder-review">
    <div><Folder size={14} /><span>{folder.name || "本机目录"} · {stopped ? "已停止共享" :
      (done ? "已结束读取" : "仅本次任务") + " · 已读 " + folder.count + " 个文件"}</span>
      {!done && !stopped && <button className="im-text-button" type="button" disabled={pending}
        data-testid="matrix-agent-folder-stop" onClick={() => review("stop")}>停止共享</button>}
    </div>
    {done && !stopped && folder.drafts.map(draft => <details key={draft.id} data-testid="matrix-agent-folder-draft"
      onToggle={event => {
        if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: "nearest" });
      }}>
      <summary data-testid="matrix-agent-folder-preview">{draft.path} · {draft.applied ? "已应用" : "查看修改"}</summary>
      <span>原文</span><pre>{draft.before}</pre>
      <span>修改后</span><pre>{draft.after}</pre>
      {!draft.applied && <div>
        <button type="button" className="im-text-button" data-testid="matrix-agent-folder-dismiss" disabled={pending}
          onClick={() => review("dismiss", draft.id)}>忽略</button>
        <button type="button" className="im-primary" data-testid="matrix-agent-folder-apply" disabled={pending}
          onClick={() => review("apply", draft.id)}>应用到本机</button>
      </div>}
    </details>)}
  </section>;
}
