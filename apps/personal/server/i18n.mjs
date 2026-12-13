// Request-scoped language for the personal server (docs/personal/i18n-design.md §13.1).
//
// The server has no account-level language field, so a request states the language its client is
// rendering in. `Accept-Language` is the header: it is CORS-safelisted, so a cross-origin client
// does not have to preflight, and the server only honours it when it is exactly one of the
// languages Pile In ships — a browser's own `en-US,en;q=0.9` is ignored. Anything without a
// request (background work, scheduled jobs) and every persisted text keeps the language Pile In
// shipped in.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createTranslator, isLocale, namespaces, serverNamespaces } from '@agentstudio/i18n';

// The server answers with its own namespaces; the client ones stay available so a
// shared message id keeps one wording everywhere.
const catalogs = { ...namespaces, ...serverNamespaces };

const fallbackLocale = 'zh-Hans';
const storage = new AsyncLocalStorage();
const translators = new Map();

function translatorFor(locale) {
  let translator = translators.get(locale);
  if (!translator) {
    translator = createTranslator({ locale, namespaces: catalogs });
    translators.set(locale, translator);
  }
  return translator;
}

/** The language this request asked for; the shipped one when no request owns the call. */
export function activeServerLocale() {
  return storage.getStore() ?? fallbackLocale;
}

/** The message in the language this request asked for. */
export function t(id, params) {
  return translatorFor(activeServerLocale()).t(id, params);
}

/** The BCP 47 tag for the language this request asked for, for an HTML `lang` attribute. */
export function serverHtmlLang() {
  const locale = activeServerLocale();
  return locale === 'zh-Hant' ? 'zh-TW' : locale === 'zh-Hans' ? 'zh-CN' : locale;
}

/** Runs one request in the language its client is rendering in. */
export function withRequestLocale(headers, run) {
  const requested = headers?.['accept-language'];
  const value = Array.isArray(requested) ? requested[0] : requested;
  return storage.run(isLocale(value) ? value : fallbackLocale, run);
}
