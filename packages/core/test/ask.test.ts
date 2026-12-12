import { describe, expect, it, vi } from "vitest";
import {
  askAgent, buildAskContent, buildAskQuote, isContactAddressOnly, selectAskAgent, selectedAskAgent,
  submitReviewedAsk, syncAskSelection, type AskSourceMessage,
} from "../src/ask.js";
import type { Agent, Task } from "../src/types.js";
import type { SendResult } from "../src/matrix.js";

const T0 = 1_762_070_000_000;
const MIN = 60_000;

function msg(senderName: string, body: string, ts: number, own = false, sender = `@x_${senderName}:agentstudio.local`): AskSourceMessage {
  return { sender, senderName, own, body, ts };
}

describe("buildAskQuote", () => {
  it("takes the anchor plus up to 4 prior messages, oldest first", () => {
    const msgs = [0, 1, 2, 3, 4, 5, 6].map((i) => msg("Leo Park", `m${i}`, T0 + i * MIN));
    const lines = buildAskQuote(msgs, 6);
    expect(lines.map((l) => l.text)).toEqual(["m2", "m3", "m4", "m5", "m6"]);
    // anchor in the middle: later messages are never included
    expect(buildAskQuote(msgs, 1).map((l) => l.text)).toEqual(["m0", "m1"]);
  });

  it("stops at a gap of more than 10 minutes", () => {
    const msgs = [
      msg("Leo Park", "old", T0),
      msg("Leo Park", "Hey! Long time", T0 + 11 * MIN),
      msg("Leo Park", "Are we still on for 7:15?", T0 + 20 * MIN),
    ];
    const lines = buildAskQuote(msgs, 2);
    expect(lines.map((l) => l.text)).toEqual(["Hey! Long time", "Are we still on for 7:15?"]);
    expect(lines[1]).toEqual({ speaker: "Leo Park", own: false, ts: T0 + 20 * MIN, text: "Are we still on for 7:15?" });
  });

  it("anonymizes phone/email-only senders and labels own lines Me", () => {
    const msgs = [
      msg("Mia Chen", "Chapter 4 tonight?", T0),
      msg("+1 555 0101", "I'm in", T0 + 1000, false, "@demo_+15550101:agentstudio.local"),
      msg("Demo User", "Me too", T0 + 2000, true, "@u_1:agentstudio.local"),
      msg("bob@example.com", "And me", T0 + 3000, false, "@demo_bob:agentstudio.local"),
      msg("+1 555 0101", "great", T0 + 4000, false, "@demo_+15550101:agentstudio.local"),
    ];
    const lines = buildAskQuote(msgs, 4);
    expect(lines.map((l) => [l.speaker, l.own])).toEqual([
      ["Mia Chen", false],
      ["Person 1", false],
      ["Me", true],
      ["Person 2", false],
      ["Person 1", false],
    ]);
  });

  it("caps each line at 2000 characters", () => {
    const lines = buildAskQuote([msg("Leo Park", "x".repeat(5000), T0)], 0);
    expect(lines[0]!.text).toHaveLength(2000);
    expect(lines[0]!.text.endsWith("…")).toBe(true);
  });

  it("returns [] for a bad anchor index", () => {
    expect(buildAskQuote([], 0)).toEqual([]);
  });
});

describe("isContactAddressOnly", () => {
  it.each([
    ["+1 555 0101", true],
    ["+15550101", true],
    ["(555) 010-1234", true],
    ["leo@example.com", true],
    ["Leo Park", false],
    ["Agent 007", false],
    ["2024", false],
  ])("%s -> %s", (name, want) => expect(isContactAddressOnly(name)).toBe(want));
});

describe("buildAskContent", () => {
  it("produces the documented com.agentstudio.ask content", () => {
    const lines = [{ speaker: "Leo Park", own: false, ts: 1762070000000, text: "Are we still on for 7:15?" }];
    const c = buildAskContent({ task_id: "tsk_1", app: "Demo", chat: "Leo Park", request: "Draft a reply" }, lines);
    expect(c).toEqual({
      msgtype: "m.text",
      body: "Ask: Draft a reply\n\nFrom Leo Park in Demo:\n> Leo Park: Are we still on for 7:15?",
      "com.agentstudio.ask": {
        v: 1,
        task_id: "tsk_1",
        app: "Demo",
        chat: "Leo Park",
        request: "Draft a reply",
        lines,
      },
    });
  });

  it("quotes multi-line text and defaults an empty request", () => {
    const c = buildAskContent(
      { task_id: "t", app: "Demo", chat: "Mom", request: "  " },
      [{ speaker: "Mom", own: false, ts: 1, text: "a\nb" }],
    );
    expect(c.body).toBe("Ask: Draft a reply\n\nFrom Mom in Demo:\n> Mom: a\n> b");
    expect(c["com.agentstudio.ask"].request).toBe("Draft a reply");
  });
});

describe("askAgent", () => {
  it("creates the task then sends the ask into the agent room", async () => {
    const order: string[] = [];
    const origin = { room_id: "!leo", network: "demo", chat_name: "Leo Park", anchor_event_id: "$a" };
    const res = await askAgent(
      {
        tasks: {
          create: async (agentId, request, o, title) => {
            order.push(`create:${agentId}:${request}:${o.room_id}:${title}`);
            return { id: "tsk_9" } as never;
          },
        },
        matrix: {
          sendContent: async (roomId, content) => {
            order.push(`send:${roomId}:${(content["com.agentstudio.ask"] as { task_id: string }).task_id}`);
            return { ok: true, eventId: "$ask" };
          },
        },
      },
      { agent: { id: "ag", room_id: "!agent" }, request: "Draft a reply", origin, app: "Demo", lines: [{ speaker: "Leo Park", own: false, ts: 1, text: "Are we still on for 7:15?" }] },
    );
    expect(order).toEqual(["create:ag:Draft a reply:!leo:Are we still on for 7:15?", "send:!agent:tsk_9"]);
    expect(res.send).toEqual({ ok: true, eventId: "$ask" });
  });
});

describe("reviewed asks", () => {
  const agent = (id: string, skip = false): Agent => ({
    id, connection_id: id, name: id, room_id: "!" + id, capabilities: ["ask"],
    status: "idle", pending_approvals: 0, consent: { ask_without_preview: skip },
  });
  const a = agent("a");
  const b = agent("b", true);
  const origin = { room_id: "!leo", network: "demo", chat_name: "Leo", anchor_event_id: "$a" };
  const review = {
    recipient: { ...selectAskAgent(a), dontAsk: true },
    request: "Summarize",
    origin,
    app: "Demo",
    lines: buildAskQuote([msg("Leo", "keep", T0), msg("Leo", "omit", T0 + 1)], 1),
    included: [true, false],
    skipPreview: false,
  };

  function stores() {
    const listeners = new Set<() => void>();
    const task = { id: "task", agent_id: "a" } as Task;
    const agents = {
      items: [a, b],
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
      setConsent: vi.fn(async () => a),
    };
    const replace = (items: Agent[]) => {
      agents.items = items;
      for (const listener of listeners) listener();
    };
    const tasks = { create: vi.fn(async () => task), cancel: vi.fn(async () => task) };
    const matrix = { sendContent: vi.fn(async (): Promise<SendResult> => ({ ok: true, eventId: "$ask" })) };
    return { agents, tasks, matrix, listeners, replace };
  }

  it("pins the first available pair across reordering and clears consent on explicit reselection", () => {
    expect(syncAskSelection(null, [])).toBeNull();
    expect(syncAskSelection(null, [a, b])).toEqual(selectAskAgent(a));
    expect(syncAskSelection(review.recipient, [b, a])).toBe(review.recipient);
    expect(selectedAskAgent(review.recipient, [b, a])).toBe(a);
    expect(selectAskAgent(b).dontAsk).toBe(false);
    for (const items of [[b], [{ ...a, room_id: "!new" }], [{ ...a, capabilities: [] }]]) {
      const lost = syncAskSelection(review.recipient, items);
      expect(lost).toBe("unavailable");
      expect(syncAskSelection(lost, [a, b])).toBe("unavailable");
      expect(selectedAskAgent(lost, [a, b])).toBeUndefined();
    }
  });

  it("never restores excluded text in the title or payload even for a preview-free recipient", async () => {
    const deps = stores();
    const input = { ...review, recipient: selectAskAgent(b), skipPreview: true };
    expect(await submitReviewedAsk(deps, input, () => true)).toBe("!b");
    expect(deps.tasks.create).toHaveBeenCalledWith("b", "Summarize", origin, "keep");
    expect(deps.matrix.sendContent).toHaveBeenCalledWith("!b", expect.objectContaining({
      "com.agentstudio.ask": expect.objectContaining({ lines: [review.lines[0]] }),
    }));
    expect(JSON.stringify(deps.matrix.sendContent.mock.calls)).not.toContain("omit");
    expect(deps.agents.setConsent).not.toHaveBeenCalled();
    expect(deps.listeners.size).toBe(0);
  });

  it("refuses an empty quote, missing target or revoked preview consent before creating a task", async () => {
    const deps = stores();
    await expect(submitReviewedAsk(deps, { ...review, included: [false, false] }, () => true)).rejects.toThrow();
    await expect(submitReviewedAsk(deps, { ...review, skipPreview: true }, () => true)).rejects.toThrow();
    deps.replace([b]);
    await expect(submitReviewedAsk(deps, review, () => true)).rejects.toThrow();
    expect(deps.tasks.create).not.toHaveBeenCalled();
  });

  it("withholds delivery after temporary loss during task creation, even if the agent returns", async () => {
    const deps = stores();
    const sending = submitReviewedAsk(deps, review, () => true);
    deps.replace([b]);
    deps.replace([a, b]);
    await expect(sending).rejects.toThrow("changed");
    expect(deps.matrix.sendContent).not.toHaveBeenCalled();
    expect(deps.tasks.cancel).toHaveBeenCalledWith("task");
    expect(deps.agents.setConsent).not.toHaveBeenCalled();
    expect(deps.listeners.size).toBe(0);
  });

  it("does not grant consent on failure or after a room change during delivery", async () => {
    const deps = stores();
    deps.matrix.sendContent.mockResolvedValueOnce({ ok: false, error: new Error("not sent") });
    await expect(submitReviewedAsk(deps, review, () => true)).rejects.toThrow("not sent");
    deps.matrix.sendContent.mockImplementationOnce(async () => {
      deps.replace([{ ...a, room_id: "!replacement" }]);
      return { ok: true, eventId: "$sent" };
    });
    expect(await submitReviewedAsk(deps, review, () => true)).toBeNull();
    expect(deps.agents.setConsent).not.toHaveBeenCalled();
    expect(deps.tasks.cancel).not.toHaveBeenCalled();
  });

  it("sets per-agent consent only after a successful delivery to the reviewed room", async () => {
    const deps = stores();
    expect(await submitReviewedAsk(deps, review, () => true)).toBe("!a");
    expect(deps.agents.setConsent).toHaveBeenCalledWith("a", true);
    expect(deps.agents.setConsent).toHaveBeenCalledAfter(deps.matrix.sendContent);
  });
});
