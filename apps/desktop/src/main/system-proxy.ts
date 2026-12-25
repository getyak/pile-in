// Resolve the operating system's HTTP proxy for Node-based child processes.
// Chromium (and Electron's renderer) follow the macOS proxy settings; a plain
// Node fetch ignores them, so model workers would otherwise connect directly
// through a poisoned DNS answer or an unreachable route.
import { LOOPBACK_HOSTNAMES } from "../../../personal/src/loopback.mjs";

const PROXY_ENTRY = /^\s*PROXY\s+(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+):(\d{1,5})\s*$/;
const PROXY_KEYS = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"];

/** Read Chromium's proxy resolution into a proxy URL Node's fetch can use. */
export function proxyUrlFromResolution(resolution: string): string | undefined {
  for (const entry of String(resolution).split(";")) {
    const match = PROXY_ENTRY.exec(entry);
    if (!match) continue;
    const port = Number(match[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    return `http://${match[1]}:${port}`;
  }
  return undefined;
}

function bypassEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const bypass = new Set([...(env.NO_PROXY || env.no_proxy || "").split(","), ...LOOPBACK_HOSTNAMES]
    .map(value => value.trim()).filter(Boolean));
  const noProxy = [...bypass].join(",");
  return { NO_PROXY: noProxy, no_proxy: noProxy, NODE_USE_ENV_PROXY: "1" };
}

/**
 * Resolve the system HTTP proxy once. Explicit shell proxy variables win; when
 * they exist only the loopback bypass and Node fetch opt-in are added. Any
 * lookup failure or timeout leaves startup on the direct route.
 */
export async function systemProxyEnv(
  resolve: (url: string) => Promise<string>,
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs = 1500,
): Promise<NodeJS.ProcessEnv> {
  const explicit = PROXY_KEYS.some(key => Boolean(env[key]));
  let url: string | undefined;
  if (!explicit) {
    const resolved = await new Promise<string>(done => {
      const timer = setTimeout(() => done(""), timeoutMs);
      timer.unref?.();
      Promise.resolve().then(() => resolve("https://api.openai.com/v1/responses")).then(value => {
        clearTimeout(timer);
        done(typeof value === "string" ? value : "");
      }, () => {
        clearTimeout(timer);
        done("");
      });
    });
    url = proxyUrlFromResolution(resolved);
    if (!url) return {};
  }
  return {
    ...(url ? { HTTPS_PROXY: url, HTTP_PROXY: url, https_proxy: url, http_proxy: url } : {}),
    ...bypassEnvironment(env),
  };
}
