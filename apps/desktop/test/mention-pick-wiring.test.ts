import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The composer is not rendered here, so reading the source is the only way to keep a mention pick on
// the function the search tests cover. A pick that bypasses it would send what was typed to search.
const readComponent = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../../personal/src/${name}.tsx`, import.meta.url)), "utf8");
// A comment would satisfy a text search without wiring anything, and a comment that merely mentions a
// guarded word would turn the guard red, so neither a block nor a trailing line comment counts as code.
const source = (name: string) => readComponent(name)
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .split("\n")
  .map(line => line.replace(/(^|\s)\/\/.*$/, ""))
  .join("\n");

const code = source("GroupMentions");

it.each(["Messenger", "WebOwnedWorkspaceChat"])("connects %s to the same member picker and keyboard handling", name => {
  const composer = source(name);
  expect(composer).toContain("const mentions = useGroupMentions(");
  expect(composer).toContain("{mentions.picker}");
  expect(composer).toContain("{mentions.button}");
  expect(composer).toContain("{...mentions.editor}");
  expect(composer).toContain("mentions.keyDown(event)");
  expect(composer).not.toContain("applyMention(");
});

const at = (marker: string) => {
  const index = code.indexOf(marker);
  expect(index, `${marker} should still exist in GroupMentions.tsx`).toBeGreaterThan(-1);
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

const count = (source: string, needle: string) => source.split(needle).length - 1;

// The text of the one call that starts at the needle, up to the parenthesis that closes it.
const call = (source: string, needle: string) => {
  const open = source.indexOf("(", source.indexOf(needle));
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "(") depth += 1;
    else if (source[index] === ")") {
      depth -= 1;
      if (depth === 0) return source.slice(open, index + 1);
    }
  }
  return "";
};

const mention = "applyMention(composerText, person.handle)";

it("writes the picked contact handle through the function the search tests cover", () => {
  const pick = block("function selectMention(");
  expect(pick).toContain(mention);
  // A dead correct line beside a live wrong one would satisfy the search above, so the pick may write
  // exactly one mention and exactly one draft, and the display name may not appear at all.
  expect(count(pick, "applyMention("), "the pick writes one mention").toBe(1);
  expect(count(pick, "change("), "the pick writes one draft").toBe(1);
  expect(pick, "the pick must never send a display name").not.toContain("person.name");
  // Counting is still not enough: a dead mention beside a draft that writes what was typed, an empty
  // string or anything else still has one of each, so the one draft has to be the mention the pick built.
  const built = pick.match(/(?:const|let)\s+(\w+)\s*=\s*applyMention\(composerText, person\.handle\)/)?.[1];
  expect(built).toBeDefined();
  expect(call(pick, "change(")).toBe("(" + built + ")");
});

it("keeps the keyboard and the pointer on that one pick", () => {
  // The Enter branch has to hand the highlighted contact to the pick. It may read the query, but it may
  // not write a mention or the draft itself.
  const enter = block('event.key === "Enter"');
  expect(enter, "the mention Enter branch should still call the pick").toContain("selectMention(activeMentionContact)");
  expect(enter).not.toContain("applyMention(");
  expect(enter, "the Enter branch must not write the draft itself").not.toContain("change(");
  // The pointer path has to hand its contact to the same pick.
  const picker = code.slice(at("<AgentMentionPicker"), code.indexOf("/>", at("<AgentMentionPicker")) + 2);
  expect(picker).toContain("onChoose={selectMention}");
  expect(picker).not.toContain("applyMention(");
});
