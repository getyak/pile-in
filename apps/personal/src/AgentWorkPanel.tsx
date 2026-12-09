import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { agentWorkGroups, agentWorkRows, type AgentWorkRow, type AgentWorkTask } from "./agent-work";
import type { Contact } from "./types";

export function useAgentWork(refreshToken?: unknown) {
  const [data, setData] = useState<{ tasks: AgentWorkTask[]; seen: string[] }>({ tasks: [], seen: [] });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    try {
      const next = await api<{ tasks: AgentWorkTask[]; seen: string[] }>("/agent-work");
      setData(next); setError("");
      return next;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "暂时无法读取 Agent 工作");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void reload();
    const timer = window.setInterval(() => { if (!document.hidden) void reload(); }, 10_000);
    return () => window.clearInterval(timer);
  }, [reload, refreshToken]);
  const markSeen = useCallback(async (artifactId: string) => {
    setData(previous => ({ ...previous, seen: [...new Set([...previous.seen, artifactId])] }));
    try { await api("/agent-work/seen", { artifactId }); } catch { void reload(); }
  }, [reload]);
  return { ...data, error, loading, reload, markSeen };
}

export function AgentWorkPanel({ tasks, seen, contacts, loading, error, onOpen, onRead }: {
  tasks: readonly AgentWorkTask[];
  seen: readonly string[];
  contacts: readonly Contact[];
  loading: boolean;
  error: string;
  onOpen(row: AgentWorkRow): void;
  onRead(row: AgentWorkRow): void;
}) {
  const rows = agentWorkRows(tasks, contacts, seen);
  if (error) return <p className="im-list-empty" role="alert" data-testid="im-agent-work-error">{error}</p>;
  if (loading && rows.length === 0) return <p className="im-list-empty" role="status">正在读取 Agent 工作…</p>;
  if (rows.length === 0) return <p className="im-list-empty" data-testid="im-agent-work-empty">现在没有需要你处理、正在运行或刚交付的任务。</p>;
  return <div className="im-agent-work" data-testid="im-agent-work">
    {agentWorkGroups.map(([group, label]) => {
      const items = rows.filter(row => row.group === group);
      return <section key={group} data-testid={`im-agent-work-group-${group}`}>
        <h3 className="im-agent-work-title">{label}<span>{items.length}</span></h3>
        {items.length === 0 ? <p className="im-agent-work-none">暂无</p> : <ul>
          {items.map(row => <li key={row.teamId}>
            <div className="im-agent-work-row" data-testid="im-agent-work-row" data-group={row.group}>
              <button type="button" className="im-agent-work-main" data-testid="im-agent-work-open" onClick={() => onOpen(row)}>
                <strong dir="auto">{row.title}</strong>
                <span dir="auto">{row.handler} · {row.detail}</span>
                {row.group !== "new-delivery" && row.unseen.length > 0 &&
                  <span className="im-agent-work-new" data-testid="im-agent-work-unseen">新交付 {row.unseen.length}</span>}
              </button>
              <button type="button" className="im-text-button" data-testid={`im-agent-work-${row.action.kind}`}
                onClick={() => row.action.kind === "read" ? onRead(row) : onOpen(row)}>{row.action.label}</button>
            </div>
          </li>)}
        </ul>}
      </section>;
    })}
  </div>;
}
