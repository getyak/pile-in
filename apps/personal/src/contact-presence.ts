import { t } from "@agentstudio/i18n";
import type { Contact } from "./types";

export type ContactPresenceInput = Partial<Pick<Contact, "kind" | "presence" | "agentOrigin" | "binding" | "chatBackend" |
  "avatarService" | "avatarActivity" | "availability" | "configurationError" | "availabilityReason" | "providerName">>;

/** The message of each presence state; an unknown state has no label at all. */
const statusLabelIds = {
  online: "contacts.presence.online",
  working: "contacts.presence.working",
  waiting: "contacts.presence.waiting",
  reconnecting: "contacts.presence.reconnecting",
  offline: "contacts.presence.offline",
  attention: "contacts.presence.attention",
  configured: "contacts.presence.configured",
  unknown: "",
  "local-only": "contacts.presence.localOnly",
} as const;
type ContactStatusKind = keyof typeof statusLabelIds;
const statusLabel = (kind: ContactStatusKind) => {
  const id = statusLabelIds[kind];
  return id ? t(id) : "";
};

export function contactPresenceBadge(state?: string | null): { state: "online" | "offline"; label: string } | undefined {
  if (state === "online" || state === "offline") return { state, label: statusLabel(state) };
  return undefined;
}

/** Why an Agent cannot run yet, in the words the contact editor already uses. */
const readinessLabel = (availability: string) => {
  if (availability === "unsupported") return t("contacts.presence.unsupported");
  if (availability === "configuration_required" || availability === "not_installed" ||
      availability === "login_required" || availability === "disconnected") return t(`contacts.availability.${availability}`);
  return undefined;
};

type ContactStatus = {
  kind: ContactStatusKind;
  label: string;
  deviceName?: string;
  lastSeenAt?: string;
  detail?: string;
};

export function contactStatus(contact: ContactPresenceInput): ContactStatus {
  if (contact.kind === "human") return { kind: "local-only", label: statusLabel("local-only") };

  const p = contact.presence;
  const local = contact.binding?.type === "local" || contact.chatBackend?.type === "local";
  const device = contact.agentOrigin === "remote-device" || Boolean(p?.checkedAt) || !contact.kind;
  const native = !local && !device && (Boolean(contact.avatarService) || contact.agentOrigin === "local");
  const observed = device || native || contact.agentOrigin === "service";
  const readiness = contact.availability ? readinessLabel(contact.availability) : undefined;
  const activity = contact.avatarActivity?.state;
  const workingCount = p?.running ?? 0;
  let kind: ContactStatus["kind"], label: string | undefined, detail: string | undefined;

  if (p?.state === "reconnecting" || (p?.state === "offline" && observed)) {
    kind = p.state;
    detail = p.reason;
  } else if (p?.state === "attention") {
    kind = "attention";
    label = observed && contact.availability === "disconnected" ? undefined : readiness;
    detail = p.reason || contact.configurationError || contact.availabilityReason;
  } else if (p?.state === "unknown" && (observed || local || p.reason)) {
    kind = "unknown";
    detail = p.reason;
  } else if ((p?.waiting ?? 0) > 0 || activity === "waiting") {
    kind = "waiting";
    if (device) label = t("contacts.presence.pendingRequests");
  } else if (workingCount > 0 || activity === "working" || activity === "thinking") {
    kind = "working";
    if (workingCount > 1) label = t("contacts.presence.workingCount", { count: workingCount });
  } else if (p?.state === "online" && observed) {
    kind = "online";
    if (native) label = t("contacts.presence.serviceOnline");
  } else if (readiness && !observed) {
    kind = "attention";
    label = readiness;
    detail = contact.configurationError || contact.availabilityReason;
  } else if (local && contact.availability === "ready") {
    kind = "configured";
  } else {
    kind = "unknown";
    detail = p?.reason || (contact.availability === "ready" ? statusLabel("configured") : undefined);
  }
  const lastSeenAt = p?.lastSeenAt && p.state !== "online" && Number.isFinite(Date.parse(p.lastSeenAt)) ? p.lastSeenAt : undefined;
  const deviceName = p?.deviceName || (local || native ? t("contacts.presence.thisDevice") : contact.availability !== "disconnected" ? contact.providerName : undefined);
  return { kind, label: label ?? statusLabel(kind), detail, deviceName, lastSeenAt };
}

export function formatContactStatus(status: ContactStatus): string {
  return status.label && status.deviceName
    ? t("contacts.presence.statusOf", { label: status.label, deviceName: status.deviceName }) : status.label;
}

export function presenceText(contact: ContactPresenceInput): string {
  return formatContactStatus(contactStatus(contact));
}

export function contactDescription(contact: Contact): string {
  const description = contact.description;
  // The sentences compared here are stored descriptions, so the comparison stays on the raw text.
  if (contact.discovered && ["这台 Mac 上的助手", "本机上的助手"].includes(description ?? "") && contact.agentOrigin === "local") return "";
  if (contact.discovered && description === `${contact.presence?.deviceName} 上的助手` && contact.agentOrigin === "remote-device") return "";
  return description || (contact.kind === "human" ? t("contacts.description.savedHere") : "");
}
