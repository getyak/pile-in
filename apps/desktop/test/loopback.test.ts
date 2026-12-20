import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LOOPBACK_HOSTNAMES, isLoopbackHost, isLoopbackHttpUrl } from "../../personal/src/loopback.mjs";

const canonicalModule = fileURLToPath(new URL("../../personal/src/loopback.mjs", import.meta.url));
const scannedRoots = [
  fileURLToPath(new URL("../../personal/src", import.meta.url)),
  fileURLToPath(new URL("../src", import.meta.url)),
];

// Quotes are matched as units so bracketed hostnames such as "[::1]" do not stop the array scan.
const loopbackLists = (source: string) => [...source.matchAll(/\[((?:[^\[\]"']|"[^"]*"|'[^']*')*)\]/g)].flatMap(match => {
  const hosts = [...match[1].matchAll(/["']([^"']+)["']/g)].map(entry => entry[1]).filter(value => isLoopbackHost(value));
  return hosts.length >= 2 ? [hosts] : [];
});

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
    for (const value of ["ftp://localhost", "http://127.0.0.2", "http://localhost.", "http://localhost.example.com", "localhost:3000", "http://[::1", "ws://localhost", "", " ", "http://localhost:badport", "https://example.com", "http://user:pass@localhost:8080", "http://evil.com@localhost:8080", undefined, null, 1, {}]) {
      expect(isLoopbackHttpUrl(value), String(value)).toBe(false);
    }
  });

  it("scan detects inline loopback lists in any order, quote style and with bracketed IPv6", () => {
    for (const sample of ["['127.0.0.1', 'localhost', '[::1]']", '["localhost", "127.0.0.1", "[::1]"]', '["localhost", "[::1]"]', "['[::1]', '127.0.0.1']", '[ "127.0.0.1" , "localhost" ]']) {
      expect(loopbackLists(sample), sample).toHaveLength(1);
    }
    expect(loopbackLists("const only = ['127.0.0.1'];")).toEqual([]);
    expect(loopbackLists('const url = "http://[::1]:8080";')).toEqual([]);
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
    const offenders = files.filter(path => path !== canonicalModule && loopbackLists(readFileSync(path, "utf8")).length > 0);
    expect(offenders).toEqual([]);
  });
});
