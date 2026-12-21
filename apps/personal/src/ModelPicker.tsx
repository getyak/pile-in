import { useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, LoaderCircle, RefreshCw } from "lucide-react";
import { RequestError } from "./api";
import { useI18n } from "./use-i18n";
import "./model-picker.css";

export function modelListError(cause: unknown) {
  const code = cause instanceof RequestError ? cause.code : "";
  if (code === "model_auth" || code === "invalid_bearer_token" || code === "missing_key") return "catalog.dshAuth";
  if (code === "model_path" || code === "invalid_endpoint") return "catalog.dshPath";
  if (code === "model_rate") return "catalog.dshRate";
  return "catalog.dshUnavailable";
}

// Remount on every credential/route change, including switching back to the same URL.
// The desktop bridge cannot cancel an in-flight IPC request, so also ignore late results.
export function ModelPicker({ prefix, value, onChange, disabled, load }: {
  prefix: "dsh" | "cloud"; value: string; onChange: (id: string) => void; disabled: boolean;
  load: (signal: AbortSignal) => Promise<{ models: string[] }>;
}) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [manual, setManual] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ReturnType<typeof modelListError> | "catalog.dshEmpty">();
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  const refresh = async () => {
    if (loading || disabled) return;
    const controller = new AbortController();
    request.current = controller;
    setAll(false); setLoading(true); setError(undefined); setModels([]); onChange(""); setQuery("");
    try {
      const result = await load(controller.signal);
      if (controller.signal.aborted) return;
      if (!result.models.length) { setError("catalog.dshEmpty"); return; }
      setModels(result.models);
      setOpen(result.models.length > 1);
      if (result.models.length === 1) onChange(result.models[0]!);
    } catch (cause) {
      if (!controller.signal.aborted) setError(modelListError(cause));
    } finally { if (!controller.signal.aborted) setLoading(false); }
  };
  const filtered = models.filter(id => id.toLowerCase().includes(query.trim().toLowerCase()));
  const shortlist = !all && !query.trim() && filtered.length > 6;
  const choices = shortlist ? [...new Set([...(value && filtered.includes(value) ? [value] : []), ...filtered])].slice(0, 4) : filtered;
  const choose = (id: string) => { onChange(id); setOpen(false); setQuery(""); };
  return <div className="model-picker">
    <div className="model-caption">
      <span>{t("catalog.dshModel")}</span>
      {!manual && !!models.length && open && !value && <button type="button" data-testid={prefix + "-reload"} onClick={() => void refresh()} aria-label={t("catalog.dshLoad")}><RefreshCw size={14}/></button>}
      {prefix === "dsh" && <button type="button" data-testid="dsh-manual" disabled={loading}
        onClick={() => { setManual(!manual); setError(undefined); onChange(""); setOpen(true); setQuery(""); }}>
        {t(manual ? "catalog.dshList" : "catalog.dshManual")}</button>}
    </div>
    {manual ? <input data-testid="dsh-model" aria-label={t("catalog.dshModel")} required value={value}
      autoComplete="off" placeholder="Model ID" spellCheck={false} onChange={e => onChange(e.target.value)} /> :
    !models.length ? <button className="model-load" type="button" disabled={disabled || loading} data-testid={prefix + "-load"}
      onClick={() => void refresh()} aria-busy={loading}>
      {loading ? <LoaderCircle className="working" size={15}/> : <RefreshCw size={15}/>}{t("catalog.dshLoad")}
    </button> : <>
      {(!open || value) && <div className="model-current">
        <button type="button" data-testid={prefix + "-model"} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span>{value || t("catalog.dshPick")}</span><ChevronDown size={15}/>
        </button>
        <button type="button" data-testid={prefix + "-reload"} onClick={() => void refresh()} aria-label={t("catalog.dshLoad")}><RefreshCw size={15}/></button>
      </div>}
      {open && <div className="model-options" onKeyDown={e => {
        if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
      }}>
        {models.length > 6 && <input type="search" data-testid={prefix + "-search"} aria-label={t("catalog.dshPick")}
          placeholder={t("catalog.dshFilter")} value={query} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (filtered[0]) choose(filtered[0]); } }}/>}
        <div>
          {choices.map(id => <button type="button" data-testid={prefix + "-option-" + id} key={id}
            aria-pressed={id === value} onClick={() => choose(id)}><span>{id}</span>{id === value && <Check size={15}/>}</button>)}
          {shortlist && <button type="button" data-testid={prefix + "-more"} onClick={() => setAll(true)}>{t("agentprofile.model.more")}</button>}
          {!filtered.length && <small role="status">{t("catalog.dshNoMatch")}</small>}
        </div>
      </div>}
    </>}
    {error && <small role="alert" data-testid={prefix + "-load-error"}>{t(error)}</small>}
  </div>;
}
