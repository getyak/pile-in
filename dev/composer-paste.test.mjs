import assert from "node:assert/strict";
import { test } from "node:test";
import { pasteNotice, resolvePaste } from "../apps/personal/src/composer-emoji.ts";

const field = (value, start = value.length, end = start, maxLength = 4000) =>
  ({ value, selectionStart: start, selectionEnd: end, maxLength, readOnly: false, disabled: false });

test("inserts a paste up to the field's limit and reports what did not fit", () => {
  assert.deepEqual(resolvePaste(field("甲乙", 2, 2, 4), "丙丁戊"), { value: "甲乙丙丁", caret: 4, dropped: 1, limit: 4 });
  assert.deepEqual(resolvePaste(field("甲乙", 2, 2, 5), "丙丁戊"), { value: "甲乙丙丁戊", caret: 5, dropped: 0, limit: 5 });
});

test("normalizes clipboard newlines before counting them or moving the caret", () => {
  assert.deepEqual(resolvePaste(field("", 0, 0, 5), "a\r\nb\rc"), { value: "a\nb\nc", caret: 5, dropped: 0, limit: 5 });
});

test("a paste that cannot fit its first character preserves the selected draft", () => {
  assert.deepEqual(resolvePaste(field("甲乙丙", 1, 2, 3), "👍🏽好"),
    { value: "甲乙丙", caret: 1, selectionEnd: 2, dropped: 2, limit: 3 });
});

test("takes the field as the source of truth, so a field that renders another value is not snapped back", () => {
  // The hook used to compare the field with the value React holds and hand the paste to the browser, which
  // then truncated the overflow without a word. The field alone decides what a paste becomes.
  assert.equal(resolvePaste.length, 2);
  assert.deepEqual(resolvePaste(field("甲乙", 2, 2, 4), "丙丁戊"), { value: "甲乙丙丁", caret: 4, dropped: 1, limit: 4 });
});

test("leaves an empty clipboard, a read-only field or a disabled field to the browser", () => {
  assert.equal(resolvePaste(field("甲"), ""), null);
  assert.equal(resolvePaste({ ...field("甲"), readOnly: true }, "乙"), null);
  assert.equal(resolvePaste({ ...field("甲"), disabled: true }, "乙"), null);
});

test("an unlimited field never reports an overflow", () => {
  assert.deepEqual(resolvePaste(field("", 0, 0, -1), "丙丁戊"), { value: "丙丁戊", caret: 3, dropped: 0, limit: -1 });
});

test("keeps the notice only while the draft it describes is still on screen", () => {
  const pasted = { value: "甲乙丙丁", dropped: 1, limit: 4 };
  assert.deepEqual(pasteNotice(pasted, "甲乙丙丁"), { dropped: 1, limit: 4 });
  assert.equal(pasteNotice(pasted, "甲乙丙丁戊"), null);
  assert.equal(pasteNotice({ value: "甲乙", dropped: 0, limit: 4 }, "甲乙"), null);
  assert.equal(pasteNotice(null, "甲乙"), null);
});

test("file transfers preserve order and never duplicate the items representation", async () => {
  const { transferredFiles } = await import("../apps/personal/src/composer-files.ts");
  const a = new File(["photo"], "shot.png"), b = new File(["notes"], "notes.pdf");
  const items = [{ kind: "string" }, ...[a, b, null].map(file => ({ kind: "file", getAsFile: () => file }))];
  assert.deepEqual(transferredFiles({ files: [a, b], items }), [a, b]);
  assert.deepEqual(transferredFiles({ files: [], items }), [a, b]);
  assert.deepEqual(transferredFiles({ files: [], items: [{ kind: "string" }] }), []);
});
