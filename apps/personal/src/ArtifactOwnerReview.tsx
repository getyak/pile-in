import { useEffect, useState } from 'react';
import { t } from '@agentstudio/i18n';
import { api, key } from './api';
import { useI18n } from './use-i18n';
import { Modal } from './Modal';
import { PermissionHeader } from './PermissionHeader';
import type { CapabilityRequest, Contact, OwnerCollaboration } from './types';

type OwnerScopeProps = {
  requestId: string; contacts: Contact[]; onChanged: () => Promise<unknown>; onResolved?: (message: string) => void;
};
const access = (capability: string) => capability === 'artifact_read' ? 'read' :
  capability === 'artifact_write' ? 'write' : capability === 'participant' ? 'participant' : 'review';
const stateLabel = (state: string) => t(state === 'approved' ? 'approvals.status.approved' :
  state === 'rejected' ? 'approvals.status.rejected' : state === 'revoked' ? 'approvals.status.revoked' : 'approvals.status.pending');

// The timeline contains a redacted summary. Only fetch the private scope after the owner opens it.
export function InlinePermissionReview({ summary, label, ...props }: OwnerScopeProps & {
  summary?: CapabilityRequest; label: string;
}) {
  useI18n();
  const [open, setOpen] = useState(false);
  const actor = props.contacts.find(person => person.id === summary?.requestedBy)?.name;
  return <div data-testid="artifact-permission-card">
    {open ? <OwnerScope {...props} onCollapse={() => setOpen(false)} /> :
      <div className="permission-sheet" data-state={summary?.state}>
        {summary && <PermissionHeader actor={actor || summary.requestedBy} access={access(summary.capability)} pending={summary.state === 'pending'}
          target={t('creation.owner.permissionTitle')} status={stateLabel(summary.state)} />}
        <div className="permission-actions">
          <button type="button" data-testid="artifact-permission-review" onClick={() => setOpen(true)}>{label}</button>
        </div>
      </div>}
  </div>;
}

export function OwnerPermissionReview({ onClose, ...props }: OwnerScopeProps & { onClose: () => void }) {
  useI18n();
  return <Modal title={t('creation.owner.permissionTitle')} onClose={onClose}>
    <OwnerScope key={props.requestId} {...props} />
  </Modal>;
}

function OwnerScope({ requestId, contacts, onChanged, onResolved, onCollapse }: OwnerScopeProps & { onCollapse?: () => void }) {
  useI18n();
  const [request, setRequest] = useState<CapabilityRequest>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const path = `/capability-requests/${requestId}`;
  useEffect(() => {
    let live = true;
    void api<CapabilityRequest>(path).then(value => live && setRequest(value)).catch(e => live && setError(e.message));
    return () => { live = false; };
  }, [path]);
  const name = (id: string) => id === 'self' ? t('creation.scope.you') : contacts.find(item => item.id === id)?.name || id;
  // Participant approval also adds the new executor to the material audience.
  const audience = request?.capability === 'participant'
    ? [...new Set([...request.audienceIds, request.contactId])] : request?.audienceIds;
  const decide = async (choice: 'approve' | 'reject' | 'revoke') => {
    if (!request || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<CapabilityRequest>(`${path}/${choice === 'revoke' ? 'revoke' : 'decision'}`, {
        ...(choice === 'revoke' ? {} : { choice }), version: request.version, clientId: key(),
      });
      setRequest(result);
      onResolved?.(choice === 'revoke' ? t('creation.owner.revoked') : choice === 'approve' ? t('creation.owner.approved') : t('creation.owner.rejected'));
      try { await onChanged(); } catch { setError(t('creation.owner.savedRefreshFailed')); }
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return <section className="permission-sheet" data-testid="artifact-owner-permission" data-state={request?.state} aria-busy={busy}>
    {request && <>
      <PermissionHeader actor={name(request.requestedBy)} access={access(request.capability)} pending={request.state === 'pending'}
        target={<bdi>{t('creation.owner.artifactValue', { artifact: request.artifactId || t('creation.owner.currentArtifact'), revision: request.revisionId || t('creation.owner.noRevision') })}</bdi>}
        status={busy ? t('approvals.decision.recording') : stateLabel(request.state)} />
      <p>{t('creation.owner.permissionIntro')}</p>
      <div dir="auto">{request.reason}</div>
      <dl className="decision-scope">
        <div><dt>{t('creation.owner.fileScope')}</dt><dd>{request.paths.map(path => <div key={path}><bdi>{path}</bdi></div>)}</dd></div>
        <div><dt>{t('creation.owner.executor')}</dt><dd>{name(request.contactId)}</dd></div>
        <div><dt>{t('creation.owner.audience')}</dt><dd data-testid="artifact-permission-audience">{audience?.map(name).join(t('creation.listSeparator'))}</dd></div>
      </dl>
      <p>{request.workId ? t('creation.owner.workOnlyNote') : t('creation.owner.readGrantNote')}</p>
    </>}
    {!request && !error && <p role="status">{t('common.loading')}</p>}
    {error && <p className="friends-error" role="alert">{error}</p>}
    {(onCollapse || request?.state === 'pending' || request?.state === 'approved' && request.workId) && <div className="permission-footer">
      {onCollapse && <button type="button" className="im-text-button" data-testid="artifact-permission-close" onClick={onCollapse}>{t('common.close')}</button>}
      <div className="permission-actions">
        {request?.state === 'pending' && <>
          <button type="button" disabled={busy} data-testid="artifact-permission-reject" onClick={() => void decide('reject')}>{t('approvals.sheet.deny')}</button>
          <button type="button" className="permission-primary" disabled={busy} data-testid="artifact-permission-approve" onClick={() => void decide('approve')}>{t('approvals.sheet.approve')}</button>
        </>}
        {request?.state === 'approved' && request.workId && <button type="button" disabled={busy} data-testid="artifact-permission-revoke"
          onClick={() => void decide('revoke')}>{t('creation.owner.revokeAndStop')}</button>}
      </div>
    </div>}
  </section>;
}

export function OwnerWorkReview({ workId, contacts, onClose, onChanged }: { workId: string; contacts: Contact[]; onClose: () => void; onChanged: () => Promise<unknown> }) {
  useI18n();
  const [work, setWork] = useState<OwnerCollaboration | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [confirmed, setConfirmed] = useState(false);
  const load = async () => setWork(await api<OwnerCollaboration>(`/collaborations/${workId}`));
  useEffect(() => { let live = true; void api<OwnerCollaboration>(`/collaborations/${workId}`).then(value => live && setWork(value)).catch(e => live && setError(e.message)); return () => { live = false; }; }, [workId]);
  const name = (id: string) => contacts.find(item => item.id === id)?.name || id;
  const control = async (body: Record<string, unknown>) => { setBusy(true); try { await api(`/collaborations/${workId}/control`, { ...body, clientId: key() }); await load(); await onChanged(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  return <Modal title={t('creation.owner.workTitle')} onClose={onClose}><div className="artifact-records" data-testid="artifact-owner-work"><p>{t('creation.owner.workIntro')}</p>{error && <p className="im-error" role="alert">{error}</p>}{work && <><strong>{work.title} · {work.status}</strong>{work.error && <p className="im-error">{work.error}</p>}
    {work.finalChecks && <p>{t('creation.owner.fileChecks', { result: work.finalChecks.passed ? t('creation.owner.checkPassed') : t('creation.owner.checkNeedsHandling') })}</p>}
    {work.previewChecks && <p>{t('creation.owner.previewChecks', { result: work.previewChecks.passed ? t('creation.owner.checkPassed') : t('creation.owner.checkNeedsHandling') })}</p>}
    {work.steps.map(step => { const run = work.runs.find(run => run.id === step.runIds?.at(-1)); return <article key={step.id}><strong>{name(step.contactId)} · {step.status}</strong><p>{step.task}</p><p>{step.summary}</p>{(step.error || run?.error) && <p className="im-error">{step.error || run?.error}</p>}{run && <code>{run.id} · {run.status}</code>}{step.status === 'blocked' && !step.submittedRevisionId && <button type="button" className="im-secondary" disabled={busy} data-testid="collaboration-retry" onClick={() => void control({ action: 'retry', stepId: step.id })}>{t('creation.owner.retryStep')}</button>}{step.status === 'unknown' && run && <><p>{t('creation.owner.unknownStepNote')}</p><label className="artifact-checkbox"><input type="checkbox" data-testid="collaboration-stopped-confirm" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{t('creation.owner.stoppedConfirm')}</label><button type="button" className="im-secondary" disabled={busy || !confirmed} data-testid="collaboration-abandon" onClick={() => void control({ action: 'reconcile', stepId: step.id, runId: run.id, confirmedStopped: confirmed, choice: 'abandon' })}>{t('creation.owner.abandonRun')}</button>{step.contributionId && step.submittedRevisionId && <button type="button" className="im-secondary" disabled={busy || !confirmed} data-testid="collaboration-adopt-saved" onClick={() => void control({ action: 'reconcile', stepId: step.id, runId: run.id, confirmedStopped: confirmed, choice: 'adopt_saved' })}>{t('creation.owner.adoptSaved')}</button>}</>}</article>; })}{work.messages?.map((message, index) => <p key={index}>{message.fromContactId ? name(message.fromContactId) + t('creation.owner.messageSeparator') : ''}{message.text}</p>)}</>}</div></Modal>;
}
