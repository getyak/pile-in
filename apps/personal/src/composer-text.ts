// The server refuses these with the same rule (apps/personal/server/message-control.mjs), and a reader can
// neither see nor remove them once they are stored. dev/composer-text.test.mjs keeps both sides identical.
export const controlCharacterPattern = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const controlEverywhere = new RegExp(controlCharacterPattern.source, "gu");

export const hasControlCharacters = (value: string) => controlCharacterPattern.test(value);
export const stripControlCharacters = (value: string) => value.replace(controlEverywhere, "");
export const controlCharactersNotice = "草稿里有不可见的控制字符（多见于从终端或日志粘贴的内容），请清理后再发送。";
