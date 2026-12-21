export function chatWebLink(text: string | null | undefined) {
  const value = text?.trim();
  if (!value || !/^https?:\/\/[^\s\\\p{Cc}\p{Bidi_Control}]+$/iu.test(value)) return;
  try {
    const url = new URL(value);
    if (url.hostname && !url.username && !url.password) return url;
  } catch { /* Invalid URLs remain ordinary chat text. */ }
}

// A headline can end in a source on a separate line. Keep the full address
// visible and never interpret the rest of a message as markup.
export function messageSource(text: string) {
  const start = text.lastIndexOf("\n") + 1;
  const address = text.slice(start);
  if (!address.startsWith("https://") || address.length > 2048) return;
  const url = chatWebLink(address);
  if (url?.href !== address) return;
  return { prefix: text.slice(0, start), href: url.href };
}
