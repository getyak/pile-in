import { useEffect, useRef, useState } from "react";
import { activeLocale, dateTimeFormat, t, type MessageId } from "@agentstudio/i18n";
import { Plus, RefreshCw } from "lucide-react";
import { useI18n } from "./use-i18n";
import { api, key } from "./api";
import type { Connection } from "./types";

type RenewReceipt = { previousRemoteRevocation?: string; credentialCleanupPending?: boolean };
type RecoveryRecord = {
  id: string;
  status: "needs_reconciliation" | "revocation_unconfirmed" | "recovered_connection" | "credential_cleanup_pending";
  integrationId: string;
  expiresAt?: string;
  connectionId?: string;
  originalConnectionId?: string;
};
/**
 * The recovery states the server reports. The wording lives in the catalog, so
 * this map only names the message each state reads.
 */
const recoveryStatusIds: Record<RecoveryRecord["status"], MessageId> = {
  needs_reconciliation: "integrations.nango.recovery.state.needsReconciliation",
  revocation_unconfirmed: "integrations.nango.recovery.state.revocationUnconfirmed",
  recovered_connection: "integrations.nango.recovery.state.recoveredConnection",
  credential_cleanup_pending: "integrations.nango.recovery.state.credentialCleanupPending",
};

const errorText = (error: unknown) => error instanceof Error ? error.message : t("integrations.nango.error.connect");
const formatTimestamp = (value: string | Date) => dateTimeFormat(activeLocale(), { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).format(typeof value === "string" ? new Date(value) : value);

export function NangoConnect({ onConnected, refreshToken, showAdd = true }: { showAdd?: boolean; onConnected: () => Promise<void>; refreshToken?: unknown }) {
  useI18n();
  const [open, setOpen] = useState(false);
  const [baseUrl, setBaseUrl] = useState("https://api.nango.dev");
  const [apiKey, setApiKey] = useState("");
  const [integrationId, setIntegrationId] = useState("");
  const [connectionId, setConnectionId] = useState("");
  const [tools, setTools] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [recoveryRecords, setRecoveryRecords] = useState<RecoveryRecord[]>([]);
  const [recoveryError, setRecoveryError] = useState("");
  const [recoveryNotice, setRecoveryNotice] = useState("");
  const [recoveryCleanupPending, setRecoveryCleanupPending] = useState(false);
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [retiringId, setRetiringId] = useState("");
  // Credentials and retry identities exist only in memory, never browser storage.
  const pending = useRef<{ signature: string; clientId: string } | null>(null);
  const retirementIds = useRef(new Map<string, string>());
  const busyRef = useRef(false);
  // Explicit reads and connection-change notifications can overlap. Only the
  // most recent snapshot may replace receipts or re-enable their actions.
  const recoveryVersion = useRef(0);
  const refreshRecovery = async (manual = false) => {
    const version = ++recoveryVersion.current;
    // Background invalidations can arrive between pointerdown and click.
    // Keep existing actions available until an explicit refresh or mutation.
    if (manual) setRecoveryLoading(true);
    setRecoveryError("");
    try {
      const result = await api<{ records: RecoveryRecord[] }>("/integrations/nango/recovery");
      if (version !== recoveryVersion.current) return;
      setRecoveryRecords(result.records.filter(record => Object.hasOwn(recoveryStatusIds, record.status)));
    } catch {
      if (version === recoveryVersion.current) setRecoveryError(t("integrations.nango.error.refreshRecovery"));
    } finally {
      if (version === recoveryVersion.current) setRecoveryLoading(false);
    }
  };
  useEffect(() => {
    void refreshRecovery();
    return () => { recoveryVersion.current++; };
  }, [refreshToken]);
  const retireRecovery = async (record: RecoveryRecord) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setRetiringId(record.id); setRecoveryError("");
    let clientId = retirementIds.current.get(record.id);
    if (!clientId) { clientId = key(); retirementIds.current.set(record.id, clientId); }
    try {
      const receipt = await api<{ id: string; retired: boolean; credentialCleanupPending?: boolean }>(`/integrations/nango/recovery/${encodeURIComponent(record.id)}/retire`, { clientId });
      retirementIds.current.delete(record.id);
      setRecoveryRecords(previous => previous.filter(item => item.id !== record.id));
      setRecoveryNotice(t("integrations.nango.notice.retired"));
      if (receipt.credentialCleanupPending) setRecoveryCleanupPending(true);
      await refreshRecovery();
    } catch (error) { setRecoveryError(errorText(error)); }
    finally { busyRef.current = false; setBusy(false); setRetiringId(""); }
  };
  const connect = async () => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(""); setNotice("");
    const input = {
      baseUrl: baseUrl.trim(), apiKey,
      integrationId: integrationId.trim(), connectionId: connectionId.trim(),
      toolNames: [...new Set(tools.split(/[\n,，]/).map(value => value.trim()).filter(Boolean))],
    };
    const signature = JSON.stringify(input);
    if (pending.current?.signature !== signature) pending.current = { signature, clientId: key() };
    try {
      await api("/integrations/nango", { ...input, clientId: pending.current.clientId });
      pending.current = null; setApiKey(""); setOpen(false);
      setNotice(t("integrations.nango.notice.connected"));
      try { await onConnected(); }
      catch { setNotice(t("integrations.nango.notice.connectedListStale")); }
    } catch (error) { setError(errorText(error)); await refreshRecovery(); }
    finally { busyRef.current = false; setBusy(false); }
  };
  return <div className="nango-connect" data-testid="personal-nango">
    {(recoveryRecords.length > 0 || recoveryError || recoveryNotice) && <div className="nango-receipt-warning" data-testid="personal-nango-recovery">
      <p>{t("integrations.nango.recovery.help")}</p>
      {recoveryRecords.map(record => <div className="nango-session" key={record.id} data-testid={`personal-nango-recovery-record-${record.id}`}>
        <strong>{record.integrationId}</strong>
        <p>{t(recoveryStatusIds[record.status])}</p>
        {record.expiresAt && <p>{t("integrations.nango.recovery.expiresAt")}<time dateTime={record.expiresAt}>{formatTimestamp(record.expiresAt)}</time></p>}
        {record.status !== "recovered_connection" && <button type="button" className="text-button" data-testid={`personal-nango-recovery-retire-${record.id}`} disabled={busy || recoveryLoading} onClick={() => void retireRecovery(record)}>
          {retiringId === record.id ? t("integrations.nango.recovery.retiring") : t("integrations.nango.recovery.retire")}
        </button>}
      </div>)}
      <button type="button" className="text-button" data-testid="personal-nango-recovery-refresh" disabled={busy || recoveryLoading} onClick={() => void refreshRecovery(true)}><RefreshCw size={13} />{t("integrations.nango.recovery.refresh")}</button>
      {recoveryError && <p className="error-text" role="alert" data-testid="personal-nango-recovery-error">{recoveryError}</p>}
      {recoveryNotice && <p role="status" data-testid="personal-nango-recovery-notice">{recoveryNotice}</p>}
      {recoveryCleanupPending && <p role="status" data-testid="personal-nango-recovery-cleanup-pending">{t("integrations.nango.recovery.cleanupPending")}</p>}
    </div>}
    {showAdd && <button type="button" className="text-button integration-own-toggle" data-testid="personal-nango-toggle" aria-expanded={open} disabled={busy} onClick={() => { setOpen(!open); setError(""); }}><Plus size={15} aria-hidden="true" />{t("integrations.nango.action.toggle")}</button>}
    {showAdd && open && <form className="integration-url-form nango-form" data-testid="personal-nango-form" onSubmit={event => { event.preventDefault(); void connect(); }}>
      <p className="field-help">{t("integrations.nango.help.singleConnection")}</p>
      <label>{t("integrations.nango.field.baseUrl")}
        <input type="url" autoFocus required maxLength={2000} data-testid="personal-nango-base-url" disabled={busy} value={baseUrl} onChange={event => setBaseUrl(event.target.value)} />
      </label>
      <label>{t("integrations.nango.field.apiKey")}
        <input type="password" autoComplete="new-password" spellCheck={false} required maxLength={8000} data-testid="personal-nango-api-key" disabled={busy} value={apiKey} onChange={event => setApiKey(event.target.value)} />
      </label>
      <p className="field-help">{t("integrations.nango.help.credentials")}</p>
      <label>{t("integrations.nango.field.integrationId")}
        <input required maxLength={200} autoComplete="off" spellCheck={false} data-testid="personal-nango-integration-id" disabled={busy} value={integrationId} onChange={event => setIntegrationId(event.target.value)} />
      </label>
      <label>{t("integrations.nango.field.connectionId")}
        <input required maxLength={200} autoComplete="off" spellCheck={false} data-testid="personal-nango-connection-id" disabled={busy} value={connectionId} onChange={event => setConnectionId(event.target.value)} />
      </label>
      <details className="credential-details">
        <summary data-testid="personal-nango-tools-toggle">{t("integrations.nango.field.toolsSummary")}</summary>
        <label>{t("mcp.toolsLabel")}
          <textarea rows={3} maxLength={16000} data-testid="personal-nango-tools" disabled={busy} value={tools} onChange={event => setTools(event.target.value)} />
        </label>
      </details>
      <p className="field-help">{t("integrations.nango.help.existingSession", { label: t("connections.add.mcp") })}</p>
      <div className="form-actions">
        <button type="button" className="text-button" data-testid="personal-nango-cancel" disabled={busy} onClick={() => { setApiKey(""); pending.current = null; setOpen(false); setError(""); }}>{t("common.cancel")}</button>
        <button type="submit" className="integration-button" data-testid="personal-nango-save" disabled={busy}>{busy ? t("integrations.nango.action.connecting") : t("integrations.nango.action.connect")}</button>
        {error && <button type="button" className="text-button" data-testid="personal-nango-new-attempt" disabled={busy} onClick={event => {
          pending.current = null;
          event.currentTarget.form?.requestSubmit();
        }}>{t("integrations.nango.action.newAttempt")}</button>}
      </div>
    </form>}
    {notice && <p className="integration-notice" role="status" data-testid="personal-nango-notice">{notice}</p>}
    {error && <div>
      <p className="error-text" role="alert" data-testid="personal-nango-error">{error}</p>
      <p className="field-help">{t("integrations.nango.help.retry")}</p>
    </div>}
  </div>;
}

export function NangoSession({ connection, onRenewed }: { connection: Connection; onRenewed: () => Promise<void> }) {
  useI18n();
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [receiptWarning, setReceiptWarning] = useState("");
  // Whether the warning on screen already mentions the local credential cleanup.
  const [receiptCleanupNoted, setReceiptCleanupNoted] = useState(false);
  const clientId = useRef<string | null>(null);
  const busyRef = useRef(false);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  if (!connection.nango) return null;
  const expiresAt = new Date(connection.nango.expiresAt);
  const validExpiry = Number.isFinite(expiresAt.getTime());
  const expired = !validExpiry || expiresAt.getTime() <= now;
  const renew = async () => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(""); setNotice("");
    clientId.current ||= key();
    try {
      const receipt = await api<RenewReceipt>(`/integrations/nango/${encodeURIComponent(connection.id)}/renew`, { clientId: clientId.current });
      if (receipt.previousRemoteRevocation === "unconfirmed") {
        setReceiptCleanupNoted(Boolean(receipt.credentialCleanupPending));
        setReceiptWarning(receipt.credentialCleanupPending
          ? t("integrations.nango.receipt.unconfirmedWithCleanup")
          : t("integrations.nango.receipt.unconfirmed"));
      } else if (receipt.credentialCleanupPending) {
        setReceiptCleanupNoted(true);
        setReceiptWarning(previous => previous
          ? receiptCleanupNoted ? previous : `${previous} ${t("integrations.nango.receipt.cleanupPendingSuffix")}`
          : t("integrations.nango.receipt.cleanupPendingOnly"));
      }
      clientId.current = null;
      setNotice(t("integrations.nango.notice.renewed"));
      try { await onRenewed(); }
      catch { setNotice(t("integrations.nango.notice.renewedListStale")); }
      setNow(Date.now());
    } catch (error) { setError(errorText(error)); }
    finally { busyRef.current = false; setBusy(false); }
  };
  return <div className="nango-session" data-testid={`personal-nango-session-${connection.id}`}>
    <p className={expired ? "error-text" : "field-help"} data-testid={`personal-nango-expiry-${connection.id}`}>
      {expired ? t("integrations.nango.session.expired") : <>{t("integrations.nango.session.validUntilLabel")} <time dateTime={connection.nango.expiresAt}>{formatTimestamp(expiresAt)}</time>{t("integrations.nango.session.validUntilSuffix")}</>}
    </p>
    <button type="button" className="text-button" data-testid={`personal-nango-renew-${connection.id}`} disabled={busy} onClick={() => void renew()}><RefreshCw size={13} />{busy ? t("integrations.nango.action.renewing") : t("integrations.nango.action.createSession")}</button>
    {error && <>
      <p className="error-text" role="alert" data-testid={`personal-nango-renew-error-${connection.id}`}>{error}</p>
      <p className="field-help">{t("integrations.nango.help.retryRenewal")}</p>
      <button type="button" className="text-button" data-testid={`personal-nango-renew-new-attempt-${connection.id}`} disabled={busy} onClick={() => {
        clientId.current = null; void renew();
      }}>{t("integrations.nango.action.newAttempt")}</button>
    </>}
    {receiptWarning && <p className="nango-receipt-warning" role="status" data-testid={`personal-nango-renew-receipt-${connection.id}`}>{receiptWarning}</p>}
    {notice && <p className="integration-notice" role="status">{notice}</p>}
  </div>;
}
