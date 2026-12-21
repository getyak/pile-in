import { useCallback, useRef, useState } from "react";
import { useI18n } from "./use-i18n";
import { useFriendsAccount } from "./FriendsAccount";
import { useLocalFirst } from "./local-first-context";

export type ConversationRead = { key: string; version: number; manualUnread: boolean; sequence?: number };
export type ConversationReadHead = { key: string; messageId?: string; sequence?: number };
type Operation = "mark-read" | "mark-unread" | "open" | "observe";

export function useConversationReading(actorCode: string | undefined) {
  const { t } = useI18n();
  const { state, getSnapshot, browserAuthEpoch } = useFriendsAccount();
  const localFirst = useLocalFirst();
  const enabled = Boolean(actorCode && state?.profile?.code === actorCode &&
    state.auth?.signedIn && Array.isArray(state.conversationReads));
  const useLocalOverlay = Boolean(enabled && localFirst?.available && localFirst.identity?.actorCode === actorCode);
  const [inflight, setInflight] = useState<Set<string>>(new Set());
  const inFlight = useRef(new Set<string>());
  const [failure, setFailure] = useState<{ actor: string; epoch: number; message: string }>();
  const reads = useLocalOverlay ? localFirst!.overlay.reads : enabled ? state?.conversationReads ?? [] : [];
  const heads = useLocalOverlay ? localFirst!.overlay.readHeads : enabled ? state?.conversationReadHeads ?? [] : [];
  const records = new Map(reads.map(read => [read.key, read]));
  const headMap = new Map(heads.map(head => [head.key, head]));
  const workspaceIds = new Set(state?.conversationPreferenceSources);
  const available = (key?: string): key is string => Boolean(enabled && key && !key.startsWith("device/") && !key.startsWith("service/") &&
    (!key.startsWith("workspace/") || workspaceIds.has(key.split("/")[1]!)));
  const read = (key?: string) => key ? records.get(key) : undefined;
  const unreadCount = (key?: string, sequence?: number, baseline = 0, fallback?: number) =>
    available(key) && sequence !== undefined
      ? Math.max(0, sequence - Math.max(baseline, records.get(key)?.sequence ?? 0))
      : fallback;

  const update = useCallback(async (key: string, operation: Operation, options: { version?: number; messageId?: string; sequence?: number }) => {
    const active = () => {
      const snapshot = getSnapshot();
      return Boolean(actorCode && snapshot.browserAuthEpoch === browserAuthEpoch &&
        snapshot.state?.profile?.code === actorCode && snapshot.state.auth?.signedIn &&
        snapshot.state.conversationReads);
    };
    if (!active()) return false;
    const manual = operation === "mark-read" || operation === "mark-unread";
    const request = JSON.stringify([actorCode, browserAuthEpoch, key, manual ? "manual" : operation, manual ? null : options.sequence ?? options.version]);
    if (inFlight.current.has(request)) return false;
    inFlight.current.add(request);
    if (manual) {
      setInflight(new Set(inFlight.current));
      setFailure(undefined);
    }
    try {
      if (useLocalOverlay && localFirst) {
        const payload: Record<string, unknown> = { operation };
        if (options.version !== undefined) payload.version = options.version;
        if (options.messageId !== undefined) payload.messageId = options.messageId;
        if (options.sequence !== undefined) payload.sequence = options.sequence;
        const queued = await localFirst.enqueue("read", key, payload);
        if (!active()) return false;
        if (!queued) {
          if (manual) setFailure({ actor: actorCode!, epoch: browserAuthEpoch, message: t("chatlist.note.localSaveFailed") });
          return false;
        }
        if (queued.ignored) return true;
        return true;
      }
      const { friendAction } = await import("./friend-api");
      await friendAction("conversation-read", { actorCode, key, operation, ...options });
      return active();
    } catch (error) {
      if (active() && manual && actorCode) setFailure({ actor: actorCode, epoch: browserAuthEpoch,
        message: error instanceof Error ? error.message : t("chatlist.note.localSaveFailed") });
      return false;
    } finally {
      inFlight.current.delete(request);
      if (manual) setInflight(new Set(inFlight.current));
    }
  }, [actorCode, browserAuthEpoch, getSnapshot, t, useLocalOverlay, localFirst]);

  const pending = new Set(inflight);
  if (useLocalOverlay) {
    for (const intent of localFirst!.intents) {
      if (intent.kind === "read" && intent.state === "pending") pending.add(intent.targetKey);
    }
  }
  const mark = (key: string, unread: boolean, sequence?: number) => {
    const head = headMap.get(key);
    return update(key, unread ? "mark-unread" : "mark-read", {
      version: records.get(key)?.version ?? 0,
      ...(!unread && { messageId: head?.messageId, sequence: sequence ?? head?.sequence }),
    });
  };
  const openVersion = (key: string, version: number) => update(key, "open", { version });
  const prepareOpen = (key?: string) => {
    const current = read(key);
    return current?.manualUnread ? () => openVersion(current.key, current.version) : undefined;
  };
  const open = (key?: string) => prepareOpen(key)?.();
  const observe = useCallback((key: string, sequence: number) => update(key, "observe", { sequence }), [update]);
  const failedIntent = useLocalOverlay
    ? localFirst!.intents.find(intent => (intent.kind === "read" || intent.kind === "read-position") && intent.state === "error")
    : undefined;
  const error = failure?.actor === actorCode && failure?.epoch === browserAuthEpoch ? failure.message
    : failedIntent?.error;
  const retry = async () => {
    if (!useLocalOverlay || !localFirst) return false;
    setFailure(undefined);
    let retried = false;
    for (const intent of localFirst.intents) {
      if (intent.state !== "error" || (intent.kind !== "read" && intent.kind !== "read-position")) continue;
      const response = await localFirst.requeue(intent.id);
      if (!response) return false;
      retried = true;
    }
    return retried;
  };
  return { enabled, available, read, revision: state?.revision, unreadCount, pending, mark, open, prepareOpen, openVersion, observe, error, retry };
}

export type ConversationReading = ReturnType<typeof useConversationReading>;
