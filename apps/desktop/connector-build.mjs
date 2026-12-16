import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export function connectorProfile(value = process.env.PILE_IN_CONNECTORS ?? "compatibility") {
  if (value !== "core" && value !== "compatibility") throw new Error("Invalid connector profile");
  return value;
}

// Check the actual graph, including dynamically imported chunks. Only shared
// message types may remain in a Core build.
export function connectorModules(ids, profile) {
  const modules = [...new Set(ids.map(id => id.replaceAll("\\", "/").split("/src/main/connectors/")[1])
    .filter(Boolean))].sort();
  if (profile === "core" && modules.some(id => id !== "types.ts")) {
    throw new Error("Unexpected connector modules in Core: " + modules.join(", "));
  }
  return modules;
}

// Scan the staged files too. Copied JS and stale chunks do not appear in the
// current Rollup graph.
export function verifyConnectorBuild(out, expected) {
  const info = JSON.parse(readFileSync(join(out, "main/build-info.json"), "utf8"));
  if (info.connectorProfile !== connectorProfile(expected) || !Array.isArray(info.connectorModules)) {
    throw new Error("Connector profile does not match the package");
  }
  if (expected !== "core") return;
  if (info.connectorModules.some(id => id !== "types.ts")) throw new Error("Unexpected Core module inventory");
  function scan(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      if (entry.isDirectory()) scan(file);
      else if (!entry.isFile()) throw new Error("Unexpected link or special file in desktop build");
      else if (/\.(?:[cm]?js|map|html)$/i.test(file) &&
        /x-cursor-checksum|AGENTSTUDIO_(?:GROKBOT|CUE)_API_URL|globalThis\.__agentstudio\s*=|__agentstudio_dismiss|agentstudio-grokbot-shapes/.test(readFileSync(file, "utf8"))) {
        throw new Error("Native connector code in Core output: " + entry.name);
      }
    }
  }
  scan(out);
}
