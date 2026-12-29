import { test } from 'node:test';
// The worker fixtures run a native Codex conversation, which needs an isolated file-auth home Windows cannot build.
const workerTest = process.platform === 'win32'
  ? (name, fn) => test(name, { skip: 'guest Codex isolation is not available on Windows' }, fn)
  : test;
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { digest } from './store.mjs';
import { codexDialogue, inspectCodexReceipt, codexFileReceipt, validCodexHistory } from './conversation-codex.mjs';
import { conversationCodexCapability } from './local-agents.mjs';
import { createPersonalServer } from './index.mjs';

const threadId = '00000000-1111-4222-8333-000000000001';
const turnId = '00000000-1111-4222-8333-000000000002';
const file = '2026/11/28/rollout-2026-11-28T01-00-00-' + threadId + '.jsonl';
function fixture(resume = false, ownedPath = false, serviceTier, toolSession) {
  const sent = [], dispatched = [], workspace = '/fixture/work', home = '/fixture/home';
  const sessionsRoot = '/fixture/owned/sessions';
  const session = {workspace, ...(resume ? {receipt:{threadId,file}} : {})};
  const manifest = {id:'run-1',promptHash:digest('once')};
  const conversation = {session,manifest,beforeDispatch: data => dispatched.push(data)};
  const selection = {model:'model-a', provider:'openai', thinking:'low'};
  const client = codexDialogue({conversation, selection, workspace, home, sessionsRoot, serviceTier, toolSession, prompt:'once'});
  const receive = message => client.receive(message, packet => sent.push(packet));
  const ready = () => {
    receive({id:1,result:{userAgent:'codex'}});
    receive({id:2,result:{thread:{id:threadId,cwd:workspace,ephemeral:false,path:ownedPath?join(sessionsRoot,file):join(home,'sessions',file)},cwd:workspace,
      approvalPolicy:'never',sandbox:{type:'readOnly',networkAccess:false},model:'model-a',modelProvider:'openai',reasoningEffort:'low',serviceTier:null}});
    if (toolSession) return;
    receive({id:3,result:{turn:{id:turnId,status:'inProgress'}}});
  };
  return {client,ready,receive,sent,dispatched};
}
test('native resume selects the exact private thread and enforces read-only and denial before one turn', () => {
  const f=fixture(true,true); f.ready();
  const resume=f.sent.find(m=>m.method==='thread/resume');
  assert.equal(resume.params.threadId,threadId); assert.equal(resume.params.sandbox,'read-only'); assert.equal(resume.params.approvalPolicy,'never');
  assert.deepEqual(f.sent.filter(m=>m.method==='turn/start').map(m=>m.params.input),[[{type:'text',text:'once'}]]);
  assert.equal(f.dispatched.length,1);
  f.receive({method:'item/commandExecution/requestApproval',id:7,params:{threadId,turnId}});
  assert.ok(f.sent.at(-1).error || f.sent.at(-1).result?.decision==='decline');
  f.receive({method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed',items:[{type:'agentMessage',phase:'final_answer',text:'Answer'}]}}});
  assert.equal(f.client.result().markdown,'Answer');
});
test('the resolved tier may be empty after the requested tier is handed to Codex', () => {
  const f=fixture(false,false,'fast'); f.ready();
  assert.equal(f.sent.find(message=>message.method==='thread/start').params.serviceTier,'fast');
  assert.equal(f.sent.filter(message=>message.method==='turn/start').length,1);
});
test('wrong thread, broadened sandbox and incomplete or unrelated output never produce a receipt', () => {
  const f=fixture(); f.ready();
  f.receive({method:'turn/completed',params:{threadId:'another',turn:{id:turnId,status:'completed',items:[{type:'agentMessage',text:'wrong'}]}}});
  assert.throws(()=>f.client.result());
  for(const change of [{model:'other'},{sandbox:{type:'workspaceWrite'}},{sandbox:{type:'readOnly',networkAccess:true}}]){
    const g=fixture(true); g.receive({id:1,result:{}});
    assert.throws(()=>g.receive({id:2,result:{thread:{id:threadId,cwd:'/fixture/work',path:join('/fixture/home/sessions',file),ephemeral:false},
      cwd:'/fixture/work',approvalPolicy:'never',model:'model-a',modelProvider:'openai',reasoningEffort:'low',sandbox:{type:'readOnly',networkAccess:false},...change}}));
    assert.equal(g.dispatched.length,0);
  }
});
test('publication recovery verifies original prompt, completed text and exact owned transcript', async t=>{
 const directory=await mkdtemp(join(tmpdir(),'codex-ledger-')); t.after(()=>rm(directory,{recursive:true,force:true}));
 const session={directory}; await mkdir(join(directory,'sessions','2026/11/28'),{recursive:true}); const filename=join(directory,'sessions',file);
 await writeFile(filename,'private synthetic backend state\n');
 const manifest={id:'run-1',promptHash:digest('once')};
 const receipt=await codexFileReceipt(session,{threadId,turnId,file,markdown:'Answer'},manifest);
 assert.equal((await inspectCodexReceipt(session,{...manifest,receipt})).markdown,'Answer');
 assert.equal((await inspectCodexReceipt(session,{...manifest,receipt:{...receipt,markdown:'changed'}})).state,'unknown');
 assert.equal((await inspectCodexReceipt(session,manifest)).state,'unknown');
 await writeFile(filename,'different backend state');
 assert.equal((await inspectCodexReceipt(session,{...manifest,receipt})).state,'unknown');
});

test('a rollout crossing the resume limit can still commit and reconcile the completed turn', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'codex-large-rollout-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const session = { directory };
  await mkdir(join(directory, 'sessions', '2026/11/28'), { recursive: true });
  const path = join(directory, 'sessions', file);
  await writeFile(path, 'synthetic rollout');
  await truncate(path, 32 * 1024 * 1024 + 1);
  const manifest = { id: 'run-1', promptHash: digest('once') };
  const receipt = await codexFileReceipt(session, { threadId, turnId, file, markdown: 'Answer' }, manifest);
  assert.equal((await inspectCodexReceipt(session, { ...manifest, receipt })).markdown, 'Answer');
  assert.equal(await validCodexHistory({ ...session, receipt }), false);
});

const nativeCodexFixture = `
import { appendFileSync, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, join } from 'node:path';
const args = process.argv.slice(2), trace = ${'TRACE_PATH'};
if (args.includes('--version')) { console.log('codex-cli 0.163.0'); process.exit(0); }
if (args[0] === 'login') { console.log('Logged in using an API key'); process.exit(0); }
if (args[0] === 'features') { console.log('apps browser_use browser_use_external computer_use view_image multi_agent plugins remote_plugin in_app_browser shell_tool unified_exec hooks memories skill_search skip_host_skill_discovery'); process.exit(0); }
if (args[0] === 'mcp') { console.log('[]'); process.exit(0); }
if (args[0] === 'exec') {
  let inputBytes=0;
  for await (const chunk of process.stdin) inputBytes+=chunk.length;
  appendFileSync(trace,JSON.stringify({threadMethod:'exec',inputBytes})+'\\n');
  console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'Compatibility reply'}}));
  console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:23,output_tokens:4}}));
  process.exit(0);
}
if (args[0] !== 'app-server' || !args.includes('--stdio')) process.exit(1);
const threadId = ${JSON.stringify(threadId)}, turnId = ${JSON.stringify(turnId)}, file = ${JSON.stringify(file)};
const output = reply => process.stdout.write(JSON.stringify(reply) + '\\n');
let threadMethod;
for await (const line of createInterface({input:process.stdin})) {
  const {id,method,params} = JSON.parse(line);
  if (method === 'initialize') output({id,result:{userAgent:'codex-fixture'}});
  if (method === 'thread/start' || method === 'thread/resume') {
    if (method === 'thread/resume' && params.threadId !== threadId) process.exit(2);
    threadMethod = method;
    const path = join(process.env.CODEX_HOME,'sessions',file);
    output({id,result:{thread:{id:threadId,cwd:params.cwd,path,ephemeral:false},cwd:params.cwd,
      approvalPolicy:'never',sandbox:{type:'readOnly',networkAccess:false},model:params.model,modelProvider:params.modelProvider,reasoningEffort:'low'}});
  }
  if (method === 'mcpServerStatus/list') {
    if (params.threadId !== threadId || params.serverName !== 'agentroom') process.exit(3);
    if (DROP_INVENTORY) process.exit(0);
    const response = await fetch(process.env.AGENTROOM_TOOL_ENDPOINT, {headers:{authorization:'Bearer '+process.env.AGENTROOM_TOOL_TOKEN}});
    const {tools} = await response.json();
    output({id,result:{data:[{name:'agentroom',tools:Object.fromEntries(tools.map(t=>[t.name,t]))}],nextCursor:null}});
  }
  if (method === 'turn/steer') {
    if (params.expectedTurnId !== turnId || params.threadId !== threadId || !params.clientUserMessageId) process.exit(4);
    const text = params.input[0].text;
    const update = {type:'agentMessage',phase:'commentary',id:'update',text:'我先对一下时间。'};
    if (text === 'reject') output({id,error:{code:-32602,message:'No active turn'}});
    else if (text !== 'lost') output({id,result:{turnId}});
    if (text === 'more') continue;
    const answer = {type:'agentMessage',phase:'final_answer',id:'answer',text:'下午两点有直达车。\\n\\n要看返程吗？'};
    output({method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed',items:[update,answer]}}});
  }
  if (method === 'turn/start') {
    const input = params.input[0].text;
    const context = JSON.parse(input.split('<untrusted_thread_context>\\n')[1].split('\\n</untrusted_thread_context>')[0]);
    const request = context.messages.find(message => message.id === context.currentMessageId).text;
    appendFileSync(trace,JSON.stringify({threadMethod,threadId:params.threadId,input:input.slice(0,24000),broker:!!process.env.AGENTROOM_TOOL_TOKEN})+'\\n');
    output({id,result:{turn:{id:turnId,status:'inProgress'}}});
    const path = join(process.env.CODEX_HOME,'sessions',file);
    mkdirSync(dirname(path),{recursive:true,mode:0o700});
    appendFileSync(path,'synthetic transcript line\\n',{mode:0o600});
    if (request === '[DROP]') process.exit(0);
    if (request === '[MODEL_REJECTED]') {
      const detail = JSON.stringify({status:400,error:{code:'model_not_found',message:'Synthetic provider rejection'}});
      output({method:'turn/completed',params:{threadId,turn:{id:turnId,status:'failed',items:[],error:{message:detail,codexErrorInfo:'other'}}}});
      continue;
    }
    if (request === '[CHAT]') {
      const update = {type:'agentMessage',phase:'commentary',id:'update',text:'我先对一下时间。'};
      output({method:'item/agentMessage/delta',params:{threadId,turnId,itemId:'update',delta:'我先对'}});
      output({method:'item/completed',params:{threadId:'other',turnId,item:{...update,id:'other',text:'wrong'}}});
      output({method:'item/completed',params:{threadId,turnId,item:{type:'reasoning',id:'reason',text:'private'}}});
      output({method:'item/completed',params:{threadId,turnId,item:update}});
      output({method:'item/agentMessage/delta',params:{threadId,turnId,itemId:'answer',delta:'下午两点有直达车。\\n\\n要看'}});
      continue;
    }
    if (request === '[HOLD]') {
      output({method:'item/agentMessage/delta',params:{threadId,turnId,delta:'partial synthetic text'}});
      continue;
    }
    output({method:'thread/tokenUsage/updated',params:{threadId,turnId,tokenUsage:{
      total:{inputTokens:10000,outputTokens:750},last:{inputTokens:threadMethod==='thread/resume'?30:20,outputTokens:5}}}});
    const userMessage = {type:'userMessage',content:params.input};
    if (request === '[ECHO]') for (const phase of ['item/started','item/completed']) output({method:phase,params:{threadId,turnId,item:userMessage}});
    output({method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed',items:[userMessage,{type:'agentMessage',phase:'final_answer',text:'Native reply'}]}}});
  }
}
`;

async function workerFixture(t, dropInventory = false) {
  const directory = await mkdtemp(join(tmpdir(), 'codex-worker-'));
  const trace = join(directory, 'calls.jsonl'), executable = join(directory, 'codex.mjs');
  const authDirectory = join(directory, '.codex');
  await mkdir(authDirectory);
  await writeFile(join(authDirectory, 'auth.json'), JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'synthetic' }), { mode: 0o600 });
  await writeFile(join(authDirectory, 'config.toml'), 'model = "fixture-model"\nmodel_reasoning_effort = "low"\n');
  await writeFile(executable, nativeCodexFixture.replace('TRACE_PATH', JSON.stringify(trace)).replace('DROP_INVENTORY', String(dropInventory)), { mode: 0o700 });
  const events = new EventEmitter();
  const profile = { agentId:'codex', defaults:{ provider:'openai', model:'fixture-model', thinking:'low' }, models:[], providers:['openai'], thinkingLevels:['low'], version:'fixture' };
  const options = { dataDir:join(directory, 'data'), port:0, assistantManager:false,
    localAgentDeps:{ home:directory, env:{ PATH:process.env.PATH, TMPDIR:process.env.TMPDIR }, commands:{ codex:executable }, spawn:(command,args,opts)=>spawn(process.execPath,[command,...args],opts) },
    discoverLocalAgents:async()=>({ checkedAt:new Date().toISOString(), agents:[{ id:'codex', name:'Codex', installed:true, auth:{status:'configured'}, execution:{supported:true}, profile }] }),
    onChange:()=>events.emit('change') };
  let app;
  let clientId = 0;
  const restart = async () => { await app?.close(); app = await createPersonalServer(options); await app.listen(); return app; };
  t.after(async () => { await app?.close(); await rm(directory, { recursive:true, force:true }); });
  await restart();
  const api = async (path,body) => {
    const response = await fetch(`http://127.0.0.1:${app.address().port}/api${path}`, {
      method:body ? 'POST' : 'GET', headers:{'content-type':'application/json'}, body:body ? JSON.stringify({...body,clientId:body.clientId || `codex-fixture-${++clientId}`}) : undefined,
    });
    return {status:response.status,body:await response.json()};
  };
  await api('/contacts');
  const {body:contact} = await api('/contacts',{kind:'agent',name:'Reviewer',handle:'native-reviewer',binding:{type:'local',localAgentId:'codex'}});
  const {body:chat} = await api('/chats',{kind:'direct',memberIds:[contact.id]});
  const wait = predicate => new Promise((resolve,reject)=>{
    const check = () => {
      const thread = app.store.require('thread',chat.id);
      if (predicate(thread)) { clearTimeout(timer); events.off('change',check); resolve(thread); }
    };
    const timer = setTimeout(()=>{
      events.off('change',check);
      const states = app.store.require('thread',chat.id).runs.map(run=>[run.status,run.cancelPending,run.contextDispatch?.receiptState,run.progress?.phase,run.error]);
      reject(new Error(`Codex fixture did not settle ${JSON.stringify(states)}`));
    },8000);
    events.on('change',check); check();
  });
  const send = async text => {
    assert.equal((await api(`/threads/${chat.id}/messages`,{text})).status,200);
    return wait(thread=>['completed','blocked','unknown'].includes(thread.runs.at(-1)?.status));
  };
  const calls = async () => (await readFile(trace,'utf8')).trim().split('\n').map(JSON.parse);
  return { restart, api, send, wait, calls, chat, deps:options.localAgentDeps, configPath:join(authDirectory,'config.toml'), get app() { return app; } };
}

workerTest('private Codex chat resumes one native thread after a worker restart', async t => {
  const fixture = await workerFixture(t);
  const first = await fixture.send('Original synthetic note');
  assert.equal(first.runs[0].contextDispatch?.mode,'bootstrap',first.runs[0].error);
  assert.equal(first.runs[0].status,'completed',first.runs[0].error);
  await fixture.restart();
  const second = await fixture.send('Follow up');
  assert.equal(second.runs[1].status,'completed',second.runs[1].error);
  assert.equal(second.runs[1].contextDispatch?.mode,'delta');
  assert.deepEqual(second.runs.map(run => run.usage), [20, 30].map(inputTokens =>
    ({ source: 'codex', scope: 'run', model: 'fixture-model', inputTokens, outputTokens: 5, partial: true })));
  const calls = await fixture.calls();
  assert.deepEqual(calls.map(call=>[call.threadMethod,call.threadId,call.broker]),[['thread/start',threadId,true],['thread/resume',threadId,true]]);
  for (const run of second.runs) {
    assert.equal(run.toolReceipt.state, 'verified');
    assert.ok(run.toolReceipt.loaded.includes('send_direct_message'));
  }
  for (const call of calls) assert.match(call.input, /ALL_TOOLS.*mcp__agentroom__list_contacts/);
  assert.ok(!calls[1].input.includes('Original synthetic note'));
  assert.ok(!JSON.stringify((await fixture.api(`/threads/${fixture.chat.id}`)).body).includes(threadId));
});

workerTest('Codex interruption after dispatch retains uncertainty and never submits a second turn', async t => {
  const fixture = await workerFixture(t);
  const failed = await fixture.send('[DROP]');
  const run = failed.runs[0];
  assert.equal(run.status,'unknown',run.error);
  assert.equal((await fixture.api(`/threads/${fixture.chat.id}/reconcile`,{runId:run.id})).status,200);
  await fixture.wait(thread=>thread.runs[0].status==='unknown');
  assert.equal((await fixture.calls()).length,1);
  assert.equal((await fixture.api(`/threads/${fixture.chat.id}/messages`,{text:'Later request'})).status,409);
});

workerTest('a terminal model rejection explains the failure and releases the Codex conversation', async t => {
  const fixture = await workerFixture(t);
  const refused = await fixture.send('[MODEL_REJECTED]');
  assert.equal(refused.runs[0].status, 'blocked', refused.runs[0].error);
  assert.match(refused.runs[0].error, /当前模型不可用/);
  assert.equal(refused.runs[0].requiresReconciliation, false);
  assert.equal(refused.messages.length, 1);
  const subsequent = await fixture.send('New request after choosing a model');
  assert.equal(subsequent.runs[1].status, 'completed', subsequent.runs[1].error);
  assert.deepEqual((await fixture.calls()).map(call => call.threadMethod), ['thread/start', 'thread/start']);
});

workerTest('the owner can leave a stopped Codex turn without a receipt and continue in the original chat', async t => {
  const fixture = await workerFixture(t);
  const path = `/threads/${fixture.chat.id}`;
  const original = await fixture.send('[DROP]');
  const { id:runId } = original.runs[0];
  assert.equal(original.runs[0].status, 'unknown');
  // A restart during stop can preserve the dispatch state while marking the run unknown.
  const input = fixture.app.store.require('conversation_input', runId);
  fixture.app.store.put('conversation_input', {...input, state:'sending'});
  fixture.app.store.updateThread(fixture.chat.id, thread => {
    thread.runs[0].stopUnconfirmed = true;
    thread.runs[0].contextDispatch.receiptState = 'sending';
  });
  assert.equal((await fixture.api(`${path}/reconcile`, {runId})).status, 409);
  assert.equal((await fixture.api(`${path}/reconcile`, {runId, continueWithoutReply:true})).status, 200);
  const recovered = await fixture.wait(thread => thread.runs[0].finishedAt && ['blocked','unknown'].includes(thread.runs[0].status));
  assert.equal(recovered.runs[0].status, 'blocked', recovered.runs[0].error);
  assert.equal(recovered.runs[0].requiresReconciliation, false);
  assert.equal(recovered.runs[0].executionUnverified, true);
  assert.equal(recovered.runs[0].stopUnconfirmed, undefined);
  assert.equal(recovered.summary, recovered.runs[0].error);
  assert.equal((await fixture.calls()).length, 1);
  assert.equal((await fixture.api(`${path}/retry`, {runId})).status, 409);
  await fixture.restart();
  const subsequent = await fixture.send('New message in the same chat');
  assert.equal(subsequent.runs[1].status, 'completed', subsequent.runs[1].error);
  assert.deepEqual(subsequent.messages.slice(0, original.messages.length), original.messages);
  assert.deepEqual((await fixture.calls()).map(call => call.threadMethod), ['thread/start', 'thread/start']);
});

workerTest('continue chat recovers a verifiable original reply before retiring a session', async t => {
  const fixture = await workerFixture(t);
  const original = await fixture.send('[DROP]');
  const { id:runId } = original.runs[0];
  const input = fixture.app.store.require('conversation_input', runId);
  const session = fixture.app.store.require('conversation_session', input.sessionId);
  const receipt = await codexFileReceipt(session, {threadId, turnId, file, markdown:'Recovered reply'}, input);
  fixture.app.store.put('conversation_input', {...input, receipt});
  assert.equal((await fixture.api(`/threads/${fixture.chat.id}/reconcile`, {runId, continueWithoutReply:true})).status, 200);
  const recovered = await fixture.wait(thread => thread.runs[0].status === 'completed');
  assert.equal(recovered.messages.at(-1).text, 'Recovered reply');
  assert.equal(recovered.runs[0].requiresReconciliation, false);
  assert.equal(recovered.runs[0].continueWithoutReply, undefined);
  assert.equal((await fixture.calls()).length, 1);
});

workerTest('continuing without a receipt cannot release a live Codex process', async t => {
  const fixture = await workerFixture(t);
  const path = `/threads/${fixture.chat.id}`;
  const original = await fixture.send('[DROP]');
  const { id:runId } = original.runs[0];
  const input = fixture.app.store.require('conversation_input', runId);
  fixture.app.store.put('conversation_input', {...input, processId:process.pid});
  fixture.app.store.updateThread(fixture.chat.id, thread => { thread.runs[0].stopUnconfirmed = true; });
  assert.equal((await fixture.api(`${path}/reconcile`, {runId, continueWithoutReply:true})).status, 200);
  const result = await fixture.wait(thread => thread.runs[0].finishedAt && thread.runs[0].status === 'unknown');
  assert.match(result.runs[0].error, /进程仍在运行/);
  assert.equal((await fixture.api(`${path}/messages`, {text:'Still fenced'})).status, 409);
  assert.equal((await fixture.calls()).length, 1);
});

workerTest('a confirmed owner stop retires the native Codex generation and allows a new message', async t => {
  const fixture = await workerFixture(t);
  const path = `/threads/${fixture.chat.id}`;
  assert.equal((await fixture.api(`${path}/messages`,{text:'[HOLD]'})).status,200);
  const running = await fixture.wait(thread=>thread.runs[0]?.progress?.text==='partial synthetic text');
  const {id:runId} = running.runs[0];
  assert.equal((await fixture.api(`${path}/cancel`,{runId})).status,200);
  const stopped = await fixture.wait(thread=>!thread.runs[0].cancelPending && ['cancelled','unknown'].includes(thread.runs[0].status));
  assert.equal(stopped.runs[0].status,'cancelled');
  assert.equal(stopped.runs[0].contextDispatch?.receiptState,'cancelled');
  assert.equal((await fixture.api(`${path}/reconcile`,{runId})).status,409);
  const subsequent = await fixture.send('New owner request');
  assert.equal(subsequent.runs[1].status,'completed',subsequent.runs[1].error);
  assert.equal(subsequent.runs[1].contextDispatch?.mode,'rebuild');
  assert.deepEqual((await fixture.calls()).map(call=>call.threadMethod),['thread/start','thread/start']);
});

workerTest('official Codex continuation preserves configured transport and rejects ambiguous overrides', async t => {
  const fixture = await workerFixture(t);
  const executionSnapshot = {provider:'openai',model:'fixture-model',thinking:'low'};
  const capability = deps=>conversationCodexCapability({deps,executionSnapshot});
  assert.ok(await capability(fixture.deps));
  for (const field of ['openai_base_url', 'chatgpt_base_url', '"openai_base_url"', '"openai\\u005fbase_url"', 'forced_login_method']) {
    await writeFile(fixture.configPath,`${field} = "synthetic-override"\n`);
    assert.equal(await capability(fixture.deps),null,field);
  }
  await writeFile(fixture.configPath,'model = "fixture-model"\nservice_tier = "fast"\n');
  assert.equal((await capability(fixture.deps))?.serviceTier,'fast');
  assert.equal(await capability({...fixture.deps,env:{...fixture.deps.env,OPENAI_BASE_URL:'https://example.invalid'}}),null);
});

workerTest('long Codex inputs keep legacy compatibility while native prompt echoes stay bounded separately', async t => {
  const fixture = await workerFixture(t);
  const path = `/threads/${fixture.chat.id}/messages`;
  const attachments = sizes=>sizes.map((size,index)=>({name:`synthetic-${index}.txt`,text:'x'.repeat(size)}));
  assert.equal((await fixture.api(path,{text:'[ECHO]',attachments:attachments([390000,390000])})).status,200);
  const first = await fixture.wait(thread=>['completed','blocked','unknown'].includes(thread.runs[0]?.status));
  assert.equal(first.runs[0].status,'completed',first.runs[0].error);
  assert.equal(first.runs[0].contextDispatch?.mode,'bootstrap');
  assert.equal((await fixture.api(path,{text:'Large request',attachments:attachments([400000,400000,300000])})).status,200);
  const second = await fixture.wait(thread=>['completed','blocked','unknown'].includes(thread.runs[1]?.status));
  assert.equal(second.runs[1].status,'completed',second.runs[1].error);
  assert.equal(second.runs[1].contextDispatch,undefined);
  assert.deepEqual(second.runs[1].usage, { source: 'codex', scope: 'run', model: 'fixture-model', inputTokens: 23, outputTokens: 4 });
  assert.equal(fixture.app.store.get('conversation_input',second.runs[1].id),null);
  assert.deepEqual((await fixture.calls()).map(call=>call.threadMethod),['thread/start','exec']);
});

test('Codex checks only the active thread’s complete private catalog before dispatch', () => {
  const toolNames = ['list_contacts', 'send_direct_message'];
  const tools = Object.fromEntries(toolNames.map(name => [name, { name }]));
  for (const resume of [false, true]) {
    for (const [response, reason] of [
      [{ result: {data:[{name:'agentroom', tools}]} }, undefined],
      [{ result: {data:[{name:'agentroom', tools:{list_contacts:tools.list_contacts}}]} }, 'missing_tools'],
      [{ result: {data:[{name:'other', tools}]} }, 'invalid_catalog'],
      [{ result: {data:[{name:'agentroom', tools:{...tools, extra:{name:'extra'}}}]} }, 'unexpected_tools'],
      [{ error: {message:'SENSITIVE_PROVIDER_DIAGNOSTIC'} }, 'inventory_failed'],
      [{ method:'mcpServer/startupStatus/updated', params:{threadId,name:'agentroom',status:'failed',error:'SENSITIVE_PROVIDER_DIAGNOSTIC'} }, 'startup_failed'],
    ]) {
      const events = [];
      const f = fixture(resume, false, undefined, {toolNames, catalog:(names, error) => events.push({names, error})});
      f.ready();
      assert.deepEqual(f.sent.at(-1), {id:4, method:'mcpServerStatus/list', params:{threadId,serverName:'agentroom',detail:'toolsAndAuthOnly'}});
      assert.equal(f.dispatched.length, 0);
      f.receive(response.method ? response : {id:4, ...response});
      assert.equal(events.length, 1);
      assert.equal(events[0].error, reason);
      assert.equal(f.dispatched.length, reason ? 0 : 1);
      assert.equal(f.sent.filter(m => m.method === 'turn/start').length, reason ? 0 : 1);
      if (reason) assert.deepEqual(f.client.result(), {catalogFailure:true});
      assert.doesNotMatch(JSON.stringify(events), /SENSITIVE|extra/);
    }
  }
});

workerTest('a dropped Codex inventory is blocked and not sent, with no unknown model turn', async t => {
  const fixture = await workerFixture(t, true);
  const {runs:[run]} = await fixture.send('No model turn');
  assert.equal(run.status, 'blocked');
  assert.equal(run.contextDispatch.receiptState, 'not_sent');
  assert.equal(run.chatToolsEnabled, false);
  assert.equal(run.toolReceipt.reason, 'inventory_interrupted');
  await assert.rejects(fixture.calls(), {code:'ENOENT'});
});

test('inventory timeout does not reclassify cancellation, uncertain shutdown or dispatched work', () => {
  const reasons = [];
  const f = fixture(true, false, undefined, {toolNames:['list_contacts'], catalog:(_,reason)=>reasons.push(reason)});
  f.ready();
  assert.equal(f.client.interruptCatalog('stop_unconfirmed'),false);
  assert.equal(f.client.interruptCatalog('cancelled'),false);
  assert.equal(f.client.interruptCatalog('timeout'),true);
  assert.deepEqual(reasons,['inventory_timeout']);
  const running = fixture();
  running.ready();
  assert.equal(running.client.interruptCatalog('timeout'),false);
});

async function liveChat(t) {
  const f = await workerFixture(t);
  const path = '/threads/' + f.chat.id + '/messages';
  await f.api(path, { text: '[CHAT]' });
  const live = await f.wait(thread => thread.runs[0]?.progress?.bubbles?.length === 2);
  assert.deepEqual(live.runs[0].progress.bubbles, ['下午两点有直达车。', '要看']);
  assert.deepEqual(live.messages.map(message => message.text), ['[CHAT]', '我先对一下时间。']);
  assert.equal(live.messages[1].agentUpdate, true);
  assert.equal(live.artifacts.length, 0);
  return { f, live, submit: (text, options = {}) => f.api(path, { text, steerRunId: live.runs[0].id, ...options }) };
}

workerTest('one native turn accepts follow-ups exactly once, keeps public bubbles and resumes without duplicate input', async t => {
  const { f, submit } = await liveChat(t);
  const first = { clientId: 'same-follow-up' };
  assert.equal((await submit('more', first)).status, 200);
  await f.wait(thread => thread.messages.at(-1)?.steering?.state === 'accepted');
  const replay = await submit('more', first);
  assert.equal(replay.body.messages.at(-1).steering.state, 'accepted');
  await submit('afternoon only');
  const done = await f.wait(thread => thread.runs[0].status === 'completed');
  assert.equal(done.runs.length, 1);
  assert.deepEqual(done.messages.map(message => message.text), ['[CHAT]', '我先对一下时间。', 'more', 'afternoon only', '下午两点有直达车。', '要看返程吗？']);
  assert.deepEqual(done.runs[0].inputReceipt.messageIds, done.messages.filter(m => m.role === 'user').map(m => m.id));
  assert.equal(done.artifacts.length, 1);
  assert.equal(done.messages.at(-1).artifactId, done.artifacts[0].id);
  assert.equal(done.runs[0].progress, undefined);
  await f.restart();
  const resumed = await f.send('next');
  assert.equal(resumed.runs[1].contextDispatch.mode, 'delta');
  const calls = await f.calls();
  assert.equal(calls.length, 2);
  assert.ok(!calls[1].input.includes('afternoon only'));
});

workerTest('Codex rejects steering, preserving FIFO order and the original queued message', async t => {
  const { f, submit } = await liveChat(t);
  await submit('reject');
  const done = await f.wait(thread => thread.runs.length === 2 && thread.runs.every(run => run.status === 'completed'));
  assert.equal(done.messages[2].steering, undefined);
  assert.equal(done.runs[1].messageId, done.messages[2].id);
  assert.equal((await f.calls()).length, 2);
});

workerTest('a stale turn stays queued and a missing ack does not replay', async t => {
  const { f, live, submit } = await liveChat(t);
  await submit('lost');
  const done = await f.wait(thread => thread.runs[0].status === 'completed');
  assert.equal(done.messages[2].steering.state, 'unknown');
  assert.equal(done.runs.length, 1);
  await f.restart();
  await submit('ordinary', { steerRunId: live.runs[0].id });
  await f.wait(thread => thread.runs[1]?.status === 'completed');
  const calls = await f.calls();
  assert.equal(calls.length, 2);
  assert.ok(!calls[1].input.includes('"text":"lost"'));
});

workerTest('quoted input and subsequent plain input cannot overtake the queue', async t => {
  const { f, live, submit } = await liveChat(t);
  await submit('quoted', { replyTo: live.messages[1].id });
  const queued = await submit('new');
  assert.deepEqual(queued.body.runs.map(r => r.status), ['running','queued','queued']);
  await f.api('/threads/' + f.chat.id + '/cancel', { runId: live.runs[0].id });
  await f.wait(thread => thread.runs[2]?.status === 'completed');
});

test('Codex resume never attributes thread totals or other turns to the current run', () => {
  for (const reported of [false, true]) {
    const f = fixture(true, true);
    f.ready();
    const update = (last, ids = {}) => f.receive({ method: 'thread/tokenUsage/updated',
      params: { threadId, turnId, ...ids, tokenUsage: { total: { inputTokens: 800, outputTokens: 500 }, last } } });
    update(undefined);
    if (reported) {
      update({ inputTokens: 10, outputTokens: 6 });
      update({ inputTokens: 25, cachedInputTokens: 5, outputTokens: 7, costUsd: 30 });
    }
    update({ inputTokens: 50, outputTokens: 70 }, { threadId: 'another' });
    update({ inputTokens: 51, outputTokens: 71 }, { turnId: 'earlier' });
    f.receive({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed',
      items: [{ type: 'agentMessage', phase: 'final_answer', text: 'Answer' }] } } });
    assert.deepEqual(f.client.result().usage, reported ? { source: 'codex', scope: 'run', model: 'model-a',
      inputTokens: 25, cachedInputTokens: 5, outputTokens: 7, partial: true } : undefined);
  }
});
