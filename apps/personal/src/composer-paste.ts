import { useCallback, useState, type ClipboardEvent, type RefObject } from "react";
import { pasteNotice, resolvePaste } from "./composer-emoji";

export function useComposerPaste(input: RefObject<HTMLTextAreaElement | null>, value: string, onChange: (value: string) => void) {
  const [pasted, setPasted] = useState<{ value: string; dropped: number; limit: number } | null>(null);
  const onPaste = useCallback((event: ClipboardEvent<HTMLTextAreaElement>) => {
    const field = input.current;
    const next = field ? resolvePaste(field, event.clipboardData?.getData("text/plain") ?? "") : null;
    if (!field || !next) return;
    // A textarea's maxlength drops the overflow of a paste without a word, so the composer inserts the paste
    // itself and reports how much did not fit.
    event.preventDefault();
    onChange(next.value);
    setPasted(next.dropped > 0 ? { value: next.value, dropped: next.dropped, limit: next.limit } : null);
    requestAnimationFrame(() => {
      if (input.current !== field || field.value !== next.value) return;
      field.focus();
      field.setSelectionRange(next.caret, next.selectionEnd ?? next.caret);
    });
  }, [input, onChange]);
  const notice = pasteNotice(pasted, value);
  return { dropped: notice?.dropped ?? 0, limit: notice?.limit ?? 0, onPaste };
}
