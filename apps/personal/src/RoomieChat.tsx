import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, Compass, FolderOpen, Link2, Loader2, RefreshCw, Users, X } from 'lucide-react';
import { activeLocale, dateTimeFormat, t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { usePendingAction } from './use-pending-action';
import { api, key } from './api';
import { desktopBridge } from './native';
import { AgentOptions } from './AgentOptions';
import type { AgentConfiguration } from './types';
import type { RoomieState, RoomieCard } from './roomie-types';
import './roomie.css';
const phases:Record<string,MessageId>={queued:'agentprofile.onboarding.statusQueued',probing:'roomie.phase.probing',analyzing:'roomie.phase.analyzing',completed:'roomie.phase.completed',failed:'roomie.phase.failed',interrupted:'agentprofile.onboarding.statusInterrupted',cancelled:'runs.status.cancelled'};
const backendRank=(agent:RoomieState['agents'][number])=>!agent.executionSupported?2:agent.authStatus==='configured'&&agent.execution?0:1;
const running=(s:RoomieState|null)=>[s?.job,s?.observation].some(job=>job&&['queued','probing','analyzing'].includes(job.status));
/** Configuration tools embedded in the guide's ordinary conversation; no second composer. */
export function RoomieChat({onOpenThread,onConnect,onChanged}:{onOpenThread:(id:string)=>void;onConnect:()=>void;onChanged:()=>Promise<void>}) {
 useI18n();
 const [state,setState]=useState<RoomieState|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState('');
 const [readError,setReadError]=useState('');
 const [refreshing,startRefresh]=usePendingAction();
 const [agentId,setAgentId]=useState(''),[configuration,setConfiguration]=useState<AgentConfiguration>({modelMode:'follow',thinking:'follow'});
 const [resource,setResource]=useState<'project'|'link'|null>(null),[resourceValue,setResourceValue]=useState('');
 const live=useRef(true),requests=useRef(new Map<string,string>()),loading=useRef<Promise<void>|null>(null),refreshEpoch=useRef(0),configurationDirty=useRef(false);
 const timeFormat=dateTimeFormat(activeLocale(),{hour:'2-digit',minute:'2-digit'});
 const sampledFormat=dateTimeFormat(activeLocale(),{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});
 const refresh=useCallback(async()=>{
  if(loading.current)return loading.current;
  const epoch=refreshEpoch.current;
  const task=(async()=>{
   try{
    const next=await api<RoomieState>('/roomie');
    if(live.current&&epoch===refreshEpoch.current){
     setReadError('');setState(next);
     if(!configurationDirty.current){setAgentId(next.settings.agentId||'');setConfiguration(next.settings.configuration||{modelMode:'follow',thinking:'follow'});}
    }
   }catch(e){if(live.current&&epoch===refreshEpoch.current)setReadError(e instanceof Error?e.message:t('roomie.error.read'));}
  })();
  loading.current=task;
  try{await task;}finally{if(loading.current===task)loading.current=null;}
 },[]);
 useEffect(()=>{live.current=true;void refresh();const off=desktopBridge()?.onChanged(()=>void refresh());return()=>{live.current=false;off?.();};},[refresh]);
 useEffect(()=>{const timer=window.setInterval(()=>{if(!document.hidden)void refresh();},running(state)?1500:60000);return()=>window.clearInterval(timer);},[refresh,state?.job?.status,state?.observation?.status]);
 // Discard any read begun before the write, including stale failures.
 const refreshAfterWrite=async(resetConfiguration=false)=>{
  refreshEpoch.current++;
  await loading.current;
  if(resetConfiguration)configurationDirty.current=false;
  await refresh();
 };
 const refreshModels=async()=>{
  setBusy('models');setError('');
  try{await api('/integrations/refresh',{});await refreshAfterWrite();}
  catch(e){if(live.current)setError(e instanceof Error?e.message:t('roomie.error.refreshModels'));}
  finally{if(live.current)setBusy('');}
 };
 const selected=state?.agents.find(a=>a.id===agentId),active=running(state);
 const jobPhase=state?.job?phases[state.job.status]:undefined;
 const backendOptions=[...(state?.agents||[])].sort((a,b)=>backendRank(a)-backendRank(b)||a.name.localeCompare(b.name,'zh-CN')||a.id.localeCompare(b.id));
 const perform=async(name:string,path:string,body:Record<string,unknown>)=>{
  if(busy)return;setBusy(name);setError('');const signature=JSON.stringify([path,body]);const clientId=requests.current.get(signature)||key();requests.current.set(signature,clientId);
  try{const result=await api<{threadId?:string;contactId?:string}>(path,{...body,clientId});requests.current.delete(signature);await refreshAfterWrite(name==='select_backend');await onChanged();return result;}
  catch(e){if(live.current)setError(e instanceof Error?e.message:t('roomie.error.action'));}
  finally{if(live.current)setBusy('');}
 };
 const action=(action:string,extra:Record<string,unknown>={})=>perform(action,'/roomie/actions',{action,...extra});
 const openContact=async(contactId:string)=>{const chat=await perform('open','/chats',{kind:'direct',memberIds:[contactId]});if(chat?.threadId)onOpenThread(chat.threadId);else if(chat&&(chat as unknown as {id?:string}).id)onOpenThread((chat as unknown as {id:string}).id);};
 const card=(item:RoomieCard)=><article key={item.id} className="roomie-card" data-testid={`roomie-${item.kind}-card`}><div className="roomie-card-heading"><span className="roomie-card-icon">{item.kind==='group'?<Users size={21}/>:<Compass size={21}/>}</span><div><strong>{item.title}</strong><small>{item.kind==='group'?t('roomie.card.kind.group'):item.kind==='role'?t('roomie.card.kind.role'):item.kind==='existing'?t('roomie.card.kind.existing'):t('roomie.card.kind.local')}</small></div><button type="button" className="im-icon" aria-label={t('roomie.card.dismiss',{title:item.title})} title={t('roomie.card.dismiss',{title:item.title})} data-testid="roomie-dismiss" disabled={Boolean(busy)} onClick={()=>void action('dismiss',{recommendationId:item.id})}><X size={14}/></button></div><p>{item.description}</p>{item.rationale&&<small className="roomie-card-reason">{item.source==='starter_template'?t('roomie.card.templatePrefix'):''}{item.rationale}</small>}{item.memberNames&&<p className="roomie-member-names">{t('roomie.card.members',{names:item.memberNames.join(t('creation.listSeparator'))})}</p>}
  {item.kind==='local'?<button type="button" className="im-secondary" data-testid={`roomie-add-local-${item.agentId}`} disabled={Boolean(busy)||active} onClick={()=>item.canTest?void action('add_local',{agentId:item.agentId,...(item.agentId===agentId?{configuration}:{})}):onConnect()}>{busy==='add_local'?<Loader2 size={15} className="working"/>:null}{item.canTest?t('roomie.card.addAndConfigure'):t('roomie.card.checkLogin')}<ChevronRight size={15}/></button>
  :item.kind==='role'?<button type="button" className="im-secondary" data-testid="roomie-add-role" disabled={Boolean(busy)} onClick={()=>item.contactId?void openContact(item.contactId):void action('add_role',{recommendationId:item.id,jobId:item.jobId})}>{item.contactId?<><Check size={15}/>{t('roomie.card.addedStartChat')}</>:t('profile.agents.add')}<ChevronRight size={15}/></button>
  :item.kind==='group'?<button type="button" className="im-secondary" data-testid="roomie-create-group" disabled={Boolean(busy)} onClick={()=>item.threadId?onOpenThread(item.threadId):void action('create_group',{recommendationId:item.id,jobId:item.jobId})}>{item.threadId?t('timeline.groupCard.open'):t('roomie.card.createGroup')}<ChevronRight size={15}/></button>
  :<button type="button" className="im-secondary" data-testid="roomie-open-existing" disabled={Boolean(busy)} onClick={()=>void openContact(item.contactId!)}>{t('approvals.decision.openChat')}<ChevronRight size={15}/></button>}</article>;
 return <section className="roomie-settings" data-testid="roomie-chat">
  <div className="roomie-settings-heading"><strong>{t('roomie.heading.title')}</strong><button type="button" className="im-icon" data-testid="roomie-refresh" aria-label={t('roomie.action.checkLocal')} title={t('roomie.action.checkLocal')} aria-busy={refreshing||undefined} aria-disabled={refreshing||undefined} onClick={()=>startRefresh(refresh)}><RefreshCw size={18} className={refreshing?'working':undefined}/></button></div>
  {!state&&<p role="status">{t('roomie.status.loading')}</p>}
  <details className="roomie-backend-options"><summary data-testid="roomie-model-options">{selected?t('roomie.backend.selected',{name:selected.name}):t('roomie.backend.missing')}<ChevronRight size={13}/></summary><label>{t('roomie.backend.label')}<select data-testid="roomie-backend" value={agentId} disabled={active||Boolean(busy)} onChange={e=>{const next=e.target.value;configurationDirty.current=true;setAgentId(next);setConfiguration({modelMode:'follow',thinking:'follow'});}}><option value="" disabled>{t('roomie.backend.autoDiscover')}</option>{agentId&&!selected&&<option value={agentId} disabled>{t('agentprofile.onboarding.agentUnavailable')}</option>}{backendOptions.map(a=><option key={a.id} value={a.id} disabled={!a.executionSupported||a.authStatus!=='configured'}>{a.name}{!a.executionSupported?t('roomie.backend.unsupported'):a.authStatus==='required'?t('roomie.backend.needLogin'):backendRank(a)===1?t('roomie.backend.pendingConfig'):''}</option>)}</select></label>{selected?.profile&&<fieldset className="roomie-model-fields" disabled={active||Boolean(busy)}><AgentOptions profile={selected.profile} value={configuration} onChange={value=>{configurationDirty.current=true;setConfiguration(value);}} refreshing={busy==='models'} onRefresh={()=>void refreshModels()}/></fieldset>}<button type="button" className="im-secondary" data-testid="roomie-save-backend" disabled={!selected||active||Boolean(busy)} onClick={()=>void action('select_backend',{agentId,configuration})}>{t('roomie.action.saveBackend')}</button><p>{t('roomie.backend.note')}</p></details>
  <div className="roomie-choice-card"><strong>{t('roomie.prepare.title')}</strong><p>{t('roomie.prepare.note')}</p><button type="button" className="im-secondary" data-testid="roomie-prepare" disabled={!selected?.planningSupported||active||Boolean(busy)} onClick={()=>void action('prepare',{agentId,configuration})}>{t('roomie.action.prepare')}<ChevronRight size={15}/></button>{selected&&!selected.planningSupported&&<p>{t('roomie.prepare.unsupported')}</p>}</div>
   {state?.job&&<div className={`roomie-progress ${state.job.status==='failed'?'attention':''}`} data-testid="roomie-status" role="status">{active?<Loader2 size={16} className="working"/>:state.job.probe.status==='passed'?<Check size={16}/>:null}<div><strong>{jobPhase?t(jobPhase):state.job.status}</strong>{state.job.error&&<p>{state.job.error}</p>}{state.job.probe.testedAt&&<small>{t('roomie.job.testedAt',{date:timeFormat.format(new Date(state.job.probe.testedAt))})}</small>}</div>{state.job.stopUnconfirmed&&<button type="button" className="im-text-button" data-testid="roomie-reconcile" disabled={Boolean(busy)} onClick={()=>void action('reconcile',{jobId:state.job!.id})}>{t('roomie.action.reconcile')}</button>}{active&&<button type="button" className="im-text-button" data-testid="roomie-cancel" disabled={Boolean(busy)} onClick={()=>void action('cancel',{jobId:state.job!.id})}>{t('timeline.run.stop')}</button>}</div>}
   {state&&<div className="roomie-recommendations" data-testid="roomie-recommendations">{state.recommendations.map(card)}</div>}
   {state&&!state.agents.some(a=>a.executionSupported&&a.authStatus==='configured'&&a.execution)&&<div className="roomie-choice-card" data-testid="roomie-no-backend"><strong>{t('roomie.noBackend.title')}</strong><p>{t('roomie.noBackend.note')}</p><button type="button" className="im-secondary" onClick={onConnect}>{t('roomie.action.connect')}<ChevronRight size={15}/></button></div>}
   {state?.job?.status==='completed'&&!state.settings.monitor&&!state.settings.monitorGuidanceDone&&<div className="roomie-choice-card" data-testid="roomie-monitor-guidance"><strong>{t('roomie.monitor.title')}</strong><p>{t('roomie.monitor.note')}</p><div><button type="button" data-testid="roomie-monitor-enable" disabled={Boolean(busy)} onClick={()=>void action('monitor',{enabled:true})}>{t('roomie.action.monitorEnable')}<ChevronRight size={15}/></button><button type="button" data-testid="roomie-monitor-later" disabled={Boolean(busy)} onClick={()=>void action('monitor',{enabled:false})}>{t('roomie.action.monitorLater')}</button></div></div>}
   {state&&<details className="roomie-resources" data-testid="roomie-resources"><summary><FolderOpen size={16}/> {t('roomie.resources.summary')}</summary><p>{t('roomie.resources.note')}</p>
    {state.projects.map(project=><div className="roomie-resource-row" key={project.id}><FolderOpen size={16}/><span>{project.name}<small>{project.root}</small></span><span>{state.settings.projectId===project.id?t('roomie.resource.current'):t('roomie.resource.saved')}</span></div>)}
    {state.settings.projectId&&state.job?.status==='completed'&&state.recommendations.some(r=>r.contactId||r.threadId)&&<div className="roomie-choice-card"><p>{t('roomie.applyProject.note',{names:state.recommendations.filter(r=>r.kind==='role'&&r.contactId||r.kind==='group'&&r.threadId).map(r=>r.title).join(t('creation.listSeparator'))})}</p><button type="button" className="im-secondary" data-testid="roomie-apply-project" disabled={Boolean(busy)} onClick={()=>void action('apply_project',{jobId:state.job!.id})}>{t('roomie.action.applyProject')}</button></div>}
    <button type="button" className="im-text-button" data-testid="roomie-project-choose" disabled={Boolean(busy)} onClick={()=>{const choose=desktopBridge()?.chooseProject;if(choose){setBusy('project');void choose().then(()=>refresh()).catch(e=>setError(String(e))).finally(()=>setBusy(''));}else{setResource('project');setResourceValue('');}}}><FolderOpen size={15}/>{t('roomie.action.chooseProject')}</button>
    {state.links.map(link=><div className="roomie-resource-row" key={link.id}><Link2 size={16}/><a href={link.url} target="_blank" rel="noreferrer noopener">{link.label}</a></div>)}
    <button type="button" className="im-text-button" data-testid="roomie-link-add" onClick={()=>{setResource('link');setResourceValue('');}}><Link2 size={15}/>{t('roomie.action.addLink')}</button>
    {resource&&<form className="roomie-resource-form" onSubmit={event=>{event.preventDefault();void perform('resource',resource==='project'?'/roomie/projects':'/roomie/links',resource==='project'?{path:resourceValue}:{url:resourceValue}).then(result=>{if(result)setResource(null);});}}><label>{resource==='project'?t('roomie.form.projectPath'):t('roomie.form.linkUrl')}<input data-testid="roomie-resource-input" value={resourceValue} onChange={e=>setResourceValue(e.target.value)} placeholder={resource==='project'?'/Users/…/my-project':'https://…'}/></label><button type="submit" className="im-secondary" data-testid="roomie-resource-save" disabled={!resourceValue.trim()||Boolean(busy)}>{t('common.save')}</button></form>}
    <label className="roomie-toggle"><input type="checkbox" data-testid="roomie-monitor" checked={state.settings.monitor} onChange={e=>{const enabled=e.target.checked;setState(current=>current?{...current,settings:{...current.settings,monitor:enabled}}:current);void action('monitor',{enabled}).then(()=>refresh());}} disabled={Boolean(busy)}/><span>{t('roomie.toggle.watch.title')}<small>{t('roomie.toggle.watch.note')}</small></span></label>
    <label className="roomie-toggle"><input type="checkbox" data-testid="roomie-proactive" checked={Boolean(state.settings.proactive)} onChange={e=>{const enabled=e.target.checked;setState(current=>current?{...current,settings:{...current.settings,proactive:enabled}}:current);void action('proactive',{enabled}).then(()=>refresh());}} disabled={Boolean(busy)}/><span>{t('roomie.toggle.proactive.title')}<small>{t('roomie.toggle.proactive.note')}</small></span></label>
    {state.settings.proactive&&!selected?.planningSupported&&<p data-testid="roomie-proactive-unsupported">{t('roomie.proactive.unsupported')}</p>}
    {state.settings.proactiveError&&<p className="im-error" role="status">{t('roomie.proactive.error',{message:state.settings.proactiveError})}</p>}
    {state.observation&&<div className="roomie-progress" data-testid="roomie-observation-status" role="status"><div><strong>{['queued','probing','analyzing'].includes(state.observation.status)?t('roomie.observation.running'):state.observation.status==='completed'?t('roomie.observation.completed'):state.observation.status==='cancelled'?t('roomie.observation.cancelled'):t('roomie.observation.failed')}</strong>{state.observation.error&&<p>{state.observation.error}</p>}{state.observation.sampledAt&&<small>{t('roomie.observation.sampledAt',{date:sampledFormat.format(new Date(state.observation.sampledAt))})}</small>}</div>{['queued','probing','analyzing'].includes(state.observation.status)&&<button type="button" className="im-text-button" data-testid="roomie-observation-cancel" disabled={Boolean(busy)} onClick={()=>void action('cancel',{jobId:state.observation!.id})}>{t('creation.work.stop')}</button>}{state.observation.stopUnconfirmed&&<button type="button" className="im-text-button" data-testid="roomie-observation-reconcile" disabled={Boolean(busy)} onClick={()=>void action('reconcile',{jobId:state.observation!.id})}>{t('roomie.action.reconcile')}</button>}</div>}
   </details>}
  {(error||readError)&&<p className="im-error" data-testid="roomie-error" role="alert">{error||readError}</p>}
 </section>;
}
