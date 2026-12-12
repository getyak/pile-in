import type { NamespaceCatalogs } from "../types.js";

/**
 * The desktop application menu: the Pile In, File, Edit, View and Window menus.
 */
const en = {
  newChat: "New Chat",
  search: "Search",
  about: "About Pile In",
  checkForUpdates: "Check for Updates…",
  settings: "Settings…",
  hideApp: "Hide Pile In",
  quitApp: "Quit Pile In",
  file: "File",
  edit: "Edit",
  view: "View",
  window: "Window",
} as const;

export default {
  en,
  "zh-Hans": {
    newChat: "新聊天",
    search: "搜索",
    about: "关于 Pile In",
    checkForUpdates: "检查更新…",
    settings: "设置…",
    hideApp: "隐藏 Pile In",
    quitApp: "退出 Pile In",
    file: "文件",
    edit: "编辑",
    view: "显示",
    window: "窗口",
  },
  "zh-Hant": {
    newChat: "新聊天",
    search: "搜尋",
    about: "關於 Pile In",
    checkForUpdates: "檢查更新…",
    settings: "設定…",
    hideApp: "隱藏 Pile In",
    quitApp: "結束 Pile In",
    file: "檔案",
    edit: "編輯",
    view: "顯示",
    window: "視窗",
  },
  ja: {
    newChat: "新規チャット",
    search: "検索",
    about: "Pile In について",
    checkForUpdates: "アップデートを確認…",
    settings: "設定…",
    hideApp: "Pile In を隠す",
    quitApp: "Pile In を終了",
    file: "ファイル",
    edit: "編集",
    view: "表示",
    window: "ウインドウ",
  },
} satisfies NamespaceCatalogs<keyof typeof en>;
