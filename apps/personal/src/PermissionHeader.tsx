import { Eye, FilePenLine, MessageCircle, ShieldQuestion, UserPlus } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "./use-i18n";
import "./permission-sheet.css";

const icons = {
  read: Eye, write: FilePenLine, participant: UserPlus, mayWrite: ShieldQuestion, declaredRead: Eye,
  chat: MessageCircle, requestChat: MessageCircle, review: ShieldQuestion,
};

export type PermissionAccess = keyof typeof icons;

export function PermissionHeader({ actor, access, target, portrait, status, action, pending }: {
  actor: string; access: PermissionAccess; action?: string; target?: ReactNode; portrait?: ReactNode; status?: ReactNode; pending?: boolean;
}) {
  const { t } = useI18n();
  const Icon = icons[access];
  return <div className="permission-heading">
    {portrait ?? <span className="permission-symbol" aria-hidden="true"><Icon size={20} /></span>}
    <div>
      <div className="permission-identity">
        <strong><bdi data-testid="permission-actor">{actor || t("approvals.sender.unknown")}</bdi>{action}</strong>
        <span className="permission-access" data-testid="permission-access" data-access={access}>
          {portrait && <Icon size={14} aria-hidden="true" />}{t(`approvals.sheet.${access}`)}
        </span>
      </div>
      {target && <div className="permission-target" data-testid="permission-target">{target}</div>}
    </div>
    {(pending || status) && <small role="status">
      {pending && Icon !== ShieldQuestion && <ShieldQuestion size={15} aria-hidden="true" />}
      {status || t("approvals.status.pending")}
    </small>}
  </div>;
}

export function PermissionPreview({ preview, expanded, local }: {
  preview: string; expanded?: boolean; local?: boolean;
}) {
  const { t } = useI18n();
  return <details open={expanded || undefined} className="permission-preview">
    <summary className="decision-preview-toggle" data-testid="personal-decision-preview-open">
      {t(local ? "approvals.decision.previewLocal" : "approvals.sheet.details")}
    </summary>
    <pre className="decision-preview" data-testid="personal-decision-preview" tabIndex={0}>{preview}</pre>
  </details>;
}
