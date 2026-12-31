import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { test } from "node:test";
import { pagePath, pages, pageUrl } from "./locales.mjs";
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

test("every page links every one of its languages, and x-default to English", async () => {
  for (const page of pages) {
    const expected = Object.fromEntries([
      ...page.locales.map((hreflang) => [hreflang, pageUrl(page, hreflang)]),
      ["x-default", pageUrl(page, "en")],
    ]);
    for (const hreflang of page.locales) {
      const html = await readOutput(`${pagePath(page, hreflang)}index.html`);
      assert.deepEqual(
        Object.fromEntries([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)]
          .map((match) => [match[1], match[2]])),
        expected,
        pagePath(page, hreflang),
      );
    }
  }
});

test("the legacy app redirect is excluded from the search index", async () => {
  const html = await readOutput("app/index.html");
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.ok(html.includes('location.replace("https://app.pilein.im/app" + location.search + location.hash)'));
});

test("every homepage links its localized agent workflows", async () => {
  const home = pages.find((page) => page.path === "");
  const agents = pages.find((page) => page.path === "agents/");
  const relative = (homePath, target) => (homePath === "" ? `./${target}` : `../${target}`);
  for (const hreflang of home.locales) {
    const homePath = pagePath(home, hreflang);
    const html = await readOutput(`${homePath}index.html`);
    const own = relative(homePath, pagePath(agents, hreflang));
    for (const id of ["manage", "use-a-friends-agent", "share"]) {
      assert.ok(html.includes(`href="${own}#${id}"`), `${homePath} does not link #${id}`);
    }
    const agentsHtml = await readOutput(`${pagePath(agents, hreflang)}index.html`);
    for (const id of ["manage", "use-a-friends-agent", "share"]) {
      assert.ok(agentsHtml.includes(`<h2 id="${id}">`), `${pagePath(agents, hreflang)}#${id}`);
    }
  }
});

test("the same native tour ships on all four homepages", async () => {
  for (const language of pages[0].locales) {
    const html = await readOutput(pagePath(pages[0], language) + "index.html");
    assert.doesNotMatch(html, /marketing-scenario|Weekend plans|marketing-chat/);
    assert.match(html, /id="demo"[\s\S]*id="download"/);
    for (const name of ["desktop", "iphone", "share", "gateways", "agents", "mcp"]) {
      const path = "tour/" + name + ".webp";
      assert.ok(html.includes(path));
      assert.ok((await readOutput(path)).length > 0);
    }
    for (const lang of pages[0].locales) {
      assert.ok(html.includes("tour/" + lang + ".vtt"));
      assert.match(await readOutput("tour/" + lang + ".vtt"), /^WEBVTT/);
    }
    assert.equal((html.match(/<track [^>]* default>/g) || []).length, 1);
    assert.ok(html.includes(`tour/${language}.vtt" default>`));
    for (const asset of ["pile-in-film.mp4", "pile-in-film-poster.webp"]) {
      assert.ok(html.includes(asset));
      assert.ok((await stat(new URL("./dist/" + asset, import.meta.url))).size > 0);
    }
  }
});

test("download navigation stays localized", async () => {
  for (const language of pages[0].locales) {
    const home = pageUrl(pages[0], language);
    for (const page of pages) {
      const html = await readOutput(pagePath(page, language) + "index.html");
      const href = html.match(/data-testid="marketing-download" href="([^"]+)"/)?.[1];
      assert.equal(new URL(href, pageUrl(page, language)).href, home + "#download");
    }
  }
});

test("advanced setup stays collapsed on homepages and agent pages", async () => {
  const technical = /compatibility build|兼容版|相容版|互換版|connectors\.md|OpenClaw|Grok Bot|WSL|Node\.js|runner\.mjs|marketing-runner/i;
  for (const page of pages.filter((page) => page.path !== "guide/")) {
    for (const language of page.locales) {
      const path = pagePath(page, language);
      const html = await readOutput(path + "index.html");
      const setup = html.match(/<details class="advanced">\s*<summary data-testid="marketing-advanced">([^<]+)<\/summary>(.*?)<\/details>\s*<\/section>/s);
      assert.ok(setup, path + " has a closed setup disclosure");
      if (language === "en") assert.equal(setup[1], "Advanced / Self-hosted setup");
      assert.doesNotMatch(html.replace(setup[0], ""), technical, path);
      assert.match(setup[2], /OpenClaw/);
      assert.match(setup[2], /WSL 2/);
    }
  }
});

test("each homepage offers one direct action per platform before advanced setup", async () => {
  const urls = {
    "mac-install": "https://app.pilein.im/downloads/pile-in-mac",
    "iphone-install": "https://testflight.apple.com/join/tJZmGNks",
    web: "https://app.pilein.im/app",
  };
  const headings = {
    "mac-install": /<h3>macOS<\/h3>/,
    "iphone-install": /<h3>iPhone<\/h3>/,
    web: /<h3>(Web|网页版|網頁版|ウェブ版)<\/h3>/,
  };
  for (const language of pages[0].locales) {
    const html = await readOutput(pagePath(pages[0], language) + "index.html");
    const [clients, setup] = html.split('id="download"')[1].split("</section>")[0].split('<details class="advanced">');
    assert.match(clients, /id="ios-testflight"[\s\S]*iphone-testflight-qr.png/);
    assert.match(clients, /Apple (silicon|芯片|晶片|シリコン)/i);
    assert.match(clients, /iOS 26/);
    const cards = clients.match(/<article\b.*?<\/article>/gs) ?? [];
    assert.equal(cards.length, 3);
    for (const [id, url] of Object.entries(urls)) {
      const card = cards.find((html) => headings[id].test(html));
      assert.ok(card, `${language} missing ${id} card`);
      assert.equal(card.match(/<a /g)?.length, 1);
      assert.ok(card.includes(`data-testid="marketing-${id}" href="${url}"`), id);
    }
    const primary = html.match(/<a [^>]*data-testid="marketing-primary"[^>]*>/)?.[0];
    assert.ok(primary.includes(`href="${urls["mac-install"]}"`));
    assert.ok(primary.includes(`data-ios="${urls["iphone-install"]}"`));
    assert.ok(primary.includes(`data-web="${urls.web}"`));

    assert.match(setup, /id="runner"[\s\S]*Windows · WSL 2[\s\S]*Linux · macOS/);
    for (const [id, url] of Object.entries({
      "runner-setup": "https://app.pilein.im/app?view=agents&amp;setup=runner",
      "runner-archive": "https://app.pilein.im/downloads/pile-in-runner",
      "runner-checksum": "https://app.pilein.im/downloads/pile-in-runner-checksum",
    })) assert.ok(setup.includes(`data-testid="marketing-${id}" href="${url}"`), id);
    for (const text of ["docs/connectors.md#distribution", "Grok Bot", "Node.js 22.13", "wsl --list --verbose", "node runner.mjs doctor"]) {
      assert.ok(setup.includes(text), text);
    }
  }
});
