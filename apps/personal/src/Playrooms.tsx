import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, Copy, Link, Loader2, ArrowRight, Users } from 'lucide-react';
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { api, key } from './api';
import { desktopBridge } from './native';
import { Modal } from './ConversationPanels';
import { compareDirectoryContacts, contactDisplayName } from './contact-directory.mjs';
import { isSharedAgentHarness } from '../server/local-harness.mjs';
import { PlayRoomView } from './PlayRoom';
import { usePendingAction } from './use-pending-action';
import { acceptPlaySnapshot, playCases, playError, type PlayRoom, type PlayTemplate, type PlayAction } from './play-types';
import type { Contact, Thread } from './types';
import './playrooms.css';

type RoomSummary = { id: string; template: PlayTemplate; title: string; closed: boolean; participantCount: number };
type Network = { state: string; url: string | null; error: string | null };
type Invitation = { roomId: string; url: string | null; localUrl: string };
function OpenRoomButton({ id, onOpen, children }: { id: string; onOpen: () => Promise<void>; children: ReactNode }) {
  const [pending, start] = usePendingAction();
  return <button type="button" data-testid={`play-open-${id}`} aria-busy={pending || undefined} aria-disabled={pending || undefined} onClick={() => start(onOpen)}>{children}</button>;
}
export function Playrooms({ contacts, owner, thread, onClose }: { contacts: Contact[]; owner: string; thread?: Thread | null; onClose: () => void }) {
  useI18n();
  const [template, setTemplate] = useState<PlayTemplate | null>(null), [room, setRoom] = useState<PlayRoom | null>(null), [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [title, setTitle] = useState(''), [brief, setBrief] = useState(''), [persona, setPersona] = useState(''), [hostName, setHostName] = useState(owner);
  const agents = contacts.filter(c => c.kind === 'agent' && c.binding?.type === 'local' && isSharedAgentHarness(c.binding.localAgentId));
  const agentOptions = [...agents].sort(compareDirectoryContacts);
  const [agentId, setAgentId] = useState(agents.find(c => thread?.memberIds?.includes(c.id))?.id || agents[0]?.id || ''), [network, setNetwork] = useState<Network>({ state: 'off', url: null, error: null });
  const [invitation, setInvitation] = useState<Invitation | null>(null), [copied, setCopied] = useState<'public' | 'local' | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const createId = useRef(key()), creating = useRef(false);
  const [backPending, startBack] = usePendingAction(), [stoppingNetwork, startStopNetwork] = usePendingAction(), [closingRoom, startCloseRoom] = usePendingAction();
  const roomId = room?.id;
  const loadList = () => api<{ rooms: RoomSummary[] }>('/playrooms').then(value => { setRooms(value.rooms); return true; }).catch(e => { setError(playError(e, t)); return false; });
  useEffect(() => { void loadList(); }, []);
  useEffect(() => {
    if (!roomId) return;
    let alive = true, running = false;
    const poll = async () => {
      if (running) return; running = true;
      try { const [current, state] = await Promise.all([api<PlayRoom>(`/playrooms/${roomId}`), api<Network>('/play-network')]); if (alive) { setRoom(previous => acceptPlaySnapshot(previous, current)); setNetwork(state); } }
      catch (e) { if (alive) setError(playError(e, t)); } finally { running = false; }
    };
    void poll(); const timer = setInterval(() => void poll(), 1800); return () => { alive = false; clearInterval(timer); };
  }, [roomId]);
  useEffect(() => {
    if (!roomId || room?.closed) return;
    let alive = true;
    void api<Invitation>(`/playrooms/${roomId}/invite`, {}).then(value => { if (alive) setInvitation(value); }).catch(e => { if (alive) setError(playError(e, t)); });
    return () => { alive = false; };
  }, [roomId, network.url, room?.closed]);
  const choose = (id: PlayTemplate) => { setTemplate(id); setTitle(t(playCases[id].ids.title)); setBrief(t(playCases[id].ids.brief)); setPersona(playCases[id].persona); setHostName(owner); setError(''); createId.current = key(); };
  const create = async () => {
    if (creating.current || !template) return; creating.current = true; setBusy(true); setError('');
    try { const created = await api<PlayRoom>('/playrooms', { clientId: createId.current, template, title, brief, persona, hostName, contactId: agentId }); setRoom(created); setInvitation(null); void loadList(); }
    catch (e) { setError(playError(e, t)); } finally { creating.current = false; setBusy(false); }
  };
  const act = async (body: PlayAction) => { const next = await api<PlayRoom>(`/playrooms/${roomId}/actions`, body); setRoom(previous => acceptPlaySnapshot(previous, next)); return next; };
  const openRoom = async (id: string) => {
    setError('');
    try { const value = await api<PlayRoom>(`/playrooms/${id}`); setInvitation(null); setRoom(value); }
    catch (e) { setError(playError(e, t)); }
  };
  const backToRooms = () => startBack(async () => {
    setError('');
    if (!await loadList()) return;
    setRoom(null); setTemplate(null); setInvitation(null);
  });
  const closeRoom = () => startCloseRoom(async () => {
    setError('');
    try { await act({ type: 'close', clientId: key() }); }
    catch (e) { setError(playError(e, t)); }
  });
  const remove = async (id: string) => {
    await act({ type: 'remove', participantId: id, clientId: key() });
    setCopied(null); setInvitation(await api<Invitation>(`/playrooms/${roomId}/invite`, {}));
  };
  const copy = async (local = false) => {
    setCopied(null); setError('');
    try {
      const url = invitation && invitation.roomId === roomId ? local ? invitation.localUrl : invitation.url : null;
      if (!url || !roomId) throw new Error(t('playrooms.error.inviteNotReady'));
      const desktop = desktopBridge();
      if (desktop?.copyPlayInvitation) await desktop.copyPlayInvitation({ roomId, local });
      else await navigator.clipboard.writeText(url);
      setCopied(local ? 'local' : 'public');
    }
    catch (e) { setError(playError(e, t)); }
  };
  const startNetwork = async () => { setError(''); try { setNetwork(await api<Network>('/play-network', { action: 'start' })); } catch (e) { setError(playError(e, t)); } };
  const stopNetwork = async () => { setError(''); try { setNetwork(await api<Network>('/play-network', { action: 'stop' })); setCopied(null); } catch (e) { setError(playError(e, t)); } };
  return <Modal title={t('playrooms.modal.title')} onClose={onClose} className="play-modal"><div className="play-shell">
    {room ? <>
      <div className="play-owner-bar"><button type="button" className="play-back" data-testid="play-back" aria-busy={backPending || undefined} aria-disabled={backPending || undefined} onClick={backToRooms}><ArrowLeft size={16} />{t('playrooms.action.allRooms')}</button><div>{!room.closed && <>{network.state === 'online' ? <button type="button" className="play-primary" data-testid="play-copy-invite" onClick={() => void copy()}>{copied === 'public' ? <Check size={16} /> : <Copy size={16} />}{copied === 'public' ? t('playrooms.action.inviteCopied') : t('playrooms.action.copyInvite')}</button> : <button type="button" className="play-primary" data-testid="play-network-start" disabled={network.state === 'starting'} onClick={() => void startNetwork()}>{network.state === 'starting' ? <Loader2 className="play-spin" size={16} /> : <Link size={16} />}{network.state === 'starting' ? t('playrooms.action.startingNetwork') : t('playrooms.action.startNetwork')}</button>}<button type="button" className="play-quiet" data-testid="play-copy-local" disabled={!invitation || invitation.roomId !== roomId} onClick={() => void copy(true)}>{copied === 'local' ? t('playrooms.action.localCopied') : t('playrooms.action.copyLocal')}</button></>}{network.state === 'online' && <button type="button" className="play-quiet" data-testid="play-network-stop" aria-busy={stoppingNetwork || undefined} aria-disabled={stoppingNetwork || undefined} onClick={() => startStopNetwork(stopNetwork)}>{t('playrooms.action.stopNetwork')}</button>}</div></div>
      {network.error && <p className="play-error" role="alert">{network.error}</p>}
      {!room.closed && <p className="play-owner-hint">{network.state === 'online' ? t('playrooms.hint.networkOnline') : t('playrooms.hint.networkOffline')}</p>}
      <PlayRoomView key={room.id} room={room} onAction={act} onRemove={remove} />
      {!room.closed && <footer className="play-owner-footer"><span>{t('playrooms.footer.note')}</span><button type="button" data-testid="play-close-room" aria-busy={closingRoom || undefined} aria-disabled={closingRoom || undefined} onClick={closeRoom}>{t('playrooms.action.closeRoom')}</button></footer>}
    </> : template ? <div className={`play-create play-${template}`}>
      <button type="button" className="play-back" data-testid="play-back" onClick={() => { setTemplate(null); setError(''); }}><ArrowLeft size={16} />{t('playrooms.action.otherTemplate')}</button>
      <header><span className="play-create-mark" aria-hidden="true">{playCases[template].mark}</span><div><p>{t(playCases[template].ids.tag)}</p><h2>{t('playrooms.create.heading')}</h2></div></header>
      <form onSubmit={e => { e.preventDefault(); void create(); }}><div className="play-form-pair"><label>{t('playrooms.form.title')}<input data-testid="play-title" value={title} maxLength={80} required onChange={e => { setTitle(e.target.value); createId.current = key(); }} /></label><label>{t('playrooms.form.hostName')}<input data-testid="play-host-name" value={hostName} maxLength={40} required onChange={e => { setHostName(e.target.value); createId.current = key(); }} /></label></div>
        <label>{t('playrooms.form.agent')}<select data-testid="play-agent" value={agentId} required onChange={e => { setAgentId(e.target.value); createId.current = key(); }}><option value="">{t('playrooms.form.agentPlaceholder')}</option>{agentOptions.map(c => <option key={c.id} value={c.id}>{contactDisplayName(c)}</option>)}</select><small>{t('playrooms.form.agentHint')}</small></label>
        <label>{t('playrooms.form.brief')}<textarea data-testid="play-brief" rows={4} maxLength={6000} value={brief} required onChange={e => { setBrief(e.target.value); createId.current = key(); }} /></label>
        {thread && <button type="button" className="play-context-import" onClick={() => { setBrief(`${thread.title}\n\n${thread.messages.slice(-8).map(m => m.text).join('\n\n')}`.slice(0, 6000)); createId.current = key(); }}>{t('playrooms.form.importThread')}</button>}
        <details className="play-persona"><summary>{t('playrooms.form.persona')}</summary><textarea data-testid="play-persona" aria-label={t('playrooms.form.personaLabel')} value={persona} rows={3} maxLength={1500} onChange={e => { setPersona(e.target.value); createId.current = key(); }} /></details>
        <div className="play-invitation-scope"><Users size={20} /><div><strong>{t('playrooms.scope.title')}</strong><p>{t('playrooms.scope.note')}</p></div></div>
        {!agents.length && <p className="play-notice">{t('playrooms.notice.noAgent')}</p>}
        <button type="submit" className="play-primary play-create-button" data-testid="play-create" disabled={busy || !agentId}>{busy ? <Loader2 size={18} className="play-spin" /> : <ArrowRight size={18} />}{busy ? t('playrooms.action.creating') : t('playrooms.action.create')}</button>
      </form>
    </div> : <div className="play-gallery" data-testid="play-gallery"><header className="play-gallery-heading"><span className="play-postmark" aria-hidden="true">✳</span><p>{t('playrooms.gallery.tagline')}</p><h1>{t('playrooms.gallery.titleLead')}<br />{t('playrooms.gallery.titleRest')}</h1><span>{t('playrooms.gallery.subtitle')}</span></header>
      <div className="play-case-list">{(Object.entries(playCases) as [PlayTemplate, typeof playCases[PlayTemplate]][]).map(([id, item]) => <button type="button" className={`play-case play-case-${id}`} key={id} data-testid={`play-case-${id}`} onClick={() => choose(id)}><div className="play-case-art" aria-hidden="true"><span>{item.mark}</span>{id === 'travel' ? <div className="play-route-dots"><i /><i /><i /></div> : id === 'project' ? <span className="play-paper-note">{t('playrooms.case.art.project')}</span> : <span className="play-speech">{t('playrooms.case.art.twin')}</span>}</div><div className="play-case-copy"><small>{t(item.ids.tag)}</small><h2>{t(item.ids.title)}</h2><p>{t(item.ids.subtitle)}</p><span>{t('playrooms.case.action')}<ArrowRight size={15} /></span></div></button>)}</div>
      {rooms.length > 0 && <section className="play-existing"><h3>{t('playrooms.existing.title')}</h3>{rooms.map(r => <OpenRoomButton key={r.id} id={r.id} onOpen={() => openRoom(r.id)}><span>{playCases[r.template].mark}</span><strong>{r.title}</strong><small>{r.closed ? t('playrooms.existing.closed') : t('playrooms.existing.participants', { count: r.participantCount })}</small></OpenRoomButton>)}</section>}
    </div>}{error && <p className="play-error" role="alert">{error}</p>}
  </div></Modal>;
}
