# Pile In website

Run `pnpm --filter @pile-in/marketing dev` from the repository. Use
`pnpm --filter @pile-in/marketing build` for the standalone static site.
The Vite base is relative, so the same build works on a custom host or a
GitHub Pages project path.

The homepage uses Inter, warm paper, a cobalt table, lilac and a chartreuse
accent. The three imprints in the wordmark are seats. The table is rendered
with Three.js. The preview follows a suggestion, a vote and a saved plan. Reduced motion or Save-Data on first load keeps the CSS table and skips Three.js. The screens below the poll are cropped from native Mac windows and an isolated iPhone chat view on a physical device, with fictional participants and simulated replies. The group demo runs entirely in the
browser. Sending, polls and sharing a link illustrate the product with
sample data. Drafts and unsubmitted poll selections stay with the example
group until the page reloads. Keyboard users can focus the timeline to scroll
through messages and use Escape to return from the Mac installation dialog.
The platform links and setup routes describe the official Web
workspace, native apps, paired runners, and custom Friends or Matrix servers.

The guides are rendered from the Markdown in `docs/getting-started*.md` during
the Vite build, one page per language: `/guide/`, `/guide/zh-cn/`,
`/guide/zh-tw/` and `/guide/ja/`. Edits to any guide trigger the Pages
workflow.

The Agent pages at `/agents/`, `/agents/zh-cn/`, `/agents/zh-tw/` and
`/agents/ja/` explain how to manage agents, use a friend’s agent, and share
one with a friend. Keep their platform and approval details aligned with
`docs/getting-started*.md` and `docs/personal/friends.md`.

The homepage is published in the same four languages at `/`, `/zh-cn/`,
`/zh-tw/` and `/ja/`. Its demo conversation, poll and status messages come
from `src/demo-copy.js`, which the page’s `<html lang>` selects; the static
HTML carries the translated fallback text. Adding a language means adding its
entry there, a page for every route in `locales.mjs`, and the matching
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

The share image is a 1200 × 630 crop of
`docs/media/readme-hero.webp`. The installation dialog uses a 144 px WebP
derived from `packages/brand/assets/agentstudio.png`.

The short product film lives beside the site. Use `film/` to change its source.
