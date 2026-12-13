import { locales, type Locale } from "./locales.js";
import { placeholders } from "./translate.js";
import type { Message, Namespaces } from "./types.js";

export type CoverageIssue = {
  /** `namespace.key` of the message. */
  readonly id: string;
  readonly locale: Locale;
  readonly kind: "missing" | "empty" | "placeholder";
  readonly detail: string;
};

function texts(message: Message): string[] {
  if (typeof message === "string") return [message];
  return Object.values(message).filter((value): value is string => typeof value === "string");
}

/**
 * Every way a catalog can be incomplete: a language without the message, a
 * blank translation, or a translation whose `{placeholders}` differ from the
 * English source. Types already refuse missing keys in a typed catalog; this
 * also covers generated catalogs and keeps the failure readable in CI.
 */
export function coverage(namespaces: Namespaces): CoverageIssue[] {
  const issues: CoverageIssue[] = [];
  for (const [name, catalogs] of Object.entries(namespaces)) {
    const source = catalogs.en as Readonly<Record<string, Message | undefined>>;
    for (const key of Object.keys(source)) {
      const id = name + "." + key;
      const expected = new Set(texts(source[key] ?? "").flatMap(placeholders));
      for (const locale of locales) {
        const catalog = catalogs[locale] as Readonly<Record<string, Message | undefined>>;
        const message = catalog[key];
        if (message === undefined) {
          issues.push({ id, locale, kind: "missing", detail: "no entry in this language" });
          continue;
        }
        const values = texts(message);
        if (values.length === 0 || values.some((value) => value.trim() === "")) {
          issues.push({ id, locale, kind: "empty", detail: "blank text" });
          continue;
        }
        const actual = new Set(values.flatMap(placeholders));
        const missing = [...expected].filter((name) => !actual.has(name));
        const extra = [...actual].filter((name) => !expected.has(name));
        if (missing.length > 0 || extra.length > 0) {
          const detail = [
            missing.length > 0 ? "missing {" + missing.join("}, {") + "}" : "",
            extra.length > 0 ? "unexpected {" + extra.join("}, {") + "}" : "",
          ].filter((part) => part !== "").join("; ");
          issues.push({ id, locale, kind: "placeholder", detail });
        }
      }
    }
    for (const locale of locales) {
      const catalog = catalogs[locale] as Readonly<Record<string, Message | undefined>>;
      for (const key of Object.keys(catalog)) {
        if (!(key in source)) issues.push({ id: name + "." + key, locale, kind: "missing", detail: "not defined in en" });
      }
    }
  }
  return issues;
}

/** A per-language count of translated messages, for reports and progress notes. */
export function coverageSummary(namespaces: Namespaces): Record<Locale, { translated: number; total: number }> {
  const summary = Object.fromEntries(locales.map((locale) => [locale, { translated: 0, total: 0 }])) as Record<
    Locale,
    { translated: number; total: number }
  >;
  for (const catalogs of Object.values(namespaces)) {
    const source = catalogs.en as Readonly<Record<string, Message | undefined>>;
    for (const key of Object.keys(source)) {
      for (const locale of locales) {
        const entry = summary[locale];
        entry.total += 1;
        const catalog = catalogs[locale] as Readonly<Record<string, Message | undefined>>;
        if (catalog[key] !== undefined) entry.translated += 1;
      }
    }
  }
  return summary;
}
