import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConnectorManager, connectorsEnvFromProcess } from "../src/main/connectors/manager";
import { ConnectorStore } from "../src/main/connectors/store";
import { CueClient, CueConnector } from "../src/main/connectors/cue";
import { GrokBotConnector, GrokClient } from "../src/main/connectors/grokbot";
import { readNativeIntegration } from "../src/shared/personal-api";

vi.mock("electron", () => ({ shell: {}, BrowserWindow: vi.fn(), app: {}, nativeImage: {},
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() } }));
const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "pile-pa-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const open = async () => {
    const manager = new ConnectorManager(connectorsEnvFromProcess(), dir, { eventSink: () => {} });
    cleanups.push(() => manager.stop());
    await manager.start();
    return manager;
  };
  return { open, store: new ConnectorStore(dir) };
}

it("groups Cue siblings, scopes task IDs and keeps account details out of registrations", async () => {
  vi.spyOn(CueConnector.prototype, "start").mockResolvedValue(undefined);
  vi.spyOn(CueClient.prototype, "me").mockResolvedValueOnce({ name: "Alice", email: "a@example.org" })
    .mockResolvedValue({ name: "Bob", email: "b@example.org" });
  vi.spyOn(CueClient.prototype, "listAgents").mockResolvedValue(["1", "2"].map(id => ({ id, name: "Cue", taskId: id, about: "" })));
  const { open } = await fixture();
  const manager = await open();
  const connect = async (key: string) => {
    const login = { service: "cue", abort: new AbortController(), progress: {} };
    await (manager as unknown as { cueConnect(login: object, key: string): Promise<void> }).cueConnect(login, key);
    return login.progress;
  };
  await connect("synthetic-a");
  await connect("synthetic-b");
  expect(await connect("synthetic-b")).toMatchObject({ state: "failed" });
  const items = manager.list();
  expect(items).toHaveLength(4);
  manager.setAccountLabel(items[0]!.id, "Personal");
  expect(manager.accountInfo(items[1]!.id)).toMatchObject({ number: 1, label: "Personal", name: "Alice", email: "a@example.org" });
  expect(manager.accountInfo(items[2]!.id)).toEqual({ number: 2, name: "Bob", email: "b@example.org" });
  expect(JSON.stringify([items, manager.registrations()])).not.toMatch(/example.org|Personal|Alice|Bob|synthetic-/);
  await manager.stop();
  const restored = await open();
  expect(restored.accountInfo(items[0]!.id)?.label).toBe("Personal");
  restored.setAccountLabel(items[1]!.id, "");
  expect(restored.accountInfo(items[0]!.id)?.label).toBeUndefined();
  expect(() => restored.setAccountLabel("unknown", "X")).toThrow();
});

it("preserves identical bot IDs under distinct Grok owners through restart", async () => {
  vi.spyOn(GrokBotConnector.prototype, "start").mockResolvedValue(undefined);
  vi.spyOn(GrokClient.prototype, "listAgents").mockResolvedValue([{ id: "bot", name: "Helper", description: "", sessionId: "test" }]);
  let owner = "one";
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ authId: owner, accessToken: "synthetic-access" }))));
  const { open, store } = await fixture();
  const manager = await open();
  Object.assign(manager, { openExternal: async () => {} });
  for (const [id, state] of [["one", "ready"], ["two", "ready"], ["one", "failed"]] as const) {
    owner = id;
    const flow = manager.begin("grokbot");
    await vi.waitFor(() => expect(manager.progress(flow).state).toBe(state));
  }
  await manager.stop();
  const restored = await open();
  const ids = restored.list().map(i => i.id);
  expect(ids.map(id => restored.accountInfo(id))).toEqual([{ number: 1 }, { number: 2 }]);
  restored.setAccountLabel(ids[0]!, "Work");
  expect(store.load().map(r => (r.data as { agent: { id: string } }).agent.id)).toEqual(["bot", "bot"]);
  expect(restored.registrations().map(r => r.name)).toEqual(["Helper", "Helper · #2"]);
});

it("accepts only bounded local account labels and an instance ID", () => {
  const action = { kind: "account-label", instanceId: "local_instance", label: "工作" };
  expect(readNativeIntegration(action)).toEqual(action);
  for (const label of [null, "\n", "\u202e", "x".repeat(49)]) expect(() => readNativeIntegration({ ...action, label })).toThrow();
  expect(() => readNativeIntegration({ ...action, email: "owner@example.org" })).toThrow();
});
