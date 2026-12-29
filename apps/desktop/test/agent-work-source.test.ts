import { expect, it, vi } from "vitest";
import { createAgentWorkSource, type WorkSnapshot } from "../../personal/src/agent-work-source";

function deferred() {
  let resolve!: (data: WorkSnapshot) => void;
  const promise = new Promise<WorkSnapshot>(done => { resolve = done; });
  return { promise, resolve };
}
const empty = { tasks: [], seen: [] };

it("coalesces polls and starts exactly one fresh lookup after a click during a poll", async () => {
  const old = deferred();
  const fresh = { tasks: [], seen: ["new"] };
  const read = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValue(fresh);
  const source = createAgentWorkSource(read, vi.fn(), vi.fn(), vi.fn());
  const poll = source.poll();
  expect(source.poll()).toBe(poll);
  const click = source.reload();
  expect(source.reload()).toBe(click);
  expect(read).toHaveBeenCalledTimes(1);
  old.resolve(empty);
  expect(await click).toBe(fresh);
  expect(read).toHaveBeenCalledTimes(2);
});

it("keeps confirmed reads across an older in-flight response but accepts the next authoritative snapshot", async () => {
  const old = deferred();
  const publish = vi.fn();
  const read = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValue(empty);
  const source = createAgentWorkSource(read, vi.fn(), publish, vi.fn());
  const poll = source.poll();
  await source.markSeen("a");
  await source.markSeen("b");
  old.resolve({ tasks: [], seen: ["a"] });
  expect((await poll)?.seen).toEqual(["a", "b"]);
  expect(publish).toHaveBeenLastCalledWith({ tasks: [], seen: ["a", "b"] });
  expect(await source.poll()).toBe(empty);
});

it("never clears unread on a failed write, and allows recovery after a failed lookup", async () => {
  const publish = vi.fn(), fail = vi.fn();
  const offline = new Error("offline");
  const read = vi.fn().mockRejectedValueOnce(offline).mockResolvedValue(empty);
  const source = createAgentWorkSource(read, vi.fn().mockRejectedValue(offline), publish, fail);
  expect(await source.reload()).toBeNull();
  expect(fail).toHaveBeenCalledWith(offline);
  await source.markSeen("a");
  await source.poll();
  expect(publish).toHaveBeenCalledWith(empty);
  expect(publish).not.toHaveBeenCalledWith({ tasks: [], seen: ["a"] });
});

it("reuses identical snapshots across a failed poll, but checks every field on the next read", async () => {
  const published = vi.fn(), fail = vi.fn();
  const task = { team: null, origin: { threadId: "a", decisionId: "1" } };
  const first = { tasks: [task], seen: [] };
  const changed = { tasks: [{ ...task, origin: { ...task.origin, decisionId: "2" } }], seen: [] };
  const read = vi.fn().mockResolvedValueOnce(first).mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(structuredClone(first)).mockResolvedValueOnce(changed).mockResolvedValueOnce(empty);
  const source = createAgentWorkSource(read, vi.fn(), published, fail);
  expect(await source.poll()).toBe(first);
  expect(await source.poll()).toBeNull();
  expect(await source.poll()).toBe(first);
  expect(published).toHaveBeenCalledTimes(2);
  expect(await source.reload()).toBe(changed);
  expect(await source.reload()).toBe(empty);
  expect(read).toHaveBeenCalledTimes(5);
});
