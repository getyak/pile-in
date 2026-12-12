import type { NamespaceCatalogs } from "../types.js";

/**
 * Notices every composer shows, whichever conversation it belongs to: the
 * invisible control characters a draft may not carry and the characters a
 * paste left out because the field was full.
 */
const en = {
  "control.notice": "The draft carries invisible control characters (common in text pasted from a terminal or a log); clean them before sending.",
  "paste.notice": "The composer is full (limit {limit}), so {dropped} characters were not pasted.",
} as const;

export default {
  en,
  "zh-Hans": {
    "control.notice": "草稿里有不可见的控制字符（多见于从终端或日志粘贴的内容），请清理后再发送。",
    "paste.notice": "输入框已满（上限 {limit}），这次有 {dropped} 个字符没有粘贴。",
  },
  "zh-Hant": {
    "control.notice": "草稿裡有看不見的控制字元（多見於從終端機或日誌貼上的內容），請清理後再傳送。",
    "paste.notice": "輸入框已滿（上限 {limit}），這次有 {dropped} 個字元沒有貼上。",
  },
  ja: {
    "control.notice": "下書きに見えない制御文字が含まれています（端末やログから貼り付けた内容に多いです）。削除してから送信してください。",
    "paste.notice": "入力欄が上限（{limit}）に達したため、{dropped} 文字は貼り付けられませんでした。",
  },
} satisfies NamespaceCatalogs<keyof typeof en>;
