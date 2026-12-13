import type { NamespaceCatalogs } from "../types.js";

const en = {
  "copy.failed": "Copying is unavailable right now; select the text to copy it",
  "copy.label": "Copy the message",
  "send.label": "Send the message",
  "webLink.viewAddress": "View the address of {host}",
} as const;

export default {
  en,
  "zh-Hans": {
    "copy.failed": "暂时无法复制，请选中文字复制",
    "copy.label": "复制消息",
    "send.label": "发送消息",
    "webLink.viewAddress": "查看 {host} 的网址",
  },
  "zh-Hant": {
    "copy.failed": "暫時無法複製，請選取文字複製",
    "copy.label": "複製訊息",
    "send.label": "傳送訊息",
    "webLink.viewAddress": "查看 {host} 的網址",
  },
  ja: {
    "copy.failed": "コピーできません。テキストを選択してコピーしてください",
    "copy.label": "メッセージをコピー",
    "send.label": "メッセージを送信",
    "webLink.viewAddress": "{host} のアドレスを表示",
  },
} satisfies NamespaceCatalogs<keyof typeof en>;
