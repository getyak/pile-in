// The server refuses these, and a reader can neither see nor remove them once they are stored.
const control = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const controlEverywhere = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;

export const hasControlCharacters = (value: string) => control.test(value);
export const stripControlCharacters = (value: string) => value.replace(controlEverywhere, "");
export const controlCharactersNotice = "草稿里有不可见的控制字符（多见于从终端或日志粘贴的内容），请清理后再发送。";
