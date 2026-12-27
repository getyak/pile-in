import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { t } from "@agentstudio/i18n";
import { ArrowUp, CircleCheck, Clock3, Loader2, RotateCw } from "lucide-react";
import { useI18n } from "./use-i18n";
import type { DesktopUpdate, PersonalDesktopBridge } from "./desktop-contract";

export function DesktopUpdateControl({ desktop, canApply, hasPendingMedia }: { desktop: PersonalDesktopBridge; canApply: () => boolean; hasPendingMedia: () => boolean }) {
  useI18n();
  const [state, setState] = useState<DesktopUpdate>();
  const [dismissed, setDismissed] = useState(false);
  const [checkVisible, setCheckVisible] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const description = useId();

  useLayoutEffect(() => desktop.onBeforeUpdate?.(() => !hasPendingMedia() && canApply()), [desktop, hasPendingMedia, canApply]);

  useEffect(() => {
    let current = true;
    let receivedChange = false;
    const unsubscribe = desktop.onUpdate?.(next => {
      receivedChange = true;
      setState(next);
    });
    void desktop.update?.({ kind: "state" }).then(next => {
      if (current && !receivedChange) setState(next);
    }).catch(() => {});
    return () => { current = false; unsubscribe?.(); };
  }, [desktop]);

  const phase = state?.phase;
  useEffect(() => {
    const visible = phase === "checked" || phase === "checking" || phase === "check-error";
    setCheckVisible(visible);
    if (!visible || phase === "checking") return;
    const delay = setTimeout(() => setCheckVisible(false), 4500);
    return () => clearTimeout(delay);
  }, [phase]);

  if (!state || !desktop.update) return null;
  const version = state.targetVersion;
  if (!version) {
    if (!checkVisible) return null;
    return <div className="im-update-check" data-testid="im-update-status" role="status">
      {phase === "checking" ? t("devices.update.checking") : phase === "checked" ? t("devices.update.upToDate") : t("devices.update.checkFailed")}
    </div>;
  }

  const busy = phase === "downloading" || phase === "preparing" || phase === "installing";
  const waiting = phase === "waiting";
  const downloaded = phase === "downloaded";
  const progress = phase === "downloading" && state.percent !== undefined ? `${state.percent}%` : undefined;
  const label = phase === "downloading" ? [t("devices.update.downloading"), progress].filter(Boolean).join(" ") : busy ? t("devices.update.preparingRestart") : waiting ? t("devices.update.afterTask") :
    downloaded ? t("devices.update.downloaded") : phase === "error" ? t("devices.update.failed") : t("devices.update.available");
  const hint = phase === "downloading" ? t("devices.update.hint.downloading") : busy ? t("devices.update.hint.restarting") :
    waiting ? t("devices.update.hint.pendingTasks") : downloaded ? t("devices.update.hint.install") :
    state.detail || (state.manual ? t("devices.update.hint.manual") : t("devices.update.hint.auto"));
  const command = (kind: "apply" | "postpone") => {
    if (kind === "apply" && !state.manual && !canApply()) return;
    void desktop.update?.({ kind, version }).catch(() => {});
  };

  return <div className="im-update-control" data-waiting={waiting} data-dismissed={dismissed}
    onMouseEnter={() => setDismissed(false)} onMouseLeave={() => setDismissed(false)}
    onKeyDown={event => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (waiting) command("postpone");
      setDismissed(true);
      button.current?.focus();
    }}>
    <button ref={button} type="button" className={`im-icon im-update-button${busy ? " is-busy" : ""}`}
      data-testid="im-update" data-phase={phase} aria-label={`${label} ${version}`} aria-describedby={description}
      aria-disabled={busy || waiting || downloaded} onFocus={() => setDismissed(false)}
      onClick={() => { if (!busy && !waiting && !downloaded) command("apply"); }}>
      {progress ? <span aria-hidden="true" className="im-update-percent">{progress}</span> :
        busy ? <Loader2 size={20} aria-hidden="true" className="im-update-spinner" /> :
        waiting ? <Clock3 size={20} aria-hidden="true" /> :
        downloaded ? <CircleCheck size={20} aria-hidden="true" /> : <>
          {phase === "error" ? <RotateCw size={16} aria-hidden="true" /> : <ArrowUp size={17} strokeWidth={2.5} aria-hidden="true" />}
          <span className="im-update-caption" aria-hidden="true">{phase === "error" ? t("devices.update.retry") : t("devices.update.button")}</span>
        </>}
    </button>
    <div className="im-update-tooltip" id={description} data-testid="im-update-tooltip" role={waiting ? "status" : "tooltip"}>
      <strong>{label}</strong>
      <div className="im-update-versions">
        <span>{state.currentVersion}</span><span aria-hidden="true">→</span><span>{version}</span>
      </div>
      <p>{hint}</p>
      {waiting && <button type="button" data-testid="im-update-postpone" onClick={() => { button.current?.focus(); command("postpone"); setDismissed(true); }}>{t("devices.update.action.postpone")}</button>}
    </div>
  </div>;
}
