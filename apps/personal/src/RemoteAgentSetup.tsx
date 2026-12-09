import { useEffect, useRef, useState } from "react";
import { ArrowRight, Loader2, X } from "lucide-react";
import { api, key, RequestError } from "./api";
import type { RemoteAgentEntry } from "./assistant-management-types";
import type { Connection } from "./types";

type Preview = {
  type: "a2a"; name: string; description?: string; url: string; previewKey: string;
  requiresAuth?: boolean; paymentDeclared?: boolean; connectionId?: string;
};

export function RemoteAgentSetup({ entry, onClose, onOpen }: {
  entry?: RemoteAgentEntry; onClose: () => void;
  onOpen: (id: string, current: () => boolean) => Promise<void>;
}) {
  const [url, setUrl] = useState(entry?.url || "");
  const [token, setToken] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [authRequired, setAuthRequired] = useState(Boolean(entry?.requiresAuth));
  const [busy, setBusy] = useState(false);
  const confirmation = useRef<{ receipt: string; id: string } | null>(null);
  const active = useRef(true), lock = useRef(false);
  const address = useRef<HTMLInputElement>(null), tokenInput = useRef<HTMLInputElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    active.current = true;
    if (entry?.requiresAuth) tokenInput.current?.focus();
    else if (entry) primary.current?.focus();
    else address.current?.focus();
    return () => { active.current = false; };
  }, [entry]);

  const changeAddress = (value: string) => {
    setUrl(value);
    setToken("");
    setAuthRequired(false);
    setPreview(null);
    setError("");
    confirmation.current = null;
  };

  const submit = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setError("");
    const body = { url: url.trim(), ...(token ? { token } : {}) };
    try {
      if (!preview) {
        const result = await api<Preview>("/integrations/preview", { ...body, expectedType: "a2a" });
        if (!active.current) return;
        setAuthRequired(Boolean(result.requiresAuth));
        if (result.requiresAuth && !token) {
          setError("此服务需要访问令牌。");
          tokenInput.current?.focus();
          return;
        }
        setPreview(result);
      } else {
        let id = preview.connectionId;
        if (!id) {
          if (confirmation.current?.receipt !== preview.previewKey) confirmation.current = { receipt: preview.previewKey, id: key() };
          const connection = await api<Connection>("/integrations/connect", { ...body, previewKey: preview.previewKey, clientId: confirmation.current.id });
          if (!active.current) return;
          id = connection.id;
          setPreview({ ...preview, connectionId: id });
          setToken("");
        }
        await onOpen(id, () => active.current);
      }
    } catch (failure) {
      if (!active.current) return;
      if (failure instanceof RequestError && ["integration_auth_required", "integration_auth_rejected", "integration_preview_changed"].includes(failure.code)) {
        setPreview(null); confirmation.current = null;
        if (failure.code !== "integration_preview_changed") setAuthRequired(true);
      }
      setError(failure instanceof Error ? failure.message : "暂时无法连接，请重试。");
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  };

  return <form className="im-directory-connect" data-testid="im-directory-connect" onSubmit={event => { event.preventDefault(); void submit(); }}>
    <div className="im-directory-connect-heading">
      <strong>{preview?.name || entry?.name || "连接远端 Agent"}</strong>
      <button type="button" className="im-icon" onClick={onClose} disabled={busy} aria-label="关闭连接表单" data-testid="im-directory-connect-close"><X size={16} /></button>
    </div>
    {preview ? <div className="im-directory-preview" data-testid="im-directory-preview">
      <small>{new URL(preview.url).host}{(preview.requiresAuth || token) && " · 使用访问令牌"}{preview.paymentDeclared && " · 服务声明可能收费"}</small>
      {preview.description && <p>{preview.description}</p>}
      {!preview.connectionId && <button type="button" className="im-text-button" disabled={busy} onClick={() => setPreview(null)} data-testid="im-directory-connect-edit">修改连接信息</button>}
    </div> : <>
      <label>A2A 地址<input ref={address} type="url" spellCheck={false} autoComplete="off" placeholder="https://…" data-testid="im-directory-connect-url" required readOnly={Boolean(entry)} disabled={busy} value={url} onChange={event => changeAddress(event.target.value)} /></label>
      <label>访问令牌{authRequired ? "" : "（可选）"}<input ref={tokenInput} type="password" autoComplete="new-password" spellCheck={false} data-testid="im-directory-connect-token" maxLength={8000} disabled={busy} value={token} onChange={event => setToken(event.target.value)} /></label>
    </>}
    {error && <p className="im-error" role="alert" data-testid="im-directory-connect-error">{error}</p>}
    <div className="im-directory-connect-action">
      <button ref={primary} className="im-primary" disabled={busy || !url.trim() || (!preview && authRequired && !token)} data-testid="im-directory-connect-submit">
        {busy && <Loader2 size={14} className="working" />}
        {preview ? preview.connectionId ? "打开聊天" : "连接并聊天" : "检查连接"}{!busy && <ArrowRight size={14} />}
      </button>
    </div>
  </form>;
}
