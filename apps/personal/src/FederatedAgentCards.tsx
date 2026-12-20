import { MessageCircle, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { Avatar } from "./ContactAvatar";
import type { FederatedAgentAvailability, FederatedAgentCandidate, FederatedAgentCapability, FederatedAgentCard, FederatedAgentSelection, FederatedFriendAgentProfile, FederatedOutgoingCall, FederatedRemoteAgentCard } from "./federated-agent-contract";
import "./friend-share.css";

/** Availability, capability and profile labels, kept as message ids so every language reads the same. */
const availabilityLabel: Record<FederatedAgentAvailability, MessageId> = {
  ready: "federated.availability.ready",
  unavailable: "federated.availability.unavailable",
  unknown: "federated.availability.unknown",
};
const availabilityRank = { ready: 0, unknown: 1, unavailable: 2 };
const capabilityLabel: Record<FederatedAgentCapability, MessageId> = {
  conversation: "federated.capability.conversation",
  "read-only": "matrixagents.chat.readOnly",
};
const profileStatusLabel: Record<FederatedFriendAgentProfile["status"], MessageId> = {
  available: "contacts.directory.ready",
  busy: "federated.profile.busy",
  waiting: "runs.activity.waitingAgent.label",
  offline: "contacts.presence.offline",
  setup: "contacts.directory.setup",
  unknown: "federated.availability.unknown",
};
const compareAgentCards = (a: FederatedAgentCard | FederatedAgentCandidate, b: FederatedAgentCard | FederatedAgentCandidate) =>
  availabilityRank[a.availability] - availabilityRank[b.availability] || a.name.localeCompare(b.name, "zh-CN") || a.agentId.localeCompare(b.agentId);

function DirectoryIdentity({ id, name, avatar, onIdentity, children }: Pick<FederatedFriendAgentProfile, "name" | "avatar"> & {
  id: string; onIdentity?(): void; children: ReactNode;
}) {
  useI18n();
  const portrait = <Avatar contact={{ id, kind: "agent", name, color: avatar?.palette ?? "teal", avatar }} size="small" />;
  return <span className="friends-directory-identity">
    {onIdentity ? <button className="im-icon" type="button" aria-label={t("federated.action.viewIdentity", { name })} title={t("federated.action.viewIdentity", { name })} data-testid="matrix-agent-identity-open" onClick={onIdentity}>{portrait}</button> :
      <span className="friends-directory-portrait" aria-hidden="true">{portrait}</span>}
    <span><span className="agent-title-with-origin"><strong dir="auto">{name}</strong></span><small className="friends-directory-facts">{children}</small></span>
  </span>;
}

function CardCapability({ capability }: { capability: FederatedAgentCard["capability"] }) {
  useI18n();
  const Capability = capability === "conversation" ? MessageCircle : ShieldCheck;
  return <span><Capability size={12} aria-hidden="true" />{t(capabilityLabel[capability])}</span>;
}

function CardAvailability({ availability }: { availability: FederatedAgentCard["availability"] }) {
  useI18n();
  return <span data-status={availability} data-testid="federated-agent-status"><i data-availability={availability} aria-hidden="true" />{t(availabilityLabel[availability])}</span>;
}

type DirectoryEntry = Pick<FederatedFriendAgentProfile, "name" | "avatar"> & {
  key: string; id: string; status?: FederatedFriendAgentProfile["status"]; card?: FederatedRemoteAgentCard;
};

export function FederatedAgentCards({ cards = [], profiles, names = [], profilesSynced = profiles !== undefined, outgoing = [], waiting = t("federated.status.waitingList"), compact = false, onCall, onIdentity }: {
  cards?: readonly FederatedRemoteAgentCard[]; profiles?: readonly FederatedFriendAgentProfile[]; names?: readonly string[]; profilesSynced?: boolean;
  outgoing?: readonly FederatedOutgoingCall[]; waiting?: string; compact?: boolean;
  onCall?(card: FederatedRemoteAgentCard): void; onIdentity?(card: FederatedRemoteAgentCard): void;
}) {
  useI18n();
  const cardByTarget = new Map(cards.map(card => [card.targetKey, card]));
  const profileEntries = (profiles ?? []).map(({ key, targetKey, name, avatar, status }): DirectoryEntry => {
    const card = targetKey ? cardByTarget.get(targetKey) : undefined;
    return { key: `profile:${key}`, id: key, name, avatar: avatar ?? card?.avatar ?? null, status, card };
  });
  const representedTargets = new Set(profileEntries.flatMap(({ card }) => card ? [card.targetKey] : []));
  const unmatchedCards = cards.filter(card => !representedTargets.has(card.targetKey)).sort(compareAgentCards);
  const representedNames = new Map<string, number>();
  for (const { name } of [...profileEntries, ...unmatchedCards]) representedNames.set(name, (representedNames.get(name) ?? 0) + 1);
  const namesOnly = names.filter(name => {
    const covered = representedNames.get(name) ?? 0;
    if (!covered) return true;
    representedNames.set(name, covered - 1);
    return false;
  });
  const entries: DirectoryEntry[] = [
    ...profileEntries,
    ...unmatchedCards.map(card => ({ key: `card:${card.targetKey}`, id: card.agentId, name: card.name, avatar: card.avatar, card })),
    ...namesOnly.map((name, index): DirectoryEntry => ({ key: `name:${name}:${index}`, id: name, name, avatar: null })),
  ];
  const list = entries.length > 0 &&
    <ul className="contact-agent-list" role="list" data-testid="matrix-friend-agent-profile">
      {entries.map(({ key, id, name, avatar, status, card }) => {
        const previous = card && outgoing.findLast(call => call.targetKey === card.targetKey);
        const awaiting = previous && (previous.state === "pending" || previous.state === null);
        const hasConversation = previous && !["denied", "expired", "revoked"].includes(previous.state ?? "");
        const action = awaiting ? compact && previous.state === "pending" ? t("matrixagents.status.pending") : t("matrixagentcard.action.viewRequest") :
          hasConversation ? t("matrixagentcard.action.continueChat") : card?.availability === "ready" ? t("social.card.requestChat") : t("matrixagentcard.action.viewChat");
        return <li className="contact-agent-entry" key={key} data-testid="federated-agent-card">
          <div className="contact-agent-entry-main">
            <DirectoryIdentity id={id} name={name} avatar={avatar}
              onIdentity={card && onIdentity && card.identityFiles?.length ? () => onIdentity(card) : undefined}>
              {status ? <span className="contact-agent-status" data-status={status} data-testid="federated-agent-status">
                <i aria-hidden="true" />{t(profileStatusLabel[status])}
              </span> : card ? <CardAvailability availability={card.availability} /> : !compact && <span>{t("federated.label.nameOnly")}</span>}
              {card && (!compact || card.capability === "read-only") && <CardCapability capability={card.capability} />}
              {awaiting && !compact && <span>{previous.state === "pending" ? t("federated.status.waitingFriend") : t("federated.status.requestUnconfirmed")}</span>}
              {compact && !!card?.skills.length && <span>{card.skills.join(" · ")}</span>}
            </DirectoryIdentity>
            {!compact && !!card?.skills.length && <ul className="friends-directory-skills" aria-label={t("matrixagents.chat.publishedSkills")}>{card.skills.map(skill => <li key={skill}>{skill}</li>)}</ul>}
          </div>
          {card?.allowTemplateImport && onIdentity && <button type="button" className="im-text-button" data-testid="federated-agent-local"
            onClick={() => onIdentity(card)}>{t("agentprofile.fork.open")}</button>}
          {card && onCall && (card.availability === "ready" || previous) && <button className="contact-agent-action" type="button"
            data-testid="federated-agent-call-open" aria-label={t("federated.aria.cardAction", { name, action })}
            onClick={() => onCall(card)}>{action}</button>}
        </li>;
      })}
    </ul>;
  const title = compact ? t("federated.title.sharedWithMe") : t("matrixagents.chat.friendAgent");
  return <section className={compact ? "contact-agent-directory contact-agent-directory-compact" : "contact-agent-directory"}
    aria-label={title} data-testid={compact ? "matrix-contact-agents-received" : "federated-agent-cards"}>
    <h3>{title}</h3>
    {!compact && onCall && cards.some(card => card.availability === "ready") && <p className="contact-agent-hint">{t("federated.hint.firstApproval")}</p>}
    {list}
    {!profilesSynced ? <p className="contact-agent-empty" role="status" data-testid="matrix-agents-waiting">{waiting}</p> :
      entries.length === 0 && <p className="contact-agent-empty" role="status">{compact ? t("federated.empty.notSharedYet") : t("federated.empty.noVisibleAgent")}</p>}
  </section>;
}

export function FederatedAgentSelector({ candidates, selections, onChange, disabled, legend = t("federated.legend.showToFriend") }: {
  candidates: readonly FederatedAgentCandidate[];
  selections: readonly FederatedAgentSelection[];
  onChange(selections: FederatedAgentSelection[]): void;
  disabled?: boolean;
  legend?: string;
}) {
  useI18n();
  return <fieldset className="friends-options" data-testid="federated-agent-selector" disabled={disabled}>
    <legend>{legend}</legend>
    {candidates.length ? [...candidates].sort(compareAgentCards).map(candidate => {
      const selection = selections.find(item => item.agentId === candidate.agentId);
      const availableFiles = candidate.identityFiles ?? [];
      const savedFiles = selection?.identityFiles ?? [];
      const paths = [...new Set([...availableFiles, ...savedFiles].map(file => file.path))];
      return <div key={candidate.agentId} data-testid="federated-agent-option">
        <label><input type="checkbox" checked={Boolean(selection)} data-testid="federated-agent-select" onChange={event => {
          onChange(event.target.checked ? [...selections, { agentId: candidate.agentId, skillIds: [] }] : selections.filter(item => item.agentId !== candidate.agentId));
        }} /><DirectoryIdentity id={candidate.agentId} name={candidate.name} avatar={candidate.avatar}>
          <CardCapability capability={candidate.capability} /><CardAvailability availability={candidate.availability} />
        </DirectoryIdentity></label>
        {selection && candidate.skills.length > 0 && <details>
          <summary>{t("federated.skill.publishableNames")}</summary>
          {candidate.skills.map(skill => <label key={skill.id}>
            <input type="checkbox" checked={selection.skillIds.includes(skill.id)} data-testid="federated-agent-skill-select"
              disabled={!selection.skillIds.includes(skill.id) && selection.skillIds.length >= 20} onChange={event => {
                const skillIds = event.target.checked ? [...selection.skillIds, skill.id] : selection.skillIds.filter(id => id !== skill.id);
                onChange(selections.map(item => item.agentId === candidate.agentId ? { ...item, skillIds } : item));
              }} />{skill.name}
          </label>)}
        </details>}
        {selection && paths.length > 0 && <details>
          <summary data-testid="matrix-agent-identity-share-open">{t("federated.identity.shareVersions")}</summary>
          {paths.map(path => {
            const current = availableFiles.find(file => file.path === path);
            const pinned = savedFiles.find(file => file.path === path);
            const choose = (next?: typeof current) => {
              const identityFiles = [...savedFiles.filter(file => file.path !== path), ...(next ? [next] : [])];
              onChange(selections.map(item => item.agentId === candidate.agentId
                ? { ...item, identityFiles, allowTemplateImport: identityFiles.length ? item.allowTemplateImport : undefined } : item));
            };
            return <div key={path}>
              <label><input type="checkbox" data-testid="matrix-agent-identity-share" checked={!!pinned} disabled={!pinned && !current}
                onChange={event => choose(event.target.checked ? current : undefined)} />{t("federated.identity.fileRevision", { path, revision: (pinned ?? current)?.revision ?? "" })}</label>
              {pinned && current && pinned.revision !== current.revision && <button type="button" className="friends-text" data-testid="matrix-agent-identity-share-update"
                onClick={() => choose(current)}>{t("federated.action.shareRevision", { revision: current.revision })}</button>}
            </div>;
          })}
          {savedFiles.length > 0 && <label><input type="checkbox" checked={selection.allowTemplateImport === true} data-testid="matrix-agent-template-share"
            onChange={event => onChange(selections.map(item => item.agentId === candidate.agentId
              ? { ...item, allowTemplateImport: event.target.checked } : item))} />{t("federated.identity.allowTemplate")}</label>}
        </details>}
      </div>;
    }) : <small>{t("federated.empty.noAgentToShow")}</small>}
  </fieldset>;
}
