export const peerMessageDay = new Intl.DateTimeFormat("zh-CN", { dateStyle: "long" });
export const peerMessageTime = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" });
const peerMessageWeekday = new Intl.DateTimeFormat("zh-CN", { weekday: "short" });
const peerMessageDate = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" });
const peerMessageYear = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "numeric", day: "numeric" });

// A list row states when its newest message arrived the way Telegram does: the clock today, 昨天 the day before,
// the weekday inside the week, and a date beyond it.
export function inboxTimeLabel(at: number, now = new Date()) {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return "";
  const dayStart = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((dayStart(now) - dayStart(date)) / 86_400_000);
  if (days === 0) return peerMessageTime.format(date);
  if (days === 1) return "昨天";
  if (days > 1 && days < 7) return peerMessageWeekday.format(date);
  return (date.getFullYear() === now.getFullYear() ? peerMessageDate : peerMessageYear).format(date);
}

export function startsPeerMessageDay(day: Date, previous: Date) {
  return Number.isFinite(day.getTime()) && day.toDateString() !== previous.toDateString();
}
