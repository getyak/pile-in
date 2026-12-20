import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LOOPBACK_HOSTNAMES, isLoopbackHost } from "../../personal/src/loopback.mjs";

const personalSrc = fileURLToPath(new URL("../../personal/src", import.meta.url));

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

  it("renderer code does not hand-maintain the loopback hostname list outside loopback.mjs", () => {
    const listPattern = /\[\s*(["'])(?:localhost|127\.0\.0\.1)\1\s*,\s*["'](?:localhost|127\.0\.0\.1)["']/;
    const files: string[] = [];
    const collect = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) collect(path);
        else if (/\.(?:ts|tsx|mjs)$/.test(entry.name)) files.push(path);
      }
    };
    collect(personalSrc);
    const offenders = files.filter(path => !path.endsWith("/loopback.mjs") && listPattern.test(readFileSync(path, "utf8")));
    expect(offenders).toEqual([]);
  });
});
