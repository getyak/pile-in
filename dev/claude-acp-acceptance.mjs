import assert from 'node:assert/strict';
import {isAbsolute, join} from 'node:path';
import {readFile,writeFile,mkdir,mkdtemp,access} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {createPersonalServer} from '../apps/personal/server/index.mjs';
import {AssistantManager, CLAUDE_ACP_ID, claudeACPEnvironment} from '../apps/personal/server/assistant-manager.mjs';
// Explicit real-account acceptance. Only the adapter's normal authentication is shared.
const artifact = process.env.DEV_ARTIFACT_DIR;
if (!isAbsolute(artifact || '')) throw Error('Run this acceptance through dev-external-run with an external artifact directory.');
const suite = await mkdtemp(join(artifact, 'claude-acp-real-'));
const dir = join(suite, 'personal');
const projectDir = join(suite, 'project');
await mkdir(projectDir,{recursive:true,mode:0o700});
console.log('Claude ACP acceptance evidence:', suite);
let apiServer;
let manager;
const proof=[];
const step=(name,detail={})=>{proof.push({name,...detail});console.log(JSON.stringify(proof.at(-1)));};
async function open(){
 manager=new AssistantManager({dataDir:dir});
 apiServer=await createPersonalServer({dataDir:dir,assistantManager:manager,port:0,localExecutionProjects:true,autoGroupNetwork:false});
 await apiServer.listen();
}
async function shutdown() { await apiServer?.close(); apiServer=null; }
const request=async (route,body)=>{
 const r = await fetch('http://127.0.0.1:'+apiServer.address().port+'/api'+route,{method:body?'POST':'GET',
  headers:{'content-type':'application/json',connection:'close'}, ...(body ? {body:JSON.stringify(route === '/assistants/refresh' ? body : {...body,clientId:randomUUID()})} : {}),signal:AbortSignal.timeout(20_000)});
 return {status:r.status,body:await r.json()};
};
const get=async (url,body,expected=200)=>{
 const result=await request(url,body);
 if(result.status!==expected) throw Error(url+' '+result.status+' '+(result.body.error?.code || ''));
 return result.body;
};
async function wait(label,read,timeout=105_000){
 const end=Date.now()+timeout;
 while(Date.now()<end){ const result=read(); if(result)return result; await delay(700); }
 throw Error(label+' timed out');
}
try {
 await open();
 const contactId='agent_claude';
 await get('/contacts/local',{agentIds:['claude']});
 const originalContact=(await get('/contacts')).contacts.find(c=>c.id===contactId);
 assert.equal(originalContact?.id,contactId);
 assert.equal(originalContact?.privateChatRuntime,undefined);
 const chat=await get('/chats',{kind:'direct',memberIds:[contactId]},201);
 const path='/threads/'+chat.id;
 const read=()=>apiServer.store.require('thread',chat.id);
 const getRun=id=>read().runs.find(item=>item.id===id);
 const originalMessage={id:'msg_legacy_claude_qa',role:'assistant',contactId,text:'Synthetic existing chat marker',createdAt:new Date().toISOString(),attachments:[]};
 apiServer.store.updateThread(chat.id, thread=>{thread.messages.push(originalMessage);});
 const catalog = await get('/assistants/refresh',{});
 const entry = catalog.entries.find(item => item.id === CLAUDE_ACP_ID);
 assert.ok(entry?.installSupported, entry?.reason || 'Claude Code ACP installation is not available');
 const job = await get('/assistants/install', {agentId:entry.id,action:'install',expectedVersion:entry.latestVersion},202);
 const installDeadline = Date.now()+320_000;
 let installed = false;
 while (Date.now()<installDeadline) {
  const operation = (await get('/assistants')).operations.find(item=>item.id===job.id);
  if (operation?.state==='succeeded') { installed=true; break; }
  if (operation && ['failed','interrupted'].includes(operation.state)) throw Error(operation.error || operation.state);
  await delay(2000);
 }
 assert.ok(installed,'The managed installation did not activate a validated adapter');
 const launch=await manager.launch(CLAUDE_ACP_ID);
 assert.equal(launch.protocol,'acp');
 const env=claudeACPEnvironment(process.env);
 const version=execFileSync(launch.command,['--cli','--version'],{env,encoding:'utf8',timeout:15_000,stdio:['ignore','pipe','ignore']}).trim();
 const auth=JSON.parse(execFileSync(launch.command,['--cli','auth','status','--json'],{env,encoding:'utf8',timeout:15_000,stdio:['ignore','pipe','ignore']}));
 assert.equal(auth.loggedIn,true);
 step('bundled CLI sees a configured login',{adapter:launch.version,vendor:version,authMethod:auth.authMethod});
 const migrated=(await get('/contacts')).contacts.find(c=>c.id===contactId);
 assert.equal(migrated?.id,originalContact.id);
 assert.equal(migrated?.name,originalContact.name);
 assert.equal(migrated?.privateChatRuntime?.agentId,CLAUDE_ACP_ID);
 assert.ok(!(await get('/contacts')).contacts.some(c=>c.id==='agent_'+CLAUDE_ACP_ID));
 assert.deepEqual(read().messages.find(m=>m.id===originalMessage.id),originalMessage);
 step('existing contact and chat history preserved when ACP activates');
 const project=await apiServer.registerExecutionProject(projectDir);
 await get(path+'/working-directory',{selection:project.id});
 const choose=async model=>{
  const contact=(await get('/contacts')).contacts.find(c=>c.id===contactId);
  const changed=await get('/contacts/'+contactId,{version:contact.version,configuration:{modelMode:'fixed',provider:'anthropic',model,thinking:'follow'}});
  assert.equal(changed.configuration.model,model);
 };
 const send=async text=>{
  const accepted=await get(path+'/messages',{text,workingProjectId:project.id});
  return accepted.runs.at(-1).id;
 };
 const final=async id=>wait('Turn',()=>{
  const run=getRun(id);
  return ['completed','unknown','blocked','failed','cancelled'].includes(run.status)&&!run.cancelPending&&run.finishedAt&&run;
 });
 const completed=async (id,marker,model)=>{
  const run=await final(id);
  assert.equal(run.status,'completed',run.error);
  assert.equal(run.localAgentIdentity?.model,model);
  assert.equal(run.contextDispatch?.receiptState,'completed');
  assert.ok(read().messages.some(m=>m.role==='assistant'&&m.runId===id&&m.text.includes(marker)), 'Expected live reply missing');
  return run;
 };
 const approval=async id=>wait('Permission approval',()=>{
  const decision=read().decisions.find(d=>d.runId===id&&d.kind==='acp_permission'&&d.state==='pending');
  const run=getRun(id);
  if(!decision && ['unknown','blocked','failed','completed'].includes(run.status))throw Error('Turn ended before file approval: '+run.status+' '+(run.error||''));
  return decision;
 });
 await choose('haiku');
 const first=await send('集成验收。无需工具，请只回复 CLAUDE-HAIKU-OK。');
 await completed(first,'CLAUDE-HAIKU-OK','haiku');
 const prior=apiServer.store.require('conversation_input',first).selection.agentSessionId;
 assert.ok(prior);
 step('selected model invoked and live reply saved',{model:'haiku'});
 await shutdown();
 await open();
 const continued=await send('这是重启后的验收。无需工具，请只回复 CLAUDE-RESUME-OK。');
 const followed=await completed(continued,'CLAUDE-RESUME-OK','haiku');
 assert.equal(followed.contextDispatch.mode,'delta');
 assert.equal(apiServer.store.require('conversation_input',continued).selection.agentSessionId,prior);
 step('restart restored the exact Claude ACP session');
 await choose('sonnet');
 const safeName='approved-'+randomUUID()+'.txt';
 const allowed=await send('集成验收。请使用 Write 工具，在当前目录创建 '+safeName+'，内容仅为 CLAUDE-APPROVED-FILE。等我的权限批准后再写。完成后请回复 CLAUDE-APPROVAL-OK。');
 const choice=await approval(allowed);
 assert.ok(choice.preview.includes(safeName));
 await assert.rejects(access(join(projectDir,safeName)));
 await get('/decisions/'+choice.id,{choice:choice.choices.find(c=>c.key.startsWith('once-')).key,version:choice.version});
 await completed(allowed,'CLAUDE-APPROVAL-OK','sonnet');
 assert.equal((await readFile(join(projectDir,safeName),'utf8')).trim(),'CLAUDE-APPROVED-FILE');
 step('real write denied until permission approved, then written inside scratch project',{model:'sonnet'});
 const cancelledName='cancelled-'+randomUUID()+'.txt';
 const cancelled=await send('集成验收。请使用 Write 尝试创建 '+cancelledName+'，内容 CLAUDE-CANCELLED-FILE，等待审批。');
 const cancelledDecision=await approval(cancelled);
 assert.ok(cancelledDecision.preview.includes(cancelledName));
 await get(path+'/cancel',{runId:cancelled});
 const stopped=await final(cancelled);
 assert.equal(stopped.status,'cancelled',stopped.error);
 assert.equal(stopped.contextDispatch.receiptState,'cancelled');
 assert.equal(read().decisions.find(d=>d.id===cancelledDecision.id).state,'cancelled');
 await assert.rejects(access(join(projectDir,cancelledName)));
 step('cancel stopped a live pending turn and its permission request');
 const put=apiServer.store.put.bind(apiServer.store);
 let dropped=false;
 apiServer.store.put=(kind,record,...rest)=>{
   if (!dropped && kind==='conversation_input' && record.threadId===chat.id && record.state==='result_received') {
     dropped=true;
     throw Error('Acceptance fixture: receipt write interrupted');
   }
   return put(kind,record,...rest);
 };
 const lost=await send('集成验收。无需工具，请只回复 CLAUDE-RECEIPT-TEST。');
 const uncertain=await final(lost);
 apiServer.store.put=put;
 assert.ok(dropped);
 assert.equal(uncertain.status,'unknown',uncertain.error);
 assert.equal(uncertain.requiresReconciliation,true);
 await get(path+'/messages',{text:'This attempt must remain fenced'},409);
 const before=read().runs.length;
 await get(path+'/reconcile',{runId:lost,continueWithoutReply:true});
 const closed=await final(lost);
 assert.equal(closed.contextDispatch.receiptState,'closed_without_reply',closed.error);
 assert.equal(read().runs.length,before);
 const next=await send('集成验收。无需工具，请只回复 CLAUDE-RECOVERY-OK。');
 const recovered=await completed(next,'CLAUDE-RECOVERY-OK','sonnet');
 assert.equal(recovered.contextDispatch.mode,'rebuild');
 assert.deepEqual(read().messages.find(m=>m.id===originalMessage.id),originalMessage);
 step('injected receipt loss closed without replay; original chat and the next real reply verified');
} finally {
 await writeFile(join(suite,'receipt.json'),JSON.stringify(proof,null,2)+'\n',{mode:0o600});
 await shutdown();
}
