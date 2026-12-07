import assert from "node:assert/strict";
import { test } from "node:test";
import { controlCharactersNotice, hasControlCharacters, stripControlCharacters } from "../apps/personal/src/composer-text.ts";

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
  assert.equal(controlCharactersNotice, "草稿里有不可见的控制字符（多见于从终端或日志粘贴的内容），请清理后再发送。");
});
