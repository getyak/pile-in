import { contextBridge, ipcRenderer } from "electron";
import { MATRIX_IPC, type MatrixRuntimeCommand, type MatrixRuntimeResult } from "../shared/federated-matrix";

// The main process owns the language; the runtime adopts it before its own modules evaluate.
let locale: string | null = null;
try {
  locale = (ipcRenderer.sendSync(MATRIX_IPC.locale) as string | null) ?? null;
} catch {
  // No owner answered yet; the runtime starts in the language Pile In shipped in.
}

contextBridge.exposeInMainWorld("agentRoomMatrixRuntime", {
  locale,
  onLocaleChanged: (callback: (locale: string) => void) => {
    ipcRenderer.on(MATRIX_IPC.localeChanged, (_event, value: string) => callback(value));
  },
  listen: (callback: (id: string, command: MatrixRuntimeCommand) => void) => {
    ipcRenderer.on(MATRIX_IPC.command, (_event, id: string, command: MatrixRuntimeCommand) => callback(id, command));
  },
  onCancel: (callback: (id: string) => void) => ipcRenderer.on(MATRIX_IPC.cancel, (_event, id: string) => callback(id)),
  reply: (id: string, result: MatrixRuntimeResult | { error: string }) => ipcRenderer.send(MATRIX_IPC.result, id, result),
  changed: () => ipcRenderer.send(MATRIX_IPC.signal),
  authorityChanged: (kind: "rooms" | "owner") => ipcRenderer.send(MATRIX_IPC.authorityChanged, kind),
  deviceInboxChanged: () => ipcRenderer.send(MATRIX_IPC.deviceInboxChanged),
});
