import { useState } from "react";
import { friendsDiagnostic } from "./friends-diagnostics";
import { useI18n } from "./use-i18n";

export function FriendsFailure({ message, error, step, origin, retry, retryLabel, testId = "friends-error" }: {
  message: string; error: unknown; step: string; origin?: string; retry?: () => void; retryLabel?: string; testId?: string;
}) {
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
  return <div className="friends-error friends-failure" data-testid={testId}>
    <p role="alert">{message}</p>
    <div className="friends-actions">
      {retry && <button type="button" className="friends-text" data-testid="friends-retry" onClick={retry}>{retryLabel ?? t("common.retry")}</button>}
      <button type="button" className="friends-text" data-testid="friends-copy-diagnostic" onClick={() => void copy()}>{t("friendsign.action.copyDiagnostic")}</button>
      {copied && <small role="status">{t("social.share.copied")}</small>}
    </div>
    {manual && <label className="friends-field">{t("friendsign.action.manualCopyDiagnostic")}
      <textarea data-testid="friends-diagnostic-text" readOnly rows={5} value={manual} onFocus={event => event.currentTarget.select()} />
    </label>}
  </div>;
}
