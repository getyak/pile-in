import { expect, it } from "vitest";
import { formatUsd, summarizePlanUsage, tokenCount } from "../../personal/src/execution-usage";
import type { TaskCardStep } from "../../personal/src/task-card";

function step(index: number, contactId = "a", model = "claude-opus-4"): TaskCardStep {
  return { name: "Agent", contactId, runId: "r" + index, state: "done", text: "", step: index,
    usage: { source: "claude", scope: "run", inputTokens: 10, cachedInputTokens: 8, outputTokens: 2, costUsd: 0.01, model } };
}

it("groups repeated steps by identity and model, ignores duplicate receipts and counts cached input once", () => {
  const result = summarizePlanUsage([step(1), step(2, "b"), step(3), step(4, "a", "claude-sonnet-4"), step(1)], 4)!;
  expect(result.groups.map(g => g.steps)).toEqual([[1, 3], [2], [4]]);
  expect(result.groups[0].costUsd).toBeCloseTo(0.02);
  expect(result.sums.priced).toBe(4);
  expect(result.sums.partial).toBeFalsy();
  expect(tokenCount(result.sums)).toBe(48);
});

it("keeps missing, partial, reported zero and tiny estimates distinct", () => {
  const none = { ...step(2), usage: undefined };
  expect(summarizePlanUsage([none], 1)).toBeUndefined();
  const first = step(1);
  delete first.usage!.costUsd;
  expect(summarizePlanUsage([first], 1)!.sums.costUsd).toBeUndefined();
  const last = step(3);
  last.usage!.costUsd = 0;
  const result = summarizePlanUsage([first, none, last], 3)!;
  expect(result.sums).toMatchObject({ priced: 1, costUsd: 0, partial: true });
  expect(tokenCount({})).toBeUndefined();
  expect(formatUsd(0.0000001)).toMatch(/^< .*USD/);
  expect(formatUsd(0)).not.toContain("<");
  last.usage!.partial = true;
  expect(summarizePlanUsage([last], 1)!.sums.partial).toBe(true);
});
