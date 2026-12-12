import { activeLocale, intlTag, t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";

const audienceIds = {
  friend: "sharing.audience.friend",
  email: "sharing.audience.email",
  public: "sharing.audience.publicLink",
} as const;

const statusIds = {
  awaiting_recipient: "sharing.status.awaiting_recipient",
  accepted: "sharing.status.accepted",
  awaiting_approval: "sharing.status.awaiting_approval",
  authorized: "sharing.status.authorized",
  denied: "sharing.status.denied",
  declined: "sharing.status.declined",
  access_expired: "sharing.status.access_expired",
  link_expired: "sharing.status.link_expired",
  revoked: "sharing.status.revoked",
  public_link: "sharing.status.public_link",
  relationship_ended: "sharing.status.relationship_ended",
  recipient_unavailable: "sharing.status.recipient_unavailable",
} as const;

export type AgentShareAudience = keyof typeof audienceIds;

/** Who a share is addressed to, in the active language. */
export const agentShareAudience = (audience: AgentShareAudience) => t(audienceIds[audience]);

export type AgentShareManagement = {
  status: keyof typeof statusIds;
  acceptedAt?: number;
  authorizedUntil?: number;
  pendingRequests?: number;
  recipientName?: string;
  recipientHint?: string;
};

export const agentShareDate = (value: number) =>
  new Date(value).toLocaleString(intlTag(activeLocale()), { dateStyle: "medium", timeStyle: "short" });

export function AgentShareStatusDetails({ management }: { management: AgentShareManagement }) {
  useI18n();
  return <>
    <small data-testid="agent-share-management-status" data-status={management.status}>{t(statusIds[management.status])}</small>
    {management.acceptedAt !== undefined && <small>{t("sharing.status.acceptedAt", { date: agentShareDate(management.acceptedAt) })}</small>}
    {management.authorizedUntil !== undefined && <small>{t("sharing.status.authorizedUntil", { date: agentShareDate(management.authorizedUntil) })}</small>}
    {management.pendingRequests !== undefined && <small>{t("sharing.status.pendingRequests", { count: management.pendingRequests })}</small>}
  </>;
}
