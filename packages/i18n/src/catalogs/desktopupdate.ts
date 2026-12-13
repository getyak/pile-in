import type { NamespaceCatalogs } from "../types.js";

/**
 * The desktop updater's status and error lines.
 */
const en = {
  failed: "The update did not finish. Click to try again.",
  downloadFailed: "The download or verification failed. Click to try again.",
} as const;

export default {
  en,
  "zh-Hans": {
    failed: "更新未能完成，点击重试",
    downloadFailed: "下载或校验失败，点击重试",
  },
  "zh-Hant": {
    failed: "更新未能完成，點擊重試",
    downloadFailed: "下載或校驗失敗，點擊重試",
  },
  ja: {
    failed: "アップデートは完了しませんでした。クリックして再試行してください。",
    downloadFailed: "ダウンロードまたは検証に失敗しました。クリックして再試行してください。",
  },
} satisfies NamespaceCatalogs<keyof typeof en>;
