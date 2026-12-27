import { useLayoutEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { t as translate } from "@agentstudio/i18n";
import { PanelBoundary } from "./ErrorBoundary";
import { useI18n } from "./use-i18n";

export function Modal({
  title,
  children,
  onClose,
  dismissDisabled = false,
  className = "",
  anchor,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  dismissDisabled?: boolean;
  className?: string;
  anchor?: HTMLElement;
}) {
  useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = anchor ?? (document.activeElement as HTMLElement | null);
    // A responsive toolbar can replace its trigger while a modal is open.
    const focusGroup = previous?.closest("[data-dialog-focus-group]");
    dialog.showModal();

    const place = () => {
      if (!anchor) return;
      const viewportInset = 12;
      const gap = 8;
      const trigger = anchor.getBoundingClientRect();
      const { width, height } = dialog.getBoundingClientRect();
      const below = trigger.bottom + gap;
      const above = trigger.top - height - gap;
      const bottom = window.innerHeight - height - viewportInset;
      const top = below <= bottom || above < viewportInset ? below : above;
      dialog.style.left = `${Math.max(viewportInset, Math.min(trigger.left, window.innerWidth - width - viewportInset))}px`;
      dialog.style.top = `${Math.max(viewportInset, Math.min(top, bottom))}px`;
    };

    let observer: ResizeObserver | undefined;
    if (anchor) {
      place();
      observer = new ResizeObserver(place);
      observer.observe(anchor);
      observer.observe(dialog);
      window.addEventListener("resize", place);
    }
    return () => {
      observer?.disconnect();
      if (anchor) window.removeEventListener("resize", place);
      dialog.close();
      const target = previous?.isConnected ? previous : focusGroup?.querySelector<HTMLElement>("[data-dialog-return]");
      target?.focus({ preventScroll: true });
    };
  }, [anchor]);
  return (
    <dialog
      ref={ref}
      data-testid="personal-modal"
      className={`modal ${className}`}
      data-anchored={anchor ? "" : undefined}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!dismissDisabled) closeRef.current();
      }}
      onClick={(event) => {
        if (!dismissDisabled && event.target === event.currentTarget) closeRef.current();
      }}
    >
      <div className="modal-inner">
        <header className="modal-header">
          <h2>{title}</h2>
          <button
            className="icon-button"
            type="button"
            data-testid="personal-modal-close"
            disabled={dismissDisabled}
            aria-label={translate("common.close")}
            title={translate("common.close")}
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </header>
        <PanelBoundary testId="im-dialog-error" message={translate("common.error.cannotComplete")}>{children}</PanelBoundary>
      </div>
    </dialog>
  );
}
