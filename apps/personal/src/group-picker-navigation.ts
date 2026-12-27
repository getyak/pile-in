import type { KeyboardEvent } from "react";

// Leave focus on the native checkbox or invitation button so its label,
// checked state and normal Tab order remain available to assistive technology.
export function navigateGroupPicker(event: KeyboardEvent<HTMLElement>, search: HTMLInputElement | null, clear: () => void) {
  if (!search || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
  const target = event.target;
  const inSearch = target === search;
  if (!(target instanceof HTMLElement) || (!inSearch && !target.closest(".im-picker-results"))) return;
  const modified = event.ctrlKey || event.altKey || event.metaKey || event.shiftKey;
  if (event.key === "Enter" && target instanceof HTMLInputElement) {
    event.preventDefault();
    if (!modified && target.type === "checkbox" && !event.repeat) target.click();
    return;
  }
  if (modified) return;
  if (event.key === "Escape") {
    if (inSearch && !search.value) return;
    event.preventDefault();
    event.stopPropagation();
    if (inSearch) clear();
    else search.focus();
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const choices = [...event.currentTarget.querySelectorAll<HTMLElement>(
    ".im-picker-results :is(input[type=checkbox], button):enabled"
  )].filter(node => node.getClientRects().length > 0);
  if (!choices.length) return;
  const down = event.key === "ArrowDown";
  const index = choices.indexOf(target);
  const next = inSearch ? (down ? choices[0] : choices.at(-1)) : choices[index + (down ? 1 : -1)];
  event.preventDefault();
  (next ?? search).focus();
}

export function focusAfterRemoval(button: HTMLButtonElement, search: HTMLInputElement | null) {
  const controls = [...(button.closest(".im-picker-selected")?.querySelectorAll<HTMLButtonElement>(".im-picker-remove") ?? [])];
  const index = controls.indexOf(button);
  (controls[index + 1] ?? controls[index - 1] ?? search)?.focus();
}
