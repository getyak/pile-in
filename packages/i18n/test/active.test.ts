import { describe, expect, it } from "vitest";
import { activeLocale, activeTranslator, setActiveLocale, subscribeActiveLocale, t } from "../src/active.js";

describe("the active language", () => {
  it("starts at the fallback language and follows a change", () => {
    setActiveLocale("en");
    expect(activeLocale()).toBe("en");
    expect(t("nav.chats")).toBe("Chats");
    setActiveLocale("ja");
    expect(activeLocale()).toBe("ja");
    expect(t("nav.chats")).toBe("チャット");
    setActiveLocale("en");
  });

  it("notifies subscribers once per real change", () => {
    setActiveLocale("en");
    let calls = 0;
    const unsubscribe = subscribeActiveLocale(() => { calls += 1; });
    setActiveLocale("en");
    expect(calls).toBe(0);
    setActiveLocale("zh-Hans");
    expect(calls).toBe(1);
    unsubscribe();
    setActiveLocale("en");
    expect(calls).toBe(1);
  });

  it("keeps one translator per language", () => {
    setActiveLocale("en");
    expect(activeTranslator()).toBe(activeTranslator());
    setActiveLocale("en");
  });
});
