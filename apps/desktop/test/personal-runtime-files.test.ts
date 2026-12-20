import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { copiedRuntimeFiles, bundledRuntimeFiles } from "../../personal/server/runtime-manifest.mjs";

// The desktop main process copies or builds the personal server modules listed
// in runtime-manifest.mjs into out/main/personal. A module that a listed file
// imports while it loads but the manifest omits only fails when the packaged
// app starts, so this keeps the manifest and those imports in step.
const runtimeFiles = [...copiedRuntimeFiles, ...bundledRuntimeFiles];
const server = new URL("../../personal/server/", import.meta.url);

it("lists every packaged personal server module and every static relative import it needs", () => {
  expect(new Set(runtimeFiles).size).toBe(runtimeFiles.length);
  const listed = new Set(runtimeFiles);
  const missing = new Map<string, string[]>();
  const seen = new Set<string>();
  const visit = (file: string) => {
    const path = new URL(file, server);
    if (seen.has(file)) return;
    expect(existsSync(path), file).toBe(true);
    seen.add(file);
    const source = readFileSync(path, "utf8");
    const patterns = [/from\s+["']\.\/([\w.-]+\.mjs)["']/g, /^\s*import\s*["']\.\/([\w.-]+\.mjs)["']/gm];
    for (const pattern of patterns) for (const match of source.matchAll(pattern)) {
      const name = match[1]!;
      if (!listed.has(name)) missing.set(name, [...(missing.get(name) ?? []), file]);
      visit(name);
    }
  };
  for (const file of runtimeFiles) visit(file);
  expect([...missing].map(([file, from]) => `${file} imported by ${from.join(", ")}`)).toEqual([]);
});
