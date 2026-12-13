import { useState } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { ChevronRight } from "lucide-react";
import { api } from "./api";
import type { WorkspaceReference } from "./conversation-state";

export function WorkspaceFilePicker({ contactId, selected, onChange, disabled }: {
  contactId: string; selected: WorkspaceReference[]; onChange: (value: WorkspaceReference[]) => void; disabled: boolean;
}) {
  useI18n();
  const [files, setFiles] = useState<WorkspaceReference[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const isSelected = (file: WorkspaceReference) => selected.some(item => item.path === file.path && item.revision === file.revision);
  const options = [...selected.filter(file => !files.some(item => item.path === file.path && item.revision === file.revision)), ...files];
  async function load() {
    if (loading) return;
    setLoading(true);
    setError("");
    try { setFiles((await api<{ files: WorkspaceReference[] }>(`/contacts/${contactId}/workspace/index`)).files); }
    catch (error) { setError(error instanceof Error ? error.message : t("workdirs.files.readFailed")); }
    finally { setLoading(false); }
  }

  return <details className="im-send-options" onToggle={event => { if (event.currentTarget.open && !disabled) void load(); }}>
    <summary data-testid="im-workspace-pick">{t("workdirs.files.title")}{selected.length > 0 && t("workdirs.files.selected", { count: selected.length })}<ChevronRight size={13} /></summary>
    {error && <p role="alert">{error}</p>}
    {loading && <p role="status">{t("workdirs.files.loading")}</p>}
    {!loading && !error && (options.length ? <div data-testid="im-workspace-versions">{options.map(file => <label key={`${file.path}:${file.revision}`}>
      <input type="checkbox" data-testid="im-workspace-version" checked={isSelected(file)} disabled={disabled || (!isSelected(file) && selected.length >= 20)} onChange={event => {
        onChange(event.target.checked ? [...selected.filter(item => item.path !== file.path), { path: file.path, revision: file.revision }]
          : selected.filter(item => item.path !== file.path || item.revision !== file.revision));
      }} />{file.path} · {t("approvals.relationship.revision", { revision: file.revision })}
    </label>)}</div> : <p>{t("workdirs.files.empty")}</p>)}
  </details>;
}
