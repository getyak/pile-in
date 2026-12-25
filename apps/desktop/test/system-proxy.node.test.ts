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
    });
  });

  it("does not override an explicit shell proxy or a direct route", async () => {
    expect(await systemProxyEnv(async () => "PROXY 127.0.0.1:7897", { https_proxy: "http://127.0.0.1:9999" })).toEqual({});
    expect(await systemProxyEnv(async () => "DIRECT", {})).toEqual({});
    expect(await systemProxyEnv(async () => { throw new Error("proxy unavailable"); }, {})).toEqual({});
  });

  it("does not hold startup on an unresolved proxy lookup", async () => {
    const started = Date.now();
    expect(await systemProxyEnv(() => new Promise(() => {}), {}, 25)).toEqual({});
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
