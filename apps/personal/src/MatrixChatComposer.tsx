import { useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { AtSign, Reply, X } from "lucide-react";
import { AgentMentionPicker } from "./AgentMentionPicker";
import { ChatSendButton } from "./ChatMessage";
import type { MatrixAction } from "./MatrixConversations";
import type { MatrixSnapshot } from "./matrix-contract";
import type { Contact } from "./types";

type Draft = { text: string; agent?: Contact; includeHistory?: boolean };
type Attempt = { text: string; agentId?: string; includeHistory: boolean; replyTo?: string; transactionId: string };
export type MatrixQuote = { id: string; sender?: string; text?: string };
const emptyDraft: Draft = { text: "" };

export function MatrixChatComposer({ inputRef: input, roomId, isGroup, agents, mxid, quote, clearQuote, act, onSent }: {
  inputRef: RefObject<HTMLTextAreaElement | null>; roomId: string; isGroup: boolean; agents?: readonly Contact[]; act: MatrixAction; onSent(snapshot: MatrixSnapshot): void;
  mxid?: string; quote?: MatrixQuote; clearQuote(id: string): void;
}) {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [caret, setCaret] = useState<number>();
  const [manualPicker, setManualPicker] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const pending = useRef(false);
  const attempt = useRef<Attempt>(undefined);
  const { text } = draft;
  const agent = quote ? undefined : draft.agent;
  const includeHistory = Boolean(agent && draft.includeHistory);
  const prefix = text.slice(0, caret ?? 0);
  const mention = caret !== undefined && (caret === text.length || /\s/u.test(text[caret] ?? "")) ? /(?:^|\s)@([^\s@]*)$/u.exec(prefix) : null;
  const query = mention?.[1]?.toLowerCase() ?? "";
  const canMention = agents !== undefined && !agent && !quote;
  const pickerOpen = canMention && (manualPicker || Boolean(mention && !dismissed));
  const candidates = pickerOpen ? agents.filter(contact => [contact.name, contact.handle, contact.providerName]
    .some(value => value?.toLowerCase().includes(query))) : [];
  const active = Math.min(activeIndex, candidates.length - 1);
  const activeContact = candidates[active];
  const question = text.trim();
  const replyTo = quote?.id;
  const content = agent ? question : text;
  const previous = attempt.current;
  const matchingAttempt = previous?.text === content && previous.agentId === agent?.id &&
    previous.includeHistory === includeHistory && previous.replyTo === replyTo ? previous : undefined;
  const questionError = agent && !agents?.some(contact => contact.id === agent.id) ? "所选 Agent 暂时不可用。" :
    agent && new TextEncoder().encode(question).length > 8000 ? "请缩短问题，Agent 单次最多接收 8 KB 文本。" : "";
  const canSend = Boolean(question && !sending && !questionError && (!quote || (mxid && (quote.text !== undefined || matchingAttempt))));

  function locateCaret(el: HTMLTextAreaElement) {
    const next = el.selectionStart === el.selectionEnd ? el.selectionStart : undefined;
    if (caret !== next) { setDismissed(false); setActiveIndex(0); }
    setCaret(next);
  }

  function closePicker() {
    setManualPicker(false);
    setDismissed(true);
  }

  function choose(contact: Contact) {
    const end = caret ?? text.length;
    const start = mention ? end - (mention[1]?.length ?? 0) - 1 : end;
    const before = text.slice(0, start);
    const after = text.slice(end);
    const next = mention ? before + after.replace(/^ /, "") : text;
    setDraft({ text: next, agent: contact });
    closePicker();
    input.current?.focus();
    requestAnimationFrame(() => {
      if (input.current?.value === next) input.current.setSelectionRange(start, start);
    });
  }

  async function send() {
    if (!canSend || pending.current) return;
    const agentId = agent?.id;
    const request = matchingAttempt ?? { text: content, agentId, includeHistory, replyTo, transactionId: crypto.randomUUID() };
    attempt.current = request;
    pending.current = true;
    setSending(true);
    setError("");
    try {
      const { text, transactionId } = request;
      const result = await act(agentId ? { action: "own-agent-ask", roomId, agentId, text, transactionId, ...(request.includeHistory && { includeHistory: true }) } :
        { action: "send", roomId, text, transactionId, ...(replyTo && { replyTo, expectedAccount: mxid }) });
      onSent(result);
      if (replyTo) clearQuote(replyTo);
      setDraft(current => current === draft ? emptyDraft : current);
      attempt.current = undefined;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "发送失败，请重试");
    } finally {
      pending.current = false;
      setSending(false);
    }
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (isGroup || event.nativeEvent.isComposing || event.keyCode === 229 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
    if (pickerOpen && event.key === "Escape") { event.preventDefault(); closePicker(); return; }
    if (activeContact && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      setActiveIndex((active + (event.key === "ArrowDown" ? 1 : -1) + candidates.length) % candidates.length);
      return;
    }
    if (event.key !== "Enter" && !(activeContact && event.key === "Tab")) return;
    event.preventDefault();
    if (activeContact) choose(activeContact);
    else void send();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void send();
  }

  return <div className="im-composer-area matrix-chat-composer-area">
    {(error || questionError) && <p className="im-error" role="alert">{questionError || error}</p>}
    {pickerOpen && <AgentMentionPicker id="matrix-mention-list" className="matrix-chat-mentions" label="选择我的 Agent"
      candidates={candidates} activeIndex={active} onHighlight={setActiveIndex} onChoose={choose} optionTestId={() => "matrix-mention-option"}
      empty={query ? "没有匹配的 Agent" : "本机没有可用的 Agent"} />}
    <form className="im-composer matrix-chat-composer" onSubmit={submit}>
      {canMention && <button className="im-icon matrix-chat-mention-trigger" type="button" aria-label="选择我的 Agent" title="选择我的 Agent"
        data-testid="matrix-mention-open" aria-expanded={pickerOpen} aria-controls={pickerOpen ? "matrix-mention-list" : undefined}
        onMouseDown={event => event.preventDefault()} onClick={() => {
          if (pickerOpen) closePicker();
          else { input.current?.focus(); setManualPicker(true); setActiveIndex(0); }
        }}><AtSign size={20} /></button>}
      <div className="matrix-chat-composer-input">
        {quote && <div className="im-composer-reply" data-testid="matrix-composer-reply">
          <Reply size={17} aria-hidden="true" /><span><strong>{quote.sender ? `引用 ${quote.sender}` : "原消息不可用"}</strong>
            {quote.text !== undefined && <small dir="auto">{quote.text}</small>}</span>
          <button className="im-icon" type="button" aria-label="取消引用" data-testid="matrix-composer-reply-clear"
            onClick={() => { clearQuote(quote.id); input.current?.focus(); }}><X size={16} aria-hidden="true" /></button>
        </div>}
        {agent && <div className="matrix-chat-mention-selected" data-testid="matrix-mention-selected">
          <span>@{agent.name}</span>
          <button className="im-icon" type="button" aria-label={`移除 ${agent.name}`} data-testid="matrix-mention-remove"
            onClick={() => { setDraft(current => ({ text: current.text })); input.current?.focus(); }}><X size={13} /></button>
        </div>}
        {agent && <label className="matrix-chat-context-option">
          <input type="checkbox" data-testid="matrix-mention-include-history" checked={includeHistory} disabled={sending}
            onChange={event => setDraft({ ...draft, includeHistory: event.target.checked })} />
          将最近的私聊消息提供给 {agent.name}
        </label>}
        <textarea ref={input} aria-label="消息" data-testid="matrix-composer" value={text} rows={1}
          placeholder={agent ? "问 Agent…" : "发消息…"}
          aria-autocomplete={canMention ? "list" : undefined} aria-controls={activeContact ? "matrix-mention-list" : undefined}
          aria-activedescendant={activeContact ? `matrix-mention-list-${activeContact.id}` : undefined}
          onFocus={event => locateCaret(event.currentTarget)} onSelect={event => locateCaret(event.currentTarget)}
          onBlur={() => { setCaret(undefined); closePicker(); }}
          onChange={event => {
            setDraft({ ...draft, text: event.target.value });
            setManualPicker(false); setDismissed(false); setActiveIndex(0);
            locateCaret(event.currentTarget);
          }} onKeyDown={keyDown} />
      </div>
      <ChatSendButton testId="matrix-send" disabled={!canSend} sending={sending} />
    </form>
  </div>;
}
