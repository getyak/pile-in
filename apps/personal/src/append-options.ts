import type { Message, Thread } from "./types";

export type AppendTarget = {
  threadId: string;
  title: string;
  runId: string | null;
  status: string | null;
  handler: { contactId: string; name: string; handle: string } | null;
};

export type AppendOptions = {
  target: AppendTarget | null;
  queue: { available: boolean };
  amend: { available: boolean; reason?: string };
  stopRedo: { available: boolean; runId?: string; waiting?: string };
  original: { available: boolean; runId?: string };
  withdraw: { messageId: string; text: string; at: string }[];
};

export type AppendAction = { kind: "queue" | "stop-redo" | "original" | "reply"; label: string; available: boolean; note?: string };

// Only what the task's own records allow is offered; amending a running round is never offered on a guess.
export function appendActions(options: AppendOptions | undefined): AppendAction[] {
  if (!options?.target) return [];
  return [
    { kind: "queue", label: "排到下一轮", available: options.queue.available,
      note: options.target.handler ? `追加给 ${options.target.handler.name}` : undefined },
    { kind: "stop-redo", label: "停止后重做", available: options.stopRedo.available,
      note: options.stopRedo.waiting === "stop_receipt" ? "正在等原轮的停止回执" : undefined },
    { kind: "original", label: "查看原任务", available: options.original.available,
      note: options.original.available ? "远端状态不明，先查回执再决定" : undefined },
    { kind: "reply", label: "回复这条消息", available: true },
  ];
}

// The mention keeps dispatch on the chosen contact's stable handle; what was typed to search never decides who answers.
export function appendText(text: string, handle?: string) {
  if (!handle || new RegExp(`(^|\\s)@${handle}(\\s|$)`, "i").test(text)) return text;
  return `@${handle} ${text}`;
}

export type SupplementState = { state: "withdrawn" | "applied-current" | "applied" | "running" | "queued"; label: string } | null;

// Where a supplement stands, read from the runs it created and the rounds that already read it.
export function supplementState(thread: Thread | undefined, message: Message): SupplementState {
  if (message.withdrawnAt) return { state: "withdrawn", label: "已取回，未派发" };
  // The message that opened the task carries the plan itself; only what the owner adds later is a supplement.
  const planRunIds = thread?.taskTeam?.runIds || [];
  const own = thread?.runs.filter(run => run.messageId === message.id) || [];
  if (own.length > 0 && own.every(run => planRunIds.includes(run.id))) return null;
  // A round that is still reading this message wins, so the label names the current round rather than an earlier one.
  const readers = thread?.runs.filter(run => run.inputReceipt?.messageIds.includes(message.id)) || [];
  const read = readers.find(run => run.status === "running" || run.status === "verifying") ?? readers.at(-1);
  if (read) {
    const active = read.status === "running" || read.status === "verifying";
    const step = read.groupTask?.step;
    return { state: active ? "applied-current" : "applied", label: active ? "已在当前轮生效" : step ? `已在第 ${step} 步生效` : "已生效" };
  }
  if (own.some(run => run.status === "running" || run.status === "verifying")) return { state: "running", label: "当前轮处理中" };
  if (own.some(run => run.status === "queued")) return { state: "queued", label: "已排到下一轮" };
  return null;
}
