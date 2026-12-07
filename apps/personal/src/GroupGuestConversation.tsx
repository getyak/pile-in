import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MessageCircle, Shapes, Users } from 'lucide-react';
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
export function GroupGuestConversation({ room, offline, onAction }: { room: GroupSnapshot; offline: boolean; onAction: (body: Record<string, unknown>) => Promise<GroupSnapshot> }) {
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
      setError(failure instanceof Error ? failure.message : '发送尚未确认');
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
      setError('无法在此设备保存待发消息，草稿已保留。');
      return;
    }
    pending.current = envelope;
    current.current = '';
    setPendingState(envelope);
    setDraft('');
    setReply(null);
    void submit(envelope);
  };
  const artifactAction = async (body: GroupArtifactAction): Promise<GroupArtifact> => { const { action, ...input } = body; const result = await onAction({ type: action === 'create' ? 'artifact_create' : action === 'edit' ? 'artifact_edit' : 'artifact_act', ...input }); const artifact = body.artifactId ? result.artifacts.find(a => a.id === body.artifactId) : result.artifacts.find(a => !room.artifacts.some(old => old.id === a.id)); if (!artifact) throw new Error('作品已更新，正在同步'); return artifact; };
  const pendingContent = pendingState && <ChatBubble incoming={false} label="待发消息" testId="group-pending-message">
    <p className="im-pending-chat-text">{pendingState.text}</p>
    <p className="im-message-notice" role="status">{busy ? '发送中…' : '发送尚未确认'}</p>
    {!busy && <button className="im-text-button" type="button" onClick={() => {
      try {
        persist(current.current, null);
        pending.current = null;
        setPendingState(null);
      } catch { setError('无法更新待发送消息。'); }
    }}>移除待发送消息</button>}
  </ChatBubble>;
  return <section className="im-app group-guest-app" data-testid="group-guest-chat"><header className="im-header"><Avatar group size="small" members={groupAvatarMembers(room.thread.memberIds, room.contacts)} /><div className="im-header-copy"><strong>{room.title}</strong><small>{room.roster.filter(p => p.kind === 'human').length} 位朋友，{room.roster.filter(p => p.kind === 'agent').length} 位 AI 伙伴</small></div><details className="group-guest-people"><summary data-testid="group-guest-people" aria-label="查看群成员"><Users size={20} /></summary><GroupRoster roster={room.roster} /></details></header>
    {tab === 'chat' && <ChatPins scope={storageKey} entries={threadPinEntries(room.thread, room.contacts)}
      onOpen={id => { if (timeline.current) setPinJump({ id, threadId: room.thread.id, timeline: timeline.current }); }} />}
    <nav className="group-tabs"><button data-testid="group-guest-chat-tab" aria-current={tab === 'chat' ? 'page' : undefined} onClick={() => setTab('chat')}><MessageCircle size={16} />聊天</button><button data-testid="group-guest-artifacts" aria-current={tab === 'artifacts' ? 'page' : undefined} onClick={() => setTab('artifacts')}><Shapes size={16} />作品 {room.artifacts.length || ''}</button></nav>
    <div className={`group-guest-conversation ${tab !== 'chat' ? 'group-hidden' : ''}`}><div className="im-timeline" ref={timeline} data-testid="im-timeline" onScroll={event => {
      const node = event.currentTarget;
      followBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 100;
    }}><details className="group-brief-summary"><summary>这次一起做什么</summary><p>{room.brief}</p></details><ConversationTimeline preserveWindow={!followBottom.current} pending={pendingState ? { clientId: pendingState.clientId, ...pendingPosition.current } : undefined} pendingContent={pendingContent} jumpRequest={pinJump} thread={room.thread} contacts={room.contacts} serviceAvatars={{}} viewerId={room.me.id} ownerControls={false} limit={limit} onMore={minimum => { followBottom.current = false; setLimit(n => Math.max(n + 80, minimum ?? 0)); }} onReply={setReply} onContact={() => {}} onSource={() => {}} onRun={() => {}} onReaction={(message, emoji, active) => { if (!offline) void onAction({ type: 'reaction', messageId: message.id, emoji, active, clientId: crypto.randomUUID() }).catch(e => setError(e instanceof Error ? e.message : '回应没有保存')); }} onError={setError} busy={busy ? 'sending' : ''} />
      </div>
      <div className="im-composer-area">{reply && <div className="im-composer-reply"><span>回复：{reply.text.slice(0, 70)}</span><button onClick={() => setReply(null)}>取消</button></div>}{error && <p className="group-error" role="alert">{error}</p>}{pendingState && !busy && <button className="im-text-button" data-testid="group-reconcile-send" disabled={offline} onClick={() => void submit(pendingState)}>核对上一条发送，再继续写</button>}
        {paste.dropped > 0 && <p className="group-composer-caption" role="status" data-testid="group-guest-paste-notice">{composerPasteNotice(paste.dropped, paste.limit)}</p>}
        {controlDraft && <p className="group-composer-caption" role="status" data-testid="group-guest-control-notice">{controlCharactersNotice}
          <button type="button" className="im-text-button" data-testid="group-guest-control-cleanup" onClick={() => {
            setDraft(stripControlCharacters(draft));
            composerInput.current?.focus();
          }}>清理控制字符</button></p>}
        <form onSubmit={e => { e.preventDefault(); send(); }}>
          <ChatComposer tools={<ComposerEmojiButton input={composerInput} onChange={setDraft} />}
            send={<ChatSendButton testId="group-send" sending={busy} disabled={busy || Boolean(pendingState) || offline || !draft.trim() || controlDraft} />}>
            <textarea ref={composerInput} aria-label="群消息" data-testid="group-message" value={draft} rows={1} maxLength={4000}
              placeholder="发送消息…" onChange={e => setDraft(e.target.value)} onPaste={paste.onPaste} onKeyDown={submitComposerOnEnter} />
          </ChatComposer>
        </form>
        <small className="group-composer-caption">{offline ? '连接中断，草稿保留在这里' : `你是 ${room.me.id === 'self' ? '主人' : room.roster.find(p => p.id === room.me.id)?.name || '朋友'}。${room.share?.agents.length ? `还可执行 ${room.remainingTurns} 次 Agent 任务。` : ''}`}</small></div>
    </div><div className={`group-guest-works ${tab !== 'artifacts' ? 'group-hidden' : ''}`}><GroupArtifacts artifacts={room.artifacts} onAction={artifactAction} disabled={offline} /></div>
  </section>;
}
