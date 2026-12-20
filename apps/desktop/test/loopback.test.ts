import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LOOPBACK_HOSTNAMES, isLoopbackHost, isLoopbackHttpUrl } from "../../personal/src/loopback.mjs";

const scannedRoots = [
  fileURLToPath(new URL("../../personal/src", import.meta.url)),
  fileURLToPath(new URL("../src", import.meta.url)),
];

describe("personal web loopback hosts", () => {
  it("accepts only the URL hostname forms of loopback", () => {
    expect(LOOPBACK_HOSTNAMES).toEqual(["localhost", "127.0.0.1", "[::1]"]);
    for (const url of ["http://localhost", "http://localhost:18740", "http://127.0.0.1", "http://127.0.0.1:3000", "http://[::1]", "http://[::1]:8080"]) {
      expect(isLoopbackHost(new URL(url).hostname), url).toBe(true);
    }
    for (const host of ["localhost.", "LOCALHOST", "127.0.0.2", "127.0.0.1.", "[::2]", "0.0.0.0", "::1", "example.com", "", " "]) {
      expect(isLoopbackHost(host), host).toBe(false);
    }
  });

  it("accepts http(s) loopback URLs through URL parsing", () => {
    for (const value of ["http://localhost", "http://localhost:18740/x", "https://127.0.0.1:3000/a?b=1", "http://[::1]:8080", "HTTP://LOCALHOST:1", " http://localhost:18740 "]) {
      expect(isLoopbackHttpUrl(value), value).toBe(true);
    }
    for (const value of ["ftp://localhost", "http://127.0.0.2", "http://localhost.", "http://localhost.example.com", "localhost:3000", "http://[::1", "ws://localhost", "", " ", "http://localhost:badport", "https://example.com", undefined, null, 1, {}]) {
      expect(isLoopbackHttpUrl(value), String(value)).toBe(false);
    }
  });

  it("renderer and desktop code do not hand-maintain the loopback hostname list outside loopback.mjs", () => {
    const files: string[] = [];
    const collect = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) collect(path);
        else if (/\.(?:ts|tsx|mjs)$/.test(entry.name)) files.push(path);
      }
    };
    for (const root of scannedRoots) collect(root);
    const offenders = files.filter(path => {
      if (path.endsWith("/loopback.mjs")) return false;
      const source = readFileSync(path, "utf8");
      for (const match of source.matchAll(/\[([^\[\]]*)\]/g)) {
        const hosts = [...match[1].matchAll(/["']([^"']+)["']/g)].map(entry => entry[1]).filter(value => isLoopbackHost(value));
        if (hosts.length >= 2) return true;
      }
      return false;
    });
    expect(offenders).toEqual([]);
  });
});
