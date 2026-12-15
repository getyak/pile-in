import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeManagedACP } from './acp-runtime.mjs';

const fixture = fileURLToPath(new URL('../../../dev/fixtures/acp-agent.mjs', import.meta.url));

async function workspace(testCase) {
  const directory = await mkdtemp(join(tmpdir(), 'agentroom-acpx-'));
  const work = join(directory, 'work');
  await mkdir(work);
  testCase.after(() => rm(directory, { recursive: true, force: true }));
  return { workspace: work, directory, sessionKey: 'owned-session' };
}

const launch = (agentId, mode) => ({ command: process.execPath, args: [fixture, mode], agentId, version: '2.1.0' });

test('ACPX resumes the exact session after disposing of the original runtime', async t => {
  const scope = await workspace(t);
  const input = { ...scope, launch: launch('opencode', 'acpx-persistent') };
  const first = await executeManagedACP({ ...input, prompt: 'first' });
  assert.equal(first.markdown, 'turn 1: first');
  assert.ok(first.conversationReceipt.resumable);
  const second = await executeManagedACP({ ...input, prompt: 'second', previous: first.conversationReceipt });
  assert.equal(second.markdown, 'turn 2: second');
  assert.equal(second.conversationReceipt.agentSessionId, first.conversationReceipt.agentSessionId);
  await assert.rejects(executeManagedACP({ ...input, prompt: 'never dispatch', previous: { ...first.conversationReceipt, agentSessionId: 'wrong-session' } }), { code: 'acp_resume_failed' });
});

test('ACPX uses the host decision for one exact turn across arbitrary Registry ids', async t => {
  const scope = await workspace(t);
  const input = { ...scope, launch: launch('acp_arbitrary_registry_id', 'permissions'), prompt: 'synthetic' };
  const checked = [];
  const result = await executeManagedACP({ ...input, requestPermission: async request => {
    checked.push(request.toolCall.toolCallId);
    return request.options.find(option => option.kind === 'allow_once').optionId;
  } });
  assert.deepEqual(checked, ['write']);
  assert.equal(result.markdown, 'BAD_PERMISSION');
  assert.equal(result.verification.permissionsDenied, 0);

  const denied = await executeManagedACP({ ...input, sessionKey: 'denied-turn' });
  assert.equal(denied.markdown, '权限已拒绝');
  assert.equal(denied.verification.permissionsDenied, 1);
});

test('ambiguous native option ids cannot turn a denial into an approval', async t => {
  const scope = await workspace(t);
  const result = await executeManagedACP({ ...scope, launch: launch('opencode', 'acpx-ambiguous'), prompt: 'fixture',
    requestPermission: () => assert.fail('ambiguous option IDs must not render an approval') });
  assert.equal(result.markdown, '权限已拒绝');
  assert.equal(result.verification.permissionsDenied, 1);
});

test('Gemini consumer deprecation and login errors are distinct and never leak protocol messages', async t => {
  for (const [id, mode, code] of [
    ['gemini', 'gemini-retired', 'gemini_consumer_access_ended'],
    ['gemini', 'gemini-license', 'gemini_license_required'],
    ['acp_gemini', 'gemini-license', 'gemini_license_required'],
    ['acp_antigravity-acp', 'gemini-license', 'authentication_required'],
    ['gemini', 'auth', 'authentication_required'],
  ]) {
    const scope = await workspace(t);
    await assert.rejects(executeManagedACP({ ...scope, launch: launch(id, mode), prompt: 'never sent',
      beforeDispatch: () => assert.fail('unauthenticated') }), error => {
      assert.equal(error.code, code);
      assert.doesNotMatch(error.message, /SECRET_MUST/);
      return true;
    });
  }
});

test('cancelling a slow ACP startup does not wait for the session deadline', { timeout: 10000 }, async t => {
  const scope = await workspace(t);
  const controller = new AbortController();
  await assert.rejects(executeManagedACP({ ...scope, launch: launch('gemini', 'stalled-init'),
    prompt: 'never sent', signal: controller.signal, onProcess: () => controller.abort() }), { code: 'cancelled' });
});

test('only the reply probe stops on an explicit same-session rate limit, without exposing provider text', async t => {
  const prompt = 'plain text';
  const scope = await workspace(t);
  await assert.rejects(executeManagedACP({ ...scope, launch: launch('opencode','retry-limit'), prompt,
    replyProbe: true, timeoutMs: 4000 }), error => {
    assert.equal(error.code, 'provider_limit');
    assert.doesNotMatch(error.message, /SECRET/);
    return true;
  });
  for (const [mode, replyProbe] of [['retry-clear', false], ['retry-foreign', true]]) {
    const result = await executeManagedACP({ ...await workspace(t), launch: launch('opencode',mode), prompt, replyProbe });
    assert.ok(result.markdown);
  }
});
