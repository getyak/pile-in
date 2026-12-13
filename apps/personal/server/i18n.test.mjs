// The request-scoped language: a request states the language its client renders in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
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
