export type CursorPagesResult<TItem, TCursor> =
  | { status: "ok"; items: TItem[]; next?: TCursor }
  | { status: "stale" }
  | { status: "aborted" };

// Reads continuation pages up to the requested window. A repeated cursor stops
// paging before it can loop; a page from a moved snapshot/revision is dropped
// as stale without keeping any of its items; an aborted read discards its work
// so a late response from an old account or view never reaches the caller.
export async function readCursorPages<TPage, TItem, TCursor>(options: {
  first: TCursor;
  limit: number;
  signal?: AbortSignal;
  cursorKey: (cursor: TCursor) => string;
  read: (cursor: TCursor) => Promise<TPage>;
  items: (page: TPage) => TItem[];
  next: (page: TPage) => TCursor | undefined;
  classify?: (page: TPage) => "keep" | "stale";
}): Promise<CursorPagesResult<TItem, TCursor>> {
  const collected: TItem[] = [];
  let next: TCursor | undefined = options.first;
  const seen = new Set<string>([options.cursorKey(options.first)]);
  for (let pageNumber = 1; pageNumber < options.limit && next; pageNumber++) {
    const page = await options.read(next);
    if (options.signal?.aborted) return { status: "aborted" };
    if (options.classify?.(page) === "stale") return { status: "stale" };
    collected.push(...options.items(page));
    next = options.next(page);
    if (next) {
      const key = options.cursorKey(next);
      if (seen.has(key)) { next = undefined; break; }
      seen.add(key);
    }
  }
  if (options.signal?.aborted) return { status: "aborted" };
  return { status: "ok", items: collected, next };
}
