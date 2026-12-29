import { activeLocale, numberFormat } from "@agentstudio/i18n";
import { runUsage, type RunUsage } from "../server/run-phase.mjs";
import type { TaskCardStep } from "./task-card";

type Totals = {
  inputTokens?: number; cachedInputTokens?: number; outputTokens?: number; costUsd?: number;
  partial?: boolean; priced: number;
};
type Portion = Totals & { key: string; name: string; source: RunUsage["source"]; model?: string; steps: number[] };

function add(total: Totals, usage: RunUsage) {
  for (const field of ["inputTokens", "cachedInputTokens", "outputTokens", "costUsd"] as const) {
    const value = usage[field];
    if (value !== undefined) total[field] = (total[field] ?? 0) + value;
  }
  if (usage.costUsd !== undefined) total.priced++;
  if (usage.partial) total.partial = true;
}

// Use only runs in the original plan. Repeated names can denote different
// contacts, and a later run by the same contact can use another model.
export function summarizePlanUsage(steps: readonly TaskCardStep[], total: number) {
  const groups = new Map<string, Portion>();
  const seen = new Set<string>();
  const sums: Totals = { priced: 0 };
  for (const step of steps) {
    if (!step.runId || seen.has(step.runId) || step.usage?.scope !== "run") continue;
    const usage = runUsage(step.usage.source, step.usage);
    if (!usage) continue;
    seen.add(step.runId);
    const key = JSON.stringify([step.contactId ?? step.runId, usage.source, usage.model]);
    const group: Portion = groups.get(key) ?? { name: step.name, source: usage.source, model: usage.model, key, steps: [], priced: 0 };
    group.steps.push(step.step);
    add(group, usage);
    add(sums, usage);
    groups.set(key, group);
  }
  if (!seen.size) return;
  sums.partial ||= seen.size < total;
  return { sums, groups: [...groups.values()] };
}

export function tokenCount(usage: Pick<Totals, "inputTokens" | "outputTokens">) {
  if (usage.inputTokens === undefined && usage.outputTokens === undefined) return;
  // Input already includes cache reads. Never count these twice.
  return (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
}

export function formatUsd(amount: number) {
  const format = numberFormat(activeLocale(), { style: "currency", currency: "USD", currencyDisplay: "code",
    minimumFractionDigits: 2, maximumFractionDigits: 6 });
  return amount > 0 && amount < 0.000001 ? "< " + format.format(0.000001) : format.format(amount);
}
