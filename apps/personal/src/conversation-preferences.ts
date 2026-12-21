import { useEffect, useRef, useState } from "react";
import { useI18n } from "./use-i18n";
import { useFriendsAccount } from "./FriendsAccount";
import { useLocalFirst } from "./local-first-context";

export type ConversationPreference = { key: string; version: number; pinned: boolean; archived: boolean; muted?: boolean };
export type ConversationPreferenceField = "pinned" | "archived" | "muted";

export function useConversationPreferences(actorCode: string | undefined) {
  const { t } = useI18n();
  const { state, getSnapshot, browserAuthEpoch } = useFriendsAccount();
  const localFirst = useLocalFirst();
  const [inflight, setInflight] = useState<Set<string>>(new Set());
  const inflightKeys = useRef(new Set<string>());
  const [failure, setFailure] = useState<{ actor: string; epoch: number; message: string }>();
  const baseValues = state?.profile?.code === actorCode && state?.auth?.signedIn &&
    Array.isArray(state?.conversationPreferences) ? state.conversationPreferences : undefined;
  const useLocalOverlay = Boolean(baseValues && localFirst?.available && localFirst.identity?.actorCode === actorCode);
  const values = baseValues ? (useLocalOverlay ? localFirst!.overlay.preferences : baseValues) : undefined;
  const preferences = values && new Map(values.map(value => [value.key, value]));
  const dialogs = values ? (useLocalOverlay ? localFirst!.overlay.dialogList ?? state?.dialogList : state?.dialogList) : undefined;
  const positions = new Map(dialogs?.map(row => [row.key, row]));
  const directory = new Map((values && state?.agentDirectoryPins)?.map((row, order) => [row.key, { ...row, order }]));
  const ordered = Boolean(dialogs);
  const compare = (left: string | undefined, right: string | undefined, leftTime = 0, rightTime = 0) => {
    const a = positions.get(left ?? ""), b = positions.get(right ?? "");
    return (b?.pinOrder ?? 0) - (a?.pinOrder ?? 0) ||
      Number(Boolean(b?.hasDraft)) - Number(Boolean(a?.hasDraft)) ||
      (b?.activityAt || rightTime) - (a?.activityAt || leftTime) ||
      (left && right ? (left < right ? -1 : left > right ? 1 : 0) : 0);
  };
  const workspaceIds = new Set(state?.conversationPreferenceSources);
  const available = (key?: string): key is string => Boolean(preferences && key &&
    (!key.startsWith("workspace/") || workspaceIds.has(key.split("/")[1]!)));
  const canMute = (key?: string) => state?.conversationMute === true && available(key) &&
    (key.startsWith("direct/") || key.startsWith("group/"));

  // Pending work comes from the persistent intent queue, so a reload keeps
  // the same disabled state until the server has actually accepted it.
  const pending = new Set(inflight);
  if (useLocalOverlay) {
    for (const intent of localFirst!.intents) {
      if (intent.state !== "pending") continue;
      if (intent.kind === "preference") pending.add(intent.targetKey);
      else if (intent.kind === "pin-swap") {
        pending.add(intent.targetKey);
        if (typeof intent.payload.other === "string") pending.add(intent.payload.other);
      }
    }
  }

  const optimistic = useRef<ConversationPreference[] | undefined>(undefined);
  useEffect(() => { optimistic.current = undefined; }, [actorCode, browserAuthEpoch, state?.revision, state?.serviceId]);

  const write = async (key: string, kind: "preference" | "pin-swap", payload: Record<string, unknown>, other?: string) => {
    if (!actorCode || !preferences) return false;
    // Local-first intents are ordered by the durable queue, so quick successive
    // actions must queue instead of being silently dropped as "in flight".
    if (!useLocalOverlay && (inflightKeys.current.has(key) || (other && inflightKeys.current.has(other)))) return false;
    const active = () => getSnapshot().state?.profile?.code === actorCode && getSnapshot().browserAuthEpoch === browserAuthEpoch &&
      getSnapshot().state?.auth?.signedIn === true;
    if (!active()) return false;
    inflightKeys.current.add(key);
    if (other) inflightKeys.current.add(other);
    setInflight(new Set(inflightKeys.current));
    setFailure(undefined);
    try {
      if (useLocalOverlay && localFirst) {
        const queued = await localFirst.enqueue(kind, key, payload);
        if (!active()) return false;
        if (!queued?.intent) {
          setFailure({ actor: actorCode, epoch: browserAuthEpoch, message: t("chatlist.note.localSaveFailed") });
          return false;
        }
        const next = new Map((optimistic.current ?? values ?? []).map(item => [item.key, { ...item }]));
        if (kind === "preference" && typeof payload.field === "string" && typeof payload.value === "boolean") {
          const current = next.get(key) || { key, version: 0, pinned: false, archived: false };
          next.set(key, { ...current, [payload.field]: payload.value, version: (current.version || 0) + 1 });
        }
        optimistic.current = [...next.values()];
        return true;
      }
      // Fallback for isolated callers without the local-first provider.
      const { friendAction } = await import("./friend-api");
      const action = kind === "preference" ? "conversation-preferences-set" : "conversation-pins-swap";
      await friendAction(action, {
        actorCode, key, ...payload,
        version: preferences.get(key)?.version ?? directory.get(key)?.version ?? 0,
        ...(other ? { otherVersion: preferences?.get(other)?.version } : {}),
      });
      return active();
    } catch (error) {
      if (active()) setFailure({ actor: actorCode, epoch: browserAuthEpoch,
        message: error instanceof Error ? error.message : t("chatlist.note.localSaveFailed") });
      return false;
    } finally {
      inflightKeys.current.delete(key);
      if (other) inflightKeys.current.delete(other);
      setInflight(new Set(inflightKeys.current));
    }
  };

  const update = (key: string, field: ConversationPreferenceField, value: boolean) =>
    field === "muted" && !canMute(key) ? Promise.resolve(false) : write(key, "preference", { field, value });
  const swap = (key: string, other: string) =>
    write(key, "pin-swap", { other }, other);
  const latestPreferences = () => optimistic.current
    ?? (useLocalOverlay ? localFirst?.overlay.preferences : getSnapshot().state?.conversationPreferences);
  const intentError = useLocalOverlay
    ? localFirst!.intents.find(intent => intent.state === "error" &&
      (intent.kind === "preference" || intent.kind === "pin-swap"))?.error
    : undefined;
  const error = failure?.actor === actorCode && failure?.epoch === browserAuthEpoch ? failure.message
    : actorCode && intentError ? intentError : undefined;
  const retry = async () => {
    if (!useLocalOverlay || !localFirst) return false;
    setFailure(undefined);
    let retried = false;
    for (const intent of localFirst.intents) {
      if (intent.state !== "error" || (intent.kind !== "preference" && intent.kind !== "pin-swap")) continue;
      const response = await localFirst.requeue(intent.id);
      if (!response) return false;
      retried = true;
    }
    return retried;
  };
  return { actorCode, latestPreferences, preferences, directory, available, canMute, pending, update, ordered, positions, compare, swap, error, retry };
}

export type ConversationOrganization = ReturnType<typeof useConversationPreferences>;
