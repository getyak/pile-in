import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ChevronRight, Link2, Plus, RefreshCw, Search, X } from "lucide-react";
import { useI18n } from "./use-i18n";
import { SkillCatalog, catalogCounts } from "./SkillCatalog";
import { categories, matchesService, SourcePicker, sources, type Category, type Preset, type Source } from "./ToolDirectory";
import type { Contact } from "./types";
import "./plugin-directory.css";

type Entry = Pick<Preset, "id" | "name" | "category" | "registry"> & {
  description?: string; connectionId?: string | null; connectionName?: string; saved: boolean; row: (manage: () => void) => ReactNode;
};
const views = { all: "nav.discover", saved: "nav.pluginSaved", history: "catalog.history", access: "nav.pluginAccess",
  skills: "catalog.skills", packs: "catalog.packs" } as const;
type View = keyof typeof views;
const sections = ["official", "community", "custom"] as const;

export function PluginDirectory({ inputRef, presets, custom, loading, busy, refreshing = false, adding, onAdd, form, nango, access, onRefresh, feedback, feedbackKey, contacts, onDiscover }: {
  inputRef: RefObject<HTMLInputElement | null>; presets: Entry[]; custom: Entry[];
  loading: boolean; busy: boolean; refreshing?: boolean; adding: boolean; onAdd: (trigger: HTMLElement) => void;
  form: ReactNode; nango: (showAdd: boolean) => ReactNode; access: (query: string, history: boolean, targetId?: string) => ReactNode;
  feedbackKey: string; onRefresh: () => void; feedback: ReactNode;
  contacts: Contact[]; onDiscover: () => void;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<View>("all");
  const [query, setQuery] = useState("");
  const [targetId, setTargetId] = useState<string>();
  const [category, setCategory] = useState<Category>("any");
  const [source, setSource] = useState<Source>("all");
  const body = useRef<HTMLDivElement>(null);
  const needle = query.trim().toLowerCase();
  const browse = view === "all" || view === "saved";
  const placeholder = t(({ all: "catalog.find", saved: "catalog.searchSaved", history: "catalog.find", skills: "catalog.searchSkill",
    packs: "catalog.searchPack", access: "catalog.searchAccess" } as const)[view]);
  const show = (next: View, search = "") => {
    setTargetId(undefined);
    setView(next);
    setQuery(search);
    setCategory("any");
    setSource("all");
  };
  useEffect(() => { body.current?.scrollTo(0, 0); }, [feedbackKey, view, query, category, source, adding]);
  useEffect(() => { if (adding) { show("all"); setSource("custom"); } }, [adding]);
  const customSetup = view === "all" && (adding || source === "custom" || (source === "all" && (needle === "nango" || needle === "mcp")));
  const counts: Partial<Record<View, number>> = {
    ...catalogCounts, ...(!loading && { saved: custom.length + presets.filter(item => item.saved).length }),
  };
  const groups = sections.filter(id => source === "all" || source === id).map(id => {
    const list = id === "custom" ? custom : presets.filter(item => Boolean(item.registry) === (id === "community"));
    const entries = list.filter(item => (view !== "saved" || item.saved) && matchesService(item, needle, category));
    // Keep all three sources within reach, even as the reviewed list grows.
    const compact = view === "all" && source === "all" && !needle && category === "any" && entries.length > 6;
    return { id, count: entries.length, entries: compact ? entries.slice(0, 6) : entries, compact };
  });
  const pickSource = (value: Source) => {
    setSource(value);
    if (value === "custom") setCategory("any");
  };

  return <section className="plugin-directory connections" data-testid="im-plugins" aria-label={t("nav.plugins")}>
    <header className="plugin-head">
      <div className="plugin-top">
        <h1>{t("nav.plugins")}</h1>
        <button className="im-icon" type="button" disabled={busy} data-testid="im-plugins-refresh" onClick={onRefresh}
          aria-busy={refreshing || undefined} aria-label={t("mcp.refresh")} title={t("mcp.refresh")}><RefreshCw size={16} className={refreshing ? "working" : undefined} /></button>
        <button type="button" className="plugin-add" data-testid="personal-add-mcp" aria-expanded={adding} disabled={busy}
          onClick={event => { show("all"); onAdd(event.currentTarget); }}>
          {adding ? <X size={16} /> : <Plus size={16} />}{adding ? t("common.cancel") : t("nav.pluginAdd")}
        </button>
      </div>
      <div className="plugin-views" role="group" aria-label={t("nav.plugins")}>
        {(Object.keys(views) as View[]).map(id => <button type="button" key={id} data-testid={`im-plugins-${id}`}
          aria-pressed={view === id} onClick={event => { if (adding) onAdd(event.currentTarget); show(id); }}>{t(views[id])}
          {counts[id] !== undefined && <small>{counts[id]}</small>}</button>)}
      </div>
      {!adding && <div className="catalog-search-row">
        <label className="plugin-search"><Search size={17} aria-hidden="true" />
          <input type="search" ref={inputRef} data-testid="im-plugins-search" placeholder={placeholder}
            aria-label={placeholder} value={query} onChange={event => { setTargetId(undefined); setQuery(event.target.value); }} />
        </label>
        {browse && <SourcePicker value={source} onChange={pickSource} testId="im-plugins-source" />}
      </div>}
      {browse && source !== "custom" && !adding && <div className="tool-categories">
        {(Object.keys(categories) as Category[]).map(id => <button key={id} type="button" aria-pressed={category === id}
          data-testid={`im-plugins-category-${id}`} onClick={() => setCategory(id)}>{t(categories[id])}</button>)}
      </div>}
    </header>
    <div className="plugin-scroll" ref={body} data-testid="im-plugins-scroll">
      <div className="plugin-content">
        {feedback}
        {form && <div className="plugin-form"><h2>{t("connections.add.mcp")}</h2>{form}</div>}
        <div hidden={!browse || (source !== "all" && source !== "custom")}>
          {customSetup && !adding && <><h2>{t("catalog.custom")}</h2><p className="plugin-hint">{t("catalog.customHint")}</p></>}
          <div className={customSetup && !adding ? "custom-options" : undefined}>
            {customSetup && !adding && <button type="button" disabled={busy} data-testid="im-plugins-add-address"
              onClick={event => onAdd(event.currentTarget)}><Link2 size={19} />{t("connections.add.mcp")}<ChevronRight size={16} /></button>}
            {nango(customSetup)}
          </div>
        </div>
        <div hidden={view !== "access" && view !== "history"}>{access(needle, view === "history", targetId)}</div>
        {view === "skills" || view === "packs" ? <SkillCatalog view={view} contacts={contacts} query={needle}
          tools={presets} onConnect={name => show("all", name)} onDiscover={onDiscover} />
        : browse && <>
          {loading && <p role="status">{t("common.loading")}</p>}
          {!loading && (!customSetup || (source === "custom" && needle && !["mcp", "nango"].includes(needle))) && !groups.some(group => group.count) && <div className="plugin-empty" data-testid="im-plugins-empty">
            <p role="status">{needle || category !== "any" || source !== "all" ? t("chatlist.empty.search") : t("nav.pluginEmpty")}</p>
            <button className="im-text-button" type="button" onClick={() => show("all", view === "saved" ? query : "")}>
              {view === "saved" ? t("catalog.browse") : t("catalog.reset")}
            </button>
          </div>}
          {groups.map(({ id, count, entries, compact }) => {
            const addCustom = id === "custom" && view === "all" && !customSetup && category === "any" && !needle;
            if (!count && !addCustom) return null;
            const kind = id === "custom" ? "custom" : "mcp";
            return <section key={id} data-testid={`im-plugins-group-${id}`}>
              <div className="directory-label">
                <h2>{id === "custom" && customSetup ? t("nav.pluginSaved") : t(sources[id])}{count > 0 && <small>{count}</small>}</h2>
                {compact && <button type="button" data-testid={`im-plugins-more-${id}`} onClick={() => pickSource(id)}>
                  {t("catalog.showAll", { count })}<ChevronRight size={14} />
                </button>}
                {addCustom && <button type="button" data-testid="im-plugins-add-custom" disabled={busy}
                  onClick={() => pickSource("custom")}>{t("nav.pluginAdd")}<ChevronRight size={14} /></button>}
              </div>
              {id === "official" && view === "all" && <p className="plugin-hint">{t("catalog.verified")}</p>}
              {id === "community" && <p className="plugin-hint">{t("catalog.origin")}</p>}
              {addCustom && <p className="plugin-hint">{t("catalog.customHint")}</p>}
              {!!count && <div className={`plugin-grid plugin-${kind}`}>
                {entries.map(entry => <div key={entry.id} className="plugin-entry" data-testid={`im-plugin-${kind}-${entry.id}`}>
                  {entry.row(() => { show("access", entry.connectionName || entry.name); setTargetId(entry.connectionId ?? undefined); })}
                </div>)}
              </div>}
            </section>;
          })}
        </>}
      </div>
    </div>
  </section>;
}
