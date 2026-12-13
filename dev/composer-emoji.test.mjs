import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { setActiveLocale } from "../apps/personal/src/i18n.ts";
import { composerPasteNotice, insertComposerEmoji, isComposerSendKey, pasteIntoComposer } from "../apps/personal/src/composer-emoji.ts";

beforeEach(() => setActiveLocale("zh-Hans"));

test("inserts complete emoji at the caret and returns its new position", () => {
  assert.deepEqual(insertComposerEmoji("中文继续", 2, 2, "👨‍👩‍👧‍👦"), {
    value: "中文👨‍👩‍👧‍👦继续",
    caret: 2 + "👨‍👩‍👧‍👦".length,
  });
});

test("replaces a selection and preserves surrounding emoji", () => {
  const text = "🇨🇳保留👍🏽";
  assert.deepEqual(insertComposerEmoji(text, 4, 6, "❤️"), {
    value: "🇨🇳❤️👍🏽",
    caret: 6,
  });
});

test("preserves existing clusters at a caret or range inside a grapheme", () => {
  assert.deepEqual(insertComposerEmoji("🇨🇳好", 2, 2, "✨"), { value: "🇨🇳✨好", caret: 5 });
  assert.deepEqual(insertComposerEmoji("🇨🇳好", 1, 2, "✨"), { value: "✨好", caret: 1 });
});

test("honors the pane's character limit without truncating the draft", () => {
  assert.equal(insertComposerEmoji("甲乙", 2, 2, "👍🏽", 5), undefined);
  assert.deepEqual(insertComposerEmoji("甲乙", 1, 2, "👍🏽", 5), { value: "甲👍🏽", caret: 5 });
});

test("keeps a paste inside the limit and reports what did not fit", () => {
  assert.deepEqual(pasteIntoComposer("甲乙", 2, 2, "丙丁戊", 4), { value: "甲乙丙丁", caret: 4, dropped: 1 });
});

test("measures the room a paste has after the selection it replaces", () => {
  assert.deepEqual(pasteIntoComposer("甲乙丙", 1, 3, "丁戊", 3), { value: "甲丁戊", caret: 3, dropped: 0 });
});

test("never leaves half an emoji behind when the limit lands inside one", () => {
  assert.deepEqual(pasteIntoComposer("", 0, 0, "👍🏽好", 3), { value: "", caret: 0, dropped: 2 });
  assert.deepEqual(pasteIntoComposer("", 0, 0, "👍🏽好", 4), { value: "👍🏽", caret: 4, dropped: 1 });
});

test("never splits an emoji that the draft's own caret or selection lands inside", () => {
  assert.deepEqual(pasteIntoComposer("👍🏽abc", 0, 2, "X", 4000), { value: "Xabc", caret: 1, dropped: 0 });
  assert.deepEqual(pasteIntoComposer("ab🇨🇳cd", 3, 3, "X", 4000), { value: "ab🇨🇳Xcd", caret: 7, dropped: 0 });
});

test("drops the whole paste when the draft already fills the limit", () => {
  assert.deepEqual(pasteIntoComposer("甲乙", 2, 2, "丙", 2), { value: "甲乙", caret: 2, dropped: 1 });
});

test("pastes freely when the composer has no limit", () => {
  assert.deepEqual(pasteIntoComposer("甲", 1, 1, "乙丙", -1), { value: "甲乙丙", caret: 3, dropped: 0 });
});

test("names the field's limit and how many characters did not fit", () => {
  assert.equal(composerPasteNotice(12, 4000), "输入框已满（上限 4000），这次有 12 个字符没有粘贴。");
});

test("reserves Enter in input composition or with a modifier", () => {
  const enter = { key: "Enter", keyCode: 13, isComposing: false, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false };
  assert.equal(isComposerSendKey(enter), true);
  assert.equal(isComposerSendKey({ ...enter, key: "Escape" }), false);
  assert.equal(isComposerSendKey({ ...enter, keyCode: 229 }), false);
  assert.equal(isComposerSendKey({ ...enter, isComposing: true }), false);
  for (const key of ["shiftKey", "metaKey", "ctrlKey", "altKey"]) assert.equal(isComposerSendKey({ ...enter, [key]: true }), false);
});
