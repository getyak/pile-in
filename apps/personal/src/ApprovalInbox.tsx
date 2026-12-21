import { Bot, ShieldCheck, UserPlus, Users } from "lucide-react";
import { Avatar } from "./ContactAvatar";
import { activeLocale, dateTimeFormat, t } from "@agentstudio/i18n";
import { conversationTime } from "./conversation-time";
import { useI18n } from "./use-i18n";
import { approvalCategories, type ApprovalInboxItem, type ApprovalMode, type ApprovalScreenMode } from "./approval-inbox";
import "./approval-inbox.css";

export function ApprovalModes({ mode, pending, work = 0, onChange }: { mode: ApprovalScreenMode; pending: number; work?: number; onChange(mode: ApprovalScreenMode): void }) {
  useI18n();
  const modes = [["pending", t("approvals.mode.pending")], ["outgoing", t("approvals.mode.outgoing")], ["history", t("approvals.mode.history")]] as const;
  return <div className="im-approval-modes" role="group" aria-label={t("approvals.modesLabel")} data-testid="im-approval-modes">
    {modes.map(([id, label]) => <button type="button" key={id} aria-pressed={id === mode} data-testid={id === "pending" ? "im-approval-pending" : `im-filter-${id}`} onClick={() => onChange(id)}>
      {label}{id === "pending" && pending > 0 && <span aria-label={t("nav.pending", { count: pending })}>{pending > 99 ? "99+" : pending}</span>}
    </button>)}
    <button type="button" aria-pressed={mode === "work"} data-testid="im-approval-work" onClick={() => onChange("work")}>
      {t("approvals.mode.work")}{work > 0 && <span aria-label={t("approvals.mode.workCount", { count: work })}>{work > 99 ? "99+" : work}</span>}
    </button>
  </div>;
}

const icons = { groups: Users, people: UserPlus, agents: Bot, operations: ShieldCheck };

export function ApprovalInboxRow({ entry, selected, select }: { entry: ApprovalInboxItem; selected: boolean; select(): void }) {
  useI18n();
  const Icon = icons[entry.category];
  const category = approvalCategories().find(([id]) => entry.category === id)?.[1];
  const fullTime = entry.occurredAt && dateTimeFormat(activeLocale(), { dateStyle: "short", timeStyle: "medium" }).format(new Date(entry.occurredAt));
  return <button type="button" className={`im-chat-row im-approval-entry ${selected ? "selected" : ""}`}
    data-testid={entry.testId} data-approval-key={entry.key} aria-current={selected || undefined} onClick={select}>
    {(entry.kind === "operation" || entry.kind === "plan") && entry.contact ? <Avatar contact={{ ...entry.contact, name: entry.actor }} />
      : <span className="im-avatar im-avatar-group" aria-hidden="true"><Icon size={19} /></span>}
    <span className="im-row-copy">
      <span className="im-approval-entry-primary">
        <strong dir="auto">{entry.title}</strong><span className="im-approval-entry-status" data-actionable={entry.needsDecision}>{entry.status}</span>
      </span>
      <span className="im-approval-entry-meta"><span dir="auto" data-testid="im-approval-sender-name">{entry.actor}</span><span aria-hidden="true">·</span><span>{category}</span>
        {entry.occurredAt && <time dateTime={entry.occurredAt} title={`${entry.timeLabel} ${fullTime}`} aria-label={`${entry.timeLabel} ${fullTime}`}>{conversationTime(entry.occurredAt)}</time>}
      </span>
      {entry.context && <small dir="auto" title={entry.context}>{entry.context}</small>}
      {entry.identity && <small dir="auto" title={entry.identity}>{entry.identity}</small>}
    </span>
  </button>;
}

export function approvalEmptyText(mode: ApprovalMode, filtered: boolean) {
  if (filtered) return t("approvals.empty.filtered");
  return { pending: t("approvals.empty.pending"), outgoing: t("approvals.empty.outgoing"), history: t("approvals.empty.history") }[mode];
}
