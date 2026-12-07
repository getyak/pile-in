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
  ({ start, end } = snapToClusters(value, start, end));
  const room = maxLength < 0 ? pasted.length : maxLength - (value.length - (end - start));
  let kept = "";
  let dropped = 0;
  // Whole clusters only, and the count a reader sees is the characters that did not fit rather than code units.
  for (const { segment } of graphemes.segment(pasted)) {
    if (dropped === 0 && kept.length + segment.length <= room) kept += segment;
    else dropped += 1;
  }
  return { value: value.slice(0, start) + kept + value.slice(end), caret: start + kept.length, dropped };
}

export function composerPasteNotice(dropped: number, limit: number) {
  return `输入框最多 ${limit} 字，这次有 ${dropped} 字没有粘贴。`;
}

export function isComposerSendKey(event: Pick<KeyboardEvent, "key" | "keyCode" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey" | "isComposing">) {
  return event.key === "Enter" && event.keyCode !== 229 && !event.isComposing &&
    !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
}
