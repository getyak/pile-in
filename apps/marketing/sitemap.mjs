import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const origin = "https://pilein.im";

// Every indexable page, with the sources it is rendered from. The sitemap in
// public/ lists the same paths in the same order.
export const routes = [
  { path: "", sources: ["apps/marketing/index.html"] },
  { path: "zh-cn/", sources: ["apps/marketing/zh-cn/index.html"] },
  { path: "zh-tw/", sources: ["apps/marketing/zh-tw/index.html"] },
  { path: "ja/", sources: ["apps/marketing/ja/index.html"] },
  { path: "guide/", sources: ["apps/marketing/guide/index.html", "docs/getting-started.md"] },
  { path: "guide/zh-cn/", sources: ["apps/marketing/guide/zh-cn/index.html", "docs/getting-started.zh-CN.md"] },
  { path: "guide/zh-tw/", sources: ["apps/marketing/guide/zh-tw/index.html", "docs/getting-started.zh-TW.md"] },
  { path: "guide/ja/", sources: ["apps/marketing/guide/ja/index.html", "docs/getting-started.ja.md"] },
  { path: "agents/", sources: ["apps/marketing/agents/index.html"] },
  { path: "agents/zh-cn/", sources: ["apps/marketing/agents/zh-cn/index.html"] },
  { path: "agents/zh-tw/", sources: ["apps/marketing/agents/zh-tw/index.html"] },
  { path: "agents/ja/", sources: ["apps/marketing/agents/ja/index.html"] },
];

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

const git = (args) => execFileSync("git", args, {
  cwd: repositoryRoot,
  encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"],
}).trim();

// The date a page last changed, or null when the history cannot answer it: an
// export has no history, and a shallow clone dates every file to its one commit.
// A wrong date is worse than none, because Google learns to ignore the field.
export const lastChanged = (route) => {
  try {
    if (git(["rev-parse", "--is-shallow-repository"]) !== "false") return null;
    const dates = route.sources.map((source) => git(["log", "-1", "--format=%cs", "--", source]));
    if (dates.some((date) => !/^\d{4}-\d{2}-\d{2}$/.test(date))) return null;
    return dates.sort().at(-1);
  } catch {
    return null;
  }
};
