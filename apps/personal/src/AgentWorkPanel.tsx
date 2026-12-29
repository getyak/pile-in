import { useEffect, useMemo, useState, type ReactNode, type Ref } from "react";
import { dateTimeFormat, t } from "@agentstudio/i18n";
import { ArrowUpRight, ChevronDown, CircleAlert, CircleCheck, CircleDashed, CirclePause, FileText, ListChecks, LoaderCircle } from "lucide-react";
import { api } from "./api";
import { agentWorkGroups, agentWorkRows, filterAgentWorkRows, type AgentWorkRow } from "./agent-work";
import { createAgentWorkSource, type WorkSnapshot } from "./agent-work-source";
import { EmptyList } from "./InboxEmpty";
import type { Contact } from "./types";
import { useI18n } from "./use-i18n";
import { PlanUsage } from "./ExecutionUsage";
import "./agent-work.css";

export function useAgentWork(contacts: readonly Contact[], search: string, visible: boolean) {
  const { locale } = useI18n();
  const [data, setData] = useState<WorkSnapshot>({ tasks: [], seen: [] });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [selectedId, select] = useState<string>();
  const [source] = useState(() => createAgentWorkSource(
    () => api<WorkSnapshot>("/agent-work"),
    artifactId => api("/agent-work/seen", { artifactId }),
    next => { setData(next); setError(""); setLoading(false); },
    cause => { setError(cause instanceof Error ? cause.message : t("task.work.loadFailed")); setLoading(false); },
  ));
  useEffect(() => {
    const poll = () => { if (!document.hidden) void source.poll(); };
    poll();
    document.addEventListener("visibilitychange", poll);
    const timer = window.setInterval(poll, 10_000);
    return () => {
      document.removeEventListener("visibilitychange", poll);
      window.clearInterval(timer);
    };
  }, [source, visible]);
  const [showReviewed, setShowReviewed] = useState(false);
  const rows = useMemo(() => agentWorkRows(data.tasks, contacts, data.seen, true), [data, contacts, locale]);
  const matched = useMemo(() => filterAgentWorkRows(rows, search), [rows, search]);
  const reviewed = matched.filter(row => row.group === "reviewed").length;
  const expanded = showReviewed || !!search.trim();
  const filtered = expanded ? matched : matched.filter(row => row.group !== "reviewed");
  const selected = filtered.find(row => row.teamId === selectedId) ?? filtered[0];
  // Pin the active item when the queue is resorted by a background refresh.
  useEffect(() => { if (visible) select(selected?.teamId); }, [visible, selected?.teamId]);
  return { ...source, rows, filtered, selected, select, loading, error, reviewed, expanded, setShowReviewed };
}

type WorkActions = {
  busy: boolean;
  onOpen(row: AgentWorkRow): void;
  onRead(row: AgentWorkRow, artifactId: string): void;
};

const phases = {
  proposal: ListChecks, pending: CirclePause, "needs-input": CirclePause, "needs-check": CircleAlert,
  blocked: CircleAlert, ready: CircleCheck, running: LoaderCircle, finished: FileText,
};

export function AgentWorkPanel({ work, searching, onClearSearch, onSelect, selectedButton, busy, onOpen, onRead }: WorkActions & {
  work: ReturnType<typeof useAgentWork>;
  searching: boolean;
  onClearSearch(): void;
  onSelect(teamId: string): void;
  selectedButton: Ref<HTMLButtonElement>;
}) {
  const { t } = useI18n();
  if (work.error) return <div className="im-list-empty" role="alert" data-testid="im-agent-work-error">
    <p>{work.error}</p>
    <button type="button" className="im-text-button" data-testid="im-agent-work-retry" onClick={() => void work.reload()}>{t("task.work.retry")}</button>
  </div>;
  if (work.loading) return <p className="im-list-empty" role="status">{t("task.work.loading")}</p>;
  if (!work.filtered.length && !work.reviewed) return <EmptyList testId="im-agent-work-empty" onClear={searching ? onClearSearch : undefined}>
    {searching ? t("task.work.emptySearch") : t("task.work.empty")}
  </EmptyList>;
  return <div className="im-agent-work" data-testid="im-agent-work" aria-busy={busy}>
    {agentWorkGroups.map(([group, labelId]) => {
      const items = work.filtered.filter(row => row.group === group);
      const collapsible = group === "reviewed" && !searching && work.reviewed > 0;
      if (!items.length && !collapsible) return null;
      return <section key={group} data-testid={`im-agent-work-group-${group}`}>
        {collapsible ? <button type="button" className="im-work-reviewed" data-testid="im-agent-work-reviewed"
          aria-expanded={work.expanded} disabled={busy} onClick={() => work.setShowReviewed(!work.expanded)}>
          <ChevronDown size={15} aria-hidden="true" />{t(labelId)}<span>{work.reviewed}</span>
        </button> : <h3>{t(labelId)}<span>{items.length}</span></h3>}
        <ul>{items.map(row => {
          const Icon = phases[row.card.phase];
          const selected = row.teamId === work.selected?.teamId;
          const readId = row.action.artifactId;
          return <li key={row.teamId} className="im-agent-work-row" data-testid="im-agent-work-row" data-group={group}
            data-phase={row.card.phase} data-selected={selected}>
            <button type="button" ref={selected ? selectedButton : undefined} className="im-agent-work-main" data-testid="im-agent-work-select" aria-current={selected || undefined}
              onClick={() => onSelect(row.teamId)}>
              <Icon size={17} aria-hidden="true" />
              <strong dir="auto">{row.title}</strong>
              <span dir="auto">{row.group !== "needs-you" || row.card.phase === "blocked" ? <><bdi>{row.handler}</bdi> · </> : null}{row.detail}</span>
            </button>
            <div className="work-row-footer">
              {row.unseen.length > 0 && <small data-testid="im-agent-work-unseen">{t("task.work.unseen", { count: row.unseen.length })}</small>}
              <button type="button" className="im-text-button" data-testid={`im-agent-work-${row.action.kind}`} disabled={busy}
                aria-label={`${row.action.label} · ${row.title}`} onClick={() => readId ? onRead(row, readId) : onOpen(row)}>
                {row.action.label}<ArrowUpRight aria-hidden="true" size={13} />
              </button>
            </div>
          </li>;
        })}</ul>
      </section>;
    })}
  </div>;
}

const stepIcons = { active: LoaderCircle, waiting: CircleDashed, done: CircleCheck, check: CircleAlert, stopped: CirclePause };
export function AgentWorkDetail({ row, toolbar, busy, onOpen, onRead, onTeam, onRecords }: WorkActions & {
  row: AgentWorkRow;
  toolbar: ReactNode;
  onTeam(row: AgentWorkRow): void;
  onRecords(row: AgentWorkRow): void;
}) {
  const { t, locale } = useI18n();
  const { card, updatedAt } = row;
  const updated = Date.parse(updatedAt);
  const Icon = phases[card.phase];
  const current = card.steps.find(step => step.runId === card.currentRunId);
  const hasTeam = card.phase !== "proposal" && row.target.threadId !== row.teamId;
  const status = row.group === "new-delivery" || row.group === "reviewed" ? card.status : row.detail;
  return <>
    <header className="im-header">{toolbar}
      <div className="im-header-copy"><strong>{t("approvals.mode.work")}</strong></div>
      {Number.isFinite(updated) && <time className="work-updated" dateTime={updatedAt}>
        {t("task.work.updated", { time: dateTimeFormat(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(updated) })}
      </time>}
    </header>
    <div className="work-scroll">
      <article className="work-detail" data-testid="im-agent-work-detail" data-phase={card.phase}>
        <div className="work-status" role="status">
          <Icon size={17} aria-hidden="true" />
          {current && <><bdi>{current.name}</bdi><span>·</span></>}{status}
        </div>
        <div className="work-heading">
          <h2 dir="auto">{row.title}</h2>
          <div className="work-links">
            {hasTeam && <button type="button" className="im-text-button" data-testid="im-agent-work-team" disabled={busy}
              onClick={() => onTeam(row)}>{t("task.work.action.openTeam")}</button>}
            <button type="button" className="im-primary" data-testid="im-agent-work-action" disabled={busy} onClick={() => onOpen(row)}>
              {row.action.kind === "read" ? t(hasTeam ? "task.work.action.viewCard" : "task.work.action.openTeam") : row.action.label}
              <ArrowUpRight size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
        {row.recovery && <div className="work-recovery" data-testid="im-agent-work-recovery">
          <p>{current && card.phase === "blocked" && <strong>{t("task.card.step", { step: current.step })} · {current.name} · {current.text}</strong>}{row.recovery}</p>
          <button type="button" className="im-text-button" data-testid="im-agent-work-records" disabled={busy} onClick={() => onRecords(row)}>
            {t("runs.recovery.viewRecords")}<ArrowUpRight size={14} aria-hidden="true" />
          </button>
        </div>}
        <PlanUsage steps={card.steps} total={card.total} />
        {card.steps.length > 0 && <section>
          <h3>{t("task.work.steps")}{card.phase !== "proposal" && <span>{t("task.progress.steps", { completed: card.completed, total: card.total })}</span>}</h3>
          <ol>{card.steps.map(step => {
            const Status = stepIcons[step.state];
            return <li key={step.runId} data-testid="im-agent-work-step" data-state={step.state}
              aria-current={step.runId === card.currentRunId ? "step" : undefined}>
              <Status size={19} aria-hidden="true" />
              <div><strong dir="auto">{step.name}</strong><span dir="auto">{step.text}</span></div>
              <small>{t("task.card.step", { step: step.step })}</small>
            </li>;
          })}</ol>
        </section>}
        {card.deliveries.length > 0 && <section>
          <h3>{t("task.work.deliveries")}<span>{card.deliveries.length}</span></h3>
          <ul>{card.deliveries.map(item => {
            return <li key={item.artifactId}>
              <button type="button" data-testid="im-agent-work-delivery" disabled={busy} onClick={() => onRead(row, item.artifactId)}>
                <FileText size={19} aria-hidden="true" />
                <span><strong dir="auto">{item.title}</strong>
                  <small>{[item.author, item.step > 0 && t(card.steps.some(step => step.runId === item.runId) ? "task.card.step" : "task.work.extraStep", { step: item.step })].filter(Boolean).join(" · ")}</small>
                  {item.summary && <span dir="auto">{item.summary}</span>}
                </span>
                {row.unseen.some(unseen => unseen.artifactId === item.artifactId) && <em>{t("task.work.unread")}</em>}
                <ArrowUpRight size={16} aria-hidden="true" />
              </button>
            </li>;
          })}</ul>
        </section>}
      </article>
    </div>
  </>;
}
