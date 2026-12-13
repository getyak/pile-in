export { defaultLocale, fallbacks, intlTag, isLocale, localeChain, localeMetadata, locales, type Locale, type LocaleMetadata } from "./locales.js";
export { matchLocale, parseAcceptLanguage, resolveLocale, type LocaleRequest } from "./detect.js";
export { createTranslator, interpolate, placeholders, type Translator, type TranslatorOptions } from "./translate.js";
export { dateTimeFormat, numberFormat } from "./format.js";
export { coverage, coverageSummary, type CoverageIssue } from "./coverage.js";
export { activeLocale, activeTranslator, setActiveLocale, subscribeActiveLocale, t } from "./active.js";
export type { Catalog, Message, MessageIdOf, NamespaceCatalogs, Namespaces, Params, PluralCategory, PluralMessage } from "./types.js";
export { namespaces, type MessageId } from "./catalogs/index.js";
export { serverNamespaces, type ServerMessageId } from "./catalogs/server/index.js";
