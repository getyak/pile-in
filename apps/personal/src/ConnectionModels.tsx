import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, LoaderCircle, RefreshCw, Search, Settings2 } from "lucide-react";
import { api } from "./api";
import { modelListError } from "./ModelPicker";
import { useI18n } from "./use-i18n";

type Profile = { id: string; connectionId?: string; model: string; url: string };
type Listing = { models: string[]; createdAt?: Record<string, string> };

// A short, renderer-only history for comparison. Never use it as a list of
// available models or retain provider replies, credentials or partial results.
const lastListings = new Map<string, Set<string>>();
function compareListing(connection: string, models: string[]) {
  const previous = lastListings.get(connection);
  lastListings.delete(connection);
  if (models.length <= 2000) lastListings.set(connection, new Set(models));
  if (lastListings.size > 12) lastListings.delete(lastListings.keys().next().value!);
  return new Set(previous ? models.filter(id => !previous.has(id)) : []);
}

export function sameModelConnection(a: Profile, b: Profile) {
  return a.url === b.url && (a.connectionId ?? a.id) === (b.connectionId ?? b.id);
}

// Mounted only for the current chat's connection. Other connections stay in
// settings, behind the existing choice about where to send conversation history.
export function ConnectionModels({ current, profiles, busy, error, onManage, onSwitch }: {
  current: Profile; profiles: Profile[]; busy: boolean; error: string;
  onManage: () => void; onSwitch: (model: string) => void;
}) {
  const { t } = useI18n();
  const [revision, setRevision] = useState(0);
  const connection = current.connectionId ?? current.id;
  const [listing, setListing] = useState<Listing & { added: Set<string> }>();
  const [expanded, setExpanded] = useState(false);
  const [failure, setFailure] = useState<ReturnType<typeof modelListError> | "catalog.dshEmpty">();
  const [query, setQuery] = useState("");
  const [choice, setChoice] = useState("");
  const results = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const apply = useRef<HTMLButtonElement>(null);
  const loading = !listing && !failure;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void api<Listing>("/model-profiles/discover", { sourceId: current.id }, "POST", signal).then(data => {
      if (signal.aborted) return;
      if (!data.models.length) setFailure("catalog.dshEmpty");
      else setListing({ ...data, added: compareListing(connection, data.models) });
    }).catch(cause => { if (!signal.aborted) setFailure(modelListError(cause)); });
    return () => controller.abort();
  }, [current.id, connection, revision]);

  const saved = new Set(profiles.filter(m => sameModelConnection(m, current)).map(m => m.model));
  const trimmed = query.trim();
  const filter = trimmed.toLowerCase();
  const exact = trimmed !== current.model && (saved.has(trimmed) || listing?.models.includes(trimmed)) ? trimmed : "";
  const matches = (id: string) => id !== exact && id.toLowerCase().includes(filter);
  const verified = [...saved].filter(id => id !== current.model && matches(id));
  const available = listing?.models.filter(id => !saved.has(id) && matches(id)) ?? [];
  const compact = verified.length > 2 && !expanded && !trimmed && !!available.length;
  const added = available.filter(id => listing?.added.has(id));
  const other = available.filter(id => !listing?.added.has(id));
  const manual = /^[a-zA-Z0-9._:/+@-]{1,200}$/.test(trimmed) && !exact && !saved.has(trimmed);
  const pick = (id: string) => {
    if (saved.has(id)) onSwitch(id);
    else setChoice(id);
  };
  const manualOption = manual && <button type="button" data-testid="dsh-quick-manual" disabled={busy}
    aria-pressed={choice === trimmed} onClick={() => pick(trimmed)}>
    <span>{trimmed}</span><small>{t("catalog.dshManual")}</small>
  </button>;
  const savedOption = (id: string) => <button key={id} type="button" data-testid={"dsh-quick-saved-" + id}
    disabled={busy} onClick={() => pick(id)}>
    <span>{id}</span><small>{t("catalog.dshVerified")}</small>
  </button>;
  const options = (ids: string[]) => ids.map(id => <button key={id} type="button" data-testid={"dsh-quick-option-" + id}
    aria-pressed={choice === id} disabled={busy} onClick={() => pick(id)}>
    <span>{id}</span>
    {choice === id ? <Check size={16}/> : typeof listing?.createdAt?.[id] === "string" && <time>{listing.createdAt[id]}</time>}
  </button>);
  return <div className="dsh-quick" data-testid="dsh-quick" onKeyDown={event => {
    // Search moves focus to the confirmation button. A held key must never
    // carry that same press into a potentially billable verification.
    if (event.key === "Enter" && event.repeat) { event.preventDefault(); return; }
    if (event.nativeEvent.isComposing || busy) return;
    if (event.key === "Escape" && (choice || query)) {
      event.preventDefault();
      event.stopPropagation();
      if (choice) setChoice("");
      else setQuery("");
      search.current?.focus();
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = [search.current, ...results.current!.querySelectorAll("button")];
    const index = rows.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    rows[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
  }}>
    <div className="dsh-quick-source">
      <Check size={17} aria-hidden="true"/>
      <span><strong dir="auto">{current.model}</strong><small dir="ltr">{current.url}</small></span>
      <button type="button" className="im-icon" data-testid="dsh-quick-reload" aria-label={t("catalog.dshLoad")}
        disabled={busy || loading} aria-busy={loading} onClick={() => {
          setListing(undefined); setFailure(undefined); setChoice(""); setRevision(n => n + 1);
        }}>
        {loading ? <LoaderCircle className="working" size={17}/> : <RefreshCw size={16}/>}
      </button>
    </div>
    <label className="dsh-quick-search">
      <Search size={16} aria-hidden="true"/>
      <input ref={search} type="search" data-testid="dsh-quick-search" disabled={busy} value={query}
        spellCheck={false} autoComplete="off" aria-label={t("catalog.dshFind")} placeholder={t("catalog.dshFind")}
        onChange={e => { setQuery(e.target.value); setChoice(""); results.current?.scrollTo(0, 0); }}
        onKeyDown={e => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing || e.repeat) return;
          e.preventDefault();
          // During an outage a typed ID could be an exact match we cannot
          // list yet. Never commit a partial saved match on its behalf.
          const first = !listing && manual ? trimmed :
            exact || verified[0] || added[0] || other[0] || (manual ? trimmed : "");
          if (!first || !trimmed || trimmed === current.model) return;
          pick(first);
          if (!saved.has(first)) requestAnimationFrame(() => apply.current?.focus());
        }}/>
    </label>
    <div className="dsh-quick-results" ref={results}>
      {!listing && manualOption}
      {exact && (saved.has(exact) ? savedOption(exact) : options([exact]))}
      {(compact ? verified.slice(0, 2) : verified).map(savedOption)}
      {compact && <button type="button" data-testid="dsh-quick-more" disabled={busy} onClick={() => setExpanded(true)}>
        <small>{t("agentprofile.model.more")}</small>
      </button>}
      {loading && <small role="status">{t("catalog.dshLoading")}</small>}
      {failure && <small role="alert" data-testid="dsh-quick-error">{t(failure)}</small>}
      {!!added.length && <small data-testid="dsh-quick-new">{t("catalog.dshAdded")}</small>}
      {options(added)}
      {!!other.length && <small>{t(other.some(id => listing?.createdAt?.[id]) ? "catalog.dshNewest" : "catalog.dshAvailable")}</small>}
      {options(other)}
      {listing && manualOption}
      {!loading && !failure && !verified.length && !available.length && !exact && !manual &&
        <small role="status">{t(trimmed ? "catalog.dshNoMatch" : "catalog.dshOnlyCurrent")}</small>}
    </div>
    <div className="dsh-quick-bottom">
      {error && <small role="alert" data-testid="dsh-error">{error}</small>}
      {choice && !saved.has(choice) && <>
        <strong dir="auto">{choice}</strong>
        <small>{t("catalog.dshBillable")}</small>
        <button ref={apply} className="dsh-primary" type="button" data-testid="dsh-quick-apply" disabled={busy} onClick={() => onSwitch(choice)}>
          {busy ? <><LoaderCircle className="working" size={15}/>{t("catalog.dshTesting")}</> : <>{t("catalog.dshTestSwitch")}<ArrowRight size={16}/></>}
        </button>
      </>}
      {(!choice || saved.has(choice)) && <small>{t("catalog.dshScope")}</small>}
      <button type="button" className="im-text-button" data-testid="dsh-manage" disabled={busy} onClick={onManage}>
        <Settings2 size={15}/>{t("catalog.dshManage")}
      </button>
    </div>
  </div>;
}
