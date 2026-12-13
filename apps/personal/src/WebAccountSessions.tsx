import { CircleHelp, Globe, Laptop, Smartphone, Tablet } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { activeLocale, dateTimeFormat, t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { api, RequestError } from "./api";
import { useFriendsAccount } from "./FriendsAccount";
import { accountSessionDevice, confirmsSessionRevocation, readAccountSessions, selectSessionRevocation, type AccountSession,
  type SessionRevocation } from "./web-account-sessions";
import { webSessionChanged } from "./web-agent-api";

const formatDate = (value: string) => dateTimeFormat(activeLocale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const errorText = (error: unknown) => error instanceof RequestError ? error.message : t("devices.session.error.manage");
const deviceIcons = { mac: Laptop, iphone: Smartphone, ipad: Tablet, browser: Globe, unknown: CircleHelp };

export function WebAccountSessions({ actorCode, boundSessionRevocation, onSessionChanged }: {
  actorCode: string; boundSessionRevocation?: true; onSessionChanged: () => void;
}) {
  useI18n();
  const { browserAuthEpoch, getSnapshot } = useFriendsAccount();
  const [sessions, setSessions] = useState<AccountSession[]>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<"removed" | "unknown">();
  const [revision, setRevision] = useState(0);
  const [confirm, setConfirm] = useState<SessionRevocation>();
  const [busy, setBusy] = useState(false);
  const currentRead = useRef<AbortController>(null);
  const mutation = useRef<AbortController>(null);
  const currentId = useRef<string>(undefined);
  const selection = useRef<SessionRevocation>(undefined);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const resultStatus = useRef<HTMLParagraphElement>(null);
  const restoreFocusId = useRef<string>(undefined);

  const scopeIsCurrent = useCallback(() => {
    const snapshot = getSnapshot();
    return !snapshot.browserAuthPending && snapshot.browserAuthEpoch === browserAuthEpoch &&
      snapshot.state?.auth?.signedIn === true && snapshot.state.profile?.code === actorCode;
  }, [actorCode, browserAuthEpoch, getSnapshot]);

  const clearChangedSession = useCallback(() => {
    currentId.current = undefined;
    selection.current = undefined;
    restoreFocusId.current = undefined;
    setSessions(undefined);
    setConfirm(undefined);
    setNotice(undefined);
    setBusy(false);
    onSessionChanged();
  }, [onSessionChanged]);

  useEffect(() => () => mutation.current?.abort(), [actorCode, browserAuthEpoch]);
  useLayoutEffect(() => { if (confirm) cancelButton.current?.focus(); }, [confirm]);
  useLayoutEffect(() => { if (notice) resultStatus.current?.focus(); }, [notice]);

  useEffect(() => {
    const controller = new AbortController();
    const active = () => !controller.signal.aborted && scopeIsCurrent();
    currentRead.current = controller;
    const expected = boundSessionRevocation ? currentId.current : undefined;
    void api<unknown>("/friends", { action: "auth-sessions", actorCode, expectedCurrentSessionId: expected }, "POST", controller.signal)
      .then(result => {
        if (!active()) return;
        const rows = readAccountSessions(result, expected);
        if (!rows) throw new Error("Invalid device list");
        currentId.current = rows.find(row => row.current)?.id;
        setSessions(rows);
      }).catch(error => {
        if (!active()) return;
        if (webSessionChanged(error)) { clearChangedSession(); return; }
        setError(errorText(error));
      });
    return () => controller.abort();
  }, [actorCode, boundSessionRevocation, clearChangedSession, revision, scopeIsCurrent]);

  function choose(attempt: SessionRevocation | undefined) {
    selection.current = attempt;
    setConfirm(attempt);
  }

  function refresh() {
    if (mutation.current) return;
    currentRead.current?.abort();
    restoreFocusId.current = undefined;
    choose(undefined);
    setSessions(undefined);
    setError("");
    setNotice(undefined);
    setRevision(value => value + 1);
  }

  async function revoke(attempt: SessionRevocation) {
    if (selection.current !== attempt || mutation.current || !scopeIsCurrent()) return;
    choose(undefined);
    if (attempt.currentId !== currentId.current || attempt.bound !== Boolean(boundSessionRevocation) ||
        !sessions?.some(session => session.id === attempt.target.id && !session.current)) return;
    const controller = new AbortController();
    mutation.current = controller;
    currentRead.current?.abort();
    setBusy(true);
    setError("");
    setNotice(undefined);
    const active = () => !controller.signal.aborted && mutation.current === controller && scopeIsCurrent();
    const changed = (failure: unknown) => {
      if (!webSessionChanged(failure)) return false;
      clearChangedSession();
      return true;
    };
    const expectedCurrentSessionId = attempt.bound ? attempt.currentId : undefined;
    let writeConfirmed = false;
    try {
      try {
        const result = await api<unknown>("/friends", { action: "auth-revoke-session", actorCode, sessionId: attempt.target.id,
          expectedCurrentSessionId }, "POST", controller.signal);
        if (!active()) return;
        const rows = readAccountSessions(result, attempt.currentId);
        if (rows && confirmsSessionRevocation(rows, attempt, true)) {
          if (!attempt.bound) {
            setSessions(rows);
            setNotice("removed");
            return;
          }
          writeConfirmed = true;
        }
      } catch (failure) {
        if (!active() || changed(failure)) return;
        if (failure instanceof RequestError && [400, 403, 429].includes(failure.status)) {
          setError(errorText(failure));
          return;
        }
      }

      if (attempt.bound) {
        try {
          const result = await api<unknown>("/friends", { action: "auth-sessions", actorCode, expectedCurrentSessionId }, "POST", controller.signal);
          if (!active()) return;
          const rows = readAccountSessions(result, attempt.currentId);
          if (rows) {
            setSessions(rows);
            setNotice(confirmsSessionRevocation(rows, attempt, writeConfirmed) ? "removed" : "unknown");
            return;
          }
        } catch (failure) {
          if (!active() || changed(failure)) return;
        }
      }
      if (active()) setNotice("unknown");
    } finally {
      if (active()) setBusy(false);
      if (mutation.current === controller) mutation.current = null;
    }
  }

  return <section className="web-session-list" aria-label={t("devices.session.section")} data-testid="web-sessions">
    <header><h2>{t("devices.session.section")}</h2><button type="button" className="web-button" data-testid="web-sessions-refresh" disabled={busy} onClick={refresh}>{t("devices.session.action.refresh")}</button></header>
    {error && <p className="web-action-error" role="alert">{error}</p>}
    {notice && <p ref={resultStatus} tabIndex={-1} role="status" data-testid="web-session-revoke-status">
      {notice === "removed" ? t("devices.session.notice.removed") : t("devices.session.notice.unknown")}</p>}
    {!error && !sessions && <p role="status">{t("devices.session.loading")}</p>}
    {sessions && !sessions.length && <p>{t("devices.session.empty")}</p>}
    {!!sessions?.length && <ul>{sessions.map(session => {
      const device = accountSessionDevice(session);
      const Icon = deviceIcons[device.kind];
      const description = session.createdAt
        ? t("devices.session.descriptionWithDate", { name: device.name, reference: device.reference, date: formatDate(session.createdAt) })
        : t("devices.session.description", { name: device.name, reference: device.reference });
      return <li key={session.id} data-testid="web-session" data-current={session.current ? "true" : undefined}>
        <div className="web-session-device">
          <Icon size={18} aria-hidden="true" />
          <div className="web-session-name">
            <bdi><strong>{device.name}</strong></bdi>
            <small>{[device.type, session.current && t("devices.session.currentBrowser"), t("devices.session.reference", { reference: device.reference })].filter(Boolean).join(" · ")}</small>
            {session.createdAt && <small>{t("devices.session.loggedInLabel")} <time dateTime={session.createdAt}>{formatDate(session.createdAt)}</time></small>}
            <small>{t("devices.session.validUntilLabel")} <time dateTime={session.expiresAt}>{formatDate(session.expiresAt)}</time></small>
          </div>
        </div>
        {!session.current && (confirm?.target.id === session.id ? <div className="web-session-actions">
          <button ref={cancelButton} type="button" className="web-button" data-testid="web-session-revoke-cancel"
            onClick={() => { restoreFocusId.current = session.id; choose(undefined); }}>{t("common.cancel")}</button>
          <button type="button" className="web-button web-session-revoke" data-testid="web-session-revoke-confirm"
            aria-label={t("devices.session.aria.confirmSignOut", { description })} onClick={() => void revoke(confirm)}>{t("profile.account.confirmSignOut")}</button>
        </div> : <button type="button" className="web-button" disabled={busy || notice === "unknown"} data-testid="web-session-revoke"
          ref={button => {
            if (button && restoreFocusId.current === session.id) {
              restoreFocusId.current = undefined;
              button.focus();
            }
          }}
          aria-label={t("devices.session.aria.signOut", { description })} onClick={() => choose(selectSessionRevocation(sessions, session.id, Boolean(boundSessionRevocation)))}>
          {t("devices.session.action.signOutDevice")}</button>)}
      </li>;
    })}</ul>}
  </section>;
}
