import { t } from "@agentstudio/i18n";

const graphemes = new Intl.Segmenter();

// A caret or a selection that lands inside an emoji or a flag would split it, so both ends move to the
// boundary of the cluster that contains them.
function snapToClusters(value: string, start: number, end: number) {
  const segments = graphemes.segment(value);
  const first = segments.containing(start);
  const last = segments.containing(end);
  if (first && first.index < start) {
    start = start === end ? first.index + first.segment.length : first.index;
  }
  if (last && last.index < end) end = last.index + last.segment.length;
  return { start, end };
}

export function insertComposerEmoji(value: string, start: number, end: number, emoji: string, maxLength = -1) {
  ({ start, end } = snapToClusters(value, start, end));
  const next = value.slice(0, start) + emoji + value.slice(end);
  if (maxLength >= 0 && next.length > maxLength) return undefined;
  return { value: next, caret: start + emoji.length };
}

export function pasteIntoComposer(value: string, start: number, end: number, pasted: string, maxLength = -1) {
  const range = snapToClusters(value, start, end);
  const room = maxLength < 0 ? pasted.length : maxLength - (value.length - (range.end - range.start));
  let kept = "";
  let dropped = 0;
  // Whole clusters only, and the count a reader sees is the characters that did not fit rather than code units.
  for (const { segment } of graphemes.segment(pasted)) {
    if (dropped === 0 && kept.length + segment.length <= room) kept += segment;
    else dropped += 1;
  }
  if (!kept) return { value, caret: start, ...(end !== start && { selectionEnd: end }), dropped };
  return { value: value.slice(0, range.start) + kept + value.slice(range.end), caret: range.start + kept.length, dropped };
}

// The part of a textarea a paste hook reads. The field is the truth a reader sees, so a paste is computed
// from it rather than from the value React holds: a field that renders something else would otherwise snap
// the paste back, or lose the overflow to maxlength without a word.
export type ComposerField = {
  value: string; selectionStart: number; selectionEnd: number; maxLength: number; readOnly: boolean; disabled: boolean;
};

// What a paste becomes in this field, and how much of it did not fit. Null leaves the paste to the browser.
export function resolvePaste(field: ComposerField, text: string) {
  if (!text || field.readOnly || field.disabled) return null;
  const normalized = text.replace(/\r\n?/g, "\n");
  const next = pasteIntoComposer(field.value, field.selectionStart, field.selectionEnd, normalized, field.maxLength);
  return { ...next, limit: field.maxLength };
}

// The notice only stands while the draft it describes is still on screen, so editing or sending the draft
// clears it without another state to reset.
export function pasteNotice(pasted: { value: string; dropped: number; limit: number } | null, value: string) {
  return pasted && pasted.value === value && pasted.dropped > 0 ? { dropped: pasted.dropped, limit: pasted.limit } : null;
}

// The limit is what the field enforces and carries no unit of its own, because a browser counts it in code
// units while the overflow below is counted in the characters a reader sees.
export function composerPasteNotice(dropped: number, limit: number) {
  return t("composer.paste.notice", { dropped, limit });
}

export function isComposerSendKey(event: Pick<KeyboardEvent, "key" | "keyCode" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey" | "isComposing">) {
  return event.key === "Enter" && event.keyCode !== 229 && !event.isComposing &&
    !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
}
