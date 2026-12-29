import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ListChecks } from "lucide-react";
import { t } from "@agentstudio/i18n";
import "./message-actions.css";

type Row = { id: string; text?: string | null };
type Target = { key: string; title: string; open(): void };
type Transfer = { scope: string; key: string; text: string };
const Forward = createContext<{ targets: Target[]; stage(target: Target, text: string): void;
  pending?: Transfer; discard(): void } | null>(null);
const Selection = createContext<{ ids: Set<string>; start(id: string): void } | null>(null);

export function ForwardProvider({ scope, current, targets, children }: {
  scope: string; current?: string; targets: Target[]; children: ReactNode;
}) {
  const [pending, setPending] = useState<Transfer>();
  const valid = pending && pending.scope === scope && current === pending.key && targets.some(item => item.key === current);
  useEffect(() => {
    if (!pending) return;
    if (!valid) { setPending(undefined); return; }
    const timer = window.setTimeout(() => setPending(undefined), 120000);
    return () => clearTimeout(timer);
  }, [pending, valid]);
  return <Forward.Provider value={{ targets: targets.filter(item => item.key !== current),
    pending: valid ? pending : undefined, discard: () => setPending(undefined),
    stage(target, text) {
      setPending({ scope, key: target.key, text });
      target.open();
    } }}>{children}</Forward.Provider>;
}

// Reuse the same scoped, expiring preview for a private follow-up from a group.
export function useDraftTransfer(destination?: string) {
  const context = useContext(Forward);
  const target = destination && context?.targets.find(item => item.key === destination);
  return target && context ? (text: string) => context.stage(target, text) : undefined;
}

// Deliberately no send callback. The destination owns draft persistence and pending-send locks.
export function ForwardDraft({ destination, draft, change, locked, limit }: {
  destination: string; draft: string; change(value: string): void; locked?: boolean; limit?: number;
}) {
  const context = useContext(Forward);
  const pending = context?.pending;
  if (!context || !pending || pending.key !== destination) return null;
  const value = draft ? draft + "\n\n" + pending.text : pending.text;
  const tooLong = limit !== undefined && value.length > limit;
  return <div className="message-transfer" data-testid="message-forward-review">
    <p dir="auto">{pending.text}</p>
    <button type="button" onClick={context.discard}>{t("common.cancel")}</button>
    <button type="button" data-testid="message-forward-add" disabled={locked || tooLong}
      onClick={() => { change(value); context.discard(); }}>
      {tooLong ? t("message.selection.tooLong") : t("message.selection.add")}</button>
  </div>;
}

export function SelectMessage({ id }: { id: string }) {
  const select = useContext(Selection);
  if (!select?.ids.has(id)) return null;
  const title = t("message.selection.select");
  return <button className="im-icon" type="button" data-testid="message-select" title={title}
    aria-label={title} onClick={() => select.start(id)}><ListChecks size={15} aria-hidden="true" /></button>;
}

export function turnRows(turns: { id: string; text: string; reply?: string | null }[]): Row[] {
  return turns.flatMap(turn => [{ id: turn.id + "/question", text: turn.text }, { id: turn.id + "/reply", text: turn.reply ?? "" }]);
}

export function MessageActions({ scope, rows, children }: { scope: string; rows: readonly Row[]; children: ReactNode }) {
  const forward = useContext(Forward);
  // Touch has no persistent hover. Keep the tapped message active across the
  // second tap, including browsers that clear :hover before hit testing it.
  useEffect(() => {
    let tapped: HTMLElement | undefined;
    const clear = () => {
      if (tapped) delete tapped.dataset.tapped;
      tapped = undefined;
    };
    function tap(event: PointerEvent) {
      clear();
      if (event.pointerType !== "touch" || !(event.target instanceof Element)) return;
      const row = event.target.closest(".im-message, .web-message, .im-peer-message, .web-peer-message, .friends-message");
      tapped = row?.querySelector<HTMLElement>(".im-message-actions") ?? undefined;
      if (tapped) tapped.dataset.tapped = "";
    }
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    document.addEventListener("pointerup", tap, options);
    document.addEventListener("keydown", clear, options);
    document.addEventListener("pointermove", event => {
      if (tapped && event.pointerType === "mouse") clear();
    }, options);
    return () => { controller.abort(); clear(); };
  }, [scope]);

  const [selection, setSelection] = useState<{ scope: string; initial: string; rows: Row[] }>();
  const available = rows.filter(row => row.text?.trim() && row.text !== "[附件]");
  const ids = new Set(available.map(row => row.id));
  const enabled = ids.size === available.length;
  useEffect(() => { if (selection && selection.scope !== scope) setSelection(undefined); }, [scope, selection]);
  return <Selection.Provider value={{ ids: enabled ? ids : new Set(), start: initial => setSelection({ scope, initial, rows: available }) }}>
    {children}
    {selection && selection.scope === scope && enabled && createPortal(<SelectionDialog initial={selection.initial}
      rows={selection.rows} current={available} close={() => setSelection(undefined)} forward={forward} />, document.body)}
  </Selection.Provider>;
}

function SelectionDialog({ rows, current, initial, close, forward }: {
  rows: Row[]; current: Row[]; initial: string; close(): void; forward: React.ContextType<typeof Forward>;
}) {
  const [selected, setSelected] = useState(new Set([initial]));
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    first.current?.focus();
    first.current?.scrollIntoView({ block: "center" });
    return () => element.close();
  }, []);
  const liveText = new Map(current.map(row => [row.id, row.text]));
  const visible = rows.filter(row => liveText.get(row.id) === row.text);
  const chosen = rows.filter(row => selected.has(row.id));
  const live = current.filter(row => selected.has(row.id));
  const stale = live.length !== chosen.length || chosen.some((row, i) => row.id !== live[i]?.id || row.text !== live[i]?.text);
  const text = chosen.map(row => row.text).join("\n\n");
  const title = choosing ? t("message.selection.target") : t("message.selection.select");
  return <dialog ref={dialog} className="message-selection" data-testid="message-selection" aria-label={title}
    onCancel={event => { event.preventDefault(); close(); }} onClick={event => event.stopPropagation()}>
    <strong>{title} · {chosen.length}</strong>
    {stale ? <p role="alert">{t("message.selection.changed")}</p> :
      choosing ? <><p dir="auto">{text}</p><div>{forward?.targets.map(target =>
        <button key={target.key} type="button" data-testid="message-forward-target" data-target={target.key}
          onClick={() => { forward.stage(target, text); close(); }}>{target.title}</button>)}</div></> :
      <div>{visible.map(row => <label key={row.id}><input type="checkbox" ref={row.id === initial ? first : undefined}
        data-testid="message-select-row" checked={selected.has(row.id)} onChange={() => {
          const next = new Set(selected);
          if (next.has(row.id)) next.delete(row.id); else next.add(row.id);
          setSelected(next);
        }} /><span dir="auto">{row.text}</span></label>)}</div>}
    {error && <p role="alert">{error}</p>}
    <footer><button type="button" onClick={() => choosing && !stale ? setChoosing(false) : close()}>
      {choosing && !stale ? t("message.selection.back") : t("common.cancel")}</button>
      {!choosing && !stale && <><button type="button" data-testid="message-selection-copy" disabled={!text}
        onClick={async () => { try { await navigator.clipboard.writeText(text); close(); } catch { setError(t("message.copy.failed")); } }}>
        {t("message.copy.label")}</button>
        {!!forward?.targets.length && <button type="button" data-testid="message-selection-forward" disabled={!text}
          onClick={() => setChoosing(true)}>{t("message.selection.forward")}</button>}</>}
    </footer>
  </dialog>;
}
