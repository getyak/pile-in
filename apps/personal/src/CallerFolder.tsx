import { Folder, ChevronDown } from "lucide-react";
import type { FederatedOutgoingCall } from "./federated-agent-contract";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { useDirectoryCatalog } from "./WorkingDirectories";

export function CallerFolderPicker({ value, disabled, disabledHint, onChange }: {
  value: string; disabled: boolean; disabledHint?: string; onChange(value: string): void;
}) {
  useI18n();
  const { projects, choose, busy, error, refresh } = useDirectoryCatalog();
  const active = projects.find(item => item.id === value);
  return <label className="im-working-directory-trigger caller-folder-picker" title={disabled && disabledHint ? disabledHint : active?.root || t("matrixagents.folder.readOnceHint")}>
    <Folder size={15} />
    <strong>{error ? t("matrixagents.folder.refresh") : active?.name || t("matrixagents.folder.localDirectory")}</strong>
    <ChevronDown size={13} />
    <select aria-label={t("matrixagents.folder.pickerLabel")} data-testid="matrix-agent-folder" value={value} disabled={disabled || busy}
      onChange={event => {
        const id = event.target.value;
        if (id === "+") void choose().then(project => { if (project) onChange(project.id); });
        else if (id === "retry") void refresh();
        else onChange(id);
      }}>
      <option value="">{t("matrixagents.folder.none")}</option>
      {projects.map(item => <option key={item.id} value={item.id} disabled={!item.available}>
        {item.name}{item.available ? "" : t("connections.run.separator") + t("matrixagents.folder.unavailable")}{projects.some(p => p.name === item.name && p.id !== item.id) ? t("connections.run.separator") + item.root : ""}
      </option>)}
      {error && <option value="retry">{t("matrixagents.folder.refresh")}</option>}
      <option value="+">{t("matrixagents.folder.addFolder")}</option>
    </select>
  </label>;
}

export function CallerFolderReview({ call, pending, review }: {
  call: FederatedOutgoingCall; pending: boolean; review(choice: "apply" | "dismiss" | "stop", draftId?: string): void;
}) {
  useI18n();
  const folder = call.folder;
  if (!folder) return null;
  const done = call.state === "succeeded";
  const stopped = !folder.active || (call.state && !["pending", "allowed", "running", "succeeded"].includes(call.state));
  return <section className="caller-folder-review" data-testid="matrix-agent-folder-review">
    <div><Folder size={14} /><span>{folder.name || t("matrixagents.folder.localDirectory")}{t("connections.run.separator")}{stopped ? t("matrixagents.folder.stopped") :
      (done ? t("matrixagents.folder.readingDone") : t("matrixagents.folder.thisTaskOnly")) + t("connections.run.separator") + t("matrixagents.folder.filesRead", { count: String(folder.count) })}</span>
      {!done && !stopped && <button className="im-text-button" type="button" disabled={pending}
        data-testid="matrix-agent-folder-stop" onClick={() => review("stop")}>{t("friends.group.stopSharing")}</button>}
    </div>
    {done && !stopped && folder.drafts.map(draft => <details key={draft.id} data-testid="matrix-agent-folder-draft"
      onToggle={event => {
        if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: "nearest" });
      }}>
      <summary data-testid="matrix-agent-folder-preview">{draft.path}{t("connections.run.separator")}{draft.applied ? t("matrixagents.folder.applied") : t("matrixagents.workspace.viewChanges")}</summary>
      <span>{t("approvals.relationship.originalText")}</span><pre>{draft.before}</pre>
      <span>{t("matrixagents.folder.afterChange")}</span><pre>{draft.after}</pre>
      {!draft.applied && <div>
        <button type="button" className="im-text-button" data-testid="matrix-agent-folder-dismiss" disabled={pending}
          onClick={() => review("dismiss", draft.id)}>{t("matrixagents.artifact.ignore")}</button>
        <button type="button" className="im-primary" data-testid="matrix-agent-folder-apply" disabled={pending}
          onClick={() => review("apply", draft.id)}>{t("matrixagents.folder.applyLocal")}</button>
      </div>}
    </details>)}
  </section>;
}
