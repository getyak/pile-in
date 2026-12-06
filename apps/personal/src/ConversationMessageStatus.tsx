import { Check, CircleAlert, CircleHelp, Clock3, Ellipsis, KeyRound, Square } from "lucide-react";
import { agentActivityPresentation, deliveryPresentation, type AgentExecutionState, type MessageDeliveryStatus } from "./conversation-status";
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

const receiptClock = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" });
const receiptDate = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

export function MessageDeliveryReceipt({ status, destination, action }: {
  status: MessageDeliveryStatus;
  destination?: string;
  action?: StatusAction;
}) {
  const { label, detail } = deliveryPresentation(status, destination);
  if (status.state === "delivered") {
    const saved = status.storedAt ? new Date(status.storedAt) : undefined;
    const time = saved && Number.isFinite(saved.getTime()) ? saved : undefined;
    return <details className="message-delivery message-delivery-confirmed" data-testid="message-delivery-receipt" data-status={status.state}>
      <summary aria-label="查看投递详情，已送达" data-testid="message-delivery-detail-toggle">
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
  stopping: Clock3,
  stopped: Square,
  failed: CircleAlert,
  "needs-check": CircleHelp,
};

export function AgentActivity({ state, agentName, sourceName, action, feedback, runDetail, loginCommand, testId }: {
  state: AgentExecutionState;
  agentName: string;
  sourceName?: string;
  action?: StatusAction;
  feedback?: string;
  runDetail?: string;
  loginCommand?: string;
  testId?: string;
}) {
  const { label, detail } = agentActivityPresentation(state, agentName, sourceName);
  const Icon = activityIcon[state];
  return <div className="conversation-agent-activity" data-testid={testId} data-status={state} data-side="agent">
    <span className="conversation-agent-activity-icon"><Icon size={16} aria-hidden="true" /></span>
    <div className="conversation-agent-activity-content">
      <span className="conversation-agent-activity-name">{agentName}</span>
      <div role="status">
        <strong>{label}</strong>
        {detail && <p>{detail}</p>}
      </div>
      {action && <StatusButton {...action} />}
      {state === "waiting-login" && loginCommand && <details className="conversation-agent-login">
        <summary data-testid="conversation-agent-login-guide">查看登录方式</summary>
        <p>{sourceName ? `在 ${sourceName} 的终端运行` : "在终端运行"}</p>
        <code>{loginCommand}</code>
      </details>}
      {runDetail && <details className="conversation-agent-login">
        <summary>查看运行详情</summary><p>{runDetail}</p>
      </details>}
      {feedback && <p className="conversation-agent-activity-error" role="alert">{feedback}</p>}
    </div>
  </div>;
}
