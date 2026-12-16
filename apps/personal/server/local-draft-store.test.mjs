import assert from "node:assert/strict";
import test from "node:test";
import { createDraftStore, emptyDraft } from "../src/conversation-state.ts";

function fixture() {
  const items = new Map();
  const storage = {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: key => items.delete(key),
  };
  return { storage, items, drafts: createDraftStore(() => storage) };
}

test("a failed durable send keeps the last edit and never changes another thread", () => {
  const { drafts, storage } = fixture();
  const edit = { ...emptyDraft(), text: "original" };
  assert.ok(drafts.save("A", edit));
  assert.ok(drafts.save("B", { ...edit, text: "other" }));
  storage.setItem = () => { throw new Error("full"); };
  assert.equal(drafts.save("A", { ...edit, pending: { body: {}, revision: 0 } }, true), false);
  assert.equal(drafts.read("A"), edit);
  assert.equal(drafts.save("A", { ...edit, text: "unsaved" }), false);
  assert.equal(drafts.read("A").text, "unsaved");
  assert.equal(drafts.read("B").text, "other");
  assert.equal(createDraftStore(() => storage).read("A").text, "original");
});

test("Scout migration survives storage failure and moves text only after a successful write", () => {
  const { items, storage, drafts } = fixture();
  items.set("agentroom.roomie.draft", "old");
  const write = storage.setItem;
  storage.setItem = () => { throw new Error("full"); };
  assert.equal(drafts.read("guide", true).text, "");
  assert.equal(items.get("agentroom.roomie.draft"), "old");
  storage.setItem = write;
  assert.equal(drafts.read("other").text, "");
  assert.equal(drafts.read("guide", true).text, "old");
  assert.equal(items.has("agentroom.roomie.draft"), false);
  assert.equal(createDraftStore(() => storage).read("guide").revision, 1);
});

test("a corrupt cache can recover a legacy draft without discarding its backup", () => {
  const { drafts, items } = fixture();
  items.set("agentstudio.messenger.draft.A", "{");
  items.set("agentstudio.personal.draft.A", JSON.stringify({ text: "legacy", attachments: [] }));
  assert.equal(drafts.read("A").text, "legacy");
  assert.ok(items.has("agentstudio.personal.draft.A"));
  assert.deepEqual(createDraftStore(() => { throw new Error("denied"); }).read("A", true), emptyDraft());
});

test("interrupted legacy cleanup cannot resurrect a cleared Scout draft after restart", () => {
  const { drafts, storage, items } = fixture();
  items.set("agentroom.roomie.draft", "legacy");
  storage.removeItem = () => { throw new Error("denied"); };
  assert.equal(drafts.read("guide", true).text, "legacy");
  const restarted = createDraftStore(() => storage);
  assert.equal(restarted.read("guide", true).text, "legacy");
  assert.ok(restarted.save("guide", emptyDraft(), true));
  assert.equal(createDraftStore(() => storage).read("guide", true).text, "");
});
