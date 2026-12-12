import { activeLocale, intlTag, isLocale, resolveLocale, setActiveLocale, subscribeActiveLocale, type Locale } from "@agentstudio/i18n";

export type LocalePreference = Locale | "system";

// Re-exported for a caller that sets the language directly; the app itself uses setLocalePreference.
export { setActiveLocale } from "@agentstudio/i18n";

const STORAGE_KEY = "pile-in.locale";

/**
 * Until every namespace is translated, a language Pile In cannot read still
 * gets today's Simplified Chinese instead of a half-translated interface.
 */
const fallbackLocale: Locale = "zh-Hans";

function readPreference(): LocalePreference {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "system" || isLocale(stored)) return stored;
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
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // The choice still applies for this session.
  }
  publish();
}

publish();

if (typeof window !== "undefined") {
  window.addEventListener("languagechange", () => {
    systemLocale = detectSystemLocale();
    if (preference === "system") publish();
  });
}
