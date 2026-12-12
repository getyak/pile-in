import { activeLocale, intlTag, isLocale, resolveLocale, setActiveLocale, type Locale } from "@agentstudio/i18n";

export type LocalePreference = Locale | "system";

// Re-exported so a caller that already imports this module can set the language directly.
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

function publish() {
  setActiveLocale(preference === "system" ? systemLocale : preference);
  if (typeof document !== "undefined") document.documentElement.lang = intlTag(activeLocale());
  for (const listener of listeners) listener();
}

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
