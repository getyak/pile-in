import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { defineConfig } from "vite";

const fromSite = (path) => fileURLToPath(new URL(path, import.meta.url));
const home = fromSite("./index.html");
const guide = fromSite("./guide/index.html");
const chineseGuide = fromSite("./guide/zh-cn/index.html");
const guideSources = new Map([
  [guide, fromSite("../../docs/getting-started.md")],
  [chineseGuide, fromSite("../../docs/getting-started.zh-CN.md")],
]);

export default defineConfig({
  base: "./",
  build: {
    rolldownOptions: {
      input: [home, guide, chineseGuide, fromSite("./agents/index.html"), fromSite("./agents/zh-cn/index.html")],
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
  }],
});
