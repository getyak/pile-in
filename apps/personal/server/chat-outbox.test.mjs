import assert from "node:assert/strict";
import test from "node:test";
import { pendingChatRow, readChatQueue, readChatSend, saveChatSend } from "../src/chat-outbox.ts";
import { rejectWorkingDirectory, retryWorkingDirectory } from "../src/conversation-state.ts";


function storage() {
  const values = new Map();
  return {
    getItem: key => values.get(key),
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

const send = { clientId: "request-1", text: "hello", replyTo: "original", target: "agent", createdAt: "2026-12-04T00:00:00.000Z" };

test("a locally accepted send keeps its full retry envelope under the exact account and conversation", () => {
  const tab = storage();
  assert.equal(saveChatSend("alice/group/one", send, tab), true);
  assert.deepEqual(readChatSend("alice/group/one", tab), send);
  assert.equal(readChatSend("bob/group/one", tab), undefined);
  assert.equal(readChatSend("alice/group/two", tab), undefined);
  saveChatSend("alice/group/one", undefined, tab);
  assert.equal(readChatSend("alice/group/one", tab), undefined);
});

test("a failed local write is visible to the composer before it clears", () => {
  assert.equal(saveChatSend("alice/group/one", send, { setItem() { throw Error("quota"); } }), false);
});

test("an outgoing timeline preview reconciles by receipt even when two messages have identical text", () => {
  const history = [{ id: "prior", text: "hello", outgoingClientId: "other-request" }];
  assert.equal(pendingChatRow(history, send)?.text, "hello");
  assert.equal(pendingChatRow([...history, { id: "canonical", outgoingClientId: send.clientId }], send), undefined);
  const receipt = { version: 1, state: "committed", clientId: send.clientId, messageId: "canonical" };
  assert.equal(pendingChatRow([...history, { id: "canonical", receipt }], send), undefined);
  assert.equal(pendingChatRow([...history, { id: "other", outgoingClientId: send.clientId, receipt }], send), send);
});

test('a rejected directory can be confirmed again without losing a newer draft or the original file', () => {
  const draft = { text: 'new draft', attachments: [], revision: 7, pending: {
    revision: 6, body: { clientId: 'old-send', text: 'first message', attachments: [{ mediaId: 'fixture-image' }], workingProjectId: 'old-project' },
  } };
  const rejected = rejectWorkingDirectory(draft, 'old-send');
  assert.equal(rejected.text, 'new draft');
  assert.equal(rejected.revision, 7);
  assert.equal(rejected.pending.workingDirectoryRejected, true);
  assert.deepEqual(rejected.pending.body, draft.pending.body);
  const once = retryWorkingDirectory(rejected.pending, 'old-project', 'once', true);
  assert.equal(once.body.managedOnce, true);
  assert.equal(retryWorkingDirectory(once, 'changed', 'other'), once);
  const retried = retryWorkingDirectory({ ...once, workingDirectoryRejected: true }, null, 'new-send');
  assert.deepEqual(retried.body, { ...draft.pending.body, clientId: 'new-send', workingProjectId: null });
  assert.equal(retried.workingDirectoryRejected, undefined);
  assert.equal(retryWorkingDirectory(draft.pending, null, 'different-send'), draft.pending);
  assert.equal(rejectWorkingDirectory(draft, 'another-send'), draft);
});

test("a reload during upload never sends a caption alone or persists local file bytes", () => {
  const tab = storage();
  const media = [{ id: "file-1", name: "photo.jpg" }];
  const localFiles = [{ id: "file-1", file: new File(["example"], "photo.jpg") }];
  assert.ok(saveChatSend("me/direct/phone", { ...send, media, localFiles, uploading: true }, tab));
  assert.deepEqual(readChatSend("me/direct/phone", tab), { ...send, media, uploading: true, attempted: true, mediaExpired: true });
  assert.ok(saveChatSend("me/direct/phone", { ...send, media, localFiles, attempted: true }, tab));
  assert.deepEqual(readChatSend("me/direct/phone", tab), { ...send, media, attempted: true });
});

test("a live queue keeps files only for the same persisted upload", () => {
  const tab = storage();
  const media = [{ id: "one", name: "photo.jpg" }];
  const localFiles = [{ id: "one", file: new File(["example"], "photo.jpg") }];
  const row = { ...send, media, localFiles, uploading: true };
  assert.ok(saveChatSend("upload", row, tab));
  assert.equal(readChatQueue("upload", tab, [row])[0], row);
  assert.ok(saveChatSend("upload", { ...row, expectedAudience: "changed" }, tab));
  assert.equal(readChatQueue("upload", tab, [row])[0].mediaExpired, true);
});

test("a quota failure cannot release the current send before its retry deadline", () => {
  const tab = storage();
  const row = { ...send, attempted: true };
  const retryAt = Date.now() + 60000;
  assert.ok(saveChatSend("limited", row, tab));
  const full = { ...tab, setItem() { throw new Error("full"); } };
  assert.equal(saveChatSend("limited", { ...row, retryAt }, full), false);
  assert.equal(readChatSend("limited", tab).retryAt, retryAt);
  assert.ok(saveChatSend("limited", { ...row, clientId: "other" }, tab));
  assert.equal(readChatSend("limited", tab).retryAt, undefined);
});
