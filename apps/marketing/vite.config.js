import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { defineConfig } from "vite";
import { lastChanged, origin, routes } from "./sitemap.mjs";

const fromSite = (path) => fileURLToPath(new URL(path, import.meta.url));
const home = fromSite("./index.html");
const guide = fromSite("./guide/index.html");
const chineseGuide = fromSite("./guide/zh-cn/index.html");
const taiwaneseGuide = fromSite("./guide/zh-tw/index.html");
const japaneseGuide = fromSite("./guide/ja/index.html");
const guideSources = new Map([
  [guide, fromSite("../../docs/getting-started.md")],
  [chineseGuide, fromSite("../../docs/getting-started.zh-CN.md")],
  [taiwaneseGuide, fromSite("../../docs/getting-started.zh-TW.md")],
  [japaneseGuide, fromSite("../../docs/getting-started.ja.md")],
]);

export default defineConfig({
  base: "./",
  build: {
    rolldownOptions: {
      input: [
        home,
        fromSite("./zh-cn/index.html"),
        fromSite("./zh-tw/index.html"),
        fromSite("./ja/index.html"),
        guide,
        chineseGuide,
        taiwaneseGuide,
        japaneseGuide,
        fromSite("./agents/index.html"),
        fromSite("./agents/zh-cn/index.html"),
        fromSite("./agents/zh-tw/index.html"),
        fromSite("./agents/ja/index.html"),
      ],
    },
  },
  plugins: [{
    name: "pile-in-guides",
    async transformIndexHtml(html, { filename }) {
      const source = guideSources.get(filename);
      if (!source) return;
      const markdown = await readFile(source, "utf8");
      const content = micromark(markdown, { extensions: [gfm()], htmlExtensions: [gfmHtml()] });
      return html.replace("<!-- GUIDE_CONTENT -->", () => content);
    },
  }, {
    name: "pile-in-sitemap-dates",
    async closeBundle() {
      const dates = routes.map(lastChanged);
      if (dates.includes(null)) return;
      const byUrl = new Map(routes.map((route, index) => [`${origin}/${route.path}`, dates[index]]));
      const file = fromSite("./dist/sitemap.xml");
      const xml = await readFile(file, "utf8");
      await writeFile(file, xml.replace(/<loc>([^<]+)<\/loc>/g, (loc, url) => (
        byUrl.has(url) ? `${loc}\n    <lastmod>${byUrl.get(url)}</lastmod>` : loc
      )));
    },
  }],
});
