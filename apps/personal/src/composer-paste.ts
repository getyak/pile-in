import { useCallback, useState, type ClipboardEvent, type RefObject } from "react";
import { pasteIntoComposer } from "./composer-emoji";

// A textarea's maxlength drops the overflow of a paste without a word, so the composer inserts the
// paste itself and reports how much did not fit. The notice only stands while the draft it describes
// is still on screen, so editing or sending the draft clears it without another state to reset.
export function useComposerPaste(input: RefObject<HTMLTextAreaElement | null>, value: string, onChange: (value: string) => void) {
  const [pasted, setPasted] = useState<{ value: string; dropped: number } | null>(null);
  const onPaste = useCallback((event: ClipboardEvent<HTMLTextAreaElement>) => {
    const field = input.current;
    const text = event.clipboardData?.getData("text/plain");
    if (!field || !text || field.readOnly || field.disabled) return;
    event.preventDefault();
    const next = pasteIntoComposer(field.value, field.selectionStart, field.selectionEnd, text, field.maxLength);
    onChange(next.value);
    setPasted(next.dropped > 0 ? { value: next.value, dropped: next.dropped } : null);
    requestAnimationFrame(() => {
      if (input.current !== field || field.value !== next.value) return;
      field.focus();
      field.setSelectionRange(next.caret, next.caret);
    });
  }, [input, onChange]);
  return { dropped: pasted?.value === value ? pasted.dropped : 0, onPaste };
}
