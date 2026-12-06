import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Bot, ChevronRight, CircleHelp, LockKeyhole, MessageCircle, Settings2, UserPlus, X } from "lucide-react";
import { AgentOriginTag } from "./AgentOriginTag";
import { Avatar, type AvatarContact } from "./ContactAvatar";
import { Modal } from "./ConversationPanels";
import type { FederatedRemoteAgentCard, FederatedRoomAgents } from "./federated-agent-contract";
import { matrixContactCardId, type MatrixAgentCard as AgentCard, type MatrixContactCard } from "./matrix-contract";

function CardHeading({ name, label, portrait, testId, onRemove }: {
  name: string; label?: string; portrait: AvatarContact; testId?: string; onRemove?: () => void;
}) {
  return <span className="matrix-agent-card-heading">
    <Avatar contact={portrait} size="small" />
    <span className="matrix-agent-card-name"><strong dir="auto">{name}</strong>{label && <small>{label}</small>}</span>
    {onRemove && <button className="im-icon" type="button" aria-label={`移除 ${name} 名片`}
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

type Access = { state: "checking" | "unconfirmed" | "missing" | "closed" } | {
  state: "published";
  card: FederatedRemoteAgentCard;
  action?: "申请对话" | "继续对话" | "查看申请" | "查看对话";
};

function cardAccess(view: FederatedRoomAgents | undefined, publicationId?: string): Access {
  if (!view?.ready) return { state: "unconfirmed" };
  const card = view.cards.find(candidate => candidate.publicationId === publicationId);
  if (!card) return { state: "missing" };
  const last = view.outgoing.findLast(call => call.targetKey === card.targetKey);
  const state = last?.state;
  if (state === "pending" || state === null) return { state: "published", card, action: "查看申请" };
  if (card.availability !== "ready") return { state: "published", card, action: last ? "查看对话" : undefined };
  const hasConversation = state !== undefined && !["denied", "revoked", "expired"].includes(state);
  return { state: "published", card, action: hasConversation ? "继续对话" : "申请对话" };
}

function MatrixAgentCardProfile({ card, avatar, context, onClose }: {
  card: AgentCard; avatar: AvatarContact; context: MatrixAgentCardContext; onClose(): void;
}) {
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
  const sharedOrigin = origin === "local" && !mine ? "分享者的设备" : origin === "remote-device" ? "远程设备" :
    origin === "service" ? "外部服务" : origin === "friend" ? "好友共享" : origin === "local" ? "你的设备" : undefined;
  const waiting = current?.action === "查看申请";
  const accessTitle = mine ? "你分享了这张名片" : checking ? "正在核对对话权限" :
    waiting ? "申请处理中" : current?.card.availability === "ready" ? "可与 Agent 对话" :
    current ? "Agent 当前不可用" : unconfirmed ? "暂时无法核对权限" : missing ? "暂未找到对话权限" : "当前仅分享了资料";
  const accessDetail = mine ? "在好友的 Agent 设置中查看共享范围。" :
    waiting ? "打开对话查看申请进度。" :
    current?.card.availability === "ready" ? current.card.capability === "read-only" ?
      "这个 Agent 只提供只读协作。首次发消息需要主人同意。" : "首次发消息需要主人同意。" :
    current ? "可以稍后再试，或问问分享者。" :
    unconfirmed || missing ? "可以重新核对，或问问分享者。" :
    onAsk ? group ? "你可以在群聊里问分享者如何使用。" : "你可以请分享者开放对话申请。" : undefined;

  return <Modal title={name} className="im-dialog matrix-card-dialog" onClose={onClose}>
    <article className="matrix-agent-card-profile" data-testid="matrix-agent-card-details">
      <div className="matrix-agent-card-hero">
        <Avatar contact={{ ...avatar, name }} size="large" />
        <div>
          <h3 dir="auto">{name}</h3>
          <p data-testid="matrix-agent-card-source">{mine ? "由你分享" : <>由 <bdi>{senderName}</bdi> 分享</>}</p>
        </div>
      </div>
      <div className="matrix-agent-card-content">
        <section>
          <h4>简介</h4>
          <p dir="auto">{card.description || "分享者没有附上用途介绍。"}</p>
        </section>
        {!!skills?.length && <section>
          <h4>已分享的技能</h4>
          <ul className="matrix-agent-card-skills" aria-label="已分享的技能">{skills.map(skill => <li dir="auto" key={skill}>{skill}</li>)}</ul>
        </section>}
        {(sharedOrigin || model || provider) && <details data-testid="matrix-agent-card-facts" className="matrix-agent-card-technical">
          <summary>运行信息</summary>
          <dl>
            {sharedOrigin && <><dt>运行位置</dt><dd>{sharedOrigin}</dd></>}
            {model && <><dt>配置模型</dt><dd dir="auto">{model}</dd></>}
            {provider && <><dt>服务提供方</dt><dd dir="auto">{provider}</dd></>}
          </dl>
        </details>}
      </div>
      <footer className="matrix-agent-card-access">
        <div className="matrix-agent-card-access-copy" role="status" data-testid="matrix-agent-card-access">
          <strong><LockKeyhole size={15} aria-hidden="true" />{accessTitle}</strong>
          {!checking && (!mine || onManage) && accessDetail && <p>{accessDetail}</p>}
        </div>
        <div className="matrix-agent-card-actions">
          {current?.action && <button className="im-primary" type="button" data-testid="matrix-agent-card-open"
            onClick={() => void checkAccess(true)} disabled={opening}><MessageCircle size={16} aria-hidden="true" />{current.action}</button>}
          {readAccess && !current?.action && (unconfirmed || missing || current) && <button className="im-secondary" type="button"
            data-testid="matrix-agent-card-retry" disabled={opening} onClick={() => void checkAccess(false)}>重新核对</button>}
          {onAsk && !checking && current?.card.availability !== "ready" && <button className="im-secondary" type="button"
            data-testid="matrix-agent-card-ask" onClick={() => { onClose(); onAsk(); }}><CircleHelp size={16} aria-hidden="true" />{group ? "在群里问分享者" : "向分享者询问"}</button>}
          {onManage && <button className="im-secondary" type="button" data-testid="matrix-agent-card-manage"
            onClick={() => { onClose(); onManage(); }}><Settings2 size={16} aria-hidden="true" />查看共享设置</button>}
        </div>
      </footer>
    </article>
  </Modal>;
}

export function MatrixAgentCard({ card, onRemove, context, mention }: {
  card: AgentCard; onRemove?: () => void; context?: MatrixAgentCardContext; mention?: boolean;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const { portrait, origin, model, provider, skills } = card.details ?? {};
  const brand = portrait?.brand;
  const avatarAgent = brand === "codex" || brand === "claude" || brand === "pi" || brand === "gemini" || brand === "opencode" || brand === "agentroom"
    ? brand : undefined;
  const avatarService = brand === "grokbot" || brand === "muse" || brand === "dots" || brand === "cue" ? brand : undefined;
  const avatar: AvatarContact = {
    kind: "agent", name: card.name, color: portrait?.color || "teal", id: card.name,
    avatarAgent, avatarService, avatarDataUrl: portrait?.image, avatar: portrait?.avatar ?? null, icon: portrait?.icon,
  };
  const heading = <CardHeading name={card.name} label="Agent 名片" testId="matrix-agent-card-remove" onRemove={onRemove} portrait={avatar} />;
  const profile = <>
    {card.description && <p dir="auto">{card.description}</p>}
    {(origin || model || provider) && <div className="matrix-agent-card-facts" data-testid="matrix-agent-card-facts">
      {origin && <AgentOriginTag origin={origin} />}
      {model && <small dir="auto">配置模型 {model}</small>}
      {provider && <small dir="auto">{provider}</small>}
    </div>}
    {skills?.length ? <ul className="matrix-agent-card-skills" aria-label="技能">{skills.map(skill => <li dir="auto" key={skill}>{skill}</li>)}</ul> : null}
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
  const account = matrixContactCardId(card);
  const request = useRef(false);
  const [confirm, setConfirm] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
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
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "好友申请发送失败");
    } finally {
      request.current = false;
      setSending(false);
    }
  }
  return <div className={`matrix-agent-card${onRemove ? " matrix-agent-card-draft" : ""}`}
    data-profile-kind="person" data-testid={onRemove ? "matrix-contact-card-draft" : "matrix-shared-contact-card"}>
    <CardHeading name={card.name} label="联系人名片" testId="matrix-contact-card-remove" onRemove={onRemove}
      portrait={{ id: account, name: card.name, kind: "human", color: "teal" }} />
    <p className="matrix-card-account" dir="ltr">{account}</p>
    {action ? <button className="matrix-agent-card-open" type="button" data-testid="matrix-shared-contact-open"
      onClick={action.run}>{action.label}<ArrowUpRight size={15} aria-hidden="true" /></button> :
      status || sent ? <small role="status" data-testid="matrix-shared-contact-status">{status || "好友申请已发送"}</small> :
      onAdd && <button className="matrix-agent-card-open" type="button" data-testid="matrix-shared-contact-add"
        onClick={() => { setError(""); setConfirm(true); }}>添加好友<UserPlus size={15} aria-hidden="true" /></button>}
    {confirm && <Modal title="添加好友" className="im-dialog matrix-discard-dialog" onClose={() => { if (!request.current) setConfirm(false); }}>
      <div className="matrix-discard-body">
        <p>向 <strong dir="auto">{card.name}</strong> 发送好友申请</p>
        <p className="matrix-card-account" dir="ltr">{account}</p>
        {error && <p role="alert">{error}</p>}
        <div className="matrix-discard-actions">
          <button className="im-secondary" type="button" disabled={sending} onClick={() => setConfirm(false)}>返回</button>
          <button className="im-primary" type="button" disabled={sending} data-testid="matrix-shared-contact-confirm"
            onClick={() => void add()}>{sending ? "正在发送…" : "发送申请"}</button>
        </div>
      </div>
    </Modal>}
  </div>;
}
