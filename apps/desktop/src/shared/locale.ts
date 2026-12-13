// The desktop's language channel (docs/personal/i18n-design.md §13.2).
//
// The main process owns the language its menus, dialogs and notifications use: it reads
// `Settings.locale` and mirrors the personal workspace's choice, which lives in that renderer's
// `localStorage["pile-in.locale"]`. The retained Matrix runtime has no owner of its own, so it
// adopts the language the main process resolved; its preload exposes that language before the
// page's own modules evaluate, which is why this module reads it on import. `@agentstudio/i18n`
// renders English while no process owns the language, so an entry that reaches the shared
// personal modules without an owner still gets the language Pile In shipped in.
import { activeLocale, isLocale, resolveLocale, setActiveLocale, subscribeActiveLocale, type Locale } from "../../../../packages/i18n/dist/index.js";

// The desktop cannot resolve the package by name, so this module is also where its own
// modules import the translator; that keeps every entry on the instance this module owns.
export { activeLocale, dateTimeFormat, numberFormat, t } from "../../../../packages/i18n/dist/index.js";

export type DesktopLocalePreference = Locale | "system";

/** Pile In ships in Simplified Chinese; a profile that never chose a language keeps it. */
export const defaultDesktopLocale: Locale = "zh-Hans";

let preference: DesktopLocalePreference = defaultDesktopLocale;
let systemLocale: Locale = defaultDesktopLocale;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function publish() {
  const next = preference === "system" ? systemLocale : preference;
  const changed = next !== activeLocale();
  setActiveLocale(next);
  // A real change already reaches the listeners through the subscription below.
  if (!changed) notify();
}

subscribeActiveLocale(notify);

/** The stored choice, or undefined when the profile never made one. */
export function readDesktopLocalePreference(value: unknown): DesktopLocalePreference | undefined {
  return value === "system" || isLocale(value) ? value : undefined;
}

/** The main process takes ownership: a stored choice, or the language Pile In shipped in. */
export function ownDesktopLocale(next: DesktopLocalePreference, system: Locale) {
  preference = next;
  systemLocale = system;
  publish();
}

/** A runtime that receives the already resolved language from the main process adopts it. */
export function adoptDesktopLocale(value: unknown) {
  if (!isLocale(value)) return;
  preference = value;
  systemLocale = value;
  publish();
}

export function desktopLocale(): Locale {
  return preference === "system" ? systemLocale : preference;
}

export function setDesktopLocalePreference(next: DesktopLocalePreference) {
  preference = next;
  publish();
}

/** What the operating system asks for, resolved to a language Pile In ships. */
export function resolveDesktopSystemLocale(candidates: readonly string[]): Locale {
  return resolveLocale({ candidates: [...candidates], fallback: defaultDesktopLocale });
}

export function subscribeDesktopLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// The Matrix runtime's preload runs before the page's modules, so its language is already known
// here; every other entry starts from the language Pile In shipped in.
adoptDesktopLocale((globalThis as { agentRoomMatrixRuntime?: { locale?: unknown } }).agentRoomMatrixRuntime?.locale);
publish();
