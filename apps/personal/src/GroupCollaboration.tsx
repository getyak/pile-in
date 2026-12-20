import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Link, Loader2, Users } from 'lucide-react';
import { api, key } from './api';
import { activeLocale, intlTag, t, type MessageId } from '@agentstudio/i18n';
import { useI18n } from './use-i18n';
import { usePendingAction, useRetryFocus } from './use-pending-action';
import { desktopBridge } from './native';
import { Modal } from './ConversationPanels';
import { GroupRoster } from './GroupRoster';
import { compareDirectoryContacts, contactDisplayName } from './contact-directory.mjs';
import { isSharedAgentHarness } from '../server/local-harness.mjs';
import { GroupArtifacts } from './GroupArtifacts';
import { friendKey, type DirectoryFriend } from './friend-directory';
import { groupInvitationUrl } from './GroupInvitationMessage';
import { type GroupArtifact, type GroupArtifactAction, type GroupRules, type GroupSnapshot } from './group-types';
import type { Contact, Thread } from './types';
import './groups.css';
/** The persona stays Chinese: it is the instruction an Agent receives, not interface copy. */
const recipes = {
  twin: { label: 'groupchat.recipe.twin.label', brief: 'groupchat.recipe.twin.brief', persona: '你是主人的 AI 数字分身。友善、好奇，明确自己是 AI。只使用本群明确公开的资料；不知道主人的事情就坦诚说不知道，不代表主人承诺。' },
  travel: { label: 'groupchat.recipe.travel.label', brief: 'groupchat.recipe.travel.brief', persona: '你是旅行搭子。先听每个人的偏好，帮大家整理路线、预算和分工；有分歧时提供可比较的选项。只做建议，预订和付款由真人决定。' },
  project: { label: 'groupchat.recipe.project.label', brief: 'groupchat.recipe.project.brief', persona: '你是共创搭子。把模糊点子变成小作品，邀请每个人贡献，记录决定与下一步。使用本群的作品工具，不声称完成尚未执行的操作。' },
} satisfies Record<string, { label: MessageId; brief: MessageId; persona: string }>;
export function GroupCollaboration({ thread, contacts, owner, recipients = [], onSendInvite, onClose, onChanged }: {
  thread: Thread; contacts: Contact[]; owner: string; recipients?: DirectoryFriend[];
  onSendInvite: (friend: DirectoryFriend, text: string, clientId: string) => Promise<void>;
  onClose: () => void; onChanged: () => void | Promise<void>;
}) {
  useI18n();
  const [tab, setTab] = useState(recipients.length ? 'invite' : 'people'), [snapshot, setSnapshot] = useState<GroupSnapshot | null>(null), [artifacts, setArtifacts] = useState<GroupArtifact[]>([]), [rules, setRules] = useState<GroupRules | null>(null);
  const [brief, setBrief] = useState(''), [personas, setPersonas] = useState<Record<string, string>>({}), [selected, setSelected] = useState<string[]>([]), [error, setError] = useState(''), [copied, setCopied] = useState(''), [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [network, setNetwork] = useState<{ state: string; url?: string | null; error?: string | null }>({ state: 'offline' }); const mounted = useRef(true), requestId = useRef(key());
  const localPreview = useRef<HTMLButtonElement>(null);
  const publishFocus = useRetryFocus(localPreview);
  const [sentInvites, setSentInvites] = useState<Record<string, string>>({});
  const pendingInvites = useRef(new Map<string, { text: string; clientId: string }>());
  const invitationKey = JSON.stringify([snapshot?.id, snapshot?.share?.invitationVersion, network.url]);
  const recipientName = (friend: DirectoryFriend) => recipients.some(other => other !== friend && other.name === friend.name)
    ? `${friend.name} (${friend.id})` : friend.name;
  const agents = contacts.filter(c => thread.memberIds?.includes(c.id) && c.kind === 'agent' && c.binding?.type === 'local' && isSharedAgentHarness(c.binding.localAgentId));
  const agentOptions = [...agents].sort(compareDirectoryContacts);
  const [busy, runPending] = usePendingAction();
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (busy) return;
    // A snapshot started before a write must not replace the resulting controls.
    let current = true, polling = false;
    const load = async () => {
      if (polling) return;
      polling = true;
      try {
        const [info, works, rule, net] = await Promise.all([
          api<GroupSnapshot>(`/chats/${thread.id}/sharing`), api<{ artifacts: GroupArtifact[] }>(`/chats/${thread.id}/artifacts`),
          api<GroupRules>('/group-rules'), api<typeof network>('/play-network'),
        ]);
        if (!current) return;
        setSnapshot(info);
        setArtifacts(works.artifacts);
        setRules(previous => previous || rule);
        setNetwork(net);
      } catch (e) {
        if (current) setError(e instanceof Error ? e.message : t('groupchat.error.offline'));
      } finally { polling = false; }
    };
    void load();
    const timer = setInterval(() => void load(), 2000);
    return () => { current = false; clearInterval(timer); };
  }, [thread.id, busy]);
  const saveRules = async (submitted: GroupRules) => {
    const saved = await api<GroupRules>('/group-rules', submitted);
    // A user can continue editing while saving. Keep those changes and use
    // the server's new version for their next explicit save.
    setRules(latest => !latest || latest === submitted ? saved : { ...latest, version: saved.version });
  };
  const act = (effect: () => Promise<unknown>) => runPending(async () => { setError(''); try { await effect(); await onChanged(); } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : t('groupchat.error.notCompleted')); } });
  const change = async (action: string, body: object = {}) => { const result = await api<GroupSnapshot>(`/chats/${thread.id}/sharing`, { action, clientId: requestId.current, ...body }); requestId.current = key(); setSnapshot(result); return result; };
  const chooseRecipe = (recipe: keyof typeof recipes) => { setBrief(t(recipes[recipe].brief)); setPersonas(Object.fromEntries(agents.map(c => [c.id, recipes[recipe].persona]))); setSelected(agents.map(c => c.id)); requestId.current = key(); };
  const artifactAction = async (body: GroupArtifactAction) => { const result = await api<GroupArtifact>(`/chats/${thread.id}/artifacts`, body); const works = await api<{ artifacts: GroupArtifact[] }>(`/chats/${thread.id}/artifacts`); setArtifacts(works.artifacts); void onChanged(); return result; };
  const copy = async (local = false) => { if (!snapshot?.id) return; const desktop = desktopBridge(); if (desktop?.copyPlayInvitation) await desktop.copyPlayInvitation({ roomId: snapshot.id, local }); else { const invite = await api<{ localUrl: string; url: string | null }>(`/playrooms/${snapshot.id}/invite`, {}); if (!local && !invite.url) throw new Error(t('groupchat.error.enableWebFirst')); await navigator.clipboard.writeText(local ? invite.localUrl : invite.url!); } setCopied(local ? 'local' : 'public'); };
  const sendFriendInvite = async (friend: DirectoryFriend) => {
    const id = friendKey(friend);
    if (!snapshot?.id || sentInvites[id] === invitationKey) return;
    const invitation = await api<{ url: string | null; invitationVersion?: number }>(`/playrooms/${snapshot.id}/invite`, {});
    const url = invitation.url && groupInvitationUrl(invitation.url, snapshot.id);
    if (!url) throw new Error(t('groupchat.error.webInviteUnavailable'));
    const text = `${t('groupchat.invitation.body', { title: thread.title })}\n${url.href}`;
    if (invitation.invitationVersion !== snapshot.share?.invitationVersion || url.origin !== network.url) {
      throw new Error(t('groupchat.error.webInviteUnavailable'));
    }
    const previous = pendingInvites.current.get(id);
    const pending = previous?.text === text ? previous : { text, clientId: key() };
    pendingInvites.current.set(id, pending);
    await onSendInvite(friend, text, pending.clientId);
    setSentInvites(current => ({ ...current, [id]: invitationKey }));
  };
  return <Modal title={thread.title} onClose={onClose} className="group-modal"><div className="group-collaboration" data-testid="group-collaboration"><nav className="group-tabs" aria-label={t('groupchat.tabs.ariaLabel')}>{([['people', 'groupchat.tab.people'], ['artifacts', 'groupchat.tab.artifacts'], ['invite', 'groupchat.tab.invite'], ['rules', 'groupchat.tab.rules']] as const).map(([id, label]) => <button type="button" key={id} data-testid={`group-tab-${id}`} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{t(label)}</button>)}</nav>
    {error && <p className="group-error" role="alert" data-testid="group-collab-error">{error}</p>}
    <div className={tab === 'people' ? '' : 'group-hidden'}><div className="group-section-heading"><div><h3>{t('groupchat.people.heading')}</h3><p>{t('groupchat.people.hint')}</p></div><Users size={24} /></div>{snapshot && <GroupRoster roster={snapshot.roster} pending={busy} onRemove={id => void act(() => change('remove', { participantId: id }))} />}{snapshot?.uncertainRuns?.map(run => <div className="group-error" key={run.id}><p>{t('groupchat.people.uncertainRun')}</p><label className="group-check"><input type="checkbox" checked={confirmed[run.id] || false} onChange={e => setConfirmed(p => ({ ...p, [run.id]: e.target.checked }))} />{t('groupchat.people.confirmedStopped')}</label><button type="button" disabled={!confirmed[run.id]} aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={() => void act(() => change('acknowledge-run', { runId: run.id, confirmedStopped: true }))}>{t('groupchat.people.acknowledgeRun')}</button></div>)}{snapshot?.migrationWarnings?.map(warning => <details className="group-error" key={warning.id}><summary>{t('groupchat.people.migrationWarning')}</summary><p>{t('groupchat.people.migrationWarningHint')}</p><textarea readOnly value={warning.text} aria-label={t('groupchat.people.migrationWarningLabel')} /></details>)}{snapshot?.legacyJobs?.map(job => <div className="group-error" key={job.id}><p>{t('groupchat.people.legacyJob')}</p><label className="group-check"><input type="checkbox" checked={confirmed[job.id] || false} onChange={e => setConfirmed(p => ({ ...p, [job.id]: e.target.checked }))} />{t('groupchat.people.confirmedStopped')}</label><button type="button" disabled={!confirmed[job.id]} aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={() => void act(async () => { await api(`/playrooms/${job.roomId}/actions`, { type: 'acknowledge', jobId: job.id, confirmedStopped: true, clientId: key() }); setSnapshot(await api(`/chats/${thread.id}/sharing`)); })}>{t('groupchat.people.acknowledgeLegacy')}</button></div>)}<p className="group-hint">{t('groupchat.people.presenceHint')}</p></div>
    <div className={tab === 'artifacts' ? '' : 'group-hidden'}><GroupArtifacts artifacts={artifacts} onAction={artifactAction} disabled={busy} /></div>
    {tab === 'invite' && <section className="group-invite"><div className="group-section-heading"><div><h3>{t(snapshot?.share?.state === 'published' ? 'groupchat.invite.headingShared' : 'groupchat.invite.headingDraft')}</h3><p>{t('groupchat.invite.headingHint')}</p></div><Link size={24} /></div>
      {recipients.length > 0 && <p className="group-hint" data-testid="group-invite-recipient">{t('groupchat.invite.recipientHint', { name: recipients.map(recipientName).join(", ") })}</p>}
      {!snapshot?.share ? <><div className="group-recipes">{Object.entries(recipes).map(([id, recipe]) => <button type="button" key={id} data-testid={`group-recipe-${id}`} onClick={() => chooseRecipe(id as keyof typeof recipes)}>{t(recipe.label)}</button>)}</div><label>{t('groupchat.brief.label')}<textarea data-testid="group-brief" value={brief} onChange={e => { setBrief(e.target.value); requestId.current = key(); }} maxLength={6000} placeholder={t('groupchat.brief.placeholder')} /></label><fieldset><legend>{t('groupchat.agents.legend')}</legend>{agentOptions.map(agent => <div className="group-persona" key={agent.id}><label><input type="checkbox" checked={selected.includes(agent.id)} onChange={e => { setSelected(previous => e.target.checked ? [...previous, agent.id] : previous.filter(id => id !== agent.id)); requestId.current = key(); }} />{contactDisplayName(agent)}</label>{selected.includes(agent.id) && <textarea aria-label={t('groupchat.agents.personaLabel', { name: contactDisplayName(agent) })} value={personas[agent.id] || ''} onChange={e => { setPersonas(p => ({ ...p, [agent.id]: e.target.value })); requestId.current = key(); }} maxLength={1500} placeholder={t('groupchat.agents.personaPlaceholder')} />}</div>)}</fieldset>{!selected.length && <p className="group-hint">{t('groupchat.agents.hint')}</p>}<button type="button" className="im-primary" data-testid="group-prepare" disabled={!snapshot || !brief.trim() || selected.some(id => !personas[id]?.trim())} aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={() => void act(() => change('prepare', { brief, hostName: owner, ...(recipients.length > 5 && { maxGuests: recipients.length }), agents: selected.map(contactId => ({ contactId, persona: personas[contactId] })) }))}>{t('groupchat.action.prepare')}</button></> : <><div className="group-invite-ticket"><small>{t(snapshot.share.state === 'draft' ? 'groupchat.share.draftNote' : 'groupchat.share.publishedNote')}</small><h4>{thread.title}</h4><p>{snapshot.brief}</p>{snapshot.share.agents.map(agent => <details key={agent.contactId}><summary>{t('groupchat.agents.personaLabel', { name: contacts.find(c => c.id === agent.contactId)?.name ?? '' })}</summary><p>{agent.persona}</p></details>)}<footer>{t('groupchat.share.maxGuests', { count: snapshot.share.maxGuests })}{snapshot.share.agents.length > 0 && t('groupchat.share.maxTurns', { count: snapshot.share.maxTurns })}<br />{t('groupchat.share.expires', { date: new Date(snapshot.expiresAt).toLocaleString(intlTag(activeLocale())) })}</footer></div><p className="group-hint">{t('groupchat.share.scopeNote')}</p>
      {snapshot.share.state === 'draft' ? <button type="button" ref={publishFocus} data-testid="group-publish" className="im-primary" aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={() => void act(() => change('publish', { shareId: snapshot.share!.id, version: snapshot.share!.version }))}><Check size={16} />{t('groupchat.action.publish')}</button> : <div className="group-invite-actions">{network.state !== 'online' && <button type="button" className="im-primary" disabled={network.state === 'starting'} aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={() => void act(async () => setNetwork(await api('/play-network', { action: 'start' })))}>{network.state === 'starting' ? <Loader2 size={16} /> : <Link size={16} />}{t('playrooms.action.startNetwork')}</button>}{recipients.map(friend => sentInvites[friendKey(friend)] === invitationKey
        ? <p key={friendKey(friend)} role="status" data-testid="group-invite-delivered">{t('groupchat.invite.delivered', { name: recipientName(friend) })}</p>
        : <button key={friendKey(friend)} type="button" className="im-primary" data-testid="group-send-friend-invite"
          disabled={network.state !== 'online'} aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={() => void act(() => sendFriendInvite(friend))}>{t('groupchat.action.sendFriendInvite', { name: recipientName(friend) })}</button>)}
      <button type="button" data-testid="group-copy-invite" disabled={network.state !== 'online'} aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={() => void act(() => copy())}><Copy size={16} />{copied === 'public' ? t('playrooms.action.inviteCopied') : t('groupchat.action.copyInvite')}</button><button type="button" ref={localPreview} data-testid="group-copy-local" aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={() => void act(() => copy(true))}>{copied === 'local' ? t('groupchat.invite.localCopied') : t('groupchat.action.copyLocal')}</button></div>}
      {network.error && <p className="group-error">{network.error}</p>}<button type="button" className="group-danger" aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={() => void act(() => change('close'))}>{t('groupchat.action.closeInvite')}</button></>}
    </section>}
    {tab === 'rules' && rules && <section className="group-rules"><h3>{t('groupchat.rules.heading')}</h3><p>{t('groupchat.rules.hint')}</p><label className="group-check"><input type="checkbox" data-testid="group-rules-create" checked={rules.createGroups} onChange={e => setRules({ ...rules, createGroups: e.target.checked })} />{t('groupchat.rules.allowCreate')}</label><label>{t('groupchat.rules.externalInvitesLabel')}<select value={rules.externalInvites} onChange={e => setRules({ ...rules, externalInvites: e.target.value as GroupRules['externalInvites'] })}><option value="review">{t('groupchat.rules.externalInvitesReview')}</option><option value="disabled">{t('groupchat.rules.externalInvitesDisabled')}</option></select></label><p className="group-hint">{t('groupchat.rules.scopeHint')}</p><button type="button" className="im-primary" data-testid="group-rules-save" aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={() => void act(() => saveRules(rules))}>{t('groupchat.action.saveRules')}</button></section>}
  </div></Modal>;
}
