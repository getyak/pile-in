import { describe, expect, it, vi } from "vitest";
import { createTranslator } from "../src/translate.js";
import type { NamespaceCatalogs, Namespaces } from "../src/types.js";

const nav = {
  en: {
    chats: "Chats",
    unread: { one: "{count} unread message", other: "{count} unread messages" },
    englishOnly: "English only",
  },
  "zh-Hans": {
    chats: "聊天",
    unread: { other: "{count} 条未读消息" },
  },
  "zh-Hant": {
    chats: "聊天",
  },
  ja: {
    chats: "チャット",
    unread: { other: "未読メッセージ {count} 件" },
  },
} satisfies NamespaceCatalogs;

const namespaces = { nav };

describe("createTranslator", () => {
  it("answers in the active language", () => {
    expect(createTranslator({ locale: "ja", namespaces }).t("nav.chats")).toBe("チャット");
    expect(createTranslator({ locale: "zh-Hans", namespaces }).t("nav.chats")).toBe("聊天");
  });

  it("falls back through the language chain before English", () => {
    // Traditional Chinese has no unread entry, so it degrades to Simplified, not to English.
    expect(createTranslator({ locale: "zh-Hant", namespaces }).t("nav.unread", { count: 2 })).toBe("2 条未读消息");
    // Nothing but English has englishOnly.
    expect(createTranslator({ locale: "ja", namespaces }).t("nav.englishOnly")).toBe("English only");
  });

  it("picks the plural form the language uses", () => {
    const english = createTranslator({ locale: "en", namespaces });
    expect(english.t("nav.unread", { count: 1 })).toBe("1 unread message");
    expect(english.t("nav.unread", { count: 5 })).toBe("5 unread messages");
    // Japanese has a single form, so every count reads the same way.
    expect(createTranslator({ locale: "ja", namespaces }).t("nav.unread", { count: 1 })).toBe("未読メッセージ 1 件");
  });

  it("keeps an unknown placeholder and reports an unknown message", () => {
    const onMiss = vi.fn();
    // An id no catalog defines is a runtime case: the typed catalog refuses it at compile time.
    const loose = createTranslator({ locale: "en", namespaces: namespaces as unknown as Namespaces, onMiss });
    expect(createTranslator({ locale: "en", namespaces }).t("nav.unread", {})).toBe("{count} unread messages");
    expect(loose.t("nav.missing")).toBe("nav.missing");
    expect(onMiss).toHaveBeenCalledWith("nav.missing");
    expect(loose.has("nav.missing")).toBe(false);
    expect(loose.has("nav.chats")).toBe(true);
  });

  it("reports the language a message was answered in", () => {
    expect(createTranslator({ locale: "zh-Hant", namespaces }).locale).toBe("zh-Hant");
  });
});
