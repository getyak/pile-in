import { TurnTools, type TurnReactions, type TurnReactionCommand } from "./MessageReactions";
import { jumpToQuote, ReplyAction, ReplyQuote, type ReplyTarget } from "./MessageReply";
import { ArrowLeft, Search } from "lucide-react";
import type { ClipboardEventHandler, ReactNode, Ref, RefObject, UIEventHandler } from "react";
import { ChatBubble } from "./ChatMessage";
import { ChatComposer } from "./ChatComposer";
import { ComposerEmojiButton, submitComposerOnEnter } from "./ComposerEmojiButton";
import { RichText } from "./Markdown";
import { useI18n } from "./use-i18n";
import "./agent-conversation.css";

export function ConversationHeader({ children, onClose, toolbar, group }: {
  children: ReactNode; onClose(): void; toolbar?: ReactNode; group?: boolean;
}) {
  const { t } = useI18n();
  const label = t("matrixconversations.chat.backToList");
  return <header className="im-header im-conversation-header" data-group-header={group || undefined}>
    <button className="im-icon" type="button" aria-label={label} title={label} onClick={onClose} data-testid="im-back"><ArrowLeft size={21} /></button>
    {toolbar}{children}
  </header>;
}

// The transport owns its history and permissions. The same controls render every turn.
export function AgentConversation({ desktop, name, portrait, status, onClose, search, setSearch, query, setQuery, searchInput, actions, children, toolbar, historySearch }: {
  desktop?: boolean; name: string; portrait: ReactNode; status?: string; onClose(): void; actions?: ReactNode;
  searchInput?: Ref<HTMLInputElement>; historySearch?: ReactNode; search: boolean; setSearch(value: boolean): void; query: string; setQuery(value: string): void; children: ReactNode; toolbar?: ReactNode;
}) {
  const { t } = useI18n();
  const searchLabel = t("webchat.chat.searchMessages");
  const toggle = <button type="button" className={desktop ? "im-icon" : "web-icon-button web-chat-search-toggle"}
    aria-label={searchLabel} title={searchLabel} aria-expanded={search} data-testid="web-agent-search-toggle"
    onClick={() => { setSearch(!search); if (search) setQuery(""); }}><Search size={19} aria-hidden="true" /></button>;
  const field = search && <label className={desktop ? "im-search" : "web-search web-message-search"}>
    <Search size={17} aria-hidden="true" />
    <input ref={searchInput} type="search" value={query} aria-label={t("webchat.search.label")} placeholder={t("webchat.search.label")} data-testid="web-agent-search"
      onChange={event => setQuery(event.target.value)} />
  </label>;
  if (desktop) return <>
    <ConversationHeader onClose={onClose} toolbar={toolbar}>
      <div className="im-chat-identity">{portrait}<span><strong dir="auto">{name}</strong></span></div>
      <div className="im-header-actions">{actions}{historySearch ?? toggle}</div>
    </ConversationHeader>
    {field}{children}
  </>;
  return <section className="web-chat agent-conversation" data-testid="web-agent-chat" aria-label={t("webchat.chat.label", { name })}>
    <header className="web-chat-header" data-extra-actions={actions ? true : undefined}>
      <button type="button" className="web-icon-button web-chat-back" aria-label={t("webchat.chat.back")} title={t("webchat.chat.back")} data-testid="web-chat-back" onClick={onClose}><ArrowLeft size={20} aria-hidden="true" /></button>
      {toolbar}<span className="web-identity">{portrait}</span>
      <div className="web-chat-heading" data-testid="web-agent-heading">
        <h2 title={name} dir="auto">{name}</h2>
        {status && <span title={status}>{status}</span>}
      </div>
      {actions}{toggle}
    </header>
    {field}{children}
  </section>;
}

export function AgentMessageList({ desktop, list, content, hidden, onScroll, children }: {
  desktop?: boolean; list: Ref<HTMLDivElement>; content?: Ref<HTMLDivElement>;
  hidden?: boolean; onScroll: UIEventHandler<HTMLDivElement>; children: ReactNode;
}) {
  const { t } = useI18n();
  if (desktop) return <div className="im-timeline" ref={list} data-testid="im-timeline" onScroll={onScroll}>{children}</div>;
  return <div className="web-chat-scroll" ref={list} hidden={hidden} onScroll={onScroll}>
    <div className="web-chat-content" ref={content} role="log" aria-label={t("webchat.chat.messages")} aria-relevant="additions text">
      {children}
    </div>
  </div>;
}

export function AgentTurn({ turn, writing, name, desktop, interactive, saveReaction, questionActions, attachments, time, replyActions, note, readId, readVersion, disableLinks, onReply, quote }: {
  writing?: boolean;
  saveReaction?(command: TurnReactionCommand): Promise<boolean>;
  turn: TurnReactions & { id: string; text: string; reply?: string | null; partial?: string | null }; name: string; desktop?: boolean; interactive: boolean;
  questionActions?: ReactNode; attachments?: ReactNode; time?: ReactNode; replyActions?: ReactNode; note?: ReactNode;
  readId?: string; readVersion?: number; disableLinks?: boolean; onReply?(target: ReplyTarget): void;
  quote?: { id: string; text: string; body: string };
}) {
  const { t } = useI18n();
  const testId = interactive ? desktop ? "im-message" : "web-agent-message" : undefined;
  const you = t("timeline.sender.you");
  function actions(target: ReplyTarget, extra: ReactNode) {
    const question = target.id.endsWith("/question");
    return interactive && <TurnTools turn={turn} part={question ? "question" : "reply"}
      save={question || turn.reply ? saveReaction : undefined}
      reply={onReply && target.text && <ReplyAction onReply={() => onReply(target)} />}>
      {extra}
    </TurnTools>;
  }
  const question = { id: turn.id + "/question", name: you, text: quote?.body ?? turn.text };
  const partial = Boolean(turn.partial && !turn.reply);
  const streaming = Boolean(writing && partial);
  const answer = { id: turn.id + "/reply", name, text: turn.reply ?? "" };
  return <>
    <ChatBubble incoming={false} label={you} testId={testId} author="user" messageId={question.id}
      actions={actions(question, questionActions)} className={desktop ? "" : "web-message web-user-message"}>
      {quote && <ReplyQuote target={{ ...quote, name: quote.id.endsWith("/reply") ? name : you }} jump={jumpToQuote} />}
      <p dir="auto" className={desktop ? "agent-question prose" : "agent-question"}>{question.text}{time}</p>{attachments}
    </ChatBubble>
    {(turn.reply || turn.partial) && <ChatBubble incoming label={name} testId={testId} author="agent" messageId={answer.id}
      streaming={streaming} actions={actions(answer, replyActions)}
      className={`${desktop ? "" : "web-message web-agent-reply"}${streaming ? " im-writing" : ""}`}>
      <div data-read-id={readId} data-read-version={readVersion}>
        <RichText text={turn.reply || turn.partial || ""} disableLinks={disableLinks || partial} />{note}
      </div>
    </ChatBubble>}
  </>;
}

export function AgentComposer({ desktop, input, name, draft, change, routing, onPaste, onFiles, tools, send }: {
  desktop?: boolean; input: RefObject<HTMLTextAreaElement | null>; name: string; draft: string; change(text: string): void;
  routing: boolean; onFiles?(files: File[]): void; onPaste?: ClipboardEventHandler<HTMLTextAreaElement>; tools?: ReactNode; send: ReactNode;
}) {
  const { t } = useI18n();
  const label = desktop ? t("friends.chat.composerPlaceholder") : t("webchat.composer.label", { name });
  return <ChatComposer onFiles={onFiles} tools={<>{tools}<ComposerEmojiButton disabled={routing} input={input} onChange={change} /></>} send={send}>
    <textarea ref={input} aria-label={label} rows={1} maxLength={4000} placeholder={label}
      data-testid={desktop ? "im-message-input" : "web-agent-input"} readOnly={routing} value={draft}
      onChange={event => change(event.target.value)} onPaste={onPaste} onKeyDown={submitComposerOnEnter} />
  </ChatComposer>;
}
