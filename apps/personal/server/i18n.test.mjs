// The request-scoped language: a request states the language its client renders in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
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
    assert.equal(t('servererrors.file_size', { name: 'notes.md', limit: 48 }), 'notes.md exceeds the 48 KB per-file limit.');
  });
  withRequestLocale({ 'accept-language': 'ja' }, () => {
    assert.equal(t('servererrors.oauth_token_rejected', { code: 'invalid_grant' }), 'サービスがトークンを発行しませんでした（invalid_grant）');
  });
});
