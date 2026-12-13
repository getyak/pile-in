import { t } from "@agentstudio/i18n";
import { api, RequestError } from "./api";
import type { FriendsState } from "./Friends";

export const friendAction = <T,>(action: string, payload: Record<string, unknown> = {}) => api<T>("/friends", { action, ...payload });
export const friendError = (error: unknown) => error instanceof Error ? error.message : t("friendsign.error.unreachable");

const decisionStates = { accept: "accepted", decline: "declined", withdraw: "withdrawn", remove: "removed" } as const;
export type FriendDecision = keyof typeof decisionStates;
export type FriendDecisionReply = { relationship?: FriendsState["relationships"][number] };

export function readFriendDecision(reply: FriendDecisionReply, code: string, version: number, decision: FriendDecision) {
  const receipt = reply?.relationship;
  if (receipt?.person?.code !== code || typeof receipt.person.name !== "string" ||
      receipt.state !== decisionStates[decision] || receipt.version !== version + 1 ||
      !["incoming", "outgoing"].includes(receipt.direction) || !["code", "invite"].includes(receipt.source)) {
    throw new RequestError(t("friendsign.error.noReceipt"), "friends_invalid_response", 200);
  }
  return receipt;
}
