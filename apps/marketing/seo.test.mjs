import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { test } from "node:test";

const origin = "https://pilein.im";
const readOutput = (path) => readFile(new URL(`./dist/${path}`, import.meta.url), "utf8");

test("the sitemap lists only canonical, indexable marketing pages", async () => {
  const routes = ["", "guide/", "guide/zh-cn/"];
  const robots = await readOutput("robots.txt");
  const sitemap = await readOutput("sitemap.xml");
  assert.ok(robots.includes(`Sitemap: ${origin}/sitemap.xml`));
  assert.deepEqual(
    [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]),
    routes.map((route) => `${origin}/${route}`),
  );

  const titles = new Set();
  const descriptions = new Set();
  for (const route of routes) {
    const html = await readOutput(`${route}index.html`);
    const url = `${origin}/${route}`;
    assert.deepEqual(
      [...html.matchAll(/<link rel="canonical" href="([^"]+)">/g)].map((match) => match[1]),
      [url],
    );
    assert.ok(html.includes(`<meta property="og:url" content="${url}">`));
    assert.ok(html.includes(`<meta property="og:image" content="${origin}/pile-in-share.jpg">`));
    assert.doesNotMatch(html, /<meta name="robots"[^>]*noindex/i);
    assert.match(html, /<h1\b[^>]*>.+<\/h1>/);
    titles.add(html.match(/<title>([^<]+)<\/title>/)?.[1]);
    descriptions.add(html.match(/<meta name="description" content="([^"]+)">/)?.[1]);
  }
  assert.equal(titles.size, routes.length);
  assert.equal(descriptions.size, routes.length);
  assert.ok(!titles.has(undefined) && !descriptions.has(undefined));
  assert.ok((await stat(new URL("./dist/pile-in-share.jpg", import.meta.url))).size > 0);
});

test("both setup guides expose reciprocal language alternatives", async () => {
  for (const page of ["guide/index.html", "guide/zh-cn/index.html"]) {
    const html = await readOutput(page);
    assert.deepEqual(
      Object.fromEntries([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)]
        .map((match) => [match[1], match[2]])),
      {
        en: `${origin}/guide/`,
        "zh-CN": `${origin}/guide/zh-cn/`,
        "x-default": `${origin}/guide/`,
      },
    );
  }
});

test("the legacy app redirect is excluded from the search index", async () => {
  const html = await readOutput("app/index.html");
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.ok(html.includes('location.replace("https://app.pilein.im/app" + location.search + location.hash)'));
});
