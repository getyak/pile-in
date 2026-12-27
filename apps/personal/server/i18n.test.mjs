// The request-scoped language: a request states the language its client renders in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AgentWorkspaces } from './agent-workspaces.mjs';
import { appendOptions } from './append-options.mjs';
import { groupText } from './group-sharing.mjs';
import { ProjectResources } from './project-resources.mjs';
import { MCPAccess } from './mcp-access.mjs';
import { readContactLabelName } from './contact-label-name.mjs';
import { activeServerLocale, t, withRequestLocale } from './i18n.mjs';

test('without a request the server answers in the language Pile In shipped in', () => {
  assert.equal(activeServerLocale(), 'zh-Hans');
  assert.equal(t('settings.language'), '语言');
});

test('a request renders in the language its client asked for', () => {
  assert.equal(withRequestLocale({ 'accept-language': 'ja' }, () => t('settings.language')), '言語');
  assert.equal(withRequestLocale({ 'accept-language': 'zh-Hant' }, () => t('settings.language')), '語言');
  assert.equal(withRequestLocale({ 'accept-language': 'en' }, () => t('settings.language')), 'Language');
});

test('a language the server does not ship, or a browser negotiation, keeps the shipped one', () => {
  for (const header of ['de-DE', 'en-US,en;q=0.9', '', undefined]) {
    assert.equal(withRequestLocale({ 'accept-language': header }, () => activeServerLocale()), 'zh-Hans');
  }
  assert.equal(withRequestLocale(undefined, () => activeServerLocale()), 'zh-Hans');
});

test('the language does not leak out of the request that asked for it', async () => {
  const inside = withRequestLocale({ 'accept-language': 'ja' }, async () => {
    await Promise.resolve();
    return t('settings.language');
  });
  assert.equal(await inside, '言語');
  assert.equal(t('settings.language'), '语言');
});

test('concurrent validation errors keep their status and code in each request language', async () => {
  const messages = {
    en: 'Label names must contain 1–24 characters and no control characters.',
    'zh-Hans': '标签名称须为 1–24 个字符，且不能包含控制字符',
    'zh-Hant': '標籤名稱須為 1–24 個字元，且不能包含控制字元',
    ja: 'ラベル名は制御文字を含まない 1～24 文字にしてください。',
  };
  await Promise.all(Object.entries(messages).map(([locale, message]) =>
    withRequestLocale({ 'accept-language': locale }, async () => {
      await Promise.resolve();
      assert.throws(() => readContactLabelName(''), { status: 400, code: 'contact_label_name_invalid', message });
    })));
  assert.throws(() => readContactLabelName(''), { message: messages['zh-Hans'] });
});

test('file limits and OAuth refusal codes remain intact in localized errors', () => {
  withRequestLocale({ 'accept-language': 'en' }, () => {
    assert.equal(t('servererrors.fileSize', { name: 'notes.md', limit: 48 }), 'notes.md exceeds the 48 KB per-file limit.');
  });
  withRequestLocale({ 'accept-language': 'ja' }, () => {
    assert.equal(t('servererrors.oauthTokenRejected', { code: 'invalid_grant' }), 'サービスがトークンを発行しませんでした（invalid_grant）');
  });
});

test('tool and group validation helpers use the current request language', () => {
  const access = new MCPAccess({ list: () => [] });
  withRequestLocale({ 'accept-language': 'en' }, () => {
    assert.throws(() => access.save('unconfigured', {}), {
      status: 400, code: 'invalid_mcp_access', message: 'Provide the complete tool scope and version.',
    });
  });
  withRequestLocale({ 'accept-language': 'ja' }, () => {
    assert.throws(() => groupText('abcdef', 5), {
      status: 400, code: 'invalid_input', message: '5 文字以内で入力してください。',
    });
  });
});

test('a project path reports the required kind in the request language', async () => {
  const resources = new ProjectResources({ require: () => project });
  const project = await resources.inspect(import.meta.dirname);
  await withRequestLocale({ 'accept-language': 'en' }, async () => {
    await assert.rejects(resources.target('fixture', 'i18n.test.mjs', true), {
      status: 403, code: 'project_scope', message: 'This path isn’t a directory.',
    });
    await assert.rejects(resources.target('fixture', '', false), {
      status: 403, code: 'project_scope', message: 'This path isn’t a file.',
    });
  });
});

test('workspace and follow-up messages follow each request without changing the error contract', () => {
  const store = { get: () => undefined, list: () => [] };
  const workspace = new AgentWorkspaces(store);
  const examples = [
    ['en', 'Only the workspace of an added local Agent can be configured', 'This conversation has no task to append to yet'],
    ['zh-Hant', '只能設定已加入的本機 Agent 的工作區', '這個對話還沒有可以追加的任務'],
    ['ja', '追加済みのローカル Agent のワークスペースだけを設定できます', 'この会話にはまだ追加できるタスクがありません'],
    ['zh-Hans', '只能配置已添加的本机 Agent 的工作区', '这个会话还没有可以追加的任务'],
  ];
  for (const [locale, message, reason] of examples) {
    withRequestLocale({ 'accept-language': locale }, () => {
      assert.throws(() => workspace.ownerAgent('absent'), { status: 404, code: 'workspace_agent_unavailable', message });
      assert.deepEqual(appendOptions(store, { id: 'empty' }).queue, { available: false, reason });
    });
  }
});
