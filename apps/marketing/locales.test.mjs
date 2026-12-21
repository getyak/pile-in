import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { locales, missingLocales, pageFile, pagePath, pageUrl, pages } from "./locales.mjs";
import { routes } from "./sitemap.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(root + path, "utf8");

test("every declared page is on disk, in the sitemap and in its own language", async () => {
  const declared = [];
  for (const page of pages) {
    for (const hreflang of page.locales) {
      declared.push(pagePath(page, hreflang));
      const html = await read(pageFile(page, hreflang));
      const locale = locales.find((entry) => entry.hreflang === hreflang);
      assert.ok(locale, hreflang + " is not a declared language");
      assert.match(html, new RegExp('<html lang="' + hreflang + '"'));
      assert.ok(html.includes('<meta property="og:locale" content="' + locale.ogLocale + '">'));
      assert.ok(html.includes('<link rel="canonical" href="' + pageUrl(page, hreflang) + '">'));
    }
  }
  assert.deepEqual(declared.sort(), routes.map((route) => route.path).sort());
});

test("a page with several languages links every one of them, and x-default to English", async () => {
  for (const page of pages.filter((entry) => entry.locales.length > 1)) {
    for (const hreflang of page.locales) {
      const html = await read(pageFile(page, hreflang));
      for (const alternate of page.locales) {
        const link = '<link rel="alternate" hreflang="' + alternate + '" href="' + pageUrl(page, alternate) + '">';
        assert.ok(html.includes(link), pagePath(page, hreflang) + " does not link " + alternate);
      }
      assert.ok(html.includes('<link rel="alternate" hreflang="x-default" href="' + pageUrl(page, "en") + '">'));
    }
  }
});

test("the languages a page still lacks are reported", () => {
  const gaps = pages.map((page) => (page.path || "/") + ": " + missingLocales(page).join(", "));
  assert.equal(gaps.length, pages.length);
  console.log("marketing language gaps:\n  " + gaps.join("\n  "));
});

test("header switches languages within each page", async () => {
  for (const page of pages) {
    for (const locale of page.locales) {
      const url = pageUrl(page, locale);
      const html = await read(pageFile(page, locale));
      const menu = html.match(/<details class="languages".*?<\/details>/s)?.[0];
      assert.ok(menu, url);
      const logo = html.match(/class="wordmark" href="([^"]+)"/)?.[1];
      assert.equal(new URL(logo, url).href, pageUrl(pages[0], locale));
      for (const language of page.locales) {
        const href = menu.match(new RegExp('hreflang="' + language + '" href="([^"]+)"'))?.[1];
        assert.equal(new URL(href, url).href, pageUrl(page, language));
      }
    }
  }
});
