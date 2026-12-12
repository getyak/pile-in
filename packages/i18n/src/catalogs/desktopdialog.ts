import type { NamespaceCatalogs } from "../types.js";

/**
 * Native dialogs the desktop main process shows: pairing, directory choices, test mode and saved replies.
 */
const en = {
  "pairing.request": "{device} wants to connect to this workspace",
  "pairing.code": "Enter the pairing code {code} on your iPhone. It is only valid for this request and expires in two minutes.",
  "project.chooseTitle": "Choose the project directory the wizard can read",
  "workingDirectory.chooseTitle": "Choose the working directory for the local Agent",
  "workingDirectory.message": "The local Agent will start in this directory.",
  "workingDirectory.button": "Choose Directory",
  "artifact.exportTitle": "Export the selected artifact version",
  "testMode.enterQuestion": "Enter standalone test mode?",
  "testMode.resetQuestion": "Clear this test round and run the guide again?",
  "testMode.leaveQuestion": "Return to your workspace?",
  "testMode.leaveDetail": "Your original workspace opens again and the current test data is kept. The local assistant's CLI sign-in does not change.",
  "testMode.resetDetail": "The app opens a blank test workspace. Your original workspace is untouched; the earlier test data is kept for recovery. The local assistant's CLI sign-in still applies.",
  "testMode.resetButton": "Clear and Start Over",
} as const;

export default {
  en,
  "zh-Hans": {
    "pairing.request": "{device} 请求连接此工作区",
    "pairing.code": "在 iPhone 上输入配对码 {code}。此码仅用于这次请求，两分钟内有效。",
    "project.chooseTitle": "选择向导可以读取的项目目录",
    "workingDirectory.chooseTitle": "选择本机 Agent 的工作目录",
    "workingDirectory.message": "本机 Agent 将从这个目录启动。",
    "workingDirectory.button": "选择目录",
    "artifact.exportTitle": "导出所选作品版本",
    "testMode.enterQuestion": "进入独立测试模式？",
    "testMode.resetQuestion": "清空本轮测试并重新引导？",
    "testMode.leaveQuestion": "返回你的工作区？",
    "testMode.leaveDetail": "会重新打开原工作区，当前测试资料保留。本机助手的 CLI 登录不会改变。",
    "testMode.resetDetail": "应用会重新打开一个空白测试工作区。原工作区不受影响；旧测试资料保留用于恢复。本机助手的 CLI 登录仍然沿用。",
    "testMode.resetButton": "清空并重新引导",
  },
  "zh-Hant": {
    "pairing.request": "{device} 要求連線至這個工作區",
    "pairing.code": "請在 iPhone 上輸入配對碼 {code}。此碼僅用於這次請求，兩分鐘內有效。",
    "project.chooseTitle": "選擇精靈可以讀取的專案目錄",
    "workingDirectory.chooseTitle": "選擇本機 Agent 的工作目錄",
    "workingDirectory.message": "本機 Agent 將從這個目錄啟動。",
    "workingDirectory.button": "選擇目錄",
    "artifact.exportTitle": "匯出所選作品版本",
    "testMode.enterQuestion": "進入獨立測試模式？",
    "testMode.resetQuestion": "清空本輪測試並重新引導？",
    "testMode.leaveQuestion": "返回你的工作區？",
    "testMode.leaveDetail": "會重新開啟原工作區，目前測試資料保留。本機助手的 CLI 登入不會改變。",
    "testMode.resetDetail": "應用程式會重新開啟一個空白測試工作區。原工作區不受影響；舊測試資料保留用於復原。本機助手的 CLI 登入仍然沿用。",
    "testMode.resetButton": "清空並重新引導",
  },
  ja: {
    "pairing.request": "{device} がこのワークスペースに接続しようとしています",
    "pairing.code": "iPhone でペアリングコード {code} を入力してください。このコードは今回のリクエスト専用で、2 分間有効です。",
    "project.chooseTitle": "ウィザードが読み取れるプロジェクトディレクトリを選択",
    "workingDirectory.chooseTitle": "ローカル Agent の作業ディレクトリを選択",
    "workingDirectory.message": "ローカル Agent はこのディレクトリから起動します。",
    "workingDirectory.button": "ディレクトリを選択",
    "artifact.exportTitle": "選択した成果物のバージョンを書き出す",
    "testMode.enterQuestion": "独立テストモードに入りますか？",
    "testMode.resetQuestion": "このテストラウンドを消去してガイドをやり直しますか？",
    "testMode.leaveQuestion": "マイワークスペースに戻りますか？",
    "testMode.leaveDetail": "元のワークスペースが再び開かれ、現在のテストデータは保持されます。ローカルアシスタントの CLI ログインは変わりません。",
    "testMode.resetDetail": "アプリは空のテストワークスペースを再び開きます。元のワークスペースには影響せず、以前のテストデータは復元に備えて保持されます。ローカルアシスタントの CLI ログインはそのまま引き継がれます。",
    "testMode.resetButton": "消去してやり直す",
  },
} satisfies NamespaceCatalogs<keyof typeof en>;
