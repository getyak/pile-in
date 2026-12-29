import type { Contact, Message, Thread } from "../src/types";
export function groupReplyBody(text: string): string | undefined;
export function routeGroupMessage(thread: Thread, text: string, agents: Contact[], options: {
  personalGroup: boolean;
  explicitReply?: Message;
  accountGroupReply?: string;
}): {
  mentions: Set<string>;
  plan: { error: string } | { stages: { contactIds: string[] }[] } | null;
  reply?: Message | null;
  focus: Contact | null;
  targets: Contact[];
};
