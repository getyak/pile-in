import { describe, expect, it } from "vitest";
import { matchLocale, parseAcceptLanguage, resolveLocale } from "../src/detect.js";

describe("matchLocale", () => {
  it("separates the two Chinese scripts by script and by region", () => {
    expect(matchLocale("zh-Hans")).toBe("zh-Hans");
    expect(matchLocale("zh-CN")).toBe("zh-Hans");
    expect(matchLocale("zh-SG")).toBe("zh-Hans");
    expect(matchLocale("zh")).toBe("zh-Hans");
    expect(matchLocale("zh-Hant")).toBe("zh-Hant");
    expect(matchLocale("zh-TW")).toBe("zh-Hant");
    expect(matchLocale("zh-HK")).toBe("zh-Hant");
    expect(matchLocale("ZH_hant")).toBe("zh-Hant");
  });

  it("matches Japanese and English by language, and nothing else", () => {
    expect(matchLocale("ja-JP")).toBe("ja");
    expect(matchLocale("en-GB")).toBe("en");
    expect(matchLocale("fr-FR")).toBeNull();
    expect(matchLocale("")).toBeNull();
  });
});

describe("parseAcceptLanguage", () => {
  it("orders tags by quality and drops what the reader refused", () => {
    expect(parseAcceptLanguage("ja;q=0.8, en;q=0.9, fr;q=0")).toEqual(["en", "ja"]);
    expect(parseAcceptLanguage("zh-TW,zh;q=0.9")).toEqual(["zh-TW", "zh"]);
  });
});

describe("resolveLocale", () => {
  it("prefers explicit candidates, then the header, then the fallback", () => {
    expect(resolveLocale({ candidates: ["fr-FR", "ja"], acceptLanguage: "en" })).toBe("ja");
    expect(resolveLocale({ candidates: ["fr-FR"], acceptLanguage: "zh-TW" })).toBe("zh-Hant");
    expect(resolveLocale({ candidates: ["fr-FR"] })).toBe("en");
    expect(resolveLocale({ candidates: ["fr-FR"], fallback: "zh-Hans" })).toBe("zh-Hans");
  });
});
