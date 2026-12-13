import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { setActiveLocale } from "../apps/personal/src/i18n.ts";
import { controlCharacterPattern, controlCharactersNotice, hasControlCharacters, stripControlCharacters } from "../apps/personal/src/composer-text.ts";

beforeEach(() => setActiveLocale("zh-Hans"));
import { controlCharacterPattern as serverPattern, hasControlCharacters as serverHas, stripControlCharacters as serverStrip } from "../apps/personal/server/message-control.mjs";

test("names the control characters a draft may not carry", () => {
  assert.equal(hasControlCharacters("你好\u0007世界"), true);
  assert.equal(hasControlCharacters("你好\u007f世界"), true);
  assert.equal(hasControlCharacters("你好\t世界\n第二行\r"), false);
  assert.equal(hasControlCharacters("你好世界"), false);
});

test("removes only the control characters and keeps the rest of the draft", () => {
  assert.equal(stripControlCharacters("你好\u0007世界\u001b[0m"), "你好世界[0m");
  assert.equal(stripControlCharacters("第一行\n\t第二行"), "第一行\n\t第二行");
  assert.equal(stripControlCharacters(""), "");
});

test("explains the invisible characters and how to clear them", () => {
  assert.equal(controlCharactersNotice(), "草稿里有不可见的控制字符（多见于从终端或日志粘贴的内容），请清理后再发送。");
});

test("the notice follows the active language", () => {
  setActiveLocale("en");
  assert.equal(controlCharactersNotice(), "The draft carries invisible control characters (common in text pasted from a terminal or a log); clean them before sending.");
});

test("the composer and the server refuse exactly the same characters", () => {
  // The composer refuses a draft before it is sent and the server refuses whatever reaches it, so a rule that
  // drifts apart would let one side accept what the other calls invisible.
  assert.equal(String(controlCharacterPattern), String(serverPattern));
  for (const value of ["你好\u0007世界", "你好\u001b[0m", "你好\u000b世界", "第一行\n\t第二行", "👍🏽", "a\u200bb", ""]) {
    assert.equal(hasControlCharacters(value), serverHas(value), JSON.stringify(value));
    assert.equal(stripControlCharacters(value), serverStrip(value), JSON.stringify(value));
  }
});
