// The languages the marketing site publishes and the pages each one has.
// A page without a language is a gap to close, not an error: the tests check
// that what is declared here matches what is on disk and in the sitemap.

export const origin = "https://pilein.im";

export const locales = [
  { hreflang: "en", pathSegment: "", ogLocale: "en_US" },
  { hreflang: "zh-CN", pathSegment: "zh-cn", ogLocale: "zh_CN" },
  { hreflang: "zh-TW", pathSegment: "zh-tw", ogLocale: "zh_TW" },
  { hreflang: "ja", pathSegment: "ja", ogLocale: "ja_JP" },
];

export const pages = [
  { path: "", locales: ["en", "zh-CN", "zh-TW", "ja"] },
  { path: "guide/", locales: ["en", "zh-CN", "zh-TW", "ja"] },
  { path: "agents/", locales: ["en", "zh-CN", "zh-TW", "ja"] },
];

const localeEntry = (hreflang) => locales.find((entry) => entry.hreflang === hreflang);

/** The URL path of one page in one language; the fallback language keeps the page path. */
export function pagePath(page, hreflang) {
  const segment = localeEntry(hreflang)?.pathSegment ?? "";
  return segment === "" ? page.path : page.path + segment + "/";
}

export const pageFile = (page, hreflang) => "apps/marketing/" + pagePath(page, hreflang) + "index.html";
export const pageUrl = (page, hreflang) => origin + "/" + pagePath(page, hreflang);

/** Languages a page is still missing, for the gap report. */
export function missingLocales(page) {
  return locales.map((entry) => entry.hreflang).filter((hreflang) => !page.locales.includes(hreflang));
}
