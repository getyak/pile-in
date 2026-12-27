import { EmptyList } from "./InboxEmpty";
import { useCallback, useEffect, useState } from "react";
import { t } from "@agentstudio/i18n";
import { api } from "./api";
import { agentWorkGroups, filterAgentWorkRows, withSeen, type AgentWorkRow, type AgentWorkTask } from "./agent-work";
import { useI18n } from "./use-i18n";

export function useAgentWork(refreshToken?: unknown) {
  useI18n();
  const [data, setData] = useState<{ tasks: AgentWorkTask[]; seen: string[] }>({ tasks: [], seen: [] });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    try {
      const next = await api<{ tasks: AgentWorkTask[]; seen: string[] }>("/agent-work");
      setData(next); setError("");
      return next;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("task.work.loadFailed"));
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
  // The hint clears only for a delivery the owner actually opened, and only once the list confirms it.
  const markSeen = useCallback(async (artifactId: string) => {
    setData(previous => ({ ...previous, seen: withSeen(previous.seen, artifactId) }));
    try { await api("/agent-work/seen", { artifactId }); } catch { void reload(); }
  }, [reload]);
  return { ...data, error, loading, reload, markSeen };
}

export function AgentWorkPanel({ allRows, search, loading, error, onOpen, onRead, onClearSearch }: {
  onClearSearch: () => void;
  allRows: readonly AgentWorkRow[];
  search: string;
  loading: boolean;
  error: string;
  onOpen(row: AgentWorkRow): void | Promise<void>;
  onRead(row: AgentWorkRow): void | Promise<void>;
}) {
  useI18n();
  const [busy, setBusy] = useState("");
  const rows = filterAgentWorkRows(allRows, search);
  // Re-reading the list before following a row takes a moment; keep the row from being clicked twice meanwhile.
  const run = async (row: AgentWorkRow, action: (row: AgentWorkRow) => void | Promise<void>) => {
    if (busy) return;
    setBusy(row.teamId);
    try { await action(row); } finally { setBusy(""); }
  };
  if (error) return <p className="im-list-empty" role="alert" data-testid="im-agent-work-error">{error}</p>;
  if (loading && allRows.length === 0) return <p className="im-list-empty" role="status">{t("task.work.loading")}</p>;
  if (rows.length === 0) return <EmptyList testId="im-agent-work-empty" onClear={search.trim() ? onClearSearch : undefined}>
    {search.trim() ? t("task.work.emptySearch") : t("task.work.empty")}
  </EmptyList>;
  return <div className="im-agent-work" data-testid="im-agent-work">
    {agentWorkGroups.map(([group, labelId]) => {
      const items = rows.filter(row => row.group === group);
      if (search.trim() && items.length === 0) return null;
      return <section key={group} data-testid={`im-agent-work-group-${group}`}>
        <h3 className="im-agent-work-title">{t(labelId)}<span>{items.length}</span></h3>
        {items.length === 0 ? <p className="im-agent-work-none">{t("task.work.none")}</p> : <ul>
          {items.map(row => <li key={row.teamId}>
            <div className="im-agent-work-row" data-testid="im-agent-work-row" data-group={row.group}>
              <button type="button" className="im-agent-work-main" data-testid="im-agent-work-open" disabled={busy !== ""}
                onClick={() => void run(row, onOpen)}>
                <strong dir="auto">{row.title}</strong>
                <span dir="auto">{row.handler} · {row.detail}</span>
                {row.group !== "new-delivery" && row.unseen.length > 0 &&
                  <span className="im-agent-work-new" data-testid="im-agent-work-unseen">{t("task.work.unseen", { count: row.unseen.length })}</span>}
              </button>
              <button type="button" className="im-text-button" data-testid={`im-agent-work-${row.action.kind}`} disabled={busy !== ""}
                onClick={() => void run(row, row.action.kind === "read" ? onRead : onOpen)}>{row.action.label}</button>
            </div>
          </li>)}
        </ul>}
      </section>;
    })}
  </div>;
}
