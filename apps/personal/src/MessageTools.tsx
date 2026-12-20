import { useEffect, useId, useRef, type ReactNode } from "react";
import { Ellipsis } from "lucide-react";
import { useI18n } from "./use-i18n";
import "./message-tools.css";

// Auto popovers share a single top-layer slot and dismiss on Escape or outside click.
// Keep actions mounted so dialogs and in-flight reactions survive dismissal.
export function MessageTools({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const label = t("message.actions");
  const listeners = useRef<AbortController | null>(null);
  const keyboard = useRef<AbortController | null>(null);
  useEffect(() => () => {
    listeners.current?.abort();
    keyboard.current?.abort();
  }, []);

  // Escape returns keyboard focus to the dots. Let the next pointer movement
  // reveal a different message without stealing that focus.
  function focusTrigger(button: HTMLButtonElement) {
    if (!button.matches(":focus-visible")) return;
    button.dataset.keyboard = "";
    const controller = new AbortController();
    keyboard.current = controller;
    window.addEventListener("pointermove", () => { delete button.dataset.keyboard; },
      { once: true, signal: controller.signal });
  }

  function toggle(trigger: HTMLButtonElement) {
    const menu = panel.current;
    if (!menu) return;
    if (menu.matches(":popover-open")) return menu.hidePopover();
    trigger.focus({ preventScroll: true });
    menu.showPopover({ source: trigger });
    const rect = trigger.getBoundingClientRect();
    const mine = trigger.closest(".outgoing, .web-user-message, .mine");
    const width = menu.offsetWidth, height = menu.offsetHeight;
    const side = mine ? rect.left - width - 3 : rect.right + 3;
    const fits = side >= 6 && side + width <= innerWidth - 6;
    const left = fits ? side : rect.left + (rect.width - width) / 2;
    const top = fits ? rect.top + (rect.height - height) / 2
      : rect.top >= height + 12 ? rect.top - height - 6 : rect.bottom + 6;
    menu.style.left = Math.max(6, Math.min(left, innerWidth - width - 6)) + "px";
    menu.style.top = Math.max(6, Math.min(top, innerHeight - height - 6)) + "px";

    // Never leave a floating control attached to a message that has scrolled away.
    const controller = new AbortController();
    listeners.current = controller;
    const options = { capture: true, signal: controller.signal };
    const viewportWidth = innerWidth, viewportHeight = innerHeight;
    const dismiss = () => {
      const current = trigger.getBoundingClientRect();
      if (current.top !== rect.top || current.left !== rect.left || innerWidth !== viewportWidth || innerHeight !== viewportHeight) {
        menu.hidePopover();
      }
    };
    window.addEventListener("scroll", dismiss, options);
    window.addEventListener("resize", dismiss, options);
    menu.addEventListener("beforetoggle", () => controller.abort(), options);
    menu.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
  }

  return <div className="im-message-actions" data-testid="im-message-actions"
    onBlur={event => {
      // WebKit focuses the containing message on pointer down inside a button.
      // Closing at that point would remove the action before its click arrives.
      const next = event.relatedTarget;
      if (next instanceof Element && !next.contains(event.currentTarget) && !event.currentTarget.contains(next)) {
        panel.current?.hidePopover();
      }
    }}>
    <button type="button" className="message-tools-trigger" popoverTarget={id}
      onFocus={event => focusTrigger(event.currentTarget)}
      onBlur={event => {
        keyboard.current?.abort();
        delete event.currentTarget.dataset.keyboard;
      }}
      onClick={event => { event.preventDefault(); toggle(event.currentTarget); }}
      data-testid="message-tools-trigger" aria-label={label} title={label}>
      <Ellipsis size={15} strokeWidth={2.4} aria-hidden="true" />
    </button>
    <div ref={panel} id={id} className="message-tools-panel" data-testid="message-tools-panel" role="group"
      popover="auto" aria-label={label}
      onClick={event => {
        const button = (event.target as Element).closest("button");
        if (button && button.parentElement === event.currentTarget && !button.matches(".im-reaction-trigger")) {
          event.currentTarget.hidePopover();
        }
      }}>
      {children}
    </div>
  </div>;
}
