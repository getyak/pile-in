import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { setActiveLocale } from "../apps/personal/src/i18n.ts";
import { inboxTimeLabel } from "../apps/personal/src/peer-message-time.ts";

// December dates keep the day arithmetic clear of a daylight-saving change in either hemisphere.
const now = new Date(2026, 11, 8, 15, 30);
const at = (year, month, day, hour = 9, minute = 5) => new Date(year, month, day, hour, minute).getTime();

beforeEach(() => setActiveLocale("zh-Hans"));

test("a row from today states the clock", () => {
  assert.equal(inboxTimeLabel(at(2026, 11, 8, 14, 5), now), "14:05");
  assert.equal(inboxTimeLabel(at(2026, 11, 8, 0, 0), now), "00:00");
  // A message stamped later the same day still reads as today's clock rather than a date.
  assert.equal(inboxTimeLabel(at(2026, 11, 8, 20, 0), now), "20:00");
});

test("a row from yesterday says so, and the rest of the week states its weekday", () => {
  assert.equal(inboxTimeLabel(at(2026, 11, 7, 23, 59), now), "昨天");
  assert.equal(inboxTimeLabel(at(2026, 11, 5), now), "周六");
  assert.equal(inboxTimeLabel(at(2026, 11, 2), now), "周三");
});

test("an older row states its date, and another year adds the year", () => {
  assert.equal(inboxTimeLabel(at(2026, 11, 1), now), "12/1");
  assert.equal(inboxTimeLabel(at(2025, 11, 20), now), "2025/12/20");
});

test("a row stamped tomorrow states its date instead of pretending to be yesterday", () => {
  assert.equal(inboxTimeLabel(at(2026, 11, 9), now), "12/9");
});

test("a missing or unusable time leaves the row without a label", () => {
  assert.equal(inboxTimeLabel(Number.NaN, now), "");
  assert.equal(inboxTimeLabel(Number.POSITIVE_INFINITY, now), "");
  assert.equal(inboxTimeLabel(Number.NEGATIVE_INFINITY, now), "");
});

test("the label follows the active language", () => {
  setActiveLocale("ja");
  assert.equal(inboxTimeLabel(at(2026, 11, 7, 23, 59), now), "昨日");
  assert.equal(inboxTimeLabel(at(2026, 11, 5), now), "土");
  setActiveLocale("en");
  assert.equal(inboxTimeLabel(at(2026, 11, 7, 23, 59), now), "Yesterday");
});

test("the label follows the reader's clock, not the machine's", () => {
  // The same message reads as a clock or as 昨天 depending on when the list is opened.
  assert.equal(inboxTimeLabel(at(2026, 11, 8, 9, 5), new Date(2026, 11, 8, 10, 0)), "09:05");
  assert.equal(inboxTimeLabel(at(2026, 11, 8, 9, 5), new Date(2026, 11, 9, 10, 0)), "昨天");
});
