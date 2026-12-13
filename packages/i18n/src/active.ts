import { namespaces, type MessageId } from "./catalogs/index.js";
import { defaultLocale, type Locale } from "./locales.js";
import { createTranslator, type Translator } from "./translate.js";
import type { Params } from "./types.js";

let active: Locale = defaultLocale;
const listeners = new Set<() => void>();
const translators = new Map<Locale, Translator<typeof namespaces>>();

/**
 * The language this process renders in. One app owns it, so plain modules can
 * format and translate without a React context. A server that answers several
 * readers at once creates its own translator per request instead of using this.
 */
export function activeLocale(): Locale {
  return active;
}

export function setActiveLocale(locale: Locale): void {
  if (locale === active) return;
  active = locale;
  for (const listener of listeners) listener();
}

export function subscribeActiveLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A translator bound to the active language. */
export function activeTranslator(): Translator<typeof namespaces> {
  let translator = translators.get(active);
  if (!translator) {
    translator = createTranslator({ locale: active, namespaces });
    translators.set(active, translator);
  }
  return translator;
}

/** Translate in the active language; components still need to re-render on a change. */
export function t(id: MessageId, params?: Params): string {
  return activeTranslator().t(id, params);
}
