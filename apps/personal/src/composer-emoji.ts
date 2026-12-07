const graphemes = new Intl.Segmenter();

export function insertComposerEmoji(value: string, start: number, end: number, emoji: string, maxLength = -1) {
  const segments = graphemes.segment(value);
  const first = segments.containing(start);
  const last = segments.containing(end);
  if (first && first.index < start) {
    start = start === end ? first.index + first.segment.length : first.index;
  }
  if (last && last.index < end) end = last.index + last.segment.length;
  const next = value.slice(0, start) + emoji + value.slice(end);
  if (maxLength >= 0 && next.length > maxLength) return undefined;
  return { value: next, caret: start + emoji.length };
}

export function pasteIntoComposer(value: string, start: number, end: number, pasted: string, maxLength = -1) {
  const room = maxLength < 0 ? pasted.length : maxLength - (value.length - (end - start));
  let kept = "";
  if (room > 0) {
    // Whole clusters only: a limit that lands inside an emoji or a flag would leave half of it behind.
    for (const { segment } of graphemes.segment(pasted)) {
      if (kept.length + segment.length > room) break;
      kept += segment;
    }
  }
  return { value: value.slice(0, start) + kept + value.slice(end), caret: start + kept.length, dropped: pasted.length - kept.length };
}

export function composerPasteNotice(dropped: number, limit: number) {
  return `粘贴的内容超过 ${limit} 字上限，多出的 ${dropped} 字没有粘贴。`;
}

export function isComposerSendKey(event: Pick<KeyboardEvent, "key" | "keyCode" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey" | "isComposing">) {
  return event.key === "Enter" && event.keyCode !== 229 && !event.isComposing &&
    !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
}
