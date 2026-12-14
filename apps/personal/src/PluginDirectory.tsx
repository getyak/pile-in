import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { BookOpen, Braces, CircleAlert, CircleSlash, Database, FileText, GitBranch, Globe, Plus, RefreshCw, Search, X } from "lucide-react";
import { useI18n } from "./use-i18n";
import { SkillCatalog, catalogCounts } from "./SkillCatalog";
import type { Contact } from "./types";
import "./plugin-directory.css";

const icons = {
  deepwiki: BookOpen, exa: Globe, notion: FileText, linear: CircleSlash,
  gitlab: GitBranch, sentry: CircleAlert, supabase: Database, github: Braces,
};
export function ToolIcon({ id }: { id: string }) {
  const Icon = Object.hasOwn(icons, id) ? icons[id as keyof typeof icons] : Braces;
  return <span className="plugin-symbol" data-tool={id}><Icon size={22} strokeWidth={1.8} /></span>;
}

type Entry = { id: string; name: string; saved: boolean; row: ReactNode; description?: string };
const views = { saved: "nav.pluginSaved", all: "nav.pluginAll", skills: "catalog.skills", packs: "catalog.packs", access: "nav.pluginAccess" } as const;
type View = keyof typeof views;

export function PluginDirectory({ inputRef, presets, custom, loading, busy, adding, onAdd, form, nango, access, onRefresh, feedback, feedbackKey, contacts, onDiscover, hasConnections }: {
  inputRef: RefObject<HTMLInputElement | null>; presets: Entry[]; custom: Entry[];
  loading: boolean; busy: boolean; adding: boolean; onAdd: (trigger: HTMLElement) => void;
  form: ReactNode; nango: (showAdd: boolean) => ReactNode; access: (query: string) => ReactNode; feedbackKey: string; onRefresh: () => void; feedback: ReactNode;
  contacts: Contact[]; onDiscover: () => void; hasConnections: boolean;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<View>(hasConnections ? "saved" : "all");
  const [query, setQuery] = useState("");
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { body.current?.scrollTo(0, 0); }, [feedbackKey]);
  useEffect(() => { if (adding) { setView("all"); setQuery(""); body.current?.scrollTo(0, 0); } }, [adding]);
  const needle = query.trim().toLowerCase();
  const placeholder = t(({ all: "nav.pluginSearch", saved: "catalog.searchSaved", skills: "catalog.searchSkill",
    packs: "catalog.searchPack", access: "catalog.searchAccess" } as const)[view]);
  const showNango = view === "all" && (adding || (!!needle && t("integrations.nango.action.toggle").toLowerCase().includes(needle)));
  const groups = [
    { id: "custom", title: t("nav.pluginCustom"), entries: custom },
    { id: "mcp", title: t("nav.pluginTools"), entries: presets, hint: t("connections.tools.intro") },
  ].map(group => ({ ...group, entries: group.entries.filter(item =>
    (view !== "saved" || item.saved) && [item.name, item.description, group.title, group.id].some(value => value?.toLowerCase().includes(needle))) }));
  const counts: Partial<Record<View, number>> = {
    ...catalogCounts,
    ...(!loading && { all: custom.length + presets.length, saved: custom.length + presets.filter(item => item.saved).length }),
  };
  const show = (next: View, search = "") => {
    setView(next);
    setQuery(search);
    body.current?.scrollTo(0, 0);
  };

  return <section className="plugin-directory connections" data-testid="im-plugins" aria-label={t("nav.plugins")}>
    <header className="plugin-head">
      <div className="plugin-top">
        <h1>{t("nav.plugins")}</h1>
        <button className="im-icon" type="button" disabled={busy} data-testid="im-plugins-refresh" onClick={onRefresh}
          aria-label={t("mcp.refresh")} title={t("mcp.refresh")}><RefreshCw size={16} /></button>
      </div>
      <div className="catalog-search-row">
        <label className="plugin-search"><Search size={17} aria-hidden="true" />
          <input type="search" ref={inputRef} data-testid="im-plugins-search" placeholder={placeholder}
            aria-label={placeholder} value={query} onChange={event => {
              setQuery(event.target.value);
              body.current?.scrollTo(0, 0);
            }} />
        </label>
        <button type="button" className="plugin-add" data-testid="personal-add-mcp" aria-expanded={adding} disabled={busy}
          onClick={event => { if (!adding) show("all"); onAdd(event.currentTarget); }}>
          {adding ? <X size={16} /> : <Plus size={16} />}{adding ? t("common.cancel") : t("nav.pluginAdd")}
        </button>
      </div>
      <div className="plugin-views" role="group" aria-label={t("nav.plugins")}>
        {(Object.keys(views) as View[]).map(id => <button type="button" key={id} data-testid={`im-plugins-${id}`}
          aria-pressed={view === id} onClick={event => { if (adding && id !== "all") onAdd(event.currentTarget); show(id); }}>{t(views[id])}
          {counts[id] !== undefined && <small>{counts[id]}</small>}</button>)}
      </div>
    </header>
    <div className="plugin-scroll" ref={body} data-testid="im-plugins-scroll">
      <div className="plugin-content">
        {form && <div className="plugin-form"><h2>{t("connections.add.mcp")}</h2>{form}</div>}
        <div hidden={view !== "all" && view !== "saved"}>{nango(showNango)}</div>
        {feedback}
        <div hidden={view !== "access"}>{access(needle)}</div>
        {view === "skills" || view === "packs" ? <SkillCatalog view={view} contacts={contacts} query={needle}
          tools={presets} onConnect={name => show("all", name)} onDiscover={onDiscover} />
        : view !== "access" && <>
          {loading && <p role="status">{t("common.loading")}</p>}
          {!loading && !showNango && !groups.some(group => group.entries.length) && <div className="plugin-empty" data-testid="im-plugins-empty">
            <p role="status">{needle ? t("chatlist.empty.search") : t("nav.pluginEmpty")}</p>
            <button className="im-text-button" type="button" onClick={() => show("all")}>{t("nav.pluginAll")}</button>
          </div>}
          {groups.map(group => group.entries.length > 0 && <section key={group.id} data-testid={`im-plugins-group-${group.id}`}>
            <h2>{group.title}</h2>
            {group.hint && <p className="plugin-hint">{group.hint}</p>}
            <div className={`plugin-grid plugin-${group.id}`}>
              {group.entries.map(entry => <div key={entry.id} className="plugin-entry" data-testid={`im-plugin-${group.id}-${entry.id}`}>{entry.row}</div>)}
            </div>
          </section>)}
        </>}
      </div>
    </div>
  </section>;
}
