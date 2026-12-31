import { PermissionHeader, PermissionPreview } from "./PermissionHeader";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Globe } from "lucide-react";
import { dateTimeFormat } from "@agentstudio/i18n";
import { api, key } from "./api";
import { useI18n } from "./use-i18n";
import type { Decision, WebTool } from "./types";
import "./web-permissions.css";

const modes = ["ask", "standard", "auto"] as const;
type Mode = typeof modes[number];
type UIMode = "smart" | "ask";
type Policy = { autoReview?: boolean; uiMode?: UIMode; revision: string; mode: Mode; rules: { id: string; tool: WebTool; expiresAt: number | null }[] };

function validPolicy(value: Policy | null): value is Policy {
  return !!value && modes.includes(value.mode) && (value.uiMode === undefined || value.uiMode === "smart" || value.uiMode === "ask") &&
    (value.autoReview === undefined || typeof value.autoReview === "boolean") && typeof value.revision === "string" && Array.isArray(value.rules) &&
    value.rules.every(rule => rule && typeof rule.id === "string" &&
      ["web_fetch", "web_search", "web_fetch_exa", "web_search_exa"].includes(rule.tool) &&
      (rule.expiresAt === null || Number.isFinite(new Date(rule.expiresAt).getTime())));
}

export function WebPermissions({ threadId, binding }: { threadId: string; binding: string }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [policy, setPolicy] = useState<Policy | null>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const sequence = useRef(0);
  const path = `/threads/${threadId}/web-permissions`;
  const load = useCallback(async () => {
    const token = ++sequence.current;
    try {
      const result = await api<Policy | null>(path);
      if (sequence.current === token) setPolicy(validPolicy(result) ? result : null);
    } catch {
      if (sequence.current === token) setError(t("common.error.cannotComplete"));
    }
  }, [path, t]);
  useEffect(() => {
    void load();
    return () => { sequence.current++; };
  }, [load, binding]);
  async function update(change: { autoReview: boolean } | { mode: Mode } | { uiMode: UIMode } | { revoke: string }) {
    if (!policy || saving) return;
    ++sequence.current;
    setSaving(true);
    setError("");
    try {
      const next = await api<Policy>(path, { ...change, revision: policy.revision, clientId: key() });
      if (!validPolicy(next)) throw new Error(t("common.error.cannotComplete"));
      setPolicy(next);
      if ("mode" in change) setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("common.error.cannotComplete"));
      await load();
    } finally { setSaving(false); }
  }
  if (!policy) return null;
  return <Popover.Root open={open} onOpenChange={value => {
    setOpen(value);
    if (value && !saving) { setError(""); void load(); }
  }}>
    <Popover.Trigger type="button" ref={trigger} className="web-permission-trigger" data-testid="im-web-permission"
      data-mode={policy.mode} title={policy.uiMode ? t("approvals.ui.permissions") : t("approvals.web.label")}>
      <Globe size={15} />{t(`approvals.web.${policy.mode}`)}<ChevronDown size={13} />
    </Popover.Trigger>
    <Popover.Portal container={trigger.current?.closest<HTMLElement>(".im-app")}>
      <Popover.Content side="top" align="start" collisionPadding={10} sideOffset={8}
        className="web-permission-menu" aria-label={policy.uiMode ? t("approvals.ui.permissions") : t("approvals.web.label")} data-testid="im-web-permission-menu">
        <strong>{t("approvals.web.label")}</strong>
        {modes.map(mode => <button key={mode} type="button" data-testid={`im-web-mode-${mode}`}
          disabled={saving} aria-pressed={mode === policy.mode} onClick={() => void update({ mode })}>
          <span>{t(`approvals.web.${mode}`)}<small>{t(`approvals.web.${mode}Hint`)}</small></span>
          {mode === policy.mode && <Check size={16} />}
        </button>)}
        {policy.uiMode && <>
          <strong>{t("approvals.ui.modes")}</strong>
          {(["smart", "ask"] as const).map(uiMode => <button key={uiMode} type="button" data-testid={`im-ui-mode-${uiMode}`}
            disabled={saving} aria-pressed={uiMode === policy.uiMode} onClick={() => void update({ uiMode })}>
            <span>{t(`approvals.ui.${uiMode}`)}<small>{t(`approvals.ui.${uiMode}Hint`)}</small></span>
            {uiMode === policy.uiMode && <Check size={16} />}
          </button>)}
        </>}
        {policy.autoReview !== undefined && <button type="button" data-testid="im-dsh-auto-review"
          disabled={saving} aria-pressed={policy.autoReview} onClick={() => void update({ autoReview: !policy.autoReview })}>
          <span>{t("approvals.ui.autoReview")}<small>{t("approvals.ui.autoReviewHint")}</small></span>
          {policy.autoReview && <Check size={16} />}
        </button>}
        {!!policy.rules.length && <strong>{t("approvals.web.saved")}</strong>}
        {policy.rules.map(rule => <div key={rule.id}>
          <span>{t(`approvals.web.${rule.tool}`)}<small>{rule.expiresAt === null ? t("approvals.web.always") :
            t("approvals.web.until", { time: dateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(rule.expiresAt) })}</small></span>
          <button type="button" disabled={saving} data-testid={`im-web-revoke-${rule.tool}`}
            onClick={() => void update({ revoke: rule.id })}>{t(policy.mode === "auto" ? "approvals.web.stopAndRevoke" : "approvals.grant.revoke")}</button>
        </div>)}
        {error && <p role="alert">{error}</p>}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

export function WebApprovalCard({ decision, busy, onDecide, inHistory, actor, portrait }: {
  actor: string; portrait?: ReactNode;
  inHistory?: boolean;
  decision: Decision; busy: boolean; onDecide: (choice: string) => void;
}) {
  const { t } = useI18n();
  const { tool, canRemember, duration } = decision.webPermission!;
  const preview = typeof decision.preview === "string" ? decision.preview : JSON.stringify(decision.preview, null, 2);
  let targets: string[] = [];
  let host: string | undefined;
  try {
    const details = JSON.parse(preview);
    const args = details.params?.arguments ?? details.arguments;
    const values = args?.urls ?? [args?.url ?? args?.query];
    if (Array.isArray(values) && values.every(value => typeof value === "string" && value.trim())) {
      targets = values;
      if (inHistory && targets[0] && !args?.query) host = new URL(targets[0]).hostname;
    }
  } catch { /* Fall back to the complete preview. */ }
  const pending = decision.state === "pending";
  const automatic = decision.decision?.basis?.startsWith("web_");
  const status = decision.state === "sending" ? t("approvals.status.sending") :
    decision.state === "unknown" ? t("approvals.status.unknown") :
    decision.state === "cancelled" ? t("approvals.status.cancelled") :
    decision.decision?.choice !== "approve" ? t("approvals.status.rejected") :
    automatic ? t("approvals.web.autoReceipt") : duration === "web_always" ? t("approvals.web.always") :
    duration === "web_hour" ? t("approvals.web.hour") : t("approvals.status.approved");
  const execution = decision.facts?.execution ?? decision.actionState;
  return <section className="permission-sheet web-approval-card" data-testid="personal-decision"
    data-decision-id={decision.id} data-state={decision.state} aria-busy={busy}>
    <PermissionHeader actor={actor} portrait={portrait} access="read" pending={pending} target={t(`approvals.web.${tool}`)}
      status={pending ? busy && t("approvals.decision.recording") : <>{status}{execution === "failed" ? " · " + t("approvals.receipt.failed") :
        execution === "completed" ? " · " + t("approvals.receipt.completed") : ""}</>} />
    {pending && <>
      {targets.length > 0 && <div className="permission-content" data-testid="personal-decision-scope">
        {targets.map((text, index) => <bdi key={index}>{text}</bdi>)}
      </div>}
      <p>{tool === "web_search" ? t("approvals.web.charge") : tool === "web_fetch" ? t("approvals.web.anonymous") : t("approvals.web.exa")}</p>
    </>}
    {host && <bdi data-testid="im-chat-approval-host">{host}</bdi>}
    <div className="permission-footer">
      <PermissionPreview preview={preview} expanded={!inHistory && !targets.length} />
      {pending && <>
        {canRemember && <details className="permission-extended">
          <summary data-testid="personal-decision-duration">{t("approvals.sheet.duration")}</summary>
          <p>{t("approvals.web.scope")}</p>
          <div className="permission-actions">
            <button type="button" disabled={busy} data-testid="personal-decision-hour" onClick={() => onDecide("web_hour")}>{t("approvals.web.hour")}</button>
            <button type="button" disabled={busy} data-testid="personal-decision-always" onClick={() => onDecide("web_always")}>{t("approvals.web.always")}</button>
          </div>
        </details>}
        <div className="permission-actions">
          <button type="button" disabled={busy} data-testid="personal-decision-reject" onClick={() => onDecide("reject")}>{t("approvals.sheet.deny")}</button>
          <button type="button" disabled={busy} className="permission-primary" data-testid="personal-decision-approve" onClick={() => onDecide("approve")}>{t("approvals.sheet.once")}</button>
        </div>
      </>}
    </div>
  </section>;
}
