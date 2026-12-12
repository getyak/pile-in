import { t } from "@agentstudio/i18n";
import type { Approval, Contact } from "./types";

export function approvalSender(approval: Approval, contact?: Contact) {
  const name = (contact?.name || approval.contact?.name || approval.source?.name || "").trim();
  const unnamed = /^new bot$/i.test(name);
  // The server sends this placeholder as the label itself, so it is compared as data and never translated.
  const provider = approval.source?.label && approval.source.label !== "来源待核对" ? approval.source.label : null;
  const identity = approval.source?.botId || (contact?.handle ? `@${contact.handle}` : approval.source?.connectionId);
  return {
    name: name && !unnamed ? name : identity ? `${provider || t("approvals.sender.unnamedBot")} · ${identity}` : provider ? t("approvals.sender.unverified", { provider }) : t("approvals.sender.unknown"),
    unnamed,
  };
}

/** True when the sender could not be identified, so a caller can fall back to another label. */
export const isUnknownSender = (name: string) => name === t("approvals.sender.unknown");

export function approvalContact(approval: Approval, contacts: Contact[]) {
  if (!approval.contact) return undefined;
  const original = approval.contact;
  const current = contacts.find(contact => contact.id === approval.contact?.id);
  const connectionId = approval.source?.connectionId;
  const sameBackend = current && (connectionId ? current.binding?.type === "connection" && current.binding.connectionId === connectionId
    : current.binding?.type === "local" && current.binding.localAgentId === original.avatarAgent);
  // Names follow the address book. Backend identity and portraits follow this request.
  return { ...original, avatar: original.avatar ?? null,
    ...(current ? { name: current.name, handle: current.handle, color: current.color, icon: current.icon } : {}),
    ...(sameBackend ? { avatarDataUrl: current.avatarDataUrl, avatarService: current.avatarService } : {}),
    ...(connectionId ? { binding: { type: "connection" as const, connectionId }, avatarAgent: undefined } : {}),
    ...(approval.source?.label === "Grok Bot" ? { avatarService: "grokbot" as const } : {}),
  };
}
