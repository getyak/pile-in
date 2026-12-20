import { useEffect, useRef, type ReactNode } from "react";
import { useI18n } from "./use-i18n";
import "./message-tools.css";

const messageRow = ".im-message, .web-message, .im-peer-message, .web-peer-message, .friends-message";

// Tab can bring a message into view before its queued scroll event arrives.
// Only dismiss a pointer-anchored surface if the message actually moved.
export function dismissOnMessageMove(slot: Element, close: () => void, signal: AbortSignal) {
  const origin = slot.getBoundingClientRect();
  const options = { capture: true, signal };
  window.addEventListener("scroll", () => {
    const rect = slot.getBoundingClientRect();
    if (rect.top !== origin.top || rect.left !== origin.left) close();
  }, options);
  window.addEventListener("resize", close, options);
}

// The same buttons serve both surfaces. Keep the inline slot in place while
// the browser moves the controls to the top layer for a secondary click.
function openMenu(menu: HTMLElement, x: number, y: number) {
  if (!menu.matches(":popover-open")) {
    document.querySelector<HTMLElement>(".message-tools-panel:popover-open")?.hidePopover();
    menu.showPopover();
  }
  const left = x + menu.offsetWidth + 6 <= innerWidth ? x : x - menu.offsetWidth;
  const top = Math.min(y, innerHeight - menu.offsetHeight - 6);
  menu.style.left = Math.max(6, left) + "px";
  menu.style.top = Math.max(6, top) + "px";
  menu.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
}

export function MessageTools({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const menu = panel.current!;
    const row = menu.closest<HTMLElement>(messageRow);
    if (!row) return;
    const slot = menu.parentElement!;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const contextTarget = (target: EventTarget | null): target is Element => target instanceof Element &&
      target.closest(messageRow) === row && !target.closest("a, input, textarea, [contenteditable=true], video, audio") &&
      !!menu.querySelector("button");
    // WebKit can select a word between pointerdown and contextmenu. Only an
    // existing text selection should keep the native selection menu.
    let selected = false;
    let hold: number | undefined;
    const cancelHold = () => window.clearTimeout(hold);
    row.addEventListener("pointerdown", event => {
      cancelHold();
      const selection = window.getSelection();
      selected = !!selection && !selection.isCollapsed && selection.containsNode(row, true);
      if (selected || event.pointerType !== "touch" || !event.isPrimary || !contextTarget(event.target) ||
        event.target.closest("button")) return;
      hold = window.setTimeout(() => openMenu(menu, event.clientX, event.clientY), 450);
    }, options);
    row.addEventListener("pointerup", cancelHold, options);
    row.addEventListener("pointercancel", cancelHold, options);
    row.addEventListener("contextmenu", event => {
      cancelHold();
      if (selected || event.defaultPrevented || !contextTarget(event.target)) return;
      event.preventDefault();
      openMenu(menu, event.clientX, event.clientY);
    }, options);
    row.addEventListener("keydown", event => {
      if (!(event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) || !contextTarget(event.target)) return;
      event.preventDefault();
      const rect = menu.parentElement!.getBoundingClientRect();
      openMenu(menu, rect.left, rect.bottom);
    }, options);
    const clearKeyboard = () => {
      delete slot.dataset.keyboard;
      window.removeEventListener("pointermove", clearKeyboard);
    };
    menu.addEventListener("focusin", event => {
      if (!(event.target instanceof Element) || !event.target.matches(":focus-visible")) return;
      slot.dataset.keyboard = "";
      window.addEventListener("pointermove", clearKeyboard, { once: true });
    }, options);
    menu.addEventListener("focusout", event => {
      clearKeyboard();
      const next = event.relatedTarget;
      if (next instanceof Element && !next.contains(menu) && !menu.contains(next)) menu.hidePopover();
    }, options);
    // WebKit light-dismisses an auto popover on the very pointerup that
    // finishes a secondary click or touch hold. Dismiss on the next press.
    let dismissal: AbortController | undefined;
    menu.addEventListener("beforetoggle", event => {
      dismissal?.abort();
      if (event.newState !== "open") return;
      dismissal = new AbortController();
      dismissOnMessageMove(slot, () => menu.hidePopover(), dismissal.signal);
      const capture = { capture: true, signal: dismissal.signal };
      const previous = document.activeElement;
      window.addEventListener("keydown", e => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        menu.hidePopover();
        if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
      }, capture);
      window.addEventListener("pointerdown", e => {
        if (e.target instanceof Node && !menu.contains(e.target)) menu.hidePopover();
      }, capture);
    }, options);
    return () => {
      cancelHold();
      clearKeyboard();
      dismissal?.abort();
      controller.abort();
    };
  }, []);

  return <div className="im-message-actions" data-testid="im-message-actions">
    <div ref={panel} className="message-tools-panel" data-testid="message-tools-panel" role="group"
      popover="manual" aria-label={t("message.actions")}
      onKeyDown={event => {
        const menu = event.currentTarget;
        if (!menu.matches(":popover-open") || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const buttons = [...menu.querySelectorAll<HTMLButtonElement>(":scope > button:enabled")];
        const index = buttons.findIndex(button => button === event.target);
        const step = event.key === "ArrowDown" ? 1 : -1;
        const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + step + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }}
      onClick={event => {
        const button = (event.target as Element).closest("button");
        if (button?.parentElement === event.currentTarget) event.currentTarget.hidePopover();
      }}>
      {children}
    </div>
  </div>;
}
