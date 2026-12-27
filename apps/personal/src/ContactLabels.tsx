import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, Plus, Tag, X } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { api, RequestError } from "./api";
import { useFriendsAccount } from "./FriendsAccount";
import { usePendingAction } from "./use-pending-action";
import { useI18n } from "./use-i18n";
import type { MatrixRoomSummary } from "./matrix-contract";
import "./contact-labels.css";

type Label = { id: string; name: string };
type LabelSnapshot = { revision: number; labels: Label[]; assignments: Record<string, string[]> };
type LabelAction =
  | { action: "assign"; target: string; name: string }
  | { action: "unassign"; target: string; labelId: string }
  | { action: "rename"; labelId: string; name: string; expectedRevision: number }
  | { action: "delete"; labelId: string; expectedRevision: number };

type MatrixLabelNames = { scope: string; names: string[] };
const empty: LabelSnapshot = { revision: -1, labels: [], assignments: {} };
export const contactLabelNameKey = (name: string) => name.normalize("NFKC").trim().toLowerCase();
const message = (error: unknown) => error instanceof Error ? error.message : t("contactprefs.labels.saveFailed");

export const contactLabelTarget = (id: string) => JSON.stringify(["contact", id]);
export const matrixLabelTarget = (account?: string, peer?: string) =>
  account && peer ? JSON.stringify(["matrix", account, peer]) : undefined;
export const matrixAgentLabelTarget = (account: string | undefined, room: string, agent: string) =>
  account ? JSON.stringify(["matrix-agent", account, room, agent]) : undefined;
export const friendLabelTarget = (origin: string | undefined, account: string | undefined, person: string) =>
  origin && account ? JSON.stringify(["friends", origin, account, person]) : undefined;

const LabelContext = createContext<{
  snapshot: LabelSnapshot;
  filterLabels: Label[];
  active: string[];
  focusRequest?: { agents: boolean };
  loadError: boolean;
  retrying: boolean;
  retry: () => void;
  setMatrixLabelNames: (names?: MatrixLabelNames) => void;
  matches: (target?: string, sharedLabels?: string[]) => boolean;
  change: (action: LabelAction) => Promise<void>;
  focus: (id: string, agents: boolean) => void;
  toggle: (id: string) => void;
  clear: () => void;
} | null>(null);

export function ContactLabelsProvider({ children }: { children: ReactNode }) {
  const { state: friends } = useFriendsAccount();
  const [snapshot, setSnapshot] = useState(empty);
  const [selected, setSelected] = useState<string[]>([]);
  const [focusRequest, setFocusRequest] = useState<{ agents: boolean }>();
  const [loadError, setLoadError] = useState(false);
  const [matrixLabelNames, setMatrixLabelNames] = useState<MatrixLabelNames>();
  const latest = useRef(empty);
  const accept = useCallback((next: LabelSnapshot) => {
    if (next.revision < latest.current.revision) return;
    latest.current = next;
    setSnapshot(next);
    setLoadError(false);
  }, []);
  // One read at a time. A retry, a window focus and a reconnect all join the read
  // that is already open, and a change during that read gets exactly one more
  // read after it, so no caller ever waits on a snapshot older than its request.
  const live = useRef(true);
  const reading = useRef<Promise<void> | undefined>(undefined);
  const again = useRef(false);
  const reload = useCallback(() => {
    again.current = true;
    return reading.current ?? (reading.current = (async () => {
      // The flag is cleared inside this function, before its promise settles, so a
      // caller that arrives while it is finishing starts a fresh read instead of
      // joining one that can no longer see its request.
      try {
        while (live.current && again.current) {
          again.current = false;
          const atStart = latest.current;
          try {
            const next = await api<LabelSnapshot>("/contact-labels");
            // Keep the focused notice mounted until the last requested read settles.
            if (live.current && !again.current) accept(next);
          } catch {
            // A successful write already supplied a newer snapshot.
            if (live.current && !again.current && latest.current === atStart) setLoadError(true);
          }
        }
      } finally { reading.current = undefined; }
    })());
  }, [accept]);
  const [retrying, start] = usePendingAction();
  const retry = useCallback(() => start(reload), [start, reload]);

  useEffect(() => {
    live.current = true;
    void reload();
    return () => { live.current = false; };
  }, [reload]);

  useEffect(() => {
    window.addEventListener("focus", reload);
    window.addEventListener("online", reload);
    return () => {
      window.removeEventListener("focus", reload);
      window.removeEventListener("online", reload);
    };
  }, [reload]);

  const change = useCallback(async (action: LabelAction) => {
    try {
      accept(await api<LabelSnapshot>("/contact-labels", action));
    } catch (error) {
      if (error instanceof RequestError && error.code === "contact_label_changed") void reload();
      throw error;
    }
    if (action.action === "delete") setSelected(current => current.filter(id => id !== action.labelId));
  }, [accept, reload]);
  const labelsByName = new Map(snapshot.labels.map(label => [contactLabelNameKey(label.name), label]));
  if (friends?.auth?.signedIn) {
    const contacts = new Set([
      ...friends.relationships.filter(item => item.state === "accepted").map(item => item.person.code),
      ...(friends.socialContacts ?? []).filter(item => item.canMessage).map(item => item.person.code),
    ]);
    for (const preference of friends.contactPreferences ?? []) {
      if (!contacts.has(preference.code) || preference.hidden) continue;
      for (const name of preference.labels) {
        const key = contactLabelNameKey(name);
        if (!labelsByName.has(key)) labelsByName.set(key, { id: `friends-label/${friends.profile?.code}/${key}`, name });
      }
    }
  }
  if (matrixLabelNames) for (const name of matrixLabelNames.names) {
    const key = contactLabelNameKey(name);
    if (!labelsByName.has(key)) labelsByName.set(key, { id: `matrix-label/${matrixLabelNames.scope}/${key}`, name });
  }
  const filterLabels = [...labelsByName.values()];
  const filterKeys = new Map(filterLabels.map(label => [label.id, contactLabelNameKey(label.name)]));
  const active = selected.filter(id => filterKeys.has(id));
  const toggle = (id: string) => setSelected(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]);
  const focus = (id: string, agents: boolean) => {
    setSelected([id]);
    setFocusRequest({ agents });
  };
  const matches = (target?: string, sharedLabels: string[] = []) => {
    const assigned = target ? snapshot.assignments[target] : undefined;
    const shared = new Set(sharedLabels.map(contactLabelNameKey));
    return active.every(id => assigned?.includes(id) || shared.has(filterKeys.get(id) ?? ""));
  };

  return <LabelContext.Provider value={{ snapshot, filterLabels, active, focusRequest, loadError, retrying, retry, setMatrixLabelNames, matches, change, focus, toggle, clear: () => setSelected([]) }}>
    {children}
  </LabelContext.Provider>;
}

export function useContactLabels() {
  return useContext(LabelContext);
}

export function useMatrixContactLabelNames(scope: string | undefined, rooms: readonly Pick<MatrixRoomSummary, "contactPreferences">[]) {
  const setNames = useContactLabels()?.setMatrixLabelNames;
  const serialized = JSON.stringify([...new Set(rooms.flatMap(room => room.contactPreferences?.labels ?? []))].sort());
  useLayoutEffect(() => {
    setNames?.(scope ? { scope, names: JSON.parse(serialized) as string[] } : undefined);
    return () => setNames?.();
  }, [scope, serialized, setNames]);
}

function LabelLoadNotice() {
  useI18n();
  const labels = useContactLabels();
  if (!labels?.loadError) return null;
  const { retrying, retry } = labels;
  return <div className="contact-label-management-row" role="status">
    <span>{t("contactprefs.labels.loadFailed")}</span>
    <button type="button" onClick={retry} data-testid="contact-label-retry"
      aria-disabled={retrying || undefined} aria-busy={retrying || undefined}>{t("common.retry")}</button>
  </div>;
}

export function ContactLabels({ target, synced, agents = false }: {
  agents?: boolean;
  target?: string;
  synced?: { labels?: string[]; save(labels: string[]): Promise<unknown> };
}) {
  const context = useContactLabels();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editorId = useId();
  useI18n();
  if (!context || !target) return null;
  const { snapshot, change, focus, filterLabels } = context;
  const awaitingLegacy = Boolean(synced && synced.labels === undefined && snapshot.revision < 0);
  const legacy = snapshot.labels.filter(label => snapshot.assignments[target]?.includes(label.id));
  const names = synced?.labels ?? legacy.map(label => label.name);
  const assigned = new Set(names.map(contactLabelNameKey));
  const available = synced ? [...filterLabels, ...names.flatMap(name => {
    const key = contactLabelNameKey(name);
    return filterLabels.some(label => contactLabelNameKey(label.name) === key) ? [] : [{ id: key, name }];
  })] : snapshot.labels;
  const shown = synced?.labels === undefined ? legacy : names.map(name => {
    const key = contactLabelNameKey(name);
    const matching = available.find(label => contactLabelNameKey(label.name) === key);
    return { id: matching?.id ?? key, name };
  });
  const queryKey = contactLabelNameKey(query);
  const duplicate = Boolean(synced && assigned.has(queryKey));
  const choices = available.filter(label => contactLabelNameKey(label.name).includes(queryKey));
  const existing = choices.find(label => contactLabelNameKey(label.name) === queryKey);
  const update = async (action: LabelAction) => {
    if (awaitingLegacy) return;
    setBusy(true);
    setError("");
    try {
      if (synced && action.action === "assign") await synced.save([...names, action.name]);
      else if (synced && action.action === "unassign") {
        const label = available.find(item => item.id === action.labelId);
        if (label) await synced.save(names.filter(name => contactLabelNameKey(name) !== contactLabelNameKey(label.name)));
      } else await change(action);
      if (action.action === "assign") setQuery("");
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  };
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (queryKey && !busy && !duplicate) void update({ action: "assign", target, name: query });
  };

  return <div className="contact-labels" aria-label={t("contactprefs.labels.container")} data-testid="contact-labels">
    <div className="contact-label-row">
      {shown.slice(0, 3).map(label => <button type="button" key={label.id} className="contact-label-chip"
        data-testid={`contact-label-chip-${label.id}`} onClick={() => { setOpen(false); focus(label.id, agents); }}>{label.name}</button>)}
      {shown.length > 3 && <button type="button" className="contact-label-edit" onClick={() => setOpen(value => !value)}
        aria-label={t("contactprefs.labels.moreCount", { count: shown.length - 3 })} aria-controls={editorId} aria-expanded={open}
        data-testid="contact-label-more">+{shown.length - 3}</button>}
      <button type="button" className="contact-label-edit" onClick={() => setOpen(value => !value)}
        aria-controls={editorId} aria-expanded={open} data-testid="contact-label-edit"><Plus size={13} aria-hidden="true" />{t("requests.filter.label")}</button>
    </div>
    {open && <div className="contact-label-panel" id={editorId} data-testid="contact-label-editor">
      <LabelLoadNotice />
      <form className="contact-label-form" onSubmit={add}>
        <input aria-label={t("contactprefs.labels.searchPlaceholder")} placeholder={t("contactprefs.labels.searchPlaceholder")} maxLength={48} value={query}
          onChange={event => setQuery(event.target.value)} data-testid="contact-label-input" />
        <button type="submit" className="contact-label-action" data-testid="contact-label-add"
          disabled={busy || awaitingLegacy || !queryKey || duplicate}>
          {existing ? t("agentprofile.soul.add") : t("contactprefs.labels.createAndAdd")}
        </button>
      </form>
      {choices.length > 0 && <div className="contact-label-choices">
        {choices.map(label => <button type="button" className="contact-label-choice" aria-pressed={assigned.has(contactLabelNameKey(label.name))}
          key={label.id} disabled={busy || awaitingLegacy} data-testid={`contact-label-choice-${label.id}`}
          onClick={() => void update(assigned.has(contactLabelNameKey(label.name))
            ? { action: "unassign", target, labelId: label.id }
            : { action: "assign", target, name: label.name })}>
          <span>{label.name}</span>{assigned.has(contactLabelNameKey(label.name)) && <Check size={15} aria-hidden="true" />}
        </button>)}
      </div>}
      {error && <p role="alert" className="contact-label-error">{error}</p>}
    </div>}
  </div>;
}

type LabelEdit = { action: "rename" | "delete"; label: Label; expectedRevision: number };

function LabelEditor({ edit, snapshot, change, close }: {
  edit: LabelEdit;
  snapshot: LabelSnapshot;
  change: (action: LabelAction) => Promise<void>;
  close: () => void;
}) {
  const { label, action, expectedRevision } = edit;
  const stale = expectedRevision !== snapshot.revision;
  const [name, setName] = useState(label.name);
  const nameField = useRef<HTMLInputElement>(null);
  const confirmationId = useId();
  useLayoutEffect(() => { nameField.current?.select(); }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = !stale && (action === "delete" || !!contactLabelNameKey(name));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      await change(action === "rename" ? { action, labelId: label.id, expectedRevision, name } : { action, labelId: label.id, expectedRevision });
      close();
    } catch (error) {
      setError(message(error));
      setBusy(false);
    }
  };

  return <form className="contact-label-confirm" onSubmit={submit} aria-busy={busy} onKeyDown={event => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    event.stopPropagation();
    event.preventDefault();
    if (!busy) close();
  }} data-testid={action === "delete" ? "contact-label-delete-confirm" : undefined}>
    {action === "rename" ? <label className="contact-label-name">
      {t("contactprefs.labels.newName")}
      <input autoFocus ref={nameField} maxLength={48} value={name} readOnly={busy}
        data-testid="contact-label-new-name" onChange={event => setName(event.target.value)} />
    </label> : <p id={confirmationId}>{t("contactprefs.labels.deleteConfirm", {
      name: label.name, count: Object.values(snapshot.assignments).filter(ids => ids.includes(label.id)).length,
    })}</p>}
    {!busy && (stale || error) && <p role="alert" className="contact-label-error" data-testid="contact-label-save-error">
      {stale ? t("contactprefs.labels.changed") : error}
    </p>}
    <button type="button" autoFocus={action === "delete"} aria-describedby={action === "delete" ? confirmationId : undefined}
      className="contact-label-edit" onClick={close}
      disabled={busy} data-testid="contact-label-cancel">{t("common.cancel")}</button>
    <button type="submit" className={action === "delete" ? "contact-label-action contact-label-delete" : "contact-label-action"} disabled={busy || !valid}
      data-testid={action === "rename" ? "contact-label-save-name" : "contact-label-confirm-delete"}>
      {action === "rename" ? t("common.save") : t("contactprefs.labels.deleteAction")}
    </button>
  </form>;
}

export function ContactLabelFilters() {
  const context = useContactLabels();
  const [manage, setManage] = useState(false);
  const [edit, setEdit] = useState<LabelEdit>();
  const hasLocalLabels = !!context?.snapshot.labels.length;
  useEffect(() => {
    if (!hasLocalLabels) setManage(false);
  }, [hasLocalLabels]);
  const origin = useRef<HTMLButtonElement | null>(null);
  const toggleRef = useRef<HTMLElement>(null);
  useI18n();
  useLayoutEffect(() => {
    if (edit || !origin.current) return;
    const button = origin.current;
    origin.current = null;
    // A pending save may finish after focus moved to search or another conversation.
    if (document.activeElement !== document.body) return;
    if (toggleRef.current?.closest("details")?.open) {
      (button.isConnected ? button : toggleRef.current).focus();
    }
  }, [edit]);
  if (!context) return null;
  const { snapshot, filterLabels, active, change, toggle, clear, loadError } = context;
  const visibleLabels = manage ? snapshot.labels : filterLabels;
  const begin = (button: HTMLButtonElement, action: LabelEdit["action"], label: Label) => {
    origin.current = button;
    setEdit({ action, label, expectedRevision: snapshot.revision });
  };

  return <div className="contact-label-filters">
    <details className="contact-label-menu">
      <summary ref={toggleRef} data-testid="contact-label-filter-toggle"><Tag size={14} aria-hidden="true" />{t("requests.filter.label")}{active.length ? ` · ${active.length}` : ""}</summary>
      <div className="contact-label-panel">
        <LabelLoadNotice />
        <div className="contact-label-list" hidden={!!edit}>
          {visibleLabels.length ? <div className="contact-label-choices">
            {visibleLabels.map(label => <div className="contact-label-management-row" key={label.id}
              role={manage ? "group" : undefined} aria-label={manage ? label.name : undefined}>
              {manage ? <>
                <span>{label.name}</span>
                <button type="button" onClick={event => begin(event.currentTarget, "rename", label)}
                  data-testid={`contact-label-rename-${label.id}`}>{t("contactprefs.labels.rename")}</button>
                <button type="button" className="contact-label-delete" onClick={event => begin(event.currentTarget, "delete", label)}
                  data-testid={`contact-label-delete-${label.id}`}>{t("contactprefs.labels.delete")}</button>
              </> : <label><input type="checkbox" checked={active.includes(label.id)} onChange={() => toggle(label.id)}
                data-testid={`contact-label-filter-${label.id}`} />{label.name}</label>}
            </div>)}
          </div> : !loadError && <p className="contact-label-hint">{t("contactprefs.labels.hint")}</p>}
          {snapshot.labels.length > 0 && <button type="button" className="contact-label-edit" data-testid="contact-label-manage"
            onClick={() => setManage(value => !value)}>
            {manage ? t("contactprefs.labels.backToFilter") : t("contactprefs.labels.manage")}
          </button>}
        </div>
        {edit && <LabelEditor edit={edit} snapshot={snapshot} change={change} close={() => setEdit(undefined)} />}
      </div>
    </details>
    {active.length > 0 && <div className="contact-label-row" aria-label={t("contactprefs.labels.activeFilter")}>
      {active.length > 1 && <button className="contact-label-edit" type="button" data-testid="contact-label-clear" onClick={() => { clear(); toggleRef.current?.focus(); }}>{t("library.action.clearFilters")}</button>}
      {filterLabels.filter(label => active.includes(label.id)).map(label => <button type="button" className="contact-label-chip"
        key={label.id} aria-label={t("contactprefs.labels.removeFilter", { name: label.name })} onClick={() => toggle(label.id)}>{label.name}<X size={11} aria-hidden="true" /></button>)}
    </div>}
  </div>;
}
