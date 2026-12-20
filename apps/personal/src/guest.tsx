import pileInMark from "@agentstudio/brand/assets/pile-in-favicon.png";
import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Loader2, Sparkles } from 'lucide-react';
import { activeLocale, dateTimeFormat, t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { GroupGuestConversation } from './GroupGuestConversation';
import type { GroupSnapshot } from './group-types';
import { GroupRequestError as GuestRequestError } from './group-errors';
import './styles.css';
import './messenger.css';
import './groups.css';
import { playCases, playError, type PlayPreview } from './play-types';
import './playrooms.css';

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/g-api${path}`, { method: body ? 'POST' : 'GET', headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000), credentials: 'same-origin' });
  const result = await response.json(); if (!response.ok) throw new GuestRequestError(result.error?.message || t('playrooms.error.roomUnavailable'), response.status, result.error?.code); return result;
}
function GuestApp() {
  const { locale } = useI18n();
  useEffect(() => { document.title = t('playrooms.page.title'); }, [locale]);
  const [invite] = useState(() => location.hash.slice(1));
  const [preview, setPreview] = useState<PlayPreview | null>(null), [room, setRoom] = useState<GroupSnapshot | null>(null), [nickname, setNickname] = useState('');
  const [error, setError] = useState(''), [joining, setJoining] = useState(false), [loading, setLoading] = useState(true), [disconnected, setDisconnected] = useState(false);
  const joinId = useRef(crypto.randomUUID()), inFlight = useRef(false);
  const roomId = location.pathname.match(/^\/g\/(pr_[A-Za-z0-9_-]+)$/)?.[1];
  const expiresFormat = dateTimeFormat(activeLocale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  useEffect(() => {
    let alive = true;
    const start = (async () => {
      if (roomId) {
        try { const current = await request<GroupSnapshot>(`/${roomId}`); if (alive) { history.replaceState(null, '', `/g/${current.id}`); setRoom(current); } return; }
        catch (e) { if (!invite || !(e instanceof GuestRequestError) || e.status !== 401) throw e; }
      }
      if (!invite) throw new Error(t('playrooms.error.inviteRequired'));
      const value = await request<PlayPreview>('/preview', { invite }); if (alive) setPreview(value);
    })();
    void start.catch(e => { if (alive) setError(playError(e, t)); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [invite, roomId]);
  useEffect(() => {
    if (!room?.id) return;
    let alive = true, polling = false, terminal = false;
    const poll = async () => { if (polling || terminal) return; polling = true; try { const current = await request<GroupSnapshot>(`/${room.id}`); if (alive) { setRoom(previous => previous && (previous.version > current.version || previous.version === current.version && previous.thread.updatedAt > current.thread.updatedAt) ? previous : current); setDisconnected(false); } } catch (e) { if (alive) { terminal = e instanceof GuestRequestError && [401, 410].includes(e.status); setDisconnected(true); setError(playError(e, t)); } } finally { polling = false; } };
    const timer = setInterval(() => void poll(), 1800); return () => { alive = false; clearInterval(timer); };
  }, [room?.id]);
  const join = async () => {
    if (!nickname.trim() || inFlight.current) return; inFlight.current = true; setJoining(true); setError('');
    try { const current = await request<GroupSnapshot>('/join', { invite, nickname, clientId: joinId.current }); history.replaceState(null, '', `/g/${current.id}`); setRoom(current); }
    catch (e) { setError(playError(e, t)); } finally { setJoining(false); inFlight.current = false; }
  };
  const action = async (body: Record<string, unknown>) => { const current = await request<GroupSnapshot>(`/${room?.id}/actions`, body); setRoom(previous => previous && (previous.version > current.version || previous.version === current.version && previous.thread.updatedAt > current.thread.updatedAt) ? previous : current); return current; };
  const theme = preview && playCases[preview.template];
  return <main className="play-guest-root"><a className="play-brand" href="https://github.com/getyak/pile-in" target="_blank" rel="noreferrer"><img src={pileInMark} width={23} height={23} alt="" />Pile In<span>{t('playrooms.brand.tagline')}</span></a>
    {loading ? <div className="play-loading" role="status"><Loader2 className="play-spin" /><p>{t('playrooms.loading')}</p></div> : room ? <><GroupGuestConversation key={`${room.id}:${room.me.id}`} room={room} offline={disconnected} onAction={action} />{disconnected && <p data-testid="play-connection-state" className="play-error" role="status">{error}</p>}</> : preview && theme ? <section className={`play-invitation play-${preview.template}`} data-testid="play-invitation"><div className="play-invitation-art"><span>{theme.mark}</span><p>{t('playrooms.invitation.host', { name: preview.hostName })}</p><div className="play-invite-seal">{t('playrooms.invitation.seal')}</div></div><div className="play-invitation-copy"><small>{t(theme.ids.tag)}</small><h1>{preview.title}</h1><p className="play-invite-background">{preview.brief}</p><div className="play-invite-facts">{preview.agentName && <span><Sparkles size={15} />{t('playrooms.invitation.agent', { name: preview.agentName })}</span>}<span>{t('playrooms.invitation.expires', { date: expiresFormat.format(new Date(preview.expiresAt)) })}</span></div><form onSubmit={e => { e.preventDefault(); void join(); }}><label>{t('playrooms.form.nickname')}<input autoComplete="nickname" data-testid="play-nickname" value={nickname} maxLength={32} placeholder={t('playrooms.form.nicknamePlaceholder')} required onChange={e => { setNickname(e.target.value); joinId.current = crypto.randomUUID(); }} /></label><button type="submit" className="play-primary" data-testid="play-join" disabled={!nickname.trim() || joining}>{joining ? <Loader2 size={18} className="play-spin" /> : <Sparkles size={18} />}{joining ? t('playrooms.action.joining') : t('playrooms.action.join')}</button></form><p className="play-join-scope">{t('playrooms.invitation.scopeNote')}</p></div></section> : <section className="play-empty-invitation"><span>✳</span><h1>{t('playrooms.empty.title')}</h1><p>{error}</p><button type="button" className="play-primary" onClick={() => location.reload()}>{t('playrooms.action.retry')}</button></section>}
    {error && !room && preview && <p className="play-error" role="alert">{error}</p>}<footer className="play-guest-footer">{t('playrooms.footer.guestNote')}</footer>
  </main>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><GuestApp /></StrictMode>);
