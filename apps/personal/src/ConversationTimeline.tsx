import { Clock3, FileText, Reply, SmilePlus } from "lucide-react";
import { ChatBubble, continuesMessage, CopyMessageButton, MessageAvatar, ownMessagePortrait } from "./ChatMessage";
import { Avatar, type AvatarContact } from "./ContactAvatar";
import { runLabel, runRecovery } from "./ConversationDetails";
import { conversationRows } from "./conversation-rows";
import { RichText } from "./Markdown";
import { DecisionView } from "./ConversationPanels";
import { approvalContact, approvalSender } from "./approval-identity";
import type { Approval, Attachment, Contact, Decision, Message, NoteStatistics, Run, Thread } from "./types";
import type { PersonalServiceId } from "./desktop-contract";

const date = (value: string) => new Date(value).toLocaleDateString("zh-CN", { month: "long", day: "numeric" });
const runningStatuses = ["running", "verifying"];
const pendingStatuses = ["queued", ...runningStatuses];
const attentionStatuses = ["blocked", "failed", "unknown", "cancelled"];

function queuedRunLabel(run: Run, runs: Run[]) {
  const waitingOn = (run.groupTask?.prerequisiteRunIds || []).map(id => runs.find(item => item.id === id)).filter(item => item?.status !== "completed");
  if (!waitingOn.length) return "已保存，等待助手处理";
  const names = waitingOn.map(item => item?.contactSnapshot?.name).filter(Boolean);
  return names.length === waitingOn.length ? `等待 ${names.join("、")} 完成` : "等待前序任务完成";
}

function NoteStatisticsCard({ stats }: { stats: NoteStatistics }) {
  return <section className="im-note-statistics" data-testid="im-note-statistics" aria-label="Tormie 笔记统计">
    <div className="im-note-statistics-count"><strong>{stats.count.toLocaleString("zh-CN")}</strong><span>条有效笔记</span></div>
    <div className="im-note-statistics-meta">
      <time dateTime={stats.asOf}>截至 {new Date(stats.asOf).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" })}</time>
      <a href={stats.citation.url} target="_blank" rel="noopener noreferrer" data-testid="im-note-statistics-source">{stats.citation.label}</a>
    </div>
    <small className="im-note-statistics-provenance">数据由连接的 Agent 提供 · AgentRoom 仅校验格式和链接</small>
  </section>;
}

export function ConversationTimeline({ thread, contacts, serviceAvatars, serviceImages = {}, limit, onMore, onReply, onContact, onSource, onRun, onReaction, onError, busy, onDecide, originalAction, onOpenChat, viewerId = "self", ownerControls = true, onOpenGroup }: {
  viewerId?: string; ownerControls?: boolean; onOpenGroup?: (threadId: string) => void;
  thread: Thread; contacts: Contact[]; serviceAvatars: Record<string, PersonalServiceId>; serviceImages?: Record<string, string>; limit: number; onMore: () => void; onReply: (message: Message) => void;
  onContact?: (id: string) => void; onSource: (source: Attachment) => void;
  onRun: (run: Run, action: string) => void; onReaction: (message: Message, emoji: string, active: boolean) => void; onError: (error: string) => void; busy: string;
  onDecide?: (decision: Decision, choice: string) => void;
  onOpenChat?: (threadId: string) => void;
  originalAction?: (decision: Decision) => (() => void) | undefined;
}) {
  const contactsById = new Map(contacts.map(contact => [contact.id, contact]));
  const directPeer = thread.kind === "direct" ? thread.memberIds?.find(id => id !== viewerId) : undefined;
  const senderId = (message?: Message, run?: Run) => {
    if (!message || message.role === "system" || message.groupCard) return undefined;
    return message.contactId ?? message.contactSnapshot?.id ?? run?.contactId ?? (message.role === "user" ? viewerId : directPeer);
  };
  const allRows = conversationRows(thread).filter(row => !(thread.kind === "group" && row.type === "reply" && !row.run.groupTask && !row.messages.length && !row.run.progress?.text && !row.run.remoteReconnecting && pendingStatuses.includes(row.run.status))), rows = allRows.slice(-limit * 2);
  const recovery = (run: Run) => run.mode === "connection" && !run.externalTaskId && contacts.some(contact => contact.binding?.type === "connection" && contact.binding.connectionId === run.connectionId && contact.availability !== "ready")
    ? { action: "connection", label: "检查连接" } : runRecovery(run);
  const originalAvatar = (run: Run | undefined) => {
    const original = contacts.find(contact => contact.binding?.type === "connection" && contact.binding.connectionId === run?.connectionId);
    return { avatarService: (run?.connectionId && serviceAvatars[run.connectionId]) || original?.avatarService,
      avatarDataUrl: (run?.connectionId && serviceImages[run.connectionId]) || original?.avatarDataUrl };
  };
  const runState = (run: Run, hasMessage: boolean) => {
    if (run.status === "completed" && (!run.groupTask || hasMessage)) return null;
    const contact = run.contactSnapshot || contactsById.get(run.contactId ?? directPeer ?? "");
    const running = runningStatuses.includes(run.status);
    const activeStatus = run.groupTask ? run.cancelPending || run.remoteReconnecting || run.requiresReconciliation || run.stopUnconfirmed : running && run.remoteReconnecting;
    const text = activeStatus ? runLabel(run)
      : run.status === "queued" ? queuedRunLabel(run, thread.runs)
      : run.status === "running" && run.mode === "connection" && run.deliveryState === "sending" ? "正在发送到远端"
      : run.status === "running" && run.mode === "connection" && run.deliveryState === "delivered" ? "远端已接收，等待回复"
      : running ? run.progress?.phase === "thinking" ? "正在思考" : run.progress?.text ? "正在回复" : run.status === "verifying" ? "正在保存回复" : "正在准备回复"
      : run.status === "completed" ? "已完成" : runLabel(run);
    const label = [thread.kind === "group" && (contact?.name || (run.groupTask && "助手")), run.groupTask && run.groupTask.total > 1 && `第 ${run.groupTask.step} 步`, text].filter(Boolean).join(" · ");
    const active = pendingStatuses.includes(run.status) || run.status === "needs_input";
    const managedACP = thread.kind === "direct" && run.executionSnapshot?.runtime?.protocol === "acp" && Boolean(run.contextDispatch);
    const canStop = (run.groupTask || managedACP) && active && !run.cancelPending && !run.stopUnconfirmed;
    const action = !ownerControls ? null
      : canStop ? { action: "cancel", label: "停止" }
      : !active && (run.requiresReconciliation || (run.status !== "cancelled" && attentionStatuses.includes(run.status))) ? recovery(run) : null;
    return <div className={`im-reply-state ${run.status === "queued" ? "queued" : ""} ${attentionStatuses.includes(run.status) ? "attention" : ""}`} data-testid="im-run-status" data-run-id={run.id}>
      {!hasMessage && !run.progress?.text && <MessageAvatar
        contact={contact ? { ...contact, avatar: contact.avatar ?? null, ...originalAvatar(run) } : { name: "助手", kind: "agent", color: "teal" }} />}
      <div role="status" aria-live="polite"><span className="im-reply-label">{running && <span className="im-typing-dots" aria-hidden="true"><i /><i /><i /></span>}{label}</span>{run.error && <p>{run.error}</p>}</div>
      {action && <button className="im-text-button" disabled={busy === run.id} aria-label={action.action === "cancel" ? `停止${contact?.name || "助手"}的任务` : undefined} data-testid={run.groupTask ? `im-group-task-${action.action}` : managedACP && action.action === "cancel" ? "im-acp-stop" : "im-run-recovery"} onClick={() => onRun(run, action.action)}>{action.label}</button>}
    </div>;
  };
  const request = (decision: Decision) => {
    const run = thread.runs.find(item => item.id === decision.runId);
    const approval = { ...decision, contact: (decision as Approval).contact || run?.contactSnapshot || null } as Approval;
    const person = approvalContact(approval, contacts), sender = approvalSender(approval, person);
    return <div className="im-inline-decision" key={decision.id} data-testid="im-inline-decision"><div className="im-inline-decision-source"><Avatar contact={person} size="small" /><span>{sender.name === "发送者待核对" ? decision.identity?.label || sender.name : sender.name}</span></div><DecisionView decision={decision} busy={busy === decision.id || !onDecide} onDecide={choice => onDecide?.(decision, choice)} onOpenOriginal={originalAction?.(decision)} onOpenChat={onOpenChat} /></div>;
  };
  const bubble = (message: Message, previous?: Message, run?: Run, preview = false) => {
    if (message.groupCard) return <button className="group-chat-card" data-testid={`group-card-${message.groupCard.threadId}`} onClick={() => onOpenGroup?.(message.groupCard!.threadId)}><strong>{message.groupCard.title}</strong><span>{message.groupCard.state === "draft" ? "邀请等你确认" : message.groupCard.state === "published" ? "公开范围已确认" : "伙伴已在群里"}</span><small>打开群聊</small></button>;
    if (message.role === "system") return <div className="im-schedule-event" data-testid="im-schedule-event"><Clock3 size={13} /><RichText text={message.text} /></div>;
    const id = senderId(message, run);
    const incoming = id ? id !== viewerId : message.role !== "user";
    const current = id ? contactsById.get(id) : undefined;
    const snapshot = message.contactSnapshot;
    const sender = snapshot ? { ...snapshot, avatar: snapshot.avatar ?? null, ...(run?.connectionId ? originalAvatar(run) : {}) } : current;
    const portrait: AvatarContact = sender ? { ...sender, id } : incoming
      ? { id, name: message.role === "assistant" ? "助手" : "朋友", kind: message.role === "assistant" ? "agent" : "human", color: "teal", ...originalAvatar(run) }
      : ownMessagePortrait;
    const continuation = continuesMessage(senderId(previous), id, Date.parse(previous?.createdAt ?? ""), Date.parse(message.createdAt));
    const reply = message.replyTo ? thread.messages.find(item => item.id === message.replyTo) : null;
    const group = thread.kind === "group";
    const incomplete = preview && !["running", "verifying"].includes(run?.status || "");
    return <ChatBubble incoming={incoming} label={incoming ? `${portrait.name}的回复` : "你的消息"}
      testId={preview ? "im-streaming-message" : "im-message"} contactId={message.contactId} messageId={message.id} group={group} streaming={preview}
      continuation={continuation} avatar={!continuation && <MessageAvatar contact={portrait}
        onOpen={current && incoming && onContact ? () => onContact(current.id) : undefined} />} actions={!preview && <div className="im-message-actions" data-testid="im-message-actions"><button className="im-icon" aria-label="回复这条消息" data-testid="im-reply-message" onClick={() => onReply(message)}><Reply size={15} /></button><CopyMessageButton text={message.text} onError={onError} /><details className="im-reaction-picker"><summary className="im-icon" aria-label="回应这条消息" data-testid={`im-react-${message.id}`}><SmilePlus size={15} /></summary><div aria-label="选择回应表情">{["👍", "❤️", "😂", "🎉", "🤔", "👀", "✅"].map(emoji => <button type="button" key={emoji} data-testid={`im-react-choice-${message.id}-${emoji}`} aria-label={`回应 ${emoji}`} disabled={busy === message.id} onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); onReaction(message, emoji, !(message.reactions || []).some(reaction => reaction.contactId === viewerId && reaction.emoji === emoji)); }}>{emoji}</button>)}</div></details></div>}>
        {group && !continuation && <div className="group-message-sender">{incoming ? portrait.name : "你"}<span>{sender?.kind === "agent" || message.role === "assistant" ? "AI" : message.contactId === "self" ? "主人" : "朋友"}</span></div>}
        {reply && <div className="im-reply-quote"><span>{reply.contactId === viewerId ? "你" : reply.contactSnapshot?.name || contacts.find(c => c.id === reply.contactId)?.name || "朋友"}</span>{reply.text.slice(0, 120)}</div>}
        {message.noteStatistics
          ? <NoteStatisticsCard stats={message.noteStatistics} />
          : <RichText text={message.text} onSource={sourceId => { const found = thread.messages.flatMap(item => item.attachments || []).find(source => source.id === sourceId); if (found) onSource(found); else onError("找不到这处引用的原始资料"); }} />}
        {message.roomieObservation && <details data-testid="roomie-advice-sources"><summary className="im-field-hint">主动建议 · 采样于 {new Date(message.roomieObservation.sampledAt).toLocaleString("zh-CN")}</summary>{message.roomieObservation.sources.map((source, index) => source.environment ? <p className="im-field-hint" key={index}>本机环境与配置 · {new Date(source.sampledAt).toLocaleString("zh-CN")}</p> : <button className="im-attachment" data-testid="roomie-advice-source" key={index} disabled={!onOpenChat} onClick={() => source.roomId && onOpenChat?.(source.roomId)}>{source.roomName || "来源群聊"} · {source.messageId?.slice(-8)}</button>)}</details>}
        {message.attachments?.map((source, i) => <button className="im-attachment" key={source.id || i} onClick={() => onSource(source)}><FileText size={17} />{source.name}</button>)}
        {message.skippedContacts?.map(contact => <p className="im-field-hint" key={contact.id}>{contact.name} 未参与回复：{contact.reason}</p>)}
        {Boolean(message.reactions?.length) && <div className="im-reactions" data-testid={`im-reactions-${message.id}`} aria-label="消息回应">{[...new Set(message.reactions?.map(reaction => reaction.emoji))].map(emoji => {
          const actors = message.reactions!.filter(reaction => reaction.emoji === emoji), mine = actors.some(reaction => reaction.contactId === viewerId);
          const names = actors.map(reaction => reaction.contactId === viewerId ? "你" : reaction.contactSnapshot?.name || contacts.find(contact => contact.id === reaction.contactId)?.name || "助手").join("、");
          return <button type="button" key={emoji} aria-pressed={mine} aria-label={`${names} 回应 ${emoji}`} title={names} data-testid={`im-reaction-${message.id}-${emoji}`} disabled={busy === message.id} onClick={() => onReaction(message, emoji, !mine)}><span>{emoji}</span>{actors.length > 1 && <small>{actors.length}</small>}</button>;
        })}</div>}
        {(incomplete || message.deliveryState === "local_only") && <p className="im-message-notice" role="status">{incomplete ? "未完成的回复" : "仅保存在本机"}</p>}
    </ChatBubble>;
  };
  return <>
    {allRows.length > rows.length && <button className="im-load-more" data-testid="im-load-more" onClick={onMore}>查看更早的消息</button>}
    {rows.map((row, i) => {
      const at = row.type === "message" ? row.message.createdAt : row.run.createdAt;
      const previous = rows[i - 1]; const previousAt = previous?.type === "message" ? previous.message.createdAt : previous?.run.createdAt;
      const startsDay = !previousAt || date(at) !== date(previousAt);
      const priorMessage = startsDay || !previous ? undefined : previous.type === "message" ? previous.message : previous.messages.at(-1);
      return <div key={row.id} className="im-message-group" data-testid={row.type === "reply" ? `im-response-${row.id}` : undefined}>
        {startsDay && <div className="im-date"><span>{date(at)}</span></div>}
        {row.type === "message" ? bubble(row.message, priorMessage) : <>
          {row.messages.map((message, index) => <div key={message.id}>{bubble(message, index ? row.messages[index - 1] : priorMessage, row.run)}</div>)}
          {thread.decisions.filter(decision => decision.runId === row.run.id).map(request)}
          {Boolean(row.run.acpPermissionsDenied) && <p className="im-message-notice" role="status" data-testid="im-acp-permission-denied">已拒绝助手的额外权限请求（{row.run.acpPermissionsDenied} 次）</p>}
          {!row.messages.length && (row.run.mode !== "connection" || runningStatuses.includes(row.run.status)) && row.run.progress?.text && bubble({ id: `preview-${row.run.id}`, text: row.run.progress.text, role: "assistant", createdAt: row.run.startedAt || row.run.createdAt, contactId: row.run.contactId, contactSnapshot: row.run.contactSnapshot }, priorMessage, row.run, true)}
          {runState(row.run, Boolean(row.messages.length))}
        </>}
      </div>;
    })}
    {thread.decisions.filter(decision => !decision.runId || !thread.runs.some(run => run.id === decision.runId)).map(request)}
  </>;
}
