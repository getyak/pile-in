import { useEffect, useLayoutEffect, type RefObject, type FocusEvent, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type PointerEvent, type SyntheticEvent } from "react";

export function navigateFilters(event: ReactKeyboardEvent<HTMLDetailsElement>) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const { currentTarget: menu, key } = event;
  if (key === "Escape" && menu.open) {
    event.preventDefault();
    menu.open = false;
    menu.querySelector("summary")?.focus();
    return;
  }
  if (key !== "ArrowDown" && key !== "ArrowUp") return;
  event.preventDefault();
  menu.open = true;
  const options = [...menu.querySelectorAll<HTMLButtonElement>("button:enabled")];
  const index = options.findIndex(button => button === event.target);
  const start = key === "ArrowDown" ? 0 : options.length - 1;
  options[index < 0 ? start : (index + (key === "ArrowDown" ? 1 : -1) + options.length) % options.length]?.focus();
}

export function closeRosterOnEscape(event: React.KeyboardEvent<HTMLDetailsElement>) {
  if (event.key !== "Escape" || !event.currentTarget.open) return;
  event.preventDefault();
  event.stopPropagation();
  event.currentTarget.open = false;
  event.currentTarget.querySelector("summary")?.focus();
}

// WebKit can blur a summary with no relatedTarget before its button gets the
// click. Dismiss on a real outside interaction, even when the menu has no focus.
export function useInboxMenu() {
  const [menu, setMenu] = useState<HTMLDetailsElement | null>(null);
  useEffect(() => {
    if (!menu) return;
    const outside = (event: Event) => {
      if (!menu.contains(event.target as Node)) menu.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !menu.open) return;
      menu.open = false;
      menu.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);
  return (event: SyntheticEvent<HTMLDetailsElement>) => {
    setMenu(event.currentTarget.open ? event.currentTarget : null);
  };
}

// A long press brings up the same actions as a secondary click. A scroll
// cancels the press, and releasing a successful press must not enter the chat.
export function usePinPress() {
  const timer = useRef<number | undefined>(undefined);
  const held = useRef<HTMLElement | null>(null);
  const start = useRef({ x: 0, y: 0 });
  const cancel = () => window.clearTimeout(timer.current);
  useEffect(() => cancel, []);
  return (open: (element: HTMLElement) => void) => ({
    onPointerDown(event: PointerEvent<HTMLElement>) {
      cancel();
      held.current = null;
      if (event.pointerType !== "touch" || !event.isPrimary) return;
      const target = event.currentTarget;
      start.current = { x: event.clientX, y: event.clientY };
      timer.current = window.setTimeout(() => {
        if (!target.isConnected) return;
        held.current = target;
        open(target);
      }, 500);
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      if (Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > 10) cancel();
    },
    onPointerCancel: cancel,
    onPointerUp: cancel,
    onClickCapture(event: MouseEvent<HTMLElement>) {
      if (held.current !== event.currentTarget || event.detail === 0) return;
      held.current = null;
      event.preventDefault();
      event.stopPropagation();
    },
  });
}

// Pinning moves a conversation to a different list. Archiving can remove it
// entirely. Restore only focus lost with that row, never a later user selection.
export function useInboxRowFocus(inbox: RefObject<HTMLElement | null>, search: RefObject<HTMLInputElement | null>) {
  const current = useRef<HTMLAnchorElement | null>(null);
  const keyboard = useRef(false);
  useLayoutEffect(() => {
    const previous = current.current;
    if (!previous || previous.isConnected) return;
    current.current = null;
    if (document.activeElement !== document.body || !inbox.current) return;
    const links = inbox.current.querySelectorAll<HTMLAnchorElement>(".web-inbox-row > a[href]");
    const moved = Array.from(links).find(link => link.href === previous.href);
    if (moved) moved.focus();
    else if (keyboard.current) search.current?.focus();
  });
  return {
    onFocusCapture(event: FocusEvent<HTMLElement>) {
      keyboard.current = event.target.matches(":focus-visible");
      current.current = event.target.closest(".web-inbox-row")?.querySelector<HTMLAnchorElement>(":scope > a[href]") ?? null;
    },
    onBlurCapture() {
      const previous = current.current;
      // Blur while removing a focused node can fire before the DOM commit finishes.
      queueMicrotask(() => {
        if (current.current === previous && !previous?.parentElement?.contains(document.activeElement)) current.current = null;
      });
    },
  };
}
