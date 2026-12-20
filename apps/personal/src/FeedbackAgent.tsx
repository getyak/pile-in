import { ChatHistory } from "./ChatHistory";
import { ReplyPreview, type ReplyTarget } from "./MessageReply";
import { quotedText, resolveQuotes } from "./agent-quote";
import { ExternalLink } from "lucide-react";
import { AgentConversation, AgentComposer, AgentTurn, AgentMessageList } from "./AgentConversation";
import { ChatSendButton, CopyMessageButton } from "./ChatMessage";
import { MessageActions, turnRows } from "./MessageActions";
import type { ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePendingAction } from "./use-pending-action";
import { useConversationPages, useFriendsAccount } from "./FriendsAccount";
import { RequestError } from "./api";
import { friendAction } from "./friend-api";
import { useI18n } from "./use-i18n";
import { t as translate } from "@agentstudio/i18n";

type Item = { id: string; text: string; reply?: string; title?: string; body?: string; state: string; url?: string; issue?: number; publishError?: string; createdAt: number };
type History = { items: Item[]; canPublish: boolean };
export const feedbackContact = {
  get name() { return translate("timeline.officialFeedbackName"); },
  code: "pile-in-feedback",
};
export function supportsFeedback(enabled?: boolean, origin?: string) {
  return Boolean(enabled && (origin === "https://app.pilein.im" || origin === "https://agentroom-friends.roamorrow.com"));
}

export function FeedbackPortrait() {
  return <svg width="42" height="42" viewBox="0 0 48 48" aria-hidden="true" className="agent-portrait">
    <circle cx="24" cy="24" r="24" fill="#fee7bc"/>
    <path fill="#db7737" d="M8 27Q5 5 13 9L21 15H27L35 9Q43 5 40 27Z"/>
    <ellipse fill="#ffab53" cx="24" cy="26" rx="18" ry="15"/>
    <path fill="#fff9ec" d="M7 26Q14 20 24 30Q34 20 41 26Q41 41 24 41T7 26"/>
    <g fill="#493023"><ellipse cx="16" cy="24" rx="2" ry="2.6"/><ellipse cx="32" cy="24" rx="2" ry="2.6"/>
      <path d="M21 29Q24 27 27 29Q24 34 21 29"/></g>
    <path stroke="#623825" fill="none" strokeLinecap="round" strokeWidth="1.4" d="M24 31q-2 4-5 1m5-1q2 4 5 1"/>
    <path d="M11 29h3m20 0h3" stroke="#ff9885" strokeWidth="2.4" strokeLinecap="round"/>
  </svg>;
}

export function useWarmFeedback(actorCode?: string) {
  const pages = useConversationPages(actorCode);
  useEffect(() => {
    if (!actorCode || !pages || pages.peek("feedback")) return;
    void pages.read("feedback", () => friendAction<History>("feedback-view", { actorCode })).catch(() => {});
  }, [actorCode, pages]);
}

function useCopy() {
  const { locale } = useI18n();
  return (en: string, zh: string, tw: string, ja: string) => ({ en, "zh-Hans": zh, "zh-Hant": tw, ja })[locale];
}

export function FeedbackAgent({ actorCode, close, desktop = false, toolbar }: {
  actorCode: string; close(): void; desktop?: boolean; toolbar?: ReactNode;
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("");
  const editor = useRef<HTMLTextAreaElement>(null);
  const [copyError, setCopyError] = useState("");
  const l = useCopy();
  const { state } = useFriendsAccount();
  const revision = state?.profile?.code === actorCode ? state.revision : undefined;
  const observed = useRef(revision);
  const follow = useRef(true);
  const pages = useConversationPages(actorCode);
  const [history, setHistory] = useState<History | undefined>(() => pages?.peek("feedback"));
  const [verified, setVerified] = useState(false);
  const [reply, setReply] = useState<ReplyTarget>();
  const [submitting, setSubmitting] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [readRetry, setReadRetry] = useState(0);
  const [refreshing, startRefresh] = usePendingAction();
  const refreshButton = useRef<HTMLButtonElement>(null);
  const handover = useRef(false);
  const pending = useRef<{ text: string; clientId: string } | null>(null);
  const epoch = useRef(0);
  const writing = useRef(false);
  const timeline = useRef<HTMLDivElement>(null);
  const last = history?.items.findLast(item => item.state !== "registration") ?? history?.items.at(-1);
  const waiting = last?.state === "thinking" || last?.state === "publishing";
  async function update(action = "feedback-view", fields = {}, quiet = false) {
    if (writing.current) return;
    if (action !== "feedback-view") { writing.current = true; follow.current = true; }
    const turn = ++epoch.current;
    if (action === "feedback-send") setSubmitting(true);
    if (!quiet) setBusy(true);
    try {
      const request = () => friendAction<History>(action, { actorCode, ...fields });
      const result = await (pages && action === "feedback-view" ? pages.read("feedback", request) : request());
      if (action !== "feedback-view") pages?.put("feedback", result);
      if (turn !== epoch.current) return;
      setReadRetry(0);
      setVerified(true);
      setHistory(result);
      setError(false);
      // The retry control leaves with its error, so remember that the keyboard user was still
      // standing on it. The commit below can then hand the refreshed conversation over, and
      // someone who already moved on keeps their own focus.
      if (action === "feedback-view" && !quiet && refreshButton.current && document.activeElement === refreshButton.current) handover.current = true;
      if (action === "feedback-send") { follow.current = true; setInput(""); setReply(undefined); pending.current = null; }
    } catch (cause) {
      if (turn !== epoch.current) return;
      if (cause instanceof DOMException && cause.name === "AbortError") {
        setReadRetry(1);
        return;
      }
      if (cause instanceof RequestError && [401, 403, 404, 409].includes(cause.status)) {
        pages?.forget("feedback");
        setVerified(false);
        setHistory(undefined);
        setReply(undefined);
      }
      // The server may already have finished the tool. Recover with a read,
      // never by replaying a publication or a message.
      const transient = cause instanceof RequestError && (cause.status === 0 || cause.status >= 500);
      if (transient) setReadRetry(delay => delay ? Math.min(30_000, delay * 2) : 2000);
      else setReadRetry(0);
      if (!quiet) setError(true);
    } finally {
      if (action !== "feedback-view") writing.current = false;
      if (turn === epoch.current) { setBusy(false); setSubmitting(false); }
    }
  }
  useEffect(() => { void update(); return () => { epoch.current++; }; }, [actorCode, pages]);
  useEffect(() => {
    if (busy || waiting || observed.current === revision) return;
    observed.current = revision;
    void update("feedback-view", {}, true);
  }, [revision, busy, waiting]);
  useEffect(() => {
    if (!busy && (readRetry || (waiting && !error))) {
      const timer = setTimeout(() => void update(), readRetry || 1200);
      return () => clearTimeout(timer);
    }
  }, [waiting, busy, error, readRetry]);
  useLayoutEffect(() => {
    const node = timeline.current;
    if (!node || !follow.current) return;
    node.scrollTop = node.scrollHeight;
    const resize = () => { node.scrollTop = node.scrollHeight; };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [last?.id, last?.state, history?.items.at(-1)?.id]);
  // The retry control leaves with its error, so a keyboard user needs a place to stand. Hand the
  // refreshed conversation over once the result is on screen, and only when the user is still
  // standing on the control that left. An empty conversation lands on the composer instead.
  useEffect(() => {
    if (!handover.current || error) return;
    handover.current = false;
    const rows = timeline.current?.querySelectorAll<HTMLElement>("[data-message-id]");
    const newest = rows && rows.length ? rows[rows.length - 1] : undefined;
    if (newest) newest.focus();
    else editor.current?.focus();
  }, [error, history]);
  const send = () => {
    const text = quotedText(input, reply);
    if (text.length > 4000) { setCopyError(t("message.selection.tooLong")); return; }
    setCopyError("");
    if (!verified || busy || waiting || !text || !history || error) return;
    if (pending.current?.text !== text) pending.current = { text, clientId: crypto.randomUUID() };
    setQuery("");
    setSearch(false);
    void update("feedback-send", pending.current);
  };
  const stateLabel: Record<string, string> = {
    thinking: l("Looking into it…", "正在整理…", "正在整理…", "整理中…"),
    publishing: l("Submitting…", "正在提交…", "正在提交…", "送信中…"),
    cancelled: l("Cancelled", "已取消", "已取消", "キャンセル済み"),
    changed: l("Issue changed. Ask me to check the discussion again.", "Issue 有更新，请让我重新核对讨论。", "Issue 有更新，請讓我重新核對討論。", "Issue が更新されました。再確認を依頼してください。"),
    superseded: l("Replaced", "已被新反馈替代", "已被新回饋取代", "更新済み"),
    failed: l("Couldn’t prepare a reply. Please rephrase without personal data.", "暂时无法整理，请去除隐私信息后重试。", "請移除個人資料後重試。", "個人情報を除いて再試行してください。"),
    uncertain: l("Submission unconfirmed. Check GitHub before resending.", "未能确认提交结果，重新提交前请先检查 GitHub。", "無法確認，請先查閱 GitHub。", "送信結果は不明です。GitHub を確認してください。"),
  };
  const term = query.trim().toLocaleLowerCase();
  const turns = (history?.items ?? []).filter(item => !term ||
    [item.text, item.reply, item.title, item.body].join(" ").toLocaleLowerCase().includes(term));
  const quotes = resolveQuotes((history?.items ?? []).filter(item => item.state !== "registration"));
  const name = feedbackContact.name;
  return <MessageActions scope={JSON.stringify([feedbackContact.code, actorCode])}
    rows={turnRows(turns.filter(item => item.state !== "registration"))}>
    <AgentConversation desktop={desktop} toolbar={toolbar} name={name} portrait={<FeedbackPortrait />} onClose={close}
      historySearch={desktop ? <ChatHistory title={name} timeline={timeline} rows={() => turns.flatMap(item =>
        item.state === "registration" ? [{ id: item.id, text: item.text, name, at: item.createdAt }] : [
          { id: item.id + "/question", text: item.text, name: t("timeline.sender.you"), at: item.createdAt },
          ...(item.reply ? [{ id: item.id + "/reply", text: item.reply, name, at: item.createdAt }] : []),
          ...(item.title ? [{ id: item.id + "/card", text: [item.title, item.body].join(" "), name, at: item.createdAt }] : []),
        ])} /> : undefined}
      search={search} setSearch={setSearch} query={query} setQuery={setQuery}>
      <AgentMessageList desktop={desktop} list={timeline} onScroll={event => {
          const node = event.currentTarget;
          follow.current = node.scrollHeight - node.clientHeight - node.scrollTop < 72;
        }}>
          {history && !turns.length && term && <p className="web-empty-line">{t("webchat.search.empty")}</p>}
          {turns.map(item => item.state === "registration" ? <small className="agent-notice" data-message-id={item.id} tabIndex={-1} key={item.id} data-testid="registration-notice">
            {l("New registration", "新增注册，累计账号数", "新增註冊，累計帳號數", "新規登録・総数")} · {item.text} · {new Date(item.createdAt).toLocaleString()}
          </small> : <div key={item.id} className={desktop ? undefined : "web-turn"} data-testid={desktop ? undefined : "web-agent-turn"}>
            <AgentTurn turn={item} name={name} desktop={desktop} interactive disableLinks quote={term ? undefined : quotes.get(item.id + "/question")}
              onReply={target => { setReply(target); setQuery(""); setSearch(false); editor.current?.focus(); }}
              questionActions={<CopyMessageButton messageId={item.id + "/question"} text={item.text} onError={setCopyError} />}
              replyActions={item.reply && <CopyMessageButton messageId={item.id + "/reply"} text={item.reply} onError={setCopyError} />}
              time={!desktop && <time dateTime={new Date(item.createdAt).toISOString()}>{new Date(item.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>} />
            {item.title && <article className="agent-tool-card" data-message-id={item.id + "/card"} tabIndex={-1} data-testid="feedback-card">
              <small>Kubbot → getyak/pile-in · {l("Public", "公开", "公開", "公開")}</small>
              {item.issue ? <a href={`https://github.com/getyak/pile-in/issues/${item.issue}`} target="_blank" rel="noreferrer" data-testid="feedback-target">
                {l("Comment on", "追加评论到", "追加留言到", "コメント先")} #{item.issue} <ExternalLink size={12}/></a>
                : <strong dir="auto">{item.title}</strong>}<div dir="auto">{item.body}</div>
              {(item.state === "draft" || item.state === "comment_draft") && <>
                {item.publishError && <small role="alert">{item.publishError === "rejected"
                  ? l("GitHub rejected this submission.", "GitHub 拒绝了这次提交。", "GitHub 拒絕了這次提交。", "GitHub が投稿を拒否しました。")
                  : l("Couldn’t reach GitHub. Try again later.", "暂时无法连接 GitHub，请稍后重试。", "暫時無法連線 GitHub，請稍後重試。", "GitHub に接続できません。後でもう一度お試しください。")}</small>}
                <small>{l("Check for private details. Send edits here to replace this draft.", "请检查有无隐私内容。继续发送修改意见可替换草稿。", "請確認無個人資料，或傳送修改意見。", "個人情報を確認し、修正はチャットで送ってください。")}</small>
                <footer><button type="button" disabled={!verified || busy || error || waiting} data-testid="feedback-cancel" onClick={() => void update("feedback-decide", { id: item.id, decision: "cancel" })}>{l("Cancel", "取消", "取消", "キャンセル")}</button>
                  <button type="button" className="agent-tool-confirm" disabled={!verified || busy || waiting || error || !history?.canPublish} data-testid="feedback-confirm" onClick={() => void update("feedback-decide", { id: item.id, decision: "confirm", reviewedTitle: item.title, reviewedBody: item.body,
                    ...(item.issue && { reviewedTarget: `comment:getyak/pile-in#${item.issue}` }) })}>
                    {history?.canPublish ? item.issue ? l("Post comment", "公开追加评论", "公開留言", "コメントを投稿") : l("Publish issue", "公开新建 Issue", "公開建立 Issue", "Issue を公開") : l("Unavailable", "暂不可提交", "暫不可提交", "利用不可")}</button></footer></>}
              {item.url && /^https:\/\/github\.com\/getyak\/pile-in\/issues\/\d+(?:#issuecomment-\d+)?$/.test(item.url) &&
                <a href={item.url} target="_blank" rel="noreferrer" data-testid="feedback-issue">{item.issue ? l("View comment", "查看评论", "查看留言", "コメントを見る") : "GitHub #" + item.url.split("/").at(-1)} <ExternalLink size={12}/></a>}
            </article>}
            {stateLabel[item.state] && <small role="status">{stateLabel[item.state]}</small>}
          </div>)}
          {copyError && <p role="alert">{copyError}</p>}
          {error && <button type="button" ref={refreshButton} className={desktop ? "im-secondary" : "web-button"}
            aria-busy={refreshing || busy || undefined} aria-disabled={refreshing || busy || undefined}
            onClick={() => { if (!busy) startRefresh(() => update()); }} data-testid="feedback-refresh">{l("Refresh conversation", "刷新对话，核对结果", "重新整理對話", "再読み込み")}</button>}
      </AgentMessageList>
      <form className={desktop ? "im-composer-area" : "web-composer"} data-testid={desktop ? "im-composer" : undefined}
        onSubmit={event => { event.preventDefault(); send(); }}>
        {reply && <ReplyPreview {...reply} cancel={() => setReply(undefined)} />}
        <AgentComposer desktop={desktop} input={editor} name={name} draft={input} change={setInput} routing={submitting}
          send={<ChatSendButton testId={desktop ? "im-send" : "web-agent-send"} disabled={!verified || !input.trim() || waiting || busy || !history || error}
            sending={!error && (submitting || waiting)} />} />
      </form>
    </AgentConversation>
  </MessageActions>;
}
