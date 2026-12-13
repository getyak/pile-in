import { activeLocale, intlTag, isLocale, resolveLocale, setActiveLocale, subscribeActiveLocale, type Locale } from "@agentstudio/i18n";
import type { DesktopLocaleCommand, PersonalDesktopBridge } from "./desktop-contract";

export type LocalePreference = Locale | "system";

// Re-exported for a caller that sets the language directly; the app itself uses setLocalePreference.
// `t` belongs here too: a desktop entry that renders this app's copy must read the language this
// module owns, not pin one of its own.
export { setActiveLocale, t } from "@agentstudio/i18n";

const STORAGE_KEY = "pile-in.locale";

/**
 * Until every namespace is translated, a language Pile In cannot read still
 * gets today's Simplified Chinese instead of a half-translated interface.
 */
const fallbackLocale: Locale = "zh-Hans";

/** Whether this profile already chose a language here, instead of falling back to the default. */
let chosen = false;

function readPreference(): LocalePreference {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "system" || isLocale(stored)) {
      chosen = true;
      return stored;
    }
  } catch {
    // Storage can be unavailable; the default then applies.
  }
  return fallbackLocale;
}

function detectSystemLocale(): Locale {
  if (typeof navigator === "undefined") return fallbackLocale;
  const candidates = navigator.languages?.length ? navigator.languages : [navigator.language];
  return resolveLocale({ candidates: candidates.filter(Boolean), fallback: fallbackLocale });
}

let preference: LocalePreference = readPreference();
let systemLocale: Locale = detectSystemLocale();
const listeners = new Set<() => void>();

function notify() {
  if (typeof document !== "undefined") document.documentElement.lang = intlTag(activeLocale());
  for (const listener of listeners) listener();
}

function publish() {
  const next = preference === "system" ? systemLocale : preference;
  const changed = next !== activeLocale();
  setActiveLocale(next);
  // A real change already reaches the listeners through the subscription below.
  if (!changed) notify();
}

// A language set through the package still re-renders the app and updates <html lang>.
subscribeActiveLocale(notify);

export function localePreference(): LocalePreference {
  return preference;
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setLocalePreference(next: LocalePreference) {
  preference = next;
  chosen = true;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // The choice still applies for this session.
  }
  publish();
  publishDesktopPreference();
}

publish();

function desktopBridge(): PersonalDesktopBridge | undefined {
  return typeof window === "undefined" ? undefined : window.agentStudioPersonal;
}

/** The desktop main process renders its menus, dialogs and notifications in this language. */
function publishDesktopPreference() {
  try {
    const command: DesktopLocaleCommand = { kind: "set", preference };
    void desktopBridge()?.locale?.(command)?.catch(() => {});
  } catch {
    // The choice still applies in this renderer.
  }
}

// A profile that never chose here follows the choice the desktop main process stored; otherwise
// this renderer owns the language and the main process mirrors it.
try {
  const bridge = desktopBridge();
  if (bridge?.locale) {
    void bridge.locale({ kind: "state" }).then(stored => {
      if (stored && !chosen) setLocalePreference(stored);
      else publishDesktopPreference();
    }).catch(() => {});
  }
} catch {
  // No desktop channel: this renderer keeps owning the language on its own.
}

if (typeof window !== "undefined") {
  window.addEventListener("languagechange", () => {
    systemLocale = detectSystemLocale();
    if (preference === "system") publish();
  });
}
