import { useEffect, useRef, useState } from "react";
import { activeLocale } from "@agentstudio/i18n";
import { ArrowLeft, Bot, Cloud, Plus, Send, Share2 } from "lucide-react";
import { ModelPicker, modelListError } from "./ModelPicker";
import { useI18n } from "./use-i18n";
import { api, key, RequestError } from "./api";
import "./cloud-agents.css";

type Friend = { name: string; code: string };
type Agent = { name: string; id: string; model: string };
type Directory = {
  agents: Agent[]; created?: string; endpoints: string[];
  connections: { id: string; url: string; hint: string }[];
  shares: { id: string; agentId: string; recipient: string; expiresAt?: number; requested?: boolean; renewable?: boolean }[];
};
type Turn = { question: string; answer: string | null; client: string };
const base = "https://api.openai.com/v1";
const label = (en: string, cn: string, tw: string, ja: string) =>
  ({ en, "zh-Hans": cn, "zh-Hant": tw, ja })[activeLocale()];

export function CloudAgents({ actor, friends, onLocal }: { actor: string; friends: Friend[]; onLocal?: () => void }) {
  const { t } = useI18n();
  const standalone = !!onLocal;
  const [directory, setDirectory] = useState<Directory>();
  const [agent, setAgent] = useState<Agent>();
  const [mode, setMode] = useState<"list" | "create" | "chat" | "share">("list");
  const [connection, setConnection] = useState("");
  const [endpoint, setEndpoint] = useState(base);
  const [secret, setSecret] = useState("");
  const [revision, setRevision] = useState(0);
  const [model, setModel] = useState("");
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [duration, setDuration] = useState("7d");
  const [recipient, setRecipient] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const header = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const call = <T,>(action: string, fields = {}, signal?: AbortSignal) =>
    api<T>("/friends", { action: "cloud-" + action, actorCode: actor, ...fields }, undefined, signal);
  const failure = label("Couldn’t connect. Check your key and model.", "连接失败，请检查密钥和模型。", "連線失敗，請檢查金鑰和模型。", "接続できません。キーとモデルを確認してください。");
  const pending = turns.at(-1)?.answer === null;
  const resetModels = (value = "") => {
    setSecret(value); setModel(""); setRevision(v => v + 1); setError("");
  };
  const beginCreate = (data: Directory) => {
    setConnection(data.connections[0]?.id ?? ""); setEndpoint(data.endpoints[0] || base);
    resetModels(); setMode("create");
  };
  const readDirectory = async (signal?: AbortSignal) => {
    const result = await call<Directory>("list", {}, signal);
    if (!Array.isArray(result.agents) || !Array.isArray(result.connections) ||
      !Array.isArray(result.shares) || !Array.isArray(result.endpoints)) throw new Error(failure);
    return result;
  };
  useEffect(() => {
    const controller = new AbortController();
    void readDirectory(controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setDirectory(data);
      if (standalone && !data.agents.length) beginCreate(data);
    }).catch(() => {
      if (!controller.signal.aborted) setError(label("Couldn't load Agents", "无法载入 Agent", "無法載入 Agent", "読み込み失敗"));
    });
    return () => controller.abort();
  }, [actor, standalone]);
  useEffect(() => {
    if (mode !== "chat" || !agent || !pending) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void call<{ turns: Turn[] }>("chat", { agentId: agent.id }, controller.signal)
        .then(data => { if (!controller.signal.aborted) setTurns(data.turns); }).catch(() => { if (!controller.signal.aborted) setError(failure); });
    }, 1500);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [mode, agent, turns]);
  useEffect(() => {
    if (mode !== "list" && header.current && header.current.getBoundingClientRect().top < 60)
      header.current.scrollIntoView({ block: "start" });
    if (end.current) end.current.scrollTop = end.current.scrollHeight;
  }, [turns, mode]);

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await task(); }
    catch (e) {
      setError(e instanceof RequestError && e.code.startsWith("model_") ? t(modelListError(e)) :
        e instanceof RequestError ? e.message : failure);
    }
    finally { setBusy(false); }
  }
  const credentials = connection ? { connectionId: connection } : { baseUrl: endpoint, apiKey: secret.trim() };
  const reset = () => {
    resetModels(); setName(""); setInstructions(""); setText(""); setRecipient("");
    setTurns([]); setAgent(undefined); setConfirmDelete(false); setError(""); setMode("list");
  };
  const create = label("Create Agent", "创建 Agent", "建立 Agent", "Agent を作成");
  const share = label("Share", "分享", "分享", "共有");
  const remove = label("Delete Agent", "删除 Agent", "刪除 Agent", "Agent を削除");
  const forever = label("No expiry", "长期", "長期", "無期限");
  const day = label(" days", " 天", " 天", " 日");
  const shares = directory?.shares.filter(item => item.agentId === agent?.id) ?? [];
  return <section className="cloud-directory" data-testid="cloud-directory">
    <fieldset disabled={busy}>
      {!(standalone && !directory?.agents.length && mode === "create") &&
      <div className="cloud-row" ref={header} style={{ scrollMarginTop: 72 }}>
        {mode === "list" ? !standalone && <Cloud size={19} /> : <button type="button" className="cloud-icon" data-testid="cloud-back"
          aria-label={label("Back", "返回", "返回", "戻る")} onClick={() => {
            if (mode === "share") { setConfirmDelete(false); setError(""); setMode("chat"); } else reset();
          }}><ArrowLeft size={18} /></button>}
        <strong>{agent?.name ?? (mode === "create" ? create : standalone ? "" : label("Cloud Agents", "云端 Agent", "雲端 Agent", "クラウド Agent"))}</strong>
        {mode === "list" && <button type="button" className="friends-button" disabled={!directory} data-testid="cloud-new"
          onClick={() => directory && beginCreate(directory)}><Plus size={16} />{create}</button>}
        {mode === "chat" && <button type="button" className="friends-button" data-testid="cloud-share"
          onClick={() => void run(async () => { setDirectory(await readDirectory()); setRecipient(""); setDuration("7d"); setMode("share"); })}><Share2 size={16} />{share}</button>}
      </div>}
      {mode === "list" && directory?.agents.map(item => <button key={item.id} type="button" className="cloud-row cloud-item"
        data-testid="cloud-contact" onClick={() => void run(async () => {
          const data = await call<{ turns: Turn[] }>("chat", { agentId: item.id });
          setAgent(item); setTurns(data.turns); setMode("chat");
        })}><Bot size={22} /><strong>{item.name}</strong><small>{directory.shares.some(s => s.agentId === item.id && s.requested)
          ? label("Renewal requested", "申请续期", "申請續期", "延長申請") : item.model}</small></button>)}
      {mode === "create" && directory && <>
        {!!directory.connections.length && <label>{label("Connection", "模型连接", "模型連線", "接続先")}
          <select data-testid="cloud-connection" value={connection} onChange={e => { setConnection(e.target.value); resetModels(); }}>
            {directory.connections.map(c => <option key={c.id} value={c.id}>{c.url === base ? "OpenAI" : c.url} · ••••{c.hint}</option>)}
            <option value="">{label("New connection", "新建连接", "新增連線", "新しい接続")}</option>
          </select>
        </label>}
        {!connection && <>
          <label>Base URL<select data-testid="cloud-endpoint" disabled={directory.endpoints.length === 1} value={endpoint} onChange={e => {
            setEndpoint(e.target.value); resetModels();
          }}>{directory.endpoints.map(url => <option key={url} value={url}>{url === base ? "OpenAI · " : ""}{url}</option>)}</select></label>
          {onLocal && <small>{t("catalog.dshCloudHost")} <button className="friends-text" data-testid="cloud-local" type="button" onClick={onLocal}>{t("catalog.dshShortcut")}</button></small>}
          <label>API Key<input data-testid="cloud-key" type="password" autoComplete="off" spellCheck={false} placeholder="sk-…" value={secret}
            onChange={e => resetModels(e.target.value)} /></label>
        </>}
        <small>{label("Your Pile In server stores the key encrypted and sends messages to the provider.", "Pile In 服务器会加密保存密钥，并把对话发给模型服务商。", "Pile In 伺服器會加密儲存金鑰，並將對話傳給模型供應商。", "キーはサーバーで暗号化して保存し、会話はモデル提供元に送信します。")}</small>
        <ModelPicker key={revision} prefix="cloud" value={model} onChange={setModel} disabled={!connection && !secret.trim()}
          load={signal => call("models", credentials, signal)} />
        {model && <>
          <label>{label("Agent name", "Agent 名称", "Agent 名稱", "名前")}<input data-testid="cloud-name" maxLength={80} value={name}
            placeholder={model} onChange={e => setName(e.target.value)} /></label>
          <textarea data-testid="cloud-role" maxLength={3000} value={instructions} onChange={e => setInstructions(e.target.value)}
            placeholder={label("Instructions (optional)", "角色设定（选填）", "角色設定（選填）", "指示（任意）")} />
          <button type="button" className="friends-button primary" data-testid="cloud-create" onClick={() => void run(async () => {
            const result = await call<Directory>("create", { ...credentials, name: name.trim() || model.slice(0, 80), model, instructions: instructions.trim(), clientId: key() });
            reset(); setDirectory(result); setAgent(result.agents.find(a => a.id === result.created)); setMode("chat");
          })}>{label("Create and chat", "创建并聊天", "建立並聊天", "作成してチャット")}</button>
        </>}
      </>}
      {mode === "chat" && agent && <>
        <small>{agent.model}</small>
        <div ref={end} className="cloud-history" role="log" data-testid="cloud-history">
          {turns.map(turn => <div key={turn.client}><p>{turn.question}</p><p>{turn.answer === null ? "…" : turn.answer || failure}</p></div>)}
        </div>
        <form className="cloud-row" onSubmit={event => {
          event.preventDefault();
          if (!text.trim() || pending) return;
          void run(async () => {
            const result = await call<{ turns: Turn[] }>("send", { agentId: agent.id, text, clientId: key() });
            setTurns(result.turns); setText("");
          });
        }}>
          <input data-testid="cloud-message" value={text} maxLength={8000} onChange={e => setText(e.target.value)}
            placeholder={label("Message", "发送消息", "傳送訊息", "メッセージ")} />
          <button type="submit" className="friends-button primary" data-testid="cloud-send" disabled={pending || !text.trim()}
            aria-label={label("Send", "发送", "傳送", "送信")}><Send size={16} /></button>
        </form>
        <details><summary>{label("Manage Agent", "管理 Agent", "管理 Agent", "Agent の管理")}</summary>
        <button type="button" className="friends-text cloud-delete" data-testid="cloud-delete" onClick={() => {
          if (!confirmDelete) { setConfirmDelete(true); return; }
          void run(async () => { setDirectory(await call<Directory>("delete", { agentId: agent.id })); reset(); });
        }}>{confirmDelete ? label("Delete chat and all shares?", "确认删除对话并收回所有分享？", "確認刪除對話並收回所有分享？", "会話と共有も削除しますか？") : remove}</button>
        </details>
      </>}
      {mode === "share" && agent && <>
        <select value={recipient} data-testid="cloud-friend" onChange={e => setRecipient(e.target.value)}>
          <option value="">{label("Choose a friend", "选择好友", "選擇好友", "友達を選択")}</option>
          {friends.map(f => <option key={f.code} value={f.code} disabled={shares.some(s => s.recipient === f.code && (!s.expiresAt || s.expiresAt > Date.now()) && s.renewable !== false)}>{f.name} · {f.code}</option>)}
        </select>
        <div className="cloud-row cloud-durations">{["1d", "7d", "30d", ""].map(value =>
          <button type="button" key={value} className="friends-button" data-testid={"cloud-duration-" + (value || "always")}
            aria-pressed={value === duration} onClick={() => setDuration(value)}>{value ? value === "1d" ? label("1 day", "1 天", "1 天", "1 日") : parseInt(value) + day : forever}</button>)}</div>
        <small>{label("You pay for all usage. No spending limit.", "费用由你承担，不设金额上限。", "費用由你負擔，不設金額上限。", "利用料金はあなたの負担です。上限はありません。")}</small>
        <button type="button" className="friends-button primary" data-testid="cloud-invite" disabled={!recipient} onClick={() => void run(async () => {
          setDirectory(await call<Directory>("share", { agentId: agent.id, recipient, clientId: key(), ...(duration && { shareDuration: duration }) }));
          setRecipient("");
        })}>{label("Send invitation", "发送名片", "傳送名片", "招待する")}</button>
        {shares.map(s => <div className="cloud-row cloud-grant" key={s.id} data-testid="cloud-grant">
          <strong>{friends.find(f => f.code === s.recipient)?.name ?? s.recipient}
            {s.requested && <small>{label("Renewal requested", "申请续期", "申請續期", "延長申請")}</small>}
            <small>{s.expiresAt ? new Date(s.expiresAt).toLocaleString() : forever}</small></strong>
          {s.renewable && <button type="button" className="friends-button" data-testid="cloud-renew" onClick={() => void run(async () =>
            setDirectory(await call<Directory>("renew", { agentId: agent.id, cardId: s.id, clientId: key(), expectedExpiresAt: s.expiresAt, shareDuration: "7d" }))) }>+7{day}</button>}
          <button type="button" className="friends-button" data-testid="cloud-revoke" onClick={() => void run(async () =>
            setDirectory(await call<Directory>("revoke", { agentId: agent.id, cardId: s.id }))) }>{label("Revoke", "收回", "收回", "取り消す")}</button>
        </div>)}

      </>}
      {busy && <progress />}
      {error && <p role="alert" className="friends-error">{error}</p>}
    </fieldset>
  </section>;
}
