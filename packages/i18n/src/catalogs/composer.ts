import type { NamespaceCatalogs } from "../types.js";

/**
 * Notices every composer shows, whichever conversation it belongs to: the
 * invisible control characters a draft may not carry and the characters a
 * paste left out because the field was full.
 */
const en = {
  "control.notice": "The draft carries invisible control characters (common in text pasted from a terminal or a log); clean them before sending.",
  "images": "Add photos",
  "files": "Add files",
  "drop": "Drop to add to your draft",
  "unavailable": "You can’t add files here right now.",
  "tooMany": "Add up to {count} files at a time.",
  "preparing": "Preparing attachments…",
  "local": "The attachment history is available only on this Mac.",
  "groupFiles": "Originals stay on this Mac. Responding Agents may send content to their models. Use @ to choose who replies.",
  "localOnly": "Attachment on the source Mac",
  "localAccepted": "This Mac received your attachment. Waiting for chat history to sync.",
  "replyCaption": "Add a caption to keep the quote, or cancel the reply to send just the attachment.",
  "changed": "The conversation changed. Check the recipients and add the files again.",
  "paste.notice": "The composer is full (limit {limit}), so {dropped} characters were not pasted.",
} as const;

export default {
  en,
  "zh-Hans": {
    "control.notice": "草稿里有不可见的控制字符（多见于从终端或日志粘贴的内容），请清理后再发送。",
    "images": "添加图片",
    "files": "添加文件",
    "drop": "松开即可添加到草稿",
    "unavailable": "当前无法添加附件。",
    "tooMany": "一次最多添加 {count} 个文件。",
    "preparing": "正在准备附件…",
    "local": "历史附件仅在这台 Mac 上可查看。",
    "groupFiles": "原件在本机。回复的 Agent 可将内容发给所用模型。用 @ 指定回答者。",
    "localOnly": "附件保存在来源 Mac",
    "localAccepted": "这台 Mac 已收到附件，正在等待聊天记录同步。",
    "replyCaption": "请写一句说明以保留引用，或取消引用后单独发送附件。",
    "changed": "会话已变更，请核对接收者后重新添加附件。",
    "paste.notice": "输入框已满（上限 {limit}），这次有 {dropped} 个字符没有粘贴。",
  },
  "zh-Hant": {
    "control.notice": "草稿裡有看不見的控制字元（多見於從終端機或日誌貼上的內容），請清理後再傳送。",
    "images": "加入圖片",
    "files": "加入檔案",
    "drop": "放開即可加入草稿",
    "unavailable": "目前無法加入附件。",
    "tooMany": "一次最多加入 {count} 個檔案。",
    "preparing": "正在準備附件…",
    "local": "歷史附件僅可在這部 Mac 上查看。",
    "groupFiles": "原件在本機。回覆的 Agent 可將內容傳給所用模型。用 @ 指定回答者。",
    "localOnly": "附件保存在來源 Mac",
    "localAccepted": "這台 Mac 已收到附件，正在等候聊天記錄同步。",
    "replyCaption": "請加上說明以保留引用，或取消引用後單獨傳送附件。",
    "changed": "對話已變更，請核對收件者後重新加入附件。",
    "paste.notice": "輸入框已滿（上限 {limit}），這次有 {dropped} 個字元沒有貼上。",
  },
  ja: {
    "control.notice": "下書きに見えない制御文字が含まれています（端末やログから貼り付けた内容に多いです）。削除してから送信してください。",
    "images": "画像を追加",
    "files": "ファイルを追加",
    "drop": "ドロップして下書きに追加",
    "unavailable": "現在、添付ファイルを追加できません。",
    "tooMany": "一度に追加できるファイルは {count} 件までです。",
    "preparing": "添付ファイルを準備中…",
    "local": "添付履歴はこの Mac でのみ表示されます。",
    "groupFiles": "原本はこの Mac に保存されます。回答する Agent は内容をモデルに送信できます。@ で回答者を指定できます。",
    "localOnly": "送信元の Mac にある添付ファイル",
    "localAccepted": "この Mac で添付ファイルを受け取りました。チャット履歴の同期を待っています。",
    "replyCaption": "引用を残すには説明を追加してください。添付ファイルだけを送る場合は返信を取り消してください。",
    "changed": "チャットが変更されました。宛先を確認し、ファイルを追加し直してください。",
    "paste.notice": "入力欄が上限（{limit}）に達したため、{dropped} 文字は貼り付けられませんでした。",
  },
} satisfies NamespaceCatalogs<keyof typeof en>;
