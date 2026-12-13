import type { NamespaceCatalogs } from "../types.js";

/**
 * Desktop notifications: the personal workspace's inbox copy, its test notification and
 * the visitor card request the main process raises.
 */
const en = {
  "inbox.approval": "An operation is waiting for approval.",
  "inbox.decision": "The Agent is waiting for you to confirm.",
  "inbox.decisionRecovery": "The result of an operation needs checking.",
  "inbox.input": "The Agent needs more information from you.",
  "inbox.recovery": "A task needs your attention.",
  "inbox.workRecovery": "A work needs your attention.",
  "inbox.result": "There is a new result to look at.",
  "results.batched": "There are {count} new results.",
  "test.body": "This is a test notification.",
  "enabled.body": "Desktop notifications are on.",
  "visitorCard.body": "A visitor wants to talk to an Agent. Open the approvals to handle it.",
} as const;

export default {
  en,
  "zh-Hans": {
    "inbox.approval": "有一项操作等待审批。",
    "inbox.decision": "Agent 正在等你确认。",
    "inbox.decisionRecovery": "有一项操作的结果需要核查。",
    "inbox.input": "Agent 需要你补充信息。",
    "inbox.recovery": "有一项任务需要你处理。",
    "inbox.workRecovery": "有一件作品需要你处理。",
    "inbox.result": "有一个新结果可以查看。",
    "results.batched": "有 {count} 个新结果。",
    "test.body": "这是一条测试通知。",
    "enabled.body": "桌面通知已开启。",
    "visitorCard.body": "有访客请求与 Agent 对话。打开审批即可处理。",
  },
  "zh-Hant": {
    "inbox.approval": "有一項操作等待審批。",
    "inbox.decision": "Agent 正在等你確認。",
    "inbox.decisionRecovery": "有一項操作的結果需要查核。",
    "inbox.input": "Agent 需要你補充資訊。",
    "inbox.recovery": "有一項任務需要你處理。",
    "inbox.workRecovery": "有一件作品需要你處理。",
    "inbox.result": "有一個新結果可以查看。",
    "results.batched": "有 {count} 個新結果。",
    "test.body": "這是一則測試通知。",
    "enabled.body": "桌面通知已開啟。",
    "visitorCard.body": "有訪客要求與 Agent 對話。開啟審批即可處理。",
  },
  ja: {
    "inbox.approval": "1 件の操作が承認を待っています。",
    "inbox.decision": "Agent が確認を待っています。",
    "inbox.decisionRecovery": "1 件の操作の結果を確認する必要があります。",
    "inbox.input": "Agent が追加の情報を必要としています。",
    "inbox.recovery": "1 件のタスクに対応が必要です。",
    "inbox.workRecovery": "成果物に対応が必要です。",
    "inbox.result": "新しい結果があります。",
    "results.batched": "新しい結果が {count} 件あります。",
    "test.body": "これはテスト通知です。",
    "enabled.body": "デスクトップ通知がオンになりました。",
    "visitorCard.body": "訪問者が Agent との会話を求めています。承認画面を開いて対応してください。",
  },
} satisfies NamespaceCatalogs<keyof typeof en>;
