import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConnectorManager, connectorsEnvFromProcess } from "../src/main/connectors/manager";
import { WebChatConnector } from "../src/main/connectors/webchat";
import { ConnectorStore } from "../src/main/connectors/store";
import { CueClient, CueConnector } from "../src/main/connectors/cue";
import { GrokBotConnector, GrokClient } from "../src/main/connectors/grokbot";
import { readNativeIntegration } from "../src/shared/personal-api";

vi.mock("electron", () => ({ shell: {}, BrowserWindow: vi.fn(), app: { userAgentFallback: "Test" },
  session: { fromPartition: () => ({ setUserAgent() {}, setPermissionRequestHandler() {} }) }, nativeImage: {},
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

it("shows shared legacy web sessions without changing chat registrations", async () => {
  vi.spyOn(WebChatConnector.prototype, "start").mockResolvedValue(undefined);
  const { open, store } = await fixture();
  store.save(["first", "second"].map(id => ({
    id, service: "muse", name: "Muse", token: id, createdAt: "2026-11-12", data: { connectedAt: "2026-11-12" },
  })));
  const manager = await open();
  manager.setAccountLabel("first", "Personal");
  expect(manager.accountInfo("second")).toEqual({ number: 1, shared: true, label: "Personal" });
  expect(manager.registrations().map(r => r.name)).toEqual(["Muse", "Muse"]);
  await manager.remove("first");
  expect(manager.accountInfo("second")).toEqual({ number: 1, label: "Personal" });
});

it.each([undefined, "other"])("does not inherit a legacy Grok label from a bot ID alone (%s)", async authId => {
  vi.spyOn(GrokBotConnector.prototype, "start").mockResolvedValue(undefined);
  vi.spyOn(GrokClient.prototype, "listAgents").mockResolvedValue(["shared", "fresh"].map(id =>
    ({ id, name: "Helper", description: "", sessionId: "test" })));
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ authId, accessToken: "synthetic-access" }))));
  const { open, store } = await fixture();
  store.save([{ id: "old", name: "Helper", service: "grokbot", token: "local", createdAt: "2026-11-12",
    data: { machineId: "legacy", agent: { id: "shared", name: "Helper" }, accessToken: "synthetic-old" } }]);
  const manager = await open();
  manager.setAccountLabel("old", "Work");
  Object.assign(manager, { openExternal: async () => {} });
  const flow = manager.begin("grokbot");
  await vi.waitFor(() => expect(manager.progress(flow).state).toBe("ready"));
  expect(manager.list().map(r => manager.accountInfo(r.id))).toEqual([{ number: 1, label: "Work" }, { number: 2 }]);
});

it("limits gateway actions, validates transport and hides failed probe details", async () => {
  const action = { kind: "connect-gateway", serviceId: "openclaw", endpoint: "https://example.org", value: "fixture-secret" };
  expect(readNativeIntegration(action)).toEqual(action);
  expect(() => readNativeIntegration({ ...action, headers: {} })).toThrow();
  expect(() => readNativeIntegration({ ...action, serviceId: "muse" })).toThrow();
  expect(() => readNativeIntegration({ kind: "connect", serviceId: "hermes" })).toThrow();
  const fetcher = vi.fn().mockResolvedValue(new Response(action.value, { status: 401 }));
  vi.stubGlobal("fetch", fetcher);
  const manager = await (await fixture()).open();
  for (const endpoint of ["http://example.org", "https://a@host", "https://host/?key=x", "https://host/#key", "https://host/../path"]) {
    const flow = manager.begin("openclaw", { ...action, endpoint });
    await expect.poll(() => manager.progress(flow)).toMatchObject({ state: "failed", message: "gateway.address" });
  }
  expect(fetcher).not.toHaveBeenCalled();
  const flow = manager.begin("openclaw", action);
  await expect.poll(() => manager.progress(flow)).toEqual({ state: "failed", message: "gateway.auth" });
  expect(fetcher).toHaveBeenCalledWith("https://example.org/v1/models", expect.objectContaining({ redirect: "error" }));
  expect(manager.list()).toHaveLength(0);
});

it("limits gateway discovery to agent targets and isolates credentials and sessions across restarts", async () => {
  const input = { endpoint: "http://127.0.0.1:18789/v1/", value: "fixture-secret" };
  const turns: { model: string; user: string; key: string }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/models")) return Response.json({ data: ["openclaw", "openclaw/default", "openclaw/work", "openclaw/fixture-secret"].map(id => ({ id })) });
    expect(url).toBe("http://127.0.0.1:18789/v1/chat/completions");
    turns.push({ ...JSON.parse(String(init.body)), key: new Headers(init.headers).get("Authorization") });
    return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: "ok" } }] });
  }));
  const { open } = await fixture();
  const manager = await open();
  const choose = async (value: string) => {
    const flow = manager.begin("openclaw", { ...input, value });
    await expect.poll(() => manager.progress(flow)).toMatchObject({ state: "choose" });
    return flow;
  };
  const cancelled = await choose(input.value);
  manager.cancel(cancelled);
  await manager.choose(cancelled, "0");
  expect(manager.list()).toHaveLength(0);
  for (const value of [input.value, "fixture-secret-other"]) {
    const flow = await choose(value);
    await manager.choose(flow, "1");
    await expect.poll(() => manager.progress(flow).state).toBe("ready");
  }
  const sibling = manager.begin("openclaw", input);
  await expect.poll(() => manager.progress(sibling).state).toBe("ready");
  const duplicate = manager.begin("openclaw", { ...input, endpoint: "http://127.0.0.1:18789" });
  await expect.poll(() => manager.progress(duplicate)).toEqual({ state: "failed", message: "No new assistants" });
  const [a, b, c] = manager.list().map(record => record.id) as [string, string, string];
  expect([a, b, c].map(id => manager.accountInfo(id)?.number)).toEqual([1, 2, 1]);
  expect(JSON.stringify(manager.registrations())).not.toContain(input.value);
  const send = (m: ConnectorManager, id: string, session_id = "thread:A") => m.sendDirect(id, { session_id, message_id: String(turns.length), sent_at: "", text: "hello" });
  await send(manager, a); await send(manager, b); await send(manager, a, "thread:B");
  await manager.stop();
  await send(await open(), a);
  expect(turns.map(item => item.model)).toEqual(Array(4).fill("openclaw/work"));
  expect(turns[0]!.user).toEqual(turns[3]!.user);
  expect(new Set(turns.map(item => item.user)).size).toBe(3);
  expect(turns[0]!.key).not.toBe(turns[1]!.key);
});

it("never treats partial, secret-bearing or ambiguous Hermes turns as complete or retries them", async () => {
  const key = "fixture-secret";
  const model = "a".repeat(125);
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ data: [
    { id: model, owned_by: "hermes" }, { id: "fast", parent: "hermes-agent", owned_by: "hermes" },
  ] }));
  vi.stubGlobal("fetch", fetcher);
  const manager = await (await fixture()).open();
  const flow = manager.begin("hermes", { endpoint: "https://example.org/p/work", value: key });
  await expect.poll(() => manager.progress(flow).state).toBe("ready");
  const send = () => manager.sendDirect(manager.list()[0]!.id, { session_id: "thread:A", message_id: "msg", sent_at: "", text: "hello" });
  for (const [finish_reason, content] of [["length", "partial"], ["stop", key]]) {
    fetcher.mockResolvedValueOnce(Response.json({ choices: [{ finish_reason, message: { role: "assistant", content } }] }));
    await expect(send()).rejects.toThrow("Unconfirmed gateway response");
  }
  fetcher.mockRejectedValueOnce(new Error(key));
  await expect(send()).rejects.toThrow("Unconfirmed gateway response");
  expect(fetcher).toHaveBeenCalledTimes(4);
  expect(manager.registrations()[0]!.name.length).toBeLessThanOrEqual(100);
  expect(JSON.parse(fetcher.mock.calls[1]![1].body).model).toBe(model);
  fetcher.mockRejectedValueOnce(new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }));
  await expect(send()).rejects.toMatchObject({ name: "NotSentError", reason: "not_ready" });
  fetcher.mockResolvedValueOnce(new Response("", { status: 429 }));
  await expect(send()).rejects.toMatchObject({ name: "NotSentError" });
  expect(fetcher).toHaveBeenLastCalledWith("https://example.org/p/work/v1/chat/completions", expect.objectContaining({ redirect: "error" }));
});
