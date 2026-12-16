import { mkdirSync, mkdtempSync, symlinkSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWebServer, resolvePath } from "../scripts/serve-web.mjs";

let dir: string;
let base: string;
let server: ReturnType<typeof createWebServer>;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "agentstudio-web-"));
  writeFileSync(join(dir, "index.html"), "<html>app</html>");
  mkdirSync(join(dir, "_expo"));
  writeFileSync(join(dir, "_expo", "a.js"), "console.log(1)");
  if (process.platform !== "win32") symlinkSync(join(dir, "index.html"), join(dir, "shortcut.html"));
  mkdirSync(join(dir, "docs"));
  writeFileSync(join(dir, "docs", "index.html"), "docs");
  server = createWebServer(dir);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("serve-web", () => {
  it("serves files with a content type", async () => {
    const res = await fetch(`${base}/_expo/a.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/javascript");
    expect(res.headers.get("cache-control")).toContain("immutable");
  });
  it.each(["/docs", "/docs/"])("uses the subdirectory index at %s", async path => {
    expect(await (await fetch(base + path)).text()).toBe("docs");
  });
  it("falls back to index.html for app routes", async () => {
    const res = await fetch(`${base}/inbox/some-room`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<html>app</html>");
  });
  it("404s for missing assets", async () => {
    expect((await fetch(`${base}/missing.png`)).status).toBe(404);
  });
  it("serves only the regular files in the export", async () => {
    writeFileSync(join(dir, "later.txt"), "not in the export");
    expect((await fetch(`${base}/later.txt`)).status).toBe(404);
    expect((await fetch(`${base}/shortcut.html`)).status).toBe(404);
  });
  it("never leaves the root", () => {
    expect(resolvePath(dir, "/../../etc/passwd")).toBeNull();
    expect(resolvePath(dir, "/%2e%2e/secret")).toBeNull();
    expect(resolvePath(dir, "/ok.js")).toBe(join(dir, "ok.js"));
  });
});
