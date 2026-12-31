# Pile In website

Run `pnpm --filter @pile-in/marketing dev` from the repository. Use
`pnpm --filter @pile-in/marketing build` for the standalone static site.
The Vite base is relative, so the same build works on a custom host or a
GitHub Pages project path.

The homepage uses real Mac and iPhone captures in `public/tour`. The Mac
profile is isolated and runs Claude Code with a public DeepWiki query. The
iPhone shows Codex in a different conversation. The share crop excludes
the QR code. Check captures for private data before publishing. An available
connector does not imply a configured agent or permission to share it.

The guides are rendered from the Markdown in `docs/getting-started*.md` during
the Vite build, one page per language: `/guide/`, `/guide/zh-cn/`,
`/guide/zh-tw/` and `/guide/ja/`. Edits to any guide trigger the Pages
workflow.

The Agent pages at `/agents/`, `/agents/zh-cn/`, `/agents/zh-tw/` and
`/agents/ja/` explain how to manage agents, use a friend’s agent, and share
one with a friend. Keep their platform and approval details aligned with
`docs/getting-started*.md` and `docs/personal/friends.md`.

The homepage is published in the same four languages at `/`, `/zh-cn/`,
`/zh-tw/` and `/ja/`. The sticky header keeps the language switcher on the same page.
Keep its height in sync with the document scroll padding so direct links land
below the navigation. Product captures animate once. With reduced motion,
navigation and images appear immediately.
Adding a language means adding a caption track, a page for each route
in `locales.mjs`, and the matching
`sitemap.mjs`, `public/sitemap.xml`, `public/llms.txt` and `vite.config.js`
entries.

The homepage and guides declare canonical URLs on `https://pilein.im`.
`sitemap.mjs` lists every indexable page with the sources that carry its
content: the page template and, for the guides, the Markdown it renders.
Shared CSS and scripts are not listed, so restyling the site does not move a
date. When adding an indexable page, update it, `public/sitemap.xml` and the
build checks in `seo.test.mjs` together.

The build adds each page's `lastmod` from the last commit that changed those
sources, so a date is never hand-written and never goes stale. A shallow
clone or an export cannot date a page; the build then ships the sitemap
undated, because a date that does not move when the page changes teaches
Google to ignore the field. After building, run
`node --test apps/marketing/seo.test.mjs` to verify the published HTML and
crawl files.

`public/llms.txt` is the curated overview for language models: one summary
and a link to each canonical page. Keep it in step with the sitemap.

The homepage declares `WebSite` and `Organization` as JSON-LD. Its
`logo` is `public/pile-in-logo.png`, a 256 × 256 copy of
`packages/brand/assets/pile-in.png`; Google asks for at least 112 × 112,
which the 72 × 72 favicon does not meet. The homepage does not declare
`SoftwareApplication` or `FAQPage`: the first needs a price and a real
rating or review before it can earn a rich result, and the second is limited
to authoritative sites. Add them only with those facts in hand.

The share image is a 1200 × 630 preview of the Mac and iPhone.
The single English walkthrough is `public/pile-in-film.mp4`. Its WebVTT
captions are in `public/tour`. See `film/README.md` for capture notes.

Every header links to the localized homepage at `#download`. Give each
platform one action matching the hero. Mac downloads the Apple silicon Core
ZIP via `https://app.pilein.im/downloads/pile-in-mac`, iPhone opens the
TestFlight invitation (also available by QR), and Web opens the app.

Keep compatibility-only connectors, migration precautions and optional Runner
setup in the closed “Advanced / Self-hosted setup” disclosure on homepages
and Agent pages. The full setup guide is separate. Preserve `#ios-testflight`
and the direct `#runner` link into the disclosure. Check `docs/connectors.md`
and `docs/personal/paired-runner.md` when changing these instructions.
