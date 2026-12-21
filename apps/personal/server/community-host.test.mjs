import test from 'node:test';
import assert from 'node:assert/strict';
import { composeCommunity } from './community-host.mjs';

const answer = text => Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }] });
test('AI welcome uses only previous AI greetings and never falls back to a template', async () => {
  const job = { kind: 'welcome', recent: ['上回的欢迎语'], name: 'private-name', question: 'private-question' };
  const config = { key: 'test', request: async (_, { body }) => {
    const request = JSON.parse(body);
    assert.equal(request.store, false);
    assert.deepEqual(request.tools, []);
    assert.doesNotMatch(body, /private-/);
    assert.match(body, /上回的欢迎语/);
    return answer('新朋友，来坐！');
  } };
  assert.equal(await composeCommunity(job, config), '新朋友，来坐！');
  await assert.rejects(composeCommunity(job, { key: 'test', request: async () => answer(job.recent[0]) }), /Regenerate/);
  await assert.rejects(composeCommunity(job, { key: 'test', request: async () => new Response('', { status: 503 }) }), /unavailable/);
});

test('group questions can read product docs but never draft a GitHub action', async () => {
  const job = { kind: 'mention', question: 'pile in 怎么玩啊？' };
  const call = name => Response.json({ status: 'completed', output: [{ type: 'function_call', name, call_id: 'a', arguments: '{"topic":"start"}' }] });
  const result = await composeCommunity(job, { key: 'test', request: async (_, { body }) => {
    const { tools, input } = JSON.parse(body);
    assert.deepEqual(tools.map(t => t.name), ['read_docs', 'list_issues']);
    if (input.length === 1) return call('read_docs');
    assert.match(input.at(-1).output, /README.zh-CN.md/);
    return answer('拉上朋友试试。');
  } });
  assert.equal(result, '拉上朋友试试。');
  await assert.rejects(composeCommunity(job, { key: 'test', request: async () => call('draft_issue') }), /community read/);
});

test('named AI characters get their own public topic and the explicit question only', async () => {
  const job = { kind: 'mention', agent: '松果AI', style: '用例子说明', topic: '文件重命名',
    question: '@松果AI 如何试运行？', recent: ['private-greeting'], history: ['private-conversation'] };
  const reply = await composeCommunity(job, { key: 'test', request: async (_, { body }) => {
    const data = JSON.parse(body);
    assert.equal(data.store, false);
    assert.match(data.instructions, /社区 Agent「松果AI」/);
    assert.match(data.instructions, /用例子说明/);
    assert.doesNotMatch(body, /private-/);
    assert.deepEqual(JSON.parse(data.input[0].content), { previousPublicTopic: job.topic, question: job.question });
    assert.deepEqual(data.tools.map(t => t.name), ['read_docs', 'list_issues']);
    return answer('先预览新旧文件名。');
  } });
  assert.equal(reply, '先预览新旧文件名。');
});
