import { activeLocale, dateTimeFormat, t } from "@agentstudio/i18n";

// Every formatter follows the active language, so a call site passes no locale of its own.
export const peerMessageDay = {
  format: (value: Date | number) => dateTimeFormat(activeLocale(), { dateStyle: "long" }).format(value),
};
export const peerMessageTime = {
  format: (value: Date | number) => dateTimeFormat(activeLocale(), { hour: "2-digit", minute: "2-digit" }).format(value),
};
const peerMessageWeekday = {
  format: (value: Date | number) => dateTimeFormat(activeLocale(), { weekday: "short" }).format(value),
};
const peerMessageDate = {
  format: (value: Date | number) => dateTimeFormat(activeLocale(), { month: "numeric", day: "numeric" }).format(value),
};
const peerMessageYear = {
  format: (value: Date | number) => dateTimeFormat(activeLocale(), { year: "numeric", month: "numeric", day: "numeric" }).format(value),
};

// A list row states when its newest message arrived the way Telegram does: the clock today, yesterday the day before,
// the weekday inside the week, and a date beyond it.
export function inboxTimeLabel(at: number, now = new Date()) {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return "";
  const dayStart = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((dayStart(now) - dayStart(date)) / 86_400_000);
  if (days === 0) return peerMessageTime.format(date);
  if (days === 1) return t("time.yesterday");
  if (days > 1 && days < 7) return peerMessageWeekday.format(date);
  return (date.getFullYear() === now.getFullYear() ? peerMessageDate : peerMessageYear).format(date);
}

export function startsPeerMessageDay(day: Date, previous: Date) {
  return Number.isFinite(day.getTime()) && day.toDateString() !== previous.toDateString();
}

export type TimedSender = { from: string; createdAt: string; agentId?: string };

// A sender's own run stays one block for a quarter of an hour, the way Telegram keeps a burst together;
// a shorter window reads a calm back-and-forth as separate bursts and repeats the avatar every few messages.
export const sequenceWindowMs = 15 * 60_000;

export function webMessagesInSequence(current: TimedSender, previous: TimedSender | undefined) {
  if (!previous || current.from !== previous.from || current.agentId !== previous.agentId) return false;
  const time = new Date(current.createdAt), last = new Date(previous.createdAt);
  const gap = time.getTime() - last.getTime();
  return gap >= 0 && gap <= sequenceWindowMs && !startsPeerMessageDay(time, last);
}

// A receipt can be newer than the next queued timestamp. Only the boundary
// between the local clock and the server clock can run backwards.
export function pendingMessageLayout<T extends { createdAt: string }>(queue: readonly T[], from: string, last?: TimedSender, boundary = false) {
  return queue.map((item, index) => {
    const { createdAt } = item;
    const current = { createdAt, from };
    const prior = queue[index - 1];
    const previous = prior ? { createdAt: prior.createdAt, from } : last;
    const connected = index ? webMessagesInSequence(current, previous)
      : Boolean(!boundary && last && (webMessagesInSequence(current, last) || webMessagesInSequence(last, current)));
    const next = queue[index + 1];
    return {
      item, connected,
      continues: Boolean(next && webMessagesInSequence({ createdAt: next.createdAt, from }, current)),
      startsDay: startsPeerMessageDay(new Date(createdAt), new Date(previous?.createdAt ?? NaN)),
    };
  });
}
