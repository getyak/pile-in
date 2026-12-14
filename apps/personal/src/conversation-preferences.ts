import { useRef, useState } from "react";
import { useI18n } from "./use-i18n";
import { RequestError } from "./api";
import { friendAction, friendError } from "./friend-api";
import { useFriendsAccount } from "./FriendsAccount";

export type ConversationPreference = { key: string; version: number; pinned: boolean; archived: boolean; muted?: boolean };
export type ConversationPreferenceField = "pinned" | "archived" | "muted";

export function useConversationPreferences(actorCode: string | undefined) {
  const { t } = useI18n();
  const { state, getSnapshot, refresh, browserAuthEpoch } = useFriendsAccount();
  const [pending, setPending] = useState<Set<string>>(new Set());
  const pendingKeys = useRef(new Set<string>());
  const [failure, setFailure] = useState<{ actor: string; message: string }>();
  const values = state?.profile?.code === actorCode && state?.auth?.signedIn ? state.conversationPreferences : undefined;
  const preferences = values && new Map(values.map(value => [value.key, value]));
  const dialogs = values && state?.dialogList;
  const positions = new Map(dialogs?.map(row => [row.key, row]));
  const directory = new Map((values && state?.agentDirectoryPins)?.map((row, order) => [row.key, { ...row, order }]));
  const ordered = Boolean(dialogs);
  const compare = (left: string | undefined, right: string | undefined, leftTime = 0, rightTime = 0) => {
    const a = positions.get(left ?? ""), b = positions.get(right ?? "");
    return (b?.pinOrder ?? 0) - (a?.pinOrder ?? 0) ||
      Number(Boolean(b?.hasDraft)) - Number(Boolean(a?.hasDraft)) ||
      (b?.activityAt ?? rightTime) - (a?.activityAt ?? leftTime) ||
      (left && right ? (left < right ? -1 : left > right ? 1 : 0) : 0);
  };
  const neighbor = (key: string, direction: -1 | 1) => {
    const pins = dialogs?.filter(row => row.pinOrder && preferences?.get(row.key)?.archived === preferences?.get(key)?.archived);
    const index = pins?.findIndex(row => row.key === key) ?? -1;
    return index < 0 ? undefined : pins?.[index + direction]?.key;
  };
  const workspaceIds = new Set(state?.conversationPreferenceSources);
  const available = (key?: string): key is string => Boolean(preferences && key &&
    (!key.startsWith("workspace/") || workspaceIds.has(key.split("/")[1]!)));
  const canMute = (key?: string) => state?.conversationMute === true && available(key) &&
    (key.startsWith("direct/") || key.startsWith("group/"));

  const write = async (key: string, action: string, fields: Record<string, unknown>, other?: string) => {
    if (!actorCode || !preferences || pendingKeys.current.has(key) || (other && pendingKeys.current.has(other))) return false;
    const active = () => getSnapshot().state?.profile?.code === actorCode && getSnapshot().browserAuthEpoch === browserAuthEpoch;
    if (!active()) return false;
    pendingKeys.current.add(key);
    if (other) pendingKeys.current.add(other);
    setPending(new Set(pendingKeys.current));
    setFailure(undefined);
    try {
      await friendAction(action, {
        actorCode, key, ...fields, version: preferences.get(key)?.version ?? directory.get(key)?.version ?? 0,
      });
      if (active()) await refresh({ fresh: true });
      return active();
    } catch (error) {
      if (active()) {
        await refresh({ fresh: true });
        if (active()) setFailure({ actor: actorCode, message: error instanceof RequestError && error.code === "friend_state_changed"
          ? t("friends.error.conversationChanged") : friendError(error) });
      }
      return false;
    } finally {
      pendingKeys.current.delete(key);
      if (other) pendingKeys.current.delete(other);
      setPending(new Set(pendingKeys.current));
    }
  };

  const update = (key: string, field: ConversationPreferenceField, value: boolean) =>
    field === "muted" && !canMute(key) ? Promise.resolve(false) : write(key, "conversation-preferences-set", { field, value });
  const swap = (key: string, other: string) =>
    write(key, "conversation-pins-swap", { other, otherVersion: preferences?.get(other)?.version }, other);
  return { actorCode, preferences, directory, available, canMute, pending, update, ordered, positions, compare, neighbor, swap, error: failure?.actor === actorCode ? failure?.message : undefined };
}

export type ConversationOrganization = ReturnType<typeof useConversationPreferences>;
