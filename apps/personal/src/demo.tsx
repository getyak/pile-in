import { useMemo, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeft, ChevronRight, FlaskConical, Laptop, MessageCircle, Search, Send, Share2, Users, X } from "lucide-react";
import { AgentCard } from "./AgentCard";
import { ShareField, SharedAgentIdentity } from "./FriendShare";
import type { Contact } from "./types";
import codex from "@agentstudio/brand/assets/chatgpt.png";
import claude from "@agentstudio/brand/assets/claude.png";
import pi from "@agentstudio/brand/assets/pi.svg";
import roo from "../../../packages/brand/assets/pile-in-favicon.png";
import "./styles.css";
import "./messenger.css";
import "./messenger-navigation.css";
import "./friends.css";
import "./demo.css";

const agentData = [
  { id: "codex", name: "Codex", icon: codex, model: "gpt-5.4", provider: "OpenAI", description: "协助写代码、查证变更，并用对话记录进展。", thinking: "high", remaining: [71, 18] },
  { id: "claude", name: "Claude Code", icon: claude, model: "Claude Sonnet", provider: "Anthropic", description: "阅读代码、整理上下文并审查实现。", thinking: "medium", remaining: [63, 52] },
  { id: "pi", name: "Pi", icon: pi, model: "研究模型", provider: "演示模型服务", description: "整理公开资料，提取证据并标明出处。", thinking: "low", remaining: null },
] as const;
type DemoAgent = typeof agentData[number];
const dated = () => new Date().toISOString();
const resetAt = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
function makeContact(agent: DemoAgent, delta = 0): Contact {
  const checkedAt = dated();
  const source = "演示数据";
  return {
    id: agent.id, handle: agent.id, kind: "agent", name: agent.name, color: "teal",
    description: agent.description, instructions: "", providerName: agent.provider,
    version: 1, binding: { type: "local", localAgentId: agent.id }, availability: "ready",
    presence: { state: "online", deviceName: "演示 Mac" },
    agentInfo: {
      model: agent.model, provider: agent.provider, thinking: agent.thinking, source, checkedAt,
      quota: {
        status: agent.remaining ? "available" : "unavailable", source, checkedAt,
        reason: agent.remaining ? null : "provider_managed", credits: null,
        windows: agent.remaining ? [
          { remainingPercent: agent.remaining[0] - delta, windowMinutes: 10080, resetsAt: resetAt(144) },
          { remainingPercent: agent.remaining[1] - delta, windowMinutes: 300, resetsAt: resetAt(3) },
        ] : [],
      },
    },
  };
}
const reads = new Map<string, number>();
async function readDemoInfo(id: string) {
  const agent = agentData.find(item => item.id === id);
  if (!agent) throw new Error("找不到这张演示名片");
  const turn = ((reads.get(id) || 0) + 1) % 5;
  reads.set(id, turn);
  return makeContact(agent, turn * 2);
}

function demoLink(agent: DemoAgent, share = false) {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set("agent", agent.id);
  if (share) url.searchParams.set("view", "share");
  return url.href;
}
function Portrait({ agent, large = false }: { agent: DemoAgent; large?: boolean }) {
  return <span className={`im-avatar im-avatar-agent demo-portrait ${large ? "large" : ""}`}>
    <img src={agent.icon} alt="" /><i className="demo-presence" aria-hidden="true" />
  </span>;
}
function DemoChat({ agent }: { agent: DemoAgent }) {
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<string[]>([]);
  const log = useRef<HTMLDivElement>(null);
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.trim()) return;
    setMessages(current => [...current, draft.trim()]);
    setDraft("");
    requestAnimationFrame(() => log.current?.lastElementChild?.scrollIntoView({ block: "nearest" }));
  };
  return <>
    <div data-testid="demo-log" className="demo-chat-log" role="log" ref={log} aria-label="演示对话">
      {messages.length === 0 ? <p>试着发一句话，体验好友打开名片后的对话。</p> :
        messages.map((message, index) => <div className="demo-chat-turn" key={index}><p>{message}</p>
          <small>{agent.name} · 模拟回复</small><p>我已收到这条消息。你可以从这里继续交流。</p></div>)}
    </div>
    <form className="demo-chat-form" onSubmit={send}>
      <input data-testid="demo-message" aria-label="演示消息" placeholder="输入一条演示消息" value={draft} maxLength={500} onChange={event => setDraft(event.target.value)} />
      <button data-testid="demo-send" type="submit" className="friends-button primary" disabled={!draft.trim()}><Send size={15} />发送</button>
    </form>
  </>;
}
function Recipient({ agent }: { agent: DemoAgent }) {
  const [viewer, setViewer] = useState<"none" | "invited" | "outside">("none");
  return <main className="demo-recipient">
    <a data-testid="demo-back" className="demo-back" href={demoLink(agent)}><ArrowLeft size={16} />返回联系人</a>
    <section className="friends-panel demo-share-panel">
      {viewer === "invited" ? <>
        <SharedAgentIdentity name={agent.name} owner="林遥"><p>{agent.description}</p></SharedAgentIdentity>
        <DemoChat agent={agent} />
        <button data-testid="demo-switch" type="button" className="friends-text demo-switch" onClick={() => setViewer("none")}>切换体验身份</button>
      </> : <>
        <header className="friends-share-hero"><img src={roo} width={48} height={48} alt="" />
          <div><h1>打开共享 Agent</h1><p>选择一种好友身份，体验接收方看到的页面。</p></div>
        </header>
        {viewer === "outside" && <p data-testid="demo-denied" className="friends-error" role="alert">当前体验身份未获授权。可以切换到获邀好友。</p>}
        <div className="friends-actions">
          <button data-testid="demo-invited" type="button" className="friends-button primary" onClick={() => setViewer("invited")}>以获邀好友身份继续</button>
          <button data-testid="demo-outside" type="button" className="friends-button" onClick={() => setViewer("outside")}>试试未获授权</button>
        </div>
      </>}
    </section>
  </main>;
}
function Contacts({ initial }: { initial: DemoAgent }) {
  const [agent, setAgent] = useState(initial);
  const contact = useMemo(() => makeContact(agent), [agent]);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [chatting, setChatting] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const list = agentData.filter(item => [item.name, item.model].some(value => value.toLowerCase().includes(query.trim().toLowerCase())));
  const openShare = () => { setNotice(""); dialog.current?.showModal(); };
  const select = (item: DemoAgent) => { setAgent(item); setChatting(false); history.replaceState(null, "", demoLink(item)); };
  return <div className="im-app demo-shell">
    <nav className="demo-rail" aria-label="Pile In"><img src={roo} width={33} height={33} alt="Pile In" /><span className="demo-nav-current" aria-label="联系人"><Users size={19} /></span></nav>
    <aside className="im-list-panel im-contact-list">
      <label className="demo-search"><Search size={16} aria-hidden="true" /><input data-testid="demo-search" type="search" aria-label="搜索联系人" placeholder="搜索联系人" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <div className="im-list-scroll">{list.map(item => <button data-testid={`demo-contact-${item.id}`} key={item.id} type="button" aria-current={item.id === agent.id || undefined}
        className={`im-chat-row ${item.id === agent.id ? "selected" : ""}`} onClick={() => select(item)}>
        <Portrait agent={item} /><span className="im-row-copy"><strong>{item.name}</strong><small>在线 · {item.model}</small></span>
        <Laptop size={14} className="im-muted" aria-hidden="true" /><ChevronRight size={13} className="im-muted" aria-hidden="true" />
      </button>)}
      {list.length === 0 && <p className="im-list-empty">没有匹配的联系人</p>}</div>
    </aside>
    <main className="im-main">
      <header className="im-header im-contact-header"><strong>联系人信息</strong></header>
      <div className="im-contact-detail">
        <div className="im-contact-identity-card">
          <div className="im-contact-summary">
            <Portrait agent={agent} large />
            <div><div className="im-contact-name"><h2>{agent.name}</h2><span className="im-handle">@{agent.id}</span></div>
              <p>{agent.description}</p><div className="im-contact-status">在线</div></div>
            <button data-testid="demo-share-icon" className="im-contact-share im-icon" type="button" title="分享 Agent" aria-label="分享 Agent" onClick={openShare}><Share2 size={16} /></button>
          </div>
          <AgentCard key={agent.id} contact={contact} readInfo={readDemoInfo} />
          <div className="im-profile-actions"><button data-testid="demo-chat" className="im-primary" type="button" aria-expanded={chatting} onClick={() => setChatting(current => !current)}><MessageCircle size={16} />{chatting ? "收起对话" : "发送消息"}</button>
            <button data-testid="demo-share" className="im-secondary" type="button" onClick={openShare}><Share2 size={15} />分享名片</button></div>
          {chatting && <div className="friends-panel demo-inline-chat"><DemoChat agent={agent} /></div>}
        </div>
      </div>
    </main>
    <dialog ref={dialog} className="demo-dialog" aria-labelledby="demo-dialog-title">
      <header><h2 id="demo-dialog-title">分享 Agent</h2><form method="dialog"><button data-testid="demo-close" type="submit" className="im-icon" aria-label="关闭"><X size={18} /></button></form></header>
      <div className="friends-panel">
        <SharedAgentIdentity name={agent.name} owner="林遥" />
        <ShareField label="Agent 演示链接" value={demoLink(agent, true)} testId="demo-share-link" onCopied={setNotice} />
        <span role="status">{notice}</span>
        <a data-testid="demo-preview" className="friends-button primary demo-open-receive" href={demoLink(agent, true)}>预览好友收到的页面<ChevronRight size={15} /></a>
      </div>
    </dialog>
  </div>;
}
const query = new URLSearchParams(location.search);
const chosen = agentData.find(agent => agent.id === query.get("agent")) || agentData[0];
createRoot(document.getElementById("root")!).render(<div className="demo-page" data-testid="demo-page">
  <header className="demo-banner"><a data-testid="demo-home" href={demoLink(chosen)}>Pile In</a><span><FlaskConical size={14} />交互演示 · 合成数据</span></header>
  {query.get("view") === "share" ? <Recipient agent={chosen} /> : <Contacts initial={chosen} />}
</div>);
