import { useEffect, useRef, useState } from "react";
import { Trash2, Unplug } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { Modal } from "./Modal";
import { useI18n } from "./use-i18n";
import "./connection-removal.css";

type Target = "mcp" | "a2a" | "service" | "preset";

/** Mount in the owning row, keyed by the actual connection, so an account replacement dismisses the review. */
export function ConnectionRemoval({ target, name, testId, busy, remove }: {
  target: Target; name: string; testId: string; busy: boolean; remove: () => Promise<string | undefined>;
}) {
  useI18n();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const cancel = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  useEffect(() => {
    if (open) cancel.current?.focus({ preventScroll: true });
  }, [open, error]);

  async function confirm() {
    if (busy || submitting.current) return;
    submitting.current = true;
    try {
      setError("");
      const failure = await remove();
      if (failure) setError(failure);
      else setOpen(false);
    } finally { submitting.current = false; }
  }

  const preset = target === "preset";
  const Icon = preset ? Unplug : Trash2;
  const label = t(preset ? "connections.disconnect" : "connections.remove", { name });
  return <>
    <button type="button" className="icon-button connection-remove" data-testid={testId} aria-label={label} title={label}
      aria-haspopup="dialog" disabled={busy} onClick={() => { setError(""); setOpen(true); }}>
      <Icon size={16} aria-hidden="true" />
    </button>
    {open && <Modal className="im-dialog connection-removal" title={t(preset ? "connections.removal.disconnectTitle" : "connections.removal.title")}
      dismissDisabled={busy} onClose={() => setOpen(false)}>
      <div className="connection-removal-review" data-testid="personal-removal-review">
        <div className="connection-removal-copy">
          <bdi>{name}</bdi>
          <p>{t(target === "service" ? "connections.removal.service" : target === "a2a" ? "connections.removal.server" : "connections.removal.tool")}</p>
          {error && <p className="im-error" role="alert">{error}</p>}
        </div>
        <div className="connection-removal-actions">
          <button ref={cancel} type="button" className="im-secondary" data-testid="personal-removal-cancel"
            disabled={busy} onClick={() => setOpen(false)}>{t("common.cancel")}</button>
          <button type="button" className="im-secondary" data-testid="personal-removal-confirm" aria-busy={busy} disabled={busy}
            onClick={() => void confirm()}>{busy ? t("connections.removal.pending") :
              t(preset ? "connections.removal.disconnect" : "connections.removal.remove")}</button>
        </div>
      </div>
    </Modal>}
  </>;
}
