import test from 'node:test';
import assert from 'node:assert/strict';
import { assistantInventory } from './assistant-inventory.mjs';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudePrivateProvider, executeLocalAgent } from './local-agents.mjs';
import { resolveExecution } from './agent-profiles.mjs';
const runtime = { command: '/owned/versions/1/assistant', args: ['acp'], protocol: 'acp', version: '1.0.0', agentId: 'acp_test' };
const manager = { snapshot: async () => ({ entries: [{ localAgentId: 'acp_test', id: 'acp_test', kind: 'acp', installed: true, name: 'Test', installedVersion: '1.0.0' }] }), launch: async () => structuredClone(runtime) };
test('no manager preserves synthetic discovery exactly', async () => { const value = { agents: [], marker: true }; assert.equal(await assistantInventory({ discover: async () => value })(), value); });
test('installed registry assistants expose unknown auth and immutable execution coordinates', async () => {
 const result = await assistantInventory({ manager, discover: async () => ({ agents: [], checkedAt: 'now' }) })();
 assert.equal(result.agents.length, 1); const agent = result.agents[0];
 assert.equal(agent.auth.status, 'unknown'); assert.equal(agent.execution.protocol, 'acp');
 const snapshot = resolveExecution(agent.profile);
 runtime.version = '2.0.0'; assert.equal(snapshot.runtime.version, '1.0.0'); runtime.version = '1.0.0';
 assert.throws(() => resolveExecution(agent.profile, { modelMode: 'fixed', provider: 'x', model: 'y' }), /原助手管理/);
});
test('native ACP support preserves existing identity instead of adding a duplicate', async () => {
 const source = { ...manager, snapshot: async () => ({ entries: [{ localAgentId: 'gemini', kind: 'native', installed: true }] }) };
 const found = await assistantInventory({ manager: source, discover: async () => ({ agents: [{ id: 'gemini', name: 'Gemini CLI', installed: true, auth: { status: 'unsupported' }, execution: { supported: false } }] }) })();
 assert.equal(found.agents.length, 1); assert.equal(found.agents[0].id, 'gemini'); assert.equal(found.agents[0].auth.status, 'unknown'); assert.equal(found.agents[0].execution.supported, true);
});

test('managed Claude ACP adds a private transport to the original Claude profile', async t => {
 const home=await mkdtemp(join(tmpdir(),'claude acp inventory '));
 t.after(()=>rm(home,{recursive:true,force:true}));
 const adapter = { ...runtime, agentId: 'acp_claude-acp', privateChatValidated: true };
 const native = { ...runtime, agentId: 'claude', protocol: 'cli' };
 const inventory = assistantInventory({
   deps:{home,env:{}},
   manager:{
     snapshot:async()=>({entries:[
       {id:'claude',localAgentId:'claude',kind:'native',installed:true},
       {id:'acp_claude-acp',localAgentId:'claude',kind:'acp',installed:true,source:'managed'},
     ]}),
     launch:async id=>id==='claude' ? native : adapter,
   },
   discover:async()=>({agents:[{id:'claude',profile:{agentId:'claude',defaults:{model:'sonnet'}},execution:{supported:true}}]}),
 });
 const {agents}=await inventory();
 assert.equal(agents[0].id,'claude');
 assert.equal(agents[0].profile.runtime.protocol,'cli');
 assert.equal(agents[0].privateChatRuntime.agentId,'acp_claude-acp');
 assert.equal(agents[0].profile.defaults.model,'sonnet');
 assert.equal(agents[1].existingOnly,true);
});

test('isolated Claude authentication carries only the configured provider values', async t => {
  const home=await mkdtemp(join(tmpdir(),'claude acp provider '));
  t.after(()=>rm(home,{recursive:true,force:true}));
  await mkdir(join(home,'.claude'));
  const file=join(home,'.claude','settings.json');
  const settings={env:{ANTHROPIC_BASE_URL:'https://claude.example.test',ANTHROPIC_AUTH_TOKEN:'fixture-token',
    ANTHROPIC_DEFAULT_HAIKU_MODEL:'custom-haiku',NODE_OPTIONS:'must-not-be-inherited'}, hooks:{enabled:true}};
  await writeFile(file,JSON.stringify(settings));
  const result=await claudePrivateProvider({home,env:{}});
  assert.deepEqual(result.env,{
    ANTHROPIC_BASE_URL:'https://claude.example.test',ANTHROPIC_AUTH_TOKEN:'fixture-token',
    ANTHROPIC_DEFAULT_HAIKU_MODEL:'custom-haiku',
  });
  assert.match(result.fingerprint,/^[a-f0-9]{64}$/);
  await assert.rejects(claudePrivateProvider({home,env:{ANTHROPIC_BASE_URL:'https://other.example.test'}}),
    {code:'claude_provider_invalid'});
  await assert.rejects(claudePrivateProvider({home,env:{ANTHROPIC_API_KEY:'fixture-ambient-key'}}),
    {code:'claude_provider_invalid'});
  const override=await claudePrivateProvider({home,env:{
    ANTHROPIC_BASE_URL:settings.env.ANTHROPIC_BASE_URL,ANTHROPIC_API_KEY:'fixture-ambient-key',
  }});
  assert.equal(override.env.ANTHROPIC_AUTH_TOKEN,undefined);
  assert.equal(override.env.ANTHROPIC_API_KEY,'fixture-ambient-key');
  settings.env.ANTHROPIC_AUTH_TOKEN='different-fixture-token';
  await writeFile(file,JSON.stringify(settings));
  assert.notEqual((await claudePrivateProvider({home,env:{}})).fingerprint,result.fingerprint);
  await assert.rejects(executeLocalAgent({id:'claude',
    executionSnapshot:{runtime:{protocol:'acp',agentId:'acp_claude-acp',command:'/not-dispatched'}},
    deps:{home,env:{}}}),{code:'execution_unsupported'});
});
