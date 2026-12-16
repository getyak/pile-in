// Build-time replacement for the native manager, including dynamic imports.
// Never load provider drivers, read credentials or start a loopback server.
export const nativeConnectorsEnabled = false;
export function connectorsEnvFromProcess() { return undefined; }
export class ConnectorManager {
  constructor() { throw new Error("Native connectors are unavailable in Core"); }
}
