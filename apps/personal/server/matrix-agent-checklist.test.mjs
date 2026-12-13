import assert from 'node:assert/strict';
import test from 'node:test';
import { setActiveLocale, t } from '@agentstudio/i18n';
import { controlCharacterPattern } from '../src/composer-text.ts';
import { matrixAgentRequestLimit, matrixAgentRequestText, readMatrixAgentChecklist } from '../src/matrix-agent-checklist.ts';

// The checklist messages come from the catalog; the default language keeps the wording the app had.
setActiveLocale('zh-Hans');

test('the checklist validation messages keep the default wording', () => {
  assert.equal(t('matrixagents.chat.checklistFileType'), '请选择 .txt 或 .md 清单');
  assert.equal(t('matrixagents.chat.requestTooLong'), '清单正文和消息合计最多 2000 字符');
  assert.equal(t('matrixagents.chat.checklistEncoding'), '清单应使用 UTF-8 文本编码');
  assert.equal(t('matrixagents.chat.checklistBodyInvalid'), '请选择包含有效正文的文本清单');
});

test('a picked UTF-8 file becomes visible text without a local path or content omission', async () => {
  const text = '请保留以下代码块\r\n```sh\r\nprintf x\r\n```\r\n';
  const file = new File([text], '清单.MD');
  const checklist = await readMatrixAgentChecklist(file);
  assert.deepEqual(checklist, { name: file.name, text });
  assert.equal(matrixAgentRequestText(' 请整理 ', checklist),
    '参考清单正文\n\n````\n文件 清单.MD\n\n' + text + '````\n\n请整理');
  assert.equal(matrixAgentRequestText(' 请整理 '), '请整理');
});

test('combined request size includes the filename and formatting without truncating the selected text', async () => {
  const overhead = matrixAgentRequestText('', { name: 'check.txt', text: 'a' }).length - 1;
  const text = '清'.repeat(matrixAgentRequestLimit - overhead);
  const checklist = await readMatrixAgentChecklist(new File([text], 'check.txt'));
  assert.equal(matrixAgentRequestText('', checklist).length, matrixAgentRequestLimit);
  assert.equal(matrixAgentRequestText('Q', checklist).length, matrixAgentRequestLimit + 3);
  await assert.rejects(readMatrixAgentChecklist(new File([text + '多'], 'check.txt')),
    { message: t('matrixagents.chat.requestTooLong') });
});

test('invalid files and bytes fail before they can be added to a request', async () => {
  await assert.rejects(readMatrixAgentChecklist(new File(['valid'], 'check.pdf')),
    { message: t('matrixagents.chat.checklistFileType') });
  await assert.rejects(readMatrixAgentChecklist(new File(['line\n'], '../check.md')),
    { message: t('matrixagents.chat.checklistFileType') });
  await assert.rejects(readMatrixAgentChecklist(new File([new Uint8Array([0xff, 0xff])], 'check.txt')),
    { message: t('matrixagents.chat.checklistEncoding') });
  await assert.rejects(readMatrixAgentChecklist(new File(['before\0after'], 'check.txt')),
    { message: t('matrixagents.chat.checklistBodyInvalid') });
  await assert.rejects(readMatrixAgentChecklist(new File(['  \n'], 'check.txt')),
    { message: t('matrixagents.chat.checklistBodyInvalid') });
});

test('the checklist refuses exactly the control characters the shared composer rule names', async () => {
  for (const code of [0x00, 0x07, 0x0b, 0x0c, 0x1b, 0x1f, 0x7f]) {
    const text = `正文${String.fromCharCode(code)}`;
    assert.equal(controlCharacterPattern.test(text), true, JSON.stringify(text));
    await assert.rejects(readMatrixAgentChecklist(new File([text], 'check.txt')),
      { message: t('matrixagents.chat.checklistBodyInvalid') });
  }
  const kept = '第一行\n\t第二行\r';
  assert.equal(controlCharacterPattern.test(kept), false);
  assert.deepEqual(await readMatrixAgentChecklist(new File([kept], 'check.txt')), { name: 'check.txt', text: kept });
});
