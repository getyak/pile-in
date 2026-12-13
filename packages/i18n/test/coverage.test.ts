import { describe, expect, it } from "vitest";
import { coverage, coverageSummary } from "../src/coverage.js";
import { namespaces } from "../src/catalogs/index.js";
import { serverNamespaces } from "../src/catalogs/server/index.js";
import type { NamespaceCatalogs } from "../src/types.js";

describe("shipped catalogs", () => {
  it("cover server messages and preserve all placeholders in every language", () => {
    expect(coverage(serverNamespaces)).toEqual([]);
  });

  it("translate every message into every shipped language", () => {
    expect(coverage(namespaces)).toEqual([]);
  });

  it("report the same number of messages per language", () => {
    const summary = coverageSummary(namespaces);
    const totals = new Set(Object.values(summary).map((entry) => entry.total));
    expect(totals.size).toBe(1);
    for (const entry of Object.values(summary)) expect(entry.translated).toBe(entry.total);
  });
});

describe("coverage", () => {
  const broken = {
    en: { greeting: "Hello {name}", farewell: "Bye" },
    "zh-Hans": { greeting: "你好 {name}", farewell: "" },
    "zh-Hant": { greeting: "你好" },
    ja: { greeting: "こんにちは {user}", farewell: "さようなら", extra: "余分" },
  } satisfies NamespaceCatalogs;

  it("names the language, the message and what is wrong", () => {
    const issues = coverage({ demo: broken });
    expect(issues).toContainEqual({ id: "demo.greeting", locale: "zh-Hant", kind: "placeholder", detail: "missing {name}" });
    expect(issues).toContainEqual({ id: "demo.greeting", locale: "ja", kind: "placeholder", detail: "missing {name}; unexpected {user}" });
    expect(issues).toContainEqual({ id: "demo.farewell", locale: "zh-Hans", kind: "empty", detail: "blank text" });
    expect(issues).toContainEqual({ id: "demo.extra", locale: "ja", kind: "missing", detail: "not defined in en" });
  });
});
