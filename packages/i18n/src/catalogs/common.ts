import type { NamespaceCatalogs } from "../types.js";

const en = {
  cancel: "Cancel",
  confirm: "Confirm",
  save: "Save",
  close: "Close",
  retry: "Retry",
  reload: "Read again",
  loading: "Loading…",
  separator: ", ",
} as const;

export default {
  en,
  "zh-Hans": {
    cancel: "取消",
    confirm: "确定",
    save: "保存",
    close: "关闭",
    retry: "重试",
    reload: "重新读取",
    loading: "加载中…",
    separator: "，",
  },
  "zh-Hant": {
    cancel: "取消",
    confirm: "確定",
    save: "儲存",
    close: "關閉",
    retry: "重試",
    reload: "重新讀取",
    loading: "載入中…",
    separator: "，",
  },
  ja: {
    cancel: "キャンセル",
    confirm: "確定",
    save: "保存",
    close: "閉じる",
    retry: "再試行",
    reload: "再読み込み",
    loading: "読み込み中…",
    separator: "、",
  },
} satisfies NamespaceCatalogs<keyof typeof en>;
