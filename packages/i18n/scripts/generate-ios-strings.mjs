#!/usr/bin/env node
// Writes apps/ios/Support/<region>.lproj/Localizable.strings from the shared catalogs.
//
// iOS resolves a SwiftUI Text("...") through the strings file whose key is that
// English literal, so this bridge keys every entry by its English text. It
// merges: entries the app already has stay, catalog entries are added or
// refreshed, and nothing is reordered. Run it after building the package, and
// add a new .lproj to apps/ios/project.yml and to CFBundleLocalizations in
// apps/ios/Support/Info.plist by hand.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { localeMetadata, locales, namespaces } from "../dist/index.js";

const support = fileURLToPath(new URL("../../../apps/ios/Support/", import.meta.url));
const project = fileURLToPath(new URL("../../../apps/ios/project.yml", import.meta.url));
const infoPlist = fileURLToPath(new URL("../../../apps/ios/Support/Info.plist", import.meta.url));
const checkOnly = process.argv.includes("--check");

const quoted = (text) => JSON.stringify(text);
const entryLine = (key, value) => quoted(key) + " = " + quoted(value) + ";";

/** Catalog entries as iOS pairs: the English text is the key, the translation is the value. */
function catalogEntries(locale) {
  const entries = new Map();
  for (const [namespace, catalogs] of Object.entries(namespaces)) {
    for (const [key, message] of Object.entries(catalogs.en)) {
      const value = catalogs[locale][key];
      if (value === undefined) continue;
      const english = typeof message === "string" ? message : message.other;
      // A separator or other punctuation is not a sentence an app looks up by its English text.
      if (!/[A-Za-z0-9]/.test(english)) continue;
      const text = typeof value === "string" ? value : value.other;
      const id = namespace + "." + key;
      const existing = entries.get(english);
      if (existing && existing.value !== text) {
        console.warn("  " + quoted(english) + " differs between " + existing.id + " and " + id + "; keeping " + existing.id);
        continue;
      }
      entries.set(english, { id, value: text });
    }
  }
  return entries;
}

function trailingNewline(text) {
  let end = text.length;
  while (end > 0 && text[end - 1] === "\n") end -= 1;
  return text.slice(0, end) + "\n";
}

async function mergeLocale(locale) {
  const region = localeMetadata[locale].iosRegion;
  const file = support + region + ".lproj/Localizable.strings";
  const entries = catalogEntries(locale);
  let original = "";
  try {
    original = await readFile(file, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const lines = original === "" ? [] : original.split("\n");
  const positions = new Map();
  lines.forEach((raw, position) => {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('"')) return;
    const separator = trimmed.indexOf('" = "');
    if (separator < 0) return;
    positions.set(trimmed.slice(1, separator), position);
  });
  const added = [];
  const changed = [];
  for (const [key, entry] of entries) {
    const wanted = entryLine(key, entry.value);
    const position = positions.get(key);
    if (position === undefined) {
      added.push(wanted);
      continue;
    }
    if (lines[position].trim() !== wanted) {
      lines[position] = wanted;
      changed.push(entry.id);
    }
  }
  const output = trailingNewline(
    lines.concat(added.length > 0 ? ["", "// Generated from the @agentstudio/i18n catalogs; edit the catalog, not this file.", ...added] : []).join("\n"),
  );
  if (output !== original && !checkOnly) {
    await mkdir(support + region + ".lproj", { recursive: true });
    await writeFile(file, output, "utf8");
  }
  return { locale, region, file, added: added.length, changed: changed.length };
}

const results = [];
for (const locale of locales) results.push(await mergeLocale(locale));
for (const result of results) {
  const state = result.added + result.changed === 0 ? "up to date" : result.added + " to add, " + result.changed + " to refresh";
  console.log(result.region + ".lproj: " + state);
}

const projectText = await readFile(project, "utf8");
const plistText = await readFile(infoPlist, "utf8");
for (const locale of locales) {
  const region = localeMetadata[locale].iosRegion;
  const missing = [];
  if (!projectText.includes(region + ".lproj")) missing.push("project.yml");
  if (!plistText.includes("<string>" + region + "</string>")) missing.push("Info.plist CFBundleLocalizations");
  if (missing.length > 0) console.warn(region + " is not wired into " + missing.join(" and ") + "; the app will not load it yet.");
}

const pending = results.filter((result) => result.added + result.changed > 0);
if (checkOnly && pending.length > 0) {
  console.error("iOS strings are out of date; run pnpm --filter @agentstudio/i18n generate:ios");
  process.exit(1);
}
