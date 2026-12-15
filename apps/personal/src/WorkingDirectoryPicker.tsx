import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, FolderOpen, Plus, Settings2 } from "lucide-react";
import { api, key } from "./api";
import { desktopBridge } from "./native";
import type { Contact, Thread } from "./types";
import { Modal } from "./ConversationPanels";
import { WorkingDirectories, directoriesChanged, directoryHint, type Project } from "./WorkingDirectories";

type Directory = { retryRunId?: string; selection: string | null; effectiveProject: Project | null; defaultProject: Project | null; projects: Project[] };
type DirectoryState = { status: "loading" | "saving" } | { status: "ready"; value: Directory } | { status: "error"; message: string };
type DirectoryAction = { kind: "load" } | { kind: "choose" } | { kind: "select"; selection: string | null };

export function supportsWorkingDirectory(contact: Contact | undefined) {
  return contact?.kind === "agent" && contact.binding?.type === "local" && contact.added !== false &&
    !contact.systemRole && !contact.externalGuest && !contact.groupLegacy &&
    (["codex", "claude", "pi"].includes(contact.binding.localAgentId) ||
      (contact.execution?.runtime ?? contact.profile?.runtime)?.protocol === "acp");
}

export function isOwnerDirectChat(thread: Thread | null | undefined) {
  return thread?.kind === "direct" && !thread.purpose && !thread.sharedAgent && !thread.federatedAgentScope &&
    !thread.taskTeam && thread.memberIds?.length === 2 && thread.memberIds.includes("self");
}

const loading: DirectoryState = { status: "loading" };
const managedDirectory = () => t("workdirs.picker.managedDirectory");

export function useWorkingDirectory(path: string | undefined, executionBinding: string | undefined, onSelectionSettled?: () => void) {
  const [result, setResult] = useState<{ path: string; binding?: string; state: DirectoryState }>();
  const scope = useRef<{ path: string; binding?: string; busy: boolean; directory?: Directory } | undefined>(undefined);
  const perform = useCallback(async (action: DirectoryAction) => {
    const current = scope.current;
    if (!current || current.busy) return false;
    const apply = (state: DirectoryState) => {
      if (scope.current === current) setResult({ path: current.path, binding: current.binding, state });
    };
    current.busy = true;
    apply({ status: action.kind === "load" ? "loading" : "saving" });
    try {
      let directory: Directory;
      if (action.kind === "load") {
        directory = await api<Directory>(current.path);
      } else {
        let selection: string | null;
        if (action.kind === "choose") {
          const chosen = await desktopBridge()?.chooseExecutionProject?.();
          if (scope.current !== current) return false;
          if (chosen?.cancelled && current.directory) {
            apply({ status: "ready", value: current.directory });
            return false;
          }
          if (!chosen?.projectId) throw new Error(t("workdirs.picker.addFailed"));
          selection = chosen.projectId;
        } else {
          selection = action.selection;
        }
        try {
          directory = await api<Directory>(current.path, { selection, clientId: key() });
        } finally {
          onSelectionSettled?.();
        }
      }
      current.directory = directory;
      apply({ status: "ready", value: directory });
      return scope.current === current;
    } catch (error) {
      apply({ status: "error", message: error instanceof Error ? error.message : t("workdirs.picker.readFailed") });
      return false;
    } finally {
      current.busy = false;
    }
  }, [onSelectionSettled]);
  const reload = useCallback(() => { void perform({ kind: "load" }); }, [perform]);

  const check = useCallback(async () => {
    const current = scope.current;
    const prior = current?.directory;
    if (!current || current.busy || !prior || document.hidden) return;
    try {
      const value = await api<Directory>(current.path);
      if (scope.current !== current || current.busy || current.directory !== prior) return;
      current.directory = value;
      setResult({ path: current.path, binding: current.binding, state: { status: "ready", value } });
    } catch { /* Keep the draft and last known choice. Sending always validates on the host. */ }
  }, []);

  useLayoutEffect(() => {
    if (!path) return;
    scope.current = { path, binding: executionBinding, busy: false };
    reload();
    window.addEventListener(directoriesChanged, reload);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    const timer = window.setInterval(() => {
      if (scope.current?.directory?.effectiveProject?.state === "offline") void check();
    }, 5000);
    return () => {
      window.removeEventListener(directoriesChanged, reload);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
      window.clearInterval(timer);
      scope.current = undefined;
    };
  }, [executionBinding, path, reload, check]);

  const state = path && result?.path === path && result.binding === executionBinding ? result.state : loading;
  return { state, perform, reload, check, canSend: !path || (state.status === "ready" && !scope.current?.busy) };
}

export function DirectoryRecovery({ directory, disabled, onOnce, onRetry }: {
  directory: ReturnType<typeof useWorkingDirectory>; disabled: boolean; onOnce?: () => void; onRetry?: () => void;
}) {
  useI18n();
  if (directory.state.status !== "ready") return null;
  const project = directory.state.value.effectiveProject;
  const blocked = project?.available === false;
  if (!blocked && !onRetry) return null;
  return <div className="im-directory-recovery" data-testid="im-directory-recovery">
    <span role="status">{blocked ? directoryHint(project) : t("workdirs.recovery.pending")}</span>
    {blocked ? <>
      <button type="button" disabled={disabled} data-testid="im-directory-choose"
        onClick={() => void directory.perform({ kind: "choose" })}>{t("workdirs.recovery.choose")}</button>
      <button type="button" disabled={disabled} data-testid="im-directory-check"
        onClick={directory.reload}>{t("workdirs.recovery.again")}</button>
      {onOnce && <button type="button" disabled={disabled} data-testid="im-directory-once"
        onClick={onOnce}>{t("workdirs.recovery.once")}</button>}
    </> : <button type="button" disabled={disabled} data-testid="im-directory-resend"
      onClick={onRetry}>{t("workdirs.recovery.retry", { name: project?.name ?? managedDirectory() })}</button>}
  </div>;
}

export function WorkingDirectoryPicker({ directory, thread, disabled }: {
  directory: ReturnType<typeof useWorkingDirectory>; thread?: boolean; disabled?: boolean;
}) {
  useI18n();
  const trigger = useRef<HTMLButtonElement>(null);
  const [portal, setPortal] = useState<HTMLElement>();
  const [open, setOpen] = useState(false);
  const [managing, setManaging] = useState(false);
  const [search, setSearch] = useState("");
  const { state, perform, reload } = directory;
  const active = state.status === "ready" ? state.value : undefined;
  const project = active?.effectiveProject;
  const unavailable = state.status === "error";
  const busy = state.status === "loading" || state.status === "saving";
  const label = thread ? t("preferences.tabs.directories") : t("workdirs.picker.defaultLabel");
  const value = state.status === "loading" ? t("workdirs.picker.reading") : state.status === "saving" ? t("workdirs.picker.updating") : unavailable ? t("matrixconversations.friends.pendingConfirm") : project?.name ?? (thread ? t("workdirs.picker.dedicated") : managedDirectory());
  const source = active?.selection === "inherit" ? t("workdirs.picker.followAgent") : label;
  const filtered = active?.projects.filter(item => (item.name + " " + item.root).toLowerCase().includes(search.trim().toLowerCase()));
  const id = thread ? "im-chat-working-directory" : "im-agent-working-directory";
  const select = async (action: DirectoryAction) => {
    if (await perform(action)) setOpen(false);
  };

  const option = (selection: string | null, title: string, root?: string) => <button key={selection ?? "managed"} type="button"
    aria-pressed={selection === active?.selection} disabled={busy || disabled} data-testid={`${id}-${selection ?? "managed"}`}
    onClick={() => {
      if (selection === active?.selection) setOpen(false);
      else void select({ kind: "select", selection });
    }}>
    <span><strong>{title}</strong>{root && <small>{root}</small>}</span>
    {selection === active?.selection && <Check size={15} aria-hidden="true" />}
  </button>;

  if (managing && portal) return createPortal(<div onSubmit={event => event.stopPropagation()}><Modal title={t("preferences.tabs.directories")} className="im-dialog im-directory-dialog" onClose={() => setManaging(false)}>
    <WorkingDirectories />
  </Modal></div>, portal);

  return <Popover.Root open={open} onOpenChange={next => {
    if (next) setPortal(trigger.current?.closest<HTMLElement>("dialog[open]") ?? trigger.current?.closest<HTMLElement>(".im-app") ?? undefined);
    if (!next) setSearch("");
    setOpen(next);
  }}>
    <Popover.Trigger ref={trigger} type="button" data-testid={id} className={`im-working-directory-trigger${thread ? "" : " im-working-directory-default"}`}
      disabled={busy || (disabled && !unavailable)} aria-busy={busy} title={`${source} · ${project?.root ?? value}`}>
      <FolderOpen size={thread ? 15 : 17} aria-hidden="true" /><span>{source}</span><strong>{value}</strong><ChevronDown size={13} aria-hidden="true" />
    </Popover.Trigger>
    <Popover.Portal container={portal}>
      <Popover.Content className="im-working-directory-popover" aria-label={label} data-testid={`${id}-options`}
        side={thread ? "top" : "bottom"} align="start" sideOffset={7} collisionPadding={10}
        collisionBoundary={portal?.tagName === "DIALOG" ? portal : undefined}>
        {state.status === "error" && <>
          <p role="alert">{state.message}</p>
          <button type="button" data-testid={`${id}-retry`} onClick={reload}>{t("common.reload")}</button>
        </>}
        {busy && <p role="status">{value}…</p>}
        {active && <>
          {active.projects.length > 5 && <input type="search" data-testid={`${id}-search`} aria-label={t("workdirs.picker.searchLabel")} placeholder={t("workdirs.list.searchPlaceholder")}
            value={search} onChange={event => setSearch(event.target.value)} />}
          {!search && <>
            {thread && option("inherit", t("workdirs.picker.followAgentSettings"), active.defaultProject?.root ?? managedDirectory())}
            {option(null, managedDirectory())}
          </>}
          {!!active.projects.length && !search && <hr />}
          {filtered?.map(item => option(item.id, item.locationRevision === 0 ? item.name + " · " + t("workdirs.entry.needsReselect") : item.name, item.root))}
          {search && !filtered?.length && <p>{t("workdirs.list.noMatch")}</p>}
          <hr />
          <button type="button" className="im-directory-action" data-testid={`${id}-add`} disabled={disabled} onClick={() => void select({ kind: "choose" })}>
            <span>{t("workdirs.picker.addFolder")}</span><Plus size={15} aria-hidden="true" />
          </button>
          <button type="button" data-testid={`${id}-manage`} disabled={disabled} onClick={() => { setOpen(false); setManaging(true); }}>
            {t("workdirs.picker.manage")}<Settings2 size={15} aria-hidden="true" />
          </button>
        </>}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
