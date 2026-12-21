import { Check, CircleAlert, CircleHelp, Clock3, Ellipsis, KeyRound } from "lucide-react";
import { activeLocale, dateTimeFormat, t } from "@agentstudio/i18n";
import { agentActivityPresentation, deliveryPresentation, type AgentExecutionState, type MessageDeliveryStatus } from "./conversation-status";
import { useI18n } from "./use-i18n";
import "./conversation-message-status.css";

type StatusAction = {
  label: string;
  accessibleLabel?: string;
  onClick: () => void;
  testId?: string;
  disabled?: boolean;
};

function StatusButton({ label, accessibleLabel, onClick, testId, disabled }: StatusAction) {
  return <button className="conversation-status-action" type="button" onClick={onClick} disabled={disabled} aria-label={accessibleLabel} data-testid={testId}>{label}</button>;
}

export function MessageDeliveryReceipt({ status, destination, action }: {
  status: MessageDeliveryStatus;
  destination?: string;
  action?: StatusAction;
}) {
  useI18n();
  const receiptClock = dateTimeFormat(activeLocale(), { hour: "2-digit", minute: "2-digit" });
  const receiptDate = dateTimeFormat(activeLocale(), { dateStyle: "medium", timeStyle: "short" });
  const { label, detail } = deliveryPresentation(status, destination);
  if (status.state === "delivered") {
    const saved = status.storedAt ? new Date(status.storedAt) : undefined;
    const time = saved && Number.isFinite(saved.getTime()) ? saved : undefined;
    return <details className="message-delivery message-delivery-confirmed" data-testid="message-delivery-receipt" data-status={status.state}>
      <summary aria-label={t("runs.delivery.detailToggle")} data-testid="message-delivery-detail-toggle">
        {time && <time dateTime={time.toISOString()}>{receiptClock.format(time)}</time>}
        <Check size={14} aria-hidden="true" />
      </summary>
      <div className="message-delivery-detail">
        <strong>{label}</strong>
        <span>{detail}</span>
        {time && <time dateTime={time.toISOString()}>{receiptDate.format(time)}</time>}
      </div>
    </details>;
  }
  const Icon = status.state === "unavailable" ? CircleAlert : status.state === "unknown" ? CircleHelp : Clock3;
  return <div className="message-delivery" data-testid="message-delivery-receipt" data-status={status.state}>
    <span className="message-delivery-label" role="status">
      <Icon size={13} aria-hidden="true" />
      <span>{label}{detail && <><span aria-hidden="true"> · </span>{detail}</>}</span>
    </span>
    {action && <StatusButton {...action} />}
  </div>;
}

const activityIcon = {
  "waiting-login": KeyRound,
  "waiting-agent": Clock3,
  "waiting-input": CircleHelp,
  running: Ellipsis,
  verifying: Ellipsis,
  stopping: null,
  stopped: null,
  failed: CircleAlert,
  "needs-check": CircleHelp,
};

export function AgentActivity({ state, agentName, sourceName, action, feedback, reason, runDetail, loginCommand, testId }: {
  state: AgentExecutionState;
  agentName: string;
  sourceName?: string;
  action?: StatusAction;
  feedback?: string;
  reason?: string;
  runDetail?: string;
  loginCommand?: string;
  testId?: string;
}) {
  useI18n();
  const { label, detail } = agentActivityPresentation(state, agentName, sourceName);
  const Icon = activityIcon[state];
  return <div className="conversation-agent-activity" data-testid={testId} data-status={state} data-side="agent">
    {Icon && <span className="conversation-agent-activity-icon"><Icon size={16} aria-hidden="true" /></span>}
    <div className="conversation-agent-activity-content">
      <span className="conversation-agent-activity-name">{agentName}</span>
      <div role="status">
        <strong>{label}</strong>
        {reason ? <p>{reason}</p> : detail && <p>{detail}</p>}
      </div>
      {action && <StatusButton {...action} />}
      {state === "waiting-login" && loginCommand && <details className="conversation-agent-login">
        <summary data-testid="conversation-agent-login-guide">{t("runs.activity.loginGuide")}</summary>
        <p>{sourceName ? t("runs.activity.loginInSource", { source: sourceName }) : t("runs.activity.loginHere")}</p>
        <code>{loginCommand}</code>
      </details>}
      {runDetail && <details className="conversation-agent-login">
        <summary>{t("runs.activity.runDetail")}</summary><p>{runDetail}</p>
      </details>}
      {feedback && <p className="conversation-agent-activity-error" role="alert">{feedback}</p>}
    </div>
  </div>;
}
