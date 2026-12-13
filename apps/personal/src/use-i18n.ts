import { useSyncExternalStore } from "react";
import { activeLocale, t } from "@agentstudio/i18n";
import { localePreference, setLocalePreference, subscribeLocale, type LocalePreference } from "./i18n";

/** The active language, the stored preference and a translator bound to that language. */
export function useI18n() {
  const locale = useSyncExternalStore(subscribeLocale, activeLocale, activeLocale);
  const preference = useSyncExternalStore(subscribeLocale, localePreference, localePreference);
  return { locale, preference, setPreference: setLocalePreference, t };
}

export type { LocalePreference };
