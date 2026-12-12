// The desktop's language channel: the main process owns the language and a runtime adopts it.
import { afterEach, describe, expect, it, vi } from "vitest";

const globals = globalThis as { agentRoomMatrixRuntime?: { locale?: unknown } };

async function load() {
  vi.resetModules();
  const locale = await import("../src/shared/locale");
  const { t } = await import("../../../packages/i18n/dist/index.js");
  // A shared personal module this app imports by path; it has to read the same language.
  const { matrixContactLabel } = await import("../../personal/src/matrix-contact-preference");
  const labelError = () => {
    try {
      matrixContactLabel("");
    } catch (error) {
      return (error as Error).message;
    }
    return "";
  };
  return { locale, t, labelError };
}

afterEach(() => {
  delete globals.agentRoomMatrixRuntime;
  vi.resetModules();
});

describe("desktop locale channel", () => {
  it("keeps the language Pile In shipped in while nobody owns one", async () => {
    const { locale, t, labelError } = await load();
    expect(locale.defaultDesktopLocale).toBe("zh-Hans");
    expect(locale.desktopLocale()).toBe("zh-Hans");
    expect(t("settings.language")).toBe("语言");
    expect(labelError()).toBe("请输入标签名称");
  });

  it("adopts the language a runtime's preload exposes before its modules evaluate", async () => {
    globals.agentRoomMatrixRuntime = { locale: "ja" };
    const { locale, t, labelError } = await load();
    expect(locale.desktopLocale()).toBe("ja");
    expect(t("settings.language")).toBe("言語");
    expect(labelError()).toBe("タグ名を入力してください");
  });

  it("ignores a language it does not ship", async () => {
    globals.agentRoomMatrixRuntime = { locale: "de-DE" };
    const { locale, labelError } = await load();
    expect(locale.desktopLocale()).toBe("zh-Hans");
    expect(labelError()).toBe("请输入标签名称");
  });

  it("reads only a stored choice it recognises", async () => {
    const { locale } = await load();
    expect(locale.readDesktopLocalePreference("zh-Hant")).toBe("zh-Hant");
    expect(locale.readDesktopLocalePreference("system")).toBe("system");
    expect(locale.readDesktopLocalePreference("de-DE")).toBeUndefined();
    expect(locale.readDesktopLocalePreference(undefined)).toBeUndefined();
    expect(locale.readDesktopLocalePreference(7)).toBeUndefined();
  });

  it("resolves a system choice and follows later changes", async () => {
    const { locale, t, labelError } = await load();
    const seen: string[] = [];
    const stop = locale.subscribeDesktopLocale(() => seen.push(locale.desktopLocale()));
    locale.ownDesktopLocale("system", locale.resolveDesktopSystemLocale(["zh-TW", "en-US"]));
    expect(locale.desktopLocale()).toBe("zh-Hant");
    expect(t("settings.language")).toBe("語言");
    expect(labelError()).toBe("請輸入標籤名稱");
    locale.setDesktopLocalePreference("en");
    expect(locale.desktopLocale()).toBe("en");
    expect(t("settings.language")).toBe("Language");
    expect(labelError()).toBe("Enter a label name");
    stop();
    locale.setDesktopLocalePreference("ja");
    expect(seen).toEqual(["zh-Hant", "en"]);
  });

  it("resolves an unknown system language to the shipped one", async () => {
    const { locale } = await load();
    expect(locale.resolveDesktopSystemLocale(["de-DE"])).toBe("zh-Hans");
  });
});
