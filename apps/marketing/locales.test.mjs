import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { locales, missingLocales, pageFile, pagePath, pageUrl, pages } from "./locales.mjs";
import { routes } from "./sitemap.mjs";
import { copy, roomMembers } from "./src/demo-copy.js";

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

test("every demo room has its full roster in every published language", () => {
  for (const { hreflang } of locales) {
    const { people, rooms } = copy[hreflang];
    assert.deepEqual(Object.keys(rooms).sort(), Object.keys(roomMembers).sort());
    for (const [name, room] of Object.entries(rooms)) {
      const members = roomMembers[name];
      const speakers = new Set([...room.messages, room.followup].map(([id]) => id));
      assert.deepEqual(new Set(members), speakers, hreflang + " " + name);
      for (const id of members) assert.ok(people[id]?.name && people[id]?.role);
    }
  }
});
