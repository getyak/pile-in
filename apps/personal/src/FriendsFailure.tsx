import { useEffect, useState } from "react";
import { usePendingAction } from "./use-pending-action";
import { CloudOff, Ellipsis } from "lucide-react";
import { useFriendsAccount } from "./FriendsAccount";
import { friendsConnectionFailure, friendsDiagnostic, sameFriendsFailure } from "./friends-diagnostics";
import { useI18n } from "./use-i18n";

type Diagnostic = { error: unknown; step: string; origin?: string };

export function FriendsDiagnostic({ error, step, origin }: Diagnostic) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState("");
  const copy = async () => {
    const report = friendsDiagnostic(error, step, origin);
    try {
      await navigator.clipboard.writeText(report);
      setManual("");
      setCopied(true);
    } catch {
      setCopied(false);
      setManual(report);
    }
  };
  return <>
    <button type="button" className="friends-text" data-testid="friends-copy-diagnostic" onClick={() => void copy()}>{t("friendsign.action.copyDiagnostic")}</button>
    {copied && <small role="status">{t("social.share.copied")}</small>}
    {manual && <label className="friends-field">{t("friendsign.action.manualCopyDiagnostic")}
      <textarea data-testid="friends-diagnostic-text" readOnly rows={5} value={manual} onFocus={event => event.currentTarget.select()} />
    </label>}
  </>;
}

export function FriendsFailure({ message, error, step, origin, retry, retryLabel, unconfigured = false, testId = "friends-error" }: Diagnostic & {
  message: string; unconfigured?: boolean; retry?: () => void | Promise<void>; retryLabel?: string; testId?: string;
}) {
  const { t } = useI18n();
  const [retrying, start] = usePendingAction();
  return <div className={`friends-failure ${unconfigured ? "friends-notice" : "friends-error"}`}
    data-testid={unconfigured ? "friends-unconfigured" : testId}>
    <p role={unconfigured ? "status" : "alert"}>{message}</p>
    <div className="friends-actions">
      {retry && <button type="button" className="friends-text" data-testid="friends-retry"
        aria-disabled={retrying || undefined} aria-busy={retrying || undefined}
        onClick={() => start(retry)}>{unconfigured ? t("sharing.links.refresh") : retryLabel ?? t("common.retry")}</button>}
      <FriendsDiagnostic error={error} step={step} origin={origin} />
    </div>
  </div>;
}

// Both reads share one indicator. A failed write belongs to the pending
// message, and a read retry must never submit it a second time.
export function FriendsSyncStatus({ readFailure, retryRead, step }: {
  readFailure: unknown; retryRead: () => Promise<void> | void; step?: string;
}) {
  const { t } = useI18n();
  const { failure, state, refresh } = useFriendsAccount();
  const readStep = step ?? t("webworkspace.chat.syncing");
  const accountDown = friendsConnectionFailure(failure);
  const readDown = friendsConnectionFailure(readFailure);
  const disconnected = accountDown || readDown;
  const [visible, setVisible] = useState(false);
  const [busy, start] = usePendingAction();
  useEffect(() => {
    if (!disconnected) { setVisible(false); return; }
    // Heartbeats can fail repeatedly. Start once per outage, not once per error.
    const timer = window.setTimeout(() => setVisible(true), 1200);
    return () => window.clearTimeout(timer);
  }, [disconnected]);
  useEffect(() => {
    if (accountDown || !readDown) return;
    // A single lost page can recover before the next long-poll heartbeat.
    // Keep this keyed to the outage, so a failed retry does not start a loop.
    const timer = window.setTimeout(() => void retryRead(), 400);
    return () => window.clearTimeout(timer);
  }, [accountDown, readDown, retryRead]);
  // A matching business error already has the account panel's retry.
  if (!readDown && sameFriendsFailure(failure, readFailure)) return null;
  if (readFailure && !readDown) return <FriendsFailure
    message={readFailure instanceof Error ? readFailure.message : t("friendsign.error.unhandled")}
    step={readStep} origin={state?.origin} error={readFailure}
    retry={retryRead} testId="friends-read-error" />;
  if (!disconnected || !visible) return null;
  const retry = () => start(async () => {
    // A successful account read also revalidates the open conversation.
    if (accountDown) await refresh(); else await retryRead();
  });
  return <div className="friends-sync" data-testid="friends-sync">
    <span role="status"><CloudOff size={14} aria-hidden="true" />{t("contacts.presence.reconnecting")}</span>
    <button type="button" className="friends-text" aria-disabled={busy || undefined} aria-busy={busy || undefined} data-testid="friends-retry" onClick={retry}>{t("common.retry")}</button>
    <details>
      <summary data-testid="friends-sync-details" aria-label={t("friendsign.action.copyDiagnostic")}><Ellipsis size={16} aria-hidden="true" /></summary>
      <FriendsDiagnostic error={accountDown ? failure : readFailure} origin={state?.origin || location.origin}
        step={accountDown ? t("friends.step.readAccount") : readStep} />
    </details>
  </div>;
}
