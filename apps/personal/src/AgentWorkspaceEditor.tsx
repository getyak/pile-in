import { useEffect, useRef, useState } from "react";
import { t } from "@agentstudio/i18n";
import { api, key, RequestError } from "./api";
import { useI18n } from "./use-i18n";
import { AgentWorkspaceActions } from "./AgentWorkspaceActions";
import { WorkspaceExcerptShare, type WorkspaceExcerpt } from "./WorkspaceExcerptShare";

export type WorkspaceFile = { path: string; revision: number; text: string; updatedAt: string };
type Workspace = { files: WorkspaceFile[] };
const standingFiles = ["AGENTS.md", "SOUL.md", "IDENTITY.md", "USER.md", "MEMORY.md", "BOOTSTRAP.md", "HEARTBEAT.md", "TOOLS.md"];
const defaultPath = "SOUL.md";
const describeError = (error: unknown) => error instanceof Error ? error.message : t("agentworkspace.error.connection");

export function AgentWorkspaceEditor({ contactId, onFileChanged, updatedSoul }: {
  contactId: string;
  onFileChanged?: (path: string) => void;
  updatedSoul?: WorkspaceFile;
}) {
  useI18n();
  const endpoint = `/contacts/${contactId}/workspace`;
  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [path, setPath] = useState(defaultPath);
  const [newPath, setNewPath] = useState("");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [selection, setSelection] = useState<WorkspaceExcerpt | null>(null);
  const [excerpt, setExcerpt] = useState<WorkspaceExcerpt | null>(null);
  const request = useRef<{ value: string; clientId: string } | null>(null);
  const busy = useRef(false);
  const mounted = useRef(false);
  const file = files.find(item => item.path === path);
  const changed = draft !== (file?.text ?? "");
  const savedMemory = file && (path === "MEMORY.md" || path.startsWith("memory/"));
  const currentEditor = useRef({ path, changed });
  currentEditor.current = { path, changed };
  const paths = [...new Set([...standingFiles, ...files.map(item => item.path)])];
  const selectPath = (next: string) => {
    setPath(next);
    setDraft(files.find(item => item.path === next)?.text ?? "");
    setSelection(null);
    setConflict(false);
    setError("");
    setMessage("");
  };

  function receiveFile(saved: WorkspaceFile) {
    setFiles(previous => [...previous.filter(item => item.path !== saved.path), saved]);
    if (currentEditor.current.path === saved.path) setDraft(saved.text);
    setSelection(null);
    onFileChanged?.(saved.path);
  }

  function receiveProposalFile(saved: WorkspaceFile) {
    if (currentEditor.current.path === saved.path && currentEditor.current.changed) {
      onFileChanged?.(saved.path);
      setConflict(true);
      setError(t("agentworkspace.error.proposalUpdated"));
      return;
    }
    receiveFile(saved);
  }

  useEffect(() => {
    let cancelled = false;
    mounted.current = true;
    void api<Workspace>(endpoint).then(value => {
      if (cancelled) return;
      setFiles(value.files);
      setDraft(value.files.find(item => item.path === defaultPath)?.text ?? "");
      setLoaded(true);
    }).catch(error => { if (!cancelled) setError(describeError(error)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { mounted.current = false; cancelled = true; };
  }, [endpoint]);

  useEffect(() => {
    if (!loaded || !updatedSoul || (files.find(item => item.path === defaultPath)?.revision ?? 0) >= updatedSoul.revision) return;
    if (currentEditor.current.path === defaultPath && currentEditor.current.changed) {
      setConflict(true);
      setError(t("agentworkspace.error.soulUpdated"));
      return;
    }
    setFiles(previous => [...previous.filter(item => item.path !== defaultPath), updatedSoul]);
    if (currentEditor.current.path === defaultPath) setDraft(updatedSoul.text);
  }, [files, loaded, updatedSoul]);

  async function reload() {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setError("");
    try {
      const value = await api<Workspace>(endpoint);
      if (!mounted.current) return;
      setFiles(value.files);
      setDraft(value.files.find(item => item.path === path)?.text ?? "");
      setSelection(null);
      setConflict(false);
      setLoaded(true);
      request.current = null;
    } catch (error) { if (mounted.current) setError(describeError(error)); }
    finally { busy.current = false; if (mounted.current) setLoading(false); }
  }

  async function save() {
    if (busy.current || !loaded || !changed || conflict) return;
    busy.current = true;
    setSaving(true);
    setError("");
    setMessage("");
    const fields = { path, expectedRevision: file?.revision ?? 0, text: draft };
    const value = JSON.stringify(fields);
    if (request.current?.value !== value) request.current = { value, clientId: key() };
    try {
      const saved = await api<WorkspaceFile>(endpoint, { ...fields, clientId: request.current.clientId });
      if (!mounted.current) return;
      receiveFile(saved);
      request.current = null;
      setMessage(t("agentworkspace.status.saved", { revision: saved.revision }));
    } catch (error) {
      if (!mounted.current) return;
      setError(describeError(error));
      setConflict(error instanceof RequestError && error.code === "workspace_revision_conflict");
    } finally { busy.current = false; if (mounted.current) setSaving(false); }
  }

  return <section className="im-agent-section" id="im-agent-workspace" data-testid="im-agent-workspace">
    {loading && <p role="status" className="im-field-hint">{t("agentprofile.onboarding.loading")}</p>}
    {loaded && <><form onSubmit={event => { event.preventDefault(); void save(); }}>
      <label className="im-agent-field">{t("agentworkspace.files.label")}
        <select value={path} data-testid="im-agent-workspace-file" disabled={changed || loading || saving} onChange={event => selectPath(event.target.value)}>
          {[...new Set([...paths, path])].map(item => <option value={item} key={item}>{item}</option>)}
        </select>
      </label>
      <label className="im-agent-field">{file ? t("agentworkspace.body.revision", { revision: file.revision }) : t("agentworkspace.body.unsaved")}
        <textarea className="im-agent-workspace-text" value={draft.replace(/\r\n?/g, "\n")} data-testid="im-agent-workspace-text" rows={8}
          disabled={loading || saving} onChange={event => { setDraft(event.target.value); setSelection(null); setMessage(""); }}
          onSelect={event => {
            const { value, selectionStart: start, selectionEnd: end } = event.currentTarget;
            const text = value.slice(start, end);
            setSelection(savedMemory && !changed && text.trim() && text.length <= 4000 && !/[\uD800-\uDFFF]/u.test(text)
              ? { path, revision: file.revision, start, end, text } : null);
          }} />
      </label>
      <div className="im-agent-actions">
        <button className="im-primary" type="submit" data-testid="im-agent-workspace-save" disabled={loading || saving || !changed || conflict}>{saving ? t("contacts.saving") : t("agentworkspace.save.button")}</button>
        {savedMemory && <button className="im-secondary" type="button" data-testid="im-agent-workspace-share"
          disabled={!selection || changed || loading || saving || conflict} onClick={() => setExcerpt(selection)}>{t("agentworkspace.share.memory")}</button>}
        {changed && !conflict && <button className="im-text-button" type="button" data-testid="im-agent-workspace-reset" disabled={saving} onClick={() => { setDraft(file?.text ?? ""); setError(""); }}>{t("agentworkspace.edit.discard")}</button>}
      </div>
    </form>
    <form className="im-agent-workspace-add" onSubmit={event => {
      event.preventDefault();
      if (changed || loading || saving) return;
      selectPath(newPath.trim());
      setNewPath("");
    }}>
      <label className="im-agent-field">{t("agentworkspace.files.addLabel")}<input value={newPath} data-testid="im-agent-workspace-path" placeholder="memory/notes.md" maxLength={200}
        pattern="(?:memory|skills|tools|canvas|docs|blogs)/(?:[a-zA-Z0-9][a-zA-Z0-9_\-]*/){0,5}[a-zA-Z0-9][a-zA-Z0-9_\-]*\.(?:md|txt)" onChange={event => setNewPath(event.target.value)} /></label>
      <button className="im-secondary" type="submit" data-testid="im-agent-workspace-add" disabled={!newPath.trim() || changed || loading || saving}>{t("agentworkspace.files.addButton")}</button>
    </form>
    <AgentWorkspaceActions endpoint={endpoint} files={files} editing={changed || saving || loading} receiveFile={receiveProposalFile} />
    </>}
    {error && <div className="im-agent-error" role="alert"><p>{error}</p>{(conflict || !loaded) &&
      <button className="im-text-button" type="button" data-testid="im-agent-workspace-reload" disabled={loading || saving} onClick={() => void reload()}>{conflict ? t("agentprofile.soul.reloadLatest") : t("agentprofile.action.retryRead")}</button>}</div>}
    {message && <p className="im-agent-notice" role="status">{message}</p>}
    {excerpt && <WorkspaceExcerptShare endpoint={endpoint} excerpt={excerpt} onClose={() => setExcerpt(null)}
      onShared={title => {
        setExcerpt(null);
        setSelection(null);
        setMessage(t("agentworkspace.notice.sharedTo", { title }));
      }} onSourceChanged={() => {
        setConflict(true);
        setError(t("agentworkspace.error.memoryUpdated"));
      }} />}
  </section>;
}
