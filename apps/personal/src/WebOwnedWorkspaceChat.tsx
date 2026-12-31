import { GroupPeople } from "./GroupPeople";
import { GroupAudience } from "./GroupAudience";
import { useGroupMentions } from "./GroupMentions";
import { MessageTools } from "./MessageTools";
import { ChatHistory } from "./ChatHistory";
import { contactLinkMessage } from "./ContactLink";
import { quotedText, resolveMessages } from "./agent-quote";
import { jumpToQuote, ReplyAction, ReplyPreview, ReplyQuote, type ReplyTarget } from "./MessageReply";
import { MessageActions, ForwardDraft } from "./MessageActions";
import { CopyMessageButton } from "./ChatMessage";
import { AccountDraftConflict, useAccountConversationDraft } from "./account-conversation-draft";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { BotTemplate } from "./BotTemplate";
import { GUIDE_NAME } from "../server/guide-name.mjs";
import { ArrowLeft, BookOpen, Bot, Forward, RotateCcw, Undo2, Users, X } from "lucide-react";
import { RequestError } from "./api";
import { GroupSender, useGroupAuthors, type LocalGroup } from "./OwnedGroup";
import { Avatar, friendPersonPortrait, type SyncedAgentAppearance } from "./ContactAvatar";
import { SyncedAgentAvatar } from "./SyncedAgentAvatar";
import { readChatSend, saveChatSend } from "./chat-outbox";
import { clearOwnedWorkspaceRow, isRetriedWorkspaceEcho, ownedWorkspaceMessageConfirmsSend, queueOwnedWorkspaceSend, reconcileOwnedWorkspaceRow,
  requestOwnedWorkspaceCancel, retryOwnedWorkspaceSend } from "./owned-workspace-outbox";
import { useOwnedWorkspaceOutbox } from "./use-owned-workspace-outbox";
import { useFriendsAccount } from "./FriendsAccount";
import { useOwnedChatFiles, type LocalChatFiles } from "./OwnedChatFiles";
import { useComposerPaste } from "./composer-paste";
import { composerPasteNotice } from "./composer-emoji";
import { controlCharactersNotice, hasControlCharacters, stripControlCharacters } from "./composer-text";
import { ChatComposer } from "./ChatComposer";
import { AgentActivity } from "./ConversationMessageStatus";
import { ChatSendButton } from "./ChatMessage";
import { ComposerEmojiButton, submitComposerOnEnter } from "./ComposerEmojiButton";
import { RichText } from "./Markdown";
import { retryLocalScout, readOwnedHistory, openOwnedWorkspaceThread, readOwnedAgentSources, readOwnedWorkspaceSendReceipt, webSessionChanged, type OwnedWorkspaceThread } from "./web-agent-api";
import { WebConversationOptions } from "./WebConversationOptions";
import { useConversationPreferences } from "./conversation-preferences";
import { useConversationReading } from "./conversation-reading";
import { usePendingRefresh, useRetryFocus } from "./use-pending-action";
import { useVisibleAgentRead } from "./use-visible-agent-read";
import { clearDesktopOwnedSendReceipt, clearOwnedSendReceipt, ownedSendReceiptExpired, readDesktopOwnedSendReceipt,
  readOwnedSendReceipt, type OwnedSendReceipt } from "./owned-workspace-send-history";
import { desktopBridge } from "./native";
import { accountIdentity, clearAllLocalConversations, clearLocalConversation, readLocalConversation, saveLocalConversation } from "./local-first";
import type { useReceivedConversations } from "./use-received-conversations";
import { WebAgentExcerpt, type WebExcerptSource } from "./WebAgentExcerpt";
import { clearOwnedExcerptReceipt, readOwnedExcerptReceipt, writeOwnedExcerptReceipt,
  type OwnedExcerptReceipt } from "./owned-workspace-excerpt-receipts";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";

function failureReason(code?: string) {
  switch (code) {
    case "provider_rate": return t("localagents.check.rate");
    case "provider_quota": return t("localagents.check.quota");
    case "provider_limit": return t("localagents.check.limit");
    case "provider_authentication_failed": return t("localagents.check.credentials");
    case "authentication_required": return t("localagents.check.login");
    case "provider_unreachable": return t("localagents.check.network");
    case "timeout": return t("localagents.check.timeout");
    case "model_unavailable": return t("localagents.check.model");
    case "unsupported_cli_version": case "spawn_failed": return t("localagents.check.setup");
    case "model_mismatch": case "reply_missing": case "execution_failed": return t("localagents.check.failed");
  }
}

export type LocalChatControls = {
  files?: LocalChatFiles;
  group?: LocalGroup;
  welcome?: { text: string; card: ReactNode };
  openLocal: () => void;
  identity?: ReactNode;
  actions?: ReactNode;
  permissions?: ReactNode;
  pendingApprovals?: ReactNode;
  friendOperations?: (addDraft: (text: string) => void) => ReactNode;
  approvalHistory?: { count: number; renderDialog: (close: () => void) => ReactNode };
  pendingKey: string;
};

type PendingSend = { receipt: OwnedSendReceipt; text?: string; state: "checking" | "unknown"; expiredDuringLookup?: true };

const ownedSendScope = ({ actorCode, sourceId, agentId, threadId, clientId }: OwnedSendReceipt) =>
  JSON.stringify([actorCode, sourceId, agentId, threadId, clientId]);
const historyKey = (sourceId: string, agentId: string, threadId: string) => JSON.stringify([sourceId, agentId, threadId]);
const persistedHistoryKey = (sourceId: string, agentId: string, threadId: string) => "owned/" + historyKey(sourceId, agentId, threadId);
const workspaceHistoryLimit = 24;

export function WebOwnedWorkspaceChat({ onFeedback, deviceDraft, actorCode, sourceId, sourceName, agentId, initialThreadId, initialTitle, initialDirectory, accountKind, avatarMembers, roster, appearance, indexedVersion, desktopToolbar, localControls, returnToInbox, excerptTargets, onClose, onSessionChanged, onConversationReady }: {
  actorCode: string;
  sourceId: string;
  sourceName?: string;
  agentId: string;
  deviceDraft?: string;
  initialThreadId?: string;
  indexedVersion?: string;
  initialTitle?: string;
  initialDirectory?: string;
  accountKind?: import("./web-agent-api").OwnedThreadIndexEntry["accountKind"];
  avatarMembers?: string[];
  roster?: import("./web-agent-api").OwnedThreadIndexEntry["groupMembers"];
  appearance?: SyncedAgentAppearance | null;
  desktopToolbar?: ReactNode;
  localControls?: LocalChatControls;
  onFeedback?: () => void;
  returnToInbox?: boolean;
  excerptTargets?: ReturnType<typeof useReceivedConversations>;
  onClose: () => void;
  onSessionChanged: () => void;
  onConversationReady?: (key: string) => void;
}) {
  useI18n();
  const [catalogAppearance, setCatalogAppearance] = useState<SyncedAgentAppearance>();
  useEffect(() => {
    if (appearance !== undefined) return;
    const controller = new AbortController();
    void readOwnedAgentSources(actorCode, controller.signal).then(sources => {
      if (!controller.signal.aborted) {
        setCatalogAppearance(sources.find(source => source.id === sourceId)?.agents.find(agent => agent.id === agentId)?.appearance);
      }
    }).catch(() => {});
    return () => controller.abort();
  }, [actorCode, agentId, appearance, sourceId]);
  const portrait = appearance === undefined ? catalogAppearance : appearance;
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const retryFocus = useRetryFocus(composerInput);
  const [thread, setThread] = useState<OwnedWorkspaceThread>();
  const organization = useConversationPreferences(actorCode);
  const reading = useConversationReading(actorCode);
  const threadId = thread?.id ?? initialThreadId ?? (sourceId === "pile-in-account" ? "scout" : undefined);
  const directoryScope = JSON.stringify([actorCode, sourceId, agentId, threadId]);
  const [selection, setSelection] = useState<{ scope: string; key: string }>();
  const choices = thread?.directories ?? [];
  const directoryKey = selection?.scope === directoryScope ? selection.key :
    initialDirectory ? choices.find(item => item.tag === initialDirectory)?.key ?? "missing" : "";
  const directoryUnavailable = !!directoryKey && !choices.some(item => item.key === directoryKey);
  const draftSync = useAccountConversationDraft(actorCode, threadId ? `workspace/${sourceId}/${threadId}` : undefined);
  const { text: draft, edit: setDraft, clearSent } = draftSync;
  const desktop = Boolean(desktopBridge());
  const { state: account, ownedWorkspaceHistory, getSnapshot } = useFriendsAccount();
  const accountOrigin = account?.origin;
  const cacheIdentity = accountIdentity(account?.profile?.code === actorCode ? account : null);
  const cacheRef = useRef(cacheIdentity);
  cacheRef.current = cacheIdentity;
  const indexed = account?.ownedAgentThreads?.threads.find(entry =>
    entry.sourceId === sourceId && entry.agentId === agentId && entry.id === threadId);
  const historyVersion = indexed ? indexed.historyVersion : indexedVersion;
  const [readingOlder, setReadingOlder] = useState(false);
  const historyCache = account?.auth?.signedIn && account.profile?.code === actorCode ? ownedWorkspaceHistory : undefined;
  const cachedThread = initialThreadId === undefined ? undefined : historyCache?.get(historyKey(sourceId, agentId, initialThreadId));
  // Older servers page by import sequence. Sort the merged display only,
  // leaving the transport cursor and the original message IDs intact.
  const received = thread ?? cachedThread;
  const visibleThread: OwnedWorkspaceThread | undefined = received && { ...received, messages: received.messages.filter(message =>
    !isRetriedWorkspaceEcho(actorCode, accountOrigin, message)) };
  if (visibleThread && sourceId === "pile-in-account") {
    visibleThread.messages.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  }
  const [replyTarget, setReplyTarget] = useState<ReplyTarget>();
  const conversationKind = accountKind ?? indexed?.accountKind;
  const isGroup = conversationKind === "group";
  const groupMembers = (avatarMembers ?? indexed?.avatarMembers)?.map(code => friendPersonPortrait(code === actorCode ? "self" : code));
  const localGroup = localControls?.group;
  const memberDialog = useRef<HTMLDialogElement>(null);
  const members = isGroup && !localGroup && account?.profile?.code === actorCode ? indexed?.groupMembers ?? roster : undefined;
  const showMembers = () => memberDialog.current?.showModal();
  const memberAction = { id: "im-group-members", label: t("friends.group.details"), icon: <Users size={16} />, open: showMembers };
  const { self, authors } = useGroupAuthors(localGroup, isGroup ? visibleThread?.messages : undefined);
  const quotes = resolveMessages(visibleThread?.messages ?? []);
  const outbox = useOwnedWorkspaceOutbox(actorCode, accountOrigin);
  const outgoing = outbox.filter(row => row.sourceId === sourceId && row.agentId === agentId && row.threadId === threadId);
  const [pending, setPending] = useState<PendingSend | undefined>(() => {
    const scope = { actorCode, sourceId, agentId, threadId: initialThreadId };
    const saved = (desktop ? undefined : readOwnedSendReceipt(history.state, scope)) ?? readDesktopOwnedSendReceipt(scope);
    return saved ? { receipt: saved, text: readChatSend(ownedSendScope(saved))?.text, state: ownedSendReceiptExpired(saved) ? "unknown" : "checking" } : undefined;
  });
  const [sourceOffline, setSourceOffline] = useState(false);
  const [error, setError] = useState("");
  const [retryingRun, setRetryingRun] = useState<string>();
  const [retryError, setRetryError] = useState<{ runId: string; text: string }>();
  const retrying = useRef<string>(undefined);
  const [retry, setRetry] = useState(0);
  const { pending: retryingRead, refresh: retryRead, request: readRequest } = usePendingRefresh();
  const [historyOpen, setHistoryOpen] = useState(false);
  const approvalHistory = localControls?.approvalHistory;
  const [excerptDialog, setExcerptDialog] = useState<{ source: WebExcerptSource } | { recovery: OwnedExcerptReceipt }>();
  const [excerptAttempt, setExcerptAttempt] = useState(() => readOwnedExcerptReceipt(
    { actorCode, sourceId, agentId, threadId: initialThreadId }));
  const excerptAttemptRef = useRef(excerptAttempt);
  const pendingExcerptButton = useRef<HTMLButtonElement>(null);
  const threadRef = useRef<OwnedWorkspaceThread | undefined>(undefined);
  const lifecycle = useRef<AbortController | undefined>(undefined);
  const pendingRef = useRef(pending);
  const mutation = useRef(0);
  const timeline = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const readKey = thread ? `workspace/${sourceId}/${thread.id}` : undefined;
  const reply = thread?.messages.findLast(message => message.role === "assistant");
  const sequence = thread?.readSequence;
  useVisibleAgentRead(!excerptDialog && !(historyOpen && approvalHistory) && !error && reading.available(readKey) && reply && sequence !== undefined &&
    sequence > (reading.read(readKey)?.sequence ?? 0) ? { id: reply.id, key: readKey, sequence } : undefined,
  timeline, reading.observe, 0, reading.revision);

  const replace = useCallback((next?: OwnedWorkspaceThread) => {
    threadRef.current = next;
    setThread(next);
  }, []);

  const updatePending = useCallback((next?: PendingSend) => {
    pendingRef.current = next;
    setPending(next);
  }, []);

  const clearPending = useCallback((confirmed = false) => {
    const previous = pendingRef.current;
    if (previous) {
      saveChatSend(ownedSendScope(previous.receipt), undefined);
      clearDesktopOwnedSendReceipt(previous.receipt);
      if (!desktop) clearOwnedSendReceipt(history, previous.receipt.clientId);
    }
    if (confirmed && previous) clearSent({ receipt: previous.receipt.draft });
    updatePending();
  }, [clearSent, desktop, updatePending]);

  const report = useCallback((error: unknown) => {
    if (webSessionChanged(error)) {
      const identity = cacheRef.current;
      if (identity) void clearAllLocalConversations(identity);
      historyCache?.clear();
      clearPending();
      replace(undefined);
      onSessionChanged();
      return;
    }
    if (error instanceof RequestError && error.code === "owned_workspace_offline") {
      setSourceOffline(true);
      setError("");
      return;
    }
    if (error instanceof RequestError && (error.status === 403 || error.status === 404 || error.code === "owned_workspace_changed")) {
      const id = threadRef.current?.id ?? initialThreadId;
      if (id !== undefined) {
        historyCache?.delete(historyKey(sourceId, agentId, id));
        const identity = cacheRef.current;
        if (identity) void clearLocalConversation(identity, persistedHistoryKey(sourceId, agentId, id));
      }
      setExcerptDialog(current => current && "recovery" in current ? current : undefined);
      replace(undefined);
    }
    setError(error instanceof RequestError ? error.message : t("webworkspace.chat.error.connection"));
  }, [agentId, clearPending, historyCache, initialThreadId, onSessionChanged, replace, sourceId]);

  // Offline reopen shows the last cached page for this conversation until a
  // fresh read succeeds or an access error removes it.
  useEffect(() => {
    const identity = cacheRef.current;
    const id = thread?.id ?? initialThreadId;
    if (!identity || !id) return;
    let alive = true;
    void readLocalConversation<OwnedWorkspaceThread>(identity, persistedHistoryKey(sourceId, agentId, id)).then(cached => {
      if (!alive || !cached || !Array.isArray(cached.messages) || threadRef.current?.id === id) return;
      replace({ ...cached, id });
    });
    return () => { alive = false; };
  }, [cacheIdentity?.origin, cacheIdentity?.actorCode, sourceId, agentId, initialThreadId, thread?.id, replace]);

  useEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    let timer: number | undefined;
    let loading = false;
    const read = async (first = false) => {
      if (controller.signal.aborted || loading || pendingRef.current?.expiredDuringLookup ||
          (!first && document.hidden)) return;
      window.clearTimeout(timer);
      loading = true;
      const version = mutation.current;
      const current = () => !controller.signal.aborted && version === mutation.current &&
        (!historyCache || getSnapshot().ownedWorkspaceHistory === historyCache);
      try {
        let confirmed: OwnedSendReceipt | undefined;
        const previous = pendingRef.current;
        if (previous?.state === "checking") {
          const receipt = previous.receipt;
          if (ownedSendReceiptExpired(receipt)) {
            updatePending({ ...previous, state: "unknown" });
          } else {
            try {
              const state = await readOwnedWorkspaceSendReceipt(receipt, controller.signal);
              if (!current()) return;
              if (ownedSendReceiptExpired(receipt)) {
                updatePending({ ...previous, state: "unknown", expiredDuringLookup: true });
                setError("");
                return;
              }
              if (state === "complete") confirmed = receipt;
            } catch (failure) {
              if (!current()) return;
              if (!(failure instanceof RequestError) || ![400, 404].includes(failure.status)) throw failure;
              updatePending({ ...previous, state: "unknown" });
              setError("");
            }
          }
        }
        const threadId = confirmed?.threadId ?? threadRef.current?.id ?? initialThreadId ?? (sourceId === "pile-in-account" ? "scout" : excerptAttemptRef.current?.threadId);
        if (pendingRef.current?.state === "unknown" && threadId === undefined) return;
        const page = threadId && historyVersion
          ? await readOwnedHistory(actorCode, sourceId, agentId, threadId, controller.signal, threadRef.current) : undefined;
        if (!current() || (historyVersion && !page)) return;
        const next = page?.thread ?? await openOwnedWorkspaceThread(actorCode, sourceId, agentId, threadId !== undefined
          ? { operation: "read", threadId, clientId: crypto.randomUUID() }
          : { operation: "open", clientId: crypto.randomUUID() }, controller.signal);
        if (!current()) return;
        if (threadId !== undefined && next.id !== threadId) throw new RequestError(t("webworkspace.chat.error.otherConversation"), "owned_workspace_changed", 409);
        if (historyCache) {
          const key = historyKey(sourceId, agentId, next.id);
          const { id, title, messages, truncated } = next;
          const cachedEntry = { sourceId, id, title, messages: messages.slice(-100), truncated: truncated || messages.length > 100 };
          historyCache.delete(key);
          historyCache.set(key, cachedEntry);
          const identity = cacheRef.current;
          if (identity) void saveLocalConversation(identity, persistedHistoryKey(sourceId, agentId, next.id), cachedEntry);
          const oldest = historyCache.keys().next().value;
          if (oldest !== undefined && historyCache.size > workspaceHistoryLimit) historyCache.delete(oldest);
        }
        replace(next);
        setSourceOffline(page?.online === false);
        onConversationReady?.(`workspace/${sourceId}/${next.id}`);
        if (confirmed) clearPending(true);
        setError("");
      } catch (failure) {
        if (current()) report(failure);
      } finally {
        loading = false;
        if (!controller.signal.aborted && !pendingRef.current?.expiredDuringLookup && (pendingRef.current?.state !== "unknown" || threadRef.current || initialThreadId !== undefined)) {
          timer = window.setTimeout(wake, historyVersion && threadRef.current?.historyVersion === historyVersion ? 20000 : 3500);
        }
      }
    };
    const wake = () => { void read(); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    void read(true).finally(() => { if (!controller.signal.aborted) readRequest?.complete(); });
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [actorCode, sourceId, agentId, initialThreadId, historyVersion, retry, readRequest, clearPending, getSnapshot, historyCache, onConversationReady, report, replace, updatePending]);

  useEffect(() => {
    for (const row of outgoing) {
      const confirmed = thread?.messages.find(message => !message.queued && ownedWorkspaceMessageConfirmsSend(row, message));
      if (confirmed) reconcileOwnedWorkspaceRow(row, confirmed);
    }
  }, [outgoing, thread]);

  // Local confirmations and decoded media can resize the latest turn after
  // it was appended. Respect readers who already scrolled up.
  const watchContentSize = Boolean(localControls?.friendOperations || localControls?.files);
  useLayoutEffect(() => {
    const pane = timeline.current;
    const content = pane?.firstElementChild;
    if (!watchContentSize || !pane || !content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (stickToBottom.current) pane.scrollTop = pane.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [watchContentSize, threadId]);

  // Live-only capabilities never derive authority from an archived response.
  useEffect(() => {
    if (indexed?.accountKind || sourceId === "pile-in-account" || !threadId || !historyVersion || sourceOffline || thread?.historyVersion !== historyVersion) return;
    const controller = new AbortController();
    void openOwnedWorkspaceThread(actorCode, sourceId, agentId,
      { operation: "read", threadId, clientId: crypto.randomUUID() }, controller.signal).then(live => {
      const current = threadRef.current;
      if (controller.signal.aborted || current?.historyVersion !== historyVersion || live.id !== current.id) return;
      const matches = !live.truncated && current.messages.length === live.messages.length &&
        live.messages.every((m, i) => m.id === current.messages[i]?.id && m.text === current.messages[i]?.text);
      replace({ ...current, directories: live.directories, readRequestId: matches ? live.readRequestId : undefined });
    }).catch(() => { /* Offline history remains readable without directory or forwarding rights. */ });
    return () => controller.abort();
  }, [actorCode, sourceId, agentId, threadId, historyVersion, sourceOffline, thread?.historyVersion, indexed?.accountKind, replace]);

  async function loadEarlier() {
    const signal = lifecycle.current?.signal;
    const current = threadRef.current;
    if (!signal || readingOlder || !current?.historyCursor || !current.historyVersion) return;
    setReadingOlder(true);
    try {
      const page = await readOwnedHistory(actorCode, sourceId, agentId, current.id, signal, undefined, current.historyCursor);
      if (signal.aborted || !page || threadRef.current !== current || page.thread.historyVersion !== current.historyVersion) return;
      stickToBottom.current = false;
      const pane = timeline.current;
      const height = pane?.scrollHeight ?? 0;
      replace({ ...current, messages: [...page.thread.messages, ...current.messages],
        historyCursor: page.thread.historyCursor, truncated: page.thread.truncated });
      requestAnimationFrame(() => {
        if (pane && pane === timeline.current && !signal.aborted) pane.scrollTop += pane.scrollHeight - height;
      });
    } catch (failure) {
      if (!signal.aborted) report(failure);
    } finally {
      setReadingOlder(false);
    }
  }

  function withReply(value: string) {
    // Preserve the wire quotation so every device can resolve the same original.
    const original = replyTarget && authors.get(replyTarget.id) && visibleThread?.messages.find(row => row.id === replyTarget.id);
    return quotedText(value, original || replyTarget);
  }

  const paste = useComposerPaste(composerInput, draft, setDraft);
  const controlDraft = hasControlCharacters(draft);
  const files = useOwnedChatFiles(localControls?.files, actorCode, accountOrigin, agentId, sourceId, threadId,
    composerInput, draftSync, !threadId || Boolean(directoryKey || pending));
  const waitingForHistory = files.receiptId && !visibleThread?.messages.some(row => row.id === files.receiptId);
  useLayoutEffect(() => {
    if (timeline.current && stickToBottom.current) timeline.current.scrollTop = timeline.current.scrollHeight;
  }, [files.receiptId, localGroup?.thread, localControls?.pendingKey, pending?.receipt.clientId, pending?.state, outgoing.length, visibleThread?.messages.length,
    visibleThread?.messages.at(-1)?.id, thread?.messages.at(-1)?.executionState, visibleThread?.id]);

  const needsCaption = !files.retry && files.hasFiles && replyTarget && !draft.trim();
  const cannotSubmit = directoryUnavailable || files.disabled || (!files.retry && (controlDraft || Boolean(needsCaption)));
  function send(event: FormEvent) {
    event.preventDefault();
    if (!threadId || cannotSubmit) return;
    const text = withReply(draft);
    if (!files.retry && text.length > 10000) { setError(t("message.selection.tooLong")); return; }
    if (files.hasFiles) {
      stickToBottom.current = true;
      const original = replyTarget && localGroup?.thread?.messages.find(row => row.id === replyTarget.id);
      void files.send(text, original?.id).then(sent => {
        if (sent && !files.retry) setReplyTarget(current => current === replyTarget ? undefined : current);
      });
      return;
    }
    if (!text) return;
    const delivery = draftSync.captureDelivery();
    if (!queueOwnedWorkspaceSend({ actorCode, accountOrigin, sourceId, agentId, threadId, clientId: crypto.randomUUID(),
      text, ...(directoryKey && { directoryKey }), createdAt: new Date().toISOString() })) {
      setError(t("friends.group.draftSaveFailed"));
      return;
    }
    stickToBottom.current = true;
    setReplyTarget(undefined);
    clearSent(delivery);
    setError("");
  }

  async function retryReply(messageId: string, runId: string) {
    const signal = lifecycle.current?.signal;
    if (!threadId || !signal || retrying.current) return;
    const command = { operation: "retry-delivered" as const, clientId: crypto.randomUUID(), threadId, messageId, runId };
    const original = threadRef.current;
    retrying.current = runId;
    setRetryingRun(runId);
    setRetryError(undefined);
    try {
      const failed = original?.messages.find(row => row.id === messageId && row.replyRetryRunId === runId);
      if (desktop && sourceId === "pile-in-account" && failed?.localRetry && failed.outgoingClientId) {
        await retryLocalScout(actorCode, failed.outgoingClientId, runId, command.clientId, signal);
        return;
      }
      const result = await openOwnedWorkspaceThread(actorCode, sourceId, agentId, command, signal);
      if (!signal.aborted && threadRef.current === original) replace(result);
    } catch (failure) {
      if (!signal.aborted) {
        if (webSessionChanged(failure)) report(failure);
        else setRetryError({ runId, text: failure instanceof RequestError ? failure.message : t("webworkspace.chat.error.rerun") });
      }
    } finally {
      retrying.current = undefined;
      if (!signal.aborted) {
        setRetryingRun(undefined);
        setRetry(value => value + 1);
      }
    }
  }

  function startNewDraft() {
    if (pendingRef.current?.state !== "unknown") return;
    mutation.current++;
    clearPending();
    setError("");
    setRetry(value => value + 1);
  }

  function beginExcerpt(threadId: string, conversationId: string, clientId: string) {
    if (excerptAttemptRef.current || threadRef.current?.id !== threadId) return false;
    const attempt = { actorCode, sourceId, agentId, threadId, conversationId, clientId };
    if (!writeOwnedExcerptReceipt(attempt)) return false;
    excerptAttemptRef.current = attempt;
    setExcerptAttempt(attempt);
    return true;
  }

  function finishExcerpt(clientId: string) {
    const attempt = excerptAttemptRef.current;
    if (attempt?.clientId !== clientId) return;
    clearOwnedExcerptReceipt(attempt);
    excerptAttemptRef.current = undefined;
    setExcerptAttempt(undefined);
  }

  const [template, setTemplate] = useState(false);
  const deviceBot = sourceId === "pile-in-account" && agentId === "pile-in-scout";
  const intro = localControls?.welcome;
  const welcome = intro && visibleThread && !visibleThread.truncated && !visibleThread.historyCursor &&
    !waitingForHistory && !outgoing.length && !pending && (visibleThread.messages.length === 0 || (visibleThread.messages.length === 1 &&
      visibleThread.messages[0]?.role !== "user" && visibleThread.messages[0]?.text === intro.text)) ? intro.card : undefined;
  const rawTitle = visibleThread?.title || initialTitle || t("webworkspace.agents.workspace");
  const title = deviceBot && rawTitle === "Scout" ? GUIDE_NAME : rawTitle;
  const draftBlocked = !threadId;
  const mentions = useGroupMentions(draftBlocked ? undefined : localGroup?.thread, localGroup?.contacts ?? [], composerInput, draft, setDraft, 10000);
  const selfPortrait = isGroup && <span className="im-self-avatar" data-testid="im-self-avatar"><Avatar contact={self} size="small" /></span>;
  function senderName(message: { id: string; role: string }) {
    return message.role === "user" ? t("timeline.sender.you") : authors.get(message.id)?.contact.name ?? title;
  }
  function actions(message: { id: string; text: string; role: string }) {
    const text = quotes.get(message.id)?.body ?? authors.get(message.id)?.body ?? message.text;
    if (!text) return null;
    return <MessageTools>
      <ReplyAction onReply={() => {
        setReplyTarget({ id: message.id, text, name: senderName(message) });
        composerInput.current?.focus();
      }} />
      <CopyMessageButton messageId={message.id} text={text} onError={setError} />
    </MessageTools>;
  }
  function question(message: OwnedWorkspaceThread["messages"][number]) {
    const cards = files.cards(message);
    const quote = quotes.get(message.id);
    const body = quote?.body ?? message.text;
    const contactLink = !isGroup && contactLinkMessage(body, accountOrigin ?? location.origin);
    const original = quote && visibleThread?.messages.find(row => row.id === quote.id);
    return <>
      {quote && <ReplyQuote target={{ ...quote, text: authors.get(quote.id)?.body ?? quote.text, name: original ? senderName(original) : title }} jump={jumpToQuote} />}
      {cards ?? (!body && t("composer.localOnly"))}
      {contactLink ? <>{contactLink.prefix && <RichText text={contactLink.prefix} />}{contactLink.card}</> : body && <RichText text={body} />}
    </>;
  }
  function replyContent(message: OwnedWorkspaceThread["messages"][number]) {
    const sender = authors.get(message.id);
    const profile = sender?.profile;
    // Synced direct chats use "assistant" for every reply, including replies from people.
    const kind = isGroup ? sender?.contact.kind ?? message.groupAuthor?.kind
      : conversationKind === "human" ? "human" : "agent";
    const bubble = <div key={message.id} data-testid="web-owned-chat-message" data-message-id={message.id} data-author={message.role}
      className="web-message web-agent-reply" data-speaker={kind} tabIndex={-1}>
      {sender && <div className="group-message-sender" dir="auto">{sender.contact.name}{kind === "agent" && <> <span>Agent</span></>}</div>}
      {files.cards(message)}
      <RichText text={sender?.body ?? message.text} />
      {actions(message)}
      {excerptTargets && thread && !thread.truncated && thread.readRequestId && message.text.trim() &&
        <button type="button" className="web-button web-excerpt-trigger" data-testid="web-owned-excerpt-open"
          hidden={Boolean(excerptAttempt)}
          onClick={() => {
            const reviewedReadId = thread.readRequestId;
            if (reviewedReadId) setExcerptDialog({ source: { threadId: thread.id, messageId: message.id, reviewedReadId, text: message.text } });
          }}>
          <Forward size={15} aria-hidden="true" />{t("webworkspace.chat.action.sendExcerpt")}
        </button>}
    </div>;
    return isGroup ? <div data-group-message="in" className="web-owned-group-reply" key={message.id}>
      <GroupSender sender={sender?.contact} open={profile && localGroup ? () => localGroup.openContact(profile) : undefined} />
      {bubble}
    </div> : bubble;
  }
  return <MessageActions scope={JSON.stringify([actorCode, sourceId, agentId, threadId])} rows={thread?.messages ?? []}>
    <section className="web-chat agent-conversation" aria-label={t("webworkspace.chat.label.section")} data-testid="web-owned-workspace-chat" data-thread-id={thread?.id}>
    <header data-group-header={isGroup || undefined} className={desktopToolbar ? "im-header im-conversation-header" : "web-chat-header"}>
      <button className={desktopToolbar ? "im-icon" : "web-icon-button web-chat-back"} type="button" onClick={onClose}
        aria-label={initialThreadId === undefined ? t("webworkspace.chat.back.agents") : returnToInbox ? t("webchat.chat.back") : t("webworkspace.chat.back.requests")} title={initialThreadId === undefined ? t("webworkspace.chat.back.agents") : returnToInbox ? t("webchat.chat.back") : t("webworkspace.chat.back.requests")}
        data-testid="web-owned-chat-back" data-exact-thread={initialThreadId !== undefined || undefined}><ArrowLeft size={20} aria-hidden="true" /></button>
      {desktopToolbar}
      {localControls?.identity ?? (members ? <button type="button" className="group-synced-title"
        onClick={showMembers} data-testid="im-synced-group-title" aria-haspopup="dialog">
        <Avatar group size="small" members={groupMembers} />
        <span><strong dir="auto">{title}</strong><small>{t("friends.chat.memberCount", { count: members.length })}</small></span>
      </button> : <>
        <span className="web-identity" aria-hidden="true">{isGroup ? <Avatar group size="small" members={groupMembers} /> : portrait
          ? <SyncedAgentAvatar name={title} appearance={portrait} actorCode={actorCode} sourceId={sourceId} agentId={agentId} size="small" />
          : <Bot size={21} aria-hidden="true" />}</span>
        {desktopToolbar
          ? <div className="im-header-copy"><strong dir="auto">{title}</strong><small>{sourceName || t("webworkspace.chat.source.fallback")}</small></div>
          : <div className="web-chat-heading"><h2>{title}</h2><span>{sourceName || t("webworkspace.chat.source.fallback")}</span></div>}
      </>)}
      <div className={desktopToolbar ? "im-header-actions" : "web-owned-header-actions"}>
        {deviceBot && !desktopToolbar && <button type="button" className="web-icon-button" data-testid="web-bot-explore"
          onClick={() => setTemplate(true)} aria-label={t("agentprofile.bot.explore")} title={t("agentprofile.bot.explore")}><BookOpen size={19}/></button>}
        {localControls?.actions}
        <ChatHistory key={visibleThread?.id} title={title} timeline={timeline} limited={visibleThread?.truncated}
          paging={{ hasMore: Boolean(thread?.historyCursor && thread.historyVersion), loading: readingOlder, older: loadEarlier }}
          rows={() => (visibleThread?.messages ?? []).map(message => ({ id: message.id, text: authors.get(message.id)?.body ?? message.text,
            at: message.createdAt, name: senderName(message), portrait: authors.get(message.id)?.contact }))} />
        {(thread || localControls) && <WebConversationOptions organization={organization} title={thread?.title ?? title} inHeader
          approvalHistory={approvalHistory && { count: approvalHistory.count, open: () => setHistoryOpen(true) }}
          groupActions={members ? [memberAction] : isGroup ? localGroup?.actions ?? [] : undefined} manageGroup={localGroup?.manage} openLocal={localControls?.openLocal} conversation={thread ? `workspace/${sourceId}/${thread.id}` : undefined} />}
      </div>
    </header>
    <div className="web-chat-scroll" ref={timeline} onScroll={event => {
      const pane = event.currentTarget;
      stickToBottom.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 48;
    }}>
      <div className="web-chat-content web-owned-chat-timeline" role="log" aria-label={t("webchat.chat.messages")}>
        {!thread && !error && !pending && sourceOffline && <p role="status">
          {t("webworkspace.chat.offline.pending", { source: sourceName || t("webworkspace.chat.source.fallbackMac") })}</p>}
        {thread?.historyCursor && thread.historyVersion ? <button type="button" className="web-button web-older"
          disabled={readingOlder} data-testid="web-owned-history-older" onClick={() => void loadEarlier()}>{t("runner.loadOlder")}</button>
          : visibleThread?.truncated && <p role="status">{t("webworkspace.chat.truncated")}</p>}
        {welcome ?? visibleThread?.messages.filter(message => !message.queued || !outgoing.some(row =>
          ownedWorkspaceMessageConfirmsSend(row, message))).map(message => message.role === "user"
          ? <div key={message.id} className="web-owned-message-turn">
            <div className="web-owned-outgoing" data-group-message={isGroup ? "out" : undefined}>
              <div className="web-message web-user-message" data-testid="web-owned-chat-message" data-message-id={message.id} data-author="user" tabIndex={-1}>
                {question(message)}
                {actions(message)}
              </div>
              {selfPortrait}
            </div>
            {message.queued ? <small role="status" className="web-owned-delivery" data-testid="web-owned-chat-delivery">
              {t(message.executionState === "failed" ? "runs.delivery.unavailable.label" :
                message.executionState === "needs-check" ? "runs.delivery.unknown.label" : "runs.delivery.queued.delivering")}
            </small> : thread && message.executionState && <AgentActivity testId="web-owned-chat-execution"
              state={message.executionState} agentName={title} sourceName={sourceName}
              loginCommand={agentId === "agent_claude" ? "claude auth login" : undefined}
              reason={failureReason(message.failureCode)}
              feedback={retryError && retryError.runId === message.replyRetryRunId ? retryError.text : undefined}
              action={message.executionState === "failed" && message.replyRetryRunId
                ? { label: t("timeline.run.rerun"), testId: "web-owned-chat-retry-execution", disabled: Boolean(retryingRun),
                    onClick: () => void retryReply(message.id, message.replyRetryRunId!) } : undefined} />}
          </div>
          : replyContent(message))}
        {waitingForHistory && <small className="im-owned-file-status" role="status" data-testid="im-local-attachment-receipt">
          {t("composer.localAccepted")}
        </small>}
        {outgoing.filter(row => !visibleThread?.messages.some(message => !message.queued && ownedWorkspaceMessageConfirmsSend(row, message)))
          .map(row => {
            const failed = row.state === "unavailable";
            const cancelable = !row.cancelRequested && (row.state === "local" || row.state === "queued");
            const retryLabel = t("messenger.composer.retrySend");
            return <div key={row.clientId} className="web-owned-outgoing" data-group-message={isGroup ? "out" : undefined}>
              {failed && <button type="button" className="web-owned-retry" data-testid="web-owned-chat-retry-send"
                aria-label={retryLabel} title={retryLabel} onClick={async () => {
                  if (await retryOwnedWorkspaceSend(row) === false) setError(t("friends.group.draftSaveFailed"));
                }}><RotateCcw size={16} aria-hidden="true" /></button>}
              <div className="web-message web-user-message" data-testid="web-owned-chat-outbox-message"
                data-delivery={row.state} tabIndex={0}
                title={failed ? t("runs.delivery.unavailable.label") : row.state === "unknown" ? t("runs.delivery.unknown.label") : undefined}>
                <RichText text={row.text} />
                {(cancelable || failed || row.state === "unknown") && <MessageTools>
                  {cancelable && <button type="button" data-testid="web-owned-chat-cancel-send"
                    aria-label={t("webworkspace.chat.action.cancelSend")} onClick={() => requestOwnedWorkspaceCancel(row)}>
                    <X size={16} aria-hidden="true" /></button>}
                  {failed && <button type="button" data-testid="web-owned-chat-reclaim-draft" disabled={Boolean(draft)}
                    aria-label={t("webworkspace.chat.action.reclaimDraft")} onClick={() => {
                      setDraft(row.text);
                      clearOwnedWorkspaceRow(row);
                      composerInput.current?.focus();
                    }}><Undo2 size={16} aria-hidden="true" /></button>}
                  {row.state === "unknown" && <>
                    <span>{t("runs.delivery.unknown.label")} · {t("runs.delivery.unknown.detail")}</span>
                    <button type="button" data-testid="web-owned-chat-discard-unknown"
                      aria-label={t("webworkspace.chat.action.discardLocal")} onClick={() => clearOwnedWorkspaceRow(row)}>
                      <X size={16} aria-hidden="true" /></button>
                  </>}
                </MessageTools>}
              </div>
              {selfPortrait}
            </div>;
          })}
        {pending && <div className="web-owned-outgoing" data-testid="web-owned-chat-send-recovery">
          {pending.text && <div className="web-message web-user-message" data-testid="web-owned-chat-pending-message"><RichText text={pending.text} /></div>}
          {pending.state === "unknown" && <div className="web-inline-status">
            <span>{t("runs.delivery.unknown.label")} · {t("runs.delivery.unknown.detail")}</span>
            <button type="button" className="conversation-status-action" data-testid="web-owned-chat-new-draft"
              onClick={startNewDraft}>{t("webworkspace.chat.action.newDraft")}</button>
          </div>}
        </div>}
        {localControls?.pendingApprovals}
        {threadId && threadId === initialThreadId && account?.profile?.code === actorCode &&
          account.localOwnedWorkspaceId === sourceId && localControls?.friendOperations?.(text => {
            const next = draft ? draft + "\n\n" + text : text;
            if (next.length > 10000 || withReply(next).length > 10000) {
              setError(t("message.selection.tooLong"));
              return;
            }
            setDraft(next);
            composerInput.current?.focus();
          })}
      </div>
    </div>
    <form className="web-composer" data-group-composer={isGroup || undefined} onSubmit={send}>
      {excerptTargets && excerptAttempt && <div className="web-inline-status">
        <button ref={pendingExcerptButton} type="button" className="web-button" data-testid="web-owned-excerpt-pending"
          onClick={() => setExcerptDialog({ recovery: excerptAttempt })}>{t("webworkspace.chat.excerpt.checkResult")}</button>
      </div>}
      {organization.error && <p role="alert">{organization.error}</p>}
      {error && <div className="web-inline-status" role="alert" data-testid="web-owned-chat-error"><p>{error}</p>
        {!pending && <button className="web-button" type="button" ref={retryFocus} data-testid="web-owned-chat-retry"
          aria-busy={retryingRead || undefined} aria-disabled={retryingRead || undefined}
          onClick={retryRead}>{t("common.retry")}</button>}</div>}
      {deviceDraft && !draft && threadId && <button type="button" data-testid="device-insert-draft"
        onClick={() => setDraft(deviceDraft)}>{t("devices.chats.insert")}</button>}
      <AccountDraftConflict draft={draftSync} />
      {thread && directoryUnavailable && <p role="alert">{t("webworkspace.chat.directory.unavailable")}</p>}
      {thread && <ForwardDraft destination={`workspace/${sourceId}/${thread.id}`} draft={draft} change={setDraft}
        limit={10000} locked={draftBlocked || !!pending} />}
      {replyTarget && <ReplyPreview editor={composerInput} {...replyTarget} cancel={() => setReplyTarget(undefined)} />}
      {localGroup?.thread && threadId === localGroup.thread.id && !files.retry && !files.changed && <GroupAudience
        thread={localGroup.thread} contacts={localGroup.contacts} privateChat={localGroup.privateChat}
        disabled={files.disabled || draftSync.changedOnAnotherDevice || !!pending}
        draft={{ text: draft, accountText: withReply(draft), hasFiles: files.hasFiles, hasMedia: files.hasMedia,
          replyTo: files.hasFiles && localGroup.thread.messages.some(row => row.id === replyTarget?.id) ? replyTarget?.id : undefined }}
        change={text => { setDraft(text); composerInput.current?.focus(); }} />}
      {mentions.picker}
      {files.preview}
      {needsCaption && <small role="status" data-testid="im-file-reply-hint">{t("composer.replyCaption")}</small>}
      {paste.dropped > 0 && <small role="status" data-testid="web-owned-paste-notice">{composerPasteNotice(paste.dropped, paste.limit)}</small>}
      {controlDraft && <small role="status">{controlCharactersNotice()}
        <button type="button" className="im-text-button" data-testid="web-owned-control-cleanup"
          onClick={() => { setDraft(stripControlCharacters(draft)); composerInput.current?.focus(); }}>{t("friends.chat.cleanControl")}</button>
      </small>}
      <ChatComposer onFiles={files.onFiles} tools={<>{files.tools}{mentions.button}<ComposerEmojiButton input={composerInput} onChange={mentions.insertEmoji} disabled={draftBlocked} />
        {localControls?.permissions}
        {(choices.length > 0 || directoryKey) && <select className="web-owned-directory" data-testid="web-owned-directory"
          aria-label={t("webworkspace.chat.directory.label")} disabled={!thread || files.hasFiles || !!files.activity} title={sourceName} value={directoryKey}
          onChange={event => setSelection({ scope: directoryScope, key: event.target.value })}>
          <option value="">{t("webworkspace.chat.directory.dedicated")}</option>
          {directoryUnavailable && <option value={directoryKey} disabled>{thread ? t("webworkspace.chat.directory.unavailableOption") : t("webworkspace.chat.directory.confirming")}</option>}
          {choices.map(item => <option key={item.key} value={item.key}>{item.name} · {sourceName ?? t("webworkspace.chat.directory.sourceFallback")}</option>)}
        </select>}</>}
        send={<ChatSendButton testId="web-owned-chat-send" label={files.retry ? t("messenger.composer.retrySend") : t("runner.send")}
          sending={files.activity === "send"} disabled={draftBlocked || cannotSubmit || (!draft.trim() && !files.hasFiles)} />}>
        <textarea ref={composerInput} aria-label={t("webworkspace.chat.composer.label")} rows={1} maxLength={10000} value={draft} onPaste={paste.onPaste}
          {...mentions.editor} onKeyDown={event => {
            mentions.keyDown(event);
            if (!event.defaultPrevented) submitComposerOnEnter(event);
          }} readOnly={draftBlocked}
          data-testid="web-owned-chat-input" placeholder={t("friends.chat.composerPlaceholder")} />
      </ChatComposer>
    </form>
    {deviceBot && template && <BotTemplate onClose={() => setTemplate(false)} onFeedback={onFeedback}/>}
    {members && <dialog key={JSON.stringify([actorCode, sourceId, threadId])} ref={memberDialog} className="group-synced-roster"
      aria-label={t("friends.group.details")} data-testid="im-synced-group-roster">
      <header><strong dir="auto">{title}</strong>
        <button type="button" className="web-icon-button" data-testid="im-synced-group-close" aria-label={t("common.close")}
          onClick={() => memberDialog.current?.close()}><X size={18} /></button>
      </header>
      <GroupPeople people={members.map(person => ({
        key: person.id, name: person.name, server: sourceName || t("webworkspace.chat.source.fallback"),
        row: <div className="friends-portrait-label"><Avatar size="small" contact={{ ...friendPersonPortrait(person.id, person.name), kind: person.kind }} />
          <strong dir="auto">{person.name}</strong></div>,
      }))} />
    </dialog>}
    {historyOpen && approvalHistory?.renderDialog(() => setHistoryOpen(false))}
    {excerptDialog && excerptTargets && <WebAgentExcerpt actorCode={actorCode} sourceId={sourceId} agentId={agentId}
      {...excerptDialog} conversations={excerptTargets.chats} hasMore={excerptTargets.hasMore} loading={excerptTargets.loading} onMore={excerptTargets.loadMore}
      onBegin={beginExcerpt} onFinished={finishExcerpt}
      onClose={() => {
        setExcerptDialog(undefined);
        // Finishing the receipt removes the pending button, so the dialog cannot hand focus back to it.
        window.requestAnimationFrame(() => {
          const pendingButton = pendingExcerptButton.current;
          if (pendingButton?.isConnected) { pendingButton.focus(); return; }
          if (!document.activeElement || document.activeElement === document.body) composerInput.current?.focus();
        });
      }} onSessionChanged={onSessionChanged} />}
  </section></MessageActions>;
}
