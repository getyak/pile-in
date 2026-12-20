import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight, Loader2, Sparkles } from "lucide-react";
import { activeLocale, t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { api, key } from "./api";
import { Modal } from "./ConversationPanels";
import { AgentOptions } from "./AgentOptions";
import { Avatar } from "./ContactAvatar";
import { agentDirectoryGroup, compareDirectoryContacts, contactDisplayName } from "./contact-directory.mjs";
import { desktopBridge } from "./native";
import type { AgentConfiguration, Contact, OnboardingContext, OnboardingJob, OnboardingSource } from "./types";

const running = (job: OnboardingJob | null) => Boolean(job && (job.cancelPending || ["queued", "probing", "analyzing"].includes(job.status)));
const labelIds: Record<OnboardingJob["status"], MessageId> = { queued: "agentprofile.onboarding.statusQueued", probing: "agentprofile.onboarding.statusProbing", analyzing: "agentprofile.onboarding.statusAnalyzing", completed: "agentprofile.onboarding.statusCompleted", failed: "agentprofile.onboarding.statusFailed", interrupted: "agentprofile.onboarding.statusInterrupted", cancelled: "agentprofile.onboarding.statusCancelled" };
/** Group names are separated the way the active language lists them. */
const groupSeparator = () => (activeLocale() === "en" ? ", " : "、");
const savedRequest = () => { try { return JSON.parse(localStorage.getItem("agentstudio.onboarding.request") || "null") as { signature: string; clientId: string } | null; } catch { return null; } };

export function AgentOnboarding({ contacts, onClose, onAdopted, onRefresh }: { contacts: Contact[]; onClose: () => void; onAdopted: (contact: Contact) => Promise<void>; onRefresh: () => Promise<void> }) {
  useI18n();
  const agents = contacts.filter(c => c.discovered && c.kind === "agent" && c.binding?.type === "local");
  const preferred = agents.find(c => c.binding?.type === "local" && c.binding.localAgentId === "codex" && c.availability === "ready") || agents.find(c => c.availability === "ready") || agents[0];
  const choices = [...agents].sort(compareDirectoryContacts);
  const [agentId, setAgentId] = useState(preferred?.id || "");
  const selected = agents.find(c => c.id === agentId);
  const [configuration, setConfiguration] = useState<AgentConfiguration>({ modelMode: "follow", thinking: "follow" });
  const [context, setContext] = useState<OnboardingContext | null>(null), [job, setJob] = useState<OnboardingJob | null>(null);
  const [goal, setGoal] = useState(() => { try { return localStorage.getItem("agentstudio.onboarding.goal") || ""; } catch { return ""; } });
  const [recent, setRecent] = useState(true), [memories, setMemories] = useState(true);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [loading, setLoading] = useState(true);
  const request = useRef(savedRequest()), adopting = useRef(new Map<string, string>());
  const inflight = useRef(false), live = useRef(true);
  useEffect(() => {
    live.current = true;
    void Promise.all([api<OnboardingContext>("/agent-onboarding/context"), api<{ jobs: OnboardingJob[] }>("/agent-onboarding")]).then(([sources, history]) => {
      if (!live.current) return; setContext(sources); setJob(history.jobs[0] || null);
    }).catch(e => { if (live.current) setError(e instanceof Error ? e.message : t("agentprofile.onboarding.errorWorkspace")); }).finally(() => { if (live.current) setLoading(false); });
    return () => { live.current = false; };
  }, []);
  useEffect(() => {
    if (!job || !running(job)) return;
    let stopped = false;
    const update = async () => {
      if (inflight.current || stopped) return;
      inflight.current = true;
      try { const next = await api<OnboardingJob>(`/agent-onboarding/${job.id}`); if (!stopped) { setJob(next); setError(""); } }
      catch (e) { if (!stopped) setError(e instanceof Error ? e.message : t("agentprofile.onboarding.errorInterrupted")); }
      finally { inflight.current = false; }
    };
    const timer = window.setInterval(() => void update(), 1500);
    const unsubscribe = desktopBridge()?.onChanged(() => void update());
    return () => { stopped = true; window.clearInterval(timer); unsubscribe?.(); };
  }, [job?.id, job?.status, job?.cancelPending]);
  const start = async () => {
    if (selected?.binding?.type !== "local") return;
    setBusy("start"); setError("");
    const fields = { agentId: selected.binding.localAgentId, configuration, goal, includeRecentMessages: recent, includeMemories: memories };
    const signature = JSON.stringify(fields);
    if (request.current?.signature !== signature) request.current = { signature, clientId: key() };
    try { localStorage.setItem("agentstudio.onboarding.request", JSON.stringify(request.current)); } catch { /* The current mounted request still remains stable. */ }
    try {
      const result = await api<OnboardingJob>("/agent-onboarding", { ...fields, clientId: request.current.clientId });
      if (live.current) setJob(result);
      request.current = null; try { localStorage.removeItem("agentstudio.onboarding.request"); } catch { /* Persisted replay remains safe. */ }
    } catch (e) { if (live.current) setError(e instanceof Error ? e.message : t("agentprofile.onboarding.errorNotStarted")); }
    finally { if (live.current) setBusy(""); }
  };
  const sourceList = (ids: string[]) => <ul className="im-onboarding-sources">{ids.map(sourceId => { const source = job?.sources.find(s => s.id === sourceId); return <li key={sourceId}>{source?.kind === "message" ? t("agentprofile.source.message") : source?.kind === "memory" ? t("agentprofile.source.memory") : source?.kind === "role" ? t("agentprofile.source.role") : t("agentprofile.source.group")} · {source?.label}<small>{source?.text || source?.description}</small></li>; })}</ul>;
  const active = running(job), shownSources = context?.sources.filter(s => s.kind === "group" || s.kind === "role").slice(0, 12) || [];
  return <Modal title={t("agentprofile.onboarding.title")} className="im-dialog im-onboarding-dialog" onClose={onClose}>
    <div className="im-form" data-testid="im-onboarding">
      <div className="im-onboarding-intro"><span className="im-onboarding-mark"><Sparkles size={23} /></span><div><h2>{t("agentprofile.onboarding.introTitle")}</h2><p>{t("agentprofile.onboarding.introBody")}</p></div></div>
      {loading && <p role="status">{t("agentprofile.onboarding.loading")}</p>}
      {!active && (job?.status !== "completed" || editing) && <>
        <label>{t("agentprofile.onboarding.agentLabel")}<select data-testid="im-onboarding-agent" value={agentId} disabled={Boolean(busy)} onChange={e => { setAgentId(e.target.value); setConfiguration({ modelMode: "follow", thinking: "follow" }); }}>
          {!agents.length && <option value="">{t("agentprofile.onboarding.noAgent")}</option>}
          {agentId && !selected && <option value={agentId} disabled>{t("agentprofile.onboarding.agentUnavailable")}</option>}
          {choices.map(contact => {
            const group = agentDirectoryGroup(contact);
            const context = group === "ready" ? contact.execution?.model || contact.profile?.defaults.model : ({ setup: t("contacts.directory.setup"), offline: t("contacts.directory.offline") })[group];
            return <option key={contact.id} value={contact.id} disabled={contact.availability !== "ready" && contact.availability !== "configuration_required"}>{contactDisplayName(contact)}{context && ` · ${context}`}</option>;
          })}
        </select></label>
        <AgentOptions profile={selected?.profile} value={configuration} onChange={setConfiguration} refreshing={busy === "refresh"} onRefresh={() => { setBusy("refresh"); void onRefresh().catch(e => setError(String(e))).finally(() => setBusy("")); }} />
        <label>{t("agentprofile.onboarding.goalLabel")}<textarea data-testid="im-onboarding-goal" maxLength={1500} rows={2} placeholder={t("agentprofile.onboarding.goalPlaceholder")} value={goal} onChange={e => { setGoal(e.target.value); try { localStorage.setItem("agentstudio.onboarding.goal", e.target.value); } catch { /* Keep the live draft. */ } }} /></label>
        <details className="im-onboarding-context"><summary data-testid="im-onboarding-context">{t("agentprofile.onboarding.contextLabel")}<span>{t("agentprofile.onboarding.contextCounts", { roles: context?.counts.roles || 0, groups: context?.counts.groups || 0 })}</span></summary><p>{t("agentprofile.onboarding.contextHint")}</p><label><input type="checkbox" data-testid="im-onboarding-recent" checked={recent} onChange={e => setRecent(e.target.checked)} />{t("agentprofile.onboarding.useRecent")}</label><label><input type="checkbox" data-testid="im-onboarding-memories" checked={memories} onChange={e => setMemories(e.target.checked)} />{t("agentprofile.onboarding.useMemories")}</label><ul>{shownSources.map((s: OnboardingSource) => <li key={s.id}>{s.kind === "role" ? t("agentprofile.onboarding.kindRole") : t("approvals.thread.group")} · {s.label}</li>)}</ul><p>{t("agentprofile.onboarding.excerptNote")}</p></details>
      </>}
      {job && <section className="im-onboarding-result" data-testid="im-onboarding-result">
        <div className="im-onboarding-status" role="status" aria-live="polite">{active ? <Loader2 size={18} className="working" /> : job.probe.status === "passed" ? <Check size={18} /> : null}<strong data-testid="im-onboarding-status">{job.cancelPending ? t("agentprofile.onboarding.stopping") : t(labelIds[job.status])}</strong></div>
        <p className="im-field-hint">{job.executionSnapshot.model || t("agentprofile.model.default")} · {job.executionSnapshot.thinking || t("agentprofile.thinking.defaultDepth")}{job.probe.status === "passed" ? t("agentprofile.onboarding.probePassed") : t("agentprofile.onboarding.probeNotPassed")}</p>
        {active && <button type="button" className="im-text-button" data-testid="im-onboarding-cancel" disabled={Boolean(busy) || job.cancelPending} onClick={() => { setBusy("cancel"); void api<OnboardingJob>(`/agent-onboarding/${job.id}/cancel`, { clientId: key() }).then(setJob).catch(e => setError(String(e))).finally(() => setBusy("")); }}>{t("agentprofile.onboarding.stop")}</button>}
        {job.error && <p className="im-error" role="alert">{job.error}</p>}
        {job.habits.length > 0 && <details><summary>{t("agentprofile.onboarding.habits")}</summary>{job.habits.map((h, i) => <div key={i}><p>{t("agentprofile.onboarding.inference")}{h.text}</p>{sourceList(h.sourceIds)}</div>)}</details>}
        {job.suggestions.map(s => <article className="im-role-suggestion" key={s.id} data-testid="im-role-suggestion"><div className="im-role-heading"><Avatar contact={{ name: s.name, color: s.color, avatar: s.avatar, kind: "agent", binding: { type: "local", localAgentId: job.agentId } }} /><div><h3>{s.name}</h3><span>@{s.handle}</span></div></div><p>{s.description}</p><p className="im-role-rationale">{s.rationale}</p>{s.groupIds.length > 0 && <p className="im-field-hint">{t("agentprofile.onboarding.canJoin", { groups: s.groupIds.map(groupId => job.sources.find(source => source.kind === "group" && source.targetId === groupId)?.label).filter(Boolean).join(groupSeparator()) })}</p>}<details><summary data-testid="im-onboarding-evidence">{t("agentprofile.onboarding.evidence")}</summary><p className="im-role-instructions">{s.instructions}</p>{sourceList(s.sourceIds)}</details><button type="button" className={s.contactId ? "im-secondary" : "im-primary"} data-testid="im-adopt-role" disabled={Boolean(busy) || Boolean(s.contactId)} onClick={() => {
          const id = adopting.current.get(s.id) || key(); adopting.current.set(s.id, id); setBusy(s.id); setError("");
          void api<Contact>(`/agent-onboarding/${job.id}/adopt`, { suggestionId: s.id, clientId: id }).then(async contact => { if (live.current) setJob(current => current && { ...current, suggestions: current.suggestions.map(item => item.id === s.id ? { ...item, contactId: contact.id } : item) }); await onAdopted(contact); }).catch(e => { if (live.current) setError(e instanceof Error ? e.message : t("agentprofile.onboarding.errorAdopt")); }).finally(() => { if (live.current) setBusy(""); });
        }}>{s.contactId ? <><Check size={15} />{t("agentprofile.onboarding.added")}</> : busy === s.id ? t("agentprofile.onboarding.adding") : <>{t("agentprofile.onboarding.adopt")}<ChevronRight size={15} /></>}</button></article>)}
        {(job.truncation.omitted > 0 || job.truncation.clipped > 0) && <p className="im-field-hint">{t("agentprofile.onboarding.truncation", { omitted: job.truncation.omitted, clipped: job.truncation.clipped })}</p>}
      </section>}
      {error && <p className="im-error" role="alert">{error}</p>}
      {!active && <button type="button" className={job?.status === "completed" && !editing ? "im-secondary" : "im-primary"} data-testid="im-onboarding-start" disabled={Boolean(busy) || loading || !selected || !["ready", "configuration_required"].includes(selected.availability)} onClick={() => { if (job?.status === "completed" && !editing) setEditing(true); else void start(); }}>{busy === "start" ? t("agentprofile.onboarding.starting") : job?.status === "completed" && !editing ? t("agentprofile.onboarding.adjust") : job ? t("agentprofile.onboarding.retry") : t("agentprofile.onboarding.start")}</button>}
      <p className="im-field-hint">{t("agentprofile.onboarding.footNote")}</p>
    </div>
  </Modal>;
}
