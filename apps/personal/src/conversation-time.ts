import { activeLocale, dateTimeFormat, t } from "@agentstudio/i18n";

/** Calendar dates in the viewer's local time zone, including across DST changes. */
export function conversationTime(value: string, now = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return t("time.unknown");
  const sameDay = (other: Date) => date.getFullYear() === other.getFullYear() && date.getMonth() === other.getMonth() && date.getDate() === other.getDate();
  if (sameDay(now)) return dateTimeFormat(activeLocale(), { hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameDay(yesterday)) return t("time.yesterday");
  return dateTimeFormat(activeLocale(), { ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}), month: "numeric", day: "numeric" }).format(date);
}
