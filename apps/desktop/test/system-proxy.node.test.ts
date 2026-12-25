import { describe, expect, it } from "vitest";
import { proxyUrlFromResolution, systemProxyEnv } from "../src/main/system-proxy";

describe("system proxy env", () => {
  it("reads an HTTP proxy from Chromium's resolution and ignores non-HTTP entries", () => {
    expect(proxyUrlFromResolution("PROXY 127.0.0.1:7897")).toBe("http://127.0.0.1:7897");
    expect(proxyUrlFromResolution("PROXY [::1]:8080; DIRECT")).toBe("http://[::1]:8080");
    expect(proxyUrlFromResolution("DIRECT")).toBeUndefined();
    expect(proxyUrlFromResolution("SOCKS5 127.0.0.1:1080")).toBeUndefined();
    expect(proxyUrlFromResolution("PROXY 127.0.0.1:99999")).toBeUndefined();
  });

  it("adds upper and lower case proxy variables with loopback bypass", async () => {
    const env = await systemProxyEnv(async () => "PROXY 127.0.0.1:7897; DIRECT", {});
    expect(env).toEqual({
      HTTPS_PROXY: "http://127.0.0.1:7897", HTTP_PROXY: "http://127.0.0.1:7897",
      https_proxy: "http://127.0.0.1:7897", http_proxy: "http://127.0.0.1:7897",
      NO_PROXY: "localhost,127.0.0.1,[::1]", no_proxy: "localhost,127.0.0.1,[::1]",
      NODE_USE_ENV_PROXY: "1",
    });
  });

  it("keeps an explicit shell proxy and still bypasses loopback for Node fetch", async () => {
    const env = await systemProxyEnv(async () => "PROXY 127.0.0.1:7897", {
      https_proxy: "http://127.0.0.1:9999", NO_PROXY: "corp.example",
    });
    expect(env).toEqual({
      NO_PROXY: "corp.example,localhost,127.0.0.1,[::1]", no_proxy: "corp.example,localhost,127.0.0.1,[::1]",
      NODE_USE_ENV_PROXY: "1",
    });
  });

  it("does not hold startup on a failed, direct or unresolved proxy lookup", async () => {
    expect(await systemProxyEnv(async () => "DIRECT", {})).toEqual({});
    expect(await systemProxyEnv(async () => { throw new Error("proxy unavailable"); }, {})).toEqual({});
    expect(await systemProxyEnv(() => { throw new Error("sync failure"); }, {})).toEqual({});
    const started = Date.now();
    expect(await systemProxyEnv(() => new Promise(() => {}), {}, 25)).toEqual({});
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
