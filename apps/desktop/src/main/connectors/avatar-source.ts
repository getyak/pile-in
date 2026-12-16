import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// A private, in-memory Electron session handles this HTTPS origin locally.
// Resolve only exact entries in the installed asset directory. No request
// path ever becomes a filesystem path, and no missing file falls through.
export function avatarSource(assets: string) {
  const page = "https://avatar.invalid/";
  const modules = new Map<string, string>();
  for (const item of readdirSync(assets, { withFileTypes: true })) {
    if (item.isFile() && item.name.endsWith(".js")) {
      modules.set(page + encodeURIComponent(item.name), item.name);
    }
  }
  return {
    page,
    pick(prefix: string) {
      for (const [url, name] of modules) if (name.startsWith(prefix)) return url;
      throw new Error("Missing local avatar module");
    },
    allows(url: string) {
      return url === page || modules.has(url) || url.startsWith("data:image/");
    },
    response(url: string) {
      if (url === page) return new Response("<!doctype html><title>Avatar</title>", { headers: {
        "Content-Type": "text/html",
        "Content-Security-Policy": "default-src 'none'; script-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; worker-src 'none'",
      } });
      const name = modules.get(url);
      if (!name) return new Response(null, { status: 404 });
      return new Response(readFileSync(join(assets, name), "utf8"), {
        headers: { "Content-Type": "text/javascript", "X-Content-Type-Options": "nosniff" },
      });
    },
  };
}
