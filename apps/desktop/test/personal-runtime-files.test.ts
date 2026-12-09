import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The desktop main process copies the personal server modules it needs into out/main/personal. A module
// that a copied file imports while it loads but the copy list omits only fails when the packaged app starts,
// so this keeps the list and those imports in step. A module that is imported on demand is left out on
// purpose: the desktop never starts the standalone friends service that reaches them, so they are not copied.
const config = readFileSync(new URL("../electron.vite.config.ts", import.meta.url), "utf8");
const server = new URL("../../personal/server/", import.meta.url);
const copied = new Set([...config.matchAll(/["']([\w.-]+\.mjs)["']/g)].map(match => match[1]));

it("copies every personal server module the copied ones import while they load", () => {
  const missing = new Map<string, string[]>();
  const seen = new Set<string>();
  const visit = (file: string) => {
    const path = new URL(file, server);
    if (seen.has(file) || !existsSync(path)) return;
    seen.add(file);
    const source = readFileSync(path, "utf8");
    for (const match of source.matchAll(/from\s+["']\.\/([\w.-]+\.mjs)["']/g)) {
      if (!copied.has(match[1])) missing.set(match[1], [...(missing.get(match[1]) ?? []), file]);
      visit(match[1]);
    }
  };
  for (const file of copied) visit(file);
  expect([...missing].map(([file, from]) => `${file} imported by ${from.join(", ")}`)).toEqual([]);
});
