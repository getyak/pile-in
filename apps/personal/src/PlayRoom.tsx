import { useEffect, useRef, useState } from 'react';
import { Check, Download, Loader2, Send, Sparkles, Users } from 'lucide-react';
import { activeLocale, dateTimeFormat, t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { RichText } from './Markdown';
import { playCases, playError, type PlayAction, type PlayRoom } from './play-types';
import { usePendingAction } from './use-pending-action';

function ParticipantRemoveButton({ id, label, remove }: { id: string; label: string; remove: () => Promise<void> }) {
  const [pending, start] = usePendingAction();
  return <button type="button" data-testid={`play-remove-${id}`} aria-label={label} aria-busy={pending || undefined} aria-disabled={pending || undefined} onClick={() => start(remove)}>×</button>;
}

function ReconcileButton({ jobId, confirmText, label, act }: { jobId: string; confirmText: string; label: string; act: (body: PlayAction) => Promise<PlayRoom> }) {
  const [pending, start] = usePendingAction();
  return <button type="button" data-testid={`play-reconcile-${jobId}`} aria-busy={pending || undefined} aria-disabled={pending || undefined} onClick={() => { if (pending || !window.confirm(confirmText)) return; start(async () => { await act({ type: 'acknowledge', jobId, confirmedStopped: true }); }); }}>{label}</button>;
}

export function PlayRoomView({ room, onAction, onRemove, offline = false }: { room: PlayRoom; onAction: (body: PlayAction) => Promise<PlayRoom>; onRemove?: (id: string) => Promise<void>; offline?: boolean }) {
  useI18n();
  const [tab, setTab] = useState('chat'), [message, setMessage] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState('');
  const [notes, setNotes] = useState(room.board.notes), [baseVersion, setBaseVersion] = useState(room.board.notesVersion), [dirty, setDirty] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [taskEdits, setTaskEdits] = useState<Record<string, boolean>>({});
  const latestNotes = useRef(notes); latestNotes.current = notes;
  const latestMessage = useRef(message); latestMessage.current = message;
  const pending = useRef(new Map<string, { fingerprint: string; id: string }>()), sending = useRef(false), end = useRef<HTMLDivElement>(null);
  const theme = playCases[room.template];
  const unavailable = room.closed || offline;
  const working = room.jobs.filter(j => ['queued', 'running'].includes(j.status));
  const ownPending = working.some(j => j.actorId === room.me?.id);
  const expiresFormat = dateTimeFormat(activeLocale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const timeFormat = dateTimeFormat(activeLocale(), { hour: '2-digit', minute: '2-digit' });
  useEffect(() => { if (!dirty) { setNotes(room.board.notes); setBaseVersion(room.board.notesVersion); } }, [room.board.notes, room.board.notesVersion, dirty]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' }); }, [room.messages.length]);
  const act = async (body: PlayAction) => {
    const fingerprint = JSON.stringify(body), prior = pending.current.get(body.type);
    const request = prior?.fingerprint === fingerprint ? prior : { fingerprint, id: crypto.randomUUID() };
    pending.current.set(body.type, request); setBusy(body.type); setError('');
    try { const next = await onAction({ ...body, clientId: request.id }); pending.current.delete(body.type); return next; }
    catch (e) { setError(playError(e, t)); throw e; }
    finally { setBusy(''); }
  };
  const send = async () => {
    if (!message.trim() || sending.current || ownPending) return;
    sending.current = true;
    const submitted = message;
    try { await act({ type: 'message', text: submitted }); if (latestMessage.current === submitted) setMessage(''); } catch {} finally { sending.current = false; }
  };
  const save = async () => {
    const submitted = notes;
    try { const next = await act({ type: 'notes', text: submitted, version: baseVersion }); setBaseVersion(next.board.notesVersion); if (latestNotes.current === submitted) setDirty(false); setConflict(false); }
    catch { setConflict(true); }
  };
  const setTask = async (taskId: string, done: boolean) => {
    setTaskEdits(current => ({ ...current, [taskId]: done }));
    try { await act({ type: 'task', taskId, done }); } catch {} finally { setTaskEdits(current => { const next = { ...current }; delete next[taskId]; return next; }); }
  };
  const download = () => {
    const text = `# ${room.title}\n\n${room.brief}\n\n## ${t('playrooms.room.notes.title')}\n\n${room.board.notes}\n\n## ${t('playrooms.room.export.tasks')}\n\n${room.board.tasks.map(task => `- [${task.done ? 'x' : ' '}] ${task.label}`).join('\n')}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = t('playrooms.room.export.filename'); link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <div className={`play-room play-${room.template}`} data-testid="play-room">
    <header className="play-room-heading"><div className="play-room-mark" aria-hidden="true">{theme.mark}</div><div><h2>{room.title}</h2><p><Sparkles size={13} />{room.agentName} · AI {room.template === 'twin' ? t('playrooms.room.role.twin') : t('playrooms.room.role.partner')}</p></div><span className="play-room-life">{room.closed ? t('playrooms.room.life.closed') : t('playrooms.room.life.expires', { date: expiresFormat.format(new Date(room.expiresAt)) })}</span></header>
    <div className="play-people"><Users size={15} /><span>{t('playrooms.room.people.count', { count: room.participants.length })}</span><div>{room.participants.map((p, i) => <span className="play-person" key={p.id} title={`${p.name}${p.isOwner ? t('playrooms.room.person.ownerMark') : ''}`} style={{ '--person-color': ['#bee6d2', '#f8db65', '#ffb6a3', '#c6d5ff'][i % 4] } as React.CSSProperties}>{p.name.slice(0, 1)}<span>{p.name}{p.isOwner ? t('playrooms.room.person.ownerTag') : p.id === room.me?.id ? t('playrooms.room.person.youTag') : ''}</span>{onRemove && !p.isOwner && <ParticipantRemoveButton id={p.id} label={t('playrooms.room.person.remove', { name: p.name })} remove={() => { setError(''); return onRemove(p.id).catch(e => setError(playError(e, t))); }} />}</span>)}</div></div>
    {room.closed && <p className="play-notice">{t('playrooms.room.notice.closed')}</p>}
    <div className="play-mobile-tabs"><button type="button" data-testid="play-tab-chat" aria-pressed={tab === 'chat'} onClick={() => setTab('chat')}>{t('playrooms.room.tab.chat')}</button><button type="button" data-testid="play-tab-plan" aria-pressed={tab === 'plan'} onClick={() => setTab('plan')}>{room.template === 'travel' ? t('playrooms.room.tab.travel') : t('playrooms.room.tab.write')}</button></div>
    <div className={`play-room-columns play-show-${tab}`}>
      <section className="play-chat" aria-label={t('playrooms.room.chat.label')}><div className="play-message-list" data-testid="play-messages">
        <div className="play-start-note"><span>{t('playrooms.room.start.background')}</span><p>{room.brief}</p></div>
        {!room.messages.length && <div className="play-first-word"><span aria-hidden="true">✳</span><h3>{room.template === 'twin' ? t('playrooms.room.first.twinTitle') : t('playrooms.room.first.title')}</h3><p>{t('playrooms.room.first.hint')}</p><button type="button" onClick={() => setMessage(t(theme.ids.prompt))}>{t(theme.ids.prompt)}</button></div>}
        {room.messages.map(m => <article key={m.id} className={`play-message ${m.role === 'assistant' ? 'from-agent' : m.actorId === 'self' ? 'from-me' : ''}`}><div className="play-message-meta"><strong>{m.name}</strong><span data-testid={`play-message-role-${m.role === 'assistant' ? 'agent' : m.actorId === 'self' ? 'owner' : 'guest'}`}>{m.role === 'assistant' ? 'AI' : m.actorId === 'self' ? t('timeline.sender.owner') : t('playrooms.room.role.guest')}</span><time>{timeFormat.format(new Date(m.createdAt))}</time></div><div className="play-message-body"><RichText text={m.text} /></div></article>)}
        {working.length > 0 && <div className="play-working" role="status"><Loader2 size={15} className="play-spin" />{room.agentName}{working.some(j => j.status === 'running') ? t('timeline.run.preparingReply') : t('playrooms.room.working.queued')}<span>{t('playrooms.room.working.turns', { count: room.remainingTurns })}</span></div>}
        {[...room.jobs.filter(j => j.status === 'unknown'), ...room.jobs.filter(j => j.status === 'failed').slice(0, 1)].map(j => <p className="play-notice" key={j.id}>{j.error || t('playrooms.room.error.needsCheck')}{room.me?.isOwner && j.status === 'unknown' && <ReconcileButton jobId={j.id} confirmText={t('playrooms.room.confirm.acknowledge')} label={t('playrooms.room.action.acknowledge')} act={act} />}</p>)}
        <div ref={end} />
      </div><form className="play-composer" onSubmit={e => { e.preventDefault(); void send(); }}><textarea data-testid="play-message" aria-label={t('playrooms.room.composer.label')} value={message} maxLength={4000} placeholder={room.template === 'twin' ? t('playrooms.room.composer.placeholderTwin') : t('playrooms.room.composer.placeholderOther')} disabled={unavailable} onChange={e => setMessage(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} /><button data-testid="play-send" type="submit" aria-label={t('message.send.label')} disabled={!message.trim() || busy === 'message' || ownPending || unavailable || room.remainingTurns === 0}>{busy === 'message' ? <Loader2 size={20} className="play-spin" /> : <Send size={19} />}</button><small>{t('playrooms.room.composer.hint')}</small></form></section>
      <aside className="play-plan" aria-label={t('playrooms.room.plan.label')}><div className="play-plan-title"><h3>{room.template === 'travel' ? t('playrooms.room.plan.title.travel') : room.template === 'project' ? t('playrooms.room.plan.title.project') : t('playrooms.room.plan.title.other')}</h3><span>{theme.mark}</span></div>
        {room.board.choices.length > 0 && <section className="play-voting"><h4>{t('playrooms.room.voting.title')}</h4>{room.board.choices.map((c, i) => <button type="button" key={c.id} data-testid={`play-vote-${c.id}`} disabled={room.closed || busy === 'vote'} className={c.votes.includes(room.me?.id || '') ? 'chosen' : ''} onClick={() => void act({ type: 'vote', choiceId: c.id }).catch(() => {})}><span aria-hidden="true">{['⛰️', '🌊', '🏙️'][i]}</span><strong>{c.label}</strong><b data-testid={`play-votes-${c.id}`}>{c.votes.length}</b>{c.votes.includes(room.me?.id || '') && <Check size={15} />}</button>)}</section>}
        <section className="play-checklist"><h4>{t('playrooms.room.checklist.title')} <span>{room.board.tasks.filter(task => task.done).length}/{room.board.tasks.length}</span></h4>{room.board.tasks.map(task => <label key={task.id}><input type="checkbox" data-testid={`play-task-${task.id}`} checked={taskEdits[task.id] ?? task.done} disabled={room.closed || busy === 'task'} onChange={e => void setTask(task.id, e.target.checked)} /><span>{task.label}</span></label>)}</section>
        <section className="play-notebook"><header><h4>{t('playrooms.room.notes.title')}</h4><button type="button" data-testid="play-export" title={t('playrooms.room.notes.downloadTitle')} aria-label={t('playrooms.room.notes.downloadLabel')} onClick={download}><Download size={16} /></button></header><textarea data-testid="play-notes" aria-label={t('playrooms.room.notes.title')} maxLength={12000} value={notes} disabled={unavailable} placeholder={room.template === 'project' ? t('playrooms.room.notes.placeholderProject') : t('playrooms.room.notes.placeholderOther')} onChange={e => { setNotes(e.target.value); setDirty(true); }} />
          <footer><small>{dirty ? t('playrooms.room.notes.dirty') : t('playrooms.room.notes.saved', { version: room.board.notesVersion })}</small><button type="button" data-testid="play-save-notes" disabled={!dirty || busy === 'notes' || unavailable} onClick={() => void save()}>{busy === 'notes' ? t('playrooms.room.notes.saving') : t('playrooms.room.notes.keep')}</button></footer>
          {conflict && <div data-testid="play-notes-conflict" className="play-notice">{t('playrooms.room.notes.conflict')}<button type="button" data-testid="play-load-latest" onClick={() => { setNotes(room.board.notes); setBaseVersion(room.board.notesVersion); setDirty(false); setConflict(false); }}>{t('playrooms.room.notes.loadLatest')}</button></div>}
        </section>
      </aside>
    </div>{error && <p className="play-error" role="alert">{error}</p>}
  </div>;
}
