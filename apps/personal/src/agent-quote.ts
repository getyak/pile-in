// Text-only agents already receive this Markdown form from iPhone. Resolve
// only a unique earlier turn. An ambiguous quotation remains ordinary text.
type Turn = { id: string; text: string; reply?: string | null };

export function quotedText(draft: string, reply?: { text: string }) {
  const body = draft.trim();
  return body && reply ? reply.text.split("\n").map(line => "> " + line).join("\n") + "\n\n" + body : body;
}

export function resolveQuotes(turns: Turn[]) {
  const messages = turns.flatMap(turn => [
    { id: turn.id + "/question", text: turn.text, role: "user" },
    ...(turn.reply ? [{ id: turn.id + "/reply", text: turn.reply, role: "assistant" }] : []),
  ]);
  return resolveMessages(messages);
}

export function resolveMessages(messages: { id: string; text: string; role: string }[]) {
  const earlier = new Map<string, string | null>();
  const quotes = new Map<string, { id: string; text: string; body: string }>();
  function remember(text: string, id: string) {
    earlier.set(text, earlier.has(text) ? null : id);
  }
  for (const turn of messages) {
    let body = turn.text;
    if (turn.role === "user" && body.startsWith("> ")) {
      const end = body.indexOf("\n\n");
      if (end > 0 && body.length > end + 2) {
        const lines = body.slice(0, end).split("\n");
        const text = lines.map(line => line.slice(2)).join("\n");
        const id = earlier.get(text);
        if (id && lines.every(line => line.startsWith("> "))) {
          body = body.slice(end + 2);
          quotes.set(turn.id, { id, text, body });
        }
      }
    }
    remember(body, turn.id);
  }
  return quotes;
}
