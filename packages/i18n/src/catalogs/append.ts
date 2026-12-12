import type { NamespaceCatalogs } from "../types.js";

/**
 * The append-to-task options: what can be appended to a running task and why an append is blocked.
 *
 * The option kinds and supplement states stay protocol values; only the labels
 * and notes are copy. timeline.action.reply carries the reply option.
 */
const en = {
  "action.queue.label": "Queue for the next round",
  "action.queue.note": "Append to {name}",
  "action.stopRedo.label": "Stop and redo",
  "action.stopRedo.note": "Waiting for the stop receipt of the original round",
  "action.original.label": "View the original task",
  "action.original.note": "The remote state is unknown; check the receipt before deciding",
  "state.withdrawn": "Withdrawn, not dispatched",
  "state.appliedCurrent": "Took effect in the current round",
  "state.appliedStep": "Took effect at step {step}",
  "state.applied": "Took effect",
  "state.running": "Processing in the current round",
  "state.queued": "Queued for the next round",
  "scope.replyQuote": "Reply quote",
  "scope.artifactVersion": "Artifact version",
  "scope.note": "Appending to a task does not carry {limits}. Remove them before appending, or add them again in the task group.",
} as const;

export default {
  en,
  "zh-Hans": {
    "action.queue.label": "排到下一轮",
    "action.queue.note": "追加给 {name}",
    "action.stopRedo.label": "停止后重做",
    "action.stopRedo.note": "正在等原轮的停止回执",
    "action.original.label": "查看原任务",
    "action.original.note": "远端状态不明，先查回执再决定",
    "state.withdrawn": "已取回，未派发",
    "state.appliedCurrent": "已在当前轮生效",
    "state.appliedStep": "已在第 {step} 步生效",
    "state.applied": "已生效",
    "state.running": "当前轮处理中",
    "state.queued": "已排到下一轮",
    "scope.replyQuote": "回复引用",
    "scope.artifactVersion": "作品版本",
    "scope.note": "追加到任务不带{limits}。请先移除后再追加，或到任务群里重新添加。",
  },
  "zh-Hant": {
    "action.queue.label": "排到下一輪",
    "action.queue.note": "追加給 {name}",
    "action.stopRedo.label": "停止後重做",
    "action.stopRedo.note": "正在等原輪的停止回執",
    "action.original.label": "檢視原任務",
    "action.original.note": "遠端狀態不明，先查回執再決定",
    "state.withdrawn": "已取回，未派發",
    "state.appliedCurrent": "已在當前輪生效",
    "state.appliedStep": "已在第 {step} 步生效",
    "state.applied": "已生效",
    "state.running": "當前輪處理中",
    "state.queued": "已排到下一輪",
    "scope.replyQuote": "回覆引用",
    "scope.artifactVersion": "作品版本",
    "scope.note": "追加到任務不帶{limits}。請先移除後再追加，或到任務群裡重新加入。",
  },
  ja: {
    "action.queue.label": "次のラウンドに回す",
    "action.queue.note": "{name} に追加",
    "action.stopRedo.label": "停止してからやり直す",
    "action.stopRedo.note": "元のラウンドの停止応答を待っています",
    "action.original.label": "元のタスクを表示",
    "action.original.note": "リモートの状態が不明です。応答を確認してから判断してください",
    "state.withdrawn": "取り戻しました。配信していません",
    "state.appliedCurrent": "現在のラウンドで反映済み",
    "state.appliedStep": "ステップ {step} で反映済み",
    "state.applied": "反映済み",
    "state.running": "現在のラウンドで処理中",
    "state.queued": "次のラウンドに回しました",
    "scope.replyQuote": "返信の引用",
    "scope.artifactVersion": "成果物のバージョン",
    "scope.note": "タスクへの追加では{limits}は持ち越せません。先に削除してから追加するか、タスクのグループで追加し直してください。",
  },
} satisfies NamespaceCatalogs<keyof typeof en>;
