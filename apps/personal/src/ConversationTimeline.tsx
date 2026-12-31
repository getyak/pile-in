import { useChatPlans, planName, triggerName } from "./PlanUI";
import { MessageTools } from "./MessageTools";
import { DshActivity } from "./NativeAgent";
import { groupMediaCards, MessageMedia, standaloneEmoji } from "./MessageMedia";
import { readChatMedia } from "./ChatAttachmentContent";
import { ReplyAction, ReplyQuote } from "./MessageReply";
import { GroupJoin } from "./GroupJoin";
import { MessageActions } from "./MessageActions";
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Clock3, FileText, NotebookPen, Reply, Send } from "lucide-react";
import { ChatWebLink } from "./ChatWebLink";
import { ChatBubble, CopyMessageButton } from "./ChatMessage";
import { ChatPinButton } from "./ChatPins";
import { AgentActivity } from "./ConversationMessageStatus";
import { localWorkspaceRunActivity, type AgentExecutionState } from "./conversation-status";
import { MessageReactionChips, MessageReactionPicker } from "./MessageReactions";
import { Avatar, friendPersonPortrait, type AvatarContact } from "./ContactAvatar";
import { agentPair, connectionAvatar, messageSender, pairTitle } from "./AgentDirect";
import { canContinueCodexChat, runLabel, runRecovery } from "./ConversationDetails";
import { conversationRows, type ConversationRow, type PendingConversationMessage } from "./conversation-rows";
import { CreationTimelineCard } from "./CreationCard";
import { OwnerPermissionReview, OwnerWorkReview } from "./ArtifactOwnerReview";
import { canDraftToFriend } from "./friend-draft-handoff";
import { RichText } from "./Markdown";
import { DecisionView } from "./ConversationPanels";
import { TaskCard } from "./TaskCard";
import { supplementState } from "./append-options";
import type { TaskCardDelivery } from "./task-card";
import { approvalContact, approvalSender, isUnknownSender } from "./approval-identity";
import { activeLocale, dateTimeFormat, numberFormat, t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import type { Approval, Artifact, Attachment, Contact, Decision, Message, NoteStatistics, Run, Thread } from "./types";
import type { PersonalServiceId } from "./desktop-contract";
import { isActiveRunStatus, isProcessingRunStatus } from "../server/run-phase.mjs";

const date = (value: string) => dateTimeFormat(activeLocale(), { month: "long", day: "numeric" }).format(new Date(value));
const attentionStatuses = ["blocked", "failed", "unknown", "cancelled"];
const tormieNoteDraftPrefix = "/tormie create\n";

function queuedRunLabel(run: Run, runs: Run[]) {
  const waitingOn = (run.groupTask?.prerequisiteRunIds || []).map(id => runs.find(item => item.id === id)).filter(item => item?.status !== "completed");
  if (!waitingOn.length) return t("timeline.queued.saved");
  const names = waitingOn.map(item => item?.contactSnapshot?.name).filter(Boolean);
  return names.length === waitingOn.length ? t("timeline.queued.waitingFor", { names: names.join("、") }) : t("timeline.queued.waitingPrerequisite");
}

function groupStageLabel(run: Run, runs: readonly Run[]) {
  if (!run.groupTask || run.groupTask.total <= 1) return;
  const stages = new Map<number, number>();
  for (const peer of runs) {
    if (peer.messageId !== run.messageId || !peer.groupTask) continue;
    const prerequisites = peer.groupTask.prerequisiteRunIds.length;
    stages.set(prerequisites, (stages.get(prerequisites) ?? 0) + 1);
  }
  const depth = run.groupTask.prerequisiteRunIds.length;
  const number = [...stages.keys()].sort((a, b) => a - b).indexOf(depth) + 1;
  const simultaneous = (stages.get(depth) ?? 0) > 1;
  return `${t("timeline.stage.label", { number })}${simultaneous ? t("timeline.stage.parallel") : depth ? t("timeline.stage.continues") : ""}`;
}

function NoteStatisticsCard({ stats }: { stats: NoteStatistics }) {
  useI18n();
  return <section className="im-note-statistics" data-testid="im-note-statistics" aria-label={t("timeline.notes.label")}>
    <div className="im-note-statistics-count"><strong>{numberFormat(activeLocale()).format(stats.count)}</strong><span>{t("timeline.notes.count")}</span></div>
    <div className="im-note-statistics-meta">
      <time dateTime={stats.asOf}>{t("timeline.notes.asOf", { time: dateTimeFormat(activeLocale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(stats.asOf)) })}</time>
      <a href={stats.citation.url} target="_blank" rel="noopener noreferrer" data-testid="im-note-statistics-source">{stats.citation.label}</a>
    </div>
    <small className="im-note-statistics-provenance">{t("timeline.notes.provenance")}</small>
  </section>;
}

function visiblyWriting(run: Run) {
  return run.status === "running" && run.progress?.phase === "writing" && Boolean(run.progress.text) &&
    !run.cancelPending && !run.remoteReconnecting && !run.requiresReconciliation && !run.stopUnconfirmed && !run.error;
}

function TypingDots() {
  return <span className="im-typing-dots" aria-hidden="true"><i /><i /><i /></span>;
}

export function ConversationTimeline({ planDrafts, onChatTools, directTitles, thread, directoryRecovery, directoryFailureIds, contacts, serviceAvatars, serviceImages = {}, limit, onMore, onReply, onContact, onSource, onOpenAttachment, onReadArtifact, onRun, onReaction, onError, busy, onDecide, originalAction, onOpenChat, onEditTaskTeam, viewerId = "self", ownerControls = true, onOpenGroup, onDraftToFriend, onTormieDraft, onReadTaskDelivery, onHandOffTaskDelivery, onPin, pinBusy, jumpRequest, orderedRows, pending, pendingContent, creation, preserveWindow, continueWithResult }: {
  planDrafts?: readonly import("./agent-control-types").AgentControl[];
  directTitles?: ReadonlyMap<string, string>;
  directoryRecovery?: { runId: string; content: ReactNode }; directoryFailureIds?: string[];
  onChatTools?: () => void; viewerId?: string; ownerControls?: boolean; onOpenGroup?: (threadId: string) => void;
  thread: Thread; contacts: Contact[]; serviceAvatars: Record<string, PersonalServiceId>; serviceImages?: Record<string, string>; limit: number; onMore: (minimum?: number) => void; onReply: (message: Message) => void;
  onContact: (id: string, planId?: string) => void; onSource: (source: Attachment) => void; onReadArtifact?: (artifact: Artifact) => void;
  onOpenAttachment?: (source: Attachment, messageId: string, index: number) => void;
  onRun: (run: Run, action: string) => void; onReaction: (message: Message, emoji: string, active: boolean) => void; onError: (error: string) => void; busy: string;
  onPin?: (messageId: string, pinned: boolean) => void;
  pinBusy?: boolean;
  jumpRequest?: { id: string; threadId: string; timeline: HTMLElement };
  orderedRows?: ConversationRow[];
  preserveWindow?: boolean;
  pending?: PendingConversationMessage;
  pendingContent?: ReactNode;
  creation?: { refresh: () => Promise<unknown>; open: (artifactId: string, revisionId: string) => void };
  onDecide?: (decision: Decision, choice: string) => void;
  onOpenChat?: (threadId: string) => void;
  onEditTaskTeam?: (decision: Decision) => void;
  onDraftToFriend?: (text: string) => void;
  onTormieDraft?: (text: string) => void;
  onReadTaskDelivery?: (delivery: TaskCardDelivery) => void;
  onHandOffTaskDelivery?: (delivery: TaskCardDelivery) => void;
  originalAction?: (decision: Decision) => (() => void) | undefined;
  continueWithResult?: (run: Run) => { action: () => void; label: string } | undefined;
}) {
  useI18n();
  const planCards = useChatPlans(thread, ownerControls && viewerId === "self", planDrafts);
  // Automatically granted calls keep their receipt in Approvals and chat details.
  const allRows = useMemo(() => (orderedRows ?? conversationRows(thread, pending)).filter(row =>
    row.type !== "decision" || !row.decision.webPermission || !row.decision.decision?.basis?.startsWith("web_")),
  [orderedRows, thread, pending]);
  const windowStart = useRef<{ threadId: string; key: string } | undefined>(undefined);
  const nominalStart = Math.max(0, allRows.length - Math.max(1, limit) * 2);
  const retained = preserveWindow && windowStart.current?.threadId === thread.id
    ? allRows.findIndex(row => row.key === windowStart.current!.key) : -1;
  const firstIndex = retained >= 0 ? Math.min(nominalStart, retained) : nominalStart;
  const rows = allRows.slice(firstIndex);
  const firstKey = rows[0]?.key;
  useLayoutEffect(() => { windowStart.current = firstKey ? { threadId: thread.id, key: firstKey } : undefined; }, [thread.id, firstKey]);
  const pendingJump = useRef<{ id: string; threadId: string; timeline: HTMLElement } | null>(null);
  const prependAnchor = useRef<{ top: number; row: HTMLElement; timeline: HTMLElement } | null>(null);
  const [review, setReview] = useState<{ threadId: string; kind: "work" | "permission"; id: string }>();
  const currentReview = review?.threadId === thread.id ? review : undefined;
  const messagesById = useMemo(() => new Map(thread.messages.map(message => [message.id, message])), [thread.messages]);
  useLayoutEffect(() => {
    const anchor = prependAnchor.current;
    if (!anchor) return;
    prependAnchor.current = null;
    if (anchor.timeline.contains(anchor.row)) anchor.timeline.scrollTop += anchor.row.getBoundingClientRect().top - anchor.top;
  }, [limit, thread.id]);
  function loadOlder(timeline: HTMLElement | null) {
    if (timeline) {
      const viewport = timeline.getBoundingClientRect();
      const row = Array.from(timeline.querySelectorAll<HTMLElement>("[data-timeline-key]"))
        .find(item => item.getBoundingClientRect().bottom > viewport.top);
      if (row) {
        const content = row.querySelector<HTMLElement>("[data-message-id], [data-notification-work-id], [data-decision-id]") || row;
        prependAnchor.current = { row: content, timeline, top: content.getBoundingClientRect().top };
      }
    }
    onMore();
  }
  const locate = (timeline: HTMLElement, id: string) => {
    const node = timeline.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`) ||
      timeline.querySelector<HTMLElement>(`[data-decision-id="${CSS.escape(id)}"]`) ||
      timeline.querySelector<HTMLElement>(`[data-timeline-key="${CSS.escape(`message:${id}`)}"]`);
    if (!node) return false;
    const disclosure = node.closest("details");
    if (disclosure) disclosure.open = true;
    node.tabIndex = -1;
    node.dataset.replyFocus = "";
    node.addEventListener("blur", () => delete node.dataset.replyFocus, { once: true });
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "center" });
    return true;
  };
  useLayoutEffect(() => {
    const jump = pendingJump.current;
    if (!jump) return;
    pendingJump.current = null;
    if (jump.threadId === thread.id && !locate(jump.timeline, jump.id)) onError(t("timeline.locate.failed"));
  }, [limit, onError, thread.id]);

  function jumpTo(timeline: HTMLElement | null, id: string) {
    if (!timeline || locate(timeline, id)) return;
    const index = allRows.findIndex(row => (row.type === "message" && row.message.id === id) || (row.type === "decision" && row.decision.id === id));
    if (index === -1) { onError(t("timeline.locate.failed")); return; }
    pendingJump.current = { id, threadId: thread.id, timeline };
    onMore(Math.ceil((allRows.length - index) / 2));
  }

  useLayoutEffect(() => {
    if (jumpRequest?.threadId === thread.id) jumpTo(jumpRequest.timeline, jumpRequest.id);
  }, [jumpRequest, thread.id]);

  const knownAgentIds = new Set(contacts.filter(contact => contact.kind === "agent").map(contact => contact.id));
  const groupHasAgents = thread.kind === "group" && thread.memberIds?.some(id => knownAgentIds.has(id));
  const dispatchedMessageIds = new Set(thread.runs.map(run => run.messageId));
  const workspaceAgent = ownerControls && viewerId === "self" && thread.kind === "direct"
    ? contacts.find(contact => contact.kind === "agent" && thread.memberIds?.includes(contact.id)) : undefined;
  const workspaceMessages = new Set(thread.messages.filter(message => workspaceAgent && message.role === "user" &&
    message.contactId === "self" && message.ownedWorkspaceExecution).map(message => message.id));
  const workspaceRuns = new Map<string, string>();
  for (const run of thread.runs) {
    if (workspaceMessages.has(run.messageId)) workspaceRuns.set(run.messageId, run.id);
  }
  // A group member may react or stay silent. Until it has public text,
  // summarize activity once at the question, without creating empty bubbles.
  const participants = new Map<string, Run[]>();
  if (thread.kind === "group") for (const run of thread.runs) {
    if (run.groupTask || run.collaboration || run.progress?.text || run.recheckingReply || run.remoteReconnecting ||
        run.cancelPending || run.requiresReconciliation || run.stopUnconfirmed ||
        !(isProcessingRunStatus(run.status) || run.status === "queued")) continue;
    const peers = participants.get(run.messageId) ?? [];
    peers.push(run);
    participants.set(run.messageId, peers);
  }
  const groupActivity = (id: string) => {
    const peers = participants.get(id);
    if (!peers?.length) return null;
    const labels = peers.map(run => {
      const name = run.contactSnapshot?.name || contacts.find(c => c.id === run.contactId)?.name || t("timeline.run.assistant");
      const phase = run.status === "queued" ? t("runs.activity.waitingAgent.label")
        : run.status === "verifying" ? t("timeline.run.savingReply")
        : run.progress?.phase === "thinking" ? t("timeline.run.thinking") : t("contacts.presence.working");
      return `${name} · ${phase}`;
    });
    return <div className="im-group-activity" data-testid="im-group-activity" role="status">
      {peers.some(run => isProcessingRunStatus(run.status)) && <TypingDots />}
      <span title={labels.join("  /  ")}>{labels.slice(0, 3).join("  /  ")}{labels.length > 3 && `  +${labels.length - 3}`}</span>
    </div>;
  };
  const workspaceLoginCommand = workspaceAgent?.binding?.type === "local" && workspaceAgent.binding.localAgentId === "claude"
    ? "claude auth login" : undefined;
  const workspaceWaiting = (message: Message): AgentExecutionState | undefined => {
    if (!workspaceAgent || !workspaceMessages.has(message.id) || dispatchedMessageIds.has(message.id)) return;
    if (message.ownedWorkspaceExecution === "failed") return "failed";
    return workspaceAgent.availability === "login_required" ? "waiting-login" : "waiting-agent";
  };
  const recovery = (run: Run) => run.mode === "connection" && !run.externalTaskId && contacts.some(contact => contact.binding?.type === "connection" && contact.binding.connectionId === run.connectionId && contact.availability !== "ready")
    ? { action: "connection", label: t("timeline.recovery.checkConnection") } : runRecovery(run);
  const originalAvatar = (run: Run | undefined) => connectionAvatar(run?.connectionId, contacts, serviceAvatars, serviceImages);
  const directoryFailures = useMemo(() => new Set(directoryFailureIds), [directoryFailureIds]);
  const lastAttempt = useMemo(() => directoryFailures.size
    ? new Map(thread.runs.map(run => [run.messageId, run.id])) : undefined, [thread.runs, directoryFailures]);
  const runState = (run: Run, hasMessage: boolean) => {
    if (run.status === "completed" && (!run.groupTask || hasMessage)) return null;
    if (ownerControls && viewerId === "self" && thread.kind === "direct" && run.status === "blocked") {
      if (directoryRecovery?.runId === run.id) return <div data-testid="im-run-status" data-run-id={run.id}>
        {directoryRecovery.content}
      </div>;
      if (directoryFailures.has(run.id)) {
        if (lastAttempt?.get(run.messageId) !== run.id) return null;
        return <p className="im-message-notice" data-testid="im-directory-history">{t("workdirs.recovery.history")}</p>;
      }
    }
    const contact = run.contactSnapshot || (run.groupTask ? contacts.find(item => item.id === run.contactId) : undefined);
    const running = isProcessingRunStatus(run.status);
    const activeStatus = run.cancelPending || run.remoteReconnecting || run.requiresReconciliation || run.stopUnconfirmed;
    const text = activeStatus ? runLabel(run)
      : run.status === "queued" ? queuedRunLabel(run, thread.runs)
      : run.status === "running" && run.mode === "connection" && (run.deliveryState === "sending" || run.deliveryState === "delivered") ? t("timeline.run.waitingReply")
      : run.status === "verifying" ? t("timeline.run.savingReply")
      : running ? run.progress?.phase === "thinking" ? t("timeline.run.thinking") : run.progress?.text || run.progress?.phase === "writing" ? t("timeline.run.replying") : t("timeline.run.preparingReply")
      : run.status === "completed" ? t("timeline.run.completed") : runLabel(run);
    const label = [thread.kind === "group" && (contact?.name || (run.groupTask && t("timeline.run.assistant"))), groupStageLabel(run, thread.runs), text].filter(Boolean).join(" · ");
    const active = isActiveRunStatus(run.status);
    if (visiblyWriting(run)) {
      return <span className="sr-only" role="status" data-testid="im-run-status" data-run-id={run.id}>{label}</span>;
    }
    const noteReview = ownerControls && viewerId === "self" && thread.kind === "direct" &&
      run.status === "blocked" && run.remoteStatus === "input-required" && run.tormieNoteReview;
    const canDismissNote = ownerControls && viewerId === "self" && thread.kind === "direct" &&
      run.tormieNoteAction && run.externalTaskId && run.requiresReconciliation && !active;
    const canContinue = ownerControls && viewerId === "self" && canContinueCodexChat(thread, run);
    const action = !ownerControls ? null
      : !active && (run.requiresReconciliation || (run.status !== "cancelled" && attentionStatuses.includes(run.status))) ? recovery(run) : null;
    if (workspaceAgent && workspaceRuns.has(run.messageId) && !noteReview && !canDismissNote && !canContinue) {
      if (workspaceRuns.get(run.messageId) !== run.id) return null;
      const state = localWorkspaceRunActivity(run);
      const safeAction = state === "needs-check" && action?.action === "retry"
        ? { label: t("timeline.run.viewRecords"), action: "details" } : action;
      return state && <div className="im-workspace-run-activity" data-testid="im-run-status" data-run-id={run.id}>
        <AgentActivity state={state} agentName={workspaceAgent.name} runDetail={run.error} testId="im-workspace-agent-activity"
          action={safeAction ? {
            label: safeAction.action === "retry" ? t("timeline.run.rerun") : safeAction.label,
            testId: "im-run-recovery",
            disabled: busy === run.id,
            onClick: () => onRun(run, safeAction.action),
          } : undefined} />
      </div>;
    }
    return <div className={`im-reply-state ${canDismissNote || canContinue ? "im-reply-state-with-actions" : ""} ${running && !activeStatus ? "in-progress" : ""} ${run.status === "queued" ? "queued" : ""} ${attentionStatuses.includes(run.status) ? "attention" : ""}`} data-testid="im-run-status" data-run-id={run.id}>
      {thread.kind === "group" && !hasMessage && !run.progress?.text && <Avatar contact={contact ? { ...contact, avatar: contact.avatar ?? null, ...originalAvatar(run) } : undefined} size="small" />}
      <div role="status" aria-live="polite"><span className="im-reply-label">{running && !activeStatus && <TypingDots />}{label}</span>{run.error && <p>{run.error}</p>}</div>
      {noteReview && <a className="im-text-button im-note-action-link" href={noteReview.url} target="_blank"
        rel="noopener noreferrer" data-testid="im-tormie-note-review">{t("timeline.run.reviewInTormie")}</a>}
      {action && <button type="button" className="im-text-button" disabled={busy === run.id} data-testid={run.groupTask ? `im-group-task-${action.action}` : "im-run-recovery"} onClick={() => onRun(run, action.action)}>{action.label}</button>}
      {canContinue && <button type="button" className="im-text-button" disabled={busy === run.id} data-testid="im-codex-continue-chat"
        title={t("timeline.run.continueTitle")} onClick={() => onRun(run, "continue-chat")}>{t("timeline.run.continueChat")}</button>}
      {canDismissNote && <button type="button" className="im-text-button" disabled={busy === run.id} data-testid="im-tormie-note-dismiss"
        title={t("timeline.run.endWaitTitle")} onClick={() => onRun(run, "cancel")}>{t("timeline.run.endWait")}</button>}
    </div>;
  };
  const runStatus = (run: Run, hasMessage: boolean) => <>
    {Boolean(run.acpPermissionsDenied) && <p className="im-message-notice" role="status" data-testid="im-acp-permission-denied">{t("timeline.run.acpDenied", { count: run.acpPermissionsDenied ?? 0 })}</p>}
    {runState(run, hasMessage)}
  </>;
  // Only a temporary task team renders a card, so only its decision may hide the matching completion receipt.
  const cardTeamIds = new Set(thread.decisions.filter(decision => decision.taskTeamDraft).map(decision => decision.result?.threadId).filter((id): id is string => Boolean(id)));
  const pair = agentPair(thread);
  const request = (decision: Decision) => {
    const run = thread.runs.find(item => item.id === decision.runId);
    const approval = { ...decision, contact: (decision as Approval).contact || run?.contactSnapshot || null } as Approval;
    const person = approvalContact(approval, contacts), sender = approvalSender(approval, person);
    const card = <div className="im-inline-decision" key={decision.id} data-testid="im-inline-decision" data-decision-id={decision.id}>{ownerControls && decision.taskTeamDraft && <TaskCard decision={decision} contacts={contacts} refreshToken={thread.updatedAt} onOpenTask={onOpenGroup} onReadDelivery={onReadTaskDelivery} onHandOffDelivery={onHandOffTaskDelivery} />}<div className="im-inline-decision-source"><Avatar contact={person} size="small" /><span>{isUnknownSender(sender.name) ? decision.identity?.label || sender.name : sender.name}</span></div><DecisionView decision={decision} busy={busy === decision.id || !onDecide} onDecide={choice => onDecide?.(decision, choice)} onOpenOriginal={originalAction?.(decision)} onOpenChat={onOpenChat} onEditTaskTeam={onEditTaskTeam ? () => onEditTaskTeam(decision) : undefined} /></div>;
    const result = decision.kind === "chat_action" && decision.result;
    if (!result || !result.messageId || !(result.directTo || directTitles?.has(result.threadId) || (pair && result.threadId === thread.id))) return card;
    return <details key={decision.id} className="im-agent-review" data-testid="im-agent-dm-review">
      <summary>{t("timeline.agentDM.details")} · {pair && result.threadId === thread.id ? pairTitle(pair, contacts) : directTitles?.get(result.threadId) ?? result.title}</summary>
      {card}
    </details>;
  };
  const resultArtifacts = onReadArtifact ? new Map(thread.artifacts.map(artifact => [artifact.id, artifact])) : undefined;
  const bubble = (message: Message, run?: Run, preview = false, sourceMessageId?: string) => {
    const receipt = message.chatActionReceipt;
    if (ownerControls && viewerId === "self" && receipt?.messageId && (receipt.directTo || directTitles?.has(receipt.threadId) || (pair && receipt.threadId === thread.id))) {
      if (receipt.threadId === thread.id) return null;
      return <div className="im-agent-receipt" data-testid="im-agent-dm-receipt">
        <span>{t("timeline.agentDM.saved", { title: directTitles?.get(receipt.threadId) ?? receipt.title })}</span>
        {onOpenChat && <button className="im-text-button" type="button" onClick={() => onOpenChat(receipt.threadId)}
          data-testid="im-agent-dm-open">{t("timeline.agentDM.open")}</button>}
      </div>;
    }
    if (message.taskTeamReceipt) return <TaskCard receipt={message.taskTeamReceipt} contacts={contacts} refreshToken={thread.updatedAt}
      onOpenTask={onOpenGroup} onReadDelivery={onReadTaskDelivery} onHandOffDelivery={onHandOffTaskDelivery} />;
    if (message.groupCard) return <button type="button" className="group-chat-card" data-testid={`group-card-${message.groupCard.threadId}`} onClick={() => onOpenGroup?.(message.groupCard!.threadId)}><strong>{message.groupCard.title}</strong><span>{message.groupCard.state === "draft" ? t("timeline.groupCard.pending") : message.groupCard.state === "published" ? t("timeline.groupCard.published") : t("timeline.groupCard.joined")}</span><small>{t("timeline.groupCard.open")}</small></button>;
    if (message.role === "system") return <div className="im-schedule-event" data-testid="im-schedule-event"><Clock3 size={13} /><RichText text={message.text} /></div>;
    const current = contacts.find(contact => contact.id === message.contactId);
    const portrait = messageSender(message, current);
    const sender = portrait && run?.connectionId ? { ...portrait, ...originalAvatar(run) } : portrait;
    const replyId = message.replyTo || sourceMessageId;
    const reply = replyId ? messagesById.get(replyId) : undefined;
    const incoming = message.contactId ? message.contactId !== viewerId : message.role !== "user", group = thread.kind === "group";
    // Relayed human messages can also occupy a reply slot.
    const author = incoming ? sender?.kind ?? (message.role === "assistant" ? "agent" : "human") : "user";
    const incomplete = preview && !isProcessingRunStatus(run?.status);
    const noDispatch = groupHasAgents && !incoming && message.role === "user" && !dispatchedMessageIds.has(message.id);
    const stage = group && run ? groupStageLabel(run, thread.runs) : undefined;
    const reactions = message.reactions ?? [];
    const selected = (emoji: string) => reactions.some(reaction => reaction.contactId === viewerId && reaction.emoji === emoji);
    const chooseReaction = (emoji: string, active: boolean) => onReaction(message, emoji, active);
    const taskResult = !thread.kind || run?.groupTask || run?.mode === "local";
    // Only a settled outcome of that run, saved in this chat, can be handed back to the Agent that asked for it.
    // The native parent consumes the approved result in the same turn. Keep
    // its full evidence accessible without asking the owner to send it again.
    const automaticResult = !preview && run?.mode === "connection" && run.status === "completed" &&
      run.localAgentId === "dsh" && message.runId === run.id && thread.runs.some(parent =>
        parent.mode === "codex" && parent.localAgentId === "dsh" && parent.contactId === run.contactId &&
        parent.messageId === run.messageId && (isProcessingRunStatus(parent.status) || parent.status === "completed"));
    const resultName = automaticResult ? (run.remoteReceipt as { toolName?: unknown } | undefined)?.toolName : null;
    const continueAction = !preview && !automaticResult && run && message.runId === run.id ? continueWithResult?.(run) : undefined;
    const artifact = !preview && taskResult && message.artifactId ? resultArtifacts?.get(message.artifactId) : undefined;
    const attachments = message.attachments ?? [];
    const fileCards = groupMediaCards(attachments.map((source, i) =>
      <MessageMedia key={source.media?.id ?? source.id ?? i} testId="im-message-attachment"
        file={{ name: source.name, bytes: source.media?.size ?? source.size ?? new TextEncoder().encode(source.text).length, mime: source.media?.mime }}
        load={signal => readChatMedia(source.media!, signal)}
        open={() => onOpenAttachment ? onOpenAttachment(source, message.id, i) : onSource(source)} />), attachments);
    if (artifact && onReadArtifact) fileCards.push(<button type="button" className="im-attachment" key={artifact.id} data-testid="im-message-artifact"
      onClick={() => onReadArtifact(artifact)}><FileText size={18} aria-hidden="true" /><strong dir="auto">{artifact.title}.md</strong></button>);
    const fileOnly = !message.text.trim() && fileCards.length > 0;
    const writing = preview && run && visiblyWriting(run);
    const body = !preview && !fileCards.length && !reply && standaloneEmoji(message.text) ? <span className="chat-emoji">{message.text}</span> : <RichText text={message.text} disableLinks={preview} onSource={sourceId => {
      const found = thread.messages.flatMap(item => item.attachments || []).find(source => source.id === sourceId);
      if (found) onSource(found);
      else onError(t("timeline.source.notFound"));
    }} />;
    return <><ChatBubble incoming={incoming} label={incoming ? t("timeline.bubble.replyOf", { name: sender?.name || t("timeline.run.assistant") }) : t("timeline.bubble.yourMessage")}
      author={automaticResult ? "tool" : author} className={writing ? "im-writing" : ""}
      testId={preview ? "im-streaming-message" : "im-message"} contactId={message.contactId} messageId={message.id} group={group} streaming={preview}
      byline={group && incoming && <div className="group-message-sender">
        {sender?.id ? <button type="button" className="group-message-sender-contact" data-testid="group-message-sender-contact"
          onClick={() => onContact(sender.id)}>{sender.name || t("timeline.sender.friend")}</button>
          : sender?.name || t("timeline.sender.friend")}
        <span>{author === "agent" ? "Agent" : message.contactId === "self" ? t("timeline.sender.owner") : t("timeline.sender.friend")}</span>
        {writing && <TypingDots />}</div>}
      avatar={group && (!incoming ? <span className="im-self-avatar" data-testid="im-self-avatar">
        <Avatar contact={contacts.find(person => person.id === viewerId) ?? sender ?? { id: viewerId, kind: "human", name: t("nav.me"), color: "teal" }} size="small" />
      </span> : <button type="button" className="im-message-avatar" aria-label={t("timeline.bubble.viewSender", { name: sender?.name || t("timeline.run.assistant") })} title={sender?.name || t("timeline.run.assistant")} data-testid="im-message-avatar" disabled={!sender} onClick={() => sender && onContact(sender.id)}><Avatar contact={sender ? { ...sender, id: message.contactId || sender.id } : undefined} size="small" /></button>)}
      actions={!preview && <MessageTools>
        <ReplyAction onReply={() => onReply(message)} />
        <MessageReactionPicker scope="im" messageId={message.id} disabled={busy === message.id}
          selected={selected} onSelect={emoji => chooseReaction(emoji, !selected(emoji))} />
        <CopyMessageButton messageId={message.id} text={message.text} onError={onError} />
        {onPin && <ChatPinButton pinned={thread.pinnedMessageIds?.includes(message.id) ?? false}
          disabled={pinBusy} onClick={() => onPin(message.id, !thread.pinnedMessageIds?.includes(message.id))} />}
        {onDraftToFriend && ownerControls && viewerId === "self" && canDraftToFriend(thread, message, run) &&
          <button type="button" className="im-icon" aria-label={t("timeline.action.draftToFriend")} title={t("timeline.action.draftToFriend")}
            data-testid="im-draft-to-friend" onClick={() => onDraftToFriend(message.text)}><Send size={15} /></button>}
        {onTormieDraft && message.text.trim() && message.text.length <= 30_000 - tormieNoteDraftPrefix.length && !/^\/tormie(?=\s|$)/.test(message.text) && !message.tormieNoteSaved &&
          <button type="button" className="im-icon" aria-label={t("timeline.action.saveToTormie")} title={t("timeline.action.saveToTormie")}
            data-testid="im-draft-tormie-note" onClick={() => onTormieDraft(tormieNoteDraftPrefix + message.text)}><NotebookPen size={15} /></button>}
      </MessageTools>}
      reactions={!preview && <MessageReactionChips scope="im" messageId={message.id} disabled={busy === message.id}
        actors={reactions.map(reaction => ({ emoji: reaction.emoji, own: reaction.contactId === viewerId,
          name: reaction.contactSnapshot?.name || contacts.find(contact => contact.id === reaction.contactId)?.name || t("timeline.run.assistant") }))}
        onSelect={chooseReaction} />}>
        {stage && <p className="im-field-hint group-task-stage" data-testid="im-group-task-stage">{stage}</p>}
        {replyId && (reply ? <ReplyQuote target={{ id: reply.id, name: reply.contactId === viewerId ? t("timeline.sender.you") : reply.contactSnapshot?.name || contacts.find(c => c.id === reply.contactId)?.name || t("timeline.sender.friend"), text: reply.text.trim() || reply.attachments?.map(file => file.name).join(", ") || "" }} jump={jumpTo} /> : <div className="im-reply-quote" data-testid="im-reply-quote-unavailable">{t("timeline.reply.unavailable")}</div>)}
        {incoming && !preview && ownerControls && viewerId === "self" && run?.localAgentId === "dsh" && run.mode !== "connection" && <DshActivity run={run} decisions={thread.decisions} onChatTools={onChatTools}/>}
        {incoming && !preview && ownerControls && viewerId === "self" && thread.kind === "direct" && run?.agentSchedule && run.contactId &&
          <button className="plan-source" type="button" data-testid="im-plan-source" onClick={() => onContact(run.contactId!, run.agentSchedule?.planId ?? "default")}>
            <Clock3 size={13} /><span>{planName(run.agentSchedule.goal)}</span> · {triggerName(run.agentSchedule.trigger)}
            {run.status === "completed" && <> · {t("timeline.run.completed")}</>}
          </button>}
        {message.noteStatistics
          ? <NoteStatisticsCard stats={message.noteStatistics} />
          : fileOnly ? fileCards[0] : preview ? body : automaticResult ? (
            <details className="dsh-evidence" data-testid="dsh-evidence">
              <summary>{t("catalog.dshEvidence")}{typeof resultName === "string" && <code dir="auto">{resultName}</code>}</summary>
              <ChatWebLink text={message.text}>{body}</ChatWebLink>
            </details>
          ) : <ChatWebLink text={message.text}>{body}</ChatWebLink>}
        {message.tormieNoteSaved && ownerControls && viewerId === "self" && thread.kind === "direct" &&
          <div className="im-note-statistics-meta" data-testid="im-tormie-note-saved">
            <a href={message.tormieNoteSaved.url} target="_blank" rel="noopener noreferrer" data-testid="im-tormie-note-open">{t("timeline.tormie.openVersion", { version: message.tormieNoteSaved.recordVersion })}</a>
          </div>}
        {message.roomieObservation && <details data-testid="roomie-advice-sources"><summary className="im-field-hint">{t("timeline.roomie.proactive", { time: dateTimeFormat(activeLocale(), { dateStyle: "short", timeStyle: "medium" }).format(new Date(message.roomieObservation.sampledAt)) })}</summary>{message.roomieObservation.sources.map((source, index) => source.environment ? <p className="im-field-hint" key={index}>{t("timeline.roomie.environment", { time: dateTimeFormat(activeLocale(), { dateStyle: "short", timeStyle: "medium" }).format(new Date(source.sampledAt)) })}</p> : <button type="button" className="im-attachment" data-testid="roomie-advice-source" key={index} disabled={!onOpenChat} onClick={() => source.roomId && onOpenChat?.(source.roomId)}>{source.roomName || t("timeline.roomie.sourceRoom")} · {source.messageId?.slice(-8)}</button>)}</details>}
        {message.skippedContacts?.map(contact => <p className="im-field-hint" key={contact.id}>{t("timeline.skipped", { name: contact.name, reason: contact.reason })}</p>)}
        {continueAction && <p className="im-field-hint"><button type="button" className="im-text-button" data-testid="im-continue-with-result"
          onClick={continueAction.action}>{continueAction.label}</button></p>}
        {(incomplete || message.deliveryState === "local_only" || noDispatch) && <p className="im-message-notice" role="status">
          {incomplete ? t("timeline.notice.incomplete") : noDispatch
            ? message.deliveryState === "local_only" ? t("timeline.notice.savedNotDispatched") : t("timeline.notice.notDispatched")
            : t("timeline.notice.localOnly")}
        </p>}
    </ChatBubble>
      {fileCards.slice(fileOnly ? 1 : 0).map(file => <ChatBubble key={file.key} incoming={incoming} label={incoming ? t("timeline.bubble.fileOf", { name: sender?.name || t("timeline.run.assistant") }) : t("timeline.bubble.yourFile")}
        testId="im-file-message" author={author} group={group} avatar={group && <span className="im-file-avatar-space" aria-hidden="true" />}>
        {file}
      </ChatBubble>)}
    </>;
  };
  const sourceLink = (row: ConversationRow) => row.sourceMessageId && <button type="button"
    className="im-text-button im-timeline-source" data-testid="im-timeline-source"
    onClick={event => jumpTo(event.currentTarget.closest<HTMLElement>(".im-timeline"), row.sourceMessageId!)}>
    <Reply size={13} aria-hidden="true" />{t("timeline.source.viewOriginal")}
  </button>;
  const renderRow = (row: ConversationRow, latestQuestion?: string) => {
    switch (row.type) {
      case "message": {
        if (row.message.taskTeamReceipt && (!ownerControls || cardTeamIds.has(row.message.taskTeamReceipt.threadId))) return null;
        const waiting = workspaceWaiting(row.message);
        const steering = row.message.steering;
        const parent = steering && thread.runs.find(candidate => candidate.id === steering.runId);
        const state = steering?.state === "sending" && parent?.status !== "running" ? "unknown"
          : steering?.state === "accepted" && parent?.status === "completed" ? undefined : steering?.state;
        const origin = !row.message.replyTo && row.sourceMessageId !== latestQuestion ? row.sourceMessageId : undefined;
        return <>
          {bubble(row.message, row.run, false, origin)}
          {groupActivity(row.message.id)}
          {state && <p role="status" className="im-append-state im-steering" data-testid="im-steering" data-state={state}>
            {state === "accepted" ? t("timeline.steer.accepted") : state === "sending" ? t("timeline.steer.sending") : t("timeline.steer.unknown")}
          </p>}
          {(() => { const applied = row.message.role === "user" ? supplementState(thread, row.message) : null;
            return applied ? <p className="im-append-state" data-testid="im-message-append-state" data-state={applied.state}>{applied.label}</p> : null; })()}
          {waiting && workspaceAgent && <AgentActivity state={waiting} agentName={workspaceAgent.name}
            loginCommand={workspaceLoginCommand} testId="im-workspace-agent-activity" />}
          {planCards(row.message.id, onContact)}
          {row.lastInRun && row.run && runStatus(row.run, true)}
        </>;
      }
      case "reply": {
        const { run } = row;
        const preview = run.mode !== "connection" || isProcessingRunStatus(run.status) ? run.progress?.text : undefined;
        return <>
          {preview && (run.progress?.bubbles || [preview]).map((text, index) =>
            <Fragment key={index}>{bubble({ id: `preview-${run.id}-${index}`, text, role: "assistant",
              createdAt: row.at || run.createdAt, contactId: run.contactId, contactSnapshot: run.contactSnapshot }, run, true, index === 0 && row.sourceMessageId !== latestQuestion ? row.sourceMessageId : undefined)}</Fragment>)}
          {runStatus(run, false)}
        </>;
      }
      case "pending":
        return pendingContent;
      case "decision":
        return <>{sourceLink(row)}{request(row.decision)}</>;
      default:
        return creation && ownerControls && <>{sourceLink(row)}
          <CreationTimelineCard row={row} group={thread.kind === "group"} contacts={contacts}
            refresh={creation.refresh} onOpen={creation.open} onError={onError}
            onReview={target => setReview({ ...target, threadId: thread.id })} />
        </>;
    }
  };
  const joinNotice = (item: NonNullable<Thread["joins"]>[number]) => {
    const contact = contacts.find(candidate => candidate.id === (item.contactId ?? item.id)) ??
      contacts.find(candidate => candidate.id !== "self" && candidate.name === item.name);
    return <GroupJoin key={item.id} name={item.name} time={item.createdAt}
      avatar={contact ? contact as unknown as AvatarContact : friendPersonPortrait(item.contactId ?? item.id, item.name)}
      onOpen={contact && contact.id !== viewerId ? () => onContact(contact.id) : undefined} />;
  };
  let latestQuestion = allRows.slice(0, firstIndex).findLast(row => row.type === "message" && row.message.role === "user")?.id;
  return <MessageActions scope={thread.id} rows={ownerControls && viewerId === "self"
    ? thread.messages.filter(message => message.role !== "system" && !message.taskTeamReceipt && !message.groupCard) : []}>
    {firstIndex > 0 && <button type="button" className="im-load-more" data-testid="im-load-more"
      onClick={event => loadOlder(event.currentTarget.closest<HTMLElement>(".im-timeline"))}>{t("timeline.loadMore")}</button>}
    {!firstIndex && thread.joins?.filter(item => !item.afterId).map(item => joinNotice(item))}
    {rows.map((row, index) => {
      const previousAt = rows[index - 1]?.at;
      const showDate = row.at && (!previousAt || new Date(row.at).toDateString() !== new Date(previousAt).toDateString());
      const run = row.type === "reply" || (row.type === "message" && row.lastInRun) ? row.run : undefined;
      const content = renderRow(row, latestQuestion);
      if (row.type === "message" && row.message.role === "user") latestQuestion = row.message.id;
      if (content === null) return null;
      const next = rows[index + 1];
      const joined = row.type === "message" && row.run && next?.type === "message" && next.run?.id === row.run.id;
      return <div key={run ? `response:${run.id}` : row.key} className={joined ? "im-message-group im-joined" : "im-message-group"} data-timeline-key={row.key}
        data-testid={run ? `im-response-${run.id}` : undefined} data-notification-run-id={run?.id}>
        {showDate && <div className="im-date"><span>{date(row.at!)}</span></div>}
        {content}
        {row.type === "message" && thread.joins?.filter(item => item.afterId === row.message.id).map(item => joinNotice(item))}
      </div>;
    })}
    {creation && currentReview?.kind === "permission" && <OwnerPermissionReview key={currentReview.id} requestId={currentReview.id}
      contacts={contacts} onClose={() => setReview(undefined)} onChanged={creation.refresh} />}
    {creation && currentReview?.kind === "work" && <OwnerWorkReview key={currentReview.id} workId={currentReview.id}
      contacts={contacts} onClose={() => setReview(undefined)} onChanged={creation.refresh} />}
  </MessageActions>;
}
