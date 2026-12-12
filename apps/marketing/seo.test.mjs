import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { test } from "node:test";
import { lastChanged, origin, routes as sitemapRoutes } from "./sitemap.mjs";

const routes = sitemapRoutes.map((route) => route.path);
const readOutput = (path) => readFile(new URL(`./dist/${path}`, import.meta.url), "utf8");

test("the sitemap lists only canonical, indexable marketing pages", async () => {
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

test("the sitemap dates every page with its real last change", async () => {
  const sitemap = await readOutput("sitemap.xml");
  const entries = [...sitemap.matchAll(/<url>\s*<loc>([^<]+)<\/loc>(?:\s*<lastmod>([^<]+)<\/lastmod>)?\s*<\/url>/g)]
    .map((match) => ({ loc: match[1], lastmod: match[2] }));
  assert.deepEqual(entries.map((entry) => entry.loc), routes.map((route) => `${origin}/${route}`));

  const expected = sitemapRoutes.map(lastChanged);
  if (expected.includes(null)) {
    // An export or a shallow clone cannot date a page, and a wrong date is worse than none.
    assert.deepEqual(entries.map((entry) => entry.lastmod), entries.map(() => undefined));
    return;
  }
  assert.deepEqual(entries.map((entry) => entry.lastmod), expected);
  for (const date of expected) assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
});

test("llms.txt names the site, summarises it and links every canonical page", async () => {
  const llms = await readOutput("llms.txt");
  assert.match(llms, /^# Pile In\n/);
  assert.match(llms, /^> .+/m);
  for (const route of routes) assert.ok(llms.includes(`](${origin}/${route})`), route);
  assert.ok(llms.includes("](https://github.com/getyak/pile-in)"));
});

test("the homepage declares the site and its publisher as structured data", async () => {
  const home = await readOutput("index.html");
  const json = home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(json, "the homepage has JSON-LD");
  const data = JSON.parse(json);
  const graph = data["@graph"] ?? [data];
  const website = graph.find((node) => node["@type"] === "WebSite");
  const organization = graph.find((node) => node["@type"] === "Organization");
  assert.equal(website?.url, `${origin}/`);
  assert.equal(website?.publisher?.["@id"], organization?.["@id"]);
  assert.equal(organization?.name, "Pile In");
  assert.deepEqual(organization?.sameAs, ["https://github.com/getyak/pile-in"]);
  assert.equal(organization?.logo, `${origin}/pile-in-logo.png`);

  // Google asks for a logo of at least 112 x 112 px.
  const png = await readFile(new URL("./dist/pile-in-logo.png", import.meta.url));
  assert.equal(png.readUInt32BE(12), 0x49484452);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  assert.ok(width >= 112 && height >= 112, `the logo is ${width} x ${height}`);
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

test("the group demo precedes setup and all native captures ship with the site", async () => {
  const html = await readOutput("index.html");
  assert.match(html, /href="#demo" data-testid="marketing-try-demo"/);
  assert.match(html, /id="demo"[\s\S]*id="download"/);
  for (const screen of ["mac", "iphone", "agent-card", "mcp"]) {
    const path = `screens/${screen}.webp`;
    assert.ok(html.includes(path));
    assert.ok((await readOutput(path)).length > 0);
  }
});
