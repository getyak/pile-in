import { ArrowLeft, ArrowUp, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useFriendsAccount } from "./FriendsAccount";
import { friendAction } from "./friend-api";
import { useI18n } from "./use-i18n";
import "./feedback.css";

type Item = { id: string; text: string; reply?: string; title?: string; body?: string; state: string; url?: string; createdAt: number };
type History = { items: Item[]; canPublish: boolean };
export const feedbackContact = { name: "Pip", code: "pile-in-feedback" };
export function supportsFeedback(enabled?: boolean, origin?: string) {
  return Boolean(enabled && (origin === "https://app.pilein.im" || origin === "https://agentroom-friends.roamorrow.com"));
}

function Pip() {
  return <svg width="42" height="42" viewBox="0 0 48 48" aria-hidden="true" className="pip-avatar">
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

function useCopy() {
  const { locale } = useI18n();
  return (en: string, zh: string, tw: string, ja: string) => ({ en, "zh-Hans": zh, "zh-Hant": tw, ja })[locale];
}

export function FeedbackRow({ open, active }: { open: () => void; active?: boolean }) {
  const l = useCopy();
  return <button type="button" className="pip-row" data-testid="feedback-contact" aria-current={active ? "page" : undefined} onClick={open}>
    <Pip /><span><strong>Pip · {l("Feedback", "产品反馈", "產品回饋", "フィードバック")}</strong>
      <small>{l("Report a bug to Pile In", "遇到问题，直接告诉我", "遇到問題，直接告訴我", "Pile In の不具合を報告")}</small></span>
  </button>;
}

export function FeedbackChat({ actorCode, close }: { actorCode: string; close: () => void }) {
  const l = useCopy();
  const { state } = useFriendsAccount();
  const revision = state?.profile?.code === actorCode ? state.revision : undefined;
  const observed = useRef(revision);
  const follow = useRef(true);
  const [history, setHistory] = useState<History>();
  const [input, setInput] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ text: string; clientId: string } | null>(null);
  const epoch = useRef(0);
  const timeline = useRef<HTMLDivElement>(null);
  const last = history?.items.findLast(item => item.state !== "registration") ?? history?.items.at(-1);
  const waiting = last?.state === "thinking" || last?.state === "publishing";
  async function update(action = "feedback-view", fields = {}, quiet = false) {
    if (action !== "feedback-view") follow.current = true;
    const turn = ++epoch.current;
    if (!quiet) setBusy(true);
    try {
      const result = await friendAction<History>(action, { actorCode, ...fields });
      if (turn !== epoch.current) return;
      setHistory(result);
      setError(false);
      if (action === "feedback-send") { setInput(""); pending.current = null; }
    } catch { if (!quiet && turn === epoch.current) setError(true); }
    finally { if (turn === epoch.current) setBusy(false); }
  }
  useEffect(() => { void update(); return () => { epoch.current++; }; }, [actorCode]);
  useEffect(() => {
    if (busy || waiting || observed.current === revision) return;
    observed.current = revision;
    void update("feedback-view", {}, true);
  }, [revision, busy, waiting]);
  useEffect(() => {
    if (waiting && !busy && !error) {
      const timer = setTimeout(() => void update(), 1200);
      return () => clearTimeout(timer);
    }
  }, [waiting, busy, error]);
  useEffect(() => {
    const node = timeline.current;
    if (!node || !follow.current) return;
    node.scrollTop = node.scrollHeight;
    const resize = () => { node.scrollTop = node.scrollHeight; };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [last?.id, last?.state, history?.items.at(-1)?.id]);
  const send = () => {
    const text = input.trim();
    if (busy || waiting || !text) return;
    if (pending.current?.text !== text) pending.current = { text, clientId: crypto.randomUUID() };
    void update("feedback-send", pending.current);
  };
  const stateLabel: Record<string, string> = {
    thinking: l("Looking into it…", "正在整理…", "正在整理…", "整理中…"),
    publishing: l("Submitting…", "正在提交…", "正在提交…", "送信中…"),
    cancelled: l("Cancelled", "已取消", "已取消", "キャンセル済み"),
    superseded: l("Replaced", "已被新反馈替代", "已被新回饋取代", "更新済み"),
    failed: l("Couldn’t prepare a reply. Please rephrase without personal data.", "暂时无法整理，请去除隐私信息后重试。", "請移除個人資料後重試。", "個人情報を除いて再試行してください。"),
    uncertain: l("Submission unconfirmed. Check GitHub before resending.", "未能确认提交结果，重新提交前请先检查 GitHub。", "無法確認，請先查閱 GitHub。", "送信結果は不明です。GitHub を確認してください。"),
  };
  return <section className="pip-chat" data-testid="feedback-chat">
    <header><button type="button" aria-label={l("Back", "返回", "返回", "戻る")} onClick={close} data-testid="feedback-back"><ArrowLeft size={18}/></button>
      <Pip/><div><strong>Pip</strong><small>Pile In · OpenAI GPT-6.2 Sol</small></div></header>
    <div className="pip-history" ref={timeline} role="log" onScroll={event => {
      const node = event.currentTarget;
      follow.current = node.scrollHeight - node.clientHeight - node.scrollTop < 60;
    }}>
      <p>{l("What happened in Pile In? I can draft a GitHub issue. Only publish after reviewing it. Keep private data out of this chat.",
        "遇到什么问题了？告诉我你点了哪里、看到了什么。我可以帮你整理成 GitHub Issue，等你确认再公开。请别发送隐私信息。",
        "遇到什麼問題了？我可以整理成 GitHub Issue，等你確認再公開。請勿傳送個人資料。",
        "Pile In で何が起きましたか？確認後にのみ GitHub に公開します。個人情報は送らないでください。")}</p>
      {history?.items.map(item => item.state === "registration" ? <small key={item.id} data-testid="registration-notice">
        {l("New registration", "新增注册，累计账号数", "新增註冊，累計帳號數", "新規登録・総数")} · {item.text} · {new Date(item.createdAt).toLocaleString()}
      </small> : <div className="pip-turn" key={item.id}>
        <p className="pip-mine" dir="auto">{item.text}</p>
        {item.reply && <p dir="auto">{item.reply}</p>}
        {item.title && <article data-testid="feedback-card">
          <small>Kubbot → getyak/pile-in · {l("Public", "公开", "公開", "公開")}</small>
          <strong dir="auto">{item.title}</strong><div dir="auto">{item.body}</div>
          {item.state === "draft" && <>
            <small>{l("Check for private details. Send edits here to replace this draft.", "请检查有无隐私内容。继续发送修改意见可替换草稿。", "請確認無個人資料，或傳送修改意見。", "個人情報を確認し、修正はチャットで送ってください。")}</small>
            <footer><button disabled={busy} data-testid="feedback-cancel" onClick={() => void update("feedback-decide", { id: item.id, decision: "cancel" })}>{l("Cancel", "取消", "取消", "キャンセル")}</button>
              <button className="pip-primary" disabled={busy || !history.canPublish} data-testid="feedback-confirm" onClick={() => void update("feedback-decide", { id: item.id, decision: "confirm", reviewedTitle: item.title, reviewedBody: item.body })}>
                {history.canPublish ? l("Publish issue", "确认公开提交", "確認公開提交", "公開する") : l("Unavailable", "暂不可提交", "暫不可提交", "利用不可")}</button></footer></>}
          {item.url && /^https:\/\/github\.com\/getyak\/pile-in\/issues\/\d+$/.test(item.url) &&
            <a href={item.url} target="_blank" rel="noreferrer" data-testid="feedback-issue">GitHub #{item.url.split("/").at(-1)} <ExternalLink size={12}/></a>}
        </article>}
        {stateLabel[item.state] && <small role="status">{stateLabel[item.state]}</small>}
      </div>)}
    </div>
    {error && <button onClick={() => void update()} data-testid="feedback-refresh">{l("Refresh conversation", "刷新对话，核对结果", "重新整理對話", "再読み込み")}</button>}
    <form onSubmit={event => { event.preventDefault(); send(); }}>
      <textarea data-testid="feedback-input" rows={2} maxLength={4000} value={input} disabled={busy && !waiting}
        placeholder={l("Describe the problem…", "说说你遇到的问题…", "描述遇到的問題…", "問題を入力…")}
        onChange={event => setInput(event.target.value)} onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); }
        }}/>
      <button className="pip-primary" data-testid="feedback-send" disabled={!input.trim() || waiting || busy || !history || error}
        aria-label={l("Send", "发送", "傳送", "送信")}><ArrowUp size={19}/></button>
    </form>
  </section>;
}
