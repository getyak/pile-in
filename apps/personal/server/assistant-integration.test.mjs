import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createPersonalServer } from './index.mjs';
import { AssistantManagerError } from './assistant-manager.mjs';
const fixture = fileURLToPath(new URL('../../../dev/fixtures/acp-agent.mjs', import.meta.url));
const launch = (version, mode = 'chat') => ({ agentId: 'acp_synthetic', command: process.execPath, args: [fixture, mode], version, protocol: 'acp' });
const entry = { id: 'acp_synthetic', localAgentId: 'acp_synthetic', name: '合成 ACP 助手', description: 'fixture', kind: 'acp', installed: true, installedVersion: '1.0.0', latestVersion: '2.0.0', updateAvailable: true, installSupported: true, source: 'managed', path: process.execPath, repository: null };
async function host(run, nativeRegistry = false) {
 const dataDir = await mkdtemp(join(tmpdir(), 'agentroom-assistant-api-')), events = new EventEmitter(); let server;
 const manager = { version: '1.0.0', busy: false, calls: [], snapshot: async () => ({ checkedAt: new Date().toISOString(), source: { status: 'fresh', checkedAt: new Date().toISOString() }, entries: [{...entry,installed:manager.installed!==false}], operations: [] }), launch: async () => manager.installed===false?null:launch(manager.version, manager.mode), close: async () => {}, hasPendingOperations: () => manager.busy,
  start: async body => { manager.calls.push(body); if(body.expectedVersion!=='2.0.0')throw new AssistantManagerError(409,'version_changed','版本已变化'); return { id: 'op_fixture', ...body, state: 'queued', version: body.expectedVersion }; } };
 if (nativeRegistry) {
   manager.registryEntries = async () => [entry, { ...entry, id: 'acp_other', name: 'Other' }];
   manager.launch = async id => id === 'acp_other' || (id === entry.id && manager.installed !== false)
     ? { ...launch(manager.version), agentId: id } : null;
 }
 try {
  server = await createPersonalServer({ dataDir, localExecutionProjects: true, autoGroupNetwork: false, sharingAddresses: () => ['127.0.0.1'], sharingPort: 0,
   ...(nativeRegistry ? { localAgentDeps: { home: dataDir, env: { PATH: '' },
     commands: Object.fromEntries(['codex','claude','pi','opencode','gemini'].map(id => [id, join(dataDir, 'missing')])) } }
     : { discoverLocalAgents: async () => ({ agents: [] }) }), assistantManager: manager, onChange: () => events.emit('change') });
  await server.listen();
  const request = async (path, body) => { const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: response.status, body: await response.json() }; };
  const api = async (path, body) => {
    let result = await request(path, body);
    while (path === '/contacts/local' && result.body.pending) result = await request(path, body);
    return result;
  };
  const until = condition => new Promise((done, reject) => { const timer = setTimeout(() => { events.off('change', check); reject(new Error('fixture did not complete: '+JSON.stringify(server.store.list('thread').map(thread=>({runs:thread.runs.map(run=>({status:run.status,error:run.error,denials:run.acpPermissionsDenied})),decisionStates:thread.decisions.map(item=>[item.kind,item.state])}))))); }, 20000); const check = () => { if(condition()){clearTimeout(timer);events.off('change',check);done();} }; events.on('change',check);check(); });
  await run({ server, manager, api, until });
 } finally { await server?.close(); await rm(dataDir, { recursive: true, force: true }); }
}
test('installed ACP joins contacts, chats and persisted executable snapshots without changing accounts', () => host(async ({ server, manager, api, until }) => {
 const catalog = await api('/assistants');assert.equal(catalog.status,200);assert.equal(catalog.body.entries[0].latestVersion,'2.0.0');
 const inventory = await api('/integrations');assert.equal(inventory.body.agents[0].auth.status,'unknown');
 const contacts = await api('/contacts');const discovered=contacts.body.contacts.find(c=>c.id==='agent_acp_synthetic');assert.equal(discovered.added,false);assert.equal(discovered.availability,'ready');assert.equal(discovered.presence.state,'unknown');
 const adopted=await api('/contacts/local',{agentIds:['acp_synthetic'],clientId:'synthetic-adopt'});assert.equal(adopted.status,200);assert.equal(adopted.body.contacts[0].replyCheck.example,'code');
 assert.equal(adopted.body.contacts[0].presence.state,'unknown');
 assert.ok(adopted.body.contacts[0].lastReplyAt);
 const created=await api('/chats',{kind:'direct',memberIds:['agent_acp_synthetic'],clientId:'synthetic-chat'});assert.equal(created.status,201);
 const sent=await api(`/threads/${created.body.id}/messages`,{text:'合成消息，只回复文字',clientId:'synthetic-send'});assert.equal(sent.status,200);
 manager.version='2.0.0';
 await until(()=>['completed','failed','blocked','unknown'].includes(server.store.require('thread',created.body.id).runs.at(-1)?.status));
 const diagnostic=server.store.require('thread',created.body.id).runs.at(-1);assert.equal(diagnostic.status,'completed',JSON.stringify(diagnostic));
 const saved=server.store.require('thread',created.body.id);assert.equal(saved.messages.at(-1).text,'ACP 合成回复');assert.equal(saved.runs.at(-1).executionSnapshot.runtime.version,'1.0.0');assert.equal(saved.runs.at(-1).localAgentIdentity.version,'1.0.0');
 const original=await api('/contacts');assert.equal(original.body.contacts.find(c=>c.id==='agent_acp_synthetic').id,discovered.id);
}));

test('a scoped shared ACP uses the same source runtime and permission policy as a direct chat', () => host(async ({ server, manager, api, until }) => {
 manager.mode='chat-permissions';
 const contactId='agent_acp_synthetic';
 await api('/contacts');
 assert.equal((await api('/contacts/local',{agentIds:['acp_synthetic'],clientId:'shared-acp-adopt'})).status,200);
 const chat=(await api('/chats',{kind:'direct',memberIds:[contactId],clientId:'shared-acp-local'})).body;
 await api('/threads/'+chat.id+'/messages',{text:'Synthetic direct permission',clientId:'shared-acp-local-send'});
 const configured=await api('/sharing',{enabled:true,host:'127.0.0.1',name:'Source',contactIds:[contactId]});
 assert.equal(configured.status,200);
 const invitation=(await api('/sharing/invite',{recipientAddress:'127.0.0.1',contactIds:[contactId]})).body;
 const response=await fetch(invitation.url+'/agents/'+contactId,{method:'POST',headers:{Authorization:'Bearer '+invitation.token,'Content-Type':'application/json'},
  body:JSON.stringify({jsonrpc:'2.0',id:'shared-acp',method:'message/send',params:{message:{role:'user',kind:'message',messageId:'scoped-acp-test',parts:[{kind:'text',text:'Synthetic scoped permission'}]}}})});
 assert.equal(response.status,200);
 const task=server.store.list('shared_task')[0];
 await until(()=>server.store.require('thread',chat.id).decisions.some(item=>item.kind==='acp_permission'));
 const permission=server.store.require('thread',chat.id).decisions.find(item=>item.kind==='acp_permission');
 const denied=await api('/decisions/'+permission.id,{choice:'reject',version:permission.version,clientId:'direct-permission-reject'});
 assert.equal(denied.status,200);
 const ids=[chat.id,task.threadId];
 await until(()=>ids.every(id=>['completed','blocked','failed'].includes(server.store.require('thread',id).runs[0].status)));
 for(const id of ids){
  const thread=server.store.require('thread',id);
  assert.equal(thread.runs[0].status,'completed');
  assert.equal(thread.runs[0].acpPermissionsDenied,1);
  assert.equal(thread.messages.at(-1).text,'权限已拒绝');
 }
}));
test('install API rejects command injection and preserves version conflict errors', () => host(async ({ api, manager }) => {
 const rejected=await api('/assistants/install',{agentId:'acp_synthetic',action:'update',expectedVersion:'2.0.0',clientId:'a',command:'bad'});assert.equal(rejected.status,400);assert.equal(manager.calls.length,0);
 const conflict=await api('/assistants/install',{agentId:'acp_synthetic',action:'update',expectedVersion:'1.0.0',clientId:'b'});assert.equal(conflict.status,409);assert.equal(conflict.body.error.code,'version_changed');
 const accepted=await api('/assistants/install',{agentId:'acp_synthetic',action:'update',expectedVersion:'2.0.0',clientId:'c'});assert.equal(accepted.status,202);assert.equal(accepted.body.version,'2.0.0');
}));
test('background installation blocks workspace switch/reset', () => host(async ({ api, manager, server }) => {
 manager.busy=true;const state=await api('/workspace/status');assert.ok(state.body.blockingRuns>=1);
 const prepared=await server.prepareWorkspaceSwitch();assert.ok(prepared.blockingRuns>=1);
 manager.busy=false;
}));
test('ACP permission denials remain visible in the persisted run status', () => host(async ({ server, manager, api, until }) => {
 manager.mode='chat-permissions';
 await api('/contacts');await api('/contacts/local',{agentIds:['acp_synthetic'],clientId:'permission-adopt'});
 const created=await api('/chats',{kind:'direct',memberIds:['agent_acp_synthetic'],clientId:'permission-chat'});
 await api(`/threads/${created.body.id}/messages`,{text:'只验证权限拒绝状态',clientId:'permission-send'});
 await until(()=>server.store.require('thread',created.body.id).decisions.some(item=>item.kind==='acp_permission'));
 const permission=server.store.require('thread',created.body.id).decisions.at(-1);
 assert.equal(permission.state,'pending');
 assert.equal((await api('/decisions/'+permission.id,{choice:'reject',version:permission.version,clientId:'permission-reject'})).status,200);
 await until(()=>server.store.require('thread',created.body.id).runs.at(-1)?.status==='completed');
 assert.equal(server.store.require('thread',created.body.id).runs.at(-1).acpPermissionsDenied,1);
}));

test('only an exact current ACP decision can authorize the suspended turn', () => host(async ({ server, manager, api, until }) => {
 manager.mode='chat-permissions';
 await api('/contacts');
 await api('/contacts/local',{agentIds:['acp_synthetic'],clientId:'permission-scoped-adopt'});
 const chat=(await api('/chats',{kind:'direct',memberIds:['agent_acp_synthetic'],clientId:'permission-scoped-chat'})).body;
 await api('/threads/'+chat.id+'/messages',{text:'Synthetic permission',clientId:'permission-scoped-send'});
 await until(()=>server.store.require('thread',chat.id).decisions.length===1);
 const approval=server.store.require('thread',chat.id).decisions[0];
 const select=(fields)=>api('/decisions/'+approval.id,{choice:approval.choices[0].key,version:approval.version,...fields});
 assert.equal(approval.kind,'acp_permission');
 assert.equal((await select({version:2,clientId:'acp-stale-choice'})).status,409);
 assert.equal((await select({grantDuration:'conversation_exact',clientId:'acp-repeated-choice'})).status,400);
 assert.equal((await select({clientId:'acp-current-choice'})).status,200);
 await until(()=>server.store.require('thread',chat.id).runs.at(-1)?.status==='completed');
 const saved=server.store.require('thread',chat.id);
 assert.equal(saved.runs[0].acpPermissionsDenied,0);
 assert.equal(saved.messages.at(-1).text,'BAD_PERMISSION');
 assert.equal((await select({clientId:'acp-repeat-old-choice'})).status,409);
}));
test('a removed ACP executable becomes unavailable without deleting its identity or chat', () => host(async ({ server, manager, api }) => {
 await api('/contacts');await api('/contacts/local',{agentIds:['acp_synthetic'],clientId:'removed-adopt'});
 const created=await api('/chats',{kind:'direct',memberIds:['agent_acp_synthetic'],clientId:'removed-chat'});
 const contact=server.store.require('contact','agent_acp_synthetic');
 server.store.put('contact',{...contact,name:'我的伙伴',nameSource:'custom',instructions:'保留角色说明'});
 manager.installed=false;
 const contacts=await api('/contacts'),saved=contacts.body.contacts.find(c=>c.id===contact.id);
 assert.equal(saved.availability,'not_installed');assert.equal(saved.name,'我的伙伴');assert.equal(saved.instructions,'保留角色说明');assert.equal(saved.added,true);
 assert.equal(server.store.require('thread',created.body.id).memberIds.includes(contact.id),true);
}));

test('sending after a targeted ACP removal invalidates the saved launch, preserving other contacts', () => host(async ({ server, manager, api }) => {
  await api('/contacts');
  const adopted = await api('/contacts/local', { agentIds: [entry.id], clientId: 'targeted-adopt' });
  assert.equal(adopted.status, 200);
  const id = 'agent_' + entry.id;
  const created = await api('/chats', { kind: 'direct', memberIds: [id], clientId: 'targeted-chat' });
  assert.equal(created.status, 201);
  manager.installed = false;
  await api('/threads/' + created.body.id + '/messages', { text: 'synthetic', clientId: 'targeted-send' });
  assert.equal(server.store.require('contact', id).availability, 'not_installed');
  assert.equal(server.store.require('contact', id).profile, null);
  assert.equal(server.store.require('contact', 'agent_acp_other').availability, 'ready');
  const thread = server.store.require('thread', created.body.id);
  assert.ok(thread.runs.every(run => run.status === 'blocked' && !run.executionSnapshot?.runtime));
}, true));

test('managed ACP starts in the selected directory and resumes only within the same project', () => host(async ({ server, manager, api, until }) => {
  manager.mode = 'acpx-persistent-chat';
  await api('/contacts');
  await api('/contacts/local', { agentIds: ['acp_synthetic'], clientId: 'acp-project-adopt' });
  const created = await api('/chats', { kind: 'direct', memberIds: ['agent_acp_synthetic'], clientId: 'acp-project-chat' });
  assert.equal(created.status, 201);
  const path = `/threads/${created.body.id}`;
  const firstRoot = join(server.store.dataDir, 'synthetic-project-one');
  const secondRoot = join(server.store.dataDir, 'synthetic-project-two');
  await Promise.all([mkdir(firstRoot), mkdir(secondRoot)]);
  const first = await server.registerExecutionProject(firstRoot);
  const second = await server.registerExecutionProject(secondRoot);
  const select = async project => {
    const reply = await api(`${path}/working-directory`, { selection: project.id, clientId: `acp-project-select-${project.id}` });
    assert.equal(reply.status, 200);
  };
  const send = async (project, count) => {
    const accepted = await api(`${path}/messages`, { text: `Synthetic message ${count}`, workingProjectId: project.id, clientId: `acp-project-send-${count}` });
    assert.equal(accepted.status, 200);
    const runId = accepted.body.runs.at(-1).id;
    const run = () => server.store.require('thread', created.body.id).runs.find(item => item.id === runId);
    await until(() => !['queued', 'running', 'verifying'].includes(run().status));
    assert.equal(run().status, 'completed', run().error);
    return JSON.parse(await readFile(join(project.root, 'fixture-session.json'), 'utf8'));
  };
  await select(first);
  const begun = await send(first, 1);
  assert.equal(begun.turns, 1);
  const resumed = await send(first, 2);
  assert.deepEqual(resumed, { id: begun.id, turns: 2 });
  await select(second);
  const switched = await send(second, 3);
  assert.equal(switched.turns, 1);
  assert.notEqual(switched.id, begun.id);
}));

test('adopted ACP agents use the existing fixed schedule and execution ledger', () => host(async ({ api, server, until }) => {
 const id = 'agent_acp_synthetic';
 await api('/contacts/local', { agentIds: ['acp_synthetic'], clientId: 'schedule-adopt' });
 const before = await api('/contacts/' + id + '/control');
 assert.equal(before.body.supported, true);
 assert.equal(before.body.autonomousSupported, true);
 const saved = await api('/contacts/' + id + '/control', {
   version: before.body.version, clientId: 'schedule-save', goal: { text: 'Reply to this fixed schedule.', status: 'active' },
   scheduler: { ...before.body.scheduler, enabled: true, mode: 'daily' },
 });
 assert.equal(saved.status, 200, JSON.stringify(saved.body));
 const run = await api('/contacts/' + id + '/run', { version: saved.body.version, clientId: 'schedule-run' });
 assert.equal(run.status, 202, JSON.stringify(run.body));
 const task = () => server.store.require('thread', run.body.threadId).runs.find(item => item.id === run.body.runId);
 await until(() => ['completed', 'failed', 'blocked', 'unknown'].includes(task().status));
 assert.equal(task().status, 'completed', JSON.stringify(task()));
 assert.equal(task().executionSnapshot.runtime.protocol, 'acp');
 assert.equal(task().agentSchedule.mode, 'daily');
}));

test('managed ACP refreshes the scoped MCP proxy on resume and only proposes DMs', () => host(async ({ server, manager, api, until }) => {
  manager.mode = 'acpx-persistent-tools';
  await api('/contacts');
  await api('/contacts/local',{agentIds:['acp_synthetic'],clientId:'adopt-chat-agent'});
  server.store.put('contact',{id:'recipient',kind:'agent',name:'Fixture Recipient',handle:'recipient',binding:{type:'local',localAgentId:'pi'},added:true,version:1});
  const {body:chat} = await api('/chats',{kind:'direct',memberIds:['agent_acp_synthetic'],clientId:'acp-dm-test'});
  const current = () => server.store.require('thread',chat.id);
  for (let i=0; i<2; i++) {
    const sent = await api('/threads/'+chat.id+'/messages',{text:'Synthetic request '+i,clientId:'fixture-acp-tools-'+i});
    assert.equal(sent.status,200);
    await until(()=>current().runs.length===i+1 && ['completed','blocked','failed','unknown'].includes(current().runs.at(-1).status));
    const run = current().runs.at(-1);
    assert.equal(run.status,'completed',run.error);
    assert.equal(run.contextDispatch.mode,i===0?'bootstrap':'delta');
    assert.equal(run.toolReceipt.state,'listed');
    assert.deepEqual(run.toolReceipt.calls.send_direct_message,{count:1,last:'pending_approval'});
    assert.equal(run.toolReceipt.calls.mcp_search.last,'returned');
    assert.equal(current().decisions.filter(d=>d.kind==='chat_action').length,i+1);
    assert.equal(server.store.list('thread').some(t=>t.agentDirect),false);
    assert.doesNotMatch(JSON.stringify(current()), /AGENTROOM_TOOL_TOKEN|127\.0\.0\.1:\d+\/s\//);
  }
}));

test('ACP scheduled turn uses only scoped tools through the stdio proxy and reschedules itself', () => host(async ({ api, server, manager, until }) => {
  manager.mode = 'schedule-tools';
  const path = '/contacts/agent_acp_synthetic';
  await api('/contacts/local', { agentIds: ['acp_synthetic'], clientId: 'adopt-schedule-test' });
  const before = await api(path + '/control');
  const saved = await api(path + '/control', {
    version: 0, planId: 'plan_acp', clientId: 'save-acp-plan', goal: { text: 'Check progress', status: 'active' },
    scheduler: { ...before.body.scheduler, enabled: true, mode: 'autonomous', allowTools: true },
  });
  assert.equal(saved.status, 200);
  const run = await api(path + '/run', { planId: 'plan_acp', version: saved.body.version, clientId: 'trigger-acp-plan' });
  assert.equal(run.status, 202);
  const task = () => server.store.require('thread', run.body.threadId).runs.find(item => item.id === run.body.runId);
  await until(() => !['queued','running','verifying'].includes(task().status));
  assert.equal(task().status, 'completed', task().error);
  assert.equal(task().goalDecision.nextRunMinutes, 45);
  const plan = (await api(path + '/control')).body.plans[0];
  assert.equal(plan.lastReason, 'Check later');
  assert.ok(Date.parse(plan.nextRunAt) >= Date.parse(task().createdAt) + 45 * 60000);
}));
