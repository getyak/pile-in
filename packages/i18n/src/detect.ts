import { defaultLocale, type Locale } from "./locales.js";

const traditionalRegions = ["tw", "hk", "mo"];

/**
 * The shipped language a BCP 47 tag asks for, or null when Pile In does not
 * ship it. Script and region decide between the two Chinese catalogs.
 */
export function matchLocale(tag: string): Locale | null {
  const normalized = tag.trim().toLowerCase().replace(/_/g, "-");
  if (!normalized) return null;
  const [language, ...rest] = normalized.split("-");
  if (language === "zh") {
    if (rest.includes("hant") || rest.some((part) => traditionalRegions.includes(part))) return "zh-Hant";
    return "zh-Hans";
  }
  if (language === "ja") return "ja";
  if (language === "en") return "en";
  return null;
}

/** Tags of an Accept-Language header, most preferred first. */
export function parseAcceptLanguage(header: string): string[] {
  return header
    .split(",")
    .map((part) => {
      const [tag, ...parameters] = part.trim().split(";");
      const quality = parameters
        .map((parameter) => parameter.trim())
        .filter((parameter) => parameter.startsWith("q="))
        .map((parameter) => Number(parameter.slice(2)))[0];
      const weight = typeof quality === "number" && Number.isFinite(quality) ? quality : 1;
      return { tag: (tag ?? "").trim(), quality: weight };
    })
    .filter((entry) => entry.tag !== "" && entry.quality > 0)
    .sort((a, b) => b.quality - a.quality)
    .map((entry) => entry.tag);
}

export type LocaleRequest = {
  /** Tags in preference order, such as navigator.languages. */
  readonly candidates?: readonly string[];
  /** A raw Accept-Language header, used after the candidates. */
  readonly acceptLanguage?: string;
  /** Used when nothing asked for a shipped language. */
  readonly fallback?: Locale;
};

export function resolveLocale(request: LocaleRequest = {}): Locale {
  const tags = [
    ...(request.candidates ?? []),
    ...(request.acceptLanguage ? parseAcceptLanguage(request.acceptLanguage) : []),
  ];
  for (const tag of tags) {
    const matched = matchLocale(tag);
    if (matched) return matched;
  }
  return request.fallback ?? defaultLocale;
}
