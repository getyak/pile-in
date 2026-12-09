import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The composer is not rendered here, so reading the source is the only way to keep a mention pick on
// the function the search tests cover. A pick that bypasses it would send what was typed to search.
const messenger = readFileSync(fileURLToPath(new URL("../../personal/src/Messenger.tsx", import.meta.url)), "utf8");
const body = (name: string) => {
  const start = messenger.indexOf(`function ${name}(`);
  expect(start, `${name} should still exist in Messenger.tsx`).toBeGreaterThan(-1);
  return messenger.slice(start, start + 400);
};

it("writes the picked contact handle through the function the search tests cover", () => {
  expect(body("selectMention")).toContain("applyMention(composerText, person.handle)");
});

it("keeps the keyboard and the pointer on that one pick", () => {
  expect(messenger).toContain("selectMention(activeMentionContact)");
  expect(messenger).toContain("onChoose={selectMention}");
});