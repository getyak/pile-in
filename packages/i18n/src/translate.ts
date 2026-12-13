import { intlTag, localeChain, type Locale } from "./locales.js";
import type { Message, MessageIdOf, Namespaces, Params, PluralCategory, PluralMessage } from "./types.js";

export type Translator<N extends Namespaces> = {
  readonly locale: Locale;
  /** The message in the active language, or its id when no language has it. */
  t(id: MessageIdOf<N>, params?: Params): string;
  has(id: MessageIdOf<N>): boolean;
};

export type TranslatorOptions<N extends Namespaces> = {
  readonly locale: Locale;
  readonly namespaces: N;
  /** Called with the id of a message no language defines, so a client can report it. */
  readonly onMiss?: (id: string) => void;
};

const pluralRules = new Map<string, Intl.PluralRules>();

function pluralCategory(locale: Locale, count: number): PluralCategory {
  const tag = intlTag(locale);
  let rules = pluralRules.get(tag);
  if (!rules) {
    rules = new Intl.PluralRules(tag);
    pluralRules.set(tag, rules);
  }
  return rules.select(count) as PluralCategory;
}

function isPlural(message: Message): message is PluralMessage {
  return typeof message === "object" && message !== null;
}

export function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? "").filter((name) => name !== "");
}

/** Replaces `{name}` with its parameter and leaves an unknown placeholder in place. */
export function interpolate(text: string, params: Params | undefined): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    return value === undefined ? whole : String(value);
  });
}

export function createTranslator<N extends Namespaces>(options: TranslatorOptions<N>): Translator<N> {
  const { locale, namespaces, onMiss } = options;

  const resolve = (id: string, params: Params | undefined) => {
    const separator = id.indexOf(".");
    if (separator <= 0) return undefined;
    const catalogs = namespaces[id.slice(0, separator)] as
      | Readonly<Record<Locale, Readonly<Record<string, Message | undefined>>>>
      | undefined;
    if (!catalogs) return undefined;
    const key = id.slice(separator + 1);
    for (const candidate of localeChain(locale)) {
      const message = catalogs[candidate]?.[key];
      if (message === undefined) continue;
      const count = params?.["count"];
      const text = isPlural(message)
        ? (typeof count === "number" ? message[pluralCategory(candidate, count)] : undefined) ?? message.other
        : message;
      if (text) return text;
    }
    return undefined;
  };

  return {
    locale,
    t(id, params) {
      const text = resolve(id, params);
      if (text === undefined) {
        onMiss?.(id);
        return id;
      }
      return interpolate(text, params);
    },
    has(id) {
      return resolve(id, undefined) !== undefined;
    },
  };
}
