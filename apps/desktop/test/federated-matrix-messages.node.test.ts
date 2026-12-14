import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { EventStatus, EventTimeline, EventType, MatrixError, MatrixEvent, Method, MsgType, RelationType, Room, createClient } from "matrix-js-sdk";
import { acknowledgedMatrixText, fetchFriendRoomEvent, MATRIX_FRIEND_AGENT_ASK, matrixDisplayName, matrixOwnAgentReceipt, readEncryptedMatrixMessages, readFriendAgentRoomQuestion, readFriendAgentRoomReply, sendMatrixText, sendScopedMatrixText, setMatrixReaction } from "../src/renderer/matrix/messages";
// The desktop package does not depend on @agentstudio/i18n, and the app locale owner needs the DOM,
// so this test sets the language through the built package the shared contract module reads.
import { setActiveLocale } from "../../../packages/i18n/dist/index.js";

import { downloadMatrixMedia, matrixMediaEvent, sendMatrixMedia } from "../src/renderer/matrix/media";

// The card body follows the active language, so the default language keeps the wording the app had.
setActiveLocale("zh-Hans");

const own = "@alice:alpha.example";
const roomId = "!example:alpha.example";
const transactionId = "same-send";
const text = "An encrypted message";

function encryptedEvent(id: string, sender = own, extra: Record<string, unknown> = {}) {
  const message = new MatrixEvent({ event_id: id, sender, room_id: roomId, type: EventType.RoomMessage,
    content: { msgtype: MsgType.Text, body: text, ...extra }, unsigned: { transaction_id: transactionId }, origin_server_ts: 42 });
  message.makeEncrypted(EventType.RoomMessageEncrypted, {
    ciphertext: "fixture", ...(extra["m.relates_to"] ? { "m.relates_to": extra["m.relates_to"] } : {}),
  }, "sender-key", "signing-key");
  return message;
}

test("the normal timeline keeps 100 rows and an expanded history still excludes redacted messages", () => {
  const events = Array.from({ length: 105 }, (_, index) => encryptedEvent("$" + index));
  events.push(new MatrixEvent({ event_id: "$remove", sender: own, room_id: roomId,
    type: EventType.RoomRedaction, content: { redacts: "$1" } }));
  assert.equal(readEncryptedMatrixMessages(events).length, 100);
  const expanded = readEncryptedMatrixMessages(events, undefined, own, undefined, roomId, Infinity);
  assert.equal(expanded.length, 104);
  assert.equal(expanded[0]?.id, "$0");
  assert.equal(expanded.some(row => row.id === "$1"), false);
});

function fixture() {
  const client = createClient({ baseUrl: "https://alpha.example", userId: own });
  return { client, room: new Room(roomId, client, own) };
}

const peer = "@bob:beta.example";

test("an Agent card is encrypted message content with an immutable send receipt", async () => {
  const card = { name: "Research", publicationId: "pub_example" };
  const key = "com.agentstudio.agent_card.v1";
  const { client, room } = fixture();
  const send = vi.spyOn(client, "sendMessage").mockResolvedValue({ event_id: "$card" });
  await sendMatrixText(client, room, "", transactionId, undefined, undefined, card);
  assert.deepEqual(send.mock.calls[0]?.[1], { msgtype: MsgType.Text, body: "分享了 Agent 名片 · Research", "m.mentions": {}, [key]: card });
  const confirmed = encryptedEvent("$card", own, { [key]: card, body: "分享了 Agent 名片 · Research" });
  vi.spyOn(room.getLiveTimeline(), "getEvents").mockReturnValue([confirmed]);
  assert.deepEqual(readEncryptedMatrixMessages([confirmed])[0]?.agentCard, card);
  assert.equal(acknowledgedMatrixText(room, own, transactionId), undefined);
  await sendMatrixText(client, room, "", transactionId, undefined, undefined, card);
  await assert.rejects(sendMatrixText(client, room, "", transactionId, undefined, undefined, { name: "Different" }), /发送标识/);
  assert.equal(send.mock.calls.length, 1);
});

test("a friend Agent question must belong to the live encrypted room, requester and publishing choice", () => {
  const publication = "publication-one";
  const body = "@Travel Agent What should I bring?";
  const clear = { [MATRIX_FRIEND_AGENT_ASK]: publication, body };
  const encrypted = encryptedEvent("$question", peer, clear);
  const read = (event = encrypted, author = peer, room = roomId, key = "sender-key", target = publication) =>
    readFriendAgentRoomQuestion(event, room, author, key, target);
  assert.deepEqual(read(), { body, timestamp: 42 });
  assert.equal(read(encrypted, own), null);
  assert.equal(read(encrypted, peer, "!unrelated"), null);
  assert.equal(read(encrypted, peer, roomId, "unverified-sender-key"), null);
  assert.equal(read(encrypted, peer, roomId, "sender-key", "publication-two"), null);
  assert.equal(read(encryptedEvent("$card", peer)), null);
  assert.equal(read(encryptedEvent("$republish", peer, { ...clear, "m.relates_to": { rel_type: RelationType.Replace, event_id: "$question" } })), null);
  const plaintext = new MatrixEvent({ event_id: "$not-encrypted", sender: peer, room_id: roomId,
    type: EventType.RoomMessage, content: { msgtype: MsgType.Text, ...clear } });
  assert.equal(read(plaintext), null);
  encrypted.setStatus(EventStatus.SENDING);
  assert.equal(read(), null);
});

test("a scoped Agent answer returns the Matrix event and links to the original encrypted question", async () => {
  const { client, room } = fixture();
  const original = encryptedEvent("$original-question", peer, { [MATRIX_FRIEND_AGENT_ASK]: "room-agent" });
  vi.spyOn(room.getLiveTimeline(), "getEvents").mockReturnValue([original]);
  vi.spyOn(room, "getEncryptionTargetMembers").mockResolvedValue([{ userId: own }, { userId: peer }] as Awaited<ReturnType<Room["getEncryptionTargetMembers"]>>);
  const send = vi.spyOn(client, "sendMessage").mockResolvedValue({ event_id: "$answer" });
  const actor = { name: "Travel Agent", publicationId: "room-agent" };
  const allowed = async (recipients: readonly { userId: string }[]) => recipients.map(member => member.userId).join(",") === [own, peer].join(",");
  const receipt = await sendScopedMatrixText(client, room, "Pack a hat", transactionId, allowed, actor, "$original-question");
  assert.equal(receipt, "$answer");
  const content: unknown = send.mock.calls[0]?.[1];
  assert(content && typeof content === "object");
  const fields = content as Record<string, unknown>;
  assert.deepEqual(fields["m.relates_to"], { "m.in_reply_to": { event_id: "$original-question" } });
  const response = encryptedEvent("$answer", own, fields);
  assert.deepEqual(readEncryptedMatrixMessages([response])[0]?.agent, actor);
  assert.deepEqual(readFriendAgentRoomReply(response, roomId, own, actor.publicationId), { eventId: "$answer", text: "Pack a hat" });
  assert.equal(readFriendAgentRoomReply(response, roomId, peer, actor.publicationId), null);
  assert.equal(readFriendAgentRoomReply(response, roomId, own, "different-agent"), null);
  response.getWireContent()["m.relates_to"] = { "m.in_reply_to": { event_id: "$different-question" } };
  assert.equal(readFriendAgentRoomReply(response, roomId, own, actor.publicationId), null);
  await assert.rejects(sendScopedMatrixText(client, room, "Another answer", "unapproved-room", async () => false, actor, "$original-question"), /收件人/);
  assert.equal(send.mock.calls.length, 1);
});

test("an exact encrypted event can be recovered from older room history", async () => {
  const { client, room } = fixture();
  const wire = {
    event_id: "$archived-question", room_id: roomId, sender: peer, type: EventType.RoomMessageEncrypted,
    content: { ciphertext: "fixture", algorithm: "m.megolm.v1.aes-sha2" },
  };
  const get = vi.spyOn(client.http, "authedRequest").mockResolvedValue(wire);
  const decrypt = vi.spyOn(client, "decryptEventIfNeeded").mockImplementation(async event => {
    Object.assign(event, { clearEvent: { type: EventType.RoomMessage,
      content: { msgtype: MsgType.Text, body: text, [MATRIX_FRIEND_AGENT_ASK]: "published" } }, senderCurve25519Key: "sender-key" });
  });
  const signal = new AbortController().signal;
  assert.equal(room.findEventById(wire.event_id), undefined);
  const recovered = await fetchFriendRoomEvent(client, roomId, wire.event_id, peer, signal);
  assert(recovered);
  assert.deepEqual(readFriendAgentRoomQuestion(recovered, roomId, peer, "sender-key", "published")?.body, text);
  assert.deepEqual(get.mock.calls[0], [Method.Get, "/rooms/" + encodeURIComponent(roomId) + "/event/" + encodeURIComponent(wire.event_id),
    undefined, undefined, { abortSignal: signal, localTimeoutMs: 5_000, priority: "low" }]);
  get.mockResolvedValueOnce({ ...wire, room_id: "!other:beta.example" });
  get.mockResolvedValueOnce({ ...wire, event_id: "$unrelated" });
  get.mockResolvedValueOnce({ ...wire, sender: own });
  get.mockResolvedValueOnce({ ...wire, type: EventType.RoomMessage });
  get.mockResolvedValueOnce({ ...wire, unsigned: { "m.relations": { "m.replace": {} } } });
  for (const _ of [1, 2, 3, 4, 5]) assert.equal(await fetchFriendRoomEvent(client, roomId, wire.event_id, peer, signal), null);
  assert.equal(decrypt.mock.calls.length, 1);
  const canceled = new AbortController();
  canceled.abort();
  await assert.rejects(fetchFriendRoomEvent(client, roomId, wire.event_id, peer, canceled.signal), { name: "AbortError" });
  assert.equal(get.mock.calls.length, 6);
});

test("only a guarded friend Agent turn can use a verified historical reply target", async () => {
  const { client, room } = fixture();
  const original = encryptedEvent("$older", peer, { [MATRIX_FRIEND_AGENT_ASK]: "room-agent" });
  assert.equal(room.getLiveTimeline().getEvents().length, 0);
  vi.spyOn(room, "getEncryptionTargetMembers").mockResolvedValue([{ userId: own }, { userId: peer }] as Awaited<ReturnType<Room["getEncryptionTargetMembers"]>>);
  const allowed = async () => true;
  const send = vi.spyOn(client, "sendMessage").mockResolvedValue({ event_id: "$historical-reply" });
  await assert.rejects(sendScopedMatrixText(client, room, "Generic", "generic-txn", allowed, undefined, "$older", undefined, original), /无法引用/);
  const agent = { name: "Travel Agent", publicationId: "room-agent" };
  await assert.rejects(sendScopedMatrixText(client, room, "Wrong event", "wrong-txn", allowed, agent, "$elsewhere", undefined, original), /无法引用/);
  const result = await sendScopedMatrixText(client, room, "Specific answer", "room-txn", allowed, agent, "$older", undefined, original);
  assert.equal(result, "$historical-reply");
  assert.equal(send.mock.calls.length, 1);
});

test("foreign or malformed card metadata falls back to readable text without a card", () => {
  const key = "com.agentstudio.agent_card.v1";
  const malformed = encryptedEvent("$malformed-card", peer, { [key]: { name: "Research", url: "https://example.org" } });
  const plain = new MatrixEvent({ event_id: "$plain-card", sender: peer, type: EventType.RoomMessage,
    content: { msgtype: MsgType.Text, body: text, [key]: { name: "Research" } } });
  assert.deepEqual(readEncryptedMatrixMessages([malformed, plain]).map(row => [row.text, row.agentCard]), [[text, undefined]]);
});

test("rich Agent metadata preserves the legacy card and round-trips through an encrypted event", async () => {
  const key = "com.agentstudio.agent_card.v1";
  const detailsKey = "com.agentstudio.agent_card_details.v1";
  const details = { portrait: { brand: "codex" }, origin: "local", model: "gpt-5", provider: "openai" } as const;
  const card = { name: "Research", details };
  const { client, room } = fixture();
  const send = vi.spyOn(client, "sendMessage").mockResolvedValue({ event_id: "$rich-card" });
  await sendMatrixText(client, room, "", transactionId, undefined, undefined, card);
  const content: unknown = send.mock.calls[0]?.[1];
  assert(content && typeof content === "object");
  const fields = content as Record<string, unknown>;
  assert.deepEqual(fields[key], { name: "Research" });
  assert.deepEqual(fields[detailsKey], details);
  assert.deepEqual(readEncryptedMatrixMessages([encryptedEvent("$rich-card", peer, fields)])[0]?.agentCard, card);
  const broken = encryptedEvent("$broken-details", peer, { ...fields, [detailsKey]: { portrait: { image: "https://example.com/avatar.png" } } });
  assert.deepEqual(readEncryptedMatrixMessages([broken])[0]?.agentCard, { name: "Research" });
});

test("contact cards round-trip through encrypted history, preserve caption and bind the retry to the same account", async () => {
  const key = "com.agentstudio.contact_card.v1";
  const { client, room } = fixture();
  const card = { name: "Chen", mxid: "@chen:example.org" };
  const send = vi.spyOn(client, "sendMessage").mockResolvedValue({ event_id: "$contact" });
  await sendMatrixText(client, room, "认识一下", transactionId, undefined, undefined, undefined, card);
  const body = "分享了联系人名片 · Chen\n\n认识一下";
  assert.deepEqual(send.mock.calls[0]?.[1], { msgtype: MsgType.Text, body, "m.mentions": {}, [key]: card });
  const confirmed = encryptedEvent("$contact", own, { [key]: card, body });
  vi.spyOn(room.getLiveTimeline(), "getEvents").mockReturnValue([confirmed]);
  const row = readEncryptedMatrixMessages([confirmed])[0];
  assert.deepEqual(row?.contactCard, card);
  assert.equal(row?.text, body);
  assert.equal(acknowledgedMatrixText(room, own, transactionId), undefined);
  await sendMatrixText(client, room, "认识一下", transactionId, undefined, undefined, undefined, card);
  await assert.rejects(sendMatrixText(client, room, "认识一下", transactionId, undefined, undefined, undefined, { ...card, mxid: peer }), /发送标识/);
  assert.equal(send.mock.calls.length, 1);
  const invalid = encryptedEvent("$invalid-contact", peer, { [key]: { ...card, mxid: "https://example.org/contact" }, body });
  assert.equal(readEncryptedMatrixMessages([invalid])[0]?.contactCard, undefined);
});

function reaction(id: string, sender: string, key: string, target = "$message") {
  return new MatrixEvent({ event_id: id, sender, room_id: roomId, type: EventType.Reaction,
    content: { "m.relates_to": { rel_type: RelationType.Annotation, event_id: target, key } } });
}

test("federated annotations appear once on the decrypted message and disappear after a redaction", () => {
  const original = encryptedEvent("$message");
  const heart = reaction("$heart", peer, "❤");
  const duplicate = reaction("$same-actor", peer, "❤️");
  const ownThumb = reaction("$thumb", own, "👍");
  const editedMessage = encryptedEvent("$edit");
  editedMessage.getWireContent()["m.relates_to"] = { rel_type: RelationType.Replace, event_id: "$message" };
  const unconfirmed = reaction("~unsent", own, "🎉");
  unconfirmed.setStatus(EventStatus.NOT_SENT);
  const redaction = new MatrixEvent({ event_id: "$removed", sender: own, room_id: roomId,
    type: EventType.RoomRedaction, content: { redacts: "$thumb" } });
  const rows = readEncryptedMatrixMessages([redaction, original, heart, duplicate, ownThumb, editedMessage,
    unconfirmed, reaction("$bogus", peer, "not an emoji"), reaction("$on-edit", own, "👀", "$edit")],
    sender => sender === peer ? "Bob" : undefined, own);
  assert.deepEqual(rows.map(row => [row.id, row.text, row.reactions]), [["$message", text, [
    { sender: peer, senderName: "Bob", emoji: "❤️" },
  ]]]);
});

test("setting a Matrix reaction sends one annotation and redacts only this account's reactions", async () => {
  const { client, room } = fixture();
  client.store.storeRoom(room);
  await room.addLiveEvents([encryptedEvent("$message", peer), reaction("$their-heart", peer, "❤️"),
    reaction("$my-thumb", own, "👍")], { addToState: true });
  const http = vi.spyOn(client.http, "authedRequest").mockImplementation(async (_method, path) => ({
    event_id: path.includes("/send/") ? "$my-heart" : `$redaction-${path.includes("my-thumb") ? "thumb" : "heart"}`,
  }));
  const set = (emoji: "❤️" | null) => setMatrixReaction(client, room, "$message", emoji, () => {});
  await Promise.all([set("❤️"), set("❤️")]);
  await set(null);
  await assert.rejects(setMatrixReaction(client, room, "$absent", "👍", () => {}), /消息/);
  assert.deepEqual(http.mock.calls.map(([, path]) => decodeURIComponent(path).split("/").slice(1, -1)), [
    ["rooms", roomId, "send", "m.reaction"],
    ["rooms", roomId, "redact", "$my-thumb"],
    ["rooms", roomId, "redact", "$my-heart"],
  ]);
  assert.deepEqual(http.mock.calls[0]?.[3], { "m.relates_to": { rel_type: "m.annotation", event_id: "$message", key: "❤️" } });
  assert.deepEqual(readEncryptedMatrixMessages(room.getLiveTimeline().getEvents(), undefined, own)[0]?.reactions,
    [{ sender: peer, senderName: "bob", emoji: "❤️" }]);
});

test("a partial reaction change can retry the failed redaction without sending a second annotation", async () => {
  const { client, room } = fixture();
  client.store.storeRoom(room);
  await room.addLiveEvents([encryptedEvent("$message", peer), reaction("$my-thumb", own, "👍")], { addToState: true });
  const http = vi.spyOn(client.http, "authedRequest")
    .mockResolvedValueOnce({ event_id: "$my-heart" })
    .mockRejectedValueOnce(new MatrixError({ errcode: "M_FORBIDDEN", error: "synthetic redaction failure" }, 403))
    .mockResolvedValueOnce({ event_id: "$removed-thumb" });
  const set = () => setMatrixReaction(client, room, "$message", "❤️", () => {});
  await assert.rejects(set(), /synthetic redaction failure/);
  await set();
  assert.deepEqual(http.mock.calls.map(([, path]) => decodeURIComponent(path).split("/").slice(3, -1)), [
    ["send", "m.reaction"], ["redact", "$my-thumb"], ["redact", "$my-thumb"],
  ]);
  assert.deepEqual(readEncryptedMatrixMessages(room.getLiveTimeline().getEvents(), undefined, own)[0]?.reactions,
    [{ sender: own, senderName: "alice", emoji: "❤️" }]);
});

test("an acknowledged send uses its existing sync echo", async () => {
  const { client, room } = fixture();
  const confirmed = encryptedEvent("$confirmed");
  confirmed.makeReplaced(new MatrixEvent({ event_id: "$edit", sender: own, type: EventType.RoomMessage,
    content: { "m.new_content": { msgtype: MsgType.Text, body: "edited by the sender" } } }));
  assert.equal(confirmed.getContent().body, "edited by the sender");
  vi.spyOn(room.getLiveTimeline(), "getEvents").mockReturnValue([confirmed]);
  const send = vi.spyOn(client, "sendMessage");
  await sendMatrixText(client, room, text, transactionId);
  await assert.rejects(sendMatrixText(client, room, "other text", transactionId), /发送标识/);
  assert.equal(send.mock.calls.length, 0);
});

test("an undecryptable prior record leaves the retry unresolved without sending new content", async () => {
  const { client, room } = fixture();
  const opaque = new MatrixEvent({ event_id: "$confirmed", sender: own, room_id: roomId, type: EventType.RoomMessageEncrypted,
    content: { ciphertext: "fixture" }, unsigned: { transaction_id: transactionId } });
  vi.spyOn(room.getLiveTimeline(), "getEvents").mockReturnValue([opaque]);
  const send = vi.spyOn(client, "sendMessage");
  await assert.rejects(sendMatrixText(client, room, text, transactionId), /等待原消息解密/);
  assert.equal(send.mock.calls.length, 0);
});

test("concurrent retransmissions share the send and failures resend the same SDK event", async () => {
  const { client, room } = fixture();
  let acknowledge!: (response: { event_id: string }) => void;
  const sent = new Promise<{ event_id: string }>(resolve => { acknowledge = resolve; });
  const send = vi.spyOn(client, "sendMessage").mockReturnValue(sent);
  const first = sendMatrixText(client, room, text, transactionId);
  const duplicate = sendMatrixText(client, room, text, transactionId);
  assert.equal(send.mock.calls.length, 1);
  acknowledge({ event_id: "$confirmed" });
  await Promise.all([first, duplicate]);

  const pending = encryptedEvent("~local");
  pending.setTxnId(transactionId);
  pending.setStatus(EventStatus.NOT_SENT);
  vi.spyOn(room, "getEventForTxnId").mockReturnValue(pending);
  const resend = vi.spyOn(client, "resendEvent").mockResolvedValue({ event_id: "$confirmed" });
  await sendMatrixText(client, room, text, transactionId);
  assert.deepEqual(resend.mock.calls, [[pending, room]]);
  assert.equal(send.mock.calls.length, 1);
});

test("two echoes of one event display once alongside distinct messages with the same text", () => {
  const first = encryptedEvent("$first");
  const duplicate = encryptedEvent("$first");
  const next = encryptedEvent("$next");
  const clear = new MatrixEvent({ event_id: "$clear", sender: own, type: EventType.RoomMessage,
    content: { msgtype: MsgType.Text, body: "unencrypted" } });
  assert.deepEqual(readEncryptedMatrixMessages([first, duplicate, next, clear]).map(message => [message.id, message.text]),
    [["$first", text], ["$next", text]]);
});


test("private chat names use the profile and fall back to a local nickname", () => {
  assert.equal(matrixDisplayName(own, "Alice"), "Alice");
  assert.equal(matrixDisplayName(own, own), "alice");
  assert.equal(matrixDisplayName(own, "Alice (@" + "alice:alpha.example)"), "Alice");
  const event = encryptedEvent("$name");
  assert.equal(readEncryptedMatrixMessages([event], () => "Alice")[0]?.senderName, "Alice");
});

test("an encrypted owned Agent reply has distinct attribution and cannot replace a human send", async () => {
  const agent = {name: "Research", runtime: "codex"} as const;
  const marked = encryptedEvent("$reply", own, {"com.agentstudio.own_agent.v1": agent});
  assert.deepEqual(readEncryptedMatrixMessages([marked])[0]?.agent, agent);
  const malformed = encryptedEvent("$malformed", own, {"com.agentstudio.own_agent.v1": { ...agent, runtime: "foreign" }});
  assert.equal(readEncryptedMatrixMessages([malformed])[0]?.agent, undefined);
  const { client, room } = fixture();
  vi.spyOn(room.getLiveTimeline(), "getEvents").mockReturnValue([marked]);
  const send = vi.spyOn(client, "sendMessage");
  await sendMatrixText(client, room, text, transactionId, agent);
  await assert.rejects(sendMatrixText(client, room, text, transactionId), /发送标识/);
  assert.equal(send.mock.calls.length, 0);
  vi.spyOn(room.getLiveTimeline(), "getEvents").mockReturnValue([]);
  send.mockResolvedValue({ event_id: "$new" });
  await sendMatrixText(client, room, text, "new-agent-reply", agent);
  assert.deepEqual(send.mock.calls[0]?.[1], { msgtype: MsgType.Text, body: text, "m.mentions": {}, "com.agentstudio.own_agent.v1": agent });
});


test("recovery waits for the original encrypted human send and ignores another sender", () => {
  const { room } = fixture();
  const other = encryptedEvent("$other", "@peer:example.test");
  const timeline = vi.spyOn(room.getLiveTimeline(), "getEvents").mockReturnValue([other]);
  assert.equal(acknowledgedMatrixText(room, own, transactionId), undefined);
  const human = encryptedEvent("$own");
  timeline.mockReturnValue([other, human]);
  assert.equal(acknowledgedMatrixText(room, own, transactionId), text);
  assert.equal(readEncryptedMatrixMessages([other, human], undefined, own)[0]?.ownTransactionId, undefined);
  assert.equal(readEncryptedMatrixMessages([other, human], undefined, own)[1]?.ownTransactionId, transactionId);
});

test("the mention uses the existing timeline up to the matching encrypted human event", () => {
  const { room } = fixture();
  const peer = "@peer:example.test";
  const joins = { owner: ["$ownerJoin"], peer: ["$peerJoin"] };
  const join = (id: string, user: string) => new MatrixEvent({ event_id: id, room_id: roomId, type: EventType.RoomMember, sender: user,
    state_key: user, content: { membership: "join" } });
  const previous = encryptedEvent("$previous", peer, { body: "The case number is originally rose" });
  const marked = encryptedEvent("$agent", own, { body: "Noted", "com.agentstudio.own_agent.v1": { name: "Guide" } });
  const mention = encryptedEvent("$mention");
  const future = encryptedEvent("$next", peer, { body: "After the mention" });
  const edit = (id: string, body: string, sender = peer) => {
    const event = encryptedEvent(id, sender, { "m.new_content": { msgtype: MsgType.Text, body } });
    event.getWireContent()["m.relates_to"] = { rel_type: RelationType.Replace, event_id: "$previous" };
    return event;
  };
  const earlierEdit = edit("$editBefore", "The case number is orchid");
  const laterEdit = edit("$editAfter", "Changed after the mention");
  previous.makeReplaced(laterEdit);
  vi.spyOn(room, "getEventForTxnId").mockReturnValue(mention);
  const live = room.getLiveTimeline();
  const timeline = vi.spyOn(live, "getEvents").mockReturnValue([
    join("$ownerJoin", own), encryptedEvent("$ownerOnly", own, { body: "Before the peer joined" }), join("$peerJoin", peer),
    previous, previous, earlierEdit, edit("$otherEdit", "Changed by someone else", own), marked,
    encryptedEvent("$other", "@other:example.test"), mention, future, laterEdit,
  ]);
  const name = (sender: string) => sender === own ? "Alice" : "Bob";
  assert.equal(matrixOwnAgentReceipt(room, own, peer, transactionId, "different", joins, name), undefined);
  assert.deepEqual(matrixOwnAgentReceipt(room, own, peer, transactionId, text, joins, name), {
    eventId: "$mention", ownerName: "Alice", peerName: "Bob",
    history: [
      { id: "$previous", speaker: "peer", text: "The case number is orchid" },
      { id: "$agent", speaker: "owner", text: "Noted", agentName: "Guide" },
    ],
  });
  assert.deepEqual(matrixOwnAgentReceipt(room, own, peer, transactionId, text, { ...joins, peer: ["$unknown"] }, name)?.history, []);
  live.getState(EventTimeline.BACKWARDS)!.setStateEvents([join("$ownerJoin", own), join("$peerRename", peer)]);
  timeline.mockReturnValue([previous, earlierEdit, mention]);
  const afterRestart = matrixOwnAgentReceipt(room, own, peer, transactionId, text, { ...joins, peer: ["$peerRename", "$peerJoin"] }, name);
  assert.deepEqual(afterRestart?.history, [{ id: "$previous", speaker: "peer", text: "The case number is orchid" }]);
});

test("the Agent send checks the same targets that the Matrix SDK reads for encryption", async () => {
  const { client, room } = fixture();
  const peer = "@peer:example.test", intruder = "@third:example.test";
  const targets = (users: string[]) => users.map(userId => ({userId})) as Awaited<ReturnType<Room["getEncryptionTargetMembers"]>>;
  const original = vi.spyOn(room, "getEncryptionTargetMembers").mockResolvedValueOnce(targets([own, peer]))
    .mockResolvedValueOnce(targets([own, peer, intruder]));
  vi.spyOn(client, "sendMessage").mockImplementation(async () => {
    await room.getEncryptionTargetMembers();
    throw new Error("Unexpected recipient acceptance");
  });
  const validate = async (members: readonly { userId: string }[]) => members.length === 2 && members.some(member => member.userId === peer);
  await assert.rejects(sendScopedMatrixText(client, room, text, transactionId, validate), /加密收件人已变化/);
  assert.equal(room.getEncryptionTargetMembers, original);
});

test("an encrypted reply preserves its original target when message texts coincide", () => {
  const first = encryptedEvent("$first", own);
  const second = encryptedEvent("$second", peer);
  const reply = encryptedEvent("$reply", own, {
    "m.relates_to": { "m.in_reply_to": { event_id: "$first" } },
  });
  reply.getWireContent()["m.relates_to"] = { "m.in_reply_to": { event_id: "$second" } };
  assert.deepEqual(readEncryptedMatrixMessages([first, second, reply]).map(message => [message.id, message.replyTo]), [
    ["$first", undefined], ["$second", undefined], ["$reply", "$second"],
  ]);
});

test("sends a rich reply by event ID and rejects missing or changed targets", async () => {
  const { client, room } = fixture();
  let finish!: (response: { event_id: string }) => void;
  const sent = new Promise<{ event_id: string }>(accept => { finish = accept; });
  const send = vi.spyOn(client, "sendMessage").mockResolvedValue({ event_id: "$unexpected" });
  vi.spyOn(room.getLiveTimeline(), "getEvents").mockReturnValue([
    encryptedEvent("$first", peer), encryptedEvent("$second", peer),
  ]);
  await assert.rejects(sendMatrixText(client, room, "reply", "missing", undefined, "$missing"), /引用/);
  send.mockReturnValue(sent);
  const reply = sendMatrixText(client, room, "reply", transactionId, undefined, "$second");
  assert.equal(send.mock.calls.length, 1);
  assert.deepEqual(send.mock.calls[0], [roomId, {
    msgtype: MsgType.Text, body: "reply", "m.mentions": {}, "com.agentstudio.reply_without_fallback.v1": true, "m.relates_to": { "m.in_reply_to": { event_id: "$second" } },
  }, transactionId]);
  await assert.rejects(sendMatrixText(client, room, "reply", transactionId, undefined, "$first"), /发送标识/);
  finish({ event_id: "$reply" });
  await reply;
});

test("hides legacy reply fallback independently of original-message visibility", () => {
  const fallback = "> <@past:alpha.example> hidden from this reader\n> still hidden\n\nNew message";
  const reply = encryptedEvent("$reply", own, {
    body: fallback, "m.relates_to": { "m.in_reply_to": { event_id: "$missing" } },
  });
  const plain = encryptedEvent("$plain", own, { body: fallback });
  assert.deepEqual(readEncryptedMatrixMessages([reply, plain]).map(item => item.text), ["New message", fallback]);
});

test("preserves a reply's authored blockquotes and distinguishes literal legacy-shaped text", () => {
  const relation = { "m.in_reply_to": { event_id: "$original" } };
  const blockquote = "> Author's literal first line\nSecond line";
  const legacyShapedText = "> <@past:alpha.example> A quote the sender typed\n\nFollow-up";
  const modern = encryptedEvent("$modern", own, { body: legacyShapedText, "m.relates_to": relation,
    "com.agentstudio.reply_without_fallback.v1": true });
  const plain = encryptedEvent("$blockquote", peer, { body: blockquote, "m.relates_to": relation });
  assert.deepEqual(readEncryptedMatrixMessages([modern, plain]).map(item => item.text), [legacyShapedText, blockquote]);
});

test("revalidates a quote target before resending a failed original event", async () => {
  const { client, room } = fixture();
  const failed = encryptedEvent("~local", own, {
    "m.relates_to": { "m.in_reply_to": { event_id: "$missing" } },
  });
  failed.setStatus(EventStatus.NOT_SENT);
  vi.spyOn(room, "getEventForTxnId").mockReturnValue(failed);
  const resend = vi.spyOn(client, "resendEvent").mockResolvedValue({ event_id: "$resent" });
  await assert.rejects(sendMatrixText(client, room, text, transactionId, undefined, "$missing"), /引用/);
  assert.equal(resend.mock.calls.length, 0);
});

test("a quoted message cannot recover an unrelated owned-Agent prompt by transaction ID", () => {
  const { room } = fixture();
  const confirmed = encryptedEvent("$confirmed", own, {
    "m.relates_to": { "m.in_reply_to": { event_id: "$quoted" } },
  });
  vi.spyOn(room.getLiveTimeline(), "getEvents").mockReturnValue([confirmed]);
  assert.equal(acknowledgedMatrixText(room, own, transactionId), undefined);
});


test("an uploaded attachment survives a lost message receipt without a second upload", async () => {
  const { client, room } = fixture();
  const payload = new TextEncoder().encode("synthetic recording").buffer;
  const media = { kind: "audio" as const, name: "recording.webm", mime: "audio/webm", duration: 1200, bytes: payload };
  const upload = vi.fn(async (_path: string, _init: RequestInit) =>
    Response.json({ content_uri: "mxc://alpha.example/media_1" }));
  const send = vi.spyOn(client, "sendMessage").mockRejectedValueOnce(new Error("lost receipt"))
    .mockResolvedValue({ event_id: "$media" });
  const sendAttachment = () => sendMatrixMedia(client, room, media, "media-transaction", upload, () => {});
  await assert.rejects(sendAttachment(), /lost receipt/);
  await sendAttachment();
  assert.equal(upload.mock.calls.length, 1);
  const [path, init] = upload.mock.calls[0]!;
  assert.equal(path, "/_matrix/media/v3/upload");
  assert.deepEqual(init.headers, { "Content-Type": "application/octet-stream" });
  assert.notDeepEqual(init.body, payload);
  assert.deepEqual(send.mock.calls[0], send.mock.calls[1]);
  const event = encryptedEvent("$media", own, send.mock.calls[0]![1] as unknown as Record<string, unknown>);
  const pending = encryptedEvent("~pending-media", own, event.getOriginalContent());
  pending.setStatus(EventStatus.NOT_SENT);
  assert.deepEqual(readEncryptedMatrixMessages([pending]), []);
  const [row] = readEncryptedMatrixMessages([event]);
  assert.deepEqual(row?.media, { kind: "audio", name: media.name, mime: media.mime, duration: media.duration, size: payload.byteLength });
  assert.ok(!JSON.stringify(row).includes("mxc:"));
  const download = vi.fn(async () => new Response(init.body));
  const attachment = matrixMediaEvent(event);
  assert.ok(attachment);
  assert.deepEqual(await downloadMatrixMedia(attachment, download), { info: row?.media, bytes: payload });
  assert.deepEqual(download.mock.calls, [["/_matrix/client/v1/media/download/alpha.example/media_1", {}]]);
  await assert.rejects(sendMatrixMedia(client, room, { ...media, name: "changed.webm" }, "media-transaction", upload, () => {}), /发送标识/);
  assert.equal(upload.mock.calls.length, 1);
});

test("only an original encrypted video in the exact room becomes a noninteractive attachment row", () => {
  const encryptedFile = { v: "v2", url: "mxc://beta.example/video_id",
    key: { kty: "oct", alg: "A256CTR", k: "A".repeat(43) }, iv: "A".repeat(22), hashes: { sha256: "A".repeat(43) } };
  const video = { msgtype: MsgType.Video, body: "Private caption", filename: "Private title.mp4",
    file: encryptedFile };
  const confirmed = encryptedEvent("$video", peer, video);
  confirmed.getWireContent().algorithm = "m.megolm.v1.aes-sha2";
  const plain = new MatrixEvent({ event_id: "$plain-video", sender: peer, room_id: roomId, type: EventType.RoomMessage, content: video });
  const local = encryptedEvent("$local", peer, video);
  local.getWireContent().algorithm = "m.megolm.v1.aes-sha2";
  local.setStatus(EventStatus.SENDING);
  const edited = encryptedEvent("$edit", peer, { ...video, "m.relates_to": { rel_type: RelationType.Replace, event_id: "$video" } });
  edited.getWireContent().algorithm = "m.megolm.v1.aes-sha2";
  delete edited.getWireContent()["m.relates_to"];
  const clearSource = encryptedEvent("$video-with-clear-url", peer, { ...video, url: video.file.url });
  clearSource.getWireContent().algorithm = "m.megolm.v1.aes-sha2";
  const redaction = new MatrixEvent({ event_id: "$redaction", sender: peer, room_id: roomId,
    type: EventType.RoomRedaction, content: { redacts: "$video" } });

  const messages = (events: MatrixEvent[], expectedRoomID = roomId) =>
    readEncryptedMatrixMessages(events, undefined, own, undefined, expectedRoomID);
  assert.deepEqual(messages([confirmed, plain, local, edited, clearSource, reaction("$on-video", own, "❤️", "$video")]),
    [{ id: "$video", sender: peer, senderName: "bob", sentAt: 42, text: null, unsupportedAttachment: true }]);
  assert.deepEqual(messages([confirmed], "!other:alpha.example"), []);
  assert.deepEqual(messages([confirmed, redaction]), []);
  assert.deepEqual(readEncryptedMatrixMessages([confirmed]), []);
  assert.equal(matrixMediaEvent(confirmed), undefined);

  for (const file of [{ v: "v2" }, { ...encryptedFile, key: undefined }, { ...encryptedFile, hashes: undefined },
    { ...encryptedFile, url: "https://beta.example/not-an-mxc" }]) {
    const malformed = encryptedEvent("$malformed", peer, { ...video, file });
    malformed.getWireContent().algorithm = "m.megolm.v1.aes-sha2";
    assert.deepEqual(messages([malformed]), []);
  }
  const document = encryptedEvent("$document", peer, { msgtype: MsgType.File, body: "original.pdf", file: encryptedFile });
  assert.equal(messages([document])[0]?.media?.kind, "file");
  assert.equal(messages([document])[0]?.unsupportedAttachment, undefined);
});

test("explicit Matrix mentions are stored with the original encrypted send", async () => {
  const { client, room } = fixture();
  const body = "Hi @Bob";
  vi.spyOn(room, "getMember").mockReturnValue({ membership: "join" } as ReturnType<Room["getMember"]>);
  const send = vi.spyOn(client, "sendMessage").mockResolvedValue({ event_id: "$mention" });
  await sendMatrixText(client, room, body, transactionId, undefined, undefined, undefined, undefined, [peer]);
  assert.deepEqual(send.mock.calls[0]?.[1], { msgtype: MsgType.Text, body, "m.mentions": { user_ids: [peer] } });
  const confirmed = encryptedEvent("$mention", own, { body, "m.mentions": { user_ids: [peer] } });
  vi.spyOn(room.getLiveTimeline(), "getEvents").mockReturnValue([confirmed]);
  await sendMatrixText(client, room, body, transactionId, undefined, undefined, undefined, undefined, [peer]);
  await assert.rejects(sendMatrixText(client, room, body, transactionId), /发送标识/);
  assert.equal(send.mock.calls.length, 1);
});

test("a mention cannot notify a person who is not in the room", async () => {
  const { client, room } = fixture();
  const send = vi.spyOn(client, "sendMessage").mockResolvedValue({ event_id: "$wrong-member" });
  await assert.rejects(sendMatrixText(client, room, "Hi @Bob", transactionId, undefined, undefined, undefined, undefined, [peer]), /成员/);
  assert.equal(send.mock.calls.length, 0);
});

test("only a structured incoming Matrix mention marks the current user", () => {
  const mention = encryptedEvent("$selected", peer, { body: "HI @Alice", "m.mentions": { user_ids: [own] } });
  const plain = encryptedEvent("$typed", peer, { body: "HI @Alice" });
  const ownMessage = encryptedEvent("$own", own, { body: "HI @Alice", "m.mentions": { user_ids: [own] } });
  assert.deepEqual(readEncryptedMatrixMessages([mention, plain, ownMessage], undefined, own)
    .map(message => message.mentionsMe), [true, undefined, undefined]);
});
