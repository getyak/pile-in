import { useEffect, useRef, useState } from 'react';
import { Check, FileText, Gamepad2, Plus, Vote } from 'lucide-react';
import { t } from '@agentstudio/i18n';
import { useI18n } from './use-i18n';
import type { GroupArtifact, GroupArtifactAction } from './group-types';
const key = () => crypto.randomUUID();
type Props = { artifacts: GroupArtifact[]; onAction: (body: GroupArtifactAction) => Promise<GroupArtifact>; disabled?: boolean };
function Note({ artifact, onAction, disabled }: { artifact: GroupArtifact } & Omit<Props, 'artifacts'>) {
  useI18n();
  const [draft, setDraft] = useState(artifact.text), [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const base = useRef(artifact), currentDraft = useRef(draft); currentDraft.current = draft;
  useEffect(() => { if (!dirty) { base.current = artifact; setDraft(artifact.text); } }, [artifact.revisionId, artifact.text, dirty]);
  const save = async () => {
    if (busy || disabled) return; setBusy(true); setError(''); const sent = draft;
    try { const result = await onAction({ action: 'edit', artifactId: artifact.id, revisionId: base.current.revisionId, hash: base.current.hash, text: sent, clientId: key() }); base.current = result; if (currentDraft.current === sent) setDirty(false); }
    catch (e) { setError(e instanceof Error ? e.message : t('groupchat.work.saveFailed')); } finally { setBusy(false); }
  };
  return <article className="group-work group-note"><header><FileText size={18} /><strong>{artifact.title}</strong><span>{t('playrooms.room.notes.title')}</span></header>
    <textarea aria-label={artifact.title} data-testid={`group-note-${artifact.id}`} value={draft} maxLength={12000} disabled={disabled} onChange={e => { if (!dirty) base.current = artifact; setDirty(true); setDraft(e.target.value); }} />
    <footer><small>{dirty ? t('groupchat.work.draftUnsaved') : t('groupchat.work.savedVersion')}</small><button type="button" data-testid={`group-note-save-${artifact.id}`} disabled={!dirty || busy || disabled} onClick={() => void save()}><Check size={14} />{busy ? t('groupchat.work.saving') : t('groupchat.work.saveNote')}</button></footer>
    {error && <div className="group-error" role="alert">{error}<button type="button" onClick={() => { base.current = artifact; setError(t('groupchat.work.mergeLatest')); }}>{t('groupchat.work.compareLatest')}</button><pre>{artifact.text}</pre></div>}
  </article>;
}
export function GroupArtifacts({ artifacts, onAction, disabled }: Props) {
  useI18n();
  const [creating, setCreating] = useState(false), [kind, setKind] = useState('note'), [title, setTitle] = useState(() => t('groupchat.work.titleNote')), [text, setText] = useState(''), [choices, setChoices] = useState(() => [t('groupchat.work.defaultChoice1'), t('groupchat.work.defaultChoice2'), t('groupchat.work.defaultChoice3')].join('\n'));
  const [busy, setBusy] = useState(false), [error, setError] = useState(''); const pending = useRef<{ hash: string; clientId: string } | null>(null);
  const create = async () => {
    if (busy) return; setBusy(true); setError(''); const input = { kind, title, text, ...(kind !== 'note' ? { choices: choices.split('\n').map(s => s.trim()).filter(Boolean) } : {}) }, hash = JSON.stringify(input);
    if (pending.current?.hash !== hash) pending.current = { hash, clientId: key() };
    try { await onAction({ action: 'create', ...input, clientId: pending.current.clientId }); pending.current = null; setCreating(false); }
    catch (e) { setError(e instanceof Error ? e.message : t('groupchat.work.createFailed')); } finally { setBusy(false); }
  };
  const choose = async (artifact: GroupArtifact, choiceId: string) => { if (busy || disabled) return; setBusy(true); setError(''); try { await onAction({ action: 'act', artifactId: artifact.id, revisionId: artifact.revisionId, choiceId, clientId: key() }); } catch (e) { setError(e instanceof Error ? e.message : t('groupchat.work.choiceNotSaved')); } finally { setBusy(false); } };
  return <section className="group-artifacts" data-testid="group-artifacts"><div className="group-section-heading"><div><h3>{t('groupchat.work.heading')}</h3><p>{t('groupchat.work.headingHint')}</p></div><button type="button" aria-expanded={creating} disabled={disabled} onClick={() => setCreating(!creating)}><Plus size={17} />{t('groupchat.work.newAction')}</button></div>
    <div className="group-artifact-kinds">{([['note', FileText, 'groupchat.work.kindNote'], ['poll', Vote, 'groupchat.work.kindPoll'], ['quiz', Gamepad2, 'groupchat.work.kindQuiz']] as const).map(([value, Icon, label]) => <button type="button" key={value} data-testid={`group-artifact-${value}`} disabled={disabled} onClick={() => { setKind(value); setTitle(t(value === 'note' ? 'groupchat.work.titleNote' : value === 'poll' ? 'groupchat.work.titlePoll' : 'groupchat.work.titleQuiz')); setCreating(true); }}><Icon size={17} />{t(label)}</button>)}</div>
    {creating && <form className="group-artifact-form" onSubmit={e => { e.preventDefault(); void create(); }}><label>{t('groupchat.work.titleLabel')}<input data-testid="group-artifact-title" value={title} onChange={e => setTitle(e.target.value)} maxLength={120} required /></label><label>{t(kind === 'note' ? 'groupchat.work.textLabelNote' : 'groupchat.work.textLabelOther')}<textarea data-testid="group-artifact-text" value={text} onChange={e => setText(e.target.value)} maxLength={12000} /></label>{kind !== 'note' && <label>{t('groupchat.work.choicesLabel')}<textarea value={choices} onChange={e => setChoices(e.target.value)} maxLength={600} /></label>}<button type="submit" className="im-primary" data-testid="group-artifact-create" disabled={busy || disabled || !title.trim()}>{busy ? t('groupchat.work.creating') : t('groupchat.work.create')}</button></form>}
    {error && <p className="group-error" role="alert">{error}</p>}
    <div className="group-works">{artifacts.map(artifact => artifact.kind === 'note' ? <Note key={artifact.id} artifact={artifact} onAction={onAction} disabled={disabled} /> : <article className={`group-work group-activity group-${artifact.kind}`} key={artifact.id}><header><Gamepad2 size={18} /><strong>{artifact.title}</strong><span>{t(artifact.kind === 'quiz' ? 'groupchat.work.kindQuiz' : 'groupchat.work.kindPoll')}</span></header>{artifact.text && <p>{artifact.text}</p>}{artifact.kind === 'quiz' && <small>{t('groupchat.work.quizHint')}</small>}<div className="group-choices">{artifact.choices?.map(choice => <button type="button" key={choice.id} data-testid={`group-choice-${artifact.id}-${choice.id}`} aria-pressed={artifact.myChoice === choice.id} disabled={busy || disabled} onClick={() => void choose(artifact, choice.id)}><span>{choice.label}</span><b>{choice.votes.length}</b>{artifact.myChoice === choice.id && <Check size={15} />}</button>)}</div></article>)}</div>
    {!artifacts.length && !creating && <p className="group-empty">{t('groupchat.work.empty')}</p>}
  </section>;
}
