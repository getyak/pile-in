import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, CircleAlert, HardDrive, KeyRound, Loader2, WifiOff, X } from "lucide-react";
import { useI18n } from "./use-i18n";
import { noticeText, type WorkspaceIssue } from "./workspace-feedback";

type Notice = {
  id: string;
  text: string;
  icon: ReactNode;
  urgent?: boolean;
} & (
  | { action: ReactNode; dismiss?: never }
  | { action?: never; dismiss: { id: string; onClick: () => void } }
);

export function WorkspaceNotices({ issue, desktop, reconnecting, retryFailed, onReconnect, error, onDismiss, warning, onDismissWarning }: {
  issue?: WorkspaceIssue;
  desktop: boolean;
  reconnecting: boolean;
  retryFailed: boolean;
  onReconnect: () => void;
  error: string;
  onDismiss: () => void;
  warning?: string;
  onDismissWarning: () => void;
}) {
  const { t } = useI18n();
  const notices: Notice[] = [];
  // Never bury a potential loss of local edits behind a less urgent notice.
  if (warning) notices.push({ id: "im-local-save-warning", text: noticeText(warning),
    icon: <HardDrive size={15} />, dismiss: { id: "im-dismiss-local-warning", onClick: onDismissWarning } });
  if (error) notices.push({ id: "im-error", text: noticeText(error), urgent: true,
    icon: <CircleAlert size={15} />, dismiss: { id: "im-dismiss-error", onClick: onDismiss } });
  if (issue) {
    const text = issue === "timeout" && retryFailed ? t("messenger.connection.timeoutAgain")
      : issue !== "offline" ? t(`messenger.connection.${issue}`)
      : desktop ? t("messenger.connection.localUnavailable")
      : retryFailed ? t("messenger.connection.retryFailed") : t("messenger.connection.dropped");
    notices.push({
      id: "im-connection-warning", text,
      icon: reconnecting ? <Loader2 className="working" size={15} /> : issue === "credentials" ? <KeyRound size={15} /> : desktop ? <CircleAlert size={15} /> : <WifiOff size={15} />,
      action: <button className="im-notice-retry" title={text} type="button" data-testid="im-reconnect" aria-busy={reconnecting || undefined}
        aria-disabled={reconnecting || undefined} onClick={onReconnect}>
        {reconnecting ? t("messenger.connection.restoring") : t("connections.services.reconnect")}
      </button>,
    });
  }
  return notices.length ? <NoticeList notices={notices} /> : null;
}

// The title bar stays one line. Extra notices and long messages only cover
// the conversation when the reader explicitly asks for the full text.
function NoticeList({ notices }: { notices: Notice[] }) {
  const { t } = useI18n();
  const copyId = useId();
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const summary = useRef<HTMLSpanElement>(null);
  const first = notices[0]!;
  useLayoutEffect(() => {
    const label = summary.current;
    if (!label || open || notices.length > 1) return;
    const measure = () => setClipped(label.scrollWidth > label.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(label);
    return () => observer.disconnect();
  }, [first.text, first.id, notices.length, open]);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
    };
  }, [open]);
  const label = t(open ? "messenger.banner.collapse" : "messenger.banner.expand");
  const hidden = open ? [] : notices.slice(1);
  const reconnect = hidden.find(item => item.id === "im-connection-warning");
  const collapse = () => {
    setOpen(false);
    // When one alert remains, the disclosure may disappear as soon as it closes.
    const focus = notices.length === 1 && !clipped
      ? root.current?.querySelector<HTMLButtonElement>(".im-notice button")
      : toggle.current;
    focus?.focus();
  };
  return <div className="im-notices" data-testid="im-notices" ref={root} onKeyDown={event => {
    if (open && event.key === "Escape") { event.stopPropagation(); collapse(); }
  }}>
    <div className="im-notice-surface" data-open={open}>
      <div className="im-notice-items">
        {(open ? notices : [first]).map(item => <div key={item.id} role={item.urgent ? "alert" : "status"} className="im-notice" data-testid={item.id}>
          <span className="im-notice-icon" aria-hidden="true">{item.icon}</span>
          <span id={`${copyId}-${item.id}`} data-testid={`${item.id}-text`} className="im-notice-copy"
            ref={item === first ? summary : undefined}>{item.text}</span>
          {reconnect?.action}
          {item.dismiss ? <button type="button" className="im-notice-close"
            aria-label={t("messenger.banner.dismiss")} title={t("messenger.banner.dismiss")}
            aria-describedby={`${copyId}-${item.id}`} data-testid={item.dismiss.id} onClick={() => {
              if (open && notices.length > 1) toggle.current?.focus();
              item.dismiss?.onClick();
            }}>
            <X size={15} />
          </button> : item.action}
        </div>)}
      </div>
      {(open || clipped || notices.length > 1) && <button ref={toggle} type="button" className="im-notice-more" data-testid="im-notice-more"
        aria-label={[label, ...hidden.map(item => item.text)].join(" ")} title={label} aria-expanded={open} onClick={open ? collapse : () => setOpen(true)}>
        {hidden.length > 0 && <span aria-hidden="true">+{hidden.length}</span>}<ChevronDown size={15} />
      </button>}
    </div>
  </div>;
}
