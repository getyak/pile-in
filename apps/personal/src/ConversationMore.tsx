import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

// Re-read the same page window after a failure. A new account starts at page one.
export function usePageWindow(actor: string | undefined) {
  const [window, setWindow] = useState({ actor, pages: 1, attempt: 0 });
  const pages = window.actor === actor ? window.pages : 1;
  const [loading, setLoading] = useState(false);
  const reading = useRef(false);
  const markReading = useCallback((value: boolean) => {
    reading.current = value;
    setLoading(value);
  }, []);
  const request = (retry: boolean) => {
    if (!actor || reading.current) return;
    reading.current = true;
    setWindow({ actor, pages: retry ? pages : pages + 1, attempt: window.attempt + 1 });
  };
  return { pages, attempt: window.attempt, loading, markReading, request };
}

type MoreProps = {
  testId: string; className: string; hasMore: boolean; loading?: boolean; onMore: () => void;
  fallback: RefObject<HTMLElement | null>; rowSelector?: string; children: string;
};

export function ConversationMore({ testId, className, hasMore, loading, onMore, fallback, rowSelector, children }: MoreProps) {
  const focused = useRef(false);
  const previous = useRef(new Set<Element>());
  useLayoutEffect(() => {
    if (hasMore || !focused.current) return;
    focused.current = false;
    if (document.activeElement !== document.body) return;
    const rows = rowSelector ? fallback.current?.closest("aside")?.querySelectorAll<HTMLElement>(rowSelector) : undefined;
    const added = rows && Array.from(rows).find(row => !previous.current.has(row));
    (added ?? fallback.current)?.focus();
    previous.current.clear();
  }, [hasMore, fallback, rowSelector]);
  const rememberRows = (button: HTMLButtonElement) => {
    const rows = rowSelector && button.closest("aside")?.querySelectorAll(rowSelector);
    previous.current = new Set(rows ? Array.from(rows) : []);
  };
  if (!hasMore) return null;
  return <button type="button" className={className} data-testid={testId}
    aria-busy={loading || undefined} aria-disabled={loading || undefined}
    onFocus={event => {
      focused.current = true;
      rememberRows(event.currentTarget);
    }}
    onBlur={() => { focused.current = false; previous.current.clear(); }}
    onClick={event => {
      if (loading) return;
      // Enter can load several pages in succession without a new focus event.
      if (focused.current) rememberRows(event.currentTarget);
      onMore();
    }}>{children}</button>;
}
