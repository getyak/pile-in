import { it, expect } from "vitest";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { avatarSource } from "../src/main/connectors/avatar-source";

it("only serves indexed JavaScript files for the private avatar origin", async () => {
  const assets = mkdtempSync(join(tmpdir(), "shape-modules-"));
  try {
    writeFileSync(join(assets, "shape #1.js"), "export default 1");
    writeFileSync(join(assets, "other.txt"), "text");
    if (process.platform !== "win32") symlinkSync(join(assets, "other.txt"), join(assets, "link.js"));
    const source = avatarSource(assets);
    writeFileSync(join(assets, "late.js"), "export default 2");
    const url = source.pick("shape");
    expect(source.allows(url)).toBe(true);
    expect(await source.response(url).text()).toBe("export default 1");
    expect(source.response(source.page).headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(source.allows("data:image/svg+xml,")).toBe(true);
    for (const other of [url + "?v", "file:///shape.js", "data:text/html,test", "https://example.org/",
      source.page + "other.txt", source.page + "link.js", source.page + "late.js", source.page + "../shape.js"]) {
      expect(source.allows(other)).toBe(false);
      expect(source.response(other).status).toBe(404);
    }
    expect(() => source.pick("missing")).toThrow();
  } finally { rmSync(assets, { recursive: true, force: true }); }
});
