/**
 * The languages every Pile In client ships. The order is the order a language
 * picker lists them in; `en` stays first because it is the fallback language.
 */
export const locales = ["en", "zh-Hans", "zh-Hant", "ja"] as const;

export type Locale = (typeof locales)[number];

/** The language a message falls back to when a client cannot detect one. */
export const defaultLocale: Locale = "en";

export type LocaleMetadata = {
  /** BCP 47 tag for <html lang> and Intl formatting. */
  readonly tag: string;
  /** The name a speaker of the language reads it in. */
  readonly nativeName: string;
  /** og:locale of the marketing pages written in this language. */
  readonly ogLocale: string;
  /** Name of the iOS .lproj directory that holds this language. */
  readonly iosRegion: string;
  /** URL segment of the marketing pages; the fallback language lives at the root. */
  readonly pathSegment: string;
  readonly direction: "ltr" | "rtl";
};

export const localeMetadata = {
  en: { tag: "en", nativeName: "English", ogLocale: "en_US", iosRegion: "en", pathSegment: "", direction: "ltr" },
  "zh-Hans": { tag: "zh-Hans", nativeName: "简体中文", ogLocale: "zh_CN", iosRegion: "zh-Hans", pathSegment: "zh-cn", direction: "ltr" },
  "zh-Hant": { tag: "zh-Hant", nativeName: "繁體中文", ogLocale: "zh_TW", iosRegion: "zh-Hant", pathSegment: "zh-tw", direction: "ltr" },
  ja: { tag: "ja", nativeName: "日本語", ogLocale: "ja_JP", iosRegion: "ja", pathSegment: "ja", direction: "ltr" },
} as const satisfies Readonly<Record<Locale, LocaleMetadata>>;

/**
 * Languages tried, in order, when a message is missing from the active one.
 * Traditional Chinese readers can read Simplified Chinese, so an unfinished
 * Traditional catalog degrades to the finished Simplified one before English.
 */
export const fallbacks = {
  en: [],
  "zh-Hans": ["en"],
  "zh-Hant": ["zh-Hans", "en"],
  ja: ["en"],
} as const satisfies Readonly<Record<Locale, readonly Locale[]>>;

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}

/** The active language followed by every language a missing message may come from. */
export function localeChain(locale: Locale): readonly Locale[] {
  return [locale, ...fallbacks[locale]];
}

/** The tag Intl formatters and <html lang> use for a language. */
export function intlTag(locale: Locale): string {
  return localeMetadata[locale].tag;
}
