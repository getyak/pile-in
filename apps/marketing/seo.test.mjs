import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { test } from "node:test";

const origin = "https://pilein.im";
const readOutput = (path) => readFile(new URL(`./dist/${path}`, import.meta.url), "utf8");

test("the sitemap lists only canonical, indexable marketing pages", async () => {
  const routes = ["", "guide/", "guide/zh-cn/", "agents/", "agents/zh-cn/"];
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

test("both language pairs expose reciprocal language alternatives", async () => {
  for (const section of ["guide", "agents"]) {
    for (const route of [`${section}/`, `${section}/zh-cn/`]) {
      const html = await readOutput(`${route}index.html`);
      assert.deepEqual(
        Object.fromEntries([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)]
          .map((match) => [match[1], match[2]])),
        {
          en: `${origin}/${section}/`,
          "zh-CN": `${origin}/${section}/zh-cn/`,
          "x-default": `${origin}/${section}/`,
        },
      );
    }
  }
});

test("the legacy app redirect is excluded from the search index", async () => {
  const html = await readOutput("app/index.html");
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.ok(html.includes('location.replace("https://app.pilein.im/app" + location.search + location.hash)'));
});

test("the homepage links to all three answer sections in static HTML", async () => {
  const home = await readOutput("index.html");
  for (const route of ["agents/", "agents/zh-cn/"]) {
    const html = await readOutput(`${route}index.html`);
    for (const id of ["manage", "use-a-friends-agent", "share"]) {
      assert.ok(html.includes(`<h2 id="${id}">`), `${route}#${id}`);
      if (route === "agents/") assert.ok(home.includes(`href="./agents/#${id}"`));
    }
  }
  assert.ok(home.includes('href="./agents/zh-cn/"'));
});
