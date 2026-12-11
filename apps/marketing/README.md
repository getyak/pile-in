# Pile In website

Run `pnpm --filter @pile-in/marketing dev` from the repository. Use
`pnpm --filter @pile-in/marketing build` for the standalone static site.
The Vite base is relative, so the same build works on a custom host or a
GitHub Pages project path.

The homepage uses Inter, warm paper, a cobalt table, lilac and a chartreuse
accent. The three imprints in the wordmark are seats. The table is rendered
with Three.js and has a static fallback. The group demo runs entirely in the
browser. Sending, polls and sharing a link illustrate the product with
sample data. The platform links and setup routes describe the official Web
workspace, native apps, paired runners, and custom Friends or Matrix servers.

The English and Simplified Chinese guides are rendered from the Markdown in
`docs/getting-started*.md` during the Vite build. The site publishes them at
`/guide/` and `/guide/zh-cn/`. Edits to either guide trigger the Pages workflow.

The English and Simplified Chinese Agent pages at `/agents/` and
`/agents/zh-cn/` explain how to manage agents, use a friend’s agent, and
share one with a friend. Keep their platform and approval details aligned
with `docs/getting-started*.md` and `docs/personal/friends.md`.

The homepage and guides declare canonical URLs on `https://pilein.im`.
When adding an indexable page, update `public/sitemap.xml` and the build
checks in `seo.test.mjs`. Every sitemap entry carries a `lastmod`; set it
to the date the page's own source last changed (for `/guide/` and
`/guide/zh-cn/`, the later of the template and `docs/getting-started*.md`).
A `lastmod` that does not move when the page changes teaches Google to
ignore it, so do not date the whole file to the build day. After building,
run `node --test apps/marketing/seo.test.mjs` to verify the published HTML
and crawl files.

`public/llms.txt` is the curated overview for language models: one summary
and a link to each canonical page. Keep it in step with the sitemap.

The homepage declares `WebSite` and `Organization` as JSON-LD. It does not
declare `SoftwareApplication` or `FAQPage`: the first needs a price and a
real rating or review before it can earn a rich result, and the second is
limited to authoritative sites. Add them only with those facts in hand.

The share image is a 1200 × 630 crop of
`docs/media/readme-hero.webp`. The installation dialog uses a 144 px WebP
derived from `packages/brand/assets/agentstudio.png`.

The short product film lives beside the site. Use `film/` to change its source.
