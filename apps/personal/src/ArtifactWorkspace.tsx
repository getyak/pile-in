import { noticeText } from './workspace-feedback';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { ArrowLeft, Bot, ChevronDown, CornerUpLeft, Download, Ellipsis, FolderOpen, RefreshCw, Share2 } from 'lucide-react';
import { activeLocale, dateTimeFormat, t, type MessageId } from '@agentstudio/i18n';
import { api, key } from './api';
import { desktopBridge } from './native';
import { RichText } from './Markdown';
import { Modal } from './ConversationPanels';
import { OwnerPermissionReview } from './ArtifactOwnerReview';
import { ArtifactAgentHandoff } from './ArtifactAgentHandoff';
import type { ArtifactHandoffDraft } from './conversation-state';
import { creationLabel } from './CreationCard';
import { useI18n } from './use-i18n';
import type { ArtifactDetail, Contact, ThreadSummary, WorkspaceArtifact } from './types';

type File = { path: string; text: string; sha256: string };
type Collaboration = { kind: 'share' | 'agent'; revisionId: string };
const viewIds = { preview: 'artifactworkspace.tab.preview', files: 'artifactworkspace.tab.files', history: 'artifactworkspace.tab.history', activity: 'artifactworkspace.tab.activity', permissions: 'artifactworkspace.tab.permissions' } as const satisfies Record<string, MessageId>;
type ArtifactView = keyof typeof viewIds;
export function ArtifactWorkspace({ artifactId, initialRevisionId, contacts, threads, toolbar, onBack, onOpenThread, onOpenSource, onDiscuss, onChanged }: { artifactId: string; initialRevisionId?: string; contacts: Contact[]; threads: ThreadSummary[]; toolbar: ReactNode; onBack: () => void; onOpenThread: (id: string) => void; onOpenSource: (source: NonNullable<WorkspaceArtifact['origin']>) => void; onDiscuss: (threadId: string, text: string, handoff: ArtifactHandoffDraft, prepareOnly?: boolean) => Promise<void>; onChanged: () => Promise<unknown> }) {
  useI18n();
  const [detail, setDetail] = useState<ArtifactDetail | null>(null), [selectedRevisionId, setRevision] = useState(initialRevisionId || '');
  const [tab, setTab] = useState<ArtifactView>('preview');
  const [readFile, setReadFile] = useState<{ revisionId: string; file: File } | null>(null);
  const [selection, setSelection] = useState<{ revisionId: string; path: string } | null>(null);
  const [preview, setPreview] = useState<{ id: string } | null>(null), [editing, setEditing] = useState(false), [text, setText] = useState('');
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const [permissionId, setPermissionId] = useState<string | null>(null);
  const [collaboration, setCollaboration] = useState<Collaboration | null>(null);
  const [fileActionsOpen, setFileActionsOpen] = useState(false), [fileAction, setFileAction] = useState<'reveal' | 'export' | null>(null);
  const runningFileAction = useRef<'reveal' | 'export' | null>(null);
  const desktop = desktopBridge();
  const load = useCallback(async () => { setDetail(await api<ArtifactDetail>(`/library/artifacts/${artifactId}`)); }, [artifactId]);
  useEffect(() => { let live = true; void load().catch(e => live && setError(e.message)); const unsubscribe = desktop?.onChanged(() => { if (live) void load().catch(e => setError(e.message)); }); return () => { live = false; unsubscribe?.(); }; }, [load, desktop]);
  const artifact = detail?.artifact;
  const revisionId = selectedRevisionId || artifact?.deliveredRevisionId || artifact?.headRevisionId || '';
  const revision = detail?.revisions.find(r => r.id === revisionId);
  const origin = artifact?.origin;
  const paths = Object.keys(revision?.files || {});
  const document = revision?.documentPresentation;
  const selectedPath = selection?.revisionId === revisionId && paths.includes(selection.path) ? selection.path : '';
  const deliveryPending = !selectedRevisionId && !artifact?.deliveredRevisionId;
  const previewPath = document?.paths.includes(selectedPath) ? selectedPath : deliveryPending ? '' : document?.entryPath || '';
  const path = tab === 'files' ? selectedPath || document?.entryPath || paths[0] || '' : tab === 'preview' ? previewPath : '';
  const file = readFile?.revisionId === revisionId && readFile.file.path === path ? readFile.file : null;
  const invalidRevision = Boolean(detail && revisionId && !revision);
  const selectFile = (path: string) => { setSelection({ revisionId, path }); setEditing(false); };
  useEffect(() => {
    if (!revision || !path) return;
    let live = true; setEditing(false);
    void api<{ files: File[] }>(`/library/artifacts/${artifactId}/files`, { revisionId, path }).then(value => { if (live) {
      const file = value.files[0];
      setReadFile(file ? { revisionId, file } : null);
      setText(file?.text || '');
    } }).catch(e => live && setError(e.message));
    return () => { live = false; };
  }, [artifactId, revisionId, path]);
  useEffect(() => {
    setPreview(null); if (!revision || artifact?.kind !== 'website' || tab !== 'preview') return;
    let live = true; void api<{ id: string }>(`/library/artifacts/${artifactId}/preview`, { revisionId }).then(value => live && setPreview(value)).catch(e => live && setError(e.message)); return () => { live = false; };
  }, [artifactId, revisionId, artifact?.kind, tab]);
  const mutate = async (body: Record<string, unknown>) => {
    if (!artifact) return; setBusy(true); setError('');
    try { const next = await api<{ headRevisionId: string }>(`/library/artifacts/${artifactId}/change`, { ...body, expectedVersion: artifact.version, clientId: key() }); await load(); if (next.headRevisionId) setRevision(next.headRevisionId); setEditing(false); await onChanged(); }
    catch (error) { setError((error as Error).message); } finally { setBusy(false); }
  };
  // A file action keeps its menu open while the desktop works, so the click is never left without feedback.
  const native = async (kind: 'reveal' | 'export') => {
    if (runningFileAction.current) return;
    runningFileAction.current = kind; setFileAction(kind); setError(''); setNotice('');
    try {
      const result = await desktop?.artifactAction?.({ kind, artifactId, revisionId });
      if (result?.path) setNotice(t('artifactworkspace.notice.exported', { path: result.path }));
      else if (kind === 'reveal' && result && !result.cancelled) setNotice(t('artifactworkspace.notice.revealed'));
    } catch (error) { setError((error as Error).message); }
    finally { runningFileAction.current = null; setFileAction(null); setFileActionsOpen(false); }
  };
  const name = (id: string) => id === 'self' ? t('creation.scope.you') : contacts.find(c => c.id === id)?.name || id;
  const collaborationVersion = detail?.revisions.findIndex(item => item.id === collaboration?.revisionId) ?? -1;
  const status = artifact?.status === 'archived' ? t('chatlist.archive.showArchived') : revision && artifact?.acceptedRevisionId === revisionId ? t('artifactworkspace.status.accepted') : '';
  const revisionTime = (value: string) => dateTimeFormat(activeLocale(), { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).format(new Date(value));
  return <section className="artifact-workspace" data-testid="artifact-workspace">
    <header className="im-header library-view-header">
      <button type="button" className="im-icon" aria-label={t('artifactworkspace.action.back')} title={t('artifactworkspace.action.back')} onClick={onBack}><ArrowLeft size={20} /></button>
      {toolbar}
      <div className="library-view-identity">
        <h1 data-testid="artifact-workspace-title" title={artifact?.title} dir="auto">{artifact?.title || t('artifactworkspace.loading.artifact')}</h1>
        {artifact && <div className="library-view-meta">
          <span>{artifact.kind === 'website' ? t('creation.kind.website') : t('creation.kind.document')}{status && t('connections.run.separator') + status}</span>
          {origin && <button type="button" className="library-origin" data-testid="artifact-origin"
            title={`${origin.threadTitle}${t('connections.run.separator')}${t('matrixchat.reply.senderOriginal')}`} onClick={() => onOpenSource(origin)}>
            <CornerUpLeft size={13} aria-hidden="true" /><span className="library-origin-title" dir="auto">{origin.threadTitle}</span><span>{t('matrixchat.reply.senderOriginal')}</span>
          </button>}
        </div>}
      </div>
      <div className="library-view-actions">
        {revision && artifact?.status !== 'archived' && <button type="button" className="library-view-action"
          title={t('artifactworkspace.action.agentEdit')} aria-label={t('artifactworkspace.action.agentEdit')} aria-haspopup="dialog" data-testid="artifact-agent-handoff"
          onClick={() => setCollaboration({ kind: 'agent', revisionId })}>
          <Bot size={17} aria-hidden="true" /><span>{t('artifactworkspace.action.agentEdit')}</span>
        </button>}
        {revision && <button type="button" className="library-view-action library-share-action"
          title={t('artifactworkspace.share.title')} aria-label={t('artifactworkspace.share.title')} aria-haspopup="dialog" data-testid="artifact-share"
          onClick={() => setCollaboration({ kind: 'share', revisionId })}>
          <Share2 size={16} aria-hidden="true" /><span>{t('artifactworkspace.action.share')}</span>
        </button>}
        {desktop?.artifactAction && <Popover.Root open={fileActionsOpen} onOpenChange={open => { if (!open && runningFileAction.current) return; setFileActionsOpen(open); }}>
          <Popover.Trigger type="button" className="library-view-action" aria-label={t('artifactworkspace.action.fileActions')} title={t('artifactworkspace.action.fileActions')} data-testid="artifact-file-actions">
            <Ellipsis size={19} aria-hidden="true" />
          </Popover.Trigger>
          <Popover.Content className="artifact-file-actions" align="end" sideOffset={6} collisionPadding={10} aria-label={t('artifactworkspace.action.fileActions')}>
            <button type="button" className="library-view-action" data-testid="artifact-reveal" aria-busy={fileAction === 'reveal' || undefined} aria-disabled={fileAction ? true : undefined} onClick={() => void native('reveal')}>
              {fileAction === 'reveal' ? <RefreshCw size={16} className="working" aria-hidden="true" /> : <FolderOpen size={16} aria-hidden="true" />}{t('artifactworkspace.action.reveal')}
            </button>
            <button type="button" className="library-view-action" disabled={!revisionId} data-testid="artifact-export" aria-busy={fileAction === 'export' || undefined} aria-disabled={fileAction || !revisionId ? true : undefined} onClick={() => void native('export')}>
              {fileAction === 'export' ? <RefreshCw size={16} className="working" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}{t('artifactworkspace.action.export')}
            </button>
            <p className={fileAction ? 'artifact-file-action-status' : 'artifact-file-action-status idle'} role="status" data-testid="artifact-file-action-status">
              {fileAction === 'reveal' ? t('artifactworkspace.action.revealing') : fileAction === 'export' ? t('artifactworkspace.action.exporting') : ''}
            </p>
          </Popover.Content>
        </Popover.Root>}
      </div>
    </header>
    <div className="artifact-view-bar">
      <nav className="artifact-tabs" aria-label={t('artifactworkspace.nav.views')}>
        {Object.entries(viewIds).map(([id, label]) => <button type="button" key={id} aria-current={tab === id ? 'page' : undefined}
          data-testid={`artifact-tab-${id}`} onClick={() => setTab(id as ArtifactView)}>{t(label)}</button>)}
      </nav>
      {Boolean(detail?.revisions.length) && <label className="artifact-version">
        <select aria-label={t('artifactworkspace.label.revisions')} data-testid="artifact-revision-select" value={revisionId} onChange={e => setRevision(e.target.value)}>
          {invalidRevision && <option value={revisionId} disabled>{t('artifactworkspace.error.versionMissing')}</option>}
          {detail?.revisions.map((item, index) => <option value={item.id} key={item.id}>
            {t('artifactworkspace.version.label', { number: index + 1 })}{item.id === artifact?.deliveredRevisionId ? t('artifactworkspace.version.latestDelivered') : item.id === artifact?.headRevisionId ? t('artifactworkspace.version.working') : ''}
          </option>)}
        </select>
        <ChevronDown size={13} aria-hidden="true" />
      </label>}
    </div>
    {invalidRevision && <p className="artifact-notice im-error" role="alert">{t('artifactworkspace.error.versionMissingNotice')}</p>}
    {error && <p className="artifact-notice im-error" role="alert" data-testid="artifact-workspace-error">{noticeText(error)}</p>}
    {notice && <p className="artifact-notice" role="status" data-testid="artifact-share-notice">{notice}</p>}
    {artifact && ['blocked_by_local_changes', 'unknown'].includes(artifact.materializationState) && <div className="artifact-local-warning" data-testid="artifact-local-warning"><strong>{t('artifactworkspace.warning.localTitle')}</strong><p>{t('artifactworkspace.warning.localBody')}</p><button type="button" className="im-secondary" disabled={busy} onClick={() => void mutate({ action: 'import-local' })}>{t('artifactworkspace.action.importLocal')}</button><button type="button" className="im-text-button" disabled={busy} onClick={async () => { setBusy(true); try { await api(`/library/artifacts/${artifactId}/resolve-local`, { action: 'preserve-and-update', clientId: key() }); await load(); } catch (error) { setError((error as Error).message); } finally { setBusy(false); } }}>{t('artifactworkspace.action.keepCopy')}</button></div>}
    <div className={`artifact-content artifact-${tab}`}>
      {tab === 'preview' && !invalidRevision && <>
        {!artifact ? <p className="artifact-notice" role="status">{t('artifactworkspace.loading.artifact')}</p>
          : artifact.kind === 'website' ? preview ? <iframe key={preview.id} title={t('artifactworkspace.preview.title', { title: artifact.title })} data-testid="artifact-preview" src={`agentroom-artifact://${preview.id}/index.html`} sandbox="allow-scripts" referrerPolicy="no-referrer" /> : <p className="artifact-notice" role="status">{t('artifactworkspace.loading.version')}</p>
          : previewPath ? file ? <div className="artifact-document" data-testid="artifact-document-preview"><RichText text={file.text} reading /></div>
            : !error && <p className="artifact-notice" role="status">{t('artifactworkspace.loading.document')}</p>
          : !deliveryPending && document?.paths.length ? <div className="artifact-document-options">
            <p>{t('artifactworkspace.hint.multipleDocuments')}</p>
            <ul aria-label={t('artifactworkspace.label.previewableFiles')}>{document.paths.map(item => <li key={item}><button type="button" className="im-secondary" onClick={() => selectFile(item)} data-testid="artifact-preview-choice">{item}</button></li>)}</ul>
          </div>
          : <div className="artifact-document-options" data-testid="artifact-document-pending">
            <p>{t('artifactworkspace.notice.documentPending')}</p>
            {paths.length > 0 && <button type="button" className="im-text-button" onClick={() => setTab('files')} data-testid="artifact-open-files">{t('artifactworkspace.action.viewFiles')}</button>}
          </div>}
      </>}
      {tab === 'files' && <div className="artifact-file-layout"><nav aria-label={t('artifactworkspace.label.files')}>{paths.map(item => <button type="button" data-testid="artifact-file" aria-current={path === item ? 'page' : undefined} key={item} onClick={() => selectFile(item)}>{item}{item === document?.entryPath && <small className="artifact-entry-marker">{t('artifactworkspace.label.body')}</small>}</button>)}</nav><section>
        <header><strong>{path}</strong>
          {document?.paths.includes(path) && document.entryPath !== path && revisionId === artifact?.headRevisionId && <button type="button" className="im-text-button" disabled={busy} data-testid="artifact-set-entry" onClick={() => void mutate({ action: 'set-entry', path })}>{t('artifactworkspace.action.setBody')}</button>}
          <button type="button" className="im-text-button" disabled={!file || revisionId !== artifact?.headRevisionId} data-testid="artifact-edit" onClick={() => setEditing(!editing)}>{editing ? t('artifactworkspace.action.cancelEdit') : t('artifactworkspace.action.editFile')}</button>
        </header>
        {editing && file ? <form onSubmit={e => { e.preventDefault(); void mutate({ action: 'edit', path, text, expectedHash: file.sha256 }); }}><textarea aria-label={t('artifactworkspace.label.fileContent')} data-testid="artifact-editor" value={text} onChange={e => setText(e.target.value)} /><button type="submit" className="im-primary" disabled={busy} data-testid="artifact-edit-save">{t('artifactworkspace.action.saveContribution')}</button></form> : <pre data-testid="artifact-file-content">{file?.text}</pre>}
      </section></div>}
      {tab === 'history' && <div className="artifact-records">{detail?.revisions.map((item, index) => <article key={item.id} data-testid="artifact-revision"><strong>{t('artifactworkspace.history.versionTitle', { number: index + 1, id: item.id.slice(-8) })}</strong><p>{revisionTime(item.createdAt)}{t('connections.run.separator')}{t('artifactworkspace.history.fileCount', { count: Object.keys(item.files).length })}</p><p>{detail.contributions.filter(c => c.revisionId === item.id).map(c => t('artifactworkspace.history.contribution', { name: name(c.contactId), summary: c.summary || t('artifactworkspace.history.defaultSummary') })).join(t('artifactworkspace.history.listSeparator'))}</p><button type="button" className="im-text-button" onClick={() => { setRevision(item.id); setTab('preview'); }}>{t('artifactworkspace.action.viewVersion')}</button><button type="button" className="im-text-button" disabled={busy} data-testid="artifact-accept" onClick={() => void mutate({ action: 'accept', revisionId: item.id })}>{artifact?.acceptedRevisionId === item.id ? t('artifactworkspace.status.accepted') : t('artifactworkspace.action.acceptVersion')}</button>{item.id !== artifact?.headRevisionId && <button type="button" className="im-text-button" disabled={busy} data-testid="artifact-restore" onClick={() => void mutate({ action: 'restore', revisionId: item.id })}>{t('artifactworkspace.action.restoreVersion')}</button>}</article>)}</div>}
      {tab === 'activity' && <div className="artifact-records">{detail?.collaborations.map(work => <article key={work.id}><strong>{creationLabel(work.status)}</strong><button type="button" className="im-text-button" onClick={() => onOpenThread(work.threadId)}>{t('artifactworkspace.action.backToDiscussion')}</button>{work.steps.map(step => <p key={step.id}>{name(step.contactId)}{t('connections.run.separator')}{creationLabel(step.status)}{t('connections.run.separator')}{step.task}</p>)}</article>)}{detail?.contributions.map(item => <article key={item.id}><strong>{name(item.contactId)}{t('connections.run.separator')}{item.state === 'integrated' ? t('artifactworkspace.state.integrated') : item.state}</strong><p>{item.summary || t('artifactworkspace.history.defaultSummary')}</p><code>{item.runId}</code></article>)}</div>}
      {tab === 'permissions' && <div className="artifact-records"><p>{t('artifactworkspace.permission.intro')}</p>{detail?.links.map(link => <article key={link.id}><strong>{threads.find(thread => thread.id === link.threadId)?.title || link.threadId}</strong><p>{link.state === 'revoked' ? t('approvals.status.withdrawn') + t('connections.run.separator') : ''}{link.follow ? t('artifactworkspace.link.followFuture') : t('artifactworkspace.link.pinnedVersion', { revision: link.revisionId })}{t('connections.run.separator')}{link.paths.join(t('creation.listSeparator'))}</p><p>{t('artifactworkspace.label.recipients', { names: link.audienceIds.map(name).join(t('creation.listSeparator')) })}</p><button type="button" className="im-text-button" onClick={() => onOpenThread(link.threadId)}>{t('artifactworkspace.action.continueDiscussion')}</button>{link.state === 'active' && <button type="button" className="im-text-button" data-testid="artifact-share-revoke" disabled={busy} onClick={async () => { setBusy(true); try { await api(`/library/artifacts/${artifactId}/share`, { threadId: link.threadId, revoke: true, expectedVersion: link.version || 1, clientId: key() }); await load(); await onChanged(); } catch (error) { setError((error as Error).message); } finally { setBusy(false); } }}>{t('artifactworkspace.action.revokeShare')}</button>}</article>)}{detail?.permissions.map(request => <article key={request.id}><strong>{t('creation.permission.title', { state: request.state })}</strong><button type="button" className="im-text-button" data-testid="artifact-private-permission" onClick={() => setPermissionId(request.id)}>{t('artifactworkspace.action.viewPrivateGrant')}</button></article>)}{detail?.ownerOperations.filter(item => ['pending', 'unknown'].includes(item.state)).map(operation => <article key={operation.id} data-testid="artifact-owner-operation"><strong>{t('artifactworkspace.owner.operationTitle', { action: operation.action })}</strong><p>{t('artifactworkspace.owner.operationBody')}</p><button type="button" className="im-secondary" disabled={busy} data-testid="artifact-owner-abandon" onClick={() => void mutate({ action: 'reconcile-owner', operationId: operation.id, confirmedReviewed: true })}>{t('artifactworkspace.action.abandonReceipt')}</button></article>)}<button type="button" className="im-secondary" disabled={busy} data-testid="artifact-archive" onClick={() => void mutate({ action: artifact?.status === 'archived' ? 'unarchive' : 'archive' })}>{artifact?.status === 'archived' ? t('artifactworkspace.action.unarchive') : t('artifactworkspace.action.archive')}</button></div>}
    </div>
    {collaboration?.kind === 'agent' && artifact && <ArtifactAgentHandoff artifactId={artifact.id} title={artifact.title}
      revisionId={collaboration.revisionId} versionNumber={collaborationVersion + 1} contacts={contacts} threads={threads}
      onClose={() => setCollaboration(null)} onDiscuss={onDiscuss} />}
    {collaboration?.kind === 'share' && <ArtifactShareDialog artifactId={artifactId} revisionId={collaboration.revisionId}
      versionNumber={collaborationVersion + 1} threads={threads} name={name} onClose={() => setCollaboration(null)}
      onShared={async message => {
        setNotice(message);
        try { await load(); await onChanged(); } catch (failure) { setError((failure as Error).message); }
      }} />}
    {permissionId && <OwnerPermissionReview requestId={permissionId} contacts={contacts} onClose={() => setPermissionId(null)} onChanged={async () => { await load(); await onChanged(); }} />}
  </section>;
}

function ArtifactShareDialog({ artifactId, revisionId, versionNumber, threads, name, onClose, onShared }: {
  artifactId: string;
  revisionId: string;
  versionNumber: number;
  threads: ThreadSummary[];
  name: (id: string) => string;
  onClose: () => void;
  onShared: (message: string) => Promise<void>;
}) {
  useI18n();
  const groups = threads.filter(thread => thread.kind === 'group');
  const [threadId, setThreadId] = useState('');
  const [paths, setPaths] = useState('**');
  const [follow, setFollow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const group = groups.find(thread => thread.id === threadId);

  async function share() {
    if (!group || busy) return;
    setBusy(true);
    setError('');
    try {
      await api(`/library/artifacts/${artifactId}/share`, {
        threadId, revisionId, follow, paths: paths.split(',').map(path => path.trim()).filter(Boolean), clientId: key(),
      });
    } catch (failure) {
      setError((failure as Error).message);
      setBusy(false);
      return;
    }
    onClose();
    await onShared(follow
      ? t('artifactworkspace.notice.sharedFollow', { title: group.title })
      : t('artifactworkspace.notice.sharedPinned', { title: group.title, number: versionNumber }));
  }

  return <Modal title={t('artifactworkspace.share.title')} className="im-dialog artifact-dialog" onClose={() => { if (!busy) onClose(); }}>
    <form className="artifact-share-form" data-testid="artifact-share-form" onSubmit={event => {
      event.preventDefault();
      void share();
    }}>
      <p className="artifact-handoff-version">{t('artifactworkspace.share.version', { number: versionNumber })}</p>
      <label className="im-field">{t('approvals.thread.group')}
        <select required disabled={busy} value={threadId} data-testid="artifact-share-thread" onChange={e => setThreadId(e.target.value)}>
          <option value="">{groups.length ? t('artifactworkspace.share.selectGroup') : t('artifactworkspace.share.noGroups')}</option>
          {groups.map(thread => <option value={thread.id} key={thread.id}>{thread.title}</option>)}
        </select>
      </label>
      <label className="im-field">{t('creation.owner.fileScope')}
        <input value={paths} disabled={busy} onChange={e => setPaths(e.target.value)} data-testid="artifact-share-paths" />
        <small className="im-field-hint">{t('artifactworkspace.share.pathsHint')}</small>
      </label>
      <label className="artifact-checkbox" data-testid="artifact-share-follow-label">
        <input type="checkbox" checked={follow} disabled={busy} onChange={e => setFollow(e.target.checked)} data-testid="artifact-share-follow" />
        {t('artifactworkspace.share.followFuture')}
      </label>
      {group && <p className="im-field-hint">{t('artifactworkspace.label.recipients', { names: group.memberIds?.map(name).join(t('creation.listSeparator')) || t('artifactworkspace.share.noMembers') })}</p>}
      {error && <p className="im-error" role="alert">{error}</p>}
      <button type="submit" className="im-primary" disabled={busy || !group} data-testid="artifact-share-confirm">
        {busy ? t('artifactworkspace.share.busy') : t('artifactworkspace.share.confirm')}
      </button>
    </form>
  </Modal>;
}
