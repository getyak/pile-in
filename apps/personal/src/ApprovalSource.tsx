import { ChevronRight } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Avatar } from "./ContactAvatar";
import { activeLocale, dateTimeFormat, t } from "@agentstudio/i18n";
import { approvalSender } from "./approval-identity";
import { useI18n } from "./use-i18n";
import type { Approval, Contact } from "./types";

function ApprovalRequest({ text }: { text: string }) {
  useI18n();
  const [expanded, setExpanded] = useState(false), [overflows, setOverflows] = useState(false);
  const content = useRef<HTMLParagraphElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const node = content.current;
    if (!node) return;
    const measure = () => setOverflows(expanded ? node.scrollHeight > Number.parseFloat(getComputedStyle(node).lineHeight) * 4 + 1 : node.scrollHeight > node.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure); observer.observe(node);
    return () => observer.disconnect();
  }, [expanded, text]);
  return <div>
    {overflows && <button type="button" className="im-text-button im-approval-request-toggle" data-testid="im-approval-request-toggle" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(value => !value)}>{expanded ? t("approvals.request.collapse") : t("approvals.request.expand")}</button>}
    <p ref={content} id={id} className={`im-approval-request${expanded ? " expanded" : ""}`} data-testid="im-approval-request-text">{text}</p>
  </div>;
}

export function ApprovalSource({ approval, contact, canOpenContact, onContact, onChat }: { approval: Approval; contact?: Contact; canOpenContact: boolean; onContact: () => void; onChat: () => void }) {
  useI18n();
  const original = approval.contact;
  const sender = approvalSender(approval, contact);
  const kind = approval.source?.threadKind === "group" ? t("approvals.thread.group") : approval.source?.threadKind === "direct" ? t("approvals.thread.direct") : t("approvals.thread.task");
  const occurredAt = approval.decision?.decidedAt ?? approval.createdAt;
  return <section className="im-approval-source" data-testid="im-approval-source" aria-label={t("approvals.source.label")}>
    <div className="im-approval-sender">
      <Avatar contact={contact ? { ...contact, name: sender.name } : undefined} size="large" activity={{ state: ["pending", "sending", "unknown"].includes(approval.state) ? "waiting" : "idle" }} />
      <div><span className="im-muted">{t("approvals.source.sender")}</span><h2 data-testid="im-approval-sender-name">{canOpenContact ? <button type="button" data-testid="im-approval-contact" onClick={onContact}>{sender.name}<ChevronRight size={17} /></button> : sender.name}</h2>
        {sender.unnamed && <p>{t("approvals.source.unnamedNote")}</p>}
        {contact?.handle && <p>@{contact.handle}</p>}
        {original && contact?.name !== original.name && <p>{t("approvals.source.originalName", { name: original.name })}</p>}
      </div>
    </div>
    <dl>
      {occurredAt && <div><dt>{approval.decision?.decidedAt ? t("approvals.time.decided") : t("approvals.time.requested")}</dt><dd><time dateTime={occurredAt}>{dateTimeFormat(activeLocale(), { dateStyle: "short", timeStyle: "medium" }).format(new Date(occurredAt))}</time></dd></div>}
      {approval.source?.requestText && <div><dt>{t("approvals.source.requestText")}</dt><dd><ApprovalRequest key={approval.id} text={approval.source.requestText} /></dd></div>}
      <div><dt>{t("approvals.source.bot")}</dt><dd>{approval.source?.label || t("approvals.source.unverified")}{approval.source?.name && approval.source.name !== approval.source.label && <span> · {approval.source.name}</span>}{approval.source?.botId && <small>{t("approvals.source.botId")}<code>{approval.source.botId}</code></small>}</dd></div>
      {approval.source?.matrix && <div><dt>{t("approvals.source.matrixRequester")}</dt><dd data-testid="im-approval-matrix-requester">{approval.source.matrix.requesterMxid}</dd></div>}
      <div><dt>{t("approvals.source.originalChat")}</dt><dd><button type="button" className="im-text-button" data-testid="im-approval-source-chat" onClick={onChat}>{kind} · {approval.threadTitle}<ChevronRight size={15} /></button></dd></div>
    </dl>
  </section>;
}
