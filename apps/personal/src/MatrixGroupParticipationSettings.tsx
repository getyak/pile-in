import { useId } from "react";
import { t } from "@agentstudio/i18n";
import { Avatar } from "./ContactAvatar";
import type { MatrixCommand } from "./matrix-contract";
import type { MatrixGroupParticipation } from "./matrix-group-contract";
import type { Contact } from "./types";
import { useI18n } from "./use-i18n";
import "./setting-switch.css";

export function MatrixGroupParticipationSettings({ participation, ownAgents, ownMxid, deviceId, roomId, pending, perform }: {
  participation: MatrixGroupParticipation; ownAgents?: readonly Contact[]; ownMxid?: string; deviceId?: string;
  roomId: string; pending: boolean; perform(command: MatrixCommand): Promise<boolean>;
}) {
  useI18n();
  const hint = useId();
  const scope = { roomId, expectedAccount: ownMxid, expectedDeviceId: deviceId };
  return <section className="matrix-group-answers" aria-label={t("matrixagents.group.answersHeading")}>
    <h3>{t("matrixagents.group.answersHeading")}</h3>
    <label className="matrix-answer-row">
      <span><strong>{t("matrixagents.group.proactiveLabel")}</strong>
        <small id={hint}>{t("matrixagents.group.proactiveHint")}</small>
      </span>
      <input className="im-setting-switch" type="checkbox" role="switch" data-testid="matrix-group-proactive"
        aria-label={t("matrixagents.group.proactiveLabel")} aria-describedby={hint} checked={participation.proactive}
        disabled={pending || !participation.canManage || !ownMxid || !deviceId}
        onChange={event => void perform({ ...scope, action: "group-participation-set", enabled: event.target.checked })} />
    </label>
    {participation.canSetupMemberAgents && ownMxid && deviceId &&
      <button className="im-secondary" type="button" data-testid="matrix-group-public-agents-setup" disabled={pending}
        onClick={() => void perform({ ...scope, action: "group-public-agents-setup" })}>{t("matrixagents.group.memberSetup")}</button>}
    {participation.canManageAgents && ownMxid && deviceId && ownAgents?.map(agent => {
      const assigned = participation.agents.find(entry => entry.ownerMxid === ownMxid && entry.agentId === agent.id);
      const command = { ...scope, action: "group-public-agent-set" as const, agentId: agent.id };
      return <div className="matrix-answer-agent" key={agent.id} data-testid="matrix-group-public-agent">
        <label className="matrix-answer-row">
          <Avatar size="small" contact={agent} />
          <span><strong dir="auto">{agent.name}</strong><small>{t("matrixagents.group.answerHint")}</small></span>
          <input className="im-setting-switch" type="checkbox" role="switch" data-testid="matrix-group-agent-room-answer"
            aria-label={agent.name + t("connections.run.separator") + t("matrixagents.group.answerInGroup")}
            checked={Boolean(assigned)} disabled={pending}
            onChange={event => void perform({ ...command, enabled: event.target.checked })} />
        </label>
        {assigned && <label className="matrix-answer-row matrix-answer-followup">
          <span>{t("matrixagents.group.replyProactively")}
            {!participation.proactive && <small>{t("matrixagents.group.proactivePaused")}</small>}
          </span>
          <input className="im-setting-switch" type="checkbox" role="switch" data-testid="matrix-group-agent-proactive"
            aria-label={agent.name + t("connections.run.separator") + t("matrixagents.group.replyProactively")}
            checked={assigned.proactive} disabled={pending}
            onChange={event => void perform({ ...command, enabled: true, proactive: event.target.checked })} />
        </label>}
      </div>;
    })}
  </section>;
}
