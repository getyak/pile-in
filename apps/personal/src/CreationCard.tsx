import { useState } from 'react';
import { ArrowUpRight, Check, FileText, ShieldCheck, Square } from 'lucide-react';
import { t } from '@agentstudio/i18n';
import { api, key } from './api';
import { useI18n } from './use-i18n';
import type { CreationRow } from './conversation-rows';
import type { CreationProposal, Contact } from './types';

export const creationLabel = (state: string) => ({ draft: t('creation.state.draft'), ready: t('creation.state.ready'), needs_input: t('creation.state.needs_input'), approved: t('creation.state.approved'), rejected: t('creation.state.rejected'), queued: t('creation.state.queued'), running: t('creation.state.running'), verifying: t('creation.state.verifying'), completed: t('creation.state.completed'), blocked: t('creation.state.blocked'), unknown: t('creation.state.unknown'), cancelled: t('creation.state.cancelled'), waiting_dependency: t('creation.state.waiting_dependency'), waiting_local_changes: t('creation.state.waiting_local_changes'), waiting_permission: t('creation.state.waiting_permission'), waiting_preview: t('creation.state.waiting_preview') }[state] || state);

export function proposalLabel(proposal: CreationProposal) {
  const count = proposal.contributors.length;
  if (count > 1) return t('creation.proposal.coCreated');
  if (count === 1) return t('creation.proposal.execution');
  return t('creation.proposal.artifact');
}

export function ProposalCard({ proposal, contacts, refresh, onError, onResolved }: { proposal: CreationProposal; contacts: Contact[]; refresh: () => Promise<unknown>; onError: (text: string) => void; onResolved?: (message: string) => void }) {
  useI18n();
  const [busy, setBusy] = useState(false), [editing, setEditing] = useState(false), [goal, setGoal] = useState(proposal.goal);
  const [tasks, setTasks] = useState<Record<string, string>>({});
  const [paths, setPaths] = useState<Record<string, string>>({}), [dependencies, setDependencies] = useState<Record<string, string[]>>({});
  const name = (id: string) => proposal.participants.find(p => p.contactId === id)?.contactSnapshot.name || contacts.find(c => c.id === id)?.name || id;
  const soloExecutor = proposal.contributors.length === 1 ? proposal.contributors[0] : undefined;
  const act = async (choice: string) => {
    setBusy(true);
    try { await api(`/creation-proposals/${proposal.id}/decision`, { choice, version: proposal.version, clientId: key() }); }
    catch (error) { onError((error as Error).message); setBusy(false); await refresh().catch(() => {}); return; }
    onResolved?.(t(choice === 'approve' ? 'creation.proposal.approvedMessage' : 'creation.proposal.rejectedMessage', { label: proposalLabel(proposal) }));
    try { await refresh(); }
    catch (error) { onError(t('creation.proposal.savedRefreshFailed', { message: (error as Error).message })); }
    finally { setBusy(false); }
  };
  return <article className="creation-card creation-proposal" data-testid="creation-card" data-proposal-id={proposal.id}>
    <header>
      <FileText size={16} aria-hidden="true" />
      <div>
        <h3>{proposal.title}</h3>
        <small>{soloExecutor && t('creation.proposal.executedBy', { name: name(soloExecutor.contactId) })}{creationLabel(proposal.state)}</small>
      </div>
    </header>
    <p className="creation-goal creation-goal-preview">{proposal.goal}</p>
    {proposal.error && <p className="im-error">{proposal.error}</p>}
    <details data-testid="creation-scope">
      <summary data-testid="creation-show-details">{t('creation.proposal.showDetails')}</summary>
      <p className="creation-goal">{proposal.goal}</p>
      {proposal.contributors.length > 0 && <ol className="creation-roles">
        {proposal.contributors.map(item => <li key={item.contactId}>
          <strong>{name(item.contactId)}</strong>
          <span>{item.task}</span>
          {item.dependsOnContacts.length > 0 && <small>{t('creation.proposal.continuesFrom', { names: item.dependsOnContacts.map(name).join(t('creation.listSeparator')) })}</small>}
        </li>)}
      </ol>}
      <h4>{t('creation.proposal.scopeTitle')}</h4>
      <dl>
        <dt>{t('creation.scope.artifact')}</dt><dd>{proposal.artifactId ? t('creation.scope.modifyArtifact', { artifact: proposal.artifactId, revision: proposal.baseRevisionId ?? "" }) : t('creation.scope.newArtifact', { kind: proposal.kind === 'website' ? t('creation.kind.website') : t('creation.kind.document') })}</dd>
        <dt>{t('creation.scope.readable')}</dt><dd>{t('creation.scope.readableValue', { sources: proposal.sourceNames.join(t('creation.listSeparator')) || t('creation.scope.discussion') })}</dd>
        <dt>{t('creation.scope.writable')}</dt><dd>{proposal.contributors.map(item => <div key={item.contactId}>{t('creation.scope.writableValue', { name: name(item.contactId), paths: item.writePaths.join(t('creation.listSeparator')) })}</div>)}</dd>
        <dt>{t('creation.scope.audience')}</dt><dd>{t('creation.scope.audienceValue', { names: proposal.audienceIds.map(id => id === 'self' ? t('creation.scope.you') : name(id)).join(t('creation.listSeparator')) })}</dd>
        <dt>{t('creation.scope.limits')}</dt><dd>{t('creation.scope.limitsValue')}</dd>
        <dt>{t('creation.scope.execution')}</dt><dd>{proposal.participants.filter(p => proposal.contributors.some(c => c.contactId === p.contactId)).map(p => <div key={p.contactId}>{t('creation.scope.executionValue', { name: p.contactSnapshot.name, agent: p.localAgentId, model: p.executionSnapshot?.model || t('creation.scope.defaultModel'), thinking: p.executionSnapshot?.thinking || t('creation.scope.defaultThinking') })}</div>)}</dd>
      </dl>
    </details>
    {editing && <form className="creation-edit" data-testid="creation-edit" onSubmit={async event => { event.preventDefault(); setBusy(true); try { await api(`/creation-proposals/${proposal.id}/change`, { version: proposal.version, goal, tasks, paths: Object.fromEntries(Object.entries(paths).map(([id, value]) => [id, value.split(',').map(p => p.trim()).filter(Boolean)])), dependencies, clientId: key() }); setEditing(false); await refresh(); } catch (error) { onError((error as Error).message); } finally { setBusy(false); } }}><label>{t('creation.edit.goal')}<textarea value={goal} onChange={e => setGoal(e.target.value)} maxLength={4000} data-testid="creation-edit-goal" /></label>{proposal.contributors.map(item => <label key={item.contactId}>{t('creation.edit.task', { name: name(item.contactId) })}<textarea value={tasks[item.contactId] ?? item.task} onChange={e => setTasks({ ...tasks, [item.contactId]: e.target.value })} maxLength={3000} /><span>{t('creation.edit.paths')}<input value={paths[item.contactId] ?? item.writePaths.join(',')} onChange={e => setPaths({ ...paths, [item.contactId]: e.target.value })} /></span><span>{t('creation.edit.dependencies')}<select multiple data-testid={`creation-dependencies-${item.contactId}`} value={dependencies[item.contactId] ?? item.dependsOnContacts} onChange={e => setDependencies({ ...dependencies, [item.contactId]: Array.from(e.target.selectedOptions, option => option.value) })}>{proposal.contributors.filter(other => other.contactId !== item.contactId).map(other => <option key={other.contactId} value={other.contactId}>{name(other.contactId)}</option>)}</select></span></label>)}<button type="submit" className="im-primary" disabled={busy} data-testid="creation-save">{t('creation.edit.save')}</button></form>}
    {['ready', 'needs_input'].includes(proposal.state) && <footer><button type="button" className="im-primary" disabled={busy || proposal.state !== 'ready' || editing} data-testid="creation-approve" onClick={() => void act('approve')}><Check size={16} />{t('creation.action.approve')}</button><button type="button" className="im-secondary" disabled={busy} data-testid="creation-adjust" onClick={() => setEditing(!editing)}>{t('creation.action.adjust')}</button><button type="button" className="im-text-button" disabled={busy} data-testid="creation-reject" onClick={() => void act('reject')}>{t('creation.action.reject')}</button></footer>}
  </article>;
}

export function CreationTimelineCard({ row, group, contacts, refresh, onOpen, onError, onReview }: {
  row: CreationRow; group: boolean; contacts: Contact[]; refresh: () => Promise<unknown>;
  onOpen: (id: string, revisionId: string) => void; onError: (text: string) => void;
  onReview: (target: { kind: 'work' | 'permission'; id: string }) => void;
}) {
  useI18n();
  const [stopping, setStopping] = useState(false);
  const name = (id: string) => contacts.find(contact => contact.id === id)?.name || id;
  const stop = async (id: string) => {
    setStopping(true);
    try {
      await api(`/collaborations/${id}/control`, { action: 'stop', clientId: key() });
      await refresh();
    } catch (error) { onError((error as Error).message); }
    finally { setStopping(false); }
  };
  const card = () => {
    switch (row.type) {
      case 'proposal':
        return <ProposalCard key={row.proposal.version} proposal={row.proposal} contacts={contacts} refresh={refresh} onError={onError} />;
      case 'permission': {
        const { request } = row;
        return <article className="creation-card permission-card" data-testid="artifact-permission-card">
          <header><ShieldCheck size={18} aria-hidden="true" /><div>
            <small>{t('creation.permission.title', { state: request.state === 'pending' ? t('creation.permission.pending') : creationLabel(request.state) })}</small>
            <h3>{name(request.contactId)}</h3>
          </div></header>
          <button type="button" className="im-secondary" data-testid="artifact-permission-review"
            onClick={() => onReview({ kind: 'permission', id: request.id })}>{t('creation.permission.review')}</button>
        </article>;
      }
      case 'work': {
        const { work } = row;
        const { artifactId, finalRevisionId } = work;
        return <article className="creation-card creation-result" data-testid="artifact-result-card" data-notification-work-id={work.id}>
          <header><FileText size={20} aria-hidden="true" /><div>
            <small>{creationLabel(work.status)}</small><h3>{work.title}</h3>
          </div></header>
          {work.error && <p className="im-field-hint" data-testid="collaboration-blocker">{work.error}</p>}
          <footer>
            {artifactId && finalRevisionId && <button type="button" className="im-primary" data-testid="artifact-open"
              onClick={() => onOpen(artifactId, finalRevisionId)}>{t('creation.work.openRevision')}<ArrowUpRight size={16} aria-hidden="true" /></button>}
            <button type="button" className="im-text-button" data-testid="collaboration-owner-review"
              onClick={() => onReview({ kind: 'work', id: work.id })}>{t('creation.work.viewPrivate')}</button>
            {!['completed', 'cancelled'].includes(work.status) && <button type="button" className="im-secondary" disabled={stopping}
              data-testid="collaboration-stop" onClick={() => void stop(work.id)}><Square size={13} aria-hidden="true" />{t('creation.work.stop')}</button>}
          </footer>
        </article>;
      }
      case 'link': {
        const { link } = row;
        return <button type="button" className="creation-linked" data-testid="artifact-linked" onClick={() => onOpen(link.artifactId, link.revisionId)}>
          <FileText size={18} aria-hidden="true" /><span>{t('creation.link.shared', { revision: link.revisionId })}
            <small>{link.follow ? t('creation.link.follow') : t('creation.link.pinned')} · {link.paths.join(t('creation.listSeparator'))}</small></span><ArrowUpRight size={16} aria-hidden="true" />
        </button>;
      }
    }
  };
  return <div className={group ? 'creation-cards in-group' : 'creation-cards'}>{card()}</div>;
}
