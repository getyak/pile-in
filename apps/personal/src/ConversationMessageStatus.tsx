import { CircleAlert, CircleHelp, Clock3, KeyRound, LoaderCircle, Pause, ScanSearch, Square } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { agentActivityPresentation, type AgentExecutionState } from "./conversation-status";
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

const activityIcon = {
  "waiting-login": KeyRound,
  "waiting-agent": Clock3,
  "waiting-input": CircleHelp,
  running: LoaderCircle,
  verifying: ScanSearch,
  stopping: Pause,
  stopped: Square,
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
