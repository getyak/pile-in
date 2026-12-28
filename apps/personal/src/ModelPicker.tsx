import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, LoaderCircle, RefreshCw } from "lucide-react";
import { RequestError } from "./api";
import { useI18n } from "./use-i18n";
import "./model-picker.css";

const shortListSize = 4;

export function modelListError(cause: unknown) {
  const code = cause instanceof RequestError ? cause.code : "";
  if (code === "model_auth" || code === "invalid_bearer_token" || code === "missing_key") return "catalog.dshAuth";
  if (code === "model_path" || code === "invalid_endpoint") return "catalog.dshPath";
  if (code === "model_rate") return "catalog.dshRate";
  return "catalog.dshUnavailable";
}

// Remount on every credential/route change, including switching back to the same URL.
// The desktop bridge cannot cancel an in-flight IPC request, so also ignore late results.
export function ModelPicker({ prefix, value, onChange, disabled, load, autoLoad }: {
  prefix: "dsh" | "cloud"; value: string; onChange: (id: string) => void; disabled: boolean;
  autoLoad?: "saved" | "paste";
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
  const retryChoice = useRef("");
  const trigger = useRef<HTMLButtonElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const loadButton = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<"trigger" | "options" | "manual" | "more" | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  useLayoutEffect(() => {
    const next = focusNext.current;
    focusNext.current = null;
    if (next === "trigger") trigger.current?.focus();
    if (next === "manual") field.current?.focus();
    if (next === "options") {
      (options.current?.querySelector<HTMLElement>("input, button") ?? loadButton.current)?.focus();
    }
    if (next === "more") options.current?.querySelectorAll("button")[shortListSize]?.focus();
  });
  const refresh = async () => {
    if (request.current || disabled) return;
    const controller = new AbortController();
    request.current = controller;
    // Keep a choice through transient discovery failures for this connection
    // only. Don't enable Save until the provider confirms the model again.
    if (value) retryChoice.current = value;
    // Reload replaces the focused icon with the loading button.
    if (models.length) focusNext.current = "options";
    setAll(false); setLoading(true); setError(undefined); setModels([]); onChange(""); setQuery("");
    try {
      const result = await load(controller.signal);
      if (controller.signal.aborted) return;
      if (!result.models.length) { setError("catalog.dshEmpty"); return; }
      // A slow provider must not move focus back from a different field.
      if (document.activeElement === loadButton.current) {
        focusNext.current = result.models.length > 1 ? "options" : "trigger";
      }
      setModels(result.models);
      setOpen(result.models.length > 1);
      if (result.models.length === 1) onChange(result.models[0]!);
      else if (retryChoice.current && result.models.includes(retryChoice.current)) onChange(retryChoice.current);
      retryChoice.current = "";
    } catch (cause) {
      if (!controller.signal.aborted) setError(modelListError(cause));
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  };
  const discover = useEffectEvent(() => {
    if (!manual && !models.length && !error) void refresh();
  });
  useEffect(() => {
    if (!autoLoad || disabled) return;
    const timer = window.setTimeout(discover, autoLoad === "saved" ? 0 : 450);
    return () => window.clearTimeout(timer);
  }, [autoLoad, disabled]);
  const filtered = models.filter(id => id.toLowerCase().includes(query.trim().toLowerCase()));
  const shortlist = !all && !query.trim() && filtered.length > 6;
  const ordered = models.length > 6 && !query.trim() && value && filtered.includes(value)
    ? [value, ...filtered.filter(id => id !== value)] : filtered;
  const choices = shortlist ? ordered.slice(0, shortListSize) : ordered;
  const collapse = () => { focusNext.current = "trigger"; setOpen(false); setQuery(""); };
  const expand = () => { focusNext.current = "options"; setOpen(true); };
  const choose = (id: string) => { onChange(id); collapse(); };
  return <div className="model-picker" onKeyDown={event => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing || manual || !open || !models.length) return;
    event.preventDefault(); event.stopPropagation(); collapse();
  }}>
    <div className="model-caption">
      <span>{t("catalog.dshModel")}</span>
      {!manual && !!models.length && open && !value && <button type="button" data-testid={prefix + "-reload"} onClick={() => void refresh()} aria-label={t("catalog.dshLoad")}><RefreshCw size={14}/></button>}
      {prefix === "dsh" && <button type="button" data-testid="dsh-manual"
        onClick={() => {
          request.current?.abort();
          request.current = null;
          setLoading(false);
          retryChoice.current = "";
          focusNext.current = manual ? "options" : "manual";
          setManual(!manual); setError(undefined); onChange(""); setOpen(true); setQuery("");
        }}>
        {t(manual ? "catalog.dshList" : "catalog.dshManual")}</button>}
    </div>
    {manual ? <input ref={field} data-testid="dsh-model" aria-label={t("catalog.dshModel")} required value={value}
      autoComplete="off" placeholder="Model ID" spellCheck={false} onChange={e => onChange(e.target.value)} /> :
    disabled && prefix === "dsh" ? <small>{t("catalog.dshPrompt")}</small> :
    !models.length ? <button ref={loadButton} className="model-load" type="button" disabled={disabled} aria-disabled={loading || undefined} data-testid={prefix + "-load"}
      onClick={() => void refresh()} aria-busy={loading}>
      {loading ? <LoaderCircle className="working" size={15}/> : <RefreshCw size={15}/>}{t(loading ? "catalog.dshLoading" : "catalog.dshLoad")}
    </button> : <>
      {(!open || value) && <div className="model-current">
        <button ref={trigger} type="button" data-testid={prefix + "-model"} aria-expanded={open} onClick={open ? collapse : expand}
          onKeyDown={event => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              if (open) options.current?.querySelector<HTMLElement>("input, button")?.focus();
              else expand();
            }
          }}>
          <span>{value || t("catalog.dshPick")}</span><ChevronDown size={15}/>
        </button>
        <button type="button" data-testid={prefix + "-reload"} onClick={() => void refresh()} aria-label={t("catalog.dshLoad")}><RefreshCw size={15}/></button>
      </div>}
      {open && <div className="model-options" ref={options} onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        const rows = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("input, button"));
        const index = rows.indexOf(e.target as HTMLElement);
        e.preventDefault();
        rows[index + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
      }}>
        {models.length > 6 && <input type="search" data-testid={prefix + "-search"} aria-label={t("catalog.dshPick")}
          placeholder={t("catalog.dshFilter")} value={query} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (choices[0]) choose(choices[0]);
          }}/>}
        <div>
          {choices.map(id => <button type="button" data-testid={prefix + "-option-" + id} key={id}
            aria-pressed={id === value} onClick={() => choose(id)}><span>{id}</span>{id === value && <Check size={15}/>}</button>)}
          {shortlist && <button type="button" data-testid={prefix + "-more"} onClick={() => {
            focusNext.current = "more"; setAll(true);
          }}>{t("agentprofile.model.more")}</button>}
          {!filtered.length && <small role="status">{t("catalog.dshNoMatch")}</small>}
        </div>
      </div>}
    </>}
    {error && <small role="alert" data-testid={prefix + "-load-error"}>{t(error)}</small>}
  </div>;
}
