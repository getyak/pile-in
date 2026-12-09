import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The composer is not rendered here, so reading the source is the only way to keep a mention pick on
// the function the search tests cover. A pick that bypasses it would send what was typed to search.
const messenger = readFileSync(fileURLToPath(new URL("../../personal/src/Messenger.tsx", import.meta.url)), "utf8");
// A comment would satisfy a text search without wiring anything, so comments never count as the pick.
const code = messenger
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .split("\n")
  .filter(line => !line.trim().startsWith("//"))
  .join("\n");

const at = (marker: string) => {
  const index = code.indexOf(marker);
  expect(index, `${marker} should still exist in Messenger.tsx`).toBeGreaterThan(-1);
  return index;
};

// The block that follows a marker, from its opening brace to the brace that closes it, so a branch
// that is only reformatted still reads as the same branch.
const block = (marker: string) => {
  const open = code.indexOf("{", at(marker));
  let depth = 0;
  for (let index = open; index < code.length; index += 1) {
    if (code[index] === "{") depth += 1;
    else if (code[index] === "}") {
      depth -= 1;
      if (depth === 0) return code.slice(open, index + 1);
    }
  }
  return "";
};

it("writes the picked contact handle through the function the search tests cover", () => {
  const pick = block("function selectMention(");
  expect(pick).toContain("applyMention(composerText, person.handle)");
  // A dead correct line beside a live wrong one would still satisfy the search above, so the display name must not appear at all.
  expect(pick, "the pick must never send a display name").not.toContain("person.name");
});

it("keeps the keyboard and the pointer on that one pick", () => {
  // The Enter branch has to hand the highlighted contact to the pick, and must not write a mention itself.
  const enter = block('event.key === "Enter"');
  expect(enter, "the mention Enter branch should still call the pick").toContain("selectMention(activeMentionContact)");
  expect(enter).not.toContain("applyMention(");
  expect(enter, "the Enter branch must not write what was typed").not.toContain("mentionText");
  expect(enter, "the Enter branch must not write the draft itself").not.toContain("editDraft(");
  // The pointer path has to hand its contact to the same pick.
  const picker = code.slice(at("<AgentMentionPicker"), code.indexOf("/>", at("<AgentMentionPicker")) + 2);
  expect(picker).toContain("onChoose={selectMention}");
  expect(picker).not.toContain("applyMention(");
});
