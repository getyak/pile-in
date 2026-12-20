import { useEffect, useState } from 'react';
import { t } from '@agentstudio/i18n';
import { api, key } from './api';
import { useI18n } from './use-i18n';
import { Modal } from './ConversationPanels';
import type { CapabilityRequest, Contact, OwnerCollaboration } from './types';

export function OwnerPermissionReview({ requestId, contacts, onClose, onChanged, onResolved }: {
  requestId: string; contacts: Contact[]; onClose: () => void; onChanged: () => Promise<unknown>; onResolved?: (message: string) => void;
}) {
  useI18n();
  const [request, setRequest] = useState<CapabilityRequest | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const load = async () => setRequest(await api<CapabilityRequest>(`/capability-requests/${requestId}`));
  useEffect(() => { let live = true; void api<CapabilityRequest>(`/capability-requests/${requestId}`).then(value => live && setRequest(value)).catch(e => live && setError(e.message)); return () => { live = false; }; }, [requestId]);
  const name = (id: string) => id === 'self' ? t('creation.scope.you') : contacts.find(item => item.id === id)?.name || id;
  const decide = async (choice: string) => {
    if (!request) return;
    setBusy(true);
    try {
      await api(`/capability-requests/${requestId}/${choice === 'revoke' ? 'revoke' : 'decision'}`, { ...(choice === 'revoke' ? {} : { choice }), version: request.version, clientId: key() });
      onResolved?.(choice === 'revoke' ? t('creation.owner.revoked') : choice === 'approve' ? t('creation.owner.approved') : t('creation.owner.rejected'));
      const refreshes = await Promise.allSettled([load(), onChanged()]);
      if (refreshes.some(result => result.status === 'rejected')) setError(t('creation.owner.savedRefreshFailed'));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return <Modal title={t('creation.owner.permissionTitle')} onClose={onClose}><div className="artifact-records" data-testid="artifact-owner-permission"><p>{t('creation.owner.permissionIntro')}</p>{error && <p className="im-error" role="alert">{error}</p>}{request && <><strong>{name(request.requestedBy)} · {request.capability} · {request.state}</strong><p>{request.reason}</p><dl><dt>{t('creation.owner.artifactAndVersion')}</dt><dd>{t('creation.owner.artifactValue', { artifact: request.artifactId || t('creation.owner.currentArtifact'), revision: request.revisionId || t('creation.owner.noRevision') })}</dd><dt>{t('creation.owner.fileScope')}</dt><dd>{request.paths.join(t('creation.listSeparator'))}</dd><dt>{t('creation.owner.executor')}</dt><dd>{name(request.contactId)}</dd><dt>{t('creation.owner.audience')}</dt><dd data-testid="artifact-permission-audience">{request.audienceIds.map(name).join(t('creation.listSeparator'))}</dd></dl><p>{request.workId ? t('creation.owner.workOnlyNote') : t('creation.owner.readGrantNote')}</p>{request.state === 'pending' && <footer>{['approve', 'reject'].map(choice => <button type="button" key={choice} className={choice === 'approve' ? 'im-primary' : 'im-secondary'} disabled={busy} data-testid={`artifact-permission-${choice}`} onClick={() => void decide(choice)}>{choice === 'approve' ? t('creation.owner.approveScope') : t('creation.owner.denyScope')}</button>)}</footer>}{request.state === 'approved' && request.workId && <button type="button" className="im-secondary" disabled={busy} data-testid="artifact-permission-revoke" onClick={() => void decide('revoke')}>{t('creation.owner.revokeAndStop')}</button>}</>}</div></Modal>;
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
