import { afterEach, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { PERSONAL_IPC, type AgentStudioPersonal } from "../src/shared/personal-api";

const bridge = vi.hoisted(() => ({ exposeInMainWorld: vi.fn(), send: vi.fn() }));
vi.mock("electron", () => ({
  contextBridge: bridge,
  ipcRenderer: Object.assign(new EventEmitter(), { sendSync: () => ({}), send: bridge.send }),
}));

afterEach(() => vi.unstubAllGlobals());

it("checks for unsaved media again after waiting and freezes input only for a confirmed restart", async () => {
  const body = { inert: false };
  vi.stubGlobal("document", { body });
  await import("../src/preload/personal");
  const { ipcRenderer } = await import("electron");
  const api = bridge.exposeInMainWorld.mock.calls[0]![1] as AgentStudioPersonal;
  const attempt = (token: string, expected: boolean) => {
    ipcRenderer.emit(PERSONAL_IPC.prepareUpdate, {}, token);
    expect(bridge.send).toHaveBeenLastCalledWith(PERSONAL_IPC.updateReady, token, expected);
    expect(body.inert).toBe(expected);
  };
  attempt("startup", false);
  let recording = true, pendingMedia = false;
  const unsubscribe = api.onBeforeUpdate!(() => !recording && !pendingMedia);
  attempt("recording", false);
  recording = false;
  pendingMedia = true;
  attempt("preview", false);
  pendingMedia = false;
  attempt("idle", true);
  ipcRenderer.emit(PERSONAL_IPC.cancelPrepareUpdate, {}, "preview");
  expect(body.inert).toBe(true);
  ipcRenderer.emit(PERSONAL_IPC.cancelPrepareUpdate, {}, "idle");
  expect(body.inert).toBe(false);
  unsubscribe();
  attempt("unmounted", false);
  api.onBeforeUpdate!(() => { throw new Error("draft write failed"); });
  attempt("storage", false);
});
