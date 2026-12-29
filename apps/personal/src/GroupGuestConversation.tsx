import "./group-conversation.css";
import { closeRosterOnEscape, useInboxMenu } from "./inbox-menu";
import { ConversationIdentity } from "./MessengerIdentity";
import { ThreadHistory } from "./ChatHistory";
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Ellipsis, MessageCircle, Shapes } from 'lucide-react';
import { ReplyPreview } from './MessageReply';
import { ChatComposer } from './ChatComposer';
import { ChatBubble, ChatSendButton } from './ChatMessage';
import { ComposerEmojiButton, submitComposerOnEnter } from './ComposerEmojiButton';
import { composerPasteNotice } from './composer-emoji';
import { useComposerPaste } from './composer-paste';
import { controlCharactersNotice, hasControlCharacters, stripControlCharacters } from './composer-text';
import { Avatar, groupAvatarMembers } from './ContactAvatar';
import { ChatPins, threadPinEntries } from './ChatPins';
import { ConversationTimeline } from './ConversationTimeline';
import { newestTimelineSequence } from './conversation-rows';
import { GroupArtifacts } from './GroupArtifacts';
import { GroupRoster } from './GroupRoster';
import type { GroupArtifact, GroupArtifactAction, GroupSnapshot } from './group-types';
import type { Message } from './types';
import { definiteGroupRejection } from './group-errors';
import { restoreGroupDraft, type GroupEnvelope } from './group-draft';
import { t } from '@agentstudio/i18n';
import { useI18n } from './use-i18n';
export function GroupGuestConversation({ room, offline, onAction }: { room: GroupSnapshot; offline: boolean; onAction: (body: Record<string, unknown>) => Promise<GroupSnapshot> }) {
  useI18n();
  const rosterButton = useRef<HTMLElement>(null);
  const onToggleRoster = useInboxMenu();
  const storageKey = `agentroom.group-draft.${room.id}.${room.me.id}`;
  const [restored] = useState(() => { try { return restoreGroupDraft(localStorage.getItem(storageKey), room.me.id); } catch { return restoreGroupDraft(null); } });
  const [tab, setTab] = useState('chat'), [draft, setDraft] = useState(restored.text), [reply, setReply] = useState<Message | null>(() => room.thread.messages.find(m => m.id === restored.replyTo) || null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [limit, setLimit] = useState(80), [pendingState, setPendingState] = useState(restored.pending);
  const pendingPosition = useRef(restored.pendingPosition);
  const followBottom = useRef(true);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const paste = useComposerPaste(composerInput, draft, setDraft);
  const controlDraft = hasControlCharacters(draft);
  const [pinJump, setPinJump] = useState<{ id: string; threadId: string; timeline: HTMLElement }>();
  const current = useRef(draft); current.current = draft;
  const currentReply = useRef(reply); currentReply.current = reply; const timeline = useRef<HTMLDivElement>(null), sending = useRef(false), pending = useRef<GroupEnvelope | null>(restored.pending);
  const persist = (text: string, envelope: GroupEnvelope | null, replyTo = currentReply.current?.id) => localStorage.setItem(storageKey, JSON.stringify({ version: 1, actorId: room.me.id, text, pending: envelope, ...(envelope && pendingPosition.current ? { pendingPosition: pendingPosition.current } : {}), ...(replyTo ? { replyTo } : {}) }));
  useEffect(() => { try { persist(draft, pending.current); } catch { /* The send path checks persistence before dispatch. */ } }, [draft, reply?.id, room.id]);
  useLayoutEffect(() => { const node = timeline.current; if (node && followBottom.current) node.scrollTop = node.scrollHeight; }, [room.thread.messages.length, pendingState?.clientId]);
  const submit = async (envelope: GroupEnvelope) => {
    if (sending.current || offline || pending.current !== envelope) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      await onAction({ type: 'message', ...envelope });
      pending.current = null;
      setPendingState(null);
      try { persist(current.current, null); } catch { /* A recovered send still uses its original ID. */ }
    } catch (failure) {
      if (definiteGroupRejection(failure) && !current.current) {
        try {
          persist(envelope.text, null, envelope.replyTo ?? '');
          current.current = envelope.text;
          setDraft(envelope.text);
          setReply(room.thread.messages.find(item => item.id === envelope.replyTo) ?? null);
          pending.current = null;
          setPendingState(null);
        } catch { /* The retry envelope remains available. */ }
      }
      setError(failure instanceof Error ? failure.message : t('groupchat.guest.sendUnconfirmed'));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  const send = () => {
    if (!draft.trim() || pending.current || offline || controlDraft) return;
    const envelope = { text: draft, ...(reply ? { replyTo: reply.id } : {}), clientId: crypto.randomUUID() };
    pendingPosition.current = { at: new Date().toISOString(), afterSequence: newestTimelineSequence(room.thread.timelineOrder) };
    try {
      persist('', envelope, '');
    } catch {
      setError(t('friends.group.draftSaveFailed'));
      return;
    }
    followBottom.current = true;
    pending.current = envelope;
    current.current = '';
    setPendingState(envelope);
    setDraft('');
    setReply(null);
    void submit(envelope);
  };
  const artifactAction = async (body: GroupArtifactAction): Promise<GroupArtifact> => { const { action, ...input } = body; const result = await onAction({ type: action === 'create' ? 'artifact_create' : action === 'edit' ? 'artifact_edit' : 'artifact_act', ...input }); const artifact = body.artifactId ? result.artifacts.find(a => a.id === body.artifactId) : result.artifacts.find(a => !room.artifacts.some(old => old.id === a.id)); if (!artifact) throw new Error(t('groupchat.guest.artifactSyncing')); return artifact; };
  const pendingContent = pendingState && <ChatBubble incoming={false} label={t('card.pending.label')} testId="group-pending-message">
    <p className="im-pending-chat-text">{pendingState.text}</p>
    {!busy && <p className="im-message-notice" role="status">{t('groupchat.guest.sendUnconfirmed')}</p>}
    {!busy && <button className="im-text-button" type="button" onClick={() => {
      try {
        persist(current.current, null);
        pending.current = null;
        setPendingState(null);
      } catch { setError(t('friends.group.outboxFailed')); }
    }}>{t('matrixagents.chat.removePending')}</button>}
  </ChatBubble>;
  return <section className="im-app group-guest-app" data-testid="group-guest-chat"><header className="im-header im-conversation-header" data-group-header>
      <ConversationIdentity name={room.title} testId="group-guest-title" onOpen={() => { rosterButton.current?.focus(); rosterButton.current?.click(); }}
        portrait={<Avatar group size="small" members={groupAvatarMembers(room.thread.memberIds, room.contacts)} />}
        status={t('groupchat.guest.memberCounts', { friends: room.roster.filter(p => p.kind === 'human').length, agents: room.roster.filter(p => p.kind === 'agent').length })} />
      {tab === 'chat' && <ThreadHistory thread={room.thread} viewer={room.me.id} contacts={room.contacts} timeline={timeline}
        jump={id => { if (timeline.current) setPinJump({ id, threadId: room.thread.id, timeline: timeline.current }); }} />}
      <details className="group-guest-people" onToggle={onToggleRoster} onKeyDown={closeRosterOnEscape}><summary ref={rosterButton} data-testid="group-guest-people" aria-label={t('groupchat.guest.peopleLabel')}><Ellipsis size={20} /></summary><GroupRoster server={window.location.host} roster={room.roster} /></details></header>
    {tab === 'chat' && <ChatPins scope={storageKey} entries={threadPinEntries(room.thread, room.contacts)}
      onOpen={id => { if (timeline.current) setPinJump({ id, threadId: room.thread.id, timeline: timeline.current }); }} />}
    <nav className="group-tabs"><button type="button" data-testid="group-guest-chat-tab" aria-current={tab === 'chat' ? 'page' : undefined} onClick={() => setTab('chat')}><MessageCircle size={16} />{t('groupchat.guest.tabChat')}</button><button type="button" data-testid="group-guest-artifacts" aria-current={tab === 'artifacts' ? 'page' : undefined} onClick={() => setTab('artifacts')}><Shapes size={16} />{t('groupchat.guest.tabArtifacts', { count: room.artifacts.length || '' })}</button></nav>
    <div className={`group-guest-conversation ${tab !== 'chat' ? 'group-hidden' : ''}`}><div className="im-timeline" ref={timeline} data-testid="im-timeline" onScroll={event => {
      const node = event.currentTarget;
      followBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 100;
    }}><details className="group-brief-summary"><summary>{t('groupchat.guest.briefSummary')}</summary><p>{room.brief}</p></details><ConversationTimeline preserveWindow={!followBottom.current} pending={pendingState ? { clientId: pendingState.clientId, ...pendingPosition.current } : undefined} pendingContent={pendingContent} jumpRequest={pinJump} thread={room.thread} contacts={room.contacts} serviceAvatars={{}} viewerId={room.me.id} ownerControls={false} limit={limit} onMore={minimum => { followBottom.current = false; setLimit(n => Math.max(n + 80, minimum ?? 0)); }} onReply={message => { setReply(message); composerInput.current?.focus(); }} onContact={() => {}} onSource={() => {}} onRun={() => {}} onReaction={(message, emoji, active) => { if (!offline) void onAction({ type: 'reaction', messageId: message.id, emoji, active, clientId: crypto.randomUUID() }).catch(e => setError(e instanceof Error ? e.message : t('groupchat.guest.responseNotSaved'))); }} onError={setError} busy={busy ? 'sending' : ''} />
      </div>
      <div className="im-composer-area">
        {reply && <ReplyPreview editor={composerInput} cancel={() => setReply(null)}
          name={reply.contactId === room.me.id ? t('timeline.sender.you') : room.contacts.find(c => c.id === reply.contactId)?.name || t('timeline.sender.friend')}
          text={reply.text || t('timeline.reply.unavailable')} />}
        {error && <p className="group-error" role="alert">{error}</p>}{pendingState && !busy && <button type="button" className="im-text-button" data-testid="group-reconcile-send" disabled={offline} onClick={() => void submit(pendingState)}>{t('groupchat.guest.reconcile')}</button>}
        {paste.dropped > 0 && <p className="group-composer-caption" role="status" data-testid="group-guest-paste-notice">{composerPasteNotice(paste.dropped, paste.limit)}</p>}
        {controlDraft && <p className="group-composer-caption" role="status" data-testid="group-guest-control-notice">{controlCharactersNotice()}
          <button type="button" className="im-text-button" data-testid="group-guest-control-cleanup" onClick={() => {
            setDraft(stripControlCharacters(draft));
            composerInput.current?.focus();
          }}>{t('friends.chat.cleanControl')}</button></p>}
        <form onSubmit={e => { e.preventDefault(); send(); }}>
          <ChatComposer tools={<ComposerEmojiButton input={composerInput} onChange={setDraft} />}
            send={<ChatSendButton testId="group-send" sending={busy} disabled={busy || Boolean(pendingState) || offline || !draft.trim() || controlDraft} />}>
            <textarea ref={composerInput} aria-label={t('groupchat.guest.composerLabel')} data-testid="group-message" value={draft} rows={1} maxLength={4000}
              placeholder={t('friends.chat.composerPlaceholder')} onChange={e => setDraft(e.target.value)} onPaste={paste.onPaste} onKeyDown={submitComposerOnEnter} />
          </ChatComposer>
        </form>
        <small className="group-composer-caption">{offline ? t('groupchat.guest.offlineDraft') : t(room.me.id === 'self' ? 'groupchat.guest.identityOwner' : 'groupchat.guest.identityFriend', { name: room.roster.find(p => p.id === room.me.id)?.name || t('timeline.sender.friend') }) + (room.share?.agents.length ? t('groupchat.guest.remainingTurns', { count: room.remainingTurns }) : '')}</small></div>
    </div><div className={`group-guest-works ${tab !== 'artifacts' ? 'group-hidden' : ''}`}><GroupArtifacts artifacts={room.artifacts} onAction={artifactAction} disabled={offline} /></div>
  </section>;
}
