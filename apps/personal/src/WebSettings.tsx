import { useCallback, useEffect, useRef, useState } from "react";
import { Check, FileText, Search } from "lucide-react";
import { api, RequestError } from "./api";
import { useI18n } from "./use-i18n";
import { usePendingAction } from "./use-pending-action";
import "./web-settings.css";

type Settings = {
  version: number;
  search: string;
  fetch: string;
  sourceId: string | null;
  hasKey: boolean;
  cleanupPending: boolean;
  profiles: { id: string; model: string }[];
  choices: { search: string[]; fetch: string[] };
};
const sourceOf = (settings: Settings) => settings.sourceId ?? (settings.hasKey ? "key" : "agent");

export function WebSettings() {
  const { t } = useI18n();
  const [settings, setSettings] = useState<Settings>();
  const [search, setSearch] = useState("");
  const [reader, setReader] = useState("");
  const [source, setSource] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [reloading, startReload] = usePendingAction();
  const reloadButton = useRef<HTMLButtonElement>(null);
  const searchField = useRef<HTMLSelectElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (!reloading && restoreFocus.current) {
      restoreFocus.current = false;
      if (document.activeElement === document.body) searchField.current?.focus();
    }
  }, [reloading, settings]);
  const mounted = useRef(true);
  const pending = useRef<Promise<void> | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const apply = (next: Settings) => {
    setSettings(next);
    setSearch(next.search);
    setReader(next.fetch);
    setSource(sourceOf(next));
    setSecret("");
    setError("");
  };
  // One read at a time, so the reload button can report until it settles.
  const read = useCallback(() => pending.current ??= (async () => {
    try {
      const next = await api<Settings>("/web-settings");
      if (mounted.current) {
        restoreFocus.current = !!reloadButton.current && document.activeElement === reloadButton.current;
        apply(next);
      }
    }
    catch { if (mounted.current) setError(t("common.error.cannotComplete")); }
  })().finally(() => { pending.current = null; }), [t]);
  useEffect(() => { void read(); }, [read]);
  const save = async () => {
    if (!settings || busy || pending.current) return;
    setBusy(true);
    setError("");
    try {
      apply(await api<Settings>("/web-settings", {
        version: settings.version, search, fetch: reader,
        sourceId: ["key", "agent"].includes(source) ? null : source,
        ...(source === "key" && secret.trim() && { key: secret.trim() }),
        ...(settings.hasKey && source !== "key" && { removeKey: true }),
      }));
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof RequestError && cause.status === 409 ? t("preferences.webConflict")
        : source === "key" && secret.trim() ? t("preferences.webKeyError") : t("common.error.cannotComplete"));
    } finally { setBusy(false); }
  };
  const needsKey = source === "key" && !settings?.hasKey && !secret.trim();
  const dirty = settings && (settings.search !== search || reader !== settings.fetch ||
    source !== sourceOf(settings) || Boolean(secret.trim()));
  const label = (name: string) => {
    switch (name) {
      case "auto": return t("preferences.webAuto");
      case "off": return t("preferences.webOff");
      case "local": return t("preferences.webLocal");
      case "deepseek": return "DeepSeek Search";
      case "exa": return "Exa";
      default: return name;
    }
  };
  return <section className="web-settings" data-testid="web-settings">
    <h3>{t("preferences.tabs.web")}</h3>
    <p>{t("preferences.webIntro")}</p>
    {!settings && !error && <p>{t("common.loading")}</p>}
    {settings && <form onChange={() => { setSaved(false); setError(""); }} onSubmit={event => { event.preventDefault(); void save(); }}>
      <fieldset disabled={busy || reloading}>
        <label className="web-setting-row">
          <span><Search size={16} />{t("preferences.webSearch")}</span>
          <select ref={searchField} value={search} data-testid="web-settings-search" onChange={event => {
            setSearch(event.target.value);
            if (event.target.value === "deepseek" && source === "agent") setSource("key");
            if (event.target.value === "auto" && needsKey) setSource(sourceOf(settings));
            if (["off", "exa"].includes(event.target.value)) {
              setSource(sourceOf(settings));
              setSecret("");
            }
          }}>
            {settings.choices.search.map(item => <option key={item} value={item}>{label(item)}</option>)}
          </select>
        </label>
        {search === "auto" && <p>{t("preferences.webSearchAuto")}</p>}
        {(search === "deepseek" || search === "auto" || settings.hasKey || settings.sourceId) &&
          <div className="web-credential">
            <label className="web-setting-row">
              <span>{t("preferences.webConnection")}</span>
              <select value={source} data-testid="web-settings-source" onChange={event => { setSource(event.target.value); setSecret(""); }}>
                {search !== "deepseek" && <option value="agent">{t("preferences.webPerAgent")}</option>}
                <option value="key">{t("preferences.webKey")}</option>
                {settings.profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.model} · {profile.id.slice(-6)}</option>)}
              </select>
            </label>
            {source === "key" && <input type="password" value={secret} autoComplete="new-password" spellCheck={false}
              aria-label="DeepSeek API Key" data-testid="web-settings-key" placeholder={settings.hasKey ? t("preferences.webReplace") : "DeepSeek API Key"}
              onChange={event => setSecret(event.target.value)} />}
            {source !== "agent" && <p>{t("preferences.webBilling")}</p>}
            {settings.hasKey && source !== "key" && <p>{t("preferences.webRemove")}</p>}
          </div>}
      </fieldset>
      <fieldset disabled={busy || reloading}>
        <label className="web-setting-row">
          <span><FileText size={16} />{t("preferences.webFetch")}</span>
          <select value={reader} data-testid="web-settings-fetch" onChange={event => setReader(event.target.value)}>
            {settings.choices.fetch.map(item => <option key={item} value={item}>{label(item)}</option>)}
          </select>
        </label>
        {reader === "auto" && <p>{t("preferences.webFetchAuto")}</p>}
        {reader === "local" && <p>{t("preferences.webLocalHint")}</p>}
      </fieldset>
      <p>{t("preferences.webScope")}</p>
      {settings.cleanupPending && <p role="alert">{t("preferences.webCleanup")}</p>}
      <div className="web-setting-actions">
        <button type="submit" className="integration-button" data-testid="web-settings-save"
          disabled={busy || reloading || !dirty || needsKey}>{busy ? t("common.loading") : t("common.save")}</button>
        {saved && <span role="status" data-testid="web-settings-saved"><Check size={15}/>{t("preferences.webSaved")}</span>}
      </div>
    </form>}
    {error && <p role="alert" className="error-text">{error} <button type="button" className="text-button"
      ref={reloadButton} data-testid="web-settings-reload" aria-busy={reloading || undefined} aria-disabled={reloading || undefined}
      onClick={() => startReload(read)}>{t("common.reload")}</button></p>}
  </section>;
}
