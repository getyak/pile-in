import { t } from "@agentstudio/i18n";
import { matchesFriendReceipt, type FriendSendReceipt } from "./chat-outbox";
import { chatWebLink } from "./chat-web-link";
export type { FriendSendReceipt } from "./chat-outbox";
import { friendMediaFile, type FriendMediaRef } from "./friend-media";

// Whitespace, control characters, zero-width and bidi format characters all render as nothing, so a draft made
// only of them would reach the reader as an empty bubble. The server refuses the same text.
const blank = /^[\s\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff]*$/;
export const hasVisibleText = (value: string) => !blank.test(value);

export type FriendMessageContent = {
  version: 1;
  parts: readonly { type: string; text?: string; url?: string }[];
};

export type FriendMessageBody = {
  id: string;
  from: string;
  agentId?: string;
  text: string;
  content?: FriendMessageContent;
  outgoingClientId?: string;
  receipt?: FriendSendReceipt;
};

export function confirmedFriendMessage<T extends FriendMessageBody>(
  reply: { message: T; receipt?: FriendSendReceipt }, clientId: string, author: string, receiptRequired: boolean,
) {
  const { message, receipt } = reply;
  if (!message?.id || message.from !== author || message.agentId || (receiptRequired || receipt !== undefined) &&
      !matchesFriendReceipt(receipt, clientId, message.id)) {
    throw new Error(t("friends.error.noDeliveryReceipt"));
  }
  return { ...message, outgoingClientId: clientId, ...(receipt && { receipt }) };
}

export function friendTextPayload(text: string, receiptVersion: number | undefined, media?: FriendMediaRef[]) {
  return receiptVersion === 1 ? { content: { version: 1,
    parts: [...(text ? [{ type: "text", text }] : []), ...(media ?? []).map(file => ({ type: "media", id: file.id }))],
  } } : { text };
}

export function friendMessageDisplay(message: FriendMessageBody, hasImage = false) {
  const parts = message.content?.version === 1 && message.content.parts;
  if (Array.isArray(parts)) {
    const first = parts[0];
    if (parts.some(friendMediaFile)) {
      const caption = parts.find(part => part.type === "text" && typeof part.text === "string");
      return caption?.text ?? (message.text === "[附件]" ? "" : message.text);
    }
    if (parts.length === 1 && first?.type === "link" && typeof first.url === "string" && chatWebLink(first.url)) return first.url;
    if (parts.length === 1 && first?.type === "text" && typeof first.text === "string") return first.text;
    if (hasImage && parts.length === 2 && first?.type === "text" && typeof first.text === "string" &&
        parts[1]?.type === "image") return first.text;
    if (hasImage && parts.length === 1 && first?.type === "image") return "";
  }
  return message.text;
}
