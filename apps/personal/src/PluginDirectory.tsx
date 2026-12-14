import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { BookOpen, Braces, CircleAlert, CircleSlash, Database, FileText, GitBranch, Globe, Plus, RefreshCw, Search, X } from "lucide-react";
import { useI18n } from "./use-i18n";
import "./plugin-directory.css";

const icons = {
  deepwiki: BookOpen, exa: Globe, notion: FileText, linear: CircleSlash,
  gitlab: GitBranch, sentry: CircleAlert, supabase: Database, github: Braces,
};
export function ToolIcon({ id }: { id: string }) {
  const Icon = Object.hasOwn(icons, id) ? icons[id as keyof typeof icons] : Braces;
  return <span className="plugin-symbol" data-tool={id}><Icon size={22} strokeWidth={1.8} /></span>;
}

type Entry = { id: string; name: string; saved: boolean; row: ReactNode };
type View = "all" | "saved" | "access";
const views = { all: "nav.pluginAll", saved: "nav.pluginSaved", access: "nav.pluginAccess" } as const;

export function PluginDirectory({ inputRef, providers, presets, custom, loading, busy, adding, onAdd, form, nango, access, onRefresh, feedback, feedbackKey, nativeAvailable }: {
  inputRef: RefObject<HTMLInputElement | null>; providers: Entry[]; presets: Entry[]; custom: Entry[];
  loading: boolean; busy: boolean; adding: boolean; onAdd: (trigger: HTMLElement) => void;
  form: ReactNode; nango: ReactNode; access: (query: string) => ReactNode; feedbackKey: string; onRefresh: () => void; feedback: ReactNode; nativeAvailable: boolean;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<View>("all");
  const [query, setQuery] = useState("");
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { body.current?.scrollTo(0, 0); }, [feedbackKey]);
  const needle = query.trim().toLowerCase();
  const showNango = view === "all" && t("integrations.nango.action.toggle").toLowerCase().includes(needle);
  const groups = [
    { id: "custom", title: t("nav.pluginCustom"), entries: custom },
    { id: "mcp", title: t("nav.pluginTools"), entries: presets, hint: t("connections.tools.intro") },
    { id: "services", title: t("nav.pluginServices"), entries: providers, hint: t("connections.services.intro") },
  ].map(group => ({ ...group, entries: group.entries.filter(item =>
    (view !== "saved" || item.saved) && [item.name, group.title, group.id].some(value => value.toLowerCase().includes(needle))) }));
  const show = (next: View) => {
    setView(next);
    setQuery("");
    body.current?.scrollTo(0, 0);
  };

  return <section className="plugin-directory connections" data-testid="im-plugins" aria-label={t("nav.plugins")}>
    <header className="plugin-head">
      <div className="plugin-top">
        <h1>{t("nav.plugins")}</h1>
        <button className="im-icon" type="button" disabled={busy} data-testid="im-plugins-refresh" onClick={onRefresh}
          aria-label={t("mcp.refresh")} title={t("mcp.refresh")}><RefreshCw size={16} /></button>
        <button type="button" className="plugin-add" data-testid="personal-add-mcp" aria-expanded={adding} disabled={busy}
          onClick={event => { body.current?.scrollTo(0, 0); onAdd(event.currentTarget); }}>
          {adding ? <X size={16} /> : <Plus size={16} />}{adding ? t("common.cancel") : t("nav.pluginAdd")}
        </button>
      </div>
      <div className="plugin-controls">
        <div className="plugin-views" role="group" aria-label={t("nav.plugins")}>
          {(Object.keys(views) as View[]).map(id => <button type="button" key={id} data-testid={`im-plugins-${id}`}
            aria-pressed={view === id} onClick={() => show(id)}>{t(views[id])}</button>)}
        </div>
        <label className="plugin-search"><Search size={15} aria-hidden="true" />
          <input type="search" ref={inputRef} data-testid="im-plugins-search" placeholder={t("nav.pluginSearch")}
            aria-label={t("nav.pluginSearch")} value={query} onChange={event => {
              setQuery(event.target.value);
              body.current?.scrollTo(0, 0);
            }} />
        </label>
      </div>
    </header>
    <div className="plugin-scroll" ref={body} data-testid="im-plugins-scroll">
      <div className="plugin-content">
        {form && <div className="plugin-form">{form}</div>}
        {feedback}
        <div hidden={view !== "access"}>{access(needle)}</div>
        {view !== "access" && <>
          {loading && <p role="status">{t("common.loading")}</p>}
          {!loading && !showNango && !groups.some(group => group.entries.length) && <div className="plugin-empty" data-testid="im-plugins-empty">
            <p role="status">{needle ? t("chatlist.empty.search") : t("nav.pluginEmpty")}</p>
            <button className="im-text-button" type="button" onClick={() => show("all")}>{t("nav.pluginAll")}</button>
          </div>}
          {groups.map(group => group.entries.length > 0 && <section key={group.id} data-testid={`im-plugins-group-${group.id}`}>
            <h2>{group.title}</h2>
            {group.hint && <p className="plugin-hint">{group.hint}</p>}
            {group.id === "services" && !nativeAvailable && <p className="plugin-hint">{t("connections.services.macNote")}</p>}
            <div className={`plugin-grid plugin-${group.id}`}>
              {group.entries.map(entry => <div key={entry.id} className="plugin-entry" data-testid={`im-plugin-${group.id}-${entry.id}`}>{entry.row}</div>)}
            </div>
          </section>)}
        </>}
        <div hidden={!showNango}>{nango}</div>
      </div>
    </div>
  </section>;
}
