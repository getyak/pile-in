import { type Ref, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Check, ChevronRight, Cpu, Files, GitFork, Link2, LockKeyhole } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { api, key, RequestError } from "./api";
import type { Contact } from "./types";
import { Avatar } from "./ContactAvatar";
import { ownedAgentCardPortrait } from "./SharedAgentProfile";

export function canForkAgent(contact: Contact) {
  return contact.kind === "agent" && !contact.systemRole && !contact.externalGuest && !contact.groupLegacy &&
    contact.added !== false && (contact.binding?.type === "local" || contact.connectionType === "a2a");
}

export function ForkOrigin({ contact, profile }: { contact: Contact; profile?: boolean }) {
  const origin = contact.forkOrigin;
  return origin ? <div className="fork-lineage" data-testid={profile ? "agent-fork-origin" : undefined}>
    <GitFork size={13} aria-hidden="true" />{t(origin.linked ? "agentprofile.fork.uses" : "agentprofile.fork.from", { name: origin.name })}
  </div> : null;
}

export function AgentForkAction({ contact, buttonRef, disabled, onOpen }: {
  contact: Contact; buttonRef?: Ref<HTMLButtonElement>; disabled?: boolean; onOpen(): void;
}) {
  if (!canForkAgent(contact)) return null;
  return <button type="button" ref={buttonRef} disabled={disabled} onClick={onOpen}
    className={buttonRef ? "profile-fork" : "im-secondary im-fork-action"}
    data-testid={buttonRef ? "agent-fork-open" : "im-contact-fork"}>
    <GitFork size={16} aria-hidden="true" />{t(contact.connectionType === "a2a" ? "agentprofile.fork.linked" : "agentprofile.fork.open")}
  </button>;
}

type Preview = {
  name: string; version: string; linked: boolean; instructions: string;
  files: { path: string; text: string; revision: number }[];
  runtimes: { id: string; name: string }[];
};
type Page = "setup" | "runtime" | "files";

export function AgentFork({ contact, onBack, onCreated, saving }: {
  contact: Contact; onBack(): void; onCreated(id: string): void; saving: { current: boolean };
}) {
  const url = "/contacts/" + contact.id + "/fork";
  const [preview, setPreview] = useState<Preview>();
  const [reload, setReload] = useState(0);
  const [name, setName] = useState("");
  const [runtime, setRuntime] = useState("");
  const [paths, setPaths] = useState<string[]>([]);
  const [page, setPage] = useState<Page>("setup");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const attempt = useRef<{ signature: string; clientId: string } | null>(null);
  const mounted = useRef(false);
  const back = useRef<HTMLButtonElement>(null);
  const lastPage = useRef<Page>("setup");
  const runtimeButton = useRef<HTMLButtonElement>(null);
  const fileButton = useRef<HTMLButtonElement>(null);
  const linked = preview?.linked ?? contact.connectionType === "a2a";
  const binding = contact.binding?.type === "local" ? contact.binding : undefined;
  const preferred = binding?.modelProfileId ?? binding?.localAgentId;
  useEffect(() => {
    mounted.current = true;
    let active = true;
    setPreview(undefined); setError(""); setStale(false);
    void api<Preview>(url).then(value => {
      if (!active) return;
      setPreview(value);
      setName(previous => previous || t("agentprofile.fork.copy", { name: value.name.slice(0, 70).replace(/[\uD800-\uDBFF]$/, "") }));
      setRuntime(value.linked ? "linked" : value.runtimes.find(item => item.id === preferred)?.id ?? value.runtimes[0]?.id ?? "");
      setPaths([...value.files.map(file => file.path), ...(value.instructions ? ["instructions"] : [])]);
    }).catch(reason => { if (active) setError(reason.message); });
    return () => { active = mounted.current = false; };
  }, [url, preferred, reload]);
  useLayoutEffect(() => {
    const target = page !== "setup" ? back : lastPage.current === "runtime" ? runtimeButton : lastPage.current === "files" ? fileButton : back;
    target.current?.focus();
    lastPage.current = page;
  }, [page]);

  const submit = async () => {
    if (!preview || saving.current || !runtime || !name.trim() || stale || page !== "setup") return;
    const fields = { version: preview.version, name: name.trim(), runtime,
      paths: paths.filter(path => path !== "instructions").sort(), includeInstructions: paths.includes("instructions") };
    const signature = JSON.stringify(fields);
    if (attempt.current?.signature !== signature) attempt.current = { signature, clientId: key() };
    saving.current = true; setBusy(true); setError("");
    try {
      const result = await api<{ contactId: string }>(url, { ...fields, clientId: attempt.current.clientId });
      if (mounted.current) onCreated(result.contactId);
    } catch (reason) {
      setStale(reason instanceof RequestError && reason.status === 409);
      setError(reason instanceof Error ? reason.message : t("matrixagents.template.createFailed"));
    } finally { saving.current = false; setBusy(false); }
  };
  const items = preview ? [...(preview.instructions ? [{ path: "instructions", text: preview.instructions, revision: 0 }] : []), ...preview.files] : [];
  const goBack = () => { if (!busy) { if (page === "setup") onBack(); else setPage("setup"); } };
  return <section className="agent-fork" data-testid="agent-fork" onKeyDown={event => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); goBack(); }
  }}>
    <button type="button" className="fork-back" ref={back} data-testid="agent-fork-back" disabled={busy} onClick={goBack}>
      <ArrowLeft size={16} />{t("agentprofile.fork.back")}
    </button>
    {!preview && !error && <p role="status">{t("agentprofile.status.reading")}</p>}
    {preview && page === "setup" && <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="fork-source">
        <Avatar contact={ownedAgentCardPortrait(contact)} size="large" />
        <div><strong dir="auto">{preview.name}</strong><small>{linked ? <Link2 size={14} /> : <GitFork size={14} />}{linked ? "A2A" : t("agentprofile.fork.private")}</small></div>
      </div>
      <label className="fork-name">{t("agentprofile.fork.name")}
        <input data-testid="agent-fork-name" required disabled={busy} maxLength={80} value={name} onChange={event => setName(event.target.value)} />
      </label>
      <div className="fork-options">
        {!linked && <button type="button" className="fork-option" ref={runtimeButton} disabled={busy || !preview.runtimes.length} data-testid="agent-fork-runtime" onClick={() => setPage("runtime")}>
          <Cpu size={18} /><span>{t("agentprofile.fork.runtime")}<small>{preview.runtimes.find(item => item.id === runtime)?.name ?? t("agentprofile.fork.unavailable")}</small></span>
          {!!preview.runtimes.length && <ChevronRight size={16} />}
        </button>}
        <button type="button" className="fork-option" ref={fileButton} data-testid="agent-fork-files" disabled={busy || !items.length} onClick={() => setPage("files")}>
          <Files size={18} /><span>{t("agentprofile.fork.files")}<small>{paths.length ? t("agentprofile.fork.count", { count: paths.length }) : t("agentprofile.fork.none")}</small></span>
          {!!items.length && <ChevronRight size={16} />}
        </button>
      </div>
      <p className="fork-note"><LockKeyhole size={15} />{t(linked ? "agentprofile.fork.remote" : "agentprofile.fork.note")}</p>
      <button className="im-primary" type="submit" disabled={busy || stale || !name.trim() || !runtime} data-testid="agent-fork-create">
        {busy ? t("contacts.saving") : t("agentprofile.fork.create")}
      </button>
    </form>}
    {preview && page === "runtime" && <>
      <h3>{t("agentprofile.fork.runtime")}</h3>
      <div className="fork-options">{preview.runtimes.map(item =>
        <button type="button" className="fork-option" key={item.id} data-testid={"agent-fork-runtime-" + item.id} aria-pressed={runtime === item.id}
          onClick={() => { setRuntime(item.id); setPage("setup"); }}>
          <Cpu size={17} /><span>{item.name}</span>{runtime === item.id && <Check size={17} />}
        </button>)}</div>
      <p className="fork-note">{t("agentprofile.fork.note")}</p>
    </>}
    {page === "files" && <>
      <h3>{t("agentprofile.fork.files")}</h3>
      <p className="fork-note">{t("agentprofile.fork.review")}</p>
      <div className="fork-options">{items.map(({ path, text, revision }) => <div className="fork-file" key={path}>
        <label><input type="checkbox" data-testid={"agent-fork-file-" + path} checked={paths.includes(path)}
          onChange={event => setPaths(event.target.checked ? [...paths, path] : paths.filter(item => item !== path))} />
          {revision ? path : t("agentprofile.fork.instructions")}</label>
        <pre dir="auto">{text}</pre>
      </div>)}</div>
    </>}
    {error && <p className="im-agent-error" role="alert">{error} {(!preview || stale) &&
      <button type="button" className="im-text-button" data-testid="agent-fork-refresh" onClick={() => setReload(reload + 1)}>{t("common.reload")}</button>}</p>}
  </section>;
}
