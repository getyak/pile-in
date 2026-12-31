import { PlanRow, planState, planSummary, manualLabel, triggerName, planDate } from "./PlanUI";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, GitFork, ChevronRight, Clock3, FolderOpen, Link2, Loader2, Pause, Play, Settings2 } from "lucide-react";
import { t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { api, key, RequestError } from "./api";
import { Modal, Reader } from "./ConversationPanels";
import { ContactStatusDetails } from "./ContactStatusDetails";
import type { AgentControl, AgentGoal, AgentSchedule } from "./agent-control-types";
import type { Contact } from "./types";
import { isSharedAgentHarness } from "../server/local-harness.mjs";
import "./agent-profile.css";
import "./agent-fork.css";
import antigravityIcon from "@agentstudio/brand/assets/antigravity.png";
import { isGeminiCli } from "./google-agents";
import { AgentFork, AgentForkAction, ForkOrigin, canForkAgent } from "./AgentFork";
import { AgentCard } from "./AgentCard";
import { ContactLabels, contactLabelTarget } from "./ContactLabels";
import { AgentOriginTag } from "./AgentOriginTag";
import { contactDescription } from "./contact-presence";
import { AgentToolAccess } from "./AgentToolAccess";
import { AgentWorkspaceEditor, type WorkspaceFile } from "./AgentWorkspaceEditor";
import { AgentSoul } from "./AgentSoul";
import { AgentCardIdentity, ownedAgentCardPortrait } from "./SharedAgentProfile";
import { desktopBridge } from "./native";
import { supportsWorkingDirectory, useWorkingDirectory, WorkingDirectoryPicker } from "./WorkingDirectoryPicker";

function localDateTime(instant: string) {
  const date = new Date(instant);
  return new Date(+date - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
type Settings = { goal: AgentGoal; scheduler: AgentSchedule };
const runLabelIds: Record<string, MessageId | undefined> = { queued: "runs.delivery.queued.label", running: "task.work.group.running", needs_input: "agentprofile.run.needsInput", verifying: "agentprofile.run.verifying", completed: "timeline.run.completed", failed: "connections.run.failed", cancelled: "runs.status.cancelled", blocked: "connections.run.blocked", unknown: "connections.run.unknown" };
const runLabel = (status: string) => { const id = runLabelIds[status]; return id ? t(id) : status; };
const settingsOf = (control: AgentControl): Settings => ({ goal: { ...control.goal }, scheduler: { ...control.scheduler } });
const isVersionConflict = (error: unknown) => error instanceof RequestError && error.status === 409 && ["version_conflict", "conflict"].includes(error.code);
const describeError = (error: unknown) => error instanceof Error ? error.message : t("agentprofile.error.connection");
const formatDate = (value: string, timeZone?: string) => {
  try { return new Date(value).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", ...(timeZone ? { timeZone } : {}) }); }
  catch { return new Date(value).toLocaleString("zh-CN"); }
};

export function AgentProfile({ onTemplate, initialFork, onForked, contact, onClose, onEdit, onChanged, onOpenThread, pendingApprovals, onApprovals, onShare, onGroupShare, onWorkingDirectoryChanged, onAntigravity, initialPlanId, initialRunsOpen = false }: {
  onTemplate?: () => void;
  initialFork?: boolean;
  onForked: (id: string) => void;
  onAntigravity?: () => void;
  contact: Contact; onClose: () => void; onEdit: () => void; onChanged: () => Promise<void>; onOpenThread: (id: string) => void; pendingApprovals: number; onApprovals: () => void; onShare?: () => void; onGroupShare?: () => void; onWorkingDirectoryChanged?: () => void; initialPlanId?: string; initialRunsOpen?: boolean;
}) {
  useI18n();
  const description = contact.card?.description ?? contactDescription(contact);
  const workspace = contact.kind === "agent" && contact.binding?.type === "local" && !contact.systemRole && contact.added !== false;
  const linked = contact.connectionType === "a2a";
  const canFork = canForkAgent(contact);
  const [forkOpen, setForkOpen] = useState(Boolean(initialFork && canFork));
  const forkButton = useRef<HTMLButtonElement>(null);
  const forkSaving = useRef(false);
  const restoreFork = useRef(false);
  useLayoutEffect(() => {
    if (!forkOpen && restoreFork.current) { forkButton.current?.focus(); restoreFork.current = false; }
  }, [forkOpen]);
  const workingDirectoryPath = desktopBridge()?.chooseExecutionProject && supportsWorkingDirectory(contact) ? `/contacts/${contact.id}/working-directory` : undefined;
  const workingDirectory = useWorkingDirectory(workingDirectoryPath,
    contact.binding?.type === "local" ? contact.binding.localAgentId : undefined, onWorkingDirectoryChanged);
  const soulWorkspace = workspace || contact.systemRole === "guide";
  const [soulEditing, setSoulEditing] = useState(false);
  const [workspaceRevision, setWorkspaceRevision] = useState(0);
  const [updatedSoul, setUpdatedSoul] = useState<WorkspaceFile>();
  const [runsOpen, setRunsOpen] = useState(initialRunsOpen);
  const runsToggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (initialRunsOpen) runsToggle.current?.scrollIntoView({ block: "start" });
  }, [initialRunsOpen]);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [changingVisibility, setChangingVisibility] = useState(false);
  const [control, setControl] = useState<AgentControl | null>(null);
  const [reading, setReading] = useState<AgentControl["document"]>();
  const [plans, setPlans] = useState<AgentControl[]>([]);
  const savedPlans = plans.filter(plan => plan.version && plan.goal.text);
  const selection = useRef(initialPlanId);
  const catalog = (root: AgentControl) => {
    const { plans: more = [], ...first } = root;
    const all = [first, ...more];
    setPlans(all);
    const current = all.find(plan => plan.planId === selection.current) ?? (first.version ? first : more[0] ?? first);
    if (!selection.current) selection.current = current.planId;
    return current;
  };
  const selectPlan = (plan: AgentControl) => {
    selection.current = plan.planId;
    setControl(plan); setSettings(settingsOf(plan)); setVersion(plan.version);
    setNotice(""); setError(""); setConflict(false);
    runRequest.current = null; saveRequest.current = null;
  };
  const [settings, setSettings] = useState<Settings | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [loading, setLoading] = useState(contact.kind === "agent");
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<"save" | "pause" | "run" | "">("");
  const [conflict, setConflict] = useState(false);
  const dirtyRef = useRef(false), actionRef = useRef(false), mounted = useRef(true);
  const loadSequence = useRef(0);
  const saveRequest = useRef<{ signature: string; clientId: string } | null>(null);
  const runRequest = useRef<{ preview?: boolean; version: number; planId?: string; clientId: string } | null>(null);
  const dirty = Boolean(settings && control && JSON.stringify(settings) !== JSON.stringify(settingsOf(control)));
  dirtyRef.current = dirty;

  useEffect(() => {
    mounted.current = true;
    if (contact.kind !== "agent") { setLoading(false); return () => { mounted.current = false; }; }
    let disposed = false;
    const load = async (initial = false) => {
      if (actionRef.current) return;
      const sequence = ++loadSequence.current;
      try {
        const root = await api<AgentControl>(`/contacts/${contact.id}/control`);
        if (disposed || sequence !== loadSequence.current || actionRef.current) return;
        if (!initial && selection.current && selection.current !== "default" && !root.plans?.some(plan => plan.planId === selection.current)) return;
        const next = catalog(root);
        setControl(next);
        if (initial || (!dirtyRef.current && !actionRef.current)) { setSettings(settingsOf(next)); setVersion(next.version); }
        if (initial) setError("");
      } catch (error) { if (!disposed && initial) setError(describeError(error)); }
      finally { if (!disposed) setLoading(false); }
    };
    void load(true);
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 10000);
    return () => { disposed = true; mounted.current = false; clearInterval(timer); };
  }, [contact.id, contact.kind]);

  const reload = async () => {
    if (actionRef.current) return;
    const sequence = ++loadSequence.current;
    setLoading(true); setError("");
    try {
      const root = await api<AgentControl>(`/contacts/${contact.id}/control`);
      if (!mounted.current || sequence !== loadSequence.current) return;
      const next = catalog(root);
      setControl(next); setSettings(settingsOf(next)); setVersion(next.version); setConflict(false); setNotice("");
      saveRequest.current = null; runRequest.current = null;
    } catch (error) { if (mounted.current) setError(describeError(error)); }
    finally { if (mounted.current) setLoading(false); }
  };
  const change = (next: Settings) => { dirtyRef.current = true; setSettings(next); setNotice(""); };
  const save = async (next = settings, action: "save" | "pause" = "save") => {
    if (!next || version === null || actionRef.current) return;
    loadSequence.current += 1;
    actionRef.current = true; setBusy(action); setError(""); setNotice("");
    const fields = { version, planId: control?.planId, ...next };
    const signature = JSON.stringify(fields);
    if (saveRequest.current?.signature !== signature) saveRequest.current = { signature, clientId: key() };
    try {
      const result = await api<AgentControl>(`/contacts/${contact.id}/control`, { ...fields, clientId: saveRequest.current.clientId });
      if (mounted.current) {
        setPlans(list => list.some(item => item.planId === result.planId)
          ? list.map(item => item.planId === result.planId ? result : item) : [...list, result]);
        dirtyRef.current = false; setControl(result); setSettings(settingsOf(result)); setVersion(result.version); setConflict(false);
        setNotice(action === "pause" ? t("agentprofile.notice.paused") : t("agentprofile.notice.saved"));
        saveRequest.current = null; runRequest.current = null;
      }
      window.dispatchEvent(new Event("pile-plan-change"));
      await onChanged();
    } catch (error) { if (mounted.current) { setConflict(isVersionConflict(error)); setError(describeError(error)); } }
    finally { actionRef.current = false; if (mounted.current) setBusy(""); }
  };
  const run = async (preview = false) => {
    if (!control || dirty || actionRef.current) return;
    loadSequence.current += 1;
    actionRef.current = true; setBusy("run"); setError(""); setNotice("");
    if (!runRequest.current || Boolean(runRequest.current.preview) !== preview || runRequest.current.version !== control.version)
      runRequest.current = { version: control.version, planId: control.planId, clientId: key(), ...(preview ? { preview } : {}) };
    try {
      const result = await api<{ control: AgentControl; threadId: string; runId: string }>(`/contacts/${contact.id}/run`, runRequest.current);
      if (mounted.current) {
        setControl(result.control); setSettings(settingsOf(result.control)); setVersion(result.control.version); runRequest.current = null;
        setNotice(t("agentprofile.notice.runScheduled"));
      }
      window.dispatchEvent(new Event("pile-plan-change"));
      await onChanged();
    } catch (error) { if (mounted.current) { setConflict(isVersionConflict(error)); setError(describeError(error)); } }
    finally { actionRef.current = false; if (mounted.current) setBusy(""); }
  };
  const changeVisibility = async () => {
    if (changingVisibility) return;
    setChangingVisibility(true); setError(""); setNotice("");
    const federatedVisibility = contact.federatedVisibility === "private" ? "shareable" : "private";
    try {
      await api(`/contacts/${contact.id}`, { clientId: key(), version: contact.version, federatedVisibility });
      await onChanged();
      if (mounted.current) setNotice(federatedVisibility === "private" ? t("agentprofile.notice.visibilityStopped") : t("agentprofile.notice.visibilityShareable"));
    } catch (error) { if (mounted.current) setError(describeError(error)); }
    finally { if (mounted.current) setChangingVisibility(false); }
  };

  const title = forkOpen ? t(linked ? "agentprofile.fork.linked" : "agentprofile.fork.title")
    : contact.kind === "agent" ? t("card.title.card") : t("messenger.contact.infoTitle");
  return <Modal title={title} onClose={() => { if (!forkSaving.current) onClose(); }} className="im-dialog im-agent-dialog">
    <article className="im-agent-profile profile-card-surface" data-testid="im-agent-profile" data-contact-id={contact.id}>
      {forkOpen && <AgentFork contact={contact} saving={forkSaving} onBack={() => initialFork ? onClose() : setForkOpen(false)} onCreated={onForked} />}
      <div hidden={forkOpen}>
      <header className="im-agent-profile-identity profile-card-header" hidden={soulEditing}>
        <AgentCardIdentity contact={ownedAgentCardPortrait(contact)} description={description}>
          <div className="im-agent-profile-name"><AgentOriginTag origin={contact.agentOrigin} deviceName={contact.presence?.deviceName} /><span className="im-agent-profile-handle">@{contact.handle}</span></div>
          <ContactStatusDetails contact={contact} />
          <ForkOrigin contact={contact} profile />
          <ContactLabels agents target={contactLabelTarget(contact.id)} />
        </AgentCardIdentity>
        {(onShare || canFork) && <div className="profile-quick-actions">
          <AgentForkAction contact={contact} buttonRef={forkButton} disabled={!!busy}
            onOpen={() => { restoreFork.current = true; setForkOpen(true); }} />
          {onShare && <button type="button" data-testid="im-agent-share" onClick={onShare}><Link2 size={16} aria-hidden="true" />{t("agentprofile.action.share")}</button>}
        </div>}
      </header>
      {contact.systemRole === "guide" && onTemplate && <button type="button" className="im-agent-basic" data-testid="bot-profile-template" onClick={onTemplate}>
        <GitFork size={17}/><span>{t("agentprofile.bot.explore")}<small>{t("agentprofile.bot.templateHint")}</small></span><ChevronRight size={16}/>
      </button>}
      {contact.kind === "agent" && (soulWorkspace || contact.binding) && <AgentSoul key={String(soulWorkspace)} contact={contact}
        workspace={soulWorkspace} editing={soulEditing} onEditing={setSoulEditing} onChanged={onChanged} workspaceRevision={workspaceRevision} onWorkspaceSaved={setUpdatedSoul} />}
      <div className="im-agent-profile-details" hidden={soulEditing}>
      {onAntigravity && contact.binding?.type === "local" && isGeminiCli(contact.binding.localAgentId) &&
        <button type="button" className="im-agent-basic" data-testid="im-agent-antigravity" disabled={dirty || Boolean(busy) || workspaceOpen} onClick={onAntigravity}>
          <img src={antigravityIcon} alt="" width="17" height="17" />
          <span>{t("localagents.antigravity.open")}<small>{t("localagents.antigravity.personal")}</small></span>
          <ChevronRight size={16} aria-hidden="true" />
        </button>}
      {contact.kind === "agent" && <button ref={runsToggle} type="button" className="im-agent-basic im-agent-run-link" data-testid="im-agent-runs-open"
        aria-expanded={runsOpen} aria-controls="im-agent-runs" onClick={() => setRunsOpen(open => !open)}>
        <Clock3 size={17} aria-hidden="true" />
        <span>{t("agentprofile.section.runs")}<small>{savedPlans.length ? planSummary(savedPlans) : t("agentprofile.section.runsHint")}</small></span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>}
      {contact.kind === "agent" && <section className="im-agent-runs" id="im-agent-runs" hidden={!runsOpen}>
        {loading && !control && <p className="im-agent-loading" role="status"><Loader2 size={16} className="working" />{t("agentprofile.status.loadingControl")}</p>}
        {control && settings && <form className="im-form im-agent-control" data-testid="im-agent-control" onSubmit={event => { event.preventDefault(); if (!control.draft) void save(); }}>
          {savedPlans.length > 0 && <section className="im-agent-section im-plan-picker">
            <div className="im-agent-section-heading"><h3>{t("agentprofile.schedule.plans")}</h3>
              {dirty ? <button type="button" className="im-text-button" disabled={Boolean(busy)} onClick={() => selectPlan(control)}>{t("agentprofile.schedule.discard")}</button>
                : <button type="button" className="im-text-button" disabled={Boolean(busy) || !control.version || !control.supported} data-testid="im-plan-add" onClick={() => selectPlan({
                  ...control, document: undefined, planId: "plan_" + key(), version: 0, draft: false, state: "idle", nextRunAt: null, lastReason: "", recentRuns: [],
                  goal: { text: "", status: "paused" }, scheduler: { enabled: false, mode: "daily", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, time: "09:00", intervalMinutes: 60, maxRunsPerDay: 4, allowTools: false },
                })}>＋ {t("agentprofile.schedule.add")}</button>}
            </div>
            {savedPlans.map(plan => {
              const selected = plan.planId === control.planId;
              const item = selected ? control : plan;
              return <button key={plan.planId ?? "default"} type="button" aria-pressed={selected} className="im-plan-row" data-testid={`im-plan-${plan.planId ?? "default"}`}
                disabled={Boolean(busy) || dirty} onClick={() => selectPlan(item)}>
                <PlanRow plan={item} />
              </button>;
            })}
          </section>}
          <section className="im-agent-section"><div className="im-agent-section-heading"><h3>{t("agentprofile.section.goal")}</h3><span className={`im-agent-state ${control.state}`} data-testid="im-agent-state" role="status">{planState(control)}</span></div>
            <label className="im-agent-field plan-title">{t("agentprofile.plan.title")}
              <input data-testid="im-plan-title" maxLength={80} value={settings.goal.title ?? ""} disabled={Boolean(busy)}
                onChange={event => change({ ...settings, goal: { ...settings.goal, title: event.target.value } })} /></label>
            <label className="im-agent-field">{t("agentprofile.goal.label")}<textarea rows={3} required={settings.scheduler.enabled || control.draft} maxLength={12000} placeholder={t("agentprofile.goal.placeholder")} value={settings.goal.text} disabled={Boolean(busy)} data-testid="im-agent-goal" onChange={event => change({ ...settings, goal: { ...settings.goal, text: event.target.value, ...(!settings.goal.text.trim() && !control.goal.text.trim() && settings.goal.status === "paused" && event.target.value.trim() ? { status: "active" as const } : {}) } })} /></label>
            <label className="im-agent-field im-agent-goal-status" hidden={control.draft}>{t("agentprofile.goal.statusLabel")}<select value={settings.goal.status} disabled={Boolean(busy)} data-testid="im-agent-goal-status" onChange={event => change({ ...settings, goal: { ...settings.goal, status: event.target.value as AgentGoal["status"] }, scheduler: { ...settings.scheduler, ...(event.target.value !== "active" ? { enabled: false } : {}) } })}><option value="active">{t("task.status.running")}</option><option value="paused">{t("agentprofile.state.paused")}</option><option value="completed">{t("timeline.run.completed")}</option></select></label>
            {(!control.supported || contact.availability !== "ready") && <p className="im-callout" data-testid="im-agent-unsupported">{control.unsupportedReason || contact.availabilityReason || (contact.availability !== "ready" ? t("agentprofile.callout.unavailable") : t("agentprofile.callout.unsupported"))}</p>}
          </section>
          <section className="im-agent-section"><div className="im-agent-section-heading"><h3>{t("agentprofile.section.schedule")}</h3><label className="im-agent-switch" hidden={control.draft}><input type="checkbox" checked={settings.scheduler.enabled} disabled={Boolean(busy) || ((!control.supported || contact.availability !== "ready") && !settings.scheduler.enabled)} data-testid="im-agent-schedule-enabled" onChange={event => change({ ...settings, scheduler: { ...settings.scheduler, enabled: event.target.checked }, goal: { ...settings.goal, ...(event.target.checked ? { status: "active" as const } : {}) } })} /><span>{t("agentprofile.schedule.enable")}</span></label></div>
            <p className="im-field-hint">{t("agentprofile.schedule.hint")}</p>
            {(settings.scheduler.enabled || control.draft) && <div className="im-agent-schedule-fields">
              <label className="im-agent-field">{t("agentprofile.schedule.modeLabel")}<select value={settings.scheduler.mode} disabled={Boolean(busy) || !control.supported} data-testid="im-agent-schedule-mode" onChange={event => change({ ...settings, scheduler: { ...settings.scheduler, mode: event.target.value as AgentSchedule["mode"], intervalMinutes: event.target.value === "autonomous" ? Math.min(1440, settings.scheduler.intervalMinutes) : settings.scheduler.intervalMinutes } })}><option value="once">{t("agentprofile.schedule.once")}</option><option value="weekdays">{t("agentprofile.schedule.weekdays")}</option><option value="interval">{t("agentprofile.schedule.modeInterval")}</option><option value="daily">{t("agentprofile.schedule.modeDaily")}</option><option value="autonomous" disabled={!control.autonomousSupported}>{t("agentprofile.schedule.modeAutonomous")}{!control.autonomousSupported ? t("agentprofile.schedule.modeAutonomousUnsupported") : ""}</option></select></label>
              {settings.scheduler.mode === "once" ? <label className="im-agent-field">{t("agentprofile.schedule.localTime")}
                <input type="datetime-local" required disabled={Boolean(busy)} data-testid="im-plan-at"
                  value={settings.scheduler.at ? localDateTime(settings.scheduler.at) : ""}
                  onChange={event => change({ ...settings, scheduler: { ...settings.scheduler, at: event.target.value ? new Date(event.target.value).toISOString() : undefined, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } })} />
              </label> : ["daily", "weekdays"].includes(settings.scheduler.mode) ? <div className="im-agent-field-row"><label className="im-agent-field">{t("agentprofile.schedule.dailyTime")}<input type="time" required value={settings.scheduler.time} disabled={Boolean(busy)} data-testid="im-agent-schedule-time" onChange={event => change({ ...settings, scheduler: { ...settings.scheduler, time: event.target.value } })} /></label><label className="im-agent-field">{t("agentprofile.schedule.timeZone")}<input required maxLength={80} value={settings.scheduler.timeZone} disabled={Boolean(busy)} placeholder="Asia/Shanghai" data-testid="im-agent-schedule-timezone" onChange={event => change({ ...settings, scheduler: { ...settings.scheduler, timeZone: event.target.value } })} /></label></div> : <label className="im-agent-field">{settings.scheduler.mode === "autonomous" ? t("agentprofile.schedule.firstWait") : t("agentprofile.schedule.interval")}<input type="number" required min={15} max={settings.scheduler.mode === "autonomous" ? 1440 : 10080} step={1} value={settings.scheduler.intervalMinutes || ""} disabled={Boolean(busy)} data-testid="im-agent-schedule-interval" onChange={event => change({ ...settings, scheduler: { ...settings.scheduler, intervalMinutes: Number(event.target.value) } })} /></label>}
              {settings.scheduler.mode === "autonomous" && <p className="im-field-hint" data-testid="im-agent-autonomous-hint">{t("agentprofile.schedule.autonomousHint")}</p>}
              <details className="plan-advanced" data-testid="im-plan-advanced">
                <summary>{t("agentprofile.plan.advanced")}</summary>
                <label className="im-agent-field">{t("agentprofile.schedule.quota")}<input type="number" required min={1} max={24} step={1} value={settings.scheduler.maxRunsPerDay || ""} disabled={Boolean(busy)} data-testid="im-agent-schedule-limit" onChange={event => change({ ...settings, scheduler: { ...settings.scheduler, maxRunsPerDay: Number(event.target.value) } })} /></label>
                <small>{t("agentprofile.plan.quotaHelp")}</small>
              </details>
            </div>}
            {control.autonomousSupported && <label className="im-agent-switch im-plan-tools">
              <input type="checkbox" checked={Boolean(settings.scheduler.maintainDocument)} disabled={Boolean(busy)} data-testid="im-plan-document"
                onChange={event => change({ ...settings, scheduler: { ...settings.scheduler, maintainDocument: event.target.checked } })} />
              <span>{t("agentprofile.schedule.document")}<small>{t("agentprofile.schedule.documentHint")}</small></span>
            </label>}
            {control.document && <button className="im-text-button" type="button" data-testid="im-plan-document-open"
              onClick={() => setReading(control.document)}>{t("agentprofile.schedule.openDocument", { revision: control.document.revision })}</button>}
            {control.autonomousSupported && <label className="im-agent-switch im-plan-tools">
              <input type="checkbox" checked={Boolean(settings.scheduler.allowTools)} disabled={Boolean(busy)} data-testid="im-plan-tools"
                onChange={event => change({ ...settings, scheduler: { ...settings.scheduler, allowTools: event.target.checked } })} />
              <span>{t("agentprofile.schedule.tools")}<small>{t("agentprofile.schedule.toolsHint")}</small></span>
            </label>}
            {control.draft && !dirty && control.firstRunAt && <div className="im-agent-next"><Clock3 size={15} />
              <span>{t("agentprofile.plan.first")}<strong>{planDate(control.firstRunAt, control.scheduler.timeZone)}</strong></span></div>}
            {!control.draft && <div className="im-agent-next" data-testid="im-agent-next-run"><Clock3 size={15} /><span>{t("agentprofile.status.nextRun")}<strong>{control.nextRunAt ? formatDate(control.nextRunAt, control.scheduler.timeZone) : control.state === "running" ? t("agentprofile.status.afterCurrentRun") : t("agentprofile.status.notScheduled")}</strong></span><small>{t("agentprofile.status.runsToday", { count: control.runsToday })}</small></div>}
            {control.lastReason && <p className="im-field-hint" data-testid="im-agent-last-reason">{control.lastReason}</p>}
          </section>
          {!control.draft && control.goal.status === "active" && !dirty && <div className="plan-run-hint">
            {control.autonomousSupported && <div>{t("agentprofile.plan.testHint")}</div>}
            {t("agentprofile.plan.manualHint")}
          </div>}
          <div className="im-agent-actions">
            {((control.draft && settings.goal.status !== "completed") || (!dirty && control.goal.text && control.goal.status === "paused")) && control.supported && <button type="button" className="im-primary"
              disabled={Boolean(busy) || conflict || !settings.goal.text.trim() || contact.availability !== "ready"} data-testid="im-plan-enable"
              onClick={() => void save({ goal: { ...settings.goal, status: "active" }, scheduler: { ...settings.scheduler, enabled: true } })}>
              <Play size={15} />{control.draft ? t("agentprofile.schedule.approve") : t("agentprofile.schedule.resume")}</button>}
            {control.draft && <button type="button" className="im-secondary" data-testid="im-plan-decline" disabled={Boolean(busy) || conflict}
              onClick={() => void save({ goal: { ...control.goal, status: "completed" }, scheduler: { ...control.scheduler, enabled: false } })}>
              {t("agentprofile.schedule.decline")}</button>}
            <button className="im-primary" type="submit" hidden={!dirty || (control.draft && settings.goal.status !== "completed")} disabled={Boolean(busy) || !dirty || conflict} data-testid="im-agent-save">{busy === "save" ? <Loader2 size={16} className="working" /> : <Check size={16} />}{busy === "save" ? t("contacts.saving") : t("agentprofile.action.saveSettings")}</button>
            {!control.draft && control.autonomousSupported && control.goal.status === "active" && !dirty &&
              <button type="button" className="im-secondary" disabled={Boolean(busy) || !control.supported || contact.availability !== "ready" || !control.goal.text.trim() || ["running", "queued"].includes(control.state) || conflict}
                data-testid="im-plan-preview" onClick={() => void run(true)}>{t("agentprofile.plan.preview")}</button>}
            <button className="im-secondary" type="button" hidden={control.draft} disabled={Boolean(busy) || !control.supported || contact.availability !== "ready" || dirty || !control.goal.text.trim() || control.goal.status !== "active" || ["running", "queued"].includes(control.state) || conflict} data-testid="im-agent-run-now" onClick={() => void run()}>{busy === "run" ? <Loader2 size={15} className="working" /> : <Play size={15} />}{manualLabel(control)}</button>{control.goal.status === "active" && (control.scheduler.enabled || ["running", "queued", "scheduled"].includes(control.state)) && <button className="im-text-button" type="button" disabled={Boolean(busy) || dirty || conflict} data-testid="im-agent-pause" onClick={() => void save({ ...settings, goal: { ...settings.goal, status: "paused" }, scheduler: { ...settings.scheduler, enabled: false } }, "pause")}><Pause size={15} />{t("agentprofile.action.pauseFuture")}</button>}</div>
          {dirty && <p className="im-field-hint" data-testid="im-agent-unsaved">{t("agentprofile.notice.unsaved")}</p>}
        </form>}
        {reading && reading.id === control?.document?.id && <Reader artifact={reading.artifact} sources={[]} onClose={() => setReading(undefined)} />}
        {control && <section className="im-agent-section im-agent-history" data-testid="im-agent-history"><h3>{t("agentprofile.section.recentRuns")}</h3>{control.recentRuns.length ? control.recentRuns.map(run => <div className="im-agent-history-item" key={run.runId} data-testid={`im-agent-run-${run.runId}`}><div><span>{run.trigger && <>{triggerName(run.trigger)} · </>}{runLabel(run.status)}</span><time dateTime={run.createdAt}>{formatDate(run.createdAt)}</time>{run.error && <p>{run.error}</p>}</div><button type="button" className="im-text-button" data-testid={`im-agent-run-open-${run.runId}`} onClick={() => onOpenThread(run.threadId)}>{t("matrixagentcard.action.viewChat")}<ChevronRight size={14} /></button></div>) : <p className="im-field-hint">{t("agentprofile.empty.noRuns")}</p>}</section>}
      </section>}
      <button type="button" className="im-agent-basic" data-testid="im-agent-basic" onClick={onEdit}><Settings2 size={17} /><span>{t("agentprofile.section.basic")}<small>{contact.kind === "agent" ? `${contact.providerName || t("agentprofile.basic.assistant")} · ${contact.binding?.type === "local" && contact.binding.localAgentId === "dsh" ? "API" : contact.execution?.model || t("agentprofile.model.default")}${contact.execution?.thinking ? ` · ${contact.execution.thinking}` : ""}` : t("agentprofile.basic.contactDetails")}</small></span><ChevronRight size={16} /></button>
      {workingDirectoryPath && <WorkingDirectoryPicker directory={workingDirectory} />}
      {workspace && <>
        <button type="button" className="im-agent-basic" data-testid="im-agent-workspace-open" aria-expanded={workspaceOpen}
          aria-controls="im-agent-workspace" onClick={() => setWorkspaceOpen(open => !open)}><FolderOpen size={17} aria-hidden="true" /><span>{t("agentprofile.section.workspace")}<small>{t("agentprofile.section.workspaceHint")}</small></span><ChevronRight size={16} /></button>
        {workspaceOpen && <AgentWorkspaceEditor contactId={contact.id} updatedSoul={updatedSoul} onFileChanged={path => {
          if (path === "SOUL.md") setWorkspaceRevision(revision => revision + 1);
        }} />}
      </>}
      {contact.kind === "agent" && contact.binding?.type === "local" && isSharedAgentHarness(contact.binding.localAgentId) &&
        !contact.systemRole && !contact.externalGuest && !contact.groupLegacy && contact.added !== false && <section className="im-agent-section">
        <label className="im-agent-switch"><input type="checkbox" checked={contact.federatedVisibility !== "private"} disabled={changingVisibility}
          data-testid="im-agent-federated-visibility" onChange={() => void changeVisibility()} /><span>{t("agentprofile.visibility.matrix")}</span></label>
        <p className="im-field-hint">{t("agentprofile.visibility.hint")}</p>
      </section>}
      {contact.kind === "agent" && <section className="im-agent-section">
        <div className="im-agent-actions">
          {onGroupShare && <button className="im-secondary" type="button" data-testid="im-agent-group-share" onClick={onGroupShare}>{t("agentprofile.action.groupShare")}</button>}
          <button className="im-secondary" type="button" data-testid="im-agent-tools-open" aria-expanded={toolsOpen}
            aria-controls="im-agent-tools" onClick={() => setToolsOpen(open => !open)}>{t("agentprofile.action.toolAccess")}</button>
          <button className="im-text-button" type="button" data-testid="im-agent-approvals" onClick={onApprovals}>
            {t("runs.details.decisions")}{pendingApprovals > 0 ? t("agentprofile.approvals.pending", { count: pendingApprovals }) : ""}
          </button>
        </div>
        {toolsOpen && <div id="im-agent-tools"><AgentToolAccess contact={contact} /></div>}
      </section>}
        {error && <div className="im-agent-error" role="alert" data-testid="im-agent-error"><p>{error}</p><button type="button" className="im-text-button" disabled={Boolean(busy) || loading} data-testid="im-agent-reload" onClick={() => void reload()}>{conflict ? t("agentprofile.action.loadLatest") : control ? t("agentprofile.action.reloadSaved") : t("agentprofile.action.retryRead")}</button></div>}
        {notice && <p className="im-agent-notice" role="status" data-testid="im-agent-notice"><Check size={15} />{notice}</p>}
      {contact.kind === "agent" && <AgentCard contact={contact} />}
      {contact.kind === "human" && <p className="im-field-hint">{t("agentprofile.hint.localContact")}</p>}
      </div>
      </div>
    </article>
  </Modal>;
}
