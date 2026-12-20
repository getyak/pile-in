import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Bot, ChevronRight, CircleHelp, LockKeyhole, MessageCircle, Settings2, UserPlus, X } from "lucide-react";
import { t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { AgentOriginTag } from "./AgentOriginTag";
import { Avatar, type AvatarContact } from "./ContactAvatar";
import { Modal } from "./ConversationPanels";
import type { FederatedRemoteAgentCard, FederatedRoomAgents } from "./federated-agent-contract";
import { matrixContactCardId, type MatrixAgentCard as AgentCard, type MatrixContactCard } from "./matrix-contract";
import { isKnownCliAgentId } from "../server/local-agent-ids.mjs";

function CardHeading({ name, label, portrait, testId, onRemove }: {
  name: string; label?: MessageId; portrait: AvatarContact; testId?: string; onRemove?: () => void;
}) {
  useI18n();
  return <span className="matrix-agent-card-heading">
    <Avatar contact={portrait} size="small" />
    <span className="matrix-agent-card-name"><strong dir="auto">{name}</strong>{label && <small>{t(label)}</small>}</span>
    {onRemove && <button className="im-icon" type="button" aria-label={t("matrixagentcard.heading.remove", { name })} title={t("matrixagentcard.heading.remove", { name })}
      data-testid={testId} onClick={onRemove}><X size={16} /></button>}
  </span>;
}

export type MatrixAgentCardContext = {
  senderName: string;
  mine: boolean;
  group: boolean;
  onAsk?: () => void;
  onManage?: () => void;
  readAccess?: () => Promise<FederatedRoomAgents | undefined>;
  onOpen?: (card: FederatedRemoteAgentCard) => void;
};

/** What the reader can do next with the conversation the sharer published. */
type AccessAction = "request" | "continue" | "viewRequest" | "viewChat";

type Access = { state: "checking" | "unconfirmed" | "missing" | "closed" } | {
  state: "published";
  card: FederatedRemoteAgentCard;
  action?: AccessAction;
};

const accessActionIds = {
  request: "social.card.requestChat",
  continue: "matrixagentcard.action.continueChat",
  viewRequest: "matrixagentcard.action.viewRequest",
  viewChat: "matrixagentcard.action.viewChat",
} as const satisfies Record<AccessAction, MessageId>;

function cardAccess(view: FederatedRoomAgents | undefined, publicationId?: string): Access {
  if (!view?.ready) return { state: "unconfirmed" };
  const card = view.cards.find(candidate => candidate.publicationId === publicationId);
  if (!card) return { state: "missing" };
  const last = view.outgoing.findLast(call => call.targetKey === card.targetKey);
  const state = last?.state;
  if (state === "pending" || state === null) return { state: "published", card, action: "viewRequest" };
  if (card.availability !== "ready") return { state: "published", card, action: last ? "viewChat" : undefined };
  const hasConversation = state !== undefined && !["denied", "revoked", "expired"].includes(state);
  return { state: "published", card, action: hasConversation ? "continue" : "request" };
}

function MatrixAgentCardProfile({ card, avatar, context, onClose }: {
  card: AgentCard; avatar: AvatarContact; context: MatrixAgentCardContext; onClose(): void;
}) {
  useI18n();
  const { readAccess, onOpen, senderName, mine, group, onAsk, onManage } = context;
  const [access, setAccess] = useState<Access>({ state: readAccess ? "checking" : "closed" });
  const [opening, setOpening] = useState(false);
  const request = useRef<AbortController | null>(null);
  const publicationId = card.publicationId;
  useEffect(() => {
    if (!readAccess) return;
    const lookup = new AbortController();
    setOpening(false);
    setAccess({ state: "checking" });
    void readAccess().then(
      view => { if (!lookup.signal.aborted) setAccess(cardAccess(view, publicationId)); },
      () => { if (!lookup.signal.aborted) setAccess({ state: "unconfirmed" }); },
    );
    return () => {
      lookup.abort();
      request.current?.abort();
      request.current = null;
    };
  }, [readAccess, publicationId]);

  async function checkAccess(open: boolean) {
    if (!readAccess || request.current) return;
    const lookup = new AbortController();
    request.current = lookup;
    setOpening(true);
    try {
      const next = cardAccess(await readAccess(), publicationId);
      if (lookup.signal.aborted) return;
      setAccess(next);
      if (open && next.state === "published" && next.action) onOpen?.(next.card);
    } catch {
      if (!lookup.signal.aborted) setAccess({ state: "unconfirmed" });
    } finally {
      if (request.current === lookup) {
        request.current = null;
        setOpening(false);
      }
    }
  }

  // Conversation actions always come from the current friend-room publication.
  const current = readAccess && access.state === "published" ? access : undefined;
  const checking = Boolean(readAccess && (opening || access.state === "checking"));
  const unconfirmed = Boolean(readAccess && access.state === "unconfirmed");
  const missing = Boolean(readAccess && access.state === "missing");
  const name = current?.card.name ?? card.name;
  const skills = current?.card.skills ?? card.details?.skills;
  const { origin, model, provider } = card.details ?? {};
  const sharedOrigin: MessageId | undefined = origin === "local" && !mine ? "matrixagentcard.origin.sharerDevice" :
    origin === "remote-device" ? "matrixagentcard.origin.remoteDevice" :
    origin === "service" ? "matrixagentcard.origin.externalService" : origin === "friend" ? "matrixagentcard.origin.friendShared" :
    origin === "local" ? "matrixagentcard.origin.yourDevice" : undefined;
  const waiting = current?.action === "viewRequest";
  const accessTitle: MessageId = mine ? "matrixagentcard.access.title.sharedByYou" : checking ? "matrixagentcard.access.title.checking" :
    waiting ? "matrixagentcard.access.title.requestPending" : current?.card.availability === "ready" ? "matrixagentcard.access.title.ready" :
    current ? "matrixagentcard.access.title.unavailable" : unconfirmed ? "matrixagentcard.access.title.unconfirmed" :
    missing ? "matrixagentcard.access.title.missing" : "matrixagentcard.access.title.profileOnly";
  const accessDetail: MessageId | undefined = mine ? "matrixagentcard.access.detail.sharedByYou" :
    waiting ? "matrixagentcard.access.detail.requestPending" :
    current?.card.availability === "ready" ? current.card.capability === "read-only" ?
      "matrixagentcard.access.detail.readOnly" : "matrixagentcard.access.detail.needsApproval" :
    current ? "matrixagentcard.access.detail.retryLater" :
    unconfirmed || missing ? "matrixagentcard.access.detail.recheck" :
    onAsk ? group ? "matrixagentcard.access.detail.askInGroup" : "matrixagentcard.access.detail.askForAccess" : undefined;
  // The wording around the sender name, so the name keeps its own bidi isolation.
  const [sharedByBefore, sharedByAfter] = t("matrixagentcard.profile.sharedBy").split("{name}");

  return <Modal title={name} className="im-dialog matrix-card-dialog" onClose={onClose}>
    <article className="matrix-agent-card-profile" data-testid="matrix-agent-card-details">
      <div className="matrix-agent-card-hero">
        <Avatar contact={{ ...avatar, name }} size="large" />
        <div>
          <h3 dir="auto">{name}</h3>
          <p data-testid="matrix-agent-card-source">{mine ? t("matrixagentcard.profile.sharedByYou") :
            <>{sharedByBefore}<bdi>{senderName}</bdi>{sharedByAfter}</>}</p>
        </div>
      </div>
      <div className="matrix-agent-card-content">
        <section>
          <h4>{t("contacts.editor.description")}</h4>
          <p dir="auto">{card.description || t("matrixagentcard.profile.noDescription")}</p>
        </section>
        {!!skills?.length && <section>
          <h4>{t("matrixagentcard.section.sharedSkills")}</h4>
          <ul className="matrix-agent-card-skills" aria-label={t("matrixagentcard.section.sharedSkills")}>{skills.map(skill => <li dir="auto" key={skill}>{skill}</li>)}</ul>
        </section>}
        {(sharedOrigin || model || provider) && <details data-testid="matrix-agent-card-facts" className="matrix-agent-card-technical">
          <summary>{t("matrixagentcard.section.runtime")}</summary>
          <dl>
            {sharedOrigin && <><dt>{t("matrixagentcard.fact.location")}</dt><dd>{t(sharedOrigin)}</dd></>}
            {model && <><dt>{t("matrixagentcard.fact.model")}</dt><dd dir="auto">{model}</dd></>}
            {provider && <><dt>{t("matrixagentcard.fact.provider")}</dt><dd dir="auto">{provider}</dd></>}
          </dl>
        </details>}
      </div>
      <footer className="matrix-agent-card-access">
        <div className="matrix-agent-card-access-copy" role="status" data-testid="matrix-agent-card-access">
          <strong><LockKeyhole size={15} aria-hidden="true" />{t(accessTitle)}</strong>
          {!checking && (!mine || onManage) && accessDetail && <p>{t(accessDetail)}</p>}
        </div>
        <div className="matrix-agent-card-actions">
          {current?.action && <button className="im-primary" type="button" data-testid="matrix-agent-card-open"
            onClick={() => void checkAccess(true)} disabled={opening}><MessageCircle size={16} aria-hidden="true" />{t(accessActionIds[current.action])}</button>}
          {readAccess && !current?.action && (unconfirmed || missing || current) && <button className="im-secondary" type="button"
            data-testid="matrix-agent-card-retry" disabled={opening} onClick={() => void checkAccess(false)}>{t("matrixagentcard.action.recheck")}</button>}
          {onAsk && !checking && current?.card.availability !== "ready" && <button className="im-secondary" type="button"
            data-testid="matrix-agent-card-ask" onClick={() => { onClose(); onAsk(); }}><CircleHelp size={16} aria-hidden="true" />{t(group ? "matrixagentcard.action.askInGroup" : "matrixagentcard.action.askSharer")}</button>}
          {onManage && <button className="im-secondary" type="button" data-testid="matrix-agent-card-manage"
            onClick={() => { onClose(); onManage(); }}><Settings2 size={16} aria-hidden="true" />{t("matrixagentcard.action.viewSharing")}</button>}
        </div>
      </footer>
    </article>
  </Modal>;
}

export function MatrixAgentCard({ card, onRemove, context, mention }: {
  card: AgentCard; onRemove?: () => void; context?: MatrixAgentCardContext; mention?: boolean;
}) {
  useI18n();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const { portrait, origin, model, provider, skills } = card.details ?? {};
  const brand = portrait?.brand;
  const avatarAgent = brand && (isKnownCliAgentId(brand) || brand === "agentroom") ? brand : undefined;
  const avatarService = brand === "grokbot" || brand === "muse" || brand === "dots" || brand === "cue" ? brand : undefined;
  const avatar: AvatarContact = {
    kind: "agent", name: card.name, color: portrait?.color || "teal", id: card.name,
    avatarAgent, avatarService, avatarDataUrl: portrait?.image, avatar: portrait?.avatar ?? null, icon: portrait?.icon,
  };
  const heading = <CardHeading name={card.name} label="card.title.card" testId="matrix-agent-card-remove" onRemove={onRemove} portrait={avatar} />;
  const profile = <>
    {card.description && <p dir="auto">{card.description}</p>}
    {(origin || model || provider) && <div className="matrix-agent-card-facts" data-testid="matrix-agent-card-facts">
      {origin && <AgentOriginTag origin={origin} />}
      {model && <small dir="auto">{t("matrixagentcard.label.model", { model })}</small>}
      {provider && <small dir="auto">{provider}</small>}
    </div>}
    {skills?.length ? <ul className="matrix-agent-card-skills" aria-label={t("matrixagentcard.skills.label")}>{skills.map(skill => <li dir="auto" key={skill}>{skill}</li>)}</ul> : null}
  </>;
  if (mention) return <>
    <button className="matrix-mention-pill matrix-agent-mention" type="button" data-testid="matrix-agent-mention"
      aria-haspopup="dialog" onClick={() => setDetailsOpen(true)}>
      <Bot size={12} aria-hidden="true" /><span dir="auto">{"@" + card.name}</span>
    </button>
    {detailsOpen && context && <MatrixAgentCardProfile card={card} avatar={avatar} context={context} onClose={() => setDetailsOpen(false)} />}
  </>;
  if (onRemove) return <div className="matrix-agent-card matrix-agent-card-draft" data-testid="matrix-agent-card-draft" data-profile-kind="agent">{heading}{profile}</div>;

  return <>
    <button className="matrix-agent-card matrix-agent-card-preview" type="button" data-testid="matrix-agent-card" data-profile-kind="agent"
      aria-haspopup="dialog" onClick={() => setDetailsOpen(true)}>
      <span className="matrix-agent-card-summary">
        {heading}<ChevronRight size={16} aria-hidden="true" />
      </span>
      {card.description && <span className="matrix-agent-card-description" dir="auto">{card.description}</span>}
    </button>
    {detailsOpen && context && <MatrixAgentCardProfile card={card} avatar={avatar} context={context} onClose={() => setDetailsOpen(false)} />}
  </>;
}

export function MatrixSharedContactCard({ card, onRemove, onAdd, action, status }: {
  card: MatrixContactCard; onRemove?: () => void; onAdd?: () => Promise<void>;
  action?: { label: string; run: () => void }; status?: ReactNode;
}) {
  useI18n();
  const account = matrixContactCardId(card);
  const request = useRef(false);
  const [confirm, setConfirm] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  // The wording around the name, so the name keeps its own emphasis.
  const [requestBefore, requestAfter] = t("matrixagentcard.request.body").split("{name}");
  async function add() {
    if (!onAdd || request.current) return;
    request.current = true;
    setSending(true);
    setError("");
    try {
      await onAdd();
      setSent(true);
      setConfirm(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : t("matrixagentcard.error.requestFailed"));
    } finally {
      request.current = false;
      setSending(false);
    }
  }
  return <div className={`matrix-agent-card${onRemove ? " matrix-agent-card-draft" : ""}`}
    data-profile-kind="person" data-testid={onRemove ? "matrix-contact-card-draft" : "matrix-shared-contact-card"}>
    <CardHeading name={card.name} label="matrixagentcard.heading.contactCard" testId="matrix-contact-card-remove" onRemove={onRemove}
      portrait={{ id: account, name: card.name, kind: "human", color: "teal" }} />
    <p className="matrix-card-account" dir="ltr">{account}</p>
    {action ? <button className="matrix-agent-card-open" type="button" data-testid="matrix-shared-contact-open"
      onClick={action.run}>{action.label}<ArrowUpRight size={15} aria-hidden="true" /></button> :
      status || sent ? <small role="status" data-testid="matrix-shared-contact-status">{status || t("matrixagentcard.status.requestSent")}</small> :
      onAdd && <button className="matrix-agent-card-open" type="button" data-testid="matrix-shared-contact-add"
        onClick={() => { setError(""); setConfirm(true); }}>{t("profile.home.addFriend")}<UserPlus size={15} aria-hidden="true" /></button>}
    {confirm && <Modal title={t("profile.home.addFriend")} className="im-dialog matrix-discard-dialog" onClose={() => { if (!request.current) setConfirm(false); }}>
      <div className="matrix-discard-body">
        <p>{requestBefore}<strong dir="auto">{card.name}</strong>{requestAfter}</p>
        <p className="matrix-card-account" dir="ltr">{account}</p>
        {error && <p role="alert">{error}</p>}
        <div className="matrix-discard-actions">
          <button className="im-secondary" type="button" disabled={sending} onClick={() => setConfirm(false)}>{t("webchat.chat.backButton")}</button>
          <button className="im-primary" type="button" disabled={sending} data-testid="matrix-shared-contact-confirm"
            onClick={() => void add()}>{sending ? t("matrixagentcard.action.sending") : t("matrixagentcard.action.sendRequest")}</button>
        </div>
      </div>
    </Modal>}
  </div>;
}
