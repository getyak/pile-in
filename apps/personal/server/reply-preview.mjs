// Only the public text of the documented reply envelope may be previewed.
// Do not guess intent from an arbitrary JSON string, a tool call or a reason.
// Adapters send cumulative snapshots, so incomplete escapes can wait for the
// next snapshot without accumulating parser state across items or retries.
export function replyPreview(snapshot) {
  const prefix = /^\s*\{\s*"action"\s*:\s*"reply"\s*,\s*"text"\s*:\s*"/.exec(snapshot);
  if (!prefix || snapshot.length > 1_250_000) return '';
  const start = prefix[0].length;
  let end = start;
  while (end < snapshot.length) {
    const char = snapshot[end];
    if (char === '"') {
      const tail = snapshot.slice(end + 1).trimStart();
      // The optional target may follow the text. It is never part of it.
      if (tail && tail !== '}') {
        if (!tail.startsWith(',')) return '';
        const field = tail.slice(1).trimStart();
        if (!'"replyTo"'.startsWith(field) && !/^"replyTo"\s*:[^,{}]*\}?$/.test(field.trimEnd())) return '';
      }
      break;
    }
    if (char === '\\') {
      const size = snapshot[end + 1] === 'u' ? 6 : 2;
      if (end + size > snapshot.length) break;
      end += size;
    } else end++;
  }
  try {
    const text = JSON.parse('"' + snapshot.slice(start, end) + '"').trimStart();
    return text.length <= 200_000 ? text.replace(/[\uD800-\uDBFF]$/, '') : '';
  } catch { return ''; }
}
