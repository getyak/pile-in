// Synthetic ACP v1 process; it never loads accounts or invokes a model.
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const mode = process.argv[2] || 'normal';
let descendantReady;
if (mode === 'descendant') {
  descendantReady = new Promise(resolve => {
    const child = spawn(process.execPath, ['-e', "process.on('SIGTERM',()=>{}); process.send(process.pid); setInterval(()=>{},1000)"], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    child.once('message', pid => resolve(pid));
  });
  process.on('SIGTERM', () => process.exit(0));
}
const send = value => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n');
let permission;
let persistentFile, persistentSession;
const persistent = mode.startsWith('acpx-persistent');
let activePrompt, mcp;
async function checkChatTools() {
  if (mcp?.name !== 'agentroom' || mcp.command !== process.execPath || !mcp.args[0].endsWith('agentroom-tool-proxy.mjs')) throw Error('missing private proxy');
  const env = Object.fromEntries(mcp.env.map(v => [v.name, v.value]));
  const child = spawn(mcp.command, mcp.args, {env:{...process.env,...env},stdio:['pipe','pipe','ignore']});
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const write = (method, id, params) => child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,id,params})+'\n');
  const read = async () => JSON.parse((await lines.next()).value).result;
  try {
    write('initialize', 1, {protocolVersion:'2025-06-18'});
    await read();
    write('notifications/initialized');
    write('tools/list', 2);
    const {tools} = await read();
    if (mode === 'schedule-tools') {
      if (!tools.some(tool => tool.name === 'schedule_checkpoint') || tools.some(tool => tool.name === 'send_direct_message' || tool.name === 'schedule_propose')) throw Error('bad schedule scope');
      write('tools/call', 3, {name:'schedule_checkpoint',arguments:{goalStatus:'continue',nextRunMinutes:45,reason:'Check later'}});
      return (await read()).structuredContent.status;
    }
    if (!['list_contacts','send_direct_message','mcp_search','mcp_request'].every(name => tools.some(t=>t.name===name))) throw Error('incomplete catalog');
    write('tools/call', 3, {name:'list_contacts',arguments:{query:'Fixture Recipient'}});
    const result = await read();
    const target = result.structuredContent.contacts[0];
    write('tools/call', 4, {name:'mcp_search',arguments:{}});
    if ((await read()).structuredContent.tools.length) throw Error('unexpected external tool');
    write('tools/call', 5, {name:'send_direct_message',arguments:{contactId:target.id,text:'Synthetic only'}});
    return (await read()).structuredContent.status;
  } finally {
    child.stdin.end();
  }
}
createInterface({ input: process.stdin }).on('line', async line => {
  const request = JSON.parse(line);
  if (mode === 'stalled-init' && request.method === 'initialize') return;
  if (request.method === 'initialize') return send({ id: request.id, result: { protocolVersion: mode === 'version' ? 2 : 1, agentInfo: { name: 'synthetic', version: '1' }, agentCapabilities: persistent ? { loadSession: true } : {}, authMethods: [] } });
  if (['session/new','session/load','session/resume'].includes(request.method)) mcp = request.params.mcpServers?.[0];
  if (persistent && ['session/new', 'session/load'].includes(request.method)) {
    persistentFile = join(request.params.cwd, 'fixture-session.json');
    if (request.method === 'session/new') {
      persistentSession = { id: 'persistent-' + process.pid, turns: 0 };
      writeFileSync(persistentFile, JSON.stringify(persistentSession));
      return send({ id: request.id, result: { sessionId: persistentSession.id } });
    }
    persistentSession = JSON.parse(readFileSync(persistentFile, 'utf8'));
    if (persistentSession.id !== request.params.sessionId) return send({ id: request.id, error: { code: -32602, message: 'unknown fixture session' } });
    return send({ id: request.id, result: {} });
  }
  if (request.method === 'session/new') {
    if (mode === 'gemini-license') return send({ id: request.id, error: { code: -32000, message: 'You do not have a valid license of this product. SECRET_MUST_NOT_LEAK' } });
    if (mode === 'gemini-retired') return send({ id: request.id, error: { code: -32000, message: 'This client is no longer supported for Gemini Code Assist for individuals. SECRET_MUST_NOT_LEAK' } });
    if (mode === 'auth') return send({ id: request.id, error: { code: -32000, message: 'Authentication required: SECRET_MUST_NOT_LEAK' } });
    return send({ id: request.id, result: { sessionId: 'isolated-' + process.pid } });
  }
  if (request.method === 'session/prompt') {
    if (mode === 'retry-limit' || mode === 'retry-clear' || mode === 'retry-foreign') {
      activePrompt = request.id;
      const retry = { attempt: 1, error: { type: 'provider.rate-limit', status: 429, message: 'SECRET_MUST_NOT_LEAK' } };
      const update = value => send({ method: 'session/update', params: {
        sessionId: mode === 'retry-foreign' ? 'other' : request.params.sessionId,
        update: { sessionUpdate: 'session_info_update', _meta: { 'opencode/retry': value } },
      } });
      update(retry);
      if (mode === 'retry-limit') return;
      if (mode === 'retry-clear') update(null);
    }
    const challenge = request.params.prompt[0].text.match(/^Pile In text reply check\..*\nchallenge: ([a-f0-9-]+)$/)?.[1];
    if (challenge && mcp) throw Error('unexpected probe tools');
    if (challenge) {
      send({ method: 'session/update', params: { sessionId: request.params.sessionId, update: { sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: JSON.stringify({ challenge, example: 'code' }) } } } });
      return send({ id: request.id, result: { stopReason: 'end_turn' } });
    }
    if (mode === 'acpx-persistent-tools' || mode === 'tools' || mode === 'schedule-tools') {
      const sessionId = request.params.sessionId;
      const status = await checkChatTools();
      send({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:status}}}});
      return send({id:request.id,result:{stopReason:'end_turn'}});
    }
    if (persistent) {
      if (request.params.prompt[0].text.includes('仅等待本机停止')) { activePrompt = request.id; return; }
      persistentSession.turns++;
      writeFileSync(persistentFile, JSON.stringify(persistentSession));
      send({ method: 'session/update', params: { sessionId: persistentSession.id, update: { sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: mode.endsWith('-chat')
          ? JSON.stringify({ action: 'reply', text: 'ACP 合成回复 · 第 ' + persistentSession.turns + ' 轮' })
          : 'turn ' + persistentSession.turns + ': ' + request.params.prompt[0].text } } } });
      return send({ id: request.id, result: { stopReason: 'end_turn' } });
    }
    if (mode === 'descendant') {
      const pid = await descendantReady;
      send({ method: 'session/update', params: { sessionId: 'isolated-' + process.pid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: String(pid) } } } });
      return send({ id: request.id, result: { stopReason: 'end_turn' } });
    }
    if (mode === 'invalid') return process.stdout.write('NOT JSON\n');
    if (mode === 'hang') return;
    if (['permissions', 'chat-permissions', 'acpx-ambiguous'].includes(mode)) { permission = request; return send({ id: 999, method: 'session/request_permission', params: { sessionId: 'isolated-' + process.pid, toolCall: { toolCallId: 'write', title: 'Write synthetic fixture', kind: 'edit', rawInput: { path: 'fixture.txt' } }, options: [{ optionId: 'yes', kind: 'allow_once', name: 'write' }, { optionId: mode === 'acpx-ambiguous' ? 'yes' : 'no', kind: 'reject_once', name: 'reject' }] } }); }
    const value = JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'isolated-' + process.pid, update: { sessionUpdate: 'agent_message_chunk', messageId: 'answer', content: { type: 'text', text: mode === 'chat' ? '{"action":"reply","text":"ACP 合成回复"}' : '你好，' } } } }) + '\n';
    const bytes = Buffer.from(value), split = bytes.indexOf(Buffer.from('你')) + 1;
    process.stdout.write(bytes.subarray(0, split)); process.stdout.write(bytes.subarray(split));
    send({ method: 'session/update', params: { sessionId: 'isolated-' + process.pid, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'PRIVATE_THINKING' } } } });
    send({ method: 'session/update', params: { sessionId: 'isolated-' + process.pid, update: { sessionUpdate: 'agent_message_chunk', messageId: 'answer', content: { type: 'text', text: mode === 'chat' ? '' : '世界' } } } });
    send({ id: request.id, result: { stopReason: 'end_turn' } });
  }
  if (request.id === 999 && permission) {
    const text = (request.result?.outcome?.optionId === 'no' || request.result?.outcome?.outcome === 'cancelled') ? '权限已拒绝' : 'BAD_PERMISSION';
    send({ method: 'session/update', params: { sessionId: 'isolated-' + process.pid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: mode === 'chat-permissions' ? JSON.stringify({ action: 'reply', text }) : text } } } });
    send({ id: permission.id, result: { stopReason: 'end_turn' } });
  }
  if (request.method === 'session/cancel') {
    if (activePrompt) { send({ id: activePrompt, result: { stopReason: 'cancelled' } }); activePrompt = undefined; }
    else process.exit(0);
  }
});
