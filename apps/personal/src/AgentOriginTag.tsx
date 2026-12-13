import { Globe, Laptop, Monitor, Users } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import type { AgentOrigin } from "./types";
import "./agent-origin-tag.css";

const sources = {
  local: { label: "assistants.filter.local", Icon: Laptop },
  "remote-device": { label: "matrixagentcard.origin.remoteDevice", Icon: Monitor },
  friend: { label: "contacts.group.sectionFriends", Icon: Users },
  service: { label: "matrixagentcard.origin.externalService", Icon: Globe },
} as const;

export function AgentOriginTag({ origin, deviceName }: { origin?: AgentOrigin | null; deviceName?: string }) {
  useI18n();
  if (!origin) return null;
  const { label, Icon } = sources[origin];
  return <span className="agent-origin-tag" data-origin={origin} data-testid="agent-origin-tag">
    <Icon size={12} aria-hidden="true" />{t(label)}
    {origin === "remote-device" && deviceName && <span className="agent-origin-device" title={deviceName}>{deviceName}</span>}
  </span>;
}
